import { crc32, deflateRawSync } from 'node:zlib';

/**
 * Scrittore ZIP minimale e senza dipendenze, in streaming: ogni file viene scritto appena aggiunto
 * (un file alla volta in memoria), l'indice centrale alla fine.
 * Nomi in UTF-8; ZIP64 automatico quando l'archivio supera i 4 GB o i 65 535 file
 * (anni di foto di famiglia ci possono arrivare). Il singolo file resta sotto i 4 GB.
 */

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;

interface Entry {
  name: Buffer;
  crc: number;
  method: number;
  compSize: number;
  size: number;
  offset: number;
  time: number;
  date: number;
}

export interface ZipFileOptions {
  /** Comprimere (deflate)? Per JPEG e altri formati già compressi conviene di no. Default true. */
  compress?: boolean;
  mtime?: Date;
}

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export class ZipWriter {
  private entries: Entry[] = [];
  private offset = 0;
  private names = new Set<string>();
  private finished = false;

  /** `write` riceve i pezzi dell'archivio, in ordine; può attendere (contropressione dello stream). */
  constructor(private readonly write: (chunk: Buffer) => void | Promise<void>) {}

  private async emit(buf: Buffer): Promise<void> {
    await this.write(buf);
    this.offset += buf.length;
  }

  async addFile(name: string, data: Buffer | string, opts: ZipFileOptions = {}): Promise<void> {
    if (this.finished) throw new Error('Archivio già chiuso');
    const clean = name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.split('/').some((p) => p === '..')) throw new Error(`Nome non valido: ${name}`);
    if (this.names.has(clean)) throw new Error(`File duplicato nell'archivio: ${clean}`);
    this.names.add(clean);

    const raw = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    if (raw.length >= MAX32) throw new Error(`File troppo grande per l'archivio: ${clean}`);
    const deflated = opts.compress === false ? null : deflateRawSync(raw);
    // Si comprime solo se conviene davvero.
    const useDeflate = deflated !== null && deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const nameBuf = Buffer.from(clean, 'utf8');
    const { time, date } = dosDateTime(opts.mtime ?? new Date());
    const entry: Entry = {
      name: nameBuf,
      crc: crc32(raw),
      method: useDeflate ? 8 : 0,
      compSize: body.length,
      size: raw.length,
      offset: this.offset,
      time,
      date,
    };

    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(entry.offset >= MAX32 ? 45 : 20, 4); // versione necessaria
    h.writeUInt16LE(0x0800, 6); // bit 11: nome in UTF-8
    h.writeUInt16LE(entry.method, 8);
    h.writeUInt16LE(time, 10);
    h.writeUInt16LE(date, 12);
    h.writeUInt32LE(entry.crc, 14);
    h.writeUInt32LE(entry.compSize, 18);
    h.writeUInt32LE(entry.size, 22);
    h.writeUInt16LE(nameBuf.length, 26);
    h.writeUInt16LE(0, 28);
    await this.emit(h);
    await this.emit(nameBuf);
    await this.emit(body);
    this.entries.push(entry);
  }

  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    const cdStart = this.offset;
    for (const e of this.entries) {
      const zip64 = e.offset >= MAX32;
      const extra = zip64 ? Buffer.alloc(12) : Buffer.alloc(0);
      if (zip64) {
        extra.writeUInt16LE(0x0001, 0);
        extra.writeUInt16LE(8, 2);
        extra.writeBigUInt64LE(BigInt(e.offset), 4);
      }
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE((3 << 8) | 45, 4); // creato su Unix, specifica 4.5
      c.writeUInt16LE(zip64 ? 45 : 20, 6);
      c.writeUInt16LE(0x0800, 8);
      c.writeUInt16LE(e.method, 10);
      c.writeUInt16LE(e.time, 12);
      c.writeUInt16LE(e.date, 14);
      c.writeUInt32LE(e.crc, 16);
      c.writeUInt32LE(e.compSize, 20);
      c.writeUInt32LE(e.size, 24);
      c.writeUInt16LE(e.name.length, 28);
      c.writeUInt16LE(extra.length, 30);
      c.writeUInt16LE(0, 32); // commento
      c.writeUInt16LE(0, 34); // disco
      c.writeUInt16LE(0, 36); // attributi interni
      c.writeUInt32LE((0o100644 << 16) >>> 0, 38); // file normale, rw-r--r--
      c.writeUInt32LE(zip64 ? MAX32 : e.offset, 42);
      await this.emit(c);
      await this.emit(e.name);
      if (extra.length) await this.emit(extra);
    }
    const cdSize = this.offset - cdStart;
    const count = this.entries.length;

    if (count >= MAX16 || cdStart >= MAX32 || cdSize >= MAX32) {
      const zip64End = this.offset;
      const r = Buffer.alloc(56);
      r.writeUInt32LE(0x06064b50, 0);
      r.writeBigUInt64LE(44n, 4);
      r.writeUInt16LE((3 << 8) | 45, 12);
      r.writeUInt16LE(45, 14);
      r.writeUInt32LE(0, 16);
      r.writeUInt32LE(0, 20);
      r.writeBigUInt64LE(BigInt(count), 24);
      r.writeBigUInt64LE(BigInt(count), 32);
      r.writeBigUInt64LE(BigInt(cdSize), 40);
      r.writeBigUInt64LE(BigInt(cdStart), 48);
      await this.emit(r);
      const loc = Buffer.alloc(20);
      loc.writeUInt32LE(0x07064b50, 0);
      loc.writeUInt32LE(0, 4);
      loc.writeBigUInt64LE(BigInt(zip64End), 8);
      loc.writeUInt32LE(1, 16);
      await this.emit(loc);
    }

    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(Math.min(count, MAX16), 8);
    end.writeUInt16LE(Math.min(count, MAX16), 10);
    end.writeUInt32LE(Math.min(cdSize, MAX32), 12);
    end.writeUInt32LE(Math.min(cdStart, MAX32), 16);
    end.writeUInt16LE(0, 20);
    await this.emit(end);
  }
}
