import { eq, sql } from 'drizzle-orm';
import ical, { type VEvent } from 'node-ical';
import { db } from '../db/client.js';
import { calendarEvents, calendarFeeds } from '../db/schema.js';
import { safeFetchText } from '../lib/safeFetch.js';

/** Finestra di espansione delle ricorrenze (RRULE) mantenuta in DB. */
const PAST_DAYS = 120;
const FUTURE_DAYS = 400;
const MAX_EVENTS_PER_FEED = 20_000;

type Row = typeof calendarEvents.$inferInsert;

function text(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && 'val' in v) return String((v as { val: unknown }).val);
  return '';
}

/** Data "di calendario" di un evento tutto-il-giorno → mezzanotte UTC (indipendente dal fuso del server). */
function dateOnlyToUtc(d: Date): Date {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

/** Scarica, interpreta ed espande un feed .ics (RRULE, EXDATE, RECURRENCE-ID, fusi orari/DST). */
export async function fetchFeedEvents(url: string, userId: string, feedId: string): Promise<Row[]> {
  const body = await safeFetchText(url);
  if (!/BEGIN:VCALENDAR/i.test(body)) throw new Error("L'URL non restituisce un calendario iCal (.ics)");
  const parsed = ical.sync.parseICS(body);
  const from = new Date(Date.now() - PAST_DAYS * 86_400_000);
  const to = new Date(Date.now() + FUTURE_DAYS * 86_400_000);
  const rows: Row[] = [];
  const seen = new Set<string>();

  for (const comp of Object.values(parsed)) {
    if (!comp || (comp as { type?: string }).type !== 'VEVENT') continue;
    const ev = comp as VEvent;
    if (!ev.start || (ev as { status?: string }).status === 'CANCELLED') continue;
    let instances;
    try {
      instances = ical.expandRecurringEvent(ev, { from, to, expandOngoing: true });
    } catch {
      continue; // regola anomala (es. FREQ=SECONDLY): si salta l'evento, non il feed
    }
    for (const inst of instances) {
      const allDay = inst.isFullDay;
      const start = allDay ? dateOnlyToUtc(inst.start) : new Date(inst.start);
      let end = inst.end ? (allDay ? dateOnlyToUtc(inst.end) : new Date(inst.end)) : null;
      if (!end || end <= start) end = new Date(start.getTime() + (allDay ? 86_400_000 : 0));
      const uid = String(ev.uid ?? text(ev.summary));
      const key = `${uid}|${start.toISOString()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        userId,
        feedId,
        externalUid: uid.slice(0, 500),
        summary: (text(inst.summary) || '(senza titolo)').slice(0, 500),
        startAt: start,
        endAt: end,
        isAllDay: allDay,
      });
      if (rows.length >= MAX_EVENTS_PER_FEED) return rows;
    }
  }
  return rows;
}

/** Sostituisce atomicamente gli eventi di un feed con quelli appena scaricati. */
export async function syncFeed(feed: { id: string; userId: string; icalUrl: string }): Promise<number> {
  let rows: Row[];
  try {
    rows = await fetchFeedEvents(feed.icalUrl, feed.userId, feed.id);
  } catch (e) {
    // Resta visibile nella dashboard di amministrazione finché una sincronizzazione non riesce.
    await db
      .update(calendarFeeds)
      .set({ lastError: (e as Error).message.slice(0, 500), lastErrorAt: sql`now()` })
      .where(eq(calendarFeeds.id, feed.id))
      .catch(() => {});
    throw e;
  }
  await db.transaction(async (tx) => {
    await tx.delete(calendarEvents).where(eq(calendarEvents.feedId, feed.id));
    for (let i = 0; i < rows.length; i += 500) {
      await tx.insert(calendarEvents).values(rows.slice(i, i + 500)).onConflictDoNothing();
    }
    await tx.update(calendarFeeds).set({ lastSyncedAt: sql`now()`, lastError: null, lastErrorAt: null }).where(eq(calendarFeeds.id, feed.id));
  });
  return rows.length;
}

let running = false;

/** Job periodico (ogni 15 minuti): sincronizza tutti i feed di tutti gli utenti. */
export async function syncAllFeeds(log: {
  info: (o: object, m: string) => void;
  warn: (o: object, m: string) => void;
}): Promise<{ ok: number; failed: number } | null> {
  if (running) return null; // già in corso
  running = true;
  let ok = 0;
  let failed = 0;
  try {
    const feeds = await db.select({ id: calendarFeeds.id, userId: calendarFeeds.userId, icalUrl: calendarFeeds.icalUrl }).from(calendarFeeds);
    for (const f of feeds) {
      try {
        const n = await syncFeed(f);
        ok++;
        log.info({ feedId: f.id, events: n }, 'feed calendario sincronizzato');
      } catch (e) {
        failed++;
        log.warn({ feedId: f.id, err: (e as Error).message }, 'sync feed calendario fallita');
      }
    }
  } finally {
    running = false;
  }
  return { ok, failed };
}
