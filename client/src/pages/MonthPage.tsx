import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { Bell, ChevronLeft, ChevronRight } from 'lucide-react';
import { AppHeader } from '../components/AppHeader';
import { DayCard, isEmptyDay, timeOf, WeatherBadge } from '../components/DayCard';
import { ViewSwitch } from '../components/ViewSwitch';
import { useOverview } from '../hooks/useOverview';
import { usePeriodNav } from '../hooks/usePeriodNav';
import { addMonths, monthGrid, monthKey, monthName, parseISODate, parseMonth, todayISO } from '../lib/dates';
import type { OverviewDay } from '../lib/types';

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const fmtFull = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
/** Voci mostrate dentro una casella prima di "+N". */
const MAX_ITEMS = 3;

type CellItem = { key: string; kind: 'event' | 'reminder' | 'task' | 'note'; text: string; color?: string; done?: boolean };

function cellItems(d: OverviewDay): CellItem[] {
  return [
    ...d.events.map((e) => ({ key: `e${e.id}${e.start}`, kind: 'event' as const, text: e.allDay || e.continues ? e.summary : `${timeOf(e.start)} ${e.summary}`, color: e.color })),
    ...d.reminders.map((r) => ({ key: `r${r.id}${r.at}`, kind: 'reminder' as const, text: `${timeOf(r.at)} ${r.title}` })),
    ...d.tasks.filter((t) => !t.rolledOverTo || t.isCompleted).map((t) => ({ key: `t${t.id}`, kind: 'task' as const, text: t.title, done: t.isCompleted })),
    ...d.snippet.slice(0, 1).map((l, i) => ({ key: `n${i}`, kind: 'note' as const, text: l })),
  ];
}

/**
 * Vista mese: griglia da lunedì a domenica con eventi, promemoria, attività e la prima riga
 * degli appunti di ogni giorno; il giorno scelto si vede per intero nel riquadro accanto (sotto, sul telefono).
 */
