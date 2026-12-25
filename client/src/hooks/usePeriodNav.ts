import { useEffect, useRef, type TouchEvent } from 'react';

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/**
 * Sfogliare un periodo (settimana, mese): frecce ← → e "t" per tornare a oggi da tastiera,
 * swipe orizzontale sul telefono. Restituisce i gestori touch da mettere sul contenitore.
 */
export function usePeriodNav(prev: () => void, next: () => void, today: () => void) {
  const fns = useRef({ prev, next, today });
  fns.current = { prev, next, today };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.querySelector('[role="dialog"]')) return;
      if (e.key === 'ArrowLeft') fns.current.prev();
      else if (e.key === 'ArrowRight') fns.current.next();
      else if (e.key === 't' || e.key === 'T') fns.current.today();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  return {
    onTouchStart: (e: TouchEvent) => {
      const t = e.touches[0]!;
      touch.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
    },
    onTouchEnd: (e: TouchEvent) => {
      const start = touch.current;
      touch.current = null;
      if (!start) return;
      const t = e.changedTouches[0]!;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dx) > 70 && Math.abs(dy) < 50 && Date.now() - start.t < 600) (dx < 0 ? fns.current.next : fns.current.prev)();
    },
  };
}
