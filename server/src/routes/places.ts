import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { dailyPages, pagePlaces, places, userSettings } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { nodeHasPlace, textBlocks, type PMNode } from '../lib/extract.js';
import { nearbyPlaces, PlacesError, searchPlaces } from '../services/places.js';

/** Luoghi personali: mai condivisi, ogni query filtra per user_id. */

const lat = z.coerce.number().min(-90).max(90);
const lon = z.coerce.number().min(-180).max(180);
const searchQuery = z.object({ q: z.string().trim().min(2).max(100), lat: lat.optional(), lon: lon.optional() });
const nearbyQuery = z.object({ lat, lon });
const name = z.string().trim().min(1, 'Dai un nome al luogo').max(120, 'Nome troppo lungo');
const address = z.string().trim().max(200, 'Indirizzo troppo lungo');
const createSchema = z
  .object({
    name,
    address: address.optional(),
    category: z.string().trim().max(40).optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lon: z.number().min(-180).max(180).nullable().optional(),
    sourceRef: z.string().regex(/^[NWR]\d{1,15}$/).nullable().optional(),
  })
  .strict()
  .refine((p) => (p.lat == null) === (p.lon == null), 'Latitudine e longitudine vanno insieme');
const patchSchema = z.object({ name, address }).partial().strict();

const columns = {
  id: places.id,
  name: places.name,
  address: places.address,
  category: places.category,
  lat: places.lat,
  lon: places.lon,
  lastUsedAt: places.lastUsedAt,
};

const issue = (e: z.ZodError, fallback: string) => {
  const m = e.issues[0]?.message;
  return m && !/^Invalid|^Too|^Unrecognized|^Expected/.test(m) ? m : fallback;
};

