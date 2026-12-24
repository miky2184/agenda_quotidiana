import fs from 'node:fs/promises';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import * as webpush from 'web-push';
import type { FastifyBaseLogger } from 'fastify';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { pushSubscriptions } from '../db/schema.js';

let vapidPublicKey = '';

/**
 * Chiavi VAPID: da env se presenti, altrimenti generate al primo avvio e salvate accanto agli upload
 * (bind-mount persistente): cambiarle invaliderebbe tutte le sottoscrizioni dei dispositivi.
 */
export async function initPush(log: FastifyBaseLogger): Promise<void> {
  let { publicKey, privateKey } = config.vapid;
  if (!publicKey || !privateKey) {
    const file = path.join(config.uploadsDir, '.vapid.json');
    try {
      ({ publicKey, privateKey } = JSON.parse(await fs.readFile(file, 'utf8')) as { publicKey: string; privateKey: string });
    } catch {
      ({ publicKey, privateKey } = webpush.generateVAPIDKeys());
      try {
        await fs.writeFile(file, JSON.stringify({ publicKey, privateKey }), { mode: 0o600 });
        log.info(`Chiavi VAPID generate e salvate in ${file}`);
      } catch (e) {
        // Mai bloccare l'avvio: le notifiche funzionano, ma i dispositivi andranno riabilitati dopo un riavvio.
        log.warn(`Impossibile salvare le chiavi VAPID in ${file} (${(e as Error).message}): imposta VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY o rendi scrivibile UPLOADS_DIR`);
      }
    }
  }
  const subject = config.vapid.subject || (config.publicUrl.startsWith('https://') ? config.publicUrl : 'mailto:agenda@localhost.localdomain');
  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidPublicKey = publicKey;
}

export const getVapidPublicKey = () => vapidPublicKey;

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

/**
 * Invia a tutti i dispositivi dell'utente; rimuove le sottoscrizioni scadute (404/410).
 * Restituisce quanti dispositivi hanno accettato la notifica.
 */
export async function sendToUser(userId: string, payload: PushPayload, log?: FastifyBaseLogger): Promise<number> {
  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  let delivered = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 6 * 3600, urgency: 'high', timeout: 15_000, ...(payload.tag && { topic: topicFor(payload.tag) }) },
        );
        delivered++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.id, s.id), eq(pushSubscriptions.userId, userId)));
          log?.info({ userId }, 'Sottoscrizione push scaduta rimossa');
        } else {
          log?.warn({ userId, status, err: (e as Error).message }, 'Invio push non riuscito');
        }
      }
    }),
  );
  return delivered;
}

/** Topic Web Push: max 32 caratteri URL-safe (sostituisce una notifica non ancora consegnata dello stesso promemoria). */
const topicFor = (tag: string) => tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
