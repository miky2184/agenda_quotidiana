import type { PMNode } from './types';

/**
 * Contenuti privati esclusi dalla stampa: `#noprint` / `#privato`, case-insensitive.
 * Stessa regex in server/src/lib/noprint.ts — tenerle allineate.
 */
export const NOPRINT_RE = /(?:^|\s)#(noprint|privato)\b/i;

export const isNoPrint = (text: string | null | undefined): boolean => !!text && NOPRINT_RE.test(text);

/** Testo semplice di un nodo ProseMirror (a capo → spazio). */
export function nodeText(node: PMNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return ' ';
  return (node.content ?? []).map(nodeText).join('');
}
