-- Navi AI Upgrade — Migration 001: Public Official Knowledge Index & Atomic Provider Budget Ledger
-- IMPORTANT PRIVACY INVARIANT (NAVI-UPGRADE.md Section 6):
-- This PostgreSQL + pgvector database stores ONLY reviewed public official documents,
-- passages, versions, rules, dependencies, embeddings, and non-identifying budget aggregates.
-- ZERO citizen records, personal transcripts, uploaded identity files, or applicant identifiers
-- are stored in PostgreSQL. Active private sessions live exclusively in ephemeral Redis / memory (600s idle TTL).

BEGIN;

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS authorities (
  authority_id TEXT PRIMARY KEY,
  country TEXT NOT NULL CHECK (country IN ('IN', 'SYNTHETIC')),
  jurisdiction TEXT NOT NULL,
  department_name_en TEXT NOT NULL,
  department_name_hi TEXT NOT NULL,
  allowed_origins TEXT[] NOT NULL,
  permitted_paths TEXT[] NOT NULL DEFAULT ARRAY['/'],
  supported_formats TEXT[] NOT NULL DEFAULT ARRAY['text/html', 'application/pdf'],
  freshness_ttl_seconds INTEGER NOT NULL DEFAULT 86400 CHECK (freshness_ttl_seconds > 0),
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
  last_reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS services (
  service_id TEXT PRIMARY KEY,
  authority_id TEXT NOT NULL REFERENCES authorities(authority_id) ON DELETE RESTRICT,
  coverage_level TEXT NOT NULL CHECK (coverage_level IN ('supported_preparation', 'cited_information')),
  title_en TEXT NOT NULL,
  title_hi TEXT NOT NULL,
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
  active_pack_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_variants (
  variant_key TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services(service_id) ON DELETE CASCADE,
  variant_code TEXT NOT NULL,
  label_en TEXT NOT NULL,
  label_hi TEXT NOT NULL,
  is_supported BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (service_id, variant_code)
);

CREATE TABLE IF NOT EXISTS source_documents (
  document_id TEXT PRIMARY KEY,
  authority_id TEXT NOT NULL REFERENCES authorities(authority_id) ON DELETE RESTRICT,
  service_id TEXT REFERENCES services(service_id) ON DELETE SET NULL,
  canonical_url TEXT NOT NULL,
  title TEXT NOT NULL,
  license_policy TEXT NOT NULL DEFAULT 'public_government_guidance_excerpt_only',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS source_versions (
  source_version_id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES source_documents(document_id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  content_sha256 CHAR(64) NOT NULL,
  etag TEXT,
  last_modified TEXT,
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_date DATE,
  effective_period TEXT,
  parsing_version TEXT NOT NULL DEFAULT 'parser-v1',
  extraction_quality TEXT NOT NULL DEFAULT 'native_digital'
    CHECK (extraction_quality IN ('native_digital', 'ocr_verified', 'ocr_uncertain')),
  supersedes_version_id TEXT REFERENCES source_versions(source_version_id),
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  is_withdrawn BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (document_id, version_number),
  UNIQUE (document_id, content_sha256)
);

CREATE TABLE IF NOT EXISTS passage_chunks (
  chunk_id TEXT PRIMARY KEY,
  source_version_id TEXT NOT NULL REFERENCES source_versions(source_version_id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES services(service_id) ON DELETE CASCADE,
  pack_version TEXT NOT NULL,
  passage_code TEXT NOT NULL,
  parent_chunk_id TEXT REFERENCES passage_chunks(chunk_id) ON DELETE SET NULL,
  footnote_chunk_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  section_locator TEXT NOT NULL,
  page_number INTEGER,
  excerpt_text TEXT NOT NULL,
  plain_english TEXT NOT NULL,
  plain_hindi TEXT,
  token_count INTEGER NOT NULL CHECK (token_count > 0),
  applies_to_variants TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  threshold_operator TEXT CHECK (threshold_operator IN ('lt', 'lte', 'eq', 'gte', 'gt')),
  threshold_value NUMERIC,
  threshold_unit TEXT CHECK (threshold_unit IN ('days', 'months', 'years', 'inr')),
  supersedes_passage_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  contains_untrusted_injection BOOLEAN NOT NULL DEFAULT FALSE,
  lexical_tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(passage_code, '') || ' ' || coalesce(section_locator, '') || ' ' || coalesce(excerpt_text, '') || ' ' || coalesce(plain_english, ''))
  ) STORED,
  embedding vector(64),
  embedding_model TEXT NOT NULL DEFAULT 'local-multilingual-concept-v1',
  embedding_version TEXT NOT NULL DEFAULT 'v1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (service_id, pack_version, passage_code)
);

CREATE INDEX IF NOT EXISTS idx_passage_chunks_lexical ON passage_chunks USING GIN (lexical_tsv);
CREATE INDEX IF NOT EXISTS idx_passage_chunks_service_ver ON passage_chunks (service_id, pack_version);

CREATE TABLE IF NOT EXISTS candidate_rules (
  candidate_id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services(service_id) ON DELETE CASCADE,
  source_version_id TEXT NOT NULL REFERENCES source_versions(source_version_id) ON DELETE CASCADE,
  proposed_version TEXT NOT NULL,
  typed_rule_json JSONB NOT NULL,
  evidence_chunk_ids TEXT[] NOT NULL,
  unresolved_ambiguities TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'promoted', 'rejected', 'rolled_back')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS publication_reviews (
  review_id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidate_rules(candidate_id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('promoted', 'rejected', 'rolled_back')),
  reviewer TEXT NOT NULL,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  pack_version TEXT NOT NULL,
  scope_summary TEXT NOT NULL,
  diff_summary TEXT NOT NULL,
  test_suite_ref TEXT NOT NULL,
  rollback_of_review_id TEXT REFERENCES publication_reviews(review_id)
);

CREATE TABLE IF NOT EXISTS requirement_bundles (
  bundle_id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services(service_id) ON DELETE CASCADE,
  pack_version TEXT NOT NULL,
  approved_review_id TEXT NOT NULL REFERENCES publication_reviews(review_id) ON DELETE RESTRICT,
  requirement_code TEXT NOT NULL,
  bundle_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evidence_edges (
  edge_id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services(service_id) ON DELETE CASCADE,
  pack_version TEXT NOT NULL,
  from_option_code TEXT NOT NULL,
  requires_option_code TEXT NOT NULL,
  issuing_authority TEXT NOT NULL,
  passage_chunk_id TEXT NOT NULL REFERENCES passage_chunks(chunk_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS ingestion_jobs (
  job_id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL,
  authority_id TEXT NOT NULL REFERENCES authorities(authority_id) ON DELETE CASCADE,
  target_url TEXT NOT NULL,
  public_query TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0 AND attempt_count <= 5),
  worker_lease_until TIMESTAMPTZ,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ingestion_jobs_single_flight
  ON ingestion_jobs (dedupe_key)
  WHERE status IN ('queued', 'running');

-- Server-only provider budget ledger (integer micro-rupees; zero reversible citizen identifiers)
CREATE TABLE IF NOT EXISTS budget_operations (
  operation_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('sarvam', 'gemini', 'openai')),
  service_kind TEXT NOT NULL,
  model_name TEXT NOT NULL,
  admission_day_ist CHAR(10) NOT NULL,
  ephemeral_case_token TEXT, -- Set to NULL immediately upon 10-minute session deletion/expiry
  reserved_micro_inr BIGINT NOT NULL CHECK (reserved_micro_inr >= 0),
  settled_micro_inr BIGINT CHECK (settled_micro_inr IS NULL OR settled_micro_inr >= 0),
  status TEXT NOT NULL CHECK (status IN ('reserved', 'settled', 'cancelled_pre_dispatch', 'unknown_timeout_hold')),
  is_wasted_stale BOOLEAN NOT NULL DEFAULT FALSE,
  rate_card TEXT NOT NULL,
  admitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_budget_operations_day_provider
  ON budget_operations (provider, admission_day_ist);

-- Row-Level Security enabled so unprivileged roles have zero direct access; only server backend role accesses public index
ALTER TABLE authorities ENABLE ROW LEVEL SECURITY;
ALTER TABLE services ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE passage_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE candidate_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE publication_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE requirement_bundles ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_edges ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingestion_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_operations ENABLE ROW LEVEL SECURITY;

COMMIT;
