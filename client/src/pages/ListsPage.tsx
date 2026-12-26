import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { BookmarkCheck, Check, ExternalLink, LogOut, Plus, Settings2, Trash2, Users, X } from 'lucide-react';
import { PageShell } from '../components/PageShell';
import { shortDate } from '../components/DayTasks';
import { useAuth } from '../auth/AuthContext';
import { api, ApiError } from '../lib/api';
import { useCachedApi } from '../lib/cache';
import { localDb } from '../lib/local';
import { LIST_ICONS, listsApi, sortItems, splitQuantity, type ListDetail, type ListItem, type ListMember, type ListSummary } from '../lib/lists';
import { syncNow } from '../lib/syncNow';
import { live, useLiveEvents } from '../lib/live';
import { useOnline } from '../lib/syncStatus';
import { normalizeTagName, TAG_NAME_RE } from '../lib/tagPrefs';

/** Aggiornamento delle liste condivise mentre sono aperte. */
const POLL_MS = 10_000;

const errText = (e: unknown, fallback = 'Operazione non riuscita') =>
  e instanceof ApiError ? e.message : navigator.onLine ? fallback : 'Sei offline: riprova appena torna la rete';

/**
 * Riscarica appena un familiare o un altro dispositivo cambia la lista (tempo reale), al ritorno sulla
 * scheda, col tasto sync e, se la connessione degli eventi manca, ogni 10 s con la pagina visibile.
 */
function useLiveRefresh(refresh: () => Promise<void>, listId?: string) {
  const ref = useRef(refresh);
  ref.current = refresh;
  useLiveEvents(
    (ev) => ev.type === 'resync' || (ev.type === 'lists' && (!listId || !ev.listId || ev.listId === listId)),
    () => void ref.current().catch(() => {}),
    400,
  );
  useEffect(() => {
    const quiet = () => void ref.current().catch(() => {});
    const t = window.setInterval(
      () => document.visibilityState === 'visible' && navigator.onLine && !live.isConnected() && quiet(),
      POLL_MS,
    );
    const onVisible = () => document.visibilityState === 'visible' && quiet();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', quiet);
    const off = syncNow.register(() => ref.current());
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', quiet);
      off();
    };
  }, []);
}

