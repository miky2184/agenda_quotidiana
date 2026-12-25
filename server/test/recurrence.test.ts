import { describe, expect, it } from 'vitest';
import { advance, occurrence } from '../src/services/recurrence.js';
import { zonedParts } from '../src/lib/tz.js';

const TZ = 'Europe/Rome';
const local = (d: Date) => {
  const p = zonedParts(d, TZ);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};

describe('ricorrenze dei promemoria', () => {
  it('ogni mese il 31: ultimo giorno dei mesi corti, poi di nuovo il 31', () => {
    const start = new Date('2027-01-31T09:00:00+01:00');
    expect([1, 2, 3].map((n) => local(occurrence(start, 'monthly', n, TZ)))).toEqual(['2027-02-28 09:00', '2027-03-31 09:00', '2027-04-30 09:00']);
  });

  it('l\'ora legale non sposta l\'orario locale', () => {
    const start = new Date('2027-03-27T09:00:00+01:00'); // sabato prima del cambio
    expect(local(occurrence(start, 'daily', 1, TZ))).toBe('2027-03-28 09:00');
    expect(local(occurrence(start, 'weekly', 1, TZ))).toBe('2027-04-03 09:00');
  });

  it('server spento: le occorrenze perse si saltano ma contano nel "per N volte"', () => {
    const start = new Date('2027-01-01T08:00:00+01:00');
    const now = new Date('2027-01-05T12:00:00+01:00');
    const r = advance({ startsAt: start, recurrenceType: 'daily', totalOccurrences: null, endDate: null, sentOccurrences: 0 }, now, TZ);
    expect(local(r.next!)).toBe('2027-01-06 08:00');
    expect(r.sent).toBe(5);
    const limited = advance({ startsAt: start, recurrenceType: 'daily', totalOccurrences: 3, endDate: null, sentOccurrences: 0 }, now, TZ);
    expect(limited.next).toBeNull();
  });

  it('fino al giorno X (incluso) e promemoria singoli', () => {
    const start = new Date('2027-01-01T08:00:00+01:00');
    const s = { startsAt: start, recurrenceType: 'weekly' as const, totalOccurrences: null, endDate: '2027-01-15', sentOccurrences: 2 };
    expect(advance(s, new Date('2027-01-15T09:00:00+01:00'), TZ).next).toBeNull();
    expect(local(advance({ ...s, sentOccurrences: 1 }, new Date('2027-01-08T09:00:00+01:00'), TZ).next!)).toBe('2027-01-15 08:00');
    expect(advance({ ...s, recurrenceType: 'none', sentOccurrences: 0 }, start, TZ).next).toBeNull();
  });
});
