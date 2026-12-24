/** Fuso dell'agenda (date "di calendario", meteo, eventi). */
export const APP_TZ = process.env.APP_TIMEZONE ?? 'Europe/Rome';

/** Data odierna YYYY-MM-DD nel fuso dell'agenda. */
export function todayInTz(tz = APP_TZ): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function addDaysISO(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Componenti di data/ora di un istante nel fuso indicato. */
export function zonedParts(at: Date, tz = APP_TZ): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

/** Istante UTC corrispondente a un'ora "da orologio da parete" nel fuso indicato (gestisce l'ora legale). */
export function zonedToUtc(p: ZonedParts, tz = APP_TZ): Date {
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const q = zonedParts(new Date(guess), tz);
    const seen = Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second);
    if (seen === wall) break;
    guess += wall - seen;
  }
  return new Date(guess);
}

/** Data YYYY-MM-DD di un istante nel fuso indicato. */
export function zonedDateISO(at: Date, tz = APP_TZ): string {
  const p = zonedParts(at, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
