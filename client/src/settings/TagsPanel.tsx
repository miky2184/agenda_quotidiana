import { useState } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import { DEFAULT_TAGS, normalizeTagName, TAG_NAME_RE } from '../lib/tagPrefs';
import { useSettings, type TagSettings } from './SettingsContext';

interface Row {
  field: keyof TagSettings;
  defaults: string[];
  title: string;
  hint: string;
  min: number;
}

const ROWS: Row[] = [
  {
    field: 'todoTags',
    defaults: DEFAULT_TAGS.todo,
    title: 'Attività',
    hint: 'Una riga con uno di questi tag diventa un’attività di “Da fare”. Cambiandoli ricalcolo le attività di tutti i giorni: quelle già completate restano.',
    min: 1,
  },
  {
    field: 'noprintTags',
    defaults: DEFAULT_TAGS.noprint,
    title: 'Non stampare',
    hint: 'Le righe con questi tag restano a schermo ma non vengono stampate.',
    min: 0,
  },
  {
    field: 'privateTags',
    defaults: DEFAULT_TAGS.private,
    title: 'Privati',
    hint: 'Le righe con questi tag non vengono stampate e non vengono mai lette dall’AI.',
    min: 0,
  },
];

/** Impostazioni → Tag: liste personalizzabili (es. #dafare insieme a #todo). Maiuscole indifferenti. */
export function TagsPanel() {
  const { settings } = useSettings();
  if (!settings) return null;
  return (
    <section className="sheet p-6 space-y-5">
      <div>
        <h2 className="font-display text-lg text-accent">Tag</h2>
        <p className="mt-1 text-sm text-ink-soft">Scegli le parole che usi tu. Puoi metterne più di una, le maiuscole non contano.</p>
      </div>
      {ROWS.map((row) => (
        <TagRow key={row.field} row={row} value={settings[row.field] ?? row.defaults} />
      ))}
    </section>
  );
}

function TagRow({ row, value }: { row: Row; value: string[] }) {
  const { saveTags } = useSettings();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const save = async (next: string[]) => {
    setBusy(true);
    setError(null);
    try {
      await saveTags({ [row.field]: next });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1800);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Serve la connessione per salvare i tag');
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    const names = draft.split(/[\s,]+/).map(normalizeTagName).filter(Boolean);
    if (!names.length) return;
    const bad = names.find((n) => !TAG_NAME_RE.test(n));
    if (bad) return setError(`“${bad}” non va bene: usa lettere, numeri, _ o -`);
    const next = [...new Set([...value, ...names])];
    if (next.length > 10) return setError('Al massimo 10 tag per lista');
    setDraft('');
    if (next.length !== value.length) void save(next);
  };

  const isDefault = value.join('|') === row.defaults.join('|');

  return (
    <div>
      <div className="flex items-center gap-2">
        <h3 className="font-semibold text-sm">{row.title}</h3>
        {saved && <Check size={14} className="text-emerald-600" aria-label="Salvato" />}
        {!isDefault && (
          <button className="ml-auto btn-ghost !py-1 !px-2 text-xs flex items-center gap-1" onClick={() => void save(row.defaults)} disabled={busy}>
            <RotateCcw size={12} /> Predefiniti
          </button>
        )}
      </div>
      <p className="mt-0.5 text-xs text-ink-soft">{row.hint}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-rule px-2 py-1.5 focus-within:border-accent">
        {value.map((t) => (
          <span key={t} className="tag-chip inline-flex items-center gap-0.5 !pr-1">
            #{t}
            <button
              className="rounded-full p-0.5 hover:bg-accent/15 disabled:opacity-30"
              onClick={() => void save(value.filter((x) => x !== t))}
              disabled={busy || value.length <= row.min}
              aria-label={`Togli #${t}`}
              title={value.length <= row.min ? 'Serve almeno un tag' : `Togli #${t}`}
            >
              <X size={11} />
            </button>
          </span>
        ))}
        {!value.length && <span className="text-xs italic text-ink-soft">nessun tag</span>}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
              e.preventDefault();
              add();
            } else if (e.key === 'Backspace' && !draft && value.length > row.min) {
              void save(value.slice(0, -1));
            }
          }}
          onBlur={add}
          placeholder={value.length ? 'aggiungi…' : 'es. dafare'}
          aria-label={`Aggiungi un tag a ${row.title}`}
          className="flex-1 min-w-[7rem] bg-transparent outline-none text-sm py-1"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={busy}
        />
      </div>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}
