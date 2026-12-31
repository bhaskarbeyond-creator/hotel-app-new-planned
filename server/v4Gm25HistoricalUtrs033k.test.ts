import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(process.cwd(), 'db/migrations/033k_gm25_historical_utrs.sql');
const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
const sqlNoComments = sql
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n');

test('01. Migration is wrapped in BEGIN/COMMIT and uses double-apply-safe IF NOT EXISTS clauses', () => {
  assert.match(sqlNoComments, /^\s*BEGIN;/);
  assert.match(sqlNoComments, /COMMIT;\s*$/);
  assert.match(sqlNoComments, /CREATE TABLE IF NOT EXISTS gm25_historical_utrs\b/i);
  assert.match(sqlNoComments, /CREATE INDEX IF NOT EXISTS idx_gm25_historical_utrs_tenant_settled\b/i);
  assert.match(sqlNoComments, /CREATE INDEX IF NOT EXISTS idx_gm25_historical_utrs_tenant_settlement\b/i);
});

test('02. Table defines all required columns cleanly', () => {
  assert.match(sqlNoComments, /\btenant_id\s+TEXT\s+NOT NULL\b/i);
  assert.match(sqlNoComments, /\bnormalized_utr\s+TEXT\s+NOT NULL\b/i);
  assert.match(sqlNoComments, /\bsettlement_id\s+TEXT\s+NOT NULL\b/i);
  assert.match(sqlNoComments, /\bsettled_at\s+TIMESTAMPTZ\s+NOT NULL\b/i);
  assert.match(sqlNoComments, /\bamount_paise\s+BIGINT\s+NOT NULL\b/i);
  assert.match(sqlNoComments, /\bworker_fee_paise\s+BIGINT\s+NOT NULL\s+DEFAULT\s+0\b/i);
  assert.match(sqlNoComments, /\bcreated_at\s+TIMESTAMPTZ\s+NOT NULL\s+DEFAULT\s+NOW\(\)/i);
});

test('03. Zero FLOAT, DOUBLE, REAL, or NUMERIC money drift types exist anywhere in migration', () => {
  assert.doesNotMatch(sqlNoComments, /\b(?:FLOAT|FLOAT4|FLOAT8|DOUBLE|REAL|NUMERIC|DECIMAL)\b/i);
});

test('04. CHECK constraints enforce amount_paise >= 0 and worker_fee_paise = 0 invariants', () => {
  assert.match(sqlNoComments, /CHECK\s*\(\s*amount_paise\s*>=\s*0\s*\)/i);
  assert.match(sqlNoComments, /CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i);
});

test('05. CHECK constraint on normalized_utr rejects empty/whitespace and enforces UPPER(btrim(...))', () => {
  assert.match(sqlNoComments, /normalized_utr\s*=\s*UPPER\s*\(\s*btrim\s*\(\s*normalized_utr\s*\)\s*\)/i);
  assert.match(sqlNoComments, /normalized_utr\s*!~\s*'\\s'/i);
  assert.match(sqlNoComments, /char_length\s*\(\s*normalized_utr\s*\)\s*>=\s*4/i);
});

test('06. Composite tenant-scoped UNIQUE (tenant_id, normalized_utr) exists with ZERO bare global UNIQUE', () => {
  assert.match(sqlNoComments, /UNIQUE\s*\(\s*tenant_id\s*,\s*normalized_utr\s*\)/i);
  assert.doesNotMatch(sqlNoComments, /UNIQUE\s*\(\s*normalized_utr\s*\)/i);
  assert.doesNotMatch(sqlNoComments, /\bnormalized_utr\s+TEXT\s+NOT NULL\s+UNIQUE\b/i);
});

test('07. Both required composite query indexes exist on (tenant_id, settled_at DESC) and (tenant_id, settlement_id)', () => {
  assert.match(
    sqlNoComments,
    /CREATE INDEX IF NOT EXISTS idx_gm25_historical_utrs_tenant_settled[\s\S]*?\(\s*tenant_id\s*,\s*settled_at\s+DESC\s*\)/i
  );
  assert.match(
    sqlNoComments,
    /CREATE INDEX IF NOT EXISTS idx_gm25_historical_utrs_tenant_settlement[\s\S]*?\(\s*tenant_id\s*,\s*settlement_id\s*\)/i
  );
});

test('08. ENABLE ROW LEVEL SECURITY and FORCE ROW LEVEL SECURITY are both applied', () => {
  assert.match(sqlNoComments, /ALTER TABLE gm25_historical_utrs ENABLE ROW LEVEL SECURITY;/i);
  assert.match(sqlNoComments, /ALTER TABLE gm25_historical_utrs FORCE ROW LEVEL SECURITY;/i);
});

