import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { db } from '../db/client.js';
import { APP_TZ, addDaysISO, zonedDateISO, zonedParts } from '../lib/tz.js';
import { sendToUser, type PushPayload } from './push.js';
import { sendFallback } from './reminders.js';

/**
 * Avvisi automatici (oltre ai promemoria):
 * - riepilogo mattutino delle attività che scadono oggi o sono già scadute, all'ora scelta da ognuno;
 * - voci aggiunte da un familiare a una lista condivisa, raccolte in una notifica sola.
 */

type Sender = (userId: string, payload: PushPayload, log?: FastifyBaseLogger) => Promise<number>;
let send: Sender = sendToUser;
let fallback: typeof sendFallback = sendFallback;
/** Solo per i test: sostituisce l'invio vero (push e canale di riserva). */
export function setSenderForTests(s: Sender | null, f?: typeof sendFallback | null): void {
  send = s ?? sendToUser;
  fallback = f ?? sendFallback;
}

// ---- Scadenze del mattino ------------------------------------------------------------------------

export interface DueTask {
  title: string;
  dueDate: string;
}

const fmtShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const short = (iso: string) => fmtShort.format(new Date(`${iso}T00:00:00Z`)).replace('.', '');

/** "Pagare la bolletta (scaduta ieri) · Dentista" + titolo con i conteggi; null se non c'è niente. */
export function dueDigestText(tasks: DueTask[], today: string, max = 4): { title: string; body: string } | null {
  if (!tasks.length) return null;
  const overdue = tasks.filter((t) => t.dueDate < today).length;
  const dueToday = tasks.length - overdue;
  const title =
    overdue && dueToday
      ? `📅 Scadenze: ${dueToday} oggi, ${overdue} ${overdue === 1 ? 'scaduta' : 'scadute'}`
      : overdue
        ? `⏰ ${overdue === 1 ? 'Un’attività scaduta' : `${overdue} attività scadute`}`
        : `📅 ${dueToday === 1 ? 'Scade oggi' : `${dueToday} attività scadono oggi`}`;
  const yesterday = addDaysISO(today, -1);
  const label = (t: DueTask) =>
    t.dueDate >= today ? t.title : `${t.title} (scaduta ${t.dueDate === yesterday ? 'ieri' : `il ${short(t.dueDate)}`})`;
  // Prima quelle di oggi, poi le scadute dalla più recente.
  const sorted = [...tasks].sort((a, b) => Number(a.dueDate < today) - Number(b.dueDate < today) || b.dueDate.localeCompare(a.dueDate));
  const shown = sorted.slice(0, max).map(label);
  const more = tasks.length - shown.length;
  return { title, body: shown.join(' · ') + (more ? ` · e altre ${more}` : '') };
}

/** "HH:MM" e data di oggi nel fuso dell'agenda. */
export function localClock(now: Date, tz = APP_TZ): { today: string; hhmm: string } {
  const p = zonedParts(now, tz);
  return { today: zonedDateISO(now, tz), hhmm: `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}` };
}

/**
 * Ora del riepilogo cambiata: se è già passata oggi non parte subito (sarebbe una sorpresa) ma da
 * domani, e la data va segnata come "già inviato oggi". Altrimenti null: la data resta com'era
 * (chi l'ha già ricevuto stamattina e sposta l'ora più avanti non lo riceve due volte).
 */
export function sentOnAfterChange(time: string | null, now = new Date()): string | null {
  const { today, hhmm } = localClock(now);
  return time && time <= hhmm ? today : null;
}

let digestRunning = false;

/**
 * Cron ogni minuto: a chi ha raggiunto la sua ora e oggi non l'ha ancora ricevuto, invia il riepilogo.
 * La riga viene "prenotata" (UPDATE … RETURNING) prima dell'invio: mai due riepiloghi nello stesso giorno.
 * Niente notifica se non c'è niente in scadenza.
 */
export async function processDueDigests(log: FastifyBaseLogger, now = new Date()): Promise<number> {
  if (digestRunning) return 0;
  digestRunning = true;
  let sent = 0;
  try {
    const { today, hhmm } = localClock(now);
    // Chi non ha mai aperto le impostazioni non ha ancora la riga: vale il predefinito (08:00),
    // a partire da domani (un nuovo familiare non riceve un riepilogo a metà pomeriggio).
    await db.execute(sql`INSERT INTO user_settings (user_id, due_digest_sent_on) SELECT id, ${today} FROM users ON CONFLICT DO NOTHING`);
    const due = await db.execute<{ user_id: string }>(sql`
      UPDATE user_settings SET due_digest_sent_on = ${today}
      WHERE due_digest_time IS NOT NULL AND due_digest_time <= ${hhmm}
        AND (due_digest_sent_on IS NULL OR due_digest_sent_on < ${today})
      RETURNING user_id`);
    for (const { user_id: userId } of due) {
      try {
        const rows = await db.execute<{ title: string; due_date: string }>(sql`
          SELECT title, due_date::text FROM daily_tasks
          WHERE user_id = ${userId} AND NOT is_completed AND rolled_over_to IS NULL
            AND due_date IS NOT NULL AND due_date <= ${today}
            AND (recurring_id IS NULL OR page_date = ${today})
          ORDER BY due_date DESC, page_date, position
          LIMIT 50`);
        const text = dueDigestText([...rows].map((r) => ({ title: r.title, dueDate: r.due_date })), today);
        if (!text) continue;
        const url = `/day/${today}`;
        const delivered = await send(userId, { ...text, url, tag: `due-${today}` }, log);
        if (!delivered) {
          const base = process.env.PUBLIC_URL?.replace(/\/$/, '');
          await fallback(userId, `${text.title}\n${text.body.replaceAll(' · ', '\n')}${base ? `\n${base}${url}` : ''}`, log);
        }
        sent++;
      } catch (e) {
        log.error({ userId, err: (e as Error).message }, 'Riepilogo delle scadenze non riuscito');
      }
    }
  } finally {
    digestRunning = false;
  }
  return sent;
}

