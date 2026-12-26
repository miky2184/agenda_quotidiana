import { api } from './api';

/** Eventi creati nell'app (/api/calendar/events): tipi, scelte del modulo e chiamate. */

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface AppEvent {
  id: string;
  title: string;
  location: string;
  notes: string;
  allDay: boolean;
  startDate: string;
  startTime: string | null;
  endDate: string;
  endTime: string | null;
  recurrence: Recurrence;
  until: string | null;
  alertMinutes: number | null;
  color: string;
  ownerId: string;
  ownerName: string;
  isOwner: boolean;
  members: { id: string; displayName: string }[];
}

export interface EventDraft {
  title: string;
  location: string;
  notes: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  recurrence: Recurrence;
  until: string;
  alertMinutes: number | null;
  color: string;
  memberIds: string[];
}

export const EVENT_COLORS = ['#2F6F5E', '#7A283B', '#2E5C8A', '#B7791F', '#6B4C9A', '#4A5568'];

export const RECURRENCES: [Recurrence, string][] = [
  ['none', 'Non si ripete'],
  ['daily', 'Ogni giorno'],
  ['weekly', 'Ogni settimana'],
  ['monthly', 'Ogni mese'],
  ['yearly', 'Ogni anno'],
];

/** Avvisi possibili: per gli eventi di tutto il giorno si contano dalle 9:00 di quel giorno. */
export function alertOptions(allDay: boolean): [number | null, string][] {
  return allDay
    ? [
        [null, 'Nessun avviso'],
        [0, 'Il giorno stesso (alle 9:00)'],
        [1440, 'Il giorno prima (alle 9:00)'],
        [2880, 'Due giorni prima'],
        [10080, 'Una settimana prima'],
      ]
    : [
        [null, 'Nessun avviso'],
        [0, "All'ora dell'evento"],
        [5, '5 minuti prima'],
        [15, '15 minuti prima'],
        [30, '30 minuti prima'],
        [60, "Un'ora prima"],
        [120, 'Due ore prima'],
        [1440, 'Il giorno prima'],
      ];
}

const pad = (n: number) => String(n).padStart(2, '0');
const addMinutes = (date: string, time: string, minutes: number) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const t = new Date(Date.UTC(y, m - 1, d, h, mi + minutes));
  return { date: t.toISOString().slice(0, 10), time: `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` };
};

/** Bozza di un evento nuovo nel giorno: prossima ora piena (oggi) o le 9:00, durata un'ora. */
export function newDraft(date: string, now = new Date(), today?: string): EventDraft {
  const isToday = (today ?? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`) === date;
  const startTime = isToday && now.getHours() < 23 ? `${pad(now.getHours() + 1)}:00` : '09:00';
  const end = addMinutes(date, startTime, 60);
  return {
    title: '',
    location: '',
    notes: '',
    allDay: false,
    startDate: date,
    startTime,
    endDate: end.date,
    endTime: end.time,
    recurrence: 'none',
    until: '',
    alertMinutes: 15,
    color: EVENT_COLORS[0]!,
    memberIds: [],
  };
}

export const draftOf = (e: AppEvent): EventDraft => ({
  title: e.title,
  location: e.location,
  notes: e.notes,
  allDay: e.allDay,
  startDate: e.startDate,
  startTime: e.startTime ?? '09:00',
  endDate: e.endDate,
  endTime: e.endTime ?? '10:00',
  recurrence: e.recurrence,
  until: e.until ?? '',
  alertMinutes: e.alertMinutes,
  color: e.color,
  memberIds: e.members.map((m) => m.id),
});

/** Cambiando l'inizio la fine si sposta con lui (stessa durata), come nei calendari. */
export function moveStart(d: EventDraft, startDate: string, startTime: string): EventDraft {
  const toMin = (date: string, time: string) => {
    const [y, m, dd] = date.split('-').map(Number) as [number, number, number];
    const [h, mi] = time.split(':').map(Number) as [number, number];
    return Date.UTC(y, m - 1, dd, h, mi) / 60_000;
  };
  const dur = Math.max(0, toMin(d.endDate, d.allDay ? '00:00' : d.endTime) - toMin(d.startDate, d.allDay ? '00:00' : d.startTime));
  const end = addMinutes(startDate, d.allDay ? '00:00' : startTime, dur);
  return { ...d, startDate, startTime, endDate: end.date, endTime: d.allDay ? d.endTime : end.time };
}

/** Corpo per il server: senza ore per tutto il giorno, senza "fino al" se non si ripete. */
export function payloadOf(d: EventDraft) {
  return {
    title: d.title.trim(),
    location: d.location.trim(),
    notes: d.notes.trim(),
    allDay: d.allDay,
    startDate: d.startDate,
    startTime: d.allDay ? null : d.startTime,
    endDate: d.endDate || d.startDate,
    endTime: d.allDay ? null : d.endTime || null,
    recurrence: d.recurrence,
    until: d.recurrence !== 'none' && d.until ? d.until : null,
    alertMinutes: d.alertMinutes,
    color: d.color,
    memberIds: d.memberIds,
  };
}

export const eventsApi = {
  get: (id: string) => api<{ event: AppEvent }>(`/api/calendar/events/${id}`),
  create: (d: EventDraft) => api<{ event: AppEvent }>('/api/calendar/events', { body: payloadOf(d) }),
  update: (id: string, d: EventDraft) => api<{ event: AppEvent }>(`/api/calendar/events/${id}`, { method: 'PUT', body: payloadOf(d) }),
  remove: (id: string) => api(`/api/calendar/events/${id}`, { method: 'DELETE' }),
  leave: (id: string) => api(`/api/calendar/events/${id}/leave`, { method: 'POST' }),
};
