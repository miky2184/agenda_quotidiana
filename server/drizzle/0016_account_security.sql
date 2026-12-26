-- Sessioni attive (elenco e disconnessione a distanza) e password provvisoria dopo un reset dell'amministratore.
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS id UUID NOT NULL DEFAULT gen_random_uuid();
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS user_sessions_id_idx ON user_sessions (id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS user_sessions_user_idx ON user_sessions (user_id);
--> statement-breakpoint
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
--> statement-breakpoint
-- Le sessioni già aperte: l'ultimo accesso noto è quando sono nate (non il momento del deploy).
UPDATE user_sessions SET last_seen_at = created_at;
--> statement-breakpoint
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS ip TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
