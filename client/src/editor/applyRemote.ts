import type { Editor, JSONContent } from '@tiptap/react';
import { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';

/**
 * Applica solo il tratto che cambia (inizio e fine comuni restano intatti): il cursore viene
 * rimappato da ProseMirror e la cronologia di "annulla" resta valida per le proprie modifiche.
 */
function applyMinimal(editor: Editor, json: JSONContent): boolean {
  const next = PMNode.fromJSON(editor.schema, json);
  const cur = editor.state.doc;
  const start = cur.content.findDiffStart(next.content);
  if (start === null || start === undefined) return true; // identico
  let { a: endA, b: endB } = cur.content.findDiffEnd(next.content)!;
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  const tr = editor.state.tr.replace(start, endA, next.slice(start, endB));
  tr.setMeta('addToHistory', false).setMeta('preventUpdate', true);
  editor.view.dispatch(tr);
  return true;
}

/**
 * Porta nell'editor una versione unita (modifiche di un altro dispositivo) senza spostare il cursore.
 * Di norma cambia solo il tratto diverso; in ripiego sostituisce tutto e ritrova il cursore nella
 * stessa riga (blockId) e allo stesso punto.
 * Non entra nella cronologia di annulla e non genera un "update" (il salvataggio lo gestisce chi chiama).
 * Restituisce false se ora non si può (editor chiuso o composizione IME in corso, es. tastiera iOS).
 */
export function applyDocKeepingCursor(editor: Editor, json: JSONContent): boolean {
  if (editor.isDestroyed || editor.view.composing) return false;
  try {
    if (applyMinimal(editor, json)) return true;
  } catch {
    // documento non applicabile per differenza (raro): sostituzione completa qui sotto
  }
  const { selection } = editor.state;
  let anchorId: string | null = null;
  let offset = 0;
  const $from = selection.$from;
  for (let d = $from.depth; d > 0; d--) {
    const id = $from.node(d).attrs.blockId as string | null | undefined;
    if (id) {
      anchorId = id;
      offset = selection.from - $from.start(d);
      break;
    }
  }
  const focused = editor.isFocused;
  const scrollY = window.scrollY;

  editor
    .chain()
    .command(({ tr }) => {
      tr.setMeta('addToHistory', false);
      return true;
    })
    .setContent(json, { emitUpdate: false })
    .run();

  if (anchorId) {
    const { doc } = editor.state;
    let target: number | null = null;
    doc.descendants((node, pos) => {
      if (target !== null) return false;
      if (node.attrs.blockId === anchorId && node.isTextblock) {
        target = Math.min(pos + 1 + offset, pos + node.nodeSize - 1);
        return false;
      }
      return true;
    });
    if (target !== null) {
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(doc, target)).setMeta('addToHistory', false).setMeta('preventUpdate', true),
      );
    }
  }
  if (!focused && window.scrollY !== scrollY) window.scrollTo({ top: scrollY });
  return true;
}
