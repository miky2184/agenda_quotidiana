import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import { withAppEvents } from '../services/appEvents.js';
import type { FastifyInstance } from 'fastify';
import { db } from '../db/client.js';
import { dailyPages, dailyTasks, reminders } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import type { PMNode } from '../lib/extract.js';
import { APP_TZ, addDaysISO, zonedDateISO } from '../lib/tz.js';
import { getUserTags } from '../lib/userTags.js';
import { ensureRecurring } from '../services/recurringTasks.js';
import { daysBetween, eventDays, pageSnippet, reminderOccurrences } from '../services/overview.js';

/** Al massimo sei settimane: la griglia di un mese, con i giorni dei mesi accanto. */
export const MAX_OVERVIEW_DAYS = 42;

export interface OverviewDay {
  date: string;
  snippet: string[];
  lines: number;
  photos: number;
  sketches: number;
  weather: { code: number; min: number | null; max: number | null } | null;
  tasks: { id: string; title: string; isCompleted: boolean; fromNotes: boolean; rolledOverTo: string | null; dueDate: string | null; recurring: boolean }[];
  events: { id: string; summary: string; start: string; end: string; allDay: boolean; color: string; calendar: string; continues: boolean; eventId?: string }[];
  reminders: { id: string; title: string; at: string; critical: boolean; recurring: boolean }[];
}

/**
 * Riepilogo di più giorni per le viste settimana e mese: per ogni giorno anteprima degli appunti,
 * attività, eventi dei calendari, promemoria (con le ricorrenze future), meteo salvato, foto e schizzi.
 */
