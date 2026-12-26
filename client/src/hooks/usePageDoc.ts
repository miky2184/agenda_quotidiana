import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import { api, ApiError } from '../lib/api';
import { drafts, type Draft } from '../lib/drafts';
import { localDb } from '../lib/local';
import { canonical, mergeDocs, sameDoc } from '../lib/merge';
import { clientId, live, useLiveEvents } from '../lib/live';
import { syncNow } from '../lib/syncNow';
import { syncStatus } from '../lib/syncStatus';
import type { Task } from '../lib/types';

const DEBOUNCE_MS = 500;
const RETRY_MS = 5000;
/** Controllo degli aggiornamenti da altri dispositivi mentre la pagina è aperta e visibile. */
const POLL_MS = 30_000;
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

/** Ultima versione confermata dal server su questo dispositivo: la "base" dell'unione a tre vie. */
interface Base {
  json: JSONContent;
  updatedAt: string | null;
}

type PutResult = { ok: true; res: PutResponse | null } | { ok: false; server: Base; tasks?: Task[] };

/**
 * Versioni di ogni pagina inviate da questo dispositivo (le ultime). Un 409 che riporta una di queste
 * non è un altro dispositivo: è un nostro salvataggio precedente arrivato al server mentre qui la base
 * non era ancora aggiornata (salvataggio alla chiusura della scheda, app sospesa da iOS…).
 * In quel caso non si unisce nulla: si risalva sopra quella versione, che è già contenuta nell'attuale.
 */
const sent = new Map<string, { doc: string; ts: number }[]>();

/** `ts` = istante in cui la versione è stata scritta qui (quello della bozza): dice quale è più nuova. */
function rememberSent(date: string, json: JSONContent, ts: number): void {
  const list = sent.get(date) ?? [];
  list.push({ doc: canonical(json), ts });
  if (list.length > 20) list.shift();
  sent.set(date, list);
}

/** Istante di scrittura di una nostra versione inviata, o null se non è nostra. */
function ownVersionTs(date: string, json: JSONContent): number | null {
  const c = canonical(json);
  const hit = sent.get(date)?.filter((v) => v.doc === c);
  return hit?.length ? Math.max(...hit.map((v) => v.ts)) : null;
}

export function isOwnVersion(date: string, json: JSONContent): boolean {
  return ownVersionTs(date, json) !== null;
}

/**
 * Giorni aperti in questo momento in un editor: la loro bozza la salva l'editor stesso.
 * La sincronizzazione della coda li salta, altrimenti potrebbe inviare una copia più vecchia
 * in concorrenza con il salvataggio dell'editor.
 */
const openDates = new Map<string, number>();
function markOpen(date: string): () => void {
  openDates.set(date, (openDates.get(date) ?? 0) + 1);
  return () => {
    const n = (openDates.get(date) ?? 1) - 1;
    if (n > 0) openDates.set(date, n);
    else openDates.delete(date);
  };
}

/** Istanti del server confrontabili (stringhe ISO con formati diversi). */
const ts = (v: string | null | undefined) => (v ? Date.parse(v) : NaN);

/**
 * PUT della pagina con la versione di partenza: se un altro dispositivo ha salvato nel frattempo,
 * il server risponde 409 con la sua versione (nessuna sovrascrittura).
 * `keepalive` permette di completarlo anche durante la chiusura della scheda.
 */
