import type { PMNode } from './extract.js';

/**
 * Contenuto di un modello di pagina, pulito prima di salvarlo:
 * - niente schizzi: appartengono a un giorno preciso e verrebbero eliminati con la pulizia notturna;
 * - niente identificativi di riga (blockId): ogni giorno che usa il modello deve averne di nuovi,
 *   altrimenti attività e promemoria legati alle righe si confonderebbero tra un giorno e l'altro.
 * Restituisce null se il documento non è valido o è troppo annidato.
 */
export function cleanTemplateDoc(doc: PMNode, maxDepth = 30): PMNode | null {
  let invalid = false;
  const walk = (node: PMNode, depth: number): PMNode | null => {
    if (depth > maxDepth || !node || typeof node !== 'object' || typeof node.type !== 'string') {
      invalid = true;
      return null;
    }
    if (node.type === 'sketch') return null;
    const out: PMNode = { ...node };
    if (node.attrs && 'blockId' in node.attrs) {
      const { blockId: _drop, ...rest } = node.attrs as Record<string, unknown>;
      if (Object.keys(rest).length) out.attrs = rest;
      else delete out.attrs;
    }
    if (Array.isArray(node.content)) {
      const kids: PMNode[] = [];
      for (const child of node.content) {
        const c = walk(child, depth + 1);
        if (c) kids.push(c);
      }
      out.content = kids;
    }
    return out;
  };
  if (doc?.type !== 'doc') return null;
  const cleaned = walk(doc, 0);
  if (!cleaned || invalid) return null;
  if (!cleaned.content?.length) cleaned.content = [{ type: 'paragraph' }];
  return cleaned;
}
