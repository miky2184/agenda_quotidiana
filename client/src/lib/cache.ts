import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { api, ApiError } from './api';
import { localDb } from './local';

/**
 * Lettura "cache poi rete": mostra subito l'ultima risposta salvata in IndexedDB,
 * poi la aggiorna dal server. Offline resta la copia locale.
 */
export function useCachedApi<T>(url: string | null): {
  data: T | null;
  setData: Dispatch<SetStateAction<T | null>>;
  error: string | null;
  offline: boolean;
  /** Riscarica dal server senza svuotare quello che si vede (tasto sync, ritorno sulla scheda). */
  refresh: () => Promise<void>;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!url) return;
    let alive = true;
    let fresh = false;
    setData(null);
    setError(null);
    setOffline(false);
    const db = localDb();
    db?.cache
      .get(url)
      .then((c) => alive && !fresh && c && setData(c.data as T))
      .catch(() => {});
    api<T>(url)
      .then((d) => {
        fresh = true;
        if (!alive) return;
        setData(d);
        void db?.cache.put({ key: url, data: d, at: Date.now() }).catch(() => {});
      })
      .catch(async (e: unknown) => {
        if (!alive) return;
        if (e instanceof ApiError) return setError(e.message);
        setOffline(true);
        const c = await db?.cache.get(url).catch(() => undefined);
        if (!alive) return;
        if (c) setData(c.data as T);
        else setError('Sei offline e questa pagina non è ancora disponibile sul dispositivo.');
      });
    return () => {
      alive = false;
    };
  }, [url]);

  const refresh = useCallback(async () => {
    if (!url) return;
    const d = await api<T>(url);
    setData(d);
    setError(null);
    setOffline(false);
    void localDb()?.cache.put({ key: url, data: d, at: Date.now() }).catch(() => {});
  }, [url]);

  return { data, setData, error, offline, refresh };
}
