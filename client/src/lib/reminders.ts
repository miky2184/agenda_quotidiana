import { api } from './api';

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly';

export interface Reminder {
  id: string;
  pageDate: string;
  sourceBlockId: string | null;
  taskId: string | null;
  title: string;
  nextTriggerAt: string;
  startsAt: string;
  recurrenceType: Recurrence;
  totalOccurrences: number | null;
  sentOccurrences: number;
  endDate: string | null;
  isActive: boolean;
  critical: boolean;
}

export interface ReminderTarget {
  date: string;
  title: string;
  blockId?: string | null;
  taskId?: string | null;
}

export interface ReminderInput {
  triggerAt: string;
  recurrenceType: Recurrence;
  totalOccurrences: number | null;
  endDate: string | null;
  critical: boolean;
}

const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const fmtTime = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });
const fmtWeekday = new Intl.DateTimeFormat('it-IT', { weekday: 'short' });

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Testo del badge: "28 dic · 12:00" oppure "Ogni giorno 08:00 (2/7)". */
export function reminderLabel(r: Pick<Reminder, 'nextTriggerAt' | 'startsAt' | 'recurrenceType' | 'totalOccurrences' | 'sentOccurrences'>): string {
  const next = new Date(r.nextTriggerAt);
  const time = fmtTime.format(next);
  if (r.recurrenceType === 'none') return `${cap(fmtDay.format(next).replace('.', ''))} · ${time}`;
  const start = new Date(r.startsAt);
  const base =
    r.recurrenceType === 'daily'
      ? `Ogni giorno ${time}`
      : r.recurrenceType === 'weekly'
        ? `Ogni ${fmtWeekday.format(start).replace('.', '')} ${time}`
        : `Ogni mese il ${start.getDate()} · ${time}`;
  return r.totalOccurrences ? `${base} (${Math.min(r.sentOccurrences + 1, r.totalOccurrences)}/${r.totalOccurrences})` : base;
}

export const remindersApi = {
  forDate: (date: string) => api<{ reminders: Reminder[] }>(`/api/reminders?date=${date}`).then((r) => r.reminders),
  active: () => api<{ reminders: Reminder[] }>('/api/reminders/active').then((r) => r.reminders),
  create: (t: ReminderTarget, input: ReminderInput) =>
    api<{ reminder: Reminder }>('/api/reminders', {
      body: { date: t.date, title: t.title, blockId: t.blockId ?? null, taskId: t.taskId ?? null, ...input },
    }).then((r) => r.reminder),
  update: (id: string, patch: Partial<ReminderInput & { title: string; isActive: boolean }>) =>
    api<{ reminder: Reminder }>(`/api/reminders/${id}`, { method: 'PATCH', body: patch }).then((r) => r.reminder),
  remove: (id: string) => api(`/api/reminders/${id}`, { method: 'DELETE' }),
};
