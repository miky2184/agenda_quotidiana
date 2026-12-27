-- Documenti allegati al giorno (PDF, scontrini, file di Office, testo): file originale e testo cercabile.
CREATE TABLE IF NOT EXISTS daily_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_date DATE NOT NULL,
  file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  text_content TEXT NOT NULL DEFAULT '',
  text_status TEXT NOT NULL DEFAULT 'pending' CHECK (text_status IN ('pending', 'done', 'none', 'failed')),
  pages INTEGER,
  text_vector TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('italian', coalesce(text_content, '') || ' ' || coalesce(caption, '') || ' ' || coalesce(file_name, ''))
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, page_date) REFERENCES daily_pages (user_id, page_date) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_documents_day_idx ON daily_documents (user_id, page_date);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_documents_text_idx ON daily_documents USING GIN (text_vector);
