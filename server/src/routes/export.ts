import fsp from 'node:fs/promises';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { db } from '../db/client.js';
import {
  calendarFeeds,
  dailyAttachments,
  dailyDocuments,
  dailyPages,
  dailySketches,
  dailyTasks,
  recurringTasks,
  savedLinks,
  savedSearches,
  appEvents,
  listItems,
  listMembers,
  lists,
  pageTemplates,
  places,
  reminders,
  userSettings,
  users,
} from '../db/schema.js';
import { requireAuth } from '../auth/plugin.js';
import type { PMNode } from '../lib/extract.js';
import { docToMarkdown } from '../lib/markdown.js';
import { todayInTz } from '../lib/tz.js';
import { ZipWriter } from '../lib/zip.js';

/** Versione del formato dell'archivio: aumentarla se cambia la struttura delle cartelle o dei JSON. */
export const EXPORT_FORMAT = 1;

const fmtTitle = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const title = (iso: string) => {
  const s = fmtTitle.format(new Date(`${iso}T12:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const absUpload = (rel: string) => path.join(config.uploadsDir, ...rel.split('/'));

function readme(user: { displayName: string; username: string }, counts: Record<string, number>, missing: string[]): string {
  return `Agenda Quotidiana — esportazione dei dati di ${user.displayName} (${user.username})
Creata il ${new Date().toISOString()} · formato ${EXPORT_FORMAT}

pagine/AAAA/AAAA-MM-GG.md   ogni giornata in Markdown (si apre con qualsiasi editor di testo)
foto/AAAA-MM-GG/            le foto allegate, in JPEG
schizzi/                    gli schizzi, in SVG
dati/*.json                 tutti i dati in forma completa (pagine nel formato dell'editor,
                            attività, promemoria, liste, luoghi, calendari, impostazioni,
                            modelli di pagina)

Contenuto: ${counts.pages} pagine, ${counts.photos} foto, ${counts.sketches} schizzi, ${counts.tasks} attività,
${counts.reminders} promemoria, ${counts.lists} liste, ${counts.places} luoghi.

Le righe #privato sono incluse: sono dati tuoi. Conserva l'archivio in un posto sicuro.
Non contiene password, sessioni, dispositivi per le notifiche né il token del bot Telegram.
${missing.length ? `\nFile non trovati sul server (non inclusi):\n${missing.map((m) => `  - ${m}`).join('\n')}\n` : ''}`;
}

/** Scrive l'archivio completo dei dati di un utente. */
export async function writeUserExport(userId: string, zip: ZipWriter): Promise<void> {
  const [user] = await db.select({ username: users.username, displayName: users.displayName, createdAt: users.createdAt }).from(users).where(eq(users.id, userId));
  if (!user) throw new Error('Utente inesistente');

  const pages = await db
    .select({
      date: dailyPages.pageDate,
      contentJson: dailyPages.contentJson,
      tags: dailyPages.tags,
      mentions: dailyPages.mentions,
      updatedAt: dailyPages.updatedAt,
    })
    .from(dailyPages)
    .where(eq(dailyPages.userId, userId))
    .orderBy(asc(dailyPages.pageDate));
  const photos = await db
    .select({
      id: dailyAttachments.id,
      date: dailyAttachments.pageDate,
      filePath: dailyAttachments.filePath,
      caption: dailyAttachments.caption,
      ocrText: dailyAttachments.ocrText,
      hideInPrint: dailyAttachments.hideInPrint,
      createdAt: dailyAttachments.createdAt,
    })
    .from(dailyAttachments)
    .where(eq(dailyAttachments.userId, userId))
    .orderBy(asc(dailyAttachments.pageDate), asc(dailyAttachments.createdAt));
  const sketches = await db
    .select({
      id: dailySketches.id,
      date: dailySketches.pageDate,
      strokesJson: dailySketches.strokesJson,
      svgPreview: dailySketches.svgPreview,
      hideInPrint: dailySketches.hideInPrint,
      updatedAt: dailySketches.updatedAt,
    })
    .from(dailySketches)
    .where(eq(dailySketches.userId, userId))
    .orderBy(asc(dailySketches.pageDate));
  const tasks = await db
    .select({
      date: dailyTasks.pageDate,
      title: dailyTasks.title,
      isCompleted: dailyTasks.isCompleted,
      position: dailyTasks.position,
      blockId: dailyTasks.sourceBlockId,
      rolledOverFrom: dailyTasks.rolledOverFrom,
      rolledOverTo: dailyTasks.rolledOverTo,
      dueDate: dailyTasks.dueDate,
      recurring: sql<boolean>`${dailyTasks.recurringId} IS NOT NULL`,
      createdAt: dailyTasks.createdAt,
    })
    .from(dailyTasks)
    .where(eq(dailyTasks.userId, userId))
    .orderBy(asc(dailyTasks.pageDate), asc(dailyTasks.position));
  const userReminders = await db
    .select({
      date: reminders.pageDate,
      title: reminders.title,
      blockId: reminders.sourceBlockId,
      startsAt: reminders.startsAt,
      nextTriggerAt: reminders.nextTriggerAt,
      recurrenceType: reminders.recurrenceType,
      totalOccurrences: reminders.totalOccurrences,
      sentOccurrences: reminders.sentOccurrences,
      endDate: reminders.endDate,
      critical: reminders.critical,
      isActive: reminders.isActive,
    })
    .from(reminders)
    .where(eq(reminders.userId, userId))
    .orderBy(asc(reminders.startsAt));
  const userPlaces = await db
    .select({ name: places.name, address: places.address, category: places.category, lat: places.lat, lon: places.lon, createdAt: places.createdAt })
    .from(places)
    .where(eq(places.userId, userId))
    .orderBy(asc(places.name));
  const feeds = await db
    .select({ name: calendarFeeds.name, icalUrl: calendarFeeds.icalUrl, color: calendarFeeds.color })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.userId, userId));
  const [settings] = await db.select().from(userSettings).where(eq(userSettings.userId, userId));
  const templates = await db
    .select({ name: pageTemplates.name, weekdays: pageTemplates.weekdays, contentJson: pageTemplates.contentJson })
    .from(pageTemplates)
    .where(eq(pageTemplates.userId, userId))
    .orderBy(asc(pageTemplates.name));
  const recurring = await db
    .select({
      title: recurringTasks.title,
      frequency: recurringTasks.frequency,
      weekdays: recurringTasks.weekdays,
      monthDay: recurringTasks.monthDay,
      startDate: recurringTasks.startDate,
      endDate: recurringTasks.endDate,
      skipDates: recurringTasks.skipDates,
    })
    .from(recurringTasks)
    .where(eq(recurringTasks.userId, userId))
    .orderBy(asc(recurringTasks.title));
  const links = await db
    .select({
      url: savedLinks.url,
      title: savedLinks.title,
      description: savedLinks.description,
      siteName: savedLinks.siteName,
      note: savedLinks.note,
      tags: savedLinks.tags,
      savedOn: savedLinks.savedOn,
      savedAt: savedLinks.savedAt,
      readAt: savedLinks.readAt,
    })
    .from(savedLinks)
    .where(eq(savedLinks.userId, userId))
    .orderBy(asc(savedLinks.savedAt));
  const events = await db
    .select({
      title: appEvents.title,
      location: appEvents.location,
      notes: appEvents.notes,
      startAt: appEvents.startAt,
      endAt: appEvents.endAt,
      allDay: appEvents.allDay,
      recurrence: appEvents.recurrence,
      until: appEvents.until,
      alertMinutes: appEvents.alertMinutes,
    })
    .from(appEvents)
    .where(eq(appEvents.ownerId, userId))
    .orderBy(asc(appEvents.startAt));
  const searches = await db
    .select({ name: savedSearches.name, query: savedSearches.query, period: savedSearches.period, from: savedSearches.fromDate, to: savedSearches.toDate, kinds: savedSearches.kinds })
    .from(savedSearches)
    .where(eq(savedSearches.userId, userId))
    .orderBy(asc(savedSearches.name));

  // Liste proprie e condivise con l'utente, con le voci ancora presenti.
  const memberOf = db.select({ id: listMembers.listId }).from(listMembers).where(eq(listMembers.userId, userId));
  const userLists = await db
    .select({ id: lists.id, name: lists.name, icon: lists.icon, ownerId: lists.ownerId, createdAt: lists.createdAt })
    .from(lists)
    .where(or(eq(lists.ownerId, userId), inArray(lists.id, memberOf)))
    .orderBy(asc(lists.name));
  const items = userLists.length
    ? await db
        .select({
          listId: listItems.listId,
          title: listItems.title,
          quantity: listItems.quantity,
          note: listItems.note,
          isChecked: listItems.isChecked,
          checkedAt: listItems.checkedAt,
          createdAt: listItems.createdAt,
        })
        .from(listItems)
        .where(and(inArray(listItems.listId, userLists.map((l) => l.id)), eq(listItems.removed, false)))
        .orderBy(asc(listItems.position), asc(listItems.createdAt))
    : [];

  const sketchFile = (s: { id: string; date: string }) => `schizzi/${s.date}_${s.id}.svg`;
  const sketchById = new Map(sketches.map((s) => [s.id, s]));
  const photosByDate = new Map<string, typeof photos>();
  for (const p of photos) photosByDate.set(p.date, [...(photosByDate.get(p.date) ?? []), p]);
  const missing: string[] = [];

  // 1. Pagine in Markdown (con le foto del giorno in fondo).
  for (const p of pages) {
    const doc = p.contentJson as PMNode;
    let md = `# ${title(p.date)}\n\n${docToMarkdown(doc, {
      sketchHref: (id) => {
        const s = sketchById.get(id);
        return s ? `../../${sketchFile(s)}` : null;
      },
    })}\n`;
    const dayPhotos = photosByDate.get(p.date) ?? [];
    if (dayPhotos.length) {
      md += `\n## Foto\n\n${dayPhotos.map((f) => `![${(f.caption ?? '').replace(/[\[\]]/g, '') || 'Foto'}](../../foto/${f.date}/${f.id}.jpg)`).join('\n\n')}\n`;
    }
    await zip.addFile(`pagine/${p.date.slice(0, 4)}/${p.date}.md`, md, { mtime: new Date(p.updatedAt) });
  }

  // 2b. Documenti allegati, con il loro nome (un nome ripetuto nello stesso giorno prende l'id davanti).
  const documents = await db
    .select({
      id: dailyDocuments.id,
      date: dailyDocuments.pageDate,
      filePath: dailyDocuments.filePath,
      fileName: dailyDocuments.fileName,
      mimeType: dailyDocuments.mimeType,
      sizeBytes: dailyDocuments.sizeBytes,
      caption: dailyDocuments.caption,
      createdAt: dailyDocuments.createdAt,
    })
    .from(dailyDocuments)
    .where(eq(dailyDocuments.userId, userId))
    .orderBy(asc(dailyDocuments.pageDate), asc(dailyDocuments.createdAt));
  const docNames = new Set<string>();
  const docOut = [];
  for (const d of documents) {
    let name = `documenti/${d.date}/${d.fileName}`;
    if (docNames.has(name)) name = `documenti/${d.date}/${d.id.slice(0, 8)}-${d.fileName}`;
    docNames.add(name);
    try {
      await zip.addFile(name, await fsp.readFile(absUpload(d.filePath)), { mtime: new Date(d.createdAt) });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      missing.push(name);
    }
    const { filePath: _f, ...rest } = d;
    docOut.push({ ...rest, file: name });
  }

  // 2. Foto (già JPEG: si archiviano senza ricomprimere), una alla volta.
  for (const f of photos) {
    const name = `foto/${f.date}/${f.id}.jpg`;
    try {
      await zip.addFile(name, await fsp.readFile(absUpload(f.filePath)), { compress: false, mtime: new Date(f.createdAt) });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      missing.push(name);
    }
  }

  // 3. Schizzi.
  for (const s of sketches) {
    if (s.svgPreview) await zip.addFile(sketchFile(s), s.svgPreview, { mtime: new Date(s.updatedAt) });
  }

  // 4. Dati completi.
  const listOut = userLists.map((l) => ({
    name: l.name,
    icon: l.icon,
    mine: l.ownerId === userId,
    createdAt: l.createdAt,
    items: items.filter((i) => i.listId === l.id).map(({ listId: _l, ...i }) => i),
  }));
  const settingsOut = settings ? (({ userId: _u, telegramBotToken: _t, ...rest }) => rest)(settings) : null;
  const meta = { format: EXPORT_FORMAT, exportedAt: new Date().toISOString(), user: { username: user.username, displayName: user.displayName, createdAt: user.createdAt } };
  await zip.addFile('dati/info.json', json(meta));
  await zip.addFile('dati/pagine.json', json(pages));
  await zip.addFile('dati/documenti.json', json(docOut));
  await zip.addFile('dati/foto.json', json(photos.map(({ filePath: _f, ...f }) => ({ ...f, file: `foto/${f.date}/${f.id}.jpg` }))));
  await zip.addFile('dati/schizzi.json', json(sketches.map(({ svgPreview: _s, ...s }) => ({ ...s, file: sketchFile(s) }))));
  await zip.addFile('dati/attivita.json', json(tasks));
  await zip.addFile('dati/promemoria.json', json(userReminders));
  await zip.addFile('dati/liste.json', json(listOut));
  await zip.addFile('dati/luoghi.json', json(userPlaces));
  await zip.addFile('dati/calendari.json', json(feeds));
  await zip.addFile('dati/impostazioni.json', json(settingsOut));
  await zip.addFile('dati/modelli.json', json(templates));
  await zip.addFile('dati/ricorrenti.json', json(recurring));
  await zip.addFile('dati/link.json', json(links));
  await zip.addFile('dati/ricerche.json', json(searches));
  await zip.addFile('dati/eventi.json', json(events));
  const counts = {
    pages: pages.length,
    photos: photos.length - missing.length,
    sketches: sketches.length,
    tasks: tasks.length,
    reminders: userReminders.length,
    lists: userLists.length,
    places: userPlaces.length,
  };
  await zip.addFile('LEGGIMI.txt', readme(user, counts, missing));
}

export async function exportRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/export',
    { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const userId = req.user!.id;
      const out = new PassThrough();
      let closed = false;
      out.on('close', () => {
        closed = true;
      });
      // Contropressione: si aspetta che il client legga; se chiude il download ci si ferma.
      const zip = new ZipWriter(async (chunk) => {
        if (closed) throw new Error('download interrotto');
        if (!out.write(chunk)) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => (out.off('close', onClose), resolve());
            const onClose = () => (out.off('drain', onDrain), reject(new Error('download interrotto')));
            out.once('drain', onDrain);
            out.once('close', onClose);
          });
        }
      });
      void (async () => {
        try {
          await writeUserExport(userId, zip);
          await zip.finish();
          out.end();
        } catch (e) {
          if (!closed) req.log.error(e, 'esportazione non riuscita');
          out.destroy(e as Error);
        }
      })();
      const day = todayInTz();
      return reply
        .header('Content-Type', 'application/zip')
        .header('Content-Disposition', `attachment; filename="agenda-${day}.zip"`)
        .header('Cache-Control', 'no-store')
        .send(out);
    },
  );
}

