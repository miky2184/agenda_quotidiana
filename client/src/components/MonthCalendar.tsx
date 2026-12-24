import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { monthName, parseISODate, toISODate, todayISO } from '../lib/dates';
import { useMarkedDates } from '../hooks/useMarkedDates';

const WEEKDAYS = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];

interface Props {
  selected: string;
  onSelect: (iso: string) => void;
  compact?: boolean;
}

/** Calendario mensile (lunedì primo giorno) con pallino sui giorni che hanno appunti. */
export function MonthCalendar({ selected, onSelect, compact = false }: Props) {
  const sel = parseISODate(selected) ?? new Date();
  const [view, setView] = useState({ y: sel.getFullYear(), m: sel.getMonth() });
  const marked = useMarkedDates(view.y, view.m);
  const today = todayISO();

  const first = new Date(view.y, view.m, 1);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const cells: Array<string | null> = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: days }, (_, i) => toISODate(new Date(view.y, view.m, i + 1))),
  ];
  const shift = (n: number) => setView(({ y, m }) => ({ y: m + n < 0 ? y - 1 : m + n > 11 ? y + 1 : y, m: (m + n + 12) % 12 }));

  return (
    <div className={`select-none ${compact ? 'w-64' : 'w-full'}`}>
      <div className="flex items-center justify-between mb-2">
        <button className="btn-ghost p-1" onClick={() => shift(-1)} aria-label="Mese precedente"><ChevronLeft size={16} /></button>
        <span className="font-display capitalize text-ink">{monthName(first)} {view.y}</span>
        <button className="btn-ghost p-1" onClick={() => shift(1)} aria-label="Mese successivo"><ChevronRight size={16} /></button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] text-ink-soft mb-1">
        {WEEKDAYS.map((d, i) => <span key={i}>{d}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5 text-center text-sm">
        {cells.map((iso, i) => {
          if (!iso) return <span key={`e${i}`} />;
          const isSel = iso === selected;
          const isToday = iso === today;
          const sunday = (i % 7) === 6;
          return (
            <button
              key={iso}
              onClick={() => onSelect(iso)}
              aria-label={iso}
              aria-current={isSel ? 'date' : undefined}
              className={`relative mx-auto h-8 w-8 rounded-full grid place-items-center transition-colors ${
                isSel ? 'bg-accent text-accent-ink' : isToday ? 'ring-1 ring-accent text-accent' : sunday ? 'text-accent/80 hover:bg-ink/5' : 'hover:bg-ink/5'
              }`}
            >
              {+iso.slice(8)}
              {marked.has(iso) && !isSel && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-accent/70" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
