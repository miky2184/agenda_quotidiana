import { docToText, type PMNode } from './extract.js';

/**
 * Contenuti privati esclusi dalla stampa: `#noprint` / `#privato`, in qualsiasi combinazione
 * di maiuscole (regex del PRD). Stessa regex in client/src/lib/noprint.ts — tenerle allineate.
 */
export const NOPRINT_RE = /(?:^|\s)#(noprint|privato)\b/i;

export const isNoPrint = (text: string | null | undefined): boolean => !!text && NOPRINT_RE.test(text);

const TEXTBLOCKS = new Set(['paragraph', 'heading', 'codeBlock']);
const ITEMS = new Set(['listItem', 'taskItem']);
const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

const textOf = (node: PMNode) => docToText({ type: 'doc', content: [node] });

/**
 * Copia del documento senza i blocchi privati:
 *  - paragrafi/titoli/codice con il tag → omessi;
 *  - voce di elenco/checklist la cui riga contiene il tag → omessa con le sue sotto-voci;
 *  - elenchi e citazioni rimasti vuoti → omessi.
 */
export function filterDocForPrint(doc: PMNode): PMNode {
  const walk = (node: PMNode): PMNode | null => {
    if (node.type && TEXTBLOCKS.has(node.type)) return isNoPrint(textOf(node)) ? null : node;
    if (node.type && ITEMS.has(node.type)) {
      const own = (node.content ?? []).filter((c) => c.type && TEXTBLOCKS.has(c.type));
      if (own.some((c) => isNoPrint(textOf(c)))) return null;
    }
    if (!node.content) return node;
    const content = node.content.map(walk).filter((c): c is PMNode => c !== null);
    if (node.type && (LISTS.has(node.type) || ITEMS.has(node.type) || node.type === 'blockquote') && !content.length) return null;
    return { ...node, content };
  };
  return walk(doc) ?? { type: 'doc', content: [] };
}

/** Documento senza testo stampabile (solo righe vuote o righe private). */
export const isEmptyDoc = (doc: PMNode): boolean => docToText(doc).trim() === '';
