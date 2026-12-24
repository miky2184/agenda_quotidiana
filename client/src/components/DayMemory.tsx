import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowRight, CalendarDays, FolderOpen, History, Link2 } from 'lucide-react';
import type { Editor } from '@tiptap/react';
import type { PageMemory } from '../lib/types';
import type { ChipTarget } from '../editor/extensions/TagHighlight';
import { parseISODate } from '../lib/dates';
import { BlockView } from './BlockView';

const fmtFull = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtDayMonth = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });

/** "In questo giorno": cosa avevi scritto lo stesso giorno negli anni passati (solo se c'è qualcosa). */
export function OnThisDay({ items, year }: { items: PageMemory['onThisDay']; year: number }) {
  if (!items.length) return null;
  return (
    <aside className="mb-6 rounded-lg border border-rule/80 px-4 py-3" aria-label="In questo giorno">
      <h3 className="section-label flex items-center gap-1.5 mb-2"><History size={13} /> In questo giorno</h3>
      <ul className="space-y-2.5">
        {items.map((i) => {
          const ago = year - Number(i.date.slice(0, 4));
          return (
            <li key={i.date}>
              <Link to={`/day/${i.date}`} className="block group">
                <span className="text-[11px] text-ink-soft">
                  {ago === 1 ? 'Un anno fa' : `${ago} anni fa`} · {i.date.slice(0, 4)}
                </span>
                <span className="block text-sm font-body italic text-ink line-clamp-3 group-hover:text-accent">{i.snippet}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

/** Footer della pagina Appunti: i giorni che citano questa data con [[YYYY-MM-DD]]. */
export function Backlinks({ items }: { items: PageMemory['backlinks'] }) {
  if (!items.length) return null;
  return (
    <footer className="px-6 sm:px-9 py-5 border-t border-rule" aria-label="Citata il">
      <h3 className="section-label flex items-center gap-1.5 mb-3"><Link2 size={13} /> Citata il…</h3>
      <ul className="space-y-3">
        {items.map((b) => (
          <li key={b.date} className="grid grid-cols-[auto_1fr] gap-x-3">
            <Link to={`/day/${b.date}`} className="text-sm font-semibold text-accent whitespace-nowrap hover:underline">
              {fmtFull.format(parseISODate(b.date)!)}
            </Link>
            <div className="text-sm text-ink space-y-1 min-w-0">
              {b.blocks.map((blk, i) => (
                <BlockView key={blk.blockId ?? i} block={blk} />
              ))}
            </div>
          </li>
        ))}
      </ul>
    </footer>
  );
}

/**
 * Pillola d'azione sopra un #tag, una @persona o un [[collegamento]] toccato nell'editor:
 * il tocco lascia il cursore dove serve, la pillola apre il Dossier o la data.
 */
export function ChipPill({ editor }: { editor: Editor | null }) {
  const navigate = useNavigate();
  const [state, setState] = useState<{ target: ChipTarget; rect: DOMRect } | null>(null);

  useEffect(() => {
    if (!editor) return;
    const go = (t: ChipTarget) =>
      navigate(t.kind === 'date' ? `/day/${t.value}` : `/dossier/${t.kind}/${encodeURIComponent(t.value)}`);
    editor.storage.tagHighlight.onChipClick = (target, rect, direct) => (direct ? go(target) : setState({ target, rect }));
    const hide = () => setState(null);
    editor.on('update', hide);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      editor.storage.tagHighlight.onChipClick = null;
      editor.off('update', hide);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [editor, navigate]);

  useEffect(() => {
    if (!state) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.chip-pill')) setState(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setState(null);
    const t = window.setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    document.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [state]);

  if (!state) return null;
  const { target, rect } = state;
  const d = target.kind === 'date' ? parseISODate(target.value) : null;
  const label =
    target.kind === 'date' ? (d ? `Vai a ${fmtDayMonth.format(d)}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ''}` : 'Vai alla data')
      : `Dossier ${target.kind === 'tag' ? '#' : '@'}${target.value}`;
  const Icon = target.kind === 'date' ? CalendarDays : FolderOpen;
  const top = rect.top > 48 ? rect.top - 40 : rect.bottom + 8;
  return (
    <button
      type="button"
      className="chip-pill"
      style={{ top, left: Math.max(8, Math.min(rect.left, window.innerWidth - 260)) }}
      onClick={() => navigate(target.kind === 'date' ? `/day/${target.value}` : `/dossier/${target.kind}/${encodeURIComponent(target.value)}`)}
    >
      <Icon size={14} /> {label} <ArrowRight size={13} />
    </button>
  );
}
