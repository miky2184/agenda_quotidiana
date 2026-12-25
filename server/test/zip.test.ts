import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ZipWriter } from '../src/lib/zip.js';
import { readZip } from './helpers.js';

async function build(files: [string, Buffer | string, boolean?][]): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const zip = new ZipWriter((c) => void chunks.push(c));
  for (const [name, data, compress] of files) await zip.addFile(name, data, { compress });
  await zip.finish();
  return Buffer.concat(chunks);
}

const hasUnzip = (() => {
  try {
    execFileSync('unzip', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('ZipWriter', () => {
  it('scrive file compressi e non, con nomi UTF-8, leggibili e con CRC corretto', async () => {
    const big = 'riga ripetuta\n'.repeat(5000);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
    const buf = await build([
      ['pagine/2026/2026-12-25.md', '# Natale\n\nPranzo dalla zia 🎄'],
      ['testo-lungo.txt', big],
      ['foto/2026-12-25/x.jpg', jpeg, false],
      ['àccénti è perché.txt', 'ok'],
      ['vuoto.txt', ''],
    ]);
    const files = readZip(buf);
    expect([...files.keys()]).toEqual(['pagine/2026/2026-12-25.md', 'testo-lungo.txt', 'foto/2026-12-25/x.jpg', 'àccénti è perché.txt', 'vuoto.txt']);
    expect(files.get('pagine/2026/2026-12-25.md')!.toString()).toContain('🎄');
    expect(files.get('testo-lungo.txt')!.toString()).toBe(big);
    expect(files.get('foto/2026-12-25/x.jpg')).toEqual(jpeg);
    // Il testo ripetuto si comprime davvero.
    expect(buf.length).toBeLessThan(big.length / 10);
  });

  it('rifiuta nomi pericolosi o duplicati', async () => {
    const zip = new ZipWriter(() => {});
    await expect(zip.addFile('../fuori.txt', 'x')).rejects.toThrow();
    await expect(zip.addFile('a/../../b', 'x')).rejects.toThrow();
    await zip.addFile('a.txt', 'x');
    await expect(zip.addFile('a.txt', 'y')).rejects.toThrow(/duplicato/);
  });

  it('passa a ZIP64 oltre i 65 535 file', async () => {
    const files: [string, string][] = Array.from({ length: 65_540 }, (_, i) => [`f/${i}.txt`, '']);
    const buf = await build(files);
    const read = readZip(buf);
    expect(read.size).toBe(65_540);
    expect(read.has('f/65539.txt')).toBe(true);
  });

  it.skipIf(!hasUnzip)('è valido per unzip', async () => {
    const buf = await build([['a/b.txt', 'ciao'], ['c.bin', Buffer.alloc(1000, 7), false]]);
    const file = path.join(os.tmpdir(), `agenda-zip-${process.pid}.zip`);
    fs.writeFileSync(file, buf);
    try {
      expect(execFileSync('unzip', ['-t', file]).toString()).toMatch(/No errors detected/);
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
});
