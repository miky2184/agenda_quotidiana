import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupStatus, dirStats, findOrphanPhotos, removeUploads } from '../src/services/admin.js';
import { APP_TZ, zonedToUtc } from '../src/lib/tz.js';

let root = '';
const write = async (rel: string, bytes: number, ageMs = 0) => {
  const p = path.join(root, ...rel.split('/'));
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, Buffer.alloc(bytes));
  if (ageMs) {
    const t = new Date(Date.now() - ageMs);
    await fs.utimes(p, t, t);
  }
};
const HOUR = 3600_000;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'agenda-admin-'));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('dirStats', () => {
  it('conta file e byte per cartella di primo livello', async () => {
    await write('photos/u1/a.jpg', 100);
    await write('photos/u2/b.jpg', 50);
    await write('.tesseract/ita.traineddata', 10);
    await write('note.txt', 5);
    const s = await dirStats(root);
    expect(s.total).toEqual({ files: 4, bytes: 165 });
    expect(s.parts).toEqual({ photos: { files: 2, bytes: 150 }, '.tesseract': { files: 1, bytes: 10 }, '(altro)': { files: 1, bytes: 5 } });
  });

  it('cartella inesistente: zero', async () => {
    expect(await dirStats(path.join(root, 'manca'))).toEqual({ total: { files: 0, bytes: 0 }, parts: {} });
  });
});

describe('foto orfane', () => {
  it('trova solo i file non citati e abbastanza vecchi', async () => {
    await write('photos/u1/citata.jpg', 10, 2 * HOUR);
    await write('photos/u1/orfana.jpg', 20, 2 * HOUR);
    await write('photos/u1/recente.jpg', 30); // caricamento forse in corso
    await write('photos/leftover.jpg', 40, 2 * HOUR); // fuori da photos/<utente>/
    const found = await findOrphanPhotos(root, new Set(['photos/u1/citata.jpg']));
    expect(found).toEqual([{ rel: 'photos/u1/orfana.jpg', bytes: 20 }]);
    expect((await findOrphanPhotos(root, new Set(), 0)).map((f) => f.rel).sort()).toEqual([
      'photos/u1/citata.jpg',
      'photos/u1/orfana.jpg',
      'photos/u1/recente.jpg',
    ]);
  });

  it('età minima zero: anche un file con orario di poco nel futuro (stesso millisecondo)', async () => {
    await write('photos/u1/appena.jpg', 5);
    const { mtimeMs } = await fs.stat(path.join(root, 'photos', 'u1', 'appena.jpg'));
    expect(await findOrphanPhotos(root, new Set(), 0, Math.floor(mtimeMs) - 1)).toEqual([{ rel: 'photos/u1/appena.jpg', bytes: 5 }]);
    expect(await findOrphanPhotos(root, new Set(), 1000, Math.floor(mtimeMs) - 1)).toEqual([]);
  });

  it('senza cartella photos: nessuna', async () => {
    expect(await findOrphanPhotos(root, new Set())).toEqual([]);
  });

  it('la rimozione non esce mai da photos/<utente>/', async () => {
    await write('photos/u1/orfana.jpg', 20);
    await write('segreto.txt', 1);
    const res = await removeUploads(root, [
      { rel: 'photos/u1/orfana.jpg', bytes: 20 },
      { rel: '../segreto.txt', bytes: 1 },
      { rel: 'photos/../segreto.txt', bytes: 1 },
      { rel: 'photos/u1/gia-sparita.jpg', bytes: 5 },
    ]);
    expect(res).toEqual({ removed: 1, bytes: 20 });
    await expect(fs.stat(path.join(root, 'segreto.txt'))).resolves.toBeTruthy();
    await expect(fs.stat(path.join(root, 'photos/u1/orfana.jpg'))).rejects.toThrow();
  });
});

describe('stato dei backup', () => {
  const at = (name: string) => {
    const [d, t] = name.split('_') as [string, string];
    const [year, month, day] = d.split('-').map(Number) as [number, number, number];
    return zonedToUtc({ year, month, day, hour: +t.slice(0, 2), minute: +t.slice(2), second: 0 }, APP_TZ);
  };
  const backup = async (name: string, opts: { dump?: boolean; sums?: boolean; uploads?: number } = {}) => {
    if (opts.dump !== false) await write(`${name}/db.dump`, 1234);
    else await fs.mkdir(path.join(root, name), { recursive: true });
    if (opts.sums !== false) await write(`${name}/SHA256SUMS`, 64);
    for (let i = 0; i < (opts.uploads ?? 0); i++) await write(`${name}/uploads/photos/u1/${i}.jpg`, 1);
  };

  it('non configurato o cartella mancante', async () => {
    expect(await backupStatus('')).toEqual({ configured: false });
    const missing = await backupStatus(path.join(root, 'manca'));
    expect(missing).toMatchObject({ configured: true, readable: false, error: 'Cartella dei backup non trovata' });
  });

  it('nessun backup', async () => {
    await write('ULTIMO_BACKUP', 10);
    await fs.mkdir(path.join(root, 'altra-cartella'));
    expect(await backupStatus(root)).toMatchObject({ readable: true, status: 'none', count: 0, latest: null });
  });

  it('ultimo backup recente, con lo storico dal più nuovo', async () => {
    await backup('2026-12-23_0315');
    await backup('2026-12-24_0315', { sums: false });
    await backup('2026-12-25_0315', { uploads: 3 });
    const now = new Date(at('2026-12-25_0315').getTime() + 6 * HOUR);
    const s = await backupStatus(root, now);
    if (!s.configured || !s.readable) throw new Error('atteso leggibile');
    expect(s.status).toBe('ok');
    expect(s.ageHours).toBe(6);
    expect(s.count).toBe(3);
    expect(s.latest).toEqual({ name: '2026-12-25_0315', at: at('2026-12-25_0315').toISOString(), dumpBytes: 1234, verified: true, uploadFiles: 3 });
    expect(s.recent.map((b) => [b.name, b.verified])).toEqual([
      ['2026-12-24_0315', false],
      ['2026-12-23_0315', true],
    ]);
  });

  it('vecchio dopo 30 ore, molto vecchio dopo 3 giorni o senza dump', async () => {
    await backup('2026-12-20_0315');
    const base = at('2026-12-20_0315').getTime();
    expect(await backupStatus(root, new Date(base + 31 * HOUR))).toMatchObject({ status: 'stale' });
    expect(await backupStatus(root, new Date(base + 73 * HOUR))).toMatchObject({ status: 'old' });
    await backup('2026-12-21_0315', { dump: false });
    expect(await backupStatus(root, new Date(base + 25 * HOUR))).toMatchObject({ status: 'old', latest: { dumpBytes: null } });
  });
});
