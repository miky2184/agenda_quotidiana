import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { todayISO } from '../lib/dates';

/** Cornice delle pagine secondarie (Libreria, To-Do, Dossier): freccia indietro + titolo. */
export function PageShell({ title, back, children, wide, actions }: { title: ReactNode; back?: string; children: ReactNode; wide?: boolean; actions?: ReactNode }) {
  return (
    <div className="min-h-dvh pb-10">
      <header className="no-print flex items-center gap-2 px-3 sm:px-5 h-14">
        <Link to={back ?? `/day/${todayISO()}`} className="btn-ghost" aria-label="Indietro"><ArrowLeft size={20} /></Link>
        <h1 className="font-display text-xl">{title}</h1>
        {actions && <div className="ml-auto flex items-center gap-1">{actions}</div>}
      </header>
      <main className={`${wide ? 'max-w-5xl' : 'max-w-2xl'} mx-auto px-3 sm:px-5 page-in`}>{children}</main>
    </div>
  );
}
