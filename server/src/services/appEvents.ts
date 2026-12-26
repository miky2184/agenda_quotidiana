import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { db } from '../db/client.js';
import { addDaysISO } from '../lib/tz.js';
import { alertBody, alertToSchedule, buildIcs, dayStart, localParts, nextAlert, occurrencesBetween, type IcsEvent, type Recurrence } from '../lib/eventTime.js';
import { sendToUser, type PushPayload } from './push.js';
import { sendFallback } from './reminders.js';

/** Evento come lo leggono le viste (stessa forma degli eventi dei calendari .ics). */
export interface CalendarRow {
  id: string;
  summary: string;
  start_at: Date;
  end_at: Date;
  is_all_day: boolean;
  color: string;
  feed_name: string;
  /** Solo per gli eventi dell'app: per aprirli e modificarli. */
  event_id?: string;
  location?: string;
  owned?: boolean;
}

type EventRow = {
  id: string;
  owner_id: string;
  owner_name: string;
  title: string;
  location: string;
  notes: string;
  start_at: Date;
  end_at: Date;
  all_day: boolean;
  recurrence: Recurrence;
  until: string | null;
  alert_minutes: number | null;
  color: string;
  updated_at: Date;
};

const timing = (e: EventRow) => ({
  startAt: new Date(e.start_at),
  endAt: new Date(e.end_at),
  allDay: e.all_day,
  recurrence: e.recurrence,
  until: e.until,
});

/** Eventi dell'utente: i suoi e quelli che un familiare ha condiviso con lui. */
const visibleTo = (userId: string) =>
  sql`(e.owner_id = ${userId} OR EXISTS (SELECT 1 FROM app_event_members m WHERE m.event_id = e.id AND m.user_id = ${userId}))`;

const eventSelect = sql`
  SELECT e.id, e.owner_id, u.display_name AS owner_name, e.title, e.location, e.notes, e.start_at, e.end_at, e.all_day,
         e.recurrence, e.until::text AS until, e.alert_minutes, e.color, e.updated_at
  FROM app_events e JOIN users u ON u.id = e.owner_id`;

/** Occorrenze degli eventi dell'app nei giorni [from, to], pronte da unire a quelle dei calendari .ics. */
export async function appEventRows(userId: string, from: string, to: string): Promise<CalendarRow[]> {
  const rangeEnd = dayStart(addDaysISO(to, 1));
  const rangeStart = dayStart(from);
  const rows = await db.execute<EventRow>(sql`
    ${eventSelect}
    WHERE ${visibleTo(userId)} AND e.start_at < ${rangeEnd.toISOString()}::timestamptz
      AND (
        (e.recurrence = 'none' AND e.end_at >= ${new Date(rangeStart.getTime() - 86_400_000).toISOString()}::timestamptz)
        OR (e.recurrence <> 'none' AND (e.until IS NULL OR e.until >= ${addDaysISO(from, -366)}::date))
      )
    LIMIT 2000`);
  const out: CalendarRow[] = [];
  for (const e of rows) {
    const owned = e.owner_id === userId;
    for (const o of occurrencesBetween(timing(e), from, to)) {
      out.push({
        id: e.recurrence === 'none' ? e.id : `${e.id}:${o.date}`,
        summary: e.title,
        start_at: o.start,
        end_at: o.end,
        is_all_day: e.all_day,
        color: e.color,
        feed_name: owned ? 'Agenda' : `Agenda di ${e.owner_name}`,
        event_id: e.id,
        location: e.location,
        owned,
      });
    }
  }
  return out;
}

type FeedRow = { summary: string; start_at: string; end_at: string; is_all_day: boolean; color: string; feed_name: string };

/**
 * Eventi dei calendari .ics + eventi dell'app nei giorni [from, to], nell'ordine delle viste:
 * prima quelli di tutto il giorno, poi per ora di inizio.
 */
export async function withAppEvents<T extends FeedRow>(
  feed: Promise<Iterable<T>>,
  userId: string,
  from: string,
  to: string,
): Promise<Array<T | (CalendarRow & T)>> {
  const [a, b] = await Promise.all([feed, appEventRows(userId, from, to)]);
  const own = b.map((r) => ({ ...r, start_at: r.start_at.toISOString(), end_at: r.end_at.toISOString() }) as unknown as CalendarRow & T);
  return [...a, ...own].sort(
    (x, y) => Number(y.is_all_day) - Number(x.is_all_day) || new Date(x.start_at).getTime() - new Date(y.start_at).getTime(),
  );
}

/** Ricalcola il prossimo avviso di un evento (dopo creazione o modifica). */
export async function scheduleAlert(eventId: string, now = new Date()): Promise<void> {
  const [e] = await db.execute<EventRow>(sql`${eventSelect} WHERE e.id = ${eventId}`);
  if (!e) return;
  const next = alertToSchedule({ ...timing(e), alertMinutes: e.alert_minutes }, now);
  await db.execute(sql`
    UPDATE app_events SET next_alert_at = ${next?.at.toISOString() ?? null}::timestamptz,
                          next_alert_occ = ${next?.occurrence.start.toISOString() ?? null}::timestamptz
    WHERE id = ${eventId}`);
}

