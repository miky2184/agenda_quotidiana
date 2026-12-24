import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import { api } from '../../lib/api';
import { addDays, parseISODate, toISODate, todayISO } from '../../lib/dates';
import { createMenu } from './TagSuggestion';

interface DateItem {
  date: string;
  label: string;
  hint: string;
}

const fmtLong = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const describe = (iso: string) => fmtLong.format(parseISODate(iso)!);

/** Interpreta ciò che si digita dopo "[[": 2026-12-20, 20/12, 20/12/2025, 20-12-25, "20 dic"… */
function parseQuery(q: string): string | null {
  const s = q.trim().toLowerCase();
  if (!s) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) return valid(+iso[1]!, +iso[2]!, +iso[3]!);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(s);
  if (dmy) {
    const y = dmy[3] ? (dmy[3].length === 2 ? 2000 + +dmy[3] : +dmy[3]) : new Date().getFullYear();
    return valid(y, +dmy[2]!, +dmy[1]!);
  }
  const months = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  const dm = /^(\d{1,2})\s+([a-zì]{3,})(?:\s+(\d{4}))?$/.exec(s);
  if (dm) {
    const m = months.findIndex((p) => dm[2]!.startsWith(p));
    if (m >= 0) return valid(dm[3] ? +dm[3] : new Date().getFullYear(), m + 1, +dm[1]!);
  }
  return null;
}

function valid(y: number, m: number, d: number): string | null {
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? toISODate(dt) : null;
}

let recentCache: { at: number; dates: string[] } | null = null;

/** Giorni con appunti degli ultimi 60 giorni (in cache per un minuto). */
async function recentDates(): Promise<string[]> {
  if (recentCache && Date.now() - recentCache.at < 60_000) return recentCache.dates;
  const today = todayISO();
  try {
    const r = await api<{ dates: string[] }>(`/api/pages?from=${addDays(today, -60)}&to=${today}`);
    recentCache = { at: Date.now(), dates: r.dates.reverse() };
  } catch {
    recentCache = { at: Date.now(), dates: [] };
  }
  return recentCache.dates;
}

async function items(query: string): Promise<DateItem[]> {
  const today = todayISO();
  const q = query.trim().toLowerCase();
  const out: DateItem[] = [];
  const push = (date: string, label: string, hint = '') => {
    if (!out.some((i) => i.date === date)) out.push({ date, label, hint });
  };
  const parsed = parseQuery(q);
  if (parsed) push(parsed, describe(parsed), parsed);
  const fixed: Array<[string, string]> = [
    [today, 'Oggi'],
    [addDays(today, -1), 'Ieri'],
    [addDays(today, 1), 'Domani'],
  ];
  for (const [d, name] of fixed) if (!q || name.toLowerCase().startsWith(q)) push(d, name, describe(d));
  for (const d of await recentDates()) {
    const label = describe(d);
    if (!q || label.toLowerCase().includes(q) || d.includes(q)) push(d, label, 'con appunti');
    if (out.length >= 8) break;
  }
  return out.slice(0, 8);
}

/** Autocomplete dei collegamenti tra date: digitando "[[" si sceglie un giorno → [[YYYY-MM-DD]]. */
export const DateLinkSuggestion = Extension.create({
  name: 'dateLinkSuggestion',
  addProseMirrorPlugins() {
    return [
      Suggestion<DateItem, DateItem>({
        editor: this.editor,
        pluginKey: new PluginKey('suggest-date'),
        char: '[[',
        allowSpaces: true,
        allowedPrefixes: null,
        decorationClass: 'suggest-active',
        debounce: 80,
        // Non dentro un collegamento già chiuso ([[2026-|12-20]]) e non per frasi lunghe dopo "[[".
        allow: ({ state, range }) => {
          const query = state.doc.textBetween(range.from, range.to, '');
          if (query.length > 22 || query.slice(2).includes(']')) return false;
          const after = state.doc.textBetween(range.to, Math.min(range.to + 12, state.doc.content.size), '');
          return !/^[\d-]*\]\]/.test(after) || /^\]\]/.test(after) && !/\d{4}-\d{2}-\d{2}$/.test(query);
        },
        items: ({ query }) => items(query),
        command: ({ editor, range, props }) => {
          // Se l'utente aveva già chiuso con "]]", li assorbe.
          const after = editor.state.doc.textBetween(range.to, Math.min(range.to + 2, editor.state.doc.content.size), '');
          const to = after === ']]' ? range.to + 2 : range.to;
          editor.chain().focus().insertContentAt({ from: range.from, to }, `[[${props.date}]] `).run();
        },
        render: () =>
          createMenu<DateItem>({
            empty: 'Scrivi una data (es. 20/12)…',
            label: (i) => i.label,
            hint: (i) => i.hint,
          }),
      }),
    ];
  },
});
