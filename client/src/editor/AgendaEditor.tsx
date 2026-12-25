import { useEffect } from 'react';
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { BlockId, BLOCK_ID_META, assignBlockIds } from './extensions/BlockId';
import { TimeStamp } from './extensions/TimeStamp';
import { TagHighlight } from './extensions/TagHighlight';
import { TagSuggestion } from './extensions/TagSuggestion';
import { TodoBadge } from './extensions/TodoBadge';
import { DateLinkSuggestion } from './extensions/DateLinkSuggestion';
import { ReminderBadge } from './extensions/ReminderBadge';
import { NoPrintMarker } from './extensions/NoPrintMarker';
import { AgendaMedia, SketchNode } from './extensions/Sketch';
import { PlaceMark } from './extensions/Place';

interface Props {
  content: JSONContent;
  onChange: (doc: JSONContent) => void;
  onReady?: (editor: Editor | null) => void;
  onFocusChange?: (focused: boolean) => void;
}

/**
 * Foglio "Appunti". Il contenuto iniziale viene caricato una sola volta per giornata
 * (il componente è montato con key = data); da lì in poi l'editor è la fonte di verità.
 */
export function AgendaEditor({ content, onChange, onReady, onFocusChange }: Props) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true, linkOnPaste: true },
      }),
      TaskList,
      TaskItem.configure({
        nested: true,
        a11y: { checkboxLabel: (node, checked) => `${checked ? 'Completata' : 'Da fare'}: ${node.textContent || 'voce senza testo'}` },
      }),
      Placeholder.configure({ placeholder: 'Scrivi qui i tuoi appunti…  #tag · @persone · [[data · /ora' }),
      BlockId,
      TimeStamp,
      TagHighlight,
      TagSuggestion,
      TodoBadge,
      DateLinkSuggestion,
      ReminderBadge,
      NoPrintMarker,
      AgendaMedia,
      SketchNode,
      PlaceMark,
    ],
    content,
    autofocus: false,
    editorProps: {
      attributes: {
        class: 'agenda-editor-content',
        spellcheck: 'true',
        lang: 'it',
        'aria-label': 'Appunti del giorno',
        autocapitalize: 'sentences',
      },
    },
    onCreate: ({ editor }) => {
      // Contenuti storici o appena creati: assegna i blockId mancanti senza contarlo come modifica.
      const tr = assignBlockIds(editor.state);
      if (tr) editor.view.dispatch(tr);
    },
    onUpdate: ({ editor, transaction }) => {
      // L'assegnazione iniziale dei blockId (onCreate) non è una modifica dell'utente.
      if (transaction.getMeta(BLOCK_ID_META)) return;
      onChange(editor.getJSON());
    },
    onFocus: () => onFocusChange?.(true),
    onBlur: () => onFocusChange?.(false),
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
  });

  useEffect(() => {
    onReady?.(editor);
    return () => onReady?.(null);
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps

  return <EditorContent editor={editor} className="agenda-editor" />;
}
