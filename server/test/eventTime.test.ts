import { describe, expect, it } from 'vitest';
import { alertBody, alertToSchedule, buildIcs, foldLine, localToUtc, nextAlert, occurrencesBetween, type EventTiming } from '../src/lib/eventTime.js';

const TZ = 'Europe/Rome';
const timed = (date: string, from: string, to: string, extra: Partial<EventTiming> = {}): EventTiming => ({
  startAt: localToUtc(date, from, TZ),
  endAt: localToUtc(date, to, TZ),
  allDay: false,
  recurrence: 'none',
  until: null,
  ...extra,
});
const allDay = (from: string, toExcl: string, extra: Partial<EventTiming> = {}): EventTiming => ({
  startAt: new Date(`${from}T00:00:00Z`),
  endAt: new Date(`${toExcl}T00:00:00Z`),
  allDay: true,
  recurrence: 'none',
  until: null,
  ...extra,
});
const dates = (ev: EventTiming, from: string, to: string) => occurrencesBetween(ev, from, to, TZ).map((o) => o.date);
const hours = (ev: EventTiming, from: string, to: string) =>
  occurrencesBetween(ev, from, to, TZ).map((o) => new Intl.DateTimeFormat('it-IT', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(o.start));

describe('eventi dell’app: ripetizioni', () => {
  it('evento singolo: solo nei giorni che tocca', () => {
    const ev = timed('2026-12-26', '15:30', '16:30');
    expect(dates(ev, '2026-12-26', '2026-12-26')).toEqual(['2026-12-26']);
    expect(dates(ev, '2026-12-27', '2026-12-31')).toEqual([]);
    // Notte di Capodanno: tocca due giorni.
    const party = { ...timed('2026-12-31', '21:00', '23:00'), endAt: localToUtc('2027-01-01', '02:00', TZ) };
    expect(occurrencesBetween(party, '2027-01-01', '2027-01-01', TZ)).toHaveLength(1);
    // Tutto il giorno su tre giorni (fine esclusa).
    expect(dates(allDay('2026-08-10', '2026-08-13'), '2026-08-12', '2026-08-12')).toEqual(['2026-08-10']);
    expect(dates(allDay('2026-08-10', '2026-08-13'), '2026-08-13', '2026-08-20')).toEqual([]);
  });

  it('ogni settimana: stessa ora locale anche col cambio dell’ora legale', () => {
    const gym = timed('2026-03-19', '18:00', '19:00', { recurrence: 'weekly' });
    expect(dates(gym, '2026-03-16', '2026-04-05')).toEqual(['2026-03-19', '2026-03-26', '2026-04-02']);
    expect(hours(gym, '2026-03-16', '2026-04-05')).toEqual(['18:00', '18:00', '18:00']);
    // Fine della ripetizione inclusa.
    expect(dates({ ...gym, until: '2026-03-26' }, '2026-03-01', '2026-04-30')).toEqual(['2026-03-19', '2026-03-26']);
  });

  it('ogni mese il 31 e ogni anno il 29 febbraio: come i calendari, i giorni che non esistono si saltano', () => {
    const rent = allDay('2026-01-31', '2026-02-01', { recurrence: 'monthly' });
    expect(dates(rent, '2026-01-01', '2026-06-30')).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
    const leap = allDay('2024-02-29', '2024-03-01', { recurrence: 'yearly' });
    expect(dates(leap, '2025-01-01', '2028-12-31')).toEqual(['2028-02-29']);
  });

  it('compleanno ogni anno da molto tempo e ogni giorno da anni: veloce e corretto', () => {
    const bday = allDay('1980-05-04', '1980-05-05', { recurrence: 'yearly' });
    expect(dates(bday, '2026-05-01', '2026-05-31')).toEqual(['2026-05-04']);
    const pill = timed('2015-01-01', '08:00', '08:05', { recurrence: 'daily' });
    expect(dates(pill, '2026-12-25', '2026-12-27')).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
  });
});

describe('eventi dell’app: avvisi', () => {
  it('prossimo avviso: N minuti prima, tutto il giorno rispetto alle 9:00', () => {
    const ev = { ...timed('2026-12-28', '15:30', '16:30'), alertMinutes: 15 };
    const n = nextAlert(ev, new Date('2026-12-26T10:00:00Z'), TZ)!;
    expect(n.at.toISOString()).toBe(localToUtc('2026-12-28', '15:15', TZ).toISOString());
    expect(nextAlert(ev, new Date(n.at.getTime() + 1), TZ)).toBeNull();
    const day = { ...allDay('2026-12-28', '2026-12-29'), alertMinutes: 1440 };
    expect(nextAlert(day, new Date('2026-12-26T10:00:00Z'), TZ)!.at.toISOString()).toBe(localToUtc('2026-12-27', '09:00', TZ).toISOString());
    expect(nextAlert({ ...ev, alertMinutes: null }, new Date('2026-12-26T10:00:00Z'), TZ)).toBeNull();
  });

  it('ripetuto: dopo un avviso il successivo è alla ripetizione dopo', () => {
    const ev = { ...timed('2026-12-01', '18:00', '19:00', { recurrence: 'weekly' as const }), alertMinutes: 60 };
    const first = nextAlert(ev, new Date('2026-12-26T00:00:00Z'), TZ)!;
    expect(first.occurrence.date).toBe('2026-12-29');
    expect(nextAlert(ev, first.at, TZ)!.occurrence.date).toBe('2027-01-05');
  });

  it('creato quando l’ora dell’avviso è già passata: parte subito, se l’evento non è iniziato', () => {
    const ev = { ...timed('2026-12-26', '15:30', '16:30'), alertMinutes: 60 };
    const now = localToUtc('2026-12-26', '15:00', TZ);
    expect(alertToSchedule(ev, now, TZ)!.at).toEqual(now);
    expect(alertToSchedule(ev, localToUtc('2026-12-26', '15:45', TZ), TZ)).toBeNull();
    expect(alertToSchedule(ev, localToUtc('2026-12-26', '10:00', TZ), TZ)!.at.toISOString()).toBe(localToUtc('2026-12-26', '14:30', TZ).toISOString());
  });

  it('testo dell’avviso', () => {
    const now = new Date('2026-12-26T08:00:00Z');
    const [o] = occurrencesBetween(timed('2026-12-26', '15:30', '16:30'), '2026-12-26', '2026-12-26', TZ);
    expect(alertBody(o!, false, 'Studio Rossi', now, TZ)).toBe('oggi alle 15:30 · Studio Rossi');
    const [d] = occurrencesBetween(allDay('2026-12-27', '2026-12-28'), '2026-12-27', '2026-12-27', TZ);
    expect(alertBody(d!, true, '', now, TZ)).toBe('domani · tutto il giorno');
  });
});

describe('eventi dell’app: iCalendar', () => {
  it('singolo in UTC, ripetuto con l’ora locale, tutto il giorno per data, testo escapato', () => {
    const now = new Date('2026-12-26T08:00:00Z');
    const ics = buildIcs(
      [
        { ...timed('2026-12-28', '15:30', '16:30'), id: 'a', title: 'Dentista, controllo', location: 'Via Roma; 3', notes: '', updatedAt: now },
        { ...timed('2026-03-19', '18:00', '19:00', { recurrence: 'weekly', until: '2026-06-30' }), id: 'b', title: 'Palestra', location: '', notes: '**riga 1**\nriga ~~2~~', updatedAt: now, organizer: 'Anna' },
        { ...allDay('1980-05-04', '1980-05-05', { recurrence: 'yearly' }), id: 'c', title: 'Compleanno', location: '', notes: '', updatedAt: now },
      ],
      'Agenda',
      now,
      TZ,
    );
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART:20261228T143000Z');
    expect(ics).toContain('SUMMARY:Dentista\\, controllo');
    expect(ics).toContain('LOCATION:Via Roma\\; 3');
    expect(ics).toContain('DTSTART;TZID=Europe/Rome:20260319T180000');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;UNTIL=20260630T215959Z');
    expect(ics).toContain('DESCRIPTION:riga 1\\nriga 2\\n\\nEvento di Anna');
    expect(ics).toContain('DTSTART;VALUE=DATE:19800504');
    expect(ics).toContain('RRULE:FREQ=YEARLY\r\n');
    expect(ics).not.toContain('VALARM');
  });

  it('righe lunghe piegate a 75 ottetti senza spezzare le lettere accentate', () => {
    const line = `SUMMARY:${'è'.repeat(60)}`;
    const folded = foldLine(line);
    for (const part of folded.split('\r\n')) expect(Buffer.byteLength(part)).toBeLessThanOrEqual(75);
    expect(folded.split('\r\n').map((p, i) => (i ? p.slice(1) : p)).join('')).toBe(line);
  });
});
