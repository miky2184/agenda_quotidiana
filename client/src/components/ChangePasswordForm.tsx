import { useState } from 'react';
import { api, ApiError } from '../lib/api';

/** Cambio della propria password: quella attuale, la nuova due volte. Gli altri dispositivi escono. */
export function ChangePasswordForm({ onDone, submitLabel = 'Cambia password', currentLabel = 'Password attuale' }: { onDone: (ended: number) => void; submitLabel?: string; currentLabel?: string }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = again.length > 0 && next !== again;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== again) return setError('Le due nuove password non coincidono');
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ ended: number }>('/api/account/password', { body: { current, next } });
      setCurrent('');
      setNext('');
      setAgain('');
      onDone(r.ended);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Serve la connessione per cambiare la password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-2.5">
      <input className="field w-full" type="password" autoComplete="current-password" placeholder={currentLabel} aria-label={currentLabel} value={current} onChange={(e) => setCurrent(e.target.value)} required />
      <input className="field w-full" type="password" autoComplete="new-password" placeholder="Nuova password (almeno 8 caratteri)" aria-label="Nuova password" value={next} minLength={8} onChange={(e) => setNext(e.target.value)} required />
      <input className="field w-full" type="password" autoComplete="new-password" placeholder="Ripeti la nuova password" aria-label="Ripeti la nuova password" value={again} onChange={(e) => setAgain(e.target.value)} required />
      {mismatch && <p className="text-xs text-danger">Le due nuove password non coincidono</p>}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <button className="btn-primary" disabled={busy || mismatch || next.length < 8 || !current}>{submitLabel}</button>
    </form>
  );
}
