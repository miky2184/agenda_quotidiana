import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BookmarkPlus, Check, ClipboardPaste, Copy, MoreHorizontal, RefreshCw, RotateCcw, Search, Share, Smartphone, StickyNote, Trash2 } from 'lucide-react';
import { PageShell } from '../components/PageShell';
import { Popover } from '../components/Popover';
import { FormatBar, FormattedText, formatKeyDown } from '../components/InlineFormat';
import { api, ApiError } from '../lib/api';
import { useCachedApi } from '../lib/cache';
import { useLiveEvents } from '../lib/live';
import { toISODate, todayISO } from '../lib/dates';
import { findUrl, prettyUrl, savedLabel, type LinkList, type SavedLink } from '../lib/links';

type Tab = 'unread' | 'read';

/**
 * Da leggere: link salvati per dopo. Si aggiungono qui (incolla), dal menu Condividi dell'iPhone
 * (Comando rapido, vedi Impostazioni) o dal segnalibro sul computer; si aprono nel browser.
 */
export function LinksPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'read' ? 'read' : 'unread';
  // Arrivo dal menu Condividi (Android) o dal segnalibro: link precompilato, si conferma con un tocco.
  const shared = findUrl(params.get('url'), params.get('text'), params.get('title'));
  const [draft, setDraft] = useState(shared ?? '');
  const [note, setNote] = useState('');
  const noteRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const today = todayISO();

  const url = `/api/links?status=${tab}`;
  const { data, setData, error: loadError, refresh } = useCachedApi<LinkList>(url);
  useLiveEvents((ev) => ev.type === 'links' || ev.type === 'resync', () => void refresh().catch(() => {}), 400);

  useEffect(() => {
    if (shared) setDraft(shared);
  }, [shared]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(t);
  }, [flash]);

  const setTab = (t: Tab) => setParams(t === 'unread' ? {} : { tab: t }, { replace: true });
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Operazione non riuscita');

  async function save() {
    const value = draft.trim();
    if (!value) return;
    setSaving(true);
    setError(null);
    try {
      const r = await api<{ link: SavedLink; existed: boolean }>('/api/links', { body: { url: value, note: note.trim() || undefined } });
      setDraft('');
      setNote('');
      if (shared) setParams(tab === 'read' ? { tab } : {}, { replace: true });
      setFlash(r.existed ? 'Era già salvato: è tornato tra i da leggere' : 'Salvato');
      if (tab === 'unread') {
        setData((d) => (d ? { ...d, links: [r.link, ...d.links.filter((l) => l.id !== r.link.id)] } : d));
      }
      void refresh().catch(() => {});
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      setDraft(findUrl(text) ?? text.trim());
    } catch {
      setError('Non riesco a leggere gli appunti: incolla il link nel campo');
    }
  }

  const drop = (id: string, moved: Tab | null) =>
    setData((d) =>
      d
        ? {
            links: d.links.filter((l) => l.id !== id),
            counts: {
              unread: d.counts.unread - (tab === 'unread' ? 1 : 0) + (moved === 'unread' ? 1 : 0),
              read: d.counts.read - (tab === 'read' ? 1 : 0) + (moved === 'read' ? 1 : 0),
            },
          }
        : d,
    );
  const replace = (link: SavedLink) => setData((d) => (d ? { ...d, links: d.links.map((l) => (l.id === link.id ? link : l)) } : d));

  async function patch(link: SavedLink, body: object) {
    try {
      return (await api<{ link: SavedLink }>(`/api/links/${link.id}`, { method: 'PATCH', body })).link;
    } catch (e) {
      fail(e);
      return null;
    }
  }

  async function toggleRead(link: SavedLink) {
    drop(link.id, tab === 'unread' ? 'read' : 'unread');
    if (!(await patch(link, { read: tab === 'unread' }))) void refresh().catch(() => {});
  }

  async function remove(link: SavedLink) {
    if (!window.confirm(`Eliminare «${link.title || prettyUrl(link.url)}»?`)) return;
    drop(link.id, null);
    try {
      await api(`/api/links/${link.id}`, { method: 'DELETE' });
    } catch (e) {
      fail(e);
      void refresh().catch(() => {});
    }
  }

  async function reload(link: SavedLink) {
    try {
      replace((await api<{ link: SavedLink }>(`/api/links/${link.id}/refresh`, { body: {} })).link);
    } catch (e) {
      fail(e);
    }
  }

  const links = data?.links ?? null;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!links || !q) return links;
    return links.filter((l) => [l.title, l.description, l.siteName, l.note, l.url].some((s) => s.toLowerCase().includes(q)));
  }, [links, query]);

  return (
    <PageShell
      title="Da leggere"
      actions={
        <Link to="/settings#salva-da-iphone" className="btn-ghost" title="Salva link dal menu Condividi dell'iPhone" aria-label="Salva link da iPhone">
          <Smartphone size={19} />
        </Link>
      }
    >
      <form
        className="sheet p-4 mb-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {shared && <p className="text-xs text-accent mb-2">Link ricevuto: tocca Salva per metterlo tra i da leggere.</p>}
        <div className="flex items-center gap-2">
          <BookmarkPlus size={18} className="text-accent shrink-0" aria-hidden />
          <input
            className="flex-1 min-w-0 bg-transparent border-b border-dashed border-rule focus:border-accent outline-none text-sm py-1.5 placeholder:text-ink-soft/70"
            placeholder="Incolla un link da leggere dopo…"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="Link da salvare"
          />
          {'clipboard' in navigator && 'readText' in navigator.clipboard && !draft && (
            <button type="button" className="btn-ghost !p-1.5" onClick={() => void paste()} title="Incolla" aria-label="Incolla dagli appunti">
              <ClipboardPaste size={17} />
            </button>
          )}
          <button type="submit" className="btn-primary !py-1.5 text-sm" disabled={!draft.trim() || saving}>
            {saving ? 'Salvo…' : 'Salva'}
          </button>
        </div>
        {draft.trim() && (
          <div className="mt-2 ml-7 flex items-center gap-1">
            <input
              ref={noteRef}
              className="flex-1 min-w-0 bg-transparent border-b border-dashed border-rule focus:border-accent outline-none text-xs py-1 placeholder:text-ink-soft/70"
              placeholder="Una nota, se vuoi: con un #tag finisce nel Dossier e nella lista collegata"
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => formatKeyDown(e, setNote)}
              aria-label="Nota"
            />
            <FormatBar target={noteRef} setValue={setNote} className="shrink-0" />
          </div>
        )}
        {flash && <p className="mt-2 text-xs text-accent" role="status">{flash}</p>}
        {error && (
          <p className="mt-2 text-xs text-danger" role="alert" onClick={() => setError(null)}>
            {error}
          </p>
        )}
      </form>

      <div className="flex items-end gap-2 mb-3 border-b border-rule">
        <div role="tablist" className="flex gap-1">
          {([
            ['unread', 'Da leggere', data?.counts.unread],
            ['read', 'Letti', data?.counts.read],
          ] as const).map(([id, label, n]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`px-3 py-2 text-sm -mb-px border-b-2 ${tab === id ? 'border-accent text-accent font-semibold' : 'border-transparent text-ink-soft hover:text-ink'}`}
            >
              {label}
              {!!n && <span className="ml-1.5 text-[11px] tabular-nums opacity-80">{n}</span>}
            </button>
          ))}
        </div>
        {(links?.length ?? 0) > 6 && (
          <label className="ml-auto mb-1.5 flex items-center gap-1.5 text-ink-soft">
            <Search size={14} aria-hidden />
            <input
              className="w-28 sm:w-44 bg-transparent border-b border-rule focus:border-accent outline-none text-sm py-0.5"
              placeholder="Cerca…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Cerca tra i link"
            />
          </label>
        )}
      </div>

      {loadError && !links ? (
        <p className="text-danger text-sm">{loadError}</p>
      ) : !shown ? (
        <div className="sheet p-6"><div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" /></div>
      ) : shown.length === 0 ? (
        <div className="sheet p-8 text-center">
          {query ? (
            <p className="font-body italic text-ink-soft">Nessun link trovato.</p>
          ) : tab === 'read' ? (
            <p className="font-body italic text-ink-soft">Ancora nessun link letto.</p>
          ) : (
            <>
              <p className="font-display text-2xl text-accent">Niente da leggere</p>
              <p className="mt-2 font-body italic text-ink-soft">
                Incolla qui un link, oppure salvalo da Safari con Condividi → «Salva nell’Agenda».{' '}
                <Link to="/settings#salva-da-iphone" className="text-accent not-italic hover:underline">Come si attiva</Link>
              </p>
            </>
          )}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {shown.map((l) => (
            <LinkCard key={l.id} link={l} today={today} read={tab === 'read'} onToggleRead={toggleRead} onRemove={remove} onReload={reload} onNote={async (n) => {
              const next = await patch(l, { note: n });
              if (next) replace(next);
            }} />
          ))}
        </ul>
      )}
    </PageShell>
  );
}

