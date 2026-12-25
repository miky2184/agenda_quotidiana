import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * Test unitari: girano sempre, senza database (il client Postgres si connette solo alla prima query).
 * Test API (test/api.test.ts): solo con TEST_DATABASE_URL, un database dedicato che viene riempito di dati di prova.
 */
const testDb = process.env.TEST_DATABASE_URL;

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    env: {
      DATABASE_URL: testDb ?? 'postgres://nessuno@127.0.0.1:1/nessuno',
      UPLOADS_DIR: path.join(os.tmpdir(), `agenda-test-uploads-${process.pid}`),
      APP_TIMEZONE: 'Europe/Rome',
      COOKIE_SECURE: 'false',
      LOG_LEVEL: 'silent',
      NODE_ENV: 'test',
    },
    // Un solo processo: i test API condividono il database.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
