import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { dailyTasks, reminders } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { firstOccurrence, type Recurrence } from '../services/recurrence.js';
import { activeForPage, reminderColumns } from '../services/reminders.js';

const isoDate = z.string().refine((s) => parseISODate(s) !== null, 'Data non valida');

const scheduleShape = {
  triggerAt: z.iso.datetime({ offset: true }),
  recurrenceType: z.enum(['none', 'daily', 'weekly', 'monthly']).default('none'),
  totalOccurrences: z.number().int().min(1).max(1000).nullable().default(null),
  endDate: isoDate.nullable().default(null),
  critical: z.boolean().default(false),
};

const createSchema = z
  .object({
    date: isoDate,
    title: z.string().trim().min(1).max(300),
    blockId: z.string().trim().min(1).max(100).nullable().default(null),
    taskId: z.uuid().nullable().default(null),
    ...scheduleShape,
  })
  .strict();

// Senza default: un campo non inviato resta com'è.
const patchSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    triggerAt: z.iso.datetime({ offset: true }),
    recurrenceType: z.enum(['none', 'daily', 'weekly', 'monthly']),
    totalOccurrences: z.number().int().min(1).max(1000).nullable(),
    endDate: isoDate.nullable(),
    critical: z.boolean(),
    isActive: z.boolean(),
  })
  .partial()
  .strict();

const PAST_GRACE_MS = 60_000;

/** Valida e normalizza la pianificazione; restituisce l'errore da mostrare o i campi da salvare. */
function schedule(s: { triggerAt: string; recurrenceType: Recurrence; totalOccurrences: number | null; endDate: string | null }) {
  const startsAt = new Date(s.triggerAt);
  if (startsAt.getTime() < Date.now() - PAST_GRACE_MS) return { error: "L'orario scelto è già passato" };
  if (s.recurrenceType === 'none' && (s.totalOccurrences != null || s.endDate)) return { error: 'La fine ripetizione vale solo per i promemoria ripetuti' };
  if (s.totalOccurrences != null && s.endDate) return { error: 'Scegli "per N volte" oppure "fino al giorno", non entrambi' };
  const first = firstOccurrence({ startsAt, recurrenceType: s.recurrenceType, totalOccurrences: s.totalOccurrences, endDate: s.endDate });
  if (!first) return { error: 'La data di fine è precedente al primo promemoria' };
  return { values: { startsAt, nextTriggerAt: first, recurrenceType: s.recurrenceType, totalOccurrences: s.totalOccurrences, endDate: s.endDate, sentOccurrences: 0, isActive: true } };
}

export async function reminderRoutes(app: FastifyInstance): Promise<void> {
  /** Promemoria attivi di una pagina (badge su righe e attività). */
  app.get<{ Querystring: { date?: string } }>('/api/reminders', { preHandler: requireAuth }, async (req, reply) => {
    if (!parseISODate(req.query.date ?? '')) return reply.code(400).send({ error: 'Data non valida' });
    return { reminders: await activeForPage(req.user!.id, req.query.date!) };
  });

  /** Tab "Promemoria attivi" di /todos. */
  app.get('/api/reminders/active', { preHandler: requireAuth }, async (req) => ({
    reminders: await db
      .select(reminderColumns)
      .from(reminders)
      .where(and(eq(reminders.userId, req.user!.id), eq(reminders.isActive, true)))
      .orderBy(asc(reminders.nextTriggerAt))
      .limit(500),
  }));

  app.post('/api/reminders', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Promemoria non valido' });
    const userId = req.user!.id;
    const d = parsed.data;
    if (!d.blockId && !d.taskId) return reply.code(400).send({ error: 'Il promemoria va collegato a una riga o a un’attività' });
    if (d.taskId) {
      const [task] = await db
        .select({ id: dailyTasks.id })
        .from(dailyTasks)
        .where(and(eq(dailyTasks.id, d.taskId), eq(dailyTasks.userId, userId)));
      if (!task) return reply.code(404).send({ error: 'Attività non trovata' });
    }
    const s = schedule(d);
    if ('error' in s) return reply.code(400).send({ error: s.error });
    const [reminder] = await db
      .insert(reminders)
      .values({ userId, pageDate: d.date, title: d.title, sourceBlockId: d.blockId, taskId: d.taskId, critical: d.critical, ...s.values })
      .returning(reminderColumns);
    return reply.code(201).send({ reminder });
  });

  app.patch<{ Params: { id: string } }>('/api/reminders/:id', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success || !z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const userId = req.user!.id;
    const [current] = await db.select().from(reminders).where(and(eq(reminders.id, req.params.id), eq(reminders.userId, userId)));
    if (!current) return reply.code(404).send({ error: 'Promemoria non trovato' });
    const d = parsed.data;
    let set: Partial<typeof reminders.$inferInsert> = {};
    if (d.title !== undefined) set.title = d.title;
    if (d.critical !== undefined) set.critical = d.critical;
    if (d.triggerAt !== undefined) {
      // Nuova pianificazione: si riparte da zero occorrenze.
      const s = schedule({
        triggerAt: d.triggerAt,
        recurrenceType: d.recurrenceType ?? (current.recurrenceType as Recurrence),
        totalOccurrences: d.totalOccurrences === undefined ? current.totalOccurrences : d.totalOccurrences,
        endDate: d.endDate === undefined ? current.endDate : d.endDate,
      });
      if ('error' in s) return reply.code(400).send({ error: s.error });
      set = { ...set, ...s.values };
    } else if (d.recurrenceType !== undefined || d.totalOccurrences !== undefined || d.endDate !== undefined) {
      return reply.code(400).send({ error: 'Per cambiare la ripetizione indica anche data e ora' });
    }
    if (d.isActive !== undefined && d.triggerAt === undefined) {
      if (d.isActive && current.nextTriggerAt.getTime() < Date.now() - PAST_GRACE_MS) {
        return reply.code(400).send({ error: 'Il promemoria è scaduto: scegli una nuova data' });
      }
      set.isActive = d.isActive;
    } else if (d.isActive === false) {
      // Nuova data ma sospeso: la pianificazione non deve riattivarlo.
      set.isActive = false;
    }
    if (!Object.keys(set).length) {
      const [unchanged] = await db.select(reminderColumns).from(reminders).where(and(eq(reminders.id, req.params.id), eq(reminders.userId, userId)));
      return { reminder: unchanged };
    }
    const [reminder] = await db
      .update(reminders)
      .set(set)
      .where(and(eq(reminders.id, req.params.id), eq(reminders.userId, userId)))
      .returning(reminderColumns);
    return { reminder };
  });

  app.delete<{ Params: { id: string } }>('/api/reminders/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const deleted = await db
      .delete(reminders)
      .where(and(eq(reminders.id, req.params.id), eq(reminders.userId, req.user!.id)))
      .returning({ id: reminders.id });
    if (!deleted.length) return reply.code(404).send({ error: 'Promemoria non trovato' });
    return { ok: true };
  });
}
