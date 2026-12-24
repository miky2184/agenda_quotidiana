import type { FastifyInstance } from 'fastify';
import type {} from '@fastify/multipart';
import { config } from '../config.js';
import { requireAuth } from '../auth/plugin.js';

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // limite dell'API Whisper di OpenAI
const TIMEOUT_MS = 120_000;

/** MIME → estensione: il servizio di trascrizione riconosce il formato dal nome del file. */
const AUDIO_TYPES: Record<string, string> = {
  'audio/mp4': 'm4a', // Safari iOS / iPadOS / macOS
  'audio/x-m4a': 'm4a',
  'audio/aac': 'm4a',
  'audio/webm': 'webm', // Chrome, Firefox, Edge
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

export const voiceAvailable = () => config.whisper.url !== '';

/**
 * Nota vocale → testo: l'audio passa al servizio di trascrizione configurato (compatibile OpenAI)
 * e non viene salvato. Il testo torna al client, che lo aggiunge agli appunti come "HH:MM — testo".
 */
export async function voiceRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/voice/status', { preHandler: requireAuth }, async () => ({ available: voiceAvailable() }));

  app.post(
    '/api/voice/transcribe',
    { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (!voiceAvailable()) return reply.code(503).send({ error: 'Trascrizione non configurata sul server' });
      const file = await req.file({ limits: { fileSize: MAX_AUDIO_BYTES, files: 1 } });
      if (!file) return reply.code(400).send({ error: 'Nessun audio ricevuto' });
      const mime = file.mimetype.split(';')[0]!.trim().toLowerCase();
      const ext = AUDIO_TYPES[mime];
      if (!ext) return reply.code(415).send({ error: 'Formato audio non supportato' });
      let audio: Buffer;
      try {
        audio = await file.toBuffer();
      } catch {
        return reply.code(413).send({ error: 'Nota vocale troppo lunga (massimo 25 MB)' });
      }
      if (audio.length < 512) return reply.code(400).send({ error: 'Nota vocale vuota' });

      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), `nota.${ext}`);
      form.append('model', config.whisper.model);
      form.append('language', 'it');
      form.append('response_format', 'json');
      try {
        const res = await fetch(`${config.whisper.url}/audio/transcriptions`, {
          method: 'POST',
          headers: config.whisper.key ? { Authorization: `Bearer ${config.whisper.key}` } : undefined,
          body: form,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) {
          req.log.warn({ status: res.status, body: (await res.text()).slice(0, 300) }, 'trascrizione rifiutata');
          return reply.code(502).send({ error: 'Il servizio di trascrizione ha rifiutato la nota vocale' });
        }
        const data = (await res.json()) as { text?: unknown };
        const text = typeof data.text === 'string' ? data.text.replace(/\s+/g, ' ').trim().slice(0, 10_000) : '';
        if (!text) return reply.code(422).send({ error: 'Non ho sentito parole nella nota vocale' });
        return { text };
      } catch (e) {
        req.log.warn({ err: (e as Error).message }, 'trascrizione non riuscita');
        return reply.code(502).send({ error: 'Servizio di trascrizione non raggiungibile' });
      }
    },
  );
}
