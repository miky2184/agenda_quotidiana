import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { LINK_RE, MENTION_RE, TAG_RE, normalizeToken } from '../../lib/tags';
import { parseISODate } from '../../lib/dates';

export type ChipTarget = { kind: 'tag' | 'mention' | 'date'; value: string };

export interface TagHighlightStorage {
  /** Click su un chip (#tag, @persona, [[data]]): `direct` = Cmd/Ctrl premuto. */
  onChipClick: ((target: ChipTarget, rect: DOMRect, direct: boolean) => void) | null;
}

declare module '@tiptap/core' {
  interface Storage {
    tagHighlight: TagHighlightStorage;
  }
}

const fmtLink = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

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
    for (const m of text.matchAll(LINK_RE)) {
      const d = parseISODate(m[1]!);
      const from = m.index!;
      const to = from + m[0].length;
      if (!d || map[from] === undefined || map[to - 1] === undefined) continue;
      decos.push(Decoration.inline(map[from]!, map[to - 1]! + 1, { class: 'date-link', 'data-date': m[1]!, title: fmtLink.format(d) }));
    }
    return false;
  });
  return DecorationSet.create(doc, decos);
}

export const TagHighlight = Extension.create<object, TagHighlightStorage>({
  name: 'tagHighlight',
  addStorage() {
    return { onChipClick: null };
  },
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key,
        state: {
          init: (_, { doc }) => buildDecorations(doc),
          apply: (tr, old) => (tr.docChanged ? buildDecorations(tr.doc) : old),
        },
        props: {
          decorations: (state) => key.getState(state),
          // Il click lascia comunque il cursore dove serve (si continua a scrivere);
          // con Cmd/Ctrl si apre subito il Dossier o la data.
          handleClick: (_view, _pos, event) => {
            const el = (event.target as HTMLElement).closest?.<HTMLElement>('[data-tag],[data-mention],[data-date]');
            if (!el || el.dataset.taskId || !storage.onChipClick) return false;
            const target: ChipTarget = el.dataset.date
              ? { kind: 'date', value: el.dataset.date }
              : el.dataset.tag
                ? { kind: 'tag', value: el.dataset.tag }
                : { kind: 'mention', value: el.dataset.mention! };
            const direct = event.metaKey || event.ctrlKey;
            storage.onChipClick(target, el.getBoundingClientRect(), direct);
            return direct;
          },
        },
      }),
    ];
  },
});
