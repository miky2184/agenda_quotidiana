import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { resolveSession, type SessionUser } from './session.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

/**
 * Risolve la sessione su ogni richiesta /api. Le route protette usano
 * `preHandler: requireAuth` e poi leggono `req.user!.id` per filtrare SEMPRE per user_id.
 */
export function registerAuth(app: FastifyInstance): void {
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req) => {
    if (req.url.startsWith('/api/')) req.user = await resolveSession(req);
  });
}

/** Con la password provvisoria si può solo cambiarla (o uscire): tutto il resto aspetta. */
const ALLOWED_WITH_TEMP_PASSWORD = ['/api/account/password', '/api/auth/me', '/api/auth/logout'];
function needsNewPassword(req: FastifyRequest, reply: FastifyReply): boolean {
  if (!req.user?.mustChangePassword) return false;
  const path = req.url.split('?')[0]!;
  if (ALLOWED_WITH_TEMP_PASSWORD.includes(path)) return false;
  void reply.code(403).send({ error: 'Scegli una nuova password per continuare', code: 'password_change_required' });
  return true;
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!req.user) return reply.code(401).send({ error: 'Non autenticato' });
  if (needsNewPassword(req, reply)) return reply;
}

export async function requireAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!req.user) return reply.code(401).send({ error: 'Non autenticato' });
  if (needsNewPassword(req, reply)) return reply;
  if (req.user.role !== 'admin') return reply.code(403).send({ error: 'Riservato all\'amministratore' });
}
