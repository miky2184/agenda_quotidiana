import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { parseInline, toggleInline, type Marker } from '../lib/inlineFormat';

type Field = HTMLTextAreaElement | HTMLInputElement;

/**
 * Nota con **grassetto**, *corsivo* e ~~barrato~~ mostrati come stili, senza i simboli.
 * Solo elementi React: il testo viene sempre escapato. `renderText` formatta i pezzi di testo (es. #tag).
 */
export function FormattedText({ text, renderText }: { text: string; renderText?: (t: string, key: string) => ReactNode }) {
  return (
    <>
      {parseInline(text).map((s, i) => {
        let el: ReactNode = renderText ? renderText(s.text, String(i)) : s.text;
        if (s.strike) el = <s>{el}</s>;
        if (s.italic) el = <em className="fmt-em">{el}</em>;
        if (s.bold) el = <strong className="font-semibold">{el}</strong>;
        return <span key={i}>{el}</span>;
      })}
    </>
  );
}

/** Applica il simbolo alla selezione del campo e rimette la selezione sul testo formattato. */
function apply(el: Field, marker: Marker, setValue?: (v: string) => void) {
  const next = toggleInline(el.value, el.selectionStart ?? 0, el.selectionEnd ?? 0, marker);
  if (el.maxLength > 0 && next.value.length > el.maxLength) return;
  if (setValue) setValue(next.value);
  else el.value = next.value;
  el.focus();
  // Dopo il render del valore controllato, altrimenti React sposta il cursore in fondo.
  requestAnimationFrame(() => el.setSelectionRange(next.selStart, next.selEnd));
}

/** onKeyDown per ⌘/Ctrl+B, ⌘/Ctrl+I e ⌘/Ctrl+⇧+S. Restituisce true se ha gestito il tasto. */
export function formatKeyDown(e: KeyboardEvent<Field>, setValue?: (v: string) => void): boolean {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return false;
  const k = e.key.toLowerCase();
  const marker: Marker | null = !e.shiftKey && k === 'b' ? '**' : !e.shiftKey && k === 'i' ? '*' : e.shiftKey && k === 's' ? '~~' : null;
  if (!marker) return false;
  e.preventDefault();
  apply(e.currentTarget, marker, setValue);
  return true;
}

const BUTTONS: [Marker, string, string, string][] = [
  ['**', 'G', 'font-bold', 'Grassetto (⌘B)'],
  ['*', 'C', 'italic', 'Corsivo (⌘I)'],
  ['~~', 'S', 'line-through', 'Barrato (⌘⇧S)'],
];

/**
 * Barra G / C / S per una casella di testo semplice. Agisce sulla parte selezionata (anche a metà frase).
 * `setValue` per i campi controllati; senza, scrive direttamente nel campo (campi con defaultValue).
 */
export function FormatBar({ target, setValue, className = '' }: { target: RefObject<Field | null>; setValue?: (v: string) => void; className?: string }) {
  return (
    <div role="toolbar" aria-label="Formattazione" className={`flex items-center gap-0.5 ${className}`}>
      {BUTTONS.map(([marker, letter, style, label]) => (
        <button
          key={marker}
          type="button"
          aria-label={label}
          title={label}
          // pointerdown + preventDefault: il campo resta a fuoco e la selezione non si perde.
          onPointerDown={(e) => {
            e.preventDefault();
            if (target.current) apply(target.current, marker, setValue);
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && target.current) {
              e.preventDefault();
              apply(target.current, marker, setValue);
            }
          }}
          className="grid place-items-center h-7 min-w-7 px-1 rounded-md text-ink-soft hover:text-ink hover:bg-ink/5 transition-colors"
        >
          <span aria-hidden className={`font-body text-[15px] leading-none ${style}`}>{letter}</span>
        </button>
      ))}
    </div>
  );
}
