import { createHash } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { config } from '../config.js';
import { sql } from '../db/client.js';
import { aiConfigured, embed, EMBED_DIM, AiError } from './ai.js';
import { DEFAULT_TAGS, getUserTags, hasTag } from '../lib/userTags.js';
import { textBlocks, type PMNode } from '../lib/extract.js';

/**
 * Indice semantico per "Chiedi alla tua Agenda".
 *  - daily_embeddings (pgvector) si crea all'avvio solo se l'estensione `vector` è disponibile;
 *  - ogni giornata diventa brani di testo (appunti + didascalie/testo delle foto), con la data in testa;
 *  - le righe con un tag privato (default #privato) non lasciano mai il server: niente indice, niente provider AI;
 *  - un lavoro in background reindicizza le giornate cambiate (ai_index_state), sempre per user_id.
 */

export type AiUnavailableReason = 'not_configured' | 'no_pgvector' | 'no_permission' | 'error';

let vectorReady = false;
let unavailable: AiUnavailableReason = 'not_configured';
let logger: FastifyBaseLogger | null = null;

export function aiStatus(): { available: boolean; reason?: AiUnavailableReason } {
  return vectorReady ? { available: true } : { available: false, reason: unavailable };
}

/** Prepara pgvector e la tabella dei vettori. Non blocca l'avvio dell'app in caso di problemi. */
export async function initAi(log: FastifyBaseLogger): Promise<void> {
  logger = log;
  if (config.ai.invalidProvider) log.warn(`AI_PROVIDER="${config.ai.invalidProvider}" non riconosciuto: usa openai, gemini o ollama`);
  if (!aiConfigured()) return;
  try {
    const [ext] = await sql`SELECT 1 FROM pg_extension WHERE extname = 'vector'`;
    if (!ext) {
      const [avail] = await sql`SELECT 1 FROM pg_available_extensions WHERE name = 'vector'`;
      if (!avail) {
        unavailable = 'no_pgvector';
        log.error("AI: estensione pgvector assente. Sull'host: sudo apt install postgresql-18-pgvector, poi riavvia l'agenda");
        return;
      }
      try {
        await sql`CREATE EXTENSION IF NOT EXISTS vector`;
      } catch (e) {
        unavailable = 'no_permission';
        log.error(
          { err: (e as Error).message },
          'AI: impossibile attivare pgvector con questo utente. Sull\'host: sudo -u postgres psql -d <database> -c "CREATE EXTENSION vector;" e riavvia',
        );
        return;
      }
    }
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS daily_embeddings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        page_date DATE NOT NULL,
        kind TEXT NOT NULL DEFAULT 'note',
        ref_id UUID,
        chunk_index INTEGER NOT NULL DEFAULT 0,
        chunk_text TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        model TEXT NOT NULL,
        embedding VECTOR(${EMBED_DIM}) NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        FOREIGN KEY (user_id, page_date) REFERENCES daily_pages(user_id, page_date) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_daily_embeddings_hnsw ON daily_embeddings USING hnsw (embedding vector_cosine_ops);
      CREATE INDEX IF NOT EXISTS idx_daily_embeddings_page ON daily_embeddings (user_id, page_date);
    `);
    vectorReady = true;
    log.info(`AI pronta: ${config.ai.provider} · chat ${config.ai.chatModel} · embedding ${config.ai.embedModel}`);
  } catch (e) {
    unavailable = 'error';
    log.error({ err: (e as Error).message }, 'AI: preparazione di pgvector non riuscita');
  }
}

// --- Brani -------------------------------------------------------------------

const CHUNK_CHARS = 800;
const MAX_CHUNKS_PER_PAGE = 60;
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const WEEKDAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];

/** "lunedì 28 dicembre 2026" da YYYY-MM-DD (calendario puro, senza fusi). */
export function italianDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WEEKDAYS[wd]} ${d} ${MONTHS[m - 1]} ${y}`;
}

export interface Chunk {
  kind: 'note' | 'photo';
  refId: string | null;
  text: string;
}

/** Spezza una riga troppo lunga su frasi, poi a forza. */
function splitLong(line: string): string[] {
  if (line.length <= CHUNK_CHARS) return [line];
  const out: string[] = [];
  let cur = '';
  for (const part of line.split(/(?<=[.!?;])\s+/)) {
    if (cur && cur.length + part.length + 1 > CHUNK_CHARS) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? `${cur} ${part}` : part;
    while (cur.length > CHUNK_CHARS) {
      out.push(cur.slice(0, CHUNK_CHARS));
      cur = cur.slice(CHUNK_CHARS);
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function buildChunks(
  date: string,
  contentText: string,
  photos: { id: string; caption: string | null; ocrText: string }[],
  privateTags: readonly string[] = DEFAULT_TAGS.private,
): Chunk[] {
  const isPrivate = (t: string) => hasTag(t, privateTags);
  const head = `[${italianDate(date)} · ${date}]`;
  const chunks: Chunk[] = [];
  let cur = '';
  const flush = () => {
    if (cur.trim()) chunks.push({ kind: 'note', refId: null, text: `${head}\n${cur.trim()}` });
    cur = '';
  };
  for (const raw of contentText.split('\n')) {
    const line = raw.trim();
    if (!line || isPrivate(line)) continue;
    for (const piece of splitLong(line)) {
      if (cur && cur.length + piece.length + 1 > CHUNK_CHARS) flush();
      cur = cur ? `${cur}\n${piece}` : piece;
    }
  }
  flush();
  for (const p of photos) {
    const caption = (p.caption ?? '').trim();
    if (isPrivate(caption)) continue;
    const ocr = p.ocrText
      .split('\n')
      .filter((l) => !isPrivate(l))
      .join('\n')
      .trim()
      .slice(0, 1200);
    if (!caption && !ocr) continue;
    const body = [caption && `Foto: ${caption}`, ocr && `Testo nella foto: ${ocr}`].filter(Boolean).join('\n');
    chunks.push({ kind: 'photo', refId: p.id, text: `${head}\n${caption ? body : `Foto.\n${body}`}` });
  }
  return chunks.slice(0, MAX_CHUNKS_PER_PAGE);
}

const hashChunk = (c: Chunk) => createHash('sha1').update(`${config.ai.embedModel}\n${c.kind}\n${c.refId ?? ''}\n${c.text}`).digest('hex');
const vectorLiteral = (v: number[]) => `[${v.join(',')}]`;
/** Letterale array Postgres: solo per valori già validati (UUID, date ISO), senza virgole né graffe. */
const pgArray = (xs: string[]) => `{${xs.join(',')}}`;

// --- Indicizzazione in background ---------------------------------------------

let running = false;
let again = false;
let lastError = '';

/** Giornata da reindicizzare alla prossima passata (foto aggiunte, OCR finito, didascalie…). */
export async function markAiDirty(userId: string, date: string): Promise<void> {
  if (!aiConfigured()) return;
  // Mai bloccante per chi chiama (upload, OCR): al limite la giornata si aggiorna più tardi.
  await sql`DELETE FROM ai_index_state WHERE user_id = ${userId} AND page_date = ${date}`.catch((e: Error) =>
    logger?.warn({ err: e.message }, 'AI: segnalazione giornata da reindicizzare non riuscita'),
  );
}

interface DirtyPage {
  user_id: string;
  date: string;
  content_json: PMNode;
  updated_at: string;
}

/**
 * Testo della pagina per l'AI: un paragrafo per riga. Gli a capo dentro un paragrafo (Maiusc+Invio)
 * diventano spazi, così un tag privato esclude tutto il paragrafo, come in stampa.
 */
export function aiText(doc: PMNode): string {
  return textBlocks(doc)
    .map((b) => b.text.replace(/\s*\n\s*/g, ' '))
    .join('\n');
}

async function nextDirtyPages(limit: number): Promise<DirtyPage[]> {
  // Le pagine toccate negli ultimi 15 s aspettano: durante la scrittura l'autosave è continuo.
  return sql<DirtyPage[]>`
    SELECT p.user_id, p.page_date::text AS date, p.content_json, p.updated_at::text AS updated_at
    FROM daily_pages p
    LEFT JOIN ai_index_state s ON s.user_id = p.user_id AND s.page_date = p.page_date
    WHERE (s.page_date IS NULL OR s.indexed_at < p.updated_at OR s.model <> ${config.ai.embedModel})
      AND p.updated_at < now() - interval '15 seconds'
    ORDER BY p.updated_at DESC
    LIMIT ${limit}`;
}

async function indexPages(pages: DirtyPage[]): Promise<void> {
  const plans = [];
  for (const p of pages) {
    const photos = await sql<{ id: string; caption: string | null; ocr_text: string }[]>`
      SELECT id, caption, ocr_text FROM daily_attachments
      WHERE user_id = ${p.user_id} AND page_date = ${p.date} ORDER BY created_at`;
    // Documenti allegati: come le foto, con il nome del file accanto alla descrizione.
    const docs = await sql<{ id: string; caption: string; file_name: string; text_content: string }[]>`
      SELECT id, caption, file_name, text_content FROM daily_documents
      WHERE user_id = ${p.user_id} AND page_date = ${p.date} ORDER BY created_at`;
    const chunks = buildChunks(
      p.date,
      aiText(p.content_json),
      [
        ...photos.map((r) => ({ id: r.id, caption: r.caption, ocrText: r.ocr_text })),
        ...docs.map((d) => ({ id: d.id, caption: [d.file_name, d.caption].filter(Boolean).join(' · '), ocrText: d.text_content })),
      ],
      (await getUserTags(p.user_id)).private,
    ).map((c, i) => ({ ...c, index: i, hash: hashChunk(c) }));
    const existing = await sql<{ id: string; content_hash: string }[]>`
      SELECT id, content_hash FROM daily_embeddings WHERE user_id = ${p.user_id} AND page_date = ${p.date}`;
    const have = new Set(existing.map((e) => e.content_hash));
    const keep = new Set(chunks.map((c) => c.hash));
    plans.push({
      page: p,
      toAdd: chunks.filter((c) => !have.has(c.hash)),
      toRemove: existing.filter((e) => !keep.has(e.content_hash)).map((e) => e.id),
      vectors: [] as number[][],
    });
  }

  // Embedding a lotti (una chiamata ogni 32 brani, anche di giornate diverse).
  const all = plans.flatMap((pl) => pl.toAdd.map((c) => ({ pl, c })));
  for (let i = 0; i < all.length; i += 32) {
    const batch = all.slice(i, i + 32);
    const vecs = await embed(batch.map((b) => b.c.text));
    batch.forEach((b, j) => b.pl.vectors.push(vecs[j]!));
  }

  for (const pl of plans) {
    const { page: p } = pl;
    await sql.begin(async (tx) => {
      if (pl.toRemove.length) await tx`DELETE FROM daily_embeddings WHERE user_id = ${p.user_id} AND id = ANY(${pgArray(pl.toRemove)}::uuid[])`;
      for (let j = 0; j < pl.toAdd.length; j++) {
        const c = pl.toAdd[j]!;
        await tx`
          INSERT INTO daily_embeddings (user_id, page_date, kind, ref_id, chunk_index, chunk_text, content_hash, model, embedding)
          VALUES (${p.user_id}, ${p.date}, ${c.kind}, ${c.refId}, ${c.index}, ${c.text}, ${c.hash}, ${config.ai.embedModel},
                  ${vectorLiteral(pl.vectors[j]!)}::vector)`;
      }
      // indexed_at = updated_at letto: una modifica arrivata nel frattempo resta "da fare".
      await tx`
        INSERT INTO ai_index_state (user_id, page_date, model, indexed_at)
        VALUES (${p.user_id}, ${p.date}, ${config.ai.embedModel}, ${p.updated_at}::timestamptz)
        ON CONFLICT (user_id, page_date) DO UPDATE SET model = EXCLUDED.model, indexed_at = EXCLUDED.indexed_at`;
    });
  }
}

/** Avvia (o ri-avvia) l'indicizzazione delle giornate cambiate. Non blocca il chiamante. */
export function kickAiIndex(): void {
  if (!vectorReady) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  void (async () => {
    try {
      do {
        again = false;
        for (;;) {
          const pages = await nextDirtyPages(20);
          if (!pages.length) break;
          await indexPages(pages);
        }
      } while (again);
      if (lastError) logger?.info('AI: indicizzazione ripresa');
      lastError = '';
    } catch (e) {
      const msg = e instanceof AiError ? `${e.userMessage} — ${e.message}` : (e as Error).message;
      // Stesso errore a ogni minuto (chiave sbagliata, servizio spento): lo si registra una volta sola.
      if (msg !== lastError) logger?.warn({ err: msg }, 'AI: indicizzazione sospesa, riprovo più tardi');
      lastError = msg;
    } finally {
      running = false;
    }
  })();
}

export async function indexCounts(userId: string): Promise<{ indexed: number; pending: number }> {
  if (!vectorReady) return { indexed: 0, pending: 0 };
  const [r] = await sql<{ indexed: number; pending: number }[]>`
    SELECT count(*) FILTER (WHERE s.page_date IS NOT NULL AND s.indexed_at >= p.updated_at AND s.model = ${config.ai.embedModel})::int AS indexed,
           count(*) FILTER (WHERE s.page_date IS NULL OR s.indexed_at < p.updated_at OR s.model <> ${config.ai.embedModel})::int AS pending
    FROM daily_pages p
    LEFT JOIN ai_index_state s ON s.user_id = p.user_id AND s.page_date = p.page_date
    WHERE p.user_id = ${userId}`;
  return r ?? { indexed: 0, pending: 0 };
}

export const lastIndexError = () => lastError;

/** Giornate indicizzate e in attesa, di tutti gli utenti (dashboard admin). */
export async function indexCountsAll(): Promise<{ indexed: number; pending: number } | null> {
  if (!vectorReady) return null;
  const [r] = await sql<{ indexed: number; pending: number }[]>`
    SELECT count(*) FILTER (WHERE s.page_date IS NOT NULL AND s.indexed_at >= p.updated_at AND s.model = ${config.ai.embedModel})::int AS indexed,
           count(*) FILTER (WHERE s.page_date IS NULL OR s.indexed_at < p.updated_at OR s.model <> ${config.ai.embedModel})::int AS pending
    FROM daily_pages p
    LEFT JOIN ai_index_state s ON s.user_id = p.user_id AND s.page_date = p.page_date`;
  return r ?? { indexed: 0, pending: 0 };
}

/** Ricostruzione completa dell'indice (dashboard admin): tutte le giornate tornano in coda. */
export async function resetAiIndex(): Promise<number | null> {
  if (!vectorReady) return null;
  const rows = await sql`DELETE FROM ai_index_state`;
  kickAiIndex();
  return rows.count;
}

// --- Ricerca -------------------------------------------------------------------

export interface Passage {
  date: string;
  kind: 'note' | 'photo';
  refId: string | null;
  text: string;
  score: number | null;
}

/** Brani più vicini alla domanda (coseno) più quelli delle date nominate esplicitamente. Solo dell'utente. */
export async function retrieve(userId: string, query: number[], dates: string[], k = 12): Promise<Passage[]> {
  const vec = vectorLiteral(query);
  const near = await sql.begin(async (tx) => {
    // Con il filtro per utente l'indice HNSW scarta candidati: se ne esaminano di più.
    await tx`SET LOCAL hnsw.ef_search = 200`;
    return tx<{ date: string; kind: 'note' | 'photo'; ref_id: string | null; chunk_text: string; score: number }[]>`
      SELECT page_date::text AS date, kind, ref_id, chunk_text, 1 - (embedding <=> ${vec}::vector) AS score
      FROM daily_embeddings
      WHERE user_id = ${userId} AND model = ${config.ai.embedModel}
      ORDER BY embedding <=> ${vec}::vector
      LIMIT ${k}`;
  });
  const byDate = dates.length
    ? await sql<{ date: string; kind: 'note' | 'photo'; ref_id: string | null; chunk_text: string }[]>`
        SELECT page_date::text AS date, kind, ref_id, chunk_text
        FROM daily_embeddings
        WHERE user_id = ${userId} AND model = ${config.ai.embedModel} AND page_date = ANY(${pgArray(dates)}::date[])
        ORDER BY page_date, chunk_index
        LIMIT 12`
    : [];
  const seen = new Set<string>();
  const out: Passage[] = [];
  for (const r of [...byDate.map((x) => ({ ...x, score: null as number | null })), ...near]) {
    const key = `${r.date}|${r.kind}|${r.ref_id ?? ''}|${r.chunk_text.slice(0, 60)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ date: r.date, kind: r.kind, refId: r.ref_id, text: r.chunk_text, score: r.score === null ? null : Number(r.score) });
  }
  return out;
}

// --- Date nominate nella domanda -------------------------------------------------

const MONTH_RE = MONTHS.join('|');

/** Date esplicite o relative ("ieri", "28 dicembre", "2025-03-04", "4/3/2025") rispetto a `today`. */
export function datesInQuestion(q: string, today: string): string[] {
  const s = q.toLocaleLowerCase('it-IT');
  const out = new Set<string>();
  const add = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso) && out.add(iso);
  const shift = (n: number) => {
    const [y, m, d] = today.split('-').map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  };
  const pad = (n: number) => String(n).padStart(2, '0');
  const valid = (y: number, m: number, d: number) => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  };

  if (/\boggi\b/.test(s)) add(today);
  if (/\bl['’]altro\s*ieri\b|\baltroieri\b/.test(s)) add(shift(-2));
  else if (/\bieri\b/.test(s)) add(shift(-1));
  if (/\bdomani\b/.test(s)) add(shift(1));
  for (const m of s.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) if (valid(+m[1]!, +m[2]!, +m[3]!)) add(m[0]);
  for (const m of s.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) {
    if (valid(+m[3]!, +m[2]!, +m[1]!)) add(`${m[3]}-${pad(+m[2]!)}-${pad(+m[1]!)}`);
  }
  for (const m of s.matchAll(new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_RE})(?:\\s+(\\d{4}))?\\b`, 'g'))) {
    const d = +m[1]!;
    const mo = MONTHS.indexOf(m[2]!) + 1;
    let y = m[3] ? +m[3] : +today.slice(0, 4);
    if (!m[3] && `${y}-${pad(mo)}-${pad(d)}` > today) y -= 1; // senza anno: l'ultima occorrenza passata
    if (valid(y, mo, d)) add(`${y}-${pad(mo)}-${pad(d)}`);
  }
  return [...out].slice(0, 5);
}
