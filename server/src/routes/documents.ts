import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type {} from '@fastify/multipart';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { dailyDocuments } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { cleanFileName, contentDisposition, detectDocument } from '../lib/documents.js';
import { ensurePage } from '../services/pages.js';
import { kickDocuments } from '../services/documents.js';
import { markAiDirty } from '../services/aiIndex.js';

export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

export const documentColumns = {
  id: dailyDocuments.id,
  pageDate: dailyDocuments.pageDate,
  fileName: dailyDocuments.fileName,
  mimeType: dailyDocuments.mimeType,
  sizeBytes: dailyDocuments.sizeBytes,
  caption: dailyDocuments.caption,
  textStatus: dailyDocuments.textStatus,
  pages: dailyDocuments.pages,
  createdAt: dailyDocuments.createdAt,
};

const rel = (userId: string, name: string) => path.posix.join('documents', userId, name);
const abs = (relPath: string) => path.join(config.uploadsDir, ...relPath.split('/'));

async function ownDocument(userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const [row] = await db.select().from(dailyDocuments).where(and(eq(dailyDocuments.id, id), eq(dailyDocuments.userId, userId)));
  return row ?? null;
}

/**
 * Documenti allegati al giorno (PDF, scontrini, Office, testo): il file originale resta com'è e si
 * scarica solo tramite API dal proprietario; il testo (PDF con testo, file di testo) entra nella ricerca.
 */
export async function documentRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { date?: string } }>('/api/documents', { preHandler: requireAuth }, async (req, reply) => {
    const date = req.query.date ?? '';
    if (!parseISODate(date)) return reply.code(400).send({ error: 'Data non valida' });
    const items = await db
      .select(documentColumns)
      .from(dailyDocuments)
      .where(and(eq(dailyDocuments.userId, req.user!.id), eq(dailyDocuments.pageDate, date)))
      .orderBy(asc(dailyDocuments.createdAt));
    return { items };
  });

  app.post<{ Querystring: { date?: string } }>(
    '/api/documents',
    { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const date = req.query.date ?? '';
      if (!parseISODate(date)) return reply.code(400).send({ error: 'Data non valida' });
      const file = await req.file({ limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 } });
      if (!file) return reply.code(400).send({ error: 'Nessun documento ricevuto' });
      let buf: Buffer;
      try {
        buf = await file.toBuffer();
      } catch {
        return reply.code(413).send({ error: 'Documento troppo grande (massimo 25 MB)' });
      }
      if (!buf.length) return reply.code(400).send({ error: 'Il documento è vuoto' });
      const type = detectDocument(buf, file.filename ?? '');
      if (!type) return reply.code(415).send({ error: 'Formato non supportato: PDF, Word, Excel, PowerPoint, OpenDocument, testo o CSV' });

      const userId = req.user!.id;
      const id = randomUUID();
      const filePath = rel(userId, `${id}.${type.ext}`);
      try {
        await fsp.mkdir(path.dirname(abs(filePath)), { recursive: true });
        await fsp.writeFile(abs(filePath), buf, { mode: 0o640 });
      } catch (e) {
        req.log.error({ err: (e as Error).message }, 'documento non salvato');
        return reply.code(500).send({ error: 'Impossibile salvare il documento sul server' });
      }
      await ensurePage(userId, date);
      const [row] = await db
        .insert(dailyDocuments)
        .values({
          id,
          userId,
          pageDate: date,
          filePath,
          fileName: cleanFileName(file.filename ?? '', type.ext),
          mimeType: type.mime,
          sizeBytes: buf.length,
          // Office: si conserva e si scarica, il testo non si estrae.
          textStatus: type.text ? 'pending' : 'none',
        })
        .returning(documentColumns);
      if (type.text) kickDocuments(req.log);
      return reply.code(201).send(row);
    },
  );

  /** Il file originale: PDF e testo si aprono nel browser, il resto si scarica. */
  app.get<{ Params: { id: string }; Querystring: { download?: string } }>('/api/documents/:id/file', { preHandler: requireAuth }, async (req, reply) => {
    const row = await ownDocument(req.user!.id, req.params.id);
    if (!row) return reply.code(404).send({ error: 'Documento non trovato' });
    const inline = req.query.download !== '1' && (row.mimeType === 'application/pdf' || row.mimeType.startsWith('text/'));
    try {
      const stat = await fsp.stat(abs(row.filePath));
      // Testo e Office: documento isolato (sandbox, niente script). Il PDF no: i visualizzatori dei
      // browser non si aprono in un documento sandbox; il file è un PDF verificato e non viene "indovinato".
      if (row.mimeType !== 'application/pdf') reply.header('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
      return reply
        .header('Content-Type', row.mimeType)
        .header('Content-Length', stat.size)
        .header('Content-Disposition', contentDisposition(row.fileName, inline))
        .header('Cache-Control', 'private, max-age=31536000, immutable')
        .header('X-Content-Type-Options', 'nosniff')
        .send(fs.createReadStream(abs(row.filePath)));
    } catch {
      return reply.code(404).send({ error: 'File non trovato' });
    }
  });

  app.patch<{ Params: { id: string } }>('/api/documents/:id', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = z.object({ caption: z.string().max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Dati non validi' });
    const row = await ownDocument(req.user!.id, req.params.id);
    if (!row) return reply.code(404).send({ error: 'Documento non trovato' });
    const caption = parsed.data.caption.trim();
    const [updated] = await db.update(dailyDocuments).set({ caption }).where(eq(dailyDocuments.id, row.id)).returning(documentColumns);
    if (caption !== row.caption) await markAiDirty(row.userId, row.pageDate);
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/documents/:id', { preHandler: requireAuth }, async (req, reply) => {
    const row = await ownDocument(req.user!.id, req.params.id);
    if (!row) return reply.code(404).send({ error: 'Documento non trovato' });
    await db.delete(dailyDocuments).where(eq(dailyDocuments.id, row.id));
    await markAiDirty(row.userId, row.pageDate);
    await fsp.rm(abs(row.filePath), { force: true });
    return reply.code(204).send();
  });
}
