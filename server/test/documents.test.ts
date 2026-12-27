import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanFileName, cleanText, contentDisposition, detectDocument } from '../src/lib/documents.js';
import { extractDocumentText } from '../src/services/documents.js';
import { makePdf } from './helpers.js';

const ZIP_HEAD = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
const OLE_HEAD = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]);

describe('detectDocument', () => {
  it('riconosce il PDF dal contenuto, qualunque sia il nome', () => {
    expect(detectDocument(makePdf(['x']), 'scontrino.jpg')).toMatchObject({ ext: 'pdf', mime: 'application/pdf', text: 'pdf' });
  });

  it('Office: firma ZIP/OLE più estensione, testo non estratto', () => {
    expect(detectDocument(ZIP_HEAD, 'Contratto.DOCX')).toMatchObject({ ext: 'docx', text: null, inline: false });
    expect(detectDocument(ZIP_HEAD, 'conti.ods')?.mime).toBe('application/vnd.oasis.opendocument.spreadsheet');
    expect(detectDocument(OLE_HEAD, 'vecchio.xls')?.mime).toBe('application/vnd.ms-excel');
    expect(detectDocument(ZIP_HEAD, 'archivio.zip')).toBeNull();
    expect(detectDocument(OLE_HEAD, 'file.msi')).toBeNull();
  });

  it('testo: solo UTF-8 valido senza byte nulli', () => {
    expect(detectDocument(Buffer.from('spesa;12,50\n'), 'spese.csv')).toMatchObject({ mime: 'text/csv; charset=utf-8', text: 'plain' });
    expect(detectDocument(Buffer.from([0x66, 0x00, 0x6f]), 'note.txt')).toBeNull();
    expect(detectDocument(Buffer.from([0xff, 0xfe, 0x41]), 'note.txt')).toBeNull();
  });

  it('rifiuta HTML, SVG ed eseguibili', () => {
    expect(detectDocument(Buffer.from('<html><script>alert(1)</script>'), 'pagina.html')).toBeNull();
    expect(detectDocument(Buffer.from('<svg onload="x"/>'), 'disegno.svg')).toBeNull();
    expect(detectDocument(Buffer.from('MZ\x90\x00'), 'setup.exe')).toBeNull();
  });
});

describe('nomi e intestazioni', () => {
  it('cleanFileName toglie cartelle e caratteri pericolosi e usa l\'estensione vera', () => {
    expect(cleanFileName('../../etc/passwd', 'txt')).toBe('passwd.txt');
    expect(cleanFileName('C:\\Users\\me\\Bolletta "luce".pdf', 'pdf')).toBe('Bolletta luce.pdf');
    expect(cleanFileName('', 'docx')).toBe('documento.docx');
    expect(cleanFileName('foto.jpg', 'pdf')).toBe('foto.pdf');
  });

  it('contentDisposition con nome accentato (RFC 5987)', () => {
    expect(contentDisposition('Ricevuta caffè.pdf', true)).toBe(`inline; filename="Ricevuta caff_.pdf"; filename*=UTF-8''Ricevuta%20caff%C3%A8.pdf`);
    expect(contentDisposition('a.docx', false)).toMatch(/^attachment; /);
  });

  it('cleanText compatta spazi e righe vuote', () => {
    expect(cleanText('  Totale \t 12  \r\n\n\nfine ')).toBe('Totale 12\nfine');
  });
});

describe('extractDocumentText', () => {
  it('legge il testo di un PDF e di un file di testo', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agenda-doc-'));
    try {
      const pdf = path.join(dir, 'a.pdf');
      await fs.writeFile(pdf, makePdf(['Bolletta luce dicembre', 'Totale 84,20 euro']));
      expect(await extractDocumentText(pdf, 'application/pdf')).toEqual({ text: 'Bolletta luce dicembre\nTotale 84,20 euro', pages: 1 });
      const txt = path.join(dir, 'a.txt');
      await fs.writeFile(txt, 'riga uno\n\n riga  due ');
      expect(await extractDocumentText(txt, 'text/plain; charset=utf-8')).toEqual({ text: 'riga uno\nriga due', pages: null });
      expect(await extractDocumentText(txt, 'application/msword')).toEqual({ text: '', pages: null });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
