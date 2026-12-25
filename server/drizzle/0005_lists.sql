-- Fase 10: liste condivise (spesa, desideri…), indipendenti dai giorni.
-- Ogni lista ha un proprietario e dei membri (il proprietario è anche membro).
-- Ciascun membro può collegare un proprio #tag alla lista: le righe degli appunti con quel tag
-- diventano voci della lista (source_*), come #todo per le attività.
CREATE TABLE IF NOT EXISTS lists (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT '🛒',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS list_members (
    list_id UUID NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tag TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (list_id, user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_list_members_user ON list_members (user_id);
--> statement-breakpoint
-- Un tag porta a una sola lista (per utente).
CREATE UNIQUE INDEX IF NOT EXISTS uq_list_members_user_tag ON list_members (user_id, tag) WHERE tag IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS list_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    list_id UUID NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    quantity TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    is_checked BOOLEAN NOT NULL DEFAULT false,
    checked_at TIMESTAMPTZ,
    checked_by UUID REFERENCES users(id) ON DELETE SET NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    -- Voce nata da una riga degli appunti (#tag della lista): chi, quale giorno, quale riga, che testo.
    source_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    source_date DATE,
    source_block_id TEXT,
    source_text TEXT,
    -- Voce da appunti tolta dalla lista: resta nascosta finché la riga non cambia.
    removed BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (list_id, source_user_id, source_date, source_block_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_list_items_list ON list_items (list_id, is_checked, position);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_list_items_source ON list_items (source_user_id, source_date) WHERE source_user_id IS NOT NULL;
