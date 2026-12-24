import { config } from '../config.js';

/**
 * Client minimo per provider con API compatibile OpenAI: OpenAI, Gemini (endpoint
 * `/v1beta/openai`) e Ollama (`/v1`). Solo due chiamate: embedding e chat in streaming.
 */

/** Dimensione fissa della colonna pgvector (PRD: VECTOR(1536)). */
export const EMBED_DIM = 1536;

export class AiError extends Error {
  constructor(
    message: string,
    /** Messaggio in italiano da mostrare all'utente. */
    public userMessage: string,
  ) {
    super(message);
  }
}

export const aiConfigured = () => config.ai.provider !== '' && config.ai.url !== '';

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.ai.key) h.Authorization = `Bearer ${config.ai.key}`;
  return h;
}

async function post(path: string, body: unknown, signal: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${config.ai.url}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    if (err.name === 'TimeoutError' || err.name === 'AbortError') throw new AiError('timeout', 'Il servizio AI non ha risposto in tempo');
    throw new AiError(`${err.message}${err.cause?.code ? ` (${err.cause.code})` : ''}`, 'Servizio AI non raggiungibile');
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    const msg =
      res.status === 401 || res.status === 403
        ? 'Chiave del servizio AI non valida'
        : res.status === 404
          ? 'Modello AI non trovato: controlla AI_CHAT_MODEL / AI_EMBED_MODEL'
          : res.status === 429
            ? 'Il servizio AI è sovraccarico o hai superato la quota: riprova tra poco'
            : 'Il servizio AI ha restituito un errore';
    throw new AiError(`HTTP ${res.status} ${detail}`, msg);
  }
  return res;
}

/**
 * Porta un vettore a EMBED_DIM: zeri in coda se più corto (la similarità coseno non cambia),
 * troncato e rinormalizzato se più lungo (corretto per i modelli "Matryoshka" come
 * text-embedding-3 e gemini-embedding-001, a cui comunque chiediamo già 1536 dimensioni).
 */
export function fitDimensions(v: number[]): number[] {
  if (v.length === EMBED_DIM) return v;
  if (v.length < EMBED_DIM) return v.concat(new Array<number>(EMBED_DIM - v.length).fill(0));
  const cut = v.slice(0, EMBED_DIM);
  const norm = Math.hypot(...cut) || 1;
  return cut.map((x) => x / norm);
}

/** Embedding di più testi in una sola chiamata (ordine preservato). */
export async function embed(texts: string[], signal = AbortSignal.timeout(60_000)): Promise<number[][]> {
  if (!texts.length) return [];
  const body: Record<string, unknown> = { model: config.ai.embedModel, input: texts };
  // OpenAI e Gemini accettano `dimensions`; Ollama ha dimensione fissa per modello (si completa con zeri).
  if (config.ai.provider !== 'ollama') body.dimensions = EMBED_DIM;
  const res = await post('/embeddings', body, signal);
  const data = (await res.json()) as { data?: { index?: number; embedding?: unknown }[] };
  const rows = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  if (rows.length !== texts.length) throw new AiError(`embedding: ${rows.length} vettori per ${texts.length} testi`, 'Risposta non valida dal servizio AI');
  return rows.map((r) => {
    const v = r.embedding;
    if (!Array.isArray(v) || !v.length || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
      throw new AiError('embedding non numerico', 'Risposta non valida dal servizio AI');
    }
    return fitDimensions(v as number[]);
  });
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Risposta della chat in streaming (SSE in stile OpenAI): restituisce i pezzi di testo man mano. */
export async function* chatStream(messages: ChatMessage[], signal: AbortSignal): AsyncGenerator<string> {
  const res = await post('/chat/completions', { model: config.ai.chatModel, messages, stream: true, temperature: 0.2 }, signal);
  if (!res.body) throw new AiError('nessun corpo nella risposta', 'Risposta non valida dal servizio AI');
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') return;
      try {
        const j = JSON.parse(payload) as { choices?: { delta?: { content?: string | null } }[]; error?: { message?: string } };
        if (j.error) throw new AiError(j.error.message ?? 'errore', 'Il servizio AI ha restituito un errore');
        const piece = j.choices?.[0]?.delta?.content;
        if (piece) yield piece;
      } catch (e) {
        if (e instanceof AiError) throw e;
        // riga parziale o non JSON: si ignora
      }
    }
  }
}
