import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import sharp, { type Metadata } from 'sharp';
import type {} from '@fastify/multipart';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { dailyAttachments } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { ensurePage } from '../services/pages.js';
import { kickOcr } from '../services/ocr.js';
import { markAiDirty } from '../services/aiIndex.js';

export const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
const FULL_SIDE = 2048;
const THUMB_SIDE = 640;
const FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'avif', 'gif', 'tiff']);

export const attachmentColumns = {
  id: dailyAttachments.id,
  pageDate: dailyAttachments.pageDate,
  caption: dailyAttachments.caption,
  ocrText: dailyAttachments.ocrText,
  ocrStatus: dailyAttachments.ocrStatus,
  hideInPrint: dailyAttachments.hideInPrint,
  createdAt: dailyAttachments.createdAt,
};

const patchSchema = z.object({
  caption: z.string().max(300).optional(),
  hideInPrint: z.boolean().optional(),
});

const rel = (userId: string, name: string) => path.posix.join('photos', userId, name);
const abs = (relPath: string) => path.join(config.uploadsDir, ...relPath.split('/'));

async function ownAttachment(userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const [row] = await db
    .select()
    .from(dailyAttachments)
    .where(and(eq(dailyAttachments.id, id), eq(dailyAttachments.userId, userId)));
  return row ?? null;
}

async function sendImage(reply: FastifyReply, file: string) {
  try {
    const stat = await fsp.stat(file);
    return reply
      .header('Content-Type', 'image/jpeg')
      .header('Content-Length', stat.size)
      // l'id non cambia mai per lo stesso file: cache lunga ma solo sul dispositivo dell'utente
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .send(fs.createReadStream(file));
  } catch {
    return reply.code(404).send({ error: 'File non trovato' });
  }
}

/**
 * Foto "polaroid": upload autenticato, ricompressione con sharp (rotazione EXIF, niente metadati/GPS),
 * miniatura, OCR italiano in coda. I file si leggono solo tramite API, con controllo del proprietario.
 */
