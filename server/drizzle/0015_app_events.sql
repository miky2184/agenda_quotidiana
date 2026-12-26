-- Eventi creati nell'app (anche condivisi in famiglia, ripetuti, con avviso) e link .ics personale per abbonarsi.
CREATE TABLE IF NOT EXISTS app_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  all_day BOOLEAN NOT NULL DEFAULT false,
  recurrence TEXT NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  until DATE,
  alert_minutes INTEGER CHECK (alert_minutes IS NULL OR alert_minutes BETWEEN 0 AND 20160),
  next_alert_at TIMESTAMPTZ,
  next_alert_occ TIMESTAMPTZ,
  color TEXT NOT NULL DEFAULT '#2F6F5E',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_at >= start_at)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS app_events_owner_idx ON app_events (owner_id, start_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS app_events_alert_idx ON app_events (next_alert_at) WHERE next_alert_at IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app_event_members (
  event_id UUID NOT NULL REFERENCES app_events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS app_event_members_user_idx ON app_event_members (user_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS event_feed_tokens (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
