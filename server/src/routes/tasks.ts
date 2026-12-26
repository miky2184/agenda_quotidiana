import { and, asc, eq, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { dailyTasks, recurringTasks } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { todayInTz } from '../lib/tz.js';
import { ensureRecurring } from '../services/recurringTasks.js';
import { MANUAL_POSITION_BASE, moveTasks, taskColumns, tasksForDate } from '../services/tasks.js';

const isoDate = z.string().refine((s) => parseISODate(s) !== null, 'Data non valida');
const createSchema = z.object({ date: isoDate, title: z.string().trim().min(1).max(500), dueDate: isoDate.nullable().optional() });
const patchSchema = z
  .object({ title: z.string().trim().min(1).max(500), isCompleted: z.boolean(), dueDate: isoDate.nullable() })
  .partial()
  .strict();
const moveSchema = z.object({ to: isoDate });
const carrySchema = z.object({ date: isoDate });

/** Attività aperte "vere": non completate e non già rimandate altrove. */
const openFilter = (userId: string) =>
  and(eq(dailyTasks.userId, userId), eq(dailyTasks.isCompleted, false), isNull(dailyTasks.rolledOverTo));

/** Le copie ricorrenti contano solo nel loro giorno: passato quello, si chiudono da sole. */
const notExpiredRecurring = (today: string) => or(isNull(dailyTasks.recurringId), eq(dailyTasks.pageDate, today));

export async function taskRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { date?: string } }>('/api/tasks', { preHandler: requireAuth }, async (req, reply) => {
    if (!parseISODate(req.query.date ?? '')) return reply.code(400).send({ error: 'Data non valida' });
    return { tasks: await tasksForDate(req.user!.id, req.query.date!) };
  });

  /** Vista /todos: tutte le attività aperte su tutta la storia. */
  app.get('/api/tasks/open', { preHandler: requireAuth }, async (req) => {
    const userId = req.user!.id;
    const today = todayInTz();
    await ensureRecurring(db, userId, today, today);
    return {
      tasks: await db
        .select(taskColumns)
        .from(dailyTasks)
        .where(and(openFilter(userId), notExpiredRecurring(today)))
        .orderBy(asc(dailyTasks.pageDate), asc(dailyTasks.position), asc(dailyTasks.createdAt))
        .limit(1000),
    };
  });

  /**
   * Attività di altri giorni che scadono in `date`; se `date` è oggi, anche quelle già scadute.
   * Le attività con scadenza nella pagina stessa sono già nel suo elenco.
   */
  app.get<{ Querystring: { date?: string } }>('/api/tasks/due', { preHandler: requireAuth }, async (req, reply) => {
    const date = req.query.date ?? '';
    if (!parseISODate(date)) return reply.code(400).send({ error: 'Data non valida' });
    const today = todayInTz();
    const due = date === today ? sql`${dailyTasks.dueDate} <= ${date}` : eq(dailyTasks.dueDate, date);
    const tasks = await db
      .select(taskColumns)
      .from(dailyTasks)
      .where(and(openFilter(req.user!.id), notExpiredRecurring(today), due, ne(dailyTasks.pageDate, date)))
      .orderBy(asc(dailyTasks.dueDate), asc(dailyTasks.pageDate), asc(dailyTasks.position))
      .limit(200);
    return { tasks };
  });

  app.post('/api/tasks', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Attività non valida' });
    const userId = req.user!.id;
    const { date, title, dueDate = null } = parsed.data;
    const [maxRow] = await db
      .select({ max: sql<number>`coalesce(max(${dailyTasks.position}), ${MANUAL_POSITION_BASE - 1})::int` })
      .from(dailyTasks)
      .where(and(eq(dailyTasks.userId, userId), eq(dailyTasks.pageDate, date)));
    const [task] = await db
      .insert(dailyTasks)
      .values({ userId, pageDate: date, title, dueDate, position: Math.max(maxRow?.max ?? 0, MANUAL_POSITION_BASE - 1) + 1 })
      .returning(taskColumns);
    return reply.code(201).send({ task });
  });

  app.patch<{ Params: { id: string } }>('/api/tasks/:id', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success || !z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const [current] = await db
      .select(taskColumns)
      .from(dailyTasks)
      .where(and(eq(dailyTasks.userId, req.user!.id), eq(dailyTasks.id, req.params.id)));
    if (!current) return reply.code(404).send({ error: 'Attività non trovata' });
    // Il titolo di un'attività #todo nasce dagli appunti: si modifica lì.
    if (parsed.data.title !== undefined && current.sourceBlockId) {
      return reply.code(409).send({ error: 'Questa attività viene dagli appunti: modifica la frase con #todo' });
    }
    if (parsed.data.dueDate !== undefined && current.sourceBlockId) {
      return reply.code(409).send({ error: 'Per la scadenza scrivi "entro …" nella frase con #todo' });
    }
    const [task] = await db
      .update(dailyTasks)
      .set({ ...parsed.data, updatedAt: sql`now()` })
      .where(and(eq(dailyTasks.userId, req.user!.id), eq(dailyTasks.id, req.params.id)))
      .returning(taskColumns);
    return { task };
  });

  app.delete<{ Params: { id: string } }>('/api/tasks/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const [current] = await db
      .select(taskColumns)
      .from(dailyTasks)
      .where(and(eq(dailyTasks.userId, req.user!.id), eq(dailyTasks.id, req.params.id)));
    if (!current) return reply.code(404).send({ error: 'Attività non trovata' });
    if (current.sourceBlockId) {
      return reply.code(409).send({ error: 'Per eliminarla, togli #todo dalla frase negli appunti' });
    }
    await db.transaction(async (tx) => {
      // Eliminare la copia di un'attività ricorrente salta quel giorno: non viene ricreata.
      if (current.recurringId) {
        await tx
          .update(recurringTasks)
          .set({ skipDates: sql`array_append(${recurringTasks.skipDates}, ${current.pageDate}::date)` })
          .where(and(eq(recurringTasks.id, current.recurringId), eq(recurringTasks.userId, req.user!.id)));
      }
      await tx.delete(dailyTasks).where(and(eq(dailyTasks.userId, req.user!.id), eq(dailyTasks.id, req.params.id)));
    });
    return { ok: true };
  });

  /** Rimando rapido: domani, lunedì o una data a scelta. */
  app.post<{ Params: { id: string } }>('/api/tasks/:id/move', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = moveSchema.safeParse(req.body);
    if (!parsed.success || !z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const created = await moveTasks(req.user!.id, [req.params.id], parsed.data.to);
    if (!created.length) return reply.code(409).send({ error: 'Attività non spostabile (completata o già rimandata)' });
    return { task: created[0] };
  });

  /** Banner rollover: attività rimaste aperte nei giorni precedenti a `date` (le ricorrenti si chiudono da sole). */
  app.get<{ Querystring: { date?: string } }>('/api/tasks/carryover', { preHandler: requireAuth }, async (req, reply) => {
    const date = req.query.date ?? '';
    if (!parseISODate(date)) return reply.code(400).send({ error: 'Data non valida' });
    const tasks = await db
      .select(taskColumns)
      .from(dailyTasks)
      .where(and(openFilter(req.user!.id), isNull(dailyTasks.recurringId), lt(dailyTasks.pageDate, date)))
      .orderBy(asc(dailyTasks.pageDate), asc(dailyTasks.position));
    return { tasks };
  });

  app.post('/api/tasks/carryover', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = carrySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Data non valida' });
    const userId = req.user!.id;
    const open = await db
      .select({ id: dailyTasks.id })
      .from(dailyTasks)
      .where(and(openFilter(userId), isNull(dailyTasks.recurringId), lt(dailyTasks.pageDate, parsed.data.date)));
    const created = await moveTasks(userId, open.map((t) => t.id), parsed.data.date);
    return { imported: created.length, tasks: await tasksForDate(userId, parsed.data.date) };
  });
}
