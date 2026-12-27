/**
 * Schema Drizzle: rispecchia la migrazione SQL scritta a mano in drizzle/0000_init.sql
 * (che resta la fonte di verità per colonne generate, indici GIN/trgm ed estensioni).
 * Le colonne generate (search_vector, ocr_vector) sono dichiarate come sola lettura.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  customType,
  date,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  foreignKey,
} from 'drizzle-orm/pg-core';

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

// 1. Utenti & Inviti ---------------------------------------------------------
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['admin', 'user'] }).notNull().default('user'),
  /** Password provvisoria data dall'amministratore: va cambiata al primo accesso. */
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
  createdAt: createdAt(),
});

export const inviteTokens = pgTable('invite_tokens', {
  token: text('token').primaryKey(),
  createdBy: uuid('created_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  usedBy: uuid('used_by').references(() => users.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const userSessions = pgTable('user_sessions', {
  tokenHash: text('token_hash').primaryKey(),
  /** Identificativo pubblico (per disconnettere un dispositivo): il token resta segreto. */
  id: uuid('id').notNull().defaultRandom().unique(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  userAgent: text('user_agent').notNull().default(''),
  ip: text('ip').notNull().default(''),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
});

// 2. Impostazioni ------------------------------------------------------------
export const userSettings = pgTable('user_settings', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  theme: text('theme', { enum: ['classic', 'minimal', 'dark'] }).notNull().default('classic'),
  paperStyle: text('paper_style', { enum: ['lined', 'dotted', 'plain'] }).notNull().default('lined'),
  showSaint: boolean('show_saint').notNull().default(true),
  showQuote: boolean('show_quote').notNull().default(true),
  showWeather: boolean('show_weather').notNull().default(true),
  weatherCity: text('weather_city').default('Milano'),
  weatherLat: doublePrecision('weather_lat').default(45.4642),
  weatherLon: doublePrecision('weather_lon').default(9.19),
  telegramBotToken: text('telegram_bot_token'),
  telegramChatId: text('telegram_chat_id'),
  notifyEmail: text('notify_email'),
  /** Riepilogo mattutino delle scadenze: "HH:MM" nel fuso dell'agenda, NULL = spento. */
  dueDigestTime: text('due_digest_time').default('08:00'),
  dueDigestSentOn: date('due_digest_sent_on'),
  notifyLists: boolean('notify_lists').notNull().default(true),
  todoTags: text('todo_tags').array().notNull().default(sql`'{todo}'`),
  noprintTags: text('noprint_tags').array().notNull().default(sql`'{noprint}'`),
  privateTags: text('private_tags').array().notNull().default(sql`'{privato}'`),
  updatedAt: updatedAt(),
});

// 3. Pagine giornaliere ------------------------------------------------------
export const dailyPages = pgTable(
  'daily_pages',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    pageDate: date('page_date').notNull(),
    contentJson: jsonb('content_json').notNull().default({}),
    contentText: text('content_text').notNull().default(''),
    tags: text('tags').array().notNull().default(sql`'{}'`),
    mentions: text('mentions').array().notNull().default(sql`'{}'`),
    weatherCode: integer('weather_code'),
    weatherTempMin: real('weather_temp_min'),
    weatherTempMax: real('weather_temp_max'),
    searchVector: tsvector('search_vector').generatedAlwaysAs(
      sql`to_tsvector('italian', coalesce(content_text, ''))`,
    ),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.pageDate] })],
);

/** Versioni precedenti delle pagine (cronologia): vedi services/pageVersions.ts. */
export const pageVersions = pgTable('page_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  pageDate: date('page_date').notNull(),
  contentJson: jsonb('content_json').notNull(),
  contentText: text('content_text').notNull().default(''),
  /** auto | deletion | restore */
  reason: text('reason').notNull().default('auto'),
  createdAt: createdAt(),
});

/** Modelli di pagina personali: vedi routes/templates.ts. */
export const pageTemplates = pgTable('page_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  contentJson: jsonb('content_json').notNull(),
  /** 1 = lunedì … 7 = domenica: giorni in cui proporlo sulla pagina vuota. */
  weekdays: smallint('weekdays').array().notNull().default(sql`'{}'`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// 4. Collegamenti tra date ---------------------------------------------------
export const pageLinks = pgTable(
  'page_links',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    sourceDate: date('source_date').notNull(),
    targetDate: date('target_date').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.sourceDate, t.targetDate] }),
    foreignKey({
      columns: [t.userId, t.sourceDate],
      foreignColumns: [dailyPages.userId, dailyPages.pageDate],
    }).onDelete('cascade'),
  ],
);

// 5. Attività ----------------------------------------------------------------
export const dailyTasks = pgTable(
  'daily_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    pageDate: date('page_date').notNull(),
    title: text('title').notNull(),
    isCompleted: boolean('is_completed').notNull().default(false),
    position: integer('position').notNull().default(0),
    sourceBlockId: text('source_block_id'),
    rolledOverFrom: date('rolled_over_from'),
    rolledOverTo: date('rolled_over_to'),
    /** Scadenza: dalla frase ("entro il 31/1") o scelta a mano. */
    dueDate: date('due_date'),
    /** Copia del giorno di un'attività ricorrente. */
    recurringId: uuid('recurring_id').references(() => recurringTasks.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique().on(t.userId, t.pageDate, t.sourceBlockId)],
);

