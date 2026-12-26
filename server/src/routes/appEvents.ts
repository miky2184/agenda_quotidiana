import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { addDaysISO } from '../lib/tz.js';
import { localParts, localToUtc } from '../lib/eventTime.js';
import { createFeedToken, icsForToken, scheduleAlert } from '../services/appEvents.js';
import { originOf, publish } from '../services/live.js';

/**
 * Eventi creati nell'app (`/api/calendar/events`): li modifica ed elimina solo chi li ha creati;
 * chi li riceve in condivisione li vede, ne riceve l'avviso e può toglierli dalla sua agenda.
 */

export const EVENT_COLORS = ['#2F6F5E', '#7A283B', '#2E5C8A', '#B7791F', '#6B4C9A', '#4A5568'] as const;
export const ALERT_MINUTES = [0, 5, 15, 30, 60, 120, 1440, 2880, 10080] as const;

const isoDate = z.string().refine((s) => parseISODate(s) !== null, 'Data non valida');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Ora non valida');

const eventSchema = z
  .object({
    title: z.string().trim().min(1, 'Dai un titolo all’evento').max(200, 'Titolo troppo lungo'),
    location: z.string().trim().max(200, 'Luogo troppo lungo').default(''),
    notes: z.string().trim().max(2000, 'Note troppo lunghe').default(''),
    allDay: z.boolean().default(false),
    startDate: isoDate,
    startTime: hhmm.nullish(),
    endDate: isoDate.nullish(),
    endTime: hhmm.nullish(),
    recurrence: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly']).default('none'),
    until: isoDate.nullish(),
    alertMinutes: z
      .number()
      .int()
      .refine((n) => (ALERT_MINUTES as readonly number[]).includes(n), 'Avviso non valido')
      .nullish(),
    color: z.enum(EVENT_COLORS).default(EVENT_COLORS[0]),
    memberIds: z.array(z.uuid()).max(50).default([]),
  })
  .strict();

type EventInput = z.infer<typeof eventSchema>;

/** Input del modulo → istanti da salvare (tutto il giorno: mezzanotte UTC, fine esclusa). */
export function toTiming(d: EventInput): { startAt: Date; endAt: Date } | { error: string } {
  const endDate = d.endDate ?? d.startDate;
  if (endDate < d.startDate) return { error: 'La fine viene prima dell’inizio' };
  if (d.until && d.until < d.startDate) return { error: 'La ripetizione finisce prima dell’evento' };
  if (d.allDay) {
    const startAt = new Date(`${d.startDate}T00:00:00Z`);
    const endAt = new Date(`${addDaysISO(endDate, 1)}T00:00:00Z`);
    return { startAt, endAt };
  }
  if (!d.startTime) return { error: 'Indica l’ora di inizio' };
  const startAt = localToUtc(d.startDate, d.startTime);
  // Senza ora di fine: un'ora dopo l'inizio, come nei calendari.
  const endAt = d.endTime ? localToUtc(endDate, d.endTime) : new Date(startAt.getTime() + 3600_000);
  if (endAt < startAt) return { error: 'La fine viene prima dell’inizio' };
  if (endAt.getTime() - startAt.getTime() > 366 * 86_400_000) return { error: 'Un evento dura al massimo un anno' };
  return { startAt, endAt };
}

interface Stored {
  id: string;
  owner_id: string;
  owner_name: string;
  title: string;
  location: string;
  notes: string;
  start_at: Date;
  end_at: Date;
  all_day: boolean;
  recurrence: string;
  until: string | null;
  alert_minutes: number | null;
  color: string;
  members: { id: string; displayName: string }[];
  [k: string]: unknown;
}

