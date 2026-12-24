import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { ArrowUp, BookOpen, Image as ImageIcon, RotateCcw, Sparkles, Square, WifiOff } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { searchStore } from '../lib/searchStore';
import { parseISODate } from '../lib/dates';
import { photoUrl } from '../lib/media';
import { useOnline } from '../lib/syncStatus';
import { useTagPrefs } from '../lib/tagPrefs';

interface AiStatus {
  available: boolean;
  message: string | null;
  indexedPages: number;
  pendingPages: number;
  indexError: string | null;
}
interface Source {
  date: string;
  kind: 'note' | 'photo';
  photoId: string | null;
  snippet: string;
}
interface Turn {
  question: string;
  answer: string;
  sources: Source[];
  state: 'loading' | 'streaming' | 'done' | 'error';
  error?: string;
}

const STORE_KEY = 'agenda:ai-chat';
const EXAMPLES = ["Cosa avevo scritto ieri?", "Quando sono andato dal dentista l'ultima volta?", 'Quanto ho speso in farmacia?'];
const fmtShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtLong = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });

function loadTurns(): Turn[] {
  try {
    const t = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? '[]') as Turn[];
    return t.filter((x) => x.state === 'done' || x.state === 'error');
  } catch {
    return [];
  }
}

/** Testo della risposta: **grassetto**, elenchi "- " e citazioni [[AAAA-MM-GG]] cliccabili. */
function AnswerText({ text, onDate }: { text: string; onDate: (iso: string) => void }) {
  const inline = (line: string, key: string): ReactNode[] => {
    const out: ReactNode[] = [];
    let i = 0;
    for (const part of line.split(/(\*\*[^*]+\*\*|\[\[\d{4}-\d{2}-\d{2}\]\])/g)) {
      const k = `${key}-${i++}`;
      if (!part) continue;
      const cite = /^\[\[(\d{4}-\d{2}-\d{2})\]\]$/.exec(part);
      const d = cite && parseISODate(cite[1]!);
      if (cite && d) {
        out.push(
          <button key={k} className="ai-cite" onClick={() => onDate(cite[1]!)} title={fmtLong.format(d)}>
            {fmtShort.format(d)}
          </button>,
        );
      } else if (part.startsWith('**') && part.endsWith('**')) out.push(<strong key={k}>{part.slice(2, -2)}</strong>);
      else out.push(part);
    }
    return out;
  };
  const blocks: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flushList = () => {
    if (list.length) blocks.push(<ul key={`l${blocks.length}`} className="list-disc pl-5 space-y-0.5">{list}</ul>);
    list = [];
  };
  // Durante lo streaming una citazione può essere a metà ("[[2026-1"): la si mostra solo completa.
  text.replace(/\[\[[\d-]{0,10}\]?$/, '').split('\n').forEach((raw, n) => {
    const line = raw.trimEnd();
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) list.push(<li key={n}>{inline(item[1]!, `i${n}`)}</li>);
    else {
      flushList();
      if (line.trim()) blocks.push(<p key={n}>{inline(line.replace(/^#+\s*/, ''), `p${n}`)}</p>);
    }
  });
  flushList();
  return <div className="ai-answer space-y-2">{blocks}</div>;
}

/** Tab "Chiedi all'Agenda": domande in linguaggio naturale, risposte solo dai propri appunti, con le date citate. */
export function AskAgenda() {
  const { private: privateTags } = useTagPrefs();
  const navigate = useNavigate();
  const online = useOnline();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>(loadTurns);
  const [q, setQ] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busy = turns.at(-1)?.state === 'loading' || turns.at(-1)?.state === 'streaming';

  const loadStatus = useCallback(() => {
    api<AiStatus>('/api/ai/status')
      .then((s) => {
        setStatus(s);
        setStatusError(null);
      })
      .catch((e) => setStatusError(e instanceof ApiError ? e.message : 'offline'));
  }, []);

  useEffect(() => {
    loadStatus();
    inputRef.current?.focus();
    return () => abortRef.current?.abort();
  }, [loadStatus]);

  // Mentre l'indice si riempie, il contatore si aggiorna da solo.
  useEffect(() => {
    if (!status?.available || !status.pendingPages) return;
    const t = window.setInterval(loadStatus, 8000);
    return () => window.clearInterval(t);
  }, [status?.available, status?.pendingPages, loadStatus]);

  useEffect(() => {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(turns.filter((t) => t.state === 'done' || t.state === 'error').slice(-10)));
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns]);

  const openDate = (iso: string) => {
    searchStore.close();
    navigate(`/day/${iso}`);
  };

  const patchLast = (fn: (t: Turn) => Turn) => setTurns((ts) => (ts.length ? [...ts.slice(0, -1), fn(ts[ts.length - 1]!)] : ts));

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    const history = turns
      .filter((t) => t.state === 'done' && t.answer)
      .slice(-3)
      .map((t) => ({ question: t.question, answer: t.answer.slice(0, 6000) }));
    setQ('');
    setTurns((ts) => [...ts, { question: text, answer: '', sources: [], state: 'loading' }]);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch('/api/ai/ask', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text, history }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const data = res.headers.get('content-type')?.includes('application/json') ? await res.json().catch(() => null) : null;
        throw new ApiError(res.status, data?.error ?? `Errore ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line) as { type: string; text?: string; sources?: Source[]; error?: string };
          if (ev.type === 'sources') patchLast((t) => ({ ...t, sources: ev.sources ?? [], state: 'streaming' }));
          else if (ev.type === 'delta') patchLast((t) => ({ ...t, answer: t.answer + (ev.text ?? ''), state: 'streaming' }));
          else if (ev.type === 'done') {
            finished = true;
            patchLast((t) => ({ ...t, state: 'done' }));
          } else if (ev.type === 'error') {
            finished = true;
            patchLast((t) => ({ ...t, state: 'error', error: ev.error ?? 'Risposta non riuscita' }));
          }
        }
      }
      if (!finished) patchLast((t) => ({ ...t, state: t.answer ? 'done' : 'error', error: t.answer ? undefined : 'Risposta interrotta' }));
    } catch (e) {
      if (ctrl.signal.aborted) {
        patchLast((t) => ({ ...t, state: t.answer ? 'done' : 'error', error: t.answer ? undefined : 'Domanda annullata' }));
      } else {
        patchLast((t) => ({
          ...t,
          state: 'error',
          error: e instanceof ApiError ? e.message : 'Serve la connessione al server per chiedere all’Agenda',
        }));
      }
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      inputRef.current?.focus();
    }
  };

  const stop = () => abortRef.current?.abort();
  const reset = () => {
    stop();
    setTurns([]);
    inputRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void ask(q);
    }
  };

  if (!online || statusError === 'offline') {
    return (
      <p className="flex items-center gap-2 px-5 py-8 text-sm text-ink-soft">
        <WifiOff size={16} /> Per chiedere all’Agenda serve la connessione.
      </p>
    );
  }
  if (statusError) return <p className="px-5 py-8 text-sm text-danger">{statusError}</p>;
  if (!status) return <p className="px-5 py-8 text-sm text-ink-soft animate-pulse">Un momento…</p>;
  if (!status.available) {
    return (
      <div className="px-6 py-10 text-center">
        <Sparkles className="mx-auto text-accent" aria-hidden />
        <p className="mt-3 font-body italic text-ink-soft">{status.message}</p>
        <p className="mt-2 text-xs text-ink-soft">Chiedi a chi gestisce il server di attivarla (vedi README, sezione «Chiedi alla tua Agenda»).</p>
      </div>
    );
  }

  return (
    <>
      <div ref={scrollRef} className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-5 min-h-[14rem]" aria-live="polite">
        {!turns.length && (
          <div className="text-sm text-ink-soft space-y-3">
            <p>Fai una domanda sui tuoi appunti, di qualunque anno: rispondo solo con quello che hai scritto e ti indico le date.</p>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((ex) => (
                <button key={ex} className="ai-example" onClick={() => void ask(ex)}>
                  {ex}
                </button>
              ))}
            </div>
            {privateTags.length > 0 && (
              <p className="text-xs">
                Le righe con {privateTags.map((t, i) => (
                  <span key={t}>{i > 0 && ' o '}<span className="tag-chip">#{t}</span></span>
                ))}{' '}
                non vengono mai lette dall’AI.
              </p>
            )}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className="space-y-2">
            <p className="ai-question">{t.question}</p>
            {t.state === 'loading' && <p className="text-sm text-ink-soft italic animate-pulse">Sfoglio l’agenda…</p>}
            {t.answer && <AnswerText text={t.answer} onDate={openDate} />}
            {t.state === 'streaming' && !t.answer && <p className="text-sm text-ink-soft italic animate-pulse">Scrivo la risposta…</p>}
            {t.state === 'error' && <p className="text-sm text-danger">{t.error}</p>}
            {t.sources.length > 0 && t.state !== 'loading' && (
              <details className="ai-sources" open={t.state === 'done' && i === turns.length - 1 && t.sources.length <= 3}>
                <summary className="text-xs text-ink-soft cursor-pointer select-none">
                  <BookOpen size={12} className="inline -mt-0.5 mr-1" aria-hidden />
                  {t.sources.length === 1 ? '1 giornata consultata' : `${t.sources.length} giornate consultate`}
                </summary>
                <ul className="mt-1.5 space-y-1">
                  {t.sources.map((s) => (
                    <li key={`${s.date}-${s.photoId ?? ''}`}>
                      <button className="w-full text-left flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-rule/40" onClick={() => openDate(s.date)}>
                        {s.kind === 'photo' && s.photoId ? (
                          <img src={photoUrl(s.photoId)} alt="" className="size-9 rounded object-cover shrink-0 bg-rule/50" loading="lazy" />
                        ) : null}
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-ink">
                            {s.kind === 'photo' && <ImageIcon size={11} className="inline -mt-0.5 mr-1" aria-hidden />}
                            {fmtLong.format(parseISODate(s.date)!)}
                          </span>
                          <span className="text-xs text-ink-soft line-clamp-1">{s.snippet}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ))}
      </div>

      <div className="border-t border-rule px-3 py-2.5">
        {(status.pendingPages > 0 || status.indexError) && (
          <p className="px-2 pb-1.5 text-[11px] text-ink-soft">
            {status.indexError ?? `Sto ancora leggendo ${status.pendingPages === 1 ? '1 giorno' : `${status.pendingPages} giorni`}: le risposte potrebbero essere incomplete.`}
          </p>
        )}
        <div className="flex items-end gap-2">
          {turns.length > 0 && (
            <button className="btn-ghost !p-2 shrink-0" onClick={reset} aria-label="Nuova conversazione" title="Nuova conversazione">
              <RotateCcw size={16} />
            </button>
          )}
          <textarea
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            maxLength={1000}
            placeholder={turns.length ? 'Chiedi ancora…' : "Chiedi all'Agenda…"}
            aria-label="Domanda per l'Agenda"
            className="ai-input flex-1 resize-none bg-transparent outline-none text-base text-ink placeholder:text-ink-soft/70 py-2 px-2 max-h-32"
            enterKeyHint="send"
          />
          {busy ? (
            <button className="btn-ghost !p-2 shrink-0" onClick={stop} aria-label="Ferma la risposta" title="Ferma">
              <Square size={16} />
            </button>
          ) : (
            <button className="btn-primary !p-2 !rounded-full shrink-0" onClick={() => void ask(q)} disabled={!q.trim()} aria-label="Invia la domanda">
              <ArrowUp size={16} />
            </button>
          )}
        </div>
      </div>
    </>
  );
}

