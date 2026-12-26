import { and, asc, between, desc, eq, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { dailyPages, pageLinks, pageVersions } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { extractFromDoc, extractLinks, normalizeToken, type PMNode } from '../lib/extract.js';
import { extractTodoBlocks } from '../lib/todo.js';
import { getUserTags } from '../lib/userTags.js';
import { syncTodoTasks, tasksForDate } from '../services/tasks.js';
import { listMemberIds, syncListItems } from '../services/lists.js';
import { originOf, publish } from '../services/live.js';
import { syncPagePlaces } from '../services/places.js';
import { isEmptyDoc, lineDiff, lockPage, saveVersion, snapshotReason } from '../services/pageVersions.js';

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
        // Lock della riga: due salvataggi contemporanei non possono passare entrambi il controllo.
        const cur = await lockPage(tx, userId, date, { base, doc });
        if (base !== undefined && cur && !cur.same) {
          const content = cur.content_json && Object.keys(cur.content_json as object).length ? cur.content_json : EMPTY_DOC;
          return { conflict: true as const, contentJson: content, updatedAt: new Date(cur.updated_at), tasks: await tasksForDate(userId, date, tx) };
        }
        // Cronologia: la versione che sta per essere sostituita, se va conservata.
        if (cur) {
          const reason = snapshotReason({
            prevJson: cur.content_json as PMNode,
            prevText: cur.content_text,
            nextText: text,
            unchanged: cur.unchanged,
            lastAt: cur.last_at ? new Date(cur.last_at) : null,
            lastSame: !!cur.last_same,
            now: new Date(),
          });
          if (reason) await saveVersion(tx, userId, date, cur, reason);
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
        await syncTodoTasks(tx, userId, date, extractTodoBlocks(doc, todoTags, date));
        // #tag collegati alle liste (spesa, desideri…): la riga diventa una voce della lista.
        const changedLists = await syncListItems(tx, userId, date, doc, userTags.private);
        // Luoghi citati (📍): in quali giorni compare ciascuno.
        await syncPagePlaces(tx, userId, date, doc);
        return { conflict: false as const, updatedAt: row!.updatedAt, tasks: await tasksForDate(userId, date, tx), changedLists };
      });
      if (result.conflict) {
        return reply.code(409).send({ error: 'Pagina modificata da un altro dispositivo', contentJson: result.contentJson, updatedAt: result.updatedAt, tasks: result.tasks });
      }
      // Tempo reale: gli altri dispositivi con questo giorno aperto lo riscaricano; le liste condivise
      // toccate dalle righe con il loro #tag avvisano tutti i membri.
      const origin = originOf(req);
      publish([userId], { type: 'page', date }, origin);
      for (const listId of result.changedLists) publish(await listMemberIds(listId), { type: 'lists', listId }, origin);
      return { date, tags, mentions, updatedAt: result.updatedAt, tasks: result.tasks };
    },
  );

  /** Cronologia: versioni precedenti della pagina, dalla più recente (solo le proprie). */
  app.get<{ Params: { date: string } }>('/api/pages/:date/versions', { preHandler: requireAuth }, async (req, reply) => {
    if (!parseISODate(req.params.date)) return reply.code(400).send({ error: 'Data non valida' });
    const userId = req.user!.id;
    const [items, [page]] = await Promise.all([
      db
        .select({
          id: pageVersions.id,
          createdAt: pageVersions.createdAt,
          reason: pageVersions.reason,
          chars: sql<number>`length(${pageVersions.contentText})::int`,
          preview: sql<string>`left(${pageVersions.contentText}, 160)`,
        })
        .from(pageVersions)
        .where(and(eq(pageVersions.userId, userId), eq(pageVersions.pageDate, req.params.date)))
        .orderBy(desc(pageVersions.createdAt)),
      db
        .select({ chars: sql<number>`length(${dailyPages.contentText})::int`, updatedAt: dailyPages.updatedAt })
        .from(dailyPages)
        .where(and(eq(dailyPages.userId, userId), eq(dailyPages.pageDate, req.params.date))),
    ]);
    return { items, current: page ?? null };
  });

  /** Una versione: documento completo e differenze riga per riga rispetto alla pagina salvata ora. */
  app.get<{ Params: { date: string; id: string } }>('/api/pages/:date/versions/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!parseISODate(req.params.date) || !z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Dati non validi' });
    const userId = req.user!.id;
    const [version] = await db
      .select({ id: pageVersions.id, createdAt: pageVersions.createdAt, reason: pageVersions.reason, contentJson: pageVersions.contentJson, contentText: pageVersions.contentText })
      .from(pageVersions)
      .where(and(eq(pageVersions.id, req.params.id), eq(pageVersions.userId, userId), eq(pageVersions.pageDate, req.params.date)));
    if (!version) return reply.code(404).send({ error: 'Versione non trovata' });
    const [page] = await db
      .select({ contentText: dailyPages.contentText })
      .from(dailyPages)
      .where(and(eq(dailyPages.userId, userId), eq(dailyPages.pageDate, req.params.date)));
    const { contentText, ...rest } = version;
    return { ...rest, diff: lineDiff(contentText, page?.contentText ?? '') };
  });

  /**
   * Prima di un ripristino: conserva la pagina attuale nella cronologia (così il ripristino si può
   * annullare) e restituisce il documento della versione scelta. Il client lo mette nell'editor e lo
   * salva come una normale modifica, con unione se intanto un altro dispositivo ha scritto.
   */
  app.post<{ Params: { date: string; id: string } }>(
    '/api/pages/:date/versions/:id/restore',
    { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (!parseISODate(req.params.date) || !z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Dati non validi' });
      const userId = req.user!.id;
      const date = req.params.date;
      const result = await db.transaction(async (tx) => {
        const [version] = await tx
          .select({ contentJson: pageVersions.contentJson })
          .from(pageVersions)
          .where(and(eq(pageVersions.id, req.params.id), eq(pageVersions.userId, userId), eq(pageVersions.pageDate, date)));
        if (!version) return null;
        const cur = await lockPage(tx, userId, date, {});
        if (cur && !cur.last_same && !isEmptyDoc(cur.content_json as PMNode)) await saveVersion(tx, userId, date, cur, 'restore');
        return version;
      });
      if (!result) return reply.code(404).send({ error: 'Versione non trovata' });
      req.log.info({ date, version: req.params.id }, 'ripristino di una versione della pagina');
      return { contentJson: result.contentJson };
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
