-- Avvisi automatici: riepilogo mattutino delle scadenze (ora o NULL = spento) e voci aggiunte alle liste condivise.
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS due_digest_time TEXT DEFAULT '08:00'
  CHECK (due_digest_time IS NULL OR due_digest_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
--> statement-breakpoint
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS due_digest_sent_on DATE;
--> statement-breakpoint
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS notify_lists BOOLEAN NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE list_members ADD COLUMN IF NOT EXISTS muted BOOLEAN NOT NULL DEFAULT false;
--> statement-breakpoint
-- Si parte da domani mattina: niente riepilogo appena fatto il deploy.
UPDATE user_settings SET due_digest_sent_on = current_date;
