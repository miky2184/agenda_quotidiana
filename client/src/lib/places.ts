import { api } from './api';

/** Luoghi personali (📍 negli appunti): tipi, chiamate verso /api/places, collegamenti a Mappe. */

export interface PlaceResult {
  name: string;
  address: string;
  category: string;
  lat: number;
  lon: number;
  sourceRef: string | null;
}

export interface Place {
  id: string;
  name: string;
  address: string;
  category: string;
  lat: number | null;
  lon: number | null;
  lastUsedAt: string;
  days?: number;
  lastDate?: string | null;
}

/** Attributi del mark "place" nel documento: bastano per mostrarlo e aprirlo anche offline. */
export interface PlaceAttrs {
  placeId: string;
  address: string;
  category: string;
  lat: number | null;
  lon: number | null;
}

export const placesApi = {
  search: (q: string, near?: { lat: number; lon: number } | null) => {
    const p = new URLSearchParams({ q });
    if (near) {
      p.set('lat', near.lat.toFixed(4));
      p.set('lon', near.lon.toFixed(4));
    }
    return api<{ results: PlaceResult[] }>(`/api/places/search?${p}`);
  },
  nearby: (lat: number, lon: number) => api<{ results: PlaceResult[] }>(`/api/places/nearby?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`),
  save: (p: Partial<PlaceResult> & { name: string }) => api<{ place: Place }>('/api/places', { body: p }),
  update: (id: string, patch: { name?: string; address?: string }) => api<{ place: Place }>(`/api/places/${id}`, { method: 'PATCH', body: patch }),
  remove: (id: string) => api(`/api/places/${id}`, { method: 'DELETE' }),
};

export const toAttrs = (p: Place): PlaceAttrs => ({ placeId: p.id, address: p.address, category: p.category, lat: p.lat, lon: p.lon });

const isApple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Apple Mappe (si apre nell'app su iPhone/iPad/Mac) e Google Maps. */
export function mapLinks(name: string, p: { address?: string; lat: number | null; lon: number | null }) {
  const label = [name, p.address].filter(Boolean).join(', ');
  const hasPos = p.lat != null && p.lon != null;
  const apple = hasPos
    ? `https://maps.apple.com/?q=${encodeURIComponent(name)}&ll=${p.lat},${p.lon}`
    : `https://maps.apple.com/?q=${encodeURIComponent(label)}`;
  const google = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(hasPos ? `${p.lat},${p.lon}` : label)}`;
  const links = [
    { label: 'Apple Mappe', href: apple },
    { label: 'Google Maps', href: google },
  ];
  return isApple ? links : links.reverse();
}

/** Posizione attuale (GPS del dispositivo). */
export function currentPosition(): Promise<{ lat: number; lon: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Posizione non disponibile su questo dispositivo'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
      (e) => reject(new Error(e.code === e.PERMISSION_DENIED ? 'Accesso alla posizione negato: consentilo nelle impostazioni del browser' : 'Posizione non disponibile')),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}
