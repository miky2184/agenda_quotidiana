import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { userSettings } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { todayInTz } from '../lib/tz.js';
import { resetWeather } from '../services/weather.js';
import { dailyPages } from '../db/schema.js';
import { extractTodoBlocks } from '../lib/todo.js';
import { invalidateUserTags, normalizeTagName, TAG_NAME_RE } from '../lib/userTags.js';
import { syncTodoTasks } from '../services/tasks.js';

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
  todoTags: userSettings.todoTags,
  noprintTags: userSettings.noprintTags,
  privateTags: userSettings.privateTags,
  updatedAt: userSettings.updatedAt,
};

/** Lista di tag: "#DaFare" → "dafare", senza doppioni, al massimo 10. */
const tagList = (min: number) =>
  z
    .array(z.string().max(41, 'Tag troppo lungo'))
    .max(10, 'Al massimo 10 tag per lista')
    .transform((xs) => [...new Set(xs.map(normalizeTagName).filter(Boolean))])
    .refine((xs) => xs.every((t) => TAG_NAME_RE.test(t)), 'Tag non valido: usa lettere, numeri, _ o -')
    .refine((xs) => xs.length >= min, 'Serve almeno un tag');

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
    todoTags: tagList(1),
    noprintTags: tagList(0),
    privateTags: tagList(0),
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
    if (!parsed.success) {
      const tagIssue = parsed.error.issues.find((i) => String(i.path[0] ?? '').endsWith('Tags'));
      return reply.code(400).send({ error: tagIssue?.message ?? 'Impostazioni non valide' });
    }
    const userId = req.user!.id;
    await db.insert(userSettings).values({ userId }).onConflictDoNothing();
    const [before] = await db
      .select({ todo: userSettings.todoTags, priv: userSettings.privateTags })
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    const [settings] = await db
      .update(userSettings)
      .set({ ...parsed.data, updatedAt: sql`now()` })
      .where(eq(userSettings.userId, userId))
      .returning(publicColumns);
    if (parsed.data.weatherLat !== undefined) await resetWeather(userId, todayInTz());
    const same = (a: string[] | undefined, b: string[] | undefined) => !a || (b !== undefined && a.join('|') === b.join('|'));
    if (!same(parsed.data.todoTags, before?.todo) || !same(parsed.data.privateTags, before?.priv) || parsed.data.noprintTags) {
      invalidateUserTags(userId);
    }
    // Tag attività cambiati: si ricalcolano le attività di tutti i giorni (le completate restano).
    if (!same(parsed.data.todoTags, before?.todo)) {
      const tags = parsed.data.todoTags!;
      const pages = await db
        .select({ date: dailyPages.pageDate, doc: dailyPages.contentJson })
        .from(dailyPages)
        .where(eq(dailyPages.userId, userId));
      await db.transaction(async (tx) => {
        for (const p of pages) {
          if (p.doc && Object.keys(p.doc as object).length) await syncTodoTasks(tx, userId, p.date, extractTodoBlocks(p.doc as never, tags, p.date));
        }
      });
    }
    // Tag privati cambiati: l'indice AI si rifà (le righe ora private escono, quelle non più private entrano).
    if (!same(parsed.data.privateTags, before?.priv)) {
      await db.execute(sql`DELETE FROM ai_index_state WHERE user_id = ${userId}`);
    }
    return { settings };
  });
}
