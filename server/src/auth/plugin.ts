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

export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!req.user) return reply.code(401).send({ error: 'Non autenticato' });
}

export async function requireAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!req.user) return reply.code(401).send({ error: 'Non autenticato' });
  if (req.user.role !== 'admin') return reply.code(403).send({ error: 'Riservato all\'amministratore' });
}
