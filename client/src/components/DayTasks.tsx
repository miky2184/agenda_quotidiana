import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Bell, CalendarClock, Hash, MoreHorizontal, Plus, Repeat, Trash2, X } from 'lucide-react';
import { PrinterOffIcon } from './PrinterOffIcon';
import { isNoPrint } from '../lib/noprint';
import { reminderLabel, type Reminder } from '../lib/reminders';
import { api, ApiError } from '../lib/api';
import type { Task } from '../lib/types';
import { addDays, parseISODate, toISODate, todayISO } from '../lib/dates';
import { dueLabel, dueToneClass, repeatPresets, ruleLabel, type RuleDraft } from '../lib/due';
import { useCachedApi } from '../lib/cache';
import { useLiveEvents } from '../lib/live';
import { Popover } from './Popover';
import { firstTag, useTagPrefs } from '../lib/tagPrefs';

const fmtShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
export const shortDate = (iso: string) => fmtShort.format(parseISODate(iso)!);

/** Prossimo lunedì (sempre nel futuro rispetto a `iso`). */
export function nextMonday(iso: string): string {
  const d = parseISODate(iso)!;
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return toISODate(d);
}

interface Props {
  date: string;
  isToday: boolean;
  tasks: Task[];
  setTasks: (fn: (t: Task[]) => Task[]) => void;
  onToggle: (task: Task) => void;
  onJumpToBlock: (blockId: string) => void;
  /** Promemoria attivi per attività (taskId → promemoria). */
  reminders: Map<string, Reminder>;
  onBell: (task: Task, rect: DOMRect) => void;
}

