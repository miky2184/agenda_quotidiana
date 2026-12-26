import { useEffect, useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { CalendarFeed } from '../lib/types';

const PALETTE = ['#7A283B', '#2F5D46', '#24385B', '#8A5A33', '#B0812F', '#5B4A7A'];
const fmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Calendari Google (indirizzo segreto .ics, sola lettura), sincronizzati ogni 15 minuti. */
export function CalendarPanel() {
  const [feeds, setFeeds] = useState<CalendarFeed[] | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [color, setColor] = useState(PALETTE[0]!);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api<{ feeds: CalendarFeed[] }>('/api/calendar/feeds').then((r) => setFeeds(r.feeds)).catch((e) => setError((e as Error).message));
  }, []);

  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Operazione non riuscita');

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy('new');
    try {
      const r = await api<{ feed: CalendarFeed; events: number }>('/api/calendar/feeds', { body: { name: name.trim(), icalUrl: url.trim(), color } });
      setFeeds((f) => [...(f ?? []), r.feed].sort((a, b) => a.name.localeCompare(b.name)));
      setName('');
      setUrl('');
      setNotice(`“${r.feed.name}” aggiunto: ${r.events} eventi importati.`);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function sync(feed: CalendarFeed) {
    setError(null);
    setNotice(null);
    setBusy(feed.id);
    try {
      const r = await api<{ feed: CalendarFeed; events: number }>(`/api/calendar/feeds/${feed.id}/sync`, { method: 'POST' });
      setFeeds((f) => f!.map((x) => (x.id === feed.id ? r.feed : x)));
      setNotice(`“${feed.name}” aggiornato: ${r.events} eventi.`);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function patch(feed: CalendarFeed, body: Partial<Pick<CalendarFeed, 'name' | 'color'>>) {
    try {
      const r = await api<{ feed: CalendarFeed }>(`/api/calendar/feeds/${feed.id}`, { method: 'PATCH', body });
      setFeeds((f) => f!.map((x) => (x.id === feed.id ? r.feed : x)));
    } catch (err) {
      fail(err);
    }
  }

  async function remove(feed: CalendarFeed) {
    if (!confirm(`Rimuovere il calendario “${feed.name}” e i suoi eventi?`)) return;
    try {
      await api(`/api/calendar/feeds/${feed.id}`, { method: 'DELETE' });
      setFeeds((f) => f!.filter((x) => x.id !== feed.id));
    } catch (err) {
      fail(err);
    }
  }

  return (
    <section className="sheet p-6">
      <h2 className="font-display text-lg text-accent">Calendari (.ics)</h2>
      <p className="mt-1 text-sm text-ink-soft">
        In Google Calendar: Impostazioni → il calendario → <em>Indirizzo segreto in formato iCal</em>. Gli eventi vengono aggiornati ogni 15 minuti.
      </p>

      {feeds && feeds.length > 0 && (
        <ul className="mt-4 divide-y divide-rule">
          {feeds.map((f) => (
            <li key={f.id} className="py-2.5 flex items-center gap-3">
              <label className="relative size-5 rounded-full shrink-0 cursor-pointer ring-1 ring-black/10" style={{ background: f.color }} title="Cambia colore">
                <input type="color" value={f.color} className="sr-only" onChange={(e) => patch(f, { color: e.target.value })} />
              </label>
              <div className="flex-1 min-w-0">
                <input
                  defaultValue={f.name}
                  maxLength={60}
                  className="w-full bg-transparent outline-none text-sm text-ink focus:border-b focus:border-accent"
                  aria-label="Nome del calendario"
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== f.name) void patch(f, { name: v });
                    else e.target.value = f.name;
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
                <p className="text-[11px] text-ink-soft">
                  {f.lastSyncedAt ? `Aggiornato ${fmt.format(new Date(f.lastSyncedAt))}` : 'Mai sincronizzato'}
                </p>
              </div>
              <button className="btn-ghost !p-1.5" title="Aggiorna ora" aria-label={`Aggiorna ${f.name}`} disabled={busy === f.id} onClick={() => sync(f)}>
                <RefreshCw size={16} className={busy === f.id ? 'animate-spin' : ''} />
              </button>
              <button className="btn-ghost !p-1.5 text-danger" title="Rimuovi" aria-label={`Rimuovi ${f.name}`} onClick={() => remove(f)}>
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="mt-4 space-y-2.5">
        <div className="flex gap-2">
          <input className="field flex-1" placeholder="Nome (es. Lavoro)" value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} aria-label="Nome del calendario" />
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Colore">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={`Colore ${c}`}
                onClick={() => setColor(c)}
                className={`size-5 rounded-full ${color === c ? 'ring-2 ring-offset-2 ring-offset-paper ring-ink-soft' : ''}`}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>
        <input
          className="field w-full font-mono text-xs"
          placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
          value={url}
          required
          type="url"
          inputMode="url"
          onChange={(e) => setUrl(e.target.value)}
          aria-label="Indirizzo iCal"
          pattern="(https?|webcal)://.+"
        />
        <button className="btn-primary flex items-center gap-2" disabled={busy === 'new'}>
          {busy === 'new' ? <RefreshCw size={16} className="animate-spin" /> : <Plus size={16} />} Aggiungi calendario
        </button>
      </form>
      {notice && <p className="mt-3 text-sm text-accent">{notice}</p>}
      {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}

      <EventsFeedLink />
    </section>
  );
}

const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Link .ics personale con gli eventi creati nell'app (anche quelli condivisi dai familiari),
 * da abbonare nel Calendario dell'iPhone o in Google Calendar. Il link si vede solo appena creato.
 */
function EventsFeedLink() {
  const [link, setLink] = useState<{ hint: string; createdAt: string; lastUsedAt: string | null } | null | undefined>(undefined);
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ link: typeof link }>('/api/calendar/ics-link').then((r) => setLink(r.link)).catch(() => setLink(null));
  }, []);

  const create = async () => {
    setError(null);
    try {
      const r = await api<{ path: string }>('/api/calendar/ics-link', { method: 'POST' });
      setFresh(`${location.origin}${r.path}`);
      setCopied(false);
      setLink((await api<{ link: typeof link }>('/api/calendar/ics-link')).link);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Serve la connessione.');
    }
  };
  const revoke = async () => {
    setError(null);
    try {
      await api('/api/calendar/ics-link', { method: 'DELETE' });
      setLink(null);
      setFresh(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Serve la connessione.');
    }
  };

  return (
    <div className="mt-6 border-t border-rule pt-5">
      <h3 className="font-display text-base text-ink">Eventi dell’Agenda sull’iPhone</h3>
      <p className="mt-1 text-sm text-ink-soft">
        Un link personale con gli eventi che crei nell’app (e quelli che i familiari condividono con te), da abbonare nel Calendario dell’iPhone o in
        Google Calendar. È in sola lettura: gli eventi si creano e si modificano qui, e il telefono li aggiorna da solo.
      </p>
      {fresh ? (
        <div className="mt-3 space-y-2">
          <div className="flex gap-2">
            <input className="field flex-1 font-mono text-xs" readOnly value={fresh} onFocus={(e) => e.target.select()} aria-label="Link del calendario" />
            <button
              type="button"
              className="btn-primary text-sm"
              onClick={() => void navigator.clipboard.writeText(fresh).then(() => setCopied(true)).catch(() => {})}
            >
              {copied ? 'Copiato' : 'Copia'}
            </button>
          </div>
          <a className="btn-ghost text-sm inline-flex" href={fresh.replace(/^https?:/, 'webcal:')}>Apri nel Calendario</a>
          <ol className="list-decimal pl-5 text-xs text-ink-soft space-y-0.5">
            <li>Sull’iPhone tocca <em>Apri nel Calendario</em> (oppure <em>Impostazioni → Calendario → Account → Aggiungi account → Altro → Aggiungi calendario</em> e incolla il link).</li>
            <li>Conferma con <em>Iscriviti</em>: gli eventi compaiono in un calendario “Agenda”.</li>
            <li>Il link si vede solo adesso: chi lo ha può leggere i tuoi eventi. Se lo perdi o lo hai condiviso per errore, creane uno nuovo.</li>
          </ol>
        </div>
      ) : link ? (
        <p className="mt-3 text-sm text-ink">
          Link attivo (…{link.hint}), creato il {fmtDay.format(new Date(link.createdAt))}
          {link.lastUsedAt ? `, letto l’ultima volta il ${fmtDay.format(new Date(link.lastUsedAt))}` : ', non ancora usato'}.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {link !== undefined && (
          <button type="button" className={link ? 'btn-ghost text-sm' : 'btn-primary text-sm'} onClick={() => void create()}>
            {link ? 'Crea un nuovo link (il vecchio smette di funzionare)' : 'Crea il link'}
          </button>
        )}
        {link && (
          <button type="button" className="btn-ghost text-sm text-danger" onClick={() => void revoke()}>
            Disattiva
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
    </div>
  );
}
