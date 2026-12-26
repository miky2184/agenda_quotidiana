-- Modelli di pagina: strutture di partenza personali (diario serale, piano della settimana…).
CREATE TABLE IF NOT EXISTS page_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  content_json JSONB NOT NULL,
  -- Giorni della settimana (1 = lunedì … 7 = domenica) in cui proporlo sulla pagina vuota.
  weekdays SMALLINT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS page_templates_user_idx ON page_templates (user_id);
