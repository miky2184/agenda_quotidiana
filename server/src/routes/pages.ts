import { and, asc, between, eq, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { dailyPages, pageLinks } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { extractFromDoc, extractLinks, normalizeToken, type PMNode } from '../lib/extract.js';
import { extractTodoBlocks } from '../lib/todo.js';
import { getUserTags } from '../lib/userTags.js';
import { syncTodoTasks, tasksForDate } from '../services/tasks.js';
import { syncListItems } from '../services/lists.js';
import { syncPagePlaces } from '../services/places.js';

const docSchema = z
  .object({ type: z.literal('doc'), content: z.array(z.unknown()).optional() })
  .passthrough();

const putSchema = z.object({
  contentJson: docSchema,
  /**
   * Versione su cui il client ha scritto (updatedAt ricevuto dal server, null = pagina che non esisteva).
   * Se nel frattempo un altro dispositivo ha salvato, si risponde 409 con la versione attuale e il
   * client unisce le modifiche riga per riga. Assente = client vecchio: si sovrascrive come prima.
   */
  baseUpdatedAt: z.string().datetime({ offset: true }).nullable().optional(),
});

const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };

export async function pageRoutes(app: FastifyInstance): Promise<void> {
  /** Pagina di un giorno (se non esiste ancora: documento vuoto, nessuna riga creata). */
  app.get<{ Params: { date: string } }>('/api/pages/:date', { preHandler: requireAuth }, async (req, reply) => {
    if (!parseISODate(req.params.date)) return reply.code(400).send({ error: 'Data non valida' });
    const [page] = await db
      .select({
        contentJson: dailyPages.contentJson,
        tags: dailyPages.tags,
        mentions: dailyPages.mentions,
        updatedAt: dailyPages.updatedAt,
      })
      .from(dailyPages)
      .where(and(eq(dailyPages.userId, req.user!.id), eq(dailyPages.pageDate, req.params.date)));
    return {
      date: req.params.date,
      contentJson: page?.contentJson && Object.keys(page.contentJson as object).length ? page.contentJson : EMPTY_DOC,
      tags: page?.tags ?? [],
      mentions: page?.mentions ?? [],
      updatedAt: page?.updatedAt ?? null,
      tasks: await tasksForDate(req.user!.id, req.params.date),
    };
  });

  /** Autosave: il server ricava testo, #tag e @menzioni (normalizzati) dal JSON. */
  app.put<{ Params: { date: string } }>(
    '/api/pages/:date',
    { preHandler: requireAuth, bodyLimit: 4 * 1024 * 1024 },
    async (req, reply) => {
      if (!parseISODate(req.params.date)) return reply.code(400).send({ error: 'Data non valida' });
      const parsed = putSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Documento non valido' });
      const doc = parsed.data.contentJson as PMNode;
      const { text, tags, mentions } = extractFromDoc(doc);
      const userId = req.user!.id;
      const date = req.params.date;
      const base = parsed.data.baseUpdatedAt;
      const userTags = await getUserTags(userId);
      const todoTags = userTags.todo;
      const result = await db.transaction(async (tx) => {
        if (base !== undefined) {
          // Lock della riga: due salvataggi contemporanei non possono passare entrambi il controllo.
          const [cur] = await tx.execute<{ content_json: unknown; updated_at: Date; same: boolean }>(sql`
            SELECT content_json, updated_at,
                   ${base === null ? sql`false` : sql`date_trunc('milliseconds', updated_at) = ${base}::timestamptz`} AS same
            FROM daily_pages WHERE user_id = ${userId} AND page_date = ${date}
            FOR UPDATE`);
          if (cur && !cur.same) {
            const content = cur.content_json && Object.keys(cur.content_json as object).length ? cur.content_json : EMPTY_DOC;
            return { conflict: true as const, contentJson: content, updatedAt: new Date(cur.updated_at), tasks: await tasksForDate(userId, date, tx) };
          }
        }
        const [row] = await tx
          .insert(dailyPages)
          .values({ userId, pageDate: date, contentJson: doc, contentText: text, tags, mentions })
          .onConflictDoUpdate({
            target: [dailyPages.userId, dailyPages.pageDate],
            set: { contentJson: doc, contentText: text, tags, mentions, updatedAt: sql`now()` },
          })
          .returning({ updatedAt: dailyPages.updatedAt });
        // Collegamenti [[YYYY-MM-DD]] → page_links (alimenta i "Citata il…" della data di destinazione).
        const links = extractLinks(text, date, (d) => parseISODate(d) !== null);
        await tx.delete(pageLinks).where(and(eq(pageLinks.userId, userId), eq(pageLinks.sourceDate, date)));
        if (links.length) {
          await tx.insert(pageLinks).values(links.map((targetDate) => ({ userId, sourceDate: date, targetDate })));
        }
        // #todo automatico: ogni blocco con #todo diventa (o aggiorna) un'attività del giorno.
        await syncTodoTasks(tx, userId, date, extractTodoBlocks(doc, todoTags));
        // #tag collegati alle liste (spesa, desideri…): la riga diventa una voce della lista.
        await syncListItems(tx, userId, date, doc, userTags.private);
        // Luoghi citati (📍): in quali giorni compare ciascuno.
        await syncPagePlaces(tx, userId, date, doc);
        return { conflict: false as const, updatedAt: row!.updatedAt, tasks: await tasksForDate(userId, date, tx) };
      });
      if (result.conflict) {
        return reply.code(409).send({ error: 'Pagina modificata da un altro dispositivo', contentJson: result.contentJson, updatedAt: result.updatedAt, tasks: result.tasks });
      }
      return { date, tags, mentions, updatedAt: result.updatedAt, tasks: result.tasks };
    },
  );

  /** Giorni con appunti in un intervallo (calendario mensile, pallini). */
  app.get<{ Querystring: { from?: string; to?: string } }>('/api/pages', { preHandler: requireAuth }, async (req, reply) => {
    const { from = '', to = '' } = req.query;
    if (!parseISODate(from) || !parseISODate(to) || from > to) return reply.code(400).send({ error: 'Intervallo non valido' });
    const rows = await db
      .select({ date: dailyPages.pageDate })
      .from(dailyPages)
      .where(and(eq(dailyPages.userId, req.user!.id), between(dailyPages.pageDate, from, to), ne(dailyPages.contentText, '')))
      .orderBy(asc(dailyPages.pageDate));
    return { dates: rows.map((r) => r.date) };
  });

  /** Autocomplete #tag / @menzioni dell'utente, ordinati per frequenza. */
  app.get<{ Querystring: { kind?: string; q?: string } }>('/api/tags', { preHandler: requireAuth }, async (req, reply) => {
    const kind = req.query.kind === 'mention' ? 'mention' : req.query.kind === 'tag' ? 'tag' : null;
    if (!kind) return reply.code(400).send({ error: 'kind deve essere tag o mention' });
    const q = normalizeToken((req.query.q ?? '').slice(0, 60));
    const column = kind === 'tag' ? sql`tags` : sql`mentions`;
    const like = q.replace(/[\\%_]/g, (c) => `\\${c}`) + '%';
    const rows = await db.execute<{ value: string; uses: number }>(sql`
      SELECT value, count(*)::int AS uses
      FROM daily_pages, unnest(${column}) AS value
      WHERE user_id = ${req.user!.id} AND value LIKE ${like}
      GROUP BY value
      ORDER BY uses DESC, value ASC
      LIMIT 8`);
    return { items: [...rows].map((r) => ({ value: r.value, uses: r.uses })) };
  });
}
