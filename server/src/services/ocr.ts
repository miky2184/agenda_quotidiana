import path from 'node:path';
import { asc, eq, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { createWorker, type Worker } from 'tesseract.js';
import ita from '@tesseract.js-data/ita';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { dailyAttachments } from '../db/schema.js';
import { markAiDirty } from './aiIndex.js';

/**
 * OCR italiano asincrono delle foto (tesseract.js + dati "ita" inclusi nel pacchetto: nessuna rete).
 * Una foto alla volta; il worker resta in memoria finché c'è lavoro e si chiude dopo un minuto di pausa.
 */
const OCR_TIMEOUT_MS = 120_000;
const IDLE_MS = 60_000;
const MAX_TEXT = 20_000;

let worker: Promise<Worker> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let running = false;
let again = false;

function getWorker(): Promise<Worker> {
  worker ??= createWorker('ita', 1, {
    langPath: ita.langPath,
    gzip: true,
    cachePath: path.join(config.uploadsDir, '.tesseract'),
  });
  return worker;
}

async function closeWorker(): Promise<void> {
  const w = worker;
  worker = null;
  if (w) await (await w).terminate().catch(() => undefined);
}

/** Pulisce il testo riconosciuto: righe vuote e spazi in eccesso. */
export function cleanOcrText(text: string): string {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_TEXT);
}

async function recognize(file: string): Promise<string> {
  const w = await getWorker();
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      w.recognize(file),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('OCR scaduto')), OCR_TIMEOUT_MS);
      }),
    ]);
    return cleanOcrText(result.data.text ?? '');
  } catch (e) {
    await closeWorker(); // dopo un errore o un timeout si riparte con un worker nuovo
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Avvia (o ri-avvia) l'elaborazione delle foto in attesa. Non blocca il chiamante. */
export function kickOcr(log: FastifyBaseLogger): void {
  if (running) {
    again = true;
    return;
  }
  running = true;
  if (idleTimer) clearTimeout(idleTimer);
  void (async () => {
    try {
      do {
        again = false;
        for (;;) {
          const [next] = await db
            .select({ id: dailyAttachments.id, filePath: dailyAttachments.filePath, userId: dailyAttachments.userId, pageDate: dailyAttachments.pageDate })
            .from(dailyAttachments)
            .where(eq(dailyAttachments.ocrStatus, 'pending'))
            .orderBy(asc(dailyAttachments.createdAt))
            .limit(1);
          if (!next) break;
          try {
            const text = await recognize(path.join(config.uploadsDir, next.filePath));
            await db.update(dailyAttachments).set({ ocrText: text, ocrStatus: 'done' }).where(eq(dailyAttachments.id, next.id));
            if (text) await markAiDirty(next.userId, next.pageDate); // il testo letto entra nell'indice AI
          } catch (e) {
            log.warn({ err: (e as Error).message, attachment: next.id }, 'OCR non riuscito');
            await db.update(dailyAttachments).set({ ocrStatus: 'failed' }).where(eq(dailyAttachments.id, next.id));
          }
        }
      } while (again);
    } catch (e) {
      log.error({ err: (e as Error).message }, 'coda OCR interrotta');
    } finally {
      running = false;
      idleTimer = setTimeout(() => void closeWorker(), IDLE_MS);
      idleTimer.unref();
    }
  })();
}

/** Foto ancora da leggere (per i log all'avvio). */
export async function pendingOcrCount(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(dailyAttachments).where(eq(dailyAttachments.ocrStatus, 'pending'));
  return row?.n ?? 0;
}
