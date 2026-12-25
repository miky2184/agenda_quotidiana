import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { MapPin, Navigation, Pencil, Search, Trash2 } from 'lucide-react';
import { PageShell } from '../components/PageShell';
import { BlockView } from '../components/BlockView';
import { ApiError } from '../lib/api';
import { useCachedApi } from '../lib/cache';
import { parseISODate, weekdayName } from '../lib/dates';
import { mapLinks, placesApi, type Place } from '../lib/places';
import { useOnline } from '../lib/syncStatus';
import type { PageQuote } from '../lib/types';

const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long' });
const fmtFull = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const full = (iso: string) => fmtFull.format(parseISODate(iso)!);

/** I tuoi luoghi: quelli inseriti negli appunti con 📍, dal più usato di recente. */
export function PlacesPage() {
  const { data, error } = useCachedApi<{ places: Place[] }>('/api/places');
  const [q, setQ] = useState('');
  const term = q.trim().toLocaleLowerCase('it-IT');
  const list = (data?.places ?? []).filter(
    (p) => !term || p.name.toLocaleLowerCase('it-IT').includes(term) || p.address.toLocaleLowerCase('it-IT').includes(term) || p.category.toLocaleLowerCase('it-IT').includes(term),
  );

  return (
    <PageShell title="Luoghi" back="/dossier">
      <p className="font-body italic text-ink-soft mb-4">
        I posti che hai segnato negli appunti con il tasto <MapPin size={14} className="inline -mt-0.5 text-accent" aria-label="luogo" />, e i giorni in cui ci sei stato.
      </p>
      {data && data.places.length > 6 && (
        <div className="relative mb-4">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" aria-hidden />
          <input className="field !pl-9" placeholder="Cerca un luogo…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filtra" />
        </div>
      )}
      {error && !data && <p className="text-danger text-sm">{error}</p>}
      {!data && !error && <div className="sheet p-6"><div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" /></div>}
      {data && !data.places.length && (
        <div className="sheet p-10 text-center">
          <MapPin className="mx-auto text-accent" aria-hidden />
          <p className="mt-3 font-body italic text-ink-soft">
            Ancora nessun luogo. Mentre scrivi, tocca <MapPin size={14} className="inline -mt-0.5" aria-label="luogo" /> nella barra degli strumenti per aggiungere un cinema, un teatro, un ristorante…
          </p>
        </div>
      )}
      {data && data.places.length > 0 && (
        <ul className="sheet px-5 py-2 divide-y divide-rule/70">
          {list.map((p) => (
            <li key={p.id}>
              <Link to={`/places/${p.id}`} className="flex items-start gap-3 py-2.5 group">
                <MapPin size={16} className="mt-1 text-accent shrink-0" aria-hidden />
                <span className="flex-1 min-w-0">
                  <span className="block text-ink group-hover:text-accent">
                    {p.name}
                    {p.category && <span className="ml-1.5 text-[11px] text-ink-soft">{p.category}</span>}
                  </span>
                  {p.address && <span className="block text-xs text-ink-soft truncate">{p.address}</span>}
                </span>
                <span className="text-xs text-ink-soft tabular-nums whitespace-nowrap pt-0.5">
                  {p.days ? `${p.days} ${p.days === 1 ? 'giorno' : 'giorni'}` : 'mai negli appunti'}
                  {p.lastDate && ` · ${fmtDay.format(parseISODate(p.lastDate)!)}`}
                </span>
              </Link>
            </li>
          ))}
          {!list.length && <li className="py-3 text-sm italic text-ink-soft">Nessun risultato.</li>}
        </ul>
      )}
    </PageShell>
  );
}

/** Scheda di un luogo: indirizzo, Mappe e i paragrafi dei giorni in cui compare. */
export function PlacePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const online = useOnline();
  const { data, setData, error } = useCachedApi<{ place: Place; entries: PageQuote[]; truncated: boolean }>(`/api/places/${id}`);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const fail = (e: unknown) => setActionError(e instanceof ApiError ? e.message : 'Operazione non riuscita');

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      const { place } = await placesApi.update(id, { name: name.trim(), address: address.trim() });
      setData((d) => (d ? { ...d, place } : d));
      setEditing(false);
      setActionError(null);
    } catch (err) {
      fail(err);
    }
  }

  async function remove() {
    if (!data || !confirm(`Togliere "${data.place.name}" dai tuoi luoghi? Negli appunti il nome resta come testo.`)) return;
    try {
      await placesApi.remove(id);
      navigate('/places', { replace: true });
    } catch (err) {
      fail(err);
    }
  }

  const place = data?.place;
  let lastYear: string | null = null;
  return (
    <PageShell title="Luoghi" back="/places">
      <div className="sheet px-6 sm:px-9 py-7">
        {error && !data && <p className="text-danger text-sm">{error}</p>}
        {!data && !error && <div className="h-4 w-2/3 rounded bg-rule/70 animate-pulse" />}
        {place && (
          <>
            <p className="section-label">{place.category || 'Luogo'}</p>
            {editing ? (
              <form onSubmit={save} className="mt-2 space-y-2">
                <input className="field" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome" maxLength={120} autoFocus />
                <input className="field" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Indirizzo" aria-label="Indirizzo" maxLength={200} />
                <p className="text-xs text-ink-soft">Il nuovo nome vale per i prossimi inserimenti: negli appunti già scritti resta quello di allora.</p>
                <div className="flex gap-2 justify-end">
                  <button type="button" className="btn-ghost" onClick={() => setEditing(false)}>Annulla</button>
                  <button className="btn-primary !py-2" disabled={!name.trim()}>Salva</button>
                </div>
              </form>
            ) : (
              <>
                <h1 className="mt-1 font-display text-4xl text-ink">{place.name}</h1>
                {place.address && <p className="mt-1 text-sm text-ink-soft">{place.address}</p>}
              </>
            )}
            {!editing && (
              <div className="mt-4 flex flex-wrap gap-2">
                {mapLinks(place.name, place).map((l) => (
                  <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className="btn-ghost text-sm inline-flex items-center gap-1.5 border border-rule">
                    <Navigation size={14} /> {l.label}
                  </a>
                ))}
                <span className="flex-1" />
                <button
                  className="btn-ghost !p-2"
                  disabled={!online}
                  aria-label="Modifica nome e indirizzo"
                  title="Modifica"
                  onClick={() => {
                    setName(place.name);
                    setAddress(place.address);
                    setEditing(true);
                  }}
                >
                  <Pencil size={16} />
                </button>
                <button className="btn-ghost !p-2 text-danger" disabled={!online} aria-label="Togli dai tuoi luoghi" title="Togli dai tuoi luoghi" onClick={remove}>
                  <Trash2 size={16} />
                </button>
              </div>
            )}
            {actionError && <p className="mt-2 text-danger text-sm" role="alert">{actionError}</p>}

            <div className="editorial-rule my-6"><span className="text-[8px]">◆</span></div>

            {!data.entries.length ? (
              <p className="font-body italic text-ink-soft">Questo luogo non compare ancora negli appunti.</p>
            ) : (
              <p className="mb-5 text-sm text-ink-soft">
                {data.entries.length} {data.entries.length === 1 ? 'giorno' : 'giorni'}
                {data.entries.length > 1 && <> · dal {full(data.entries[data.entries.length - 1]!.date)} al {full(data.entries[0]!.date)}</>}
              </p>
            )}
            <div className="space-y-5">
              {data.entries.map((e) => {
                const year = e.date.slice(0, 4);
                const showYear = year !== lastYear;
                lastYear = year;
                const d = parseISODate(e.date)!;
                return (
                  <div key={e.date}>
                    {showYear && <h2 className="font-display text-2xl text-accent/80 mb-3 mt-2">{year}</h2>}
                    <article className="grid grid-cols-[5rem_1fr] sm:grid-cols-[8rem_1fr] gap-3">
                      <Link to={`/day/${e.date}`} className="text-right pt-0.5 group">
                        <span className="block font-display text-base sm:text-lg leading-tight text-ink group-hover:text-accent">{fmtDay.format(d)}</span>
                        <span className="block text-[11px] text-ink-soft capitalize">{weekdayName(d)}</span>
                      </Link>
                      <div className="border-l border-rule pl-4 space-y-1.5">
                        {e.blocks.map((b, i) => (
                          <BlockView key={b.blockId ?? i} block={b} />
                        ))}
                      </div>
                    </article>
                  </div>
                );
              })}
            </div>
            {data.truncated && <p className="mt-6 text-xs text-ink-soft">Mostrati gli ultimi 366 giorni.</p>}
          </>
        )}
      </div>
    </PageShell>
  );
}
