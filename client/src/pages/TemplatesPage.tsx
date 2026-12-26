import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ChevronRight, LayoutTemplate, Plus, Trash2 } from 'lucide-react';
import type { Editor, JSONContent } from '@tiptap/react';
import { PageShell } from '../components/PageShell';
import { AgendaEditor } from '../editor/AgendaEditor';
import { EditorToolbar } from '../editor/EditorToolbar';
import { api, ApiError } from '../lib/api';
import { useCachedApi } from '../lib/cache';
import { PLACEHOLDERS, TEMPLATE_PRESETS, WEEKDAYS, isEmptyDoc, weekdaysLabel, type PageTemplate } from '../lib/templates';

type TemplateList = { templates: PageTemplate[] };

const errText = (e: unknown) => (e instanceof ApiError ? e.message : navigator.onLine ? 'Operazione non riuscita' : 'Sei offline: riprova appena torna la rete');

/** Prima riga con del testo: anteprima nell'elenco. */
function firstLine(doc: JSONContent): string {
  let found = '';
  const walk = (n: JSONContent) => {
    if (found) return;
    if (typeof n.text === 'string' && n.text.trim()) found = n.text.trim();
    n.content?.forEach(walk);
  };
  walk(doc);
  return found;
}

export function TemplatesPage() {
  const { id } = useParams();
  return id ? <TemplateEditor key={id} id={id} /> : <TemplateList />;
}

