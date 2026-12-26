import { api } from './api';

/** Liste condivise (spesa, desideri…): tipi e chiamate verso /api/lists. */

export interface ListMember {
  id: string;
  displayName: string;
}

export interface ListSummary {
  id: string;
  name: string;
  icon: string;
  ownerId: string;
  isOwner: boolean;
  /** #tag personale che porta le righe degli appunti in questa lista (senza "#"). */
  myTag: string | null;
  openCount: number;
  members: ListMember[];
  /** Niente notifiche quando gli altri aggiungono voci. */
  muted?: boolean;
}

export interface ListItem {
  id: string;
  title: string;
  quantity: string;
  note: string;
  isChecked: boolean;
  checkedAt: string | null;
  checkedBy: string | null;
  createdBy: string | null;
  sourceUserId: string | null;
  sourceDate: string | null;
  sourceBlockId: string | null;
  /** Voce che viene da un link salvato in Da leggere (con il #tag della lista nella nota). */
  url?: string | null;
  sourceLinkId?: string | null;
  position: number;
}

export interface ListDetail {
  list: ListSummary;
  items: ListItem[];
}

export const LIST_ICONS = ['🛒', '🎁', '🏠', '💊', '📚', '🎄', '✈️', '🧰', '🐾', '📝'];

const base = (id: string) => `/api/lists/${id}`;

export const listsApi = {
  family: () => api<{ users: ListMember[] }>('/api/family'),
  create: (name: string, icon: string) => api<{ list: ListSummary }>('/api/lists', { body: { name, icon } }),
  update: (id: string, patch: { name?: string; icon?: string }) => api<{ list: ListSummary }>(base(id), { method: 'PATCH', body: patch }),
  remove: (id: string) => api(base(id), { method: 'DELETE' }),
  leave: (id: string) => api(`${base(id)}/leave`, { method: 'POST', body: {} }),
  setMembers: (id: string, userIds: string[]) => api<{ list: ListSummary }>(`${base(id)}/members`, { method: 'PUT', body: { userIds } }),
  setMuted: (id: string, muted: boolean) => api<{ muted: boolean }>(`${base(id)}/muted`, { method: 'PUT', body: { muted } }),
  setTag: (id: string, tag: string | null) => api<ListDetail>(`${base(id)}/tag`, { method: 'PUT', body: { tag } }),
  addItem: (id: string, item: { title: string; quantity?: string; note?: string }) => api<{ item: ListItem }>(`${base(id)}/items`, { body: item }),
  updateItem: (id: string, itemId: string, patch: Partial<Pick<ListItem, 'title' | 'quantity' | 'note' | 'isChecked'>>) =>
    api<{ item: ListItem }>(`${base(id)}/items/${itemId}`, { method: 'PATCH', body: patch }),
  removeItem: (id: string, itemId: string) => api(`${base(id)}/items/${itemId}`, { method: 'DELETE' }),
  clearChecked: (id: string) => api<{ cleared: number }>(`${base(id)}/clear-checked`, { method: 'POST', body: {} }),
};

/**
 * "2 latte", "500g farina", "3x yogurt" → quantità a parte; altrimenti tutto è il titolo.
 */
export function splitQuantity(text: string): { title: string; quantity: string } {
  const t = text.trim();
  const m = /^(\d+(?:[.,]\d+)?\s?(?:x|pz|kg|g|gr|hg|l|lt|ml|cl|conf)?)\s+(.+)$/iu.exec(t);
  if (m && m[2]!.trim()) return { quantity: m[1]!.replace(/\s+/g, ''), title: m[2]!.trim() };
  return { title: t, quantity: '' };
}

/** Ordine della lista: da prendere per posizione, poi i presi dal più recente. */
export function sortItems(items: ListItem[]): ListItem[] {
  return [...items].sort((a, b) => {
    if (a.isChecked !== b.isChecked) return a.isChecked ? 1 : -1;
    if (a.isChecked) return (b.checkedAt ?? '').localeCompare(a.checkedAt ?? '');
    return a.position - b.position;
  });
}
