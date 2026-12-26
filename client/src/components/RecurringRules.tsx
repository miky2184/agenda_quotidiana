import { useState } from 'react';
import { Pencil, Plus, Repeat, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useCachedApi } from '../lib/cache';
import { useLiveEvents } from '../lib/live';
import { todayISO } from '../lib/dates';
import { WEEKDAYS } from '../lib/templates';
import { isoWeekday, ruleLabel, type RecurringRule } from '../lib/due';
import { shortDate } from './DayTasks';

type Draft = Omit<RecurringRule, 'id' | 'skipDates'>;

const newDraft = (): Draft => {
  const today = todayISO();
  return { title: '', frequency: 'weekly', weekdays: [isoWeekday(today)], monthDay: Number(today.slice(8)), startDate: today, endDate: null };
};

const inputCls = 'mt-1 w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm';

/** Tab "Ricorrenti" di Da fare: le regole che creano un'attività nei giorni stabiliti. */
export function RecurringRules() {
  const { data, setData, error: loadError, refresh } = useCachedApi<{ rules: RecurringRule[] }>('/api/recurring');
  useLiveEvents((ev) => ev.type === 'tasks' || ev.type === 'resync', () => void refresh().catch(() => {}), 1500);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rules = data?.rules ?? null;

  async function save() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      const { title, frequency, weekdays, monthDay, startDate, endDate } = editing.draft;
      const body = { title: title.trim(), frequency, weekdays, monthDay, startDate, endDate };
      if (editing.id) {
        const { rule } = await api<{ rule: RecurringRule }>(`/api/recurring/${editing.id}`, { method: 'PATCH', body });
        setData((d) => ({ rules: (d?.rules ?? []).map((r) => (r.id === rule.id ? rule : r)) }));
      } else {
        const { rule } = await api<{ rule: RecurringRule }>('/api/recurring', { body });
        setData((d) => ({ rules: [...(d?.rules ?? []), rule].sort((a, b) => a.title.localeCompare(b.title, 'it')) }));
      }
      setEditing(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Salvataggio non riuscito');
    } finally {
      setBusy(false);
    }
  }

  async function remove(rule: RecurringRule) {
    if (!window.confirm(`Non ripetere più «${rule.title}»? Le attività già spuntate restano nei loro giorni.`)) return;
    setError(null);
    try {
      await api(`/api/recurring/${rule.id}`, { method: 'DELETE' });
      setData((d) => ({ rules: (d?.rules ?? []).filter((r) => r.id !== rule.id) }));
      if (editing?.id === rule.id) setEditing(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Operazione non riuscita');
    }
  }

  if (loadError && !rules) return <p className="text-danger text-sm">{loadError}</p>;
  if (!rules) return <div className="sheet p-6"><div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" /></div>;

  const today = todayISO();
  return (
    <div className="space-y-3">
      <section className="sheet px-5 py-4">
        <div className="flex items-center gap-2 mb-1">
          <h2 className="font-display text-lg text-ink flex-1">Attività ricorrenti</h2>
          {!editing && (
            <button className="btn-primary inline-flex items-center gap-1.5 text-sm" onClick={() => setEditing({ id: null, draft: newDraft() })}>
              <Plus size={16} aria-hidden /> Nuova
            </button>
          )}
        </div>
        <p className="text-xs text-ink-soft mb-3">
          Compaiono da sole tra le attività dei giorni stabiliti. Se un giorno non la spunti, resta lì e non finisce tra quelle da importare.
        </p>
        {rules.length === 0 && !editing ? (
          <p className="text-sm text-ink-soft py-2">
            Nessuna attività ricorrente. Creane una qui o con <Repeat size={13} className="inline -mt-0.5" aria-label="Ripeti" /> mentre aggiungi un’attività nella pagina del giorno.
          </p>
        ) : (
          <ul className="divide-y divide-rule">
            {rules.map((r) => {
              const ended = r.endDate !== null && r.endDate < today;
              return (
                <li key={r.id} className="py-3 flex items-start gap-3">
                  <Repeat size={15} className={`mt-0.5 shrink-0 ${ended ? 'text-ink-soft' : 'text-accent'}`} aria-hidden />
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm break-words ${ended ? 'text-ink-soft' : 'text-ink'}`}>{r.title}</p>
                    <p className="text-xs text-ink-soft">
                      {ruleLabel(r)}
                      {r.startDate > today && ` · dal ${shortDate(r.startDate)}`}
                      {r.endDate && (ended ? ` · terminata il ${shortDate(r.endDate)}` : ` · fino al ${shortDate(r.endDate)}`)}
                    </p>
                  </div>
                  <button className="btn-ghost !p-1.5" aria-label={`Modifica ${r.title}`} title="Modifica" onClick={() => setEditing({ id: r.id, draft: { ...r } })}>
                    <Pencil size={15} />
                  </button>
                  <button className="btn-ghost !p-1.5 text-danger" aria-label={`Elimina ${r.title}`} title="Elimina" onClick={() => void remove(r)}>
                    <Trash2 size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {editing && (
        <RuleForm
          isNew={!editing.id}
          draft={editing.draft}
          busy={busy}
          onChange={(draft) => setEditing({ ...editing, draft })}
          onCancel={() => {
            setEditing(null);
            setError(null);
          }}
          onSave={() => void save()}
        />
      )}
      {error && <p className="text-danger text-sm" role="alert">{error}</p>}
    </div>
  );
}

function RuleForm({ isNew, draft, busy, onChange, onCancel, onSave }: {
  isNew: boolean;
  draft: Draft;
  busy: boolean;
  onChange: (d: Draft) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const toggleDay = (n: number) =>
    set({ weekdays: draft.weekdays.includes(n) ? draft.weekdays.filter((d) => d !== n) : [...draft.weekdays, n].sort((a, b) => a - b) });
  const valid = draft.title.trim() && (draft.frequency !== 'weekly' || draft.weekdays.length > 0);

  return (
    <form
      className="sheet p-5 space-y-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !busy) onSave();
      }}
    >
      <h3 className="font-display text-lg text-accent">{isNew ? 'Nuova attività ricorrente' : 'Modifica attività ricorrente'}</h3>
      <label className="block">
        <span className="section-label">Attività</span>
        <input className={inputCls} autoFocus value={draft.title} maxLength={500} placeholder="Es. Portare fuori la plastica" onChange={(e) => set({ title: e.target.value })} />
      </label>
      <fieldset>
        <legend className="section-label">Si ripete</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {([
            ['daily', 'Ogni giorno'],
            ['weekly', 'Ogni settimana'],
            ['monthly', 'Ogni mese'],
          ] as const).map(([f, label]) => (
            <button
              key={f}
              type="button"
              aria-pressed={draft.frequency === f}
              onClick={() => set({ frequency: f })}
              className={`px-3 py-1.5 rounded-full border text-xs font-medium ${draft.frequency === f ? 'bg-accent text-[var(--accent-ink)] border-accent' : 'border-rule text-ink-soft hover:text-ink'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {draft.frequency === 'weekly' && (
          <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Giorni della settimana">
            {WEEKDAYS.map((d) => (
              <button
                key={d.n}
                type="button"
                aria-pressed={draft.weekdays.includes(d.n)}
                onClick={() => toggleDay(d.n)}
                className={`px-3 py-1.5 rounded-full border text-xs font-medium ${draft.weekdays.includes(d.n) ? 'bg-accent text-[var(--accent-ink)] border-accent' : 'border-rule text-ink-soft hover:text-ink'}`}
              >
                {d.short}
              </button>
            ))}
          </div>
        )}
        {draft.frequency === 'monthly' && (
          <label className="mt-2.5 flex items-center gap-2 text-ink-soft">
            il giorno
            <input
              type="number"
              min={1}
              max={31}
              className="w-16 rounded-lg border border-rule bg-paper px-2 py-1 text-sm text-ink"
              value={draft.monthDay ?? 1}
              onChange={(e) => set({ monthDay: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })}
            />
            del mese
          </label>
        )}
        <p className="mt-1.5 text-xs text-ink-soft">
          {draft.frequency === 'weekly' && !draft.weekdays.length
            ? 'Scegli almeno un giorno.'
            : `Si ripete ${ruleLabel(draft)}${draft.frequency === 'monthly' && (draft.monthDay ?? 1) > 28 ? ' (nei mesi più corti, l’ultimo giorno)' : ''}.`}
        </p>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="section-label">Dal</span>
          <input type="date" className={inputCls} value={draft.startDate} required onChange={(e) => e.target.value && set({ startDate: e.target.value })} />
        </label>
        <label className="block">
          <span className="section-label">Fino al (facoltativo)</span>
          <input type="date" className={inputCls} value={draft.endDate ?? ''} min={draft.startDate} onChange={(e) => set({ endDate: e.target.value || null })} />
        </label>
      </div>
      {!isNew && <p className="text-xs text-ink-soft">Le modifiche valgono da oggi in poi: i giorni passati restano come sono.</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>Annulla</button>
        <button type="submit" className="btn-primary" disabled={!valid || busy}>{busy ? 'Salvo…' : 'Salva'}</button>
      </div>
    </form>
  );
}
