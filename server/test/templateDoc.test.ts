import { describe, expect, it } from 'vitest';
import { cleanTemplateDoc } from '../src/lib/templateDoc.js';
import { doc, P } from './helpers.js';

describe('contenuto dei modelli', () => {
  it('toglie id di riga e schizzi, anche annidati, e lascia il resto', () => {
    const out = cleanTemplateDoc({
      type: 'doc',
      content: [
        P('titolo', 'b1'),
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false, blockId: 'b2' }, content: [P('', 'b3')] }] },
        { type: 'sketch', attrs: { sketchId: 's' } },
      ],
    });
    expect(out).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'titolo' }] },
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [] }] }] },
      ],
    });
  });

  it('documento vuoto o non valido', () => {
    expect(cleanTemplateDoc(doc())).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
    expect(cleanTemplateDoc({ type: 'paragraph' })).toBeNull();
    let deep = P('x');
    for (let i = 0; i < 40; i++) deep = { type: 'blockquote', content: [deep] };
    expect(cleanTemplateDoc(doc(deep))).toBeNull();
  });
});
