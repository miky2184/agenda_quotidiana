import fs from 'node:fs/promises';
import { config } from './config.js';
import { sql } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedStaticTables } from './db/seed.js';
import { purgeExpiredSessions } from './auth/session.js';
import cron from 'node-cron';
import { buildApp } from './app.js';
import { syncAllFeeds } from './services/calendar.js';
import { initPush } from './services/push.js';
import { processDueReminders } from './services/reminders.js';
import { flushListNotifications, processDueDigests } from './services/notifications.js';
import { processEventAlerts } from './services/appEvents.js';
import { kickOcr } from './services/ocr.js';
import { kickDocuments } from './services/documents.js';
import { purgeOrphanSketches } from './routes/sketches.js';
import { initAi, kickAiIndex } from './services/aiIndex.js';

await runMigrations();
await seedStaticTables();
await fs.mkdir(config.uploadsDir, { recursive: true });

const app = await buildApp();
await initPush(app.log);
await initAi(app.log);

// Pulizia periodica delle sessioni scadute (ogni 6 ore).
const purgeTimer = setInterval(() => purgeExpiredSessions().catch((e) => app.log.error(e)), 6 * 3600_000);
purgeTimer.unref();

// Calendari .ics: sincronizzazione ogni 15 minuti (+ una subito dopo l'avvio).
// Un errore fuori dal singolo feed (es. database irraggiungibile) non deve far cadere il processo.
const syncFeeds = () => void syncAllFeeds(app.log).catch((e) => app.log.error(e, 'sincronizzazione calendari non riuscita'));
cron.schedule('*/15 * * * *', syncFeeds, { noOverlap: true });
setTimeout(syncFeeds, 10_000).unref();

// Promemoria: ogni minuto invia quelli scaduti e pianifica la ricorrenza successiva.
cron.schedule('* * * * *', () => void processDueReminders(app.log).catch((e) => app.log.error(e)), { noOverlap: true });

// Riepilogo mattutino delle scadenze, all'ora scelta da ognuno (controllo ogni minuto).
cron.schedule('* * * * *', () => void processDueDigests(app.log).catch((e) => app.log.error(e)), { noOverlap: true });

// Avvisi degli eventi creati nell'app (anche quelli condivisi), ogni minuto.
cron.schedule('* * * * *', () => void processEventAlerts(app.log).catch((e) => app.log.error(e)), { noOverlap: true });

// OCR delle foto: riprende quelle rimaste in coda (riavvio) e ricontrolla ogni 10 minuti.
setTimeout(() => kickOcr(app.log), 5_000).unref();
// Documenti rimasti da leggere (riavvio durante l'estrazione del testo).
setTimeout(() => kickDocuments(app.log), 8_000).unref();
cron.schedule('*/10 * * * *', () => kickOcr(app.log), { noOverlap: true });

// Schizzi tolti dagli appunti da più di una settimana: pulizia notturna.
cron.schedule('30 3 * * *', () => void purgeOrphanSketches().catch((e) => app.log.error(e)), { noOverlap: true });

// Indice semantico "Chiedi alla tua Agenda": giornate cambiate, ogni minuto (+ subito dopo l'avvio).
setTimeout(() => kickAiIndex(), 15_000).unref();
cron.schedule('* * * * *', () => kickAiIndex(), { noOverlap: true });

await app.listen({ port: config.port, host: config.host });
app.log.info(`Agenda Quotidiana in ascolto su ${config.host}:${config.port} — pubblico: ${config.publicUrl}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    // Le voci aggiunte nell'ultimo minuto avvisano subito invece di perdersi col riavvio.
    await flushListNotifications().catch(() => 0);
    await sql.end({ timeout: 5 });
    process.exit(0);
  });
}
