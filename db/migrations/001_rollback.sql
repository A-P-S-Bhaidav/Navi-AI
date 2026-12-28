-- Rollback for Migration 001: Public Official Knowledge Index & Atomic Provider Budget Ledger

BEGIN;

DROP TABLE IF EXISTS budget_operations;
DROP TABLE IF EXISTS ingestion_jobs;
DROP TABLE IF EXISTS evidence_edges;
DROP TABLE IF EXISTS requirement_bundles;
DROP TABLE IF EXISTS publication_reviews;
DROP TABLE IF EXISTS candidate_rules;
DROP TABLE IF EXISTS passage_chunks;
DROP TABLE IF EXISTS source_versions;
DROP TABLE IF EXISTS source_documents;
DROP TABLE IF EXISTS service_variants;
DROP TABLE IF EXISTS services;
DROP TABLE IF EXISTS authorities;

COMMIT;
