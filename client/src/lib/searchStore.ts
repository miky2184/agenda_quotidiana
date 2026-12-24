import { useSyncExternalStore } from 'react';

/** Apertura della modale di ricerca (Cmd/Ctrl+K o icona nell'header). */
let open = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const searchStore = {
  open() {
    open = true;
    emit();
  },
  close() {
    open = false;
    emit();
  },
  get: () => open,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export const useSearchOpen = () => useSyncExternalStore(searchStore.subscribe, searchStore.get, searchStore.get);
