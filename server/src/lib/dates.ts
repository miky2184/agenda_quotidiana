const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Valida una data YYYY-MM-DD reale (rifiuta 2026-02-30). Restituisce {year, month, day} o null. */
export function parseISODate(s: string): { year: number; month: number; day: number } | null {
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const [year, month, day] = [+m[1]!, +m[2]!, +m[3]!];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  if (year < 1900 || year > 2200) return null;
  return { year, month, day };
}
