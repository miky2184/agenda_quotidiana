import { addDays, parseISODate, weekdayName } from './dates';

const fmtShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const fmtWeekdayShort = new Intl.DateTimeFormat('it-IT', { weekday: 'short' });

export type DueTone = 'over' | 'soon' | 'later';

/**
 * Etichetta della scadenza rispetto a oggi: "scaduta il 3 gen" (rossa), "scade oggi"/"scade domani"
 * (in evidenza), "entro ven 9 gen" (normale).
 */
export function dueLabel(due: string, today: string): { text: string; tone: DueTone } {
  const d = parseISODate(due)!;
  if (due < today) return { text: due === addDays(today, -1) ? 'scaduta ieri' : `scaduta il ${fmtShort.format(d)}`, tone: 'over' };
  if (due === today) return { text: 'scade oggi', tone: 'soon' };
  if (due === addDays(today, 1)) return { text: 'scade domani', tone: 'soon' };
  const sameYear = due.slice(0, 4) === today.slice(0, 4);
  return { text: `entro ${fmtWeekdayShort.format(d)} ${fmtShort.format(d)}${sameYear ? '' : ` ${d.getFullYear()}`}`, tone: 'later' };
}

export const dueToneClass: Record<DueTone, string> = {
  over: 'text-danger font-semibold',
  soon: 'text-accent font-semibold',
  later: 'text-ink-soft',
};

export interface RecurringRule {
  id: string;
  title: string;
  frequency: 'daily' | 'weekly' | 'monthly';
  /** 1 = lunedì … 7 = domenica. */
  weekdays: number[];
  monthDay: number | null;
  startDate: string;
  endDate: string | null;
  skipDates: string[];
}

export type RuleDraft = Pick<RecurringRule, 'frequency' | 'weekdays' | 'monthDay'>;

/** Giorno della settimana ISO (1 = lunedì) di una data. */
export const isoWeekday = (iso: string) => parseISODate(iso)!.getDay() || 7;

const DAY_NAMES = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];

/** "ogni giorno", "nei giorni feriali", "ogni lunedì e giovedì", "ogni mese il 15". */
export function ruleLabel(r: RuleDraft): string {
  if (r.frequency === 'daily') return 'ogni giorno';
  if (r.frequency === 'monthly') return `ogni mese il ${r.monthDay ?? 1}`;
  const days = [...r.weekdays].sort((a, b) => a - b);
  if (days.length === 7) return 'ogni giorno';
  if (days.join() === '1,2,3,4,5') return 'nei giorni feriali';
  if (days.join() === '6,7') return 'nel fine settimana';
  const names = days.map((d) => DAY_NAMES[d - 1]!);
  return `ogni ${names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0] ?? ''}`;
}

/** Scelte rapide per far ripetere un'attività aggiunta in un certo giorno. */
export function repeatPresets(date: string): { label: string; rule: RuleDraft }[] {
  const wd = isoWeekday(date);
  const day = parseISODate(date)!.getDate();
  return [
    { label: 'Ogni giorno', rule: { frequency: 'daily', weekdays: [], monthDay: null } },
    { label: 'Nei giorni feriali', rule: { frequency: 'weekly', weekdays: [1, 2, 3, 4, 5], monthDay: null } },
    { label: `Ogni ${weekdayName(parseISODate(date)!)}`, rule: { frequency: 'weekly', weekdays: [wd], monthDay: null } },
    { label: `Ogni mese il ${day}`, rule: { frequency: 'monthly', weekdays: [], monthDay: day } },
  ];
}
