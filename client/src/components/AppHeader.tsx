import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { CalendarDays, FolderOpen, Library, ListTodo, MoreHorizontal, Printer, Search, Settings } from 'lucide-react';
import { useSyncState } from '../lib/syncStatus';
import { MonthCalendar } from './MonthCalendar';
import { Popover } from './Popover';

const SYNC_LABEL = {
  synced: { cls: 'bg-emerald-500', text: 'Tutto salvato' },
  pending: { cls: 'bg-amber-400', text: 'Salvataggio in corso…' },
  error: { cls: 'bg-red-500', text: 'Non sincronizzato: le modifiche sono salvate sul dispositivo e verranno inviate appena possibile' },
} as const;

export function SyncDot() {
  const s = SYNC_LABEL[useSyncState()];
  return (
    <span className="grid place-items-center h-9 w-7" title={s.text} role="status" aria-label={s.text}>
      <span className={`h-2.5 w-2.5 rounded-full ${s.cls}`} />
    </span>
  );
}

interface NavItem {
  to?: string;
  label: string;
  icon: ReactNode;
  phase?: number;
}

const NAV: NavItem[] = [
  { to: '/library', label: 'Libreria', icon: <Library size={19} /> },
  { to: '/todos', label: 'To-Do & Promemoria', icon: <ListTodo size={19} /> },
  { to: '/dossier', label: 'Dossier', icon: <FolderOpen size={19} /> },
];
const LATER: NavItem[] = [
  { label: 'Ricerca (⌘K)', icon: <Search size={19} />, phase: 5 },
  { label: 'Stampa', icon: <Printer size={19} />, phase: 7 },
];

/**
 * Header compatto. Sinistra: navigazione giorni (passata da DayPage).
 * Destra: Libreria, To-Do, Dossier, Calendario, Ricerca, Stampa, Impostazioni, stato sync.
 */
export function AppHeader({ left, date }: { left?: ReactNode; date?: string }) {
  const navigate = useNavigate();
  const calendar = date ? (
    <Popover
      trigger={({ toggle, open }) => (
        <button className={`btn-ghost ${open ? 'text-accent' : ''}`} onClick={toggle} aria-label="Calendario mensile" title="Calendario mensile">
          <CalendarDays size={19} />
        </button>
      )}
    >
      {(close) => <MonthCalendar compact selected={date} onSelect={(iso) => { close(); navigate(`/day/${iso}`); }} />}
    </Popover>
  ) : null;

  return (
    <header className="flex items-center justify-between gap-2 px-2 sm:px-5 h-14 print:hidden">
      <div className="flex items-center gap-0.5">{left}</div>
      <nav className="flex items-center gap-0.5" aria-label="Sezioni">
        {/* Desktop / tablet: tutte le icone */}
        <div className="hidden sm:flex items-center gap-0.5">
          {NAV.map((n) => (
            <Link key={n.to} to={n.to!} className="btn-ghost" title={n.label} aria-label={n.label}>{n.icon}</Link>
          ))}
          {calendar}
          {LATER.map((n) => (
            <button key={n.label} className="btn-ghost opacity-40 cursor-not-allowed" title={`${n.label} — in arrivo (Fase ${n.phase})`} aria-label={n.label} aria-disabled>
              {n.icon}
            </button>
          ))}
        </div>
        {/* iPhone: calendario + menu */}
        <div className="flex sm:hidden items-center">
          {calendar}
          <Popover
            trigger={({ toggle }) => (
              <button className="btn-ghost" onClick={toggle} aria-label="Altre sezioni"><MoreHorizontal size={19} /></button>
            )}
          >
            {(close) => (
              <ul className="text-sm">
                {NAV.map((n) => (
                  <li key={n.to}>
                    <Link to={n.to!} onClick={close} className="flex items-center gap-3 px-2 py-2 rounded-md hover:bg-ink/5">{n.icon}{n.label}</Link>
                  </li>
                ))}
                {LATER.map((n) => (
                  <li key={n.label} className="flex items-center gap-3 px-2 py-2 text-ink-soft opacity-60">
                    {n.icon}{n.label}<span className="ml-auto text-[10px] uppercase">Fase {n.phase}</span>
                  </li>
                ))}
              </ul>
            )}
          </Popover>
        </div>
        <Link to="/settings" className="btn-ghost" title="Impostazioni" aria-label="Impostazioni"><Settings size={19} /></Link>
        <SyncDot />
      </nav>
    </header>
  );
}
