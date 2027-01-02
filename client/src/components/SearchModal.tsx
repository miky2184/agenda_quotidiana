import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { BookmarkPlus, CalendarRange, CheckSquare, ChevronDown, CornerDownLeft, ExternalLink, History, Search, Sparkles, Square, Trash2, WifiOff, X, Paperclip } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { searchStore, useSearchOpen } from '../lib/searchStore';
import { parseISODate, weekdayName } from '../lib/dates';
import { photoUrl } from '../lib/media';
import { AskAgenda } from './AskAgenda';
import { useCachedApi } from '../lib/cache';
import { todayISO } from '../lib/dates';
import { prettyUrl } from '../lib/links';
import { stripInline } from '../lib/inlineFormat';
import {
  fromSaved,
  hasFilters,
  KINDS,
  NO_FILTERS,
  parseFilters,
  periodLabel,
  PERIODS,
  savedSummary,
  searchQuery,
  type Filters,
  type Kind,
  type SavedSearch,
} from '../lib/searchFilters';

interface PageHit {
  date: string;
  snippet: string;
  tags: string[];
  mentions: string[];
}
interface TaskHit {
  id: string;
  date: string;
  title: string;
  isCompleted: boolean;
}
interface PhotoHit {
  id: string;
  date: string;
  snippet: string;
}
interface DocHit {
  id: string;
  date: string;
  fileName: string;
  mimeType: string;
  snippet: string;
}
interface LinkHit {
  id: string;
  date: string;
  url: string;
  title: string | null;
  siteName: string | null;
  note: string;
  read: boolean;
}
interface Results {
  pages: PageHit[];
  tasks: TaskHit[];
  photos?: PhotoHit[];
  docs?: DocHit[];
  links?: LinkHit[];
}
type Hit = { kind: 'page'; hit: PageHit } | { kind: 'task'; hit: TaskHit } | { kind: 'photo'; hit: PhotoHit } | { kind: 'doc'; hit: DocHit } | { kind: 'link'; hit: LinkHit };
interface IndexItem {
  name: string;
}

const fmtDate = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const HL = /\u0001([^\u0002]*)\u0002/g;