// ---- Liste condivise ------------------------------------------------------------------------------

/** Attesa dopo l'ultima voce aggiunta prima di avvisare (chi scrive la spesa ne aggiunge diverse di fila). */
export const LIST_QUIET_MS = 60_000;
/** Comunque non oltre: chi aggiunge voci per dieci minuti non tiene gli altri all'oscuro. */
export const LIST_MAX_WAIT_MS = 5 * 60_000;

interface Pending {
  listId: string;
  actorId: string;
  itemIds: Set<string>;
  firstAt: number;
  timer: NodeJS.Timeout;
}
const pending = new Map<string, Pending>();
let listLog: FastifyBaseLogger | undefined;

/** "Anna ha aggiunto latte, pane e uova" (oltre `max` voci: "… e altre 3"). */
export function listAddedText(actor: string, titles: string[], max = 4): string {
  const shown = titles.slice(0, max);
  const more = titles.length - shown.length;
  const joined = more
    ? `${shown.join(', ')} e ${more === 1 ? 'un’altra' : `altre ${more}`}`
    : shown.length > 1
      ? `${shown.slice(0, -1).join(', ')} e ${shown.at(-1)}`
      : (shown[0] ?? '');
  return `${actor} ha aggiunto ${joined}`;
}

/**
 * Voci nuove in una lista: avvisa gli altri membri dopo un attimo di calma, in una notifica sola.
 * In memoria: un riavvio nel minuto d'attesa perde l'avviso (le voci restano nella lista).
 */
export function noteListAdditions(listId: string, actorId: string, itemIds: string[], log?: FastifyBaseLogger): void {
  if (!itemIds.length) return;
  if (log) listLog = log;
  const key = `${listId}:${actorId}`;
  const now = Date.now();
  const p = pending.get(key);
  if (p) clearTimeout(p.timer);
  const entry: Pending = p ?? { listId, actorId, itemIds: new Set(), firstAt: now, timer: undefined as unknown as NodeJS.Timeout };
  for (const id of itemIds) entry.itemIds.add(id);
  const wait = Math.max(0, Math.min(LIST_QUIET_MS, entry.firstAt + LIST_MAX_WAIT_MS - now));
  entry.timer = setTimeout(() => void flushList(key), wait);
  entry.timer.unref();
  pending.set(key, entry);
}

async function flushList(key: string): Promise<number> {
  const p = pending.get(key);
  if (!p) return 0;
  pending.delete(key);
  clearTimeout(p.timer);
  try {
    const ids = [...p.itemIds];
    // Solo le voci ancora da prendere: quelle già spuntate o tolte nel frattempo non interessano.
    const items = await db.execute<{ title: string }>(sql`
      SELECT title FROM list_items
      WHERE list_id = ${p.listId} AND id = ANY(${`{${ids.join(',')}}`}::uuid[]) AND NOT is_checked AND NOT removed
      ORDER BY position`);
    if (!items.length) return 0;
    const [info] = await db.execute<{ name: string; icon: string; actor: string }>(sql`
      SELECT l.name, l.icon, u.display_name AS actor FROM lists l, users u WHERE l.id = ${p.listId} AND u.id = ${p.actorId}`);
    if (!info) return 0;
    const targets = await db.execute<{ user_id: string }>(sql`
      SELECT m.user_id FROM list_members m LEFT JOIN user_settings s ON s.user_id = m.user_id
      WHERE m.list_id = ${p.listId} AND m.user_id <> ${p.actorId} AND NOT m.muted AND coalesce(s.notify_lists, true)`);
    const payload: PushPayload = {
      title: `${info.icon} ${info.name}`,
      body: listAddedText(info.actor, [...items].map((i) => i.title)),
      url: `/lists/${p.listId}`,
      tag: `list-${p.listId}`,
    };
    let n = 0;
    for (const t of targets) n += (await send(t.user_id, payload, listLog)) > 0 ? 1 : 0;
    return n;
  } catch (e) {
    listLog?.error({ list: p.listId, err: (e as Error).message }, 'Notifica della lista non riuscita');
    return 0;
  }
}

/** Invia subito gli avvisi in attesa (test, e allo spegnimento del server). */
export async function flushListNotifications(): Promise<number> {
  let n = 0;
  for (const key of [...pending.keys()]) n += await flushList(key);
  return n;
}
