import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { pagePlaces, places } from '../db/schema.js';
import { extractPlaceIds, type PMNode } from '../lib/extract.js';

type Tx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Ricerca dei luoghi su OpenStreetMap tramite Photon (gratuito, senza chiave, self-hostabile con
 * PLACES_SEARCH_URL). Le richieste partono dal server: l'IP dei dispositivi non esce, e le risposte
 * restano in cache 24 ore. Al servizio arrivano solo il testo cercato e un punto di riferimento
 * (la località del meteo o il GPS), arrotondato a ~1 km.
 */
const BASE = (process.env.PLACES_SEARCH_URL || 'https://photon.komoot.io').replace(/\/+$/, '');
const UA = 'AgendaQuotidiana/1.0 (+self-hosted)';
const TTL = 24 * 3600_000;

export interface PlaceResult {
  name: string;
  address: string;
  category: string;
  lat: number;
  lon: number;
  sourceRef: string | null;
}

export class PlacesError extends Error {}

const cache = new Map<string, { at: number; results: PlaceResult[] }>();

/** Etichette italiane delle categorie più comuni (osm_value). */
const CATEGORY: Record<string, string> = {
  cinema: 'Cinema',
  theatre: 'Teatro',
  arts_centre: 'Centro culturale',
  concert_hall: 'Sala concerti',
  restaurant: 'Ristorante',
  fast_food: 'Fast food',
  cafe: 'Bar',
  bar: 'Bar',
  pub: 'Pub',
  ice_cream: 'Gelateria',
  pizzeria: 'Pizzeria',
  museum: 'Museo',
  gallery: 'Galleria',
  library: 'Biblioteca',
  hotel: 'Hotel',
  guest_house: 'B&B',
  park: 'Parco',
  stadium: 'Stadio',
  sports_centre: 'Centro sportivo',
  hospital: 'Ospedale',
  clinic: 'Clinica',
  doctors: 'Studio medico',
  dentist: 'Dentista',
  pharmacy: 'Farmacia',
  school: 'Scuola',
  university: 'Università',
  kindergarten: 'Asilo',
  supermarket: 'Supermercato',
  station: 'Stazione',
  airport: 'Aeroporto',
  aerodrome: 'Aeroporto',
  place_of_worship: 'Chiesa',
  church: 'Chiesa',
  city: 'Città',
  town: 'Città',
  village: 'Paese',
  attraction: 'Attrazione',
  viewpoint: 'Panorama',
  beach: 'Spiaggia',
  house: 'Indirizzo',
  residential: 'Via',
  pedestrian: 'Via',
  primary: 'Via',
  secondary: 'Via',
  tertiary: 'Via',
};

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, string | number | undefined>;
}

function toResult(f: PhotonFeature): PlaceResult | null {
  const p = f.properties ?? {};
  const [lon, lat] = f.geometry?.coordinates ?? [];
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string).trim() : typeof p[k] === 'number' ? String(p[k]) : '');
  const street = [str('street'), str('housenumber')].filter(Boolean).join(' ');
  const city = str('city') || str('town') || str('village') || str('county');
  const name = str('name') || street || city;
  if (!name) return null;
  const parts = [street !== name ? street : '', [str('postcode'), city !== name ? city : ''].filter(Boolean).join(' ')];
  if (str('countrycode') && str('countrycode').toUpperCase() !== 'IT') parts.push(str('country'));
  const osmType = str('osm_type');
  const osmId = str('osm_id');
  const value = str('osm_value');
  return {
    name: name.slice(0, 120),
    address: parts.filter(Boolean).join(', ').slice(0, 200),
    category: CATEGORY[value] ?? '',
    lat: Math.round(lat * 1e6) / 1e6,
    lon: Math.round(lon * 1e6) / 1e6,
    sourceRef: osmType && osmId ? `${osmType}${osmId}` : null,
  };
}

async function photon(path: string): Promise<PlaceResult[]> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL) return hit.results;
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  } catch {
    throw new PlacesError('Ricerca luoghi non raggiungibile');
  }
  if (!res.ok) throw new PlacesError(res.status === 429 ? 'Troppe ricerche: riprova fra poco' : 'Ricerca luoghi non disponibile');
  const data = (await res.json()) as { features?: PhotonFeature[] };
  const seen = new Set<string>();
  const results: PlaceResult[] = [];
  for (const f of data.features ?? []) {
    const r = toResult(f);
    if (!r) continue;
    const k = `${r.name}|${r.address}`;
    if (seen.has(k)) continue;
    seen.add(k);
    results.push(r);
  }
  if (cache.size > 1000) cache.clear();
  cache.set(path, { at: Date.now(), results });
  return results;
}

const round = (n: number) => n.toFixed(2);

export function searchPlaces(q: string, near?: { lat: number; lon: number } | null): Promise<PlaceResult[]> {
  const params = new URLSearchParams({ q, limit: '8' });
  if (near) {
    params.set('lat', round(near.lat));
    params.set('lon', round(near.lon));
  }
  return photon(`/api/?${params}`);
}

/** Posti vicini a una posizione (GPS "Sono qui"): niente arrotondamento, serve la precisione. */
export function nearbyPlaces(lat: number, lon: number): Promise<PlaceResult[]> {
  const params = new URLSearchParams({ lat: lat.toFixed(5), lon: lon.toFixed(5), limit: '10', radius: '0.25' });
  return photon(`/reverse?${params}`);
}

/**
 * Giorni in cui compare ogni luogo (stessa transazione del salvataggio della pagina).
 * Un luogo appena citato in un giorno torna in cima ai "recenti".
 */
export async function syncPagePlaces(tx: Tx, userId: string, date: string, doc: PMNode): Promise<void> {
  const cited = extractPlaceIds(doc);
  const mine = cited.length
    ? (await tx.select({ id: places.id }).from(places).where(and(eq(places.userId, userId), inArray(places.id, cited)))).map((r) => r.id)
    : [];
  const before = (
    await tx.select({ id: pagePlaces.placeId }).from(pagePlaces).where(and(eq(pagePlaces.userId, userId), eq(pagePlaces.pageDate, date)))
  ).map((r) => r.id);
  await tx.delete(pagePlaces).where(and(eq(pagePlaces.userId, userId), eq(pagePlaces.pageDate, date)));
  if (!mine.length) return;
  await tx.insert(pagePlaces).values(mine.map((placeId) => ({ userId, pageDate: date, placeId })));
  const added = mine.filter((id) => !before.includes(id));
  if (added.length) await tx.update(places).set({ lastUsedAt: sql`now()` }).where(and(eq(places.userId, userId), inArray(places.id, added)));
}
