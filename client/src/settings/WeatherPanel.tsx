import { useEffect, useRef, useState } from 'react';
import { MapPin, Search } from 'lucide-react';
import { useSettings } from './SettingsContext';
import { api } from '../lib/api';

interface Place {
  name: string;
  region: string | null;
  country: string | null;
  lat: number;
  lon: number;
}

/** Località per il meteo automatico (geocoding Open-Meteo via proxy del server). */
export function WeatherPanel() {
  const { settings, update } = useSettings();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    const id = ++seq.current;
    const t = window.setTimeout(() => {
      api<{ results: Place[] }>(`/api/geocode?q=${encodeURIComponent(term)}`)
        .then((r) => id === seq.current && (setResults(r.results), setError(null)))
        .catch((e) => id === seq.current && setError((e as Error).message));
    }, 300);
    return () => window.clearTimeout(t);
  }, [q]);

  if (!settings) return null;

  async function choose(p: Place) {
    try {
      await update({ weatherCity: p.name, weatherLat: p.lat, weatherLon: p.lon });
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setQ('');
    setResults([]);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2000);
  }

  return (
    <section className="sheet p-6">
      <h2 className="font-display text-lg text-accent">Località meteo</h2>
      <p className="mt-1 text-sm text-ink-soft flex items-center gap-1.5">
        <MapPin size={14} />
        {settings.weatherCity && settings.weatherLat != null ? (
          <span>Attuale: <span className="text-ink font-semibold">{settings.weatherCity}</span>{saved && <span className="text-accent"> · salvata</span>}</span>
        ) : (
          <span>Nessuna località: il meteo non viene mostrato.</span>
        )}
      </p>
      <div className="mt-3 relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" aria-hidden />
        <input
          className="field w-full !pl-9"
          placeholder="Cerca una città…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Cerca località"
          autoComplete="off"
        />
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      {results.length > 0 && (
        <ul className="mt-2 rounded-lg border border-rule divide-y divide-rule overflow-hidden">
          {results.map((p) => (
            <li key={`${p.lat},${p.lon}`}>
              <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-rule/40" onClick={() => choose(p)}>
                <span className="text-ink">{p.name}</span>
                <span className="text-ink-soft">{[p.region, p.country].filter(Boolean).length ? ` · ${[p.region, p.country].filter(Boolean).join(', ')}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
