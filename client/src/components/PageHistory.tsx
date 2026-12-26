import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, History, RotateCcw, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { PMNode } from '../lib/types';
import { DocView } from './DocView';

interface VersionItem {
  id: string;
  createdAt: string;
  reason: 'auto' | 'deletion' | 'restore';
  chars: number;
  preview: string;
}

interface VersionList {
  items: VersionItem[];
  current: { chars: number; updatedAt: string } | null;
}

interface DiffLine {
  op: 'same' | 'add' | 'del';
  text: string;
}

interface VersionDetail {
  id: string;
  createdAt: string;
  reason: VersionItem['reason'];
  contentJson: PMNode;
  diff: DiffLine[] | null;
}

const fmtTime = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });

function whenLabel(iso: string): string {
  const d = new Date(iso);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  const prefix = diffDays === 0 ? 'oggi' : diffDays === 1 ? 'ieri' : fmtDay.format(d);
  return `${prefix}, ${fmtTime.format(d)}`;
}

const REASON: Record<VersionItem['reason'], string | null> = {
  auto: null,
  deletion: 'prima di una cancellazione',
  restore: 'prima di un ripristino',
};

/** Righe uguali lontane dalle modifiche: compresse in "… N righe uguali". */
type Row = DiffLine | { op: 'gap'; count: number };
function compact(diff: DiffLine[], context = 1): Row[] {
  const near = diff.map(() => false);
  diff.forEach((l, i) => {
    if (l.op === 'same') return;
    for (let k = Math.max(0, i - context); k <= Math.min(diff.length - 1, i + context); k++) near[k] = true;
  });
  const out: Row[] = [];
  let gap = 0;
  diff.forEach((l, i) => {
    if (l.op !== 'same' || near[i]) {
      if (gap) out.push({ op: 'gap', count: gap });
      gap = 0;
      out.push(l);
    } else gap++;
  });
  if (gap) out.push({ op: 'gap', count: gap });
  return out;
}

/**
 * Cronologia della pagina: le versioni conservate dal server (inizio di ogni sessione di scrittura,
 * grosse cancellazioni, prima dei ripristini), con le differenze rispetto ad ora e il ripristino.
 */
