import { describe, expect, it } from 'vitest';
import { parseFilters, parseQuery } from '../src/routes/search.js';

describe('ricerca', () => {
  it('query: #tag e @persone diventano filtri, il resto parole', () => {
    expect(parseQuery('#Lavoro riunione @anna budget')).toEqual({ text: 'riunione budget', words: ['riunione', 'budget'], tags: ['lavoro'], mentions: ['anna'] });
    expect(parseQuery('#solo')).toMatchObject({ text: '', words: [], tags: ['solo'] });
  });

  it('filtri: periodo e tipi di risultato', () => {
    expect(parseFilters({})).toEqual({ from: null, to: null, kinds: new Set(['pages', 'tasks', 'photos', 'docs', 'links']) });
    expect(parseFilters({ from: '2026-01-01', to: '2026-12-31', in: 'pages, links' })).toEqual({ from: '2026-01-01', to: '2026-12-31', kinds: new Set(['pages', 'links']) });
    expect(parseFilters({ from: '2026-02-30' })).toEqual({ error: 'Data non valida' });
    expect(parseFilters({ from: '2026-12-31', to: '2026-01-01' })).toEqual({ error: 'La data di inizio viene dopo quella di fine' });
    expect(parseFilters({ in: 'pages,segreti' })).toEqual({ error: 'Tipo di risultato non valido' });
  });
});
