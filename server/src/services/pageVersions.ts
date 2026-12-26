import { sql } from 'drizzle-orm';
import type { db } from '../db/client.js';
import type { PMNode } from '../lib/extract.js';

type Exec = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Cronologia delle pagine. A ogni salvataggio si decide se conservare la versione che sta per essere
 * sostituita:
 * - all'inizio di ogni sessione di scrittura (nessuna versione negli ultimi 10 minuti): così si può
 *   tornare a com'era la pagina prima di ogni "giro" di modifiche;
 * - quando sparisce una parte consistente del testo (cancellazione, unione andata storta), anche
 *   dentro i 10 minuti, ma non più di una volta al minuto;
 * - prima di un ripristino, per poterlo annullare.
 * Si tengono le ultime 50 versioni di ogni giorno.
 */
export const VERSION_GAP_MS = 10 * 60_000;
export const DELETION_GAP_MS = 60_000;
export const MAX_VERSIONS = 50;

export type VersionReason = 'auto' | 'deletion' | 'restore';

/** Pagina senza nulla da conservare: solo paragrafi vuoti (niente testo, foto, schizzi, luoghi…). */
export function isEmptyDoc(doc: PMNode | null | undefined): boolean {
  const content = doc?.content ?? [];
  return content.every((n) => n.type === 'paragraph' && !(n.content?.length));
}

export interface SnapshotInput {
  /** Versione attualmente salvata (quella che verrebbe sostituita). */
  prevJson: PMNode | null;
  prevText: string;
  nextText: string;
  /** Il nuovo documento è identico a quello salvato. */
  unchanged: boolean;
  /** Ultima versione conservata di questo giorno. */
  lastAt: Date | null;
  /** L'ultima versione conservata è già identica a quella salvata. */
  lastSame: boolean;
  now: Date;
}

/** Motivo per cui conservare la versione salvata prima di sostituirla, o null se non serve. */
export function snapshotReason(p: SnapshotInput): VersionReason | null {
  if (!p.prevJson || isEmptyDoc(p.prevJson) || p.unchanged || p.lastSame) return null;
  const since = p.lastAt ? p.now.getTime() - p.lastAt.getTime() : Infinity;
  if (since >= VERSION_GAP_MS) return 'auto';
  const prevLen = p.prevText.trim().length;
  const lost = prevLen - p.nextText.trim().length;
  if (lost >= Math.max(80, prevLen * 0.3) && since >= DELETION_GAP_MS) return 'deletion';
  return null;
}

/** Riga di `daily_pages` bloccata (FOR UPDATE) con quello che serve a decidere la versione. */
export type LockedPage = {
  content_json: unknown;
  content_text: string;
  updated_at: Date;
  same: boolean;
  unchanged: boolean;
  last_at: Date | string | null;
  last_same: boolean | null;
};

/**
 * Blocca la pagina e legge lo stato per il controllo di versione (`same`: il client ha scritto sulla
 * versione attuale) e per la cronologia. Nessuna riga se la pagina non esiste.
 */
export async function lockPage(tx: Exec, userId: string, date: string, opts: { base?: string | null; doc?: unknown }): Promise<LockedPage | undefined> {
  const same = opts.base ? sql`date_trunc('milliseconds', p.updated_at) = ${opts.base}::timestamptz` : sql`false`;
  const unchanged = opts.doc !== undefined ? sql`p.content_json = ${JSON.stringify(opts.doc)}::jsonb` : sql`false`;
  const rows = await tx.execute<LockedPage>(sql`
    SELECT p.content_json, p.content_text, p.updated_at, ${same} AS same, ${unchanged} AS unchanged,
           v.created_at AS last_at, (v.content_json = p.content_json) AS last_same
    FROM daily_pages p
    LEFT JOIN LATERAL (
      SELECT created_at, content_json FROM page_versions
      WHERE user_id = p.user_id AND page_date = p.page_date
      ORDER BY created_at DESC LIMIT 1
    ) v ON true
    WHERE p.user_id = ${userId} AND p.page_date = ${date}
    FOR UPDATE OF p`);
  return [...rows][0];
}

/** Conserva la versione salvata della pagina e sfoltisce le più vecchie. */
export async function saveVersion(tx: Exec, userId: string, date: string, page: LockedPage, reason: VersionReason): Promise<void> {
  await tx.execute(sql`
    INSERT INTO page_versions (user_id, page_date, content_json, content_text, reason)
    VALUES (${userId}, ${date}, ${JSON.stringify(page.content_json)}::jsonb, ${page.content_text}, ${reason})`);
  await tx.execute(sql`
    DELETE FROM page_versions WHERE id IN (
      SELECT id FROM page_versions WHERE user_id = ${userId} AND page_date = ${date}
      ORDER BY created_at DESC OFFSET ${MAX_VERSIONS})`);
}

export interface DiffLine {
  op: 'same' | 'add' | 'del';
  text: string;
}

/**
 * Differenze riga per riga tra due testi (sottosequenza comune più lunga): `del` = c'era nella
 * versione vecchia e ora no, `add` = c'è ora e prima no. null se i testi sono troppo lunghi.
 */
export function lineDiff(before: string, after: string, maxCells = 4_000_000): DiffLine[] | null {
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  // Inizio e fine comuni fuori dal calcolo: di solito cambia solo un tratto.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;
  if (n * m > maxCells) return null;
  // lcs[i][j] = lunghezza della sottosequenza comune di midA[i:] e midB[j:]
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = midA[i] === midB[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = a.slice(0, start).map((text) => ({ op: 'same', text }));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      out.push({ op: 'same', text: midA[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push({ op: 'del', text: midA[i++]! });
    else out.push({ op: 'add', text: midB[j++]! });
  }
  while (i < n) out.push({ op: 'del', text: midA[i++]! });
  while (j < m) out.push({ op: 'add', text: midB[j++]! });
  for (const text of a.slice(endA)) out.push({ op: 'same', text });
  return out;
}
