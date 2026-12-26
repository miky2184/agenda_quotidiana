import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth/plugin.js';
import { sessionHashOf, sessionStillValid } from '../auth/session.js';
import { cleanClientId, subscribe, type LiveConnection } from '../services/live.js';

/** Battito per tenere viva la connessione attraverso Nginx (proxy_read_timeout 120 s) e le reti mobili. */
export const PING_MS = 25_000;
/** Ogni quanto si ricontrolla che la sessione valga ancora (logout da un altro dispositivo, scadenza). */
const SESSION_CHECK_MS = 10 * 60_000;

/**
 * Canale degli aggiornamenti in tempo reale (Server-Sent Events): vedi services/live.ts.
 * `?client=` identifica la scheda, così le sue stesse modifiche non le tornano indietro.
 */
export async function eventRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { client?: string } }>('/api/events', { preHandler: requireAuth }, async (req, reply) => {
    const raw = reply.raw;
    const sessionHash = sessionHashOf(req)!;
    let closed = false;
    let ping: NodeJS.Timeout | undefined;
    let check: NodeJS.Timeout | undefined;
    let unsubscribe: (() => void) | null = null;
    const finish = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      clearInterval(check);
      unsubscribe?.();
      raw.end();
    };
    const conn: LiveConnection = {
      userId: req.user!.id,
      clientId: cleanClientId(req.query.client),
      sessionHash,
      send: (chunk) => {
        if (!closed) raw.write(chunk);
      },
      close: finish,
    };
    unsubscribe = subscribe(conn);
    if (!unsubscribe) return reply.code(429).send({ error: 'Troppe schede aperte' });

    reply.hijack();
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Nginx: niente buffer, ogni evento arriva subito.
      'X-Accel-Buffering': 'no',
    });
    // retry: dopo una caduta il browser si riconnette entro 5 s; "ready" conferma la connessione.
    raw.write(`retry: 5000\n\nevent: ready\ndata: {}\n\n`);
    ping = setInterval(() => conn.send(': ping\n\n'), PING_MS);
    check = setInterval(() => {
      void sessionStillValid(sessionHash).then((ok) => !ok && finish(), () => {});
    }, SESSION_CHECK_MS);
    req.raw.on('close', finish);
    raw.on('error', finish);
  });
}
