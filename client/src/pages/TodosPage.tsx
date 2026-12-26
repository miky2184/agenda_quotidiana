import { useState } from 'react';
import { useCachedApi } from '../lib/cache';
import { Link, useSearchParams } from 'react-router';
import { ArrowDownToLine, BellRing, Pause, Pencil, Repeat, Trash2 } from 'lucide-react';
import { ReminderPanel } from '../components/ReminderPanel';
import { reminderLabel, remindersApi, type Reminder } from '../lib/reminders';
import { PageShell } from '../components/PageShell';
import { shortDate } from '../components/DayTasks';
import { api, ApiError } from '../lib/api';
import type { Task } from '../lib/types';
import { parseISODate, todayISO, weekdayName } from '../lib/dates';
import { firstTag, useTagPrefs } from '../lib/tagPrefs';
import { useLiveEvents } from '../lib/live';
import { dueLabel, dueToneClass } from '../lib/due';
import { RecurringRules } from '../components/RecurringRules';

type Tab = 'open' | 'recurring' | 'reminders';
const TABS: Tab[] = ['open', 'recurring', 'reminders'];

/** To-Do & Promemoria: tutte le attività aperte su tutta la storia. */
export function TodosPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((t) => t === params.get('tab')) ?? 'open';
  const setTab = (t: Tab) => setParams(t === 'open' ? {} : { tab: t }, { replace: true });
  return (
    <PageShell title="To-Do & Promemoria">
      <div role="tablist" className="flex gap-1 mb-4 border-b border-rule">
        {([
          ['open', 'Attività aperte'],
          ['recurring', 'Ricorrenti'],
          ['reminders', 'Promemoria attivi'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`px-3 py-2 text-sm -mb-px border-b-2 ${tab === id ? 'border-accent text-accent font-semibold' : 'border-transparent text-ink-soft hover:text-ink'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'open' ? <OpenTasks /> : tab === 'recurring' ? <RecurringRules /> : <ActiveReminders />}
    </PageShell>
  );
}

function OpenTasks() {
  const { todo: todoTags } = useTagPrefs();
  const { data, setData, error: loadError, refresh } = useCachedApi<{ tasks: Task[] }>('/api/tasks/open');
  // Attività cambiate su un altro dispositivo (anche dalle righe #todo degli appunti).
  useLiveEvents((ev) => ev.type === 'tasks' || ev.type === 'page' || ev.type === 'resync', () => void refresh().catch(() => {}), 1500);
  const tasks = data?.tasks ?? null;
  const setTasks = (fn: (t: Task[] | null) => Task[]) => setData((d) => ({ tasks: fn(d?.tasks ?? null) }));
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? loadError;
  const today = todayISO();

  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Operazione non riuscita');

  async function complete(task: Task) {
    setTasks((ts) => ts!.filter((t) => t.id !== task.id));
    try {
      await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: { isCompleted: true } });
    } catch (e) {
      setTasks((ts) => [...ts!, task].sort(byDate));
      fail(e);
    }
  }

  async function bringToToday(task: Task) {
    try {
      const { task: copy } = await api<{ task: Task }>(`/api/tasks/${task.id}/move`, { body: { to: today } });
      setTasks((ts) => [...ts!.filter((t) => t.id !== task.id), copy].sort(byDate));
    } catch (e) {
      fail(e);
    }
  }

  if (error && !tasks) return <p className="text-danger text-sm">{error}</p>;
  if (!tasks) return <div className="sheet p-6"><div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" /></div>;
  if (!tasks.length) {
    return (
      <div className="sheet p-10 text-center">
        <p className="font-display text-2xl text-accent">Tutto fatto</p>
        <p className="mt-2 font-body italic text-ink-soft">Nessuna attività aperta, in nessun giorno.</p>
      </div>
    );
  }

  // Quelle con scadenza stanno in cima, dalla più urgente; le altre per giorno.
  const withDue = tasks.filter((t) => t.dueDate).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || byDate(a, b));
  const groups = new Map<string, Task[]>();
  for (const t of tasks) if (!t.dueDate) groups.set(t.pageDate, [...(groups.get(t.pageDate) ?? []), t]);

  const row = (t: Task, showDay: boolean) => {
    const due = t.dueDate ? dueLabel(t.dueDate, today) : null;
    return (
      <li key={t.id} className="flex items-start gap-2.5 group">
        <input type="checkbox" className="task-check mt-[3px]" checked={false} onChange={() => complete(t)} aria-label={`Completa: ${t.title}`} />
        <div className="flex-1 min-w-0">
          <span className="text-sm text-ink break-words">
            {t.title}
            {t.sourceBlockId && <span className="ml-1.5 tag-chip text-[11px]">{firstTag(todoTags, 'todo')}</span>}
            {t.recurringId && <Repeat size={12} className="inline ml-1.5 -mt-0.5 text-ink-soft" aria-label="ricorrente" />}
          </span>
          {(due || showDay) && (
            <span className="flex flex-wrap gap-x-2 text-[11px] text-ink-soft">
              {due && <span className={dueToneClass[due.tone]}>{due.text}</span>}
              {showDay && <Link to={`/day/${t.pageDate}`} className="hover:text-accent">dal {shortDate(t.pageDate)}</Link>}
            </span>
          )}
        </div>
        {t.pageDate < today && (
          <button className="btn-ghost !p-1 text-ink-soft" title="Sposta a oggi" aria-label={`Sposta a oggi: ${t.title}`} onClick={() => bringToToday(t)}>
            <ArrowDownToLine size={15} />
          </button>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-3">
      {error && <p className="text-danger text-sm" role="alert">{error}</p>}
      {withDue.length > 0 && (
        <section className="sheet px-5 py-4">
          <h2 className="font-display text-lg text-ink mb-2">Con scadenza</h2>
          <ul className="space-y-1.5">{withDue.map((t) => row(t, true))}</ul>
        </section>
      )}
      {[...groups].map(([date, list]) => {
        const d = parseISODate(date)!;
        const past = date < today;
        return (
          <section key={date} className="sheet px-5 py-4">
            <Link to={`/day/${date}`} className="flex items-baseline gap-2 mb-2 group">
              <span className="font-display text-lg text-ink group-hover:text-accent">{shortDate(date)} {d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() : ''}</span>
              <span className="text-xs text-ink-soft capitalize">{date === today ? 'oggi' : weekdayName(d)}</span>
              {past && <span className="ml-auto text-[10px] uppercase tracking-wider text-danger/80">in ritardo</span>}
            </Link>
            <ul className="space-y-1">{list.map((t) => row(t, false))}</ul>
          </section>
        );
      })}
    </div>
  );
}

const byDate = (a: Task, b: Task) => a.pageDate.localeCompare(b.pageDate) || a.position - b.position;

/** Tab "Promemoria attivi": prossimi invii su tutta la storia. */
function ActiveReminders() {
  const { data, setData, error: loadError, refresh } = useCachedApi<{ reminders: Reminder[] }>('/api/reminders/active');
  useLiveEvents((ev) => ev.type === 'reminders' || ev.type === 'resync', () => void refresh().catch(() => {}));
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ r: Reminder; rect: DOMRect } | null>(null);
  const list = data?.reminders ?? null;
  const drop = (id: string) => setData((d) => ({ reminders: (d?.reminders ?? []).filter((r) => r.id !== id) }));

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Operazione non riuscita');
    }
  };

  if (loadError && !list) return <p className="text-danger text-sm">{loadError}</p>;
  if (!list) return <div className="sheet p-6"><div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" /></div>;
  if (!list.length) {
    return (
      <div className="sheet p-10 text-center">
        <BellRing className="mx-auto text-accent" aria-hidden />
        <p className="mt-3 font-body italic text-ink-soft">Nessun promemoria attivo. Tocca la campanella su una riga o su un’attività per crearne uno.</p>
      </div>
    );
  }

  return (
    <div className="sheet px-5 py-3">
      {error && <p className="text-danger text-sm py-2" role="alert">{error}</p>}
      <ul className="divide-y divide-rule">
        {list.map((r) => (
          <li key={r.id} className="py-3 flex items-start gap-3">
            <span className="mt-0.5 text-base" aria-hidden>🔔</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm text-ink break-words">{r.title}</p>
              <p className="text-xs text-ink-soft">
                <span className="text-accent font-semibold">{reminderLabel(r)}</span>
                {r.critical && <span> · importante</span>}
                {' · '}
                <Link to={`/day/${r.pageDate}`} className="hover:text-accent underline-offset-2 hover:underline">
                  dal {shortDate(r.pageDate)}
                </Link>
              </p>
            </div>
            <button className="btn-ghost !p-1.5" aria-label={`Modifica ${r.title}`} title="Modifica" onClick={(e) => setEditing({ r, rect: e.currentTarget.getBoundingClientRect() })}>
              <Pencil size={15} />
            </button>
            <button className="btn-ghost !p-1.5" aria-label={`Sospendi ${r.title}`} title="Sospendi" onClick={() => act(async () => { await remindersApi.update(r.id, { isActive: false }); drop(r.id); })}>
              <Pause size={15} />
            </button>
            <button className="btn-ghost !p-1.5 text-danger" aria-label={`Elimina ${r.title}`} title="Elimina" onClick={() => window.confirm(`Eliminare il promemoria «${r.title}»?`) && act(async () => { await remindersApi.remove(r.id); drop(r.id); })}>
              <Trash2 size={15} />
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <ReminderPanel
          target={{ date: editing.r.pageDate, title: editing.r.title }}
          existing={editing.r}
          anchor={editing.rect}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setData((d) => ({ reminders: (d?.reminders ?? []).map((x) => (x.id === saved.id ? saved : x)).sort((a, b) => a.nextTriggerAt.localeCompare(b.nextTriggerAt)) }));
            setEditing(null);
          }}
          onDeleted={(id) => {
            drop(id);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
