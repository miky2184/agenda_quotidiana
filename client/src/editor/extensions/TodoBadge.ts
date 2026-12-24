import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { tagPrefs, tagRegex } from '../../lib/tagPrefs';

export interface TodoBadgeStorage {
  /** blockId → attività collegata */
  tasks: Map<string, { id: string; done: boolean }>;
  onToggle: ((taskId: string) => void) | null;
}

declare module '@tiptap/core' {
  interface Storage {
    todoBadge: TodoBadgeStorage;
  }
}

export const todoBadgeKey = new PluginKey('todoBadge');

function build(doc: PMNode, storage: TodoBadgeStorage): DecorationSet {
  if (!storage.tasks.size) return DecorationSet.empty;
  const re = tagRegex(tagPrefs.get().todo, true);
  if (!re) return DecorationSet.empty;
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const task = storage.tasks.get(node.attrs.blockId as string);
    if (!task) return false;
    node.forEach((child, offset) => {
      if (!child.isText) return;
      for (const m of child.text!.matchAll(re)) {
        const from = pos + 1 + offset + m.index! + m[1]!.length;
        decos.push(
          Decoration.inline(from, from + m[2]!.length, {
            class: `todo-chip${task.done ? ' todo-done' : ''}`,
            'data-task-id': task.id,
            title: task.done ? 'Completata — tocca per riaprire' : 'Tocca per segnare come fatta',
          }),
        );
      }
    });
    return false;
  });
  return DecorationSet.create(doc, decos);
}

/**
 * Badge #todo sincronizzato con la checklist: completata → "✓ #todo" verde tenue
 * (il testo non viene mai toccato); toccare il badge inverte lo stato dell'attività.
 */
export const TodoBadge = Extension.create<object, TodoBadgeStorage>({
  name: 'todoBadge',
  addStorage() {
    return { tasks: new Map(), onToggle: null };
  },
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: todoBadgeKey,
        state: {
          init: (_, { doc }) => build(doc, storage),
          apply: (tr, old) => (tr.docChanged || tr.getMeta(todoBadgeKey) ? build(tr.doc, storage) : old.map(tr.mapping, tr.doc)),
        },
        props: {
          decorations: (state) => todoBadgeKey.getState(state),
          handleDOMEvents: {
            mousedown: (_view, event) => {
              const el = (event.target as HTMLElement).closest?.('.todo-chip[data-task-id]');
              if (!el) return false;
              event.preventDefault();
              storage.onToggle?.(el.getAttribute('data-task-id')!);
              return true;
            },
          },
        },
      }),
    ];
  },
});
