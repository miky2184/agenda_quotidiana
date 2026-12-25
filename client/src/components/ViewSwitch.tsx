import { Link } from 'react-router';
import { monthKey, startOfWeek } from '../lib/dates';

export type AgendaView = 'day' | 'week' | 'month';

export const viewHref = (view: AgendaView, date: string) =>
  view === 'day' ? `/day/${date}` : view === 'week' ? `/week/${startOfWeek(date)}` : `/month/${monthKey(date)}`;

const VIEWS: { id: AgendaView; label: string }[] = [
  { id: 'day', label: 'Giorno' },
  { id: 'week', label: 'Settimana' },
  { id: 'month', label: 'Mese' },
];

/**
 * Giorno · Settimana · Mese, attorno allo stesso giorno di riferimento.
 * `display` decide quando si vede (es. "hidden md:inline-flex"): niente classi in conflitto.
 */
export function ViewSwitch({ view, date, display = 'inline-flex', className = '' }: { view: AgendaView; date: string; display?: string; className?: string }) {
  return (
    <nav className={`${display} rounded-lg bg-ink/5 p-0.5 text-sm ${className}`} aria-label="Vista">
      {VIEWS.map((v) => (
        <Link
          key={v.id}
          to={viewHref(v.id, date)}
          aria-current={v.id === view ? 'page' : undefined}
          className={`px-2.5 py-1 rounded-md transition-colors ${v.id === view ? 'bg-paper text-accent font-semibold shadow-sm' : 'text-ink-soft hover:text-ink'}`}
        >
          {v.label}
        </Link>
      ))}
    </nav>
  );
}
