-- Luoghi personali (cinema, teatri, ristoranti…): cercati su OpenStreetMap o dal GPS e memorizzati
-- per riusarli. Negli appunti un luogo è un testo con il mark "place" (placeId + coordinate).
CREATE TABLE IF NOT EXISTS places (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    lat DOUBLE PRECISION,
    lon DOUBLE PRECISION,
    -- Riferimento OpenStreetMap ("N123", "W456"): lo stesso posto scelto due volte resta uno solo.
    source_ref TEXT,
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_places_user_ref ON places (user_id, source_ref) WHERE source_ref IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_places_user_used ON places (user_id, last_used_at DESC);
--> statement-breakpoint
-- In quali giorni compare ogni luogo (ricalcolato a ogni salvataggio della pagina).
CREATE TABLE IF NOT EXISTS page_places (
    user_id UUID NOT NULL,
    page_date DATE NOT NULL,
    place_id UUID NOT NULL REFERENCES places(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, page_date, place_id),
    FOREIGN KEY (user_id, page_date) REFERENCES daily_pages(user_id, page_date) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_page_places_place ON page_places (place_id, page_date DESC);
