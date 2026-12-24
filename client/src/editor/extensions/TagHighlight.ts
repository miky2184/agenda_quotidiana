import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { MENTION_RE, TAG_RE, normalizeToken } from '../../lib/tags';

const key = new PluginKey('tagHighlight');

/**
 * Evidenzia #tag e @menzioni senza modificare il testo (la grafia originale resta).
 * Lavora per blocco di testo, così un tag spezzato da formattazioni viene comunque riconosciuto.
 */
function buildDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = '';
    const map: number[] = []; // indice nel testo → posizione nel documento
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (child.isText) {
        for (let i = 0; i < child.text!.length; i++) map.push(start + i);
        text += child.text;
      } else {
        map.push(start);
        text += '\uFFFC';
      }
    });
    const scan = (re: RegExp, cls: string, sigil: '#' | '@') => {
      for (const m of text.matchAll(re)) {
        const raw = m[1]!.replace(/[._-]+$/u, '');
        const from = m.index! + m[0].indexOf(sigil);
        const to = from + 1 + raw.length;
        if (map[from] === undefined || map[to - 1] === undefined) continue;
        decos.push(
          Decoration.inline(map[from]!, map[to - 1]! + 1, {
            class: cls,
            [sigil === '#' ? 'data-tag' : 'data-mention']: normalizeToken(raw),
          }),
        );
      }
    };
    scan(TAG_RE, 'tag-chip', '#');
    scan(MENTION_RE, 'mention-chip', '@');
    return false;
  });
  return DecorationSet.create(doc, decos);
}

export const TagHighlight = Extension.create({
  name: 'tagHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        state: {
          init: (_, { doc }) => buildDecorations(doc),
          apply: (tr, old) => (tr.docChanged ? buildDecorations(tr.doc) : old),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});
