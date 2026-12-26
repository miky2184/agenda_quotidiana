import { and, eq, sql } from 'drizzle-orm';
import { withAppEvents } from '../services/appEvents.js';
import type { FastifyInstance } from 'fastify';
import { db } from '../db/client.js';
import { frasiDelGiorno, santiDelGiorno, userSettings } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { APP_TZ, todayInTz } from '../lib/tz.js';
import { geocode, weatherForPage } from '../services/weather.js';

/**
 * Contesto della giornata (pagina sinistra): santo, frase, meteo ed eventi dei calendari .ics.
 * Santo/frase/meteo rispettano le preferenze dell'utente.
 */
export async function dailyContextRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { date: string } }>('/api/daily-context/:date', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = parseISODate(req.params.date);
    if (!parsed) return reply.code(400).send({ error: 'Data non valida (YYYY-MM-DD)' });
    const { month, day } = parsed;
    const date = req.params.date;
    const userId = req.user!.id;

    const [settings] = await db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1);
    const showSaint = settings?.showSaint ?? true;
    const showQuote = settings?.showQuote ?? true;
    const showWeather = settings?.showWeather ?? true;

    const [saintRows, quoteRows, weather, events] = await Promise.all([
      showSaint ? db.select().from(santiDelGiorno).where(and(eq(santiDelGiorno.month, month), eq(santiDelGiorno.day, day))) : [],
      showQuote ? db.select().from(frasiDelGiorno).where(and(eq(frasiDelGiorno.month, month), eq(frasiDelGiorno.day, day))) : [],
      showWeather
        ? weatherForPage(userId, date, {
            fetchIfMissing: date === todayInTz(),
            lat: settings?.weatherLat ?? null,
            lon: settings?.weatherLon ?? null,
          }).catch((e) => {
            req.log.warn({ err: (e as Error).message }, 'meteo non disponibile');
            return null;
          })
        : null,
      withAppEvents(db.execute<{
        id: string; summary: string; start_at: string; end_at: string; is_all_day: boolean; color: string; feed_name: string;
      }>(sql`
        SELECT e.id, e.summary, e.start_at, e.end_at, e.is_all_day, f.color, f.name AS feed_name
        FROM calendar_events e
        JOIN calendar_feeds f ON f.id = e.feed_id AND f.user_id = e.user_id
        WHERE e.user_id = ${userId}
          AND (
            (e.is_all_day AND (e.start_at AT TIME ZONE 'UTC')::date <= ${date}::date
                          AND (e.end_at AT TIME ZONE 'UTC')::date > ${date}::date)
            OR (NOT e.is_all_day
                AND e.start_at < ((${date}::date + 1)::timestamp AT TIME ZONE ${APP_TZ})
                AND (e.end_at > (${date}::date::timestamp AT TIME ZONE ${APP_TZ})
                     OR e.start_at >= (${date}::date::timestamp AT TIME ZONE ${APP_TZ})))
          )
        ORDER BY e.is_all_day DESC, e.start_at ASC
        LIMIT 100`), userId, date, date),
    ]);

    return {
      date,
      saint: saintRows[0]?.saintName ?? null,
      quote: quoteRows[0] ? { text: quoteRows[0].quote, author: quoteRows[0].author } : null,
      weather: weather ? { ...weather, city: settings?.weatherCity ?? null } : null,
      events: [...events].map((e) => ({
        id: e.id,
        summary: e.summary,
        start: new Date(e.start_at).toISOString(),
        end: new Date(e.end_at).toISOString(),
        allDay: e.is_all_day,
        color: e.color,
        calendar: e.feed_name,
        // Eventi creati nell'app: si aprono e (se tuoi) si modificano.
        ...('event_id' in e && e.event_id ? { eventId: e.event_id, location: e.location ?? '', owned: !!e.owned } : {}),
      })),
    };
  });

  /** Ricerca località per il meteo (proxy verso il geocoding Open-Meteo). */
  app.get<{ Querystring: { q?: string } }>(
    '/api/geocode',
    { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const q = (req.query.q ?? '').trim().slice(0, 80);
      if (q.length < 2) return { results: [] };
      try {
        return { results: await geocode(q) };
      } catch {
        return reply.code(502).send({ error: 'Servizio di ricerca località non disponibile' });
      }
    },
  );
}
