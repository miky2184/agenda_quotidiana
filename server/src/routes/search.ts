import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { savedSearches } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { extractMatches, MENTION_RE, TAG_RE } from '../lib/extract.js';

// Delimitatori dell'evidenziazione (caratteri di controllo: non compaiono negli appunti,
// il client li trasforma in <mark> senza mai interpretare HTML).
const HL_START = '\u0001';
const HL_STOP = '\u0002';
const HEADLINE_OPTS = `StartSel=${HL_START}, StopSel=${HL_STOP}, MaxWords=22, MinWords=8, MaxFragments=2, FragmentDelimiter=" … "`;

export interface ParsedQuery {
  text: string;
  words: string[];
  tags: string[];
  mentions: string[];
}

/** "#lavoro riunione @anna" → filtri #tag/@persona + parole da cercare. */
export function parseQuery(raw: string): ParsedQuery {
  const q = raw.normalize('NFC').slice(0, 200);
  const tags = extractMatches(q, TAG_RE);
  const mentions = extractMatches(q, MENTION_RE);
  const text = q
    .replace(TAG_RE, ' ')
    .replace(MENTION_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = (text.toLocaleLowerCase('it-IT').match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8).map((w) => w.slice(0, 40));
  return { text: words.length ? text : '', words, tags, mentions };
}

export const SEARCH_KINDS = ['pages', 'tasks', 'photos', 'docs', 'links'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export interface SearchFilters {
  from: string | null;
  to: string | null;
  /** Tipi di risultato richiesti (tutti se il parametro manca o è vuoto). */
  kinds: Set<SearchKind>;
}

/** Parametri `from`, `to` (date) e `in` (tipi separati da virgola); errore se non validi. */
export function parseFilters(q: { from?: string; to?: string; in?: string }): SearchFilters | { error: string } {
  const from = q.from || null;
  const to = q.to || null;
  if ((from && !parseISODate(from)) || (to && !parseISODate(to))) return { error: 'Data non valida' };
  if (from && to && from > to) return { error: 'La data di inizio viene dopo quella di fine' };
  const asked = (q.in ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (asked.some((k) => !(SEARCH_KINDS as readonly string[]).includes(k))) return { error: 'Tipo di risultato non valido' };
  return { from, to, kinds: new Set((asked.length ? asked : SEARCH_KINDS) as SearchKind[]) };
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const textArray = (xs: string[]) => sql`${`{${xs.map((t) => `"${t.replace(/["\\]/g, '')}"`).join(',')}}`}::text[]`;

/** Condizione sul periodo per una colonna data (vuota se non c'è filtro). */
function inPeriod(column: string, f: SearchFilters): SQL {
  const col = sql.raw(column);
  return sql`${f.from ? sql` AND ${col} >= ${f.from}::date` : sql``}${f.to ? sql` AND ${col} <= ${f.to}::date` : sql``}`;
}

type PageHit = { date: string; snippet: string; tags: string[]; mentions: string[] };
type TaskHit = { id: string; date: string; title: string; isCompleted: boolean };
type PhotoHit = { id: string; date: string; snippet: string };
type DocHit = { id: string; date: string; fileName: string; mimeType: string; snippet: string };
type LinkHit = { id: string; date: string; url: string; title: string; siteName: string; note: string; read: boolean };

const savedSchema = z
  .object({
    name: z.string().trim().min(1, 'Dai un nome alla ricerca').max(60, 'Nome troppo lungo'),
    query: z.string().max(200, 'Ricerca troppo lunga').default(''),
    period: z.enum(['all', '7d', '30d', '365d', 'year', 'custom']).default('all'),
    from: z.string().nullable().optional(),
    to: z.string().nullable().optional(),
    kinds: z.array(z.enum(SEARCH_KINDS)).max(SEARCH_KINDS.length).default([]),
  })
  .strict();
const MAX_SAVED = 30;
const savedColumns = {
  id: savedSearches.id,
  name: savedSearches.name,
  query: savedSearches.query,
  period: savedSearches.period,
  from: savedSearches.fromDate,
  to: savedSearches.toDate,
  kinds: savedSearches.kinds,
};

/**
 * Ricerca istantanea su tutti gli anni: FTS italiano (prefissi, stemming) + pg_trgm (refusi, sottostringhe),
 * con filtri #tag / @persona scritti nella query, periodo (`from`/`to`) e tipi di risultato (`in`).
 * Appunti, attività, testo delle foto e link salvati in Da leggere. Sempre filtrata per user_id.
 */
export async function searchRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { q?: string; from?: string; to?: string; in?: string } }>(
    '/api/search',
    { preHandler: requireAuth, config: { rateLimit: { max: 240, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const userId = req.user!.id;
      const f = parseFilters(req.query);
      if ('error' in f) return reply.code(400).send({ error: f.error });
      const { text, words, tags, mentions } = parseQuery(req.query.q ?? '');
      const none = { pages: [] as PageHit[], tasks: [] as TaskHit[], photos: [] as PhotoHit[], docs: [] as DocHit[], links: [] as LinkHit[] };
      const hasPeriod = !!(f.from || f.to);
      if (!words.length && !tags.length && !mentions.length && !hasPeriod) return none;

      const tagArr = textArray(tags);
      const menArr = textArray(mentions);
      // I link hanno solo #tag (nella nota): con una @persona non c'entrano.
      const wantLinks = f.kinds.has('links') && !mentions.length;

      if (!words.length) {
        // Solo filtri: le pagine con quei #tag/@persone (e/o nel periodo), dalla più recente; i link con quei tag.
        const [pages, links] = await Promise.all([
          f.kinds.has('pages')
            ? db.execute<PageHit>(sql`
                SELECT page_date::text AS date, left(content_text, 240) AS snippet, tags, mentions
                FROM daily_pages
                WHERE user_id = ${userId} AND content_text <> '' AND tags @> ${tagArr} AND mentions @> ${menArr}
                  ${inPeriod('page_date', f)}
                ORDER BY page_date DESC
                LIMIT 40`)
            : [],
          wantLinks
            ? db.execute<LinkHit>(sql`
                SELECT id, saved_on::text AS date, url, title, site_name AS "siteName", note, read_at IS NOT NULL AS read
                FROM saved_links
                WHERE user_id = ${userId} AND tags @> ${tagArr} ${inPeriod('saved_on', f)}
                ORDER BY saved_at DESC
                LIMIT 20`)
            : [],
        ]);
        return { ...none, pages: [...pages], links: [...links] };
      }

      const tsq = words.map((w) => `${w}:*`).join(' & ');
      const like = `%${likeEscape(text)}%`;
      // Tolleranza ai refusi (pg_trgm) solo da 4 caratteri: sotto, troppi falsi positivi.
      const fuzzy = text.length >= 4;
      const pageFuzzy = fuzzy ? sql`OR ${text} <% p.content_text` : sql``;
      const taskFuzzy = fuzzy ? sql`OR ${text} <% title` : sql``;
      const linkFuzzy = fuzzy ? sql`OR ${text} <% title` : sql``;
      // Link: tutte le parole, in qualsiasi campo (titolo, descrizione, nota, sito, indirizzo).
      const linkWords = sql.join(
        words.map((w) => sql`(title || ' ' || description || ' ' || note || ' ' || site_name || ' ' || url) ILIKE ${`%${likeEscape(w)}%`}`),
        sql` AND `,
      );
      const filtered = tags.length > 0 || mentions.length > 0;

      return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('pg_trgm.word_similarity_threshold', '0.5', true)`);
        const pages = f.kinds.has('pages')
          ? await tx.execute<PageHit>(sql`
              WITH q AS (SELECT to_tsquery('italian', ${tsq}) AS tsq)
              SELECT p.page_date::text AS date, p.tags, p.mentions,
                     ts_headline('italian', p.content_text, q.tsq, ${HEADLINE_OPTS}) AS snippet
              FROM daily_pages p, q
              WHERE p.user_id = ${userId}
                AND p.content_text <> ''
                AND p.tags @> ${tagArr} AND p.mentions @> ${menArr}
                AND (p.search_vector @@ q.tsq OR p.content_text ILIKE ${like} ${pageFuzzy})
                ${inPeriod('p.page_date', f)}
              ORDER BY (ts_rank(p.search_vector, q.tsq) * 2 + word_similarity(${text}, p.content_text)) DESC, p.page_date DESC
              LIMIT 30`)
          : [];

        const tasks =
          filtered || !f.kinds.has('tasks')
            ? []
            : await tx.execute<TaskHit>(sql`
                SELECT id, page_date::text AS date, title, is_completed AS "isCompleted"
                FROM daily_tasks
                WHERE user_id = ${userId} AND rolled_over_to IS NULL
                  AND (title ILIKE ${like} ${taskFuzzy})
                  ${inPeriod('page_date', f)}
                ORDER BY word_similarity(${text}, title) DESC, page_date DESC
                LIMIT 12`);

        // Foto: testo riconosciuto (OCR) e didascalia.
        const photos =
          filtered || !f.kinds.has('photos')
            ? []
            : await tx.execute<PhotoHit>(sql`
                WITH q AS (SELECT to_tsquery('italian', ${tsq}) AS tsq)
                SELECT a.id, a.page_date::text AS date,
                       ts_headline('italian', coalesce(a.caption, '') || ' ' || a.ocr_text, q.tsq, ${HEADLINE_OPTS}) AS snippet
                FROM daily_attachments a, q
                WHERE a.user_id = ${userId}
                  AND (a.ocr_vector @@ q.tsq OR a.ocr_text ILIKE ${like} OR a.caption ILIKE ${like})
                  ${inPeriod('a.page_date', f)}
                ORDER BY ts_rank(a.ocr_vector, q.tsq) DESC, a.page_date DESC
                LIMIT 12`);

        // Documenti: testo estratto (PDF, file di testo), descrizione e nome del file.
        const docs =
          filtered || !f.kinds.has('docs')
            ? []
            : await tx.execute<DocHit>(sql`
                WITH q AS (SELECT to_tsquery('italian', ${tsq}) AS tsq)
                SELECT d.id, d.page_date::text AS date, d.file_name AS "fileName", d.mime_type AS "mimeType",
                       ts_headline('italian', concat_ws(E'\n', nullif(d.caption, ''), d.text_content), q.tsq, ${HEADLINE_OPTS}) AS snippet
                FROM daily_documents d, q
                WHERE d.user_id = ${userId}
                  AND (d.text_vector @@ q.tsq OR d.text_content ILIKE ${like} OR d.caption ILIKE ${like} OR d.file_name ILIKE ${like})
                  ${inPeriod('d.page_date', f)}
                ORDER BY ts_rank(d.text_vector, q.tsq) DESC, d.page_date DESC
                LIMIT 12`);

        const links = wantLinks
          ? await tx.execute<LinkHit>(sql`
              SELECT id, saved_on::text AS date, url, title, site_name AS "siteName", note, read_at IS NOT NULL AS read
              FROM saved_links
              WHERE user_id = ${userId} AND tags @> ${tagArr}
                AND ((${linkWords}) ${linkFuzzy})
                ${inPeriod('saved_on', f)}
              ORDER BY word_similarity(${text}, title) DESC, saved_at DESC
              LIMIT 12`)
          : [];

        return { pages: [...pages], tasks: [...tasks], photos: [...photos], docs: [...docs], links: [...links] };
      });
    },
  );

  // ---- Ricerche salvate ----

  app.get('/api/searches', { preHandler: requireAuth }, async (req) => ({
    searches: await db
      .select(savedColumns)
      .from(savedSearches)
      .where(eq(savedSearches.userId, req.user!.id))
      .orderBy(asc(sql`lower(${savedSearches.name})`), asc(savedSearches.createdAt)),
  }));

  app.post('/api/searches', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = savedSchema.safeParse(req.body);
    if (!parsed.success) {
      const m = parsed.error.issues[0]?.message;
      return reply.code(400).send({ error: m && !/^Invalid|^Too|^Unrecognized|^Expected/.test(m) ? m : 'Ricerca non valida' });
    }
    const { name, query, period, kinds } = parsed.data;
    const custom = period === 'custom';
    const f = parseFilters({ from: custom ? (parsed.data.from ?? undefined) : undefined, to: custom ? (parsed.data.to ?? undefined) : undefined });
    if ('error' in f) return reply.code(400).send({ error: f.error });
    if (custom && !f.from && !f.to) return reply.code(400).send({ error: 'Scegli almeno una data del periodo' });
    if (!query.trim() && period === 'all') return reply.code(400).send({ error: 'Niente da salvare: scrivi cosa cercare o scegli un periodo' });
    const userId = req.user!.id;
    const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(savedSearches).where(eq(savedSearches.userId, userId));
    if (n >= MAX_SAVED) return reply.code(409).send({ error: `Al massimo ${MAX_SAVED} ricerche salvate` });
    const [search] = await db
      .insert(savedSearches)
      .values({ userId, name, query: query.trim(), period, fromDate: f.from, toDate: f.to, kinds: SEARCH_KINDS.filter((k) => kinds.includes(k)) })
      .returning(savedColumns);
    return reply.code(201).send({ search });
  });

  app.delete<{ Params: { id: string } }>('/api/searches/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: 'Richiesta non valida' });
    const gone = await db
      .delete(savedSearches)
      .where(and(eq(savedSearches.userId, req.user!.id), eq(savedSearches.id, req.params.id)))
      .returning({ id: savedSearches.id });
    if (!gone.length) return reply.code(404).send({ error: 'Ricerca non trovata' });
    return { ok: true };
  });
}
