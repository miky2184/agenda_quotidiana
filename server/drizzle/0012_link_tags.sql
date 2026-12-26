-- #tag nella nota dei link salvati: entrano nel Dossier del tag e nella lista collegata a quel tag.
ALTER TABLE saved_links ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS saved_links_tags_idx ON saved_links USING GIN (tags);
--> statement-breakpoint
-- Note già scritte: i #tag (stessa forma degli appunti, in minuscolo).
UPDATE saved_links SET tags = ARRAY(
  SELECT DISTINCT lower(m[1]) FROM regexp_matches(note, '(?:^|[\s(\[{"''«“])#([[:alnum:]_][[:alnum:]_-]*)', 'g') AS m
) WHERE note LIKE '%#%';
--> statement-breakpoint
-- Voci di lista che vengono da un link salvato: cliccabili, aggiornate quando cambia il link.
ALTER TABLE list_items ADD COLUMN IF NOT EXISTS url TEXT;
--> statement-breakpoint
ALTER TABLE list_items ADD COLUMN IF NOT EXISTS source_link_id UUID REFERENCES saved_links(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS list_items_link_uidx ON list_items (list_id, source_link_id) WHERE source_link_id IS NOT NULL;