export async function putPage(
  date: string,
  json: JSONContent,
  baseUpdatedAt: string | null,
  writtenAt: number,
  keepalive = false,
): Promise<PutResult> {
  const body = JSON.stringify({ contentJson: json, baseUpdatedAt });
  rememberSent(date, json, writtenAt);
  const res = await fetch(`/api/pages/${date}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId },
    body,
    keepalive: keepalive && body.length < 60_000,
    // Mai un salvataggio appeso per sempre (rete instabile, app sospesa): gli altri lo aspettano.
    // Se intanto era arrivato al server, il prossimo 409 lo riconosce come nostro.
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 409) {
    const data = (await res.json()) as { contentJson: JSONContent; updatedAt: string | null; tasks?: Task[] };
    return { ok: false, server: { json: data.contentJson, updatedAt: data.updatedAt }, tasks: data.tasks };
  }
  if (!res.ok) throw new Error(`Salvataggio non riuscito (${res.status})`);
  return { ok: true, res: res.headers.get('content-type')?.includes('json') ? ((await res.json()) as PutResponse) : null };
}

/** Dopo un salvataggio riuscito la copia locale diventa la versione confermata dal server. */
function rememberSaved(date: string, json: JSONContent, res: PutResponse | null): void {
  if (!res) return;
  void localDb()?.pages.put({ date, contentJson: json, updatedAt: res.updatedAt, tasks: res.tasks }).catch(() => {});
}

async function cachedBase(date: string): Promise<Base | null> {
  const c = await localDb()?.pages.get(date).catch(() => undefined);
  return c ? { json: c.contentJson, updatedAt: c.updatedAt } : null;
}

/**
 * Svuota la coda di sincronizzazione (pagine scritte offline) — all'avvio, al ritorno online e col tasto sync.
 * Se nel frattempo la pagina è cambiata su un altro dispositivo, si unisce riga per riga invece di sovrascrivere.
 */
export async function flushPendingDrafts(): Promise<void> {
  for (const d of await drafts.pending()) {
    if (openDates.has(d.date)) continue;
    const key = `page:${d.date}`;
    syncStatus.pending(key);
    try {
      let base = await cachedBase(d.date);
      let json = d.json;
      for (let attempt = 0; ; attempt++) {
        const r = await putPage(d.date, json, base?.updatedAt ?? null, d.ts);
        if (r.ok) {
          rememberSaved(d.date, json, r.res);
          break;
        }
        if (attempt >= 3) throw new Error('conflitto persistente');
        const ownTs = ownVersionTs(d.date, r.server.json);
        // Sul server c'è già una nostra versione scritta dopo questa bozza: inviarla la riporterebbe indietro.
        if (ownTs !== null && ownTs >= d.ts) break;
        if (ownTs === null) json = mergeDocs(base?.json, json, r.server.json);
        base = r.server;
      }
      // La bozza era stata sostituita da una più nuova mentre si salvava? Resta in coda.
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

/** Accesso all'editor aperto: leggere il documento e applicarne uno unito senza perdere il cursore. */
export interface EditorBridge {
  getJSON(): JSONContent;
  /** false se in questo momento non si può (composizione IME in corso): si riproverà. */
  apply(json: JSONContent): boolean;
}

/**
 * Documento di una giornata, offline-first e multi-dispositivo:
 * 1. mostra subito la bozza in coda o la copia locale (IndexedDB);
 * 2. la allinea con il server appena risponde (se non si è ancora scritto nulla);
 * 3. ogni modifica va subito in coda locale e al server con debounce di 500 ms, con retry;
 * 4. il salvataggio dichiara la versione di partenza: se un altro dispositivo ha salvato nel frattempo
 *    si uniscono le due versioni riga per riga — ciò che si sta scrivendo qui non si perde mai;
 * 5. mentre la pagina è visibile, ogni 30 s, al ritorno sulla scheda e col tasto sync si scaricano
 *    le modifiche degli altri dispositivi.
 * `version` cambia quando il documento viene sostituito prima che l'editor sia pronto.
 */
export function usePageDoc(userId: string, date: string, onTasks?: (tasks: Task[]) => void) {
  const [initial, setInitial] = useState<JSONContent | null>(null);
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const onTasksRef = useRef(onTasks);
  onTasksRef.current = onTasks;
  const latest = useRef<Draft | null>(null);
  const base = useRef<Base | null>(null);
  const editor = useRef<EditorBridge | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const inflight = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const loaded = useRef(false);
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
    latest.current = null;
    base.current = null;
    loaded.current = false;
    const unmarkOpen = markOpen(date);
    const db = localDb();

    (async () => {
      const [draft, cached] = await Promise.all([drafts.get(date), db?.pages.get(date).catch(() => undefined)]);
      if (!alive) return;
      if (cached) base.current = { json: cached.contentJson, updatedAt: cached.updatedAt };
      if (draft) {
        latest.current = draft;
        shown = 'draft';
        setInitial(draft.json);
        schedule(0); // la coda va svuotata appena possibile (con unione, se serve)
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
          base.current = { json: page.contentJson, updatedAt: page.updatedAt };
          setInitial(page.contentJson);
        } else if (shown === 'cache' && latest.current === null) {
          base.current = { json: page.contentJson, updatedAt: page.updatedAt };
          if (page.updatedAt !== shownUpdatedAt) {
            // Modificata da un altro dispositivo e qui non si è ancora scritto nulla: si mostra la versione nuova.
            if (!editor.current?.apply(page.contentJson)) {
              setInitial(page.contentJson);
              setVersion((v) => v + 1);
            }
          }
        }
        // shown === 'draft': la base resta la copia locale da cui è partita la bozza; il salvataggio unirà.
        loaded.current = true;
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError) {
          if (shown === null) setLoadError(e.message);
          // Si sta già mostrando la bozza o la copia locale: si può scrivere e aggiornare lo stesso.
          else loaded.current = true;
          return;
        }
        // Rete assente: si continua sulla copia locale, o su un foglio bianco per un giorno mai aperto qui.
        setOffline(true);
        if (shown === null) {
          shown = 'empty';
          setInitial(EMPTY_DOC);
        }
        loaded.current = true;
      }
    })();

    return () => {
      alive = false;
      unmarkOpen();
    };
  }, [userId, date]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Unisce la versione del server con quella dell'editor e la applica (stesso giro di event loop:
   * nessuna battuta può infilarsi tra lettura e scrittura). Restituisce il documento risultante,
   * o null se ora non si può applicare.
   */
  const mergeIntoEditor = (server: Base): JSONContent | null => {
    const ed = editor.current;
    const localNow = ed?.getJSON() ?? latest.current?.json ?? base.current?.json ?? EMPTY_DOC;
    const merged = mergeDocs(base.current?.json, localNow, server.json);
    if (ed && !sameDoc(merged, localNow) && !ed.apply(merged)) return null;
    base.current = server;
    return merged;
  };

  const save = useCallback(async () => {
    const snap = latest.current;
    if (!snap) return;
    if (inflight.current) await inflight.current.catch(() => {});
    if (latest.current !== snap) return; // nel frattempo è arrivata una versione più nuova
    syncStatus.pending(key);
    const p = putPage(date, snap.json, base.current?.updatedAt ?? null, snap.ts);
    inflight.current = p.then(
      () => undefined,
      () => undefined, // l'errore è gestito sotto: qui serve solo sapere quando finisce
    );
    try {
      const r = await p;
      if (!r.ok) {
        if (r.tasks) onTasksRef.current?.(r.tasks);
        const ownTs = ownVersionTs(date, r.server.json);
        if (ownTs !== null) {
          // Era un nostro salvataggio: niente da unire. Se è più vecchio di questo si risalva sopra di esso;
          // se è più nuovo (inviato dalla chiusura della scheda) è già lui la versione giusta.
          base.current = r.server;
          if (ownTs > snap.ts) {
            await drafts.clear(date, snap.ts);
            if (latest.current === snap) {
              latest.current = null;
              syncStatus.done(key);
            }
            return;
          }
          if (mounted.current) schedule(0);
          return;
        }
        // Un altro dispositivo ha salvato: si unisce e si risalva subito, sulla sua versione.
        const merged = mergeIntoEditor(r.server);
        if (merged === null) {
          if (mounted.current) schedule(1000);
          return;
        }
        if (sameDoc(merged, r.server.json)) {
          // Niente da aggiungere: la versione del server contiene già tutto.
          await drafts.clear(date, snap.ts);
          if (latest.current === snap) {
            latest.current = null;
            syncStatus.done(key);
          }
          return;
        }
        latest.current = drafts.set(date, merged);
        if (mounted.current) schedule(0);
        return;
      }
      const res = r.res;
      if (res?.tasks) onTasksRef.current?.(res.tasks);
      if (res) base.current = { json: snap.json, updatedAt: res.updatedAt };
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

  /** Scarica le modifiche degli altri dispositivi. Con modifiche locali in sospeso ci pensa il salvataggio. */
  const pull = useCallback(async () => {
    if (!loaded.current) return;
    if (latest.current) {
      window.clearTimeout(timer.current);
      await save(); // il 409 porta con sé la versione remota e l'unione
      return;
    }
    if (inflight.current) return;
    const before = base.current;
    const page = await api<PageResponse>(`/api/pages/${date}`);
    if (!mounted.current) return;
    // Un salvataggio è stato confermato durante la richiesta: questa risposta può essere già vecchia
    // (unirla riporterebbe indietro la riga che si sta scrivendo, o la duplicherebbe).
    if (base.current !== before) return;
    onTasksRef.current?.(page.tasks ?? []);
    if (page.updatedAt === base.current?.updatedAt) return;
    if (ts(page.updatedAt) <= ts(base.current?.updatedAt)) return;
    if (isOwnVersion(date, page.contentJson)) return;
    // Si è iniziato a scrivere durante la richiesta: unirà il salvataggio.
    if (latest.current || inflight.current) return;
    const merged = mergeIntoEditor({ json: page.contentJson, updatedAt: page.updatedAt });
    if (merged === null) return;
    void localDb()?.pages.put({ date, ...page }).catch(() => {});
    if (!sameDoc(merged, page.contentJson)) {
      latest.current = drafts.set(date, merged);
      schedule(0);
    }
  }, [date, save]); // eslint-disable-line react-hooks/exhaustive-deps

  const onChange = useCallback(
    (json: JSONContent) => {
      latest.current = drafts.set(date, json);
      syncStatus.pending(key);
      schedule(DEBOUNCE_MS);
    },
    [date, key], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // In tempo reale: un altro dispositivo ha salvato questo giorno (o le sue attività), o ci si è riconnessi.
  useLiveEvents(
    (ev) => (ev.type === 'page' && ev.date === date) || ev.type === 'tasks' || ev.type === 'resync',
    () => void pull().catch(() => {}),
  );

  // Aggiornamenti dagli altri dispositivi anche senza il tempo reale: ogni 30 s con la pagina visibile
  // (solo se la connessione degli eventi manca), al ritorno sulla scheda, col tasto sync.
  useEffect(() => {
    const quietPull = () => void pull().catch(() => {});
    const t = window.setInterval(
      () => document.visibilityState === 'visible' && navigator.onLine && !live.isConnected() && quietPull(),
      POLL_MS,
    );
    const onVisible = () => document.visibilityState === 'visible' && quietPull();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', quietPull);
    const off = syncNow.register(() => pull());
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', quietPull);
      off();
    };
  }, [pull]);

  // Flush immediato quando si cambia giorno, si nasconde la scheda o si torna online.
  useEffect(() => {
    const flushNow = (keepalive: boolean) => {
      window.clearTimeout(timer.current);
      const snap = latest.current;
      if (!snap) return;
      if (keepalive) {
        if (inflight.current) return; // un salvataggio è già in corso: la bozza resta in coda
        // Tracciato come gli altri salvataggi: al ritorno sulla scheda si aspetta la sua risposta
        // invece di inviare un secondo salvataggio con la base vecchia.
        const p = putPage(date, snap.json, base.current?.updatedAt ?? null, snap.ts, true)
          .then((r) => {
            // Conflitto mentre la scheda si chiude: la bozza resta in coda e verrà unita alla riapertura.
            if (!r.ok) return;
            if (r.res) base.current = { json: snap.json, updatedAt: r.res.updatedAt };
            rememberSaved(date, snap.json, r.res);
            if (latest.current === snap) {
              latest.current = null;
              syncStatus.done(key);
            }
            return drafts.clear(date, snap.ts);
          })
          .catch(() => {});
        const done: Promise<void> = p.finally(() => {
          if (inflight.current === done) inflight.current = null;
        });
        inflight.current = done;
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
  }, [date, userId, save, key]);

  const bindEditor = useCallback((bridge: EditorBridge | null) => {
    editor.current = bridge;
  }, []);

  return { initial, version, loadError, offline, onChange, bindEditor };
}
