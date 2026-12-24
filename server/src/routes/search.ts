import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { db } from '../db/client.js';
import { requireAuth } from '../auth/plugin.js';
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

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Ricerca istantanea su tutti gli anni: FTS italiano (prefissi, stemming) + pg_trgm (refusi, sottostringhe),
 * con filtri #tag / @persona scritti direttamente nella query. Sempre filtrata per user_id.
 */
export async function searchRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { q?: string } }>(
    '/api/search',
    { preHandler: requireAuth, config: { rateLimit: { max: 240, timeWindow: '1 minute' } } },
    async (req) => {
      const userId = req.user!.id;
      const { text, words, tags, mentions } = parseQuery(req.query.q ?? '');
      if (!words.length && !tags.length && !mentions.length) return { pages: [], tasks: [], photos: [] };

      const tagArr = sql`${`{${tags.map((t) => `"${t.replace(/["\\]/g, '')}"`).join(',')}}`}::text[]`;
      const menArr = sql`${`{${mentions.map((t) => `"${t.replace(/["\\]/g, '')}"`).join(',')}}`}::text[]`;

      if (!words.length) {
        // Solo filtri: le pagine con quei #tag/@persone, dalla più recente.
        const pages = await db.execute<{ date: string; snippet: string; tags: string[]; mentions: string[] }>(sql`
          SELECT page_date::text AS date, left(content_text, 240) AS snippet, tags, mentions
          FROM daily_pages
          WHERE user_id = ${userId} AND content_text <> '' AND tags @> ${tagArr} AND mentions @> ${menArr}
          ORDER BY page_date DESC
          LIMIT 40`);
        return { pages: [...pages], tasks: [], photos: [] };
      }

      const tsq = words.map((w) => `${w}:*`).join(' & ');
      const like = `%${likeEscape(text)}%`;
      // Tolleranza ai refusi (pg_trgm) solo da 4 caratteri: sotto, troppi falsi positivi.
      const fuzzy = text.length >= 4;
      const pageFuzzy = fuzzy ? sql`OR ${text} <% p.content_text` : sql``;
      const taskFuzzy = fuzzy ? sql`OR ${text} <% title` : sql``;

      return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('pg_trgm.word_similarity_threshold', '0.5', true)`);
        const pages = await tx.execute<{ date: string; snippet: string; tags: string[]; mentions: string[] }>(sql`
          WITH q AS (SELECT to_tsquery('italian', ${tsq}) AS tsq)
          SELECT p.page_date::text AS date, p.tags, p.mentions,
                 ts_headline('italian', p.content_text, q.tsq, ${HEADLINE_OPTS}) AS snippet
          FROM daily_pages p, q
          WHERE p.user_id = ${userId}
            AND p.content_text <> ''
            AND p.tags @> ${tagArr} AND p.mentions @> ${menArr}
            AND (p.search_vector @@ q.tsq OR p.content_text ILIKE ${like} ${pageFuzzy})
          ORDER BY (ts_rank(p.search_vector, q.tsq) * 2 + word_similarity(${text}, p.content_text)) DESC, p.page_date DESC
          LIMIT 30`);

        const tasks =
          tags.length || mentions.length
            ? []
            : await tx.execute<{ id: string; date: string; title: string; isCompleted: boolean }>(sql`
                SELECT id, page_date::text AS date, title, is_completed AS "isCompleted"
                FROM daily_tasks
                WHERE user_id = ${userId} AND rolled_over_to IS NULL
                  AND (title ILIKE ${like} ${taskFuzzy})
                ORDER BY word_similarity(${text}, title) DESC, page_date DESC
                LIMIT 12`);

        // Foto: testo riconosciuto (OCR) e didascalia.
        const photos =
          tags.length || mentions.length
            ? []
            : await tx.execute<{ id: string; date: string; snippet: string }>(sql`
                WITH q AS (SELECT to_tsquery('italian', ${tsq}) AS tsq)
                SELECT a.id, a.page_date::text AS date,
                       ts_headline('italian', coalesce(a.caption, '') || ' ' || a.ocr_text, q.tsq, ${HEADLINE_OPTS}) AS snippet
                FROM daily_attachments a, q
                WHERE a.user_id = ${userId}
                  AND (a.ocr_vector @@ q.tsq OR a.ocr_text ILIKE ${like} OR a.caption ILIKE ${like})
                ORDER BY ts_rank(a.ocr_vector, q.tsq) DESC, a.page_date DESC
                LIMIT 12`);

        return { pages: [...pages], tasks: [...tasks], photos: [...photos] };
      });
    },
  );
}
