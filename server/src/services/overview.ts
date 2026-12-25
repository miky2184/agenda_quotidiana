import { textBlocks, type PMNode } from '../lib/extract.js';
import { APP_TZ, addDaysISO, zonedDateISO } from '../lib/tz.js';
import { hasTag } from '../lib/userTags.js';
import { occurrence, type Recurrence } from './recurrence.js';

/**
 * Logica pura delle viste settimana e mese (riepilogo di più giorni), separata dalle query
 * per poterla provare senza database.
 */

/** Giorni da `from` a `to` inclusi. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDaysISO(d, 1)) out.push(d);
  return out;
}

/** Giorni coperti da un evento: per quelli "tutto il giorno" la fine è esclusiva (convenzione iCalendar). */
export function eventDays(e: { start: Date; end: Date; allDay: boolean }, tz = APP_TZ): { first: string; last: string } {
  if (e.allDay) {
    const first = e.start.toISOString().slice(0, 10);
    const endDay = e.end.toISOString().slice(0, 10);
    return { first, last: endDay > first ? addDaysISO(endDay, -1) : first };
  }
  const first = zonedDateISO(e.start, tz);
  // Un evento che finisce esattamente a mezzanotte non occupa il giorno dopo.
  const lastInstant = e.end > e.start ? new Date(e.end.getTime() - 1) : e.start;
  const last = zonedDateISO(lastInstant, tz);
  return { first, last: last < first ? first : last };
}

export interface ReminderState {
  startsAt: Date;
  nextTriggerAt: Date;
  recurrenceType: Recurrence;
  totalOccurrences: number | null;
  sentOccurrences: number;
  endDate: string | null;
}

/**
 * Occorrenze future di un promemoria che cadono nell'intervallo [from, to] (date locali):
 * la prossima, più quelle successive per i ricorrenti, nei limiti "per N volte" / "fino al giorno".
 */
export function reminderOccurrences(r: ReminderState, from: string, to: string, tz = APP_TZ, max = 62): Date[] {
  const out: Date[] = [];
  let n = r.sentOccurrences;
  let at = r.nextTriggerAt;
  for (let guard = 0; guard < 2000 && out.length < max; guard++) {
    if (r.totalOccurrences != null && n >= r.totalOccurrences) break;
    const day = zonedDateISO(at, tz);
    if (r.endDate && day > r.endDate) break;
    if (day > to) break;
    if (day >= from) out.push(at);
    if (r.recurrenceType === 'none') break;
    n++;
    at = occurrence(r.startsAt, r.recurrenceType, n, tz);
  }
  return out;
}

export interface Snippet {
  lines: string[];
  /** Righe di testo in tutto (comprese quelle non mostrate). */
  total: number;
}

/**
 * Anteprima degli appunti per la vista settimana/mese: le prime righe, senza quelle #privato
 * (la panoramica si guarda di sfuggita, anche su un tablet in cucina) e senza le righe-attività,
 * che compaiono già come attività.
 */
export function pageSnippet(doc: PMNode, tags: { private: readonly string[]; todo: readonly string[] }, maxLines = 6, maxChars = 140): Snippet {
  const lines = textBlocks(doc)
    .map((b) => b.text.replace(/\s*\n\s*/g, ' ').trim())
    .filter((t) => t && !hasTag(t, tags.private) && !hasTag(t, tags.todo));
  return {
    lines: lines.slice(0, maxLines).map((l) => (l.length > maxChars ? `${l.slice(0, maxChars - 1).trimEnd()}…` : l)),
    total: lines.length,
  };
}
