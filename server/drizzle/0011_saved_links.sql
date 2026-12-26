-- Da leggere: link salvati dall'app o dal menu Condividi dell'iPhone (Comando rapido).
CREATE TABLE IF NOT EXISTS saved_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  -- Anteprima letta dalla pagina (Open Graph / <title>): vuota finché non arriva.
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  site_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'share')),
  -- Giorno (fuso dell'app) e momento del salvataggio: risalvare lo stesso link lo riporta in cima.
  saved_on DATE NOT NULL,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ,
  fetched_at TIMESTAMPTZ,
  fetch_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS saved_links_user_url_uidx ON saved_links (user_id, url);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS saved_links_user_saved_idx ON saved_links (user_id, saved_at DESC);
--> statement-breakpoint
-- Codici personali per salvare senza sessione (Comando rapido): possono solo aggiungere link.
-- Si conserva solo l'impronta SHA-256; il codice si vede una volta sola, alla creazione.
CREATE TABLE IF NOT EXISTS api_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS api_tokens_user_idx ON api_tokens (user_id);
