import { describe, expect, it } from 'vitest';
import { fillPlaceholders, isEmptyDoc, isoWeekday, templateForDate, TEMPLATE_PRESETS, weekdaysLabel } from './templates';

describe('modelli di pagina', () => {
  it('segnaposto riempiti con il giorno della pagina', () => {
    expect(fillPlaceholders('Riunione del {data}', '2026-12-28')).toBe('Riunione del lunedì 28 dicembre 2026');
    expect(fillPlaceholders('{giorno} · {mese} {anno} · settimana {settimana}', '2027-01-01')).toBe('venerdì · gennaio 2027 · settimana 53');
    expect(fillPlaceholders('{sconosciuto} e {data', '2026-12-28')).toBe('{sconosciuto} e {data');
  });

  it('inserimento: niente id di riga né schizzi, segnaposto anche negli elenchi', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2, blockId: 'a' }, content: [{ type: 'text', text: 'Settimana {settimana}' }] },
        { type: 'sketch', attrs: { sketchId: 's1' } },
        { type: 'bulletList', content: [{ type: 'listItem', attrs: { blockId: 'b' }, content: [{ type: 'paragraph', attrs: { blockId: 'c' }, content: [{ type: 'text', text: '{giorno}' }] }] }] },
      ],
    };
    const out = templateForDate(doc, '2026-12-28');
    expect(JSON.stringify(out)).not.toContain('blockId');
    expect(JSON.stringify(out)).not.toContain('sketch');
    expect(out[0]).toEqual({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Settimana 53' }] });
    expect(JSON.stringify(out[1])).toContain('"lunedì"');
  });

  it('giorni della settimana', () => {
    expect(isoWeekday('2026-12-28')).toBe(1);
    expect(isoWeekday('2027-01-03')).toBe(7);
    expect(weekdaysLabel([1])).toBe('il lunedì');
    expect(weekdaysLabel([5, 1, 3])).toBe('il lunedì, mercoledì e venerdì');
    expect(weekdaysLabel([1, 2, 3, 4, 5])).toBe('nei giorni feriali');
    expect(weekdaysLabel([6, 7])).toBe('nel fine settimana');
    expect(weekdaysLabel([])).toBe('');
  });

  it('pagina vuota ed esempi pronti', () => {
    expect(isEmptyDoc({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe(true);
    expect(isEmptyDoc({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] })).toBe(false);
    expect(TEMPLATE_PRESETS.map((t) => t.name)).toEqual(['Diario serale', 'Piano della settimana', 'Riunione']);
    for (const t of TEMPLATE_PRESETS) expect(isEmptyDoc(t.contentJson)).toBe(false);
  });
});
