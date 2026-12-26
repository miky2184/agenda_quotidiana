import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { lt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { config, SERVER_ROOT } from '../config.js';
import { db, sql as pg } from '../db/client.js';
import { dailyAttachments, userSessions } from '../db/schema.js';
import { requireAdmin } from '../auth/plugin.js';
import { aiStatus, indexCountsAll, lastIndexError, resetAiIndex } from '../services/aiIndex.js';
import { aiConfigured } from '../services/ai.js';
import { backupStatus, dirStats, findOrphanPhotos, removeUploads } from '../services/admin.js';
import { syncAllFeeds } from '../services/calendar.js';
import { getVapidPublicKey } from '../services/push.js';
import { purgeOrphanSketches } from './sketches.js';
import { connectionCount } from '../services/live.js';

const startedAt = new Date();
const version = (() => {
  try {
    return (JSON.parse(fs.readFileSync(path.join(SERVER_ROOT, 'package.json'), 'utf8')) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
})();

/** Il conteggio dei file sotto UPLOADS_DIR può richiedere qualche secondo: si tiene per 10 minuti. */
let storageCache: { at: number; value: Awaited<ReturnType<typeof storageInfo>> } | null = null;

async function storageInfo() {
  const stats = await dirStats(config.uploadsDir);
  let disk: { total: number; free: number } | null = null;
  try {
    const s = await fsp.statfs(config.uploadsDir);
    disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    disk = null;
  }
  return { uploads: stats.total, parts: stats.parts, disk, measuredAt: new Date().toISOString() };
}

/** Il servizio di trascrizione risponde? (pochi secondi al massimo: è sulla rete interna) */
async function whisperState(): Promise<{ configured: boolean; reachable: boolean | null; model: string | null }> {
  if (!config.whisper.url) return { configured: false, reachable: null, model: null };
  try {
    const res = await fetch(`${config.whisper.url}/models`, {
      headers: config.whisper.key ? { Authorization: `Bearer ${config.whisper.key}` } : {},
      signal: AbortSignal.timeout(3000),
    });
    return { configured: true, reachable: res.ok, model: config.whisper.model };
  } catch {
    return { configured: true, reachable: false, model: config.whisper.model };
  }
}

async function referencedPhotos(): Promise<Set<string>> {
  const rows = await db.select({ f: dailyAttachments.filePath, t: dailyAttachments.thumbPath }).from(dailyAttachments);
  return new Set(rows.flatMap((r) => [r.f, r.t]));
}

const ACTIONS = ['orphans', 'calendars', 'ai-index', 'sessions', 'sketches'] as const;
type Action = (typeof ACTIONS)[number];

/**
 * Dashboard di amministrazione: stato del sistema, dei backup notturni e operazioni di manutenzione.
 * Mostra solo numeri e stati, mai il contenuto degli appunti dei familiari.
 */
export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { fresh?: string } }>('/api/admin/status', { preHandler: requireAdmin }, async (req) => {
    const fresh = req.query.fresh === '1';
    if (fresh || !storageCache || Date.now() - storageCache.at > 10 * 60_000) {
      storageCache = { at: Date.now(), value: await storageInfo() };
    }

    const [[dbInfo], counts, tables, sessions, ocr, feeds, pushSubs, whisper, ai] = await Promise.all([
      pg<{ size: number; version: string }[]>`SELECT pg_database_size(current_database())::float8 AS size, current_setting('server_version') AS version`,
      pg<{ users: number; pages: number; photos: number; sketches: number; tasks: number; reminders: number; lists: number; places: number }[]>`
        SELECT (SELECT count(*) FROM users)::int AS users,
               (SELECT count(*) FROM daily_pages WHERE content_text <> '')::int AS pages,
               (SELECT count(*) FROM daily_attachments)::int AS photos,
               (SELECT count(*) FROM daily_sketches)::int AS sketches,
               (SELECT count(*) FROM daily_tasks)::int AS tasks,
               (SELECT count(*) FROM reminders WHERE is_active)::int AS reminders,
               (SELECT count(*) FROM lists)::int AS lists,
               (SELECT count(*) FROM places)::int AS places`,
      pg<{ name: string; bytes: number }[]>`
        SELECT c.relname AS name, pg_total_relation_size(c.oid)::float8 AS bytes
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
        ORDER BY 2 DESC LIMIT 8`,
      pg<{ active: number; expired: number }[]>`
        SELECT count(*) FILTER (WHERE expires_at > now())::int AS active, count(*) FILTER (WHERE expires_at <= now())::int AS expired
        FROM user_sessions`,
      pg<{ pending: number; failed: number }[]>`
        SELECT count(*) FILTER (WHERE ocr_status = 'pending')::int AS pending, count(*) FILTER (WHERE ocr_status = 'failed')::int AS failed
        FROM daily_attachments`,
      pg<{ id: string; name: string; owner: string; last_synced_at: string | null; last_error: string | null; last_error_at: string | null; events: number }[]>`
        SELECT f.id, f.name, u.display_name AS owner, f.last_synced_at, f.last_error, f.last_error_at,
               (SELECT count(*) FROM calendar_events e WHERE e.feed_id = f.id)::int AS events
        FROM calendar_feeds f JOIN users u ON u.id = f.user_id
        ORDER BY (f.last_error IS NULL), u.display_name, f.name`,
      pg<{ n: number }[]>`SELECT count(*)::int AS n FROM push_subscriptions`,
      whisperState(),
      indexCountsAll(),
    ]);

    const st = aiStatus();
    const now = Date.now();
    return {
      app: {
        version,
        node: process.version,
        startedAt: startedAt.toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        timezone: process.env.APP_TIMEZONE ?? 'Europe/Rome',
        publicUrl: config.publicUrl,
      },
      database: { bytes: dbInfo?.size ?? 0, version: dbInfo?.version ?? '', counts: counts[0], tables },
      storage: storageCache.value,
      services: {
        ai: {
          configured: aiConfigured(),
          available: st.available,
          reason: st.reason ?? null,
          provider: config.ai.provider || null,
          chatModel: config.ai.chatModel || null,
          embedModel: config.ai.embedModel || null,
          indexed: ai?.indexed ?? null,
          pending: ai?.pending ?? null,
          error: st.available && lastIndexError() ? lastIndexError() : null,
        },
        whisper,
        push: { configured: !!getVapidPublicKey(), devices: pushSubs[0]?.n ?? 0 },
        email: { configured: !!(config.smtp.host && config.smtp.from) },
        ocr: ocr[0],
      },
      sessions: { ...sessions[0]!, live: connectionCount() },
      calendars: feeds.map((f) => ({
        id: f.id,
        name: f.name,
        owner: f.owner,
        lastSyncedAt: f.last_synced_at ? new Date(f.last_synced_at).toISOString() : null,
        lastError: f.last_error,
        lastErrorAt: f.last_error_at ? new Date(f.last_error_at).toISOString() : null,
        events: f.events,
        // Sincronizzazione ogni 15 minuti: oltre un'ora senza successo qualcosa non va.
        stale: !f.last_synced_at || now - new Date(f.last_synced_at).getTime() > 3600_000,
      })),
    };
  });

  app.get('/api/admin/backups', { preHandler: requireAdmin }, async () => backupStatus(config.backupDir || undefined));

  /** Anteprima di un'operazione distruttiva: cosa verrebbe eliminato. */
  app.get('/api/admin/maintenance/orphans', { preHandler: requireAdmin }, async () => {
    const files = await findOrphanPhotos(config.uploadsDir, await referencedPhotos());
    return { files: files.length, bytes: files.reduce((n, f) => n + f.bytes, 0), sample: files.slice(0, 10).map((f) => f.rel) };
  });

  app.post<{ Params: { action: string } }>(
    '/api/admin/maintenance/:action',
    { preHandler: requireAdmin, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const action = req.params.action as Action;
      if (!ACTIONS.includes(action)) return reply.code(404).send({ error: 'Operazione sconosciuta' });
      req.log.info({ action, admin: req.user!.id }, 'manutenzione admin');
      switch (action) {
        case 'orphans': {
          const files = await findOrphanPhotos(config.uploadsDir, await referencedPhotos());
          const r = await removeUploads(config.uploadsDir, files);
          storageCache = null;
          return { message: r.removed ? r.removed === 1 ? 'Eliminato 1 file' : `Eliminati ${r.removed} file` : 'Nessun file da eliminare', ...r };
        }
        case 'calendars': {
          const r = await syncAllFeeds(req.log);
          if (!r) return reply.code(409).send({ error: 'Una sincronizzazione è già in corso: riprova tra poco' });
          return { message: r.failed ? `Aggiornati: ${r.ok}, con errori: ${r.failed}` : `Calendari aggiornati: ${r.ok}`, ...r };
        }
        case 'ai-index': {
          const n = await resetAiIndex();
          if (n === null) return reply.code(409).send({ error: "L'AI non è attiva" });
          return { message: 'Tutte le giornate verranno ricontrollate in background', pages: n };
        }
        case 'sessions': {
          const rows = await db.delete(userSessions).where(lt(userSessions.expiresAt, new Date())).returning({ t: userSessions.tokenHash });
          return { message: rows.length ? `Sessioni scadute chiuse: ${rows.length}` : 'Nessuna sessione scaduta', removed: rows.length };
        }
        case 'sketches': {
          const n = await purgeOrphanSketches();
          return { message: n ? `Schizzi non più usati eliminati: ${n}` : 'Nessuno schizzo da eliminare', removed: n };
        }
      }
    },
  );
}
