import { APP_TZ, zonedDateISO, zonedParts, zonedToUtc } from '../lib/tz.js';

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly';

/**
 * n-esima occorrenza (0 = la prima) a partire da `startsAt`, sempre alla stessa ora locale:
 * l'ora legale non sposta il promemoria; "ogni mese il 31" cade l'ultimo giorno dei mesi corti
 * e torna al 31 quando il mese lo permette (nessuna deriva).
 */
export function occurrence(startsAt: Date, type: Recurrence, n: number, tz = APP_TZ): Date {
  if (type === 'none' || n === 0) return startsAt;
  const p = zonedParts(startsAt, tz);
  if (type === 'monthly') {
    const months = p.month - 1 + n;
    const year = p.year + Math.floor(months / 12);
    const month = (months % 12) + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return zonedToUtc({ ...p, year, month, day: Math.min(p.day, lastDay) }, tz);
  }
  const days = type === 'daily' ? n : 7 * n;
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return zonedToUtc({ ...p, year: base.getUTCFullYear(), month: base.getUTCMonth() + 1, day: base.getUTCDate() }, tz);
}

export interface ScheduleState {
  startsAt: Date;
  recurrenceType: Recurrence;
  totalOccurrences: number | null;
  endDate: string | null;
  /** Occorrenze già consumate (inviate o saltate perché passate). */
  sentOccurrences: number;
}

/** L'occorrenza `n` rientra nei limiti (per N volte / fino al giorno X, incluso)? */
function withinLimits(s: ScheduleState, n: number, at: Date, tz: string): boolean {
  if (s.totalOccurrences != null && n >= s.totalOccurrences) return false;
  if (s.endDate && zonedDateISO(at, tz) > s.endDate) return false;
  return true;
}

/**
 * Dopo l'invio dell'occorrenza corrente: prossima occorrenza futura (strettamente dopo `now`).
 * Se il server è rimasto spento, le occorrenze perse si saltano (una sola notifica, non una raffica)
 * ma contano nel "per N volte". `next = null` → promemoria concluso.
 */
export function advance(s: ScheduleState, now: Date, tz = APP_TZ): { next: Date | null; sent: number } {
  let n = s.sentOccurrences + 1;
  if (s.recurrenceType === 'none') return { next: null, sent: n };
  let at = occurrence(s.startsAt, s.recurrenceType, n, tz);
  while (at <= now && withinLimits(s, n, at, tz)) {
    n++;
    at = occurrence(s.startsAt, s.recurrenceType, n, tz);
  }
  return withinLimits(s, n, at, tz) ? { next: at, sent: n } : { next: null, sent: n };
}

/** Prima occorrenza valida a partire da `startsAt` (per creazione/modifica): null se fuori dai limiti. */
export function firstOccurrence(s: Omit<ScheduleState, 'sentOccurrences'>, tz = APP_TZ): Date | null {
  return withinLimits({ ...s, sentOccurrences: 0 }, 0, s.startsAt, tz) ? s.startsAt : null;
}
