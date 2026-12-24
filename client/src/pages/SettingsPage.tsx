import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, Check, Copy, Plus, Trash2, UserRound } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { api, type User } from '../lib/api';
import { todayISO } from '../lib/dates';

interface Invite {
  token: string;
  expiresAt: string;
  createdAt: string;
  usedBy: string | null;
}

const fmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

export function SettingsPage() {
  const { user } = useAuth();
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
          <p className="mt-4 text-xs text-ink-soft italic font-body">
            Temi, stile del foglio, santo/frase/meteo arriveranno con la Fase 2.
          </p>
        </section>
        {user?.role === 'admin' && <InvitePanel />}
      </main>
    </div>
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
    await api(`/api/invites/${encodeURIComponent(token)}`, { method: 'DELETE' });
    setInvites((xs) => xs.filter((x) => x.token !== token));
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
