import { useCallback, useEffect } from 'react';
import { api } from '../lib/api';
import { useCachedApi } from '../lib/cache';
import { syncNow } from '../lib/syncNow';
import { useLiveEvents } from '../lib/live';
import type { OverviewDay } from '../lib/types';

interface Overview {
  from: string;
  to: string;
  days: OverviewDay[];
}

/**
 * Riepilogo di più giorni (viste settimana e mese): copia locale subito, poi rete.
 * Si aggiorna al ritorno sulla scheda e col tasto sync; spuntare un'attività è immediato.
 */
export function useOverview(from: string | null, to: string | null) {
  const { data, setData, error, offline, refresh } = useCachedApi<Overview>(from && to ? `/api/overview?from=${from}&to=${to}` : null);

  useEffect(() => {
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 30_000) return;
      last = Date.now();
      void refresh().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    const off = syncNow.register(async () => {
      await api('/api/calendar/sync', { method: 'POST', body: {} }).catch(() => {});
      last = Date.now();
      await refresh();
    });
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      off();
    };
  }, [refresh]);

  // In tempo reale: appunti, attività, promemoria o foto cambiati su un altro dispositivo.
  useLiveEvents(
    (ev) =>
      ev.type === 'resync' || ev.type === 'tasks' || ev.type === 'reminders' || ev.type === 'photos' ||
      (ev.type === 'page' && !!from && !!to && !!ev.date && ev.date >= from && ev.date <= to),
    () => void refresh().catch(() => {}),
    1500,
  );

  const patchTask = useCallback(
    (taskId: string, isCompleted: boolean) =>
      setData((d) =>
        d ? { ...d, days: d.days.map((day) => ({ ...day, tasks: day.tasks.map((t) => (t.id === taskId ? { ...t, isCompleted } : t)) })) } : d,
      ),
    [setData],
  );

  /** Spunta (o toglie la spunta): subito a schermo, annullata se il server non risponde. */
  const toggleTask = useCallback(
    async (taskId: string, isCompleted: boolean) => {
      patchTask(taskId, isCompleted);
      try {
        await api(`/api/tasks/${taskId}`, { method: 'PATCH', body: { isCompleted } });
      } catch (e) {
        patchTask(taskId, !isCompleted);
        throw e;
      }
    },
    [patchTask],
  );

  return { days: data?.days ?? null, error, offline, refresh, toggleTask };
}
