import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { db } from '../db/client.js';
import { frasiDelGiorno, santiDelGiorno, userSettings } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Santo e frase del giorno (tabelle statiche condivise), rispettando le preferenze dell'utente. */
export async function dailyContextRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { date: string } }>('/api/daily-context/:date', { preHandler: requireAuth }, async (req, reply) => {
    const m = DATE_RE.exec(req.params.date);
    const d = m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)) : null;
    if (!m || !d || d.getUTCMonth() !== +m[2]! - 1 || d.getUTCDate() !== +m[3]!) {
      return reply.code(400).send({ error: 'Data non valida (YYYY-MM-DD)' });
    }
    const month = +m[2]!;
    const day = +m[3]!;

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
