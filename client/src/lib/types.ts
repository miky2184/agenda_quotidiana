export interface Task {
  id: string;
  pageDate: string;
  title: string;
  isCompleted: boolean;
  position: number;
  sourceBlockId: string | null;
  rolledOverFrom: string | null;
  rolledOverTo: string | null;
  /** Data entro cui farla (dalla frase "entro …" per le #todo, a mano per le altre). */
  dueDate: string | null;
  /** Copia del giorno di un'attività ricorrente. */
  recurringId: string | null;
}

export interface CalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  allDay: boolean;
  color: string;
  calendar: string;
  /** Solo gli eventi creati nell'app: si aprono (e, se tuoi, si modificano). */
  eventId?: string;
  location?: string;
  owned?: boolean;
}

export interface Weather {
  code: number;
  min: number;
  max: number;
  city: string | null;
}

export interface DailyContext {
  saint: string | null;
  quote: { text: string; author: string } | null;
  weather: Weather | null;
  events: CalendarEvent[];
}

export interface CalendarFeed {
  id: string;
  name: string;
  icalUrl: string;
  color: string;
  lastSyncedAt: string | null;
}

export interface PMNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: PMNode[];
}

export interface QuotedBlock {
  blockId: string | null;
  node: PMNode;
  checked?: boolean;
}

export interface PageQuote {
  date: string;
  blocks: QuotedBlock[];
}

export interface PageMemory {
  backlinks: PageQuote[];
  onThisDay: Array<{ date: string; snippet: string }>;
}

/** Un giorno nel riepilogo delle viste settimana e mese (`/api/overview`). */
export interface OverviewDay {
  date: string;
  /** Prime righe degli appunti, senza #privato e senza le righe-attività. */
  snippet: string[];
  lines: number;
  photos: number;
  sketches: number;
  weather: { code: number; min: number | null; max: number | null } | null;
  tasks: { id: string; title: string; isCompleted: boolean; fromNotes: boolean; rolledOverTo: string | null; dueDate: string | null; recurring: boolean }[];
  events: (CalendarEvent & { continues: boolean })[];
  reminders: { id: string; title: string; at: string; critical: boolean; recurring: boolean }[];
}
