import { describe, expect, it } from 'vitest';
import { hasTag, tagRegex } from '../src/lib/userTags.js';
import { cleanTodoTitle, extractTodoBlocks } from '../src/lib/todo.js';
import { doc, P } from './helpers.js';

describe('tag personalizzati', () => {
  it.each([
    ['#spesa', true],
    ['comprare #SPESA oggi', true],
    ['(#spesa)', true],
    ['«#spesa»', true],
    ['#spesa-casa', false],
    ['#spesone', false],
    ['x#spesa', false],
    ['spesa', false],
  ])('%s → %s', (text, expected) => {
    expect(hasTag(text, ['spesa'])).toBe(expected);
  });

  it('più tag e nomi non validi ignorati', () => {
    expect(hasTag('da fare #dafare', ['todo', 'dafare'])).toBe(true);
    expect(tagRegex(['a b', '(x)'])).toBeNull();
    expect(hasTag('#todo', [])).toBe(false);
  });

  it('attività dalle righe con il tag scelto dall\'utente', () => {
    const d = doc(P('pagare bollo #dafare', 'b1'), P('niente', 'b2'), P('#todo vecchio tag', 'b3'), P('#dafare', 'b4'));
    expect(extractTodoBlocks(d, ['dafare'])).toEqual([{ blockId: 'b1', title: 'pagare bollo', position: 0 }]);
    expect(cleanTodoTitle('  comprare   #todo  pane ', ['todo'])).toBe('comprare pane');
  });
});
