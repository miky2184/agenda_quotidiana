import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion';
import { api } from '../../lib/api';
import { normalizeToken } from '../../lib/tags';

interface Item {
  value: string;
  uses: number;
  isNew?: boolean;
}

type Kind = 'tag' | 'mention';

async function fetchItems(kind: Kind, query: string): Promise<Item[]> {
  const q = normalizeToken(query);
  let items: Item[] = [];
  try {
    const res = await api<{ items: Item[] }>(`/api/tags?kind=${kind}&q=${encodeURIComponent(q)}`);
    items = res.items;
  } catch {
    /* offline: nessun suggerimento */
  }
  if (q && !items.some((i) => i.value === q)) items.push({ value: q, uses: 0, isNew: true });
  return items;
}

interface MenuOptions<T> {
  empty: string;
  label: (item: T) => string;
  hint: (item: T) => string;
}

/** Menu leggero in DOM puro (nessun re-render React durante la digitazione). */
export function createMenu<T>({ empty: emptyText, label: labelOf, hint: hintOf }: MenuOptions<T>) {
  let el: HTMLDivElement | null = null;
  let items: T[] = [];
  let selected = 0;
  let pick: ((item: T) => void) | null = null;

  const render = () => {
    if (!el) return;
    el.replaceChildren();
    el.setAttribute('role', 'listbox');
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = emptyText;
      el.append(empty);
      return;
    }
    items.forEach((item, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(i === selected));
      const label = document.createElement('span');
      label.textContent = labelOf(item);
      const uses = document.createElement('span');
      uses.className = 'uses';
      uses.textContent = hintOf(item);
      b.append(label, uses);
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        pick?.(item);
      });
      el!.append(b);
    });
  };

  const position = (rect: DOMRect | null | undefined) => {
    if (!el || !rect) return;
    const vv = window.visualViewport;
    const vh = vv ? vv.height + vv.offsetTop : window.innerHeight;
    const menuH = el.offsetHeight || 160;
    const below = rect.bottom + 6;
    el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 300))}px`;
    el.style.top = `${below + menuH > vh ? Math.max(8, rect.top - menuH - 6) : below}px`;
  };

  return {
    onStart(props: SuggestionProps<T>) {
      el = document.createElement('div');
      el.className = 'suggest-menu';
      document.body.append(el);
      this.onUpdate(props);
    },
    onUpdate(props: SuggestionProps<T>) {
      items = props.items;
      selected = 0;
      pick = (item) => props.command(item);
      render();
      position(props.clientRect?.());
    },
    onKeyDown({ event }: SuggestionKeyDownProps) {
      if (!items.length) return event.key === 'Escape';
      if (event.key === 'ArrowDown') {
        selected = (selected + 1) % items.length;
        render();
        return true;
      }
      if (event.key === 'ArrowUp') {
        selected = (selected - 1 + items.length) % items.length;
        render();
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        pick?.(items[selected]!);
        return true;
      }
      return event.key === 'Escape';
    },
    onExit() {
      el?.remove();
      el = null;
    },
  };
}

function suggestionPlugin(editor: import('@tiptap/core').Editor, kind: Kind) {
  const sigil = kind === 'tag' ? '#' : '@';
  return Suggestion<Item, Item>({
    editor,
    pluginKey: new PluginKey(`suggest-${kind}`),
    char: sigil,
    allowedPrefixes: [' ', '(', '[', '"', "'", '«', '“'],
    decorationClass: 'suggest-active',
    debounce: 120,
    items: ({ query }) => fetchItems(kind, query),
    command: ({ editor, range, props }) => {
      editor.chain().focus().insertContentAt(range, `${sigil}${props.value} `).run();
    },
    render: () =>
      createMenu<Item>({
        empty: kind === 'tag' ? 'Scrivi un tag…' : 'Scrivi un nome…',
        label: (i) => `${sigil}${i.value}`,
        hint: (i) => (i.isNew ? 'nuovo' : String(i.uses)),
      }),
  });
}

/** Autocomplete per #tag e @menzioni, alimentato dai tag già usati dall'utente. */
export const TagSuggestion = Extension.create({
  name: 'tagSuggestion',
  addProseMirrorPlugins() {
    return [suggestionPlugin(this.editor, 'tag'), suggestionPlugin(this.editor, 'mention')];
  },
});
