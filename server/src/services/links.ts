import { createHash, randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { apiTokens, savedLinks, users } from '../db/schema.js';
import { hostLabel, noteTags, parseMeta } from '../lib/links.js';
import { getUserTags } from '../lib/userTags.js';
import { listMemberIds, syncLinkListItems } from './lists.js';
import { safeFetchPage, UnsafeUrlError } from '../lib/safeFetch.js';
import { todayInTz } from '../lib/tz.js';
import { publish } from './live.js';

/**
 * Da leggere: link salvati dall'app o dal menu Condividi dell'iPhone (Comando rapido con codice
 * personale). L'anteprima (titolo, descrizione, immagine) la legge il server dalla pagina, con le
 * stesse protezioni dei calendari: niente indirizzi della rete interna.
 */

export const linkColumns = {
  id: savedLinks.id,
  url: savedLinks.url,
  title: savedLinks.title,
  description: savedLinks.description,
  imageUrl: savedLinks.imageUrl,
  siteName: savedLinks.siteName,
  note: savedLinks.note,
  tags: savedLinks.tags,
  source: savedLinks.source,
  savedOn: savedLinks.savedOn,
  savedAt: savedLinks.savedAt,
  readAt: savedLinks.readAt,
  fetchedAt: savedLinks.fetchedAt,
  fetchError: savedLinks.fetchError,
};

export type SavedLink = Pick<typeof savedLinks.$inferSelect, keyof typeof linkColumns>;

export const MAX_LINKS = 5000;
/** Quanto aspettare l'anteprima prima di rispondere (poi continua da sola e arriva in tempo reale). */
const PREVIEW_WAIT_MS = 5000;

/**
 * Salva un link (già normalizzato). Lo stesso link salvato di nuovo torna in cima tra quelli da
 * leggere; una nota nuova sostituisce la vecchia, una vuota la lascia com'è.
 */
export async function saveLink(
  userId: string,
  url: string,
  opts: { note?: string; source: 'app' | 'share' },
): Promise<{ link: SavedLink; existed: boolean } | { error: 'limit' }> {
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(savedLinks).where(eq(savedLinks.userId, userId));
  if (n >= MAX_LINKS) {
    const [same] = await db.select({ id: savedLinks.id }).from(savedLinks).where(and(eq(savedLinks.userId, userId), eq(savedLinks.url, url)));
    if (!same) return { error: 'limit' };
  }
  const note = (opts.note ?? '').trim();
  const [row] = await db
    .insert(savedLinks)
    .values({ userId, url, note, tags: noteTags(note), source: opts.source, savedOn: todayInTz() })
    .onConflictDoUpdate({
      target: [savedLinks.userId, savedLinks.url],
      set: {
        savedAt: sql`now()`,
        savedOn: todayInTz(),
        readAt: null,
        note: note ? note : sql`${savedLinks.note}`,
        tags: note ? noteTags(note) : sql`${savedLinks.tags}`,
        updatedAt: sql`now()`,
      },
    })
    .returning({ ...linkColumns, existed: sql<boolean>`xmax <> 0` });
  const { existed, ...link } = row!;
  await syncLinkLists(userId, link);

  if (link.fetchedAt) return { link, existed };
  // Anteprima: si aspetta un poco (così il Comando rapido può dire il titolo), poi continua da sola.
  const pending = refreshPreview(userId, link.id);
  const done = await Promise.race([pending, new Promise<null>((r) => setTimeout(() => r(null), PREVIEW_WAIT_MS).unref())]);
  return { link: done ?? link, existed };
}

/** Legge (o rilegge) l'anteprima della pagina e la salva; avvisa le schede aperte. */
export async function refreshPreview(userId: string, id: string): Promise<SavedLink | null> {
  const [link] = await db.select({ url: savedLinks.url }).from(savedLinks).where(and(eq(savedLinks.userId, userId), eq(savedLinks.id, id)));
  if (!link) return null;
  let patch: Partial<typeof savedLinks.$inferInsert>;
  try {
    const page = await safeFetchPage(link.url);
    if (page.html) {
      const p = parseMeta(page.html, page.url);
      patch = { ...p, siteName: p.siteName || hostLabel(page.url), fetchError: null };
    } else {
      // PDF, immagini…: il nome del file come titolo.
      const file = decodeURIComponent(new URL(page.url).pathname.split('/').filter(Boolean).pop() ?? '');
      patch = { title: file.slice(0, 300), description: '', imageUrl: null, siteName: hostLabel(page.url), fetchError: null };
    }
  } catch (e) {
    const msg = e instanceof UnsafeUrlError ? e.message : e instanceof Error && e.name === 'TimeoutError' ? 'Il sito non ha risposto in tempo' : e instanceof Error ? e.message : 'Anteprima non disponibile';
    patch = { siteName: hostLabel(link.url), fetchError: msg.slice(0, 200) };
  }
  const [row] = await db
    .update(savedLinks)
    .set({ ...patch, fetchedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(savedLinks.userId, userId), eq(savedLinks.id, id)))
    .returning(linkColumns);
  publish([userId], { type: 'links' });
  // Il titolo appena arrivato aggiorna anche le voci delle liste collegate.
  if (row) await syncLinkLists(userId, row);
  return row ?? null;
}

/** Voci delle liste collegate ai #tag della nota; avvisa i membri delle liste toccate. */
export async function syncLinkLists(userId: string, link: Pick<SavedLink, 'id' | 'url' | 'title' | 'note' | 'tags'>, origin?: string | null): Promise<void> {
  const privateTags = (await getUserTags(userId)).private;
  const changed = await syncLinkListItems(db, userId, link, privateTags);
  for (const listId of changed) publish(await listMemberIds(listId), { type: 'lists', listId }, origin);
}

// ---- Codici personali (Comando rapido) ----------------------------------------

export const MAX_TOKENS = 10;
const TOKEN_PREFIX = 'aq_';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function createToken(userId: string, name: string): Promise<{ id: string; name: string; hint: string; secret: string; createdAt: Date }> {
  const secret = TOKEN_PREFIX + randomBytes(24).toString('base64url');
  const [row] = await db
    .insert(apiTokens)
    .values({ userId, name, tokenHash: sha256(secret), tokenHint: secret.slice(-4) })
    .returning({ id: apiTokens.id, name: apiTokens.name, hint: apiTokens.tokenHint, createdAt: apiTokens.createdAt });
  return { ...row!, secret };
}

/** Utente del codice nell'header `Authorization: Bearer …`, o null. Aggiorna l'ultimo uso. */
export async function userFromToken(header: string | undefined): Promise<{ id: string } | null> {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '');
  if (!m || !m[1]!.startsWith(TOKEN_PREFIX) || m[1]!.length > 100) return null;
  const [row] = await db
    .update(apiTokens)
    .set({ lastUsedAt: sql`now()` })
    .where(eq(apiTokens.tokenHash, sha256(m[1]!)))
    .returning({ userId: apiTokens.userId });
  if (!row) return null;
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, row.userId));
  return user ?? null;
}
