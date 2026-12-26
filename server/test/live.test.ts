import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanClientId,
  closeAll,
  connectionCount,
  dropSession,
  MAX_CONNECTIONS_PER_USER,
  ownerEventFor,
  publish,
  subscribe,
  type LiveConnection,
} from '../src/services/live.js';

function conn(userId: string, clientId: string | null = null, sessionHash = 's1') {
  const received: string[] = [];
  let closed = false;
  let off: (() => void) | null = null;
  const c: LiveConnection = {
    userId,
    clientId,
    sessionHash,
    send: (chunk) => received.push(chunk),
    close: () => {
      closed = true;
      off?.();
    },
  };
  off = subscribe(c);
  return { c, received, get closed() { return closed; }, off: () => off?.() };
}

afterEach(() => closeAll());

describe('canale degli aggiornamenti', () => {
  it('avvisa solo gli utenti indicati, tranne la scheda da cui arriva la modifica', () => {
    const a1 = conn('anna', 'tab-anna-1');
    const a2 = conn('anna', 'tab-anna-2');
    const m = conn('miky', 'tab-miky-1');
    expect(publish(['anna'], { type: 'page', date: '2026-12-26' }, 'tab-anna-1')).toBe(1);
    expect(a1.received).toEqual([]);
    expect(a2.received).toEqual([`event: change\ndata: {"type":"page","date":"2026-12-26"}\n\n`]);
    expect(m.received).toEqual([]);
    // Lista condivisa: entrambi, una volta sola anche se l'utente è ripetuto.
    publish(['anna', 'miky', 'anna'], { type: 'lists', listId: 'l1' });
    expect(a1.received).toHaveLength(1);
    expect(a2.received).toHaveLength(2);
    expect(m.received).toHaveLength(1);
  });

  it('connessioni contate, limitate per utente e chiuse al logout', () => {
    const conns = Array.from({ length: MAX_CONNECTIONS_PER_USER }, (_, i) => conn('anna', `tab-${i}-xxxx`, i === 0 ? 'logout' : 's1'));
    expect(connectionCount()).toEqual({ connections: MAX_CONNECTIONS_PER_USER, users: 1 });
    expect(subscribe({ userId: 'anna', clientId: null, sessionHash: 's1', send: () => {}, close: () => {} })).toBeNull();
    dropSession('logout');
    expect(conns[0]!.closed).toBe(true);
    expect(conns[1]!.closed).toBe(false);
    expect(connectionCount().connections).toBe(MAX_CONNECTIONS_PER_USER - 1);
    closeAll();
    expect(connectionCount()).toEqual({ connections: 0, users: 0 });
  });

  it('una connessione che non risponde più non ferma le altre', () => {
    const broken: LiveConnection = { userId: 'anna', clientId: null, sessionHash: 's', send: () => { throw new Error('chiusa'); }, close: () => {} };
    const off = subscribe(broken);
    const ok = conn('anna');
    expect(publish(['anna'], { type: 'tasks' })).toBe(1);
    expect(ok.received).toHaveLength(1);
    off?.();
  });

  it('modifiche riconosciute dalla rotta', () => {
    expect(ownerEventFor('PATCH', '/api/tasks/:id')).toBe('tasks');
    expect(ownerEventFor('POST', '/api/tasks/carryover')).toBe('tasks');
    expect(ownerEventFor('DELETE', '/api/reminders/:id')).toBe('reminders');
    expect(ownerEventFor('POST', '/api/attachments')).toBe('photos');
    expect(ownerEventFor('GET', '/api/tasks/open')).toBeNull();
    expect(ownerEventFor('PUT', '/api/pages/:date')).toBeNull(); // avviso proprio, con il giorno
    expect(ownerEventFor('POST', undefined)).toBeNull();
  });

  it('identificativo della scheda: solo un formato sicuro', () => {
    expect(cleanClientId('3f1c2a9e-5b7d-4c1e-9a2b-1234567890ab')).toBe('3f1c2a9e-5b7d-4c1e-9a2b-1234567890ab');
    expect(cleanClientId('corto')).toBeNull();
    expect(cleanClientId('x\ny-zzzzzzzz')).toBeNull();
    expect(cleanClientId(['a'])).toBeNull();
  });
});
