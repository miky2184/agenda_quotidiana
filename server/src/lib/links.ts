/**
 * Link salvati: dal testo condiviso all'indirizzo pulito, e dall'HTML della pagina all'anteprima
 * (titolo, descrizione, immagine, sito). Funzioni pure, senza rete.
 */

import { extractMatches, TAG_RE } from './extract.js';

export const MAX_URL_LENGTH = 2048;

/** #tag scritti nella nota di un link (come negli appunti: minuscoli, senza doppioni). */
export const noteTags = (note: string): string[] => extractMatches(note, TAG_RE);

/** Parametri che servono solo a tracciare chi condivide: tolti, così lo stesso articolo resta un link solo. */
const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|igshid|igsh|yclid|_hsenc|_hsmi|mkt_tok|ref_src|ref_url)$/i;

/** Indirizzo http(s) valido e ripulito, oppure null. */
export function normalizeUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname || url.username || url.password) return null;
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  const out = url.toString();
  return out.length <= MAX_URL_LENGTH ? out : null;
}

/**
 * Primo indirizzo http(s) in un testo condiviso ("Guarda qui https://… (via app)"):
 * la punteggiatura finale e le parentesi non bilanciate non fanno parte del link.
 */
export function extractUrl(text: string): string | null {
  const m = /https?:\/\/[^\s<>"'`]+/i.exec(text);
  if (!m) return null;
  let s = m[0].replace(/[.,;:!?…»”’]+$/, '');
  while (s.endsWith(')') && (s.match(/\(/g)?.length ?? 0) < (s.match(/\)/g)?.length ?? 0)) s = s.slice(0, -1);
  return normalizeUrl(s);
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', egrave: 'è', eacute: 'é', agrave: 'à', ograve: 'ò', ugrave: 'ù', igrave: 'ì', Egrave: 'È', Eacute: 'É', Agrave: 'À', copy: '©', reg: '®', euro: '€' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return NAMED[e] ?? NAMED[e.toLowerCase()] ?? all;
  });
}

const clean = (s: string | undefined, max: number) => {
  const t = decodeEntities((s ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    out[m[1]!.toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? '';
  }
  return out;
}

export interface LinkPreview {
  title: string;
  description: string;
  imageUrl: string | null;
  siteName: string;
}

/** Anteprima dall'HTML: Open Graph e Twitter Card, altrimenti <title> e meta description. */
export function parseMeta(html: string, pageUrl: string): LinkPreview {
  const head = html.slice(0, 600_000);
  const meta: Record<string, string> = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property ?? a.name ?? a.itemprop ?? '').toLowerCase();
    if (key && a.content !== undefined && !(key in meta)) meta[key] = a.content;
  }
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  let imageUrl: string | null = null;
  const img = meta['og:image:secure_url'] || meta['og:image'] || meta['og:image:url'] || meta['twitter:image'] || meta['twitter:image:src'];
  if (img) {
    try {
      const u = new URL(decodeEntities(img.trim()), pageUrl);
      if ((u.protocol === 'https:' || u.protocol === 'http:') && u.toString().length <= MAX_URL_LENGTH) imageUrl = u.toString();
    } catch {
      /* immagine non valida: niente anteprima */
    }
  }
  return {
    title: clean(meta['og:title'] || meta['twitter:title'] || titleTag, 300),
    description: clean(meta['og:description'] || meta['twitter:description'] || meta.description, 500),
    imageUrl,
    siteName: clean(meta['og:site_name'] || meta['application-name'], 100),
  };
}

/** Charset dichiarato nell'HTML (<meta charset> o http-equiv), se c'è. */
export function htmlCharset(head: string): string | null {
  const m = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head.slice(0, 4096));
  return m ? m[1]!.toLowerCase() : null;
}

/** Nome del sito di ripiego: il dominio senza "www.". */
export const hostLabel = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/** Testo senza il #tag indicato (qualsiasi maiuscola), spazi ricompattati. */
export function withoutTag(text: string, tag: string): string {
  const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text
    .replace(new RegExp(`(^|[\\s([{"'«“])#${esc}(?![\\p{L}\\p{N}_-])`, 'giu'), '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
