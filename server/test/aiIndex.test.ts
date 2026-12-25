import { describe, expect, it } from 'vitest';
import { aiText, buildChunks } from '../src/services/aiIndex.js';
import { doc, P } from './helpers.js';

describe('testo per l\'AI', () => {
  it('#privato esclude l\'intero paragrafo, anche con a capo morbidi', () => {
    const d = doc(P('riga visibile'), {
      type: 'paragraph',
      content: [{ type: 'text', text: 'codice 4455' }, { type: 'hardBreak' }, { type: 'text', text: 'cassaforte #privato' }],
    });
    const text = aiText(d);
    expect(text).toBe('riga visibile\ncodice 4455 cassaforte #privato');
    const chunks = buildChunks('2026-12-25', text, []);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text).toContain('riga visibile');
    expect(chunks[0]!.text).not.toContain('4455');
  });

  it('tag privati personalizzati e foto private', () => {
    const chunks = buildChunks('2026-12-25', 'pubblica\nsegreta #mio', [
      { id: 'f1', caption: 'scontrino #mio', ocrText: 'totale 10' },
      { id: 'f2', caption: 'gita', ocrText: 'pin 1234 #mio\nbenvenuti' },
    ], ['mio']);
    const all = chunks.map((c) => c.text).join('\n');
    expect(all).toContain('pubblica');
    expect(all).not.toContain('segreta');
    expect(all).not.toContain('scontrino');
    expect(all).toContain('benvenuti');
    expect(all).not.toContain('1234');
  });
});
