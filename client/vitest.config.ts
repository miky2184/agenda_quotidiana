import { defineConfig } from 'vitest/config';

// Test della logica pura (unione delle versioni, tag, date): niente DOM, niente plugin della PWA.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    env: { TZ: 'Europe/Rome' },
  },
});
