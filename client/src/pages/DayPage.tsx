import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AppHeader } from '../components/AppHeader';
import { api } from '../lib/api';
import { addDays, dayOfYear, isoWeek, monthName, parseISODate, todayISO, weekdayName } from '../lib/dates';

interface DailyContext {
  saint: string | null;
  quote: { text: string; author: string } | null;
}

/**
 * Pagina del giorno — versione Fase 1: intestazione editoriale con santo e frase del giorno
 * (dati dal seed). Editor, attività, calendario e meteo arrivano dalla Fase 2 in poi.
 */
export function DayPage() {
  const { date = '' } = useParams();
  const navigate = useNavigate();
  const parsed = parseISODate(date);
  const [ctx, setCtx] = useState<DailyContext | null>(null);

  useEffect(() => {
    if (!parsed) return;
    let alive = true;
    setCtx(null);
    api<DailyContext>(`/api/daily-context/${date}`).then((c) => alive && setCtx(c)).catch(console.error);
    return () => {
      alive = false;
    };
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!parsed) return <Navigate to={`/day/${todayISO()}`} replace />;
  const isToday = date === todayISO();
  const year = parsed.getFullYear();
  const isLeap = new Date(year, 1, 29).getDate() === 29;
  const remaining = (isLeap ? 366 : 365) - dayOfYear(parsed);

  return (
    <div className="min-h-dvh flex flex-col">
      <AppHeader
        left={
          <>
            <button className="btn-ghost" aria-label="Giorno precedente" onClick={() => navigate(`/day/${addDays(date, -1)}`)}>
              <ChevronLeft size={20} />
            </button>
            <button className="btn-ghost" aria-label="Giorno successivo" onClick={() => navigate(`/day/${addDays(date, 1)}`)}>
              <ChevronRight size={20} />
            </button>
            {!isToday && (
              <Link to={`/day/${todayISO()}`} className="btn-ghost text-sm font-medium text-accent">Oggi</Link>
            )}
          </>
        }
      />

      <main className="flex-1 flex justify-center px-3 sm:px-6 pb-6">
        <article className="sheet w-full max-w-xl px-7 sm:px-10 pt-10 pb-8 flex flex-col">
          <div className="ribbon" aria-hidden />
          <div className="flex items-end gap-5">
            <span className="font-display text-7xl sm:text-8xl leading-none text-accent">{parsed.getDate()}</span>
            <div className="pb-1.5">
              <p className="font-display text-2xl capitalize text-ink">{weekdayName(parsed)}</p>
              <p className="font-body text-ink-soft capitalize">{monthName(parsed)} {year}</p>
            </div>
          </div>
          <p className="mt-3 text-xs tracking-wide uppercase text-ink-soft">
            Settimana {isoWeek(parsed)} · giorno {dayOfYear(parsed)} · {remaining === 0 ? 'ultimo giorno dell\'anno' : `ne mancano ${remaining}`}
          </p>
          {ctx?.saint && <p className="mt-2 font-body italic text-ink">{ctx.saint}</p>}

          <div className="editorial-rule my-6"><span className="text-[8px]">◆</span></div>

          <div className="flex-1 min-h-48 grid place-items-center text-center text-ink-soft">
            <p className="font-body italic text-sm max-w-xs">
              Qui arriveranno gli appunti, le attività e il calendario della giornata (Fase 2).
            </p>
          </div>

          {ctx?.quote && (
            <footer className="mt-8 pt-5 border-t border-rule text-center">
              <blockquote className="font-body italic text-ink">“{ctx.quote.text}”</blockquote>
              <p className="mt-1 text-xs tracking-wider uppercase text-ink-soft">{ctx.quote.author}</p>
            </footer>
          )}
        </article>
      </main>
    </div>
  );
}
