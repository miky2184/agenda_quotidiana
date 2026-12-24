import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface ReminderBadgeStorage {
  /** blockId → promemoria attivo (id + testo del badge). */
  reminders: Map<string, { id: string; label: string }>;
  /** Apre il pannello: promemoria esistente (id) o nuovo per il blocco. */
  onOpen: ((req: { reminderId: string | null; blockId: string; title: string; rect: DOMRect | null }) => void) | null;
}

declare module '@tiptap/core' {
  interface Storage {
    reminderBadge: ReminderBadgeStorage;
  }
}

export const reminderBadgeKey = new PluginKey('reminderBadge');

/** Testo della riga per il titolo del promemoria (senza l'orario "HH:MM —" iniziale). */
export function blockTitle(node: PMNode): string {
  return node.textContent.replace(/^\d{1,2}:\d{2}\s*—\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 300) || 'Promemoria';
}

function build(doc: PMNode, storage: ReminderBadgeStorage): DecorationSet {
  if (!storage.reminders.size) return DecorationSet.empty;
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const r = storage.reminders.get(node.attrs.blockId as string);
    if (r) {
      decos.push(
        Decoration.widget(
          pos + node.nodeSize - 1,
          () => {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = 'reminder-chip';
            el.contentEditable = 'false';
            el.dataset.reminderId = r.id;
            el.dataset.blockId = node.attrs.blockId as string;
            el.textContent = `🔔 ${r.label}`;
            el.setAttribute('aria-label', `Promemoria: ${r.label}`);
            return el;
          },
          { side: 1, key: `rem-${r.id}-${r.label}`, ignoreSelection: true },
        ),
      );
    }
    return false;
  });
  return DecorationSet.create(doc, decos);
}

/** Campanella dalla toolbar: promemoria per la riga in cui si trova il cursore. */
export function openReminderForSelection(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  const node = $from.parent;
  const blockId = node.isTextblock ? (node.attrs.blockId as string | null) : null;
  const storage = editor.storage.reminderBadge;
  if (!blockId || !storage.onOpen) return false;
  const coords = editor.view.coordsAtPos($from.pos);
  const rect = new DOMRect(coords.left, coords.top, 1, coords.bottom - coords.top);
  storage.onOpen({ reminderId: storage.reminders.get(blockId)?.id ?? null, blockId, title: blockTitle(node), rect });
  return true;
}

/** Badge "🔔 28 dic · 12:00" a fine riga, cliccabile; il testo della nota non viene toccato. */
export const ReminderBadge = Extension.create<object, ReminderBadgeStorage>({
  name: 'reminderBadge',
  addStorage() {
    return { reminders: new Map(), onOpen: null };
  },
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: reminderBadgeKey,
        state: {
          init: (_, { doc }) => build(doc, storage),
          apply: (tr, old) => (tr.docChanged || tr.getMeta(reminderBadgeKey) ? build(tr.doc, storage) : old),
        },
        props: {
          decorations: (state) => reminderBadgeKey.getState(state),
          handleDOMEvents: {
            mousedown: (view, event) => {
              const el = (event.target as HTMLElement).closest?.<HTMLElement>('.reminder-chip');
              if (!el) return false;
              event.preventDefault();
              let title = 'Promemoria';
              view.state.doc.descendants((n) => {
                if (n.isTextblock && n.attrs.blockId === el.dataset.blockId) title = blockTitle(n);
                return !n.isTextblock;
              });
              storage.onOpen?.({ reminderId: el.dataset.reminderId!, blockId: el.dataset.blockId!, title, rect: el.getBoundingClientRect() });
              return true;
            },
          },
        },
      }),
    ];
  },
});
