import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, Printer, Settings2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { dayOfYear, isoWeek, parseISODate, todayISO, toISODate, weekdayName } from '../lib/dates';
import { normalizeToken } from '../lib/tags';
import { printStore } from '../lib/printStore';
import type { PageQuote, PMNode, Task } from '../lib/types';
import { DocView } from '../components/DocView';
import { photoUrl } from '../lib/media';
import { BlockView } from '../components/BlockView';
import { FormattedText } from '../components/InlineFormat';
import { mergeDossier, prettyUrl, type DossierLink } from '../lib/links';

interface PrintEvent {
  summary: string;
  start: string;
  end: string;
  allDay: boolean;
  color: string;
  calendar: string;
}

interface PrintDay {
  date: string;
  saint: string | null;
  quote: { text: string; author: string } | null;
  notes: PMNode | null;
  tasks: Task[];
  events: PrintEvent[];
  photos?: Array<{ id: string; caption: string }>;
}

interface PrintData {
  from: string;
  to: string;
  totalDays: number;
  skipped: number;
  days: PrintDay[];
}

const fmtLong = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtMonthYear = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' });
const fmtShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const fmtTime = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });
const long = (iso: string) => fmtLong.format(parseISODate(iso)!);

/**
 * Apre la finestra di stampa una volta sola, quando contenuti e font sono pronti
 * (?auto=1 arriva dal pannello; ricaricando la pagina non riparte).
 */
/** Attende foto e schizzi (al massimo 15 s): stampare prima lascerebbe riquadri vuoti. */
function imagesReady(): Promise<void> {
  const imgs = [...document.querySelectorAll<HTMLImageElement>('.print-root img')].filter((i) => !i.complete);
  if (!imgs.length) return Promise.resolve();
  const all = Promise.all(imgs.map((i) => new Promise<void>((r) => {
    i.addEventListener('load', () => r(), { once: true });
    i.addEventListener('error', () => r(), { once: true });
  })));
  return Promise.race([all.then(() => undefined), new Promise<void>((r) => setTimeout(r, 15_000))]);
}

/**
 * Con `?auto=1` stampa da sola appena i dati sono pronti. `ready` deve valere solo per i dati
 * dei parametri attuali: subito dopo un cambio di intervallo ci sono ancora quelli vecchi.
 */
function useAutoPrint(ready: boolean) {
  const [params, setParams] = useSearchParams();
  const done = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (params.get('auto') !== '1') {
      done.current = false; // una nuova richiesta con auto=1 (es. dalla finestra Stampa) stampa di nuovo
      return;
    }
    if (!ready || done.current) return;
    done.current = true;
    const next = new URLSearchParams(params);
    next.delete('auto');
    setParams(next, { replace: true });
    void document.fonts.ready
      .then(imagesReady)
      .then(() => requestAnimationFrame(() => requestAnimationFrame(() => mounted.current && window.print())));
  }, [ready, params, setParams]);
}

function useTitle(title: string) {
  useEffect(() => {
    const prev = document.title;
    document.title = title; // diventa il nome del PDF proposto dal browser
    return () => {
      document.title = prev;
    };
  }, [title]);
}

/** Barra dell'anteprima (non stampata). */
function Toolbar({ info, onOptions }: { info: ReactNode; onOptions?: () => void }) {
  const navigate = useNavigate();
  const back = () => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate(`/day/${todayISO()}`));
  return (
    <div className="print-toolbar no-print">
      <button className="btn-ghost" onClick={back} aria-label="Chiudi anteprima"><ArrowLeft size={19} /></button>
      <div className="min-w-0 flex-1 text-sm truncate">{info}</div>
      {onOptions && (
        <button className="btn-ghost text-sm flex items-center gap-1.5" onClick={onOptions}>
          <Settings2 size={16} /> <span className="hidden sm:inline">Opzioni</span>
        </button>
      )}
      <button className="btn-primary text-sm flex items-center gap-1.5" onClick={() => window.print()}>
        <Printer size={16} /> Stampa
      </button>
    </div>
  );
}

function Status({ children }: { children: ReactNode }) {
  return <div className="print-sheet print-status">{children}</div>;
}

