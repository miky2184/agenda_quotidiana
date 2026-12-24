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
