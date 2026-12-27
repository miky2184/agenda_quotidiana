/**
 * Aggiornamenti in tempo reale: ogni scheda aperta tiene una connessione Server-Sent Events
 * (`GET /api/events`) e riceve un avviso quando qualcosa cambia su un altro dispositivo o per mano
 * di un altro familiare (liste condivise). L'avviso dice solo *cosa* è cambiato (tipo, giorno, lista):
 * il contenuto lo riscarica il client con le API di sempre, con i soliti controlli di accesso.
 *
 * Tutto in memoria: l'app gira in un solo processo. Un evento perso (connessione caduta) non è un
 * problema: alla riconnessione il client riallinea tutto, e il controllo periodico resta come rete.
 */

export type LiveEventType = 'page' | 'tasks' | 'reminders' | 'photos' | 'lists' | 'links' | 'events';

export interface LiveEvent {
  type: LiveEventType;
  /** Giorno interessato (pagine, attività, promemoria, foto), se ce n'è uno. */
  date?: string;
  listId?: string;
}

export interface LiveConnection {
  userId: string;
  /** Identificativo della scheda: i suoi stessi cambiamenti non le vengono rimandati. */
  clientId: string | null;
  /** Hash del token di sessione: al logout la connessione si chiude. */
  sessionHash: string;
  send(chunk: string): void;
  close(): void;
}

export const MAX_CONNECTIONS_PER_USER = 20;

const byUser = new Map<string, Set<LiveConnection>>();

/** Registra una connessione; false se l'utente ne ha già troppe aperte. Restituisce come toglierla. */
export function subscribe(conn: LiveConnection): (() => void) | null {
  let set = byUser.get(conn.userId);
  if (!set) byUser.set(conn.userId, (set = new Set()));
  if (set.size >= MAX_CONNECTIONS_PER_USER) return null;
  set.add(conn);
  return () => {
    set.delete(conn);
    if (!set.size && byUser.get(conn.userId) === set) byUser.delete(conn.userId);
  };
}

export function formatEvent(ev: LiveEvent): string {
  return `event: change\ndata: ${JSON.stringify(ev)}\n\n`;
}

/** Avvisa le schede aperte degli utenti indicati, tranne quella da cui arriva la modifica. */
export function publish(userIds: Iterable<string>, ev: LiveEvent, originClientId?: string | null): number {
  const chunk = formatEvent(ev);
  let sent = 0;
  for (const userId of new Set(userIds)) {
    for (const conn of byUser.get(userId) ?? []) {
      if (originClientId && conn.clientId === originClientId) continue;
      try {
        conn.send(chunk);
        sent++;
      } catch {
        /* connessione già chiusa: la toglie il suo gestore */
      }
    }
  }
  return sent;
}

/** Logout: chiude le connessioni aperte con quella sessione. */
export function dropSession(sessionHash: string): void {
  for (const set of byUser.values()) {
    for (const conn of [...set]) if (conn.sessionHash === sessionHash) conn.close();
  }
}

/** Chiusura del server: termina tutte le connessioni. */
export function closeAll(): void {
  for (const set of [...byUser.values()]) for (const conn of [...set]) conn.close();
}

export function connectionCount(): { connections: number; users: number } {
  let connections = 0;
  for (const set of byUser.values()) connections += set.size;
  return { connections, users: byUser.size };
}

/**
 * Modifiche che riguardano solo il proprio utente (gli altri suoi dispositivi), riconosciute dalla
 * rotta: un hook le avvisa dopo ogni risposta riuscita. Pagine e liste condivise hanno avvisi propri.
 */
export function ownerEventFor(method: string, url: string | undefined): LiveEventType | null {
  if (method === 'GET' || method === 'HEAD' || !url) return null;
  if (url.startsWith('/api/tasks') || url.startsWith('/api/recurring')) return 'tasks';
  if (url.startsWith('/api/reminders')) return 'reminders';
  if (url.startsWith('/api/attachments') || url.startsWith('/api/documents')) return 'photos';
  if (url.startsWith('/api/links')) return 'links';
  return null;
}

/** Scheda da cui arriva la richiesta (header X-Client-Id inviato da ogni chiamata del client). */
export function originOf(req: { headers: Record<string, string | string[] | undefined> }): string | null {
  return cleanClientId(req.headers['x-client-id']);
}

/** Identificativo della scheda dichiarato dal client (header X-Client-Id o parametro): solo formato sicuro. */
export function cleanClientId(v: unknown): string | null {
  return typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : null;
}
