import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell, Trash2, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import { remindersApi, type Recurrence, type Reminder, type ReminderTarget } from '../lib/reminders';

/** Valore per <input type="datetime-local"> nell'ora locale del dispositivo. */
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function at(daysFromToday: number, h: number, m = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  d.setHours(h, m, 0, 0);
  return d;
}

function shortcuts(): Array<{ label: string; at: Date }> {
  const now = new Date();
  const inHour = new Date(now.getTime() + 60 * 60_000);
  inHour.setSeconds(0, 0);
  const list = [{ label: 'Tra 1 ora', at: inHour }];
  if (now.getHours() < 18) list.push({ label: 'Stasera 18:00', at: at(0, 18) });
  list.push({ label: 'Domani 09:00', at: at(1, 9) });
  return list;
}

const REPEAT: Array<{ id: Recurrence; label: string }> = [
  { id: 'none', label: 'Una volta' },
  { id: 'daily', label: 'Ogni giorno' },
  { id: 'weekly', label: 'Ogni settimana' },
  { id: 'monthly', label: 'Ogni mese' },
];

type EndMode = 'never' | 'count' | 'until';

interface Props {
  target: ReminderTarget;
  existing: Reminder | null;
  anchor: DOMRect | null;
  onSaved: (r: Reminder) => void;
  onDeleted: (id: string) => void;
  onClose: () => void;
}

/**
 * Mini-pannello della campanella: nessuna sintassi da ricordare.
 * Scorciatoie + data/ora, ripetizione opzionale e fine ripetizione (per N volte / fino al giorno X).
 */