/** Evento come lo vede il modulo: date e ore locali, membri, chi l'ha creato. */
function present(e: Stored, me: string) {
  const s = new Date(e.start_at);
  const en = new Date(e.end_at);
  const start = e.all_day ? { date: s.toISOString().slice(0, 10), time: null } : localParts(s);
  const end = e.all_day ? { date: addDaysISO(en.toISOString().slice(0, 10), -1), time: null } : localParts(en);
  return {
    id: e.id,
    title: e.title,
    location: e.location,
    notes: e.notes,
    allDay: e.all_day,
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
    recurrence: e.recurrence,
    until: e.until,
    alertMinutes: e.alert_minutes,
    color: e.color,
    ownerId: e.owner_id,
    ownerName: e.owner_name,
    isOwner: e.owner_id === me,
    members: e.members,
  };
}

async function load(id: string, me: string): Promise<Stored | null> {
  const [e] = await db.execute<Stored>(sql`
    SELECT e.id, e.owner_id, u.display_name AS owner_name, e.title, e.location, e.notes, e.start_at, e.end_at, e.all_day,
           e.recurrence, e.until::text AS until, e.alert_minutes, e.color,
           (SELECT coalesce(json_agg(json_build_object('id', mu.id, 'displayName', mu.display_name) ORDER BY mu.display_name), '[]'::json)
              FROM app_event_members m JOIN users mu ON mu.id = m.user_id WHERE m.event_id = e.id) AS members
    FROM app_events e JOIN users u ON u.id = e.owner_id
    WHERE e.id = ${id}
      AND (e.owner_id = ${me} OR EXISTS (SELECT 1 FROM app_event_members m WHERE m.event_id = e.id AND m.user_id = ${me}))`);
  return e ?? null;
}

const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? 'Evento non valido';
const uuid = z.uuid();

