import { Link } from 'react-router';
import { Bell, Camera, PencilLine, Repeat } from 'lucide-react';
import { parseISODate, todayISO } from '../lib/dates';
import { describeWeather } from '../lib/weather';
import type { OverviewDay } from '../lib/types';

const fmtTime = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });
const fmtWeekdayShort = new Intl.DateTimeFormat('it-IT', { weekday: 'short' });
const fmtWeekdayLong = new Intl.DateTimeFormat('it-IT', { weekday: 'long' });
const fmtMonthShort = new Intl.DateTimeFormat('it-IT', { month: 'short' });

export const timeOf = (iso: string) => fmtTime.format(new Date(iso));

/** Meteo salvato del giorno: icona e massima. */
export function WeatherBadge({ weather, withTemp = true }: { weather: OverviewDay['weather']; withTemp?: boolean }) {
  if (!weather) return null;
  const { icon: Icon, label } = describeWeather(weather.code);
  return (
    <span className="inline-flex items-center gap-1 text-xs text-ink-soft" title={label}>
      <Icon size={14} aria-label={label} />
      {withTemp && weather.max != null && <span>{Math.round(weather.max)}°</span>}
    </span>
  );
}

export function isEmptyDay(d: OverviewDay): boolean {
  return !d.snippet.length && !d.tasks.length && !d.events.length && !d.reminders.length && !d.photos && !d.sketches;
}

/**
 * Un giorno nel riepilogo: eventi, promemoria, attività (spuntabili), prime righe degli appunti,
 * foto e schizzi. Il titolo apre la pagina del giorno.
 */
export function DayCard({
  day,
  onToggleTask,
  longTitle = false,
  dim = false,
}: {
  day: OverviewDay;
  onToggleTask: (taskId: string, isCompleted: boolean) => void;
  longTitle?: boolean;
  /** Giorno fuori dal periodo mostrato (es. del mese accanto). */
  dim?: boolean;
}) {
  const d = parseISODate(day.date)!;
  const isToday = day.date === todayISO();
  const sunday = d.getDay() === 0;
  const empty = isEmptyDay(day);
  const weekday = (longTitle ? fmtWeekdayLong : fmtWeekdayShort).format(d).replace('.', '');

  return (
    <article
      className={`sheet flex flex-col min-h-20 sm:min-h-32 px-3.5 py-3 ${isToday ? 'ring-2 ring-accent/60' : ''} ${dim ? 'opacity-60' : ''}`}
      aria-label={`${fmtWeekdayLong.format(d)} ${d.getDate()} ${fmtMonthShort.format(d)}${isToday ? ', oggi' : ''}`}
    >
      <header className="flex items-start justify-between gap-2">
        <Link to={`/day/${day.date}`} className="group flex items-baseline gap-2 min-w-0" title="Apri la pagina del giorno">
          <span className={`font-display text-2xl leading-none ${isToday || sunday ? 'text-accent' : 'text-ink'} group-hover:underline underline-offset-4`}>
            {d.getDate()}
          </span>
          <span className="text-xs uppercase tracking-wider text-ink-soft truncate">
            {weekday}
            {d.getDate() === 1 && ` · ${fmtMonthShort.format(d)}`}
            {isToday && <span className="text-accent font-semibold normal-case tracking-normal"> · oggi</span>}
          </span>
        </Link>
        <WeatherBadge weather={day.weather} />
      </header>

      <div className="mt-2 space-y-1.5 text-sm flex-1">
        {day.events.length > 0 && (
          <ul className="space-y-0.5">
            {day.events.map((e) => (
              <li key={`${e.id}-${e.start}`} className="flex items-baseline gap-1.5 min-w-0" title={`${e.summary} · ${e.calendar}`}>
                <span className="size-2 shrink-0 rounded-full translate-y-[-1px]" style={{ background: e.color }} aria-hidden />
                <span className="text-xs text-ink-soft shrink-0 tabular-nums">
                  {e.allDay ? 'tutto il giorno' : e.continues ? 'segue' : timeOf(e.start)}
                </span>
                <span className="truncate">{e.summary}</span>
              </li>
            ))}
          </ul>
        )}

        {day.reminders.length > 0 && (
          <ul className="space-y-0.5">
            {day.reminders.map((r) => (
              <li key={`${r.id}-${r.at}`} className="flex items-baseline gap-1.5 min-w-0">
                <Bell size={12} className={`shrink-0 self-center ${r.critical ? 'text-danger' : 'text-accent'}`} aria-label="Promemoria" />
                <span className="text-xs text-ink-soft shrink-0 tabular-nums">{timeOf(r.at)}</span>
                <span className="truncate">{r.title}</span>
                {r.recurring && <Repeat size={11} className="shrink-0 self-center text-ink-soft" aria-label="ricorrente" />}
              </li>
            ))}
          </ul>
        )}

        {day.tasks.length > 0 && (
          <ul className="space-y-0.5">
            {day.tasks.map((t) => {
              const moved = !!t.rolledOverTo && !t.isCompleted;
              return (
                <li key={t.id}>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      className="task-check mt-[3px] shrink-0"
                      checked={t.isCompleted}
                      disabled={moved}
                      onChange={(e) => onToggleTask(t.id, e.target.checked)}
                    />
                    <span className={`break-words ${t.isCompleted ? 'line-through text-ink-soft' : moved ? 'text-ink-soft' : ''}`}>
                      {t.title}
                      {moved && <span className="text-xs"> → rimandata</span>}
                      {t.recurring && <Repeat size={11} className="inline ml-1 -mt-0.5 text-ink-soft" aria-label="ricorrente" />}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        {day.snippet.length > 0 && (
          <div className="font-body text-ink-soft leading-snug space-y-0.5">
            {day.snippet.map((l, i) => (
              <p key={i} className="line-clamp-2 break-words">{l}</p>
            ))}
            {day.lines > day.snippet.length && (
              <Link to={`/day/${day.date}`} className="text-xs text-accent hover:underline">
                altre {day.lines - day.snippet.length} righe
              </Link>
            )}
          </div>
        )}

        {empty && (
          <Link to={`/day/${day.date}`} className="block text-xs text-ink-soft/70 hover:text-accent italic">
            Pagina vuota · scrivi
          </Link>
        )}
      </div>

      {(day.photos > 0 || day.sketches > 0) && (
        <footer className="mt-2 flex gap-3 text-xs text-ink-soft">
          {day.photos > 0 && (
            <span className="inline-flex items-center gap-1"><Camera size={13} aria-hidden /> {day.photos} foto</span>
          )}
          {day.sketches > 0 && (
            <span className="inline-flex items-center gap-1"><PencilLine size={13} aria-hidden /> {day.sketches} {day.sketches === 1 ? 'schizzo' : 'schizzi'}</span>
          )}
        </footer>
      )}
    </article>
  );
}
