import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { pushSubscriptions, userSettings } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { getVapidPublicKey, sendToUser } from '../services/push.js';
import { assertPublic, UnsafeUrlError } from '../lib/safeFetch.js';
import { sentOnAfterChange } from '../services/notifications.js';
import { sendEmail, sendTelegram, smtpConfigured, TELEGRAM_CHAT_RE, TELEGRAM_TOKEN_RE } from '../services/fallback.js';

const subscribeSchema = z.object({
  endpoint: z.url().max(2000).refine((u) => u.startsWith('https://'), 'Endpoint non valido'),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
  label: z.string().trim().max(80).default(''),
});

const notifyPatch = z
  .object({
    telegramBotToken: z.string().trim().regex(TELEGRAM_TOKEN_RE, 'Token del bot non valido').nullable(),
    telegramChatId: z.string().trim().regex(TELEGRAM_CHAT_RE, 'Chat ID non valido').nullable(),
    notifyEmail: z.email('Email non valida').max(200).nullable(),
    dueDigestTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Ora non valida').nullable(),
    notifyLists: z.boolean(),
  })
  .partial()
  .strict();

/** Stato dei canali di notifica (il token Telegram non torna mai al client). */
async function notifyState(userId: string) {
  const [s] = await db
    .select({
      token: userSettings.telegramBotToken,
      chat: userSettings.telegramChatId,
      email: userSettings.notifyEmail,
      digest: userSettings.dueDigestTime,
      lists: userSettings.notifyLists,
    })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  return {
    // Senza riga valgono i predefiniti della tabella: riepilogo alle 08:00, liste attive.
    dueDigestTime: s ? s.digest : '08:00',
    notifyLists: s?.lists ?? true,
    telegramConfigured: Boolean(s?.token),
    telegramChatId: s?.chat ?? null,
    notifyEmail: s?.email ?? null,
    smtpAvailable: smtpConfigured(),
  };
}

export async function pushRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/push/key', { preHandler: requireAuth }, async () => ({ publicKey: getVapidPublicKey() }));

  /** Dispositivi abilitati alle notifiche (multi-dispositivo per utente). */
  app.get('/api/push/devices', { preHandler: requireAuth }, async (req) => ({
    devices: await db
      .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint, label: pushSubscriptions.deviceLabel, createdAt: pushSubscriptions.createdAt })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, req.user!.id))
      .orderBy(asc(pushSubscriptions.createdAt)),
  }));

  app.post('/api/push/subscribe', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = subscribeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Sottoscrizione non valida' });
    const { endpoint, keys, label } = parsed.data;
    const userId = req.user!.id;
    // Gli endpoint push sono servizi pubblici (Apple, Google, Mozilla): mai indirizzi della rete interna.
    try {
      await assertPublic(new URL(endpoint));
    } catch (e) {
      return reply.code(400).send({ error: e instanceof UnsafeUrlError ? 'Endpoint non valido' : 'Endpoint non raggiungibile' });
    }
    // Lo stesso browser può passare a un altro utente (logout/login): l'endpoint segue l'ultimo.
    await db
      .insert(pushSubscriptions)
      .values({ userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, deviceLabel: label })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: keys.p256dh, auth: keys.auth, deviceLabel: label } });
    return reply.code(201).send({ ok: true });
  });

  app.delete<{ Params: { id: string } }>('/api/push/devices/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.id, req.params.id), eq(pushSubscriptions.userId, req.user!.id)));
    return { ok: true };
  });

  /** Disattivazione dal dispositivo stesso (per endpoint). */
  app.post('/api/push/unsubscribe', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = z.object({ endpoint: z.string().max(2000) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Richiesta non valida' });
    await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, parsed.data.endpoint), eq(pushSubscriptions.userId, req.user!.id)));
    return { ok: true };
  });

  app.post('/api/push/test', { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const delivered = await sendToUser(req.user!.id, { title: '🔔 Agenda', body: 'Le notifiche funzionano.', url: '/', tag: 'test' }, req.log);
    return { delivered };
  });

  // ---- Canale di riserva (Telegram / email) ----
  app.get('/api/settings/notifications', { preHandler: requireAuth }, async (req) => notifyState(req.user!.id));

  app.patch('/api/settings/notifications', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = notifyPatch.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Dati non validi' });
    const userId = req.user!.id;
    const d = parsed.data;
    await db.insert(userSettings).values({ userId }).onConflictDoNothing();
    await db
      .update(userSettings)
      .set({
        ...(d.telegramBotToken !== undefined && { telegramBotToken: d.telegramBotToken }),
        ...(d.telegramChatId !== undefined && { telegramChatId: d.telegramChatId }),
        ...(d.notifyEmail !== undefined && { notifyEmail: d.notifyEmail }),
        ...(d.dueDigestTime !== undefined && { dueDigestTime: d.dueDigestTime }),
        // Ora già passata oggi: si parte da domani (niente riepilogo a sorpresa appena salvato).
        ...(d.dueDigestTime && sentOnAfterChange(d.dueDigestTime) && { dueDigestSentOn: sentOnAfterChange(d.dueDigestTime) }),
        ...(d.notifyLists !== undefined && { notifyLists: d.notifyLists }),
      })
      .where(eq(userSettings.userId, userId));
    return notifyState(userId);
  });

  app.post<{ Body: { channel?: string } }>(
    '/api/settings/notifications/test',
    { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const [s] = await db
        .select({ token: userSettings.telegramBotToken, chat: userSettings.telegramChatId, email: userSettings.notifyEmail })
        .from(userSettings)
        .where(eq(userSettings.userId, req.user!.id));
      try {
        if (req.body?.channel === 'email') {
          if (!s?.email) return reply.code(400).send({ error: 'Imposta prima un indirizzo email' });
          await sendEmail(s.email, '🔔 Agenda: prova', 'Il canale di riserva via email funziona.');
        } else {
          if (!s?.token || !s.chat) return reply.code(400).send({ error: 'Imposta prima token e chat ID' });
          await sendTelegram(s.token, s.chat, '🔔 Agenda: il canale di riserva su Telegram funziona.');
        }
        return { ok: true };
      } catch (e) {
        return reply.code(502).send({ error: (e as Error).message });
      }
    },
  );
}