export async function overviewRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { from?: string; to?: string } }>('/api/overview', { preHandler: requireAuth }, async (req, reply) => {
    const from = req.query.from ?? '';
    const to = req.query.to ?? '';
    if (!parseISODate(from) || !parseISODate(to) || from > to) return reply.code(400).send({ error: 'Intervallo non valido' });
    const days = daysBetween(from, to);
    if (days.length > MAX_OVERVIEW_DAYS) return reply.code(400).send({ error: `Al massimo ${MAX_OVERVIEW_DAYS} giorni` });
    const userId = req.user!.id;
    await ensureRecurring(db, userId, from, to);

    const [tags, pages, media, tasks, events, rems] = await Promise.all([
      getUserTags(userId),
      db
        .select({
          date: dailyPages.pageDate,
          contentJson: dailyPages.contentJson,
          weatherCode: dailyPages.weatherCode,
          weatherTempMin: dailyPages.weatherTempMin,
          weatherTempMax: dailyPages.weatherTempMax,
        })
        .from(dailyPages)
        .where(and(eq(dailyPages.userId, userId), gte(dailyPages.pageDate, from), lte(dailyPages.pageDate, to))),
      db.execute<{ date: string; photos: number; sketches: number }>(sql`
        SELECT d::date::text AS date,
               (SELECT count(*)::int FROM daily_attachments a WHERE a.user_id = ${userId} AND a.page_date = d::date) AS photos,
               (SELECT count(*)::int FROM daily_sketches s WHERE s.user_id = ${userId} AND s.page_date = d::date) AS sketches
        FROM generate_series(${from}::date, ${to}::date, interval '1 day') AS d`),
      db
        .select({
          id: dailyTasks.id,
          date: dailyTasks.pageDate,
          title: dailyTasks.title,
          isCompleted: dailyTasks.isCompleted,
          sourceBlockId: dailyTasks.sourceBlockId,
          rolledOverTo: dailyTasks.rolledOverTo,
          dueDate: dailyTasks.dueDate,
          recurringId: dailyTasks.recurringId,
        })
        .from(dailyTasks)
        .where(and(eq(dailyTasks.userId, userId), gte(dailyTasks.pageDate, from), lte(dailyTasks.pageDate, to)))
        .orderBy(asc(dailyTasks.pageDate), asc(dailyTasks.position), asc(dailyTasks.createdAt)),
      withAppEvents(db.execute<{ id: string; summary: string; start_at: string; end_at: string; is_all_day: boolean; color: string; feed_name: string }>(sql`
        SELECT e.id, e.summary, e.start_at, e.end_at, e.is_all_day, f.color, f.name AS feed_name
        FROM calendar_events e
        JOIN calendar_feeds f ON f.id = e.feed_id AND f.user_id = e.user_id
        WHERE e.user_id = ${userId}
          AND (
            (e.is_all_day AND (e.start_at AT TIME ZONE 'UTC')::date <= ${to}::date
                          AND (e.end_at AT TIME ZONE 'UTC')::date > ${from}::date)
            OR (NOT e.is_all_day
                AND e.start_at < ((${to}::date + 1)::timestamp AT TIME ZONE ${APP_TZ})
                AND (e.end_at > (${from}::date::timestamp AT TIME ZONE ${APP_TZ})
                     OR e.start_at >= (${from}::date::timestamp AT TIME ZONE ${APP_TZ})))
          )
        ORDER BY e.is_all_day DESC, e.start_at ASC
        LIMIT 1000`), userId, from, to),
      db
        .select({
          id: reminders.id,
          title: reminders.title,
          startsAt: reminders.startsAt,
          nextTriggerAt: reminders.nextTriggerAt,
          recurrenceType: reminders.recurrenceType,
          totalOccurrences: reminders.totalOccurrences,
          sentOccurrences: reminders.sentOccurrences,
          endDate: reminders.endDate,
          critical: reminders.critical,
        })
        .from(reminders)
        // La prossima occorrenza non oltre la fine dell'intervallo (con un giorno di margine per il fuso).
        .where(and(eq(reminders.userId, userId), eq(reminders.isActive, true), sql`${reminders.nextTriggerAt} < (${addDaysISO(to, 2)}::date)::timestamptz`)),
    ]);

    const byDay = new Map<string, OverviewDay>(
      days.map((date) => [date, { date, snippet: [], lines: 0, photos: 0, sketches: 0, weather: null, tasks: [], events: [], reminders: [] }]),
    );

    for (const p of pages) {
      const d = byDay.get(p.date);
      if (!d) continue;
      const s = pageSnippet(p.contentJson as PMNode, tags);
      d.snippet = s.lines;
      d.lines = s.total;
      if (p.weatherCode != null) d.weather = { code: p.weatherCode, min: p.weatherTempMin, max: p.weatherTempMax };
    }
    for (const m of media) {
      const d = byDay.get(m.date);
      if (d) Object.assign(d, { photos: m.photos, sketches: m.sketches });
    }
    for (const t of tasks) {
      byDay.get(t.date)?.tasks.push({ id: t.id, title: t.title, isCompleted: t.isCompleted, fromNotes: t.sourceBlockId !== null, rolledOverTo: t.rolledOverTo, dueDate: t.dueDate, recurring: t.recurringId !== null });
    }
    for (const e of events) {
      const start = new Date(e.start_at);
      const end = new Date(e.end_at);
      const span = eventDays({ start, end, allDay: e.is_all_day });
      const first = span.first < from ? from : span.first;
      const last = span.last > to ? to : span.last;
      for (const day of first <= last ? daysBetween(first, last) : []) {
        byDay.get(day)?.events.push({
          id: e.id,
          summary: e.summary,
          start: start.toISOString(),
          end: end.toISOString(),
          allDay: e.is_all_day,
          color: e.color,
          calendar: e.feed_name,
          continues: day !== span.first,
          ...('event_id' in e && e.event_id ? { eventId: e.event_id } : {}),
        });
      }
    }
    for (const r of rems) {
      for (const at of reminderOccurrences(r, from, to)) {
        byDay.get(zonedDateISO(at))?.reminders.push({ id: r.id, title: r.title, at: at.toISOString(), critical: r.critical, recurring: r.recurrenceType !== 'none' });
      }
    }
    for (const d of byDay.values()) d.reminders.sort((a, b) => a.at.localeCompare(b.at));

    return { from, to, days: [...byDay.values()] };
  });
}
