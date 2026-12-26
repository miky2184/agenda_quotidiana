import type { JSONContent } from '@tiptap/react';
import { isoWeek, monthName, parseISODate, weekdayName } from './dates';

export interface PageTemplate {
  id: string;
  name: string;
  contentJson: JSONContent;
  /** 1 = lunedì … 7 = domenica: giorni in cui proporlo sulla pagina vuota. */
  weekdays: number[];
  updatedAt: string;
}

export const WEEKDAYS = [
  { n: 1, short: 'Lun', long: 'lunedì' },
  { n: 2, short: 'Mar', long: 'martedì' },
  { n: 3, short: 'Mer', long: 'mercoledì' },
  { n: 4, short: 'Gio', long: 'giovedì' },
  { n: 5, short: 'Ven', long: 'venerdì' },
  { n: 6, short: 'Sab', long: 'sabato' },
  { n: 7, short: 'Dom', long: 'domenica' },
] as const;

/** Giorno della settimana ISO (1 = lunedì) di una data AAAA-MM-GG. */
export function isoWeekday(date: string): number {
  const d = parseISODate(date);
  return d ? d.getDay() || 7 : 0;
}

export function weekdaysLabel(days: number[]): string {
  if (!days.length) return '';
  if (days.length === 7) return 'ogni giorno';
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.join() === '1,2,3,4,5') return 'nei giorni feriali';
  if (sorted.join() === '6,7') return 'nel fine settimana';
  const names = sorted.map((n) => WEEKDAYS[n - 1]!.long);
  return `il ${names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0]}`;
}

/** Segnaposto sostituiti al momento dell'inserimento, con i dati del giorno della pagina. */
export const PLACEHOLDERS = [
  { key: '{data}', hint: 'lunedì 28 dicembre 2026' },
  { key: '{giorno}', hint: 'lunedì' },
  { key: '{mese}', hint: 'dicembre' },
  { key: '{anno}', hint: '2026' },
  { key: '{settimana}', hint: 'numero della settimana' },
] as const;

export function fillPlaceholders(text: string, date: string): string {
  const d = parseISODate(date);
  if (!d || !text.includes('{')) return text;
  const values: Record<string, string> = {
    '{data}': `${weekdayName(d)} ${d.getDate()} ${monthName(d)} ${d.getFullYear()}`,
    '{giorno}': weekdayName(d),
    '{mese}': monthName(d),
    '{anno}': String(d.getFullYear()),
    '{settimana}': String(isoWeek(d)),
  };
  return text.replace(/\{(data|giorno|mese|anno|settimana)\}/g, (m) => values[m] ?? m);
}

/**
 * Contenuto del modello pronto per la pagina di un giorno: segnaposto riempiti, niente id di riga
 * (l'editor ne assegna di nuovi) e niente schizzi (appartengono a un giorno preciso).
 */
export function templateForDate(doc: JSONContent, date: string): JSONContent[] {
  const walk = (node: JSONContent): JSONContent | null => {
    if (node.type === 'sketch') return null;
    const out: JSONContent = { ...node };
    if (node.attrs && 'blockId' in node.attrs) {
      const { blockId: _drop, ...rest } = node.attrs;
      out.attrs = rest;
    }
    if (typeof node.text === 'string') out.text = fillPlaceholders(node.text, date);
    if (node.content) out.content = node.content.map(walk).filter((n): n is JSONContent => n !== null);
    return out;
  };
  return (doc.content ?? []).map(walk).filter((n): n is JSONContent => n !== null);
}

/** Documento senza niente di scritto: solo paragrafi vuoti. */
export function isEmptyDoc(doc: JSONContent | null | undefined): boolean {
  return (doc?.content ?? []).every((n) => n.type === 'paragraph' && !n.content?.length);
}

// ---- Esempi pronti, da aggiungere e poi personalizzare ----

const text = (t: string, marks?: JSONContent['marks']): JSONContent => ({ type: 'text', text: t, ...(marks && { marks }) });
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', ...(content.length && { content }) });
const h = (t: string): JSONContent => ({ type: 'heading', attrs: { level: 2 }, content: [text(t)] });
const tasks = (...items: string[]): JSONContent => ({
  type: 'taskList',
  content: items.map((t) => ({ type: 'taskItem', attrs: { checked: false }, content: [p(...(t ? [text(t)] : []))] })),
});
const bullets = (...items: string[]): JSONContent => ({
  type: 'bulletList',
  content: items.map((t) => ({ type: 'listItem', content: [p(...(t ? [text(t)] : []))] })),
});

export const TEMPLATE_PRESETS: { name: string; description: string; weekdays: number[]; contentJson: JSONContent }[] = [
  {
    name: 'Diario serale',
    description: "Com'è andata, tre cose belle e cosa preparare per domani.",
    weekdays: [],
    contentJson: {
      type: 'doc',
      content: [h("Com'è andata"), p(), h('Tre cose belle'), bullets('', '', ''), h('Per domani'), tasks('')],
    },
  },
  {
    name: 'Piano della settimana',
    description: 'Obiettivi, appuntamenti e commissioni: proposto il lunedì.',
    weekdays: [1],
    contentJson: {
      type: 'doc',
      content: [
        h('Settimana {settimana}'),
        p(text('Obiettivi', [{ type: 'bold' }])),
        tasks('', '', ''),
        p(text('Appuntamenti', [{ type: 'bold' }])),
        bullets(''),
        p(text('Commissioni e spesa', [{ type: 'bold' }])),
        tasks(''),
      ],
    },
  },
  {
    name: 'Riunione',
    description: 'Partecipanti, punti discussi, decisioni e cose da fare.',
    weekdays: [],
    contentJson: {
      type: 'doc',
      content: [
        h('Riunione del {data}'),
        p(text('Partecipanti: ')),
        p(text('Punti', [{ type: 'bold' }])),
        bullets(''),
        p(text('Decisioni', [{ type: 'bold' }])),
        bullets(''),
        p(text('Da fare', [{ type: 'bold' }])),
        tasks(''),
      ],
    },
  },
];