export async function appEventRoutes(app: FastifyInstance): Promise<void> {
  /** Avvisa in tempo reale chi vede l'evento (prima e dopo la modifica). */
  const notify = (req: FastifyRequest, userIds: string[]) => publish([...new Set(userIds)], { type: 'events' }, originOf(req));
  const memberIds = async (id: string) =>
    [...(await db.execute<{ user_id: string }>(sql`SELECT user_id FROM app_event_members WHERE event_id = ${id}`))].map((r) => r.user_id);

  /** Solo familiari veri (gli utenti dell'istanza), mai il proprietario stesso. */
  const validMembers = async (ids: string[], owner: string) => {
    const wanted = [...new Set(ids)].filter((id) => id !== owner);
    if (!wanted.length) return [];
    const rows = await db.execute<{ id: string }>(sql`SELECT id FROM users WHERE id = ANY(${`{${wanted.join(',')}}`}::uuid[])`);
    return [...rows].map((r) => r.id);
  };

  app.get<{ Params: { id: string } }>('/api/calendar/events/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const e = await load(req.params.id, req.user!.id);
    if (!e) return reply.code(404).send({ error: 'Evento non trovato' });
    return { event: present(e, req.user!.id) };
  });

  const save = async (req: FastifyRequest, id: string | null) => {
    const parsed = eventSchema.safeParse(req.body);
    if (!parsed.success) return { code: 400, body: { error: firstIssue(parsed.error) } };
    const d = parsed.data;
    const t = toTiming(d);
    if ('error' in t) return { code: 400, body: { error: t.error } };
    const me = req.user!.id;
    const members = await validMembers(d.memberIds, me);
    const before = id ? await memberIds(id) : [];
    const values = sql`${d.title}, ${d.location}, ${d.notes}, ${t.startAt.toISOString()}::timestamptz, ${t.endAt.toISOString()}::timestamptz,
      ${d.allDay}, ${d.recurrence}, ${d.recurrence === 'none' ? null : (d.until ?? null)}::date, ${d.alertMinutes ?? null}::int, ${d.color}`;
    const eventId = await db.transaction(async (tx) => {
      let eid = id;
      if (eid) {
        const up = await tx.execute(sql`
          UPDATE app_events SET (title, location, notes, start_at, end_at, all_day, recurrence, until, alert_minutes, color) = (${values}),
                 updated_at = now()
          WHERE id = ${eid} AND owner_id = ${me} RETURNING id`);
        if (!up.length) return null;
        await tx.execute(sql`DELETE FROM app_event_members WHERE event_id = ${eid}`);
      } else {
        const [row] = await tx.execute<{ id: string }>(sql`
          INSERT INTO app_events (owner_id, title, location, notes, start_at, end_at, all_day, recurrence, until, alert_minutes, color)
          VALUES (${me}, ${values}) RETURNING id`);
        eid = row!.id;
      }
      for (const m of members) await tx.execute(sql`INSERT INTO app_event_members (event_id, user_id) VALUES (${eid}, ${m})`);
      return eid;
    });
    if (!eventId) return { code: 404, body: { error: 'Evento non trovato o non tuo' } };
    await scheduleAlert(eventId);
    notify(req, [me, ...before, ...members]);
    return { code: id ? 200 : 201, body: { event: present((await load(eventId, me))!, me) } };
  };

  app.post('/api/calendar/events', { preHandler: requireAuth }, async (req, reply) => {
    const r = await save(req, null);
    return reply.code(r.code).send(r.body);
  });

  app.put<{ Params: { id: string } }>('/api/calendar/events/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const r = await save(req, req.params.id);
    return reply.code(r.code).send(r.body);
  });

  app.delete<{ Params: { id: string } }>('/api/calendar/events/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const me = req.user!.id;
    const before = await memberIds(req.params.id);
    const gone = await db.execute(sql`DELETE FROM app_events WHERE id = ${req.params.id} AND owner_id = ${me} RETURNING id`);
    if (!gone.length) return reply.code(404).send({ error: 'Evento non trovato o non tuo' });
    notify(req, [me, ...before]);
    return { ok: true };
  });

  /** Chi ha ricevuto l'evento in condivisione lo toglie dalla sua agenda (per tutti resta). */
  app.post<{ Params: { id: string } }>('/api/calendar/events/:id/leave', { preHandler: requireAuth }, async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const me = req.user!.id;
    const gone = await db.execute<{ owner_id: string }>(sql`
      DELETE FROM app_event_members m USING app_events e
      WHERE m.event_id = ${req.params.id} AND m.user_id = ${me} AND e.id = m.event_id RETURNING e.owner_id`);
    if (!gone.length) return reply.code(404).send({ error: 'Evento non trovato' });
    notify(req, [me, gone[0]!.owner_id]);
    return { ok: true };
  });

  // ---- Link .ics personale (Calendario dell'iPhone, Google Calendar…) ----
  app.get('/api/calendar/ics-link', { preHandler: requireAuth }, async (req) => {
    const [t] = await db.execute<{ token_hint: string; created_at: string; last_used_at: string | null }>(sql`
      SELECT token_hint, created_at, last_used_at FROM event_feed_tokens WHERE user_id = ${req.user!.id}`);
    return { link: t ? { hint: t.token_hint, createdAt: t.created_at, lastUsedAt: t.last_used_at } : null };
  });

  app.post('/api/calendar/ics-link', { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req) => {
    const token = await createFeedToken(req.user!.id);
    return { path: `/api/calendar/ics/${token}.ics` };
  });

  app.delete('/api/calendar/ics-link', { preHandler: requireAuth }, async (req) => {
    await db.execute(sql`DELETE FROM event_feed_tokens WHERE user_id = ${req.user!.id}`);
    return { ok: true };
  });

  /** Pubblico: il codice nel link è la chiave (i calendari non sanno fare login). */
  app.get<{ Params: { token: string } }>(
    '/api/calendar/ics/:token',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const token = req.params.token.replace(/\.ics$/, '');
      if (!/^cal_[A-Za-z0-9_-]{32}$/.test(token)) return reply.code(404).send('Calendario non trovato');
      const body = await icsForToken(token);
      if (!body) return reply.code(404).send('Calendario non trovato');
      return reply
        .header('Content-Type', 'text/calendar; charset=utf-8')
        .header('Content-Disposition', 'inline; filename="agenda.ics"')
        .header('Cache-Control', 'private, max-age=300')
        .send(body);
    },
  );
}
