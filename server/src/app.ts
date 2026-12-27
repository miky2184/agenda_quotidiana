import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import { config } from './config.js';
import { sql } from './db/client.js';
import { registerAuth } from './auth/plugin.js';
import { authRoutes } from './routes/auth.js';
import { inviteRoutes } from './routes/invites.js';
import { dailyContextRoutes } from './routes/daily-context.js';
import { settingsRoutes } from './routes/settings.js';
import { pageRoutes } from './routes/pages.js';
import { memoryRoutes } from './routes/memory.js';
import { searchRoutes } from './routes/search.js';
import { reminderRoutes } from './routes/reminders.js';
import { pushRoutes } from './routes/push.js';
import { taskRoutes } from './routes/tasks.js';
import { calendarRoutes } from './routes/calendar.js';
import { appEventRoutes } from './routes/appEvents.js';
import { accountRoutes } from './routes/account.js';
import { documentRoutes } from './routes/documents.js';
import { libraryRoutes } from './routes/library.js';
import { printRoutes } from './routes/print.js';
import { attachmentRoutes } from './routes/attachments.js';
import { sketchRoutes } from './routes/sketches.js';
import { voiceRoutes } from './routes/voice.js';
import { aiRoutes } from './routes/ai.js';
import { listRoutes } from './routes/lists.js';
import { placeRoutes } from './routes/places.js';
import { exportRoutes } from './routes/export.js';
import { overviewRoutes } from './routes/overview.js';
import { adminRoutes } from './routes/admin.js';
import { eventRoutes } from './routes/events.js';
import { templateRoutes } from './routes/templates.js';
import { recurringRoutes } from './routes/recurring.js';
import { linkRoutes } from './routes/links.js';
import { closeAll, originOf, ownerEventFor, publish } from './services/live.js';

const PROXY_HOPS = Math.max(0, Number(process.env.TRUST_PROXY_HOPS ?? 1) || 0);

export async function buildApp() {
  const app = Fastify({
    // Dietro Nginx: si fida di UN solo proxy, cioè dell'ultimo IP di X-Forwarded-For (quello aggiunto
    // da Nginx). Con `true` varrebbe il primo, che il client può inventare per aggirare i rate-limit.
    // TRUST_PROXY_HOPS (default 1) = quanti proxy davanti all'app; equivale a `trustProxy: n`.
    trustProxy: (_addr: string, hop: number) => hop < PROXY_HOPS,
    bodyLimit: 25 * 1024 * 1024,
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
  });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  // Upload (foto, note vocali): un file per richiesta, limiti per rotta.
  await app.register(multipart, { limits: { files: 1, fields: 5, fileSize: 25 * 1024 * 1024 } });
  registerAuth(app);

  app.get('/api/health', async () => {
    await sql`select 1`;
    return { ok: true };
  });

  await app.register(authRoutes);
  await app.register(inviteRoutes);
  await app.register(dailyContextRoutes);
  await app.register(settingsRoutes);
  await app.register(pageRoutes);
  await app.register(memoryRoutes);
  await app.register(searchRoutes);
  await app.register(reminderRoutes);
  await app.register(pushRoutes);
  await app.register(taskRoutes);
  await app.register(calendarRoutes);
  await app.register(appEventRoutes);
  await app.register(accountRoutes);
  await app.register(documentRoutes);
  await app.register(libraryRoutes);
  await app.register(printRoutes);
  await app.register(attachmentRoutes);
  await app.register(sketchRoutes);
  await app.register(voiceRoutes);
  await app.register(aiRoutes);
  await app.register(listRoutes);
  await app.register(placeRoutes);
  await app.register(exportRoutes);
  await app.register(overviewRoutes);
  await app.register(adminRoutes);
  await app.register(eventRoutes);
  await app.register(templateRoutes);
  await app.register(recurringRoutes);
  await app.register(linkRoutes);
  // Le connessioni degli eventi restano aperte: alla chiusura si terminano, o il server non si fermerebbe.
  app.addHook('preClose', async () => closeAll());
  // Attività, promemoria, foto: avvisa gli altri dispositivi dello stesso utente.
  app.addHook('onResponse', async (req, reply) => {
    if (!req.user || reply.statusCode >= 400) return;
    const type = ownerEventFor(req.method, req.routeOptions.url);
    if (type) publish([req.user.id], { type }, originOf(req));
  });

  // Client SPA servito dallo stesso origin (nessun CORS: cookie HttpOnly + PWA).
  const indexHtml = path.join(config.clientDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    await app.register(fastifyStatic, {
      root: config.clientDist,
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.header('Cache-Control', 'no-cache');
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      const pathname = req.url.split('?')[0] ?? '';
      // API, metodi diversi da GET e file statici mancanti (es. /assets/x.js) → 404 vero, mai index.html.
      if (pathname.startsWith('/api/') || req.method !== 'GET' || /\.[a-z0-9]+$/i.test(pathname)) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    });
  } else {
    app.log.warn(`Build del client non trovata in ${config.clientDist}: servo solo le API`);
  }

  return app;
}
