import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { dailyPages, listItems, listMembers, lists, savedLinks, users } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import type { PMNode } from '../lib/extract.js';
import { getUserTags, normalizeTagName, TAG_NAME_RE } from '../lib/userTags.js';
import { listMemberIds, syncLinkListItems, syncListItems } from '../services/lists.js';
import { originOf, publish } from '../services/live.js';
import { noteListAdditions } from '../services/notifications.js';

/**
 * Liste condivise (spesa, desideri…): non appartengono a un giorno.
 * Accesso solo ai membri; rinominare, condividere ed eliminare spetta a chi l'ha creata.
 */

const uuid = z.uuid();
const name = z.string().trim().min(1, 'Dai un nome alla lista').max(60, 'Nome troppo lungo');
const icon = z.string().trim().min(1).max(8);
const createSchema = z.object({ name, icon: icon.optional() }).strict();
const patchSchema = z.object({ name, icon }).partial().strict();
const membersSchema = z.object({ userIds: z.array(uuid).max(50) }).strict();
const tagSchema = z.object({ tag: z.string().max(41, 'Tag troppo lungo').nullable() }).strict();
const itemTitle = z.string().trim().min(1, 'Scrivi cosa aggiungere').max(200, 'Testo troppo lungo');
const quantity = z.string().trim().max(30, 'Quantità troppo lunga');
const note = z.string().trim().max(300, 'Nota troppo lunga');
const itemCreate = z.object({ title: itemTitle, quantity: quantity.optional(), note: note.optional() }).strict();
const itemPatch = z.object({ title: itemTitle, quantity, note, isChecked: z.boolean() }).partial().strict();

/** Giorni passati riletti quando si collega un tag a una lista (le righe recenti entrano subito). */
const TAG_BACKFILL_DAYS = 30;

const itemColumns = {
  id: listItems.id,
  title: listItems.title,
  quantity: listItems.quantity,
  note: listItems.note,
  isChecked: listItems.isChecked,
  checkedAt: listItems.checkedAt,
  checkedBy: listItems.checkedBy,
  createdBy: listItems.createdBy,
  sourceUserId: listItems.sourceUserId,
  sourceDate: listItems.sourceDate,
  sourceBlockId: listItems.sourceBlockId,
  url: listItems.url,
  sourceLinkId: listItems.sourceLinkId,
  position: listItems.position,
};

type Access = { ownerId: string; isOwner: boolean };

async function access(listId: string, userId: string): Promise<Access | null> {
  if (!uuid.safeParse(listId).success) return null;
  const [row] = await db
    .select({ ownerId: lists.ownerId })
    .from(listMembers)
    .innerJoin(lists, eq(lists.id, listMembers.listId))
    .where(and(eq(listMembers.listId, listId), eq(listMembers.userId, userId)));
  return row ? { ownerId: row.ownerId, isOwner: row.ownerId === userId } : null;
}

const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'Lista non trovata' });
const firstIssue = (e: z.ZodError, fallback: string) => e.issues[0]?.message && !/^Invalid|^Too|^Unrecognized|^Expected/.test(e.issues[0].message) ? e.issues[0].message : fallback;

/** Riepilogo delle liste dell'utente (o di una sola): membri, tag personale, voci da prendere. */
async function listSummaries(userId: string, listId?: string) {
  const rows = await db.execute<{
    id: string;
    name: string;
    icon: string;
    owner_id: string;
    my_tag: string | null;
    muted: boolean;
    open_count: number;
    members: { id: string; displayName: string }[];
  }>(sql`
    SELECT l.id, l.name, l.icon, l.owner_id, m.tag AS my_tag, m.muted,
           (SELECT count(*)::int FROM list_items i WHERE i.list_id = l.id AND NOT i.is_checked AND NOT i.removed) AS open_count,
           (SELECT coalesce(json_agg(json_build_object('id', u.id, 'displayName', u.display_name) ORDER BY mm.created_at), '[]'::json)
              FROM list_members mm JOIN users u ON u.id = mm.user_id WHERE mm.list_id = l.id) AS members
    FROM list_members m JOIN lists l ON l.id = m.list_id
    WHERE m.user_id = ${userId} ${listId ? sql`AND l.id = ${listId}` : sql``}
    ORDER BY l.created_at`);
  return [...rows].map((r) => ({
    id: r.id,
    name: r.name,
    icon: r.icon,
    ownerId: r.owner_id,
    isOwner: r.owner_id === userId,
    myTag: r.my_tag,
    muted: r.muted,
    openCount: r.open_count,
    members: r.members,
  }));
}

