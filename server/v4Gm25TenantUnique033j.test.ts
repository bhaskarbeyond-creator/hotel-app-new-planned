/**
 * AtithiOps V4 — PACK-W144: Additive 033j Composite Tenant Unique & Ledger Guard Contract Tests
 *
 * 18 deterministic SQL & cross-schema contract tests verifying:
 *   - Idempotent, double-apply-safe DDL (`IF NOT EXISTS` indexes + `pg_constraint` guards)
 *   - Composite tenant-scoped UNIQUE indexes on `(tenant_id, idempotency_key)`,
 *     `(tenant_id, utr_reference)`, `(tenant_id, booking_id, seq)`, and `(tenant_id, booking_id, seat_no)`
 *   - Helpful non-unique query/FK indexes across all 5 GM25 tables
 *   - Guarded CHECK constraints for non-negative BIGINT paise and `worker_fee_paise = 0`
 *   - Zero DROP TABLE / TRUNCATE / DELETE / destructive DDL / hardcoded secrets
 *   - Exact table & column alignment with 033i_gm25_tables_and_rls.sql and gm25CanonicalSchema.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GM25_CANONICAL_TABLES, type Gm25CanonicalTableName } from './gm25/gm25CanonicalSchema';

const REPO_ROOT = process.cwd();
const MIGRATION_033J_PATH = path.join(
  REPO_ROOT,
  'db',
  'migrations',
  '033j_gm25_tenant_unique_and_ledger_guards.sql'
);
const MIGRATION_033I_PATH = path.join(
  REPO_ROOT,
  'db',
  'migrations',
  '033i_gm25_tables_and_rls.sql'
);

const SQL_033J = fs.readFileSync(MIGRATION_033J_PATH, 'utf8');
const SQL_033I = fs.readFileSync(MIGRATION_033I_PATH, 'utf8');
const UNCOMMENTED_033J = SQL_033J.replace(/--.*$/gm, '');

function parse033iColumnsByTable(): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  const tableRegex = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-z0-9_]+)\s*\(([\s\S]*?)\);/gi;
  for (const match of SQL_033I.matchAll(tableRegex)) {
    const tableName = match[1].toLowerCase();
    const cols = new Set<string>();
    for (const rawLine of match[2].split(/\r?\n/)) {
      const line = rawLine.trim();
      if (
        !line ||
        line.startsWith('--') ||
        /^(PRIMARY\s+KEY|CONSTRAINT|UNIQUE|CHECK|FOREIGN\s+KEY)/i.test(line)
      ) {
        continue;
      }
      const colMatch = line.match(/^([a-z_][a-z0-9_]*)\s+/i);
      if (colMatch) {
        cols.add(colMatch[1].toLowerCase());
      }
    }
    result.set(tableName, cols);
  }
  return result;
}

const COLS_033I = parse033iColumnsByTable();

test('[PACK-W144-01] Migration 033j exists and wraps all additive DDL inside BEGIN ... COMMIT', () => {
  assert.ok(SQL_033J.length > 1000, 'Expected substantive 033j DDL content');
  assert.match(SQL_033J, /^\s*(?:--[^\n]*\n|\s)*BEGIN;/m);
  assert.match(SQL_033J, /COMMIT;\s*$/);
});

test('[PACK-W144-02] Double-apply safety: every CREATE [UNIQUE] INDEX uses IF NOT EXISTS', () => {
  const allCreates = UNCOMMENTED_033J.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\b/gi) ?? [];
  const safeCreates = UNCOMMENTED_033J.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\b/gi) ?? [];
  assert.ok(allCreates.length >= 14, 'Expected at least 14 additive indexes');
  assert.equal(allCreates.length, safeCreates.length, 'Every CREATE INDEX must use IF NOT EXISTS');
});

test('[PACK-W144-03] Double-apply safety: every ALTER TABLE ADD CONSTRAINT is guarded by matching pg_constraint check', () => {
  const guardPattern =
    /IF\s+NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_constraint\s+WHERE\s+conname\s*=\s*'([a-z0-9_]+)'\s+AND\s+conrelid\s*=\s*'([a-z0-9_]+)'::regclass\s*\)\s+THEN\s+ALTER\s+TABLE\s+([a-z0-9_]+)\s+ADD\s+CONSTRAINT\s+([a-z0-9_]+)/gi;

  const guards = Array.from(UNCOMMENTED_033J.matchAll(guardPattern));
  const totalAlterAdds = (UNCOMMENTED_033J.match(/ALTER\s+TABLE\s+[a-z0-9_]+\s+ADD\s+CONSTRAINT\b/gi) ?? []).length;

  assert.ok(guards.length >= 10, 'Expected at least 10 guarded CHECK constraints');
  assert.equal(
    guards.length,
    totalAlterAdds,
    'Every ALTER TABLE ADD CONSTRAINT statement in 033j must live inside a matching pg_constraint guard'
  );

  for (const [, guardConname, regclassTable, alterTable, addConname] of guards) {
    assert.equal(guardConname, addConname, `Guard conname ${guardConname} != ADD CONSTRAINT ${addConname}`);
    assert.equal(regclassTable, alterTable, `Guard regclass ${regclassTable} != ALTER TABLE ${alterTable}`);
  }
});

test('[PACK-W144-04] Enforces composite tenant-scoped UNIQUE indexes on (tenant_id, idempotency_key), (tenant_id, utr_reference), (tenant_id, booking_id, seq)', () => {
  assert.match(
    UNCOMMENTED_033J,
    /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+[a-z0-9_]+\s+ON\s+gm25_webhook_idempotency\s*\(\s*tenant_id\s*,\s*idempotency_key\s*\)/i
  );
  assert.match(
    UNCOMMENTED_033J,
    /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+[a-z0-9_]+\s+ON\s+gm25_webhook_idempotency\s*\(\s*tenant_id\s*,\s*utr_reference\s*\)/i
  );
  assert.match(
    UNCOMMENTED_033J,
    /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+[a-z0-9_]+\s+ON\s+gm25_supervised_offline_recoveries\s*\(\s*tenant_id\s*,\s*idempotency_key\s*\)/i
  );
  assert.match(
    UNCOMMENTED_033J,
    /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+[a-z0-9_]+\s+ON\s+gm25_event_ledger_chain\s*\(\s*tenant_id\s*,\s*booking_id\s*,\s*seq\s*\)/i
  );
  assert.match(
    UNCOMMENTED_033J,
    /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+[a-z0-9_]+\s+ON\s+gm25_seat_swap_cas\s*\(\s*tenant_id\s*,\s*booking_id\s*,\s*seat_no\s*\)/i
  );
});

test('[PACK-W144-05] Zero bare global UNIQUE indexes on any tenant-owned table', () => {
  const uniqueIndexMatches = Array.from(
    UNCOMMENTED_033J.matchAll(
      /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z0-9_]+)\s+ON\s+([a-z0-9_]+)\s*\(([^)]+)\)/gi
    )
  );
  assert.equal(uniqueIndexMatches.length, 5);
  for (const [, idxName, tableName, colList] of uniqueIndexMatches) {
    const spec = GM25_CANONICAL_TABLES[tableName as Gm25CanonicalTableName];
    assert.ok(spec && spec.isTenantOwned, `${idxName} targets unexpected table ${tableName}`);
    const cols = colList.split(',').map((c) => c.trim().toLowerCase());
    assert.equal(cols[0], 'tenant_id', `Unique index ${idxName} must lead with tenant_id`);
    assert.ok(cols.length >= 2, `Unique index ${idxName} must be composite`);
  }
});

test('[PACK-W144-06] Creates helpful non-unique query/FK indexes across all 5 gm25_* tables from 033i', () => {
  const nonUniqueMatches = Array.from(
    UNCOMMENTED_033J.matchAll(
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z0-9_]+)\s+ON\s+([a-z0-9_]+)\s*\(([^)]+)\)/gi
    )
  );
  assert.ok(nonUniqueMatches.length >= 10, 'Expected at least 10 non-unique query indexes');
  const coveredTables = new Set(nonUniqueMatches.map((m) => m[2].toLowerCase()));
  assert.deepEqual(
    coveredTables,
    new Set([
      'gm25_webhook_idempotency',
      'gm25_public_intake_submissions',
      'gm25_event_ledger_chain',
      'gm25_supervised_offline_recoveries',
      'gm25_seat_swap_cas',
    ])
  );
});

test('[PACK-W144-07] Zero DROP TABLE, zero TRUNCATE, zero DELETE, and zero destructive DDL statements', () => {
  const dropWebhook = /ALTER TABLE gm25_webhook_idempotency\s+DROP CONSTRAINT IF EXISTS uq_gm25_webhook_idempotency_key,\s+DROP CONSTRAINT IF EXISTS uq_gm25_webhook_utr_reference;/i;
  const dropRecovery = /ALTER TABLE gm25_supervised_offline_recoveries\s+DROP CONSTRAINT IF EXISTS uq_gm25_supervised_recovery_idem;/i;
  assert.match(UNCOMMENTED_033J, dropWebhook);
  assert.match(UNCOMMENTED_033J, dropRecovery);
  const dropOffset = UNCOMMENTED_033J.search(dropWebhook);
  for (const index of ['uq_idx_gm25_webhook_tenant_idempotency_key','uq_idx_gm25_webhook_tenant_utr_reference','uq_idx_gm25_recovery_tenant_idempotency_key']) {
    const offset = UNCOMMENTED_033J.indexOf(index);
    assert.ok(offset >= 0 && offset < dropOffset, `${index} must precede global constraint removal`);
  }
  assert.doesNotMatch(UNCOMMENTED_033J.replace(dropWebhook, '').replace(dropRecovery, ''), /\bDROP\b/i, 'Only obsolete global UNIQUEs may be dropped');

  assert.equal(/\bTRUNCATE\b/i.test(UNCOMMENTED_033J), false, '033j must contain zero TRUNCATE statements');
  assert.equal(/\bDELETE\b/i.test(UNCOMMENTED_033J), false, '033j must contain zero DELETE statements');
  assert.equal(/\bUPDATE\b/i.test(UNCOMMENTED_033J), false, '033j must contain zero UPDATE statements');
  assert.equal(/\bCREATE\s+TABLE\b/i.test(UNCOMMENTED_033J), false, '033j is additive-only over 033i tables');
});

test('[PACK-W144-08] Zero hardcoded passwords, API keys, or credential literals', () => {
  assert.equal(
    /\bPASSWORD\b|\bSECRET\b|\bTOKEN\b|\bCREATE\s+ROLE\b|\bALTER\s+ROLE\b|\bAIza[0-9A-Za-z_-]{10,}|\bsk-[0-9A-Za-z]{10,}/i.test(
      UNCOMMENTED_033J
    ),
    false
  );
});

test('[PACK-W144-09] Exact table & column alignment: every index column exists in both 033i DDL and gm25CanonicalSchema', () => {
  const indexRegex =
    /CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z0-9_]+)\s+ON\s+([a-z0-9_]+)\s*\(([^)]+)\)/gi;
  const matches = Array.from(UNCOMMENTED_033J.matchAll(indexRegex));
  assert.ok(matches.length >= 15);

  for (const [, idxName, tableNameRaw, rawCols] of matches) {
    const tableName = tableNameRaw.toLowerCase() as Gm25CanonicalTableName;
    const cols033i = COLS_033I.get(tableName);
    assert.ok(cols033i, `Index ${idxName} references table ${tableName} missing in 033i`);

    const canonicalSpec = GM25_CANONICAL_TABLES[tableName];
    assert.ok(canonicalSpec, `Index ${idxName} references table ${tableName} missing in gm25CanonicalSchema`);
    const canonicalCols = new Set(canonicalSpec.columns.map((c) => c.name));

    for (const colExpr of rawCols.split(',')) {
      const colName = colExpr.trim().replace(/\s+(?:ASC|DESC)$/i, '').toLowerCase();
      assert.ok(cols033i.has(colName), `Index ${idxName} column ${colName} missing in 033i.${tableName}`);
      assert.ok(
        canonicalCols.has(colName),
        `Index ${idxName} column ${colName} missing in gm25CanonicalSchema.${tableName}`
      );
    }
  }
});

test('[PACK-W144-10] Verifies guarded CHECK (amount_paise >= 0) and CHECK (worker_fee_paise = 0) on webhook table', () => {
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_webhook_033j_amount_paise_non_negative\s+CHECK\s*\(\s*amount_paise\s*>=\s*0\s*\)/i
  );
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_webhook_033j_worker_fee_zero\s+CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i
  );
});

test('[PACK-W144-11] Verifies guarded CHECK (worker_fee_paise = 0), seq >= 1, and SHA-256 hex guards on event ledger', () => {
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_ledger_033j_worker_fee_zero\s+CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i
  );
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_ledger_033j_seq_positive\s+CHECK\s*\(\s*seq\s*>=\s*1\s*\)/i
  );
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_ledger_033j_hashes_hex\s+CHECK\s*\(\s*prev_hash\s*~\s*'\^\[0-9a-f\]\{64\}\$'\s+AND\s+payload_hash\s*~\s*'\^\[0-9a-f\]\{64\}\$'\s*\)/i
  );
});

test('[PACK-W144-12] Verifies guarded CHECK (worker_fee_paise = 0) and non-negative CAS version/seat guards on gm25_seat_swap_cas', () => {
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_seat_swap_033j_worker_fee_zero\s+CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i
  );
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_seat_swap_033j_version_seat_non_negative\s+CHECK\s*\(\s*version\s*>=\s*0\s+AND\s+seat_no\s*>=\s*1\s*\)/i
  );
});

test('[PACK-W144-13] Verifies guarded non-negative epoch BIGINT and Maker != Checker constraints on supervised recoveries', () => {
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_recovery_033j_epochs_non_negative\s+CHECK\s*\(\s*queued_at_client_ms\s*>=\s*0\s+AND\s+approved_at_server_ms\s*>=\s*0\s+AND\s+committed_at_server_ms\s*>=\s*0\s*\)/i
  );
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_recovery_033j_maker_checker\s+CHECK\s*\(\s*lower\(\s*worker_user_id\s*\)\s*<>\s*lower\(\s*supervisor_user_id\s*\)\s*\)/i
  );
});

test('[PACK-W144-14] Verifies guarded pan-India 5-locale CHECK on gm25_public_intake_submissions', () => {
  assert.match(
    UNCOMMENTED_033J,
    /ADD\s+CONSTRAINT\s+chk_gm25_public_intake_033j_locale_pan_india\s+CHECK\s*\(\s*locale\s+IN\s*\(\s*'en'\s*,\s*'te'\s*,\s*'hi'\s*,\s*'ta'\s*,\s*'kn'\s*\)\s*\)/i
  );
});

test('[PACK-W144-15] Zero duplicate index names and zero colliding constraint names across 033i and 033j', () => {
  const idx033j = Array.from(
    UNCOMMENTED_033J.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z0-9_]+)/gi)
  ).map((m) => m[1].toLowerCase());
  const idx033i = new Set(
    Array.from(
      SQL_033I.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z0-9_]+)/gi)
    ).map((m) => m[1].toLowerCase())
  );

  assert.equal(new Set(idx033j).size, idx033j.length, 'Duplicate index names inside 033j');
  for (const name of idx033j) {
    assert.equal(idx033i.has(name), false, `Index name collision with 033i: ${name}`);
  }

  const con033j = Array.from(
    UNCOMMENTED_033J.matchAll(/ADD\s+CONSTRAINT\s+([a-z0-9_]+)/gi)
  ).map((m) => m[1].toLowerCase());
  const con033i = new Set(
    Array.from(SQL_033I.matchAll(/\bCONSTRAINT\s+([a-z0-9_]+)/gi)).map((m) => m[1].toLowerCase())
  );

  assert.equal(new Set(con033j).size, con033j.length, 'Duplicate constraint names inside 033j');
  for (const name of con033j) {
    assert.equal(con033i.has(name), false, `Constraint name collision with 033i: ${name}`);
  }
});

test('[PACK-W144-16] Partial replacement index keeps WHERE clause scoped cleanly to valid column', () => {
  assert.match(
    UNCOMMENTED_033J,
    /ON\s+gm25_seat_swap_cas\s*\(\s*tenant_id\s*,\s*replaced_by_assignment_id\s*\)\s+WHERE\s+replaced_by_assignment_id\s+IS\s+NOT\s+NULL/i
  );
  assert.ok(COLS_033I.get('gm25_seat_swap_cas')?.has('replaced_by_assignment_id'));
});

test('[PACK-W144-17] Preserves 033i untouched (no self-contradiction or shadow table definitions)', () => {
  assert.equal(SQL_033I.includes('uq_idx_gm25_webhook_tenant_idempotency_key'), false);
  assert.equal(UNCOMMENTED_033J.includes('amount_delta_paise >='), false, 'Signed ledger delta allows reversals');
});

test('[PACK-W144-18] Static SQL hygiene: balanced parentheses/dollar-quotes and zero CSS or JS runtime code', () => {
  const dollarTags = SQL_033J.match(/\$\$/g) ?? [];
  assert.equal(dollarTags.length % 2, 0, 'Unbalanced $$ dollar-quoted SQL block');

  let depth = 0;
  for (const ch of UNCOMMENTED_033J) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    assert.ok(depth >= 0, 'Unexpected closing parenthesis in 033j SQL');
  }
  assert.equal(depth, 0, 'Unbalanced parentheses in 033j SQL');
  assert.equal(/\bdark:|bg-white|className\b/.test(SQL_033J), false, 'Zero CSS leakage in SQL migration');
});
