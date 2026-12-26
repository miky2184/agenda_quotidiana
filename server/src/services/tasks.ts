import { and, asc, eq, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { dailyTasks } from '../db/schema.js';
import type { TodoBlock } from '../lib/todo.js';
import { ensureRecurring } from './recurringTasks.js';

type Tx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const taskColumns = {
  id: dailyTasks.id,
  pageDate: dailyTasks.pageDate,
  title: dailyTasks.title,
  isCompleted: dailyTasks.isCompleted,
  position: dailyTasks.position,
  sourceBlockId: dailyTasks.sourceBlockId,
  rolledOverFrom: dailyTasks.rolledOverFrom,
  rolledOverTo: dailyTasks.rolledOverTo,
  dueDate: dailyTasks.dueDate,
  recurringId: dailyTasks.recurringId,
};

/** Posizione di partenza delle attività manuali (dopo quelle estratte dagli appunti). */
export const MANUAL_POSITION_BASE = 1000;

/**
 * Sincronizza le attività #todo di una pagina (stessa transazione del salvataggio):
 * - UPSERT su (user_id, page_date, source_block_id): modificare la frase aggiorna il titolo, senza duplicati;
 * - tag rimosso → attività eliminata, solo se non completata e non già rimandata.
 */
export async function syncTodoTasks(tx: Tx, userId: string, date: string, blocks: TodoBlock[]): Promise<void> {
  for (const b of blocks) {
    await tx
      .insert(dailyTasks)
      .values({ userId, pageDate: date, title: b.title, position: b.position, sourceBlockId: b.blockId, dueDate: b.dueDate ?? null })
      .onConflictDoUpdate({
        target: [dailyTasks.userId, dailyTasks.pageDate, dailyTasks.sourceBlockId],
        // La scadenza di una #todo viene dalla frase: toglierla dalla frase la toglie anche qui.
        set: { title: b.title, position: b.position, ...(b.dueDate !== undefined && { dueDate: b.dueDate }), updatedAt: sql`now()` },
      });
  }
  const keep = blocks.map((b) => b.blockId);
  await tx
    .delete(dailyTasks)
    .where(
      and(
        eq(dailyTasks.userId, userId),
        eq(dailyTasks.pageDate, date),
        isNotNull(dailyTasks.sourceBlockId),
        eq(dailyTasks.isCompleted, false),
        isNull(dailyTasks.rolledOverTo),
        keep.length ? notInArray(dailyTasks.sourceBlockId, keep) : undefined,
      ),
    );
}

export async function tasksForDate(userId: string, date: string, tx: Tx = db) {
  await ensureRecurring(tx, userId, date, date);
  return tx
    .select(taskColumns)
    .from(dailyTasks)
    .where(and(eq(dailyTasks.userId, userId), eq(dailyTasks.pageDate, date)))
    .orderBy(asc(dailyTasks.position), asc(dailyTasks.createdAt));
}

/**
 * Rimanda attività a un'altra data, come su un'agenda di carta: l'originale resta
 * (segnata "→ data") e nella data di arrivo nasce una copia aperta ("da data").
 */
export async function moveTasks(userId: string, ids: string[], to: string) {
  if (!ids.length) return [];
  return db.transaction(async (tx) => {
    const originals = await tx
      .select(taskColumns)
      .from(dailyTasks)
      .where(
        and(
          eq(dailyTasks.userId, userId),
          inArray(dailyTasks.id, ids),
          eq(dailyTasks.isCompleted, false),
          isNull(dailyTasks.rolledOverTo),
        ),
      );
    const movable = originals.filter((t) => t.pageDate !== to);
    if (!movable.length) return [];
    const [maxRow] = await tx
      .select({ max: sql<number>`coalesce(max(${dailyTasks.position}), ${MANUAL_POSITION_BASE - 1})::int` })
      .from(dailyTasks)
      .where(and(eq(dailyTasks.userId, userId), eq(dailyTasks.pageDate, to)));
    let pos = Math.max(maxRow?.max ?? 0, MANUAL_POSITION_BASE - 1);
    const created = await tx
      .insert(dailyTasks)
      .values(movable.map((t) => ({ userId, pageDate: to, title: t.title, position: ++pos, rolledOverFrom: t.pageDate, dueDate: t.dueDate })))
      .returning(taskColumns);
    await tx
      .update(dailyTasks)
      .set({ rolledOverTo: to, updatedAt: sql`now()` })
      .where(and(eq(dailyTasks.userId, userId), inArray(dailyTasks.id, movable.map((t) => t.id))));
    return created;
  });
}
