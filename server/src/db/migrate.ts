import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { config } from '../config.js';
import { db } from './client.js';

export async function runMigrations(): Promise<void> {
  await migrate(db, { migrationsFolder: config.migrationsDir });
}
