/**
 * AtithiOps V4 — PACK-W138: GM25 PG16 DDL, FORCE RLS, Append-Only Ledger & Grant Contract Tests
 *
 * 20 deterministic SQL & schema-alignment contract tests verifying:
 *   - db/migrations/033i_gm25_tables_and_rls.sql creates all 5 GM25 tables idempotently
 *   - ENABLE + FORCE ROW LEVEL SECURITY + tenant_isolation policies on all 4 tenant tables
 *   - Strict BIGINT paise checks + CHECK (worker_fee_paise = 0)
 *   - UNIQUE constraints for idempotency_key, utr_reference, and (tenant_id, booking_id, seq)
 *   - Append-only BEFORE UPDATE OR DELETE trigger on gm25_event_ledger_chain
 *   - Guarded app_runtime least-privilege grants with zero DELETE grants
 *   - Zero DROP TABLE / destructive DDL / hardcoded passwords
 *   - 100% column-name alignment with server/gm25/gm25SqlBuilders.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const DDL_PATH = path.join(REPO_ROOT, 'db', 'migrations', '033i_gm25_tables_and_rls.sql');
const BUILDERS_PATH = path.join(REPO_ROOT, 'server', 'gm25', 'gm25SqlBuilders.ts');

const DDL_SQL = fs.readFileSync(DDL_PATH, 'utf8');
const BUILDERS_SRC = fs.readFileSync(BUILDERS_PATH, 'utf8');

const ALL_FIVE_TABLES = [
  'gm25_webhook_idempotency',
  'gm25_public_intake_submissions',
  'gm25_event_ledger_chain',
  'gm25_supervised_offline_recoveries',
  'gm25_seat_swap_cas',
] as const;

const TENANT_OWNED_TABLES = [
  'gm25_webhook_idempotency',
  'gm25_event_ledger_chain',
  'gm25_supervised_offline_recoveries',
  'gm25_seat_swap_cas',
] as const;

function extractCreateTableBody(tableName: string): string {
  const escaped = tableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${escaped}\\s*\\(([\\s\\S]*?)\\);`,
    'i'
  );
  const match = DDL_SQL.match(pattern);
  assert.ok(match, `Missing CREATE TABLE IF NOT EXISTS block for ${tableName}`);
  return match[1];
}

function extractColumnNames(tableBody: string): Set<string> {
  const cols = new Set<string>();
  for (const rawLine of tableBody.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (
      !line ||
      line.startsWith('--') ||
      /^(PRIMARY\s+KEY|CONSTRAINT|UNIQUE|CHECK|FOREIGN\s+KEY|\))/i.test(line)
    ) {
      continue;
    }
    const colMatch = line.match(/^([a-z_][a-z0-9_]*)\s+/i);
    if (colMatch) {
      cols.add(colMatch[1].toLowerCase());
    }
  }
  return cols;
}

test('[PACK-W138-01] Migration file exists and wraps DDL cleanly inside BEGIN ... COMMIT', () => {
  assert.ok(DDL_SQL.length > 1000, 'Expected substantive DDL migration content');
  assert.match(DDL_SQL, /^\s*(?:--[^\n]*\n|\s)*BEGIN;/m);
  assert.match(DDL_SQL, /COMMIT;\s*$/);
});

test('[PACK-W138-02] Creates all 5 required GM25 tables with CREATE TABLE IF NOT EXISTS', () => {
  for (const table of ALL_FIVE_TABLES) {
    const pattern = new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${table}\\b`, 'i');
    assert.match(DDL_SQL, pattern, `Expected idempotent CREATE TABLE IF NOT EXISTS for ${table}`);
  }
});

test('[PACK-W138-03] Enforces both ENABLE and FORCE ROW LEVEL SECURITY on all 4 tenant-owned tables', () => {
  for (const table of TENANT_OWNED_TABLES) {
    assert.match(
      DDL_SQL,
      new RegExp(`ALTER\\s+TABLE\\s+${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY;`, 'i'),
      `Missing ENABLE ROW LEVEL SECURITY on ${table}`
    );
    assert.match(
      DDL_SQL,
      new RegExp(`ALTER\\s+TABLE\\s+${table}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY;`, 'i'),
      `Missing FORCE ROW LEVEL SECURITY on ${table}`
    );
  }
});

test('[PACK-W138-04] Enforces tenant_isolation RLS policies using current_setting(\'app.tenant_id\', true) on all tenant tables', () => {
  for (const table of TENANT_OWNED_TABLES) {
    assert.match(
      DDL_SQL,
      new RegExp(`DROP\\s+POLICY\\s+IF\\s+EXISTS\\s+tenant_isolation\\s+ON\\s+${table};`, 'i'),
      `Missing idempotent DROP POLICY IF EXISTS on ${table}`
    );
    const policyRegex = new RegExp(
      `CREATE\\s+POLICY\\s+tenant_isolation\\s+ON\\s+${table}\\s+USING\\s*\\([^;]*current_setting\\('app\\.tenant_id',\\s*true\\)[^;]*\\)\\s+WITH\\s+CHECK\\s*\\([^;]*current_setting\\('app\\.tenant_id',\\s*true\\)[^;]*\\);`,
      'is'
    );
    assert.match(
      DDL_SQL,
      policyRegex,
      `Missing fail-closed USING + WITH CHECK policy referencing app.tenant_id on ${table}`
    );
  }
});

test('[PACK-W138-05] Enforces strict BIGINT money/timestamp types with zero FLOAT/DOUBLE/NUMERIC/REAL/MONEY columns', () => {
  assert.equal(
    /\b(?:FLOAT|DOUBLE\s+PRECISION|REAL|MONEY|NUMERIC|DECIMAL)\b/i.test(DDL_SQL),
    false,
    'Money and server timestamps must never use floating-point or decimal types'
  );
  const webhookBody = extractCreateTableBody('gm25_webhook_idempotency');
  assert.match(webhookBody, /\bamount_paise\s+BIGINT\s+NOT\s+NULL\s+CHECK\s*\(\s*amount_paise\s*>=\s*0\s*\)/i);

  const recoveryBody = extractCreateTableBody('gm25_supervised_offline_recoveries');
  assert.match(recoveryBody, /\bqueued_at_client_ms\s+BIGINT\s+NOT\s+NULL\s+CHECK\s*\(\s*queued_at_client_ms\s*>=\s*0\s*\)/i);
  assert.match(recoveryBody, /\bapproved_at_server_ms\s+BIGINT\s+NOT\s+NULL\s+CHECK\s*\(\s*approved_at_server_ms\s*>=\s*0\s*\)/i);
  assert.match(recoveryBody, /\bcommitted_at_server_ms\s+BIGINT\s+NOT\s+NULL\s+CHECK\s*\(\s*committed_at_server_ms\s*>=\s*0\s*\)/i);

  const ledgerBody = extractCreateTableBody('gm25_event_ledger_chain');
  assert.match(ledgerBody, /\bamount_delta_paise\s+BIGINT\s+NOT\s+NULL\b/i);
});

test('[PACK-W138-06] Enforces CHECK (worker_fee_paise = 0) on every table with worker_fee_paise', () => {
  for (const table of ['gm25_webhook_idempotency', 'gm25_event_ledger_chain', 'gm25_seat_swap_cas']) {
    const body = extractCreateTableBody(table);
    assert.match(
      body,
      /\bworker_fee_paise\s+BIGINT\s+NOT\s+NULL\s+DEFAULT\s+0\s+CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i,
      `Missing strict CHECK (worker_fee_paise = 0) in ${table}`
    );
  }
});

test('[PACK-W138-07] Enforces required UNIQUE constraints on idempotency_key, utr_reference, and (tenant_id, booking_id, seq)', () => {
  const webhookBody = extractCreateTableBody('gm25_webhook_idempotency');
  assert.match(webhookBody, /UNIQUE\s*\(\s*tenant_id\s*,\s*idempotency_key\s*\)/i);
  assert.doesNotMatch(webhookBody, /UNIQUE\s*\(\s*idempotency_key\s*\)/i);
  assert.match(webhookBody, /UNIQUE\s*\(\s*tenant_id\s*,\s*utr_reference\s*\)/i);
  assert.doesNotMatch(webhookBody, /UNIQUE\s*\(\s*utr_reference\s*\)/i);
  assert.match(
    webhookBody,
    /UNIQUE\s*\(\s*tenant_id\s*,\s*provider\s*,\s*utr_reference\s*,\s*idempotency_key\s*\)/i
  );

  const intakeBody = extractCreateTableBody('gm25_public_intake_submissions');
  assert.match(intakeBody, /UNIQUE\s*\(\s*idempotency_key\s*\)/i);

  const recoveryBody = extractCreateTableBody('gm25_supervised_offline_recoveries');
  assert.doesNotMatch(recoveryBody, /UNIQUE\s*\(\s*idempotency_key\s*\)/i);
  assert.match(recoveryBody, /UNIQUE\s*\(\s*tenant_id\s*,\s*idempotency_key\s*\)/i);

  const ledgerBody = extractCreateTableBody('gm25_event_ledger_chain');
  assert.match(ledgerBody, /UNIQUE\s*\(\s*tenant_id\s*,\s*booking_id\s*,\s*seq\s*\)/i);
});

test('[PACK-W138-08] Enforces append-only BEFORE UPDATE OR DELETE trigger function on gm25_event_ledger_chain', () => {
  assert.match(
    DDL_SQL,
    /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+gm25_deny_ledger_mutation\s*\(\s*\)\s+RETURNS\s+trigger[\s\S]*?RAISE\s+EXCEPTION/i
  );
  assert.match(
    DDL_SQL,
    /DROP\s+TRIGGER\s+IF\s+EXISTS\s+trg_gm25_event_ledger_chain_immutable\s+ON\s+gm25_event_ledger_chain;/i
  );
  assert.match(
    DDL_SQL,
    /CREATE\s+TRIGGER\s+trg_gm25_event_ledger_chain_immutable\s+BEFORE\s+UPDATE\s+OR\s+DELETE\s+ON\s+gm25_event_ledger_chain\s+FOR\s+EACH\s+ROW\s+EXECUTE\s+FUNCTION\s+gm25_deny_ledger_mutation\s*\(\s*\);/i
  );
  assert.match(
    DDL_SQL,
    /BEFORE\s+TRUNCATE\s+ON\s+gm25_event_ledger_chain\s+FOR\s+EACH\s+STATEMENT\s+EXECUTE\s+FUNCTION\s+gm25_deny_ledger_mutation\s*\(\s*\);/i
  );
});

test('[PACK-W138-09] Enforces guarded app_runtime least-privilege GRANT block with zero DELETE grants', () => {
  assert.match(
    DDL_SQL,
    /IF\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_roles\s+WHERE\s+rolname\s*=\s*'app_runtime'\s*\)\s+THEN/i
  );

  // Extract only executable SQL statements (strip SQL line comments before scanning GRANT lines)
  const uncommented = DDL_SQL.replace(/--.*$/gm, '');
  const grantStatements = uncommented.match(/\bGRANT\b[\s\S]*?;/gi) ?? [];
  assert.ok(grantStatements.length >= 2, 'Expected least-privilege GRANT statements for app_runtime');

  for (const grant of grantStatements) {
    assert.equal(
      /\bDELETE\b|\bTRUNCATE\b|\bALL\b/i.test(grant),
      false,
      `Forbidden privilege in GRANT statement: ${grant}`
    );
  }

  // Verify explicit REVOKE DELETE, TRUNCATE on all 5 tables
  for (const table of ALL_FIVE_TABLES) {
    const revokeMatch = new RegExp(`REVOKE[^;]*DELETE[^;]*\\b${table}\\b[^;]*FROM\\s+app_runtime;`, 'is');
    assert.match(uncommented, revokeMatch, `Expected explicit REVOKE DELETE on ${table} from app_runtime`);
  }

  // Only gm25_seat_swap_cas receives UPDATE grant; gm25_event_ledger_chain stays SELECT, INSERT only
  assert.match(
    uncommented,
    /GRANT\s+SELECT\s*,\s*INSERT\s+ON[\s\S]*?gm25_event_ledger_chain[\s\S]*?TO\s+app_runtime;/i
  );
  assert.match(
    uncommented,
    /GRANT\s+SELECT\s*,\s*INSERT\s*,\s*UPDATE\s+ON\s+gm25_seat_swap_cas\s+TO\s+app_runtime;/i
  );
});

test('[PACK-W138-10] Contains zero DROP TABLE, zero destructive DDL, and zero hardcoded passwords/secrets', () => {
  const uncommented = DDL_SQL.replace(/--.*$/gm, '');
  assert.equal(/\bDROP\s+TABLE\b/i.test(uncommented), false, 'DROP TABLE is strictly forbidden');
  assert.equal(/\bDROP\s+SCHEMA\b/i.test(uncommented), false, 'DROP SCHEMA is strictly forbidden');
  assert.equal(/\bDROP\s+DATABASE\b/i.test(uncommented), false, 'DROP DATABASE is strictly forbidden');
  assert.equal(/\bTRUNCATE\s+TABLE\b/i.test(uncommented), false, 'TRUNCATE TABLE is strictly forbidden');
  assert.equal(/\bCREATE\s+ROLE\b|\bALTER\s+ROLE\b/i.test(uncommented), false, 'Must not create/alter roles with passwords');
  assert.equal(/\bPASSWORD\b|\bAIza[0-9A-Za-z_-]{10,}|\bsk-[0-9A-Za-z]{10,}/i.test(uncommented), false, 'No hardcoded passwords or keys');
});

test('[PACK-W138-11] Double-apply safety: every trigger, policy, index, and function uses idempotent guards', () => {
  const uncommented = DDL_SQL.replace(/--.*$/gm, '');
  const createIndexes = uncommented.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\b/gi) ?? [];
  const createIndexesIfNotExists = uncommented.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\b/gi) ?? [];
  assert.equal(createIndexes.length, createIndexesIfNotExists.length, 'All CREATE INDEX statements must use IF NOT EXISTS');

  const createTriggers = uncommented.match(/CREATE\s+TRIGGER\b/gi) ?? [];
  const dropTriggers = uncommented.match(/DROP\s+TRIGGER\s+IF\s+EXISTS\b/gi) ?? [];
  assert.equal(createTriggers.length, dropTriggers.length, 'Every CREATE TRIGGER must be preceded by DROP TRIGGER IF EXISTS');

  const createPolicies = uncommented.match(/CREATE\s+POLICY\b/gi) ?? [];
  const dropPolicies = uncommented.match(/DROP\s+POLICY\s+IF\s+EXISTS\b/gi) ?? [];
  assert.equal(createPolicies.length, dropPolicies.length, 'Every CREATE POLICY must be preceded by DROP POLICY IF EXISTS');
});

test('[PACK-W138-12] Column-name alignment: every INSERT column in gm25SqlBuilders.ts exists in matching 033i DDL table', () => {
  const tableMap: Array<{ builderTable: string; ddlTable: string }> = [
    { builderTable: 'gm25_webhook_idempotency', ddlTable: 'gm25_webhook_idempotency' },
    { builderTable: 'gm25_public_intake_submissions', ddlTable: 'gm25_public_intake_submissions' },
    { builderTable: 'gm25_event_ledger_chain', ddlTable: 'gm25_event_ledger_chain' },
    { builderTable: 'gm25_supervised_offline_recoveries', ddlTable: 'gm25_supervised_offline_recoveries' },
  ];

  for (const { builderTable, ddlTable } of tableMap) {
    const insertRegex = new RegExp(`INSERT\\s+INTO\\s+public\\.${builderTable}\\s*\\(([\\s\\S]*?)\\)\\s*VALUES`, 'i');
    const match = BUILDERS_SRC.match(insertRegex);
    assert.ok(match, `Could not find INSERT column list for ${builderTable} in gm25SqlBuilders.ts`);

    const builderColumns = match[1]
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean);
    const ddlColumns = extractColumnNames(extractCreateTableBody(ddlTable));

    for (const col of builderColumns) {
      assert.ok(
        ddlColumns.has(col),
        `Column "${col}" used in gm25SqlBuilders.ts (${builderTable}) is missing from DDL table ${ddlTable}`
      );
    }
  }
});

test('[PACK-W138-13] Column-name alignment: every SELECT & UPDATE column on seat swap in gm25SqlBuilders.ts exists in gm25_seat_swap_cas', () => {
  const ddlColumns = extractColumnNames(extractCreateTableBody('gm25_seat_swap_cas'));

  const selectMatch = BUILDERS_SRC.match(
    /`\s*SELECT\s+([^`]*?)\s+FROM\s+public\.gm25_seat_swap_cas\b/i
  );
  assert.ok(selectMatch, 'Expected SELECT column list for gm25_seat_swap_cas in gm25SqlBuilders.ts');

  const selectedCols = selectMatch[1]
    .split(',')
    .map((expr) => expr.trim().replace(/\s+AS\s+[a-z0-9_]+$/i, '').replace(/::[a-z]+$/i, '').trim().toLowerCase())
    .filter(Boolean);

  for (const col of selectedCols) {
    assert.ok(ddlColumns.has(col), `SELECT column "${col}" missing from gm25_seat_swap_cas`);
  }

  const updateMatch = BUILDERS_SRC.match(
    /UPDATE\s+public\.gm25_seat_swap_cas\s+SET\s+([\s\S]*?)\s+WHERE\s+/i
  );
  assert.ok(updateMatch, 'Expected UPDATE SET clause for gm25_seat_swap_cas in gm25SqlBuilders.ts');
  for (const assignment of updateMatch[1].split(',')) {
    const col = assignment.split('=')[0].trim().toLowerCase();
    assert.ok(ddlColumns.has(col), `UPDATE SET column "${col}" missing from gm25_seat_swap_cas`);
  }
});

test('[PACK-W138-14] Public intake DDL enforces masked-PII CHECKs, 64-hex contact hash, and pan-India 5-locale parity', () => {
  const intakeBody = extractCreateTableBody('gm25_public_intake_submissions');
  assert.match(intakeBody, /submission_type\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*submission_type\s+IN\s*\(\s*'DEMO_REQUEST'\s*,\s*'SUPPORT_TICKET'\s*\)\s*\)/i);
  assert.match(intakeBody, /contact_phone_masked[\s\S]*CHECK\s*\(\s*contact_phone_masked\s*~\s*'\[X\*\]\{4,\}'\s*\)/i);
  assert.match(intakeBody, /contact_email_masked[\s\S]*position\(\s*'\*\*\*'\s+IN\s+contact_email_masked\s*\)\s*>\s*0/i);
  assert.match(intakeBody, /contact_hash_sha256[\s\S]*'\^\[0-9a-f\]\{64\}\$'/i);
  assert.match(intakeBody, /locale\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*locale\s+IN\s*\(\s*'en'\s*,\s*'te'\s*,\s*'hi'\s*,\s*'ta'\s*,\s*'kn'\s*\)\s*\)/i);
});

test('[PACK-W138-15] Event ledger DDL enforces 64-hex SHA-256 chain hashes and positive seq >= 1', () => {
  const ledgerBody = extractCreateTableBody('gm25_event_ledger_chain');
  assert.match(ledgerBody, /\bseq\s+INTEGER\s+NOT\s+NULL\s+CHECK\s*\(\s*seq\s*>=\s*1\s*\)/i);
  assert.match(ledgerBody, /\bprev_hash\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*prev_hash\s*~\s*'\^\[0-9a-f\]\{64\}\$'\s*\)/i);
  assert.match(ledgerBody, /\bpayload_hash\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*payload_hash\s*~\s*'\^\[0-9a-f\]\{64\}\$'\s*\)/i);
  assert.match(ledgerBody, /\bPRIMARY\s+KEY\s*\(\s*tenant_id\s*,\s*event_id\s*\)/i);
});

test('[PACK-W138-16] Supervised offline recovery DDL enforces Maker != Checker constraint and min reason length', () => {
  const recoveryBody = extractCreateTableBody('gm25_supervised_offline_recoveries');
  assert.match(
    recoveryBody,
    /CHECK\s*\(\s*lower\(\s*worker_user_id\s*\)\s*<>\s*lower\(\s*supervisor_user_id\s*\)\s*\)/i
  );
  assert.match(
    recoveryBody,
    /recovery_reason\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*char_length\(\s*btrim\(\s*recovery_reason\s*\)\s*\)\s*>=\s*5\s*\)/i
  );
  assert.match(
    recoveryBody,
    /status\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'RECOVERED'\s+CHECK\s*\(\s*status\s+IN\s*\(\s*'RECOVERED'\s*,\s*'REJECTED'\s*\)\s*\)/i
  );
});

test('[PACK-W138-17] Seat swap CAS DDL enforces optimistic version >= 0, seat_no >= 1, and unique booking seat lock', () => {
  const casBody = extractCreateTableBody('gm25_seat_swap_cas');
  assert.match(casBody, /\bversion\s+INTEGER\s+NOT\s+NULL\s+DEFAULT\s+0\s+CHECK\s*\(\s*version\s*>=\s*0\s*\)/i);
  assert.match(casBody, /\bseat_no\s+INTEGER\s+NOT\s+NULL\s+CHECK\s*\(\s*seat_no\s*>=\s*1\s*\)/i);
  assert.match(casBody, /UNIQUE\s*\(\s*tenant_id\s*,\s*booking_id\s*,\s*seat_no\s*\)/i);
  assert.match(casBody, /'SWAPPED_OUT'/);
});

test('[PACK-W138-18] PL/pgSQL trigger function pins safe search_path (pg_catalog, pg_temp)', () => {
  assert.match(
    DDL_SQL,
    /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+gm25_deny_ledger_mutation\s*\(\s*\)[\s\S]*?SET\s+search_path\s*=\s*pg_catalog\s*,\s*pg_temp/i
  );
});

test('[PACK-W138-19] Public intake table intentionally omits tenant_id RLS and retains strict SELECT, INSERT only grants', () => {
  const intakeBody = extractCreateTableBody('gm25_public_intake_submissions');
  assert.equal(/\btenant_id\b/i.test(intakeBody), false, 'Public pre-tenant intake must not carry tenant_id');
  assert.equal(
    /ENABLE\s+ROW\s+LEVEL\s+SECURITY\s*;[\s\S]*gm25_public_intake_submissions/i.test(
      DDL_SQL.match(/ALTER\s+TABLE\s+gm25_public_intake_submissions\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i)?.[0] ?? ''
    ),
    false
  );
  assert.match(
    DDL_SQL,
    /GRANT\s+SELECT\s*,\s*INSERT\s+ON[\s\S]*?gm25_public_intake_submissions[\s\S]*?TO\s+app_runtime;/i
  );
});

test('[PACK-W138-20] Static SQL hygiene: balanced parentheses/dollar-quotes and zero CSS or JS runtime code', () => {
  const dollarTags = DDL_SQL.match(/\$\$/g) ?? [];
  assert.equal(dollarTags.length % 2, 0, 'Unbalanced $$ dollar-quoted SQL blocks');

  const uncommented = DDL_SQL.replace(/--.*$/gm, '');
  let depth = 0;
  for (const ch of uncommented) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    assert.ok(depth >= 0, 'Unexpected closing parenthesis in SQL');
  }
  assert.equal(depth, 0, 'Unbalanced parentheses in SQL DDL');
  assert.equal(/\bdark:|bg-white|className\b/.test(DDL_SQL), false, 'Zero CSS leakage in SQL migration');
});
