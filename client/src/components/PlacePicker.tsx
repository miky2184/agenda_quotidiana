import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, History, LocateFixed, MapPin, Navigation, PenLine, Search, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import { useCachedApi } from '../lib/cache';
import { currentPosition, mapLinks, placesApi, type Place, type PlaceAttrs, type PlaceResult } from '../lib/places';
import { useOnline } from '../lib/syncStatus';

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Ricerca non riuscita');

/**
 * Ricerca di un luogo da inserire negli appunti: luoghi recenti (anche offline), ricerca su
 * OpenStreetMap, "Sono qui" con il GPS, oppure un nome scritto a mano.
 */
export function PlacePicker({ onPick, onClose }: { onPick: (p: Place) => void; onClose: () => void }) {
  const online = useOnline();
  const { data: saved } = useCachedApi<{ places: Place[] }>('/api/places');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [nearby, setNearby] = useState<PlaceResult[] | null>(null);
  const [loading, setLoading] = useState<'search' | 'gps' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Ricerca mentre si scrive (pausa di 400 ms, almeno 3 lettere): niente raffiche al servizio.
  useEffect(() => {
    const term = q.trim();
    setError(null);
    const n = ++seq.current; // anche sotto le 3 lettere: le risposte delle ricerche precedenti vanno ignorate
    if (term.length < 3 || !online) {
      setResults(null);
      setLoading((l) => (l === 'search' ? null : l));
      return;
    }
    const t = window.setTimeout(async () => {
      setLoading('search');
      try {
        const r = await placesApi.search(term);
        if (n === seq.current) setResults(r.results);
      } catch (e) {
        if (n === seq.current) setError(errText(e));
      } finally {
        if (n === seq.current) setLoading(null);
      }
    }, 400);
    return () => window.clearTimeout(t);
  }, [q, online]);

  async function hereNow() {
    setError(null);
    setLoading('gps');
    try {
      const pos = await currentPosition();
      setNearby((await placesApi.nearby(pos.lat, pos.lon)).results);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(null);
    }
  }

  async function choose(p: PlaceResult | { name: string }) {
    setError(null);
    setLoading('save');
    try {
      const { place } = await placesApi.save(p);
      onPick(place);
    } catch (e) {
      setError(errText(e));
      setLoading(null);
    }
  }

  const term = q.trim().toLocaleLowerCase('it-IT');
  const recent = (saved?.places ?? []).filter((p) => !term || p.name.toLocaleLowerCase('it-IT').includes(term) || p.address.toLocaleLowerCase('it-IT').includes(term)).slice(0, term ? 5 : 8);

  return (
    <div className="fixed inset-0 z-[60] bg-black/30 flex items-end sm:items-center justify-center" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Aggiungi un luogo"
        className="sheet w-full sm:max-w-md rounded-b-none sm:rounded-b-[14px] max-h-[85dvh] flex flex-col pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center gap-2 px-4 pt-4 pb-2">
          <MapPin size={18} className="text-accent" aria-hidden />
          <h2 className="font-display text-lg flex-1">Aggiungi un luogo</h2>
          <button className="btn-ghost !p-1.5" onClick={onClose} aria-label="Chiudi"><X size={18} /></button>
        </div>
        <div className="px-4 pb-2 space-y-2">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" aria-hidden />
            <input
              className="field !pl-9"
              placeholder={online ? 'Cinema, teatro, ristorante, indirizzo…' : 'Offline: scegli tra i luoghi salvati'}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
              maxLength={100}
              aria-label="Cerca un luogo"
              enterKeyHint="search"
            />
          </div>
          <button className="btn-ghost text-sm inline-flex items-center gap-1.5 !px-2" onClick={hereNow} disabled={!online || loading === 'gps'}>
            <LocateFixed size={16} className={loading === 'gps' ? 'animate-pulse text-accent' : ''} /> {loading === 'gps' ? 'Cerco la posizione…' : 'Sono qui: posti vicini'}
          </button>
          {error && <p className="text-danger text-sm" role="alert">{error}</p>}
        </div>

        <div className="overflow-y-auto px-2 pb-2">
          {nearby && (
            <Group title="Qui vicino">
              {nearby.length ? nearby.map((r, i) => <ResultRow key={i} r={r} onPick={() => choose(r)} disabled={!!loading} />) : <Empty text="Nessun posto trovato qui vicino." />}
            </Group>
          )}
          {results && (
            <Group title="Su OpenStreetMap">
              {results.length ? results.map((r, i) => <ResultRow key={i} r={r} onPick={() => choose(r)} disabled={!!loading} />) : <Empty text="Nessun risultato." />}
            </Group>
          )}
          {loading === 'search' && !results && <p className="px-2 py-2 text-sm text-ink-soft">Cerco…</p>}
          {recent.length > 0 && (
            <Group title="I tuoi luoghi" icon={<History size={13} />}>
              {recent.map((p) => (
                <ResultRow key={p.id} r={p} onPick={() => onPick(p)} disabled={loading === 'save'} />
              ))}
            </Group>
          )}
          {q.trim() && (
            <button
              className="w-full text-left flex items-center gap-3 px-2 py-2.5 rounded-lg hover:bg-ink/5 text-sm"
              onClick={() => choose({ name: q.trim() })}
              disabled={!!loading || !online}
            >
              <PenLine size={16} className="text-ink-soft shrink-0" />
              <span>Usa «{q.trim()}» come luogo, senza indirizzo</span>
            </button>
          )}
          {!q.trim() && !nearby && !recent.length && (
            <p className="px-2 py-4 text-sm italic text-ink-soft">Cerca un posto per nome o indirizzo: lo ritroverai qui la prossima volta, anche senza rete.</p>
          )}
        </div>
        <p className="px-4 pt-1 text-[10px] text-ink-soft/80">Ricerca: © OpenStreetMap</p>
      </div>
    </div>
  );
}