function LinkCard({ link, today, read, onToggleRead, onRemove, onReload, onNote }: {
  link: SavedLink;
  today: string;
  read: boolean;
  onToggleRead: (l: SavedLink) => void;
  onRemove: (l: SavedLink) => void;
  onReload: (l: SavedLink) => Promise<void>;
  onNote: (note: string) => Promise<void>;
}) {
  const [imgOk, setImgOk] = useState(true);
  const [editing, setEditing] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const title = link.title || prettyUrl(link.url);
  const site = link.siteName || prettyUrl(link.url, 40).split('/')[0];
  const open = { href: link.url, target: '_blank', rel: 'noopener noreferrer' } as const;

  return (
    <li className="sheet p-3.5 flex gap-3">
      <div className="flex-1 min-w-0">
        <a {...open} className="block group">
          <p className="text-[11px] text-ink-soft truncate">
            {site} · {read && link.readAt ? `letto ${savedLabel(toISODate(new Date(link.readAt)), today)}` : savedLabel(link.savedOn, today)}
            {link.source === 'share' && <span title="Dal menu Condividi"> · <Share size={10} className="inline -mt-0.5" aria-label="dal menu Condividi" /></span>}
          </p>
          <p className={`mt-0.5 font-medium leading-snug break-words line-clamp-3 group-hover:text-accent ${read ? 'text-ink-soft' : 'text-ink'}`}>{title}</p>
          {link.description && <p className="mt-0.5 text-xs text-ink-soft leading-snug line-clamp-2 break-words">{link.description}</p>}
          {!link.fetchedAt && <p className="mt-0.5 text-[11px] text-ink-soft italic">Leggo l’anteprima…</p>}
        </a>
        {editing ? (
          <>
          <textarea
            ref={noteRef}
            autoFocus
            defaultValue={link.note}
            maxLength={2000}
            rows={2}
            className="mt-1.5 w-full rounded-md border border-rule bg-paper px-2 py-1 text-xs"
            placeholder="Una nota per te (#tag per Dossier e liste)"
            onBlur={(e) => {
              setEditing(false);
              if (e.target.value.trim() !== link.note) void onNote(e.target.value);
            }}
            onKeyDown={(e) => {
              if (formatKeyDown(e)) return;
              if (e.key === 'Escape') setEditing(false);
              if (e.key === 'Enter' && !e.shiftKey) e.currentTarget.blur();
            }}
          />
          <FormatBar target={noteRef} className="-ml-1 -mt-0.5" />
          </>
        ) : (
          link.note && (
            <p className="mt-1.5 text-xs font-body italic text-ink break-words cursor-text" onClick={() => setEditing(true)}>
              <NoteText note={link.note} />
            </p>
          )
        )}
        <div className="mt-1.5 -ml-1.5 flex items-center gap-1 text-xs">
          <button type="button" className="btn-ghost !px-1.5 !py-1 inline-flex items-center gap-1 text-ink-soft hover:text-accent" onClick={() => onToggleRead(link)}>
            {read ? <><RotateCcw size={13} /> Da leggere</> : <><Check size={13} /> Letto</>}
          </button>
          <Popover
            align="left"
            trigger={({ toggle }) => (
              <button type="button" className="btn-ghost !p-1 text-ink-soft" onClick={toggle} aria-label={`Altre azioni per ${title}`}>
                <MoreHorizontal size={15} />
              </button>
            )}
          >
            {(close) => (
              <div className="-m-2 min-w-48 text-sm" role="menu">
                <MenuItem onClick={() => { close(); setEditing(true); }}><StickyNote size={14} /> {link.note ? 'Modifica la nota' : 'Aggiungi una nota'}</MenuItem>
                {'share' in navigator && (
                  <MenuItem onClick={() => { close(); void navigator.share({ title, url: link.url }).catch(() => {}); }}><Share size={14} /> Condividi…</MenuItem>
                )}
                <MenuItem
                  onClick={() => {
                    void navigator.clipboard?.writeText(link.url).then(() => {
                      setCopied(true);
                      setTimeout(() => { setCopied(false); close(); }, 900);
                    });
                  }}
                >
                  {copied ? <Check size={14} className="text-accent" /> : <Copy size={14} />} {copied ? 'Copiato' : 'Copia il link'}
                </MenuItem>
                <MenuItem
                  onClick={async () => {
                    setBusy(true);
                    close();
                    await onReload(link);
                    setBusy(false);
                    setImgOk(true);
                  }}
                >
                  <RefreshCw size={14} /> Aggiorna l’anteprima
                </MenuItem>
                <MenuItem danger onClick={() => { close(); onRemove(link); }}><Trash2 size={14} /> Elimina</MenuItem>
              </div>
            )}
          </Popover>
          {busy && <RefreshCw size={12} className="animate-spin text-ink-soft" aria-label="Aggiorno" />}
          {link.fetchError && !busy && <span className="text-[11px] text-ink-soft truncate" title={link.fetchError}>anteprima non disponibile</span>}
        </div>
      </div>
      {link.imageUrl && imgOk && (
        <a {...open} className="shrink-0" tabIndex={-1} aria-hidden>
          <img
            src={link.imageUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgOk(false)}
            className={`w-20 h-20 sm:w-24 sm:h-24 rounded-lg object-cover bg-rule/40 ${read ? 'opacity-70' : ''}`}
          />
        </a>
      )}
    </li>
  );
}

const NOTE_TAG = /(^|[\s([{"'«“])#([\p{L}\p{N}_][\p{L}\p{N}_-]*)/gu;

/** Nota del link: grassetto, corsivo e barrato; i #tag sono chip che aprono il fascicolo del tag nel Dossier. */
function NoteText({ note }: { note: string }) {
  return <FormattedText text={note} renderText={(t, key) => <TagChips key={key} note={t} />} />;
}

function TagChips({ note }: { note: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of note.matchAll(NOTE_TAG)) {
    const start = m.index + m[1]!.length;
    parts.push(note.slice(last, start));
    const tag = m[2]!;
    parts.push(
      <Link key={start} to={`/dossier/tag/${encodeURIComponent(tag.toLocaleLowerCase('it-IT'))}`} className="tag-chip not-italic" onClick={(e) => e.stopPropagation()}>
        #{tag}
      </Link>,
    );
    last = start + tag.length + 1;
  }
  parts.push(note.slice(last));
  return <>{parts}</>;
}

function MenuItem({ children, onClick, danger }: { children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={`w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-rule/40 rounded ${danger ? 'text-danger' : 'text-ink'}`}>
      {children}
    </button>
  );
}