/** Attività ricorrenti: la regola (vedi services/recurringTasks.ts). */
export const recurringTasks = pgTable('recurring_tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  frequency: text('frequency', { enum: ['daily', 'weekly', 'monthly'] }).notNull(),
  weekdays: smallint('weekdays').array().notNull().default(sql`'{}'`),
  monthDay: smallint('month_day'),
  startDate: date('start_date').notNull(),
  endDate: date('end_date'),
  skipDates: date('skip_dates').array().notNull().default(sql`'{}'`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Da leggere: link salvati (vedi services/links.ts). */
export const savedLinks = pgTable(
  'saved_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    title: text('title').notNull().default(''),
    description: text('description').notNull().default(''),
    imageUrl: text('image_url'),
    siteName: text('site_name').notNull().default(''),
    note: text('note').notNull().default(''),
    /** #tag scritti nella nota: Dossier e liste collegate. */
    tags: text('tags').array().notNull().default(sql`'{}'`),
    source: text('source', { enum: ['app', 'share'] }).notNull().default('app'),
    savedOn: date('saved_on').notNull(),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp('read_at', { withTimezone: true }),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    fetchError: text('fetch_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('saved_links_user_url_uidx').on(t.userId, t.url)],
);

/** Codici personali per il Comando rapido: possono solo aggiungere link. */
export const apiTokens = pgTable('api_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  tokenHint: text('token_hint').notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** Ricerche salvate: testo, periodo (relativo o due date) e tipi di risultato. */
export const savedSearches = pgTable('saved_searches', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  query: text('query').notNull().default(''),
  period: text('period', { enum: ['all', '7d', '30d', '365d', 'year', 'custom'] }).notNull().default('all'),
  fromDate: date('from_date'),
  toDate: date('to_date'),
  kinds: text('kinds').array().notNull().default(sql`'{}'`),
  createdAt: createdAt(),
});

// 6. Push & Promemoria -------------------------------------------------------
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  deviceLabel: text('device_label').default(''),
  createdAt: createdAt(),
});

export const reminders = pgTable('reminders', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  pageDate: date('page_date').notNull(),
  sourceBlockId: text('source_block_id'),
  taskId: uuid('task_id').references(() => dailyTasks.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  nextTriggerAt: timestamp('next_trigger_at', { withTimezone: true }).notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  critical: boolean('critical').notNull().default(false),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  recurrenceType: text('recurrence_type', { enum: ['none', 'daily', 'weekly', 'monthly'] })
    .notNull()
    .default('none'),
  totalOccurrences: integer('total_occurrences'),
  sentOccurrences: integer('sent_occurrences').notNull().default(0),
  endDate: date('end_date'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

// 7. Foto + OCR --------------------------------------------------------------
export const dailyAttachments = pgTable(
  'daily_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    pageDate: date('page_date').notNull(),
    filePath: text('file_path').notNull(),
    thumbPath: text('thumb_path').notNull(),
    caption: text('caption').default(''),
    ocrText: text('ocr_text').notNull().default(''),
    ocrStatus: text('ocr_status', { enum: ['pending', 'done', 'failed'] }).notNull().default('pending'),
    hideInPrint: boolean('hide_in_print').notNull().default(false),
    ocrVector: tsvector('ocr_vector').generatedAlwaysAs(
      sql`to_tsvector('italian', coalesce(ocr_text, '') || ' ' || coalesce(caption, ''))`,
    ),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.userId, t.pageDate],
      foreignColumns: [dailyPages.userId, dailyPages.pageDate],
    }).onDelete('cascade'),
  ],
);

// 8. Schizzi -----------------------------------------------------------------
export const dailySketches = pgTable(
  'daily_sketches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    pageDate: date('page_date').notNull(),
    strokesJson: jsonb('strokes_json').notNull().default([]),
    svgPreview: text('svg_preview').notNull().default(''),
    hideInPrint: boolean('hide_in_print').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.userId, t.pageDate],
      foreignColumns: [dailyPages.userId, dailyPages.pageDate],
    }).onDelete('cascade'),
  ],
);

/** Documenti allegati al giorno: file originale (scaricabile) e testo estratto per la ricerca. */
export const dailyDocuments = pgTable(
  'daily_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    pageDate: date('page_date').notNull(),
    filePath: text('file_path').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    caption: text('caption').notNull().default(''),
    textContent: text('text_content').notNull().default(''),
    textStatus: text('text_status', { enum: ['pending', 'done', 'none', 'failed'] }).notNull().default('pending'),
    pages: integer('pages'),
    textVector: tsvector('text_vector').generatedAlwaysAs(
      sql`to_tsvector('italian', coalesce(text_content, '') || ' ' || coalesce(caption, '') || ' ' || coalesce(file_name, ''))`,
    ),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.userId, t.pageDate],
      foreignColumns: [dailyPages.userId, dailyPages.pageDate],
    }).onDelete('cascade'),
  ],
);

