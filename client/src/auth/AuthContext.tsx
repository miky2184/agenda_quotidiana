import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type User } from '../lib/api';
import { drafts } from '../lib/drafts';
import { destroyLocal, openLocal } from '../lib/local';
import { syncStatus } from '../lib/syncStatus';
import { live } from '../lib/live';

// Ultimo utente autenticato su questo dispositivo (solo anagrafica, nessun contenuto):
// permette di aprire l'agenda offline, dove /api/auth/me non è raggiungibile.
const LAST_USER_KEY = 'agenda:lastUser';

function rememberUser(user: User | null): void {
  try {
    if (user) localStorage.setItem(LAST_USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(LAST_USER_KEY);
  } catch {
    /* storage non disponibile */
  }
}

function lastUser(): User | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_USER_KEY) ?? 'null') as User | null;
  } catch {
    return null;
  }
}

interface AuthState {
  user: User | null;
  loading: boolean;
  needsSetup: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (input: { username: string; displayName: string; password: string; inviteCode?: string }) => Promise<void>;
  logout: () => Promise<void>;
  /** Dopo il cambio della password provvisoria: si entra nell'agenda. */
  passwordChanged: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

/**
 * Logout il cui POST non è arrivato al server (offline): il cookie di sessione è httpOnly e resterebbe
 * valido, riaprendo l'account al prossimo avvio. Lo si ritenta prima di qualsiasi altra richiesta.
 */
const PENDING_LOGOUT = 'agenda_pending_logout';
async function finishPendingLogout(): Promise<boolean> {
  if (!localStorage.getItem(PENDING_LOGOUT)) return true;
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch (e) {
    if (!(e instanceof ApiError)) return false; // ancora offline
  }
  localStorage.removeItem(PENDING_LOGOUT);
  return true;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  // Il DB locale (`agenda_db_<user_id>`) si apre prima che qualsiasi pagina lo usi.
  const setUser = useCallback((u: User | null) => {
    if (u) openLocal(u.id);
    rememberUser(u);
    setUserState(u);
  }, []);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  // Aggiornamenti in tempo reale finché si è dentro (offline il browser ritenta da solo).
  useEffect(() => {
    if (!user) return;
    live.start();
    return () => live.stop();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    (async () => {
      try {
        if (!(await finishPendingLogout())) {
          // Uscita non ancora confermata dal server e niente rete: si resta fuori.
          setLoading(false);
          return;
        }
        const { user } = await api<{ user: User }>('/api/auth/me');
        setUser(user);
      } catch (e) {
        // Offline (nessuna risposta dal server): si riapre l'agenda dell'ultimo utente.
        const offlineUser = !(e instanceof ApiError) ? lastUser() : null;
        if (offlineUser) {
          setUser(offlineUser);
          return;
        }
        if (e instanceof ApiError && e.status === 401) rememberUser(null);
        else console.error(e);
        try {
          const s = await api<{ needsSetup: boolean }>('/api/auth/status');
          setNeedsSetup(s.needsSetup);
        } catch (err) {
          console.error(err);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [setUser]);

  const login = useCallback(async (username: string, password: string) => {
    const { user } = await api<{ user: User }>('/api/auth/login', { body: { username, password } });
    localStorage.removeItem(PENDING_LOGOUT); // nuova sessione: il vecchio logout non va più ritentato
    setUser(user);
  }, [setUser]);

  const register = useCallback<AuthState['register']>(async (input) => {
    const { user } = await api<{ user: User }>('/api/auth/register', { body: input });
    localStorage.removeItem(PENDING_LOGOUT); // nuova sessione: il vecchio logout non va più ritentato
    setNeedsSetup(false);
    setUser(user);
  }, [setUser]);

  const logout = useCallback(async () => {
    if (user && (await drafts.count()) > 0) {
      const ok = window.confirm('Alcune modifiche non sono ancora state sincronizzate con il server e andranno perse. Uscire comunque?');
      if (!ok) return;
    }
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      // Server irraggiungibile: si chiude la sessione al prossimo avvio con la rete.
      if (!(e instanceof ApiError)) localStorage.setItem(PENDING_LOGOUT, '1');
    }
    syncStatus.reset();
    // Privacy: nessun contenuto dell'utente resta sul dispositivo dopo il logout.
    if (user) await destroyLocal(user.id);
    setUser(null);
  }, [user, setUser]);

  const passwordChanged = useCallback(() => {
    setUserState((u) => {
      const next = u && { ...u, mustChangePassword: false };
      rememberUser(next);
      return next;
    });
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, needsSetup, login, register, logout, passwordChanged }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth fuori da AuthProvider');
  return ctx;
}
