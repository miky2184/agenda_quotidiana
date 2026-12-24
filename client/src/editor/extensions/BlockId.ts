import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { uuid } from '../../lib/uuid';

/** Blocchi che ricevono un identificativo stabile (servirà a #todo, promemoria, Dossier). */
export const BLOCK_TYPES = ['paragraph', 'heading', 'listItem', 'taskItem', 'blockquote', 'codeBlock'];
const BLOCK_SET = new Set(BLOCK_TYPES);
export const blockIdPluginKey = new PluginKey('blockId');
export const BLOCK_ID_META = 'blockIdAssign';

/** Assegna un UUID ai blocchi senza id o con id duplicato (split, copia/incolla). */
export function assignBlockIds(state: EditorState): Transaction | null {
  const seen = new Set<string>();
  const tr = state.tr;
  let changed = false;
  state.doc.descendants((node, pos) => {
    if (!BLOCK_SET.has(node.type.name)) return true;
    const id = node.attrs.blockId as string | null;
    if (!id || seen.has(id)) {
      const fresh = uuid();
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, blockId: fresh });
      seen.add(fresh);
      changed = true;
    } else {
      seen.add(id);
    }
    return true;
  });
  if (!changed) return null;
  return tr.setMeta('addToHistory', false).setMeta(BLOCK_ID_META, true);
}

export const BlockId = Extension.create({
  name: 'blockId',

  addGlobalAttributes() {
    return [
      {
        types: BLOCK_TYPES,
        attributes: {
          blockId: {
            default: null,
            keepOnSplit: false,
            parseHTML: (el) => el.getAttribute('data-block-id'),
            renderHTML: (attrs) => (attrs.blockId ? { 'data-block-id': attrs.blockId } : {}),
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockIdPluginKey,
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          return assignBlockIds(state);
        },
      }),
    ];
  },
});
