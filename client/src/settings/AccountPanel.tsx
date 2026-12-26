import { useEffect, useState } from 'react';
import { KeyRound, Laptop, LogOut, Smartphone } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { deviceLabel, isMobileUa } from '../lib/device';
import { ChangePasswordForm } from '../components/ChangePasswordForm';

interface Session {
  id: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

const fmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

/** "adesso", "12 min fa", "ieri alle 18:30", "3 dic 14:05". */
export function seenLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const min = Math.round((now.getTime() - d.getTime()) / 60_000);
  if (min < 10) return 'adesso';
  if (min < 60) return `${min} min fa`;
  return fmt.format(d);
}

/** Account: cambio della password e dispositivi collegati (con la disconnessione a distanza). */
export function AccountPanel() {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () =>
    api<{ sessions: Session[] }>('/api/account/sessions')
      .then((r) => setSessions([...r.sessions].sort((a, b) => Number(b.current) - Number(a.current))))
      .catch(() => setSessions([]));
  useEffect(() => {
    void load();
  }, []);

  const act = async (fn: () => Promise<string>) => {
    setMsg(null);
    try {
      setMsg({ ok: true, text: await fn() });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Serve la connessione.' });
    }
  };
  const others = sessions?.filter((s) => !s.current) ?? [];

  return (
    <section className="sheet p-6">
      <h2 className="font-display text-lg text-accent">Account e sicurezza</h2>

      <div className="mt-3">
        {showPassword ? (
          <ChangePasswordForm
            onDone={(ended) => {
              setShowPassword(false);
              setMsg({ ok: true, text: `Password cambiata.${ended ? ` ${ended === 1 ? 'Un altro dispositivo è stato scollegato' : `${ended} altri dispositivi sono stati scollegati`}: lì serve la nuova password.` : ''}` });
              void load();
            }}
          />
        ) : (
          <button className="btn-ghost text-sm flex items-center gap-1.5" onClick={() => setShowPassword(true)}>
            <KeyRound size={15} /> Cambia password
          </button>
        )}
      </div>

      <h3 className="mt-6 font-display text-base text-ink">Dispositivi collegati</h3>
      <p className="mt-1 text-sm text-ink-soft">Dove sei entrato con il tuo account. Se non riconosci un dispositivo, o ne hai perso uno, scollegalo e cambia la password.</p>
      {sessions === null ? (
        <div className="mt-3 h-4 w-1/2 rounded bg-rule/70 animate-pulse" />
      ) : (
        <ul className="mt-3 divide-y divide-rule">
          {sessions.map((s) => {
            const Icon = isMobileUa(s.userAgent) ? Smartphone : Laptop;
            return (
              <li key={s.id} className="flex items-center gap-3 py-2.5 text-sm">
                <Icon size={18} className="text-ink-soft shrink-0" aria-hidden />
                <span className="flex-1 min-w-0">
                  <span className="text-ink">{deviceLabel(s.userAgent)}</span>
                  {s.current && <span className="ml-1.5 text-[11px] text-accent font-semibold">questo</span>}
                  <span className="block text-[11px] text-ink-soft">
                    {s.current ? 'in uso ora' : `ultimo accesso ${seenLabel(s.lastSeenAt)}`} · dal {fmtDay.format(new Date(s.createdAt))}
                    {s.ip ? ` · ${s.ip}` : ''}
                  </span>
                </span>
                {!s.current && (
                  <button
                    className="btn-ghost !p-1.5 text-danger"
                    aria-label={`Scollega ${deviceLabel(s.userAgent)}`}
                    title="Scollega"
                    onClick={() => void act(async () => { await api(`/api/account/sessions/${s.id}`, { method: 'DELETE' }); return `${deviceLabel(s.userAgent)} scollegato.`; })}
                  >
                    <LogOut size={15} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {others.length > 1 && (
        <button
          className="mt-2 btn-ghost text-sm text-danger"
          onClick={() => void act(async () => { const r = await api<{ ended: number }>('/api/account/sessions/logout-others', { method: 'POST' }); return `${r.ended} dispositivi scollegati.`; })}
        >
          Scollega tutti gli altri
        </button>
      )}
      {msg && <p className={`mt-3 text-sm ${msg.ok ? 'text-accent' : 'text-danger'}`} role={msg.ok ? undefined : 'alert'}>{msg.text}</p>}
    </section>
  );
}
