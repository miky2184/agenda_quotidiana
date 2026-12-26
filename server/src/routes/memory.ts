import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { db } from '../db/client.js';
import { dailyPages, pageLinks, savedLinks } from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import { parseISODate } from '../lib/dates.js';
import { isNoPrint } from '../lib/noprint.js';
import { getUserTags, hiddenTags } from '../lib/userTags.js';
import { extractMatches, MENTION_RE, normalizeToken, TAG_RE, textBlocks, type PMNode } from '../lib/extract.js';

const MAX_DOSSIER_PAGES = 2000;
const SNIPPET = 220;

function snippet(text: string): string {
  const flat = text.replace(/\s*\n\s*/g, ' · ').trim();
  return flat.length > SNIPPET ? `${flat.slice(0, SNIPPET).replace(/\s+\S*$/, '')}…` : flat;
}

/**
 * Memoria intelligente: Dossier per #tag/@persona, backlink [[data]] e "In questo giorno".
 * Ogni query filtra per user_id.
 */
export async function memoryRoutes(app: FastifyInstance): Promise<void> {
  /** Indice del Dossier: tutti i #tag e le @persone con numero di giorni e ultima citazione. */
  app.get('/api/dossier', { preHandler: requireAuth }, async (req) => {
    const userId = req.user!.id;
    const q = (column: 'tags' | 'mentions') =>
      db.execute<{ name: string; pages: number; last: string }>(sql`
        SELECT value AS name, count(*)::int AS pages, max(page_date)::text AS last
        FROM daily_pages, unnest(${sql.raw(column)}) AS value
        WHERE user_id = ${userId}
        GROUP BY value
        ORDER BY pages DESC, name ASC`);
    const [tags, mentions, linkTags] = await Promise.all([
      q('tags'),
      q('mentions'),
      // #tag nelle note dei link salvati (Da leggere): contano nel fascicolo del tag.
      db.execute<{ name: string; links: number; last: string }>(sql`
        SELECT value AS name, count(*)::int AS links, max(saved_on)::text AS last
        FROM saved_links, unnest(tags) AS value
        WHERE user_id = ${userId}
        GROUP BY value`),
    ]);
    const merged = new Map([...tags].map((t) => [t.name, { ...t, links: 0 }]));
    for (const l of linkTags) {
      const t = merged.get(l.name);
      if (t) Object.assign(t, { links: l.links, last: l.last > t.last ? l.last : t.last });
      else merged.set(l.name, { name: l.name, pages: 0, links: l.links, last: l.last });
    }
    const tagList = [...merged.values()].sort((a, b) => b.pages + b.links - (a.pages + a.links) || a.name.localeCompare(b.name));
    return { tags: tagList, mentions: [...mentions] };
  });

  /** Fascicolo cronologico: solo i paragrafi che citano il #tag o la @persona, su tutti gli anni. */
  app.get<{ Params: { kind: string; name: string }; Querystring: { print?: string } }>('/api/dossier/:kind/:name', { preHandler: requireAuth }, async (req, reply) => {
    // ?print=1 → versione per la stampa: senza i paragrafi #noprint / #privato.
    const forPrint = req.query.print === '1';
    const hidden = forPrint ? hiddenTags(await getUserTags(req.user!.id)) : [];
    const kind = req.params.kind === 'tag' ? 'tag' : req.params.kind === 'mention' ? 'mention' : null;
    const name = normalizeToken(req.params.name.slice(0, 100));
    if (!kind || !name) return reply.code(400).send({ error: 'Richiesta non valida' });
    const column = kind === 'tag' ? dailyPages.tags : dailyPages.mentions;
    const re = kind === 'tag' ? TAG_RE : MENTION_RE;
    const rows = await db
      .select({ date: dailyPages.pageDate, contentJson: dailyPages.contentJson })
      .from(dailyPages)
      .where(and(eq(dailyPages.userId, req.user!.id), sql`${column} @> ARRAY[${name}]::text[]`))
      .orderBy(asc(dailyPages.pageDate))
      .limit(MAX_DOSSIER_PAGES);
    const entries = rows
      .map((r) => ({
        date: r.date,
        blocks: textBlocks(r.contentJson as PMNode)
          .filter((b) => extractMatches(b.text, re).includes(name) && !(forPrint && isNoPrint(b.text, hidden)))
          .map(({ blockId, node, checked }) => ({ blockId, node, checked })),
      }))
      .filter((e) => e.blocks.length);
    // Link salvati con il #tag nella nota: nel fascicolo, al giorno in cui sono stati salvati.
    const links =
      kind === 'tag'
        ? (
            await db
              .select({
                id: savedLinks.id,
                url: savedLinks.url,
                title: savedLinks.title,
                siteName: savedLinks.siteName,
                note: savedLinks.note,
                savedOn: savedLinks.savedOn,
                readAt: savedLinks.readAt,
              })
              .from(savedLinks)
              .where(and(eq(savedLinks.userId, req.user!.id), sql`${savedLinks.tags} @> ARRAY[${name}]::text[]`))
              .orderBy(asc(savedLinks.savedOn), asc(savedLinks.savedAt))
              .limit(MAX_DOSSIER_PAGES)
          ).filter((l) => !(forPrint && isNoPrint(l.note, hidden)))
        : [];
    return { kind, name, entries, links, truncated: rows.length === MAX_DOSSIER_PAGES };
  });

  /** Per la pagina di un giorno: chi la cita ([[data]]) e cosa avevi scritto lo stesso giorno negli anni passati. */
  app.get<{ Params: { date: string } }>('/api/pages/:date/memory', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = parseISODate(req.params.date);
    if (!parsed) return reply.code(400).send({ error: 'Data non valida' });
    const userId = req.user!.id;
    const date = req.params.date;
    const token = `[[${date}]]`;

    const [links, past] = await Promise.all([
      db
        .select({ date: dailyPages.pageDate, contentJson: dailyPages.contentJson })
        .from(pageLinks)
        .innerJoin(dailyPages, and(eq(dailyPages.userId, pageLinks.userId), eq(dailyPages.pageDate, pageLinks.sourceDate)))
        .where(and(eq(pageLinks.userId, userId), eq(pageLinks.targetDate, date)))
        .orderBy(desc(dailyPages.pageDate))
        .limit(100),
      db
        .select({ date: dailyPages.pageDate, text: dailyPages.contentText })
        .from(dailyPages)
        .where(
          and(
            eq(dailyPages.userId, userId),
            sql`EXTRACT(MONTH FROM ${dailyPages.pageDate}) = ${parsed.month}`,
            sql`EXTRACT(DAY FROM ${dailyPages.pageDate}) = ${parsed.day}`,
            sql`${dailyPages.pageDate} < ${`${String(parsed.year).padStart(4, '0')}-01-01`}::date`,
            sql`${dailyPages.contentText} <> ''`,
          ),
        )
        .orderBy(desc(dailyPages.pageDate))
        .limit(20),
    ]);

    return {
      backlinks: links.map((l) => ({
        date: l.date,
        blocks: textBlocks(l.contentJson as PMNode)
          .filter((b) => b.text.includes(token))
          .map(({ blockId, node, checked }) => ({ blockId, node, checked })),
      })),
      onThisDay: past.map((p) => ({ date: p.date, snippet: snippet(p.text) })),
    };
  });
}
