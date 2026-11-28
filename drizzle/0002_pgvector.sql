-- Migration manuelle : active l'extension pgvector (recherche par similarité pour l'assistant documentaire).
CREATE EXTENSION IF NOT EXISTS vector;