function Initials({ members, me }: { members: ListMember[]; me?: string }) {
  const others = members.filter((m) => m.id !== me);
  if (!others.length) return null;
  return (
    <span className="flex -space-x-1.5" title={`Condivisa con ${others.map((m) => m.displayName).join(', ')}`}>
      {others.slice(0, 4).map((m) => (
        <span key={m.id} className="h-6 w-6 rounded-full bg-accent/15 text-accent text-[11px] font-semibold grid place-items-center ring-2 ring-[var(--paper)]">
          {m.displayName.slice(0, 1).toUpperCase()}
        </span>
      ))}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Elenco delle liste                                                  */
/* ------------------------------------------------------------------ */

export function ListsIndexPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const online = useOnline();
  const { data, error: loadError, refresh } = useCachedApi<{ lists: ListSummary[] }>('/api/lists');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState(LIST_ICONS[0]!);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useLiveRefresh(refresh);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { list } = await listsApi.create(name.trim(), icon);
      navigate(`/lists/${list.id}`);
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }

  const lists = data?.lists ?? null;
  return (
    <PageShell
      title="Liste"
      actions={
        !creating && (
          <button className="btn-ghost inline-flex items-center gap-1 text-sm" onClick={() => setCreating(true)} disabled={!online}>
            <Plus size={17} /> Nuova lista
          </button>
        )
      }
    >
      {creating && (
        <form onSubmit={create} className="sheet p-5 mb-4 space-y-3">
          <label className="block text-sm font-semibold" htmlFor="new-list">Nuova lista</label>
          <input id="new-list" className="field" placeholder="Spesa, Regali di Natale, Farmacia…" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={60} />
          <IconPicker value={icon} onChange={setIcon} />
          {error && <p className="text-danger text-sm" role="alert">{error}</p>}
          <div className="flex gap-2 justify-end">
            <button type="button" className="btn-ghost" onClick={() => setCreating(false)}>Annulla</button>
            <button className="btn-primary" disabled={busy || !name.trim()}>Crea</button>
          </div>
        </form>
      )}

      {loadError && !lists && <p className="text-danger text-sm">{loadError}</p>}
      {!lists && !loadError && <div className="sheet p-6"><div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" /></div>}
      {lists && !lists.length && !creating && (
        <div className="sheet p-10 text-center">
          <p className="text-4xl" aria-hidden>🛒</p>
          <p className="mt-3 font-display text-2xl text-accent">Nessuna lista</p>
          <p className="mt-2 font-body italic text-ink-soft">
            Crea la lista della spesa o dei desideri e condividila con la famiglia: chi è al supermercato spunta, gli altri lo vedono.
          </p>
          <button className="btn-primary mt-5 inline-flex items-center gap-1.5" onClick={() => setCreating(true)} disabled={!online}>
            <Plus size={17} /> Crea una lista
          </button>
        </div>
      )}
      {lists && lists.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2">
          {lists.map((l) => (
            <li key={l.id}>
              <Link to={`/lists/${l.id}`} className="sheet p-5 flex items-center gap-4 hover:ring-2 hover:ring-accent/30 transition">
                <span className="text-3xl" aria-hidden>{l.icon}</span>
                <span className="flex-1 min-w-0">
                  <span className="block font-display text-lg text-ink truncate">{l.name}</span>
                  <span className="block text-xs text-ink-soft">
                    {l.openCount ? `${l.openCount} da prendere` : 'Tutto preso'}
                    {l.myTag && <span className="ml-1.5 tag-chip text-[11px]">#{l.myTag}</span>}
                  </span>
                </span>
                <Initials members={l.members} me={user?.id} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

function IconPicker({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Icona">
      {LIST_ICONS.map((i) => (
        <button
          key={i}
          type="button"
          role="radio"
          aria-checked={value === i}
          disabled={disabled}
          onClick={() => onChange(i)}
          className={`h-9 w-9 rounded-lg text-xl grid place-items-center ${value === i ? 'bg-accent/15 ring-2 ring-accent/50' : 'hover:bg-ink/5'}`}
        >
          {i}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Una lista                                                           */
/* ------------------------------------------------------------------ */

export function ListPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const online = useOnline();
  const url = `/api/lists/${id}`;
  const { data, setData, error: loadError } = useCachedApi<ListDetail>(url);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const pending = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const save = useCallback(
    (fn: (d: ListDetail) => ListDetail) =>
      setData((d) => {
        if (!d) return d;
        const next = fn(d);
        const open = next.items.filter((i) => !i.isChecked).length;
        const out = { ...next, list: { ...next.list, openCount: open }, items: sortItems(next.items) };
        void localDb()?.cache.put({ key: url, data: out, at: Date.now() }).catch(() => {});
        return out;
      }),
    [setData, url],
  );

  // Gli altri membri aggiungono e spuntano: si riscarica, ma non mentre una modifica è in viaggio.
  const refresh = useCallback(async () => {
    if (pending.current) return;
    const d = await api<ListDetail>(url);
    if (pending.current) return;
    setData(d);
    void localDb()?.cache.put({ key: url, data: d, at: Date.now() }).catch(() => {});
  }, [url, setData]);
  useLiveRefresh(refresh, id);

  const run = async (fn: () => Promise<void>, undo?: () => void) => {
    setError(null);
    pending.current++;
    try {
      await fn();
    } catch (e) {
      undo?.();
      setError(errText(e));
    } finally {
      pending.current--;
    }
  };

  async function add(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    inputRef.current?.focus();
    const { title, quantity } = splitQuantity(text);
    await run(
      async () => {
        const { item } = await listsApi.addItem(id, { title, quantity });
        save((d) => ({ ...d, items: [...d.items.filter((i) => i.id !== item.id), item] }));
      },
      () => setDraft(text),
    );
  }

  function toggle(item: ListItem) {
    const checked = !item.isChecked;
    const optimistic = { ...item, isChecked: checked, checkedAt: checked ? new Date().toISOString() : null, checkedBy: checked ? user?.id ?? null : null };
    save((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? optimistic : i)) }));
    void run(
      async () => {
        const { item: fresh } = await listsApi.updateItem(id, item.id, { isChecked: checked });
        save((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? fresh : i)) }));
      },
      () => save((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? item : i)) })),
    );
  }

  function clearChecked() {
    let removed: ListItem[] = [];
    save((d) => {
      removed = d.items.filter((i) => i.isChecked);
      return { ...d, items: d.items.filter((i) => !i.isChecked) };
    });
    // Non riuscito: si rimettono solo le voci tolte, senza perdere quelle aggiunte o spuntate nel frattempo.
    void run(
      async () => void (await listsApi.clearChecked(id)),
      () => save((d) => ({ ...d, items: [...d.items, ...removed.filter((r) => !d.items.some((i) => i.id === r.id))] })),
    );
  }

  if (loadError && !data) {
    return (
      <PageShell title="Liste" back="/lists">
        <p className="text-danger text-sm">{loadError}</p>
      </PageShell>
    );
  }
  if (!data) {
    return (
      <PageShell title="Liste" back="/lists">
        <div className="sheet p-6"><div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" /></div>
      </PageShell>
    );
  }

  const { list, items } = data;
  const open = items.filter((i) => !i.isChecked);
  const done = items.filter((i) => i.isChecked);
  const shared = list.members.length > 1;
  const nameOf = (uid: string | null) => list.members.find((m) => m.id === uid)?.displayName;

  return (
    <PageShell
      back="/lists"
      title={<span className="inline-flex items-center gap-2"><span aria-hidden>{list.icon}</span>{list.name}</span>}
      actions={
        <>
          <Initials members={list.members} me={user?.id} />
          <button
            className={`btn-ghost ${showSettings ? 'text-accent' : ''}`}
            onClick={() => setShowSettings((s) => !s)}
            aria-expanded={showSettings}
            aria-label="Impostazioni della lista"
            title="Impostazioni della lista"
          >
            <Settings2 size={19} />
          </button>
        </>
      }
    >
      {showSettings && (
        <ListSettings
          list={list}
          me={user?.id ?? ''}
          onChange={(next) => setData((d) => (d ? { ...d, ...next } : d))}
          onGone={() => navigate('/lists', { replace: true })}
          onClose={() => setShowSettings(false)}
        />
      )}

      <form onSubmit={add} className="sheet p-3 mb-3 flex gap-2">
        <input
          ref={inputRef}
          className="field"
          placeholder={online ? 'Aggiungi… (es. 2 latte)' : 'Offline: la lista è in sola lettura'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={!online}
          maxLength={200}
          aria-label="Nuova voce"
          enterKeyHint="done"
        />
        <button className="btn-primary !px-3" disabled={!online || !draft.trim()} aria-label="Aggiungi">
          <Plus size={20} />
        </button>
      </form>
      {error && <p className="text-danger text-sm mb-3" role="alert">{error}</p>}

      <section className="sheet px-4 py-2">
        {!open.length ? (
          <p className="py-6 text-center font-body italic text-ink-soft">
            {done.length ? 'Tutto preso.' : 'Lista vuota.'}
            {list.myTag ? <> Puoi aggiungere anche dagli appunti: <span className="tag-chip not-italic">#{list.myTag}</span> latte</> : null}
          </p>
        ) : (
          <ul className="divide-y divide-rule">
            {open.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                listId={id}
                editing={editing === item.id}
                onEdit={(on) => setEditing(on ? item.id : null)}
                onToggle={() => toggle(item)}
                addedBy={shared && item.createdBy !== user?.id ? nameOf(item.createdBy) : undefined}
                mine={item.sourceUserId === user?.id}
                online={online}
                run={run}
                save={save}
              />
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 && (
        <section className="mt-4">
          <div className="flex items-center justify-between px-1 mb-1.5">
            <h2 className="text-xs uppercase tracking-wider text-ink-soft">Presi ({done.length})</h2>
            <button className="btn-ghost text-xs inline-flex items-center gap-1" onClick={clearChecked} disabled={!online}>
              <Trash2 size={13} /> Svuota
            </button>
          </div>
          <ul className="sheet px-4 py-1 divide-y divide-rule">
            {done.map((item) => (
              <li key={item.id} className="py-2 flex items-center gap-3">
                <input type="checkbox" className="task-check" checked onChange={() => toggle(item)} disabled={!online} aria-label={`Rimetti da prendere: ${item.title}`} />
                <span className="flex-1 min-w-0 text-sm text-ink-soft line-through break-words">
                  {item.title}
                  {item.quantity && <span className="ml-1.5">· {item.quantity}</span>}
                </span>
                {item.url && <OpenLink url={item.url} title={item.title} />}
                {shared && item.checkedBy && <span className="text-[11px] text-ink-soft">{item.checkedBy === user?.id ? 'tu' : nameOf(item.checkedBy)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageShell>
  );
}

function ItemRow({
  item,
  listId,
  editing,
  onEdit,
  onToggle,
  addedBy,
  mine,
  online,
  run,
  save,
}: {
  item: ListItem;
  listId: string;
  editing: boolean;
  onEdit: (on: boolean) => void;
  onToggle: () => void;
  addedBy?: string;
  mine: boolean;
  online: boolean;
  run: (fn: () => Promise<void>, undo?: () => void) => Promise<void>;
  save: (fn: (d: ListDetail) => ListDetail) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [quantity, setQuantity] = useState(item.quantity);
  const [note, setNote] = useState(item.note);

  useEffect(() => {
    if (!editing) {
      setTitle(item.title);
      setQuantity(item.quantity);
      setNote(item.note);
    }
  }, [editing, item.title, item.quantity, item.note]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    onEdit(false);
    await run(async () => {
      const { item: fresh } = await listsApi.updateItem(listId, item.id, { title: title.trim(), quantity: quantity.trim(), note: note.trim() });
      save((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? fresh : i)) }));
    });
  }

  function remove() {
    onEdit(false);
    save((d) => ({ ...d, items: d.items.filter((i) => i.id !== item.id) }));
    void run(
      async () => void (await listsApi.removeItem(listId, item.id)),
      () => save((d) => (d.items.some((i) => i.id === item.id) ? d : { ...d, items: [...d.items, item] })),
    );
  }

  if (editing) {
    return (
      <li className="py-3">
        <form onSubmit={submit} className="space-y-2">
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Voce" autoFocus maxLength={200} />
          <div className="flex gap-2">
            <input className="field w-28" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Quantità" aria-label="Quantità" maxLength={30} />
            <input className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Nota (marca, negozio…)" aria-label="Nota" maxLength={300} />
          </div>
          {item.sourceDate && (
            <p className="text-xs text-ink-soft">Viene dagli appunti: se cambi la frase, la voce si aggiorna.</p>
          )}
          {item.url && (
            <p className="text-xs text-ink-soft break-all">
              Viene da un link salvato in Da leggere: se cambi il link o la sua nota, la voce si aggiorna. {item.url}
            </p>
          )}
          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost text-danger inline-flex items-center gap-1 text-sm" onClick={remove}>
              <Trash2 size={15} /> Elimina
            </button>
            <span className="flex-1" />
            <button type="button" className="btn-ghost" onClick={() => onEdit(false)} aria-label="Annulla"><X size={17} /></button>
            <button className="btn-primary !py-2 inline-flex items-center gap-1" disabled={!title.trim()}><Check size={16} /> Salva</button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="py-2.5 flex items-start gap-3">
      <input type="checkbox" className="task-check mt-[3px] !h-5 !w-5" checked={false} onChange={onToggle} disabled={!online} aria-label={`Preso: ${item.title}`} />
      <button type="button" className="flex-1 min-w-0 text-left" onClick={() => online && onEdit(true)} title="Modifica">
        <span className="text-[15px] text-ink break-words">{item.title}</span>
        {item.quantity && <span className="ml-2 tag-chip text-[11px]">{item.quantity}</span>}
        {item.note && <span className="block text-xs text-ink-soft break-words">{item.note}</span>}
        {(addedBy || (mine && (item.sourceDate || item.url))) && (
          <span className="block text-[11px] text-ink-soft/80">
            {addedBy && <>da {addedBy}</>}
            {addedBy && mine && (item.sourceDate || item.url) && ' · '}
            {mine && item.sourceDate && <>dagli appunti</>}
            {mine && item.url && <><BookmarkCheck size={10} className="inline -mt-0.5" aria-hidden /> link salvato</>}
          </span>
        )}
      </button>
      {item.url && <OpenLink url={item.url} title={item.title} />}
      {mine && item.sourceDate && (
        <Link to={`/day/${item.sourceDate}`} className="btn-ghost !p-1 text-[11px] text-ink-soft" title="Apri il giorno">
          {shortDate(item.sourceDate)}
        </Link>
      )}
    </li>
  );
}

/** Apre nel browser la pagina di una voce che viene da un link salvato. */
function OpenLink({ url, title }: { url: string; title: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="btn-ghost !p-1.5 text-accent shrink-0" title="Apri il link" aria-label={`Apri il link: ${title}`}>
      <ExternalLink size={16} />
    </a>
  );
}

/* ------------------------------------------------------------------ */
/* Impostazioni della lista                                            */
/* ------------------------------------------------------------------ */

function ListSettings({
  list,
  me,
  onChange,
  onGone,
  onClose,
}: {
  list: ListSummary;
  me: string;
  onChange: (next: Partial<ListDetail>) => void;
  onGone: () => void;
  onClose: () => void;
}) {
  const online = useOnline();
  const [name, setName] = useState(list.name);
  const [tag, setTag] = useState(list.myTag ? `#${list.myTag}` : '');
  const [family, setFamily] = useState<ListMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (list.isOwner) listsApi.family().then((r) => setFamily(r.users)).catch(() => setFamily([]));
  }, [list.isOwner]);

  const act = async (what: string, fn: () => Promise<void>) => {
    setError(null);
    setSaved(null);
    try {
      await fn();
      setSaved(what);
    } catch (e) {
      setError(errText(e));
    }
  };

  const memberIds = new Set(list.members.map((m) => m.id));
  const toggleMember = (uid: string) => {
    const next = new Set(memberIds);
    if (next.has(uid)) next.delete(uid);
    else next.add(uid);
    void act('members', async () => {
      const r = await listsApi.setMembers(list.id, [...next]);
      onChange({ list: r.list });
    });
  };

  const tagValue = normalizeTagName(tag);
  const tagInvalid = !!tagValue && !TAG_NAME_RE.test(tagValue);

  return (
    <section className="sheet p-5 mb-4 space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg text-accent">Impostazioni della lista</h2>
        <button className="btn-ghost !p-1.5" onClick={onClose} aria-label="Chiudi"><X size={17} /></button>
      </div>

      {list.isOwner && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && name.trim() !== list.name) void act('name', async () => onChange({ list: (await listsApi.update(list.id, { name: name.trim() })).list }));
          }}
        >
          <label className="block text-sm font-semibold" htmlFor="list-name">Nome e icona</label>
          <div className="flex gap-2">
            <input id="list-name" className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} disabled={!online} />
            <button className="btn-primary !py-2" disabled={!online || !name.trim() || name.trim() === list.name}>Salva</button>
          </div>
          <IconPicker
            value={list.icon}
            disabled={!online}
            onChange={(icon) => void act('icon', async () => onChange({ list: (await listsApi.update(list.id, { icon })).list }))}
          />
        </form>
      )}

      <div className="space-y-2">
        <p className="text-sm font-semibold inline-flex items-center gap-1.5"><Users size={15} /> Condivisa con</p>
        {list.isOwner ? (
          family === null ? (
            <div className="h-4 w-1/3 rounded bg-rule/70 animate-pulse" />
          ) : (
            <ul className="space-y-1">
              {family.map((u) => (
                <li key={u.id}>
                  <label className="flex items-center gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      className="task-check"
                      checked={u.id === me || memberIds.has(u.id)}
                      disabled={u.id === me || !online}
                      onChange={() => toggleMember(u.id)}
                    />
                    {u.displayName}
                    {u.id === me && <span className="text-xs text-ink-soft">(tu)</span>}
                  </label>
                </li>
              ))}
            </ul>
          )
        ) : (
          <p className="text-sm text-ink-soft">{list.members.map((m) => (m.id === me ? 'tu' : m.displayName)).join(', ')}</p>
        )}
        {saved === 'members' && <p className="text-xs text-emerald-700">Condivisione aggiornata</p>}
      </div>

      {list.members.length > 1 && (
        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            className="task-check mt-0.5"
            checked={!list.muted}
            disabled={!online}
            onChange={(e) => {
              const muted = !e.target.checked;
              void act('muted', async () => onChange({ list: { ...list, muted: (await listsApi.setMuted(list.id, muted)).muted } }));
            }}
          />
          <span>
            Avvisami quando gli altri aggiungono voci
            <span className="block text-xs text-ink-soft">Una notifica sola per più voci aggiunte di fila. Si spengono per tutte le liste in Impostazioni → Notifiche.</span>
          </span>
        </label>
      )}

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (tagInvalid) return;
          void act('tag', async () => onChange(await listsApi.setTag(list.id, tagValue || null)));
        }}
      >
        <label className="block text-sm font-semibold" htmlFor="list-tag">Il tuo tag per questa lista</label>
        <div className="flex gap-2">
          <input
            id="list-tag"
            className="field"
            placeholder="#spesa"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            maxLength={41}
            disabled={!online}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <button className="btn-primary !py-2" disabled={!online || tagInvalid || (tagValue || null) === list.myTag}>Salva</button>
        </div>
        <p className="text-xs text-ink-soft">
          Scrivi per esempio <span className="tag-chip">#{tagValue && !tagInvalid ? tagValue : 'spesa'}</span> latte in una pagina dell’agenda: la riga
          diventa una voce di questa lista (anche quelle degli ultimi 30 giorni). Le righe con un tag privato restano fuori. Il tag è solo tuo:
          ogni membro può sceglierne uno.
        </p>
        {tagInvalid && <p className="text-danger text-xs">Tag non valido: usa lettere, numeri, _ o -</p>}
        {saved === 'tag' && <p className="text-xs text-emerald-700">Tag salvato</p>}
      </form>

      {error && <p className="text-danger text-sm" role="alert">{error}</p>}

      <div className="pt-3 border-t border-rule">
        {list.isOwner ? (
          <button
            className="btn-ghost text-danger inline-flex items-center gap-1.5 text-sm"
            disabled={!online}
            onClick={() => {
              if (confirm(`Eliminare la lista "${list.name}" e tutte le sue voci${list.members.length > 1 ? ' per tutti i membri' : ''}?`)) {
                void act('delete', async () => {
                  await listsApi.remove(list.id);
                  onGone();
                });
              }
            }}
          >
            <Trash2 size={15} /> Elimina lista
          </button>
        ) : (
          <button
            className="btn-ghost text-danger inline-flex items-center gap-1.5 text-sm"
            disabled={!online}
            onClick={() => {
              if (confirm(`Lasciare la lista "${list.name}"? Potrà ricondividerla solo chi l'ha creata.`)) {
                void act('leave', async () => {
                  await listsApi.leave(list.id);
                  onGone();
                });
              }
            }}
          >
            <LogOut size={15} /> Lascia la lista
          </button>
        )}
      </div>
    </section>
  );
}
