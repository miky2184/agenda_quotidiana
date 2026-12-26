/**
 * Test delle API su un PostgreSQL vero, con l'app costruita come in produzione (senza aprire porte).
 * Girano solo con TEST_DATABASE_URL, che deve puntare a un database il cui nome contiene "test":
 * all'inizio viene svuotato completamente.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/agenda_test npm test --workspace server
 */
import fs from 'node:fs/promises';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { doc, P, readZip } from './helpers.js';

// L'OCR (Tesseract) non serve qui e continuerebbe a girare dopo la fine dei test.
vi.mock('../src/services/ocr.js', () => ({ kickOcr: () => {} }));

const DB_URL = process.env.TEST_DATABASE_URL;
const DATE = '2026-12-25';

describe.skipIf(!DB_URL)('API', () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;
  let admin = '';
  let anna = '';

  const cookieOf = (res: LightMyRequestResponse) => {
    const c = res.cookies.find((x) => x.name === 'agenda_session');
    if (!c) throw new Error(`nessun cookie di sessione (HTTP ${res.statusCode}: ${res.body})`);
    return `agenda_session=${c.value}`;
  };
  const call = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

  beforeAll(async () => {
    const name = new URL(DB_URL!).pathname.slice(1);
    if (!/test/i.test(name)) throw new Error(`TEST_DATABASE_URL deve puntare a un database di prova (nome con "test"), non a "${name}"`);
    const { sql } = await import('../src/db/client.js');
    await sql.unsafe('DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    const { runMigrations } = await import('../src/db/migrate.js');
    const { seedStaticTables } = await import('../src/db/seed.js');
    await runMigrations();
    await seedStaticTables();
    const { config } = await import('../src/config.js');
    await fs.mkdir(config.uploadsDir, { recursive: true });
    const { buildApp } = await import('../src/app.js');
    app = await buildApp();
    await app.ready();
    close = async () => {
      await app.close();
      await sql.end({ timeout: 5 });
      await fs.rm(config.uploadsDir, { recursive: true, force: true });
    };
  });

  afterAll(async () => {
    await close?.();
  });

  it('primo avvio: serve la configurazione, poi il primo utente diventa amministratore', async () => {
    const status = await app.inject({ method: 'GET', url: '/api/auth/status' });
    expect(status.json()).toMatchObject({ needsSetup: true });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'miky', displayName: 'Miky', password: 'password-di-prova' },
    });
    expect(res.statusCode).toBeLessThan(300);
    admin = cookieOf(res);
    const me = await call(admin, 'GET', '/api/auth/me');
    expect(me.json().user).toMatchObject({ username: 'miky', role: 'admin' });
  });

  it('senza sessione niente dati', async () => {
    expect((await call('', 'GET', `/api/pages/${DATE}`)).statusCode).toBe(401);
    expect((await call('', 'GET', '/api/export')).statusCode).toBe(401);
  });

  it('registrazione solo su invito', async () => {
    const denied = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'intruso', displayName: 'X', password: 'password-di-prova' } });
    expect(denied.statusCode).toBe(403);
    const invite = await call(admin, 'POST', '/api/invites', { expiresInDays: 1 });
    const token = invite.json().invite.token as string;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'anna', displayName: 'Anna', password: 'password-di-prova', inviteCode: token },
    });
    anna = cookieOf(res);
    // Invito monouso.
    const again = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'altro', displayName: 'Y', password: 'password-di-prova', inviteCode: token } });
    expect(again.statusCode).toBe(403);
  });

  let updatedAt = '';

  it('salvataggio della pagina: attività dalle righe #todo', async () => {
    const res = await call(admin, 'PUT', `/api/pages/${DATE}`, {
      contentJson: doc(P('Natale #Famiglia: pranzo dalla zia', 'b1'), P('comprare il panettone #todo', 'b2'), P('codice 4455 #privato', 'b3')),
      baseUpdatedAt: null,
    });
    expect(res.statusCode).toBe(200);
    updatedAt = res.json().updatedAt;
    expect(res.json().tasks.map((t: { title: string }) => t.title)).toEqual(['comprare il panettone']);
    const page = (await call(admin, 'GET', `/api/pages/${DATE}`)).json();
    expect(page.updatedAt).toBe(updatedAt);
    expect(JSON.stringify(page.contentJson)).toContain('pranzo dalla zia');
  });

  it('salvataggio su una versione vecchia: 409 con la versione del server, nessuna sovrascrittura', async () => {
    const second = await call(admin, 'PUT', `/api/pages/${DATE}`, {
      contentJson: doc(P('Natale #Famiglia: pranzo dalla zia con le lasagne', 'b1'), P('comprare il panettone #todo', 'b2'), P('codice 4455 #privato', 'b3')),
      baseUpdatedAt: updatedAt,
    });
    expect(second.statusCode).toBe(200);
    const stale = await call(admin, 'PUT', `/api/pages/${DATE}`, { contentJson: doc(P('versione vecchia', 'b1')), baseUpdatedAt: updatedAt });
    expect(stale.statusCode).toBe(409);
    expect(JSON.stringify(stale.json().contentJson)).toContain('lasagne');
    const page = (await call(admin, 'GET', `/api/pages/${DATE}`)).json();
    expect(JSON.stringify(page.contentJson)).toContain('lasagne');
  });

  it('agende separate: un familiare non vede le pagine degli altri', async () => {
    const page = (await call(anna, 'GET', `/api/pages/${DATE}`)).json();
    expect(JSON.stringify(page.contentJson ?? {})).not.toContain('lasagne');
  });

  it('foto: caricata e servita solo al proprietario', async () => {
    const jpeg = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#a33' } }).jpeg().toBuffer();
    const boundary = '----agendatest';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="foto.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
      jpeg,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST',
      url: `/api/attachments?date=${DATE}`,
      payload: body,
      headers: { cookie: admin, 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    expect(res.statusCode).toBe(201);
    const list = (await call(anna, 'GET', `/api/attachments?date=${DATE}`)).json();
    expect(JSON.stringify(list)).not.toContain(res.json().id);
  });

  it('esportazione: archivio ZIP completo dei propri dati, e solo di quelli', async () => {
    const res = await call(admin, 'GET', '/api/export');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="agenda-\d{4}-\d{2}-\d{2}\.zip"/);
    const files = readZip(res.rawPayload);
    const md = files.get(`pagine/2026/${DATE}.md`)?.toString();
    expect(md).toBeDefined();
    expect(md).toMatch(/^# Venerdì 25 dicembre 2026/);
    expect(md).toContain('pranzo dalla zia con le lasagne');
    expect(md).toContain('## Foto');
    const photos = [...files.keys()].filter((k) => k.startsWith(`foto/${DATE}/`));
    expect(photos).toHaveLength(1);
    expect(files.get(photos[0]!)!.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8])); // JPEG
    const pages = JSON.parse(files.get('dati/pagine.json')!.toString());
    expect(pages).toHaveLength(1);
    expect(JSON.parse(files.get('dati/attivita.json')!.toString())[0].title).toBe('comprare il panettone');
    const settings = files.get('dati/impostazioni.json')!.toString();
    expect(settings).not.toContain('telegramBotToken');
    expect(files.get('LEGGIMI.txt')!.toString()).toContain('1 pagine, 1 foto');

    const other = readZip((await call(anna, 'GET', '/api/export')).rawPayload);
    expect([...other.keys()].some((k) => k.startsWith('pagine/'))).toBe(false);
    expect([...other.values()].some((b) => b.toString().includes('lasagne'))).toBe(false);
  });

  it('calendari: niente URL della rete interna', async () => {
    const res = await call(admin, 'POST', '/api/calendar/feeds', { name: 'x', icalUrl: 'http://[::ffff:127.0.0.1]/cal.ics' });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.body).toContain('rete interna');
  });

  it('promemoria: modifica vuota invariata, sospensione con nuova data', async () => {
    const created = await call(admin, 'POST', '/api/reminders', { date: DATE, title: 'panettone', blockId: 'b2', triggerAt: '2027-01-10T09:00:00+01:00' });
    expect(created.statusCode).toBe(201);
    const id = created.json().reminder.id as string;
    const same = await call(admin, 'PATCH', `/api/reminders/${id}`, {});
    expect(same.statusCode).toBe(200);
    expect(same.json().reminder.title).toBe('panettone');
    const paused = await call(admin, 'PATCH', `/api/reminders/${id}`, { triggerAt: '2027-01-11T09:00:00+01:00', isActive: false });
    expect(paused.json().reminder.isActive).toBe(false);
    // Un altro utente non può toccarlo.
    expect((await call(anna, 'PATCH', `/api/reminders/${id}`, { title: 'mio' })).statusCode).toBe(404);
  });

  it('riepilogo settimana/mese: appunti, attività, promemoria e limiti', async () => {
    const res = await call(admin, 'GET', '/api/overview?from=2026-12-21&to=2026-12-27');
    expect(res.statusCode).toBe(200);
    const days = res.json().days as { date: string; snippet: string[]; tasks: { title: string }[]; photos: number }[];
    expect(days.map((d) => d.date)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
    const xmas = days.find((d) => d.date === DATE)!;
    expect(xmas.snippet[0]).toContain('lasagne');
    expect(xmas.snippet.join(' ')).not.toContain('4455'); // #privato
    expect(xmas.tasks.map((t) => t.title)).toEqual(['comprare il panettone']);
    expect(xmas.photos).toBe(1);
    // Il promemoria sospeso non compare.
    const jan = (await call(admin, 'GET', '/api/overview?from=2027-01-04&to=2027-01-17')).json();
    expect(jan.days.flatMap((d: { reminders: unknown[] }) => d.reminders)).toEqual([]);
    // Agende separate e limiti dell'intervallo.
    const other = (await call(anna, 'GET', '/api/overview?from=2026-12-21&to=2026-12-27')).json();
    expect(other.days.every((d: { snippet: string[] }) => d.snippet.length === 0)).toBe(true);
    expect((await call(admin, 'GET', '/api/overview?from=2026-12-01&to=2027-02-01')).statusCode).toBe(400);
    expect((await call(admin, 'GET', '/api/overview?from=2026-12-27&to=2026-12-21')).statusCode).toBe(400);
  });

  it('cronologia: versioni conservate, differenze, ripristino annullabile', async () => {
    const DAY = '2026-12-20';
    const { sql } = await import('../src/db/client.js');
    const put = (...lines: string[]) => call(admin, 'PUT', `/api/pages/${DAY}`, { contentJson: doc(...lines.map((l, i) => P(l, `v${i}`))) });
    const versions = async () => (await call(admin, 'GET', `/api/pages/${DAY}/versions`)).json();
    const long = 'Lunga riflessione sulla giornata, con molti dettagli da non perdere. '.repeat(3).trim();

    expect((await put('mattina: palestra')).statusCode).toBe(200); // pagina nuova: niente da conservare
    expect((await versions()).items).toEqual([]);
    await put('mattina: palestra', long); // prima modifica: si conserva la versione di partenza
    await put('mattina: palestra', long, 'sera: cinema'); // stessa sessione: niente
    let list = await versions();
    expect(list.items.map((v: { reason: string }) => v.reason)).toEqual(['auto']);
    expect(list.items[0].preview).toBe('mattina: palestra');

    // Cancellazione di gran parte del testo (oltre un minuto dopo l'ultima versione).
    await sql`UPDATE page_versions SET created_at = created_at - interval '2 minutes'`;
    await put('sera: cinema');
    list = await versions();
    expect(list.items.map((v: { reason: string }) => v.reason)).toEqual(['deletion', 'auto']);
    expect(list.current.chars).toBe('sera: cinema'.length);

    const detail = (await call(admin, 'GET', `/api/pages/${DAY}/versions/${list.items[0].id}`)).json();
    expect(detail.diff).toEqual([
      { op: 'del', text: 'mattina: palestra' },
      { op: 'del', text: long },
      { op: 'same', text: 'sera: cinema' },
    ]);
    expect(JSON.stringify(detail.contentJson)).toContain('palestra');

    // Agende separate.
    expect((await call(anna, 'GET', `/api/pages/${DAY}/versions/${list.items[0].id}`)).statusCode).toBe(404);
    expect((await call(anna, 'POST', `/api/pages/${DAY}/versions/${list.items[0].id}/restore`)).statusCode).toBe(404);
    expect((await call(anna, 'GET', `/api/pages/${DAY}/versions`)).json().items).toEqual([]);

    // Ripristino: la pagina attuale entra nella cronologia, il client salva il documento ricevuto.
    const restored = await call(admin, 'POST', `/api/pages/${DAY}/versions/${list.items[0].id}/restore`);
    expect(restored.statusCode).toBe(200);
    await call(admin, 'PUT', `/api/pages/${DAY}`, { contentJson: restored.json().contentJson });
    list = await versions();
    expect(list.items.map((v: { reason: string }) => v.reason)).toEqual(['restore', 'deletion', 'auto']);
    expect(list.items[0].preview).toBe('sera: cinema');
    const page = (await call(admin, 'GET', `/api/pages/${DAY}`)).json();
    expect(JSON.stringify(page.contentJson)).toContain('palestra');
    expect((await call(admin, 'GET', `/api/pages/${DAY}/versions/00000000-0000-0000-0000-000000000000`)).statusCode).toBe(404);
  });

  it('amministrazione: solo per l\'amministratore, con stato, backup e manutenzione', async () => {
    expect((await call(anna, 'GET', '/api/admin/status')).statusCode).toBe(403);
    expect((await call(anna, 'POST', '/api/admin/maintenance/sessions')).statusCode).toBe(403);
    expect((await call('', 'GET', '/api/admin/backups')).statusCode).toBe(401);

    const status = await call(admin, 'GET', '/api/admin/status?fresh=1');
    expect(status.statusCode).toBe(200);
    const s = status.json();
    expect(s.database.counts).toMatchObject({ users: 2, photos: 1 });
    expect(s.storage.uploads.files).toBeGreaterThanOrEqual(1);
    expect(s.services.ai.configured).toBe(false);
    expect(s.sessions.active).toBeGreaterThanOrEqual(2);
    // Niente contenuti delle agende né URL dei calendari.
    expect(status.body).not.toContain('lasagne');
    expect(status.body).not.toContain('icalUrl');

    expect((await call(admin, 'GET', '/api/admin/backups')).json()).toEqual({ configured: false });

    const preview = await call(admin, 'GET', '/api/admin/maintenance/orphans');
    expect(preview.json()).toMatchObject({ files: 0, bytes: 0 });
    for (const action of ['orphans', 'sessions', 'sketches']) {
      const res = await call(admin, 'POST', `/api/admin/maintenance/${action}`);
      expect(res.statusCode, action).toBe(200);
      expect(res.json().message).toBeTruthy();
    }
    expect((await call(admin, 'POST', '/api/admin/maintenance/ai-index')).statusCode).toBe(409);
    expect((await call(admin, 'POST', '/api/admin/maintenance/formatta-tutto')).statusCode).toBe(404);
    // La foto caricata prima è ancora lì.
    expect((await call(admin, 'GET', `/api/attachments?date=${DATE}`)).json().items).toHaveLength(1);
  });

  it('logout: la sessione non vale più', async () => {
    expect((await call(anna, 'POST', '/api/auth/logout')).statusCode).toBeLessThan(300);
    expect((await call(anna, 'GET', '/api/auth/me')).statusCode).toBe(401);
  });
});
