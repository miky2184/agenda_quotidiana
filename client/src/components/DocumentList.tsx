import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Download, FileSpreadsheet, FileText, FileType2, Loader2, Paperclip, Presentation, Trash2 } from 'lucide-react';
import { ApiError } from '../lib/api';
import { useLiveEvents } from '../lib/live';
import {
  DOCUMENT_ACCEPT,
  MAX_DOCUMENT_MB,
  docDetails,
  docKind,
  documentUrl,
  documentsApi,
  opensInline,
  type DayDocument,
  type DocKind,
} from '../lib/documents';

export interface DocumentsControl {
  pick: () => void;
}

interface Upload {
  key: string;
  name: string;
  error?: string;
}

const POLL_MS = 3000;
const ICONS: Record<DocKind, typeof FileText> = {
  pdf: FileType2,
  word: FileText,
  sheet: FileSpreadsheet,
  slides: Presentation,
  text: FileText,
};

/**
 * Documenti allegati al giorno: PDF, ricevute, Office, testo. PDF e testo si aprono nel browser
 * (isolati dal server), gli altri si scaricano; il testo dei PDF entra nella ricerca.
 */
export function DocumentList({ date, controlRef }: { date: string; controlRef: RefObject<DocumentsControl | null> }) {
  const [items, setItems] = useState<DayDocument[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => documentsApi.list(date).then(setItems).catch(() => {}), [date]);
  useEffect(() => {
    setItems([]);
    void load();
  }, [load]);
  useLiveEvents((ev) => ev.type === 'photos' || ev.type === 'resync', () => void load());

  // Testo in lettura: si ricontrolla finché è pronto.
  const pending = items.some((i) => i.textStatus === 'pending');
  useEffect(() => {
    if (!pending) return;
    const t = window.setInterval(load, POLL_MS);
    return () => window.clearInterval(t);
  }, [pending, load]);

  controlRef.current = { pick: () => inputRef.current?.click() };

  const addFiles = async (files: File[]) => {
    for (const file of files) {
      const key = `${file.name}-${file.size}-${Math.random()}`;
      const fail = (msg: string) => {
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: msg } : x)));
        window.setTimeout(() => setUploads((u) => u.filter((x) => x.key !== key)), 6000);
      };
      setUploads((u) => [...u, { key, name: file.name }]);
      if (file.size > MAX_DOCUMENT_MB * 1024 * 1024) {
        fail(`Troppo grande (massimo ${MAX_DOCUMENT_MB} MB)`);
        continue;
      }
      try {
        const item = await documentsApi.upload(date, file);
        setItems((xs) => [...xs, item]);
        setUploads((u) => u.filter((x) => x.key !== key));
      } catch (e) {
        fail(e instanceof ApiError ? e.message : 'Caricamento non riuscito');
      }
    }
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      accept={DOCUMENT_ACCEPT}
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
      aria-label="Documenti del giorno"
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
      <h3 className="section-label mb-2 flex items-center gap-2">
        Documenti
        <button type="button" className="btn-ghost !p-1 text-ink-soft" onClick={() => inputRef.current?.click()} aria-label="Allega documento" title="Allega documento">
          <Paperclip size={15} />
        </button>
      </h3>
      <ul className="divide-y divide-rule/60">
        {items.map((d) => (
          <DocumentRow
            key={d.id}
            doc={d}
            onChange={(n) => setItems((xs) => xs.map((x) => (x.id === n.id ? n : x)))}
            onDeleted={() => setItems((xs) => xs.filter((x) => x.id !== d.id))}
          />
        ))}
        {uploads.map((u) => (
          <li key={u.key} className="flex items-center gap-3 py-2 text-sm" role="status">
            {u.error ? <Paperclip size={18} className="text-danger shrink-0" /> : <Loader2 size={18} className="animate-spin text-ink-soft shrink-0" />}
            <span className="truncate">{u.name}</span>
            {u.error && <span className="text-xs text-danger">{u.error}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function DocumentRow({ doc, onChange, onDeleted }: { doc: DayDocument; onChange: (d: DayDocument) => void; onDeleted: () => void }) {
  const [caption, setCaption] = useState(doc.caption);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setCaption(doc.caption), [doc.caption]);
  const Icon = ICONS[docKind(doc.mimeType)];
  const inline = opensInline(doc.mimeType);

  const run = async (p: Promise<unknown>, after: (r: unknown) => void) => {
    setError(null);
    try {
      after(await p);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Serve la connessione al server');
    }
  };

  const saveCaption = () => {
    if (caption.trim() === doc.caption) return;
    void run(documentsApi.update(doc.id, caption), (r) => onChange(r as DayDocument));
  };

  return (
    <li className="flex items-start gap-3 py-2">
      <Icon size={20} className="mt-0.5 shrink-0 text-accent" aria-hidden />
      <div className="min-w-0 flex-1">
        <a
          href={documentUrl(doc.id, !inline)}
          {...(inline ? { target: '_blank', rel: 'noopener' } : { download: doc.fileName })}
          className="block truncate text-sm font-medium hover:text-accent hover:underline"
          title={inline ? 'Apri' : 'Scarica'}
        >
          {doc.fileName}
        </a>
        <p className="text-xs text-ink-soft flex items-center gap-1">
          {doc.textStatus === 'pending' && <Loader2 size={11} className="animate-spin" />}
          {docDetails(doc)}
        </p>
        <input
          className="mt-1 w-full bg-transparent text-sm text-ink-soft placeholder:text-ink-soft/60 focus:text-ink outline-none border-b border-transparent focus:border-rule"
          placeholder="Aggiungi una nota…"
          value={caption}
          maxLength={300}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={saveCaption}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') {
              setCaption(doc.caption);
              (e.target as HTMLInputElement).blur();
            }
          }}
          aria-label={`Nota su ${doc.fileName}`}
        />
        {error && <p className="text-xs text-danger" role="alert">{error}</p>}
      </div>
      <a href={documentUrl(doc.id, true)} download={doc.fileName} className="btn-ghost !p-1.5 text-ink-soft" aria-label={`Scarica ${doc.fileName}`} title="Scarica">
        <Download size={16} />
      </a>
      <button
        type="button"
        className="btn-ghost !p-1.5 text-ink-soft hover:text-danger"
        onClick={() => window.confirm(`Eliminare «${doc.fileName}»?`) && void run(documentsApi.remove(doc.id), onDeleted)}
        aria-label={`Elimina ${doc.fileName}`}
        title="Elimina"
      >
        <Trash2 size={16} />
      </button>
    </li>
  );
}
