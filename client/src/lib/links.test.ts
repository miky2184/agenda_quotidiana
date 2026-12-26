import { describe, expect, it } from 'vitest';
import { findUrl, mergeDossier, prettyUrl, savedLabel } from './links';

describe('link salvati', () => {
  it('quando è stato salvato', () => {
    expect(savedLabel('2026-12-26', '2026-12-26')).toBe('oggi');
    expect(savedLabel('2026-12-25', '2026-12-26')).toBe('ieri');
    expect(savedLabel('2026-12-03', '2026-12-26')).toBe('3 dic');
    expect(savedLabel('2025-12-03', '2026-12-26')).toBe('3 dic 2025');
  });
  it('indirizzo leggibile', () => {
    expect(prettyUrl('https://www.example.com/articoli/caff%C3%A8/')).toBe('example.com/articoli/caffè');
    expect(prettyUrl(`https://example.com/${'x'.repeat(100)}`, 20)).toHaveLength(20);
  });
  it('link da un testo condiviso', () => {
    expect(findUrl(null, 'guarda https://example.com/a!', 'https://altro.it')).toBe('https://example.com/a');
    expect(findUrl('', 'niente')).toBeNull();
  });
});

describe('fascicolo con i link', () => {
  const link = (id: string, savedOn: string) => ({ id, url: `https://x.it/${id}`, title: id, siteName: 'x.it', note: '#tag', savedOn, readAt: null });
  it('paragrafi e link insieme per giorno, in ordine', () => {
    const merged = mergeDossier([{ date: '2026-12-01' }, { date: '2026-12-10' }], [link('a', '2026-12-10'), link('b', '2026-11-20'), link('c', '2026-12-10')]);
    expect(merged.map((d) => [d.date, !!d.entry, d.links.map((l) => l.id)])).toEqual([
      ['2026-11-20', false, ['b']],
      ['2026-12-01', true, []],
      ['2026-12-10', true, ['a', 'c']],
    ]);
  });
});
