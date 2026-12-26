import { useEffect, useState, type ReactNode } from 'react';
import { Navigate } from 'react-router';
import { AlertTriangle, CheckCircle2, CircleSlash, Database, HardDrive, RefreshCw, Users, Wrench } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { PageShell } from '../components/PageShell';
import { api, ApiError } from '../lib/api';
import { useCachedApi } from '../lib/cache';
import { useOnline } from '../lib/syncStatus';

// --- Tipi delle risposte -------------------------------------------------------

interface Status {
  app: { version: string | null; node: string; startedAt: string; uptimeSeconds: number; timezone: string; publicUrl: string };
  database: {
    bytes: number;
    version: string;
    counts: Record<'users' | 'pages' | 'photos' | 'sketches' | 'tasks' | 'reminders' | 'lists' | 'places', number>;
    tables: { name: string; bytes: number }[];
  };
  storage: {
    uploads: { files: number; bytes: number };
    parts: Record<string, { files: number; bytes: number }>;
    disk: { total: number; free: number } | null;
    measuredAt: string;
  };
  services: {
    ai: { configured: boolean; available: boolean; reason: string | null; provider: string | null; chatModel: string | null; embedModel: string | null; indexed: number | null; pending: number | null; error: string | null };
    whisper: { configured: boolean; reachable: boolean | null; model: string | null };
    push: { configured: boolean; devices: number };
    email: { configured: boolean };
    ocr: { pending: number; failed: number };
  };
  sessions: { active: number; expired: number; live?: { connections: number; users: number } };
  calendars: { id: string; name: string; owner: string; lastSyncedAt: string | null; lastError: string | null; lastErrorAt: string | null; events: number; stale: boolean }[];
}

interface BackupInfo {
  name: string;
  at: string;
  dumpBytes: number | null;
  verified: boolean;
  uploadFiles: number | null;
}

type Backups =
  | { configured: false }
  | { configured: true; readable: false; error: string }
  | { configured: true; readable: true; status: 'ok' | 'stale' | 'old' | 'none'; ageHours: number | null; latest: BackupInfo | null; count: number; recent: BackupInfo[] };

// --- Formattazione ---------------------------------------------------------------

export function formatBytes(n: number | null | undefined): string {
  if (n == null) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1).replace('.', ',')} ${units[i]}`;
}

const fmtDateTime = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const when = (iso: string | null) => (iso ? fmtDateTime.format(new Date(iso)) : 'mai');

function duration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d} g ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

function ago(iso: string | null): string {
  if (!iso) return 'mai';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'adesso';
  if (min < 60) return `${min} min fa`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h fa`;
  return `${Math.round(min / 1440)} giorni fa`;
}

const PART_LABEL: Record<string, string> = { photos: 'Foto', '.tesseract': 'Modelli OCR', '(altro)': 'Altro' };

// --- Pezzi dell'interfaccia --------------------------------------------------------

type Level = 'ok' | 'warn' | 'error' | 'off';

function Badge({ level, children }: { level: Level; children: ReactNode }) {
  const cls = {
    ok: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
    warn: 'bg-amber-400/20 text-amber-800 dark:text-amber-300',
    error: 'bg-danger/12 text-danger',
    off: 'bg-ink/5 text-ink-soft',
  }[level];
  const Icon = level === 'ok' ? CheckCircle2 : level === 'off' ? CircleSlash : AlertTriangle;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>
      <Icon size={12} aria-hidden />
      {children}
    </span>
  );
}

