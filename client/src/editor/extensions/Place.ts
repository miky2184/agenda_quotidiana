import { Mark, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Place, PlaceAttrs } from '../../lib/places';

export interface PlaceStorage {
  /** Tasto 📍 della toolbar: apre la ricerca dei luoghi (gestita dalla pagina del giorno). */
  openPicker: (() => void) | null;
  /** Tocco su un luogo nel testo. */
  onPlaceClick: ((place: PlaceAttrs & { name: string }, rect: DOMRect) => void) | null;
}

declare module '@tiptap/core' {
  interface Storage {
    place: PlaceStorage;
  }
  interface Commands<ReturnType> {
    place: {
      insertPlace: (place: Place) => ReturnType;
    };
  }
}

const num = (v: string | null) => (v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/**
 * Luogo negli appunti: il nome resta testo normale (ricerca, AI, stampa lo leggono così com'è),
 * il mark porta id, indirizzo e coordinate per aprirlo in Mappe anche offline.
 */
export const PlaceMark = Mark.create<object, PlaceStorage>({
  name: 'place',
  inclusive: false,
  excludes: 'place',

  addStorage() {
    return { openPicker: null, onPlaceClick: null };
  },

  addAttributes() {
    return {
      placeId: { default: null, parseHTML: (el) => el.getAttribute('data-place-id'), renderHTML: (a) => ({ 'data-place-id': a.placeId }) },
      address: { default: '', parseHTML: (el) => el.getAttribute('data-address') ?? '', renderHTML: (a) => (a.address ? { 'data-address': a.address } : {}) },
      category: { default: '', parseHTML: (el) => el.getAttribute('data-category') ?? '', renderHTML: (a) => (a.category ? { 'data-category': a.category } : {}) },
      lat: { default: null, parseHTML: (el) => num(el.getAttribute('data-lat')), renderHTML: (a) => (a.lat != null ? { 'data-lat': String(a.lat) } : {}) },
      lon: { default: null, parseHTML: (el) => num(el.getAttribute('data-lon')), renderHTML: (a) => (a.lon != null ? { 'data-lon': String(a.lon) } : {}) },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-place-id]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'place-chip' }), 0];
  },

  addCommands() {
    return {
      insertPlace:
        (place) =>
        ({ commands }) =>
          commands.insertContent([
              {
                type: 'text',
                text: place.name,
                marks: [{ type: 'place', attrs: { placeId: place.id, address: place.address, category: place.category, lat: place.lat, lon: place.lon } }],
              },
              { type: 'text', text: ' ' },
            ]),
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: new PluginKey('placeClick'),
        props: {
          handleClick: (_view, _pos, event) => {
            const el = (event.target as HTMLElement).closest?.<HTMLElement>('.place-chip[data-place-id]');
            if (!el || !storage.onPlaceClick) return false;
            // Tutto il luogo (anche se spezzato da grassetto/corsivo): i nodi vicini con lo stesso id.
            const id = el.dataset.placeId!;
            let name = el.textContent ?? '';
            for (let n = el.previousElementSibling; n instanceof HTMLElement && n.dataset.placeId === id; n = n.previousElementSibling) name = n.textContent + name;
            for (let n = el.nextElementSibling; n instanceof HTMLElement && n.dataset.placeId === id; n = n.nextElementSibling) name += n.textContent;
            storage.onPlaceClick(
              { placeId: id, name: name.trim(), address: el.dataset.address ?? '', category: el.dataset.category ?? '', lat: num(el.dataset.lat ?? null), lon: num(el.dataset.lon ?? null) },
              el.getBoundingClientRect(),
            );
            return false; // il cursore resta dove si è toccato: si continua a scrivere
          },
        },
      }),
    ];
  },
});