export async function placeRoutes(app: FastifyInstance): Promise<void> {
  /** Luoghi memorizzati, dal più usato di recente, con i giorni in cui compaiono. */
  app.get('/api/places', { preHandler: requireAuth }, async (req) => {
    const rows = await db
      .select({
        ...columns,
        days: sql<number>`count(${pagePlaces.pageDate})::int`,
        lastDate: sql<string | null>`max(${pagePlaces.pageDate})::text`,
      })
      .from(places)
      .leftJoin(pagePlaces, eq(pagePlaces.placeId, places.id))
      .where(eq(places.userId, req.user!.id))
      .groupBy(places.id)
      .orderBy(desc(places.lastUsedAt))
      .limit(500);
    return { places: rows };
  });

  app.get(
    '/api/places/search',
    { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = searchQuery.safeParse(req.query);
      if (!parsed.success) return { results: [] };
      let near = parsed.data.lat !== undefined && parsed.data.lon !== undefined ? { lat: parsed.data.lat, lon: parsed.data.lon } : null;
      if (!near) {
        // Senza GPS: risultati vicini alla località del meteo.
        const [s] = await db.select({ lat: userSettings.weatherLat, lon: userSettings.weatherLon }).from(userSettings).where(eq(userSettings.userId, req.user!.id));
        if (s?.lat != null && s.lon != null) near = { lat: s.lat, lon: s.lon };
      }
      try {
        return { results: await searchPlaces(parsed.data.q, near) };
      } catch (e) {
        return reply.code(502).send({ error: e instanceof PlacesError ? e.message : 'Ricerca luoghi non disponibile' });
      }
    },
  );

  app.get(
    '/api/places/nearby',
    { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = nearbyQuery.safeParse(req.query);
      if (!parsed.success) return reply.code(400).send({ error: 'Posizione non valida' });
      try {
        return { results: await nearbyPlaces(parsed.data.lat, parsed.data.lon) };
      } catch (e) {
        return reply.code(502).send({ error: e instanceof PlacesError ? e.message : 'Ricerca luoghi non disponibile' });
      }
    },
  );

  /** Memorizza un luogo scelto (o lo ritrova, se è lo stesso posto di OpenStreetMap). */
  app.post('/api/places', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: issue(parsed.error, 'Luogo non valido') });
    const userId = req.user!.id;
    const p = parsed.data;
    const values = {
      userId,
      name: p.name,
      address: p.address ?? '',
      category: p.category ?? '',
      lat: p.lat ?? null,
      lon: p.lon ?? null,
      sourceRef: p.sourceRef ?? null,
      lastUsedAt: sql`now()`,
    };
    if (values.sourceRef) {
      const [row] = await db
        .insert(places)
        .values(values)
        .onConflictDoUpdate({
          target: [places.userId, places.sourceRef],
          targetWhere: sql`source_ref IS NOT NULL`,
          set: { lastUsedAt: sql`now()` },
        })
        .returning(columns);
      return { place: row };
    }
    // Luogo scritto a mano: se ce n'è già uno uguale, si riusa.
    const [same] = await db
      .select(columns)
      .from(places)
      .where(and(eq(places.userId, userId), sql`lower(${places.name}) = lower(${values.name})`, eq(places.address, values.address), sql`${places.sourceRef} IS NULL`))
      .limit(1);
    if (same) {
      await db.update(places).set({ lastUsedAt: sql`now()` }).where(eq(places.id, same.id));
      return { place: same };
    }
    const [row] = await db.insert(places).values(values).returning(columns);
    return reply.code(201).send({ place: row });
  });

  /** Scheda del luogo con i paragrafi dei giorni in cui compare (dal più recente). */
  app.get<{ Params: { id: string } }>('/api/places/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(404).send({ error: 'Luogo non trovato' });
    const userId = req.user!.id;
    const [place] = await db.select(columns).from(places).where(and(eq(places.userId, userId), eq(places.id, req.params.id)));
    if (!place) return reply.code(404).send({ error: 'Luogo non trovato' });
    const pages = await db
      .select({ date: pagePlaces.pageDate, doc: dailyPages.contentJson })
      .from(pagePlaces)
      .innerJoin(dailyPages, and(eq(dailyPages.userId, pagePlaces.userId), eq(dailyPages.pageDate, pagePlaces.pageDate)))
      .where(and(eq(pagePlaces.userId, userId), eq(pagePlaces.placeId, place.id)))
      .orderBy(desc(pagePlaces.pageDate))
      .limit(367);
    const id = place.id.toLowerCase();
    const entries = pages
      .slice(0, 366)
      .map((p) => ({
        date: p.date,
        blocks: textBlocks(p.doc as PMNode)
          .filter((b) => nodeHasPlace(b.node, id))
          .map(({ blockId, node, checked }) => ({ blockId, node, ...(checked !== undefined && { checked }) })),
      }))
      .filter((e) => e.blocks.length);
    return { place, entries, truncated: pages.length > 366 };
  });

  app.patch<{ Params: { id: string } }>('/api/places/:id', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success || !z.uuid().safeParse(req.params.id).success) {
      return reply.code(400).send({ error: parsed.success ? 'Richiesta non valida' : issue(parsed.error, 'Richiesta non valida') });
    }
    const [place] = await db
      .update(places)
      .set({ ...parsed.data, updatedAt: sql`now()` })
      .where(and(eq(places.userId, req.user!.id), eq(places.id, req.params.id)))
      .returning(columns);
    if (!place) return reply.code(404).send({ error: 'Luogo non trovato' });
    return { place };
  });

  /** Lo toglie dai luoghi memorizzati: negli appunti il nome resta come testo. */
  app.delete<{ Params: { id: string } }>('/api/places/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(404).send({ error: 'Luogo non trovato' });
    const gone = await db.delete(places).where(and(eq(places.userId, req.user!.id), eq(places.id, req.params.id))).returning({ id: places.id });
    if (!gone.length) return reply.code(404).send({ error: 'Luogo non trovato' });
    return { ok: true };
  });
}
