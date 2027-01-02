/**
 * Formattazione leggera per le caselle di testo semplice (note di eventi e link):
 * **grassetto**, *corsivo*, ~~barrato~~. Vale riga per riga; i simboli senza chiusura restano testo.
 * Il parser produce solo segmenti di testo: chi li mostra usa elementi React (mai HTML grezzo).
 */

export type Marker = '**' | '*' | '~~';
export interface Segment {
  text: string;
  bold: boolean;
  italic: boolean;
  strike: boolean;
}

type Fmt = Pick<Segment, 'bold' | 'italic' | 'strike'>;
const KEY: Record<Marker, keyof Fmt> = { '**': 'bold', '*': 'italic', '~~': 'strike' };
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);

/** Simbolo che inizia in posizione i (il doppio asterisco ha la precedenza sul singolo). */
function markerAt(s: string, i: number, end = s.length): Marker | null {
  if (i + 2 <= end && s.startsWith('**', i)) return '**';
  if (i + 2 <= end && s.startsWith('~~', i)) return '~~';
  if (s[i] === '*') return '*';
  return null;
}

/** Chiusura di `m` dopo `from`: non preceduta da spazio; un `*` singolo non fa parte di un `**`. */
function findClose(s: string, m: Marker, from: number, end: number): number {
  for (let j = from; j <= end - m.length; j++) {
    const at = markerAt(s, j, end);
    if (m === '*' && at === '**') {
      j++;
      continue;
    }
    if (at === m && j > from && !isSpace(s[j - 1])) {
      // `***` in chiusura di un grassetto che contiene un corsivo aperto: l'asterisco in più chiude il corsivo.
      if (m === '**' && s[j + 2] === '*' && singleStars(s.slice(from, j)) % 2 === 1) return j + 1;
      return j;
    }
  }
  return -1;
}

function singleStars(s: string) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith('**', i)) i++;
    else if (s[i] === '*') n++;
  }
  return n;
}

function parseLine(s: string, start: number, end: number, fmt: Fmt, out: Segment[]) {
  let buf = '';
  const flush = () => {
    if (buf) out.push({ text: buf, ...fmt });
    buf = '';
  };
  let i = start;
  while (i < end) {
    const m = markerAt(s, i, end);
    if (m && !fmt[KEY[m]] && !isSpace(s[i + m.length])) {
      const close = findClose(s, m, i + m.length, end);
      if (close !== -1) {
        flush();
        parseLine(s, i + m.length, close, { ...fmt, [KEY[m]]: true }, out);
        i = close + m.length;
        continue;
      }
    }
    buf += s[i];
    i++;
  }
  flush();
}

/** Testo → segmenti formattati. Gli a capo restano nel testo (da mostrare con `white-space: pre-wrap`). */
export function parseInline(text: string): Segment[] {
  const out: Segment[] = [];
  const plain: Fmt = { bold: false, italic: false, strike: false };
  text.split('\n').forEach((line, n) => {
    if (n > 0) out.push({ text: '\n', ...plain });
    parseLine(line, 0, line.length, plain, out);
  });
  // Unisce segmenti contigui con lo stesso stile.
  return out.reduce<Segment[]>((acc, seg) => {
    const prev = acc[acc.length - 1];
    if (prev && prev.bold === seg.bold && prev.italic === seg.italic && prev.strike === seg.strike) prev.text += seg.text;
    else acc.push({ ...seg });
    return acc;
  }, []);
}

/** Solo il testo, senza simboli: per calendari esterni, ricerca e anteprime. */
export const stripInline = (text: string) => parseInline(text).map((s) => s.text).join('');

export const hasInline = (text: string) => parseInline(text).some((s) => s.bold || s.italic || s.strike);

/** `before` finisce con il simbolo (un `*` singolo non deve essere la coda di un `**`)? */
function endsWithMarker(before: string, m: Marker) {
  if (!before.endsWith(m)) return false;
  return m !== '*' || !before.endsWith('**') || before.endsWith('***');
}
function startsWithMarker(after: string, m: Marker) {
  if (!after.startsWith(m)) return false;
  return m !== '*' || !after.startsWith('**') || after.startsWith('***');
}

export interface Edit {
  value: string;
  selStart: number;
  selEnd: number;
}

/**
 * Applica o toglie un simbolo alla selezione [selStart, selEnd).
 * Senza selezione inserisce la coppia e mette il cursore in mezzo. Gli spazi ai bordi della
 * selezione restano fuori dai simboli; una selezione su più righe viene formattata riga per riga.
 */
export function toggleInline(value: string, selStart: number, selEnd: number, m: Marker): Edit {
  const L = m.length;
  let a = Math.min(selStart, selEnd);
  let b = Math.max(selStart, selEnd);

  if (a === b) {
    // Cursore fra una coppia vuota appena inserita: la toglie.
    if (endsWithMarker(value.slice(0, a), m) && startsWithMarker(value.slice(a), m)) {
      return { value: value.slice(0, a - L) + value.slice(a + L), selStart: a - L, selEnd: a - L };
    }
    return { value: value.slice(0, a) + m + m + value.slice(a), selStart: a + L, selEnd: a + L };
  }

  while (a < b && isSpace(value[a])) a++;
  while (b > a && isSpace(value[b - 1])) b--;
  if (a === b) return { value, selStart, selEnd };

  const before = value.slice(0, a);
  const sel = value.slice(a, b);
  const after = value.slice(b);

  // Già formattata (simboli appena fuori o appena dentro la selezione): li toglie.
  if (endsWithMarker(before, m) && startsWithMarker(after, m)) {
    return { value: before.slice(0, -L) + sel + after.slice(L), selStart: a - L, selEnd: b - L };
  }
  if (sel.length > 2 * L && startsWithMarker(sel, m) && endsWithMarker(sel, m) && !sel.includes('\n')) {
    const inner = sel.slice(L, -L);
    return { value: before + inner + after, selStart: a, selEnd: a + inner.length };
  }

  const wrapped = sel
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      const lead = line.slice(0, line.indexOf(t));
      return `${lead}${m}${t}${m}${line.slice(lead.length + t.length)}`;
    })
    .join('\n');
  return { value: before + wrapped + after, selStart: a, selEnd: a + wrapped.length };
}
