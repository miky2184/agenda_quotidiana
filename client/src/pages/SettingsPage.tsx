import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, Check, ChevronRight, LayoutTemplate, Copy, Download, Gauge, LogOut, Plus, Trash2, UserRound } from 'lucide-react';
import { useOnline, useSyncState } from '../lib/syncStatus';
import { useAuth } from '../auth/AuthContext';
import { useSettings, type PaperStyle, type Theme } from '../settings/SettingsContext';
import { api, type User } from '../lib/api';
import { todayISO } from '../lib/dates';
import { WeatherPanel } from '../settings/WeatherPanel';
import { CalendarPanel } from '../settings/CalendarPanel';
import { NotificationsPanel } from '../settings/NotificationsPanel';
import { TagsPanel } from '../settings/TagsPanel';
import { SharePanel } from '../settings/SharePanel';
import { AccountPanel } from '../settings/AccountPanel';

interface Invite {
  token: string;
  expiresAt: string;
  createdAt: string;
  usedBy: string | null;
}

const fmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

export function SettingsPage() {
  const { user, logout } = useAuth();
  return (
    <div className="min-h-dvh">
      <header className="flex items-center gap-2 px-3 sm:px-5 h-14">
        <Link to={`/day/${todayISO()}`} className="btn-ghost" aria-label="Torna a oggi"><ArrowLeft size={20} /></Link>
        <h1 className="font-display text-xl">Impostazioni</h1>
      </header>
      <main className="max-w-2xl mx-auto px-3 sm:px-6 pb-10 space-y-5">
        <section className="sheet p-6">
          <h2 className="font-display text-lg text-accent">Account</h2>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
            <dt className="text-ink-soft">Nome</dt><dd>{user?.displayName}</dd>
            <dt className="text-ink-soft">Username</dt><dd className="font-mono">{user?.username}</dd>
            <dt className="text-ink-soft">Ruolo</dt><dd>{user?.role === 'admin' ? 'Amministratore' : 'Utente'}</dd>
          </dl>
          <button onClick={logout} className="mt-4 btn-ghost -ml-2 flex items-center gap-2 text-sm"><LogOut size={16} /> Esci</button>
        </section>
        <AppearancePanel />
        <TagsPanel />
        <Link to="/templates" className="sheet px-6 py-4 flex items-center gap-3 hover:ring-2 hover:ring-accent/30 transition">
          <LayoutTemplate size={20} className="text-accent" aria-hidden />
          <span className="flex-1">
            <span className="block font-display text-lg text-accent">Modelli di pagina</span>
            <span className="block text-sm text-ink-soft">Strutture di partenza: diario serale, piano della settimana…</span>
          </span>
          <ChevronRight size={18} className="text-ink-soft" aria-hidden />
        </Link>
        <WeatherPanel />
        <CalendarPanel />
        <NotificationsPanel />
        <SharePanel />
        <AccountPanel />
        <ExportPanel />
        {user?.role === 'admin' && (
          <Link to="/admin" className="sheet px-6 py-4 flex items-center gap-3 hover:ring-2 hover:ring-accent/30 transition">
            <Gauge size={20} className="text-accent" aria-hidden />
            <span className="flex-1">
              <span className="block font-display text-lg text-accent">Amministrazione</span>
              <span className="block text-sm text-ink-soft">Stato del sistema, backup e manutenzione</span>
            </span>
            <ChevronRight size={18} className="text-ink-soft" aria-hidden />
          </Link>
        )}
        {user?.role === 'admin' && <InvitePanel />}
      </main>
    </div>
  );
}

/** Copia completa dei propri dati: pagine in Markdown, foto, schizzi e tutto il resto in JSON. */
function ExportPanel() {
  const online = useOnline();
  const sync = useSyncState();
  return (
    <section className="sheet p-6">
      <h2 className="font-display text-lg text-accent">I tuoi dati</h2>
      <p className="text-sm text-ink-soft mt-1">
        Scarica un archivio ZIP con tutte le tue giornate in Markdown (leggibili con qualsiasi editor), le foto, gli schizzi,
        le attività, i promemoria, le liste e i luoghi. Le righe #privato sono incluse: conservalo in un posto sicuro.
      </p>
      {sync !== 'synced' && (
        <p className="mt-2 text-xs text-danger">Alcune modifiche non sono ancora sul server: l'archivio non le conterrebbe.</p>
      )}
      <a
        href="/api/export"
        download
        aria-disabled={!online}
        onClick={(e) => !online && e.preventDefault()}
        className={`mt-4 btn-ghost -ml-2 inline-flex items-center gap-2 text-sm ${online ? '' : 'opacity-50 pointer-events-none'}`}
      >
        <Download size={16} /> Scarica i miei dati
      </a>
      {!online && <p className="mt-1 text-xs text-ink-soft">Serve la connessione al server.</p>}
    </section>
  );
}

