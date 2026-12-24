export interface Task {
  id: string;
  pageDate: string;
  title: string;
  isCompleted: boolean;
  position: number;
  sourceBlockId: string | null;
  rolledOverFrom: string | null;
  rolledOverTo: string | null;
}

export interface CalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  allDay: boolean;
  color: string;
  calendar: string;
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