test('09. Idempotent RLS SELECT & INSERT policies enforce current_setting app.tenant_id isolation', () => {
  assert.match(sqlNoComments, /DROP POLICY IF EXISTS pol_gm25_historical_utrs_select ON gm25_historical_utrs;/i);
  assert.match(sqlNoComments, /DROP POLICY IF EXISTS pol_gm25_historical_utrs_insert ON gm25_historical_utrs;/i);
  assert.match(
    sqlNoComments,
    /CREATE POLICY pol_gm25_historical_utrs_select[\s\S]*?FOR SELECT[\s\S]*?USING\s*\(\s*tenant_id\s*=\s*current_setting\('app\.tenant_id',\s*true\)\s*\)/i
  );
  assert.match(
    sqlNoComments,
    /CREATE POLICY pol_gm25_historical_utrs_insert[\s\S]*?FOR INSERT[\s\S]*?WITH CHECK\s*\(\s*tenant_id\s*=\s*current_setting\('app\.tenant_id',\s*true\)\s*\)/i
  );
  // Zero permissive UPDATE or DELETE RLS policies
  assert.doesNotMatch(sqlNoComments, /CREATE POLICY[\s\S]*?\bFOR\s+(?:UPDATE|DELETE|ALL)\b/i);
});

test('10. Append-only BEFORE UPDATE OR DELETE trigger function blocks mutations with pinned search_path', () => {
  assert.match(sqlNoComments, /CREATE OR REPLACE FUNCTION prevent_gm25_historical_utrs_mutation\(\)/i);
  assert.match(sqlNoComments, /RETURNS TRIGGER/i);
  assert.match(sqlNoComments, /SET search_path\s*=\s*pg_catalog\s*,\s*pg_temp/i);
  assert.match(sqlNoComments, /RAISE EXCEPTION[\s\S]*?append-only/i);
  assert.match(
    sqlNoComments,
    /CREATE TRIGGER trg_gm25_historical_utrs_append_only[\s\S]*?BEFORE UPDATE OR DELETE ON gm25_historical_utrs[\s\S]*?FOR EACH ROW[\s\S]*?EXECUTE FUNCTION prevent_gm25_historical_utrs_mutation\(\)/i
  );
});

test('11. Trigger creation is guarded against pg_trigger for double-apply safety', () => {
  assert.match(sqlNoComments, /IF NOT EXISTS\s*\(\s*SELECT 1[\s\S]*?FROM pg_trigger[\s\S]*?trg_gm25_historical_utrs_append_only/i);
  assert.match(sqlNoComments, /REVOKE ALL ON FUNCTION prevent_gm25_historical_utrs_mutation\(\) FROM PUBLIC;/i);
});

test('12. Guarded app_runtime block grants SELECT and INSERT ONLY (zero UPDATE or DELETE grants)', () => {
  const grantBlockMatch = /DO\s+\$\$[\s\S]*?rolname\s*=\s*'app_runtime'[\s\S]*?END\s+\$\$;/i.exec(
    sqlNoComments
  );
  assert.ok(grantBlockMatch, 'Expected guarded pg_roles app_runtime DO block');
  const block = grantBlockMatch[0];

  assert.match(block, /REVOKE ALL ON TABLE gm25_historical_utrs FROM app_runtime;/i);
  assert.match(block, /GRANT SELECT,\s*INSERT ON TABLE gm25_historical_utrs TO app_runtime;/i);
  assert.doesNotMatch(block, /GRANT[\s\S]*?\b(?:UPDATE|DELETE|ALL|TRUNCATE)\b[\s\S]*?TO app_runtime/i);
  assert.match(sqlNoComments, /REVOKE ALL ON TABLE gm25_historical_utrs FROM PUBLIC;/i);
});

test('13. Zero destructive DDL (DROP TABLE, TRUNCATE) anywhere in migration', () => {
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /^\s*TRUNCATE\b/im);
  assert.match(sql, /BEFORE TRUNCATE ON gm25_historical_utrs/i);
  assert.doesNotMatch(sql, /\bDROP\s+SCHEMA\b/i);
});

test('14. Zero hardcoded passwords, API keys, secrets, or raw PII in migration', () => {
  assert.doesNotMatch(sql, /IDENTIFIED BY|WITH PASSWORD|ENCRYPTED PASSWORD/i);
  assert.doesNotMatch(sql, /postgres(?:ql)?:\/\/|whsec_|rzp_live_|sk_live_/i);
  assert.doesNotMatch(sql, /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/);
  assert.doesNotMatch(sql, /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/);
});

test('15. Migration avoids dollar-quoting conflicts and passes basic PostgreSQL statement termination structure', () => {
  const dollarTags = sqlNoComments.match(/\$\$/g) ?? [];
  assert.equal(dollarTags.length % 2, 0, 'All $$ dollar-quoted blocks must be balanced');
  assert.equal((sqlNoComments.match(/\bCREATE POLICY\b/gi) ?? []).length, 2);
  assert.equal((sqlNoComments.match(/\bCREATE TABLE\b/gi) ?? []).length, 1);
  assert.equal((sqlNoComments.match(/\bCREATE INDEX\b/gi) ?? []).length, 2);
});