export function ReminderPanel({ target, existing, anchor, onSaved, onDeleted, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [when, setWhen] = useState(() => toLocalInput(existing ? new Date(existing.nextTriggerAt) : at(1, 9)));
  const [repeat, setRepeat] = useState<Recurrence>(existing?.recurrenceType ?? 'none');
  const [endMode, setEndMode] = useState<EndMode>(existing?.totalOccurrences ? 'count' : existing?.endDate ? 'until' : 'never');
  const [count, setCount] = useState(existing?.totalOccurrences ?? 7);
  const [until, setUntil] = useState(existing?.endDate ?? '');
  const [critical, setCritical] = useState(existing?.critical ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const narrow = window.innerWidth < 640;

  // Posizione: sotto (o sopra) l'elemento toccato su schermi larghi; foglio dal basso su iPhone.
  useLayoutEffect(() => {
    if (narrow || !anchor || !ref.current) return;
    const h = ref.current.offsetHeight;
    const w = ref.current.offsetWidth;
    const below = anchor.bottom + 8;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, anchor.top - h - 8) : below;
    setPos({ top, left: Math.max(8, Math.min(anchor.left, window.innerWidth - w - 8)) });
  }, [anchor, narrow]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    document.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
      window.clearTimeout(t);
    };
  }, [onClose]);

  async function save() {
    setError(null);
    const date = new Date(when);
    if (Number.isNaN(date.getTime())) return setError('Scegli data e ora');
    if (repeat !== 'none' && endMode === 'until' && !until) return setError('Scegli il giorno di fine');
    const input = {
      triggerAt: date.toISOString(),
      recurrenceType: repeat,
      totalOccurrences: repeat !== 'none' && endMode === 'count' ? Math.max(1, Math.min(1000, Math.round(count))) : null,
      endDate: repeat !== 'none' && endMode === 'until' ? until : null,
      critical,
    };
    setBusy(true);
    try {
      const r = existing ? await remindersApi.update(existing.id, { ...input, isActive: true }) : await remindersApi.create(target, input);
      onSaved(r);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Serve la connessione per salvare il promemoria');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!existing) return;
    setBusy(true);
    try {
      await remindersApi.remove(existing.id);
      onDeleted(existing.id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Operazione non riuscita');
      setBusy(false);
    }
  }

  const minWhen = toLocalInput(new Date());
  const chip = (active: boolean) =>
    `px-2.5 py-1 rounded-full text-xs border transition-colors ${active ? 'border-accent bg-accent/10 text-accent font-semibold' : 'border-rule text-ink hover:border-accent/50'}`;

  return (
    <>
      {narrow && <div className="fixed inset-0 z-[64] bg-black/30" aria-hidden />}
      <div
        ref={ref}
        role="dialog"
        aria-label={existing ? 'Modifica promemoria' : 'Nuovo promemoria'}
        className={`sheet z-[65] p-4 text-sm ${
          narrow
            ? 'fixed inset-x-0 bottom-0 rounded-b-none pb-[max(1rem,env(safe-area-inset-bottom))]'
            : 'fixed w-[22rem]'
        }`}
        style={narrow ? undefined : pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}
      >
        <div className="flex items-start gap-2 mb-3">
          <Bell size={16} className="text-accent mt-0.5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-ink">{existing ? 'Promemoria' : 'Nuovo promemoria'}</p>
            <p className="text-xs text-ink-soft truncate" title={target.title}>{target.title}</p>
          </div>
          <button className="btn-ghost !p-1 -mr-1 -mt-1" onClick={onClose} aria-label="Chiudi"><X size={16} /></button>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-2.5">
          {shortcuts().map((s) => (
            <button key={s.label} type="button" className={chip(toLocalInput(s.at) === when)} onClick={() => setWhen(toLocalInput(s.at))}>
              {s.label}
            </button>
          ))}
        </div>
        <label className="block">
          <span className="sr-only">Data e ora</span>
          <input type="datetime-local" className="field w-full" value={when} min={minWhen} onChange={(e) => setWhen(e.target.value)} />
        </label>

        <p className="mt-3 mb-1.5 text-xs text-ink-soft">Ripeti</p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Ripetizione">
          {REPEAT.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={repeat === r.id} className={chip(repeat === r.id)} onClick={() => setRepeat(r.id)}>
              {r.label}
            </button>
          ))}
        </div>

        {repeat !== 'none' && (
          <fieldset className="mt-3 space-y-1.5">
            <legend className="mb-1.5 text-xs text-ink-soft">Fine ripetizione</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="end" checked={endMode === 'never'} onChange={() => setEndMode('never')} className="accent-[var(--accent)]" />
              Mai
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="end" checked={endMode === 'count'} onChange={() => setEndMode('count')} className="accent-[var(--accent)]" />
              Per
              <input
                type="number"
                min={1}
                max={1000}
                value={count}
                onFocus={() => setEndMode('count')}
                onChange={(e) => setCount(Number(e.target.value))}
                className="field !py-0.5 !px-1.5 w-16 text-center"
                aria-label="Numero di volte"
              />
              volte
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="end" checked={endMode === 'until'} onChange={() => setEndMode('until')} className="accent-[var(--accent)]" />
              Fino al
              <input
                type="date"
                value={until}
                min={when.slice(0, 10)}
                onFocus={() => setEndMode('until')}
                onChange={(e) => setUntil(e.target.value)}
                className="field !py-0.5 !px-1.5"
                aria-label="Giorno di fine"
              />
            </label>
          </fieldset>
        )}

        <label className="mt-3 flex items-start gap-2 text-xs text-ink-soft">
          <input type="checkbox" checked={critical} onChange={(e) => setCritical(e.target.checked)} className="mt-0.5 accent-[var(--accent)]" />
          <span>Importante: invia anche sul canale di riserva (Telegram / email), se configurato.</span>
        </label>

        {error && <p className="mt-3 text-xs text-danger" role="alert">{error}</p>}

        <div className="mt-4 flex items-center gap-2">
          {existing && (
            <button type="button" className="btn-ghost text-danger flex items-center gap-1.5 text-sm -ml-2" onClick={remove} disabled={busy}>
              <Trash2 size={15} /> Elimina
            </button>
          )}
          <button type="button" className="ml-auto btn-ghost text-sm" onClick={onClose}>Annulla</button>
          <button type="button" className="btn-primary text-sm" onClick={save} disabled={busy}>
            {existing ? 'Salva' : 'Imposta'}
          </button>
        </div>
      </div>
    </>
  );
}
