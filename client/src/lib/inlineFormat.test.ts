import { describe, expect, it } from 'vitest';
import { hasInline, parseInline, stripInline, toggleInline } from './inlineFormat';

const styled = (t: string) =>
  parseInline(t).map((s) => `${s.bold ? 'B' : ''}${s.italic ? 'I' : ''}${s.strike ? 'S' : ''}:${s.text}`);

describe('formattazione leggera delle note', () => {
  it('grassetto, corsivo e barrato a metà frase', () => {
    expect(styled('ho **comprato** il *pane* e ~~latte~~.')).toEqual([':ho ', 'B:comprato', ': il ', 'I:pane', ': e ', 'S:latte', ':.']);
  });

  it('stili annidati', () => {
    expect(styled('**molto *importante***')).toEqual(['B:molto ', 'BI:importante']);
    expect(styled('~~**no**~~')).toEqual(['BS:no']);
  });

  it('simboli senza chiusura o staccati dal testo restano testo', () => {
    expect(styled('5 * 3 = 15')).toEqual([':5 * 3 = 15']);
    expect(styled('**aperto')).toEqual([':**aperto']);
    expect(styled('a ** b ** c')).toEqual([':a ** b ** c']);
  });

  it('non attraversa gli a capo', () => {
    expect(styled('**uno\ndue**')).toEqual([':**uno\ndue**']);
    expect(styled('*a*\n*b*')).toEqual(['I:a', ':\n', 'I:b']);
  });

  it('niente HTML: il testo resta testo', () => {
    expect(stripInline('**<img src=x onerror=alert(1)>**')).toBe('<img src=x onerror=alert(1)>');
  });

  it('strip e presenza', () => {
    expect(stripInline('ho **comprato** il *pane*')).toBe('ho comprato il pane');
    expect(hasInline('nessuno stile')).toBe(false);
    expect(hasInline('un ~~errore~~')).toBe(true);
  });
});

describe('pulsanti G / C / S sulla selezione', () => {
  it('avvolge solo la parte selezionata, senza gli spazi ai bordi', () => {
    const v = 'compra il pane oggi';
    expect(toggleInline(v, 10, 15, '**')).toEqual({ value: 'compra il **pane** oggi', selStart: 10, selEnd: 18 });
  });

  it('premuto di nuovo toglie il simbolo', () => {
    expect(toggleInline('compra il **pane** oggi', 12, 16, '**')).toEqual({ value: 'compra il pane oggi', selStart: 10, selEnd: 14 });
    expect(toggleInline('compra il **pane** oggi', 10, 18, '**').value).toBe('compra il pane oggi');
  });

  it('il corsivo non confonde il grassetto', () => {
    expect(toggleInline('il **pane**', 5, 9, '*').value).toBe('il ***pane***');
    expect(toggleInline('il ***pane***', 6, 10, '*').value).toBe('il **pane**');
  });

  it('senza selezione inserisce la coppia con il cursore in mezzo', () => {
    expect(toggleInline('ciao ', 5, 5, '~~')).toEqual({ value: 'ciao ~~~~', selStart: 7, selEnd: 7 });
    expect(toggleInline('ciao ~~~~', 7, 7, '~~')).toEqual({ value: 'ciao ', selStart: 5, selEnd: 5 });
  });

  it('su più righe formatta riga per riga', () => {
    expect(toggleInline('uno\ndue', 0, 7, '*').value).toBe('*uno*\n*due*');
  });
});

describe('tre asterischi', () => {
  it('grassetto e corsivo insieme', () => {
    expect(styled('il ***pane***')).toEqual([':il ', 'BI:pane']);
  });
});
