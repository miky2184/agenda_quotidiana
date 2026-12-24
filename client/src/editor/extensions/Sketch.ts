import { Extension, Node, mergeAttributes } from '@tiptap/core';
import { sketchSrc } from '../../lib/media';

export interface AgendaMediaStorage {
  /** Pulsanti della toolbar: foto, nota vocale, nuovo schizzo; clic su uno schizzo esistente. */
  onPhoto: (() => void) | null;
  onVoice: (() => void) | null;
  onSketch: ((sketchId: string | null) => void) | null;
}

declare module '@tiptap/core' {
  interface Storage {
    agendaMedia: AgendaMediaStorage;
  }
  interface Commands<ReturnType> {
    sketch: {
      insertSketch: (sketchId: string, v: number) => ReturnType;
      /** Nuova versione salvata: aggiorna l'anteprima (cambia l'URL dell'immagine). */
      refreshSketch: (sketchId: string, v: number) => ReturnType;
    };
  }
}

/** Collegamento tra la toolbar dell'editor e i pannelli della pagina (foto, voce, schizzo). */
export const AgendaMedia = Extension.create<object, AgendaMediaStorage>({
  name: 'agendaMedia',
  addStorage() {
    return { onPhoto: null, onVoice: null, onSketch: null };
  },
});


/**
 * Blocco schizzo negli appunti: anteprima SVG (generata dal server) su foglio a puntini,
 * tocco → editor a tutto schermo. Nel documento resta solo il riferimento allo schizzo.
 */
export const SketchNode = Node.create({
  name: 'sketch',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      sketchId: { default: null, parseHTML: (el) => el.getAttribute('data-sketch-id') },
      v: { default: 0, parseHTML: (el) => Number(el.getAttribute('data-v')) || 0 },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-sketch-id]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-sketch-id': node.attrs.sketchId, 'data-v': node.attrs.v, class: 'sketch-block' })];
  },

  addCommands() {
    return {
      insertSketch:
        (sketchId, v) =>
        ({ chain }) =>
          chain().focus().insertContent([{ type: 'sketch', attrs: { sketchId, v } }, { type: 'paragraph' }]).run(),
      refreshSketch:
        (sketchId, v) =>
        ({ tr, state, dispatch }) => {
          let found = false;
          state.doc.descendants((node, pos) => {
            if (node.type.name === 'sketch' && node.attrs.sketchId === sketchId) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, v });
              found = true;
            }
          });
          if (found && dispatch) dispatch(tr.setMeta('addToHistory', false));
          return found;
        },
    };
  },

  addNodeView() {
    return ({ node, editor }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'sketch-block';
      dom.contentEditable = 'false';
      dom.setAttribute('role', 'button');
      dom.setAttribute('aria-label', 'Schizzo: tocca per modificarlo');
      const img = document.createElement('img');
      img.alt = 'Schizzo';
      img.draggable = false;
      const fallback = document.createElement('span');
      fallback.className = 'sketch-fallback';
      fallback.textContent = 'Schizzo non disponibile offline';
      img.onerror = () => dom.classList.add('is-missing');
      img.onload = () => dom.classList.remove('is-missing');
      const setSrc = () => {
        img.src = sketchSrc(current.attrs.sketchId as string, current.attrs.v);
      };
      setSrc();
      dom.append(img, fallback);
      dom.addEventListener('click', (e) => {
        e.preventDefault();
        editor.storage.agendaMedia.onSketch?.(current.attrs.sketchId as string);
      });
      return {
        dom,
        update: (next) => {
          if (next.type.name !== 'sketch') return false;
          const changed = next.attrs.sketchId !== current.attrs.sketchId || next.attrs.v !== current.attrs.v;
          current = next;
          if (changed) setSrc();
          return true;
        },
        ignoreMutation: () => true,
        stopEvent: (e) => e.type === 'click',
      };
    };
  },
});
