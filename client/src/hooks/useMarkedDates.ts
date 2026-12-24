import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { toISODate } from '../lib/dates';

/** Giorni con appunti nel mese indicato (per i pallini del calendario). */
export function useMarkedDates(year: number, month: number, refreshKey = 0): Set<string> {
  const [dates, setDates] = useState<Set<string>>(new Set());
  useEffect(() => {
    let alive = true;
    const from = toISODate(new Date(year, month, 1));
    const to = toISODate(new Date(year, month + 1, 0));
    api<{ dates: string[] }>(`/api/pages?from=${from}&to=${to}`)
      .then((r) => alive && setDates(new Set(r.dates)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [year, month, refreshKey]);
  return dates;
}
