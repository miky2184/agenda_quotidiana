import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { pageTemplates } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { cleanTemplateDoc } from '../lib/templateDoc.js';
import type { PMNode } from '../lib/extract.js';

const MAX_TEMPLATES = 30;
const MAX_DOC_BYTES = 200_000;

const docSchema = z.object({ type: z.literal('doc'), content: z.array(z.unknown()).optional() }).passthrough();
const nameSchema = z.string().trim().min(1, 'Dai un nome al modello').max(60, 'Nome troppo lungo (massimo 60 caratteri)');
const weekdaysSchema = z.array(z.number().int().min(1).max(7)).max(7);

const createSchema = z.object({ name: nameSchema, contentJson: docSchema, weekdays: weekdaysSchema.optional() });
const patchSchema = z.object({ name: nameSchema.optional(), contentJson: docSchema.optional(), weekdays: weekdaysSchema.optional() });

const columns = {
  id: pageTemplates.id,
  name: pageTemplates.name,
  contentJson: pageTemplates.contentJson,
  weekdays: pageTemplates.weekdays,
  updatedAt: pageTemplates.updatedAt,
};

const firstIssue = (e: z.ZodError, fallback: string) => {
  const m = e.issues[0]?.message;
  return m && !/^Invalid|^Too|^Unrecognized|^Expected/.test(m) ? m : fallback;
};

/** Documento del modello: pulito (niente schizzi né id di riga) e di dimensione ragionevole. */
function prepareDoc(doc: unknown): PMNode | string {
  const cleaned = cleanTemplateDoc(doc as PMNode);
  if (!cleaned) return 'Contenuto del modello non valido';
  if (JSON.stringify(cleaned).length > MAX_DOC_BYTES) return 'Modello troppo lungo';
  return cleaned;
}

const sortDays = (d: number[]) => [...new Set(d)].sort((a, b) => a - b);

/** Modelli di pagina: strutture di partenza personali da inserire negli appunti di un giorno. */
export async function templateRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/templates', { preHandler: requireAuth }, async (req) => ({
    templates: await db
      .select(columns)
      .from(pageTemplates)
      .where(eq(pageTemplates.userId, req.user!.id))
      .orderBy(asc(sql`lower(${pageTemplates.name})`), asc(pageTemplates.createdAt)),
  }));

  app.post('/api/templates', { preHandler: requireAuth, bodyLimit: 1024 * 1024 }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error, 'Modello non valido') });
    const userId = req.user!.id;
    const doc = prepareDoc(parsed.data.contentJson);
    if (typeof doc === 'string') return reply.code(400).send({ error: doc });
    const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(pageTemplates).where(eq(pageTemplates.userId, userId));
    if (n >= MAX_TEMPLATES) return reply.code(409).send({ error: `Al massimo ${MAX_TEMPLATES} modelli` });
    const [template] = await db
      .insert(pageTemplates)
      .values({ userId, name: parsed.data.name, contentJson: doc, weekdays: sortDays(parsed.data.weekdays ?? []) })
      .returning(columns);
    return reply.code(201).send({ template });
  });

  app.patch<{ Params: { id: string } }>('/api/templates/:id', { preHandler: requireAuth, bodyLimit: 1024 * 1024 }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error, 'Modello non valido') });
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(404).send({ error: 'Modello non trovato' });
    const { contentJson, weekdays, name } = parsed.data;
    let doc: PMNode | undefined;
    if (contentJson) {
      const d = prepareDoc(contentJson);
      if (typeof d === 'string') return reply.code(400).send({ error: d });
      doc = d;
    }
    const [template] = await db
      .update(pageTemplates)
      .set({
        ...(name !== undefined && { name }),
        ...(doc && { contentJson: doc }),
        ...(weekdays && { weekdays: sortDays(weekdays) }),
        updatedAt: sql`now()`,
      })
      .where(and(eq(pageTemplates.id, req.params.id), eq(pageTemplates.userId, req.user!.id)))
      .returning(columns);
    if (!template) return reply.code(404).send({ error: 'Modello non trovato' });
    return { template };
  });

  app.delete<{ Params: { id: string } }>('/api/templates/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(404).send({ error: 'Modello non trovato' });
    const rows = await db
      .delete(pageTemplates)
      .where(and(eq(pageTemplates.id, req.params.id), eq(pageTemplates.userId, req.user!.id)))
      .returning({ id: pageTemplates.id });
    if (!rows.length) return reply.code(404).send({ error: 'Modello non trovato' });
    return { ok: true };
  });
}
