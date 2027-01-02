import { useEffect, useRef, useState } from 'react';
import { CalendarPlus, MapPin, Trash2, Users, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import { alertOptions, draftOf, EVENT_COLORS, eventsApi, moveStart, newDraft, RECURRENCES, type AppEvent, type EventDraft } from '../lib/events';
import { listsApi, type ListMember } from '../lib/lists';
import { useOnline } from '../lib/syncStatus';
import { hasInline } from '../lib/inlineFormat';
import { FormatBar, FormattedText, formatKeyDown } from './InlineFormat';

const fmtDay = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const dayLabel = (iso: string) => fmtDay.format(new Date(`${iso}T12:00:00`));

/**
 * Crea o modifica un evento dell'app. Chi l'ha ricevuto in condivisione lo vede in sola lettura e
 * può toglierlo dalla sua agenda. `eventId` null = nuovo evento nel giorno `date`.
 */
export function EventEditor({ date, eventId, me, onClose, onSaved }: { date: string; eventId: string | null; me: string; onClose: () => void; onSaved: () => void }) {
  const online = useOnline();
  const [event, setEvent] = useState<AppEvent | null>(null);
  const [draft, setDraft] = useState<EventDraft | null>(eventId ? null : newDraft(date));
  const [family, setFamily] = useState<ListMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const notesRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    listsApi.family().then((r) => setFamily(r.users.filter((u) => u.id !== me))).catch(() => {});
  }, [me]);
  useEffect(() => {
    if (!eventId) return;
    eventsApi
      .get(eventId)
      .then(({ event }) => {
        setEvent(event);
        setDraft(draftOf(event));
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Serve la connessione per aprire l’evento.'));
  }, [eventId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const readOnly = !!event && !event.isOwner;
  const set = (patch: Partial<EventDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Serve la connessione per salvare.');
    } finally {
      setBusy(false);
    }
  };
  const save = () => draft && run(() => (eventId ? eventsApi.update(eventId, draft) : eventsApi.create(draft)));

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/35 sm:px-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="event-title" className="sheet w-full sm:max-w-lg max-h-[92dvh] rounded-b-none sm:rounded-b-[14px] flex flex-col text-sm overflow-hidden">
        <div className="flex items-center gap-2 px-5 pt-4 pb-3 border-b border-rule">
          <CalendarPlus size={18} className="text-accent" aria-hidden />
          <h2 id="event-title" className="font-display text-lg text-accent flex-1">
            {readOnly ? 'Evento condiviso' : eventId ? 'Modifica evento' : 'Nuovo evento'}
          </h2>
          <button className="btn-ghost !p-1.5" onClick={onClose} aria-label="Chiudi"><X size={18} /></button>
        </div>

        {!draft ? (
          <div className="p-5">{error ? <p className="text-danger">{error}</p> : <div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" />}</div>
        ) : readOnly ? (
          <ReadOnly event={event!} onLeave={() => run(() => eventsApi.leave(event!.id))} busy={busy || !online} error={error} />
        ) : (
          <form
            className="flex-1 overflow-y-auto px-5 py-4 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <input
              className="field w-full text-base"
              placeholder="Titolo (es. Dentista)"
              value={draft.title}
              onChange={(e) => set({ title: e.target.value })}
              maxLength={200}
              autoFocus={!eventId}
              aria-label="Titolo"
              required
            />

            <label className="flex items-center gap-2.5">
              <input type="checkbox" className="task-check" checked={draft.allDay} onChange={(e) => set({ allDay: e.target.checked, alertMinutes: draft.alertMinutes === null ? null : e.target.checked ? 0 : 15 })} />
              Tutto il giorno
            </label>

            <div className="grid grid-cols-[3.2rem_1fr_auto] items-center gap-x-2 gap-y-2">
              <span className="text-ink-soft">Inizio</span>
              <input type="date" className="field !py-1.5" value={draft.startDate} required onChange={(e) => e.target.value && setDraft(moveStart(draft, e.target.value, draft.startTime))} aria-label="Data di inizio" />
              {!draft.allDay ? (
                <input type="time" className="field !py-1.5 !w-auto" value={draft.startTime} required onChange={(e) => e.target.value && setDraft(moveStart(draft, draft.startDate, e.target.value))} aria-label="Ora di inizio" />
              ) : <span />}
              <span className="text-ink-soft">Fine</span>
              <input type="date" className="field !py-1.5" value={draft.endDate} min={draft.startDate} required onChange={(e) => set({ endDate: e.target.value })} aria-label="Data di fine" />
              {!draft.allDay ? (
                <input type="time" className="field !py-1.5 !w-auto" value={draft.endTime} onChange={(e) => set({ endTime: e.target.value })} aria-label="Ora di fine" />
              ) : <span />}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select className="field !w-auto !py-1.5" value={draft.recurrence} onChange={(e) => set({ recurrence: e.target.value as EventDraft['recurrence'] })} aria-label="Ripetizione">
                {RECURRENCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              {draft.recurrence !== 'none' && (
                <label className="flex items-center gap-1.5 text-ink-soft">
                  fino al
                  <input type="date" className="field !py-1.5 !w-auto" value={draft.until} min={draft.startDate} onChange={(e) => set({ until: e.target.value })} aria-label="Ripeti fino al" />
                  {draft.until && <button type="button" className="text-xs underline" onClick={() => set({ until: '' })}>sempre</button>}
                </label>
              )}
            </div>

            <select
              className="field w-full !py-1.5"
              value={draft.alertMinutes === null ? '' : String(draft.alertMinutes)}
              onChange={(e) => set({ alertMinutes: e.target.value === '' ? null : Number(e.target.value) })}
              aria-label="Avviso"
            >
              {alertOptions(draft.allDay).map(([v, l]) => <option key={l} value={v === null ? '' : String(v)}>{l}</option>)}
            </select>

            <div className="flex items-center gap-2">
              <MapPin size={15} className="text-ink-soft shrink-0" aria-hidden />
              <input className="field w-full !py-1.5" placeholder="Luogo" value={draft.location} maxLength={200} onChange={(e) => set({ location: e.target.value })} aria-label="Luogo" />
            </div>
            <div>
              <textarea
                ref={notesRef}
                className="field w-full min-h-[4.5rem]"
                placeholder="Note"
                value={draft.notes}
                maxLength={2000}
                onChange={(e) => set({ notes: e.target.value })}
                onKeyDown={(e) => formatKeyDown(e, (notes) => set({ notes }))}
                aria-label="Note"
              />
              <div className="flex items-start gap-2 -mt-0.5">
                <FormatBar target={notesRef} setValue={(notes) => set({ notes })} className="-ml-1 shrink-0" />
                {hasInline(draft.notes) && (
                  <p className="flex-1 min-w-0 pt-1 text-xs text-ink-soft whitespace-pre-wrap break-words line-clamp-3" aria-label="Anteprima delle note">
                    <FormattedText text={draft.notes} />
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2" role="radiogroup" aria-label="Colore">
              {EVENT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={draft.color === c}
                  aria-label={`Colore ${c}`}
                  className={`size-6 rounded-full ${draft.color === c ? 'ring-2 ring-offset-2 ring-offset-paper ring-ink-soft' : ''}`}
                  style={{ background: c }}
                  onClick={() => set({ color: c })}
                />
              ))}
            </div>

            {family.length > 0 && (
              <fieldset>
                <legend className="flex items-center gap-1.5 font-semibold mb-1.5"><Users size={15} /> Condividi con</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {family.map((u) => (
                    <label key={u.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="task-check"
                        checked={draft.memberIds.includes(u.id)}
                        onChange={(e) => set({ memberIds: e.target.checked ? [...draft.memberIds, u.id] : draft.memberIds.filter((x) => x !== u.id) })}
                      />
                      {u.displayName}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-ink-soft">Lo vedono nella loro agenda e ricevono l’avviso; solo tu puoi modificarlo.</p>
              </fieldset>
            )}

            {error && <p className="text-danger" role="alert">{error}</p>}
            {!online && <p className="text-ink-soft">Serve la connessione per salvare.</p>}

            <div className="flex items-center gap-2 pt-1">
              {eventId &&
                (confirmDelete ? (
                  <>
                    <button type="button" className="btn-ghost text-danger" disabled={busy} onClick={() => void run(() => eventsApi.remove(eventId))}>
                      {draft.recurrence !== 'none' ? 'Elimina tutte le ripetizioni' : 'Elimina'}
                    </button>
                    <button type="button" className="btn-ghost" onClick={() => setConfirmDelete(false)}>No</button>
                  </>
                ) : (
                  <button type="button" className="btn-ghost text-danger flex items-center gap-1.5" onClick={() => setConfirmDelete(true)}>
                    <Trash2 size={15} /> Elimina
                  </button>
                ))}
              <button className="btn-primary ml-auto" disabled={busy || !online || !draft.title.trim()}>Salva</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function ReadOnly({ event, onLeave, busy, error }: { event: AppEvent; onLeave: () => void; busy: boolean; error: string | null }) {
  const when = event.allDay
    ? event.endDate !== event.startDate
      ? `dal ${dayLabel(event.startDate)} al ${dayLabel(event.endDate)}`
      : `${dayLabel(event.startDate)}, tutto il giorno`
    : `${dayLabel(event.startDate)}, ${event.startTime}–${event.endDate !== event.startDate ? `${dayLabel(event.endDate)} ` : ''}${event.endTime}`;
  return (
    <div className="px-5 py-4 space-y-3">
      <p className="font-display text-xl text-ink flex items-center gap-2">
        <span className="size-3 rounded-full shrink-0" style={{ background: event.color }} aria-hidden />
        {event.title}
      </p>
      <p className="text-ink first-letter:uppercase">{when}</p>
      {event.recurrence !== 'none' && (
        <p className="text-ink-soft">{RECURRENCES.find(([v]) => v === event.recurrence)?.[1]}{event.until ? ` fino al ${dayLabel(event.until)}` : ''}</p>
      )}
      {event.location && <p className="flex items-center gap-1.5"><MapPin size={14} className="text-ink-soft" /> {event.location}</p>}
      {event.notes && <p className="whitespace-pre-wrap text-ink-soft"><FormattedText text={event.notes} /></p>}
      <p className="text-xs text-ink-soft">Condiviso da {event.ownerName}: solo chi l’ha creato può modificarlo.</p>
      {error && <p className="text-danger" role="alert">{error}</p>}
      <button className="btn-ghost text-danger" disabled={busy} onClick={onLeave}>Togli dalla mia agenda</button>
    </div>
  );
}
