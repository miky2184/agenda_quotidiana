import path from 'node:path';

/**
 * Documenti ammessi: si riconoscono dal contenuto (le prime righe del file), non da quello che
 * dichiara il browser. Il tipo servito è sempre quello di questa tabella: mai HTML, SVG o script.
 */
export interface DocType {
  ext: string;
  mime: string;
  /** Come si estrae il testo per la ricerca. */
  text: 'pdf' | 'plain' | null;
  /** Si apre nel browser (PDF, testo) invece di scaricarsi. */
  inline: boolean;
}

const ZIP: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
};
const OLE: Record<string, string> = { doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint' };
const PLAIN: Record<string, string> = { txt: 'text/plain', md: 'text/markdown', csv: 'text/csv' };

export const DOC_EXTENSIONS = ['pdf', ...Object.keys(ZIP), ...Object.keys(OLE), ...Object.keys(PLAIN)];

const starts = (b: Buffer, sig: number[]) => sig.every((x, i) => b[i] === x);

function isUtf8Text(b: Buffer): boolean {
  if (b.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

/** Tipo del documento, o null se non è tra quelli ammessi. */
export function detectDocument(buf: Buffer, fileName: string): DocType | null {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  if (starts(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { ext: 'pdf', mime: 'application/pdf', text: 'pdf', inline: true }; // %PDF-
  if (starts(buf, [0x50, 0x4b, 0x03, 0x04]) && ZIP[ext]) return { ext, mime: ZIP[ext]!, text: null, inline: false };
  if (starts(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) && OLE[ext]) return { ext, mime: OLE[ext]!, text: null, inline: false };
  if (PLAIN[ext] && isUtf8Text(buf)) return { ext, mime: `${PLAIN[ext]}; charset=utf-8`, text: 'plain', inline: true };
  return null;
}

/** Nome mostrato e usato al download: senza cartelle né caratteri di controllo, lunghezza limitata. */
export function cleanFileName(name: string, ext: string): string {
  const base = path.basename(name.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f"<>|]/g, '').trim();
  const stem = base.replace(/\.[^.]*$/, '').slice(0, 120) || 'documento';
  return `${stem}.${ext}`;
}

/** Content-Disposition con il nome originale (anche accentato, RFC 5987) e un'alternativa ASCII. */
export function contentDisposition(name: string, inline: boolean): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

const MAX_TEXT = 100_000;

/** Testo pulito per la ricerca: righe vuote e spazi in eccesso via. */
export function cleanText(text: string): string {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_TEXT);
}
