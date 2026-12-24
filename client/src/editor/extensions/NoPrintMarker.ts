import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { isNoPrint } from '../../lib/noprint';

/** Meta con questa chiave = ricalcola (tag "non stampare" cambiati nelle Impostazioni). */
export const noPrintMarkerKey = new PluginKey('noPrintMarker');
const key = noPrintMarkerKey;

// Stampante barrata (disegno in stile lucide).
const ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>' +
  '<path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/><path d="m2 2 20 20"/></svg>';

function build(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (isNoPrint(node.textContent)) {
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'print-hidden' }));
      decos.push(
        Decoration.widget(
          pos + node.nodeSize - 1,
          () => {
            const el = document.createElement('span');
            el.className = 'noprint-mark';
            el.contentEditable = 'false';
            el.title = 'Riga privata: non viene stampata';
            el.setAttribute('role', 'img');
            el.setAttribute('aria-label', 'Non stampata');
            el.innerHTML = ICON;
            return el;
          },
          { side: 1, key: 'noprint', ignoreSelection: true },
        ),
      );
    }
    return false;
  });
  return DecorationSet.create(doc, decos);
}

/**
 * Righe con un tag "non stampare" o "privato" (default #noprint / #privato, qualsiasi maiuscola): icona stampante barrata a fine riga
 * e classe .print-hidden. In stampa il server le omette comunque.
 */
export const NoPrintMarker = Extension.create({
  name: 'noPrintMarker',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        state: {
          init: (_, { doc }) => build(doc),
          apply: (tr, old) => (tr.docChanged || tr.getMeta(key) ? build(tr.doc) : old.map(tr.mapping, tr.doc)),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});
