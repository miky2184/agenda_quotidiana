import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { BookmarkCheck, CalendarDays, CalendarRange, FolderOpen, Library, ListTodo, MoreHorizontal, Printer, RefreshCw, Search, Settings, ShoppingBasket } from 'lucide-react';
import { useOnline, useSyncState } from '../lib/syncStatus';
import { syncNow, useSyncRunning } from '../lib/syncNow';
import { searchStore } from '../lib/searchStore';
import { printStore, type PrintPreset } from '../lib/printStore';
import { ViewSwitch, viewHref, type AgendaView } from './ViewSwitch';
import { MonthCalendar } from './MonthCalendar';
import { Popover } from './Popover';

const SYNC_LABEL = {
  synced: { cls: 'bg-emerald-500', text: 'Tutto salvato' },
  pending: { cls: 'bg-amber-400', text: 'Salvataggio in corso…' },
  error: { cls: 'bg-red-500', text: 'Non sincronizzato: le modifiche sono salvate sul dispositivo e verranno inviate appena possibile' },
} as const;

const OFFLINE = { cls: 'bg-ink-soft/50 ring-2 ring-ink-soft/20', text: 'Offline: puoi continuare a scrivere, le modifiche restano sul dispositivo' };

/**
 * Tasto sync con lo stato come pallino: verde salvato, giallo in corso, rosso non inviato, grigio offline.
 * Il tocco invia subito le modifiche in coda e scarica quelle degli altri dispositivi (pagina, calendari, meteo).
 */
export function SyncDot() {
  const state = useSyncState();
  const online = useOnline();
  const running = useSyncRunning();
  const s = !online && state !== 'error' ? OFFLINE : SYNC_LABEL[state];
  const label = running ? 'Sincronizzazione in corso…' : `${s.text}. Tocca per sincronizzare adesso`;
  return (
    <button
      className="btn-ghost relative !px-1.5"
      onClick={() => void syncNow.run()}
      disabled={running || !online}
      title={label}
      aria-label={label}
    >
      <RefreshCw size={17} className={running ? 'animate-spin text-accent' : ''} aria-hidden />
      <span className={`absolute right-0.5 bottom-1 h-2 w-2 rounded-full ring-2 ring-[var(--frame)] ${s.cls}`} aria-hidden />
      <span className="sr-only" role="status">{running ? 'Sincronizzazione in corso' : s.text}</span>
    </button>
  );
}

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
}

const NAV: NavItem[] = [
  { to: '/library', label: 'Libreria', icon: <Library size={19} /> },
  { to: '/todos', label: 'To-Do & Promemoria', icon: <ListTodo size={19} /> },
  { to: '/lists', label: 'Liste', icon: <ShoppingBasket size={19} /> },
  { to: '/links', label: 'Da leggere', icon: <BookmarkCheck size={19} /> },
  { to: '/dossier', label: 'Dossier', icon: <FolderOpen size={19} /> },
];
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const SEARCH_LABEL = `Ricerca (${isMac ? '⌘' : 'Ctrl+'}K)`;
const PRINT_LABEL = `Stampa (${isMac ? '⌘' : 'Ctrl+'}P)`;

/**
 * Header compatto. Sinistra: navigazione del periodo (passata dalla pagina) e, da tablet in su,
 * il selettore Giorno · Settimana · Mese. Destra: Libreria, To-Do, Liste, Da leggere, Dossier, Calendario,
 * Ricerca, Stampa, Impostazioni, stato sync.
 */
export function AppHeader({ left, date, view = 'day', print }: { left?: ReactNode; date?: string; view?: AgendaView; print?: PrintPreset }) {
  const navigate = useNavigate();
  const printPreset = print ?? (date ? { date } : {});
  const calendar = date ? (
    <Popover
      trigger={({ toggle, open }) => (
        <button className={`btn-ghost ${open ? 'text-accent' : ''}`} onClick={toggle} aria-label="Calendario mensile" title="Calendario mensile">
          <CalendarDays size={19} />
        </button>
      )}
    >
      {(close) => (
        <>
          <MonthCalendar compact selected={date} onSelect={(iso) => { close(); navigate(`/day/${iso}`); }} />
          <div className="mt-2 pt-2 border-t border-rule flex gap-1 text-sm">
            {(['week', 'month'] as const).map((v) => (
              <Link
                key={v}
                to={viewHref(v, date)}
                onClick={close}
                className={`flex-1 btn-ghost justify-center inline-flex items-center gap-1.5 ${view === v ? 'text-accent font-semibold' : ''}`}
              >
                {v === 'week' ? <CalendarRange size={15} /> : <CalendarDays size={15} />}
                {v === 'week' ? 'Settimana' : 'Mese'}
              </Link>
            ))}
          </div>
        </>
      )}
    </Popover>
  ) : null;

  return (
    <header className="flex items-center justify-between gap-2 px-2 sm:px-5 h-14 print:hidden">
      <div className="flex items-center gap-0.5 min-w-0">
        {left}
        {date && <ViewSwitch view={view} date={date} display="hidden md:inline-flex" className="ml-2" />}
      </div>
      <nav className="flex items-center gap-0.5" aria-label="Sezioni">
        {/* Desktop / tablet: tutte le icone */}
        <div className="hidden sm:flex items-center gap-0.5">
          {NAV.map((n) => (
            <Link key={n.to} to={n.to} className="btn-ghost" title={n.label} aria-label={n.label}>{n.icon}</Link>
          ))}
          {calendar}
          <button className="btn-ghost" onClick={() => searchStore.open()} title={SEARCH_LABEL} aria-label={SEARCH_LABEL}>
            <Search size={19} />
          </button>
          <button className="btn-ghost" onClick={() => printStore.open(printPreset)} title={PRINT_LABEL} aria-label={PRINT_LABEL}>
            <Printer size={19} />
          </button>
        </div>
        {/* iPhone: calendario + menu */}
        <div className="flex sm:hidden items-center">
          <button className="btn-ghost" onClick={() => searchStore.open()} aria-label="Ricerca"><Search size={19} /></button>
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
                    <Link to={n.to} onClick={close} className="flex items-center gap-3 px-2 py-2 rounded-md hover:bg-ink/5">{n.icon}{n.label}</Link>
                  </li>
                ))}
                <li>
                  <button
                    onClick={() => { close(); printStore.open(printPreset); }}
                    className="w-full flex items-center gap-3 px-2 py-2 rounded-md hover:bg-ink/5"
                  >
                    <Printer size={19} />Stampa
                  </button>
                </li>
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
