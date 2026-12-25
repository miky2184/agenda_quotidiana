/**
 * Estrazione dal documento Tiptap/ProseMirror (JSON) di:
 *  - testo semplice (per la Full-Text Search),
 *  - #tag e @menzioni normalizzati in minuscolo e deduplicati.
 * Nel documento resta la grafia originale; qui si normalizza (case-insensitive).
 * NB: le stesse regex sono in client/src/lib/tags.ts — tenerle allineate.
 */

// Prefisso: inizio riga, spazio o parentesi/virgolette (evita email come a@b.it e "C#").
export const TAG_RE = /(?:^|[\s([{"'«“])#([\p{L}\p{N}_][\p{L}\p{N}_-]*)/gu;
export const MENTION_RE = /(?:^|[\s([{"'«“])@([\p{L}\p{N}_][\p{L}\p{N}_.-]*)/gu;

export interface PMNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: PMNode[];
}

const BLOCK_TYPES = new Set(['paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'taskItem', 'horizontalRule']);

function trimEnd(s: string): string {
  return s.replace(/[._-]+$/u, '');
}

export function normalizeToken(s: string): string {
  return trimEnd(s).normalize('NFC').toLocaleLowerCase('it-IT');
}

export function extractMatches(text: string, re: RegExp): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(re)) {
    const t = normalizeToken(m[1]!);
    if (t) out.add(t);
  }
  return [...out];
}

/** Testo del documento: un blocco per riga (paragrafi, titoli, voci di elenco). */
export function docToText(doc: PMNode): string {
  const lines: string[] = [];
  let current = '';
  const walk = (node: PMNode) => {
    if (node.type === 'text') {
      current += node.text ?? '';
      return;
    }
    if (node.type === 'hardBreak') {
      current += '\n';
      return;
    }
    const isBlock = node.type ? BLOCK_TYPES.has(node.type) : false;
    if (isBlock && current) {
      lines.push(current);
      current = '';
    }
    node.content?.forEach(walk);
    if (isBlock && current) {
      lines.push(current);
      current = '';
    }
  };
  walk(doc);
  if (current) lines.push(current);
  return lines.map((l) => l.trim()).filter(Boolean).join('\n');
}

export function extractFromDoc(doc: PMNode): { text: string; tags: string[]; mentions: string[] } {
  const text = docToText(doc);
  return { text, tags: extractMatches(text, TAG_RE), mentions: extractMatches(text, MENTION_RE) };
}

/** Collegamenti tra date: [[YYYY-MM-DD]] (stessa regex in client/src/lib/tags.ts). */
export const LINK_RE = /\[\[(\d{4}-\d{2}-\d{2})\]\]/g;

export function extractLinks(text: string, selfDate: string, isValid: (d: string) => boolean): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(LINK_RE)) if (m[1] !== selfDate && isValid(m[1]!)) out.add(m[1]!);
  return [...out];
}

export interface TextBlock {
  blockId: string | null;
  /** Nodo testuale (paragraph/heading/codeBlock) così com'è nel documento, per il rendering. */
  node: PMNode;
  text: string;
  /** Solo per le voci di checklist. */
  checked?: boolean;
}

/** Tutti i blocchi di testo del documento, in ordine (le voci di checklist portano lo stato). */
export function textBlocks(doc: PMNode): TextBlock[] {
  const out: TextBlock[] = [];
  const walk = (node: PMNode, checked?: boolean) => {
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'codeBlock') {
      const text = docToText({ type: 'doc', content: [node] });
      if (text) out.push({ blockId: (node.attrs?.blockId as string) ?? null, node, text, ...(checked !== undefined && { checked }) });
      return;
    }
    const c = node.type === 'taskItem' ? Boolean(node.attrs?.checked) : checked;
    node.content?.forEach((child) => walk(child, c));
  };
  walk(doc);
  return out;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Id dei luoghi citati (testo con il mark "place"). */
export function extractPlaceIds(doc: PMNode): string[] {
  const out = new Set<string>();
  const walk = (n: PMNode) => {
    for (const m of n.marks ?? []) {
      const id = m.type === 'place' ? m.attrs?.placeId : undefined;
      if (typeof id === 'string' && UUID_RE.test(id)) out.add(id.toLowerCase());
    }
    n.content?.forEach(walk);
  };
  walk(doc);
  return [...out];
}

/** Il blocco contiene un luogo (per i paragrafi da mostrare nella scheda del luogo). */
export function nodeHasPlace(n: PMNode, placeId: string): boolean {
  if (n.marks?.some((m) => m.type === 'place' && typeof m.attrs?.placeId === 'string' && m.attrs.placeId.toLowerCase() === placeId)) return true;
  return n.content?.some((c) => nodeHasPlace(c, placeId)) ?? false;
}
