/**
 * Regex di #tag e @menzioni — allineate con server/src/lib/extract.ts.
 * Nel testo resta la grafia originale; confronti e raggruppamenti sono case-insensitive.
 */
export const TAG_RE = /(?:^|[\s([{"'«“])#([\p{L}\p{N}_][\p{L}\p{N}_-]*)/gu;
export const MENTION_RE = /(?:^|[\s([{"'«“])@([\p{L}\p{N}_][\p{L}\p{N}_.-]*)/gu;

export function normalizeToken(s: string): string {
  return s.replace(/[._-]+$/u, '').normalize('NFC').toLocaleLowerCase('it-IT');
}