function InvitePanel() {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [members, setMembers] = useState<User[]>([]);
  const [days, setDays] = useState(7);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [i, u] = await Promise.all([
      api<{ invites: Invite[] }>('/api/invites'),
      api<{ users: User[] }>('/api/users'),
    ]);
    setInvites(i.invites);
    setMembers(u.users);
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);

  async function create() {
    setError(null);
    try {
      const { invite } = await api<{ invite: Invite }>('/api/invites', { body: { expiresInDays: days } });
      setInvites((xs) => [invite, ...xs]);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function revoke(token: string) {
    setError(null);
    try {
      await api(`/api/invites/${encodeURIComponent(token)}`, { method: 'DELETE' });
      setInvites((xs) => xs.filter((x) => x.token !== token));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function copy(token: string) {
    const link = `${location.origin}/register?invite=${encodeURIComponent(token)}`;
    await navigator.clipboard.writeText(link).catch(() => {});
    setCopied(token);
    setTimeout(() => setCopied(null), 1800);
  }

  const now = Date.now();

  return (
    <section className="sheet p-6">
      <h2 className="font-display text-lg text-accent">Famiglia & inviti</h2>
      <p className="text-sm text-ink-soft mt-1">
        Ogni invito è monouso. Ogni familiare ha un'agenda completamente separata e privata.
      </p>

      <ul className="mt-4 divide-y divide-rule">
        {members.map((m) => (
          <li key={m.id} className="flex items-center gap-3 py-2 text-sm">
            <UserRound size={16} className="text-ink-soft" />
            <span className="flex-1">{m.displayName} <span className="text-ink-soft font-mono">@{m.username}</span></span>
            {m.role === 'admin' && <span className="text-[11px] uppercase tracking-wider text-accent">admin</span>}
          </li>
        ))}
      </ul>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <label className="text-sm text-ink-soft" htmlFor="inv-days">Scadenza</label>
        <select id="inv-days" className="field w-auto py-1.5" value={days} onChange={(e) => setDays(+e.target.value)}>
          {[1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} {d === 1 ? 'giorno' : 'giorni'}</option>)}
        </select>
        <button onClick={create} className="btn-primary flex items-center gap-1.5 py-2"><Plus size={16} /> Nuovo invito</button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}

      <ul className="mt-4 space-y-2">
        {invites.map((inv) => {
          const expired = new Date(inv.expiresAt).getTime() < now;
          const status = inv.usedBy ? `Usato da ${inv.usedBy}` : expired ? 'Scaduto' : `Valido fino al ${fmt.format(new Date(inv.expiresAt))}`;
          const active = !inv.usedBy && !expired;
          return (
            <li key={inv.token} className="flex items-center gap-2 rounded-lg border border-rule px-3 py-2">
              <code className={`flex-1 text-sm truncate ${active ? '' : 'line-through text-ink-soft'}`}>{inv.token}</code>
              <span className="text-xs text-ink-soft hidden sm:inline">{status}</span>
              {active && (
                <button className="btn-ghost" onClick={() => copy(inv.token)} title="Copia link di registrazione" aria-label="Copia link">
                  {copied === inv.token ? <Check size={16} className="text-accent" /> : <Copy size={16} />}
                </button>
              )}
              <button className="btn-ghost" onClick={() => revoke(inv.token)} title="Elimina invito" aria-label="Elimina invito">
                <Trash2 size={16} />
              </button>
            </li>
          );
        })}
        {invites.length === 0 && <li className="text-sm italic font-body text-ink-soft">Nessun invito creato.</li>}
      </ul>
    </section>
  );
}

const THEMES: Array<{ id: Theme; label: string; paper: string; frame: string; ink: string; accent: string; serif: boolean }> = [
  { id: 'classic', label: 'Classico', paper: '#FAF6EE', frame: '#EDE8DF', ink: '#2B2A29', accent: '#7A283B', serif: true },
  { id: 'minimal', label: 'Minimal', paper: '#FFFFFF', frame: '#F4F5F7', ink: '#18181B', accent: '#4F46E5', serif: false },
  { id: 'dark', label: 'Scuro', paper: '#1C1C1E', frame: '#121214', ink: '#E5E5E7', accent: '#D47285', serif: true },
];

const PAPERS: Array<{ id: PaperStyle; label: string }> = [
  { id: 'lined', label: 'A righe' },
  { id: 'dotted', label: 'A puntini' },
  { id: 'plain', label: 'Liscio' },
];

function AppearancePanel() {
  const { settings, update: save } = useSettings();
  const [error, setError] = useState<string | null>(null);
  if (!settings) return null;
  const update = (patch: Parameters<typeof save>[0]) => {
    setError(null);
    save(patch).catch((e: Error) => setError(`Impostazione non salvata: ${e.message}`));
  };
  return (
    <section className="sheet p-6 space-y-6">
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div>
        <h2 className="font-display text-lg text-accent">Tema</h2>
        <div className="mt-3 grid grid-cols-3 gap-3" role="radiogroup" aria-label="Tema">
          {THEMES.map((t) => {
            const active = settings.theme === t.id;
            return (
              <button
                key={t.id}
                role="radio"
                aria-checked={active}
                onClick={() => update({ theme: t.id })}
                className={`rounded-xl p-2 text-left transition border-2 ${active ? 'border-accent' : 'border-transparent hover:border-rule'}`}
              >
                <div className="rounded-lg p-2.5 h-20 flex flex-col justify-between" style={{ background: t.frame }}>
                  <div className="rounded-md h-full px-2 py-1.5 relative" style={{ background: t.paper }}>
                    <span className="absolute top-0 right-2 w-2 h-4" style={{ background: t.accent, clipPath: 'polygon(0 0,100% 0,100% 100%,50% 75%,0 100%)' }} />
                    <span className="block text-lg leading-none" style={{ color: t.accent, fontFamily: t.serif ? 'var(--font-display)' : 'var(--font-ui)' }}>24</span>
                    <span className="block mt-1.5 h-0.5 w-3/4 rounded" style={{ background: t.ink, opacity: 0.35 }} />
                    <span className="block mt-1 h-0.5 w-1/2 rounded" style={{ background: t.ink, opacity: 0.35 }} />
                  </div>
                </div>
                <span className="block text-sm mt-1.5 text-center">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <h2 className="font-display text-lg text-accent">Foglio degli appunti</h2>
        <div className="mt-3 grid grid-cols-3 gap-3" role="radiogroup" aria-label="Foglio">
          {PAPERS.map((p) => {
            const active = settings.paperStyle === p.id;
            return (
              <button
                key={p.id}
                role="radio"
                aria-checked={active}
                onClick={() => update({ paperStyle: p.id })}
                className={`rounded-xl p-2 transition border-2 ${active ? 'border-accent' : 'border-transparent hover:border-rule'}`}
              >
                <div className="paper-sample rounded-lg h-16 border border-rule" data-sample={p.id} />
                <span className="block text-sm mt-1.5 text-center">{p.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <h2 className="font-display text-lg text-accent">Pagina del giorno</h2>
        <div className="mt-2 divide-y divide-rule">
          <Toggle label="Santo del giorno" checked={settings.showSaint} onChange={(v) => update({ showSaint: v })} />
          <Toggle label="Frase del giorno" checked={settings.showQuote} onChange={(v) => update({ showQuote: v })} />
          <Toggle
            label="Meteo"
            hint="Previsioni della località scelta qui sotto."
            checked={settings.showWeather}
            onChange={(v) => update({ showWeather: v })}
          />
        </div>
      </div>
    </section>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-4 py-3 cursor-pointer">
      <span>
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-xs text-ink-soft">{hint}</span>}
      </span>
      <span className="relative inline-flex shrink-0">
        <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="w-10 h-6 rounded-full bg-rule peer-checked:bg-accent transition-colors" />
        <span className="absolute top-1 left-1 w-4 h-4 rounded-full bg-paper shadow transition-transform peer-checked:translate-x-4" />
      </span>
    </label>
  );
}
