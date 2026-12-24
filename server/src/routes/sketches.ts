import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { dailySketches } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { renderSketchSvg, sketchDataSchema } from '../lib/sketch.js';
import { ensurePage } from '../services/pages.js';

const createSchema = z.object({ date: z.string(), data: sketchDataSchema, hideInPrint: z.boolean().optional() });
const patchSchema = z.object({ data: sketchDataSchema.optional(), hideInPrint: z.boolean().optional() });

const meta = {
  id: dailySketches.id,
  pageDate: dailySketches.pageDate,
  hideInPrint: dailySketches.hideInPrint,
  updatedAt: dailySketches.updatedAt,
};

const isUuid = (id: string) => z.uuid().safeParse(id).success;

/** Schizzi Apple Pencil: tratti in JSON, anteprima SVG generata dal server. Sempre filtrati per user_id. */
export async function sketchRoutes(app: FastifyInstance): Promise<void> {
  const bodyLimit = 8 * 1024 * 1024;

  app.post('/api/sketches', { preHandler: requireAuth, bodyLimit }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success || !parseISODate(parsed.data.date)) {
      req.log.warn({ issues: parsed.error?.issues.slice(0, 3) }, 'schizzo rifiutato');
      return reply.code(400).send({ error: 'Schizzo non valido' });
    }
    const { date, data, hideInPrint = false } = parsed.data;
    await ensurePage(req.user!.id, date);
    const [row] = await db
      .insert(dailySketches)
      .values({ userId: req.user!.id, pageDate: date, strokesJson: data, svgPreview: renderSketchSvg(data), hideInPrint })
      .returning(meta);
    return reply.code(201).send(row);
  });

  app.get<{ Params: { id: string } }>('/api/sketches/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.code(404).send({ error: 'Schizzo non trovato' });
    const [row] = await db
      .select({ ...meta, data: dailySketches.strokesJson })
      .from(dailySketches)
      .where(and(eq(dailySketches.id, req.params.id), eq(dailySketches.userId, req.user!.id)));
    if (!row) return reply.code(404).send({ error: 'Schizzo non trovato' });
    return row;
  });

  app.get<{ Params: { id: string } }>('/api/sketches/:id/svg', { preHandler: requireAuth }, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.code(404).send({ error: 'Schizzo non trovato' });
    const [row] = await db
      .select({ svg: dailySketches.svgPreview, updatedAt: dailySketches.updatedAt })
      .from(dailySketches)
      .where(and(eq(dailySketches.id, req.params.id), eq(dailySketches.userId, req.user!.id)));
    if (!row) return reply.code(404).send({ error: 'Schizzo non trovato' });
    const etag = `"${new Date(row.updatedAt).getTime()}"`;
    reply
      .header('ETag', etag)
      .header('Cache-Control', 'private, no-cache')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.type('image/svg+xml').send(row.svg);
  });

  app.patch<{ Params: { id: string } }>('/api/sketches/:id', { preHandler: requireAuth, bodyLimit }, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.code(404).send({ error: 'Schizzo non trovato' });
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success || (!parsed.data.data && parsed.data.hideInPrint === undefined)) {
      req.log.warn({ issues: parsed.error?.issues.slice(0, 3) }, 'schizzo rifiutato');
      return reply.code(400).send({ error: 'Schizzo non valido' });
    }
    const { data, hideInPrint } = parsed.data;
    const set = {
      ...(data && { strokesJson: data, svgPreview: renderSketchSvg(data) }),
      ...(hideInPrint !== undefined && { hideInPrint }),
      updatedAt: sql`now()`,
    };
    const [row] = await db
      .update(dailySketches)
      .set(set)
      .where(and(eq(dailySketches.id, req.params.id), eq(dailySketches.userId, req.user!.id)))
      .returning(meta);
    if (!row) return reply.code(404).send({ error: 'Schizzo non trovato' });
    return row;
  });

  app.delete<{ Params: { id: string } }>('/api/sketches/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.code(404).send({ error: 'Schizzo non trovato' });
    const res = await db
      .delete(dailySketches)
      .where(and(eq(dailySketches.id, req.params.id), eq(dailySketches.userId, req.user!.id)))
      .returning({ id: dailySketches.id });
    if (!res.length) return reply.code(404).send({ error: 'Schizzo non trovato' });
    return reply.code(204).send();
  });
}

/**
 * Pulizia: schizzi tolti dagli appunti da più di 7 giorni (il ritardo lascia spazio ad annulla/offline).
 */
export async function purgeOrphanSketches(): Promise<number> {
  const rows = await db.execute(sql`
    DELETE FROM daily_sketches s
    WHERE s.updated_at < now() - interval '7 days'
      AND NOT EXISTS (
        SELECT 1 FROM daily_pages p
        WHERE p.user_id = s.user_id AND p.page_date = s.page_date
          AND p.content_json::text LIKE '%' || s.id::text || '%'
      )
    RETURNING s.id`);
  return [...rows].length;
}
