import { runMigrations } from './migrate.js';
import { sql } from './client.js';

await runMigrations();
console.log('✓ Migrazioni applicate');
await sql.end();