export function MonthPage() {
  const { ym = '' } = useParams();
  const navigate = useNavigate();
  const month = parseMonth(ym);
  const grid = month ? monthGrid(ym) : null;
  const { days, error, offline, toggleTask } = useOverview(grid?.from ?? null, grid?.to ?? null);
  const today = todayISO();
  const [picked, setPicked] = useState<string | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);

  const go = (key: string) => {
    setPicked(null);
    navigate(`/month/${key}`);
  };
  const swipe = usePeriodNav(
    () => month && go(addMonths(ym, -1)),
    () => month && go(addMonths(ym, 1)),
    () => go(monthKey(today)),
  );

  if (!month || !grid) return <Navigate to={`/month/${monthKey(today)}`} replace />;

  const isCurrent = monthKey(today) === ym;
  // Giorno mostrato nel riquadro: quello scelto, oppure oggi, oppure il primo del mese.
  const selected = picked && picked.startsWith(ym) ? picked : isCurrent ? today : `${ym}-01`;
  const byDate = new Map((days ?? []).map((d) => [d.date, d]));
  const selectedDay = byDate.get(selected) ?? null;
  const toggle = (id: string, done: boolean) => {
    setTaskError(null);
    toggleTask(id, done).catch((e: Error) => setTaskError(`Attività non aggiornata: ${e.message}`));
  };
  const first = new Date(month.year, month.month, 1);
  const title = `${monthName(first)} ${month.year}`;

  return (
    <div className="min-h-dvh flex flex-col">
      <AppHeader
        date={selected}
        view="month"
        print={{ scope: 'month', date: `${ym}-01` }}
        left={
          <>
            <button className="btn-ghost" aria-label="Mese precedente" title="Mese precedente (←)" onClick={() => go(addMonths(ym, -1))}>
              <ChevronLeft size={20} />
            </button>
            <button className="btn-ghost" aria-label="Mese successivo" title="Mese successivo (→)" onClick={() => go(addMonths(ym, 1))}>
              <ChevronRight size={20} />
            </button>
            {!isCurrent && (
              <Link to={`/month/${monthKey(today)}`} onClick={() => setPicked(null)} className="btn-ghost text-sm font-semibold text-accent" title="Questo mese (T)">
                Oggi
              </Link>
            )}
          </>
        }
      />
      <main className="flex-1 w-full max-w-[1600px] mx-auto px-2 sm:px-6 pb-8 page-in" onTouchStart={swipe.onTouchStart} onTouchEnd={swipe.onTouchEnd}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 px-1">
          <h1 className="font-display text-xl sm:text-2xl text-ink capitalize">{title}</h1>
          <ViewSwitch view="month" date={selected} display="inline-flex md:hidden" />
        </div>
        {offline && <p className="mb-2 px-1 text-xs text-ink-soft">Offline: è l'ultima copia salvata sul dispositivo.</p>}
        {error && !days && <p className="text-danger text-sm px-1">{error}</p>}
        {taskError && <p role="alert" className="mb-2 px-1 text-sm text-danger">{taskError}</p>}

        <div className="flex flex-col lg:flex-row gap-4 lg:items-start">
          <section className="sheet flex-1 min-w-0 p-1.5 sm:p-2" aria-label={`Calendario di ${title}`}>
            <div className="grid grid-cols-7 text-center text-[11px] uppercase tracking-wider text-ink-soft py-1">
              {WEEKDAYS.map((w, i) => (
                <span key={w} className={i === 6 ? 'text-accent/80' : ''}>
                  <span className="sm:hidden">{w[0]}</span>
                  <span className="hidden sm:inline">{w}</span>
                </span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-px bg-rule/70 rounded-md overflow-hidden">
              {grid.days.map((iso, i) => {
                const d = byDate.get(iso) ?? null;
                const inMonth = iso.startsWith(ym);
                const isSel = iso === selected;
                const isToday = iso === today;
                const items = d ? cellItems(d) : [];
                const label = `${fmtFull.format(parseISODate(iso)!)}${isToday ? ', oggi' : ''}${d && !isEmptyDay(d) ? ', con contenuti' : ''}`;
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => (inMonth ? setPicked(iso) : go(monthKey(iso)))}
                    onDoubleClick={() => navigate(`/day/${iso}`)}
                    aria-label={label}
                    aria-pressed={isSel}
                    className={`relative text-left bg-paper min-h-14 sm:min-h-24 lg:min-h-28 p-1 sm:p-1.5 flex flex-col gap-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      inMonth ? 'hover:bg-ink/[0.03]' : 'bg-paper/60 text-ink-soft/60'
                    } ${isSel ? 'ring-2 ring-inset ring-accent' : ''}`}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span
                        className={`text-sm leading-6 tabular-nums ${
                          isToday ? 'grid place-items-center size-6 rounded-full bg-accent text-accent-ink font-semibold' : i % 7 === 6 && inMonth ? 'text-accent' : ''
                        }`}
                      >
                        {+iso.slice(8)}
                      </span>
                      {d && inMonth && <span className="hidden sm:inline"><WeatherBadge weather={d.weather} withTemp={false} /></span>}
                    </span>
                    {/* Telefono: pallini (eventi nei loro colori, poi promemoria e appunti). */}
                    {d && inMonth && items.length > 0 && (
                      <span className="sm:hidden flex flex-wrap gap-0.5 mt-auto" aria-hidden>
                        {items.slice(0, 4).map((it) => (
                          <span
                            key={it.key}
                            className={`size-1.5 rounded-full ${it.kind === 'event' ? '' : it.kind === 'reminder' ? 'bg-accent' : it.kind === 'task' ? (it.done ? 'bg-ink-soft/40' : 'bg-gold') : 'bg-ink-soft/60'}`}
                            style={it.kind === 'event' ? { background: it.color } : undefined}
                          />
                        ))}
                      </span>
                    )}
                    {/* Da tablet in su: le prime voci per esteso. */}
                    {d && inMonth && (
                      <span className="hidden sm:flex flex-col gap-px text-[11px] leading-tight min-w-0">
                        {items.slice(0, MAX_ITEMS).map((it) => (
                          <span
                            key={it.key}
                            className={`truncate rounded px-1 py-px ${
                              it.kind === 'event'
                                ? 'text-ink'
                                : it.kind === 'reminder'
                                  ? 'text-accent'
                                  : it.kind === 'task'
                                    ? it.done
                                      ? 'line-through text-ink-soft'
                                      : 'text-ink'
                                    : 'font-body italic text-ink-soft'
                            }`}
                            style={it.kind === 'event' ? { background: `color-mix(in srgb, ${it.color} 18%, transparent)` } : undefined}
                          >
                            {it.kind === 'reminder' && <Bell size={9} className="inline -mt-0.5 mr-0.5" aria-hidden />}
                            {it.kind === 'task' && (it.done ? '☑ ' : '☐ ')}
                            {it.text}
                          </span>
                        ))}
                        {items.length > MAX_ITEMS && <span className="px-1 text-ink-soft">+{items.length - MAX_ITEMS}</span>}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="hidden sm:block text-[11px] text-ink-soft px-1 pt-1.5">Tocca un giorno per vederlo accanto; doppio clic per aprirne la pagina.</p>
          </section>

          <div className="lg:w-80 xl:w-96 shrink-0 lg:sticky lg:top-4">
            {selectedDay ? (
              <DayCard day={selectedDay} onToggleTask={toggle} longTitle />
            ) : (
              <div className="sheet min-h-32 px-3.5 py-3" aria-hidden>
                <div className="h-6 w-24 rounded bg-rule/70 animate-pulse" />
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
