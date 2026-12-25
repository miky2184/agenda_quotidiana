import { useSyncExternalStore } from 'react';

/**
 * Tag personalizzabili dell'utente (Impostazioni), in minuscolo e senza "#":
 *  - todo    → la riga diventa un'attività (default #todo);
 *  - noprint → la riga non si stampa (default #noprint);
 *  - private → la riga non si stampa e non viene mai letta dall'AI (default #privato).
 * Stesse regole in server/src/lib/userTags.ts — tenerle allineate.
 */
export interface TagPrefs {
  todo: string[];
  noprint: string[];
  private: string[];
}

export const DEFAULT_TAGS: TagPrefs = { todo: ['todo'], noprint: ['noprint'], private: ['privato'] };
export const TAG_NAME_RE = /^[\p{L}\p{N}_][\p{L}\p{N}_-]{0,39}$/u;

export function normalizeTagName(raw: string): string {
  return raw.trim().replace(/^#+/, '').normalize('NFC').toLocaleLowerCase('it-IT');
}

let prefs: TagPrefs = DEFAULT_TAGS;
const listeners = new Set<() => void>();

export const tagPrefs = {
  get: () => prefs,
  set(next: Partial<TagPrefs> | null | undefined) {
    const merged: TagPrefs = {
      todo: next?.todo ?? DEFAULT_TAGS.todo,
      noprint: next?.noprint ?? DEFAULT_TAGS.noprint,
      private: next?.private ?? DEFAULT_TAGS.private,
    };
    if (JSON.stringify(merged) === JSON.stringify(prefs)) return;
    prefs = merged;
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useTagPrefs(): TagPrefs {
  return useSyncExternalStore(tagPrefs.subscribe, tagPrefs.get, tagPrefs.get);
}

const cache = new Map<string, RegExp | null>();

/**
 * `#tag` di una lista, a inizio riga o dopo uno spazio/parentesi/virgolette, non seguito da lettere, cifre, _ o -
 * (stessi confini di TAG_RE e di userTags.ts sul server).
 * Gruppi: 1 = spazio iniziale, 2 = il tag con "#".
 */
export function tagRegex(tags: readonly string[], global = false): RegExp | null {
  const k = `${global ? 'g' : ''}|${tags.join('|')}`;
  if (cache.has(k)) return cache.get(k)!;
  const safe = tags.filter((t) => TAG_NAME_RE.test(t));
  const re = safe.length ? new RegExp(`(^|[\\s([{"'«“])(#(?:${safe.join('|')}))(?![\\p{L}\\p{N}_-])`, global ? 'giu' : 'iu') : null;
  if (cache.size > 200) cache.clear();
  cache.set(k, re);
  return re;
}

export const hasTag = (text: string | null | undefined, tags: readonly string[]): boolean => {
  const re = tagRegex(tags);
  return !!text && !!re && re.test(text);
};

/** Tag che escludono dalla stampa: "non stampare" + "privati". */
export const hiddenTags = (p: TagPrefs = prefs): string[] => [...p.noprint, ...p.private];

/** Primo tag di una lista per i testi d'aiuto ("Scrivi #todo…"). */
export const firstTag = (tags: readonly string[], fallback: string) => `#${tags[0] ?? fallback}`;
