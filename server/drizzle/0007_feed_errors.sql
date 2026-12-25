-- Ultimo errore di sincronizzazione di ogni calendario .ics, per la dashboard di amministrazione.
ALTER TABLE calendar_feeds ADD COLUMN IF NOT EXISTS last_error TEXT;
--> statement-breakpoint
ALTER TABLE calendar_feeds ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMPTZ;
