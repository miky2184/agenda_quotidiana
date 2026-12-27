import fsp from 'node:fs/promises';
import path from 'node:path';
import { asc, eq } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { dailyDocuments } from '../db/schema.js';
import { cleanText } from '../lib/documents.js';
import { markAiDirty } from './aiIndex.js';

const TIMEOUT_MS = 60_000;

/** Testo di un documento: livello di testo dei PDF (i PDF solo immagine non ne hanno) o file di testo. */
export async function extractDocumentText(file: string, mime: string): Promise<{ text: string; pages: number | null }> {
  const buf = await fsp.readFile(file);
  if (mime.startsWith('text/')) return { text: cleanText(buf.toString('utf8')), pages: null };
  if (mime !== 'application/pdf') return { text: '', pages: null };
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  try {
    const { totalPages, text } = await extractText(pdf, { mergePages: true });
    return { text: cleanText(text), pages: totalPages };
  } finally {
    await pdf.cleanup().catch(() => undefined);
  }
}

let running = false;
let again = false;

/** Coda in background: un documento alla volta, come l'OCR delle foto. Non blocca il chiamante. */
export function kickDocuments(log: FastifyBaseLogger): void {
  if (running) {
    again = true;
    return;
  }
  running = true;
  void (async () => {
    try {
      do {
        again = false;
        for (;;) {
          const [next] = await db
            .select({ id: dailyDocuments.id, filePath: dailyDocuments.filePath, mimeType: dailyDocuments.mimeType, userId: dailyDocuments.userId, pageDate: dailyDocuments.pageDate })
            .from(dailyDocuments)
            .where(eq(dailyDocuments.textStatus, 'pending'))
            .orderBy(asc(dailyDocuments.createdAt))
            .limit(1);
          if (!next) break;
          try {
            let timer: NodeJS.Timeout | undefined;
            const { text, pages } = await Promise.race([
              extractDocumentText(path.join(config.uploadsDir, next.filePath), next.mimeType),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('lettura del documento scaduta')), TIMEOUT_MS);
              }),
            ]).finally(() => clearTimeout(timer));
            await db
              .update(dailyDocuments)
              .set({ textContent: text, textStatus: text ? 'done' : 'none', pages })
              .where(eq(dailyDocuments.id, next.id));
            if (text) await markAiDirty(next.userId, next.pageDate);
          } catch (e) {
            log.warn({ err: (e as Error).message, document: next.id }, 'testo del documento non leggibile');
            await db.update(dailyDocuments).set({ textStatus: 'failed' }).where(eq(dailyDocuments.id, next.id));
          }
        }
      } while (again);
    } catch (e) {
      log.error({ err: (e as Error).message }, 'coda dei documenti interrotta');
    } finally {
      running = false;
    }
  })();
}
