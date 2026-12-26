import { addDays, parseISODate } from './dates';

export interface SavedLink {
  id: string;
  url: string;
  title: string;
  description: string;
  imageUrl: string | null;
  siteName: string;
  note: string;
  /** #tag scritti nella nota: Dossier del tag e lista collegata. */
  tags?: string[];
  source: 'app' | 'share';
  savedOn: string;
  savedAt: string;
  readAt: string | null;
  fetchedAt: string | null;
  fetchError: string | null;
}

export interface LinkList {
  links: SavedLink[];
  counts: { unread: number; read: number };
}

const fmtShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const fmtLong = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

/** "oggi", "ieri", "3 gen", "3 gen 2025". */
export function savedLabel(savedOn: string, today: string): string {
  if (savedOn === today) return 'oggi';
  if (savedOn === addDays(today, -1)) return 'ieri';
  const d = parseISODate(savedOn)!;
  return savedOn.slice(0, 4) === today.slice(0, 4) ? fmtShort.format(d) : fmtLong.format(d);
}

/** Indirizzo leggibile quando la pagina non ha un titolo: dominio senza www + percorso, accorciato. */
export function prettyUrl(url: string, max = 70): string {
  try {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname).replace(/\/$/, '');
    const s = u.hostname.replace(/^www\./, '') + path;
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  } catch {
    return url;
  }
}

/** Primo link http(s) in un testo condiviso (menu Condividi, segnalibro). */
export function findUrl(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    const m = t ? /https?:\/\/[^\s<>"'`]+/i.exec(t) : null;
    if (m) return m[0].replace(/[.,;:!?…»”’]+$/, '');
  }
  return null;
}

/** Link salvato nel fascicolo di un #tag (Dossier). */
export interface DossierLink {
  id: string;
  url: string;
  title: string;
  siteName: string;
  note: string;
  savedOn: string;
  readAt: string | null;
}

/**
 * Giorni del fascicolo: paragrafi degli appunti e link salvati con il tag, insieme per data
 * (un giorno può avere solo link, solo paragrafi o entrambi), dal più vecchio.
 */
export function mergeDossier<E extends { date: string }>(entries: E[], links: DossierLink[] = []): Array<{ date: string; entry: E | null; links: DossierLink[] }> {
  const days = new Map<string, { date: string; entry: E | null; links: DossierLink[] }>();
  for (const e of entries) days.set(e.date, { date: e.date, entry: e, links: [] });
  for (const l of links) {
    const d = days.get(l.savedOn) ?? { date: l.savedOn, entry: null, links: [] };
    d.links.push(l);
    days.set(l.savedOn, d);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}
