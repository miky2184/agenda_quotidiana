import { useEffect, useState } from 'react';
import { Bell, BellOff, Send, Smartphone, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { currentSubscription, disablePush, enablePush, pushSupport } from '../lib/push';

interface Device {
  id: string;
  endpoint: string;
  label: string;
  createdAt: string;
}

interface NotifyState {
  telegramConfigured: boolean;
  telegramChatId: string | null;
  notifyEmail: string | null;
  smtpAvailable: boolean;
  dueDigestTime: string | null;
  notifyLists: boolean;
}

const fmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

/** Notifiche push (consenso esplicito, multi-dispositivo) e canale di riserva Telegram / email. */
export function NotificationsPanel() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [thisEndpoint, setThisEndpoint] = useState<string | null>(null);
  const [notify, setNotify] = useState<NotifyState | null>(null);
  const [token, setToken] = useState('');
  const [chatId, setChatId] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const support = pushSupport();

  const load = async () => {
    const [d, n, sub] = await Promise.all([
      api<{ devices: Device[] }>('/api/push/devices').catch(() => ({ devices: [] })),
      api<NotifyState>('/api/settings/notifications').catch(() => null),
      currentSubscription().catch(() => null),
    ]);
    setDevices(d.devices);
    setThisEndpoint(sub?.endpoint ?? null);
    if (n) {
      setNotify(n);
      setChatId(n.telegramChatId ?? '');
      setEmail(n.notifyEmail ?? '');
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const run = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ ok: true, text });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError || e instanceof Error ? e.message : 'Operazione non riuscita' });
    } finally {
      setBusy(null);
    }
  };

  const saveAuto = (patch: Partial<Pick<NotifyState, 'dueDigestTime' | 'notifyLists'>>) =>
    run('auto', async () => {
      setNotify(await api<NotifyState>('/api/settings/notifications', { method: 'PATCH', body: patch }));
    });

  const thisEnabled = !!thisEndpoint && !!devices?.some((d) => d.endpoint === thisEndpoint);

  return (
    <section className="sheet p-6">
      <h2 className="font-display text-lg text-accent">Notifiche</h2>
      <p className="mt-1 text-sm text-ink-soft">I promemoria arrivano come notifiche su ogni dispositivo abilitato. Toccandole si apre il giorno giusto.</p>

      <div className="mt-4 rounded-lg border border-rule p-3">
        {support === 'ios-install' ? (
          <p className="text-sm text-ink">
            Su iPhone e iPad le notifiche funzionano dall’app installata: in Safari tocca <strong>Condividi → Aggiungi alla schermata Home</strong>, poi apri l’Agenda da lì e torna qui.
          </p>
        ) : support === 'unsupported' ? (
          <p className="text-sm text-ink-soft">Questo browser non supporta le notifiche push.</p>
        ) : support === 'denied' ? (
          <p className="text-sm text-ink-soft">Le notifiche sono bloccate per questo sito: riattivale dalle impostazioni del browser o del sistema.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-ink flex-1 min-w-[12rem]">
              {thisEnabled ? 'Notifiche attive su questo dispositivo.' : 'Notifiche non attive su questo dispositivo.'}
            </span>
            {thisEnabled ? (
              <>
                <button
                  className="btn-ghost text-sm flex items-center gap-1.5"
                  disabled={busy !== null}
                  onClick={() =>
                    run('test', async () => {
                      const r = await api<{ delivered: number }>('/api/push/test', { method: 'POST' });
                      return r.delivered ? `Notifica di prova inviata a ${r.delivered} ${r.delivered === 1 ? 'dispositivo' : 'dispositivi'}.` : 'Nessun dispositivo ha ricevuto la prova.';
                    })
                  }
                >
                  <Send size={15} /> Prova
                </button>
                <button
                  className="btn-ghost text-sm flex items-center gap-1.5"
                  disabled={busy !== null}
                  onClick={() => run('off', async () => { await disablePush(); await load(); return 'Notifiche disattivate su questo dispositivo.'; })}
                >
                  <BellOff size={15} /> Disattiva
                </button>
              </>
            ) : (
              <button
                className="btn-primary text-sm flex items-center gap-1.5"
                disabled={busy !== null}
                onClick={() => run('on', async () => { await enablePush(); await load(); return 'Notifiche attivate su questo dispositivo.'; })}
              >
                <Bell size={15} /> Attiva le notifiche
              </button>
            )}
          </div>
        )}
      </div>

      {devices && devices.length > 0 && (
        <ul className="mt-3 divide-y divide-rule">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-2 text-sm">
              <Smartphone size={16} className="text-ink-soft shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="text-ink">{d.label || 'Dispositivo'}</span>
                {d.endpoint === thisEndpoint && <span className="ml-1.5 text-[11px] text-accent font-semibold">questo</span>}
                <span className="block text-[11px] text-ink-soft">dal {fmt.format(new Date(d.createdAt))}</span>
              </span>
              <button
                className="btn-ghost !p-1.5 text-danger"
                aria-label={`Rimuovi ${d.label || 'dispositivo'}`}
                onClick={() =>
                  run('rm', async () => {
                    await api(`/api/push/devices/${d.id}`, { method: 'DELETE' });
                    if (d.endpoint === thisEndpoint) await disablePush();
                    await load();
                  })
                }
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {notify && (
        <>
          <h3 className="mt-6 font-display text-base text-ink">Avvisi automatici</h3>
          <div className="mt-2 space-y-3">
            <div className="flex items-start gap-2.5 text-sm">
              <input
                id="due-digest"
                type="checkbox"
                className="task-check mt-0.5"
                checked={notify.dueDigestTime !== null}
                disabled={busy !== null}
                onChange={(e) => void saveAuto({ dueDigestTime: e.target.checked ? '08:00' : null })}
              />
              <span className="flex-1">
                <label htmlFor="due-digest">Scadenze del giorno</label>
                {notify.dueDigestTime !== null && (
                  <>
                    {' '}alle{' '}
                    <input
                      type="time"
                      className="field !w-auto !py-0.5 !px-1.5 text-sm"
                      value={notify.dueDigestTime}
                      onChange={(e) => e.target.value && void saveAuto({ dueDigestTime: e.target.value })}
                      aria-label="Ora del riepilogo delle scadenze"
                    />
                  </>
                )}
                <span className="block text-xs text-ink-soft">
                  Ogni mattina, le attività che scadono oggi o sono già scadute. Se non c’è niente in scadenza, nessuna notifica.
                </span>
              </span>
            </div>
            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                className="task-check mt-0.5"
                checked={notify.notifyLists}
                disabled={busy !== null}
                onChange={(e) => void saveAuto({ notifyLists: e.target.checked })}
              />
              <span>
                Voci aggiunte alle liste condivise
                <span className="block text-xs text-ink-soft">Quando un familiare aggiunge voci a una lista che condividete. Si può silenziare anche una lista sola dalle sue impostazioni.</span>
              </span>
            </label>
          </div>
        </>
      )}

      <h3 className="mt-6 font-display text-base text-ink">Canale di riserva</h3>
      <p className="mt-1 text-sm text-ink-soft">
        Usato per i promemoria segnati come <em>importanti</em> e, per promemoria e scadenze del giorno, quando nessun dispositivo riceve la notifica push.
      </p>

      <div className="mt-3 space-y-2">
        <p className="text-xs font-semibold text-ink-soft uppercase tracking-wider">Telegram</p>
        <input
          className="field w-full font-mono text-xs"
          type="password"
          autoComplete="off"
          placeholder={notify?.telegramConfigured ? 'Token del bot salvato (lascia vuoto per non cambiarlo)' : 'Token del bot (da @BotFather)'}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          aria-label="Token del bot Telegram"
        />
        <input className="field w-full font-mono text-xs" placeholder="Chat ID (es. 123456789)" value={chatId} onChange={(e) => setChatId(e.target.value)} aria-label="Chat ID Telegram" />
        <div className="flex flex-wrap gap-2">
          <button
            className="btn-primary text-sm"
            disabled={busy !== null}
            onClick={() =>
              run('tg', async () => {
                const body: Record<string, string | null> = { telegramChatId: chatId.trim() || null };
                if (token.trim()) body.telegramBotToken = token.trim();
                setNotify(await api<NotifyState>('/api/settings/notifications', { method: 'PATCH', body }));
                setToken('');
                return 'Telegram salvato.';
              })
            }
          >
            Salva
          </button>
          {notify?.telegramConfigured && (
            <>
              <button
                className="btn-ghost text-sm flex items-center gap-1.5"
                disabled={busy !== null}
                onClick={() => run('tgtest', async () => { await api('/api/settings/notifications/test', { body: { channel: 'telegram' } }); return 'Messaggio di prova inviato su Telegram.'; })}
              >
                <Send size={15} /> Prova
              </button>
              <button
                className="btn-ghost text-sm text-danger"
                disabled={busy !== null}
                onClick={() =>
                  run('tgdel', async () => {
                    setNotify(await api<NotifyState>('/api/settings/notifications', { method: 'PATCH', body: { telegramBotToken: null, telegramChatId: null } }));
                    setChatId('');
                    return 'Telegram rimosso.';
                  })
                }
              >
                Rimuovi
              </button>
            </>
          )}
        </div>

        <p className="pt-3 text-xs font-semibold text-ink-soft uppercase tracking-wider">Email</p>
        {notify && !notify.smtpAvailable ? (
          <p className="text-sm text-ink-soft">L’invio email non è configurato sul server (variabili <code>SMTP_*</code>).</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <input className="field flex-1 min-w-[14rem]" type="email" placeholder="tu@esempio.it" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email per i promemoria" />
            <button
              className="btn-primary text-sm"
              disabled={busy !== null}
              onClick={() =>
                run('mail', async () => {
                  setNotify(await api<NotifyState>('/api/settings/notifications', { method: 'PATCH', body: { notifyEmail: email.trim() || null } }));
                  return email.trim() ? 'Email salvata.' : 'Email rimossa.';
                })
              }
            >
              Salva
            </button>
            {notify?.notifyEmail && (
              <button
                className="btn-ghost text-sm flex items-center gap-1.5"
                disabled={busy !== null}
                onClick={() => run('mailtest', async () => { await api('/api/settings/notifications/test', { body: { channel: 'email' } }); return 'Email di prova inviata.'; })}
              >
                <Send size={15} /> Prova
              </button>
            )}
          </div>
        )}
      </div>

      {msg && <p className={`mt-3 text-sm ${msg.ok ? 'text-accent' : 'text-danger'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </section>
  );
}
