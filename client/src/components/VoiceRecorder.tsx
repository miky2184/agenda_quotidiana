import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, RotateCcw, Square, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import { recordingMime, transcribe } from '../lib/media';

const MAX_SECONDS = 5 * 60;

type Phase = 'starting' | 'recording' | 'transcribing' | 'error';

interface Props {
  /** Testo trascritto + ora di inizio della registrazione ("HH:MM"). */
  onText: (text: string, startedAt: Date) => void;
  onClose: () => void;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Nota vocale: MediaRecorder (WebM/Opus, o MP4/AAC su Safari iOS/iPadOS), invio al server per la
 * trascrizione e testo aggiunto agli appunti. L'audio non viene conservato.
 */
export function VoiceRecorder({ onText, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [error, setError] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const blob = useRef<Blob | null>(null);
  const startedAt = useRef(new Date());
  const cancelled = useRef(false);
  // onText cambia a ogni render della pagina: la registrazione non deve ripartire per questo.
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const stopTracks = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };

  const send = useCallback(
    async (audio: Blob) => {
      setPhase('transcribing');
      setError(null);
      try {
        const text = await transcribe(audio);
        // Annullato o chiuso durante la trascrizione: il testo non va inserito.
        if (cancelled.current) return;
        onTextRef.current(text, startedAt.current);
      } catch (e) {
        if (cancelled.current) return;
        setError(e instanceof ApiError ? e.message : 'Trascrizione non riuscita');
        setPhase('error');
      }
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    cancelled.current = false; // StrictMode monta due volte: si riparte puliti
    (async () => {
      const mime = recordingMime();
      if (mime === null || !navigator.mediaDevices?.getUserMedia) {
        setError('Questo browser non può registrare audio.');
        setPhase('error');
        return;
      }
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (!alive) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        const rec = new MediaRecorder(s, mime ? { mimeType: mime } : undefined);
        recorder.current = rec;
        chunks.current = [];
        rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
        rec.onstop = () => {
          stopTracks();
          if (cancelled.current) return;
          const audio = new Blob(chunks.current, { type: rec.mimeType || mime || 'audio/webm' });
          blob.current = audio;
          void send(audio);
        };
        startedAt.current = new Date();
        rec.start(1000);
        setPhase('recording');
      } catch (e) {
        const name = (e as DOMException).name;
        setError(
          name === 'NotAllowedError'
            ? 'Accesso al microfono negato: consentilo nelle impostazioni del browser.'
            : name === 'NotFoundError'
              ? 'Nessun microfono trovato.'
              : 'Impossibile avviare la registrazione.',
        );
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
      cancelled.current = true;
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stopTracks();
    };
  }, [send]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [phase]);

  const stop = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  useEffect(() => {
    if (seconds >= MAX_SECONDS) stop();
  }, [seconds]);

  const cancel = () => {
    cancelled.current = true;
    if (recorder.current?.state === 'recording') recorder.current.stop();
    stopTracks();
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fixed inset-0 z-[72] flex items-end sm:items-center justify-center bg-black/35" onMouseDown={(e) => e.target === e.currentTarget && phase !== 'transcribing' && cancel()}>
      <div role="dialog" aria-modal="true" aria-label="Nota vocale" className="sheet w-full sm:max-w-sm p-6 text-center rounded-b-none sm:rounded-b-[14px] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="flex justify-end -mt-3 -mr-3">
          <button className="btn-ghost !p-1" onClick={cancel} aria-label="Annulla"><X size={18} /></button>
        </div>
        {phase === 'starting' && <p className="text-sm text-ink-soft py-6">Attivo il microfono…</p>}
        {phase === 'recording' && (
          <>
            <div className="mx-auto grid place-items-center size-20 rounded-full bg-accent/10 voice-pulse" aria-hidden>
              <Mic size={30} className="text-accent" />
            </div>
            <p className="mt-4 font-display text-3xl tabular-nums text-ink" aria-live="off">{mmss(seconds)}</p>
            <p className="mt-1 text-xs text-ink-soft">Parla pure: al termine il testo finisce negli appunti.</p>
            <button className="mt-5 btn-primary inline-flex items-center gap-2" onClick={stop}>
              <Square size={14} fill="currentColor" /> Fine
            </button>
          </>
        )}
        {phase === 'transcribing' && (
          <div className="py-6" role="status">
            <Loader2 size={28} className="mx-auto animate-spin text-accent" />
            <p className="mt-3 text-sm text-ink-soft">Trascrivo la nota vocale…</p>
          </div>
        )}
        {phase === 'error' && (
          <div className="py-2">
            <p className="text-sm text-danger" role="alert">{error}</p>
            <div className="mt-5 flex justify-center gap-2">
              <button className="btn-ghost text-sm" onClick={cancel}>Chiudi</button>
              {blob.current && (
                <button className="btn-primary text-sm inline-flex items-center gap-1.5" onClick={() => void send(blob.current!)}>
                  <RotateCcw size={14} /> Riprova
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
