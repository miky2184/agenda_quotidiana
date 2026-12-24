import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Bell, CalendarClock, Hash, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { PrinterOffIcon } from './PrinterOffIcon';
import { isNoPrint } from '../lib/noprint';
import { reminderLabel, type Reminder } from '../lib/reminders';
import { api, ApiError } from '../lib/api';
import type { Task } from '../lib/types';
import { addDays, parseISODate, toISODate } from '../lib/dates';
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
      const { task } = await api<{ task: Task }>('/api/tasks', { body: { date, title } });
      setTasks((t) => [...t, task]);
    } catch (e) {
      setDraft(title);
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
      </form>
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
}) {
  const [editing, setEditing] = useState(false);
  const moved = !!task.rolledOverTo;
  const manual = !task.sourceBlockId;
  const canMove = !moved && !task.isCompleted;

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
              {manual && !moved && <MenuItem onClick={() => { close(); setEditing(true); }}>Modifica</MenuItem>}
              {manual && (
                <MenuItem danger onClick={() => { close(); onRemove(task); }}>
                  <Trash2 size={14} /> Elimina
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
