import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { userSessions, users } from '../db/schema.js';
import { dropSession } from '../services/live.js';

export const SESSION_COOKIE = 'agenda_session';
const SESSION_MS = config.sessionDays * 24 * 60 * 60 * 1000;

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'user';
  mustChangePassword: boolean;
  /** Sessione della richiesta (id pubblico): "questo dispositivo" nell'elenco delle sessioni. */
  sessionId: string;
}

/** Ogni quanto aggiornare "ultimo accesso" (non a ogni richiesta). */
const SEEN_EVERY_MS = 5 * 60_000;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function createSession(reply: FastifyReply, userId: string, userAgent = '', ip = ''): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await db.insert(userSessions).values({
    tokenHash: sha256(token),
    userId,
    userAgent: userAgent.slice(0, 300),
    ip: ip.slice(0, 64),
    expiresAt,
  });
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export async function destroySession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = req.cookies[SESSION_COOKIE];
  if (token) {
    await db.delete(userSessions).where(eq(userSessions.tokenHash, sha256(token)));
    dropSession(sha256(token));
  }
  reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, secure: config.cookieSecure, sameSite: 'lax' });
}

export async function resolveSession(req: FastifyRequest): Promise<SessionUser | null> {
  const token = req.cookies[SESSION_COOKIE];
  if (!token) return null;
  const hash = sha256(token);
  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      role: users.role,
      mustChangePassword: users.mustChangePassword,
      sessionId: userSessions.id,
      lastSeenAt: userSessions.lastSeenAt,
    })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(and(eq(userSessions.tokenHash, hash), gt(userSessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const { lastSeenAt, ...user } = row;
  if (Date.now() - lastSeenAt.getTime() > SEEN_EVERY_MS) {
    // Ultimo accesso e indirizzo per l'elenco dei dispositivi: senza attendere, un errore non blocca la richiesta.
    void db
      .update(userSessions)
      .set({ lastSeenAt: new Date(), ip: (req.ip ?? '').slice(0, 64) })
      .where(eq(userSessions.tokenHash, hash))
      .catch(() => {});
  }
  return user;
}

/** Hash del token della richiesta (identifica la sessione senza conservare il token). */
export function sessionHashOf(req: FastifyRequest): string | null {
  const token = req.cookies[SESSION_COOKIE];
  return token ? sha256(token) : null;
}

/** La sessione esiste ancora e non è scaduta? (connessioni lunghe: eventi in tempo reale) */
export async function sessionStillValid(hash: string): Promise<boolean> {
  const rows = await db
    .select({ id: userSessions.userId })
    .from(userSessions)
    .where(and(eq(userSessions.tokenHash, hash), gt(userSessions.expiresAt, new Date())))
    .limit(1);
  return rows.length > 0;
}

export async function purgeExpiredSessions(): Promise<void> {
  await db.delete(userSessions).where(lt(userSessions.expiresAt, new Date()));
}
