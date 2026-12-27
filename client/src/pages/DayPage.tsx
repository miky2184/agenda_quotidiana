import { useCallback, useEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { EventEditor } from '../components/EventEditor';
import type { Editor, JSONContent } from '@tiptap/react';
import { AppHeader } from '../components/AppHeader';
import { DayTasks } from '../components/DayTasks';
import { EventList, WeatherBadge } from '../components/DayContext';
import { todoBadgeKey } from '../editor/extensions/TodoBadge';
import { noPrintMarkerKey } from '../editor/extensions/NoPrintMarker';
import { useTagPrefs } from '../lib/tagPrefs';
import { reminderBadgeKey } from '../editor/extensions/ReminderBadge';
import { ReminderPanel } from '../components/ReminderPanel';
import { reminderLabel, remindersApi, type Reminder, type ReminderTarget } from '../lib/reminders';
import { Backlinks, ChipPill, OnThisDay } from '../components/DayMemory';
import { PlacePicker, PlacePill } from '../components/PlacePicker';
import type { PlaceAttrs } from '../lib/places';
import { AgendaEditor } from '../editor/AgendaEditor';
import { EditorToolbar, KeyboardToolbar } from '../editor/EditorToolbar';
import { PhotoGallery, type GalleryControl } from '../components/PhotoGallery';
import { DocumentList, type DocumentsControl } from '../components/DocumentList';
import { VoiceRecorder } from '../components/VoiceRecorder';
import { SketchEditor, type SketchMeta } from '../sketch/SketchEditor';
import { BookmarkCheck, History, ImagePlus, LayoutTemplate, Mic, Paperclip, PencilLine, X } from 'lucide-react';
import { Popover } from '../components/Popover';
import { isoWeekday, templateForDate, weekdaysLabel, type PageTemplate } from '../lib/templates';
import { PageHistory } from '../components/PageHistory';
import { usePageDoc } from '../hooks/usePageDoc';
import { applyDocKeepingCursor } from '../editor/applyRemote';
import { syncNow } from '../lib/syncNow';
import { useLiveEvents } from '../lib/live';
import { useAuth } from '../auth/AuthContext';
import { api } from '../lib/api';
import type { DailyContext, PageMemory, Task } from '../lib/types';
import { useCachedApi } from '../lib/cache';
import { prettyUrl, type LinkList, type SavedLink } from '../lib/links';
import { addDays, dayOfYear, isoWeek, monthName, parseISODate, todayISO, weekdayName } from '../lib/dates';

function useMedia(query: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

export function DayPage() {
  const { date = '' } = useParams();
  const parsed = parseISODate(date);
  if (!parsed) return <Navigate to={`/day/${todayISO()}`} replace />;
  return <DayView key={date} date={date} parsed={parsed} />;
}

function DayView({ date, parsed }: { date: string; parsed: Date }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [tasks, setTasksState] = useState<Task[] | null>(null);
  const setTasks = useCallback((fn: (t: Task[]) => Task[]) => setTasksState((t) => fn(t ?? [])), []);
  const { initial, version, loadError, onChange, bindEditor } = usePageDoc(user!.id, date, setTasksState);
  const [editor, setEditor] = useState<Editor | null>(null);

  // Tag cambiati nelle Impostazioni: si ridisegnano badge attività e icone "non stampare".
  const tagSettings = useTagPrefs();
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(todoBadgeKey, true).setMeta(noPrintMarkerKey, true).setMeta('addToHistory', false));
  }, [editor, tagSettings]);

  // L'unione con le modifiche degli altri dispositivi legge e aggiorna l'editor (cursore compreso).
  useEffect(() => {
    if (!editor) return;
    bindEditor({ getJSON: () => editor.getJSON(), apply: (json) => applyDocKeepingCursor(editor, json) });
    return () => bindEditor(null);
  }, [editor, bindEditor]);

  // Badge #todo negli appunti ↔ checklist: lo stato delle attività decora il testo.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const map = new Map<string, { id: string; done: boolean }>();
    for (const t of tasks ?? []) if (t.sourceBlockId && t.pageDate === date) map.set(t.sourceBlockId, { id: t.id, done: t.isCompleted });
    editor.storage.todoBadge.tasks = map;
    editor.view.dispatch(editor.state.tr.setMeta(todoBadgeKey, true).setMeta('addToHistory', false));
  }, [editor, tasks, date]);

  const toggleTask = useCallback(
    async (task: Task) => {
      const next = !task.isCompleted;
      setTasks((ts) => ts.map((t) => (t.id === task.id ? { ...t, isCompleted: next } : t)));
      try {
        await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: { isCompleted: next } });
      } catch {
        setTasks((ts) => ts.map((t) => (t.id === task.id ? { ...t, isCompleted: !next } : t)));
      }
    },
    [setTasks],
  );

  // Click sul badge #todo dentro l'editor.
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  useEffect(() => {
    if (!editor) return;
    editor.storage.todoBadge.onToggle = (id) => {
      const t = tasksRef.current?.find((x) => x.id === id);
      if (t && !t.rolledOverTo) void toggleTask(t);
    };
  }, [editor, toggleTask]);

  // ---- Promemoria: badge sulle righe (blockId) e sulle attività (taskId) ----
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [panel, setPanel] = useState<{ target: ReminderTarget; existing: Reminder | null; rect: DOMRect | null } | null>(null);
  const loadReminders = useCallback(() => remindersApi.forDate(date), [date]);
  useEffect(() => {
    let alive = true;
    loadReminders().then((r) => alive && setReminders(r)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [loadReminders]);
  // Promemoria creati o cambiati da un altro dispositivo.
  useLiveEvents(
    (ev) => ev.type === 'reminders' || ev.type === 'resync',
    () => void loadReminders().then(setReminders).catch(() => {}),
  );
  const remindersRef = useRef(reminders);
  remindersRef.current = reminders;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const map = new Map<string, { id: string; label: string }>();
    for (const r of reminders) if (r.sourceBlockId) map.set(r.sourceBlockId, { id: r.id, label: reminderLabel(r) });
    editor.storage.reminderBadge.reminders = map;
    editor.storage.reminderBadge.onOpen = ({ reminderId, blockId, title, rect }) =>
      setPanel({
        target: { date, title, blockId },
        existing: remindersRef.current.find((r) => r.id === reminderId) ?? null,
        rect,
      });
    editor.view.dispatch(editor.state.tr.setMeta(reminderBadgeKey, true).setMeta('addToHistory', false));
  }, [editor, reminders, date]);

  const taskReminders = new Map(reminders.filter((r) => r.taskId).map((r) => [r.taskId!, r]));
  const openTaskReminder = (task: Task, rect: DOMRect) =>
    setPanel({ target: { date, title: task.title, taskId: task.id }, existing: taskReminders.get(task.id) ?? null, rect });

  const jumpToBlock = (blockId: string) => {
    const el = editor?.view.dom.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('block-flash');
    void el.offsetWidth;
    el.classList.add('block-flash');
  };
  // ---- Foto, note vocali e schizzi ----
  const gallery = useRef<GalleryControl | null>(null);
  const documents = useRef<DocumentsControl | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [sketch, setSketch] = useState<{ id: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { data: voice } = useCachedApi<{ available: boolean }>('/api/voice/status');
  const voiceAvailable = voice?.available ?? false;
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const [historyOpen, setHistoryOpen] = useState(false);
  /** Versione scelta nella cronologia: entra nell'editor come una modifica (annullabile con ⌘Z) e si salva. */
  const restoreVersion = (doc: JSONContent, at: string) => {
    setHistoryOpen(false);
    if (!editor || editor.isDestroyed) return;
    editor.chain().setContent(doc, { emitUpdate: true }).run();
    onChange(editor.getJSON());
    setNotice(`Ripristinata la versione di ${at}. Per tornare indietro: ⌘Z/Ctrl+Z o di nuovo la cronologia.`);
  };

  // ---- Modelli di pagina ----
  const { data: templateData } = useCachedApi<{ templates: PageTemplate[] }>('/api/templates');
  const templates = templateData?.templates ?? [];
  const [pageEmpty, setPageEmpty] = useState(false);
  useEffect(() => {
    if (!editor) return;
    const check = () => setPageEmpty(editor.isEmpty);
    check();
    editor.on('transaction', check);
    return () => {
      editor.off('transaction', check);
    };
  }, [editor]);
  const dismissKey = `agenda:template-dismissed:${date}`;
  const [suggestDismissed, setSuggestDismissed] = useState(() => localStorage.getItem(dismissKey) === '1');
  const suggested = templates.filter((t) => t.weekdays.includes(isoWeekday(date)));
  /** Pagina vuota: il modello diventa la pagina; altrimenti si aggiunge in fondo. Si annulla con ⌘Z. */
  const insertTemplate = (t: PageTemplate) => {
    if (!editor || editor.isDestroyed) return;
    const content = templateForDate(t.contentJson, date);
    if (!content.length) return;
    if (editor.isEmpty) editor.chain().setContent({ type: 'doc', content }, { emitUpdate: true }).focus('end').run();
    else editor.chain().insertContentAt(editor.state.doc.content.size, content).focus('end').run();
    onChange(editor.getJSON());
  };
  const dismissSuggestion = () => {
    localStorage.setItem(dismissKey, '1');
    setSuggestDismissed(true);
  };

  const [placePicker, setPlacePicker] = useState(false);
  const [placeCard, setPlaceCard] = useState<{ place: PlaceAttrs & { name: string }; rect: DOMRect } | null>(null);
  const closePlaceCard = useCallback(() => setPlaceCard(null), []);

  const openVoice = useCallback(() => {
    if (!voiceAvailable) {
      setNotice('Le note vocali non sono attive: sul server manca il servizio di trascrizione (WHISPER_API_URL).');
      return;
    }
    setVoiceOpen(true);
  }, [voiceAvailable]);

  useEffect(() => {
    if (!editor) return;
    editor.storage.agendaMedia.onPhoto = () => gallery.current?.pick();
    editor.storage.agendaMedia.onVoice = openVoice;
    editor.storage.agendaMedia.onSketch = (id) => setSketch({ id });
    editor.storage.place.openPicker = () => setPlacePicker(true);
    editor.storage.place.onPlaceClick = (place, rect) => setPlaceCard({ place, rect });
  }, [editor, openVoice]);

  /** Testo della nota vocale in fondo agli appunti: "**HH:MM —** testo". */
  const appendVoiceNote = (text: string, at: Date) => {
    setVoiceOpen(false);
    if (!editor || editor.isDestroyed) return;
    const time = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' }).format(at);
    const para = { type: 'paragraph', content: [{ type: 'text', text: `${time} —`, marks: [{ type: 'bold' }] }, { type: 'text', text: ` ${text}` }] };
    const { doc } = editor.state;
    const onlyEmpty = doc.childCount === 1 && doc.firstChild!.type.name === 'paragraph' && doc.firstChild!.content.size === 0;
    if (onlyEmpty) editor.chain().setContent([para]).focus('end').run();
    else editor.chain().insertContentAt(doc.content.size, para).focus('end').run();
    // setContent non passa da onUpdate in alcuni casi: forza il salvataggio.
    onChange(editor.getJSON());
  };

  const sketchSaved = (meta: SketchMeta, isNew: boolean) => {
    setSketch(null);
    if (!editor || editor.isDestroyed) return;
    const v = new Date(meta.updatedAt).getTime();
    if (isNew) editor.commands.insertSketch(meta.id, v);
    else editor.commands.refreshSketch(meta.id, v);
  };

  const sketchDeleted = (id: string) => {
    setSketch(null);
    if (!editor || editor.isDestroyed) return;
    const { tr, doc } = editor.state;
    const ranges: Array<[number, number]> = [];
    doc.descendants((node, pos) => {
      if (node.type.name === 'sketch' && node.attrs.sketchId === id) ranges.push([pos, pos + node.nodeSize]);
    });
    for (const [from, to] of ranges.reverse()) tr.delete(from, to);
    if (ranges.length) editor.view.dispatch(tr);
  };

  const mediaBar = (
    <div className="flex items-center gap-0.5">
      <button className="btn-ghost" onClick={openVoice} aria-label="Nota vocale" title="Nota vocale"><Mic size={18} /></button>
      <button className="btn-ghost" onClick={() => gallery.current?.pick()} aria-label="Foto" title="Foto"><ImagePlus size={18} /></button>
      <button className="btn-ghost" onClick={() => documents.current?.pick()} aria-label="Allega documento" title="Allega documento"><Paperclip size={18} /></button>
      <button className="btn-ghost" onClick={() => setSketch({ id: null })} aria-label="Schizzo" title="Schizzo"><PencilLine size={18} /></button>
    </div>
  );

  const [focused, setFocused] = useState(false);
  const coarse = useMedia('(pointer: coarse)');
  const isToday = date === todayISO();
  const go = (iso: string) => navigate(`/day/${iso}`);

  // Contesto del giorno e memoria: cache locale subito, poi rete (offline resta l'ultima copia).
  const { data: ctx, refresh: refreshCtx } = useCachedApi<DailyContext>(`/api/daily-context/${date}`);
  const [eventOpen, setEventOpen] = useState<{ id: string | null } | null>(null);
  // Eventi creati, cambiati o condivisi da un altro dispositivo o familiare.
  useLiveEvents((ev) => ev.type === 'events', () => void refreshCtx().catch(() => {}), 500);
  const { data: memory, refresh: refreshMemory } = useCachedApi<PageMemory>(`/api/pages/${date}/memory`);
  // Link salvati in Da leggere in questo giorno.
  const { data: dayLinks, refresh: refreshLinks } = useCachedApi<LinkList>(`/api/links?date=${date}`);
  useLiveEvents((ev) => ev.type === 'links' || ev.type === 'resync', () => void refreshLinks().catch(() => {}), 1500);

  // Calendari e meteo: al ritorno sulla scheda (al massimo una volta al minuto) e col tasto sync,
  // che chiede anche al server di riscaricare subito i calendari .ics.
  useEffect(() => {
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return;
      last = Date.now();
      void refreshCtx().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    const off = syncNow.register(async () => {
      await api('/api/calendar/sync', { method: 'POST', body: {} }).catch(() => {});
      last = Date.now();
      await Promise.all([refreshCtx(), refreshMemory()]);
    });
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      off();
    };
  }, [refreshCtx, refreshMemory]);

  // Swipe orizzontale per sfogliare i giorni (disattivo mentre si scrive o si seleziona testo).
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0]!;
    touch.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    if (!start || focused) return;
    const t = e.changedTouches[0]!;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const sel = window.getSelection();
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50 && Date.now() - start.t < 600 && (!sel || sel.isCollapsed)) {
      go(addDays(date, dx < 0 ? 1 : -1));
    }
  };

  const year = parsed.getFullYear();
  const isLeap = new Date(year, 1, 29).getDate() === 29;
  const remaining = (isLeap ? 366 : 365) - dayOfYear(parsed);

  const quote = ctx?.quote && (
    <figure className="text-center">
      <blockquote className="font-body italic text-ink leading-relaxed">“{ctx.quote.text}”</blockquote>
      <figcaption className="mt-1.5 text-[11px] tracking-[0.18em] uppercase text-ink-soft">{ctx.quote.author}</figcaption>
    </figure>
  );

  return (
    <div className="min-h-dvh flex flex-col">
      <AppHeader
        date={date}
        left={
          <>
            <button className="btn-ghost" aria-label="Giorno precedente" title="Giorno precedente" onClick={() => go(addDays(date, -1))}>
              <ChevronLeft size={20} />
            </button>
            <button className="btn-ghost" aria-label="Giorno successivo" title="Giorno successivo" onClick={() => go(addDays(date, 1))}>
              <ChevronRight size={20} />
            </button>
            {!isToday && (
              <Link to={`/day/${todayISO()}`} className="btn-ghost text-sm font-semibold text-accent">Oggi</Link>
            )}
          </>
        }
      />

      <main className="flex-1 flex justify-center px-2 sm:px-6 spread:px-4 pb-6" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="page-in w-full max-w-2xl spread:max-w-[1600px] flex flex-col spread:flex-row gap-3 spread:gap-0 spread:items-stretch">
          {/* ---------- Pagina sinistra: la giornata ---------- */}
          <section className="sheet spine-left spread:w-[40%] spread:rounded-r-none px-6 sm:px-9 py-6 spread:py-10 flex flex-col">
            <Collapsible
              storageKey="day-header"
              summary={
                <span className="font-display text-ink">
                  <span className="text-accent">{parsed.getDate()}</span>{' '}
                  <span className="capitalize">{weekdayName(parsed)}</span>{' '}
                  <span className="text-ink-soft capitalize">· {monthName(parsed)} {year}</span>
                </span>
              }
            >
              <div className="flex items-end gap-5">
                <span className="font-display text-7xl spread:text-8xl leading-none text-accent">{parsed.getDate()}</span>
                <div className="pb-1.5">
                  <p className="font-display text-2xl capitalize text-ink">{weekdayName(parsed)}</p>
                  <p className="font-body text-ink-soft capitalize">{monthName(parsed)} {year}</p>
                </div>
              </div>
              <p className="mt-3 text-[11px] tracking-wider uppercase text-ink-soft">
                Settimana {isoWeek(parsed)} · giorno {dayOfYear(parsed)} ·{' '}
                {remaining === 0 ? "ultimo giorno dell'anno" : `ne mancano ${remaining}`}
              </p>
              {ctx?.saint && <p className="mt-2 font-body italic text-ink">{ctx.saint}</p>}
            </Collapsible>

            {ctx?.weather && (
              <div className="mt-4">
                <WeatherBadge weather={ctx.weather} />
              </div>
            )}

            <div className="editorial-rule my-6"><span className="text-[8px]">◆</span></div>

            {ctx && (
              <LeftSection
                storageKey="day-events"
                title="Calendario"
                count={ctx.events.length}
                action={
                  <button type="button" className="btn-ghost !p-1 text-ink-soft hover:text-accent" onClick={() => setEventOpen({ id: null })} aria-label="Nuovo evento" title="Nuovo evento">
                    <Plus size={15} />
                  </button>
                }
              >
                {ctx.events.length > 0 ? (
                  <EventList events={ctx.events} date={date} onOpen={(id) => setEventOpen({ id })} />
                ) : (
                  <button type="button" className="text-sm text-ink-soft hover:text-accent" onClick={() => setEventOpen({ id: null })}>
                    + Aggiungi un evento
                  </button>
                )}
              </LeftSection>
            )}
            {eventOpen && user && (
              <EventEditor date={date} eventId={eventOpen.id} me={user.id} onClose={() => setEventOpen(null)} onSaved={() => void refreshCtx().catch(() => {})} />
            )}

            <LeftSection
              storageKey="day-tasks"
              title={isToday ? 'Da fare oggi' : 'Da fare'}
              count={tasks?.filter((t) => !t.isCompleted && !t.rolledOverTo).length}
            >
              {tasks ? (
                <DayTasks
                  date={date}
                  isToday={isToday}
                  tasks={tasks}
                  setTasks={setTasks}
                  onToggle={toggleTask}
                  onJumpToBlock={jumpToBlock}
                  reminders={taskReminders}
                  onBell={openTaskReminder}
                />
              ) : (
                <div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" />
              )}
            </LeftSection>

            {dayLinks && dayLinks.links.length > 0 && (
              <LeftSection storageKey="day-links" title="Salvati da leggere" count={dayLinks.links.filter((l) => !l.readAt).length}>
                <DayLinks links={dayLinks.links} />
              </LeftSection>
            )}

            {memory && <OnThisDay items={memory.onThisDay} year={year} />}

            {quote && <footer className="hidden spread:block mt-auto pt-8 border-t border-rule">{quote}</footer>}
          </section>

          {/* ---------- Pagina destra: Appunti ---------- */}
          <section className="sheet spine-right spread:flex-1 spread:rounded-l-none flex flex-col min-h-[60dvh] spread:min-h-[calc(100dvh-5rem-var(--safe-top)-env(safe-area-inset-bottom))]">
            <div className="ribbon" aria-hidden />
            <div className="flex items-center justify-between gap-2 pl-6 sm:pl-9 pr-16 sm:pr-20 pt-5 pb-2">
              <div className="flex items-center gap-1">
                <h2 className="font-display text-lg text-accent">Appunti</h2>
                {editor && (!coarse || !focused) && (
                  <>
                    <Popover
                      align="left"
                      trigger={({ toggle }) => (
                        <button className="btn-ghost !p-1.5 text-ink-soft" onClick={toggle} aria-label="Inserisci un modello" title="Inserisci un modello">
                          <LayoutTemplate size={16} />
                        </button>
                      )}
                    >
                      {(close) => (
                        <div className="text-sm w-52">
                          <p className="section-label mb-1.5">Inserisci un modello</p>
                          {templates.length ? (
                            <ul className="-mx-1">
                              {templates.map((t) => (
                                <li key={t.id}>
                                  <button
                                    className="w-full text-left rounded-md px-2 py-1.5 hover:bg-accent/5"
                                    onClick={() => {
                                      close();
                                      insertTemplate(t);
                                    }}
                                  >
                                    <span className="block">{t.name}</span>
                                    {t.weekdays.length > 0 && <span className="block text-[11px] text-ink-soft">proposto {weekdaysLabel(t.weekdays)}</span>}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-ink-soft text-xs">Ancora nessun modello.</p>
                          )}
                          <Link to="/templates" className="mt-2 block text-xs text-accent font-semibold">
                            {templates.length ? 'Gestisci i modelli' : 'Crea un modello'} →
                          </Link>
                        </div>
                      )}
                    </Popover>
                    <button className="btn-ghost !p-1.5 text-ink-soft" onClick={() => setHistoryOpen(true)} aria-label="Cronologia della pagina" title="Cronologia della pagina">
                      <History size={16} />
                    </button>
                  </>
                )}
              </div>
              {editor && !coarse && <EditorToolbar editor={editor} variant="inline" />}
              {editor && coarse && !focused && mediaBar}
            </div>
            {editor && pageEmpty && suggested.length > 0 && !suggestDismissed && (
              <div className="mx-6 sm:mx-9 mb-2 flex items-center gap-2 flex-wrap rounded-lg bg-accent/8 px-3 py-2 text-sm" role="note">
                <LayoutTemplate size={16} className="text-accent shrink-0" aria-hidden />
                <span className="text-ink-soft">Parti da un modello:</span>
                {suggested.map((t) => (
                  <button key={t.id} className="rounded-full bg-accent text-[var(--accent-ink)] px-3 py-1 text-xs font-semibold" onClick={() => insertTemplate(t)}>
                    {t.name}
                  </button>
                ))}
                <button className="ml-auto btn-ghost !p-1 text-ink-soft" onClick={dismissSuggestion} aria-label="Non proporre oggi" title="Non proporre oggi">
                  <X size={15} />
                </button>
              </div>
            )}
            <div className={`paper flex-1 px-6 sm:px-9 pt-1 ${memory?.backlinks.length ? '' : 'rounded-b-[14px]'}`} onClick={(e) => e.target === e.currentTarget && editor?.commands.focus('end')}>
              {loadError ? (
                <p className="text-danger text-sm py-8">Impossibile caricare la pagina: {loadError}</p>
              ) : initial ? (
                <AgendaEditor key={version} content={initial} onChange={onChange} onReady={setEditor} onFocusChange={setFocused} />
              ) : (
                <div className="space-y-3 py-2" aria-label="Caricamento">
                  <div className="h-4 w-2/3 rounded bg-rule/70 animate-pulse" />
                  <div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" />
                </div>
              )}
            </div>
            <PhotoGallery date={date} controlRef={gallery} />
            <DocumentList date={date} controlRef={documents} />
            {memory && <Backlinks items={memory.backlinks} />}
          </section>

          {quote && <footer className="spread:hidden sheet px-6 py-5">{quote}</footer>}
        </div>
      </main>

      {editor && focused && coarse && <KeyboardToolbar editor={editor} />}
      <ChipPill editor={editor} />
      {placePicker && editor && (
        <PlacePicker
          onClose={() => setPlacePicker(false)}
          onPick={(p) => {
            setPlacePicker(false);
            if (!editor.isDestroyed) editor.chain().focus().insertPlace(p).run();
          }}
        />
      )}
      {placeCard && <PlacePill place={placeCard.place} rect={placeCard.rect} onClose={closePlaceCard} />}
      {historyOpen && <PageHistory date={date} onClose={() => setHistoryOpen(false)} onRestore={(doc, at) => restoreVersion(doc as JSONContent, at)} />}
      {voiceOpen && <VoiceRecorder onText={appendVoiceNote} onClose={() => setVoiceOpen(false)} />}
      {sketch && <SketchEditor date={date} sketchId={sketch.id} onClose={() => setSketch(null)} onSaved={sketchSaved} onDeleted={sketchDeleted} />}
      {notice && (
        <div className="update-toast" role="status">
          <span>{notice}</span>
          <button className="btn-ghost !p-1 !text-inherit" onClick={() => setNotice(null)} aria-label="Chiudi">×</button>
        </div>
      )}
      {panel && (
        <ReminderPanel
          key={panel.existing?.id ?? panel.target.blockId ?? panel.target.taskId ?? 'new'}
          target={panel.target}
          existing={panel.existing}
          anchor={panel.rect}
          onClose={() => setPanel(null)}
          onSaved={(r) => {
            setReminders((rs) => [...rs.filter((x) => x.id !== r.id), r]);
            setPanel(null);
          }}
          onDeleted={(id) => {
            setReminders((rs) => rs.filter((x) => x.id !== id));
            setPanel(null);
          }}
        />
      )}
    </div>
  );
}

/** Sezione della pagina sinistra con titolo; comprimibile in colonna singola. */
function LeftSection({ storageKey, title, count, action, children }: { storageKey: string; title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  const key = `agenda:collapse:${storageKey}`;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(key) === '1');
  const toggle = () =>
    setCollapsed((c) => {
      localStorage.setItem(key, c ? '0' : '1');
      return !c;
    });
  return (
    <section className="mb-6">
      <h3 className="flex items-center gap-2 mb-2">
        <button type="button" onClick={toggle} aria-expanded={!collapsed} className="flex items-center gap-2 spread:pointer-events-none">
          <span className="section-label">{title}</span>
          {!!count && <span className="text-[10px] font-semibold rounded-full bg-accent/10 text-accent px-1.5">{count}</span>}
          <ChevronDown size={14} className={`spread:hidden text-ink-soft transition-transform ${collapsed ? '-rotate-90' : ''}`} />
        </button>
        {action && <span className="ml-auto">{action}</span>}
      </h3>
      <div className={collapsed ? 'hidden spread:block' : ''}>{children}</div>
    </section>
  );
}

/** Link salvati in Da leggere nel giorno: si aprono nel browser. */
function DayLinks({ links }: { links: SavedLink[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {links.map((l) => (
        <li key={l.id} className="flex items-start gap-2">
          <BookmarkCheck size={14} className={`mt-[3px] shrink-0 ${l.readAt ? 'text-ink-soft' : 'text-accent'}`} aria-label={l.readAt ? 'letto' : 'da leggere'} />
          <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 group">
            <span className={`block break-words line-clamp-2 group-hover:text-accent ${l.readAt ? 'text-ink-soft' : 'text-ink'}`}>{l.title || prettyUrl(l.url)}</span>
            {l.siteName && <span className="block text-[11px] text-ink-soft truncate">{l.siteName}</span>}
          </a>
        </li>
      ))}
      <li>
        <Link to="/links" className="text-xs text-accent hover:underline">Tutti i da leggere</Link>
      </li>
    </ul>
  );
}

/** Sezione collassabile solo in colonna singola; in doppia pagina è sempre aperta. */
function Collapsible({ storageKey, summary, children }: { storageKey: string; summary: ReactNode; children: ReactNode }) {
  const key = `agenda:collapse:${storageKey}`;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(key) === '1');
  const toggle = () => {
    setCollapsed((c) => {
      localStorage.setItem(key, c ? '0' : '1');
      return !c;
    });
  };
  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={!collapsed}
        className="spread:hidden float-right -mr-2 -mt-1 btn-ghost"
        aria-label={collapsed ? 'Espandi intestazione' : 'Comprimi intestazione'}
      >
        <ChevronDown size={18} className={`transition-transform ${collapsed ? '' : 'rotate-180'}`} />
      </button>
      {collapsed && <div className="spread:hidden py-0.5">{summary}</div>}
      <div className={collapsed ? 'hidden spread:block' : ''}>{children}</div>
    </div>
  );
}
