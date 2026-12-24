import Dexie, { type EntityTable } from 'dexie';
import type { JSONContent } from '@tiptap/react';
import type { Task } from './types';

/** Copia locale di una pagina (ultima versione nota dal server, o scritta qui e già sincronizzata). */
export interface CachedPage {
  date: string;
  contentJson: JSONContent;
  updatedAt: string | null;
  tasks: Task[];
}

/** Coda di sincronizzazione: modifiche scritte su questo dispositivo e non ancora confermate dal server. */
export interface OutboxEntry {
  date: string;
  json: JSONContent;
  ts: number;
}

/** Cache generica delle letture (contesto del giorno, libreria, dossier…) per l'uso offline. */
export interface CacheEntry {
  key: string;
  data: unknown;
  at: number;
}

class AgendaDB extends Dexie {
  pages!: EntityTable<CachedPage, 'date'>;
  outbox!: EntityTable<OutboxEntry, 'date'>;
  cache!: EntityTable<CacheEntry, 'key'>;

  constructor(userId: string) {
    super(dbName(userId));
    this.version(1).stores({ pages: '&date', outbox: '&date', cache: '&key' });
  }
}

const dbName = (userId: string) => `agenda_db_${userId}`;

let current: { userId: string; db: AgendaDB } | null = null;

/** Apre il DB locale dell'utente (namespaced: `agenda_db_<user_id>`); chiude quello di un altro utente. */
export function openLocal(userId: string): AgendaDB {
  if (current?.userId === userId) return current.db;
  current?.db.close();
  current = { userId, db: new AgendaDB(userId) };
  void migrateLegacyDrafts(userId, current.db);
  return current.db;
}

export function localDb(): AgendaDB | null {
  return current?.db ?? null;
}

/** Logout: nessun contenuto dell'utente resta sul dispositivo. */
export async function destroyLocal(userId: string): Promise<void> {
  if (current?.userId === userId) {
    current.db.close();
    current = null;
  }
  await Dexie.delete(dbName(userId)).catch(() => {});
  clearLegacyDrafts(userId);
}

// ---- Migrazione delle bozze localStorage della Fase 2 nella coda Dexie ----
const legacyPrefix = (userId: string) => `agenda:${userId}:draft:`;

function legacyKeys(userId: string): string[] {
  const p = legacyPrefix(userId);
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(p)) out.push(k);
    }
  } catch {
    /* storage non disponibile */
  }
  return out;
}

async function migrateLegacyDrafts(userId: string, db: AgendaDB): Promise<void> {
  const p = legacyPrefix(userId);
  for (const k of legacyKeys(userId)) {
    try {
      const d = JSON.parse(localStorage.getItem(k)!) as { json: JSONContent; ts: number };
      const date = k.slice(p.length);
      const existing = await db.outbox.get(date);
      if (!existing || existing.ts < d.ts) await db.outbox.put({ date, json: d.json, ts: d.ts });
      localStorage.removeItem(k);
    } catch {
      /* bozza illeggibile: ignorata */
    }
  }
}

function clearLegacyDrafts(userId: string): void {
  legacyKeys(userId).forEach((k) => localStorage.removeItem(k));
}
