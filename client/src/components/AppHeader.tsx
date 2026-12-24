import { Link } from 'react-router';
import { LogOut, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from '../auth/AuthContext';

/** Header compatto provvisorio (Fase 1). La Fase 2 aggiungerà Libreria, To-Do, Dossier, Ricerca, Stampa, stato sync. */
export function AppHeader({ left }: { left?: ReactNode }) {
  const { user, logout } = useAuth();
  return (
    <header className="flex items-center justify-between gap-2 px-3 sm:px-5 h-14">
      <div className="flex items-center gap-1">{left}</div>
      <div className="flex items-center gap-1">
        <span className="hidden sm:inline text-sm text-ink-soft mr-2">{user?.displayName}</span>
        <Link to="/settings" className="btn-ghost" title="Impostazioni" aria-label="Impostazioni">
          <Settings size={19} />
        </Link>
        <button onClick={logout} className="btn-ghost" title="Esci" aria-label="Esci">
          <LogOut size={19} />
        </button>
      </div>
    </header>
  );
}
