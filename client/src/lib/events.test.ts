import { describe, expect, it } from 'vitest';
import { moveStart, newDraft, payloadOf } from './events';

describe('eventi: modulo', () => {
  it('nuovo evento: prossima ora piena oggi, 9:00 negli altri giorni, durata un’ora', () => {
    const now = new Date(2026, 11, 26, 14, 20);
    expect(newDraft('2026-12-26', now)).toMatchObject({ startTime: '15:00', endDate: '2026-12-26', endTime: '16:00', alertMinutes: 15 });
    expect(newDraft('2026-12-30', now)).toMatchObject({ startTime: '09:00', endTime: '10:00' });
    expect(newDraft('2026-12-26', new Date(2026, 11, 26, 23, 10))).toMatchObject({ startTime: '09:00' });
  });

  it('spostando l’inizio la fine mantiene la durata (anche oltre la mezzanotte)', () => {
    const d = { ...newDraft('2026-12-30'), startTime: '20:00', endTime: '22:30' };
    expect(moveStart(d, '2026-12-31', '23:00')).toMatchObject({ startDate: '2026-12-31', startTime: '23:00', endDate: '2027-01-01', endTime: '01:30' });
    const all = { ...newDraft('2026-08-10'), allDay: true, endDate: '2026-08-12' };
    expect(moveStart(all, '2026-08-20', all.startTime)).toMatchObject({ startDate: '2026-08-20', endDate: '2026-08-22' });
  });

  it('corpo per il server', () => {
    const d = { ...newDraft('2026-12-30'), title: '  Cena ', allDay: true, until: '2027-01-30' };
    expect(payloadOf(d)).toMatchObject({ title: 'Cena', startTime: null, endTime: null, until: null });
    expect(payloadOf({ ...d, recurrence: 'weekly' }).until).toBe('2027-01-30');
  });
});
