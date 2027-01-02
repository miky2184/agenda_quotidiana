import { APP_TZ, zonedParts, zonedToUtc } from './tz.js';
import { stripInline } from './inlineFormat.js';

/**
 * Eventi creati nell'app: ripetizioni, finestre di date, avvisi ed esportazione iCalendar.
 * Tutto puro (niente database): le ore si ragionano "da orologio da parete" nel fuso dell'agenda,
 * così un evento delle 9:00 resta alle 9:00 anche dopo il cambio dell'ora legale.
 */

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface EventTiming {
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  recurrence: Recurrence;
  /** Ultimo giorno (incluso) in cui può iniziare una ripetizione. */
  until: string | null;
}

export interface Occurrence {
  start: Date;
  end: Date;
  /** Giorno (YYYY-MM-DD) in cui inizia, nel fuso dell'agenda (tutto il giorno: la data stessa). */
  date: string;
}

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
export const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const utcDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};
const isoFromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((utcDate(b) - utcDate(a)) / DAY);

/** Data e ora locali di un istante nel fuso dell'agenda. */
export function localParts(at: Date, tz = APP_TZ): { date: string; time: string } {
  const p = zonedParts(at, tz);
  return { date: isoOf(p.year, p.month, p.day), time: `${pad(p.hour)}:${pad(p.minute)}` };
}

/** "YYYY-MM-DD" + "HH:MM" locali → istante. */
export function localToUtc(date: string, time: string, tz = APP_TZ): Date {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  return zonedToUtc({ year, month, day, hour, minute, second: 0 }, tz);
}

/** Inizio del giorno locale (mezzanotte nel fuso dell'agenda). */
export const dayStart = (date: string, tz = APP_TZ) => localToUtc(date, '00:00', tz);

/**
 * Data della k-esima ripetizione, o null se quel giorno non esiste (31 in un mese corto, 29 febbraio):
 * come nei calendari (RFC 5545), quella ripetizione si salta.
 */
function nthDate(base: string, rec: Recurrence, k: number): string | null {
  const [y, m, d] = base.split('-').map(Number) as [number, number, number];
  if (rec === 'daily') return isoFromUtc(Date.UTC(y, m - 1, d + k));
  if (rec === 'weekly') return isoFromUtc(Date.UTC(y, m - 1, d + 7 * k));
  const t = rec === 'monthly' ? new Date(Date.UTC(y, m - 1 + k, d)) : new Date(Date.UTC(y + k, m - 1, d));
  return t.getUTCDate() === d ? isoFromUtc(t.getTime()) : null;
}

/** Prima ripetizione da cui conviene partire per arrivare a `from` (evita di contare dal 2015 ogni volta). */
function firstK(base: string, rec: Recurrence, from: string, spanDays: number): number {
  const days = daysBetween(base, from) - spanDays - 1;
  if (days <= 0) return 0;
  const per = rec === 'daily' ? 1 : rec === 'weekly' ? 7 : rec === 'monthly' ? 31 : 366;
  return Math.max(0, Math.floor(days / per) - 1);
}

const MAX_STEPS = 5000;

/**
 * Occorrenze che toccano i giorni [from, to] (inclusi, nel fuso dell'agenda), con le stesse regole
 * dei calendari .ics: tutto il giorno per data; a orario se inizia prima della fine del periodo e
 * finisce dopo il suo inizio (o inizia proprio lì, per gli eventi di durata zero).
 */
export function occurrencesBetween(ev: EventTiming, from: string, to: string, tz = APP_TZ): Occurrence[] {
  const out: Occurrence[] = [];
  const rangeStart = dayStart(from, tz).getTime();
  const rangeEnd = dayStart(isoFromUtc(utcDate(to) + DAY), tz).getTime();
  const local = ev.allDay ? null : localParts(ev.startAt, tz);
  const base = ev.allDay ? isoFromUtc(ev.startAt.getTime()) : local!.date;
  const spanDays = ev.allDay ? Math.max(1, Math.round((ev.endAt.getTime() - ev.startAt.getTime()) / DAY)) : 0;
  const durMs = ev.endAt.getTime() - ev.startAt.getTime();
  const spanForSkip = ev.allDay ? spanDays : Math.ceil(durMs / DAY);

  const make = (date: string): Occurrence => {
    if (ev.allDay) {
      const s = utcDate(date);
      return { start: new Date(s), end: new Date(s + spanDays * DAY), date };
    }
    const start = localToUtc(date, local!.time, tz);
    return { start, end: new Date(start.getTime() + durMs), date };
  };
  const touches = (o: Occurrence) =>
    ev.allDay
      ? o.date <= to && isoFromUtc(o.end.getTime()) > from
      : o.start.getTime() < rangeEnd && (o.end.getTime() > rangeStart || o.start.getTime() >= rangeStart);

  if (ev.recurrence === 'none') {
    const o: Occurrence = { start: ev.startAt, end: ev.endAt, date: base };
    return touches(o) ? [o] : [];
  }
  const last = ev.until && ev.until < to ? ev.until : to;
  for (let k = firstK(base, ev.recurrence, from, spanForSkip), steps = 0; steps < MAX_STEPS; k++, steps++) {
    const date = nthDate(base, ev.recurrence, k);
    if (date === null) continue;
    if (date > last) break;
    const o = make(date);
    if (touches(o)) out.push(o);
  }
  return out;
}

/** Quando avvisare per un'occorrenza: a orario, N minuti prima; tutto il giorno, rispetto alle 9:00 di quel giorno. */
export function alertTime(o: Occurrence, allDay: boolean, minutes: number, tz = APP_TZ): Date {
  const base = allDay ? localToUtc(o.date, '09:00', tz) : o.start;
  return new Date(base.getTime() - minutes * 60_000);
}

