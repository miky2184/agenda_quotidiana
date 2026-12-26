import { describe, expect, it } from 'vitest';
import { isoWeekday, occurrencesBetween, occursOn, type RecurrenceRule } from '../src/services/recurringTasks.js';

const rule = (r: Partial<RecurrenceRule>): RecurrenceRule => ({
  frequency: 'daily',
  weekdays: [],
  monthDay: null,
  startDate: '2026-01-01',
  endDate: null,
  skipDates: [],
  ...r,
});

describe('attività ricorrenti', () => {
  it('giorno della settimana ISO', () => {
    expect(isoWeekday('2026-12-26')).toBe(6); // sabato
    expect(isoWeekday('2026-12-27')).toBe(7); // domenica
    expect(isoWeekday('2026-12-28')).toBe(1);
  });

  it('ogni giorno, tra inizio e fine, saltando i giorni tolti', () => {
    const r = rule({ startDate: '2026-12-24', endDate: '2026-12-28', skipDates: ['2026-12-25'] });
    expect(occurrencesBetween(r, '2026-12-20', '2026-12-31')).toEqual(['2026-12-24', '2026-12-26', '2026-12-27', '2026-12-28']);
  });

  it('giorni feriali', () => {
    const r = rule({ frequency: 'weekly', weekdays: [1, 2, 3, 4, 5] });
    expect(occurrencesBetween(r, '2026-12-25', '2026-12-29')).toEqual(['2026-12-25', '2026-12-28', '2026-12-29']);
  });

  it('mensile: nei mesi più corti cade l’ultimo giorno', () => {
    const r = rule({ frequency: 'monthly', monthDay: 31 });
    expect(occursOn(r, '2027-02-28')).toBe(true);
    expect(occursOn(r, '2027-04-30')).toBe(true);
    expect(occursOn(r, '2027-03-30')).toBe(false);
    expect(occursOn(r, '2027-03-31')).toBe(true);
    expect(occursOn(rule({ frequency: 'monthly', monthDay: 29 }), '2028-02-29')).toBe(true);
  });

  it('niente copie prima dell’inizio', () => {
    expect(occursOn(rule({ startDate: '2027-01-01' }), '2026-12-31')).toBe(false);
  });
});
