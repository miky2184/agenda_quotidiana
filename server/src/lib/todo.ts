import type { PMNode } from './extract.js';

/** `#todo` in qualsiasi combinazione di maiuscole (regex del PRD). */
export const TODO_RE = /(?:^|\s)#todo\b/i;
const TODO_STRIP_RE = /(^|\s)#todo\b/gi;

export interface TodoBlock {
  blockId: string;
  title: string;
  position: number;
}

/** Testo "ripulito" per il titolo dell'attività: senza #todo e spazi doppi. */
export function cleanTodoTitle(text: string): string {
  return text.replace(TODO_STRIP_RE, '$1').replace(/\s+/g, ' ').trim().slice(0, 500);
}

/** Blocchi di testo (paragrafi/titoli, anche dentro elenchi) che contengono #todo. */
export function extractTodoBlocks(doc: PMNode): TodoBlock[] {
  const out: TodoBlock[] = [];
  const seen = new Set<string>();
  const textOf = (n: PMNode): string =>
    n.type === 'text' ? (n.text ?? '') : n.type === 'hardBreak' ? ' ' : (n.content ?? []).map(textOf).join('');
  const walk = (n: PMNode) => {
    if ((n.type === 'paragraph' || n.type === 'heading') && typeof n.attrs?.blockId === 'string') {
      const text = textOf(n);
      const id = n.attrs.blockId as string;
      if (TODO_RE.test(text) && !seen.has(id)) {
        const title = cleanTodoTitle(text);
        if (title) {
          seen.add(id);
          out.push({ blockId: id, title, position: out.length });
        }
      }
      return;
    }
    n.content?.forEach(walk);
  };
  walk(doc);
  return out;
}
