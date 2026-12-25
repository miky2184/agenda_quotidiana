import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { userSettings } from '../db/schema.js';

/**
 * Tag personalizzabili per utente (Impostazioni), sempre in minuscolo e senza "#":
 *  - todo    → la riga diventa un'attività;
 *  - noprint → la riga non si stampa;
 *  - private → la riga non si stampa e non viene mai letta dall'AI.
 * Riconoscimento case-insensitive, come per #todo / #noprint / #privato del PRD.
 * Stesse regole in client/src/lib/tagPrefs.ts — tenerle allineate.
 */
export interface TagPrefs {
  todo: string[];
  noprint: string[];
  private: string[];
}

export const DEFAULT_TAGS: TagPrefs = { todo: ['todo'], noprint: ['noprint'], private: ['privato'] };

/** Nome di tag ammesso (stessa grammatica di TAG_RE in extract.ts), senza "#". */
export const TAG_NAME_RE = /^[\p{L}\p{N}_][\p{L}\p{N}_-]{0,39}$/u;

export function normalizeTagName(raw: string): string {
  return raw.trim().replace(/^#+/, '').normalize('NFC').toLocaleLowerCase('it-IT');
}

const cache = new Map<string, RegExp | null>();

/** `#tag` di una delle liste, a inizio riga o dopo uno spazio, non seguito da altre lettere/cifre. */
export function tagRegex(tags: readonly string[], global = false): RegExp | null {
  const k = `${global ? 'g' : ''}|${tags.join('|')}`;
  if (cache.has(k)) return cache.get(k)!;
  // I nomi validi contengono solo lettere, cifre, "_" e "-": nessun carattere speciale da escapare
  // tranne "-", innocuo fuori dalle classi.
  const safe = tags.filter((t) => TAG_NAME_RE.test(t));
  // Stessi confini di TAG_RE (extract.ts): prima spazio o ([{"'«“, dopo niente lettere/cifre/_/-
  // (così #spesa-casa è un altro tag, e (#todo) vale come #todo).
  const re = safe.length ? new RegExp(`(^|[\\s([{"'«“])#(?:${safe.join('|')})(?![\\p{L}\\p{N}_-])`, global ? 'giu' : 'iu') : null;
  if (cache.size > 500) cache.clear();
  cache.set(k, re);
  return re;
}

export const hasTag = (text: string | null | undefined, tags: readonly string[]): boolean => {
  const re = tagRegex(tags);
  return !!text && !!re && re.test(text);
};

/** Tag che escludono una riga dalla stampa: "non stampare" + "privati". */
export const hiddenTags = (p: TagPrefs): string[] => [...p.noprint, ...p.private];

const prefsCache = new Map<string, TagPrefs>();

export async function getUserTags(userId: string): Promise<TagPrefs> {
  const hit = prefsCache.get(userId);
  if (hit) return hit;
  const [row] = await db
    .select({ todo: userSettings.todoTags, noprint: userSettings.noprintTags, private: userSettings.privateTags })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  const prefs = row ?? DEFAULT_TAGS;
  prefsCache.set(userId, prefs);
  return prefs;
}

export function invalidateUserTags(userId: string): void {
  prefsCache.delete(userId);
}
