import type { PMNode } from './types';
import { hasTag, hiddenTags, tagPrefs } from './tagPrefs';

/**
 * Contenuti esclusi dalla stampa: i tag "non stampare" e "privati" scelti nelle Impostazioni
 * (default `#noprint` / `#privato`), case-insensitive. In stampa li filtra comunque il server.
 */
export const isNoPrint = (text: string | null | undefined): boolean => hasTag(text, hiddenTags(tagPrefs.get()));

/** Testo semplice di un nodo ProseMirror (a capo → spazio). */
export function nodeText(node: PMNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return ' ';
  return (node.content ?? []).map(nodeText).join('');
}
