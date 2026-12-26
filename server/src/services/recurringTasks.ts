import { and, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { recurringTasks } from '../db/schema.js';
import { addDaysISO } from '../lib/tz.js';

type Tx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Attività ricorrenti. La regola sta in `recurring_tasks`; la copia di un giorno è una riga normale di
 * `daily_tasks` con `recurring_id`, creata solo quando quel giorno viene mostrato (pagina, viste
 * settimana/mese, Da fare): niente copie per i giorni che nessuno apre, niente arretrati.
 * Una copia non spuntata nel suo giorno si chiude da sola: resta lì, ma non finisce tra le attività
 * aperte né nel banner "Importa".
 */
export interface RecurrenceRule {
  frequency: 'daily' | 'weekly' | 'monthly';
  /** weekly: 1 = lunedì … 7 = domenica. */
  weekdays: number[];
  /** monthly: giorno del mese; nei mesi più corti cade l'ultimo giorno. */
  monthDay: number | null;
  startDate: string;
  endDate: string | null;
  skipDates: string[];
}

/** Posizione delle copie ricorrenti nell'elenco del giorno: dopo le #todo, prima delle manuali. */
export const RECURRING_POSITION = 500;
/** Al massimo quanti giorni per volta (le viste arrivano a 42). */
const MAX_RANGE_DAYS = 62;

function parts(iso: string): [number, number, number] {
  return iso.split('-').map(Number) as [number, number, number];
}

export function isoWeekday(iso: string): number {
  const [y, m, d] = parts(iso);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
}

/** La regola prevede una copia in questo giorno? */
export function occursOn(rule: RecurrenceRule, date: string): boolean {
  if (date < rule.startDate || (rule.endDate && date > rule.endDate) || rule.skipDates.includes(date)) return false;
  if (rule.frequency === 'daily') return true;
  if (rule.frequency === 'weekly') return rule.weekdays.includes(isoWeekday(date));
  const [y, m, d] = parts(date);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d === Math.min(rule.monthDay ?? 1, last);
}

/** Giorni dell'intervallo (estremi inclusi) in cui la regola prevede una copia. */
export function occurrencesBetween(rule: RecurrenceRule, from: string, to: string): string[] {
  const out: string[] = [];
  let d = from < rule.startDate ? rule.startDate : from;
  for (let i = 0; d <= to && i < MAX_RANGE_DAYS; i++, d = addDaysISO(d, 1)) {
    if (occursOn(rule, d)) out.push(d);
  }
  return out;
}

/**
 * Crea (se mancano) le copie delle attività ricorrenti dell'utente nei giorni indicati.
 * Idempotente: l'indice unico (recurring_id, page_date) impedisce i doppioni anche in concorrenza.
 */
export async function ensureRecurring(tx: Tx, userId: string, from: string, to: string): Promise<void> {
  const rules = await tx
    .select()
    .from(recurringTasks)
    .where(
      and(
        eq(recurringTasks.userId, userId),
        lte(recurringTasks.startDate, to),
        or(isNull(recurringTasks.endDate), gte(recurringTasks.endDate, from)),
      ),
    );
  const ids: string[] = [];
  const dates: string[] = [];
  for (const r of rules) {
    for (const date of occurrencesBetween(r, from, to)) {
      ids.push(r.id);
      dates.push(date);
    }
  }
  if (!ids.length) return;
  // id e date hanno solo caratteri sicuri: letterali di array Postgres.
  await tx.execute(sql`
    INSERT INTO daily_tasks (user_id, page_date, title, position, recurring_id)
    SELECT ${userId}, x.d, r.title, ${RECURRING_POSITION}, r.id
    FROM unnest(${`{${ids.join(",")}}`}::uuid[], ${`{${dates.join(",")}}`}::date[]) AS x(id, d)
    JOIN recurring_tasks r ON r.id = x.id
    ON CONFLICT (recurring_id, page_date) WHERE recurring_id IS NOT NULL DO NOTHING`);
}
