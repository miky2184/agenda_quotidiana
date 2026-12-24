import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { db } from '../db/client.js';
import { frasiDelGiorno, santiDelGiorno, userSettings } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';


/** Santo e frase del giorno (tabelle statiche condivise), rispettando le preferenze dell'utente. */
export async function dailyContextRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { date: string } }>('/api/daily-context/:date', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = parseISODate(req.params.date);
    if (!parsed) return reply.code(400).send({ error: 'Data non valida (YYYY-MM-DD)' });
    const { month, day } = parsed;

    const [settings] = await db.select().from(userSettings).where(eq(userSettings.userId, req.user!.id)).limit(1);
    const showSaint = settings?.showSaint ?? true;
    const showQuote = settings?.showQuote ?? true;

    const [saint] = showSaint
      ? await db.select().from(santiDelGiorno).where(and(eq(santiDelGiorno.month, month), eq(santiDelGiorno.day, day)))
      : [];
    const [quote] = showQuote
      ? await db.select().from(frasiDelGiorno).where(and(eq(frasiDelGiorno.month, month), eq(frasiDelGiorno.day, day)))
      : [];

    return {
      date: req.params.date,
      saint: saint?.saintName ?? null,
      quote: quote ? { text: quote.quote, author: quote.author } : null,
    };
  });
}
