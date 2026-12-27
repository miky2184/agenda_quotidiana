import { clientId } from './live';
import { api, ApiError } from './api';

export interface Attachment {
  id: string;
  pageDate: string;
  caption: string | null;
  ocrText: string;
  ocrStatus: 'pending' | 'done' | 'failed';
  hideInPrint: boolean;
  createdAt: string;
}

export const sketchSrc = (id: string, v: unknown) => `/api/sketches/${encodeURIComponent(id)}/svg?v=${Number(v) || 0}`;

export const photoUrl = (id: string, kind: 'thumb' | 'file' = 'thumb') => `/api/attachments/${id}/${kind}`;

/** Upload multipart (stesso origin: il cookie di sessione viaggia da solo). */
export async function upload<T>(path: string, field: string, blob: Blob, filename: string): Promise<T> {
  const form = new FormData();
  form.append(field, blob, filename);
  let res: Response;
  try {
    res = await fetch(path, { method: 'POST', body: form, credentials: 'same-origin', headers: { 'X-Client-Id': clientId } });
  } catch {
    throw new ApiError(0, 'Serve la connessione al server');
  }
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Errore ${res.status}`);
  return data as T;
}

export const attachmentsApi = {
  list: (date: string) => api<{ items: Attachment[] }>(`/api/attachments?date=${date}`).then((r) => r.items),
  upload: (date: string, file: File) => upload<Attachment>(`/api/attachments?date=${date}`, 'file', file, file.name || 'foto.jpg'),
  update: (id: string, patch: { caption?: string; hideInPrint?: boolean }) =>
    api<Attachment>(`/api/attachments/${id}`, { method: 'PATCH', body: patch }),
  retryOcr: (id: string) => api<Attachment>(`/api/attachments/${id}/ocr`, { method: 'POST', body: {} }),
  remove: (id: string) => api<null>(`/api/attachments/${id}`, { method: 'DELETE' }),
};

const EXT: Record<string, string> = { 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg' };

export async function transcribe(audio: Blob): Promise<string> {
  const mime = audio.type.split(';')[0] ?? '';
  const r = await upload<{ text: string }>('/api/voice/transcribe', 'file', audio, `nota.${EXT[mime] ?? 'webm'}`);
  return r.text;
}

/** Formato di registrazione: WebM/Opus dove c'è (Chrome, Firefox), altrimenti MP4/AAC (Safari iOS/iPadOS). */
export function recordingMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return '';
}
