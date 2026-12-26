import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { listMembers } from '../db/schema.js';
import type { PMNode } from '../lib/extract.js';
import { extractTodoBlocks } from '../lib/todo.js';
import { hasTag } from '../lib/userTags.js';
import { withoutTag } from '../lib/links.js';
import { noteListAdditions } from './notifications.js';

type Tx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Liste a cui l'utente ha collegato un proprio #tag. */
export async function listTagsOf(tx: Tx, userId: string, listId?: string): Promise<{ listId: string; tag: string }[]> {
  const rows = await tx
    .select({ listId: listMembers.listId, tag: listMembers.tag })
    .from(listMembers)
    .where(and(eq(listMembers.userId, userId), isNotNull(listMembers.tag), listId ? eq(listMembers.listId, listId) : undefined));
  return rows.map((r) => ({ listId: r.listId, tag: r.tag! }));
}

/**
 * Righe degli appunti con il #tag di una lista → voci della lista (stessa transazione del salvataggio):
 * - una voce per riga, chiave (lista, utente, giorno, riga): modificare la frase aggiorna la voce;
 * - il titolo della voce si aggiorna solo se la frase cambia (così una correzione fatta nella lista resta);
 * - riga cancellata o tag tolto → la voce sparisce, se non era già stata spuntata;
 * - le righe con un tag "privato" non finiscono mai in una lista (le liste si condividono).
 */
export async function syncListItems(
  tx: Tx,
  userId: string,
  date: string,
  doc: PMNode,
  privateTags: readonly string[],
  only?: string,
): Promise<string[]> {
  const links = await listTagsOf(tx, userId, only);
  const changed = new Set<string>();
  const added: { listId: string; id: string }[] = [];
  for (const { listId, tag } of links) {
    const blocks = extractTodoBlocks(doc, [tag]).filter((b) => !hasTag(b.title, privateTags));
    for (const b of blocks) {
      const up = await tx.execute(sql`
        INSERT INTO list_items (list_id, title, position, created_by, source_user_id, source_date, source_block_id, source_text)
        VALUES (${listId}, ${b.title}, (SELECT coalesce(max(position), 0) + 1 FROM list_items WHERE list_id = ${listId}),
                ${userId}, ${userId}, ${date}, ${b.blockId}, ${b.title})
        ON CONFLICT (list_id, source_user_id, source_date, source_block_id) DO UPDATE SET
          title = EXCLUDED.title,
          source_text = EXCLUDED.source_text,
          -- Tolta dalla lista ma la frase è cambiata: torna come voce nuova, da prendere.
          is_checked = CASE WHEN list_items.removed THEN false ELSE list_items.is_checked END,
          checked_at = CASE WHEN list_items.removed THEN NULL ELSE list_items.checked_at END,
          removed = false,
          updated_at = now()
        WHERE list_items.source_text IS DISTINCT FROM EXCLUDED.source_text
        RETURNING id, (xmax = 0) AS inserted`);
      if ([...up].length) changed.add(listId);
      if (!only) added.push(...[...up].filter((r) => r.inserted).map((r) => ({ listId, id: r.id as string })));
    }
    const keep = blocks.map((b) => b.blockId);
    const gone = await tx.execute(sql`
      DELETE FROM list_items
      WHERE list_id = ${listId} AND source_user_id = ${userId} AND source_date = ${date}
        AND (NOT is_checked OR removed)
        ${keep.length ? sql`AND source_block_id <> ALL(${pgArray(keep)}::text[])` : sql``}
      RETURNING 1`);
    if ([...gone].length) changed.add(listId);
  }
  notifyAdded(userId, added);
  return [...changed];
}

/** Link salvato (Da leggere) visto come possibile voce di lista. */
export interface LinkForList {
  id: string;
  url: string;
  title: string;
  note: string;
  tags: string[];
}

/** Titolo della voce: quello della pagina, o l'indirizzo senza https:// e www. */
export function linkItemTitle(l: Pick<LinkForList, 'url' | 'title'>): string {
  if (l.title) return l.title.slice(0, 200);
  const u = new URL(l.url);
  return (u.hostname.replace(/^www\./, '') + decodeURIComponent(u.pathname).replace(/\/$/, '')).slice(0, 200);
}

