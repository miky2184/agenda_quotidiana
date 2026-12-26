import type { CalendarEvent, Weather } from '../lib/types';
import { describeWeather } from '../lib/weather';

export function WeatherBadge({ weather }: { weather: Weather }) {
  const { icon: Icon, label } = describeWeather(weather.code);
  return (
    <div className="flex items-center gap-2.5 text-ink" title={label}>
      <Icon size={22} className="text-accent shrink-0" aria-hidden />
      <span className="text-sm">
        <span className="font-semibold">{Math.round(weather.max)}°</span>
        <span className="text-ink-soft"> / {Math.round(weather.min)}°</span>
        <span className="text-ink-soft"> · {label}{weather.city ? ` · ${weather.city}` : ''}</span>
      </span>
    </div>
  );
}

const fmtTime = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

function eventTime(ev: CalendarEvent, date: string): string {
  if (ev.allDay) return 'Tutto il giorno';
  const s = new Date(ev.start);
  const e = new Date(ev.end);
  const startsToday = ymd(s) === date;
  const endsToday = ymd(e) === date;
  if (startsToday && endsToday) return `${fmtTime.format(s)}–${fmtTime.format(e)}`;
  if (startsToday) return `dalle ${fmtTime.format(s)}`;
  if (endsToday) return `fino alle ${fmtTime.format(e)}`;
  return 'Tutto il giorno';
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function EventList({ events, date, onOpen }: { events: CalendarEvent[]; date: string; onOpen?: (eventId: string) => void }) {
  return (
    <ul className="space-y-1.5">
      {events.map((ev) => {
        const body = (
          <>
            <span className="size-2 rounded-full shrink-0 translate-y-[-1px]" style={{ background: ev.color }} aria-hidden />
            <span className="text-ink-soft tabular-nums shrink-0 text-xs w-[6.5rem]">{eventTime(ev, date)}</span>
            <span className="min-w-0 break-words">
              <span className="text-ink">{ev.summary}</span>
              {ev.location && <span className="block text-xs text-ink-soft">{ev.location}</span>}
            </span>
          </>
        );
        return (
          <li key={ev.id} className="text-sm" title={ev.calendar}>
            {ev.eventId && onOpen ? (
              <button type="button" className="flex items-baseline gap-2.5 w-full text-left rounded hover:bg-rule/40 -mx-1 px-1" onClick={() => onOpen(ev.eventId!)}>
                {body}
              </button>
            ) : (
              <span className="flex items-baseline gap-2.5">{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
