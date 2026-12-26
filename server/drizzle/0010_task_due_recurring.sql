-- Attività ricorrenti: la regola; le copie di ogni giorno sono righe di daily_tasks (recurring_id).
CREATE TABLE IF NOT EXISTS recurring_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  -- daily = ogni giorno · weekly = nei giorni `weekdays` (1 = lunedì … 7 = domenica) · monthly = il giorno `month_day`
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  weekdays SMALLINT[] NOT NULL DEFAULT '{}',
  month_day SMALLINT,
  start_date DATE NOT NULL,
  end_date DATE,
  -- Giorni in cui la copia è stata eliminata a mano: non va ricreata.
  skip_dates DATE[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS recurring_tasks_user_idx ON recurring_tasks (user_id);
--> statement-breakpoint
-- Scadenza ("entro il…") e collegamento alla regola ricorrente.
ALTER TABLE daily_tasks ADD COLUMN IF NOT EXISTS due_date DATE;
--> statement-breakpoint
ALTER TABLE daily_tasks ADD COLUMN IF NOT EXISTS recurring_id UUID REFERENCES recurring_tasks(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS daily_tasks_recurring_uidx ON daily_tasks (recurring_id, page_date) WHERE recurring_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_tasks_due_idx ON daily_tasks (user_id, due_date) WHERE due_date IS NOT NULL AND NOT is_completed;
