import { and, eq, lte } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { db } from '../db/client.js';
import { dailyTasks, reminders, userSettings } from '../db/schema.js';
import { advance, type Recurrence } from './recurrence.js';
import { sendToUser } from './push.js';
import { sendEmail, sendTelegram, smtpConfigured } from './fallback.js';

const BATCH = 100;

export const reminderColumns = {
  id: reminders.id,
  pageDate: reminders.pageDate,
  sourceBlockId: reminders.sourceBlockId,
  taskId: reminders.taskId,
  title: reminders.title,
  nextTriggerAt: reminders.nextTriggerAt,
  startsAt: reminders.startsAt,
  recurrenceType: reminders.recurrenceType,
  totalOccurrences: reminders.totalOccurrences,
  sentOccurrences: reminders.sentOccurrences,
  endDate: reminders.endDate,
  isActive: reminders.isActive,
  critical: reminders.critical,
  lastSentAt: reminders.lastSentAt,
};

type Due = typeof reminders.$inferSelect & { taskCompleted: boolean | null };

/** Canale di riserva: Telegram e/o email, se configurati dall'utente. */
export async function sendFallback(userId: string, text: string, log: FastifyBaseLogger): Promise<boolean> {
  const [s] = await db
    .select({ token: userSettings.telegramBotToken, chat: userSettings.telegramChatId, email: userSettings.notifyEmail })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  let ok = false;
  if (s?.token && s.chat) {
    try {
      await sendTelegram(s.token, s.chat, text);
      ok = true;
    } catch (e) {
      log.warn({ userId, err: (e as Error).message }, 'Promemoria via Telegram non riuscito');
    }
  }
  if (s?.email && smtpConfigured()) {
    try {
      await sendEmail(s.email, `🔔 ${text.split('\n')[0]}`, text);
      ok = true;
    } catch (e) {
      log.warn({ userId, err: (e as Error).message }, 'Promemoria via email non riuscito');
    }
  }
  return ok;
}

const fmtWhen = new Intl.DateTimeFormat('it-IT', {
  timeZone: process.env.APP_TIMEZONE ?? 'Europe/Rome',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
});

async function deliver(r: Due, log: FastifyBaseLogger): Promise<void> {
  const url = `/day/${r.pageDate}`;
  const delivered = await sendToUser(r.userId, { title: '🔔 Promemoria', body: r.title, url, tag: r.id }, log);
  // Riserva: sempre per i promemoria importanti, e comunque se nessun dispositivo ha ricevuto la push.
  if (r.critical || delivered === 0) {
    const base = process.env.PUBLIC_URL?.replace(/\/$/, '');
    // L'occorrenza che si sta inviando (r è letto prima dell'avanzamento), non il giorno di creazione.
    const text = `🔔 ${r.title}\n${fmtWhen.format(r.nextTriggerAt)}${base ? `\n${base}${url}` : ''}`;
    const ok = await sendFallback(r.userId, text, log);
    if (!delivered && !ok) log.warn({ reminder: r.id }, 'Promemoria senza alcun canale di consegna (nessun dispositivo push né riserva)');
  }
}

let running = false;

/**
 * Cron ogni minuto: invia i promemoria scaduti, conta le occorrenze e calcola la prossima.
 * Le righe vengono "prenotate" con FOR UPDATE SKIP LOCKED e avanzate prima dell'invio:
 * un riavvio o un secondo processo non producono mai doppie notifiche.
 */
export async function processDueReminders(log: FastifyBaseLogger): Promise<number> {
  if (running) return 0;
  running = true;
  let total = 0;
  try {
    for (;;) {
      const now = new Date();
      const batch: Due[] = await db.transaction(async (tx) => {
        const rows = await tx
          .select({ r: reminders, taskCompleted: dailyTasks.isCompleted })
          .from(reminders)
          .leftJoin(dailyTasks, eq(dailyTasks.id, reminders.taskId))
          .where(and(eq(reminders.isActive, true), lte(reminders.nextTriggerAt, now)))
          .orderBy(reminders.nextTriggerAt)
          .limit(BATCH)
          .for('update', { of: reminders, skipLocked: true });
        for (const { r } of rows) {
          const { next, sent } = advance(
            {
              startsAt: r.startsAt,
              recurrenceType: r.recurrenceType as Recurrence,
              totalOccurrences: r.totalOccurrences,
              endDate: r.endDate,
              sentOccurrences: r.sentOccurrences,
            },
            now,
          );
          await tx
            .update(reminders)
            .set({ sentOccurrences: sent, lastSentAt: now, ...(next ? { nextTriggerAt: next } : { isActive: false }) })
            .where(eq(reminders.id, r.id));
        }
        return rows.map(({ r, taskCompleted }) => ({ ...r, taskCompleted }));
      });
      for (const r of batch) {
        // Attività già completata: niente notifica (e il promemoria si chiude).
        if (r.taskCompleted) {
          await db.update(reminders).set({ isActive: false }).where(eq(reminders.id, r.id));
          continue;
        }
        try {
          await deliver(r, log);
          total++;
        } catch (e) {
          log.error({ reminder: r.id, err: (e as Error).message }, 'Invio promemoria non riuscito');
        }
      }
      if (batch.length < BATCH) break;
    }
  } finally {
    running = false;
  }
  return total;
}

/** Promemoria attivi che puntano a righe/attività di una pagina (per i badge). */
export const activeForPage = (userId: string, date: string) =>
  db
    .select(reminderColumns)
    .from(reminders)
    .where(and(eq(reminders.userId, userId), eq(reminders.pageDate, date), eq(reminders.isActive, true)))
    .orderBy(reminders.nextTriggerAt);

