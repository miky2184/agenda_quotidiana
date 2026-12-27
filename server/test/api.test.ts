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
import { doc, makePdf, P, readZip } from './helpers.js';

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

  const uploadDoc = (cookie: string, name: string, data: Buffer, date = DATE) => {
    const boundary = '----agendadoc';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return app.inject({
      method: 'POST',
      url: `/api/documents?date=${date}`,
      payload: body,
      headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
  };

  it('documenti: PDF letto e cercabile, servito isolato e solo al proprietario', async () => {
    const res = await uploadDoc(admin, 'Bolletta luce.pdf', makePdf(['Bolletta luce dicembre', 'Totale 84,20 euro fornitura']));
    expect(res.statusCode).toBe(201);
    const pdf = res.json();
    expect(pdf).toMatchObject({ fileName: 'Bolletta luce.pdf', mimeType: 'application/pdf', textStatus: 'pending' });

    // L'estrazione gira in background: si aspetta che finisca.
    let item: { textStatus: string; pages: number | null } | undefined;
    for (let i = 0; i < 50; i++) {
      item = (await call(admin, 'GET', `/api/documents?date=${DATE}`)).json().items.find((d: { id: string }) => d.id === pdf.id);
      if (item?.textStatus !== 'pending') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(item).toMatchObject({ textStatus: 'done', pages: 1 });

    const found = (await call(admin, 'GET', '/api/search?q=fornitura')).json();
    expect(found.docs).toHaveLength(1);
    expect(found.docs[0]).toMatchObject({ id: pdf.id, date: DATE, fileName: 'Bolletta luce.pdf' });
    expect(found.docs[0].snippet).toContain('\u0001fornitura\u0002');
    expect((await call(admin, 'GET', '/api/search?q=fornitura&in=pages')).json().docs).toHaveLength(0);
    expect((await call(anna, 'GET', '/api/search?q=fornitura')).json().docs).toHaveLength(0);

    const file = await call(admin, 'GET', `/api/documents/${pdf.id}/file`);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toMatch(/^inline; filename="Bolletta luce.pdf"/);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.headers['content-security-policy']).toBeUndefined();
    expect(file.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await call(admin, 'GET', `/api/documents/${pdf.id}/file?download=1`)).headers['content-disposition']).toMatch(/^attachment/);
    expect((await call(anna, 'GET', `/api/documents/${pdf.id}/file`)).statusCode).toBe(404);
    expect((await call(anna, 'PATCH', `/api/documents/${pdf.id}`, { caption: 'mio' })).statusCode).toBe(404);
    expect((await call(anna, 'DELETE', `/api/documents/${pdf.id}`)).statusCode).toBe(404);

    const cap = await call(admin, 'PATCH', `/api/documents/${pdf.id}`, { caption: '  Enel, da pagare  ' });
    expect(cap.json().caption).toBe('Enel, da pagare');
    expect((await call(admin, 'GET', '/api/search?q=enel')).json().docs).toHaveLength(1);
  });

  it('documenti: Office e testo accettati, HTML ed eseguibili rifiutati, eliminazione del file', async () => {
    const docx = await uploadDoc(admin, 'Contratto.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0]));
    expect(docx.statusCode).toBe(201);
    expect(docx.json()).toMatchObject({ textStatus: 'none', fileName: 'Contratto.docx' });
    const dl = await call(admin, 'GET', `/api/documents/${docx.json().id}/file`);
    expect(dl.headers['content-disposition']).toMatch(/^attachment/);
    expect(dl.headers['content-security-policy']).toMatch(/^sandbox/);

    const txt = await uploadDoc(admin, 'note.txt', Buffer.from('codice wifi ospiti'));
    expect(txt.statusCode).toBe(201);
    expect(txt.json().mimeType).toBe('text/plain; charset=utf-8');

    expect((await uploadDoc(admin, 'pagina.html', Buffer.from('<html><script>alert(1)</script></html>'))).statusCode).toBe(415);
    expect((await uploadDoc(admin, 'setup.exe', Buffer.from('MZ\x90\x00binario'))).statusCode).toBe(415);
    expect((await uploadDoc(admin, 'finto.pdf', Buffer.from('<svg onload="x"/>'))).statusCode).toBe(415);
    expect((await call(admin, 'GET', '/api/documents?date=ieri')).statusCode).toBe(400);

    const { config } = await import('../src/config.js');
    const dir = `${config.uploadsDir}/documents`;
    const before = (await fs.readdir(dir, { recursive: true })).length;
    expect((await call(admin, 'DELETE', `/api/documents/${txt.json().id}`)).statusCode).toBe(204);
    expect((await fs.readdir(dir, { recursive: true })).length).toBe(before - 1);
    expect((await call(admin, 'GET', `/api/documents/${txt.json().id}/file`)).statusCode).toBe(404);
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
    expect(files.get(`documenti/${DATE}/Bolletta luce.pdf`)?.subarray(0, 5).toString()).toBe('%PDF-');
    const docsJson = JSON.parse(files.get('dati/documenti.json')!.toString());
    expect(docsJson.map((d: { fileName: string }) => d.fileName).sort()).toEqual(['Bolletta luce.pdf', 'Contratto.docx']);
    expect(JSON.stringify(docsJson)).not.toContain('filePath');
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

  it('modelli di pagina: personali, puliti da id di riga e schizzi, nell\'esportazione', async () => {
    const content = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2, blockId: 'x1' }, content: [{ type: 'text', text: 'Settimana {settimana}' }] },
        { type: 'sketch', attrs: { sketchId: '00000000-0000-0000-0000-000000000001' } },
        P('Obiettivi', 'x2'),
      ],
    };
    const created = await call(admin, 'POST', '/api/templates', { name: '  Piano  ', contentJson: content, weekdays: [3, 1, 1] });
    expect(created.statusCode).toBe(201);
    const t = created.json().template;
    expect(t.name).toBe('Piano');
    expect(t.weekdays).toEqual([1, 3]);
    expect(JSON.stringify(t.contentJson)).not.toMatch(/blockId|sketch/);
    expect(t.contentJson.content).toHaveLength(2);

    expect((await call(admin, 'POST', '/api/templates', { name: '', contentJson: content })).statusCode).toBe(400);
    expect((await call(admin, 'POST', '/api/templates', { name: 'x', contentJson: content, weekdays: [8] })).statusCode).toBe(400);
    expect((await call(admin, 'POST', '/api/templates', { name: 'x', contentJson: { type: 'paragraph' } })).statusCode).toBe(400);

    const patched = await call(admin, 'PATCH', `/api/templates/${t.id}`, { name: 'Piano della settimana', weekdays: [] });
    expect(patched.json().template).toMatchObject({ name: 'Piano della settimana', weekdays: [] });

    // Ognuno vede e modifica solo i propri.
    expect((await call(anna, 'GET', '/api/templates')).json().templates).toEqual([]);
    expect((await call(anna, 'PATCH', `/api/templates/${t.id}`, { name: 'mio' })).statusCode).toBe(404);
    expect((await call(anna, 'DELETE', `/api/templates/${t.id}`)).statusCode).toBe(404);
    expect((await call(admin, 'GET', '/api/templates')).json().templates.map((x: { name: string }) => x.name)).toEqual(['Piano della settimana']);

    const zip = readZip((await call(admin, 'GET', '/api/export')).rawPayload);
    expect(JSON.parse(zip.get('dati/modelli.json')!.toString())[0].name).toBe('Piano della settimana');

    expect((await call(admin, 'DELETE', `/api/templates/${t.id}`)).statusCode).toBe(200);
    expect((await call(admin, 'GET', '/api/templates')).json().templates).toEqual([]);
  });

  it('tempo reale: avvisi agli altri dispositivi e ai membri delle liste, chiusura al logout', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const open = async (cookie: string, client: string) => {
      const ctrl = new AbortController();
      const res = await fetch(`${base}/api/events?client=${client}`, { headers: { cookie }, signal: ctrl.signal });
      let text = '';
      let ended = false;
      if (res.ok) {
        const reader = res.body!.getReader();
        const dec = new TextDecoder();
        void (async () => {
          try {
            for (;;) {
              const r = await reader.read();
              if (r.done) break;
              text += dec.decode(r.value);
            }
          } catch {
            /* interrotta */
          }
          ended = true;
        })();
      }
      const waitFor = async (pred: (t: string) => boolean, ms = 3000) => {
        for (const end = Date.now() + ms; !pred(text); await sleep(20)) if (Date.now() > end) throw new Error(`evento non arrivato: ${JSON.stringify(text)}`);
      };
      return { res, waitFor, text: () => text, ended: () => ended, close: () => ctrl.abort() };
    };
    const changes = (t: string) => [...t.matchAll(/event: change\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]!));

    expect((await fetch(`${base}/api/events`)).status).toBe(401);
    const laptop = await open(admin, 'tab-admin-laptop');
    const phone = await open(admin, 'tab-admin-phone');
    const annaTab = await open(anna, 'tab-anna-tablet');
    expect(laptop.res.headers.get('content-type')).toContain('text/event-stream');
    expect(laptop.res.headers.get('x-accel-buffering')).toBe('no');
    for (const s of [laptop, phone, annaTab]) await s.waitFor((t) => t.includes('event: ready'));

    // Pagina salvata dal portatile: la vede il telefono, non il portatile stesso né un altro familiare.
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/pages/2026-12-21',
      headers: { cookie: admin, 'x-client-id': 'tab-admin-laptop' },
      payload: { contentJson: doc(P('tempo reale')) },
    });
    expect(saved.statusCode).toBe(200);
    await phone.waitFor((t) => t.includes('"type":"page"'));
    expect(changes(phone.text())).toEqual([{ type: 'page', date: '2026-12-21' }]);

    // Attività aggiunta dal telefono: la vede il portatile.
    await app.inject({ method: 'POST', url: '/api/tasks', headers: { cookie: admin, 'x-client-id': 'tab-admin-phone' }, payload: { date: '2026-12-21', title: 'live' } });
    await laptop.waitFor((t) => t.includes('"type":"tasks"'));

    // Lista condivisa con Anna: ogni voce aggiunta la avvisa.
    const family = (await call(admin, 'GET', '/api/family')).json().users as { id: string; displayName: string }[];
    const annaId = family.find((u) => u.displayName === 'Anna')!.id;
    const list = (await call(admin, 'POST', '/api/lists', { name: 'Spesa live' })).json().list as { id: string };
    await call(admin, 'PUT', `/api/lists/${list.id}/members`, { userIds: [annaId] });
    await annaTab.waitFor((t) => changes(t).some((e) => e.listId === list.id));
    const before = changes(annaTab.text()).length;
    expect((await call(admin, 'POST', `/api/lists/${list.id}/items`, { title: 'latte' })).statusCode).toBe(201);
    await annaTab.waitFor((t) => changes(t).length > before);
    expect(changes(annaTab.text()).every((e) => e.type === 'lists')).toBe(true);

    await sleep(100);
    expect(changes(laptop.text()).some((e) => e.type === 'page')).toBe(false);

    // Logout: la connessione aperta con quella sessione si chiude.
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'anna', password: 'password-di-prova' } });
    const anna2 = cookieOf(login);
    const second = await open(anna2, 'tab-anna-second');
    await second.waitFor((t) => t.includes('event: ready'));
    await call(anna2, 'POST', '/api/auth/logout');
    for (const end = Date.now() + 3000; !second.ended(); await sleep(20)) if (Date.now() > end) throw new Error('connessione non chiusa');

    for (const s of [laptop, phone, annaTab]) s.close();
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

  it('scadenze: "entro …" nelle #todo, scadenza a mano, elenco "in scadenza"', async () => {
    const { todayInTz, addDaysISO } = await import('../src/lib/tz.js');
    const today = todayInTz();
    const yesterday = addDaysISO(today, -1);
    const tomorrow = addDaysISO(today, 1);
    const [y, m, d] = tomorrow.split('-');
    const put = await call(anna, 'PUT', `/api/pages/${yesterday}`, {
      contentJson: doc(P(`pagare il bollo entro il ${d}/${m}/${y} #todo`, 'd1'), P('chiamare il medico #todo', 'd2')),
    });
    expect(put.statusCode).toBe(200);
    const tasks = put.json().tasks as { id: string; title: string; dueDate: string | null; sourceBlockId: string }[];
    expect(tasks.map((t) => [t.title, t.dueDate])).toEqual([
      ['pagare il bollo', tomorrow],
      ['chiamare il medico', null],
    ]);
    // La scadenza di una #todo si cambia solo nella frase.
    expect((await call(anna, 'PATCH', `/api/tasks/${tasks[0]!.id}`, { dueDate: null })).statusCode).toBe(409);

    const manual = await call(anna, 'POST', '/api/tasks', { date: addDaysISO(today, -3), title: 'restituire il libro', dueDate: yesterday });
    expect(manual.statusCode).toBe(201);
    expect(manual.json().task.dueDate).toBe(yesterday);
    expect((await call(anna, 'POST', '/api/tasks', { date: today, title: 'x', dueDate: '2026-02-30' })).statusCode).toBe(400);

    // Oggi: anche quelle già scadute. Domani: solo quelle che scadono domani.
    const dueToday = (await call(anna, 'GET', `/api/tasks/due?date=${today}`)).json().tasks as { title: string }[];
    expect(dueToday.map((t) => t.title)).toEqual(['restituire il libro']);
    const dueTomorrow = (await call(anna, 'GET', `/api/tasks/due?date=${tomorrow}`)).json().tasks as { title: string }[];
    expect(dueTomorrow.map((t) => t.title)).toEqual(['pagare il bollo']);

    // Rimandata, la copia tiene la scadenza; togliendola a mano sparisce dall'elenco.
    const moved = await call(anna, 'POST', `/api/tasks/${manual.json().task.id}/move`, { to: today });
    expect(moved.json().task.dueDate).toBe(yesterday);
    expect((await call(anna, 'PATCH', `/api/tasks/${moved.json().task.id}`, { dueDate: null })).json().task.dueDate).toBeNull();
    // Tolta "entro …" dalla frase, sparisce anche la scadenza.
    const put2 = await call(anna, 'PUT', `/api/pages/${yesterday}`, {
      contentJson: doc(P('pagare il bollo #todo', 'd1'), P('chiamare il medico #todo', 'd2')),
      baseUpdatedAt: put.json().updatedAt,
    });
    expect(put2.json().tasks[0]).toMatchObject({ title: 'pagare il bollo', dueDate: null });
    expect((await call(anna, 'GET', `/api/tasks/due?date=${tomorrow}`)).json().tasks).toEqual([]);
  });

  it('attività ricorrenti: copie nei giorni giusti, si chiudono da sole, salto e modifica della regola', async () => {
    const { todayInTz, addDaysISO } = await import('../src/lib/tz.js');
    const { isoWeekday } = await import('../src/services/recurringTasks.js');
    const today = todayInTz();
    const start = addDaysISO(today, -7);

    expect((await call(anna, 'POST', '/api/recurring', { title: 'x', frequency: 'weekly', weekdays: [], startDate: start })).statusCode).toBe(400);
    expect((await call(anna, 'POST', '/api/recurring', { title: 'x', frequency: 'monthly', startDate: start })).statusCode).toBe(400);
    const daily = await call(anna, 'POST', '/api/recurring', { title: 'medicina', frequency: 'daily', startDate: start, weekdays: [1] });
    expect(daily.statusCode).toBe(201);
    expect(daily.json().rule).toMatchObject({ title: 'medicina', frequency: 'daily', weekdays: [], monthDay: null });
    const ruleId = daily.json().rule.id as string;
    const wd = isoWeekday(today);
    const weekly = await call(anna, 'POST', '/api/recurring', { title: 'palestra', frequency: 'weekly', weekdays: [wd % 7 + 1], startDate: start });
    expect(weekly.statusCode).toBe(201);

    // Il giorno di oggi ha la copia giornaliera ma non quella settimanale (che cade domani).
    const todays = (await call(anna, 'GET', `/api/tasks?date=${today}`)).json().tasks as { id: string; title: string; recurringId: string | null }[];
    const med = todays.find((t) => t.title === 'medicina')!;
    expect(med.recurringId).toBe(ruleId);
    expect(todays.some((t) => t.title === 'palestra')).toBe(false);
    const again = (await call(anna, 'GET', `/api/tasks?date=${today}`)).json().tasks as { title: string }[];
    expect(again.filter((t) => t.title === 'medicina')).toHaveLength(1);

    // Ieri, non spuntata: resta nel suo giorno ma non è "aperta" né da importare.
    const yesterday = addDaysISO(today, -1);
    await call(anna, 'GET', `/api/tasks?date=${addDaysISO(today, -2)}`);
    const past = (await call(anna, 'GET', `/api/tasks?date=${yesterday}`)).json().tasks as { title: string }[];
    expect(past.some((t) => t.title === 'medicina')).toBe(true);
    const open = (await call(anna, 'GET', '/api/tasks/open')).json().tasks as { title: string; pageDate: string }[];
    expect(open.filter((t) => t.title === 'medicina').map((t) => t.pageDate)).toEqual([today]);
    const carry = (await call(anna, 'GET', `/api/tasks/carryover?date=${today}`)).json().tasks as { title: string }[];
    expect(carry.some((t) => t.title === 'medicina')).toBe(false);

    // Le viste settimana/mese mostrano le copie dei giorni a venire.
    const ov = (await call(anna, 'GET', `/api/overview?from=${today}&to=${addDaysISO(today, 6)}`)).json().days as { tasks: { title: string; recurring: boolean }[] }[];
    expect(ov.every((day) => day.tasks.some((t) => t.title === 'medicina' && t.recurring))).toBe(true);
    expect(ov.filter((day) => day.tasks.some((t) => t.title === 'palestra'))).toHaveLength(1);

    // Eliminare la copia di oggi salta il giorno: non torna.
    expect((await call(anna, 'DELETE', `/api/tasks/${med.id}`)).statusCode).toBe(200);
    const afterSkip = (await call(anna, 'GET', `/api/tasks?date=${today}`)).json().tasks as { title: string }[];
    expect(afterSkip.some((t) => t.title === 'medicina')).toBe(false);
    expect((await call(anna, 'GET', '/api/recurring')).json().rules.find((r: { id: string }) => r.id === ruleId).skipDates).toEqual([today]);

    // Modificando la regola, le copie future ancora intatte seguono il titolo nuovo; quelle passate restano.
    const patched = await call(anna, 'PATCH', `/api/recurring/${ruleId}`, { title: 'medicina della sera' });
    expect(patched.statusCode).toBe(200);
    const tomorrowTasks = (await call(anna, 'GET', `/api/tasks?date=${addDaysISO(today, 1)}`)).json().tasks as { title: string }[];
    expect(tomorrowTasks.map((t) => t.title)).toContain('medicina della sera');
    expect(tomorrowTasks.map((t) => t.title)).not.toContain('medicina');
    expect((await call(admin, 'PATCH', `/api/recurring/${ruleId}`, { title: 'mio' })).statusCode).toBe(404);

    // Spuntata una copia, eliminando la regola quella resta come storia; le altre spariscono.
    const pastMed = ((await call(anna, 'GET', `/api/tasks?date=${addDaysISO(today, -2)}`)).json().tasks as { id: string; title: string }[]).find((t) => t.title === 'medicina')!;
    await call(anna, 'PATCH', `/api/tasks/${pastMed.id}`, { isCompleted: true });
    expect((await call(anna, 'DELETE', `/api/recurring/${ruleId}`)).statusCode).toBe(200);
    const kept = (await call(anna, 'GET', `/api/tasks?date=${addDaysISO(today, -2)}`)).json().tasks as { title: string; recurringId: string | null }[];
    expect(kept.filter((t) => t.title === 'medicina')).toEqual([expect.objectContaining({ recurringId: null })]);
    expect(((await call(anna, 'GET', `/api/tasks?date=${yesterday}`)).json().tasks as { title: string }[]).some((t) => t.title === 'medicina')).toBe(false);
    expect((await call(anna, 'GET', '/api/tasks/open')).json().tasks.some((t: { title: string }) => t.title.startsWith('medicina'))).toBe(false);
  });

  it('da leggere: salvataggio, stesso link una volta sola, letto, nota, separazione', async () => {
    // Un indirizzo della rete interna: l'anteprima non viene letta, ma il link si salva.
    const res = await call(anna, 'POST', '/api/links', { url: 'Leggi http://127.0.0.1:9/articolo?utm_source=chat', note: 'per stasera' });
    expect(res.statusCode).toBe(201);
    const link = res.json().link;
    expect(link).toMatchObject({ url: 'http://127.0.0.1:9/articolo', note: 'per stasera', source: 'app', readAt: null, siteName: '127.0.0.1' });
    expect(link.fetchError).toContain('rete interna');
    expect((await call(anna, 'POST', '/api/links', { url: 'javascript:alert(1)' })).statusCode).toBe(400);

    // Letto, poi salvato di nuovo: torna tra i da leggere, senza doppioni, la nota resta.
    const read = await call(anna, 'PATCH', `/api/links/${link.id}`, { read: true });
    expect(read.json().link.readAt).toBeTruthy();
    let list = (await call(anna, 'GET', '/api/links?status=read')).json();
    expect(list.links.map((l: { id: string }) => l.id)).toEqual([link.id]);
    expect(list.counts).toEqual({ unread: 0, read: 1 });
    const again = await call(anna, 'POST', '/api/links', { url: 'http://127.0.0.1:9/articolo' });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ existed: true, link: { id: link.id, readAt: null, note: 'per stasera' } });
    list = (await call(anna, 'GET', '/api/links')).json();
    expect(list.counts).toEqual({ unread: 1, read: 0 });
    const { todayInTz } = await import('../src/lib/tz.js');
    expect((await call(anna, 'GET', `/api/links?date=${todayInTz()}`)).json().links).toHaveLength(1);

    expect((await call(anna, 'PATCH', `/api/links/${link.id}`, { note: '  da girare a Miky ', title: 'Articolo' })).json().link).toMatchObject({ note: 'da girare a Miky', title: 'Articolo' });
    expect((await call(anna, 'PATCH', `/api/links/${link.id}`, { url: 'https://altro' })).statusCode).toBe(400);

    // Un altro familiare non lo vede né lo tocca.
    expect((await call(admin, 'GET', '/api/links')).json().links).toEqual([]);
    expect((await call(admin, 'PATCH', `/api/links/${link.id}`, { read: true })).statusCode).toBe(404);
    expect((await call(admin, 'DELETE', `/api/links/${link.id}`)).statusCode).toBe(404);
    expect((await call(anna, 'DELETE', `/api/links/${link.id}`)).statusCode).toBe(200);
    expect((await call(anna, 'GET', '/api/links')).json().links).toEqual([]);
  });

  it('salva da iPhone: codice personale, solo per aggiungere link, revocabile', async () => {
    const share = (token: string, payload: object | string) =>
      app.inject({
        method: 'POST',
        url: '/api/share',
        payload,
        headers: { authorization: `Bearer ${token}`, 'content-type': typeof payload === 'string' ? 'text/plain' : 'application/json' },
      });
    expect((await call(anna, 'POST', '/api/tokens', { name: '' })).statusCode).toBe(400);
    const created = await call(anna, 'POST', '/api/tokens', { name: 'iPhone di Anna' });
    expect(created.statusCode).toBe(201);
    const { secret, token } = created.json() as { secret: string; token: { id: string; hint: string } };
    expect(secret).toMatch(/^aq_[\w-]{32}$/);
    expect(token.hint).toBe(secret.slice(-4));
    // Il codice si vede solo alla creazione.
    const listed = await call(anna, 'GET', '/api/tokens');
    expect(listed.body).not.toContain(secret);
    expect(listed.json().tokens).toEqual([expect.objectContaining({ name: 'iPhone di Anna', lastUsedAt: null })]);

    const ok = await share(secret, { url: 'http://127.0.0.1:9/ricetta' });
    expect(ok.statusCode).toBe(201);
    expect(ok.headers['content-type']).toContain('text/plain');
    expect(ok.body).toBe('Salvato nell’Agenda: 127.0.0.1');
    const fromText = await share(secret, 'Da Instagram: guarda http://127.0.0.1:9/video?igsh=xyz !');
    expect(fromText.statusCode).toBe(201);
    expect((await share(secret, { url: 'http://127.0.0.1:9/ricetta' })).body).toContain('Era già salvato');
    expect((await share(secret, { text: 'niente link' })).statusCode).toBe(400);
    const links = (await call(anna, 'GET', '/api/links')).json().links as { url: string; source: string }[];
    expect(links.map((l) => l.url).sort()).toEqual(['http://127.0.0.1:9/ricetta', 'http://127.0.0.1:9/video']);
    expect(links.every((l) => l.source === 'share')).toBe(true);
    expect((await call(anna, 'GET', '/api/tokens')).json().tokens[0].lastUsedAt).toBeTruthy();

    // Il codice non apre il resto dell'agenda, né con un header sbagliato.
    expect((await app.inject({ method: 'GET', url: '/api/links', headers: { authorization: `Bearer ${secret}` } })).statusCode).toBe(401);
    expect((await share('aq_sbagliato', { url: 'https://example.com' })).statusCode).toBe(401);
    expect((await share(secret.slice(3), { url: 'https://example.com' })).statusCode).toBe(401);
    expect((await call(admin, 'DELETE', `/api/tokens/${token.id}`)).statusCode).toBe(404);
    expect((await call(anna, 'DELETE', `/api/tokens/${token.id}`)).statusCode).toBe(200);
    expect((await share(secret, { url: 'http://127.0.0.1:9/dopo' })).statusCode).toBe(401);

    const zip = readZip((await call(anna, 'GET', '/api/export')).rawPayload);
    expect(JSON.parse(zip.get('dati/link.json')!.toString())).toHaveLength(2);
  });

  it('link con #tag nella nota: nel Dossier del tag e nella lista collegata', async () => {
    type Item = { id: string; title: string; url: string | null; note: string; isChecked: boolean };
    const list = (await call(admin, 'POST', '/api/lists', { name: 'Ricette' })).json().list as { id: string };
    // Un link salvato prima di collegare il tag entra comunque (ultimi 30 giorni).
    const early = (await call(admin, 'POST', '/api/links', { url: 'http://127.0.0.1:9/tiramisu', note: 'per Natale #dolci' })).json().link;
    expect(early.tags).toEqual(['dolci']);
    expect((await call(admin, 'PUT', `/api/lists/${list.id}/tag`, { tag: 'cucina' })).statusCode).toBe(200);
    const items = async () => (await call(admin, 'GET', `/api/lists/${list.id}`)).json().items as Item[];
    expect(await items()).toEqual([]);

    const saved = (await call(admin, 'POST', '/api/links', { url: 'http://127.0.0.1:9/pasta-al-forno', note: 'da provare #Cucina #weekend' })).json().link;
    expect(saved.tags).toEqual(['cucina', 'weekend']);
    let it1 = await items();
    expect(it1).toEqual([expect.objectContaining({ title: '127.0.0.1/pasta-al-forno', url: 'http://127.0.0.1:9/pasta-al-forno', note: 'da provare #weekend', isChecked: false })]);

    // Dossier: indice e fascicolo del tag.
    const index = (await call(admin, 'GET', '/api/dossier')).json().tags as { name: string; pages: number; links: number }[];
    expect(index.find((t) => t.name === 'cucina')).toMatchObject({ pages: 0, links: 1 });
    expect(index.find((t) => t.name === 'famiglia')).toMatchObject({ links: 0 });
    const dossier = (await call(admin, 'GET', '/api/dossier/tag/cucina')).json();
    expect(dossier.links).toEqual([expect.objectContaining({ id: saved.id, note: 'da provare #Cucina #weekend' })]);
    expect((await call(anna, 'GET', '/api/dossier/tag/cucina')).json().links).toEqual([]);

    // Titolo cambiato: la voce si aggiorna. Tag tolto: sparisce. Rimesso: torna.
    await call(admin, 'PATCH', `/api/links/${saved.id}`, { title: 'Pasta al forno della nonna' });
    expect((await items())[0]!.title).toBe('Pasta al forno della nonna');
    await call(admin, 'PATCH', `/api/links/${saved.id}`, { note: 'da provare' });
    expect(await items()).toEqual([]);
    expect((await call(admin, 'GET', '/api/dossier/tag/cucina')).json().links).toEqual([]);
    await call(admin, 'PATCH', `/api/links/${saved.id}`, { note: 'da provare #cucina' });
    it1 = await items();
    expect(it1).toHaveLength(1);

    // Mai con un tag privato (le liste si condividono).
    const secret = (await call(admin, 'POST', '/api/links', { url: 'http://127.0.0.1:9/segreta', note: '#cucina #privato' })).json().link;
    expect((await items()).some((i) => i.url?.includes('segreta'))).toBe(false);

    // Spuntata, resta anche se il link viene eliminato; non spuntata, se ne va col link.
    await call(admin, 'PATCH', `/api/lists/${list.id}/items/${it1[0]!.id}`, { isChecked: true });
    expect((await call(admin, 'DELETE', `/api/links/${saved.id}`)).statusCode).toBe(200);
    expect(await items()).toEqual([expect.objectContaining({ title: 'Pasta al forno della nonna', isChecked: true })]);
    const other = (await call(admin, 'POST', '/api/links', { url: 'http://127.0.0.1:9/lasagne', note: '#cucina' })).json().link;
    expect((await items()).filter((i) => !i.isChecked)).toHaveLength(1);
    await call(admin, 'DELETE', `/api/links/${other.id}`);
    expect((await items()).filter((i) => !i.isChecked)).toHaveLength(0);

    // Collegando #dolci a un'altra lista entra il link salvato prima.
    const sweets = (await call(admin, 'POST', '/api/lists', { name: 'Dolci' })).json().list as { id: string };
    const tagged = (await call(admin, 'PUT', `/api/lists/${sweets.id}/tag`, { tag: 'dolci' })).json().items as Item[];
    expect(tagged.map((i) => i.url)).toEqual(['http://127.0.0.1:9/tiramisu']);
    // Una voce tolta dalla lista non torna finché il link non cambia.
    await call(admin, 'DELETE', `/api/lists/${sweets.id}/items/${tagged[0]!.id}`);
    await call(admin, 'POST', '/api/links', { url: 'http://127.0.0.1:9/tiramisu' });
    expect((await call(admin, 'GET', `/api/lists/${sweets.id}`)).json().items).toEqual([]);
    for (const id of [early.id, secret.id]) await call(admin, 'DELETE', `/api/links/${id}`);
  });

  it('ricerca con filtri: periodo, tipi, link salvati e ricerche salvate', async () => {
    const put = (date: string, text: string) =>
      call(anna, 'PUT', `/api/pages/${date}`, { contentJson: doc(P(text, `s-${date}`)) });
    expect((await put('2025-03-10', 'Gita al lago di Como con @luca #viaggi')).statusCode).toBe(200);
    expect((await put('2026-06-02', 'Di nuovo al lago, stavolta Garda #viaggi')).statusCode).toBe(200);
    await call(anna, 'POST', '/api/links', { url: 'http://127.0.0.1:9/lago-di-garda', note: 'sentieri sul lago #viaggi' });
    const search = async (qs: string) => {
      const r = await call(anna, 'GET', `/api/search?${qs}`);
      expect(r.statusCode, r.body).toBe(200);
      return r.json() as { pages: { date: string }[]; links: { url: string; note: string }[]; tasks: unknown[]; photos: unknown[] };
    };

    let r = await search('q=lago');
    expect(r.pages.map((p) => p.date)).toEqual(expect.arrayContaining(['2025-03-10', '2026-06-02']));
    expect(r.links.map((l) => l.url)).toEqual(['http://127.0.0.1:9/lago-di-garda']);
    // Periodo: solo il 2026. Tipi: solo i link.
    r = await search('q=lago&from=2026-01-01&to=2026-12-31');
    expect(r.pages.map((p) => p.date)).toEqual(['2026-06-02']);
    r = await search('q=lago&in=links');
    expect(r.pages).toEqual([]);
    expect(r.links).toHaveLength(1);
    // Link: tutte le parole, anche in campi diversi (indirizzo + nota).
    expect((await search(`q=${encodeURIComponent('garda sentieri')}&in=links`)).links).toHaveLength(1);
    expect((await search(`q=${encodeURIComponent('garda montagna')}&in=links`)).links).toEqual([]);
    // Solo filtri: #tag (pagine e link), @persona (niente link), solo periodo.
    r = await search(`q=${encodeURIComponent('#viaggi')}`);
    expect(r.pages).toHaveLength(2);
    expect(r.links).toHaveLength(1);
    r = await search(`q=${encodeURIComponent('@luca')}`);
    expect(r.pages.map((p) => p.date)).toEqual(['2025-03-10']);
    expect(r.links).toEqual([]);
    r = await search('from=2025-03-01&to=2025-03-31&in=pages');
    expect(r.pages.map((p) => p.date)).toEqual(['2025-03-10']);
    expect((await call(anna, 'GET', '/api/search?q=lago&from=2026-13-01')).statusCode).toBe(400);
    // Separazione: un altro familiare non trova niente.
    const other = (await call(admin, 'GET', '/api/search?q=lago')).json();
    expect([...other.pages, ...other.links].some((x: { date?: string; url?: string }) => x.url?.includes('garda') || x.date === '2025-03-10')).toBe(false);

    // Ricerche salvate.
    expect((await call(anna, 'POST', '/api/searches', { name: 'Vuota', query: '  ' })).statusCode).toBe(400);
    expect((await call(anna, 'POST', '/api/searches', { name: 'X', period: 'custom' })).statusCode).toBe(400);
    const saved = await call(anna, 'POST', '/api/searches', { name: 'Viaggi recenti', query: '#viaggi lago', period: 'custom', from: '2026-01-01', kinds: ['links', 'pages', 'pages'] });
    expect(saved.statusCode).toBe(201);
    expect(saved.json().search).toMatchObject({ name: 'Viaggi recenti', query: '#viaggi lago', period: 'custom', from: '2026-01-01', to: null, kinds: ['pages', 'links'] });
    const rel = await call(anna, 'POST', '/api/searches', { name: 'Ultimo mese', query: 'lago', period: '30d', from: '2020-01-01' });
    expect(rel.json().search).toMatchObject({ period: '30d', from: null });
    expect((await call(anna, 'GET', '/api/searches')).json().searches.map((s: { name: string }) => s.name)).toEqual(['Ultimo mese', 'Viaggi recenti']);
    expect((await call(admin, 'GET', '/api/searches')).json().searches).toEqual([]);
    expect((await call(admin, 'DELETE', `/api/searches/${rel.json().search.id}`)).statusCode).toBe(404);
    expect((await call(anna, 'DELETE', `/api/searches/${rel.json().search.id}`)).statusCode).toBe(200);
    expect((await call(anna, 'GET', '/api/searches')).json().searches).toHaveLength(1);
  });

  it('avvisi automatici: scadenze del mattino e voci aggiunte alle liste', async () => {
    const { setSenderForTests, processDueDigests, flushListNotifications } = await import('../src/services/notifications.js');
    const { localClock } = await import('../src/services/notifications.js');
    const sent: { userId: string; title: string; body: string; url: string }[] = [];
    const fallbacks: string[] = [];
    setSenderForTests(
      async (userId, p) => {
        sent.push({ userId, title: p.title, body: p.body, url: p.url });
        return 1;
      },
      async (_u, text) => {
        fallbacks.push(text);
        return true;
      },
    );
    try {
      await flushListNotifications(); // avvisi in attesa dai test precedenti
      sent.length = 0;
      const family = (await call(admin, 'GET', '/api/family')).json().users as { id: string; displayName: string }[];
      const annaId = family.find((u) => u.displayName === 'Anna')!.id;
      const adminId = family.find((u) => u.displayName === 'Miky')!.id;

      // Preferenze: predefinite (08:00, liste attive), validazione, ora già passata → da domani.
      const st = (await call(anna, 'GET', '/api/settings/notifications')).json();
      expect(st).toMatchObject({ dueDigestTime: '08:00', notifyLists: true });
      expect((await call(anna, 'PATCH', '/api/settings/notifications', { dueDigestTime: '25:00' })).statusCode).toBe(400);
      expect((await call(anna, 'PATCH', '/api/settings/notifications', { dueDigestTime: null })).json().dueDigestTime).toBeNull();

      // Scadenze: Anna aggiunge un'attività che scade oggi.
      const { today } = localClock(new Date());
      await call(anna, 'POST', '/api/tasks', { date: today, title: 'pagare il bollo', dueDate: today });
      // Spento: niente. Poi alle 00:00 (sempre "passata"): il salvataggio la segna già inviata oggi.
      await processDueDigests(app.log);
      expect(sent.filter((x) => x.userId === annaId)).toEqual([]);
      await call(anna, 'PATCH', '/api/settings/notifications', { dueDigestTime: '00:00' });
      await processDueDigests(app.log);
      expect(sent.filter((x) => x.userId === annaId)).toEqual([]);
      // Il giorno dopo (simulato rimettendo la data a ieri) parte, una volta sola.
      const { sql } = await import('../src/db/client.js');
      await sql`UPDATE user_settings SET due_digest_sent_on = current_date - 30`;
      await processDueDigests(app.log);
      await processDueDigests(app.log);
      const mine = sent.filter((x) => x.userId === annaId);
      expect(mine).toHaveLength(1);
      expect(mine[0]!.url).toBe(`/day/${today}`);
      expect(mine[0]!.title).toMatch(/oggi/);
      expect(mine[0]!.body.startsWith('pagare il bollo')).toBe(true);
      // Miky (08:00 predefinito, nessuna scadenza aperta o comunque al massimo una notifica).
      expect(sent.filter((x) => x.userId === adminId).length).toBeLessThanOrEqual(1);
      await call(anna, 'PATCH', '/api/settings/notifications', { dueDigestTime: '08:00' });

      // Liste: Miky aggiunge tre voci (una a mano tolta subito) → Anna riceve una notifica sola.
      sent.length = 0;
      const list = (await call(admin, 'POST', '/api/lists', { name: 'Spesa avvisi' })).json().list as { id: string };
      await call(admin, 'PUT', `/api/lists/${list.id}/members`, { userIds: [annaId] });
      for (const title of ['latte', 'pane', 'errore']) await call(admin, 'POST', `/api/lists/${list.id}/items`, { title });
      const items = (await call(admin, 'GET', `/api/lists/${list.id}`)).json().items as { id: string; title: string }[];
      await call(admin, 'DELETE', `/api/lists/${list.id}/items/${items.find((i) => i.title === 'errore')!.id}`);
      await flushListNotifications();
      expect(sent).toEqual([{ userId: annaId, title: '🛒 Spesa avvisi', body: 'Miky ha aggiunto latte e pane', url: `/lists/${list.id}` }]);

      // Righe degli appunti con il #tag della lista: avvisano anche loro (una volta, non a ogni modifica).
      sent.length = 0;
      await call(admin, 'PUT', `/api/lists/${list.id}/tag`, { tag: 'spesa' });
      await call(admin, 'PUT', `/api/pages/${today}`, { contentJson: doc(P('uova #spesa', 'sp-1')) });
      await call(admin, 'PUT', `/api/pages/${today}`, { contentJson: doc(P('uova bio #spesa', 'sp-1')) });
      await flushListNotifications();
      expect(sent.map((x) => x.body)).toEqual(['Miky ha aggiunto uova bio']);

      // Chi aggiunge non riceve niente; lista silenziata o avvisi liste spenti: niente.
      sent.length = 0;
      await call(anna, 'POST', `/api/lists/${list.id}/items`, { title: 'caffè' });
      await flushListNotifications();
      expect(sent.map((x) => x.userId)).toEqual([adminId]);
      sent.length = 0;
      expect((await call(anna, 'PUT', `/api/lists/${list.id}/muted`, { muted: true })).json()).toEqual({ muted: true });
      expect((await call(anna, 'GET', `/api/lists/${list.id}`)).json().list.muted).toBe(true);
      await call(admin, 'POST', `/api/lists/${list.id}/items`, { title: 'zucchero' });
      await flushListNotifications();
      expect(sent).toEqual([]);
      await call(anna, 'PUT', `/api/lists/${list.id}/muted`, { muted: false });
      await call(anna, 'PATCH', '/api/settings/notifications', { notifyLists: false });
      await call(admin, 'POST', `/api/lists/${list.id}/items`, { title: 'sale' });
      await flushListNotifications();
      expect(sent).toEqual([]);
      await call(anna, 'PATCH', '/api/settings/notifications', { notifyLists: true });
      // Non membro: 404.
      const other = (await call(admin, 'POST', '/api/lists', { name: 'Privata' })).json().list as { id: string };
      expect((await call(anna, 'PUT', `/api/lists/${other.id}/muted`, { muted: true })).statusCode).toBe(404);
      expect(fallbacks).toEqual([]);
    } finally {
      setSenderForTests(null);
    }
  });

  it('eventi creati nell’app: condivisi, ripetuti, con avviso e link .ics', async () => {
    const { localParts } = await import('../src/lib/eventTime.js');
    const { processEventAlerts, setEventSenderForTests } = await import('../src/services/appEvents.js');
    const family = (await call(admin, 'GET', '/api/family')).json().users as { id: string; displayName: string }[];
    const annaId = family.find((u) => u.displayName === 'Anna')!.id;
    const D = '2027-03-10';

    // Validazione.
    expect((await call(admin, 'POST', '/api/calendar/events', { title: '', startDate: D, startTime: '10:00' })).statusCode).toBe(400);
    expect((await call(admin, 'POST', '/api/calendar/events', { title: 'X', startDate: D })).json().error).toBe('Indica l’ora di inizio');
    expect((await call(admin, 'POST', '/api/calendar/events', { title: 'X', startDate: D, startTime: '10:00', endDate: '2027-03-09', endTime: '11:00' })).statusCode).toBe(400);
    expect((await call(admin, 'POST', '/api/calendar/events', { title: 'X', startDate: D, startTime: '10:00', alertMinutes: 7 })).statusCode).toBe(400);

    // Evento a orario condiviso con Anna.
    const created = await call(admin, 'POST', '/api/calendar/events', {
      title: 'Dentista', location: 'Studio Rossi', startDate: D, startTime: '15:30', endTime: '16:30', alertMinutes: 15, memberIds: [annaId, annaId],
    });
    expect(created.statusCode, created.body).toBe(201);
    const ev = created.json().event;
    expect(ev).toMatchObject({ title: 'Dentista', startDate: D, startTime: '15:30', endDate: D, endTime: '16:30', isOwner: true, members: [{ id: annaId, displayName: 'Anna' }] });
    const dayOf = async (cookie: string, date: string) => (await call(cookie, 'GET', `/api/daily-context/${date}`)).json().events as { eventId?: string; summary: string; owned?: boolean; calendar: string; location?: string }[];
    expect((await dayOf(admin, D)).find((e) => e.eventId === ev.id)).toMatchObject({ summary: 'Dentista', owned: true, calendar: 'Agenda', location: 'Studio Rossi' });
    expect((await dayOf(anna, D)).find((e) => e.eventId === ev.id)).toMatchObject({ owned: false, calendar: 'Agenda di Miky' });
    expect(await dayOf(admin, '2027-03-11')).toEqual([]);
    // Solo chi l'ha creato lo modifica; Anna può vederlo e toglierlo dalla sua agenda.
    expect((await call(anna, 'GET', `/api/calendar/events/${ev.id}`)).json().event.isOwner).toBe(false);
    expect((await call(anna, 'PUT', `/api/calendar/events/${ev.id}`, { title: 'Mio', startDate: D, startTime: '09:00' })).statusCode).toBe(404);
    expect((await call(anna, 'DELETE', `/api/calendar/events/${ev.id}`)).statusCode).toBe(404);
    expect((await call(anna, 'POST', `/api/calendar/events/${ev.id}/leave`)).statusCode).toBe(200);
    expect((await dayOf(anna, D)).some((e) => e.eventId === ev.id)).toBe(false);
    expect((await call(anna, 'GET', `/api/calendar/events/${ev.id}`)).statusCode).toBe(404);

    // Ripetuto ogni settimana fino a una data, tutto il giorno: nelle viste settimana/mese.
    const weekly = (await call(admin, 'PUT', `/api/calendar/events/${ev.id}`, {
      title: 'Corso', allDay: true, startDate: D, recurrence: 'weekly', until: '2027-03-24', memberIds: [annaId],
    })).json().event;
    expect(weekly).toMatchObject({ allDay: true, startTime: null, endDate: D, recurrence: 'weekly', until: '2027-03-24' });
    const ov = (await call(anna, 'GET', '/api/overview?from=2027-03-08&to=2027-04-04')).json();
    const withCorso = (ov.days as { date: string; events: { summary: string; eventId?: string }[] }[]).filter((d) => d.events.some((e) => e.summary === 'Corso')).map((d) => d.date);
    expect(withCorso).toEqual(['2027-03-10', '2027-03-17', '2027-03-24']);

    // Avviso: un evento fra 10 minuti con avviso 15 minuti prima parte subito, una volta sola, a tutti.
    const soon = localParts(new Date(Date.now() + 10 * 60_000));
    const later = localParts(new Date(Date.now() + 70 * 60_000));
    const alerted = (await call(admin, 'POST', '/api/calendar/events', {
      title: 'Partenza', startDate: soon.date, startTime: soon.time, endDate: later.date, endTime: later.time, alertMinutes: 15, memberIds: [annaId],
    })).json().event;
    const sent: { userId: string; title: string; body: string; url: string }[] = [];
    setEventSenderForTests(async (userId, p) => {
      sent.push({ userId, title: p.title, body: p.body, url: p.url });
      return 1;
    });
    try {
      await processEventAlerts(app.log);
      await processEventAlerts(app.log);
    } finally {
      setEventSenderForTests(null);
    }
    const mine = sent.filter((x) => x.title === '📅 Partenza');
    expect(mine).toHaveLength(2);
    expect(mine.map((x) => x.userId)).toContain(annaId);
    expect(mine[0]!.body).toMatch(/alle \d\d:\d\d$/);
    expect(mine[0]!.url).toBe(`/day/${soon.date}`);

    // Link .ics: pubblico con il codice, sparisce quando lo elimini; ogni nuovo link sostituisce il vecchio.
    expect((await call(admin, 'GET', '/api/calendar/ics-link')).json().link).toBeNull();
    const first = (await call(admin, 'POST', '/api/calendar/ics-link')).json().path as string;
    expect(first).toMatch(/^\/api\/calendar\/ics\/cal_[A-Za-z0-9_-]{32}\.ics$/);
    const ics = await app.inject({ method: 'GET', url: first });
    expect(ics.statusCode).toBe(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.body).toContain('SUMMARY:Corso');
    expect(ics.body).toContain('RRULE:FREQ=WEEKLY;UNTIL=20270324');
    expect(ics.body).toContain('SUMMARY:Partenza');
    // Anna vede nel suo .ics l'evento condiviso, con chi l'ha creato.
    const annaPath = (await call(anna, 'POST', '/api/calendar/ics-link')).json().path as string;
    expect((await app.inject({ method: 'GET', url: annaPath })).body).toContain('Evento di Miky');
    const second = (await call(admin, 'POST', '/api/calendar/ics-link')).json().path as string;
    expect((await app.inject({ method: 'GET', url: first })).statusCode).toBe(404);
    expect((await call(admin, 'GET', '/api/calendar/ics-link')).json().link).toMatchObject({ hint: second.slice(-8, -4) });
    await call(admin, 'DELETE', '/api/calendar/ics-link');
    expect((await app.inject({ method: 'GET', url: second })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/calendar/ics/indovino.ics' })).statusCode).toBe(404);

    // Eliminazione: sparisce anche per chi lo riceveva.
    expect((await call(admin, 'DELETE', `/api/calendar/events/${alerted.id}`)).statusCode).toBe(200);
    expect((await dayOf(anna, soon.date)).some((e) => e.eventId === alerted.id)).toBe(false);
  });

  it('sicurezza dell’account: dispositivi collegati, cambio e reset della password', async () => {
    // Un familiare nuovo, collegato da due dispositivi (indirizzi diversi: il login ha un limite per indirizzo).
    const invite = (await call(admin, 'POST', '/api/invites', { expiresInDays: 1 })).json().invite.token as string;
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'lucia', displayName: 'Lucia', password: 'password-lucia', inviteCode: invite } });
    const login = (password: string, ip: string, ua: string) =>
      app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'lucia', password }, remoteAddress: ip, headers: { 'user-agent': ua } });
    const phone = cookieOf(await login('password-lucia', '10.9.0.1', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Safari/604.1'));
    const laptop = cookieOf(await login('password-lucia', '10.9.0.2', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36'));

    // Elenco dei dispositivi: "questo" segnato, solo i propri.
    type S = { id: string; userAgent: string; current: boolean };
    const sessionsOf = async (cookie: string) => (await call(cookie, 'GET', '/api/account/sessions')).json().sessions as S[];
    const mine = await sessionsOf(phone);
    expect(mine.filter((x) => x.current)).toHaveLength(1);
    expect(mine.find((x) => x.current)!.userAgent).toContain('iPhone');
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect((await sessionsOf(anna)).some((x) => x.userAgent.includes('iPhone OS 18_2'))).toBe(false);
    // Disconnessione a distanza del portatile (non di un dispositivo altrui, non di questo).
    const laptopId = mine.find((x) => x.userAgent.includes('Macintosh'))!.id;
    expect((await call(anna, 'DELETE', `/api/account/sessions/${laptopId}`)).statusCode).toBe(404);
    expect((await call(phone, 'DELETE', `/api/account/sessions/${mine.find((x) => x.current)!.id}`)).statusCode).toBe(409);
    expect((await call(phone, 'DELETE', `/api/account/sessions/${laptopId}`)).statusCode).toBe(200);
    expect((await call(laptop, 'GET', '/api/auth/me')).statusCode).toBe(401);

    // Cambio password: serve quella attuale; gli altri dispositivi escono, questo resta.
    expect((await call(phone, 'POST', '/api/account/password', { current: 'sbagliata', next: 'nuova-password-1' })).statusCode).toBe(400);
    expect((await call(phone, 'POST', '/api/account/password', { current: 'password-lucia', next: 'corta' })).statusCode).toBe(400);
    expect((await call(phone, 'POST', '/api/account/password', { current: 'password-lucia', next: 'password-lucia' })).statusCode).toBe(400);
    const tablet = cookieOf(await login('password-lucia', '10.9.0.3', 'Mozilla/5.0 (iPad)'));
    const changed = await call(phone, 'POST', '/api/account/password', { current: 'password-lucia', next: 'nuova-password-1' });
    expect(changed.json()).toMatchObject({ ok: true, ended: 2 }); // il tablet e la sessione aperta dalla registrazione
    expect((await call(tablet, 'GET', '/api/auth/me')).statusCode).toBe(401);
    expect((await call(phone, 'GET', '/api/auth/me')).statusCode).toBe(200);

    // Amministratore: elenco dei familiari, reset con password provvisoria (tutti i dispositivi escono).
    const list = (await call(admin, 'GET', '/api/admin/users')).json().users as { id: string; username: string; sessions: number }[];
    const lucia = list.find((u) => u.username === 'lucia')!;
    expect(lucia.sessions).toBe(1);
    expect((await call(anna, 'GET', '/api/admin/users')).statusCode).toBe(403);
    expect((await call(anna, 'POST', `/api/admin/users/${lucia.id}/reset-password`)).statusCode).toBe(403);
    const me = (await call(admin, 'GET', '/api/auth/me')).json().user as { id: string };
    expect((await call(admin, 'POST', `/api/admin/users/${me.id}/reset-password`)).statusCode).toBe(409);
    const reset = (await call(admin, 'POST', `/api/admin/users/${lucia.id}/reset-password`)).json();
    expect(reset.temporaryPassword).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(reset.ended).toBe(1);
    expect((await call(phone, 'GET', '/api/auth/me')).statusCode).toBe(401);

    // Con la provvisoria si entra, ma si può solo cambiarla.
    const temp = await login(reset.temporaryPassword, '10.9.0.4', 'Mozilla/5.0 (iPhone)');
    expect(temp.json().user.mustChangePassword).toBe(true);
    const tc = cookieOf(temp);
    expect((await call(tc, 'GET', '/api/auth/me')).json().user.mustChangePassword).toBe(true);
    const blocked = await call(tc, 'GET', `/api/pages/${DATE}`);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().code).toBe('password_change_required');
    expect((await call(tc, 'POST', '/api/account/password', { current: reset.temporaryPassword, next: 'password-scelta-da-me' })).statusCode).toBe(200);
    expect((await call(tc, 'GET', `/api/pages/${DATE}`)).statusCode).toBe(200);
    expect((await call(tc, 'GET', '/api/auth/me')).json().user.mustChangePassword).toBe(false);

    // Scollega tutti i dispositivi di un familiare.
    expect((await call(admin, 'DELETE', `/api/admin/users/${lucia.id}/sessions`)).json()).toEqual({ ended: 1 });
    expect((await call(tc, 'GET', '/api/auth/me')).statusCode).toBe(401);
  });

  it('logout: la sessione non vale più', async () => {
    expect((await call(anna, 'POST', '/api/auth/logout')).statusCode).toBeLessThan(300);
    expect((await call(anna, 'GET', '/api/auth/me')).statusCode).toBe(401);
  });
});
