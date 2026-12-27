import { addDays } from './dates';

export const PERIODS = [
  ['all', 'Sempre'],
  ['7d', 'Ultima settimana'],
  ['30d', 'Ultimo mese'],
  ['365d', 'Ultimo anno'],
  ['year', "Quest'anno"],
  ['custom', 'Intervallo…'],
] as const;
export type Period = (typeof PERIODS)[number][0];

export const KINDS = [
  ['pages', 'Appunti'],
  ['tasks', 'Attività'],
  ['photos', 'Foto'],
  ['docs', 'Documenti'],
  ['links', 'Link'],
] as const;
export type Kind = (typeof KINDS)[number][0];

/** Filtri della ricerca. kinds vuoto = tutti i tipi. Le date di custom sono "AAAA-MM-GG" o ''. */
export interface Filters {
  period: Period;
  from: string;
  to: string;
  kinds: Kind[];
}
export const NO_FILTERS: Filters = { period: 'all', from: '', to: '', kinds: [] };

export interface SavedSearch {
  id: string;
  name: string;
  query: string;
  period: Period;
  from: string | null;
  to: string | null;
  kinds: Kind[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const BACK: Partial<Record<Period, number>> = { '7d': 6, '30d': 29, '365d': 364 };

/** Periodo → date da/a (incluse), calcolate rispetto a oggi: una ricerca salvata "ultimo mese" resta relativa. */
export function periodRange(f: Filters, today: string): { from: string | null; to: string | null } {
  if (f.period === 'custom') return { from: ISO.test(f.from) ? f.from : null, to: ISO.test(f.to) ? f.to : null };
  if (f.period === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  const back = BACK[f.period];
  return back === undefined ? { from: null, to: null } : { from: addDays(today, -back), to: today };
}

/** Query string per /api/search, o null se non c'è niente da cercare (né parole/tag né periodo). */
export function searchQuery(q: string, f: Filters, today: string): string | null {
  const term = q.trim();
  const { from, to } = periodRange(f, today);
  if (!term && !from && !to) return null;
  const p = new URLSearchParams();
  if (term) p.set('q', term);
  if (from) p.set('from', from);
  if (to) p.set('to', to);
  if (f.kinds.length && f.kinds.length < KINDS.length) p.set('in', f.kinds.join(','));
  return p.toString();
}

export const hasFilters = (f: Filters) => f.period !== 'all' || f.kinds.length > 0;

const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
const fmt = (iso: string) => fmtDay.format(new Date(`${iso}T12:00:00`));

export function periodLabel(f: Filters): string {
  if (f.period !== 'custom') return PERIODS.find(([id]) => id === f.period)![1];
  const from = ISO.test(f.from) ? f.from : '';
  const to = ISO.test(f.to) ? f.to : '';
  if (from && to) return `${fmt(from)} – ${fmt(to)}`;
  if (from) return `dal ${fmt(from)}`;
  if (to) return `fino al ${fmt(to)}`;
  return 'Intervallo';
}

/** Riassunto di una ricerca salvata: "lago · Ultimo mese · Appunti, Link". */
export function savedSummary(s: SavedSearch): string {
  const parts = [s.query.trim()];
  if (s.period !== 'all') parts.push(periodLabel({ period: s.period, from: s.from ?? '', to: s.to ?? '', kinds: [] }));
  if (s.kinds.length) parts.push(KINDS.filter(([k]) => s.kinds.includes(k)).map(([, l]) => l).join(', '));
  return parts.filter(Boolean).join(' · ');
}

export const fromSaved = (s: SavedSearch): Filters => ({ period: s.period, from: s.from ?? '', to: s.to ?? '', kinds: [...s.kinds] });

/** Rilegge i filtri salvati nella sessione, scartando valori non validi. */
export function parseFilters(raw: string | null): Filters {
  try {
    const v = JSON.parse(raw ?? '');
    const period = PERIODS.some(([id]) => id === v?.period) ? (v.period as Period) : 'all';
    const kinds = Array.isArray(v?.kinds) ? KINDS.map(([k]) => k).filter((k) => v.kinds.includes(k)) : [];
    const date = (d: unknown) => (typeof d === 'string' && ISO.test(d) ? d : '');
    return { period, from: date(v?.from), to: date(v?.to), kinds };
  } catch {
    return { ...NO_FILTERS };
  }
}