function Card({ title, icon, children, actions }: { title: string; icon?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="sheet p-5">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="font-display text-lg text-accent flex items-center gap-2">{icon}{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Rows({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-ink-soft">{k}</dt>
          <dd className="text-right sm:text-left tabular-nums break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Meter({ used, total }: { used: number; total: number }) {
  const pct = total ? Math.min(100, (used / total) * 100) : 0;
  return (
    <div className="h-2 rounded-full bg-rule overflow-hidden" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Disco occupato">
      <div className={`h-full ${pct > 90 ? 'bg-danger' : pct > 75 ? 'bg-amber-500' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

// --- Sezioni ---------------------------------------------------------------------

/** Riepilogo in cima: cosa va e cosa richiede attenzione, a colpo d'occhio. */
function Overview({ s, b }: { s: Status; b: Backups | null }) {
  const diskFree = s.storage.disk ? s.storage.disk.free / s.storage.disk.total : null;
  const feedErrors = s.calendars.filter((c) => c.lastError || c.stale).length;
  const items: { label: string; level: Level; text: string }[] = [
    {
      label: 'Backup',
      level: !b || !b.configured ? 'off' : !b.readable ? 'error' : b.status === 'ok' ? 'ok' : b.status === 'stale' ? 'warn' : 'error',
      text:
        !b ? '…' : !b.configured ? 'non collegato' : !b.readable ? 'cartella illeggibile' : b.status === 'none' ? 'nessun backup' : `ultimo ${ago(b.latest!.at)}`,
    },
    {
      label: 'Disco',
      level: diskFree == null ? 'off' : diskFree < 0.1 ? 'error' : diskFree < 0.2 ? 'warn' : 'ok',
      text: s.storage.disk ? `${formatBytes(s.storage.disk.free)} liberi` : 'sconosciuto',
    },
    {
      label: 'Calendari',
      level: !s.calendars.length ? 'off' : feedErrors ? 'warn' : 'ok',
      text: !s.calendars.length ? 'nessuno' : feedErrors ? `${feedErrors} con problemi` : `${s.calendars.length} aggiornati`,
    },
    {
      label: 'AI',
      level: !s.services.ai.configured ? 'off' : !s.services.ai.available || s.services.ai.error ? 'error' : 'ok',
      text: !s.services.ai.configured ? 'non configurata' : !s.services.ai.available ? 'non attiva' : s.services.ai.error ? 'non risponde' : 'attiva',
    },
    {
      label: 'Trascrizione',
      level: !s.services.whisper.configured ? 'off' : s.services.whisper.reachable ? 'ok' : 'error',
      text: !s.services.whisper.configured ? 'non configurata' : s.services.whisper.reachable ? 'raggiungibile' : 'non risponde',
    },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-5">
      {items.map((it) => (
        <div key={it.label} className="sheet px-4 py-3">
          <p className="text-xs uppercase tracking-wider text-ink-soft">{it.label}</p>
          <p className="mt-1"><Badge level={it.level}>{it.text}</Badge></p>
        </div>
      ))}
    </div>
  );
}

function BackupCard({ b }: { b: Backups | null }) {
  if (!b) return <Card title="Backup"><p className="text-sm text-ink-soft">Caricamento…</p></Card>;
  if (!b.configured) {
    return (
      <Card title="Backup">
        <p className="text-sm">
          La dashboard non vede la cartella dei backup notturni. Per collegarla aggiungi al servizio <code>agenda</code> del
          <code> docker-compose.yml</code> il volume <code>/srv/agenda/backups:/backups:ro</code> e la variabile <code>BACKUP_DIR=/backups</code>,
          poi <code>docker compose up -d</code>. Il backup notturno si installa come descritto nel README, sezione "Backup".
        </p>
      </Card>
    );
  }
  if (!b.readable) {
    return (
      <Card title="Backup">
        <Badge level="error">{b.error}</Badge>
        <p className="mt-2 text-sm text-ink-soft">Controlla che la cartella sia montata nel container e leggibile.</p>
      </Card>
    );
  }
  if (!b.latest) {
    return (
      <Card title="Backup">
        <Badge level="error">Nessun backup trovato</Badge>
        <p className="mt-2 text-sm text-ink-soft">Il timer notturno è attivo? Sul NUC: <code>systemctl list-timers agenda-backup</code>.</p>
      </Card>
    );
  }
  const level: Level = b.status === 'ok' ? 'ok' : b.status === 'stale' ? 'warn' : 'error';
  return (
    <Card title="Backup" actions={<Badge level={level}>{b.status === 'ok' ? 'Regolare' : b.status === 'stale' ? 'Da controllare' : 'Vecchio'}</Badge>}>
      <Rows
        rows={[
          ['Ultimo backup', `${when(b.latest.at)} (${ago(b.latest.at)})`],
          ['Database', b.latest.dumpBytes == null ? <Badge level="error">dump mancante</Badge> : `${formatBytes(b.latest.dumpBytes)}${b.latest.verified ? ' · verificato' : ''}`],
          ['File copiati', b.latest.uploadFiles?.toLocaleString('it-IT') ?? '—'],
          ['Backup conservati', b.count],
        ]}
      />
      {b.status !== 'ok' && (
        <p className="mt-3 text-sm text-danger">
          L'ultimo backup ha più di {b.status === 'stale' ? '30 ore' : '3 giorni'}: controlla il timer sul NUC con <code>journalctl -u agenda-backup -n 50</code>.
        </p>
      )}
      {b.recent.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-ink-soft">Precedenti</summary>
          <ul className="mt-2 space-y-0.5 tabular-nums">
            {b.recent.map((r) => (
              <li key={r.name} className="flex justify-between gap-4">
                <span>{when(r.at)}</span>
                <span className="text-ink-soft">{formatBytes(r.dumpBytes)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

interface ActionDef {
  id: 'orphans' | 'calendars' | 'ai-index' | 'sessions' | 'sketches';
  label: string;
  description: string;
  confirm?: string;
  disabled?: boolean;
}

/** Operazioni di manutenzione, ognuna con il suo esito; quelle che eliminano file chiedono conferma con l'anteprima. */
function Maintenance({ s, onDone }: { s: Status; onDone: () => void }) {
  const online = useOnline();
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, { ok: boolean; text: string }>>({});

  const actions: ActionDef[] = [
    { id: 'calendars', label: 'Risincronizza i calendari', description: 'Riscarica subito tutti i calendari .ics di tutti i familiari (di solito ogni 15 minuti).', disabled: !s.calendars.length },
    {
      id: 'orphans',
      label: 'Elimina le foto orfane',
      description: 'Toglie dal disco i file di foto che nessuna giornata usa più (caricamenti interrotti, cancellazioni a metà). Prima mostra cosa eliminerebbe.',
    },
    { id: 'sketches', label: 'Elimina gli schizzi inutilizzati', description: 'Schizzi tolti dagli appunti da più di una settimana (lo fa già ogni notte).' },
    { id: 'sessions', label: 'Chiudi le sessioni scadute', description: `Pulizia degli accessi scaduti dal database (${s.sessions.expired} adesso; lo fa già ogni 6 ore).` },
    {
      id: 'ai-index',
      label: "Ricontrolla l'indice dell'AI",
      description: 'Rimette in coda tutte le giornate per "Chiedi alla tua Agenda": ricalcola solo i pezzi cambiati. Utile dopo un cambio di modello o di provider.',
      disabled: !s.services.ai.available,
    },
  ];

  const run = async (a: ActionDef) => {
    setBusy(a.id);
    setResult((r) => ({ ...r, [a.id]: { ok: true, text: '' } }));
    try {
      if (a.id === 'orphans') {
        const preview = await api<{ files: number; bytes: number; sample: string[] }>('/api/admin/maintenance/orphans');
        if (!preview.files) {
          setResult((r) => ({ ...r, [a.id]: { ok: true, text: 'Nessun file orfano.' } }));
          return;
        }
        const ok = window.confirm(`Eliminare ${preview.files === 1 ? '1 file non usato' : `${preview.files} file non usati`} (${formatBytes(preview.bytes)})?\n\n${preview.sample.join('\n')}${preview.files > preview.sample.length ? '\n…' : ''}\n\nNon si può annullare (restano nei backup notturni).`);
        if (!ok) {
          setResult((r) => ({ ...r, [a.id]: { ok: true, text: 'Annullato.' } }));
          return;
        }
      }
      const res = await api<{ message: string }>(`/api/admin/maintenance/${a.id}`, { method: 'POST', body: {} });
      setResult((r) => ({ ...r, [a.id]: { ok: true, text: res.message } }));
      onDone();
    } catch (e) {
      setResult((r) => ({ ...r, [a.id]: { ok: false, text: e instanceof ApiError ? e.message : 'Server irraggiungibile' } }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title="Manutenzione" icon={<Wrench size={18} aria-hidden />}>
      <ul className="divide-y divide-rule">
        {actions.map((a) => (
          <li key={a.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium">{a.label}</p>
              <p className="text-xs text-ink-soft">{a.description}</p>
              {result[a.id]?.text && (
                <p role="status" className={`mt-1 text-xs ${result[a.id]!.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-danger'}`}>{result[a.id]!.text}</p>
              )}
            </div>
            <button
              className="btn-ghost text-sm border border-rule shrink-0 self-start sm:self-center disabled:opacity-50"
              onClick={() => void run(a)}
              disabled={!online || !!busy || a.disabled}
            >
              {busy === a.id ? 'In corso…' : 'Esegui'}
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// --- Pagina ----------------------------------------------------------------------

/** Dashboard di amministrazione: stato del sistema, backup, manutenzione. Solo per l'admin. */
interface FamilyUser {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'user';
  mustChangePassword: boolean;
  createdAt: string;
  sessions: number;
  lastSeenAt: string | null;
}

const fmtSeen = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Familiari: dispositivi collegati, reset della password (provvisoria, mostrata una volta) e
 * disconnessione di tutti i dispositivi (telefono perso).
 */
function FamilyCard({ me }: { me: string }) {
  const [list, setList] = useState<FamilyUser[] | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; action: 'reset' | 'logout' } | null>(null);
  const [temp, setTemp] = useState<{ name: string; username: string; password: string } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => api<{ users: FamilyUser[] }>('/api/admin/users').then((r) => setList(r.users)).catch(() => setList([]));
  useEffect(() => {
    void load();
  }, []);

  const run = async (u: FamilyUser, action: 'reset' | 'logout') => {
    setConfirm(null);
    setMsg(null);
    try {
      if (action === 'reset') {
        const r = await api<{ username: string; temporaryPassword: string }>(`/api/admin/users/${u.id}/reset-password`, { method: 'POST' });
        setTemp({ name: u.displayName, username: r.username, password: r.temporaryPassword });
      } else {
        const r = await api<{ ended: number }>(`/api/admin/users/${u.id}/sessions`, { method: 'DELETE' });
        setMsg({ ok: true, text: r.ended ? `${u.displayName}: ${r.ended === 1 ? 'un dispositivo scollegato' : `${r.ended} dispositivi scollegati`}.` : `${u.displayName} non aveva altri dispositivi collegati.` });
      }
      await load();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Serve la connessione.' });
    }
  };

  return (
    <Card title="Familiari" icon={<Users size={18} aria-hidden />}>
      {temp && (
        <div className="mb-3 rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm space-y-1.5">
          <p>
            Password provvisoria di <strong>{temp.name}</strong> (utente <span className="font-mono">{temp.username}</span>):
          </p>
          <p className="font-mono text-lg tracking-wider select-all">{temp.password}</p>
          <p className="text-xs text-ink-soft">Si vede solo ora: dettala o mandala a {temp.name}. Al primo accesso dovrà sceglierne una sua; i suoi dispositivi sono stati scollegati.</p>
          <button className="btn-ghost text-xs" onClick={() => setTemp(null)}>Fatto</button>
        </div>
      )}
      {!list ? (
        <div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" />
      ) : (
        <ul className="divide-y divide-rule">
          {list.map((u) => (
            <li key={u.id} className="py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="flex-1 min-w-[10rem]">
                  <span className="text-ink">{u.displayName}</span>
                  <span className="ml-1.5 text-[11px] text-ink-soft font-mono">{u.username}</span>
                  {u.role === 'admin' && <span className="ml-1.5 text-[11px] text-accent font-semibold">amministratore</span>}
                  <span className="block text-[11px] text-ink-soft">
                    {u.sessions ? `${u.sessions} ${u.sessions === 1 ? 'dispositivo' : 'dispositivi'}` : 'nessun dispositivo collegato'}
                    {u.lastSeenAt ? ` · ultimo accesso ${fmtSeen.format(new Date(u.lastSeenAt))}` : ''}
                    {u.mustChangePassword ? ' · password provvisoria da cambiare' : ''}
                  </span>
                </span>
                {confirm?.id === u.id ? (
                  <span className="flex items-center gap-1">
                    <button className="btn-ghost text-xs text-danger" onClick={() => void run(u, confirm.action)}>
                      {confirm.action === 'reset' ? 'Sì, nuova password provvisoria' : u.id === me ? 'Sì, scollega gli altri' : 'Sì, scollega tutti'}
                    </button>
                    <button className="btn-ghost text-xs" onClick={() => setConfirm(null)}>No</button>
                  </span>
                ) : (
                  <span className="flex items-center gap-1">
                    {u.id !== me && (
                      <button className="btn-ghost text-xs" onClick={() => setConfirm({ id: u.id, action: 'reset' })}>Reimposta password</button>
                    )}
                    {(u.id === me ? u.sessions > 1 : u.sessions > 0) && (
                      <button className="btn-ghost text-xs text-danger" onClick={() => setConfirm({ id: u.id, action: 'logout' })}>
                        {u.id === me ? 'Scollega gli altri' : 'Scollega dispositivi'}
                      </button>
                    )}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-accent' : 'text-danger'}`}>{msg.text}</p>}
    </Card>
  );
}

export function AdminPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const status = useCachedApi<Status>(isAdmin ? '/api/admin/status' : null);
  const backups = useCachedApi<Backups>(isAdmin ? '/api/admin/backups' : null);
  const [refreshing, setRefreshing] = useState(false);

  if (!isAdmin) return <Navigate to="/settings" replace />;
  const s = status.data;

  const refresh = async (fresh = false) => {
    setRefreshing(true);
    try {
      if (fresh) {
        const d = await api<Status>('/api/admin/status?fresh=1');
        status.setData(d);
      } else await status.refresh();
      await backups.refresh();
    } catch {
      /* l'errore resta visibile sotto */
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <PageShell
      title="Amministrazione"
      back="/settings"
      wide
      actions={
        <button className="btn-ghost text-sm flex items-center gap-1.5" onClick={() => void refresh(true)} disabled={refreshing} title="Aggiorna (ricalcola anche lo spazio su disco)">
          <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} /> <span className="hidden sm:inline">Aggiorna</span>
        </button>
      }
    >
      {status.error && !s && <p className="text-danger text-sm">{status.error}</p>}
      {status.offline && <p className="mb-3 text-xs text-ink-soft">Offline: sono i dati dell'ultima visita.</p>}
      {!s ? (
        <div className="sheet p-6"><div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" /></div>
      ) : (
        <>
          <Overview s={s} b={backups.data} />
          <div className="grid gap-4 lg:grid-cols-2 items-start">
            <BackupCard b={backups.data} />
            <FamilyCard me={user!.id} />

            <Card title="Spazio" icon={<HardDrive size={18} aria-hidden />}>
              <Rows
                rows={[
                  ['Database', formatBytes(s.database.bytes)],
                  ...Object.entries(s.storage.parts)
                    .sort((a, b) => b[1].bytes - a[1].bytes)
                    .map(([k, v]) => [PART_LABEL[k] ?? k, `${formatBytes(v.bytes)} · ${v.files.toLocaleString('it-IT')} file`] as [ReactNode, ReactNode]),
                  ['Totale upload', formatBytes(s.storage.uploads.bytes)],
                ]}
              />
              {s.storage.disk && (
                <div className="mt-4">
                  <div className="flex justify-between text-xs text-ink-soft mb-1">
                    <span>Disco</span>
                    <span>{formatBytes(s.storage.disk.total - s.storage.disk.free)} usati di {formatBytes(s.storage.disk.total)}</span>
                  </div>
                  <Meter used={s.storage.disk.total - s.storage.disk.free} total={s.storage.disk.total} />
                </div>
              )}
              <p className="mt-3 text-[11px] text-ink-soft">Misurato {ago(s.storage.measuredAt)}.</p>
            </Card>

            <Card title="Servizi">
              <ul className="space-y-2.5 text-sm">
                <li className="flex flex-wrap items-center justify-between gap-2">
                  <span>AI · Chiedi alla tua Agenda</span>
                  {!s.services.ai.configured ? (
                    <Badge level="off">non configurata</Badge>
                  ) : !s.services.ai.available ? (
                    <Badge level="error">non attiva ({s.services.ai.reason})</Badge>
                  ) : (
                    <Badge level={s.services.ai.error ? 'error' : s.services.ai.pending ? 'warn' : 'ok'}>
                      {s.services.ai.error ? 'non risponde' : `${s.services.ai.indexed} indicizzate${s.services.ai.pending ? ` · ${s.services.ai.pending} in coda` : ''}`}
                    </Badge>
                  )}
                </li>
                {s.services.ai.configured && (
                  <li className="text-xs text-ink-soft -mt-1.5">{s.services.ai.provider} · {s.services.ai.chatModel} · {s.services.ai.embedModel}</li>
                )}
                <li className="flex flex-wrap items-center justify-between gap-2">
                  <span>Trascrizione note vocali</span>
                  {!s.services.whisper.configured ? <Badge level="off">non configurata</Badge> : (
                    <Badge level={s.services.whisper.reachable ? 'ok' : 'error'}>{s.services.whisper.reachable ? s.services.whisper.model : 'non risponde'}</Badge>
                  )}
                </li>
                <li className="flex flex-wrap items-center justify-between gap-2">
                  <span>Notifiche push</span>
                  <Badge level={s.services.push.configured ? 'ok' : 'error'}>{s.services.push.configured ? `${s.services.push.devices} ${s.services.push.devices === 1 ? 'dispositivo' : 'dispositivi'}` : 'chiavi mancanti'}</Badge>
                </li>
                <li className="flex flex-wrap items-center justify-between gap-2">
                  <span>Email di riserva</span>
                  <Badge level={s.services.email.configured ? 'ok' : 'off'}>{s.services.email.configured ? 'configurata' : 'non configurata'}</Badge>
                </li>
                <li className="flex flex-wrap items-center justify-between gap-2">
                  <span>Lettura del testo nelle foto (OCR)</span>
                  <Badge level={s.services.ocr.pending > 20 ? 'warn' : 'ok'}>
                    {s.services.ocr.pending ? `${s.services.ocr.pending} in coda` : 'nessuna in coda'}
                    {s.services.ocr.failed ? ` · ${s.services.ocr.failed} non leggibili` : ''}
                  </Badge>
                </li>
              </ul>
            </Card>

            <Card title="Calendari">
              {!s.calendars.length ? (
                <p className="text-sm text-ink-soft">Nessun calendario collegato.</p>
              ) : (
                <ul className="divide-y divide-rule text-sm">
                  {s.calendars.map((c) => (
                    <li key={c.id} className="py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="font-medium">{c.name}</span> <span className="text-ink-soft">· {c.owner}</span>
                        </span>
                        <Badge level={c.lastError ? 'error' : c.stale ? 'warn' : 'ok'}>{c.lastError ? 'errore' : `${ago(c.lastSyncedAt)} · ${c.events} eventi`}</Badge>
                      </div>
                      {c.lastError && (
                        <p className="mt-0.5 text-xs text-danger break-words">
                          {c.lastError} <span className="text-ink-soft">({ago(c.lastErrorAt)}; ultimo aggiornamento riuscito: {ago(c.lastSyncedAt)})</span>
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Sistema" icon={<Database size={18} aria-hidden />}>
              <Rows
                rows={[
                  ['Versione', s.app.version ?? '—'],
                  ['Avviata', `${when(s.app.startedAt)} (da ${duration(s.app.uptimeSeconds)})`],
                  ['Node.js', s.app.node],
                  ['PostgreSQL', s.database.version],
                  ['Fuso orario', s.app.timezone],
                  ['Sessioni attive', s.sessions.active],
                  ['Connessi ora', s.sessions.live ? `${s.sessions.live.connections} ${s.sessions.live.connections === 1 ? 'scheda' : 'schede'} · ${s.sessions.live.users} ${s.sessions.live.users === 1 ? 'persona' : 'persone'}` : '—'],
                ]}
              />
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-ink-soft">Contenuti e tabelle</summary>
                <div className="mt-2 grid sm:grid-cols-2 gap-4">
                  <Rows
                    rows={[
                      ['Familiari', s.database.counts.users],
                      ['Pagine scritte', s.database.counts.pages.toLocaleString('it-IT')],
                      ['Foto', s.database.counts.photos.toLocaleString('it-IT')],
                      ['Schizzi', s.database.counts.sketches],
                      ['Attività', s.database.counts.tasks.toLocaleString('it-IT')],
                      ['Promemoria attivi', s.database.counts.reminders],
                      ['Liste', s.database.counts.lists],
                      ['Luoghi', s.database.counts.places],
                    ]}
                  />
                  <Rows rows={s.database.tables.map((t) => [<code key={t.name} className="text-xs">{t.name}</code>, formatBytes(t.bytes)] as [ReactNode, ReactNode])} />
                </div>
              </details>
            </Card>

            <Maintenance s={s} onDone={() => void refresh()} />
          </div>
        </>
      )}
    </PageShell>
  );
}
