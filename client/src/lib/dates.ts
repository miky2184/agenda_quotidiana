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