/** "Da fare oggi": attività #todo degli appunti + attività manuali, con rimando rapido. */
export function DayTasks({ date, isToday, tasks, setTasks, onToggle, onJumpToBlock, reminders, onBell }: Props) {
  const { todo: todoTags } = useTagPrefs();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [carry, setCarry] = useState<Task[]>([]);
  const [repeat, setRepeat] = useState<RuleDraft | null>(null);
  const today = todayISO();

  // Attività di altri giorni che scadono qui (oggi: anche quelle già scadute).
  const { data: dueData, setData: setDueData, refresh: refreshDue } = useCachedApi<{ tasks: Task[] }>(`/api/tasks/due?date=${date}`);
  useLiveEvents((ev) => ev.type === 'tasks' || ev.type === 'page' || ev.type === 'resync', () => void refreshDue().catch(() => {}), 1500);
  const dueTasks = dueData?.tasks ?? [];

  // Banner rollover solo sulla pagina di oggi.
  useEffect(() => {
    if (!isToday) return;
    let alive = true;
    api<{ tasks: Task[] }>(`/api/tasks/carryover?date=${date}`).then((r) => alive && setCarry(r.tasks)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [date, isToday]);

  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Operazione non riuscita');

  async function add() {
    const title = draft.trim();
    if (!title) return;
    setDraft('');
    try {
      if (repeat) {
        // La regola nasce da questo giorno: la copia di oggi la crea il server rileggendo le attività.
        await api('/api/recurring', { body: { title, startDate: date, ...repeat } });
        const r = await api<{ tasks: Task[] }>(`/api/tasks?date=${date}`);
        setTasks(() => r.tasks);
        setRepeat(null);
      } else {
        const { task } = await api<{ task: Task }>('/api/tasks', { body: { date, title } });
        setTasks((t) => [...t, task]);
      }
    } catch (e) {
      setDraft(title);
      fail(e);
    }
  }

  async function setDue(task: Task, dueDate: string | null) {
    try {
      const { task: next } = await api<{ task: Task }>(`/api/tasks/${task.id}`, { method: 'PATCH', body: { dueDate } });
      setTasks((t) => t.map((x) => (x.id === task.id ? next : x)));
    } catch (e) {
      fail(e);
    }
  }

  async function completeDue(task: Task) {
    setDueData((d) => ({ tasks: (d?.tasks ?? []).filter((t) => t.id !== task.id) }));
    try {
      await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: { isCompleted: true } });
    } catch (e) {
      void refreshDue().catch(() => {});
      fail(e);
    }
  }

  async function importCarry() {
    try {
      const r = await api<{ imported: number; tasks: Task[] }>('/api/tasks/carryover', { body: { date } });
      setTasks(() => r.tasks);
      setCarry([]);
    } catch (e) {
      fail(e);
    }
  }

  async function move(task: Task, to: string) {
    try {
      await api(`/api/tasks/${task.id}/move`, { body: { to } });
      setTasks((t) => t.map((x) => (x.id === task.id ? { ...x, rolledOverTo: to } : x)));
    } catch (e) {
      fail(e);
    }
  }

  async function rename(task: Task, title: string) {
    try {
      const { task: next } = await api<{ task: Task }>(`/api/tasks/${task.id}`, { method: 'PATCH', body: { title } });
      setTasks((t) => t.map((x) => (x.id === task.id ? next : x)));
    } catch (e) {
      fail(e);
    }
  }

  async function remove(task: Task) {
    try {
      await api(`/api/tasks/${task.id}`, { method: 'DELETE' });
      setTasks((t) => t.filter((x) => x.id !== task.id));
    } catch (e) {
      fail(e);
    }
  }

  const carryDays = new Set(carry.map((t) => t.pageDate)).size;

  return (
    <div>
      {carry.length > 0 && (
        <div className="mb-3 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2.5 text-sm flex items-center gap-3">
          <CalendarClock size={18} className="text-accent shrink-0" aria-hidden />
          <span className="flex-1 text-ink">
            {carry.length === 1 ? 'Hai 1 attività non completata' : `Hai ${carry.length} attività non completate`}
            {carryDays > 1 ? ` da ${carryDays} giorni precedenti.` : ' dai giorni precedenti.'}
          </span>
          <button className="btn-primary !py-1 !px-3 text-xs" onClick={importCarry}>Importa</button>
        </div>
      )}

      {tasks.length === 0 && <p className="text-sm italic text-ink-soft mb-2">Nessuna attività. Scrivi <span className="tag-chip">{firstTag(todoTags, 'todo')}</span> in una frase o aggiungila qui.</p>}

      <ul className="space-y-0.5">
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            date={date}
            reminder={reminders.get(task.id) ?? null}
            onBell={onBell}
            onToggle={onToggle}
            onMove={move}
            onRename={rename}
            onRemove={remove}
            onDue={setDue}
            today={today}
            onJump={onJumpToBlock}
          />
        ))}
      </ul>

      <form
        className="mt-2 flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Plus size={16} className="text-ink-soft shrink-0" aria-hidden />
        <input
          className="flex-1 bg-transparent border-b border-dashed border-rule focus:border-accent outline-none text-sm py-1 placeholder:text-ink-soft/70"
          placeholder="Aggiungi un'attività…"
          value={draft}
          maxLength={500}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="Nuova attività"
        />
        <Popover
          align="right"
          trigger={({ toggle }) => (
            <button
              type="button"
              className={`btn-ghost !p-1 ${repeat ? 'text-accent' : 'opacity-60 hover:opacity-100'}`}
              onClick={toggle}
              aria-label="Ripeti l'attività"
              title="Ripeti"
            >
              <Repeat size={15} />
            </button>
          )}
        >
          {(close) => (
            <div className="-m-2 min-w-48 text-sm" role="menu">
              <p className="px-3 pt-1.5 pb-1 text-[11px] uppercase tracking-wider text-ink-soft">Ripeti</p>
              <MenuItem onClick={() => { close(); setRepeat(null); }}>Non si ripete</MenuItem>
              {repeatPresets(date).map((p) => (
                <MenuItem key={p.label} onClick={() => { close(); setRepeat(p.rule); }}>{p.label}</MenuItem>
              ))}
              <Link to="/todos?tab=recurring" className="block px-3 py-1.5 text-xs text-ink-soft hover:text-accent" onClick={close}>Altre ricorrenze…</Link>
            </div>
          )}
        </Popover>
      </form>
      {repeat && (
        <p className="mt-1 ml-6 inline-flex items-center gap-1 text-[11px] text-accent">
          <Repeat size={11} aria-hidden /> si ripete {ruleLabel(repeat)}
          <button type="button" className="hover:text-ink" onClick={() => setRepeat(null)} aria-label="Non ripetere"><X size={11} /></button>
        </p>
      )}

      {dueTasks.length > 0 && (
        <div className="mt-4">
          <p className="text-[11px] uppercase tracking-wider text-ink-soft mb-1">{date === today ? 'In scadenza e scadute' : 'Scadono in questo giorno'}</p>
          <ul className="space-y-0.5">
            {dueTasks.map((t) => {
              const label = dueLabel(t.dueDate!, today);
              return (
                <li key={t.id} className="flex items-start gap-2.5 py-1">
                  <input type="checkbox" className="task-check mt-[3px]" checked={false} onChange={() => completeDue(t)} aria-label={`Completa: ${t.title}`} />
                  <div className="flex-1 min-w-0">
                    <span className="text-sm text-ink break-words">{t.title}</span>
                    <span className="flex flex-wrap gap-x-2 text-[11px] text-ink-soft">
                      <span className={dueToneClass[label.tone]}>{label.text}</span>
                      <Link to={`/day/${t.pageDate}`} className="hover:text-accent">dal {shortDate(t.pageDate)}</Link>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {error && (
        <p className="mt-2 text-xs text-danger" role="alert" onClick={() => setError(null)}>
          {error}
        </p>
      )}
    </div>
  );
}

function TaskRow({
  task,
  date,
  reminder,
  onBell,
  onToggle,
  onMove,
  onRename,
  onRemove,
  onJump,
  onDue,
  today,
}: {
  task: Task;
  date: string;
  reminder: Reminder | null;
  onBell: (t: Task, rect: DOMRect) => void;
  onToggle: (t: Task) => void;
  onMove: (t: Task, to: string) => void;
  onRename: (t: Task, title: string) => void;
  onRemove: (t: Task) => void;
  onJump: (blockId: string) => void;
  onDue: (t: Task, dueDate: string | null) => void;
  today: string;
}) {
  const [editing, setEditing] = useState(false);
  const moved = !!task.rolledOverTo;
  const manual = !task.sourceBlockId;
  const canMove = !moved && !task.isCompleted;
  const recurring = !!task.recurringId;
  const due = task.dueDate && !task.isCompleted && !moved ? dueLabel(task.dueDate, today) : null;

  return (
    <li className="group flex items-start gap-2.5 py-1">
      <input
        type="checkbox"
        className="task-check mt-[3px]"
        checked={task.isCompleted}
        disabled={moved}
        onChange={() => onToggle(task)}
        aria-label={`${task.isCompleted ? 'Completata' : 'Da fare'}: ${task.title}`}
      />
      <div className="flex-1 min-w-0">
        {editing ? (
          <input
            autoFocus
            defaultValue={task.title}
            maxLength={500}
            className="w-full bg-transparent border-b border-accent outline-none text-sm"
            onBlur={(e) => {
              setEditing(false);
              const v = e.target.value.trim();
              if (v && v !== task.title) onRename(task, v);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setEditing(false);
            }}
          />
        ) : (
          <span
            className={`text-sm break-words ${task.isCompleted ? 'line-through text-ink-soft' : moved ? 'text-ink-soft' : 'text-ink'} ${manual && !moved ? 'cursor-text' : ''}`}
            onDoubleClick={() => manual && !moved && setEditing(true)}
          >
            {task.title}
            {isNoPrint(task.title) && (
              <PrinterOffIcon className="inline ml-1.5 -mt-0.5 text-ink-soft opacity-75" label="Attività privata: non viene stampata" />
            )}
          </span>
        )}
        <span className="flex flex-wrap gap-x-2 text-[11px] text-ink-soft">
          {task.sourceBlockId && (
            <button type="button" className="inline-flex items-center gap-0.5 hover:text-accent" onClick={() => onJump(task.sourceBlockId!)} title="Vai alla frase negli appunti">
              <Hash size={10} />dagli appunti
            </button>
          )}
          {due && <span className={dueToneClass[due.tone]}>{due.text}</span>}
          {recurring && (
            <Link to="/todos?tab=recurring" className="inline-flex items-center gap-0.5 hover:text-accent" title="Attività ricorrente">
              <Repeat size={10} />ricorrente
            </Link>
          )}
          {task.rolledOverFrom && <Link to={`/day/${task.rolledOverFrom}`} className="hover:text-accent">da {shortDate(task.rolledOverFrom)}</Link>}
          {reminder && (
            <button
              type="button"
              className="inline-flex items-center gap-0.5 text-accent font-semibold hover:underline"
              onClick={(e) => onBell(task, e.currentTarget.getBoundingClientRect())}
              aria-label={`Promemoria: ${reminderLabel(reminder)}`}
            >
              🔔 {reminderLabel(reminder)}
            </button>
          )}
          {moved && (
            <Link to={`/day/${task.rolledOverTo}`} className="inline-flex items-center gap-0.5 hover:text-accent">
              <ArrowRight size={10} />{shortDate(task.rolledOverTo!)}
            </Link>
          )}
        </span>
      </div>
      {!task.isCompleted && !moved && !reminder && (
        <button
          type="button"
          className="btn-ghost !p-1 opacity-0 group-hover:opacity-60 hover:!opacity-100 focus:opacity-100 [@media(pointer:coarse)]:opacity-50"
          onClick={(e) => onBell(task, e.currentTarget.getBoundingClientRect())}
          aria-label={`Promemoria per ${task.title}`}
          title="Promemoria"
        >
          <Bell size={15} />
        </button>
      )}
      {(canMove || manual) && (
        <Popover
          align="right"
          trigger={({ toggle }) => (
            <button type="button" className="btn-ghost !p-1 opacity-60 group-hover:opacity-100 focus:opacity-100" aria-label={`Azioni per ${task.title}`} onClick={toggle}>
              <MoreHorizontal size={16} />
            </button>
          )}
        >
          {(close) => (
            <div className="-m-2 min-w-48 text-sm" role="menu">
              {canMove && (
                <>
                  <MenuItem onClick={() => { close(); onMove(task, addDays(date, 1)); }}>Sposta a domani</MenuItem>
                  <MenuItem onClick={() => { close(); onMove(task, nextMonday(date)); }}>Sposta a lunedì</MenuItem>
                  <label className="w-full flex items-center gap-2 px-3 py-1.5 text-ink hover:bg-rule/40 rounded cursor-pointer">
                    <span className="flex-1">Scegli una data</span>
                    <input
                      type="date"
                      min={addDays(date, 1)}
                      className="field !py-0.5 !px-1 text-xs w-[8.5rem]"
                      onChange={(e) => {
                        if (e.target.value) {
                          close();
                          onMove(task, e.target.value);
                        }
                      }}
                    />
                  </label>
                </>
              )}
              {manual && canMove && (
                <label className="w-full flex items-center gap-2 px-3 py-1.5 text-ink hover:bg-rule/40 rounded cursor-pointer">
                  <span className="flex-1">Scadenza</span>
                  <input
                    type="date"
                    value={task.dueDate ?? ''}
                    className="field !py-0.5 !px-1 text-xs w-[8.5rem]"
                    onChange={(e) => {
                      if (e.target.value) {
                        close();
                        onDue(task, e.target.value);
                      }
                    }}
                  />
                </label>
              )}
              {manual && canMove && task.dueDate && <MenuItem onClick={() => { close(); onDue(task, null); }}>Togli la scadenza</MenuItem>}
              {!manual && canMove && (
                <p className="px-3 py-1.5 text-xs text-ink-soft max-w-56">Per la scadenza scrivi «entro venerdì» o «entro il 15/1» nella frase.</p>
              )}
              {manual && !moved && <MenuItem onClick={() => { close(); setEditing(true); }}>Modifica</MenuItem>}
              {manual && (
                <MenuItem danger onClick={() => { close(); onRemove(task); }}>
                  <Trash2 size={14} /> {recurring ? 'Salta questo giorno' : 'Elimina'}
                </MenuItem>
              )}
            </div>
          )}
        </Popover>
      )}
    </li>
  );
}

function MenuItem({ children, onClick, danger }: { children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={`w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-rule/40 rounded ${danger ? 'text-danger' : 'text-ink'}`}>
      {children}
    </button>
  );
}
