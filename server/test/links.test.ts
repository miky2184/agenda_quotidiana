import { describe, expect, it } from 'vitest';
import { decodeEntities, extractUrl, htmlCharset, normalizeUrl, noteTags, parseMeta, withoutTag } from '../src/lib/links.js';

describe('link salvati', () => {
  it('normalizza: solo http(s), senza parametri di tracciamento', () => {
    expect(normalizeUrl(' https://www.example.com/articolo?id=3&utm_source=x&fbclid=abc#parte ')).toBe('https://www.example.com/articolo?id=3#parte');
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('ftp://example.com/x')).toBeNull();
    expect(normalizeUrl('https://utente:segreto@example.com/')).toBeNull();
    expect(normalizeUrl('non è un link')).toBeNull();
    expect(normalizeUrl(`https://example.com/${'a'.repeat(3000)}`)).toBeNull();
  });

  it('estrae il primo link da un testo condiviso', () => {
    expect(extractUrl('Guarda questo: https://example.com/pezzo. Bello!')).toBe('https://example.com/pezzo');
    expect(extractUrl('(vedi https://it.wikipedia.org/wiki/Torino_(città))')).toBe('https://it.wikipedia.org/wiki/Torino_(citt%C3%A0)');
    expect(extractUrl('«https://example.com/a?utm_medium=social»')).toBe('https://example.com/a');
    expect(extractUrl('niente link qui')).toBeNull();
  });

  it('anteprima da Open Graph, con ripiego su <title> e description', () => {
    const html = `<html><head>
      <meta charset="utf-8"><title>Titolo della scheda</title>
      <meta property="og:title" content="L&#39;articolo &amp; il resto">
      <meta content="Una descrizione   su più righe" name="description">
      <meta property="og:image" content="/img/copertina.jpg">
      <meta property="og:site_name" content="Il Giornale di Prova">
    </head><body>…</body></html>`;
    expect(parseMeta(html, 'https://news.example.com/a/b')).toEqual({
      title: "L'articolo & il resto",
      description: 'Una descrizione su più righe',
      imageUrl: 'https://news.example.com/img/copertina.jpg',
      siteName: 'Il Giornale di Prova',
    });
    const plain = parseMeta('<title>\n  Solo   titolo &egrave; qui </title><meta property="og:image" content="javascript:x">', 'https://example.com/');
    expect(plain).toEqual({ title: 'Solo titolo è qui', description: '', imageUrl: null, siteName: '' });
  });

  it('entità e charset', () => {
    expect(decodeEntities('&#x1F600; &lt;b&gt; &amp;amp; &unknown;')).toBe('😀 <b> &amp; &unknown;');
    expect(htmlCharset('<meta http-equiv="Content-Type" content="text/html; charset=ISO-8859-1">')).toBe('iso-8859-1');
    expect(htmlCharset('<meta charset=utf-8>')).toBe('utf-8');
  });

  it('#tag della nota: estratti e tolti dalla voce di lista', () => {
    expect(noteTags('da provare #Cucina e #cucina, poi #Weekend-lungo.')).toEqual(['cucina', 'weekend-lungo']);
    expect(noteTags('niente tag, solo C# e mail@x.it#frammento')).toEqual([]);
    expect(withoutTag('da provare #Cucina #cucinare (#cucina)', 'cucina')).toBe('da provare #cucinare ()');
    expect(withoutTag('#cucina', 'cucina')).toBe('');
  });
});
