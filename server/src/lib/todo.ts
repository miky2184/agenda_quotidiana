import type { PMNode } from './extract.js';
import { DEFAULT_TAGS, tagRegex } from './userTags.js';
import { parseDueDate } from './dueDate.js';

/** `#todo` (o i tag attività scelti dall'utente) in qualsiasi combinazione di maiuscole. */

export interface TodoBlock {
  blockId: string;
  title: string;
  position: number;
  /** Scadenza scritta nella frase ("entro il 31/1"), se si è passato il giorno della pagina. */
  dueDate?: string | null;
}

/** Testo "ripulito" per il titolo dell'attività: senza il tag attività e spazi doppi. */
export function cleanTodoTitle(text: string, tags: readonly string[] = DEFAULT_TAGS.todo): string {
  const re = tagRegex(tags, true);
  return (re ? text.replace(re, '$1') : text).replace(/\s+/g, ' ').trim().slice(0, 500);
}

/** Blocchi di testo (paragrafi/titoli, anche dentro elenchi) che contengono un tag attività. */
export function extractTodoBlocks(doc: PMNode, tags: readonly string[] = DEFAULT_TAGS.todo, pageDate?: string): TodoBlock[] {
  const out: TodoBlock[] = [];
  const re = tagRegex(tags);
  if (!re) return out;
  const seen = new Set<string>();
  const textOf = (n: PMNode): string =>
    n.type === 'text' ? (n.text ?? '') : n.type === 'hardBreak' ? ' ' : (n.content ?? []).map(textOf).join('');
  const walk = (n: PMNode) => {
    if ((n.type === 'paragraph' || n.type === 'heading') && typeof n.attrs?.blockId === 'string') {
      const text = textOf(n);
      const id = n.attrs.blockId as string;
      if (re.test(text) && !seen.has(id)) {
        let title = cleanTodoTitle(text, tags);
        let dueDate: string | null = null;
        if (pageDate) {
          const due = parseDueDate(title, pageDate);
          if (due) ({ dueDate, title } = due);
        }
        if (title) {
          seen.add(id);
          out.push({ blockId: id, title, position: out.length, ...(pageDate && { dueDate }) });
        }
      }
      return;
    }
    n.content?.forEach(walk);
  };
  walk(doc);
  return out;
}
