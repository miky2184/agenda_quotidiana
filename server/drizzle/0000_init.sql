-- Fase 1 — Schema iniziale (tabelle 1–10 del PRD + sessioni di login)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pgcrypto;
--> statement-breakpoint

-- 1. Utenti & Inviti
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE invite_tokens (
    token TEXT PRIMARY KEY,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    used_by UUID REFERENCES users(id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint

-- 1b. Sessioni di login (cookie HttpOnly → hash SHA-256 del token, revocabili al logout)
CREATE TABLE user_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_agent TEXT NOT NULL DEFAULT '',
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX idx_user_sessions_user ON user_sessions (user_id);
--> statement-breakpoint
CREATE INDEX idx_user_sessions_expires ON user_sessions (expires_at);
--> statement-breakpoint

-- 2. Impostazioni per utente
CREATE TABLE user_settings (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    theme TEXT NOT NULL DEFAULT 'classic' CHECK (theme IN ('classic', 'minimal', 'dark')),
    paper_style TEXT NOT NULL DEFAULT 'lined' CHECK (paper_style IN ('lined', 'dotted', 'plain')),
    show_saint BOOLEAN NOT NULL DEFAULT true,
    show_quote BOOLEAN NOT NULL DEFAULT true,
    show_weather BOOLEAN NOT NULL DEFAULT true,
    weather_city TEXT DEFAULT 'Milano',
    weather_lat DOUBLE PRECISION DEFAULT 45.4642,
    weather_lon DOUBLE PRECISION DEFAULT 9.1900,
    telegram_bot_token TEXT,
    telegram_chat_id TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint

-- 3. Pagine giornaliere (Appunti + Meteo)
CREATE TABLE daily_pages (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page_date DATE NOT NULL,
    content_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    content_text TEXT NOT NULL DEFAULT '',
    tags TEXT[] NOT NULL DEFAULT '{}',
    mentions TEXT[] NOT NULL DEFAULT '{}',
    weather_code INT,
    weather_temp_min REAL,
    weather_temp_max REAL,
    search_vector TSVECTOR GENERATED ALWAYS AS (
        to_tsvector('italian', coalesce(content_text, ''))
    ) STORED,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, page_date)
);
--> statement-breakpoint
CREATE INDEX idx_daily_pages_fts ON daily_pages USING GIN (search_vector);
--> statement-breakpoint
CREATE INDEX idx_daily_pages_trgm ON daily_pages USING GIN (content_text gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX idx_daily_pages_tags ON daily_pages USING GIN (tags);
--> statement-breakpoint
CREATE INDEX idx_daily_pages_mentions ON daily_pages USING GIN (mentions);
--> statement-breakpoint
CREATE INDEX idx_daily_pages_month_day ON daily_pages (
    user_id, EXTRACT(MONTH FROM page_date), EXTRACT(DAY FROM page_date)
);
--> statement-breakpoint

-- 4. Collegamenti bidirezionali tra date [[YYYY-MM-DD]]
CREATE TABLE page_links (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_date DATE NOT NULL,
    target_date DATE NOT NULL,
    PRIMARY KEY (user_id, source_date, target_date),
    FOREIGN KEY (user_id, source_date) REFERENCES daily_pages(user_id, page_date) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX idx_page_links_target ON page_links (user_id, target_date);
--> statement-breakpoint

-- 5. Attività giornaliere (manuali + estratte da #todo)
CREATE TABLE daily_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page_date DATE NOT NULL,
    title TEXT NOT NULL,
    is_completed BOOLEAN NOT NULL DEFAULT false,
    position INT NOT NULL DEFAULT 0,
    source_block_id TEXT,
    rolled_over_from DATE,
    rolled_over_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, page_date, source_block_id)
);
--> statement-breakpoint
CREATE INDEX idx_daily_tasks_date ON daily_tasks (user_id, page_date, position);
--> statement-breakpoint
CREATE INDEX idx_daily_tasks_open ON daily_tasks (user_id, is_completed) WHERE is_completed = false;
--> statement-breakpoint

-- 6. Promemoria & Sottoscrizioni Web Push (VAPID)
CREATE TABLE push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT UNIQUE NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    device_label TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE reminders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page_date DATE NOT NULL,
    source_block_id TEXT,
    task_id UUID REFERENCES daily_tasks(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    next_trigger_at TIMESTAMPTZ NOT NULL,
    recurrence_type TEXT NOT NULL DEFAULT 'none'
        CHECK (recurrence_type IN ('none', 'daily', 'weekly', 'monthly')),
    total_occurrences INT,
    sent_occurrences INT NOT NULL DEFAULT 0,
    end_date DATE,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX idx_reminders_due ON reminders (next_trigger_at) WHERE is_active = true;
--> statement-breakpoint
CREATE INDEX idx_reminders_user ON reminders (user_id, is_active);
--> statement-breakpoint

-- 7. Foto allegate + OCR
CREATE TABLE daily_attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page_date DATE NOT NULL,
    file_path TEXT NOT NULL,
    thumb_path TEXT NOT NULL,
    caption TEXT DEFAULT '',
    ocr_text TEXT NOT NULL DEFAULT '',
    ocr_status TEXT NOT NULL DEFAULT 'pending' CHECK (ocr_status IN ('pending', 'done', 'failed')),
    hide_in_print BOOLEAN NOT NULL DEFAULT false,
    ocr_vector TSVECTOR GENERATED ALWAYS AS (
        to_tsvector('italian', coalesce(ocr_text, '') || ' ' || coalesce(caption, ''))
    ) STORED,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (user_id, page_date) REFERENCES daily_pages(user_id, page_date) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX idx_daily_attachments_date ON daily_attachments (user_id, page_date);
--> statement-breakpoint
CREATE INDEX idx_daily_attachments_ocr ON daily_attachments USING GIN (ocr_vector);
--> statement-breakpoint

-- 8. Schizzi Apple Pencil
CREATE TABLE daily_sketches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page_date DATE NOT NULL,
    strokes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    svg_preview TEXT NOT NULL DEFAULT '',
    hide_in_print BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (user_id, page_date) REFERENCES daily_pages(user_id, page_date) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX idx_daily_sketches_date ON daily_sketches (user_id, page_date);
--> statement-breakpoint

-- 9. Google Calendar (.ics)
CREATE TABLE calendar_feeds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    ical_url TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#7A283B',
    last_synced_at TIMESTAMPTZ
);
--> statement-breakpoint
CREATE TABLE calendar_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    feed_id UUID NOT NULL REFERENCES calendar_feeds(id) ON DELETE CASCADE,
    external_uid TEXT NOT NULL,
    summary TEXT NOT NULL,
    start_at TIMESTAMPTZ NOT NULL,
    end_at TIMESTAMPTZ NOT NULL,
    is_all_day BOOLEAN NOT NULL DEFAULT false,
    UNIQUE (feed_id, external_uid, start_at)
);
--> statement-breakpoint
CREATE INDEX idx_calendar_events_range ON calendar_events (user_id, start_at, end_at);
--> statement-breakpoint

-- 10. Tabelle statiche condivise: Santi e Frasi del giorno
CREATE TABLE santi_del_giorno (
    month INT NOT NULL CHECK (month BETWEEN 1 AND 12),
    day INT NOT NULL CHECK (day BETWEEN 1 AND 31),
    saint_name TEXT NOT NULL,
    PRIMARY KEY (month, day)
);
--> statement-breakpoint
CREATE TABLE frasi_del_giorno (
    month INT NOT NULL CHECK (month BETWEEN 1 AND 12),
    day INT NOT NULL CHECK (day BETWEEN 1 AND 31),
    quote TEXT NOT NULL,
    author TEXT NOT NULL,
    PRIMARY KEY (month, day)
);
