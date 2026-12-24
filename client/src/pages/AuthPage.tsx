import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../auth/AuthContext';

type Mode = 'login' | 'setup' | 'register';

export function AuthPage({ mode }: { mode: Mode }) {
  const { login, register } = useAuth();
  const [params] = useSearchParams();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(params.get('invite') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isLogin = mode === 'login';

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (isLogin) await login(username, password);
      else await register({ username, displayName, password, inviteCode: mode === 'register' ? inviteCode : undefined });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore imprevisto');
    } finally {
      setBusy(false);
    }
  }

  const title = { login: 'Bentornato', setup: 'Crea il primo account', register: 'Unisciti all\'agenda di famiglia' }[mode];
  const subtitle = {
    login: 'Accedi per aprire la pagina di oggi.',
    setup: 'Sarai l\'amministratore: potrai invitare i familiari dalle Impostazioni.',
    register: 'Serve il codice di invito ricevuto dall\'amministratore.',
  }[mode];

  return (
    <main className="min-h-dvh flex items-center justify-center p-5">
      <div className="sheet w-full max-w-sm px-7 pt-10 pb-8">
        <div className="ribbon" aria-hidden />
        <BrandMark />
        <h2 className="font-display text-xl text-ink text-center mt-7">{title}</h2>
        <p className="font-body italic text-sm text-ink-soft text-center mt-1">{subtitle}</p>

        <form onSubmit={onSubmit} className="mt-6 space-y-3.5" noValidate>
          {!isLogin && (
            <label className="block">
              <span className="text-xs font-medium text-ink-soft">Nome visualizzato</span>
              <input className="field mt-1" value={displayName} onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="name" placeholder="es. Michele" required />
            </label>
          )}
          <label className="block">
            <span className="text-xs font-medium text-ink-soft">Username</span>
            <input className="field mt-1" value={username} onChange={(e) => setUsername(e.target.value)}
              autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-ink-soft">Password</span>
            <input className="field mt-1" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
              autoComplete={isLogin ? 'current-password' : 'new-password'} minLength={isLogin ? undefined : 8} required />
            {!isLogin && <span className="text-[11px] text-ink-soft">Almeno 8 caratteri.</span>}
          </label>
          {mode === 'register' && (
            <label className="block">
              <span className="text-xs font-medium text-ink-soft">Codice di invito</span>
              <input className="field mt-1 font-mono" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)}
                autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
            </label>
          )}

          {error && (
            <p role="alert" className="text-sm text-danger bg-danger/8 rounded-md px-3 py-2">{error}</p>
          )}

          <button type="submit" className="btn-primary w-full mt-2" disabled={busy}>
            {busy ? 'Attendere…' : isLogin ? 'Accedi' : 'Crea account'}
          </button>
        </form>

        {mode === 'login' && (
          <p className="text-center text-xs text-ink-soft mt-6">
            Hai ricevuto un invito? <Link to="/register" className="text-accent underline underline-offset-2">Registrati</Link>
          </p>
        )}
        {mode === 'register' && (
          <p className="text-center text-xs text-ink-soft mt-6">
            Hai già un account? <Link to="/login" className="text-accent underline underline-offset-2">Accedi</Link>
          </p>
        )}
      </div>
    </main>
  );
}
