import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import { api } from '../lib/api';
import { drafts } from '../lib/drafts';
import { syncStatus } from '../lib/syncStatus';

const DEBOUNCE_MS = 500;
const RETRY_MS = 5000;

interface PageResponse {
  contentJson: JSONContent;
  updatedAt: string | null;
}

/** PUT della pagina; `keepalive` permette di completarlo anche durante la chiusura della scheda. */
export async function putPage(date: string, json: JSONContent, keepalive = false): Promise<void> {
  const res = await fetch(`/api/pages/${date}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contentJson: json }),
    keepalive: keepalive && JSON.stringify(json).length < 60_000,
  });
  if (!res.ok) throw new Error(`Salvataggio non riuscito (${res.status})`);
}

/** Invia le bozze rimaste in sospeso (es. scritte offline) — all'avvio e al ritorno online. */
export async function flushPendingDrafts(userId: string, except?: string): Promise<void> {
  for (const date of drafts.pendingDates(userId)) {
    if (date === except) continue;
    const d = drafts.get(userId, date);
    if (!d) continue;
    const key = `page:${date}`;
    syncStatus.pending(key);
    try {
      await putPage(date, d.json);
      drafts.clear(userId, date, d.ts);
      syncStatus.done(key);
    } catch {
      syncStatus.failed(key);
    }
  }
}

/**
 * Documento di una giornata con autosave invisibile:
 * bozza locale immediata + PUT al server con debounce di 500 ms, retry automatico.
 */
export function usePageDoc(userId: string, date: string) {
  const [initial, setInitial] = useState<JSONContent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const latest = useRef<{ json: JSONContent; ts: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const inflight = useRef<Promise<void> | null>(null);
  const key = `page:${date}`;

  // Caricamento: una bozza locale non sincronizzata ha la precedenza sulla copia del server.
  useEffect(() => {
    let alive = true;
    setInitial(null);
    setLoadError(null);
    const draft = drafts.get(userId, date);
    api<PageResponse>(`/api/pages/${date}`)
      .then((page) => {
        if (!alive) return;
        if (draft) {
          setInitial(draft.json);
          latest.current = draft;
          schedule(0);
        } else {
          setInitial(page.contentJson);
        }
      })
      .catch((e: Error) => {
        if (!alive) return;
        if (draft) {
          setInitial(draft.json); // offline: si continua a scrivere sulla bozza
          latest.current = draft;
          syncStatus.failed(key);
        } else {
          setLoadError(e.message);
        }
      });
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
    inflight.current = p;
    try {
      await p;
      drafts.clear(userId, date, snap.ts);
      if (latest.current === snap) {
        latest.current = null;
        syncStatus.done(key);
      }
    } catch {
      syncStatus.failed(key);
      schedule(RETRY_MS);
    } finally {
      if (inflight.current === p) inflight.current = null;
    }
  }, [userId, date, key]); // eslint-disable-line react-hooks/exhaustive-deps

  function schedule(ms: number) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), ms);
  }

  const onChange = useCallback(
    (json: JSONContent) => {
      drafts.set(userId, date, json);
      latest.current = drafts.get(userId, date) ?? { json, ts: Date.now() };
      syncStatus.pending(key);
      schedule(DEBOUNCE_MS);
    },
    [userId, date, key], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Flush immediato quando si cambia giorno, si nasconde la scheda o si torna online.
  useEffect(() => {
    const flushNow = (keepalive: boolean) => {
      window.clearTimeout(timer.current);
      const snap = latest.current;
      if (!snap) return;
      if (keepalive) putPage(date, snap.json, true).then(() => drafts.clear(userId, date, snap.ts)).catch(() => {});
      else void save();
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

  return { initial, loadError, onChange };
}
