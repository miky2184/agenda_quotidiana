import type { JSONContent } from '@tiptap/react';
import { localDb, type OutboxEntry } from './local';

/**
 * Coda di sincronizzazione delle pagine (IndexedDB via Dexie, per utente):
 * ogni battuta è subito al sicuro sul dispositivo, anche offline o se la scheda si chiude.
 */
export type Draft = OutboxEntry;

export const drafts = {
  async get(date: string): Promise<Draft | null> {
    return (await localDb()?.outbox.get(date).catch(() => undefined)) ?? null;
  },
  /** Scrive la bozza e restituisce il timestamp usato (per la rimozione condizionata). */
  set(date: string, json: JSONContent): Draft {
    const d = { date, json, ts: Date.now() };
    void localDb()?.outbox.put(d).catch(() => {});
    return d;
  },
  /** Rimuove la bozza solo se non è stata sovrascritta nel frattempo. */
  async clear(date: string, ifTs?: number): Promise<void> {
    const db = localDb();
    if (!db) return;
    await db
      .transaction('rw', db.outbox, async () => {
        const d = await db.outbox.get(date);
        if (d && (ifTs === undefined || d.ts === ifTs)) await db.outbox.delete(date);
      })
      .catch(() => {});
  },
  async pending(): Promise<Draft[]> {
    return (await localDb()?.outbox.toArray().catch(() => [])) ?? [];
  },
  async count(): Promise<number> {
    return (await localDb()?.outbox.count().catch(() => 0)) ?? 0;
  },
};