function TemplateList() {
  const navigate = useNavigate();
  const { data, error: loadError } = useCachedApi<TemplateList>('/api/templates');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const templates = data?.templates ?? null;
  const missingPresets = TEMPLATE_PRESETS.filter((p) => !templates?.some((t) => t.name.toLowerCase() === p.name.toLowerCase()));

  const addPreset = async (preset: (typeof TEMPLATE_PRESETS)[number]) => {
    setBusy(preset.name);
    setError(null);
    try {
      const { template } = await api<{ template: PageTemplate }>('/api/templates', {
        body: { name: preset.name, contentJson: preset.contentJson, weekdays: preset.weekdays },
      });
      navigate(`/templates/${template.id}`);
    } catch (e) {
      setError(errText(e));
      setBusy(null);
    }
  };

  return (
    <PageShell title="Modelli di pagina" back="/settings">
      <div className="space-y-5">
        <section className="sheet p-6 text-sm space-y-2">
          <p>
            Un modello è una struttura di partenza per gli appunti: un diario serale, il piano della settimana, la traccia di una riunione.
            Si inserisce dalla pagina del giorno con l'icona <LayoutTemplate size={14} className="inline -mt-0.5 text-accent" aria-label="Modelli" />{' '}
            accanto ad <em>Appunti</em>.
          </p>
          <p className="text-ink-soft">
            Se scegli dei giorni della settimana, la pagina vuota di quei giorni te lo propone con un tocco. Non viene mai inserito da solo.
          </p>
        </section>

        <section className="sheet p-6">
          <div className="flex items-center gap-2 mb-3">
            <h2 className="font-display text-lg text-accent flex-1">I tuoi modelli</h2>
            <Link to="/templates/new" className="btn-primary inline-flex items-center gap-1.5 text-sm"><Plus size={16} aria-hidden /> Nuovo</Link>
          </div>
          {loadError && !templates ? (
            <p className="text-danger text-sm">{loadError}</p>
          ) : !templates ? (
            <div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" />
          ) : templates.length === 0 ? (
            <p className="text-sm text-ink-soft">Ancora nessun modello: creane uno o parti da un esempio qui sotto.</p>
          ) : (
            <ul className="divide-y divide-rule -mx-2">
              {templates.map((t) => (
                <li key={t.id}>
                  <Link to={`/templates/${t.id}`} className="flex items-center gap-3 px-2 py-3 rounded-lg hover:bg-accent/5">
                    <span className="flex-1 min-w-0">
                      <span className="block font-medium">{t.name}</span>
                      <span className="block text-xs text-ink-soft truncate">
                        {t.weekdays.length ? `Proposto ${weekdaysLabel(t.weekdays)}` : 'Solo su richiesta'}
                        {firstLine(t.contentJson) && ` · ${firstLine(t.contentJson)}`}
                      </span>
                    </span>
                    <ChevronRight size={16} className="text-ink-soft" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {templates && missingPresets.length > 0 && (
          <section className="sheet p-6">
            <h2 className="font-display text-lg text-accent mb-1">Esempi pronti</h2>
            <p className="text-sm text-ink-soft mb-3">Aggiungine uno e personalizzalo come vuoi.</p>
            <ul className="space-y-2">
              {missingPresets.map((p) => (
                <li key={p.name} className="flex items-center gap-3 rounded-lg border border-rule px-3 py-2.5">
                  <span className="flex-1 min-w-0 text-sm">
                    <span className="block font-medium">{p.name}</span>
                    <span className="block text-xs text-ink-soft">{p.description}</span>
                  </span>
                  <button className="btn-ghost text-sm text-accent font-semibold" disabled={busy !== null} onClick={() => void addPreset(p)}>
                    {busy === p.name ? 'Aggiungo…' : 'Aggiungi'}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {error && <p className="text-danger text-sm" role="alert">{error}</p>}
      </div>
    </PageShell>
  );
}

const BLANK: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

function TemplateEditor({ id }: { id: string }) {
  const navigate = useNavigate();
  const isNew = id === 'new';
  const { data, error: loadError, setData } = useCachedApi<TemplateList>('/api/templates');
  const existing = data?.templates.find((t) => t.id === id) ?? null;
  const [name, setName] = useState('');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [initial, setInitial] = useState<JSONContent | null>(isNew ? BLANK : null);
  const doc = useRef<JSONContent>(BLANK);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Il modello arriva dalla copia locale o dal server: si carica nell'editor una volta sola.
  useEffect(() => {
    if (isNew || initial || !existing) return;
    setName(existing.name);
    setWeekdays(existing.weekdays);
    doc.current = existing.contentJson;
    setInitial(existing.contentJson);
  }, [existing, initial, isNew]);

  // Modifiche non salvate: avviso prima di chiudere la scheda.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const touch = () => {
    setDirty(true);
    setSaved(false);
  };

  const toggleDay = (n: number) => {
    setWeekdays((d) => (d.includes(n) ? d.filter((x) => x !== n) : [...d, n].sort((a, b) => a - b)));
    touch();
  };

  const insertPlaceholder = (key: string) => {
    if (!editor || editor.isDestroyed) return;
    editor.chain().focus().insertContent(key).run();
  };

  const save = async () => {
    if (!name.trim()) {
      setError('Dai un nome al modello');
      return;
    }
    if (isEmptyDoc(doc.current)) {
      setError('Il modello è vuoto: scrivi la struttura che vuoi ritrovare negli appunti');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = { name: name.trim(), contentJson: doc.current, weekdays };
      const { template } = isNew
        ? await api<{ template: PageTemplate }>('/api/templates', { body })
        : await api<{ template: PageTemplate }>(`/api/templates/${id}`, { method: 'PATCH', body });
      setData((d) => ({ templates: [...(d?.templates ?? []).filter((t) => t.id !== template.id), template] }));
      setDirty(false);
      setSaved(true);
      if (isNew) navigate(`/templates/${template.id}`, { replace: true });
    } catch (e) {
      setError(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing || !window.confirm(`Eliminare il modello «${existing.name}»?\n\nLe pagine dove l'hai già usato non cambiano.`)) return;
    try {
      await api(`/api/templates/${id}`, { method: 'DELETE' });
      setData((d) => ({ templates: (d?.templates ?? []).filter((t) => t.id !== id) }));
      setDirty(false);
      navigate('/templates', { replace: true });
    } catch (e) {
      setError(errText(e));
    }
  };

  if (!isNew && data && !existing) {
    return (
      <PageShell title="Modello" back="/templates">
        <p className="sheet p-6 text-sm">Modello non trovato. <Link to="/templates" className="text-accent underline">Torna ai modelli</Link></p>
      </PageShell>
    );
  }

  return (
    <PageShell
      title={isNew ? 'Nuovo modello' : 'Modifica modello'}
      back="/templates"
      actions={
        !isNew && existing ? (
          <button className="btn-ghost text-danger" onClick={() => void remove()} aria-label="Elimina modello" title="Elimina modello"><Trash2 size={18} /></button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <section className="sheet p-6 space-y-4 text-sm">
          <label className="block">
            <span className="section-label">Nome</span>
            <input
              className="mt-1.5 w-full rounded-lg border border-rule bg-paper px-3 py-2 text-base"
              value={name}
              maxLength={60}
              placeholder="Es. Diario serale"
              onChange={(e) => {
                setName(e.target.value);
                touch();
              }}
            />
          </label>
          <fieldset>
            <legend className="section-label">Proponilo sulla pagina vuota di</legend>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {WEEKDAYS.map((d) => (
                <button
                  key={d.n}
                  type="button"
                  aria-pressed={weekdays.includes(d.n)}
                  onClick={() => toggleDay(d.n)}
                  className={`px-3 py-1.5 rounded-full border text-xs font-medium ${weekdays.includes(d.n) ? 'bg-accent text-[var(--accent-ink)] border-accent' : 'border-rule text-ink-soft hover:text-ink'}`}
                >
                  {d.short}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-ink-soft">{weekdays.length ? `Proposto ${weekdaysLabel(weekdays)}.` : 'Nessun giorno: lo inserisci tu quando serve.'}</p>
          </fieldset>
        </section>

        <section className="sheet flex flex-col">
          <div className="flex items-center justify-between gap-2 px-6 pt-4 pb-2 flex-wrap">
            <h2 className="font-display text-lg text-accent">Contenuto</h2>
            {editor && <EditorToolbar editor={editor} variant="inline" simple />}
          </div>
          <div className="paper px-6 pt-1 min-h-64 rounded-b-[14px]" onClick={(e) => e.target === e.currentTarget && editor?.commands.focus('end')}>
            {loadError && !initial ? (
              <p className="text-danger py-6">{loadError}</p>
            ) : initial ? (
              <AgendaEditor
                content={initial}
                onReady={setEditor}
                onChange={(json) => {
                  doc.current = json;
                  touch();
                }}
              />
            ) : (
              <div className="h-4 w-1/2 my-4 rounded bg-rule/70 animate-pulse" />
            )}
          </div>
        </section>

        <section className="text-xs text-ink-soft px-1">
          <p className="mb-1.5">Segnaposto, sostituiti con il giorno della pagina quando inserisci il modello:</p>
          <div className="flex flex-wrap gap-1.5">
            {PLACEHOLDERS.map((p) => (
              <button key={p.key} type="button" className="rounded-md border border-rule px-2 py-1 hover:text-ink" onClick={() => insertPlaceholder(p.key)} title={`Inserisci ${p.key}`}>
                <code className="text-accent">{p.key}</code> <span>{p.hint}</span>
              </button>
            ))}
          </div>
          <p className="mt-2">Righe con #tag, @persone e #todo funzionano come negli appunti, una volta inserite in una pagina.</p>
        </section>

        <div className="flex items-center gap-3 sticky bottom-0 py-3 bg-gradient-to-t from-[var(--frame)] via-[var(--frame)] to-transparent">
          {error ? (
            <p className="text-danger text-sm flex-1" role="alert">{error}</p>
          ) : (
            <p className="text-sm text-ink-soft flex-1">{saved ? 'Salvato.' : dirty ? 'Modifiche da salvare.' : ''}</p>
          )}
          <button className="btn-primary" onClick={() => void save()} disabled={saving || (!dirty && !isNew)}>
            {saving ? 'Salvataggio…' : isNew ? 'Crea modello' : 'Salva'}
          </button>
        </div>
      </div>
    </PageShell>
  );
}
