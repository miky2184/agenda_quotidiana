import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Radice del pacchetto server (funziona sia da src/ con tsx sia da dist/). */
export const SERVER_ROOT = path.resolve(here, '..');

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

const isProd = process.env.NODE_ENV === 'production';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL non impostata (vedi .env.example)');
}

export const config = {
  isProd,
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? (isProd ? '0.0.0.0' : '127.0.0.1'),
  publicUrl: process.env.PUBLIC_URL ?? 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL,
  inviteCode: (process.env.INVITE_CODE ?? '').trim(),
  cookieSecure: bool(process.env.COOKIE_SECURE, isProd),
  uploadsDir: process.env.UPLOADS_DIR ?? path.resolve(SERVER_ROOT, '..', 'uploads'),
  migrationsDir: path.resolve(SERVER_ROOT, 'drizzle'),
  /** Cartella della build del client servita dallo stesso origin (prod). */
  clientDist: process.env.CLIENT_DIST ?? path.resolve(SERVER_ROOT, '..', 'client', 'dist'),
  sessionDays: 30,
  /** Web Push (VAPID): se mancano, le chiavi vengono generate e salvate in UPLOADS_DIR/.vapid.json. */
  vapid: {
    publicKey: process.env.VAPID_PUBLIC_KEY ?? '',
    privateKey: process.env.VAPID_PRIVATE_KEY ?? '',
    subject: process.env.VAPID_SUBJECT ?? '',
  },
  /** SMTP opzionale per il canale di riserva via email. */
  smtp: {
    host: process.env.SMTP_HOST ?? '',
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: bool(process.env.SMTP_SECURE, false),
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    from: process.env.SMTP_FROM ?? '',
  },
} as const;
