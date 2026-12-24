import fs from 'node:fs/promises';
import { config } from './config.js';
import { sql } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedStaticTables } from './db/seed.js';
import { purgeExpiredSessions } from './auth/session.js';
import { buildApp } from './app.js';

await runMigrations();
await seedStaticTables();
await fs.mkdir(config.uploadsDir, { recursive: true });

const app = await buildApp();

// Pulizia periodica delle sessioni scadute (ogni 6 ore).
const purgeTimer = setInterval(() => purgeExpiredSessions().catch((e) => app.log.error(e)), 6 * 3600_000);
purgeTimer.unref();

await app.listen({ port: config.port, host: config.host });
app.log.info(`Agenda Quotidiana in ascolto su ${config.host}:${config.port} — pubblico: ${config.publicUrl}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    await sql.end({ timeout: 5 });
    process.exit(0);
  });
}
