import { describe, expect, it } from 'vitest';
import { normalizeToken, TAG_RE } from './tags';
import { normalizeTagName, tagRegex } from './tagPrefs';
import { addDays, dayOfYear, isoWeek, parseISODate, toISODate } from './dates';

describe('tag nel client (stesse regole del server)', () => {
  it('confini del tag', () => {
    const re = tagRegex(['spesa'])!;
    expect(['#spesa', '(#spesa)', 'compra #Spesa'].every((t) => re.test(t))).toBe(true);
    expect(['#spesa-casa', 'x#spesa', '#spesone'].some((t) => re.test(t))).toBe(false);
  });

  it('gruppi della regex: spazio iniziale e tag', () => {
    const m = tagRegex(['todo'])!.exec('fare #TODO subito')!;
    expect(m[1]).toBe(' ');
    expect(m[2]).toBe('#TODO');
  });

  it('normalizzazione', () => {
    expect(normalizeTagName('  ##DaFare ')).toBe('dafare');
    expect(normalizeToken('Famiglia.')).toBe('famiglia');
    expect([...'a #Uno, (#due) e#tre'.matchAll(TAG_RE)].map((m) => m[1])).toEqual(['Uno', 'due']);
  });
});

describe('date', () => {
  it('ISO e aritmetica dei giorni, anche al cambio d\'ora e di anno', () => {
    expect(addDays('2027-03-27', 1)).toBe('2027-03-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(toISODate(parseISODate('2026-12-25')!)).toBe('2026-12-25');
    expect(parseISODate('2026-02-30')).toBeNull();
  });

  it('settimana ISO e giorno dell\'anno', () => {
    expect(isoWeek(parseISODate('2026-12-25')!)).toBe(52);
    expect(isoWeek(parseISODate('2027-01-01')!)).toBe(53);
    expect(dayOfYear(parseISODate('2026-12-25')!)).toBe(359);
  });
});
