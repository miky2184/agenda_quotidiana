import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Popover minimale: apertura al click, chiusura con click esterno o Esc. */
export function Popover({ trigger, children, align = 'right' }: {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div className={`absolute z-40 mt-2 ${align === 'right' ? 'right-0' : 'left-0'} sheet p-3 min-w-56`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
