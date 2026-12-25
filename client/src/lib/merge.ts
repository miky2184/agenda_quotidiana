import type { JSONContent } from '@tiptap/react';
import { uuid } from './uuid';

/**
 * Unione a tre vie di due versioni di una pagina, riga per riga (blocchi con `blockId`):
 *  - base   = ultima versione confermata dal server su questo dispositivo;
 *  - local  = quello che c'è adesso nell'editor (anche ciò che si sta scrivendo);
 *  - remote = la versione salvata nel frattempo da un altro dispositivo.
 *
 * Regola d'oro: quello che c'è in `local` non si perde mai.
 *  - riga cambiata solo da una parte → vince quella modifica;
 *  - riga cambiata da entrambe → resta la propria e subito sotto si aggiunge quella dell'altro dispositivo
 *    (se una è solo il seguito dell'altra, resta la più lunga);
 *  - riga nuova sull'altro dispositivo → si inserisce dopo la riga che la precede là;
 *  - riga cancellata da una parte e non toccata dall'altra → resta cancellata;
 *  - riga cancellata qui ma modificata là (o viceversa) → si tiene.
 * Gli elenchi si uniscono voce per voce.
 */

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);
const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

/** JSON con chiavi ordinate: Postgres (jsonb) e l'editor non usano lo stesso ordine. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export const sameDoc = (a: JSONContent | null | undefined, b: JSONContent | null | undefined) => canonical(a) === canonical(b);

function firstBlockId(n: JSONContent): string | null {
  const id = n.attrs?.blockId;
  if (typeof id === 'string' && id) return id;
  for (const c of n.content ?? []) {
    const r = firstBlockId(c);
    if (r) return r;
  }
  return null;
}

function blockIds(n: JSONContent, out: string[] = []): string[] {
  const id = n.attrs?.blockId;
  if (typeof id === 'string' && id) out.push(id);
  for (const c of n.content ?? []) blockIds(c, out);
  return out;
}

/** Senza blockId: due versioni che differiscono solo per gli id assegnati dall'editor sono la stessa. */
function stripIds(n: JSONContent): JSONContent {
  const out: JSONContent = { ...n };
  if (n.attrs && 'blockId' in n.attrs) {
    const { blockId: _drop, ...rest } = n.attrs;
    if (Object.keys(rest).length) out.attrs = rest;
    else delete out.attrs;
  }
  if (n.content) out.content = n.content.map(stripIds);
  return out;
}

/**
 * Chiave stabile di un blocco nella sua lista (con contatore per i blocchi senza id identici).
 * Un elenco non ha un id suo: la chiave viene dalla sua prima voce. `listKeys` (voce → chiave dell'elenco
 * in `local`) fa riconoscere lo stesso elenco anche se dall'altra parte la prima voce è stata tolta o spostata.
 */
function keyed(nodes: JSONContent[], listKeys?: Map<string, string>): { key: string; node: JSONContent }[] {
  const seen = new Map<string, number>();
  const taken = new Set<string>();
  return nodes.map((node) => {
    let base: string;
    if (typeof node.attrs?.blockId === 'string' && node.attrs.blockId) base = `b:${node.attrs.blockId}`;
    else if (node.type === 'sketch' && typeof node.attrs?.sketchId === 'string') base = `s:${node.attrs.sketchId}`;
    else if (LISTS.has(node.type ?? '') && firstBlockId(node)) {
      const shared = listKeys && blockIds(node).map((id) => listKeys.get(`${node.type}:${id}`)).find((k) => k && !taken.has(k));
      base = shared ?? `l:${node.type}:${firstBlockId(node)}`;
      taken.add(base);
    } else base = `h:${canonical(node)}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { key: n ? `${base}#${n}` : base, node };
  });
}

/** Copia con nuovi blockId (per affiancare la versione dell'altro dispositivo senza id duplicati). */
function withFreshIds(n: JSONContent): JSONContent {
  const out: JSONContent = { ...n };
  if (n.attrs && typeof n.attrs.blockId === 'string') out.attrs = { ...n.attrs, blockId: uuid() };
  if (n.content) out.content = n.content.map(withFreshIds);
  return out;
}

