-- Cronologia delle pagine: versioni precedenti di ogni giorno, per vederle e ripristinarle.
CREATE TABLE IF NOT EXISTS page_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_date DATE NOT NULL,
  content_json JSONB NOT NULL,
  content_text TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT 'auto',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS page_versions_page_idx ON page_versions (user_id, page_date, created_at DESC);
