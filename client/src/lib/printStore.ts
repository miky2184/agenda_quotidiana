import { useSyncExternalStore } from 'react';

export type PrintScope = 'day' | 'week' | 'month' | 'custom' | 'dossier';

export interface PrintPreset {
  scope?: PrintScope;
  /** Giorno di riferimento per Oggi / Settimana / Mese (default: pagina aperta o oggi). */
  date?: string;
  from?: string;
  to?: string;
  dossier?: { kind: 'tag' | 'mention'; name: string };
}

/** Pannello opzioni di stampa (Cmd/Ctrl+P, header, Libreria, Dossier). */
let state: PrintPreset | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const printStore = {
  open(preset: PrintPreset = {}) {
    state = preset;
    emit();
  },
  close() {
    state = null;
    emit();
  },
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export const usePrintDialog = () => useSyncExternalStore(printStore.subscribe, printStore.get, printStore.get);

export interface PrintOptions {
  events: boolean;
  tasks: boolean;
  photos: boolean;
  cover: boolean;
  skipEmpty: boolean;
}

export const DEFAULT_OPTIONS: PrintOptions = { events: true, tasks: true, photos: true, cover: true, skipEmpty: true };
const KEY = 'agenda:print-options';

export function loadOptions(): PrintOptions {
  try {
    return { ...DEFAULT_OPTIONS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PrintOptions>) };
  } catch {
    return DEFAULT_OPTIONS;
  }
}

export const saveOptions = (o: PrintOptions) => localStorage.setItem(KEY, JSON.stringify(o));

export const MAX_PRINT_DAYS = 366;
export const MOBILE_WARN_DAYS = 60;

/** Giorni tra due date YYYY-MM-DD, estremi inclusi. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}
