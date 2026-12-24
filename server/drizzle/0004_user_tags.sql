-- Tag personalizzabili (Impostazioni): liste, in minuscolo e senza "#".
--  todo_tags    → la riga diventa un'attività (default #todo)
--  noprint_tags → la riga non si stampa (default #noprint)
--  private_tags → la riga non si stampa e non viene mai letta dall'AI (default #privato)
ALTER TABLE user_settings
    ADD COLUMN IF NOT EXISTS todo_tags TEXT[] NOT NULL DEFAULT '{todo}',
    ADD COLUMN IF NOT EXISTS noprint_tags TEXT[] NOT NULL DEFAULT '{noprint}',
    ADD COLUMN IF NOT EXISTS private_tags TEXT[] NOT NULL DEFAULT '{privato}';