export function PageHistory({ date, onClose, onRestore }: { date: string; onClose: () => void; onRestore: (doc: PMNode, at: string) => void }) {
  const [list, setList] = useState<VersionList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<VersionDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [tab, setTab] = useState<'diff' | 'full'>('diff');
  const [restoring, setRestoring] = useState(false);
  const narrow = typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches;

  useEffect(() => {
    let alive = true;
    api<VersionList>(`/api/pages/${date}/versions`)
      .then((l) => {
        if (!alive) return;
        setList(l);
        if (!narrow && l.items[0]) setSelected(l.items[0].id);
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : 'La cronologia si può consultare solo con la connessione.'));
    return () => {
      alive = false;
    };
  }, [date, narrow]);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    setDetail(null);
    setDetailError(null);
    api<VersionDetail>(`/api/pages/${date}/versions/${selected}`)
      .then((d) => alive && setDetail(d))
      .catch((e) => alive && setDetailError(e instanceof ApiError ? e.message : 'Server irraggiungibile'));
    return () => {
      alive = false;
    };
  }, [date, selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const rows = useMemo(() => (detail?.diff ? compact(detail.diff) : null), [detail]);
  const changes = detail?.diff ? detail.diff.filter((l) => l.op !== 'same').length : 0;

  const restore = async () => {
    if (!detail) return;
    if (!window.confirm(`Ripristinare la pagina com'era ${whenLabel(detail.createdAt)}?\n\nLa versione attuale resta nella cronologia: potrai tornarci.`)) return;
    setRestoring(true);
    try {
      const res = await api<{ contentJson: PMNode }>(`/api/pages/${date}/versions/${detail.id}/restore`, { method: 'POST', body: {} });
      onRestore(res.contentJson, whenLabel(detail.createdAt));
    } catch (e) {
      setDetailError(e instanceof ApiError ? e.message : 'Server irraggiungibile');
      setRestoring(false);
    }
  };

  const item = list?.items.find((v) => v.id === selected);
  const showList = !narrow || !selected;
  const showDetail = !narrow || !!selected;

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/35 sm:px-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-title"
        className="sheet w-full sm:max-w-4xl h-[88dvh] sm:h-[80dvh] rounded-b-none sm:rounded-b-[14px] flex flex-col text-sm overflow-hidden"
      >
        <div className="flex items-center gap-2 px-5 pt-4 pb-3 border-b border-rule">
          {narrow && selected ? (
            <button className="btn-ghost !p-1 -ml-1" onClick={() => setSelected(null)} aria-label="Torna all'elenco"><ArrowLeft size={18} /></button>
          ) : (
            <History size={18} className="text-accent" aria-hidden />
          )}
          <h2 id="history-title" className="font-display text-lg text-ink">Cronologia</h2>
          <button className="ml-auto btn-ghost !p-1 -mr-1" onClick={onClose} aria-label="Chiudi"><X size={17} /></button>
        </div>

        {error ? (
          <p className="p-5 text-danger">{error}</p>
        ) : !list ? (
          <div className="p-5 space-y-3" aria-label="Caricamento">
            <div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" />
            <div className="h-4 w-1/3 rounded bg-rule/70 animate-pulse" />
          </div>
        ) : list.items.length === 0 ? (
          <div className="p-5 text-ink-soft space-y-2">
            <p>Ancora nessuna versione precedente per questo giorno.</p>
            <p className="text-xs">
              L'agenda conserva com'era la pagina all'inizio di ogni sessione di scrittura (dopo 10 minuti senza modifiche), prima delle cancellazioni consistenti e prima di ogni ripristino. Si tengono le ultime 50 versioni di ogni giorno.
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex">
            {showList && (
              <ul className="w-full sm:w-64 shrink-0 overflow-y-auto sm:border-r border-rule py-1" aria-label="Versioni">
                {list.items.map((v) => {
                  const delta = list.current ? v.chars - list.current.chars : null;
                  return (
                    <li key={v.id}>
                      <button
                        className={`w-full text-left px-5 sm:px-4 py-2.5 hover:bg-accent/5 ${v.id === selected ? 'bg-accent/10' : ''}`}
                        onClick={() => {
                          setSelected(v.id);
                          setTab('diff');
                        }}
                        aria-current={v.id === selected}
                      >
                        <span className="block font-medium text-ink">{whenLabel(v.createdAt)}</span>
                        {REASON[v.reason] && <span className="block text-[11px] text-accent">{REASON[v.reason]}</span>}
                        <span className="block text-xs text-ink-soft truncate">{v.preview.split('\n').find((l) => l.trim()) || 'senza testo'}</span>
                        <span className="block text-[11px] text-ink-soft">
                          {v.chars} caratteri
                          {delta ? ` · ${delta > 0 ? `${delta} in più` : `${-delta} in meno`} di ora` : delta === 0 ? ' · stessa lunghezza di ora' : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {showDetail && (
              <div className="flex-1 min-w-0 flex flex-col">
                {!selected ? (
                  <p className="p-5 text-ink-soft">Scegli una versione.</p>
                ) : detailError ? (
                  <p className="p-5 text-danger">{detailError}</p>
                ) : !detail ? (
                  <div className="p-5 space-y-3" aria-label="Caricamento">
                    <div className="h-4 w-2/3 rounded bg-rule/70 animate-pulse" />
                    <div className="h-4 w-1/2 rounded bg-rule/70 animate-pulse" />
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-1 px-5 pt-3">
                      <div className="inline-flex rounded-lg border border-rule p-0.5" role="tablist">
                        {(['diff', 'full'] as const).map((t) => (
                          <button
                            key={t}
                            role="tab"
                            aria-selected={tab === t}
                            onClick={() => setTab(t)}
                            className={`px-2.5 py-1 rounded-md text-xs ${tab === t ? 'bg-accent text-[var(--accent-ink)]' : 'text-ink-soft hover:text-ink'}`}
                          >
                            {t === 'diff' ? 'Cosa è cambiato' : 'Versione completa'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto px-5 py-3">
                      {tab === 'full' ? (
                        <DocView doc={detail.contentJson} className="history-doc" />
                      ) : !rows ? (
                        <p className="text-ink-soft">Pagina troppo lunga per confrontarla riga per riga: guarda la versione completa.</p>
                      ) : changes === 0 ? (
                        <p className="text-ink-soft">Il testo è uguale a quello di ora (possono cambiare foto, schizzi o formattazione).</p>
                      ) : (
                        <>
                          <p className="text-[11px] text-ink-soft mb-2">
                            <span className="diff-del px-1 rounded">rosso</span>: c'era in questa versione, ora non più ·{' '}
                            <span className="diff-add px-1 rounded">verde</span>: aggiunto dopo
                          </p>
                          <div className="font-body leading-relaxed">
                            {rows.map((r, i) =>
                              r.op === 'gap' ? (
                                <p key={i} className="text-[11px] text-ink-soft py-1">… {r.count === 1 ? '1 riga uguale' : `${r.count} righe uguali`}</p>
                              ) : (
                                <p key={i} className={`px-1.5 rounded whitespace-pre-wrap break-words ${r.op === 'del' ? 'diff-del' : r.op === 'add' ? 'diff-add' : ''}`}>
                                  <span className="sr-only">{r.op === 'del' ? 'tolta: ' : r.op === 'add' ? 'aggiunta: ' : ''}</span>
                                  {r.text || '\u00a0'}
                                </p>
                              ),
                            )}
                          </div>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-3 px-5 py-3 border-t border-rule pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                      <p className="text-xs text-ink-soft flex-1 min-w-0">
                        Com'era {item ? whenLabel(item.createdAt) : whenLabel(detail.createdAt)}
                      </p>
                      <button className="btn-primary inline-flex items-center gap-1.5" onClick={() => void restore()} disabled={restoring}>
                        <RotateCcw size={15} aria-hidden /> {restoring ? 'Ripristino…' : 'Ripristina'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
