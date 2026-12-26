import { timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { inviteTokens, userSettings, users } from '../db/schema.js';
import { getDummyHash, hashPassword, verifyPassword } from '../auth/password.js';
import { createSession, destroySession } from '../auth/session.js';
import { requireAuth } from '../auth/plugin.js';

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/, 'Username: 3–32 caratteri tra lettere, numeri, punto, trattino e underscore');

const registerSchema = z.object({
  username: usernameSchema,
  displayName: z.string().trim().min(1, 'Nome obbligatorio').max(60),
  password: z.string().min(8, 'La password deve avere almeno 8 caratteri').max(200),
  inviteCode: z.string().trim().max(200).optional(),
});

const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1).max(64),
  password: z.string().min(1).max(200),
});

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

async function countUsers(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  return row?.n ?? 0;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  /** Stato pubblico: serve al client per decidere fra "crea il primo account" e login. */
  app.get('/api/auth/status', async () => ({
    needsSetup: (await countUsers()) === 0,
  }));

  app.post(
    '/api/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Dati non validi' });
      const { username, displayName, password, inviteCode } = parsed.data;
      const passwordHash = await hashPassword(password);

      try {
        const user = await db.transaction(async (tx) => {
          // Serializza le registrazioni: evita che due "primi utenti" diventino entrambi admin.
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('agenda_register'))`);
          const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(users)) as [{ n: number }];
          const isFirst = n === 0;

          let inviteToken: string | null = null;
          if (!isFirst) {
            if (!inviteCode) throw new HttpError(403, 'Registrazione su invito: inserisci il codice di invito');
            const matchesEnv = config.inviteCode !== '' && safeEqual(inviteCode, config.inviteCode);
            if (!matchesEnv) {
              const [tok] = await tx
                .select({ token: inviteTokens.token })
                .from(inviteTokens)
                .where(and(eq(inviteTokens.token, inviteCode), isNull(inviteTokens.usedBy), gt(inviteTokens.expiresAt, new Date())))
                .for('update')
                .limit(1);
              if (!tok) throw new HttpError(403, 'Codice di invito non valido, già usato o scaduto');
              inviteToken = tok.token;
            }
          }

          const existing = await tx.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
          if (existing.length) throw new HttpError(409, 'Username già in uso');

          const [created] = await tx
            .insert(users)
            .values({ username, displayName, passwordHash, role: isFirst ? 'admin' : 'user' })
            .returning({ id: users.id, username: users.username, displayName: users.displayName, role: users.role });
          await tx.insert(userSettings).values({ userId: created!.id });
          if (inviteToken) {
            await tx.update(inviteTokens).set({ usedBy: created!.id }).where(eq(inviteTokens.token, inviteToken));
          }
          return created!;
        });

        await createSession(reply, user.id, req.headers['user-agent'], req.ip);
        req.log.info({ userId: user.id, role: user.role }, 'nuovo utente registrato');
        return reply.code(201).send({ user });
      } catch (err) {
        if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
        throw err;
      }
    },
  );

  app.post(
    '/api/auth/login',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
          errorResponseBuilder: () => ({
            statusCode: 429,
            error: 'Troppi tentativi di accesso. Riprova tra qualche minuto.',
          }),
        },
      },
    },
    async (req, reply) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Inserisci username e password' });
      const { username, password } = parsed.data;

      const [user] = await db.select().from(users).where(eq(users.username, username)).limit(1);
      const ok = await verifyPassword(password, user?.passwordHash ?? (await getDummyHash()));
      if (!user || !ok) return reply.code(401).send({ error: 'Credenziali non valide' });

      await createSession(reply, user.id, req.headers['user-agent'], req.ip);
      return {
        user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role, mustChangePassword: user.mustChangePassword },
      };
    },
  );

  app.post('/api/auth/logout', async (req, reply) => {
    await destroySession(req, reply);
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (req) => ({ user: req.user }));
}
