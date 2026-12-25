import { describe, expect, it } from 'vitest';
import { docToText, extractFromDoc, extractLinks, textBlocks } from '../src/lib/extract.js';
import { doc, P } from './helpers.js';

describe('estrazione dal documento', () => {
  it('testo: un blocco per riga, anche negli elenchi', () => {
    const d = doc(P('uno'), { type: 'bulletList', content: [{ type: 'listItem', content: [P('due')] }] }, P('tre'));
    expect(docToText(d)).toBe('uno\ndue\ntre');
  });

  it('#tag e @menzioni normalizzati, senza email né C#', () => {
    const { tags, mentions } = extractFromDoc(doc(P('Cena con @Anna e @marco. #Famiglia #famiglia (#Cena) scrivi a a@b.it, linguaggio C#')));
    expect(tags.sort()).toEqual(['cena', 'famiglia']);
    expect(mentions.sort()).toEqual(['anna', 'marco']);
  });

  it('collegamenti [[data]] validi, senza la data stessa', () => {
    const links = extractLinks('vedi [[2026-12-24]] e [[2026-12-25]] e [[2026-02-30]]', '2026-12-25', (d) => d !== '2026-02-30');
    expect(links).toEqual(['2026-12-24']);
  });

  it('blocchi di testo con lo stato delle caselle', () => {
    const d = doc({
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { checked: true }, content: [P('fatto', 'b1')] },
        { type: 'taskItem', attrs: { checked: false }, content: [P('da fare', 'b2')] },
      ],
    });
    expect(textBlocks(d).map((b) => [b.blockId, b.text, b.checked])).toEqual([
      ['b1', 'fatto', true],
      ['b2', 'da fare', false],
    ]);
  });
});
