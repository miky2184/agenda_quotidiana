import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type User } from '../lib/api';
import { drafts } from '../lib/drafts';

interface AuthState {
  user: User | null;
  loading: boolean;
  needsSetup: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (input: { username: string; displayName: string; password: string; inviteCode?: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { user } = await api<{ user: User }>('/api/auth/me');
        setUser(user);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) console.error(e);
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
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const { user } = await api<{ user: User }>('/api/auth/login', { body: { username, password } });
    setUser(user);
  }, []);

  const register = useCallback<AuthState['register']>(async (input) => {
    const { user } = await api<{ user: User }>('/api/auth/register', { body: input });
    setNeedsSetup(false);
    setUser(user);
  }, []);

  const logout = useCallback(async () => {
    if (user && drafts.pendingDates(user.id).length > 0) {
      const ok = window.confirm('Alcune modifiche non sono ancora state sincronizzate con il server e andranno perse. Uscire comunque?');
      if (!ok) return;
    }
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    // Privacy: nessun contenuto dell'utente resta sul dispositivo dopo il logout.
    // (Fase 5: qui verrà svuotato anche il DB locale Dexie `agenda_db_<user_id>`.)
    if (user) drafts.clearAll(user.id);
    setUser(null);
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, loading, needsSetup, login, register, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth fuori da AuthProvider');
  return ctx;
}
