import { describe, expect, it } from 'vitest';
import { dueLabel, repeatPresets, ruleLabel } from './due';

describe('scadenze', () => {
  const today = '2026-12-26';
  it('etichette rispetto a oggi', () => {
    expect(dueLabel('2026-12-25', today)).toEqual({ text: 'scaduta ieri', tone: 'over' });
    expect(dueLabel('2026-12-03', today)).toEqual({ text: 'scaduta il 3 dic', tone: 'over' });
    expect(dueLabel(today, today)).toEqual({ text: 'scade oggi', tone: 'soon' });
    expect(dueLabel('2026-12-27', today)).toEqual({ text: 'scade domani', tone: 'soon' });
    expect(dueLabel('2026-12-31', today)).toEqual({ text: 'entro gio 31 dic', tone: 'later' });
    expect(dueLabel('2027-01-08', today)).toEqual({ text: 'entro ven 8 gen 2027', tone: 'later' });
  });
});

describe('ricorrenze', () => {
  it('descrizione della regola', () => {
    expect(ruleLabel({ frequency: 'daily', weekdays: [], monthDay: null })).toBe('ogni giorno');
    expect(ruleLabel({ frequency: 'weekly', weekdays: [5, 1, 2, 3, 4], monthDay: null })).toBe('nei giorni feriali');
    expect(ruleLabel({ frequency: 'weekly', weekdays: [4, 1], monthDay: null })).toBe('ogni lunedì e giovedì');
    expect(ruleLabel({ frequency: 'weekly', weekdays: [1, 3, 5], monthDay: null })).toBe('ogni lunedì, mercoledì e venerdì');
    expect(ruleLabel({ frequency: 'monthly', weekdays: [], monthDay: 15 })).toBe('ogni mese il 15');
  });
  it('scelte rapide dal giorno', () => {
    expect(repeatPresets('2026-12-26').map((p) => p.label)).toEqual(['Ogni giorno', 'Nei giorni feriali', 'Ogni sabato', 'Ogni mese il 26']);
    expect(repeatPresets('2026-12-26')[2]!.rule.weekdays).toEqual([6]);
  });
});
