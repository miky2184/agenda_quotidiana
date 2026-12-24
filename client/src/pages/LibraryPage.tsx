import { Link } from 'react-router';
import { Printer } from 'lucide-react';
import { printStore } from '../lib/printStore';
import { PageShell } from '../components/PageShell';
import { useCachedApi } from '../lib/cache';

export interface Volume {
  year: number;
  pages: number;
  done: number;
  open: number;
}

const COVERS = ['bordeaux', 'verde', 'blu', 'cuoio'] as const;
/** Copertina stabile per anno: il ciclo dei quattro modelli. */
export const coverFor = (year: number) => `/covers/${COVERS[((year % 4) + 4) % 4]}.jpg`;

/** Libreria: ogni anno è un volume sullo scaffale. */
export function LibraryPage() {
  const { data, error } = useCachedApi<{ volumes: Volume[] }>('/api/library');
  const volumes = data?.volumes;

  return (
    <PageShell
      title="Libreria"
      wide
      actions={
        <button className="btn-ghost text-sm flex items-center gap-1.5" onClick={() => printStore.open()}>
          <Printer size={16} /> <span className="hidden sm:inline">Stampa</span>
        </button>
      }
    >
      {error && <p className="text-danger text-sm">{error}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-10 pt-4">
        {volumes?.map((v) => (
          <Link key={v.year} to={`/library/${v.year}`} className="group block" aria-label={`Volume ${v.year}`}>
            <Cover year={v.year} />
            <p className="mt-3 text-center text-xs text-ink-soft">
              {v.pages} {v.pages === 1 ? 'pagina scritta' : 'pagine scritte'} · {v.done} {v.done === 1 ? 'attività completata' : 'attività completate'}
            </p>
          </Link>
        ))}
      </div>
    </PageShell>
  );
}

export function Cover({ year, small }: { year: number; small?: boolean }) {
  return (
    <div
      className={`relative aspect-[400/502] rounded-[3px_8px_8px_3px] overflow-hidden shadow-[2px_4px_14px_rgba(0,0,0,0.28)] transition-transform ${small ? '' : 'group-hover:-translate-y-1.5 group-hover:shadow-[4px_10px_22px_rgba(0,0,0,0.32)]'}`}
    >
      <img src={coverFor(year)} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />
      <span
        className={`absolute inset-x-0 top-[16%] text-center font-display tracking-[0.08em] ${small ? 'text-sm top-[20%]' : 'text-3xl sm:text-4xl'}`}
        style={{ color: '#D9B56A', textShadow: '0 1px 2px rgba(0,0,0,0.55)' }}
      >
        {year}
      </span>
      {!small && <span className="absolute inset-x-0 bottom-[12%] text-center text-[9px] tracking-[0.35em] uppercase" style={{ color: '#D9B56Acc' }}>
        Agenda
      </span>}
    </div>
  );
}