async function itemsOf(listId: string) {
  return db
    .select(itemColumns)
    .from(listItems)
    .where(and(eq(listItems.listId, listId), eq(listItems.removed, false)))
    .orderBy(asc(listItems.isChecked), sql`${listItems.checkedAt} DESC NULLS LAST`, asc(listItems.position), asc(listItems.createdAt));
}

export async function listRoutes(app: FastifyInstance): Promise<void> {
  // Tempo reale: ogni modifica riuscita avvisa chi vede la lista, prima e dopo (chi viene tolto
  // dalla condivisione o vede sparire una lista eliminata lo scopre subito anche lui).
  const peersBefore = new WeakMap<object, string[]>();
  const listIdOf = (req: FastifyRequest) => {
    const id = (req.params as { id?: string } | undefined)?.id;
    return id && uuid.safeParse(id).success ? id : null;
  };
  app.addHook('preHandler', async (req) => {
    const id = listIdOf(req);
    if (req.method === 'GET' || !req.user || !id) return;
    peersBefore.set(req, await listMemberIds(id));
  });
  app.addHook('onResponse', async (req, reply) => {
    if (req.method === 'GET' || !req.user || reply.statusCode >= 400) return;
    const id = listIdOf(req);
    const peers = [req.user.id, ...(peersBefore.get(req) ?? []), ...(id ? await listMemberIds(id) : [])];
    publish(peers, { type: 'lists', ...(id && { listId: id }) }, originOf(req));
  });

  /** Membri della famiglia (tutti gli utenti dell'istanza, solo nome): per condividere una lista. */
  app.get('/api/family', { preHandler: requireAuth }, async () => ({
    users: await db.select({ id: users.id, displayName: users.displayName }).from(users).orderBy(asc(users.createdAt)),
  }));

  app.get('/api/lists', { preHandler: requireAuth }, async (req) => ({ lists: await listSummaries(req.user!.id) }));

  app.post('/api/lists', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error, 'Lista non valida') });
    const userId = req.user!.id;
    const id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(lists)
        .values({ ownerId: userId, name: parsed.data.name, icon: parsed.data.icon ?? '🛒' })
        .returning({ id: lists.id });
      await tx.insert(listMembers).values({ listId: row!.id, userId });
      return row!.id;
    });
    const [list] = await listSummaries(userId, id);
    return reply.code(201).send({ list });
  });

  app.get<{ Params: { id: string } }>('/api/lists/:id', { preHandler: requireAuth }, async (req, reply) => {
    const userId = req.user!.id;
    if (!(await access(req.params.id, userId))) return notFound(reply);
    const [list] = await listSummaries(userId, req.params.id);
    return { list, items: await itemsOf(req.params.id) };
  });

  app.patch<{ Params: { id: string } }>('/api/lists/:id', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error, 'Richiesta non valida') });
    const a = await access(req.params.id, req.user!.id);
    if (!a) return notFound(reply);
    if (!a.isOwner) return reply.code(403).send({ error: 'Solo chi ha creato la lista può modificarla' });
    await db.update(lists).set({ ...parsed.data, updatedAt: sql`now()` }).where(eq(lists.id, req.params.id));
    const [list] = await listSummaries(req.user!.id, req.params.id);
    return { list };
  });

  app.delete<{ Params: { id: string } }>('/api/lists/:id', { preHandler: requireAuth }, async (req, reply) => {
    const a = await access(req.params.id, req.user!.id);
    if (!a) return notFound(reply);
    if (!a.isOwner) return reply.code(403).send({ error: 'Solo chi ha creato la lista può eliminarla' });
    await db.delete(lists).where(eq(lists.id, req.params.id));
    return { ok: true };
  });

  /** Lasciare una lista condivisa da altri (le voci aggiunte restano). */
  app.post<{ Params: { id: string } }>('/api/lists/:id/leave', { preHandler: requireAuth }, async (req, reply) => {
    const a = await access(req.params.id, req.user!.id);
    if (!a) return notFound(reply);
    if (a.isOwner) return reply.code(409).send({ error: 'Hai creato tu questa lista: puoi eliminarla, non lasciarla' });
    await db.delete(listMembers).where(and(eq(listMembers.listId, req.params.id), eq(listMembers.userId, req.user!.id)));
    return { ok: true };
  });

  /** Con chi è condivisa (il proprietario resta sempre). */
  /** Notifiche delle voci aggiunte dagli altri: per ognuno e per lista. */
  app.put<{ Params: { id: string } }>('/api/lists/:id/muted', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = z.object({ muted: z.boolean() }).strict().safeParse(req.body);
    if (!parsed.success || !uuid.safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const rows = await db
      .update(listMembers)
      .set({ muted: parsed.data.muted })
      .where(and(eq(listMembers.listId, req.params.id), eq(listMembers.userId, req.user!.id)))
      .returning({ muted: listMembers.muted });
    if (!rows.length) return notFound(reply);
    return { muted: rows[0]!.muted };
  });

  app.put<{ Params: { id: string } }>('/api/lists/:id/members', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = membersSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const a = await access(req.params.id, req.user!.id);
    if (!a) return notFound(reply);
    if (!a.isOwner) return reply.code(403).send({ error: 'Solo chi ha creato la lista può condividerla' });
    const wanted = [...new Set(parsed.data.userIds.filter((u) => u !== a.ownerId))];
    const existing = wanted.length ? await db.select({ id: users.id }).from(users).where(inArray(users.id, wanted)) : [];
    if (existing.length !== wanted.length) return reply.code(400).send({ error: 'Utente non trovato' });
    await db.transaction(async (tx) => {
      await tx
        .delete(listMembers)
        .where(
          and(
            eq(listMembers.listId, req.params.id),
            ne(listMembers.userId, a.ownerId),
            wanted.length ? sql`${listMembers.userId} <> ALL(${`{${wanted.join(',')}}`}::uuid[])` : undefined,
          ),
        );
      if (wanted.length) {
        await tx.insert(listMembers).values(wanted.map((userId) => ({ listId: req.params.id, userId }))).onConflictDoNothing();
      }
    });
    const [list] = await listSummaries(req.user!.id, req.params.id);
    return { list };
  });

  /**
   * Il #tag personale che porta le righe degli appunti in questa lista (null = nessuno).
   * Le righe con quel tag degli ultimi 30 giorni entrano subito.
   */
  app.put<{ Params: { id: string } }>('/api/lists/:id/tag', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = tagSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error, 'Tag non valido') });
    const userId = req.user!.id;
    if (!(await access(req.params.id, userId))) return notFound(reply);
    const tag = parsed.data.tag === null ? null : normalizeTagName(parsed.data.tag) || null;
    if (tag && !TAG_NAME_RE.test(tag)) return reply.code(400).send({ error: 'Tag non valido: usa lettere, numeri, _ o -' });
    if (tag) {
      const [clash] = await db
        .select({ name: lists.name })
        .from(listMembers)
        .innerJoin(lists, eq(lists.id, listMembers.listId))
        .where(and(eq(listMembers.userId, userId), eq(listMembers.tag, tag), ne(listMembers.listId, req.params.id)));
      if (clash) return reply.code(409).send({ error: `#${tag} porta già alla lista "${clash.name}"` });
    }
    const privateTags = (await getUserTags(userId)).private;
    await db.transaction(async (tx) => {
      await tx.update(listMembers).set({ tag }).where(and(eq(listMembers.listId, req.params.id), eq(listMembers.userId, userId)));
      if (!tag) return;
      const pages = await tx
        .select({ date: dailyPages.pageDate, doc: dailyPages.contentJson })
        .from(dailyPages)
        .where(
          and(
            eq(dailyPages.userId, userId),
            sql`${dailyPages.tags} @> ARRAY[${tag}]::text[]`,
            sql`${dailyPages.pageDate} >= current_date - ${TAG_BACKFILL_DAYS}::int`,
          ),
        );
      for (const p of pages) await syncListItems(tx, userId, p.date, p.doc as PMNode, privateTags, req.params.id);
      // Anche i link salvati di recente con quel #tag nella nota.
      const links = await tx
        .select({ id: savedLinks.id, url: savedLinks.url, title: savedLinks.title, note: savedLinks.note, tags: savedLinks.tags })
        .from(savedLinks)
        .where(
          and(
            eq(savedLinks.userId, userId),
            sql`${savedLinks.tags} @> ARRAY[${tag}]::text[]`,
            sql`${savedLinks.savedAt} >= now() - make_interval(days => ${TAG_BACKFILL_DAYS})`,
          ),
        );
      for (const l of links) await syncLinkListItems(tx, userId, l, privateTags, req.params.id);
    });
    const [list] = await listSummaries(userId, req.params.id);
    return { list, items: await itemsOf(req.params.id) };
  });

  app.post<{ Params: { id: string } }>('/api/lists/:id/items', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = itemCreate.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error, 'Voce non valida') });
    const userId = req.user!.id;
    if (!(await access(req.params.id, userId))) return notFound(reply);
    const [item] = await db
      .insert(listItems)
      .values({
        listId: req.params.id,
        title: parsed.data.title,
        quantity: parsed.data.quantity ?? '',
        note: parsed.data.note ?? '',
        createdBy: userId,
        position: sql`(SELECT coalesce(max(position), 0) + 1 FROM list_items WHERE list_id = ${req.params.id})`,
      })
      .returning(itemColumns);
    noteListAdditions(req.params.id, userId, [item!.id], req.log);
    return reply.code(201).send({ item });
  });

  app.patch<{ Params: { id: string; itemId: string } }>('/api/lists/:id/items/:itemId', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = itemPatch.safeParse(req.body);
    if (!parsed.success || !uuid.safeParse(req.params.itemId).success) {
      return reply.code(400).send({ error: parsed.success ? 'Richiesta non valida' : firstIssue(parsed.error, 'Richiesta non valida') });
    }
    const userId = req.user!.id;
    if (!(await access(req.params.id, userId))) return notFound(reply);
    const { isChecked, ...rest } = parsed.data;
    const [item] = await db
      .update(listItems)
      .set({
        ...rest,
        ...(isChecked === undefined
          ? {}
          : { isChecked, checkedAt: isChecked ? sql`now()` : null, checkedBy: isChecked ? userId : null }),
        updatedAt: sql`now()`,
      })
      .where(and(eq(listItems.listId, req.params.id), eq(listItems.id, req.params.itemId), eq(listItems.removed, false)))
      .returning(itemColumns);
    if (!item) return reply.code(404).send({ error: 'Voce non trovata' });
    return { item };
  });

  /** Voce da appunti: resta nascosta (altrimenti il prossimo salvataggio della pagina la rimetterebbe). */
  app.delete<{ Params: { id: string; itemId: string } }>('/api/lists/:id/items/:itemId', { preHandler: requireAuth }, async (req, reply) => {
    if (!uuid.safeParse(req.params.itemId).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    if (!(await access(req.params.id, req.user!.id))) return notFound(reply);
    const where = and(eq(listItems.listId, req.params.id), eq(listItems.id, req.params.itemId));
    const [row] = await db.select({ sourced: sql<boolean>`${listItems.sourceBlockId} IS NOT NULL` }).from(listItems).where(where);
    if (!row) return reply.code(404).send({ error: 'Voce non trovata' });
    if (row.sourced) await db.update(listItems).set({ removed: true, updatedAt: sql`now()` }).where(where);
    else await db.delete(listItems).where(where);
    return { ok: true };
  });

  /** "Svuota presi": via tutte le voci spuntate. */
  app.post<{ Params: { id: string } }>('/api/lists/:id/clear-checked', { preHandler: requireAuth }, async (req, reply) => {
    if (!(await access(req.params.id, req.user!.id))) return notFound(reply);
    const checked = and(eq(listItems.listId, req.params.id), eq(listItems.isChecked, true), eq(listItems.removed, false));
    const result = await db.transaction(async (tx) => {
      const gone = await tx.delete(listItems).where(and(checked, sql`${listItems.sourceBlockId} IS NULL`)).returning({ id: listItems.id });
      const hidden = await tx.update(listItems).set({ removed: true, updatedAt: sql`now()` }).where(checked).returning({ id: listItems.id });
      return gone.length + hidden.length;
    });
    return { cleared: result };
  });
}
