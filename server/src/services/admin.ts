import fsp from 'node:fs/promises';
import path from 'node:path';
import { APP_TZ, zonedToUtc } from '../lib/tz.js';

/**
 * Funzioni della dashboard di amministrazione che lavorano sui file (upload, backup):
 * separate dalle rotte per poterle provare su cartelle temporanee.
 */

export interface DirStats {
  files: number;
  bytes: number;
}

/** File e byte sotto una cartella, per sottocartella di primo livello (es. photos, .tesseract). */
export async function dirStats(root: string): Promise<{ total: DirStats; parts: Record<string, DirStats> }> {
  const total: DirStats = { files: 0, bytes: 0 };
  const parts: Record<string, DirStats> = {};
  const walk = async (dir: string, part: string): Promise<void> => {
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      const key = part || (e.isDirectory() ? e.name : '(altro)');
      if (e.isDirectory()) await walk(p, key);
      else if (e.isFile()) {
        const st = await fsp.stat(p).catch(() => null);
        if (!st) continue;
        total.files++;
        total.bytes += st.size;
        const slot = (parts[key] ??= { files: 0, bytes: 0 });
        slot.files++;
        slot.bytes += st.size;
      }
    }
  };
  await walk(root, '');
  return { total, parts };
}

export interface OrphanFile {
  rel: string;
  bytes: number;
}

/**
 * File di foto (`photos/<utente>/…`) che nessuna riga di `daily_attachments` cita più:
 * resti di caricamenti interrotti o di cancellazioni non completate. Quelli modificati da meno di
 * `minAgeMs` restano fuori: potrebbero appartenere a un caricamento ancora in corso.
 */
export async function findOrphanPhotos(uploadsDir: string, referenced: Set<string>, minAgeMs = 3600_000, now = Date.now()): Promise<OrphanFile[]> {
  const out: OrphanFile[] = [];
  const photos = path.join(uploadsDir, 'photos');
  let users: import('node:fs').Dirent[];
  try {
    users = await fsp.readdir(photos, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const u of users) {
    if (!u.isDirectory()) continue;
    const dir = path.join(photos, u.name);
    for (const f of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!f.isFile()) continue;
      const rel = path.posix.join('photos', u.name, f.name);
      if (referenced.has(rel)) continue;
      const st = await fsp.stat(path.join(dir, f.name)).catch(() => null);
      // mtimeMs ha i decimali, Date.now() no: un file scritto in questo stesso millisecondo
      // risulterebbe "nel futuro" di una frazione. Un'età negativa conta come zero.
      if (!st || Math.max(0, now - st.mtimeMs) < minAgeMs) continue;
      out.push({ rel, bytes: st.size });
    }
  }
  return out;
}

export async function removeUploads(uploadsDir: string, files: OrphanFile[]): Promise<{ removed: number; bytes: number }> {
  let removed = 0;
  let bytes = 0;
  for (const f of files) {
    // Solo percorsi dentro photos/: mai fuori dalla cartella degli upload.
    const parts = f.rel.split('/');
    if (parts.length !== 3 || parts[0] !== 'photos' || parts.some((x) => !x || x === '.' || x === '..')) continue;
    try {
      await fsp.rm(path.join(uploadsDir, ...parts));
      removed++;
      bytes += f.bytes;
    } catch {
      /* già sparito */
    }
  }
  return { removed, bytes };
}

const BACKUP_NAME = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})$/;

export interface BackupInfo {
  name: string;
  /** Istante del backup (dal nome AAAA-MM-GG_HHMM, ora locale del NUC). */
  at: string;
  dumpBytes: number | null;
  verified: boolean;
  uploadFiles: number | null;
}

export type BackupState =
  | { configured: false }
  | { configured: true; readable: false; error: string }
  | {
      configured: true;
      readable: true;
      status: 'ok' | 'stale' | 'old' | 'none';
      ageHours: number | null;
      latest: BackupInfo | null;
      count: number;
      recent: BackupInfo[];
    };

/** Il nome è l'ora locale del NUC (stesso fuso dell'agenda): il container può essere in UTC. */
function nameToDate(name: string, tz = APP_TZ): Date | null {
  const m = BACKUP_NAME.exec(name);
  if (!m) return null;
  const d = zonedToUtc({ year: +m[1]!, month: +m[2]!, day: +m[3]!, hour: +m[4]!, minute: +m[5]!, second: 0 }, tz);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function countFiles(dir: string, limit = 200_000): Promise<number | null> {
  let n = 0;
  const walk = async (d: string): Promise<void> => {
    for (const e of await fsp.readdir(d, { withFileTypes: true })) {
      if (n >= limit) return;
      if (e.isDirectory()) await walk(path.join(d, e.name));
      else if (e.isFile()) n++;
    }
  };
  try {
    await walk(dir);
    return n;
  } catch {
    return null;
  }
}

/**
 * Stato dei backup notturni (deploy/backup.sh) letto dalla cartella montata in sola lettura:
 * `ok` entro 30 ore, `stale` entro 3 giorni, `old` oltre, `none` se non ce n'è nessuno.
 */
export async function backupStatus(dir: string | undefined, now = new Date()): Promise<BackupState> {
  if (!dir) return { configured: false };
  let names: string[];
  try {
    names = (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && BACKUP_NAME.test(e.name)).map((e) => e.name).sort();
  } catch (e) {
    return { configured: true, readable: false, error: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'Cartella dei backup non trovata' : (e as Error).message };
  }
  const info = async (name: string, withUploads: boolean): Promise<BackupInfo> => {
    const base = path.join(dir, name);
    const dump = await fsp.stat(path.join(base, 'db.dump')).catch(() => null);
    const sums = await fsp.stat(path.join(base, 'SHA256SUMS')).catch(() => null);
    return {
      name,
      at: nameToDate(name)!.toISOString(),
      dumpBytes: dump?.size ?? null,
      verified: !!sums,
      uploadFiles: withUploads ? await countFiles(path.join(base, 'uploads')) : null,
    };
  };
  const latestName = names.at(-1);
  if (!latestName) return { configured: true, readable: true, status: 'none', ageHours: null, latest: null, count: 0, recent: [] };
  const latest = await info(latestName, true);
  const recent = await Promise.all(names.slice(-8, -1).reverse().map((n) => info(n, false)));
  const ageHours = (now.getTime() - nameToDate(latestName)!.getTime()) / 3600_000;
  const status = latest.dumpBytes === null ? 'old' : ageHours <= 30 ? 'ok' : ageHours <= 72 ? 'stale' : 'old';
  return { configured: true, readable: true, status, ageHours: Math.max(0, Math.round(ageHours * 10) / 10), latest, count: names.length, recent };
}
