import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { userSettings } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { todayInTz } from '../lib/tz.js';
import { resetWeather } from '../services/weather.js';

/** Campi esposti al client (i token Telegram non escono mai in chiaro). */
const publicColumns = {
  theme: userSettings.theme,
  paperStyle: userSettings.paperStyle,
  showSaint: userSettings.showSaint,
  showQuote: userSettings.showQuote,
  showWeather: userSettings.showWeather,
  weatherCity: userSettings.weatherCity,
  weatherLat: userSettings.weatherLat,
  weatherLon: userSettings.weatherLon,
  updatedAt: userSettings.updatedAt,
};

const patchSchema = z
  .object({
    theme: z.enum(['classic', 'minimal', 'dark']),
    paperStyle: z.enum(['lined', 'dotted', 'plain']),
    showSaint: z.boolean(),
    showQuote: z.boolean(),
    showWeather: z.boolean(),
    weatherCity: z.string().trim().min(1).max(100),
    weatherLat: z.number().min(-90).max(90),
    weatherLon: z.number().min(-180).max(180),
  })
  .partial()
  .strict()
  .refine((s) => (s.weatherLat === undefined) === (s.weatherLon === undefined), 'Latitudine e longitudine vanno insieme');

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/settings', { preHandler: requireAuth }, async (req) => {
    const userId = req.user!.id;
    // Le impostazioni nascono alla registrazione; l'upsert copre eventuali utenti creati a mano.
    await db.insert(userSettings).values({ userId }).onConflictDoNothing();
    const [settings] = await db.select(publicColumns).from(userSettings).where(eq(userSettings.userId, userId));
    return { settings };
  });

  app.patch('/api/settings', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Impostazioni non valide' });
    const userId = req.user!.id;
    await db.insert(userSettings).values({ userId }).onConflictDoNothing();
    const [settings] = await db
      .update(userSettings)
      .set({ ...parsed.data, updatedAt: sql`now()` })
      .where(eq(userSettings.userId, userId))
      .returning(publicColumns);
    if (parsed.data.weatherLat !== undefined) await resetWeather(userId, todayInTz());
    return { settings };
  });
}
