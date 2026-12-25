import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { CheckSquare, CornerDownLeft, Search, Sparkles, Square, WifiOff, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { searchStore, useSearchOpen } from '../lib/searchStore';
import { parseISODate, weekdayName } from '../lib/dates';
import { photoUrl } from '../lib/media';
import { AskAgenda } from './AskAgenda';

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
type Hit = { kind: 'page'; hit: PageHit } | { kind: 'task'; hit: TaskHit } | { kind: 'photo'; hit: PhotoHit };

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
  const [res, setRes] = useState<{ pages: PageHit[]; tasks: TaskHit[]; photos?: PhotoHit[] } | null>(null);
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
    const term = q.trim();
    if (!term) {
      ++seq.current; // una ricerca ancora in corso non deve riempire il campo vuoto
      setRes(null);
      setError(null);
      setLoading(false);
      return;
    }
    const id = ++seq.current;
    setLoading(true);
    const t = window.setTimeout(() => {
      api<{ pages: PageHit[]; tasks: TaskHit[]; photos?: PhotoHit[] }>(`/api/search?q=${encodeURIComponent(term)}`)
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
  }, [q]);

  const words = useMemo(
    () => q.replace(/(^|\s)[#@]\S+/g, ' ').toLocaleLowerCase('it-IT').match(/[\p{L}\p{N}]+/gu) ?? [],
    [q],
  );
  const hits: Hit[] = useMemo(
    () => [
      ...(res?.pages ?? []).map((hit) => ({ kind: 'page' as const, hit })),
      ...(res?.tasks ?? []).map((hit) => ({ kind: 'task' as const, hit })),
      ...(res?.photos ?? []).map((hit) => ({ kind: 'photo' as const, hit })),
    ],
    [res],
  );

  const go = (h: Hit) => {
    searchStore.close();
    navigate(`/day/${h.hit.date}`);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      searchStore.close();
    } else if (tab !== 'search') {
      return;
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

            <div className="flex-1 overflow-y-auto overscroll-contain">
              {error === 'offline' && (
                <p className="flex items-center gap-2 px-5 py-6 text-sm text-ink-soft"><WifiOff size={16} /> La ricerca ha bisogno della connessione.</p>
              )}
              {error && error !== 'offline' && <p className="px-5 py-6 text-sm text-danger">{error}</p>}
              {!error && !q.trim() && (
                <div className="px-5 py-6 text-sm text-ink-soft space-y-1.5">
                  <p>Cerca in tutti gli anni: appunti, attività e testo delle foto.</p>
                  <p>
                    Filtra scrivendo <span className="tag-chip">#tag</span> o <span className="mention-chip">@persona</span>, anche insieme alle parole.
                  </p>
                </div>
              )}
              {!error && res && !hits.length && !loading && <p className="px-5 py-6 text-sm italic text-ink-soft">Nessun risultato per “{q.trim()}”.</p>}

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
