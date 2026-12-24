import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { db } from '../db/client.js';
import { requireAuth } from '../auth/plugin.js';
import { todayInTz } from '../lib/tz.js';

/** Libreria: un volume per anno, con statistiche (pagine scritte · attività completate). */
export async function libraryRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/library', { preHandler: requireAuth }, async (req) => {
    const userId = req.user!.id;
    const rows = await db.execute<{ year: number; pages: number; done: number; open: number }>(sql`
      WITH p AS (
        SELECT EXTRACT(YEAR FROM page_date)::int AS year, count(*)::int AS pages
        FROM daily_pages WHERE user_id = ${userId} AND content_text <> '' GROUP BY 1
      ), t AS (
        SELECT EXTRACT(YEAR FROM page_date)::int AS year,
               count(*) FILTER (WHERE is_completed)::int AS done,
               count(*) FILTER (WHERE NOT is_completed AND rolled_over_to IS NULL)::int AS open
        FROM daily_tasks WHERE user_id = ${userId} GROUP BY 1
      )
      SELECT coalesce(p.year, t.year) AS year, coalesce(p.pages, 0) AS pages,
             coalesce(t.done, 0) AS done, coalesce(t.open, 0) AS open
      FROM p FULL OUTER JOIN t ON t.year = p.year
      ORDER BY 1 DESC`);
    const currentYear = Number(todayInTz().slice(0, 4));
    const volumes = [...rows];
    if (!volumes.some((v) => v.year === currentYear)) volumes.unshift({ year: currentYear, pages: 0, done: 0, open: 0 });
    volumes.sort((a, b) => b.year - a.year);
    return { volumes };
  });

  /** Indice di un volume: giorni scritti per mese (per l'indice dei 12 mesi). */
  app.get<{ Params: { year: string } }>('/api/library/:year', { preHandler: requireAuth }, async (req, reply) => {
    const year = Number(req.params.year);
    if (!Number.isInteger(year) || year < 1900 || year > 2200) return reply.code(400).send({ error: 'Anno non valido' });
    const rows = await db.execute<{ date: string }>(sql`
      SELECT to_char(page_date, 'YYYY-MM-DD') AS date FROM daily_pages
      WHERE user_id = ${req.user!.id} AND content_text <> ''
        AND page_date >= make_date(${year}, 1, 1) AND page_date < make_date(${year + 1}, 1, 1)
      ORDER BY page_date`);
    const [stats] = await db.execute<{ done: number; total: number }>(sql`
      SELECT count(*) FILTER (WHERE is_completed)::int AS done, count(*)::int AS total
      FROM daily_tasks WHERE user_id = ${req.user!.id}
        AND page_date >= make_date(${year}, 1, 1) AND page_date < make_date(${year + 1}, 1, 1)`);
    return { year, dates: [...rows].map((r) => r.date), tasksDone: stats?.done ?? 0 };
  });
}
