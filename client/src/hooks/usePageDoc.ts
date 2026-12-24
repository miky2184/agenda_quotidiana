import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import { api, ApiError } from '../lib/api';
import { drafts, type Draft } from '../lib/drafts';
import { localDb } from '../lib/local';
import { syncStatus } from '../lib/syncStatus';
import type { Task } from '../lib/types';

const DEBOUNCE_MS = 500;
const RETRY_MS = 5000;
const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

interface PageResponse {
  contentJson: JSONContent;
  updatedAt: string | null;
  tasks: Task[];
}

interface PutResponse {
  updatedAt: string;
  tasks: Task[];
}

/** PUT della pagina; `keepalive` permette di completarlo anche durante la chiusura della scheda. */
export async function putPage(date: string, json: JSONContent, keepalive = false): Promise<PutResponse | null> {
  const res = await fetch(`/api/pages/${date}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contentJson: json }),
    keepalive: keepalive && JSON.stringify(json).length < 60_000,
  });
  if (!res.ok) throw new Error(`Salvataggio non riuscito (${res.status})`);
  return res.headers.get('content-type')?.includes('json') ? ((await res.json()) as PutResponse) : null;
}

/** Dopo un salvataggio riuscito la copia locale diventa la versione confermata dal server. */
function rememberSaved(date: string, json: JSONContent, res: PutResponse | null): void {
  if (!res) return;
  void localDb()?.pages.put({ date, contentJson: json, updatedAt: res.updatedAt, tasks: res.tasks }).catch(() => {});
}

/** Svuota la coda di sincronizzazione (pagine scritte offline) — all'avvio e al ritorno online. */
export async function flushPendingDrafts(except?: string): Promise<void> {
  for (const d of await drafts.pending()) {
    if (d.date === except) continue;
    const key = `page:${d.date}`;
    syncStatus.pending(key);
    try {
      rememberSaved(d.date, d.json, await putPage(d.date, d.json));
      await drafts.clear(d.date, d.ts);
      syncStatus.done(key);
    } catch {
      syncStatus.failed(key);
    }
  }
}

/** Precarica in IndexedDB le pagine attorno a oggi, così sono leggibili anche offline. */
export async function prefetchPages(dates: string[]): Promise<void> {
  const db = localDb();
  if (!db) return;
  for (const date of dates) {
    try {
      const page = await api<PageResponse>(`/api/pages/${date}`);
      if (!(await db.outbox.get(date))) await db.pages.put({ date, ...page });
    } catch {
      return; // offline: si riproverà
    }
  }
}

/**
 * Documento di una giornata, offline-first:
 * 1. mostra subito la bozza in coda o la copia locale (IndexedDB);
 * 2. la allinea con il server appena risponde (se non si è ancora scritto nulla);
 * 3. ogni modifica va subito in coda locale e al server con debounce di 500 ms, con retry.
 * `version` cambia quando il documento viene sostituito da una versione più recente del server.
 */
export function usePageDoc(userId: string, date: string, onTasks?: (tasks: Task[]) => void) {
  const [initial, setInitial] = useState<JSONContent | null>(null);
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const onTasksRef = useRef(onTasks);
  onTasksRef.current = onTasks;
  const latest = useRef<Draft | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const inflight = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const key = `page:${date}`;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let shown: 'draft' | 'cache' | 'server' | 'empty' | null = null;
    let shownUpdatedAt: string | null = null;
    setInitial(null);
    setLoadError(null);
    setOffline(false);
    const db = localDb();

    (async () => {
      const [draft, cached] = await Promise.all([drafts.get(date), db?.pages.get(date).catch(() => undefined)]);
      if (!alive) return;
      if (draft) {
        latest.current = draft;
        shown = 'draft';
        setInitial(draft.json);
        schedule(0); // la coda va svuotata appena possibile
      } else if (cached) {
        shown = 'cache';
        shownUpdatedAt = cached.updatedAt;
        setInitial(cached.contentJson);
      }
      if (cached) onTasksRef.current?.(cached.tasks);

      try {
        const page = await api<PageResponse>(`/api/pages/${date}`);
        if (!alive) return;
        onTasksRef.current?.(page.tasks ?? []);
        if (!(await drafts.get(date))) void db?.pages.put({ date, ...page }).catch(() => {});
        if (!alive) return;
        if (shown === null) {
          shown = 'server';
          setInitial(page.contentJson);
        } else if (shown === 'cache' && page.updatedAt !== shownUpdatedAt && latest.current === null) {
          // Modificata da un altro dispositivo e qui non si è ancora scritto nulla: si mostra la versione nuova.
          setInitial(page.contentJson);
          setVersion((v) => v + 1);
        }
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError) {
          if (shown === null) setLoadError(e.message);
          return;
        }
        // Rete assente: si continua sulla copia locale, o su un foglio bianco per un giorno mai aperto qui.
        setOffline(true);
        if (shown === null) {
          shown = 'empty';
          setInitial(EMPTY_DOC);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [userId, date]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useCallback(async () => {
    const snap = latest.current;
    if (!snap) return;
    if (inflight.current) await inflight.current.catch(() => {});
    if (latest.current !== snap) return; // nel frattempo è arrivata una versione più nuova
    syncStatus.pending(key);
    const p = putPage(date, snap.json);
    inflight.current = p.then(
      () => undefined,
      () => undefined, // l'errore è gestito sotto: qui serve solo sapere quando finisce
    );
    try {
      const res = await p;
      if (res?.tasks) onTasksRef.current?.(res.tasks);
      rememberSaved(date, snap.json, res);
      await drafts.clear(date, snap.ts);
      setOffline(false);
      if (latest.current === snap) {
        latest.current = null;
        syncStatus.done(key);
      }
    } catch {
      syncStatus.failed(key);
      if (!navigator.onLine) setOffline(true);
      // Pagina chiusa: la bozza resta in coda e la invia la sincronizzazione periodica.
      if (mounted.current) schedule(RETRY_MS);
    } finally {
      inflight.current = null;
    }
  }, [date, key]); // eslint-disable-line react-hooks/exhaustive-deps

  function schedule(ms: number) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), ms);
  }

  const onChange = useCallback(
    (json: JSONContent) => {
      latest.current = drafts.set(date, json);
      syncStatus.pending(key);
      schedule(DEBOUNCE_MS);
    },
    [date, key], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Flush immediato quando si cambia giorno, si nasconde la scheda o si torna online.
  useEffect(() => {
    const flushNow = (keepalive: boolean) => {
      window.clearTimeout(timer.current);
      const snap = latest.current;
      if (!snap) return;
      if (keepalive) {
        putPage(date, snap.json, true)
          .then((res) => {
            rememberSaved(date, snap.json, res);
            return drafts.clear(date, snap.ts);
          })
          .catch(() => {});
      } else void save();
    };
    const onHide = () => document.visibilityState === 'hidden' && flushNow(true);
    const onOnline = () => flushNow(false);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('online', onOnline);
      flushNow(false);
    };
  }, [date, userId, save]);

  return { initial, version, loadError, offline, onChange };
}
