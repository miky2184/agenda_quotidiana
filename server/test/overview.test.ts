import { describe, expect, it } from 'vitest';
import { daysBetween, eventDays, pageSnippet, reminderOccurrences } from '../src/services/overview.js';
import { zonedDateISO } from '../src/lib/tz.js';
import { doc, P } from './helpers.js';

const TZ = 'Europe/Rome';
const tags = { private: ['privato'], todo: ['todo'] };

describe('riepilogo settimana/mese', () => {
  it('giorni di un intervallo, anche a cavallo d\'anno', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });

  it('eventi: tutto il giorno con fine esclusiva, orari nel fuso, mezzanotte non sconfina', () => {
    expect(eventDays({ start: new Date('2026-12-24T00:00:00Z'), end: new Date('2026-12-27T00:00:00Z'), allDay: true }, TZ)).toEqual({ first: '2026-12-24', last: '2026-12-26' });
    expect(eventDays({ start: new Date('2026-12-25T00:00:00Z'), end: new Date('2026-12-26T00:00:00Z'), allDay: true }, TZ)).toEqual({ first: '2026-12-25', last: '2026-12-25' });
    // 23:30–01:00 ora italiana: due giorni
    expect(eventDays({ start: new Date('2026-12-25T22:30:00Z'), end: new Date('2026-12-26T00:00:00Z'), allDay: false }, TZ)).toEqual({ first: '2026-12-25', last: '2026-12-26' });
    // 20:00–24:00 ora italiana: un giorno solo
    expect(eventDays({ start: new Date('2026-12-25T19:00:00Z'), end: new Date('2026-12-25T23:00:00Z'), allDay: false }, TZ)).toEqual({ first: '2026-12-25', last: '2026-12-25' });
  });

  it('promemoria ricorrenti espansi nell\'intervallo, nei limiti', () => {
    const startsAt = new Date('2026-12-21T09:00:00+01:00');
    const base = { startsAt, nextTriggerAt: startsAt, recurrenceType: 'daily' as const, totalOccurrences: null, sentOccurrences: 0, endDate: null };
    const week = reminderOccurrences(base, '2026-12-21', '2026-12-27', TZ).map((d) => zonedDateISO(d, TZ));
    expect(week).toHaveLength(7);
    expect(reminderOccurrences({ ...base, totalOccurrences: 3 }, '2026-12-21', '2026-12-27', TZ)).toHaveLength(3);
    expect(reminderOccurrences({ ...base, endDate: '2026-12-23' }, '2026-12-21', '2026-12-27', TZ)).toHaveLength(3);
    // già inviati i primi 2: si parte dalla prossima occorrenza
    const next = new Date('2026-12-23T09:00:00+01:00');
    expect(reminderOccurrences({ ...base, sentOccurrences: 2, nextTriggerAt: next }, '2026-12-21', '2026-12-27', TZ)).toHaveLength(5);
    // settimanale visto da un mese più avanti
    const monthly = reminderOccurrences({ ...base, recurrenceType: 'weekly' }, '2027-01-01', '2027-01-31', TZ).map((d) => zonedDateISO(d, TZ));
    expect(monthly).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
    // singolo fuori intervallo
    expect(reminderOccurrences({ ...base, recurrenceType: 'none' }, '2027-01-01', '2027-01-31', TZ)).toEqual([]);
  });

  it('anteprima: prime righe senza #privato e senza righe-attività', () => {
    const s = pageSnippet(
      doc(P('Natale dalla zia'), P('codice 4455 #privato'), P('comprare il pane #todo'), P(''), P('x'.repeat(200)), P('3'), P('4'), P('5'), P('6'), P('7')),
      tags,
    );
    expect(s.lines[0]).toBe('Natale dalla zia');
    expect(s.lines.join(' ')).not.toContain('4455');
    expect(s.lines.join(' ')).not.toContain('pane');
    expect(s.lines[1]!.endsWith('…')).toBe(true);
    expect(s.lines[1]!.length).toBe(140);
    expect(s.lines).toHaveLength(6);
    expect(s.total).toBe(7);
  });
});