/** Evidenzia: marcatori del server (ts_headline) o, se assenti (match fuzzy), le parole cercate. */
function highlight(snippet: string, words: string[]): ReactNode[] {
  const clean = snippet.replace(/\s*\n\s*/g, ' · ');
  if (clean.includes('\u0001')) {
    const out: ReactNode[] = [];
    let last = 0;
    for (const m of clean.matchAll(HL)) {
      out.push(clean.slice(last, m.index));
      out.push(<mark key={m.index}>{m[1]}</mark>);
      last = m.index! + m[0].length;
    }
    out.push(clean.slice(last));
    return out;
  }
  const ws = words.filter((w) => w.length >= 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!ws.length) return [clean];
  const re = new RegExp(`(${ws.join('|')})`, 'giu');
  return clean.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

/** Cmd/Ctrl+K da qualunque pagina. */
export function useSearchShortcut() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (searchStore.get()) searchStore.close();
        else searchStore.open();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Modale di ricerca: tab "Ricerca" (FTS italiano + pg_trgm) e "Chiedi all'Agenda" (Fase 9). */
export function SearchModal() {
  const open = useSearchOpen();
  if (!open) return null;
  return <SearchDialog />;
}

function SearchDialog() {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [tab, setTabState] = useState<'search' | 'ai'>(() => (sessionStorage.getItem('agenda:search-tab') === 'ai' ? 'ai' : 'search'));
  const setTab = (t: 'search' | 'ai') => {
    sessionStorage.setItem('agenda:search-tab', t);
    setTabState(t);
  };
  const [q, setQ] = useState(() => sessionStorage.getItem('agenda:last-search') ?? '');
  const [filters, setFiltersState] = useState<Filters>(() => parseFilters(sessionStorage.getItem('agenda:search-filters')));
  const setFilters = (f: Filters) => {
    sessionStorage.setItem('agenda:search-filters', JSON.stringify(f));
    setFiltersState(f);
  };
  const [panel, setPanel] = useState<null | 'period' | 'tags'>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const saved = useCachedApi<{ searches: SavedSearch[] }>('/api/searches');
  const index = useCachedApi<{ tags: IndexItem[]; mentions: IndexItem[] }>(panel === 'tags' ? '/api/dossier' : null);
  const [res, setRes] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    sessionStorage.setItem('agenda:last-search', q);
    const qs = searchQuery(q, filters, todayISO());
    setNaming(null);
    if (!qs) {
      ++seq.current; // una ricerca ancora in corso non deve riempire il campo vuoto
      setRes(null);
      setError(null);
      setLoading(false);
      return;
    }
    const id = ++seq.current;
    setLoading(true);
    const t = window.setTimeout(() => {
      api<Results>(`/api/search?${qs}`)
        .then((r) => {
          if (id !== seq.current) return;
          setRes(r);
          setError(null);
          setSel(0);
        })
        .catch((e) => {
          if (id !== seq.current) return;
          setError(e instanceof ApiError ? e.message : 'offline');
        })
        .finally(() => id === seq.current && setLoading(false));
    }, 140);
    return () => window.clearTimeout(t);
  }, [q, filters]);
  const active = searchQuery(q, filters, todayISO()) !== null;

  const words = useMemo(
    () => q.replace(/(^|\s)[#@]\S+/g, ' ').toLocaleLowerCase('it-IT').match(/[\p{L}\p{N}]+/gu) ?? [],
    [q],
  );
  const hits: Hit[] = useMemo(
    () => [
      ...(res?.pages ?? []).map((hit) => ({ kind: 'page' as const, hit })),
      ...(res?.tasks ?? []).map((hit) => ({ kind: 'task' as const, hit })),
      ...(res?.photos ?? []).map((hit) => ({ kind: 'photo' as const, hit })),
      ...(res?.docs ?? []).map((hit) => ({ kind: 'doc' as const, hit })),
      ...(res?.links ?? []).map((hit) => ({ kind: 'link' as const, hit })),
    ],
    [res],
  );

  const go = (h: Hit) => {
    if (h.kind === 'link') {
      window.open(h.hit.url, '_blank', 'noopener,noreferrer');
      return;
    }
    searchStore.close();
    navigate(`/day/${h.hit.date}`);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      searchStore.close();
    } else if (tab !== 'search' || e.target !== inputRef.current) {
      return; // frecce e Invio sui risultati solo dal campo di ricerca (non nel nome da salvare, nelle date…)
    } else if (e.key === 'ArrowDown' && hits.length) {
      e.preventDefault();
      setSel((s) => (s + 1) % hits.length);
    } else if (e.key === 'ArrowUp' && hits.length) {
      e.preventDefault();
      setSel((s) => (s - 1 + hits.length) % hits.length);
    } else if (e.key === 'Enter' && hits[sel]) {
      e.preventDefault();
      go(hits[sel]);
    }
  };

  const toggleKind = (k: Kind) => {
    const kinds = filters.kinds.includes(k) ? filters.kinds.filter((x) => x !== k) : [...filters.kinds, k];
    setFilters({ ...filters, kinds: kinds.length === KINDS.length ? [] : KINDS.map(([id]) => id).filter((id) => kinds.includes(id)) });
  };
  /** #tag / @persona: lo aggiunge alla query, o lo toglie se c'è già. */
  const toggleToken = (token: string) => {
    const lc = (x: string) => x.toLocaleLowerCase('it-IT');
    setQ((cur) => {
      const parts = cur.split(/\s+/).filter(Boolean);
      const rest = parts.filter((w) => lc(w) !== lc(token));
      return rest.length < parts.length ? rest.join(' ') : `${[...parts, token].join(' ')} `;
    });
    inputRef.current?.focus();
  };
  const hasToken = (token: string) => q.toLocaleLowerCase('it-IT').split(/\s+/).includes(token.toLocaleLowerCase('it-IT'));

  const startSave = () => {
    setSaveError(null);
    setNaming(q.trim().slice(0, 60) || periodLabel(filters));
  };
  const save = async () => {
    const name = naming?.trim();
    if (!name) return;
    try {
      const { search } = await api<{ search: SavedSearch }>('/api/searches', {
        method: 'POST',
        body: { name, query: q.trim(), period: filters.period, from: filters.from || null, to: filters.to || null, kinds: filters.kinds },
      });
      saved.setData((d) => ({ searches: [...(d?.searches ?? []), search].sort((a, b) => a.name.localeCompare(b.name, 'it')) }));
      setNaming(null);
      inputRef.current?.focus();
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : 'Serve la connessione per salvare.');
    }
  };
  const applySaved = (s: SavedSearch) => {
    setFilters(fromSaved(s));
    setQ(s.query ? `${s.query} ` : '');
    setPanel(null);
    inputRef.current?.focus();
  };
  const removeSaved = async (s: SavedSearch) => {
    saved.setData((d) => d && { searches: d.searches.filter((x) => x.id !== s.id) });
    await api(`/api/searches/${s.id}`, { method: 'DELETE' }).catch(() => saved.refresh());
  };

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const dateLabel = (iso: string) => {
    const d = parseISODate(iso)!;
    return (
      <>
        <span className="font-semibold text-ink">{fmtDate.format(d)}</span>
        <span className="text-ink-soft capitalize"> · {weekdayName(d)}</span>
      </>
    );
  };

  let idx = -1;
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center sm:pt-[12vh] bg-black/35 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && searchStore.close()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ricerca"
        className="sheet w-full h-dvh pt-[var(--safe-top)] sm:pt-0 sm:h-auto sm:max-h-[72vh] sm:max-w-xl sm:rounded-2xl rounded-none flex flex-col overflow-hidden"
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-1 px-3 pt-3 border-b border-rule">
          {(
            [
              ['search', 'Ricerca', <Search key="s" size={14} />],
              ['ai', "Chiedi all'Agenda", <Sparkles key="a" size={14} />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 px-3 py-2 text-sm -mb-px border-b-2 ${tab === id ? 'border-accent text-accent font-semibold' : 'border-transparent text-ink-soft hover:text-ink'}`}
            >
              {icon}
              {label}
            </button>
          ))}
          <button className="ml-auto btn-ghost !p-1.5 mb-1" onClick={() => searchStore.close()} aria-label="Chiudi">
            <X size={18} />
          </button>
        </div>

        {tab === 'ai' ? (
          <AskAgenda />
        ) : (
          <>
            <div className="flex items-center gap-2 px-4 py-3 border-b border-rule">
              <Search size={18} className={`shrink-0 ${loading ? 'text-accent animate-pulse' : 'text-ink-soft'}`} aria-hidden />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                autoFocus
                placeholder="Cerca negli appunti… (#tag @persona per filtrare)"
                className="flex-1 bg-transparent outline-none text-base text-ink placeholder:text-ink-soft/70"
                aria-label="Testo da cercare"
                aria-controls="search-results"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="search"
              />
              {q && (
                <button className="btn-ghost !p-1" onClick={() => { setQ(''); inputRef.current?.focus(); }} aria-label="Cancella">
                  <X size={15} />
                </button>
              )}
            </div>

            <div className="px-4 py-2 border-b border-rule space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${filters.period !== 'all' ? 'border-accent text-accent bg-accent/10' : 'border-rule text-ink-soft hover:text-ink'}`}
                  aria-expanded={panel === 'period'}
                  onClick={() => setPanel(panel === 'period' ? null : 'period')}
                >
                  <CalendarRange size={13} /> {periodLabel(filters)} <ChevronDown size={12} />
                </button>
                {KINDS.map(([k, label]) => (
                  <button
                    key={k}
                    aria-pressed={filters.kinds.includes(k)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${filters.kinds.includes(k) ? 'border-accent text-accent bg-accent/10' : 'border-rule text-ink-soft hover:text-ink'}`}
                    onClick={() => toggleKind(k)}
                  >
                    {label}
                  </button>
                ))}
                <button
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs border-rule text-ink-soft hover:text-ink`}
                  aria-expanded={panel === 'tags'}
                  onClick={() => setPanel(panel === 'tags' ? null : 'tags')}
                  title="Filtra per #tag o @persona"
                >
                  #&thinsp;@ <ChevronDown size={12} />
                </button>
                {hasFilters(filters) && (
                  <button className="text-xs text-ink-soft hover:text-ink underline underline-offset-2 px-1" onClick={() => setFilters({ ...NO_FILTERS })}>
                    Azzera
                  </button>
                )}
                {active && naming === null && (
                  <button className="ml-auto inline-flex items-center gap-1 text-xs text-ink-soft hover:text-accent px-1 py-1" onClick={startSave} title="Salva questa ricerca">
                    <BookmarkPlus size={14} /> Salva
                  </button>
                )}
              </div>

              {panel === 'period' && (
                <div className="flex flex-wrap items-center gap-1.5 pb-1">
                  {PERIODS.map(([id, label]) => (
                    <button
                      key={id}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${filters.period === id ? 'border-accent text-accent bg-accent/10' : 'border-rule text-ink-soft hover:text-ink'}`}
                      onClick={() => {
                        setFilters({ ...filters, period: id });
                        if (id !== 'custom') setPanel(null);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                  {filters.period === 'custom' && (
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-ink-soft w-full pt-1">
                      dal
                      <input type="date" className="field !w-auto !py-1 !text-sm" value={filters.from} max={filters.to || undefined} onChange={(e) => setFilters({ ...filters, from: e.target.value })} aria-label="Dal giorno" />
                      al
                      <input type="date" className="field !w-auto !py-1 !text-sm" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilters({ ...filters, to: e.target.value })} aria-label="Al giorno" />
                    </span>
                  )}
                </div>
              )}

              {panel === 'tags' && (
                <div className="pb-1 max-h-40 overflow-y-auto space-y-1.5">
                  {!index.data && <p className="text-xs text-ink-soft">{index.error ? 'Elenco non disponibile.' : 'Carico…'}</p>}
                  {index.data && !index.data.tags.length && !index.data.mentions.length && (
                    <p className="text-xs text-ink-soft">Ancora nessun #tag o @persona negli appunti.</p>
                  )}
                  {index.data && (
                    <div className="flex flex-wrap gap-1.5">
                      {[...index.data.tags.slice(0, 30).map((t) => `#${t.name}`), ...index.data.mentions.slice(0, 30).map((m) => `@${m.name}`)].map((tok) => (
                        <button
                          key={tok}
                          aria-pressed={hasToken(tok)}
                          className={`${tok.startsWith('#') ? 'tag-chip' : 'mention-chip'} ${hasToken(tok) ? 'ring-2 ring-accent/60' : ''}`}
                          onClick={() => toggleToken(tok)}
                        >
                          {tok}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {naming !== null && (
                <form
                  className="flex items-center gap-2 pb-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save();
                  }}
                >
                  <input
                    autoFocus
                    className="field flex-1 !py-1 !text-sm"
                    value={naming}
                    maxLength={60}
                    onChange={(e) => setNaming(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setNaming(null);
                        inputRef.current?.focus();
                      }
                    }}
                    aria-label="Nome della ricerca"
                    placeholder="Nome della ricerca"
                  />
                  <button className="btn-primary !py-1 !px-3 text-sm" disabled={!naming.trim()}>Salva</button>
                  <button type="button" className="btn-ghost !p-1" onClick={() => setNaming(null)} aria-label="Annulla"><X size={15} /></button>
                </form>
              )}
              {saveError && naming !== null && <p className="text-xs text-danger">{saveError}</p>}
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain">
              {error === 'offline' && (
                <p className="flex items-center gap-2 px-5 py-6 text-sm text-ink-soft"><WifiOff size={16} /> La ricerca ha bisogno della connessione.</p>
              )}
              {error && error !== 'offline' && <p className="px-5 py-6 text-sm text-danger">{error}</p>}
              {!error && !active && (
                <div className="px-5 py-5 text-sm text-ink-soft space-y-1.5">
                  {(saved.data?.searches.length ?? 0) > 0 && (
                    <div className="-mx-5 mb-4">
                      <p className="section-label px-5 pb-1">Ricerche salvate</p>
                      <ul>
                        {saved.data!.searches.map((s) => (
                          <li key={s.id} className="group flex items-center hover:bg-rule/40">
                            <button className="flex-1 min-w-0 text-left px-5 py-2 flex items-center gap-2.5" onClick={() => applySaved(s)}>
                              <History size={15} className="shrink-0 text-ink-soft" />
                              <span className="min-w-0">
                                <span className="block text-ink truncate">{s.name}</span>
                                <span className="block text-[11px] truncate">{savedSummary(s)}</span>
                              </span>
                            </button>
                            <button className="btn-ghost !p-1.5 mr-3 sm:opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => void removeSaved(s)} aria-label={`Elimina la ricerca ${s.name}`}>
                              <Trash2 size={14} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <p>Cerca in tutti gli anni: appunti, attività, testo delle foto, documenti e link salvati.</p>
                  <p>
                    Filtra scrivendo <span className="tag-chip">#tag</span> o <span className="mention-chip">@persona</span>, anche insieme alle parole, o scegli un periodo.
                  </p>
                </div>
              )}
              {!error && active && res && !words.length && (filters.kinds.length === 0 || filters.kinds.some((k) => k === 'tasks' || k === 'photos' || k === 'docs')) && (
                <p className="px-5 pt-3 text-[11px] text-ink-soft">Senza parole cerco appunti e link: per attività, foto e documenti scrivi cosa cercare.</p>
              )}
              {!error && res && !hits.length && !loading && (
                <p className="px-5 py-6 text-sm italic text-ink-soft">Nessun risultato{q.trim() ? ` per “${q.trim()}”` : ''}{filters.period !== 'all' ? ` (${periodLabel(filters).toLocaleLowerCase('it-IT')})` : ''}.</p>
              )}

              {hits.length > 0 && (
                <ul ref={listRef} id="search-results" role="listbox" className="py-1.5">
                  {res!.pages.length > 0 && <li className="section-label px-5 pt-2 pb-1" role="presentation">Appunti</li>}
                  {res!.pages.map((p) => {
                    idx++;
                    const i = idx;
                    return (
                      <li key={`p${p.date}`} role="option" aria-selected={sel === i}>
                        <button
                          className={`w-full text-left px-5 py-2.5 ${sel === i ? 'bg-accent/10' : 'hover:bg-rule/40'}`}
                          onMouseEnter={() => setSel(i)}
                          onClick={() => go({ kind: 'page', hit: p })}
                        >
                          <span className="flex items-center text-sm">
                            {dateLabel(p.date)}
                            {sel === i && <CornerDownLeft size={13} className="ml-auto text-ink-soft" aria-hidden />}
                          </span>
                          <span className="search-snippet block mt-0.5 text-sm text-ink-soft line-clamp-2">{highlight(p.snippet, words)}</span>
                        </button>
                      </li>
                    );
                  })}
                  {res!.tasks.length > 0 && <li className="section-label px-5 pt-3 pb-1" role="presentation">Attività</li>}
                  {res!.tasks.map((t) => {
                    idx++;
                    const i = idx;
                    return (
                      <li key={`t${t.id}`} role="option" aria-selected={sel === i}>
                        <button
                          className={`w-full text-left px-5 py-2 flex items-start gap-2.5 ${sel === i ? 'bg-accent/10' : 'hover:bg-rule/40'}`}
                          onMouseEnter={() => setSel(i)}
                          onClick={() => go({ kind: 'task', hit: t })}
                        >
                          {t.isCompleted ? <CheckSquare size={15} className="mt-0.5 text-accent shrink-0" /> : <Square size={15} className="mt-0.5 text-ink-soft shrink-0" />}
                          <span className="min-w-0">
                            <span className={`search-snippet block text-sm ${t.isCompleted ? 'line-through text-ink-soft' : 'text-ink'}`}>{highlight(t.title, words)}</span>
                            <span className="block text-[11px] text-ink-soft">{fmtDate.format(parseISODate(t.date)!)}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {(res!.photos?.length ?? 0) > 0 && <li className="section-label px-5 pt-3 pb-1" role="presentation">Foto</li>}
                  {res!.photos?.map((ph) => {
                    idx++;
                    const i = idx;
                    return (
                      <li key={`f${ph.id}`} role="option" aria-selected={sel === i}>
                        <button
                          className={`w-full text-left px-5 py-2 flex items-start gap-3 ${sel === i ? 'bg-accent/10' : 'hover:bg-rule/40'}`}
                          onMouseEnter={() => setSel(i)}
                          onClick={() => go({ kind: 'photo', hit: ph })}
                        >
                          <img src={photoUrl(ph.id)} alt="" className="size-11 rounded object-cover shrink-0 bg-rule/50" loading="lazy" />
                          <span className="min-w-0">
                            <span className="block text-sm">{dateLabel(ph.date)}</span>
                            <span className="search-snippet block mt-0.5 text-sm text-ink-soft line-clamp-2">{highlight(ph.snippet, words)}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {(res!.docs?.length ?? 0) > 0 && <li className="section-label px-5 pt-3 pb-1" role="presentation">Documenti</li>}
                  {res!.docs?.map((d) => {
                    idx++;
                    const i = idx;
                    return (
                      <li key={`d${d.id}`} role="option" aria-selected={sel === i}>
                        <button
                          className={`w-full text-left px-5 py-2 flex items-start gap-2.5 ${sel === i ? 'bg-accent/10' : 'hover:bg-rule/40'}`}
                          onMouseEnter={() => setSel(i)}
                          onClick={() => go({ kind: 'doc', hit: d })}
                        >
                          <Paperclip size={15} className="mt-0.5 text-accent shrink-0" />
                          <span className="min-w-0">
                            <span className="search-snippet block text-sm truncate">{highlight(d.fileName, words)}</span>
                            {d.snippet.trim() && <span className="search-snippet block text-sm text-ink-soft line-clamp-2">{highlight(d.snippet, words)}</span>}
                            <span className="block text-[11px] text-ink-soft">{fmtDate.format(parseISODate(d.date)!)}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {(res!.links?.length ?? 0) > 0 && <li className="section-label px-5 pt-3 pb-1" role="presentation">Link salvati</li>}
                  {res!.links?.map((l) => {
                    idx++;
                    const i = idx;
                    return (
                      <li key={`l${l.id}`} role="option" aria-selected={sel === i}>
                        <a
                          href={l.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`w-full text-left px-5 py-2 flex items-start gap-2.5 ${sel === i ? 'bg-accent/10' : 'hover:bg-rule/40'}`}
                          onMouseEnter={() => setSel(i)}
                        >
                          <ExternalLink size={15} className={`mt-0.5 shrink-0 ${l.read ? 'text-ink-soft' : 'text-accent'}`} />
                          <span className="min-w-0">
                            <span className={`search-snippet block text-sm truncate ${l.read ? 'text-ink-soft' : 'text-ink'}`}>{highlight(l.title || prettyUrl(l.url), words)}</span>
                            {l.note && <span className="search-snippet block text-sm text-ink-soft line-clamp-2">{highlight(stripInline(l.note), words)}</span>}
                            <span className="block text-[11px] text-ink-soft truncate">
                              {l.siteName || prettyUrl(l.url, 40)} · {fmtDate.format(parseISODate(l.date)!)}
                            </span>
                          </span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="hidden sm:flex items-center gap-4 px-5 py-2 border-t border-rule text-[11px] text-ink-soft">
              <span><kbd>↑</kbd> <kbd>↓</kbd> per scegliere</span>
              <span><kbd>↵</kbd> per aprire</span>
              <span><kbd>esc</kbd> per chiudere</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
