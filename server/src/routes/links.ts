import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { apiTokens, savedLinks } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { extractUrl, normalizeUrl, noteTags } from '../lib/links.js';
import { originOf, publish } from '../services/live.js';
import { dropLinkListItems, listMemberIds } from '../services/lists.js';
import { createToken, linkColumns, MAX_LINKS, MAX_TOKENS, refreshPreview, saveLink, syncLinkLists, userFromToken } from '../services/links.js';

const noteSchema = z.string().max(2000, 'Nota troppo lunga');
const createSchema = z.object({ url: z.string().max(4000), note: noteSchema.optional() });
const patchSchema = z
  .object({ note: noteSchema, title: z.string().trim().max(300, 'Titolo troppo lungo'), read: z.boolean() })
  .partial()
  .strict();
const tokenSchema = z.object({ name: z.string().trim().min(1, 'Dai un nome al codice').max(60, 'Nome troppo lungo') });
/** Corpo del Comando rapido: il link, oppure un testo che lo contiene (dipende dall'app da cui si condivide). */
const shareSchema = z.object({ url: z.string().max(8000).optional(), text: z.string().max(8000).optional(), note: noteSchema.optional() });

const firstIssue = (e: z.ZodError, fallback: string) => {
  const m = e.issues[0]?.message;
  return m && !/^Invalid|^Too|^Unrecognized|^Expected/.test(m) ? m : fallback;
};

const limitMessage = `Hai già ${MAX_LINKS} link salvati: eliminane qualcuno`;

/** Risposta in testo semplice per il Comando rapido (la mostra in una notifica). */
const plain = (reply: FastifyReply, code: number, text: string) => reply.code(code).type('text/plain; charset=utf-8').send(text);

