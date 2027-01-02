import { useEffect, useState, type ReactNode } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { Bell, Clock, Heading2, ImagePlus, List, ListChecks, MapPin, Mic, PencilLine, Redo2, Undo2 } from 'lucide-react';
import { openReminderForSelection } from './extensions/ReminderBadge';

interface Props {
  editor: Editor;
  variant: 'inline' | 'keyboard';
  /** Senza promemoria, luoghi e media (editor dei modelli di pagina). */
  simple?: boolean;
}

function Btn({
  label,
  active,
  onPress,
  onClickOnly,
  children,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
  /** Azione sul click (non sul pointerdown): serve per aprire il selettore file o il microfono su iOS. */
  onClickOnly?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      // pointerdown + preventDefault: il focus resta nell'editor (la tastiera iOS non si chiude).
      onPointerDown={(e) => {
        e.preventDefault();
        if (!onClickOnly) onPress();
      }}
      onClick={onClickOnly ? onPress : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPress();
        }
      }}
      className={`grid place-items-center h-9 min-w-9 px-1.5 rounded-md transition-colors ${
        active ? 'bg-accent/12 text-accent' : 'text-ink-soft hover:text-ink hover:bg-ink/5'
      }`}
    >
      {children}
    </button>
  );
}

export function EditorToolbar({ editor, variant, simple = false }: Props) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      h2: e.isActive('heading', { level: 2 }),
      bullet: e.isActive('bulletList'),
      task: e.isActive('taskList'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const c = () => editor.chain().focus();
  const size = variant === 'keyboard' ? 20 : 17;

  return (
    <div role="toolbar" aria-label="Formattazione" className="flex items-center gap-0.5 shrink-0">
      {/* G / C / S: agiscono sul testo selezionato (anche a metà frase) o sul testo che si scrive dopo. */}
      <Btn label="Grassetto (⌘B)" active={s.bold} onPress={() => c().toggleBold().run()}><Letter size={size} className="font-bold">G</Letter></Btn>
      <Btn label="Corsivo (⌘I)" active={s.italic} onPress={() => c().toggleItalic().run()}><Letter size={size} className="italic">C</Letter></Btn>
      <Btn label="Barrato (⌘⇧S)" active={s.strike} onPress={() => c().toggleStrike().run()}><Letter size={size} className="line-through">S</Letter></Btn>
      {variant === 'inline' && (
        <Btn label="Titoletto" active={s.h2} onPress={() => c().toggleHeading({ level: 2 }).run()}><Heading2 size={size} /></Btn>
      )}
      <Btn label="Elenco puntato" active={s.bullet} onPress={() => c().toggleBulletList().run()}><List size={size} /></Btn>
      <Btn label="Checkbox" active={s.task} onPress={() => c().toggleTaskList().run()}><ListChecks size={size} /></Btn>
      <Btn label="Orario (/ora)" onPress={() => editor.commands.insertTime()}><Clock size={size} /></Btn>
      {!simple && (
        <>
          <Btn label="Promemoria per questa riga" onPress={() => openReminderForSelection(editor)}><Bell size={size} /></Btn>
          <Btn label="Luogo" onClickOnly onPress={() => editor.storage.place.openPicker?.()}><MapPin size={size} /></Btn>
          <MediaButtons editor={editor} size={size} />
        </>
      )}
      {variant === 'inline' && (
        <>
          <span className="w-px h-5 bg-rule mx-1" aria-hidden />
          <Btn label="Annulla" onPress={() => s.canUndo && c().undo().run()}><Undo2 size={size} /></Btn>
          <Btn label="Ripristina" onPress={() => s.canRedo && c().redo().run()}><Redo2 size={size} /></Btn>
        </>
      )}
    </div>
  );
}

/** Lettera della barra G/C/S, in serif come il foglio. */
function Letter({ size, className, children }: { size: number; className: string; children: ReactNode }) {
  return (
    <span aria-hidden className={`font-body leading-none ${className}`} style={{ fontSize: size + 1 }}>
      {children}
    </span>
  );
}

/** Nota vocale, foto e schizzo (gestiti dalla pagina del giorno tramite lo storage dell'editor). */
export function MediaButtons({ editor, size }: { editor: Editor; size: number }) {
  const media = editor.storage.agendaMedia;
  return (
    <>
      <Btn label="Nota vocale" onClickOnly onPress={() => media.onVoice?.()}><Mic size={size} /></Btn>
      <Btn label="Foto" onClickOnly onPress={() => media.onPhoto?.()}><ImagePlus size={size} /></Btn>
      <Btn label="Schizzo" onClickOnly onPress={() => media.onSketch?.(null)}><PencilLine size={size} /></Btn>
    </>
  );
}

/**
 * Distanza fra il fondo del layout viewport e il bordo superiore della tastiera virtuale.
 * Su iOS la tastiera non ridimensiona il layout: si legge da visualViewport.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return inset;
}

/** Mini-toolbar ancorata sopra la tastiera virtuale (iPhone / iPad portrait). */
export function KeyboardToolbar({ editor }: { editor: Editor }) {
  const inset = useKeyboardInset();
  return (
    <div
      className="fixed inset-x-0 z-50 border-t border-rule bg-paper/95 backdrop-blur px-2 py-1 overflow-x-auto overscroll-x-contain"
      style={{ bottom: inset, paddingBottom: inset ? 4 : 'max(4px, env(safe-area-inset-bottom))' }}
    >
      {/* Su iPhone stretti la barra scorre in orizzontale invece di andare a capo. */}
      <div className="w-max mx-auto">
        <EditorToolbar editor={editor} variant="keyboard" />
      </div>
    </div>
  );
}
