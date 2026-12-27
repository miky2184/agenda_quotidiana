import { describe, expect, it } from 'vitest';
import { docDetails, docKind, documentUrl, formatSize, opensInline } from './documents';

describe('documenti', () => {
  it('formatSize', () => {
    expect(formatSize(900)).toBe('900 B');
    expect(formatSize(86_000)).toBe('84 KB');
    expect(formatSize(2.4 * 1024 * 1024)).toBe('2,4 MB');
  });

  it('docKind e apertura nel browser', () => {
    expect(docKind('application/pdf')).toBe('pdf');
    expect(docKind('text/csv; charset=utf-8')).toBe('text');
    expect(docKind('application/vnd.ms-excel')).toBe('sheet');
    expect(docKind('application/vnd.oasis.opendocument.presentation')).toBe('slides');
    expect(docKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('word');
    expect(opensInline('application/pdf')).toBe(true);
    expect(opensInline('application/msword')).toBe(false);
    expect(documentUrl('x', true)).toBe('/api/documents/x/file?download=1');
  });

  it('docDetails', () => {
    expect(docDetails({ sizeBytes: 86_000, pages: 3, textStatus: 'done', mimeType: 'application/pdf' })).toBe('84 KB · 3 pagine');
    expect(docDetails({ sizeBytes: 500, pages: null, textStatus: 'pending', mimeType: 'application/pdf' })).toBe('500 B · leggo il testo…');
    expect(docDetails({ sizeBytes: 500, pages: 1, textStatus: 'none', mimeType: 'application/pdf' })).toBe('500 B · 1 pagina · senza testo (scansione)');
    expect(docDetails({ sizeBytes: 500, pages: null, textStatus: 'none', mimeType: 'application/msword' })).toBe('500 B');
  });
});