export async function linkRoutes(app: FastifyInstance): Promise<void> {
  /** Elenco: `status=unread` (default) o `read`; con `date` quelli salvati in quel giorno. */
  app.get<{ Querystring: { status?: string; date?: string } }>('/api/links', { preHandler: requireAuth }, async (req, reply) => {
    const { status = 'unread', date } = req.query;
    if (date !== undefined && !parseISODate(date)) return reply.code(400).send({ error: 'Data non valida' });
    if (status !== 'unread' && status !== 'read') return reply.code(400).send({ error: 'Stato non valido' });
    const userId = req.user!.id;
    const where = date
      ? and(eq(savedLinks.userId, userId), eq(savedLinks.savedOn, date))
      : and(eq(savedLinks.userId, userId), status === 'read' ? isNotNull(savedLinks.readAt) : isNull(savedLinks.readAt));
    const [links, [counts]] = await Promise.all([
      db
        .select(linkColumns)
        .from(savedLinks)
        .where(where)
        .orderBy(status === 'read' && !date ? desc(savedLinks.readAt) : desc(savedLinks.savedAt))
        .limit(500),
      db
        .select({
          unread: sql<number>`count(*) FILTER (WHERE ${savedLinks.readAt} IS NULL)::int`,
          read: sql<number>`count(*) FILTER (WHERE ${savedLinks.readAt} IS NOT NULL)::int`,
        })
        .from(savedLinks)
        .where(eq(savedLinks.userId, userId)),
    ]);
    return { links, counts: counts ?? { unread: 0, read: 0 } };
  });

  app.post('/api/links', { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error, 'Link non valido') });
    const url = normalizeUrl(parsed.data.url) ?? extractUrl(parsed.data.url);
    if (!url) return reply.code(400).send({ error: 'Non sembra un link: deve iniziare con http:// o https://' });
    const saved = await saveLink(req.user!.id, url, { note: parsed.data.note, source: 'app' });
    if ('error' in saved) return reply.code(409).send({ error: limitMessage });
    return reply.code(saved.existed ? 200 : 201).send(saved);
  });

  app.patch<{ Params: { id: string } }>('/api/links/:id', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success || !z.uuid().safeParse(req.params.id).success) {
      return reply.code(400).send({ error: parsed.success ? 'Richiesta non valida' : firstIssue(parsed.error, 'Richiesta non valida') });
    }
    const { read, note, title } = parsed.data;
    const [link] = await db
      .update(savedLinks)
      .set({
        ...(note !== undefined && { note: note.trim(), tags: noteTags(note) }),
        ...(title !== undefined && { title }),
        ...(read !== undefined && { readAt: read ? sql`coalesce(${savedLinks.readAt}, now())` : null }),
        updatedAt: sql`now()`,
      })
      .where(and(eq(savedLinks.userId, req.user!.id), eq(savedLinks.id, req.params.id)))
      .returning(linkColumns);
    if (!link) return reply.code(404).send({ error: 'Link non trovato' });
    if (note !== undefined || title !== undefined) await syncLinkLists(req.user!.id, link, originOf(req));
    return { link };
  });

  app.delete<{ Params: { id: string } }>('/api/links/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const where = and(eq(savedLinks.userId, req.user!.id), eq(savedLinks.id, req.params.id));
    const result = await db.transaction(async (tx) => {
      const [own] = await tx.select({ id: savedLinks.id }).from(savedLinks).where(where);
      if (!own) return null;
      // Le voci delle liste ancora da prendere spariscono con il link; quelle spuntate restano.
      const lists = await dropLinkListItems(tx, own.id);
      await tx.delete(savedLinks).where(where);
      return lists;
    });
    if (!result) return reply.code(404).send({ error: 'Link non trovato' });
    for (const listId of result) publish(await listMemberIds(listId), { type: 'lists', listId }, originOf(req));
    return { ok: true };
  });

  /** Rilegge l'anteprima (titolo, descrizione, immagine) dalla pagina. */
  app.post<{ Params: { id: string } }>(
    '/api/links/:id/refresh',
    { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
      const link = await refreshPreview(req.user!.id, req.params.id);
      if (!link) return reply.code(404).send({ error: 'Link non trovato' });
      return { link };
    },
  );

  // ---- Codici personali per il Comando rapido ----

  app.get('/api/tokens', { preHandler: requireAuth }, async (req) => ({
    tokens: await db
      .select({ id: apiTokens.id, name: apiTokens.name, hint: apiTokens.tokenHint, lastUsedAt: apiTokens.lastUsedAt, createdAt: apiTokens.createdAt })
      .from(apiTokens)
      .where(eq(apiTokens.userId, req.user!.id))
      .orderBy(desc(apiTokens.createdAt)),
  }));

  app.post('/api/tokens', { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const parsed = tokenSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error, 'Nome non valido') });
    const userId = req.user!.id;
    const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(apiTokens).where(eq(apiTokens.userId, userId));
    if (n >= MAX_TOKENS) return reply.code(409).send({ error: `Al massimo ${MAX_TOKENS} codici: elimina quelli che non usi` });
    const { secret, ...token } = await createToken(userId, parsed.data.name);
    return reply.code(201).send({ token: { ...token, lastUsedAt: null }, secret });
  });

  app.delete<{ Params: { id: string } }>('/api/tokens/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const gone = await db.delete(apiTokens).where(and(eq(apiTokens.userId, req.user!.id), eq(apiTokens.id, req.params.id))).returning({ id: apiTokens.id });
    if (!gone.length) return reply.code(404).send({ error: 'Codice non trovato' });
    return { ok: true };
  });

  /**
   * Salvataggio dal Comando rapido «Salva nell'Agenda» (menu Condividi dell'iPhone), senza sessione:
   * `Authorization: Bearer <codice personale>`, corpo JSON `{ url }` o `{ text }`. Risponde in testo
   * semplice, che il Comando rapido mostra in una notifica. Il codice può solo aggiungere link.
   */
  app.post('/api/share', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const user = await userFromToken(req.headers.authorization);
    if (!user) return plain(reply, 401, 'Codice non valido: creane uno nuovo in Impostazioni → Salva link da iPhone.');
    const body = typeof req.body === 'string' ? { text: req.body } : req.body;
    const parsed = shareSchema.safeParse(body ?? {});
    if (!parsed.success) return plain(reply, 400, 'Richiesta non valida.');
    const { url: rawUrl = '', text = '', note } = parsed.data;
    const url = normalizeUrl(rawUrl) ?? extractUrl(rawUrl) ?? extractUrl(text);
    if (!url) return plain(reply, 400, 'Nessun link da salvare: condividi una pagina web.');
    const saved = await saveLink(user.id, url, { note, source: 'share' });
    if ('error' in saved) return plain(reply, 409, limitMessage);
    publish([user.id], { type: 'links' });
    const label = saved.link.title || saved.link.siteName || new URL(url).hostname;
    return plain(reply, saved.existed ? 200 : 201, `${saved.existed ? 'Era già salvato, torna tra i da leggere' : 'Salvato nell’Agenda'}: ${label}`);
  });
}