/** Stampa di uno o più giorni: copertina opzionale + una "pagina strappata" per giornata. */
export function PrintDaysPage() {
  const [params] = useSearchParams();
  const { user } = useAuth();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const valid = !!parseISODate(from) && !!parseISODate(to) && from <= to;
  const events = params.get('events') !== '0';
  const tasks = params.get('tasks') !== '0';
  const photos = params.get('photos') !== '0';
  const skipEmpty = params.get('skipEmpty') !== '0';
  const cover = params.get('cover') === '1' && from !== to;
  const reqKey = new URLSearchParams({ from, to, events: events ? '1' : '0', tasks: tasks ? '1' : '0', photos: photos ? '1' : '0', skipEmpty: skipEmpty ? '1' : '0' }).toString();
  const [loaded, setLoaded] = useState<{ key: string; data: PrintData } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = loaded?.key === reqKey ? loaded.data : null;

  useEffect(() => {
    if (!valid) return;
    let alive = true; // si cambia intervallo prima della risposta: quella vecchia non va mostrata
    setError(null);
    api<PrintData>(`/api/print/days?${reqKey}`)
      .then((d) => alive && setLoaded({ key: reqKey, data: d }))
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : 'Serve la connessione al server per preparare la stampa.'));
    return () => {
      alive = false;
    };
  }, [valid, reqKey]);

  useTitle(valid ? (from === to ? `Agenda ${from}` : `Agenda ${from} – ${to}`) : 'Stampa');
  useAutoPrint(!!data && data.days.length > 0);

  if (!valid) return <Navigate to={`/day/${todayISO()}`} replace />;
  const printed = data?.days.length ?? 0;
  const info = data ? (
    <>
      <span className="font-semibold">{from === to ? long(from) : `${long(from)} – ${long(to)}`}</span>
      <span className="text-ink-soft"> · {printed} {printed === 1 ? 'pagina' : 'pagine'}{data.skipped > 0 && `, ${data.skipped} ${data.skipped === 1 ? 'giorno vuoto saltato' : 'giorni vuoti saltati'}`}</span>
    </>
  ) : 'Preparo la stampa…';

  return (
    <div className="print-root">
      <Toolbar info={info} onOptions={() => printStore.open({ scope: from === to ? 'day' : 'custom', date: from, from, to })} />
      {error && <Status><p className="text-[#a3332d]">{error}</p></Status>}
      {!data && !error && <Status><p className="print-muted">Preparo le pagine…</p></Status>}
      {data && printed === 0 && (
        <Status>
          <p className="pd-display text-2xl">Niente da stampare</p>
          <p className="print-muted mt-2">
            Nessun contenuto stampabile tra il {long(from)} e il {long(to)}
            {skipEmpty ? ' (i giorni vuoti o con sole righe da non stampare vengono saltati).' : '.'}
          </p>
        </Status>
      )}
      {data && printed > 0 && cover && <CoverSheet data={data} owner={user?.displayName ?? ''} />}
      {data?.days.map((d) => <DaySheet key={d.date} day={d} showEvents={events} showTasks={tasks} />)}
    </div>
  );
}

function CoverSheet({ data, owner }: { data: PrintData; owner: string }) {
  const f = parseISODate(data.from)!;
  const t = parseISODate(data.to)!;
  const wholeYear = data.from.endsWith('-01-01') && data.to.endsWith('-12-31') && data.from.slice(0, 4) === data.to.slice(0, 4);
  const wholeMonth = data.from.slice(0, 7) === data.to.slice(0, 7) && f.getDate() === 1 && toISODate(new Date(t.getFullYear(), t.getMonth() + 1, 0)) === data.to;
  const sameMonth = data.from.slice(0, 7) === data.to.slice(0, 7);
  const title = wholeYear
    ? data.from.slice(0, 4)
    : wholeMonth
      ? fmtMonthYear.format(f)
      : sameMonth
        ? `${f.getDate()}–${t.getDate()} ${fmtMonthYear.format(t)}`
        : `${fmtShort.format(f)} – ${fmtLong.format(t)}`;
  const tasks = data.days.reduce((n, d) => n + d.tasks.filter((x) => x.isCompleted).length, 0);
  return (
    <section className="print-sheet print-cover">
      <div className="pc-frame">
        <p className="pc-kicker">Agenda quotidiana</p>
        <h1 className={`pc-title ${wholeMonth ? 'capitalize' : ''}`}>{title}</h1>
        <div className="pd-rule"><span>◆</span></div>
        <p className="pc-range">dal {long(data.from)} al {long(data.to)}</p>
        <p className="pc-stats">
          {data.days.length} {data.days.length === 1 ? 'pagina' : 'pagine'}
          {tasks > 0 && ` · ${tasks} ${tasks === 1 ? 'attività completata' : 'attività completate'}`}
        </p>
        {owner && <p className="pc-owner">{owner}</p>}
      </div>
    </section>
  );
}

