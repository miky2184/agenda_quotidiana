import { useSyncExternalStore } from 'react';

/** Stato di sincronizzazione mostrato dal pallino nell'header: verde / giallo / rosso. */
export type SyncState = 'synced' | 'pending' | 'error';

let state: SyncState = 'synced';
const pendingKeys = new Set<string>();
const errorKeys = new Set<string>();
const listeners = new Set<() => void>();

function recompute() {
  const next: SyncState = errorKeys.size ? 'error' : pendingKeys.size ? 'pending' : 'synced';
  if (next !== state) {
    state = next;
    listeners.forEach((l) => l());
  }
}

export const syncStatus = {
  pending(key: string) {
    pendingKeys.add(key);
    recompute();
  },
  done(key: string) {
    pendingKeys.delete(key);
    errorKeys.delete(key);
    recompute();
  },
  failed(key: string) {
    pendingKeys.delete(key);
    errorKeys.add(key);
    recompute();
  },
  /** Logout: le chiavi in sospeso dell'utente precedente non valgono più. */
  reset() {
    pendingKeys.clear();
    errorKeys.clear();
    recompute();
  },
  get: () => state,
  hasUnsynced: () => pendingKeys.size + errorKeys.size > 0,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useSyncState(): SyncState {
  return useSyncExternalStore(syncStatus.subscribe, syncStatus.get, syncStatus.get);
}

const subscribeOnline = (l: () => void) => {
  window.addEventListener('online', l);
  window.addEventListener('offline', l);
  return () => {
    window.removeEventListener('online', l);
    window.removeEventListener('offline', l);
  };
};

/** Connessione del dispositivo (navigator.onLine). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}