type Sender = (userId: string, payload: PushPayload, log?: FastifyBaseLogger) => Promise<number>;
let send: Sender = sendToUser;
/** Solo per i test. */
export function setEventSenderForTests(s: Sender | null): void {
  send = s ?? sendToUser;
}

let running = false;

/**
 * Cron ogni minuto: avvisi degli eventi arrivati all'ora. Come per i promemoria la riga viene
 * prenotata (FOR UPDATE SKIP LOCKED) e spostata al prossimo avviso prima dell'invio: mai doppi.
 * Un avviso arretrato (server spento) parte solo se l'evento non è già finito.
 */
export async function processEventAlerts(log: FastifyBaseLogger, now = new Date()): Promise<number> {
  if (running) return 0;
  running = true;
  let sent = 0;
  try {
    const due = await db.transaction(async (tx) => {
      const rows = await tx.execute<EventRow & { next_alert_occ: string | null }>(sql`
        SELECT x.*, a.next_alert_occ FROM (${eventSelect}) x JOIN app_events a ON a.id = x.id
        WHERE a.next_alert_at IS NOT NULL AND a.next_alert_at <= ${now.toISOString()}::timestamptz
        ORDER BY a.next_alert_at
        LIMIT 100
        FOR UPDATE OF a SKIP LOCKED`);
      const picked: { e: EventRow; occStart: Date }[] = [];
      for (const r of rows) {
        const occStart = new Date(r.next_alert_occ ?? r.start_at);
        const next = nextAlert({ ...timing(r), alertMinutes: r.alert_minutes }, now);
        await tx.execute(sql`
          UPDATE app_events SET next_alert_at = ${next?.at.toISOString() ?? null}::timestamptz,
                                next_alert_occ = ${next?.occurrence.start.toISOString() ?? null}::timestamptz
          WHERE id = ${r.id}`);
        picked.push({ e: r, occStart });
      }
      return picked;
    });
    for (const { e, occStart } of due) {
      const durMs = new Date(e.end_at).getTime() - new Date(e.start_at).getTime();
      const occ = { start: occStart, end: new Date(occStart.getTime() + durMs), date: '' };
      if (occ.end.getTime() < now.getTime() && !(durMs === 0 && now.getTime() - occStart.getTime() < 3600_000)) continue;
      occ.date = e.all_day ? occStart.toISOString().slice(0, 10) : localParts(occStart).date;
      const members = await db.execute<{ user_id: string }>(sql`SELECT user_id FROM app_event_members WHERE event_id = ${e.id}`);
      const payload: PushPayload = {
        title: `📅 ${e.title}`,
        body: alertBody(occ, e.all_day, e.location, now),
        url: `/day/${occ.date}`,
        tag: `ev-${e.id}`,
      };
      for (const userId of [e.owner_id, ...[...members].map((m) => m.user_id)]) {
        try {
          const delivered = await send(userId, payload, log);
          if (!delivered && send === sendToUser) {
            const base = process.env.PUBLIC_URL?.replace(/\/$/, '');
            await sendFallback(userId, `${payload.title}\n${payload.body}${base ? `\n${base}${payload.url}` : ''}`, log);
          }
          sent++;
        } catch (err) {
          log.error({ event: e.id, userId, err: (err as Error).message }, "Avviso dell'evento non riuscito");
        }
      }
    }
  } finally {
    running = false;
  }
  return sent;
}

// ---- Link .ics personale ---------------------------------------------------------------------------

export const hashFeedToken = (t: string) => createHash('sha256').update(t).digest('hex');

/** Nuovo link (sostituisce il precedente): il codice in chiaro si vede solo ora. */
export async function createFeedToken(userId: string): Promise<string> {
  const token = `cal_${randomBytes(24).toString('base64url')}`;
  await db.execute(sql`
    INSERT INTO event_feed_tokens (user_id, token_hash, token_hint) VALUES (${userId}, ${hashFeedToken(token)}, ${token.slice(-4)})
    ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, token_hint = EXCLUDED.token_hint, created_at = now(), last_used_at = NULL`);
  return token;
}

/** Calendario .ics dell'utente del link, o null se il link non esiste (più). */
export async function icsForToken(token: string, now = new Date()): Promise<string | null> {
  const [t] = await db.execute<{ user_id: string }>(sql`
    UPDATE event_feed_tokens SET last_used_at = now() WHERE token_hash = ${hashFeedToken(token)} RETURNING user_id`);
  if (!t) return null;
  // Gli ultimi mesi e tutto il futuro: un calendario abbonato non ha bisogno degli anni passati.
  const since = new Date(now.getTime() - 180 * 86_400_000).toISOString();
  const rows = await db.execute<EventRow>(sql`
    ${eventSelect}
    WHERE ${visibleTo(t.user_id)} AND (e.end_at >= ${since}::timestamptz OR (e.recurrence <> 'none' AND (e.until IS NULL OR e.until >= ${since.slice(0, 10)}::date)))
    ORDER BY e.start_at
    LIMIT 5000`);
  const events: IcsEvent[] = [...rows].map((e) => ({
    ...timing(e),
    id: e.id,
    title: e.title,
    location: e.location,
    notes: e.notes,
    updatedAt: new Date(e.updated_at),
    organizer: e.owner_id === t.user_id ? undefined : e.owner_name,
  }));
  return buildIcs(events, 'Agenda', now);
}