function eventTime(e: PrintEvent, date: string): string {
  if (e.allDay) return 'Tutto il giorno';
  const s = new Date(e.start);
  const en = new Date(e.end);
  const before = toISODate(s) < date;
  const after = toISODate(new Date(en.getTime() - 1)) > date;
  if (before && after) return 'Tutto il giorno';
  if (before) return `fino alle ${fmtTime.format(en)}`;
  if (after) return `dalle ${fmtTime.format(s)}`;
  return en.getTime() === s.getTime() ? fmtTime.format(s) : `${fmtTime.format(s)}–${fmtTime.format(en)}`;
}

function DaySheet({ day, showEvents, showTasks }: { day: PrintDay; showEvents: boolean; showTasks: boolean }) {
  const d = parseISODate(day.date)!;
  return (
    <section className="print-sheet">
      <table className="pd-table">
        <thead>
          <tr>
            <td>
              <div className="pd-head">
                <span className="pd-num">{d.getDate()}</span>
                <span className="pd-title">
                  <span className="pd-weekday">{weekdayName(d)}</span>
                  <span className="pd-month">{fmtMonthYear.format(d)}</span>
                </span>
                <span className="pd-meta">
                  <span>Settimana {isoWeek(d)} · giorno {dayOfYear(d)}</span>
                  {day.saint && <span className="pd-saint">{day.saint}</span>}
                </span>
              </div>
              <div className="pd-rule"><span>◆</span></div>
            </td>
          </tr>
        </thead>
        <tfoot>
          <tr>
            <td>
              <div className="pd-foot">
                {day.quote ? (
                  <>
                    <span className="pd-quote">«{day.quote.text}»</span>
                    {day.quote.author && <span className="pd-author"> — {day.quote.author}</span>}
                  </>
                ) : (
                  <span className="pd-author">{long(day.date)}</span>
                )}
              </div>
            </td>
          </tr>
        </tfoot>
        <tbody>
          <tr>
            <td>
              {showEvents && day.events.length > 0 && (
                <div className="pd-section">
                  <h2 className="pd-label">Calendario</h2>
                  <ul className="pd-events">
                    {day.events.map((e, i) => (
                      <li key={i}>
                        <span className="pd-dot" style={{ background: e.color }} aria-hidden />
                        <span className="pd-time">{eventTime(e, day.date)}</span>
                        <span className="pd-event">{e.summary || '(senza titolo)'}</span>
                        <span className="pd-cal">{e.calendar}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {showTasks && day.tasks.length > 0 && (
                <div className="pd-section">
                  <h2 className="pd-label">Da fare</h2>
                  <ul className="pd-tasks">
                    {day.tasks.map((t) => (
                      <li key={t.id} className={t.isCompleted ? 'is-done' : t.rolledOverTo ? 'is-moved' : undefined}>
                        <span className="doc-box" aria-label={t.isCompleted ? 'Completata' : 'Da fare'}>{t.isCompleted ? '✓' : t.rolledOverTo ? '→' : ''}</span>
                        <span className="pd-task">{t.title}</span>
                        {t.rolledOverTo && <span className="pd-note">→ {fmtShort.format(parseISODate(t.rolledOverTo)!)}</span>}
                        {!t.rolledOverTo && t.rolledOverFrom && <span className="pd-note">da {fmtShort.format(parseISODate(t.rolledOverFrom)!)}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {day.notes && (
                <div className="pd-section">
                  <h2 className="pd-label">Appunti</h2>
                  <DocView doc={day.notes} className="pd-notes" />
                </div>
              )}
              {!!day.photos?.length && (
                <div className="pd-section">
                  <h2 className="pd-label">Foto</h2>
                  <div className="pd-photos">
                    {day.photos.map((p) => (
                      <figure key={p.id} className="pd-polaroid">
                        <img src={photoUrl(p.id)} alt={p.caption} />
                        {p.caption && <figcaption>{p.caption}</figcaption>}
                      </figure>
                    ))}
                  </div>
                </div>
              )}
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

/** Stampa del Dossier: fascicolo cronologico, senza paragrafi #noprint/#privato. */
export function PrintDossierPage() {
  const { kind = '', name = '' } = useParams();
  const valid = kind === 'tag' || kind === 'mention';
  const token = normalizeToken(name);
  const reqKey = `${kind}/${token}`;
  const [loaded, setLoaded] = useState<{ key: string; data: { entries: PageQuote[]; links?: DossierLink[]; truncated: boolean } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = loaded?.key === reqKey ? loaded.data : null;

  useEffect(() => {
    if (!valid) return;
    let alive = true;
    setError(null);
    api<{ entries: PageQuote[]; links?: DossierLink[]; truncated: boolean }>(`/api/dossier/${kind}/${encodeURIComponent(token)}?print=1`)
      .then((d) => alive && setLoaded({ key: reqKey, data: d }))
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : 'Serve la connessione al server per preparare la stampa.'));
    return () => {
      alive = false;
    };
  }, [valid, kind, token, reqKey]);

  const sigil = kind === 'tag' ? '#' : '@';
  useTitle(`Dossier ${sigil}${token}`);
  const entries = data ? mergeDossier(data.entries, data.links) : [];
  useAutoPrint(entries.length > 0);
  if (!valid) return <Navigate to="/dossier" replace />;

  const paragraphs = entries.reduce((n, e) => n + (e.entry?.blocks.length ?? 0), 0);
  const linkCount = data?.links?.length ?? 0;
  let lastYear = '';
  return (
    <div className="print-root">
      <Toolbar
        info={
          <>
            <span className="font-semibold">Dossier {sigil}{token}</span>
            {data && <span className="text-ink-soft"> · {entries.length} {entries.length === 1 ? 'giorno' : 'giorni'}</span>}
          </>
        }
      />
      {error && <Status><p className="text-[#a3332d]">{error}</p></Status>}
      {!data && !error && <Status><p className="print-muted">Preparo il fascicolo…</p></Status>}
      {data && !entries.length && (
        <Status>
          <p className="pd-display text-2xl">Niente da stampare</p>
          <p className="print-muted mt-2">Nessun paragrafo stampabile cita {sigil}{token}.</p>
          <Link to={`/dossier/${kind}/${encodeURIComponent(token)}`} className="pd-link no-print">Torna al Dossier</Link>
        </Status>
      )}
      {entries.length > 0 && (
        <section className="print-sheet">
          <table className="pd-table">
            <thead>
              <tr>
                <td>
                  <div className="pd-head">
                    <span className="pd-title">
                      <span className="pd-weekday">{kind === 'tag' ? 'Fascicolo del tag' : 'Fascicolo della persona'}</span>
                      <span className="pd-dossier">{sigil}{token}</span>
                    </span>
                    <span className="pd-meta">
                      <span>
                        {entries.length} {entries.length === 1 ? 'giorno' : 'giorni'}
                        {paragraphs > 0 && ` · ${paragraphs} ${paragraphs === 1 ? 'paragrafo' : 'paragrafi'}`}
                        {linkCount > 0 && ` · ${linkCount} link`}
                      </span>
                      <span>dal {long(entries[0]!.date)} al {long(entries[entries.length - 1]!.date)}</span>
                    </span>
                  </div>
                  <div className="pd-rule"><span>◆</span></div>
                </td>
              </tr>
            </thead>
            <tfoot>
              <tr>
                <td>
                  <div className="pd-foot"><span className="pd-author">Agenda quotidiana · stampato il {long(todayISO())}</span></div>
                </td>
              </tr>
            </tfoot>
            <tbody>
              <tr>
                <td>
                  {entries.map((e) => {
                    const year = e.date.slice(0, 4);
                    const showYear = year !== lastYear;
                    lastYear = year;
                    const d = parseISODate(e.date)!;
                    return (
                      <div key={e.date}>
                        {showYear && <h2 className="pd-year">{year}</h2>}
                        <article className="pd-entry">
                          <div className="pd-entry-date">
                            <span>{fmtShort.format(d)}</span>
                            <span className="pd-entry-wd">{weekdayName(d)}</span>
                          </div>
                          <div className="pd-entry-body">
                            {e.entry?.blocks.map((b, i) => <BlockView key={b.blockId ?? i} block={b} />)}
                            {e.links.map((l) => (
                              <p key={l.id} className="pd-link-row">
                                🔗 {l.title || prettyUrl(l.url)} <span className="print-muted">— {l.url}</span>
                                {l.note && <span className="print-muted"> · <FormattedText text={l.note} /></span>}
                              </p>
                            ))}
                          </div>
                        </article>
                      </div>
                    );
                  })}
                  {data?.truncated && <p className="print-muted mt-4 text-xs">Stampati i primi 2000 giorni.</p>}
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
