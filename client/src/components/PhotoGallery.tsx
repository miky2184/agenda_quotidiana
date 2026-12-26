import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ChevronLeft, ChevronRight, Copy, ImagePlus, Loader2, PrinterCheck, RotateCcw, ScanText, Trash2, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import { attachmentsApi, photoUrl, type Attachment } from '../lib/media';
import { isNoPrint } from '../lib/noprint';
import { PrinterOffIcon } from './PrinterOffIcon';
import { useLiveEvents } from '../lib/live';

export interface GalleryControl {
  pick: () => void;
}

interface Upload {
  key: string;
  name: string;
  error?: string;
}

const POLL_MS = 4000;

/**
 * Foto "polaroid" del giorno: upload (anche più foto o trascinandole), testo riconosciuto (OCR),
 * didascalia, esclusione dalla stampa. Le immagini arrivano solo dalle API autenticate.
 */
export function PhotoGallery({ date, controlRef }: { date: string; controlRef: RefObject<GalleryControl | null> }) {
  const [items, setItems] = useState<Attachment[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => attachmentsApi.list(date).then(setItems).catch(() => {}), [date]);
  useEffect(() => {
    void load();
  }, [load]);
  // Foto aggiunte, tolte o modificate da un altro dispositivo.
  useLiveEvents((ev) => ev.type === 'photos' || ev.type === 'resync', () => void load());

  // OCR in corso: si ricontrolla finché il testo è pronto.
  const pending = items.some((i) => i.ocrStatus === 'pending');
  useEffect(() => {
    if (!pending) return;
    const t = window.setInterval(load, POLL_MS);
    return () => window.clearInterval(t);
  }, [pending, load]);

  controlRef.current = { pick: () => inputRef.current?.click() };

  const addFiles = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    for (const file of images) {
      const key = `${file.name}-${file.size}-${Math.random()}`;
      setUploads((u) => [...u, { key, name: file.name }]);
      try {
        const item = await attachmentsApi.upload(date, file);
        setItems((xs) => [...xs, item]);
        setUploads((u) => u.filter((x) => x.key !== key));
      } catch (e) {
        const msg = e instanceof ApiError ? e.message : 'Upload non riuscito';
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: msg } : x)));
        window.setTimeout(() => setUploads((u) => u.filter((x) => x.key !== key)), 6000);
      }
    }
  };

  const patch = (item: Attachment) => setItems((xs) => xs.map((x) => (x.id === item.id ? item : x)));
  const removed = (id: string) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
    setOpen(null);
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      accept="image/*"
      multiple
      hidden
      onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = '';
        void addFiles(files);
      }}
    />
  );

  if (!items.length && !uploads.length) return input;

  return (
    <section
      className={`px-6 sm:px-9 pt-4 pb-6 border-t border-rule/70 ${drag ? 'bg-accent/5' : ''}`}
      aria-label="Foto del giorno"
      onDragOver={(e) => {
        if ([...e.dataTransfer.types].includes('Files')) {
          e.preventDefault();
          setDrag(true);
        }
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        void addFiles([...e.dataTransfer.files]);
      }}
    >
      {input}
      <h3 className="section-label mb-3 flex items-center gap-2">
        Foto
        <button type="button" className="btn-ghost !p-1 text-ink-soft" onClick={() => inputRef.current?.click()} aria-label="Aggiungi foto" title="Aggiungi foto">
          <ImagePlus size={15} />
        </button>
      </h3>
      <ul className="flex flex-wrap gap-4">
        {items.map((it, i) => (
          <li key={it.id}>
            <button type="button" className="polaroid" onClick={() => setOpen(i)} aria-label={it.caption ? `Foto: ${it.caption}` : 'Apri foto'}>
              <img src={photoUrl(it.id)} alt={it.caption ?? ''} loading="lazy" draggable={false} />
              <span className="polaroid-caption">{it.caption || '\u00a0'}</span>
              {(it.hideInPrint || isNoPrint(it.caption)) && (
                <span className="polaroid-flag" title="Non viene stampata"><PrinterOffIcon size={12} label="Non viene stampata" /></span>
              )}
              {it.ocrStatus === 'pending' && <span className="polaroid-ocr" title="Leggo il testo…"><Loader2 size={11} className="animate-spin" /></span>}
            </button>
          </li>
        ))}
        {uploads.map((u) => (
          <li key={u.key}>
            <div className={`polaroid is-uploading ${u.error ? 'has-error' : ''}`} role="status">
              <span className="polaroid-placeholder">
                {u.error ? <span className="text-[11px] text-danger px-2 text-center">{u.error}</span> : <Loader2 size={20} className="animate-spin text-ink-soft" />}
              </span>
              <span className="polaroid-caption truncate">{u.name}</span>
            </div>
          </li>
        ))}
      </ul>
      {open !== null && items[open] && (
        <Lightbox
          key={items[open].id}
          item={items[open]}
          index={open}
          count={items.length}
          onNav={(d) => setOpen((o) => (o === null ? o : (o + d + items.length) % items.length))}
          onClose={() => setOpen(null)}
          onChange={patch}
          onDeleted={removed}
        />
      )}
    </section>
  );
}

