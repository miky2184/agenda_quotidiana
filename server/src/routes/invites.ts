import { randomBytes } from 'node:crypto';
import { asc, desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { inviteTokens, users } from '../db/schema.js';
import { requireAdmin } from '../auth/plugin.js';

const createSchema = z.object({
  expiresInDays: z.number().int().min(1).max(30).default(7),
});

export async function inviteRoutes(app: FastifyInstance): Promise<void> {
  const usedByUser = alias(users, 'used_by_user');

  app.get('/api/invites', { preHandler: requireAdmin }, async () => {
    const rows = await db
      .select({
        token: inviteTokens.token,
        expiresAt: inviteTokens.expiresAt,
        createdAt: inviteTokens.createdAt,
        usedBy: usedByUser.displayName,
      })
      .from(inviteTokens)
      .leftJoin(usedByUser, eq(usedByUser.id, inviteTokens.usedBy))
      .orderBy(desc(inviteTokens.createdAt));
    return { invites: rows };
  });

  app.post('/api/invites', { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'Durata non valida (1–30 giorni)' });
    const token = randomBytes(9).toString('base64url');
    const expiresAt = new Date(Date.now() + parsed.data.expiresInDays * 86_400_000);
    const [invite] = await db
      .insert(inviteTokens)
      .values({ token, createdBy: req.user!.id, expiresAt })
      .returning({ token: inviteTokens.token, expiresAt: inviteTokens.expiresAt, createdAt: inviteTokens.createdAt });
    return reply.code(201).send({ invite: { ...invite, usedBy: null } });
  });

  app.delete<{ Params: { token: string } }>('/api/invites/:token', { preHandler: requireAdmin }, async (req, reply) => {
    const deleted = await db.delete(inviteTokens).where(eq(inviteTokens.token, req.params.token)).returning();
    if (!deleted.length) return reply.code(404).send({ error: 'Invito non trovato' });
    return { ok: true };
  });

  /** Elenco dei membri della famiglia (solo dati anagrafici, mai contenuti). */
  app.get('/api/users', { preHandler: requireAdmin }, async () => ({
    users: await db
      .select({ id: users.id, username: users.username, displayName: users.displayName, role: users.role, createdAt: users.createdAt })
      .from(users)
      .orderBy(asc(users.createdAt)),
  }));
}
