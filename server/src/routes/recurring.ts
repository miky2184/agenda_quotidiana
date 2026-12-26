import { and, asc, eq, gte, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { dailyTasks, recurringTasks } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { todayInTz } from '../lib/tz.js';

const MAX_RULES = 50;

const isoDate = z.string().refine((s) => parseISODate(s) !== null, 'Data non valida');
const fields = {
  title: z.string().trim().min(1, "Scrivi l'attività").max(500, 'Titolo troppo lungo'),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7),
  monthDay: z.number().int().min(1).max(31).nullable(),
  startDate: isoDate,
  endDate: isoDate.nullable(),
};
const createSchema = z.object({ ...fields, weekdays: fields.weekdays.optional(), monthDay: fields.monthDay.optional(), endDate: fields.endDate.optional() });
const patchSchema = z.object(fields).partial().strict();

const columns = {
  id: recurringTasks.id,
  title: recurringTasks.title,
  frequency: recurringTasks.frequency,
  weekdays: recurringTasks.weekdays,
  monthDay: recurringTasks.monthDay,
  startDate: recurringTasks.startDate,
  endDate: recurringTasks.endDate,
  skipDates: recurringTasks.skipDates,
};

type Rule = { frequency: 'daily' | 'weekly' | 'monthly'; weekdays: number[]; monthDay: number | null; startDate: string; endDate: string | null };

/** Regola coerente: giorni della settimana per "weekly", giorno del mese per "monthly". */
function normalize(r: Rule): Rule | string {
  if (r.endDate && r.endDate < r.startDate) return 'La fine viene prima dell\u2019inizio';
  const weekdays = r.frequency === 'weekly' ? [...new Set(r.weekdays)].sort((a, b) => a - b) : [];
  if (r.frequency === 'weekly' && !weekdays.length) return 'Scegli almeno un giorno della settimana';
  if (r.frequency === 'monthly' && !r.monthDay) return 'Scegli il giorno del mese';
  return { frequency: r.frequency, weekdays, monthDay: r.frequency === 'monthly' ? r.monthDay : null, startDate: r.startDate, endDate: r.endDate };
}

const firstIssue = (e: z.ZodError, fallback: string) => {
  const m = e.issues[0]?.message;
  return m && !/^Invalid|^Too|^Unrecognized|^Expected/.test(m) ? m : fallback;
};

/** Copie non ancora usate (aperte, non rimandate): si possono buttare e rigenerare. */
const unusedCopies = (userId: string, ruleId: string) =>
  and(eq(dailyTasks.userId, userId), eq(dailyTasks.recurringId, ruleId), eq(dailyTasks.isCompleted, false), isNull(dailyTasks.rolledOverTo));

/**
 * Attività ricorrenti: regole personali (ogni giorno, certi giorni della settimana, un giorno del mese).
 * Le copie dei singoli giorni le crea ensureRecurring quando quei giorni vengono mostrati.
 */
export async function recurringRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/recurring', { preHandler: requireAuth }, async (req) => ({
    rules: await db
      .select(columns)
      .from(recurringTasks)
      .where(eq(recurringTasks.userId, req.user!.id))
      .orderBy(asc(sql`lower(${recurringTasks.title})`), asc(recurringTasks.createdAt)),
  }));

  app.post('/api/recurring', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error, 'Attività ricorrente non valida') });
    const { title, ...rest } = parsed.data;
    const rule = normalize({ weekdays: [], monthDay: null, endDate: null, ...rest });
    if (typeof rule === 'string') return reply.code(400).send({ error: rule });
    const userId = req.user!.id;
    const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(recurringTasks).where(eq(recurringTasks.userId, userId));
    if (n >= MAX_RULES) return reply.code(409).send({ error: `Al massimo ${MAX_RULES} attività ricorrenti` });
    const [created] = await db.insert(recurringTasks).values({ userId, title, ...rule }).returning(columns);
    return reply.code(201).send({ rule: created });
  });

  app.patch<{ Params: { id: string } }>('/api/recurring/:id', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success || !z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: parsed.success ? 'Richiesta non valida' : firstIssue(parsed.error, 'Richiesta non valida') });
    const userId = req.user!.id;
    const [current] = await db.select(columns).from(recurringTasks).where(and(eq(recurringTasks.userId, userId), eq(recurringTasks.id, req.params.id)));
    if (!current) return reply.code(404).send({ error: 'Attività ricorrente non trovata' });
    const { title = current.title, ...rest } = parsed.data;
    const rule = normalize({ ...current, ...rest });
    if (typeof rule === 'string') return reply.code(400).send({ error: rule });
    const today = todayInTz();
    const updated = await db.transaction(async (tx) => {
      const [r] = await tx
        .update(recurringTasks)
        .set({ title, ...rule, updatedAt: sql`now()` })
        .where(and(eq(recurringTasks.userId, userId), eq(recurringTasks.id, req.params.id)))
        .returning(columns);
      // Da oggi in poi le copie non ancora usate seguono la regola nuova: si ricreano alla prossima lettura.
      await tx.delete(dailyTasks).where(and(unusedCopies(userId, req.params.id), gte(dailyTasks.pageDate, today)));
      return r;
    });
    return { rule: updated };
  });

  app.delete<{ Params: { id: string } }>('/api/recurring/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const userId = req.user!.id;
    const removed = await db.transaction(async (tx) => {
      // Le copie aperte spariscono (altrimenti diventerebbero attività normali da importare);
      // quelle spuntate o rimandate restano come storia, staccate dalla regola.
      await tx.delete(dailyTasks).where(unusedCopies(userId, req.params.id));
      return tx.delete(recurringTasks).where(and(eq(recurringTasks.userId, userId), eq(recurringTasks.id, req.params.id))).returning({ id: recurringTasks.id });
    });
    if (!removed.length) return reply.code(404).send({ error: 'Attività ricorrente non trovata' });
    return { ok: true };
  });
}
