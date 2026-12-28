import { readFileSync } from 'node:fs';
import path from 'node:path';

const REQUIRED_TABLES = [
  'authorities',
  'services',
  'service_variants',
  'source_documents',
  'source_versions',
  'passage_chunks',
  'candidate_rules',
  'publication_reviews',
  'requirement_bundles',
  'evidence_edges',
  'ingestion_jobs',
  'budget_operations',
];

function main() {
  const forwardPath = path.join(
    process.cwd(),
    'db',
    'migrations',
    '001_public_knowledge_and_budget.sql',
  );
  const rollbackPath = path.join(process.cwd(), 'db', 'migrations', '001_rollback.sql');

  const forwardSql = readFileSync(forwardPath, 'utf8');
  const rollbackSql = readFileSync(rollbackPath, 'utf8');

  if (!forwardSql.includes('CREATE EXTENSION IF NOT EXISTS vector;')) {
    throw new Error('Forward migration must enable pgvector extension.');
  }

  for (const tbl of REQUIRED_TABLES) {
    if (!forwardSql.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`)) {
      throw new Error(`Forward migration missing table: ${tbl}`);
    }
    if (!forwardSql.includes(`ALTER TABLE ${tbl} ENABLE ROW LEVEL SECURITY;`)) {
      throw new Error(`Forward migration missing RLS boundary on table: ${tbl}`);
    }
    if (!rollbackSql.includes(`DROP TABLE IF EXISTS ${tbl};`)) {
      throw new Error(`Rollback migration missing DROP TABLE for: ${tbl}`);
    }
  }

  // Privacy invariant check: ensure no citizen PII columns exist in public Postgres schema
  const forbiddenColumnNames = ['aadhaar_number', 'pan_number', 'applicant_name', 'raw_transcript'];
  for (const col of forbiddenColumnNames) {
    if (forwardSql.toLowerCase().includes(col)) {
      throw new Error(`Privacy boundary violation: prohibited column "${col}" in PostgreSQL schema!`);
    }
  }

  console.log(
    `PASS Migration dry-run verified: ${REQUIRED_TABLES.length} tables, pgvector, RLS, and full rollback SQL checked.`,
  );
}

main();
