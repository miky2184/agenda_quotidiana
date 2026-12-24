import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { dailyPages } from '../db/schema.js';
import { APP_TZ } from '../lib/tz.js';

export interface Weather {
  code: number;
  min: number;
  max: number;
}

const inflight = new Map<string, Promise<Weather | null>>();

/** Previsione giornaliera Open-Meteo (gratuita, senza API key): codice WMO e temperature min/max. */
async function fetchOpenMeteo(lat: number, lon: number, date: string): Promise<Weather | null> {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min',
    timezone: APP_TZ,
    start_date: date,
    end_date: date,
  }).toString();
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const data = (await res.json()) as {
    daily?: { weather_code?: number[]; temperature_2m_max?: number[]; temperature_2m_min?: number[] };
  };
  const code = data.daily?.weather_code?.[0];
  const max = data.daily?.temperature_2m_max?.[0];
  const min = data.daily?.temperature_2m_min?.[0];
  if (code == null || max == null || min == null) return null;
  return { code, min, max };
}

/**
 * Meteo della giornata: se già salvato sulla pagina lo restituisce; per il giorno corrente,
 * alla prima apertura lo scarica e lo salva (creando la riga della pagina se serve).
 */
export async function weatherForPage(
  userId: string,
  date: string,
  opts: { fetchIfMissing: boolean; lat: number | null; lon: number | null },
): Promise<Weather | null> {
  const [page] = await db
    .select({ code: dailyPages.weatherCode, min: dailyPages.weatherTempMin, max: dailyPages.weatherTempMax })
    .from(dailyPages)
    .where(and(eq(dailyPages.userId, userId), eq(dailyPages.pageDate, date)));
  if (page?.code != null && page.min != null && page.max != null) return { code: page.code, min: page.min, max: page.max };
  if (!opts.fetchIfMissing || opts.lat == null || opts.lon == null) return null;

  const key = `${userId}|${date}`;
  if (!inflight.has(key)) {
    const p = (async () => {
      const w = await fetchOpenMeteo(opts.lat!, opts.lon!, date);
      if (!w) return null;
      await db
        .insert(dailyPages)
        .values({ userId, pageDate: date, weatherCode: w.code, weatherTempMin: w.min, weatherTempMax: w.max })
        .onConflictDoUpdate({
          target: [dailyPages.userId, dailyPages.pageDate],
          set: { weatherCode: w.code, weatherTempMin: w.min, weatherTempMax: w.max },
        });
      return w;
    })().finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return inflight.get(key)!;
}

/** Cambio di località: il meteo di oggi verrà riscaricato per la nuova città. */
export async function resetWeather(userId: string, date: string): Promise<void> {
  await db
    .update(dailyPages)
    .set({ weatherCode: sql`NULL`, weatherTempMin: sql`NULL`, weatherTempMax: sql`NULL` })
    .where(and(eq(dailyPages.userId, userId), eq(dailyPages.pageDate, date)));
}

export interface GeoResult {
  name: string;
  region: string | null;
  country: string | null;
  lat: number;
  lon: number;
}

export async function geocode(q: string): Promise<GeoResult[]> {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.search = new URLSearchParams({ name: q, count: '6', language: 'it', format: 'json' }).toString();
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Geocoding ${res.status}`);
  const data = (await res.json()) as {
    results?: Array<{ name: string; admin1?: string; country?: string; latitude: number; longitude: number }>;
  };
  return (data.results ?? []).map((r) => ({
    name: r.name,
    region: r.admin1 ?? null,
    country: r.country ?? null,
    lat: r.latitude,
    lon: r.longitude,
  }));
}
