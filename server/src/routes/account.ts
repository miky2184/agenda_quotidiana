import { randomInt } from 'node:crypto';
import { and, desc, eq, gt, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { userSessions, users } from '../db/schema.js';
import { requireAdmin, requireAuth } from '../auth/plugin.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { dropSession } from '../services/live.js';

/**
 * Sicurezza dell'account:
 * - i propri dispositivi collegati (sessioni), con la disconnessione a distanza;
 * - il cambio della propria password (scollega gli altri dispositivi);
 * - per l'amministratore: familiari, reset della password con una provvisoria e disconnessione.
 */

const uuid = z.uuid();
const newPassword = z.string().min(8, 'La nuova password deve avere almeno 8 caratteri').max(200, 'Password troppo lunga');
const passwordSchema = z.object({ current: z.string().min(1, 'Scrivi la password attuale').max(200), next: newPassword }).strict();

/** Password provvisoria leggibile e da dettare: niente lettere ambigue (0/O, 1/l/I). */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function temporaryPassword(): string {
  const group = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${group()}-${group()}-${group()}`;
}

/** Chiude le sessioni indicate e le loro connessioni in tempo reale. */
async function endSessions(where: ReturnType<typeof and>): Promise<number> {
  const gone = await db.delete(userSessions).where(where).returning({ hash: userSessions.tokenHash });
  for (const g of gone) dropSession(g.hash);
  return gone.length;
}

export async function accountRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/account/sessions', { preHandler: requireAuth }, async (req) => {
    const rows = await db
      .select({
        id: userSessions.id,
        userAgent: userSessions.userAgent,
        ip: userSessions.ip,
        createdAt: userSessions.createdAt,
        lastSeenAt: userSessions.lastSeenAt,
      })
      .from(userSessions)
      .where(and(eq(userSessions.userId, req.user!.id), gt(userSessions.expiresAt, new Date())))
      .orderBy(desc(userSessions.lastSeenAt));
    return { sessions: rows.map((r) => ({ ...r, current: r.id === req.user!.sessionId })) };
  });

  app.delete<{ Params: { id: string } }>('/api/account/sessions/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    if (req.params.id === req.user!.sessionId) return reply.code(409).send({ error: 'Per questo dispositivo usa Esci' });
    const n = await endSessions(and(eq(userSessions.userId, req.user!.id), eq(userSessions.id, req.params.id)));
    if (!n) return reply.code(404).send({ error: 'Dispositivo non trovato' });
    return { ok: true };
  });

  app.post('/api/account/sessions/logout-others', { preHandler: requireAuth }, async (req) => ({
    ended: await endSessions(and(eq(userSessions.userId, req.user!.id), ne(userSessions.id, req.user!.sessionId))),
  }));

  app.post(
    '/api/account/password',
    { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      const parsed = passwordSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Dati non validi' });
      const { current, next } = parsed.data;
      const [u] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, req.user!.id));
      if (!u || !(await verifyPassword(current, u.hash))) return reply.code(400).send({ error: 'La password attuale non è corretta' });
      if (next === current) return reply.code(400).send({ error: 'La nuova password deve essere diversa da quella attuale' });
      await db
        .update(users)
        .set({ passwordHash: await hashPassword(next), mustChangePassword: false, passwordChangedAt: new Date() })
        .where(eq(users.id, req.user!.id));
      // Chi conosceva la vecchia password non resta collegato altrove; questo dispositivo sì.
      const ended = await endSessions(and(eq(userSessions.userId, req.user!.id), ne(userSessions.id, req.user!.sessionId)));
      req.log.info({ userId: req.user!.id, ended }, 'password cambiata');
      return { ok: true, ended };
    },
  );

  // ---- Amministratore ----
  app.get('/api/admin/users', { preHandler: requireAdmin }, async () => {
    const rows = await db.execute<{
      id: string;
      username: string;
      display_name: string;
      role: 'admin' | 'user';
      must_change_password: boolean;
      password_changed_at: string | null;
      created_at: string;
      sessions: number;
      last_seen_at: string | null;
    }>(sql`
      SELECT u.id, u.username, u.display_name, u.role, u.must_change_password, u.password_changed_at, u.created_at,
             count(s.token_hash) FILTER (WHERE s.expires_at > now())::int AS sessions,
             max(s.last_seen_at) FILTER (WHERE s.expires_at > now()) AS last_seen_at
      FROM users u LEFT JOIN user_sessions s ON s.user_id = u.id
      GROUP BY u.id
      ORDER BY u.created_at`);
    return {
      users: [...rows].map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        role: r.role,
        mustChangePassword: r.must_change_password,
        passwordChangedAt: r.password_changed_at,
        createdAt: r.created_at,
        sessions: r.sessions,
        lastSeenAt: r.last_seen_at,
      })),
    };
  });

  /**
   * Password dimenticata: l'amministratore ne genera una provvisoria (mostrata una volta sola, da
   * dettare o mandare al familiare), che va cambiata al primo accesso. Tutti i suoi dispositivi escono.
   */
  app.post<{ Params: { id: string } }>(
    '/api/admin/users/:id/reset-password',
    { preHandler: requireAdmin, config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      if (!uuid.safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
      if (req.params.id === req.user!.id) return reply.code(409).send({ error: 'Per la tua password usa Cambia password' });
      const temp = temporaryPassword();
      const up = await db
        .update(users)
        .set({ passwordHash: await hashPassword(temp), mustChangePassword: true, passwordChangedAt: new Date() })
        .where(eq(users.id, req.params.id))
        .returning({ username: users.username });
      if (!up.length) return reply.code(404).send({ error: 'Utente non trovato' });
      const ended = await endSessions(and(eq(userSessions.userId, req.params.id)));
      req.log.info({ admin: req.user!.id, userId: req.params.id, ended }, 'password reimpostata dall’amministratore');
      return { username: up[0]!.username, temporaryPassword: temp, ended };
    },
  );

  app.delete<{ Params: { id: string } }>('/api/admin/users/:id/sessions', { preHandler: requireAdmin }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const own = req.params.id === req.user!.id;
    // Sui propri dispositivi l'amministratore resta collegato a questo.
    const ended = await endSessions(
      own ? and(eq(userSessions.userId, req.params.id), ne(userSessions.id, req.user!.sessionId)) : and(eq(userSessions.userId, req.params.id)),
    );
    return { ended };
  });
}
