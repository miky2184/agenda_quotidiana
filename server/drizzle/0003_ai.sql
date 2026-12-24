-- Fase 9: stato dell'indicizzazione semantica per giornata.
-- La tabella dei vettori (daily_embeddings, pgvector) si crea all'avvio solo se l'estensione
-- `vector` è installata sull'host: così l'app parte anche senza postgresql-18-pgvector.
CREATE TABLE IF NOT EXISTS ai_index_state (
    user_id UUID NOT NULL,
    page_date DATE NOT NULL,
    model TEXT NOT NULL,
    indexed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, page_date),
    FOREIGN KEY (user_id, page_date) REFERENCES daily_pages(user_id, page_date) ON DELETE CASCADE
);