// 9. Calendari .ics ----------------------------------------------------------
export const calendarFeeds = pgTable('calendar_feeds', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  icalUrl: text('ical_url').notNull(),
  color: text('color').notNull().default('#7A283B'),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  /** Ultimo errore di sincronizzazione (null dopo una sincronizzazione riuscita). */
  lastError: text('last_error'),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
});

export const calendarEvents = pgTable(
  'calendar_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    feedId: uuid('feed_id').notNull().references(() => calendarFeeds.id, { onDelete: 'cascade' }),
    externalUid: text('external_uid').notNull(),
    summary: text('summary').notNull(),
    startAt: timestamp('start_at', { withTimezone: true }).notNull(),
    endAt: timestamp('end_at', { withTimezone: true }).notNull(),
    isAllDay: boolean('is_all_day').notNull().default(false),
  },
  (t) => [unique().on(t.feedId, t.externalUid, t.startAt)],
);

/** Eventi creati nell'app: del proprietario e di chi li condivide (app_event_members). */
export const appEvents = pgTable('app_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  location: text('location').notNull().default(''),
  notes: text('notes').notNull().default(''),
  /** Tutto il giorno: mezzanotte UTC della data di inizio / del giorno dopo la fine (come i feed .ics). */
  startAt: timestamp('start_at', { withTimezone: true }).notNull(),
  endAt: timestamp('end_at', { withTimezone: true }).notNull(),
  allDay: boolean('all_day').notNull().default(false),
  recurrence: text('recurrence', { enum: ['none', 'daily', 'weekly', 'monthly', 'yearly'] }).notNull().default('none'),
  until: date('until'),
  alertMinutes: integer('alert_minutes'),
  nextAlertAt: timestamp('next_alert_at', { withTimezone: true }),
  nextAlertOcc: timestamp('next_alert_occ', { withTimezone: true }),
  color: text('color').notNull().default('#2F6F5E'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const appEventMembers = pgTable(
  'app_event_members',
  {
    eventId: uuid('event_id').notNull().references(() => appEvents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.userId] })],
);

/** Link .ics personale (Calendario dell'iPhone): nel database solo l'impronta SHA-256. */
export const eventFeedTokens = pgTable('event_feed_tokens', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  tokenHint: text('token_hint').notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: createdAt(),
});

// 10. Tabelle statiche condivise --------------------------------------------
export const santiDelGiorno = pgTable(
  'santi_del_giorno',
  {
    month: integer('month').notNull(),
    day: integer('day').notNull(),
    saintName: text('saint_name').notNull(),
  },
  (t) => [primaryKey({ columns: [t.month, t.day] })],
);

export const frasiDelGiorno = pgTable(
  'frasi_del_giorno',
  {
    month: integer('month').notNull(),
    day: integer('day').notNull(),
    quote: text('quote').notNull(),
    author: text('author').notNull(),
  },
  (t) => [primaryKey({ columns: [t.month, t.day] })],
);

// 11. Liste condivise (spesa, desideri…) --------------------------------------
export const lists = pgTable('lists', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  icon: text('icon').notNull().default('🛒'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const listMembers = pgTable(
  'list_members',
  {
    listId: uuid('list_id').notNull().references(() => lists.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tag: text('tag'),
    /** Niente notifiche per le voci aggiunte da altri a questa lista. */
    muted: boolean('muted').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.listId, t.userId] })],
);

export const listItems = pgTable(
  'list_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    listId: uuid('list_id').notNull().references(() => lists.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    quantity: text('quantity').notNull().default(''),
    note: text('note').notNull().default(''),
    isChecked: boolean('is_checked').notNull().default(false),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    checkedBy: uuid('checked_by').references(() => users.id, { onDelete: 'set null' }),
    position: integer('position').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    sourceUserId: uuid('source_user_id').references(() => users.id, { onDelete: 'cascade' }),
    sourceDate: date('source_date'),
    sourceBlockId: text('source_block_id'),
    sourceText: text('source_text'),
    /** Voce che viene da un link salvato (Da leggere) con il #tag della lista. */
    url: text('url'),
    sourceLinkId: uuid('source_link_id').references(() => savedLinks.id, { onDelete: 'set null' }),
    removed: boolean('removed').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique().on(t.listId, t.sourceUserId, t.sourceDate, t.sourceBlockId)],
);

// 12. Luoghi personali ----------------------------------------------------------
export const places = pgTable('places', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  address: text('address').notNull().default(''),
  category: text('category').notNull().default(''),
  lat: doublePrecision('lat'),
  lon: doublePrecision('lon'),
  sourceRef: text('source_ref'),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const pagePlaces = pgTable(
  'page_places',
  {
    userId: uuid('user_id').notNull(),
    pageDate: date('page_date').notNull(),
    placeId: uuid('place_id').notNull().references(() => places.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.pageDate, t.placeId] }),
    foreignKey({ columns: [t.userId, t.pageDate], foreignColumns: [dailyPages.userId, dailyPages.pageDate] }).onDelete('cascade'),
  ],
);