function textOf(n: JSONContent): string {
  return (n.text ?? '') + (n.content ?? []).map(textOf).join('');
}

/**
 * Stessa riga cambiata da entrambe le parti, ma una versione è solo il seguito dell'altra
 * (si è continuato a scrivere): basta la più lunga, che contiene già l'altra.
 */
function continuation(ln: JSONContent, r: JSONContent): JSONContent | null {
  if (ln.type !== r.type || canonical(ln.attrs) !== canonical(r.attrs) || LISTS.has(ln.type ?? '')) return null;
  const a = textOf(ln);
  const b = textOf(r);
  if (!a || !b) return null;
  if (a.startsWith(b)) return ln;
  if (b.startsWith(a)) return r;
  return null;
}

function mergeSeq(base: JSONContent[], local: JSONContent[], remote: JSONContent[]): JSONContent[] {
  const L = keyed(local);
  const listKeys = new Map<string, string>();
  for (const { key, node } of L) {
    if (key.startsWith('l:')) for (const id of blockIds(node)) listKeys.set(`${node.type}:${id}`, key);
  }
  const B = new Map(keyed(base, listKeys).map((x) => [x.key, x.node]));
  const R = keyed(remote, listKeys);
  const Lkeys = new Set(L.map((x) => x.key));
  const Rmap = new Map(R.map((x) => [x.key, x.node]));
  const eq = (a: JSONContent | undefined, b: JSONContent | undefined) => a !== undefined && b !== undefined && canonical(a) === canonical(b);

  const out: { key: string; node: JSONContent }[] = [];
  for (const { key, node: ln } of L) {
    const b = B.get(key);
    const r = Rmap.get(key);
    if (r === undefined) {
      if (b !== undefined && eq(ln, b)) continue; // cancellata là, qui intatta → via
      out.push({ key, node: ln }); // nuova qui, o modificata qui → resta
      continue;
    }
    if (eq(ln, r) || (b !== undefined && eq(r, b))) out.push({ key, node: ln });
    else if (b !== undefined && eq(ln, b)) out.push({ key, node: r });
    else if (LISTS.has(ln.type ?? '') && ln.type === r.type) {
      out.push({ key, node: { ...ln, content: mergeSeq(b?.content ?? [], ln.content ?? [], r.content ?? []) } });
    } else if (continuation(ln, r)) {
      out.push({ key, node: continuation(ln, r)! });
    } else {
      out.push({ key, node: ln });
      out.push({ key: `${key}~remote`, node: withFreshIds(r) });
    }
  }

  // Righe presenti solo sull'altro dispositivo.
  R.forEach(({ key, node: rn }, i) => {
    if (Lkeys.has(key)) return;
    const b = B.get(key);
    if (b !== undefined && eq(rn, b)) return; // cancellata qui, là intatta → resta cancellata
    if (b === undefined && rn.type === 'paragraph' && !rn.content?.length) return; // riga vuota nuova là: inutile
    // Dopo la riga che la precede sull'altro dispositivo (se c'è anche qui), altrimenti in cima.
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const idx = out.findIndex((x) => x.key === R[j]!.key);
      if (idx >= 0) {
        at = idx + 1;
        while (out[at]?.key === `${R[j]!.key}~remote`) at++;
        break;
      }
    }
    out.splice(at, 0, { key, node: rn });
  });
  return out.map((x) => x.node);
}

export function mergeDocs(base: JSONContent | null | undefined, local: JSONContent, remote: JSONContent): JSONContent {
  if (sameDoc(local, remote)) return local;
  const b = base ?? EMPTY_DOC;
  if (sameDoc(b, remote)) return local; // l'altro dispositivo non ha cambiato niente
  if (sameDoc(b, local)) return remote; // qui non si è cambiato niente
  if (sameDoc(stripIds(b), stripIds(local))) return remote; // qui l'editor ha solo assegnato gli id alle righe
  const content = mergeSeq(b.content ?? [], local.content ?? [], remote.content ?? []);
  return { ...local, content: content.length ? content : [{ type: 'paragraph' }] };
}
