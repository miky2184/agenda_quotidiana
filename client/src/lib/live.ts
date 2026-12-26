import { useEffect, useRef, useSyncExternalStore } from 'react';
import { uuid } from './uuid';

/**
 * Aggiornamenti in tempo reale dal server (Server-Sent Events su /api/events): quando un altro
 * dispositivo o un familiare cambia qualcosa, arriva un avviso con il tipo e il giorno o la lista;
 * chi mostra quei dati li riscarica. Se la connessione cade, il browser la riapre da solo; alla
 * riconnessione arriva un evento `resync` (si riallinea tutto: qualcosa può essere sfuggito).
 * Il controllo periodico delle pagine resta come rete di sicurezza quando la connessione non c'è.
 */
export type LiveEventType = 'page' | 'tasks' | 'reminders' | 'photos' | 'lists' | 'links' | 'events' | 'resync';

export interface LiveEvent {
  type: LiveEventType;
  date?: string;
  listId?: string;
}

/** Identifica questa scheda: le sue stesse modifiche non le tornano indietro come avvisi. */
export const clientId = uuid();

type Handler = (ev: LiveEvent) => void;
const handlers = new Set<Handler>();
const statusListeners = new Set<() => void>();

let source: EventSource | null = null;
let started = false;
let connected = false;
let everConnected = false;
let retryTimer: number | undefined;

function setConnected(v: boolean) {
  if (connected === v) return;
  connected = v;
  for (const l of statusListeners) l();
}

function dispatch(ev: LiveEvent) {
  for (const h of [...handlers]) {
    try {
      h(ev);
    } catch {
      /* un gestore che sbaglia non deve fermare gli altri */
    }
  }
}

function open() {
  window.clearTimeout(retryTimer);
  source?.close();
  if (!started || typeof EventSource === 'undefined') return;
  const es = new EventSource(`/api/events?client=${encodeURIComponent(clientId)}`, { withCredentials: true });
  source = es;
  es.addEventListener('ready', () => {
    const reconnect = everConnected;
    everConnected = true;
    setConnected(true);
    if (reconnect) dispatch({ type: 'resync' });
  });
  es.addEventListener('change', (e) => {
    try {
      dispatch(JSON.parse((e as MessageEvent<string>).data) as LiveEvent);
    } catch {
      /* evento malformato: ignorato */
    }
  });
  es.onerror = () => {
    setConnected(false);
    // Con un errore HTTP (sessione scaduta, troppe schede) il browser non riprova: si ritenta più tardi.
    if (es.readyState === EventSource.CLOSED && source === es) retryTimer = window.setTimeout(open, 60_000);
  };
}

function onVisible() {
  // iOS chiude le connessioni delle app in background: al ritorno si riapre subito.
  if (document.visibilityState === 'visible' && started && !connected) open();
}
function onOnline() {
  if (started && !connected) open();
}

export const live = {
  start(): void {
    if (started) return;
    started = true;
    everConnected = false;
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    open();
  },
  stop(): void {
    started = false;
    window.clearTimeout(retryTimer);
    source?.close();
    source = null;
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    setConnected(false);
  },
  on(handler: Handler): () => void {
    handlers.add(handler);
    return () => handlers.delete(handler);
  },
  isConnected(): boolean {
    return connected;
  },
  subscribeStatus(l: () => void): () => void {
    statusListeners.add(l);
    return () => statusListeners.delete(l);
  },
};

export function useLiveConnected(): boolean {
  return useSyncExternalStore(live.subscribeStatus, live.isConnected, () => false);
}

/**
 * Chiama `handler` quando arriva un avviso che interessa (`match`), raggruppando quelli ravvicinati
 * (chi scrive su un altro dispositivo salva ogni mezzo secondo): al massimo una chiamata ogni `delayMs`.
 */
export function useLiveEvents(match: (ev: LiveEvent) => boolean, handler: () => void, delayMs = 600): void {
  const matchRef = useRef(match);
  const handlerRef = useRef(handler);
  matchRef.current = match;
  handlerRef.current = handler;
  useEffect(() => {
    let timer: number | undefined;
    let last = 0;
    const off = live.on((ev) => {
      if (!matchRef.current(ev)) return;
      if (timer !== undefined) return; // già in programma: raccoglie anche questo
      const wait = Math.max(0, last + delayMs - Date.now());
      timer = window.setTimeout(() => {
        timer = undefined;
        last = Date.now();
        handlerRef.current();
      }, Math.max(wait, 150));
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [delayMs]);
}
