import { addDaysISO } from './tz.js';

/**
 * Scadenza scritta nella frase di un'attività: "pagare il bollo entro il 31/1 #todo".
 * Riconosce, dopo "entro" (con o senza "il"/"la"):
 * - una data: 31/1, 31/01/2027, 31-1, 31.1.27, "31 gennaio", "31 gen 2027";
 * - oggi / stasera, domani, dopodomani;
 * - un giorno della settimana ("venerdì", "ven"): il prossimo dopo il giorno della pagina;
 * - fine settimana (domenica), fine mese, fine anno.
 * Le date senza anno già passate rispetto alla pagina sono dell'anno dopo ("entro il 10/1" scritto a dicembre).
 * Restituisce la data e il titolo senza l'espressione, o null se non c'è una scadenza valida.
 */
const MONTHS: Record<string, number> = {
  gennaio: 1, gen: 1, febbraio: 2, feb: 2, marzo: 3, mar: 3, aprile: 4, apr: 4, maggio: 5, mag: 5, giugno: 6, giu: 6,
  luglio: 7, lug: 7, agosto: 8, ago: 8, settembre: 9, set: 9, sett: 9, ottobre: 10, ott: 10, novembre: 11, nov: 11, dicembre: 12, dic: 12,
};
const WEEKDAYS: Record<string, number> = {
  lunedi: 1, lun: 1, martedi: 2, mar: 2, mercoledi: 3, mer: 3, giovedi: 4, gio: 4, venerdi: 5, ven: 5, sabato: 6, sab: 6, domenica: 7, dom: 7,
};

const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const DAY_RE = 'luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica|lun|mar|mer|gio|ven|sab|dom';

const ENTRO = new RegExp(
  String.raw`(?:^|\s)entro\s+(?:(?:il|la|lo|l')\s*)?` +
    '(' +
    [
      String.raw`(\d{1,2})[/.\-](\d{1,2})(?:[/.\-](\d{2}|\d{4}))?`,
      String.raw`(\d{1,2})\s+(${MONTH_RE})\.?(?:\s+(\d{4}))?`,
      String.raw`(oggi|stasera|domani|dopodomani)`,
      String.raw`(?:prossim[oa]\s+)?(${DAY_RE})(?:\s+prossim[oa])?`,
      String.raw`fine\s+(settimana|mese|anno)`,
    ].join('|') +
    ')' +
    String.raw`(?=$|[\s,.;:!?)])`,
  'i',
);

const pad = (n: number) => String(n).padStart(2, '0');

function validISO(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d > last ? null : `${y}-${pad(m)}-${pad(d)}`;
}

/** Giorno della settimana ISO (1 = lunedì) di una data AAAA-MM-GG. */
function isoWeekday(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
}

const stripAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function parseDueDate(text: string, pageDate: string): { dueDate: string; title: string } | null {
  const m = ENTRO.exec(text);
  if (!m) return null;
  const [py, pm] = pageDate.split('-').map(Number) as [number, number, number];
  let due: string | null = null;

  const withYear = (day: number, month: number, yearText?: string): string | null => {
    if (yearText) {
      const y = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
      return validISO(y, month, day);
    }
    const same = validISO(py, month, day);
    if (same && same >= pageDate) return same;
    return validISO(py + 1, month, day);
  };

  if (m[2]) due = withYear(Number(m[2]), Number(m[3]), m[4]);
  else if (m[5]) due = withYear(Number(m[5]), MONTHS[m[6]!.toLowerCase()]!, m[7]);
  else if (m[8]) {
    const word = m[8].toLowerCase();
    due = addDaysISO(pageDate, word === 'domani' ? 1 : word === 'dopodomani' ? 2 : 0);
  } else if (m[9]) {
    const target = WEEKDAYS[stripAccents(m[9])]!;
    const diff = (target - isoWeekday(pageDate) + 7) % 7 || 7;
    due = addDaysISO(pageDate, diff);
  } else if (m[10]) {
    const what = m[10].toLowerCase();
    if (what === 'settimana') due = addDaysISO(pageDate, 7 - isoWeekday(pageDate));
    else if (what === 'mese') due = validISO(py, pm, new Date(Date.UTC(py, pm, 0)).getUTCDate());
    else due = `${py}-12-31`;
  }
  if (!due) return null;
  const title = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
  return { dueDate: due, title: title || text.trim() };
}
