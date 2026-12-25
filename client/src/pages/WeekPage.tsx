import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AppHeader } from '../components/AppHeader';
import { DayCard } from '../components/DayCard';
import { ViewSwitch } from '../components/ViewSwitch';
import { useOverview } from '../hooks/useOverview';
import { usePeriodNav } from '../hooks/usePeriodNav';
import { addDays, isoWeek, parseISODate, startOfWeek, todayISO } from '../lib/dates';
import type { OverviewDay } from '../lib/types';

const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long' });
const fmtDayYear = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });

export function weekTitle(monday: string): string {
  const a = parseISODate(monday)!;
  const b = parseISODate(addDays(monday, 6))!;
  if (a.getFullYear() !== b.getFullYear()) return `${fmtDayYear.format(a)} – ${fmtDayYear.format(b)}`;
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} – ${fmtDayYear.format(b)}`;
  return `${fmtDay.format(a)} – ${fmtDayYear.format(b)}`;
}

/** Riquadro riassuntivo della settimana (l'ottavo riquadro della doppia pagina). */
function WeekSummary({ days, monday }: { days: OverviewDay[] | null; monday: string }) {
  const tasks = days?.flatMap((d) => d.tasks) ?? [];
  const done = tasks.filter((t) => t.isCompleted).length;
  const events = days?.reduce((n, d) => n + d.events.filter((e) => !e.continues).length, 0) ?? 0;
  const reminders = days?.reduce((n, d) => n + d.reminders.length, 0) ?? 0;
  const written = days?.filter((d) => d.lines > 0).length ?? 0;
  return (
    <aside className="sheet px-4 py-3 text-sm">
      <h2 className="font-display text-lg text-accent">Settimana {isoWeek(parseISODate(monday)!)}</h2>
      {days ? (
        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-ink-soft">
          <dt>Attività completate</dt>
          <dd className="text-ink tabular-nums">{tasks.length ? `${done} di ${tasks.length}` : '—'}</dd>
          <dt>Eventi</dt>
          <dd className="text-ink tabular-nums">{events || '—'}</dd>
          <dt>Promemoria</dt>
          <dd className="text-ink tabular-nums">{reminders || '—'}</dd>
          <dt>Giorni scritti</dt>
          <dd className="text-ink tabular-nums">{written} di 7</dd>
        </dl>
      ) : (
        <div className="mt-3 h-4 w-2/3 rounded bg-rule/70 animate-pulse" />
      )}
      {tasks.length > 0 && (
        <div className="mt-3 h-1.5 rounded-full bg-rule overflow-hidden" aria-hidden>
          <div className="h-full bg-accent" style={{ width: `${(done / tasks.length) * 100}%` }} />
        </div>
      )}
    </aside>
  );
}

/**
 * Vista settimana: sette riquadri, da lunedì a domenica, con eventi, promemoria, attività
 * e prime righe degli appunti; l'ottavo riassume la settimana.
 */
export function WeekPage() {
  const { date = '' } = useParams();
  const navigate = useNavigate();
  const valid = !!parseISODate(date);
  const monday = valid ? startOfWeek(date) : null;
  const sunday = monday ? addDays(monday, 6) : null;
  const { days, error, offline, toggleTask } = useOverview(monday, sunday);
  const [taskError, setTaskError] = useState<string | null>(null);

  const go = (iso: string) => navigate(`/week/${startOfWeek(iso)}`);
  const swipe = usePeriodNav(
    () => monday && go(addDays(monday, -7)),
    () => monday && go(addDays(monday, 7)),
    () => go(todayISO()),
  );

  if (!valid) return <Navigate to={`/week/${startOfWeek(todayISO())}`} replace />;
  if (date !== monday) return <Navigate to={`/week/${monday}`} replace />;

  const today = todayISO();
  const thisWeek = today >= monday! && today <= sunday!;
  // Riferimento per Giorno/Mese: oggi se è in questa settimana, altrimenti il lunedì.
  const ref = thisWeek ? today : monday!;
  const toggle = (id: string, done: boolean) => {
    setTaskError(null);
    toggleTask(id, done).catch((e: Error) => setTaskError(`Attività non aggiornata: ${e.message}`));
  };

  return (
    <div className="min-h-dvh flex flex-col">
      <AppHeader
        date={ref}
        view="week"
        print={{ scope: 'week', date: monday! }}
        left={
          <>
            <button className="btn-ghost" aria-label="Settimana precedente" title="Settimana precedente (←)" onClick={() => go(addDays(monday!, -7))}>
              <ChevronLeft size={20} />
            </button>
            <button className="btn-ghost" aria-label="Settimana successiva" title="Settimana successiva (→)" onClick={() => go(addDays(monday!, 7))}>
              <ChevronRight size={20} />
            </button>
            {!thisWeek && (
              <Link to={`/week/${startOfWeek(today)}`} className="btn-ghost text-sm font-semibold text-accent" title="Questa settimana (T)">Oggi</Link>
            )}
          </>
        }
      />
      <main className="flex-1 w-full max-w-[1600px] mx-auto px-2 sm:px-6 pb-8 page-in" onTouchStart={swipe.onTouchStart} onTouchEnd={swipe.onTouchEnd}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 px-1">
          <h1 className="font-display text-xl sm:text-2xl text-ink">{weekTitle(monday!)}</h1>
          <ViewSwitch view="week" date={ref} display="inline-flex md:hidden" />
        </div>
        {offline && <p className="mb-2 px-1 text-xs text-ink-soft">Offline: è l'ultima copia salvata sul dispositivo.</p>}
        {error && !days && <p className="text-danger text-sm px-1">{error}</p>}
        {taskError && <p role="alert" className="mb-2 px-1 text-sm text-danger">{taskError}</p>}
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {(days ?? Array.from({ length: 7 }, () => null)).map((d, i) =>
            d ? (
              <DayCard key={d.date} day={d} onToggleTask={toggle} longTitle />
            ) : (
              <div key={i} className="sheet min-h-32 px-3.5 py-3" aria-hidden>
                <div className="h-6 w-16 rounded bg-rule/70 animate-pulse" />
              </div>
            ),
          )}
          <WeekSummary days={days} monday={monday!} />
        </div>
      </main>
    </div>
  );
}
