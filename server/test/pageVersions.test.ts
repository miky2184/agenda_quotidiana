import { describe, expect, it } from 'vitest';
import { isEmptyDoc, lineDiff, snapshotReason, type SnapshotInput } from '../src/services/pageVersions.js';
import { doc, P } from './helpers.js';

const NOW = new Date('2026-12-26T10:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
const base: SnapshotInput = {
  prevJson: doc(P('pranzo dalla zia')),
  prevText: 'pranzo dalla zia',
  nextText: 'pranzo dalla zia con le lasagne',
  unchanged: false,
  lastAt: null,
  lastSame: false,
  now: NOW,
};

describe('quando conservare una versione', () => {
  it('pagina vuota, invariata o già conservata: mai', () => {
    expect(snapshotReason({ ...base, prevJson: null })).toBeNull();
    expect(snapshotReason({ ...base, prevJson: doc(P(''), P('')) })).toBeNull();
    expect(snapshotReason({ ...base, unchanged: true })).toBeNull();
    expect(snapshotReason({ ...base, lastSame: true })).toBeNull();
  });

  it('inizio di una sessione di scrittura: nessuna versione negli ultimi 10 minuti', () => {
    expect(snapshotReason(base)).toBe('auto');
    expect(snapshotReason({ ...base, lastAt: ago(11) })).toBe('auto');
    expect(snapshotReason({ ...base, lastAt: ago(3) })).toBeNull();
  });

  it('cancellazione consistente: anche dentro i 10 minuti, non più di una volta al minuto', () => {
    const long = 'x'.repeat(400);
    const cut = { ...base, prevText: long, nextText: 'x'.repeat(250), lastAt: ago(3) };
    expect(snapshotReason(cut)).toBe('deletion');
    expect(snapshotReason({ ...cut, lastAt: ago(0.5) })).toBeNull();
    // Poche lettere tolte: non è una cancellazione da ricordare.
    expect(snapshotReason({ ...cut, nextText: 'x'.repeat(350) })).toBeNull();
    // Pagina corta svuotata: sotto la soglia minima di 80 caratteri.
    expect(snapshotReason({ ...cut, prevText: 'breve', nextText: '' })).toBeNull();
  });

  it('pagina con solo uno schizzo o una foto: non è vuota', () => {
    expect(isEmptyDoc(doc({ type: 'sketch', attrs: { sketchId: 'x' } }))).toBe(false);
    expect(isEmptyDoc(doc(P('')))).toBe(true);
    expect(isEmptyDoc({ type: 'doc' })).toBe(true);
  });
});

describe('differenze riga per riga', () => {
  const ops = (d: ReturnType<typeof lineDiff>) => d!.map((l) => `${l.op === 'same' ? ' ' : l.op === 'add' ? '+' : '-'}${l.text}`);

  it('righe tolte, aggiunte e cambiate', () => {
    expect(ops(lineDiff('a\nb\nc\nd', 'a\nc\nd\ne'))).toEqual([' a', '-b', ' c', ' d', '+e']);
    expect(ops(lineDiff('pranzo\ncena', 'pranzo\ncena con amici'))).toEqual([' pranzo', '-cena', '+cena con amici']);
  });

  it('testi vuoti o uguali', () => {
    expect(ops(lineDiff('', 'nuova'))).toEqual(['+nuova']);
    expect(ops(lineDiff('vecchia', ''))).toEqual(['-vecchia']);
    expect(ops(lineDiff('x\ny', 'x\ny'))).toEqual([' x', ' y']);
  });

  it('righe ripetute: allinea senza duplicare', () => {
    expect(ops(lineDiff('—\nA\n—\nB', '—\nB'))).toEqual([' —', '-A', '-—', ' B']);
  });

  it('troppo lungo da confrontare: null', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join('\n');
    expect(lineDiff(a, b)).toBeNull();
    expect(lineDiff(a, b, 10_000_000)).toHaveLength(6000);
  });
});
