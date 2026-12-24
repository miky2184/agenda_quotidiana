import { useState } from 'react';
import { useCachedApi } from '../lib/cache';
import { Link } from 'react-router';
import { ArrowDownToLine, BellRing } from 'lucide-react';
import { PageShell } from '../components/PageShell';
import { shortDate } from '../components/DayTasks';
import { api, ApiError } from '../lib/api';
import type { Task } from '../lib/types';
import { parseISODate, todayISO, weekdayName } from '../lib/dates';

type Tab = 'open' | 'reminders';

/** To-Do & Promemoria: tutte le attività aperte su tutta la storia. */
export function TodosPage() {
  const [tab, setTab] = useState<Tab>('open');
  return (
    <PageShell title="To-Do & Promemoria">
      <div role="tablist" className="flex gap-1 mb-4 border-b border-rule">
        {([
          ['open', 'Tutte le attività aperte'],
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
      {tab === 'open' ? <OpenTasks /> : (
        <div className="sheet p-10 text-center">
          <BellRing className="mx-auto text-accent" aria-hidden />
          <p className="mt-3 font-body italic text-ink-soft">I promemoria con notifica push arriveranno nella Fase 6.</p>
        </div>
      )}
    </PageShell>
  );
}

function OpenTasks() {
  const { data, setData, error: loadError } = useCachedApi<{ tasks: Task[] }>('/api/tasks/open');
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

  const groups = new Map<string, Task[]>();
  for (const t of tasks) groups.set(t.pageDate, [...(groups.get(t.pageDate) ?? []), t]);

  return (
    <div className="space-y-3">
      {error && <p className="text-danger text-sm" role="alert">{error}</p>}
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
            <ul className="space-y-1">
              {list.map((t) => (
                <li key={t.id} className="flex items-start gap-2.5 group">
                  <input type="checkbox" className="task-check mt-[3px]" checked={false} onChange={() => complete(t)} aria-label={`Completa: ${t.title}`} />
                  <span className="flex-1 text-sm text-ink break-words">
                    {t.title}
                    {t.sourceBlockId && <span className="ml-1.5 tag-chip text-[11px]">#todo</span>}
                  </span>
                  {date < today && (
                    <button className="btn-ghost !p-1 text-ink-soft" title="Sposta a oggi" aria-label={`Sposta a oggi: ${t.title}`} onClick={() => bringToToday(t)}>
                      <ArrowDownToLine size={15} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

const byDate = (a: Task, b: Task) => a.pageDate.localeCompare(b.pageDate) || a.position - b.position;