/**
 * Link salvato con il #tag di una lista nella nota → voce cliccabile della lista, come le righe
 * degli appunti: si aggiorna quando cambia il link (titolo arrivato, nota modificata), sparisce se
 * il tag viene tolto (se non era già spuntata). Mai con un tag privato.
 */
export async function syncLinkListItems(tx: Tx, userId: string, link: LinkForList, privateTags: readonly string[], only?: string): Promise<string[]> {
  const links = await listTagsOf(tx, userId, only);
  const isPrivate = link.tags.some((t) => privateTags.includes(t));
  const title = linkItemTitle(link);
  const changed = new Set<string>();
  const added: { listId: string; id: string }[] = [];
  for (const { listId, tag } of links) {
    if (!isPrivate && link.tags.includes(tag)) {
      // Come per le righe degli appunti, il #tag della lista non serve nella voce.
      const note = withoutTag(link.note, tag).slice(0, 300);
      const sourceText = `${title}\n${note}\n${link.url}`;
      const up = await tx.execute(sql`
        INSERT INTO list_items (list_id, title, note, url, position, created_by, source_user_id, source_block_id, source_link_id, source_text)
        VALUES (${listId}, ${title}, ${note}, ${link.url}, (SELECT coalesce(max(position), 0) + 1 FROM list_items WHERE list_id = ${listId}),
                ${userId}, ${userId}, ${`link:${link.id}`}, ${link.id}, ${sourceText})
        ON CONFLICT (list_id, source_link_id) WHERE source_link_id IS NOT NULL DO UPDATE SET
          title = EXCLUDED.title,
          note = EXCLUDED.note,
          url = EXCLUDED.url,
          source_text = EXCLUDED.source_text,
          is_checked = CASE WHEN list_items.removed THEN false ELSE list_items.is_checked END,
          checked_at = CASE WHEN list_items.removed THEN NULL ELSE list_items.checked_at END,
          removed = false,
          updated_at = now()
        WHERE list_items.source_text IS DISTINCT FROM EXCLUDED.source_text
        RETURNING id, (xmax = 0) AS inserted`);
      if ([...up].length) changed.add(listId);
      if (!only) added.push(...[...up].filter((r) => r.inserted).map((r) => ({ listId, id: r.id as string })));
    } else {
      const gone = await tx.execute(sql`
        DELETE FROM list_items
        WHERE list_id = ${listId} AND source_link_id = ${link.id} AND (NOT is_checked OR removed)
        RETURNING 1`);
      if ([...gone].length) changed.add(listId);
    }
  }
  notifyAdded(userId, added);
  return [...changed];
}

/** Link eliminato: via le sue voci non ancora spuntate (quelle spuntate restano, staccate). */
export async function dropLinkListItems(tx: Tx, linkId: string): Promise<string[]> {
  const rows = await tx.execute<{ list_id: string }>(sql`
    DELETE FROM list_items WHERE source_link_id = ${linkId} AND (NOT is_checked OR removed) RETURNING list_id`);
  return [...new Set([...rows].map((r) => r.list_id))];
}

/** Chi vede la lista (proprietario compreso): a chi mandare gli aggiornamenti in tempo reale. */
export async function listMemberIds(listId: string, tx: Tx = db): Promise<string[]> {
  const rows = await tx.select({ userId: listMembers.userId }).from(listMembers).where(eq(listMembers.listId, listId));
  return rows.map((r) => r.userId);
}

/**
 * Voci nate da righe degli appunti o da link con il #tag della lista: avvisano gli altri membri come
 * quelle scritte a mano. Non i recuperi (`only`, quando si collega un tag): sono righe già vecchie.
 * L'avviso parte dopo un minuto e rilegge le voci, quindi una transazione annullata non avvisa di niente.
 */
function notifyAdded(userId: string, added: { listId: string; id: string }[]): void {
  const byList = new Map<string, string[]>();
  for (const a of added) byList.set(a.listId, [...(byList.get(a.listId) ?? []), a.id]);
  for (const [listId, ids] of byList) noteListAdditions(listId, userId, ids);
}

/** Letterale array di Postgres (valori già validati: id di blocco). */
function pgArray(xs: string[]): string {
  return `{${xs.map((x) => `"${x.replace(/["\\]/g, '\\$&')}"`).join(',')}}`;
}
