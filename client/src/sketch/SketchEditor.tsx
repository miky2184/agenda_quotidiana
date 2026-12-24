import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Eraser, Highlighter, PenLine, Plus, PrinterCheck, Redo2, Trash2, Undo2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { PrinterOffIcon } from '../components/PrinterOffIcon';
import {
  hitStroke,
  HIGHLIGHTER,
  PEN_COLORS,
  PEN_SIZE,
  SKETCH_DEFAULT_HEIGHT,
  SKETCH_MAX_HEIGHT,
  SKETCH_WIDTH,
  strokePath2D,
  type SketchData,
  type Stroke,
} from './strokes';

export interface SketchMeta {
  id: string;
  hideInPrint: boolean;
  updatedAt: string;
}

type ToolId = 'pen' | 'highlighter' | 'eraser';

interface Props {
  date: string;
  sketchId: string | null;
  onClose: () => void;
  onSaved: (meta: SketchMeta, isNew: boolean) => void;
  onDeleted: (id: string) => void;
}

const ERASER_RADIUS = 14;
const GROW = 300;

/**
 * Editor dello schizzo a tutto schermo. Palm rejection: appena si usa la Apple Pencil
 * il dito e il palmo non disegnano più; `touch-action: none` sull'area di disegno.
 */
export function SketchEditor({ date, sketchId, onClose, onSaved, onDeleted }: Props) {
  const [loading, setLoading] = useState(!!sketchId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [height, setHeight] = useState(SKETCH_DEFAULT_HEIGHT);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [undo, setUndo] = useState<Stroke[][]>([]);
  const [redo, setRedo] = useState<Stroke[][]>([]);
  const [tool, setTool] = useState<ToolId>('pen');
  const [color, setColor] = useState<string>(PEN_COLORS[0].color);
  const [hideInPrint, setHideInPrint] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [penMode, setPenMode] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(1);
  const live = useRef<Stroke | null>(null);
  const erasing = useRef<{ before: Stroke[]; removed: boolean } | null>(null);
  const activePointer = useRef<number | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  // Carica lo schizzo esistente.
  useEffect(() => {
    if (!sketchId) return;
    let alive = true;
    api<{ data: SketchData; hideInPrint: boolean }>(`/api/sketches/${sketchId}`)
      .then((r) => {
        if (!alive) return;
        setStrokes(r.data.strokes ?? []);
        setHeight(r.data.height ?? SKETCH_DEFAULT_HEIGHT);
        setHideInPrint(r.hideInPrint);
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : 'Serve la connessione per aprire lo schizzo'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [sketchId]);

  // Scala: la larghezza logica (1000) occupa tutta la larghezza disponibile.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / SKETCH_WIDTH);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(SKETCH_WIDTH * scale * dpr);
    const h = Math.round(height * scale * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
    const paint = (s: Stroke, isLive: boolean) => {
      ctx.globalAlpha = s.tool === 'highlighter' ? 0.35 : 1;
      ctx.fillStyle = s.color;
      ctx.fill(strokePath2D(s, isLive));
    };
    for (const s of strokesRef.current) paint(s, false);
    if (live.current) paint(live.current, true);
    ctx.globalAlpha = 1;
  }, [scale, height]);

  useEffect(draw, [draw, strokes]);

  const commit = (next: Stroke[]) => {
    setUndo((u) => [...u.slice(-99), strokesRef.current]);
    setRedo([]);
    setStrokes(next);
    setDirty(true);
  };

  // La penna resta "catturata" anche fuori dalla tela: si blocca al bordo e si arrotonda a 0,1
  // (meno byte da inviare e dati sempre entro i limiti del server).
  const toLogical = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const clamp = (v: number, max: number) => Math.round(Math.min(max, Math.max(0, Number.isFinite(v) ? v : 0)) * 10) / 10;
    return [clamp((e.clientX - rect.left) / scale, SKETCH_WIDTH), clamp((e.clientY - rect.top) / scale, height)] as const;
  };
  const pres = (p: number) => (p > 0 ? Math.round(Math.min(1, p) * 100) / 100 : 0.5);

  const eraseAt = (x: number, y: number) => {
    const cur = strokesRef.current;
    const keep = cur.filter((s) => !hitStroke(s, x, y, ERASER_RADIUS));
    if (keep.length !== cur.length) {
      strokesRef.current = keep;
      setStrokes(keep);
      if (erasing.current) erasing.current.removed = true;
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'pen' && !penMode) setPenMode(true);
    // Palm rejection: con la penna attiva, il palmo/dito non disegna.
    if ((penMode || e.pointerType === 'pen') && e.pointerType === 'touch') return;
    if (activePointer.current !== null || e.button > 0) return;
    e.preventDefault();
    activePointer.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* puntatore non più attivo: si disegna comunque finché resta sul canvas */
    }
    const [x, y] = toLogical(e);
    if (tool === 'eraser') {
      erasing.current = { before: strokesRef.current, removed: false };
      eraseAt(x, y);
      return;
    }
    const pressure = e.pointerType === 'pen';
    live.current =
      tool === 'highlighter'
        ? { tool: 'highlighter', color: HIGHLIGHTER.color, size: HIGHLIGHTER.size, points: [[x, y]] }
        : { tool: 'pen', color, size: PEN_SIZE, pressure, points: [pressure ? [x, y, pres(e.pressure)] : [x, y]] };
    draw();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerId !== activePointer.current) return;
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const [x, y] = toLogical(ev);
      if (tool === 'eraser') eraseAt(x, y);
      else if (live.current) live.current.points.push(live.current.pressure ? [x, y, pres(ev.pressure)] : [x, y]);
    }
    if (live.current) draw();
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerId !== activePointer.current) return;
    activePointer.current = null;
    if (erasing.current) {
      const { before, removed } = erasing.current;
      erasing.current = null;
      if (removed) {
        setUndo((u) => [...u.slice(-99), before]);
        setRedo([]);
        setDirty(true);
      }
      return;
    }
    const s = live.current;
    live.current = null;
    if (s) {
      // Tocco singolo: un puntino.
      if (s.points.length === 1) {
        const [x0, y0, p0] = s.points[0]!;
        s.points.push(p0 === undefined ? [x0 + 0.1, y0 + 0.1] : [x0 + 0.1, y0 + 0.1, p0]);
      }
      commit([...strokesRef.current, s]);
    }
  };

  const doUndo = useCallback(() => {
    setUndo((u) => {
      if (!u.length) return u;
      setRedo((r) => [...r, strokesRef.current]);
      setStrokes(u[u.length - 1]!);
      setDirty(true);
      return u.slice(0, -1);
    });
  }, []);
  const doRedo = useCallback(() => {
    setRedo((r) => {
      if (!r.length) return r;
      setUndo((u) => [...u, strokesRef.current]);
      setStrokes(r[r.length - 1]!);
      setDirty(true);
      return r.slice(0, -1);
    });
  }, []);

  const close = useCallback(() => {
    if (dirty && !window.confirm('Chiudere senza salvare lo schizzo?')) return;
    onClose();
  }, [dirty, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [close, doUndo, doRedo]);

  const save = async () => {
    if (!strokes.length && !sketchId) return onClose();
    setBusy(true);
    setError(null);
    const data: SketchData = { width: SKETCH_WIDTH, height, strokes };
    try {
      if (sketchId) {
        const meta = await api<SketchMeta>(`/api/sketches/${sketchId}`, { method: 'PATCH', body: { data, hideInPrint } });
        onSaved(meta, false);
      } else {
        const meta = await api<SketchMeta>('/api/sketches', { body: { date, data, hideInPrint } });
        onSaved(meta, true);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Serve la connessione per salvare lo schizzo');
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!sketchId || !window.confirm('Eliminare questo schizzo?')) return;
    setBusy(true);
    try {
      await api(`/api/sketches/${sketchId}`, { method: 'DELETE' });
      onDeleted(sketchId);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Serve la connessione per eliminare lo schizzo');
      setBusy(false);
    }
  };

  const toolBtn = (active: boolean) =>
    `grid place-items-center h-10 min-w-10 px-2 rounded-lg transition-colors ${active ? 'bg-accent/12 text-accent' : 'text-ink-soft hover:text-ink hover:bg-ink/5'}`;

  return (
    <div className="fixed inset-0 z-[75] flex flex-col bg-frame" role="dialog" aria-modal="true" aria-label="Schizzo">
      <div className="flex items-center gap-1 px-2 sm:px-4 py-2 border-b border-rule bg-paper pt-[max(0.5rem,env(safe-area-inset-top))] overflow-x-auto">
        <button className="btn-ghost" onClick={close} aria-label="Chiudi"><X size={20} /></button>
        <div className="flex items-center gap-0.5 mx-auto" role="toolbar" aria-label="Strumenti">
          {PEN_COLORS.map((p) => (
            <button
              key={p.color}
              className={toolBtn(tool === 'pen' && color === p.color)}
              onClick={() => {
                setTool('pen');
                setColor(p.color);
              }}
              aria-label={`Penna ${p.label}`}
              aria-pressed={tool === 'pen' && color === p.color}
              title={`Penna ${p.label}`}
            >
              <span className="relative">
                <PenLine size={19} style={{ color: p.color }} />
              </span>
            </button>
          ))}
          <button className={toolBtn(tool === 'highlighter')} onClick={() => setTool('highlighter')} aria-label="Evidenziatore" aria-pressed={tool === 'highlighter'} title="Evidenziatore">
            <Highlighter size={19} style={{ color: tool === 'highlighter' ? undefined : '#c9a227' }} />
          </button>
          <button className={toolBtn(tool === 'eraser')} onClick={() => setTool('eraser')} aria-label="Gomma" aria-pressed={tool === 'eraser'} title="Gomma (cancella il tratto)">
            <Eraser size={19} />
          </button>
          <span className="w-px h-6 bg-rule mx-1" aria-hidden />
          <button className={toolBtn(false)} onClick={doUndo} disabled={!undo.length} aria-label="Annulla" title="Annulla (⌘Z)"><Undo2 size={19} className={undo.length ? '' : 'opacity-40'} /></button>
          <button className={toolBtn(false)} onClick={doRedo} disabled={!redo.length} aria-label="Ripristina" title="Ripristina (⇧⌘Z)"><Redo2 size={19} className={redo.length ? '' : 'opacity-40'} /></button>
          <button
            className={toolBtn(hideInPrint)}
            onClick={() => {
              setHideInPrint((v) => !v);
              setDirty(true);
            }}
            aria-pressed={hideInPrint}
            aria-label={hideInPrint ? 'Non viene stampato: tocca per stamparlo' : 'Viene stampato: tocca per escluderlo dalla stampa'}
            title={hideInPrint ? 'Escluso dalla stampa' : 'Incluso nella stampa'}
          >
            {hideInPrint ? <PrinterOffIcon size={19} label="Escluso dalla stampa" /> : <PrinterCheck size={19} />}
          </button>
          {sketchId && (
            <button className={`${toolBtn(false)} hover:!text-danger`} onClick={remove} disabled={busy} aria-label="Elimina schizzo" title="Elimina schizzo">
              <Trash2 size={19} />
            </button>
          )}
        </div>
        <button className="btn-primary text-sm" onClick={save} disabled={busy || loading}>{busy ? 'Salvo…' : 'Fatto'}</button>
      </div>

      {error && <p className="px-4 py-2 text-sm text-danger bg-paper border-b border-rule" role="alert">{error}</p>}
      {penMode && <p className="px-4 py-1 text-[11px] text-ink-soft bg-paper border-b border-rule text-center">Apple Pencil attiva: solo la penna disegna, il palmo viene ignorato.</p>}

      <div className="flex-1 overflow-y-auto overscroll-contain px-2 sm:px-6 py-4">
        <div ref={wrapRef} className="mx-auto w-full max-w-[1100px]">
          {loading ? (
            <div className="sheet h-64 grid place-items-center text-ink-soft text-sm">Apro lo schizzo…</div>
          ) : (
            <>
              <div className="sketch-canvas sheet overflow-hidden" style={{ height: height * scale, ['--dot-gap' as string]: `${24 * scale}px` }}>
                <canvas
                  ref={canvasRef}
                  className={tool === 'eraser' ? 'cursor-cell' : 'cursor-crosshair'}
                  style={{ width: SKETCH_WIDTH * scale, height: height * scale, touchAction: 'none' }}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onContextMenu={(e) => e.preventDefault()}
                />
              </div>
              {height < SKETCH_MAX_HEIGHT && (
                <button className="mt-3 mx-auto flex items-center gap-1.5 btn-ghost text-sm" onClick={() => setHeight((h) => Math.min(SKETCH_MAX_HEIGHT, h + GROW))}>
                  <Plus size={15} /> Più spazio
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
