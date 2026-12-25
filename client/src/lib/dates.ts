/** Utility date locali (fuso dell'utente) — formato canonico YYYY-MM-DD. */
export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayISO(): string {
  return toISODate(new Date());
}

export function parseISODate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(+m[1]!, +m[2]! - 1, +m[3]!);
  return d.getMonth() === +m[2]! - 1 && d.getDate() === +m[3]! ? d : null;
}

export function addDays(iso: string, n: number): string {
  const d = parseISODate(iso)!;
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

/** Settimana ISO-8601 (lunedì primo giorno). */
export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

export function dayOfYear(d: Date): number {
  const start = new Date(d.getFullYear(), 0, 0);
  return Math.round((d.getTime() - start.getTime()) / 86_400_000);
}

const fmtWeekday = new Intl.DateTimeFormat('it-IT', { weekday: 'long' });
const fmtMonth = new Intl.DateTimeFormat('it-IT', { month: 'long' });

export const weekdayName = (d: Date) => fmtWeekday.format(d);
export const monthName = (d: Date) => fmtMonth.format(d);

/** Lunedì della settimana che contiene il giorno. */
export function startOfWeek(iso: string): string {
  const d = parseISODate(iso)!;
  return addDays(iso, -((d.getDay() + 6) % 7));
}

/** Mese "AAAA-MM" valido → { year, month (0-11) }, altrimenti null. */
export function parseMonth(ym: string): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m || +m[2]! < 1 || +m[2]! > 12) return null;
  return { year: +m[1]!, month: +m[2]! - 1 };
}

export const monthKey = (iso: string) => iso.slice(0, 7);

/** "AAAA-MM" spostato di n mesi. */
export function addMonths(ym: string, n: number): string {
  const p = parseMonth(ym)!;
  const d = new Date(p.year, p.month + n, 1);
  return toISODate(d).slice(0, 7);
}

/** Griglia di un mese, a settimane intere da lunedì a domenica (5 o 6 righe). */
export function monthGrid(ym: string): { from: string; to: string; days: string[] } {
  const p = parseMonth(ym)!;
  const from = startOfWeek(toISODate(new Date(p.year, p.month, 1)));
  const last = toISODate(new Date(p.year, p.month + 1, 0));
  const to = addDays(startOfWeek(last), 6);
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return { from, to, days };
}
