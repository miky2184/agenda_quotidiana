import { Link, Navigate, useParams } from 'react-router';
import { Printer } from 'lucide-react';
import { printStore } from '../lib/printStore';
import { PageShell } from '../components/PageShell';
import { Cover } from './LibraryPage';
import { useCachedApi } from '../lib/cache';
import { toISODate, todayISO } from '../lib/dates';

const WEEKDAYS = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];
const fmtMonth = new Intl.DateTimeFormat('it-IT', { month: 'long' });

/** Indice del volume: 12 mini-calendari, un pallino per ogni giorno scritto. */
export function LibraryYearPage() {
  const year = Number(useParams().year);
  const { data, error } = useCachedApi<{ dates: string[]; tasksDone: number }>(Number.isInteger(year) ? `/api/library/${year}` : null);
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return <Navigate to="/library" replace />;

  const written = new Set(data?.dates ?? []);
  const today = todayISO();

  return (
    <PageShell
      title={`Volume ${year}`}
      back="/library"
      wide
      actions={
        <button
          className="btn-ghost text-sm flex items-center gap-1.5"
          onClick={() => printStore.open({ scope: 'custom', from: `${year}-01-01`, to: `${year}-12-31` })}
        >
          <Printer size={16} /> <span className="hidden sm:inline">Stampa volume</span>
        </button>
      }
    >
      <div className="flex items-center gap-5 mb-6">
        <div className="w-20 shrink-0"><Cover year={year} small /></div>
        <div>
          <p className="font-display text-3xl text-accent">{year}</p>
          {data && (
            <p className="text-sm text-ink-soft">
              {data.dates.length} {data.dates.length === 1 ? 'pagina scritta' : 'pagine scritte'} · {data.tasksDone}{' '}
              {data.tasksDone === 1 ? 'attività completata' : 'attività completate'}
            </p>
          )}
        </div>
      </div>
      {error && <p className="text-danger text-sm">{error}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 12 }, (_, m) => {
          const first = new Date(year, m, 1);
          const offset = (first.getDay() + 6) % 7;
          const days = new Date(year, m + 1, 0).getDate();
          const count = Array.from({ length: days }, (_, i) => toISODate(new Date(year, m, i + 1))).filter((d) => written.has(d)).length;
          return (
            <section key={m} className="sheet px-4 py-3">
              <h2 className="flex items-baseline justify-between mb-1.5">
                <span className="font-display text-base capitalize text-ink">{fmtMonth.format(first)}</span>
                <span className="text-[10px] text-ink-soft">{count ? `${count} ${count === 1 ? 'pagina' : 'pagine'}` : ''}</span>
              </h2>
              <div className="grid grid-cols-7 text-center text-[10px] text-ink-soft mb-0.5">
                {WEEKDAYS.map((w, i) => <span key={i}>{w}</span>)}
              </div>
              <div className="grid grid-cols-7 text-center text-xs">
                {Array.from({ length: offset }, (_, i) => <span key={`e${i}`} />)}
                {Array.from({ length: days }, (_, i) => {
                  const iso = toISODate(new Date(year, m, i + 1));
                  const has = written.has(iso);
                  return (
                    <Link
                      key={iso}
                      to={`/day/${iso}`}
                      className={`relative h-7 grid place-items-center rounded hover:bg-rule/50 ${iso === today ? 'text-accent font-bold' : has ? 'text-ink' : 'text-ink-soft/70'}`}
                      aria-label={`${i + 1} ${fmtMonth.format(first)}${has ? ', con appunti' : ''}`}
                    >
                      {i + 1}
                      {has && <span className="absolute bottom-0.5 size-1 rounded-full bg-accent" aria-hidden />}
                    </Link>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </PageShell>
  );
}
