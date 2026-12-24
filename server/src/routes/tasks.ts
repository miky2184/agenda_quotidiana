import { and, asc, eq, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { dailyTasks } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { MANUAL_POSITION_BASE, moveTasks, taskColumns, tasksForDate } from '../services/tasks.js';

const isoDate = z.string().refine((s) => parseISODate(s) !== null, 'Data non valida');
const createSchema = z.object({ date: isoDate, title: z.string().trim().min(1).max(500) });
const patchSchema = z.object({ title: z.string().trim().min(1).max(500), isCompleted: z.boolean() }).partial().strict();
const moveSchema = z.object({ to: isoDate });
const carrySchema = z.object({ date: isoDate });

/** Attività aperte "vere": non completate e non già rimandate altrove. */
const openFilter = (userId: string) =>
  and(eq(dailyTasks.userId, userId), eq(dailyTasks.isCompleted, false), isNull(dailyTasks.rolledOverTo));

export async function taskRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { date?: string } }>('/api/tasks', { preHandler: requireAuth }, async (req, reply) => {
    if (!parseISODate(req.query.date ?? '')) return reply.code(400).send({ error: 'Data non valida' });
    return { tasks: await tasksForDate(req.user!.id, req.query.date!) };
  });

  /** Vista /todos: tutte le attività aperte su tutta la storia. */
  app.get('/api/tasks/open', { preHandler: requireAuth }, async (req) => ({
    tasks: await db
      .select(taskColumns)
      .from(dailyTasks)
      .where(openFilter(req.user!.id))
      .orderBy(asc(dailyTasks.pageDate), asc(dailyTasks.position), asc(dailyTasks.createdAt))
      .limit(1000),
  }));

  app.post('/api/tasks', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Attività non valida' });
    const userId = req.user!.id;
    const { date, title } = parsed.data;
    const [maxRow] = await db
      .select({ max: sql<number>`coalesce(max(${dailyTasks.position}), ${MANUAL_POSITION_BASE - 1})::int` })
      .from(dailyTasks)
      .where(and(eq(dailyTasks.userId, userId), eq(dailyTasks.pageDate, date)));
    const [task] = await db
      .insert(dailyTasks)
      .values({ userId, pageDate: date, title, position: Math.max(maxRow?.max ?? 0, MANUAL_POSITION_BASE - 1) + 1 })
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
    await db.delete(dailyTasks).where(and(eq(dailyTasks.userId, req.user!.id), eq(dailyTasks.id, req.params.id)));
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

  /** Banner rollover: attività rimaste aperte nei giorni precedenti a `date`. */
  app.get<{ Querystring: { date?: string } }>('/api/tasks/carryover', { preHandler: requireAuth }, async (req, reply) => {
    const date = req.query.date ?? '';
    if (!parseISODate(date)) return reply.code(400).send({ error: 'Data non valida' });
    const tasks = await db
      .select(taskColumns)
      .from(dailyTasks)
      .where(and(openFilter(req.user!.id), lt(dailyTasks.pageDate, date)))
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
      .where(and(openFilter(userId), lt(dailyTasks.pageDate, parsed.data.date)));
    const created = await moveTasks(userId, open.map((t) => t.id), parsed.data.date);
    return { imported: created.length, tasks: await tasksForDate(userId, parsed.data.date) };
  });
}