function Group({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-2">
      <h3 className="px-2 pt-2 pb-1 text-[11px] uppercase tracking-wider text-ink-soft inline-flex items-center gap-1">{icon}{title}</h3>
      <ul>{children}</ul>
    </section>
  );
}

const Empty = ({ text }: { text: string }) => <li className="px-2 py-1.5 text-sm italic text-ink-soft">{text}</li>;

function ResultRow({ r, onPick, disabled }: { r: { name: string; address: string; category: string }; onPick: () => void; disabled?: boolean }) {
  return (
    <li>
      <button className="w-full text-left flex items-start gap-3 px-2 py-2 rounded-lg hover:bg-ink/5 disabled:opacity-60" onClick={onPick} disabled={disabled}>
        <MapPin size={16} className="text-accent mt-0.5 shrink-0" aria-hidden />
        <span className="min-w-0">
          <span className="block text-sm text-ink">
            {r.name}
            {r.category && <span className="ml-1.5 text-[11px] text-ink-soft">{r.category}</span>}
          </span>
          {r.address && <span className="block text-xs text-ink-soft truncate">{r.address}</span>}
        </span>
      </button>
    </li>
  );
}

/** Scheda sopra un luogo toccato negli appunti: indirizzo, Mappe, tutti i giorni qui. */
export function PlacePill({ place, rect, onClose }: { place: PlaceAttrs & { name: string }; rect: DOMRect; onClose: () => void }) {
  useEffect(() => {
    const onDown = (e: PointerEvent) => !(e.target as HTMLElement).closest('.place-card') && onClose();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const t = window.setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const width = Math.min(300, window.innerWidth - 16);
  const below = rect.bottom + 8;
  const top = below + 170 > window.innerHeight ? Math.max(8, rect.top - 178) : below;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  return (
    <div className="place-card sheet fixed z-[55] p-3 text-sm" style={{ top, left, width }} role="dialog" aria-label={place.name}>
      <p className="font-semibold text-ink flex items-start gap-1.5">
        <MapPin size={15} className="text-accent mt-0.5 shrink-0" aria-hidden />
        <span>
          {place.name}
          {place.category && <span className="ml-1.5 text-[11px] font-normal text-ink-soft">{place.category}</span>}
        </span>
      </p>
      {place.address && <p className="mt-0.5 ml-5 text-xs text-ink-soft">{place.address}</p>}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {mapLinks(place.name, place).map((l) => (
          <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className="btn-ghost !py-1 !px-2 text-xs inline-flex items-center gap-1 border border-rule">
            <Navigation size={12} /> {l.label}
          </a>
        ))}
        <Link to={`/places/${place.placeId}`} className="btn-ghost !py-1 !px-2 text-xs inline-flex items-center gap-1 text-accent" onClick={onClose}>
          Tutti i giorni qui <ArrowRight size={12} />
        </Link>
      </div>
    </div>
  );
}
