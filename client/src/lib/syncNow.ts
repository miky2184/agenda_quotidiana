import { useSyncExternalStore } from 'react';

/**
 * Sincronizzazione manuale (tasto nell'header): ogni parte dell'app registra cosa fare
 * (pagina aperta, coda offline, calendari e meteo del giorno) e il tasto le esegue tutte insieme.
 */
type Handler = () => Promise<unknown>;

const handlers = new Set<Handler>();
const listeners = new Set<() => void>();
let running = false;

function set(v: boolean) {
  running = v;
  listeners.forEach((l) => l());
}

export const syncNow = {
  register(h: Handler): () => void {
    handlers.add(h);
    return () => handlers.delete(h);
  },
  async run(): Promise<boolean> {
    if (running) return true;
    set(true);
    try {
      const results = await Promise.allSettled([...handlers].map((h) => h()));
      // Pausa minima: il giro dell'icona deve essere percepibile anche quando è tutto istantaneo.
      await new Promise((r) => setTimeout(r, 400));
      return results.every((r) => r.status === 'fulfilled');
    } finally {
      set(false);
    }
  },
  get: () => running,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useSyncRunning(): boolean {
  return useSyncExternalStore(syncNow.subscribe, syncNow.get, syncNow.get);
}
