import { describe, expect, it } from 'vitest';
import { NO_FILTERS, parseFilters, periodLabel, periodRange, savedSummary, searchQuery, type Filters } from './searchFilters';

const today = '2026-12-26';
const f = (o: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...o });

describe('filtri della ricerca', () => {
  it('periodi relativi a oggi, estremi inclusi', () => {
    expect(periodRange(f({}), today)).toEqual({ from: null, to: null });
    expect(periodRange(f({ period: '7d' }), today)).toEqual({ from: '2026-12-20', to: today });
    expect(periodRange(f({ period: '30d' }), today)).toEqual({ from: '2026-11-27', to: today });
    expect(periodRange(f({ period: '365d' }), today)).toEqual({ from: '2025-12-27', to: today });
    expect(periodRange(f({ period: 'year' }), today)).toEqual({ from: '2026-01-01', to: today });
    expect(periodRange(f({ period: 'custom', from: '2025-03-01', to: '' }), today)).toEqual({ from: '2025-03-01', to: null });
  });

  it('query string: niente da cercare → null, tutti i tipi → nessun "in"', () => {
    expect(searchQuery('  ', f({}), today)).toBeNull();
    expect(searchQuery('', f({ kinds: ['links'] }), today)).toBeNull();
    expect(searchQuery('#viaggi lago', f({}), today)).toBe('q=%23viaggi+lago');
    expect(searchQuery('', f({ period: '7d', kinds: ['pages', 'links'] }), today)).toBe('from=2026-12-20&to=2026-12-26&in=pages%2Clinks');
    expect(searchQuery('x', f({ kinds: ['pages', 'tasks', 'photos', 'docs', 'links'] }), today)).toBe('q=x');
  });

  it('etichette e riassunti', () => {
    expect(periodLabel(f({ period: '30d' }))).toBe('Ultimo mese');
    expect(periodLabel(f({ period: 'custom', from: '2025-03-01' }))).toBe('dal 1 mar 2025');
    expect(savedSummary({ id: '1', name: 'n', query: 'lago', period: '30d', from: null, to: null, kinds: ['links', 'pages'] })).toBe('lago · Ultimo mese · Appunti, Link');
  });

  it('sessione: valori rovinati tornano ai predefiniti', () => {
    expect(parseFilters(null)).toEqual(NO_FILTERS);
    expect(parseFilters('{"period":"boh","kinds":["links","x"],"from":"ieri"}')).toEqual(f({ kinds: ['links'] }));
  });
});