/** Prossimo avviso dopo `after` (con l'occorrenza a cui si riferisce), o null se non ce ne sono più. */
export function nextAlert(
  ev: EventTiming & { alertMinutes: number | null },
  after: Date,
  tz = APP_TZ,
): { at: Date; occurrence: Occurrence } | null {
  if (ev.alertMinutes === null) return null;
  // L'avviso può precedere l'evento fino a due settimane: si guarda un po' indietro e ~13 mesi avanti.
  const fromDay = localParts(new Date(after.getTime() - DAY), tz).date;
  const toDay = localParts(new Date(after.getTime() + 400 * DAY + ev.alertMinutes * 60_000), tz).date;
  for (const o of occurrencesBetween(ev, fromDay, toDay, tz)) {
    const at = alertTime(o, ev.allDay, ev.alertMinutes, tz);
    if (at.getTime() > after.getTime()) return { at, occurrence: o };
  }
  return null;
}

/**
 * Avviso da pianificare dopo una creazione o una modifica: come nextAlert, ma se l'ora dell'avviso è
 * già passata e l'evento non è ancora iniziato (evento fra 10 minuti, avviso 15 minuti prima) parte subito.
 */
export function alertToSchedule(
  ev: EventTiming & { alertMinutes: number | null },
  now: Date,
  tz = APP_TZ,
): { at: Date; occurrence: Occurrence } | null {
  if (ev.alertMinutes === null) return null;
  const fromDay = localParts(new Date(now.getTime() - DAY), tz).date;
  const toDay = localParts(new Date(now.getTime() + 400 * DAY + ev.alertMinutes * 60_000), tz).date;
  for (const o of occurrencesBetween(ev, fromDay, toDay, tz)) {
    const at = alertTime(o, ev.allDay, ev.alertMinutes, tz);
    const begins = ev.allDay ? localToUtc(o.date, '09:00', tz) : o.start;
    if (at.getTime() > now.getTime()) return { at, occurrence: o };
    if (begins.getTime() > now.getTime()) return { at: now, occurrence: o };
  }
  return null;
}

const fmtWeekday = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Testo dell'avviso: "oggi alle 15:30 · Studio Rossi", "domani · tutto il giorno". */
export function alertBody(o: Occurrence, allDay: boolean, location: string, now: Date, tz = APP_TZ): string {
  const today = localParts(now, tz).date;
  const diff = daysBetween(today, o.date);
  const day =
    diff === 0 ? 'oggi' : diff === 1 ? 'domani' : diff === -1 ? 'ieri' : fmtWeekday.format(new Date(utcDate(o.date))).replace(/\./g, '');
  const when = allDay ? `${day} · tutto il giorno` : `${day} alle ${localParts(o.start, tz).time}`;
  return location ? `${when} · ${location}` : when;
}

// ---- iCalendar (RFC 5545) -----------------------------------------------------------------------

export interface IcsEvent extends EventTiming {
  id: string;
  title: string;
  location: string;
  notes: string;
  updatedAt: Date;
  organizer?: string;
}

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsUtc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsDate = (iso: string) => iso.replace(/-/g, '');

/** Righe lunghe piegate a 75 ottetti (continuazione con uno spazio), senza spezzare i caratteri UTF-8. */
export function foldLine(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/**
 * Calendario iCalendar in sola lettura. Gli eventi ripetuti a orario usano l'ora locale con TZID
 * (restano alle 9:00 anche con l'ora legale); quelli singoli l'ora UTC. Niente VALARM: gli avvisi
 * li manda già l'app, così sul telefono non arrivano doppi.
 */
export function buildIcs(events: IcsEvent[], name: string, now = new Date(), tz = APP_TZ): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Agenda Quotidiana//IT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(name)}`,
    `X-WR-TIMEZONE:${tz}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.id}@agenda-quotidiana`, `DTSTAMP:${icsUtc(now)}`, `LAST-MODIFIED:${icsUtc(e.updatedAt)}`);
    if (e.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${icsDate(isoFromUtc(e.startAt.getTime()))}`, `DTEND;VALUE=DATE:${icsDate(isoFromUtc(e.endAt.getTime()))}`);
    } else if (e.recurrence !== 'none') {
      const s = localParts(e.startAt, tz);
      const en = localParts(e.endAt, tz);
      const stamp = (p: { date: string; time: string }) => `${icsDate(p.date)}T${p.time.replace(':', '')}00`;
      lines.push(`DTSTART;TZID=${tz}:${stamp(s)}`, `DTEND;TZID=${tz}:${stamp(en)}`);
    } else {
      lines.push(`DTSTART:${icsUtc(e.startAt)}`, `DTEND:${icsUtc(e.endAt)}`);
    }
    if (e.recurrence !== 'none') {
      let rule = `RRULE:FREQ=${e.recurrence.toUpperCase()}`;
      if (e.until) {
        // UNTIL dello stesso tipo di DTSTART: una data, oppure l'ultimo istante di quel giorno in UTC.
        rule += e.allDay ? `;UNTIL=${icsDate(e.until)}` : `;UNTIL=${icsUtc(new Date(dayStart(isoFromUtc(utcDate(e.until) + DAY), tz).getTime() - 1000))}`;
      }
      lines.push(rule);
    }
    lines.push(`SUMMARY:${icsText(e.title)}`);
    if (e.location) lines.push(`LOCATION:${icsText(e.location)}`);
    // Il calendario dell'iPhone non conosce **, * e ~~: le note arrivano come testo semplice.
    const desc = [stripInline(e.notes), e.organizer ? `Evento di ${e.organizer}` : ''].filter(Boolean).join('\n\n');
    if (desc) lines.push(`DESCRIPTION:${icsText(desc)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
