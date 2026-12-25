import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { AlertTriangle, Printer, X } from 'lucide-react';
import { addDays, parseISODate, toISODate, todayISO } from '../lib/dates';
import { normalizeToken } from '../lib/tags';
import {
  daysBetween,
  loadOptions,
  MAX_PRINT_DAYS,
  MOBILE_WARN_DAYS,
  printStore,
  saveOptions,
  usePrintDialog,
  type PrintOptions,
  type PrintPreset,
  type PrintScope,
} from '../lib/printStore';
import { hiddenTags, useTagPrefs } from '../lib/tagPrefs';

const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const fmtDayYear = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtMonthYear = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' });

function weekRange(iso: string): [string, string] {
  const d = parseISODate(iso)!;
  const monday = addDays(iso, -((d.getDay() + 6) % 7));
  return [monday, addDays(monday, 6)];
}

function monthRange(iso: string): [string, string] {
  const d = parseISODate(iso)!;
  return [toISODate(new Date(d.getFullYear(), d.getMonth(), 1)), toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0))];
}

function rangeLabel(from: string, to: string): string {
  if (from === to) return fmtDayYear.format(parseISODate(from)!);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${(sameYear ? fmtDay : fmtDayYear).format(parseISODate(from)!)} – ${fmtDayYear.format(parseISODate(to)!)}`;
}

/** Contesto della pagina aperta: giorno di riferimento e fascicolo del Dossier, se presenti. */
function contextFromPath(path: string): PrintPreset {
  const day = /^\/day\/(\d{4}-\d{2}-\d{2})$/.exec(path);
  if (day && parseISODate(day[1]!)) return { date: day[1] };
  const week = /^\/week\/(\d{4}-\d{2}-\d{2})$/.exec(path);
  if (week && parseISODate(week[1]!)) return { scope: 'week', date: week[1] };
  const month = /^\/month\/(\d{4}-\d{2})$/.exec(path);
  if (month && parseISODate(`${month[1]}-01`)) return { scope: 'month', date: `${month[1]}-01` };
  const dossier = /^\/dossier\/(tag|mention)\/([^/]+)$/.exec(path);
  if (dossier) return { scope: 'dossier', dossier: { kind: dossier[1] as 'tag' | 'mention', name: normalizeToken(decodeURIComponent(dossier[2]!)) } };
  return {};
}

/** Pannello opzioni di stampa: ambito (giorno, settimana, mese, intervallo, Dossier) e sezioni da includere. */
export function PrintDialog() {
  const preset = usePrintDialog();
  if (!preset) return null;
  return <Dialog preset={preset} />;
}

function Dialog({ preset }: { preset: PrintPreset }) {
  const hidden = hiddenTags(useTagPrefs());
  const navigate = useNavigate();
  const location = useLocation();
  const ctx = useMemo(() => ({ ...contextFromPath(location.pathname), ...preset }), [location.pathname, preset]);
  const base = ctx.date ?? todayISO();
  const isToday = base === todayISO();

  const [scope, setScope] = useState<PrintScope>(ctx.scope ?? (ctx.from ? 'custom' : 'day'));
  const [from, setFrom] = useState(ctx.from ?? weekRange(base)[0]);
  const [to, setTo] = useState(ctx.to ?? weekRange(base)[1]);
  const [opts, setOpts] = useState<PrintOptions>(loadOptions);
  const narrow = typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches;
  const mobile = typeof window !== 'undefined' && (window.matchMedia('(pointer: coarse)').matches || narrow);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && printStore.close();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, []);

  const range: [string, string] | null =
    scope === 'day' ? [base, base]
    : scope === 'week' ? weekRange(base)
    : scope === 'month' ? monthRange(base)
    : scope === 'custom' && parseISODate(from) && parseISODate(to) ? [from, to]
    : null;
  const count = range ? daysBetween(range[0], range[1]) : 0;
  const invalid = scope === 'custom' && (!range || count < 1);
  const tooMany = count > MAX_PRINT_DAYS;
  const canPrint = scope === 'dossier' ? !!ctx.dossier : !!range && !invalid && !tooMany;

  const scopes: Array<{ id: PrintScope; label: string; hint: string }> = [
    { id: 'day', label: isToday ? 'Oggi' : 'Questo giorno', hint: rangeLabel(base, base) },
    { id: 'week', label: 'Questa settimana', hint: rangeLabel(...weekRange(base)) },
    { id: 'month', label: 'Questo mese', hint: fmtMonthYear.format(parseISODate(base)!) },
    { id: 'custom', label: 'Intervallo personalizzato', hint: '' },
  ];
  if (ctx.dossier) {
    scopes.push({ id: 'dossier', label: 'Dossier corrente', hint: `${ctx.dossier.kind === 'tag' ? '#' : '@'}${ctx.dossier.name}` });
  }

  const set = (k: keyof PrintOptions) => (e: React.ChangeEvent<HTMLInputElement>) => setOpts((o) => ({ ...o, [k]: e.target.checked }));

  const go = () => {
    if (!canPrint) return;
    saveOptions(opts);
    printStore.close();
    if (scope === 'dossier' && ctx.dossier) {
      navigate(`/print/dossier/${ctx.dossier.kind}/${encodeURIComponent(ctx.dossier.name)}?auto=1`);
      return;
    }
    const q = new URLSearchParams({
      from: range![0],
      to: range![1],
      events: opts.events ? '1' : '0',
      tasks: opts.tasks ? '1' : '0',
      photos: opts.photos ? '1' : '0',
      cover: opts.cover && count > 1 ? '1' : '0',
      skipEmpty: opts.skipEmpty ? '1' : '0',
      auto: '1',
    });
    navigate(`/print?${q}`);
  };

  return (
    <div className={`fixed inset-0 z-[70] flex ${narrow ? 'items-end' : 'items-start justify-center pt-[12vh]'} bg-black/35 px-0 sm:px-4`} onMouseDown={(e) => e.target === e.currentTarget && printStore.close()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-title"
        className={`sheet w-full text-sm p-5 ${narrow ? 'rounded-b-none pb-[max(1.25rem,env(safe-area-inset-bottom))] max-h-[90dvh] overflow-y-auto' : 'max-w-md'}`}
      >
        <div className="flex items-center gap-2 mb-4">
          <Printer size={18} className="text-accent" aria-hidden />
          <h2 id="print-title" className="font-display text-lg text-ink">Stampa</h2>
          <button className="ml-auto btn-ghost !p-1 -mr-1" onClick={() => printStore.close()} aria-label="Chiudi"><X size={17} /></button>
        </div>

        <fieldset>
          <legend className="section-label mb-2">Cosa stampare</legend>
          <div className="space-y-1">
            {scopes.map((s) => (
              <label key={s.id} className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 cursor-pointer ${scope === s.id ? 'bg-accent/8' : 'hover:bg-ink/5'}`}>
                <input type="radio" name="print-scope" checked={scope === s.id} onChange={() => setScope(s.id)} className="accent-[var(--accent)]" />
                <span className="text-ink">{s.label}</span>
                {s.hint && <span className="ml-auto text-xs text-ink-soft">{s.hint}</span>}
              </label>
            ))}
          </div>
          {scope === 'custom' && (
            <div className="mt-2 ml-8 flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5">
                <span className="text-xs text-ink-soft">dal</span>
                <input type="date" className="field !py-1" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="Dal giorno" />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-xs text-ink-soft">al</span>
                <input type="date" className="field !py-1" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="Al giorno" />
              </label>
            </div>
          )}
        </fieldset>

        {scope !== 'dossier' && (
          <fieldset className="mt-4">
            <legend className="section-label mb-2">Includi</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
              <label className="flex items-center gap-2"><input type="checkbox" checked={opts.events} onChange={set('events')} className="accent-[var(--accent)]" />Calendario</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={opts.tasks} onChange={set('tasks')} className="accent-[var(--accent)]" />Attività</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={opts.photos} onChange={set('photos')} className="accent-[var(--accent)]" />Foto</label>
              <label className={`flex items-center gap-2 ${count > 1 ? '' : 'text-ink-soft'}`} title={count > 1 ? undefined : 'Solo per più di un giorno'}>
                <input type="checkbox" checked={opts.cover && count > 1} disabled={count <= 1} onChange={set('cover')} className="accent-[var(--accent)]" />Copertina
              </label>
            </div>
            <label className="mt-2.5 flex items-start gap-2">
              <input type="checkbox" checked={opts.skipEmpty} onChange={set('skipEmpty')} className="mt-0.5 accent-[var(--accent)]" />
              <span>
                Salta giorni vuoti
                <span className="block text-xs text-ink-soft">Anche quelli con solo righe da non stampare o sezioni escluse.</span>
              </span>
            </label>
          </fieldset>
        )}

        <p className="mt-4 text-xs text-ink-soft">
          {hidden.length > 0 ? (
            <>
              Le righe con {hidden.map((t, i) => (
                <span key={t}>{i > 0 && (i === hidden.length - 1 ? ' o ' : ', ')}<span className="tag-chip">#{t}</span></span>
              ))}, e le foto e gli schizzi segnati «non stampare», non vengono mai stampati.
            </>
          ) : (
            'Le foto e gli schizzi segnati «non stampare» non vengono mai stampati.'
          )}
        </p>

        {invalid && <p className="mt-3 text-xs text-danger" role="alert">Scegli un intervallo valido.</p>}
        {tooMany && <p className="mt-3 text-xs text-danger" role="alert">Al massimo {MAX_PRINT_DAYS} giorni per volta ({count} selezionati).</p>}
        {!tooMany && mobile && count > MOBILE_WARN_DAYS && (
          <p className="mt-3 flex gap-2 text-xs text-ink-soft" role="note">
            <AlertTriangle size={15} className="shrink-0 text-gold" aria-hidden />
            {count} giorni: da telefono o tablet la stampa può essere lenta. Per gli export annuali meglio il computer.
          </p>
        )}

        <div className="mt-5 flex items-center gap-2">
          {scope !== 'dossier' && range && !tooMany && <span className="text-xs text-ink-soft">{count} {count === 1 ? 'giorno' : 'giorni'}</span>}
          <button className="ml-auto btn-ghost text-sm" onClick={() => printStore.close()}>Annulla</button>
          <button className="btn-primary text-sm flex items-center gap-1.5" onClick={go} disabled={!canPrint}>
            <Printer size={15} /> Anteprima e stampa
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Cmd/Ctrl+P apre il pannello (sulla pagina di anteprima resta la stampa del browser).
 */
export function usePrintShortcut() {
  const location = useLocation();
  useEffect(() => {
    if (location.pathname.startsWith('/print')) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (printStore.get()) printStore.close();
        else printStore.open();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [location.pathname]);
}
