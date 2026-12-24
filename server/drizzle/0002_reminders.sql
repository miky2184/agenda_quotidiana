-- Fase 6: promemoria ricorrenti e canali di riserva.
-- starts_at: prima occorrenza, ancora per calcolare le successive senza deriva (DST, mesi corti).
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ;
--> statement-breakpoint
UPDATE reminders SET starts_at = next_trigger_at WHERE starts_at IS NULL;
--> statement-breakpoint
ALTER TABLE reminders ALTER COLUMN starts_at SET NOT NULL;
--> statement-breakpoint
-- critical: invia anche sul canale di riserva (Telegram/email), oltre alle notifiche push.
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS critical BOOLEAN NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS last_sent_at TIMESTAMPTZ;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_reminders_page ON reminders (user_id, page_date);
--> statement-breakpoint
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS notify_email TEXT;