function Lightbox({
  item,
  index,
  count,
  onNav,
  onClose,
  onChange,
  onDeleted,
}: {
  item: Attachment;
  index: number;
  count: number;
  onNav: (delta: number) => void;
  onClose: () => void;
  onChange: (a: Attachment) => void;
  onDeleted: (id: string) => void;
}) {
  const [caption, setCaption] = useState(item.caption ?? '');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') {
        if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
        return;
      }
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') onNav(1);
      if (e.key === 'ArrowLeft') onNav(-1);
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, onNav]);

  const run = async (p: Promise<Attachment | null>, after?: (a: Attachment | null) => void) => {
    setError(null);
    try {
      const a = await p;
      if (a) onChange(a);
      after?.(a);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Serve la connessione al server');
    }
  };

  const saveCaption = () => {
    if (caption.trim() === (item.caption ?? '')) return;
    void run(attachmentsApi.update(item.id, { caption }));
  };

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Foto" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="lightbox-bar">
        <span className="text-xs tabular-nums opacity-70">{index + 1} / {count}</span>
        <button className="lightbox-btn ml-auto" onClick={onClose} aria-label="Chiudi"><X size={20} /></button>
      </div>
      <div className="lightbox-stage" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        {count > 1 && <button className="lightbox-btn lightbox-prev" onClick={() => onNav(-1)} aria-label="Foto precedente"><ChevronLeft size={26} /></button>}
        <img src={photoUrl(item.id, 'file')} alt={item.caption ?? ''} />
        {count > 1 && <button className="lightbox-btn lightbox-next" onClick={() => onNav(1)} aria-label="Foto successiva"><ChevronRight size={26} /></button>}
      </div>
      <div className="lightbox-panel">
        <input
          className="lightbox-caption"
          placeholder="Scrivi una didascalia…"
          value={caption}
          maxLength={300}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={saveCaption}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label="Didascalia"
        />
        <div className="flex flex-wrap items-center gap-1 mt-2">
          <button
            className="lightbox-btn text-sm gap-1.5"
            onClick={() => void run(attachmentsApi.update(item.id, { hideInPrint: !item.hideInPrint }))}
            aria-pressed={item.hideInPrint}
          >
            {item.hideInPrint ? <PrinterOffIcon size={16} label="Non viene stampata" /> : <PrinterCheck size={16} />}
            {item.hideInPrint ? 'Non stampare' : 'Si stampa'}
          </button>
          <button
            className="lightbox-btn text-sm gap-1.5 ml-auto hover:!text-red-300"
            onClick={() => window.confirm('Eliminare questa foto?') && void run(attachmentsApi.remove(item.id), () => onDeleted(item.id))}
          >
            <Trash2 size={16} /> Elimina
          </button>
        </div>
        <div className="mt-3 text-sm">
          <p className="flex items-center gap-1.5 text-xs uppercase tracking-wider opacity-70">
            <ScanText size={14} /> Testo nella foto
          </p>
          {item.ocrStatus === 'pending' && <p className="mt-1 opacity-80 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Lo sto leggendo…</p>}
          {item.ocrStatus === 'failed' && (
            <p className="mt-1 opacity-80 flex items-center gap-2">
              Lettura non riuscita.
              <button className="underline" onClick={() => void run(attachmentsApi.retryOcr(item.id))}><RotateCcw size={12} className="inline" /> Riprova</button>
            </p>
          )}
          {item.ocrStatus === 'done' &&
            (item.ocrText ? (
              <div className="relative mt-1">
                <pre className="lightbox-ocr">{item.ocrText}</pre>
                <button
                  className="lightbox-btn absolute top-1 right-1 !p-1"
                  onClick={() => {
                    void navigator.clipboard?.writeText(item.ocrText).then(() => {
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1500);
                    });
                  }}
                  aria-label="Copia il testo"
                  title={copied ? 'Copiato' : 'Copia il testo'}
                >
                  <Copy size={14} />
                </button>
              </div>
            ) : (
              <p className="mt-1 opacity-70 italic">Nessun testo riconosciuto.</p>
            ))}
        </div>
        {error && <p className="mt-2 text-sm text-red-300" role="alert">{error}</p>}
      </div>
    </div>
  );
}
