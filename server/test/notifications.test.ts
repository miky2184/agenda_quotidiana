import { describe, expect, it } from 'vitest';
import { dueDigestText, listAddedText, localClock } from '../src/services/notifications.js';

describe('avvisi automatici', () => {
  const today = '2026-12-26';
  it('riepilogo delle scadenze: titolo con i conteggi, prima quelle di oggi', () => {
    expect(dueDigestText([], today)).toBeNull();
    expect(dueDigestText([{ title: 'Bollo', dueDate: today }], today)).toEqual({ title: '📅 Scade oggi', body: 'Bollo' });
    expect(
      dueDigestText(
        [
          { title: 'Libro', dueDate: '2026-12-03' },
          { title: 'Bolletta', dueDate: '2026-12-25' },
          { title: 'Bollo', dueDate: today },
        ],
        today,
      ),
    ).toEqual({ title: '📅 Scadenze: 1 oggi, 2 scadute', body: 'Bollo · Bolletta (scaduta ieri) · Libro (scaduta il 3 dic)' });
    expect(dueDigestText([{ title: 'Libro', dueDate: '2026-12-03' }], today)!.title).toBe('⏰ Un’attività scaduta');
    const many = Array.from({ length: 6 }, (_, i) => ({ title: `T${i}`, dueDate: today }));
    expect(dueDigestText(many, today)).toEqual({ title: '📅 6 attività scadono oggi', body: 'T0 · T1 · T2 · T3 · e altre 2' });
  });

  it('voci aggiunte a una lista', () => {
    expect(listAddedText('Anna', ['latte'])).toBe('Anna ha aggiunto latte');
    expect(listAddedText('Anna', ['latte', 'pane', 'uova'])).toBe('Anna ha aggiunto latte, pane e uova');
    expect(listAddedText('Anna', ['a', 'b', 'c', 'd', 'e'])).toBe('Anna ha aggiunto a, b, c, d e un’altra');
    expect(listAddedText('Anna', ['a', 'b', 'c', 'd', 'e', 'f'])).toBe('Anna ha aggiunto a, b, c, d e altre 2');
  });

  it('ora locale nel fuso dell\'agenda (ora legale compresa)', () => {
    expect(localClock(new Date('2026-12-26T06:05:00Z'), 'Europe/Rome')).toEqual({ today: '2026-12-26', hhmm: '07:05' });
    expect(localClock(new Date('2026-07-01T22:30:00Z'), 'Europe/Rome')).toEqual({ today: '2026-07-02', hhmm: '00:30' });
  });
});
