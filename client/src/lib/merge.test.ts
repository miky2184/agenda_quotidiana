import type { JSONContent } from '@tiptap/react';
import { describe, expect, it } from 'vitest';
import { canonical, mergeDocs, sameDoc } from './merge';

const P = (id: string, text?: string): JSONContent => ({ type: 'paragraph', attrs: { blockId: id }, ...(text ? { content: [{ type: 'text', text }] } : {}) });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const LI = (id: string, text: string): JSONContent => ({ type: 'listItem', attrs: { blockId: id }, content: [P(`p${id}`, text)] });
const L = (...items: JSONContent[]): JSONContent => ({ type: 'bulletList', content: items });

/** Documento in forma leggibile: righe separate da " | ", elenchi come LIST[a,b]. */
const show = (d: JSONContent) =>
  (d.content ?? [])
    .map((n) =>
      n.type === 'bulletList'
        ? `LIST[${(n.content ?? []).map((li) => li.content?.[0]?.content?.[0]?.text ?? '').join(',')}]`
        : (n.content?.[0]?.text ?? '∅'),
    )
    .join(' | ');

const base = doc(P('a', 'uno'), P('b', 'due'), P('c', 'tre'));
const merge = (l: JSONContent, r: JSONContent, b: JSONContent | null = base) => show(mergeDocs(b, l, r));

describe('unione a tre vie delle pagine', () => {
  it('righe diverse modificate sui due dispositivi', () => {
    expect(merge(doc(P('a', 'uno MOBILE'), P('b', 'due'), P('c', 'tre')), doc(P('a', 'uno'), P('b', 'due'), P('c', 'tre WEB')))).toBe('uno MOBILE | due | tre WEB');
  });

  it('stessa riga modificata da entrambi: si tengono tutte e due', () => {
    expect(merge(doc(P('a', 'uno qui'), P('b', 'due'), P('c', 'tre')), doc(P('a', 'uno là'), P('b', 'due'), P('c', 'tre')))).toBe('uno qui | uno là | due | tre');
  });

  it('stessa riga continuata: basta la più lunga', () => {
    expect(merge(doc(P('a', 'uno e poi'), P('b', 'due'), P('c', 'tre')), doc(P('a', 'uno e poi ancora'), P('b', 'due'), P('c', 'tre')))).toBe('uno e poi ancora | due | tre');
  });

  it('riga nuova là: dopo la riga che la precede', () => {
    expect(merge(doc(P('a', 'uno'), P('b', 'due'), P('c', 'tre'), P('x', 'mia nuova')), doc(P('a', 'uno'), P('b', 'due'), P('y', 'sua nuova'), P('c', 'tre')))).toBe(
      'uno | due | sua nuova | tre | mia nuova',
    );
    expect(merge(base, doc(P('z', 'in cima'), P('a', 'uno'), P('b', 'due'), P('c', 'tre')))).toBe('in cima | uno | due | tre');
  });

  it('cancellazioni', () => {
    expect(merge(base, doc(P('a', 'uno'), P('c', 'tre')))).toBe('uno | tre');
    expect(merge(doc(P('a', 'uno'), P('c', 'tre')), base)).toBe('uno | tre');
    // cancellata da una parte ma modificata dall'altra: si tiene
    expect(merge(doc(P('a', 'uno'), P('b', 'due EDIT'), P('c', 'tre')), doc(P('a', 'uno'), P('c', 'tre')))).toBe('uno | due EDIT | tre');
    expect(merge(doc(P('a', 'uno'), P('c', 'tre')), doc(P('a', 'uno'), P('b', 'due EDIT'), P('c', 'tre')))).toBe('uno | due EDIT | tre');
  });

  it('riga vuota nuova dall\'altra parte: ignorata', () => {
    expect(merge(doc(P('a', 'uno'), P('b', 'due'), P('c', 'tre'), P('x', 'mia')), doc(P('a', 'uno'), P('b', 'due'), P('c', 'tre'), P('e')))).toBe('uno | due | tre | mia');
  });

  it('senza base (pagina nuova su due dispositivi): niente si perde', () => {
    const got = merge(doc(P('a', 'offline qui')), doc(P('k', 'scritto là')), null);
    expect(got.split(' | ').sort()).toEqual(['offline qui', 'scritto là']);
  });

  it('ordine delle chiavi diverso (jsonb) non è un conflitto', () => {
    const reordered = JSON.parse(JSON.stringify({ content: base.content!.map((n) => ({ content: n.content, attrs: n.attrs, type: n.type })), type: 'doc' }));
    expect(sameDoc(base, reordered)).toBe(true);
    expect(canonical({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}');
    expect(merge(doc(P('a', 'uno X'), P('b', 'due'), P('c', 'tre')), reordered)).toBe('uno X | due | tre');
  });

  it('solo id assegnati dall\'editor qui: vince la versione remota', () => {
    const noIds = doc({ type: 'paragraph', content: [{ type: 'text', text: 'uno' }] });
    expect(merge(doc(P('a', 'uno')), doc({ type: 'paragraph', content: [{ type: 'text', text: 'uno EDIT' }] }), noIds)).toBe('uno EDIT');
  });

  describe('elenchi, voce per voce', () => {
    const lb = doc(L(LI('1', 'latte'), LI('2', 'pane')));

    it('voci aggiunte da entrambi', () => {
      expect(merge(doc(L(LI('1', 'latte'), LI('2', 'pane'), LI('3', 'uova'))), doc(L(LI('1', 'latte'), LI('4', 'caffè'), LI('2', 'pane'))), lb)).toBe('LIST[latte,caffè,pane,uova]');
    });

    it('prima voce tolta qui, altra cambiata là: un solo elenco', () => {
      expect(merge(doc(L(LI('2', 'pane'))), doc(L(LI('1', 'latte'), LI('2', 'pane integrale'))), lb)).toBe('LIST[pane integrale]');
    });

    it('prima voce tolta là, aggiunta qui: un solo elenco', () => {
      expect(merge(doc(L(LI('1', 'latte'), LI('2', 'pane'), LI('3', 'uova'))), doc(L(LI('2', 'pane'))), lb)).toBe('LIST[pane,uova]');
    });

    it('voci riordinate qui, aggiunta là: un solo elenco', () => {
      const got = merge(doc(L(LI('2', 'pane'), LI('1', 'latte'))), doc(L(LI('1', 'latte'), LI('2', 'pane'), LI('5', 'sale'))), lb);
      expect(got).toMatch(/^LIST\[[^|]*\]$/);
      expect(got).toContain('sale');
    });
  });
});
