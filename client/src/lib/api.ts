import { clientId } from './live';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** fetch verso lo stesso origin: il cookie HttpOnly di sessione viaggia da solo. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    credentials: 'same-origin',
    headers: { 'X-Client-Id': clientId, ...(init.body !== undefined && { 'Content-Type': 'application/json' }) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Errore ${res.status}`);
  return data as T;
}

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'user';
  /** Password provvisoria data dall'amministratore: va cambiata prima di tutto il resto. */
  mustChangePassword?: boolean;
}
