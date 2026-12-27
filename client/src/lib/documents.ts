import { api } from './api';
import { upload } from './media';

export interface DayDocument {
  id: string;
  pageDate: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  caption: string;
  textStatus: 'pending' | 'done' | 'none' | 'failed';
  pages: number | null;
  createdAt: string;
}

/** Formati accettati (il server li riconosce comunque dal contenuto). */
export const DOCUMENT_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.txt,.md,.csv';
export const MAX_DOCUMENT_MB = 25;

export const documentUrl = (id: string, download = false) => `/api/documents/${id}/file${download ? '?download=1' : ''}`;

export const documentsApi = {
  list: (date: string) => api<{ items: DayDocument[] }>(`/api/documents?date=${date}`).then((r) => r.items),
  upload: (date: string, file: File) => upload<DayDocument>(`/api/documents?date=${date}`, 'file', file, file.name || 'documento'),
  update: (id: string, caption: string) => api<DayDocument>(`/api/documents/${id}`, { method: 'PATCH', body: { caption } }),
  remove: (id: string) => api<null>(`/api/documents/${id}`, { method: 'DELETE' }),
};

/** "84 KB", "2,4 MB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

export type DocKind = 'pdf' | 'word' | 'sheet' | 'slides' | 'text';

export function docKind(mime: string): DocKind {
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('text/')) return 'text';
  if (/spreadsheet|excel/.test(mime)) return 'sheet';
  if (/presentation|powerpoint/.test(mime)) return 'slides';
  return 'word';
}

/** PDF e testo si aprono nel browser, gli Office si scaricano. */
export const opensInline = (mime: string) => docKind(mime) === 'pdf' || docKind(mime) === 'text';

/** Riga sotto il nome: dimensione, pagine, stato della lettura del testo. */
export function docDetails(d: Pick<DayDocument, 'sizeBytes' | 'pages' | 'textStatus' | 'mimeType'>): string {
  const parts = [formatSize(d.sizeBytes)];
  if (d.pages) parts.push(d.pages === 1 ? '1 pagina' : `${d.pages} pagine`);
  if (d.textStatus === 'pending') parts.push('leggo il testo…');
  else if (d.textStatus === 'none' && docKind(d.mimeType) === 'pdf') parts.push('senza testo (scansione)');
  else if (d.textStatus === 'failed') parts.push('testo non leggibile');
  return parts.join(' · ');
}
