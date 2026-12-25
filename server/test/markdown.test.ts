import { describe, expect, it } from 'vitest';
import { docToMarkdown } from '../src/lib/markdown.js';
import { doc, P } from './helpers.js';

describe('docToMarkdown', () => {
  it('converte paragrafi, titoli, segni e a capo', () => {
    const md = docToMarkdown(
      doc(
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Mattina' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Comprare ' },
            { type: 'text', text: 'pane', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' e ' },
            { type: 'text', text: 'latte', marks: [{ type: 'italic' }, { type: 'strike' }] },
            { type: 'hardBreak' },
            { type: 'text', text: 'sito', marks: [{ type: 'link', attrs: { href: 'https://esempio.it' } }] },
          ],
        },
        P(''),
        P('fine #todo'),
      ),
    );
    expect(md).toBe('## Mattina\n\nComprare **pane** e ~~*latte*~~  \n[sito](https://esempio.it)\n\nfine #todo');
  });

  it('converte elenchi annidati, numerati e caselle di spunta', () => {
    const li = (text: string, ...sub: object[]) => ({ type: 'listItem', content: [P(text), ...sub] });
    const md = docToMarkdown(
      doc(
        { type: 'bulletList', content: [li('uno', { type: 'bulletList', content: [li('uno.a')] }), li('due')] },
        { type: 'orderedList', attrs: { start: 3 }, content: [li('tre'), li('quattro')] },
        {
          type: 'taskList',
          content: [
            { type: 'taskItem', attrs: { checked: true }, content: [P('fatto')] },
            { type: 'taskItem', attrs: { checked: false }, content: [P('da fare')] },
          ],
        },
      ),
    );
    expect(md).toBe('- uno\n  - uno.a\n- due\n\n3. tre\n4. quattro\n\n- [x] fatto\n- [ ] da fare');
  });

  it('mostra i luoghi con la mappa e gli schizzi come immagini', () => {
    const md = docToMarkdown(
      doc(
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Cinema ' },
            { type: 'text', text: 'Anteo', marks: [{ type: 'place', attrs: { placeId: 'p1', address: 'Piazza XXV Aprile, Milano', lat: 45.48, lon: 9.19 } }] },
          ],
        },
        { type: 'sketch', attrs: { sketchId: 's1' } },
        { type: 'sketch', attrs: { sketchId: 'sparito' } },
      ),
      { sketchHref: (id) => (id === 's1' ? '../../schizzi/s1.svg' : null) },
    );
    expect(md).toContain('[Anteo](https://www.openstreetmap.org/?mlat=45.48&mlon=9.19#map=17/45.48/9.19) (Piazza XXV Aprile, Milano)');
    expect(md).toContain('![Schizzo](../../schizzi/s1.svg)');
    expect(md).toContain('*(schizzo)*');
  });

  it('pagina vuota → stringa vuota', () => {
    expect(docToMarkdown(doc(P('')))).toBe('');
    expect(docToMarkdown({ type: 'doc' })).toBe('');
  });
});
