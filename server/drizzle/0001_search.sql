-- Fase 5: ricerca fuzzy anche sui titoli delle attività (pg_trgm).
CREATE INDEX IF NOT EXISTS idx_daily_tasks_title_trgm ON daily_tasks USING GIN (title gin_trgm_ops);
