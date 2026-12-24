import type { JSONContent } from '@tiptap/react';

/**
 * Bozze locali per utente (localStorage): ogni battuta è subito al sicuro sul dispositivo,
 * anche offline o se la scheda si chiude. Ponte verso il layer Dexie/IndexedDB della Fase 5.
 */
export interface Draft {
  json: JSONContent;
  ts: number;
}

const prefix = (userId: string) => `agenda:${userId}:draft:`;

export const drafts = {
  get(userId: string, date: string): Draft | null {
    try {
      const raw = localStorage.getItem(prefix(userId) + date);
      return raw ? (JSON.parse(raw) as Draft) : null;
    } catch {
      return null;
    }
  },
  set(userId: string, date: string, json: JSONContent): void {
    try {
      localStorage.setItem(prefix(userId) + date, JSON.stringify({ json, ts: Date.now() } satisfies Draft));
    } catch {
      /* quota piena: resta il salvataggio remoto */
    }
  },
  /** Rimuove la bozza solo se non è stata sovrascritta nel frattempo. */
  clear(userId: string, date: string, ifTs?: number): void {
    const d = drafts.get(userId, date);
    if (d && (ifTs === undefined || d.ts === ifTs)) localStorage.removeItem(prefix(userId) + date);
  },
  pendingDates(userId: string): string[] {
    const p = prefix(userId);
    const out: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(p)) out.push(k.slice(p.length));
    }
    return out;
  },
  clearAll(userId: string): void {
    drafts.pendingDates(userId).forEach((d) => localStorage.removeItem(prefix(userId) + d));
  },
};