export async function attachmentRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { date?: string } }>('/api/attachments', { preHandler: requireAuth }, async (req, reply) => {
    const date = req.query.date ?? '';
    if (!parseISODate(date)) return reply.code(400).send({ error: 'Data non valida' });
    const items = await db
      .select(attachmentColumns)
      .from(dailyAttachments)
      .where(and(eq(dailyAttachments.userId, req.user!.id), eq(dailyAttachments.pageDate, date)))
      .orderBy(asc(dailyAttachments.createdAt));
    return { items };
  });

  app.post<{ Querystring: { date?: string } }>(
    '/api/attachments',
    { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const date = req.query.date ?? '';
      if (!parseISODate(date)) return reply.code(400).send({ error: 'Data non valida' });
      const file = await req.file({ limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
      if (!file) return reply.code(400).send({ error: 'Nessuna foto ricevuta' });
      let input: Buffer;
      try {
        input = await file.toBuffer();
      } catch {
        return reply.code(413).send({ error: 'Foto troppo grande (massimo 25 MB)' });
      }

      let meta: Metadata;
      try {
        meta = await sharp(input).metadata();
      } catch {
        return reply.code(415).send({ error: 'Formato non riconosciuto: usa JPEG, PNG, WebP o HEIC' });
      }
      if (!meta.format || !FORMATS.has(meta.format)) {
        return reply.code(415).send({ error: 'Formato non riconosciuto: usa JPEG, PNG, WebP o HEIC' });
      }

      const userId = req.user!.id;
      const id = randomUUID();
      const filePath = rel(userId, `${id}.jpg`);
      const thumbPath = rel(userId, `${id}_thumb.jpg`);
      try {
        await fsp.mkdir(path.dirname(abs(filePath)), { recursive: true });
        // rotate() applica l'orientamento EXIF; senza withMetadata() i metadati (GPS compreso) vengono scartati.
        const base = sharp(input, { failOn: 'error' }).rotate();
        await base
          .clone()
          .resize(FULL_SIDE, FULL_SIDE, { fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 82, mozjpeg: true })
          .toFile(abs(filePath));
        await base
          .clone()
          .resize(THUMB_SIDE, THUMB_SIDE, { fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 78, mozjpeg: true })
          .toFile(abs(thumbPath));
      } catch (e) {
        req.log.warn({ err: (e as Error).message }, 'foto non elaborabile');
        await Promise.all([fsp.rm(abs(filePath), { force: true }), fsp.rm(abs(thumbPath), { force: true })]);
        if ((e as NodeJS.ErrnoException).code) return reply.code(500).send({ error: 'Impossibile salvare la foto sul server' });
        return reply.code(415).send({ error: 'Impossibile leggere questa foto (formato HEIC non supportato? Prova a esportarla in JPEG)' });
      }

      await ensurePage(userId, date);
      const [row] = await db
        .insert(dailyAttachments)
        .values({ id, userId, pageDate: date, filePath, thumbPath })
        .returning(attachmentColumns);
      kickOcr(req.log);
      return reply.code(201).send(row);
    },
  );

  app.get<{ Params: { id: string } }>('/api/attachments/:id/file', { preHandler: requireAuth }, async (req, reply) => {
    const row = await ownAttachment(req.user!.id, req.params.id);
    if (!row) return reply.code(404).send({ error: 'Foto non trovata' });
    return sendImage(reply, abs(row.filePath));
  });

  app.get<{ Params: { id: string } }>('/api/attachments/:id/thumb', { preHandler: requireAuth }, async (req, reply) => {
    const row = await ownAttachment(req.user!.id, req.params.id);
    if (!row) return reply.code(404).send({ error: 'Foto non trovata' });
    return sendImage(reply, abs(row.thumbPath));
  });

  app.patch<{ Params: { id: string } }>('/api/attachments/:id', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Dati non validi' });
    const row = await ownAttachment(req.user!.id, req.params.id);
    if (!row) return reply.code(404).send({ error: 'Foto non trovata' });
    const set: Partial<typeof dailyAttachments.$inferInsert> = {};
    if (parsed.data.caption !== undefined) set.caption = parsed.data.caption.trim();
    if (parsed.data.hideInPrint !== undefined) set.hideInPrint = parsed.data.hideInPrint;
    if (!Object.keys(set).length) return reply.code(400).send({ error: 'Niente da modificare' });
    const [updated] = await db.update(dailyAttachments).set(set).where(eq(dailyAttachments.id, row.id)).returning(attachmentColumns);
    if (set.caption !== undefined && set.caption !== (row.caption ?? '')) await markAiDirty(row.userId, row.pageDate);
    return updated;
  });

  /** Rilegge il testo di una foto (dopo un OCR non riuscito). */
  app.post<{ Params: { id: string } }>('/api/attachments/:id/ocr', { preHandler: requireAuth }, async (req, reply) => {
    const row = await ownAttachment(req.user!.id, req.params.id);
    if (!row) return reply.code(404).send({ error: 'Foto non trovata' });
    const [updated] = await db
      .update(dailyAttachments)
      .set({ ocrStatus: 'pending', ocrText: '' })
      .where(eq(dailyAttachments.id, row.id))
      .returning(attachmentColumns);
    kickOcr(req.log);
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/attachments/:id', { preHandler: requireAuth }, async (req, reply) => {
    const row = await ownAttachment(req.user!.id, req.params.id);
    if (!row) return reply.code(404).send({ error: 'Foto non trovata' });
    await db.delete(dailyAttachments).where(eq(dailyAttachments.id, row.id));
    await markAiDirty(row.userId, row.pageDate);
    await Promise.all([fsp.rm(abs(row.filePath), { force: true }), fsp.rm(abs(row.thumbPath), { force: true })]);
    return reply.code(204).send();
  });
}
