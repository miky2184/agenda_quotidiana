-- Ricerche salvate: testo (con #tag e @persone), periodo e tipi di risultato.
CREATE TABLE IF NOT EXISTS saved_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  query TEXT NOT NULL DEFAULT '',
  -- Periodo relativo (calcolato a ogni uso) oppure 'custom' con le due date.
  period TEXT NOT NULL DEFAULT 'all' CHECK (period IN ('all', '7d', '30d', '365d', 'year', 'custom')),
  from_date DATE,
  to_date DATE,
  kinds TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS saved_searches_user_idx ON saved_searches (user_id);
