import { and, asc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { calendarFeeds } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { syncFeed } from '../services/calendar.js';
import { UnsafeUrlError } from '../lib/safeFetch.js';

const feedColumns = {
  id: calendarFeeds.id,
  name: calendarFeeds.name,
  icalUrl: calendarFeeds.icalUrl,
  color: calendarFeeds.color,
  lastSyncedAt: calendarFeeds.lastSyncedAt,
};

const urlSchema = z
  .string()
  .trim()
  .max(2000)
  .refine((u) => /^(https?|webcal):\/\//i.test(u), 'URL iCal non valido (deve iniziare con https:// o webcal://)');
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colore non valido');
const createSchema = z.object({ name: z.string().trim().min(1).max(60), icalUrl: urlSchema, color: colorSchema.default('#7A283B') });
const patchSchema = z.object({ name: z.string().trim().min(1).max(60), color: colorSchema }).partial().strict();

function syncError(e: unknown): string {
  if (e instanceof UnsafeUrlError) return e.message;
  const msg = (e as Error).message ?? '';
  if (/timeout|aborted/i.test(msg)) return 'Il server del calendario non risponde';
  if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) return 'Indirizzo del calendario non trovato';
  return msg || 'Impossibile leggere il calendario';
}

export async function calendarRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/calendar/feeds', { preHandler: requireAuth }, async (req) => ({
    feeds: await db.select(feedColumns).from(calendarFeeds).where(eq(calendarFeeds.userId, req.user!.id)).orderBy(asc(calendarFeeds.name)),
  }));

  /** Aggiunge un feed e lo sincronizza subito: se l'URL non è un calendario valido, non viene salvato. */
  app.post('/api/calendar/feeds', { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Dati non validi' });
    const userId = req.user!.id;
    const [feed] = await db.insert(calendarFeeds).values({ ...parsed.data, userId }).returning(feedColumns);
    try {
      const events = await syncFeed({ id: feed!.id, userId, icalUrl: feed!.icalUrl });
      const [fresh] = await db.select(feedColumns).from(calendarFeeds).where(eq(calendarFeeds.id, feed!.id));
      return reply.code(201).send({ feed: fresh, events });
    } catch (e) {
      await db.delete(calendarFeeds).where(eq(calendarFeeds.id, feed!.id));
      return reply.code(422).send({ error: syncError(e) });
    }
  });

  app.patch<{ Params: { id: string } }>('/api/calendar/feeds/:id', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success || !z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Dati non validi' });
    const [feed] = await db
      .update(calendarFeeds)
      .set(parsed.data)
      .where(and(eq(calendarFeeds.userId, req.user!.id), eq(calendarFeeds.id, req.params.id)))
      .returning(feedColumns);
    if (!feed) return reply.code(404).send({ error: 'Calendario non trovato' });
    return { feed };
  });

  app.delete<{ Params: { id: string } }>('/api/calendar/feeds/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const deleted = await db
      .delete(calendarFeeds)
      .where(and(eq(calendarFeeds.userId, req.user!.id), eq(calendarFeeds.id, req.params.id)))
      .returning({ id: calendarFeeds.id });
    if (!deleted.length) return reply.code(404).send({ error: 'Calendario non trovato' });
    return { ok: true };
  });

  /**
   * Tasto sync: riscarica subito tutti i calendari dell'utente (quelli aggiornati nell'ultimo minuto si saltano).
   * Un calendario che non risponde non blocca gli altri.
   */
  app.post(
    '/api/calendar/sync',
    { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (req) => {
      const feeds = await db
        .select({ id: calendarFeeds.id, userId: calendarFeeds.userId, icalUrl: calendarFeeds.icalUrl })
        .from(calendarFeeds)
        .where(
          and(
            eq(calendarFeeds.userId, req.user!.id),
            or(isNull(calendarFeeds.lastSyncedAt), lt(calendarFeeds.lastSyncedAt, sql`now() - interval '1 minute'`)),
          ),
        );
      let failed = 0;
      for (const feed of feeds) {
        try {
          await syncFeed(feed);
        } catch (e) {
          failed++;
          req.log.warn({ feedId: feed.id, err: syncError(e) }, 'sync manuale calendario fallita');
        }
      }
      return { synced: feeds.length - failed, failed };
    },
  );

  /** Refresh manuale di un feed. */
  app.post<{ Params: { id: string } }>(
    '/api/calendar/feeds/:id/sync',
    { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
      const [feed] = await db
        .select({ id: calendarFeeds.id, userId: calendarFeeds.userId, icalUrl: calendarFeeds.icalUrl })
        .from(calendarFeeds)
        .where(and(eq(calendarFeeds.userId, req.user!.id), eq(calendarFeeds.id, req.params.id)));
      if (!feed) return reply.code(404).send({ error: 'Calendario non trovato' });
      try {
        const events = await syncFeed(feed);
        const [fresh] = await db.select(feedColumns).from(calendarFeeds).where(eq(calendarFeeds.id, feed.id));
        return { feed: fresh, events };
      } catch (e) {
        return reply.code(422).send({ error: syncError(e) });
      }
    },
  );
}
