import { and, asc, between, eq, sql } from 'drizzle-orm';
import { withAppEvents } from '../services/appEvents.js';
import type { FastifyInstance } from 'fastify';
import { db } from '../db/client.js';
import { dailyAttachments, dailyPages, dailySketches, dailyTasks, frasiDelGiorno, santiDelGiorno, userSettings } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import type { PMNode } from '../lib/extract.js';
import { filterDocForPrint, isEmptyDoc, isNoPrint } from '../lib/noprint.js';
import { getUserTags, hiddenTags } from '../lib/userTags.js';
import { addDaysISO, APP_TZ, zonedToUtc } from '../lib/tz.js';
import { taskColumns } from '../services/tasks.js';

/** Un anno intero (anche bisestile) è il massimo per una singola stampa. */
export const MAX_PRINT_DAYS = 366;
const MAX_EVENTS = 5000;

const flag = (v: string | undefined, def: boolean) => (v === undefined ? def : v === '1' || v === 'true');

function dayCount(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Inizio della giornata (mezzanotte nel fuso dell'agenda) come istante UTC. */
function dayStart(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  return zonedToUtc({ year, month, day, hour: 0, minute: 0, second: 0 }, APP_TZ);
}

/**
 * Stampa: i giorni di un intervallo con appunti (senza #noprint/#privato), attività ed eventi,
 * più santo e frase per intestazione e piè di pagina. Tutte le query filtrano per user_id.
 */
export async function printRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { from?: string; to?: string; events?: string; tasks?: string; photos?: string; skipEmpty?: string } }>(
    '/api/print/days',
    { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const { from = '', to = '' } = req.query;
      if (!parseISODate(from) || !parseISODate(to) || from > to) return reply.code(400).send({ error: 'Intervallo non valido' });
      const total = dayCount(from, to);
      if (total > MAX_PRINT_DAYS) return reply.code(400).send({ error: `Puoi stampare al massimo ${MAX_PRINT_DAYS} giorni alla volta` });
      const withEvents = flag(req.query.events, true);
      const withTasks = flag(req.query.tasks, true);
      const withPhotos = flag(req.query.photos, true);
      const skipEmpty = flag(req.query.skipEmpty, true);
      const userId = req.user!.id;
      const hidden = hiddenTags(await getUserTags(userId));

      const rangeStart = dayStart(from);
      const rangeEnd = dayStart(addDaysISO(to, 1));

      const [settings] = await db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1);
      const [pages, tasks, events, saints, quotes, photos, sketches] = await Promise.all([
        db
          .select({ date: dailyPages.pageDate, contentJson: dailyPages.contentJson })
          .from(dailyPages)
          .where(and(eq(dailyPages.userId, userId), between(dailyPages.pageDate, from, to))),
        withTasks
          ? db
              .select(taskColumns)
              .from(dailyTasks)
              .where(and(eq(dailyTasks.userId, userId), between(dailyTasks.pageDate, from, to)))
              .orderBy(asc(dailyTasks.pageDate), asc(dailyTasks.position), asc(dailyTasks.createdAt))
          : [],
        withEvents
          ? withAppEvents(db.execute<{ summary: string; start_at: string; end_at: string; is_all_day: boolean; color: string; feed_name: string }>(sql`
              SELECT e.summary, e.start_at, e.end_at, e.is_all_day, f.color, f.name AS feed_name
              FROM calendar_events e
              JOIN calendar_feeds f ON f.id = e.feed_id AND f.user_id = e.user_id
              WHERE e.user_id = ${userId}
                AND (
                  (e.is_all_day AND (e.start_at AT TIME ZONE 'UTC')::date <= ${to}::date
                                AND (e.end_at AT TIME ZONE 'UTC')::date > ${from}::date)
                  OR (NOT e.is_all_day AND e.start_at < ${rangeEnd.toISOString()}::timestamptz
                      AND (e.end_at > ${rangeStart.toISOString()}::timestamptz
                           OR e.start_at >= ${rangeStart.toISOString()}::timestamptz))
                )
              ORDER BY e.is_all_day DESC, e.start_at ASC
              LIMIT ${MAX_EVENTS}`), userId, from, to)
          : [],
        (settings?.showSaint ?? true) ? db.select().from(santiDelGiorno) : [],
        (settings?.showQuote ?? true) ? db.select().from(frasiDelGiorno) : [],
        withPhotos
          ? db
              .select({ id: dailyAttachments.id, date: dailyAttachments.pageDate, caption: dailyAttachments.caption })
              .from(dailyAttachments)
              .where(and(eq(dailyAttachments.userId, userId), between(dailyAttachments.pageDate, from, to), eq(dailyAttachments.hideInPrint, false)))
              .orderBy(asc(dailyAttachments.pageDate), asc(dailyAttachments.createdAt))
          : [],
        db
          .select({ id: dailySketches.id })
          .from(dailySketches)
          .where(and(eq(dailySketches.userId, userId), between(dailySketches.pageDate, from, to), eq(dailySketches.hideInPrint, false))),
      ]);

      const key = (m: number, d: number) => `${m}-${d}`;
      const saintBy = new Map(saints.map((s) => [key(s.month, s.day), s.saintName]));
      const quoteBy = new Map(quotes.map((q) => [key(q.month, q.day), { text: q.quote, author: q.author }]));
      const pageBy = new Map(pages.map((p) => [p.date, p.contentJson as PMNode]));
      const tasksBy = new Map<string, typeof tasks>();
      for (const t of tasks) {
        if (isNoPrint(t.title, hidden)) continue;
        const list = tasksBy.get(t.pageDate) ?? [];
        list.push(t);
        tasksBy.set(t.pageDate, list);
      }
      const visibleSketches = new Set(sketches.map((s) => s.id));
      const photosBy = new Map<string, Array<{ id: string; caption: string }>>();
      for (const p of photos) {
        if (isNoPrint(p.caption, hidden)) continue;
        const list = photosBy.get(p.date) ?? [];
        list.push({ id: p.id, caption: p.caption ?? '' });
        photosBy.set(p.date, list);
      }
      const visibleEvents = [...events]
        .filter((e) => !isNoPrint(e.summary, hidden))
        .map((e) => ({
          start: new Date(e.start_at),
          end: new Date(e.end_at),
          allDay: e.is_all_day,
          summary: e.summary,
          color: e.color,
          calendar: e.feed_name,
        }));

      const days = [];
      let start = rangeStart;
      for (let i = 0, date = from; i < total; i++, date = addDaysISO(date, 1)) {
        const end = dayStart(addDaysISO(date, 1));
        const [, m, d] = date.split('-').map(Number) as [number, number, number];
        // Stessa regola della pagina del giorno: "tutto il giorno" per data, gli altri per sovrapposizione.
        const dayEvents = visibleEvents
          .filter((e) =>
            e.allDay
              ? e.start.toISOString().slice(0, 10) <= date && e.end.toISOString().slice(0, 10) > date
              : e.start < end && (e.end > start || e.start >= start),
          )
          .map((e) => ({ ...e, start: e.start.toISOString(), end: e.end.toISOString() }));
        const raw = pageBy.get(date);
        const doc = raw && Object.keys(raw).length ? filterDocForPrint(raw, { sketchVisible: (id) => visibleSketches.has(id), hidden }) : null;
        const notes = doc && !isEmptyDoc(doc) ? doc : null;
        const dayTasks = tasksBy.get(date) ?? [];
        const dayPhotos = photosBy.get(date) ?? [];
        start = end;
        if (skipEmpty && !notes && !dayTasks.length && !dayEvents.length && !dayPhotos.length) continue;
        days.push({
          date,
          saint: saintBy.get(key(m, d)) ?? null,
          quote: quoteBy.get(key(m, d)) ?? null,
          notes,
          tasks: dayTasks,
          events: dayEvents,
          photos: dayPhotos,
        });
      }
      return { from, to, totalDays: total, skipped: total - days.length, days };
    },
  );
}
