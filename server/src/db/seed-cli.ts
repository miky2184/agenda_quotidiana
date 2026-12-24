import { seedStaticTables } from './seed.js';
import { sql } from './client.js';

const r = await seedStaticTables();
console.log(`✓ Seed completato: ${r.santi} santi, ${r.frasi} frasi`);
await sql.end();
