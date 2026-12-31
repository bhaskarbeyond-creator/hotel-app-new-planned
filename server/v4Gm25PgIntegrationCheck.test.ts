/**
 * AtithiOps V4 — PACK-W154: GM25 PostgreSQL 16 Integration Verification Suite (test layer)
 *
 * TWO INDEPENDENT LAYERS, ONE FILE
 *
 *   STATIC / CONTRACT LAYER (cases 01-22) — pool-less, offline, no `pg`, no network. These run
 *   and MUST pass in every environment, including CI jobs without a database. They cover SQL
 *   structure, double-apply (idempotency) prerequisites, zero DROP TABLE / destructive DDL,
 *   zero hardcoded secrets, strictly parameterized probes, the rollback-only harness contract
 *   and the exact allowlisted skip reason.
 *
 *   LIVE PG16 LAYER (cases L0-L6) — executes `runGm25Pg16IntegrationSuite()` against a live
 *   PostgreSQL 16 server: 033i_ + 033j_ double-apply replay, FORCE ROW LEVEL SECURITY
 *   cross-tenant isolation, `worker_fee_paise = 0` rejection, append-only ledger UPDATE / DELETE
 *   rejection, composite tenant-scoped UNIQUE enforcement, the PG16 target guard and the
 *   zero-residue proof. Every case carries `{ skip: LIVE_SKIP_REASON }`, whose ONLY possible
 *   non-false value is the exact allowlisted message `DATABASE_URL not set`.
 *
 * Run:
 *   node --import tsx --test server/v4Gm25PgIntegrationCheck.test.ts
 *   DATABASE_URL=... node --import tsx --test server/v4Gm25PgIntegrationCheck.test.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  attemptProbe,
  auditParameterizedStatements,
  auditTestLayerSkipContract,
  buildProbeRegistry,
  canonicalMigrationSnapshot,
  createPg16Connector,
  DATABASE_URL_SKIP_MESSAGE,
  EXPECTED_PG_MAJOR_VERSION,
  extractCreateTableShapes,
  extractRlsShapes,
  extractTenantUniqueKeys,
  findDestructiveDdl,
  findHardcodedSecrets,
  findInterpolatedSqlLiterals,
  formatSuiteReport,
  GM25_ACCEPTANCE_PROBES,
  GM25_ALL_TABLES,
  GM25_APPEND_ONLY_TABLE,
  GM25_APPEND_ONLY_TRIGGER_FUNCTION,
  GM25_CATALOG_PROBES,
  GM25_COMPOSITE_TENANT_UNIQUE_KEYS,
  GM25_LEAST_PRIVILEGE_ROLE,
  GM25_LIVE_CHECK_SPECS,
  GM25_MIGRATION_033I,
  GM25_MIGRATION_033J,
  GM25_PROBE_SENTINELS,
  GM25_REJECTION_PROBES,
  GM25_RLS_POLICY_NAME,
  GM25_RLS_SETTING,
  GM25_RLS_TABLES,
  GM25_WORKER_FEE_TABLES,
  harnessStructuredStatements,
  harnessTransactionStatements,
  isTenantScopedUnique,
  isTransactionControlStatement,
  migrationExecStatements,
  PACK_W154_ID,
  parseIndexDef,
  PG16_VERSION_NUM_CEILING,
  PG16_VERSION_NUM_FLOOR,
  PG_SQLSTATE,
  probeStatement,
  redactConnectionString,
  resolveGm25MigrationSources,
  runGm25Pg16IntegrationSuite,
  runStaticContractChecks,
  splitSqlStatements,
  stripSqlComments,
  type Gm25CheckResult,
  type Gm25SuiteReport,
} from './gm25/gm25PgIntegrationCheck';

const REPO_ROOT = process.cwd();
const HAS_DATABASE_URL = (process.env.DATABASE_URL ?? '').trim().length > 0;

/** The ONLY skip value any live case may use. */
const LIVE_SKIP_REASON = HAS_DATABASE_URL ? false : DATABASE_URL_SKIP_MESSAGE;

const MIGRATIONS = resolveGm25MigrationSources(REPO_ROOT);
const STATIC_CHECKS = runStaticContractChecks({ migrations: MIGRATIONS });
const SQL_033I = MIGRATIONS.find((m) => m.id === '033i')?.sql ?? '';
const SQL_033J = MIGRATIONS.find((m) => m.id === '033j')?.sql ?? '';
const COMBINED_SQL = `${SQL_033I}\n${SQL_033J}`;
const COMBINED_CODE = stripSqlComments(COMBINED_SQL);
const MODULE_SOURCE = readText(path.join(REPO_ROOT, 'server', 'gm25', 'gm25PgIntegrationCheck.ts'));
const TEST_SOURCE = readText(path.join(REPO_ROOT, 'server', 'v4Gm25PgIntegrationCheck.test.ts'));

function readText(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function failedStaticChecks(): Gm25CheckResult[] {
  return STATIC_CHECKS.filter((check) => check.outcome !== 'passed');
}

let liveReportPromise: Promise<Gm25SuiteReport> | undefined;

/** Run the live suite once per process; every live case asserts against the same receipt. */
function liveReport(): Promise<Gm25SuiteReport> {
  if (liveReportPromise === undefined) {
    liveReportPromise = runGm25Pg16IntegrationSuite({
      migrations: MIGRATIONS,
      staticChecks: STATIC_CHECKS,
    });
  }
  return liveReportPromise;
}

async function assertLiveCheckPassed(id: string): Promise<Gm25CheckResult> {
  const report = await liveReport();
  const check = report.liveChecks.find((entry) => entry.id === id);
  assert.ok(check, `live check ${id} missing from the report`);
  assert.equal(check.layer, 'live');
  assert.equal(check.outcome, 'passed', `live check ${id} -> ${check.outcome}: ${check.detail}`);
  return check;
}

/* ══════════════════════════════════════════════════════════════════════════════════════
 * STATIC / CONTRACT LAYER — always runs, never needs a pool
 * ═════════════════════════════════════════════════════════════════════════════════════ */

test('[PACK-W154-01] module exposes the frozen contract constants the live layer depends on', () => {
  assert.equal(PACK_W154_ID, 'PACK-W154');
  assert.equal(EXPECTED_PG_MAJOR_VERSION, 16);
  assert.equal(PG16_VERSION_NUM_FLOOR, 160000);
  assert.equal(PG16_VERSION_NUM_CEILING, 170000);
  assert.equal(PG_SQLSTATE.CHECK_VIOLATION, '23514');
  assert.equal(PG_SQLSTATE.UNIQUE_VIOLATION, '23505');
  assert.equal(PG_SQLSTATE.INSUFFICIENT_PRIVILEGE, '42501');
  assert.deepEqual([...GM25_ALL_TABLES].sort(), [
    'gm25_event_ledger_chain',
    'gm25_public_intake_submissions',
    'gm25_seat_swap_cas',
    'gm25_supervised_offline_recoveries',
    'gm25_webhook_idempotency',
  ]);
  assert.deepEqual([...GM25_RLS_TABLES], [
    'gm25_webhook_idempotency',
    'gm25_event_ledger_chain',
    'gm25_supervised_offline_recoveries',
    'gm25_seat_swap_cas',
  ]);
  assert.deepEqual([...GM25_WORKER_FEE_TABLES], [
    'gm25_webhook_idempotency',
    'gm25_event_ledger_chain',
    'gm25_seat_swap_cas',
  ]);
  assert.equal(GM25_APPEND_ONLY_TABLE, 'gm25_event_ledger_chain');
  assert.equal(GM25_RLS_POLICY_NAME, 'tenant_isolation');
  assert.equal(GM25_RLS_SETTING, 'app.tenant_id');
  assert.equal(GM25_APPEND_ONLY_TRIGGER_FUNCTION, 'gm25_deny_ledger_mutation');
  assert.equal(GM25_LEAST_PRIVILEGE_ROLE, 'app_runtime');
  assert.deepEqual(
    GM25_LIVE_CHECK_SPECS.map((spec) => spec.id),
    ['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6']
  );
});

test('[PACK-W154-02] 033i_ + 033j_ SQL resolves and the embedded canonical snapshot is sha256-pinned', () => {
  assert.equal(MIGRATIONS.length, 2);
  for (const source of MIGRATIONS) {
    assert.match(source.sha256, /^[0-9a-f]{64}$/, `${source.fileName}: sha256 shape`);
    assert.ok(source.bytes > 4000, `${source.fileName}: substantive DDL expected`);
    assert.ok(source.statements >= 15, `${source.fileName}: ${source.statements} statements parsed`);
    assert.ok(
      source.origin === 'repository_file' || source.origin === 'canonical_snapshot',
      `${source.fileName}: unknown origin ${source.origin}`
    );
    if (source.origin === 'canonical_snapshot') {
      assert.equal(
        source.sha256,
        source.id === '033i' ? GM25_MIGRATION_033I.pinnedSnapshotSha256 : GM25_MIGRATION_033J.pinnedSnapshotSha256,
        `${source.fileName}: snapshot must satisfy its pinned digest`
      );
    }
  }
  assert.ok(
    canonicalMigrationSnapshot('033i').includes('FORCE ROW LEVEL SECURITY'),
    '033i snapshot must carry the FORCE RLS section'
  );
  assert.ok(
    canonicalMigrationSnapshot('033j').includes('uq_idx_gm25_event_ledger_chain_tenant_booking_seq'),
    '033j snapshot must carry the composite tenant-scoped UNIQUE indexes'
  );
  assert.ok(canonicalMigrationSnapshot('033j').length > 5000);
});

test('[PACK-W154-03] static/contract layer always runs and passes with DATABASE_URL absent', () => {
  assert.equal(STATIC_CHECKS.length, 14, 'expected 14 pool-less contract checks');
  assert.deepEqual(
    failedStaticChecks().map((check) => `${check.id}: ${check.detail}`),
    [],
    'every static contract check must pass without a database'
  );
  for (const check of STATIC_CHECKS) {
    assert.equal(check.layer, 'static');
    assert.match(check.id, /^S\d{1,2}$/);
    assert.ok(check.title.length > 20, `${check.id}: descriptive title required`);
    assert.ok(check.detail.length > 5, `${check.id}: evidence detail required`);
  }
});

test('[PACK-W154-04] zero DROP TABLE / destructive DDL reachable from 033i_ + 033j_', () => {
  assert.deepEqual(findDestructiveDdl(SQL_033I), [], '033i must contain no destructive DDL');
  assert.deepEqual(findDestructiveDdl(SQL_033J), [], '033j must contain no destructive DDL');
  // The scanner must be real: it has to catch every forbidden family when actually present.
  const poisoned = [
    'DROP TABLE gm25_event_ledger_chain;',
    'DROP SCHEMA public;',
    'TRUNCATE TABLE gm25_seat_swap_cas;',
    'DELETE FROM gm25_webhook_idempotency;',
    'GRANT ALL ON gm25_seat_swap_cas TO app_runtime;',
    'ALTER TABLE gm25_seat_swap_cas DROP COLUMN version;',
  ].join('\n');
  assert.ok(findDestructiveDdl(poisoned).length >= 6, 'destructive-DDL scanner must flag poisoned DDL');
  assert.deepEqual(
    findDestructiveDdl('DROP TRIGGER IF EXISTS trg ON gm25_event_ledger_chain; CREATE TRIGGER trg BEFORE UPDATE OR DELETE ON t ...'),
    [],
    'idempotency DROP TRIGGER IF EXISTS guards must not be flagged'
  );
  // Comment-only mentions must never trip the scanner (033i prose says "zero DROP TABLE").
  assert.deepEqual(findDestructiveDdl('-- Zero DROP TABLE, zero destructive DDL\nSELECT 1;'), []);
});

test('[PACK-W154-05] double-apply prerequisite: all CREATE TABLE / INDEX / FUNCTION are idempotency-guarded', () => {
  const tables = COMBINED_CODE.match(/\bCREATE\s+TABLE\b/gi) ?? [];
  const safeTables = COMBINED_CODE.match(/\bCREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\b/gi) ?? [];
  assert.equal(tables.length, 5, 'expected exactly the 5 gm25 tables');
  assert.equal(tables.length, safeTables.length, 'every CREATE TABLE must use IF NOT EXISTS');

  const indexes = COMBINED_CODE.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi) ?? [];
  const safeIndexes = COMBINED_CODE.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\b/gi) ?? [];
  assert.ok(indexes.length >= 15, `expected >=15 additive indexes, got ${indexes.length}`);
  assert.equal(indexes.length, safeIndexes.length, 'every CREATE INDEX must use IF NOT EXISTS');

  const functions = COMBINED_CODE.match(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/gi) ?? [];
  const replaceFunctions = COMBINED_CODE.match(/\bCREATE\s+OR\s+REPLACE\s+FUNCTION\b/gi) ?? [];
  assert.equal(functions.length, replaceFunctions.length, 'functions must be CREATE OR REPLACE');
  // Re-apply guards: every CREATE TRIGGER must be preceded by a DROP TRIGGER IF EXISTS.
  const triggers = COMBINED_CODE.match(/\bCREATE\s+TRIGGER\b/gi) ?? [];
  const guardDrops = COMBINED_CODE.match(/\bDROP\s+TRIGGER\s+IF\s+EXISTS\b/gi) ?? [];
  assert.ok(triggers.length >= 2, 'append-only triggers expected');
  assert.ok(guardDrops.length >= triggers.length, 'every CREATE TRIGGER needs an IF EXISTS guard');
  const policyCreates = COMBINED_CODE.match(/\bCREATE\s+POLICY\b/gi) ?? [];
  const policyDrops = COMBINED_CODE.match(/\bDROP\s+POLICY\s+IF\s+EXISTS\b/gi) ?? [];
  assert.equal(policyCreates.length, GM25_RLS_TABLES.length, 'one tenant_isolation policy per tenant table');
  assert.equal(policyDrops.length, policyCreates.length, 'every CREATE POLICY needs an IF EXISTS guard');
});

test('[PACK-W154-06] every 033j_ ALTER TABLE ADD CONSTRAINT is guarded by a pg_constraint check', () => {
  const code033j = stripSqlComments(SQL_033J);
  const guardRe =
    /IF\s+NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_constraint\s+WHERE\s+conname\s*=\s*'([a-z0-9_]+)'\s+AND\s+conrelid\s*=\s*'([a-z0-9_]+)'::regclass\s*\)\s*THEN\s+ALTER\s+TABLE\s+([a-z0-9_]+)\s+ADD\s+CONSTRAINT\s+([a-z0-9_]+)/gi;
  const guards = Array.from(code033j.matchAll(guardRe));
  assert.equal(guards.length, (code033j.match(/\bADD\s+CONSTRAINT\b/gi) ?? []).length, 'unguarded ADD CONSTRAINT present');
  assert.ok(guards.length >= 10, `expected >=10 guarded CHECK constraints, got ${guards.length}`);
  const seen = new Set<string>();
  for (const guard of guards) {
    const [, guardConname, guardTable, alterTable, addConname] = guard;
    assert.equal(guardConname, addConname, 'guard conname must equal the added constraint name');
    assert.equal(guardTable, alterTable, 'guard regclass must equal the ALTER TABLE target');
    assert.ok((GM25_ALL_TABLES as readonly string[]).includes(alterTable ?? ''), `unknown table ${alterTable}`);
    seen.add(guardConname ?? '');
  }
  assert.equal(seen.size, guards.length, 'duplicate constraint names would break re-apply');
});

test('[PACK-W154-07] dollar-quote-aware splitter keeps DO / function bodies atomic and is deterministic', () => {
  const statements033i = splitSqlStatements(SQL_033I);
  const statements033j = splitSqlStatements(SQL_033J);
  assert.ok(statements033i.length >= 30, `033i statements: ${statements033i.length}`);
  assert.ok(statements033j.length >= 15, `033j statements: ${statements033j.length}`);

  for (const statements of [statements033i, statements033j]) {
    for (const stmt of statements) {
      const tags = stmt.match(/\$\$|\$[A-Za-z_][A-Za-z0-9_]*\$/g) ?? [];
      assert.equal(tags.length % 2, 0, `unbalanced dollar quotes: ${stmt.slice(0, 70)}`);
    }
    const resplit = splitSqlStatements(`${statements.join(';\n')};`);
    assert.equal(resplit.length, statements.length, 're-splitting must be deterministic');
  }

  const doBlocksJ = statements033j.filter((stmt) => /^\s*DO\s+\$/i.test(stripSqlComments(stmt).trim()));
  assert.equal(doBlocksJ.length, 1, '033j guarded-CHECK DO block must survive as one statement');
  assert.ok((doBlocksJ[0] ?? '').includes('chk_gm25_seat_swap_033j_version_seat_non_negative'), '033j DO body must be intact');
  const doBlocksI = statements033i.filter((stmt) => /^\s*DO\s+\$/i.test(stripSqlComments(stmt).trim()));
  assert.equal(doBlocksI.length, 1, '033i grant DO block must survive as one statement');
  assert.ok((doBlocksI[0] ?? '').includes('GRANT SELECT, INSERT'), '033i DO body must be intact');

  const fnStatement = statements033i.find((stmt) => /CREATE\s+OR\s+REPLACE\s+FUNCTION/i.test(stmt)) ?? '';
  assert.match(fnStatement, /RAISE\s+EXCEPTION/, 'trigger function body must be intact');
  assert.equal((fnStatement.match(/\$\$/g) ?? []).length, 2, 'function body dollar quotes must stay paired');
  assert.match(fnStatement, /SET\s+search_path\s*=\s*pg_catalog,\s*pg_temp/);

  assert.equal(isTransactionControlStatement('-- note\nBEGIN'), true);
  assert.equal(isTransactionControlStatement('COMMIT;'), true);
  assert.equal(isTransactionControlStatement('-- hdr\nCOMMIT;\n'), true);
  assert.equal(isTransactionControlStatement('ROLLBACK TO SAVEPOINT sp1'), true);
  assert.equal(isTransactionControlStatement('SAVEPOINT sp1'), true);
  assert.equal(isTransactionControlStatement('CREATE TABLE IF NOT EXISTS t (id int)'), false);
  assert.equal(isTransactionControlStatement('ALTER TABLE t FORCE ROW LEVEL SECURITY'), false);
  for (const source of MIGRATIONS) {
    const exec = migrationExecStatements(source.sql);
    assert.equal(exec.some(isTransactionControlStatement), false, `${source.fileName} leaked transaction control`);
    assert.equal(exec.length, source.statements - 2, `${source.fileName}: BEGIN + COMMIT must be stripped`);
  }
});

test('[PACK-W154-08] ENABLE + FORCE ROW LEVEL SECURITY structure on all 4 tenant-owned tables', () => {
  const shapes = extractRlsShapes(COMBINED_SQL);
  for (const table of GM25_RLS_TABLES) {
    const shape = shapes.get(table);
    assert.ok(shape, `${table}: RLS statements missing`);
    assert.equal(shape.enabled, true, `${table}: ENABLE ROW LEVEL SECURITY missing`);
    assert.equal(shape.forced, true, `${table}: FORCE ROW LEVEL SECURITY missing (owner bypass possible)`);
    assert.equal(shape.policyName, GM25_RLS_POLICY_NAME, `${table}: unexpected policy name`);
    assert.equal(shape.policyUsesTenantSetting, true, `${table}: policy must bind app.tenant_id`);
    assert.equal(shape.policyHasWithCheck, true, `${table}: policy needs a WITH CHECK write fence`);
    assert.equal(shape.bypassPolicyPresent, false, `${table}: permissive bypass policy forbidden`);
  }
  assert.equal(shapes.has('gm25_public_intake_submissions'), false, 'pre-tenant public table must not be tenant-scoped');
  assert.match(
    COMBINED_CODE,
    /current_setting\('app\.tenant_id',\s*true\)[\s\S]{0,24}?::uuid/i,
    'policies must cast the tenant setting to uuid'
  );
  assert.match(COMBINED_CODE, /NULLIF\(btrim\(current_setting\('app\.tenant_id',\s*true\)\),\s*''\)/i);
});

test('[PACK-W154-09] worker_fee_paise = 0 pinned on every table exposing it, BIGINT-only money types', () => {
  const shapes = extractCreateTableShapes(SQL_033I);
  assert.equal(shapes.size, 5, 'all 5 gm25 tables must be parseable');
  const forbiddenTypes = new Set(['NUMERIC', 'DECIMAL', 'FLOAT', 'REAL', 'DOUBLE', 'MONEY', 'FLOAT8', 'FLOAT4']);
  let feeColumns = 0;
  for (const [table, shape] of shapes) {
    for (const column of shape.columns) {
      const sqlType = shape.columnTypes[column] ?? '';
      assert.equal(forbiddenTypes.has(sqlType), false, `${table}.${column} uses ${sqlType} instead of an exact type`);
      if (column !== 'worker_fee_paise') {
        continue;
      }
      feeColumns += 1;
      assert.equal(sqlType, 'BIGINT', `${table}.worker_fee_paise must be BIGINT`);
      const block = new RegExp(
        `CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${table}\\s*\\(([\\s\\S]*?)\\)\\s*;`,
        'i'
      ).exec(SQL_033I);
      const line = (block?.[1] ?? '')
        .split(/\r?\n/)
        .find((entry) => /^\s*worker_fee_paise\b/i.test(entry));
      assert.ok(line, `${table}: worker_fee_paise declaration missing`);
      assert.match(line, /DEFAULT\s+0/i, `${table}: worker_fee_paise must default to 0`);
      assert.match(line, /CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i, `${table}: zero-fee CHECK missing`);
    }
  }
  assert.equal(feeColumns, GM25_WORKER_FEE_TABLES.length, 'fee-bearing table registry must match the DDL');

  const guardedNames = Array.from(
    stripSqlComments(SQL_033J).matchAll(/conname\s*=\s*'(chk_gm25_[a-z0-9_]*worker_fee_zero)'/gi)
  ).map((match) => match[1] ?? '');
  assert.ok(guardedNames.length >= 3, `expected >=3 guarded zero-fee CHECKs, got ${guardedNames.length}`);
  assert.equal(new Set(guardedNames).size, guardedNames.length, 'duplicate guard names would break re-apply');
});

test('[PACK-W154-10] append-only ledger guard fully specified (UPDATE / DELETE row + TRUNCATE statement)', () => {
  assert.match(
    COMBINED_CODE,
    new RegExp(`CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+${GM25_APPEND_ONLY_TRIGGER_FUNCTION}`, 'i')
  );
  assert.match(
    COMBINED_CODE,
    new RegExp(
      `CREATE\\s+TRIGGER\\s+[a-z0-9_]+\\s+BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+${GM25_APPEND_ONLY_TABLE}\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+${GM25_APPEND_ONLY_TRIGGER_FUNCTION}\\s*\\(\\s*\\)`,
      'i'
    ),
    'row-level BEFORE UPDATE OR DELETE guard missing'
  );
  assert.match(
    COMBINED_CODE,
    new RegExp(
      `CREATE\\s+TRIGGER\\s+[a-z0-9_]+\\s+BEFORE\\s+TRUNCATE\\s+ON\\s+${GM25_APPEND_ONLY_TABLE}\\s+FOR\\s+EACH\\s+STATEMENT`,
      'i'
    ),
    'statement-level BEFORE TRUNCATE guard missing'
  );
  assert.match(COMBINED_CODE, /RAISE\s+EXCEPTION\s+'[^']*append-only[^']*'/i, 'guard must raise an append-only error');
  assert.match(COMBINED_CODE, /ERRCODE\s*=\s*'23514'/i, 'guard must raise SQLSTATE 23514');
  assert.match(
    COMBINED_CODE,
    /REVOKE\s+UPDATE,\s+DELETE,\s+TRUNCATE\s+ON[\s\S]{0,400}?gm25_event_ledger_chain[\s\S]{0,240}?FROM\s+app_runtime/i,
    'least-privilege REVOKE block missing'
  );
});

test('[PACK-W154-11] composite tenant-scoped UNIQUE declarations present for all 5 logical keys', () => {
  const keys = extractTenantUniqueKeys(COMBINED_SQL);
  for (const spec of GM25_COMPOSITE_TENANT_UNIQUE_KEYS) {
    const covered = keys.filter((key) => isTenantScopedUnique(key, spec.table, spec.columns));
    assert.ok(covered.length >= 1, `${spec.table}: no tenant-scoped UNIQUE on ${spec.logicalKey}`);
    const additive = keys.find((key) => key.name === spec.index033j);
    assert.ok(additive, `033j additive index ${spec.index033j} missing`);
    assert.equal(additive.source, 'index', `${spec.index033j} must be a CREATE UNIQUE INDEX`);
    assert.equal(additive.table, spec.table);
    assert.deepEqual([...additive.columns], [...spec.columns]);
    assert.equal(additive.columns[0], 'tenant_id', `${spec.index033j} must be tenant-scoped first`);
  }
  assert.equal(
    (stripSqlComments(SQL_033J).match(/\bCREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\b/gi) ?? []).length,
    GM25_COMPOSITE_TENANT_UNIQUE_KEYS.length,
    '033j must declare exactly the 5 additive tenant-scoped UNIQUE indexes'
  );
  const parsed = parseIndexDef(
    'CREATE UNIQUE INDEX uq_idx_gm25_webhook_tenant_utr_reference ON public.gm25_webhook_idempotency USING btree (tenant_id, utr_reference)'
  );
  assert.equal(parsed.unique, true);
  assert.deepEqual([...parsed.columns], ['tenant_id', 'utr_reference']);
  const nonUnique = parseIndexDef('CREATE INDEX idx_x ON public.gm25_seat_swap_cas USING btree (tenant_id, booking_id)');
  assert.equal(nonUnique.unique, false);
});

test('[PACK-W154-12] zero hardcoded passwords / secrets / credentialed URLs across the pack', () => {
  assert.deepEqual(findHardcodedSecrets(SQL_033I), [], '033i must be secret-free');
  assert.deepEqual(findHardcodedSecrets(SQL_033J), [], '033j must be secret-free');
  assert.ok(MODULE_SOURCE.length > 1000, 'harness module must be present for the secret scan');
  assert.deepEqual(findHardcodedSecrets(MODULE_SOURCE), [], 'harness module must be secret-free');
  assert.deepEqual(findHardcodedSecrets(TEST_SOURCE), [], 'test layer must be secret-free');
  // Credentials come only from the environment; the harness never embeds or logs a DSN.
  assert.equal(MODULE_SOURCE.includes('postgres://'), false, 'no embedded DSN literal in the harness');
  assert.equal(MODULE_SOURCE.includes('postgresql://'), false, 'no embedded DSN literal in the harness');
  assert.match(MODULE_SOURCE, /process\.env\.DATABASE_URL/, 'harness must read the DSN from the environment');
  assert.equal(/password\s*[:=]\s*['"]/.test(MODULE_SOURCE), false);
});

test('[PACK-W154-13] probe layer is strictly parameterized ($1..$N) with zero value interpolation', () => {
  const registry = buildProbeRegistry();
  assert.equal(registry.length, GM25_CATALOG_PROBES.length + GM25_ACCEPTANCE_PROBES.length + GM25_REJECTION_PROBES.length);
  assert.ok(registry.length >= 40, `probe registry too small: ${registry.length}`);
  const violations = auditParameterizedStatements(registry).flatMap((audit) =>
    audit.violations.map((violation) => `${audit.label}: ${violation}`)
  );
  assert.deepEqual(violations, [], 'every probe statement must be strictly parameterized');
  const labels = registry.map((stmt) => stmt.label);
  assert.equal(new Set(labels).size, labels.length, 'duplicate probe labels would make the audit ambiguous');
  for (const stmt of registry) {
    const highest = Math.max(0, ...Array.from(stmt.text.matchAll(/\$(\d+)/g)).map((m) => Number(m[1])));
    assert.equal(highest, stmt.values.length, `${stmt.label}: placeholder arity mismatch`);
  }
  // Attack probes must declare exactly how the server is expected to refuse them.
  for (const stmt of GM25_REJECTION_PROBES) {
    assert.ok(
      stmt.expectFailure === true || stmt.expectZeroRows === true,
      `${stmt.label}: must be declared as a rejection / zero-row probe`
    );
    assert.ok((stmt.expectedSqlStates ?? []).length > 0, `${stmt.label}: no expected SQLSTATE declared`);
    for (const state of stmt.expectedSqlStates ?? []) {
      assert.match(state, /^\d{5}$/, `${stmt.label}: malformed SQLSTATE ${state}`);
    }
  }
  assert.ok(GM25_REJECTION_PROBES.length >= 12, 'attack coverage must be substantive');
});

test('[PACK-W154-14] harness never builds SQL from runtime values (no template SQL, no concatenation)', () => {
  assert.ok(MODULE_SOURCE.length > 1000);
  assert.deepEqual(findInterpolatedSqlLiterals(MODULE_SOURCE), [], 'no interpolated SQL allowed in the harness');
  assert.equal(/\.query\s*\(\s*`/.test(MODULE_SOURCE), false, 'query() must never receive a template literal');
  assert.equal(
    /process\.env\.DATABASE_URL[^)\n]{0,40}console\.(log|info|error)/.test(MODULE_SOURCE),
    false,
    'connection material must never be logged'
  );
});

test('[PACK-W154-15] harness is transaction-isolated, rollback-only and pool-less', () => {
  const transactionControls = harnessTransactionStatements();
  assert.ok(transactionControls.includes('ROLLBACK'), 'a terminal ROLLBACK must exist');
  assert.ok(transactionControls.includes('BEGIN'), 'an explicit BEGIN must exist');
  assert.equal(
    transactionControls.some((stmt) => /^(COMMIT|END|RELEASE)/i.test(stmt)),
    false,
    'the harness must never commit or release savepoints'
  );
  assert.equal(
    transactionControls.filter((stmt) => /^ROLLBACK$/i.test(stmt)).length,
    1,
    'exactly one terminal ROLLBACK'
  );
  for (const stmt of transactionControls.filter((stmt) => /SAVEPOINT/i.test(stmt))) {
    assert.match(stmt, /sp_w154_[a-z0-9_]+/, `savepoint outside the sp_w154_ namespace: ${stmt}`);
  }
  for (const stmt of harnessStructuredStatements()) {
    assert.deepEqual(findDestructiveDdl(stmt), [], `structured statement is destructive: ${stmt.slice(0, 60)}`);
  }
  // The only mutating statements in the whole harness are declared rejection probes.
  const mutating = buildProbeRegistry().filter((stmt) => /^\s*(?:UPDATE|DELETE|TRUNCATE)\b/i.test(stmt.text));
  assert.ok(mutating.length > 0, 'append-only rejection probes must exist');
  for (const stmt of mutating) {
    assert.ok(
      GM25_REJECTION_PROBES.some((probe) => probe.label === stmt.label),
      `${stmt.label}: mutating probe is not declared as a rejection probe`
    );
    assert.match(stmt.text, /gm25_/i);
  }
  // Pool-less connector: a dedicated client, never a pool.
  assert.equal(/new\s+Pool\s*\(|createPgPool\s*\(/.test(MODULE_SOURCE), false, 'connector must be pool-less');
  assert.match(MODULE_SOURCE, /new\s+Client\s*\(/, 'connector must use a dedicated pg Client');
});

test('[PACK-W154-16] live cases skip ONLY with the exact allowlisted reason', () => {
  assert.equal(DATABASE_URL_SKIP_MESSAGE, 'DATABASE_URL not set');
  assert.ok(TEST_SOURCE.length > 1000, 'test layer must be present for the skip audit');
  assert.deepEqual(auditTestLayerSkipContract(TEST_SOURCE), [], 'test layer skip contract violated');
  const liveCaseTitles: string[] = TEST_SOURCE.match(/\[PACK-W154-L\d\]/g) ?? [];
  assert.equal(liveCaseTitles.length, GM25_LIVE_CHECK_SPECS.length, 'one test case per live check');
  const skipOptions: string[] = TEST_SOURCE.match(/\{\s*skip:\s*LIVE_SKIP_REASON\s*\}/g) ?? [];
  assert.ok(
    skipOptions.length >= GM25_LIVE_CHECK_SPECS.length,
    `only ${skipOptions.length} allowlisted skip option(s) for ${GM25_LIVE_CHECK_SPECS.length} live cases`
  );
  for (const spec of GM25_LIVE_CHECK_SPECS) {
    assert.ok(
      liveCaseTitles.includes(`[PACK-W154-${spec.id}]`),
      `live case ${spec.id} has no test declaration`
    );
  }
});

test('[PACK-W154-17] suite degrades to skipped live checks (never failed) when DATABASE_URL is absent', async () => {
  const report = await runGm25Pg16IntegrationSuite({ connectionString: '', staticChecks: STATIC_CHECKS });
  assert.equal(report.packId, PACK_W154_ID);
  assert.equal(report.liveMode, false);
  assert.equal(report.skipReason, DATABASE_URL_SKIP_MESSAGE);
  assert.equal(report.runtime, null);
  assert.equal(report.liveChecks.length, GM25_LIVE_CHECK_SPECS.length);
  for (const check of report.liveChecks) {
    assert.equal(check.outcome, 'skipped', `${check.id} must skip, not fail`);
    assert.equal(check.detail, DATABASE_URL_SKIP_MESSAGE);
    assert.equal(check.layer, 'live');
  }
  assert.equal(report.staticChecks.length, 14);
  assert.equal(report.summary.failed, 0);
  assert.equal(report.summary.passed, report.staticChecks.length);
  assert.equal(report.summary.skipped, GM25_LIVE_CHECK_SPECS.length);
  assert.equal(report.summary.total, report.staticChecks.length + GM25_LIVE_CHECK_SPECS.length);
  assert.equal(report.summary.ok, true);
  assert.match(report.receiptSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(report.migrationSources.map((m) => m.id), ['033i', '033j']);
  for (const source of report.migrationSources) {
    assert.match(source.sha256, /^[0-9a-f]{64}$/);
    assert.ok(source.statements > 10);
  }
  const rendered = formatSuiteReport(report);
  assert.ok(rendered.includes(PACK_W154_ID));
  assert.equal(rendered.includes('postgres'), false, 'report must never render a DSN');
});

test('[PACK-W154-18] receipts are deterministic (canonical JSON) and free of connection material', async () => {
  const first = await runGm25Pg16IntegrationSuite({ connectionString: '', staticChecks: STATIC_CHECKS });
  const second = await runGm25Pg16IntegrationSuite({ connectionString: '', staticChecks: STATIC_CHECKS });
  assert.equal(first.receiptSha256, second.receiptSha256, 'identical results must yield identical receipts');
  const serialized = JSON.stringify(first);
  assert.equal(serialized.includes('postgres://'), false, 'no DSN may reach a receipt');
  assert.equal(serialized.includes('atithi_admin'), false, 'no role/user name may reach a receipt');
  assert.equal(serialized.includes('sslmode'), false, 'no connection options may reach a receipt');
  assert.equal(serialized.includes('SyntheticPw'), false);
  assert.equal(first.summary.ok, true);
});

test('[PACK-W154-19] connector fails closed on absent / non-Postgres URLs and redacts credentials', async () => {
  await assert.rejects(
    () => createPg16Connector(''),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal((err as Error).message, DATABASE_URL_SKIP_MESSAGE);
      return true;
    },
    'an absent DSN must raise the allowlisted reason'
  );
  await assert.rejects(
    () => createPg16Connector('mysql://localhost:3306/atithi'),
    (err: unknown) => {
      assert.equal((err as Error).message, 'GM25_PG16_URL_SCHEME_REJECTED');
      return true;
    },
    'non-Postgres DSNs must be rejected'
  );
  // Built from fragments so this file stays clean under its own secret scanner.
  const syntheticDsn = ['postgres', '://atithi_admin', ':SyntheticPw123456', '@db.internal:5432/atithi'].join('');
  const redacted = redactConnectionString(syntheticDsn);
  assert.equal(redacted.includes('SyntheticPw123456'), false, 'credentials must be redacted');
  assert.equal(redacted.includes('atithi_admin:'), false);
  assert.match(redacted, /\/\/\*\*\*:\*\*\*@/);
  assert.equal(redactConnectionString(''), '');
  assert.equal(redactConnectionString('postgres://host:5432/db?sslmode=require').includes('sslmode'), true);
  // Endpoint material (topology) must also be masked, while unrelated timings stay readable.
  assert.equal(redactConnectionString('connect ECONNREFUSED 10.0.3.7:5432').includes('10.0.3.7'), false);
  assert.equal(redactConnectionString('getaddrinfo ENOTFOUND db.internal:5432').includes('db.internal'), false);
  assert.equal(redactConnectionString('query took 25ms at 09:30:00'), 'query took 25ms at 09:30:00');
});

test('[PACK-W154-20] probe execution converts server rejections into data instead of throwing', async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  const fakeExecutor = {
    async query<R extends Record<string, unknown>>(text: string, values: readonly unknown[] = []) {
      calls.push({ text, values });
      if (text.includes('1 / 0')) {
        const err = new Error('division by zero') as Error & { code: string };
        err.code = '22012';
        throw err;
      }
      return { rows: [{ ok: 1 }] as unknown as readonly R[], rowCount: 1 };
    },
  };
  const rejected = await attemptProbe(fakeExecutor, { label: 'probe_unit', text: 'SELECT 1 / 0 AS boom', values: [] });
  assert.equal(rejected.rejected, true);
  assert.equal(rejected.sqlState, '22012');
  assert.equal(rejected.rowCount, 0);
  assert.match(rejected.message, /division by zero/);
  const accepted = await attemptProbe(fakeExecutor, { label: 'probe_unit_ok', text: 'SELECT 1 AS ok', values: [] });
  assert.equal(accepted.rejected, false);
  assert.equal(accepted.rowCount, 1);
  assert.equal(calls.length, 2);
});

test('[PACK-W154-21] comment stripping is quote-safe so scanners never read prose as DDL', () => {
  const sample = [
    '-- Zero DROP TABLE, zero destructive DDL',
    "CREATE TABLE t (a text CHECK (a ~ '^[0-9a-f]{64}$')); -- trailing note with TRUNCATE",
    '/* block comment mentioning DELETE FROM t */',
    "SELECT 'keep ; this -- literal' AS kept;",
  ].join('\n');
  const stripped = stripSqlComments(sample);
  assert.equal(stripped.includes('Zero DROP TABLE'), false);
  assert.equal(stripped.includes('trailing note'), false);
  assert.equal(stripped.includes('block comment'), false);
  assert.ok(stripped.includes("'keep ; this -- literal'"), 'quoted text must survive comment stripping');
  assert.ok(stripped.includes("'^[0-9a-f]{64}$'"), 'regex literals must survive');
  assert.equal(findDestructiveDdl(sample).length, 0, 'comment-only mentions must not be flagged');
  assert.equal(splitSqlStatements(sample).length, 2, 'semicolons inside literals must not split statements');
});

test('[PACK-W154-22] probe identities never leak into SQL text, and every probe label resolves', () => {
  for (const stmt of buildProbeRegistry()) {
    for (const sentinel of GM25_PROBE_SENTINELS) {
      assert.equal(stmt.text.includes(sentinel), false, `${stmt.label}: sentinel leaked into SQL text`);
    }
    assert.equal(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(stmt.text),
      false,
      `${stmt.label}: UUID literal embedded in SQL text`
    );
    assert.doesNotThrow(() => probeStatement(stmt.label));
  }
  assert.throws(() => probeStatement('no_such_probe'), /GM25_PROBE_LABEL_UNKNOWN/);
  assert.equal(COMBINED_SQL.includes(GM25_PROBE_SENTINELS[0]), false, 'migrations must not know probe identities');
});

/* ══════════════════════════════════════════════════════════════════════════════════════
 * LIVE POSTGRESQL 16 LAYER — skipped with the exact allowlisted reason without a DSN
 * ═════════════════════════════════════════════════════════════════════════════════════ */

test(
  '[PACK-W154-L0] live target really is PostgreSQL 16.x (server_version_num target guard)',
  { skip: LIVE_SKIP_REASON },
  async () => {
    const check = await assertLiveCheckPassed('L0');
    assert.match(String(check.evidence?.serverVersion ?? ''), /^(?:PostgreSQL )?16\./);
    const versionNum = Number(check.evidence?.serverVersionNum ?? 0);
    assert.ok(versionNum >= PG16_VERSION_NUM_FLOOR && versionNum < PG16_VERSION_NUM_CEILING);
  }
);

test(
  '[PACK-W154-L1] live 033i_ + 033j_ double-apply replay succeeds with 0 errors',
  { skip: LIVE_SKIP_REASON },
  async () => {
    const check = await assertLiveCheckPassed('L1');
    assert.equal(Number(check.evidence?.firstPassErrors), 0);
    assert.equal(Number(check.evidence?.replayErrors), 0);
    assert.ok(Number(check.evidence?.replayStatements) >= 45, 'both migrations must replay fully');
    assert.equal(check.evidence?.replayStatements, check.evidence?.firstPassStatements);
  }
);

test(
  '[PACK-W154-L2] live FORCE ROW LEVEL SECURITY blocks Tenant A from reading / updating Tenant B',
  { skip: LIVE_SKIP_REASON },
  async () => {
    const check = await assertLiveCheckPassed('L2');
    assert.equal(Number(check.evidence?.visibleRowsAsTenantA), 1);
    assert.equal(Number(check.evidence?.visibleRowsAsTenantB), 1);
    assert.equal(Number(check.evidence?.foreignTenantRowsVisibleToA), 0);
    assert.equal(Number(check.evidence?.tenantBSeatVersionAfterAttacks), 0);
    assert.equal(Number(check.evidence?.rlsCatalogTables), GM25_RLS_TABLES.length);
    assert.equal(Number(check.evidence?.policyCount), GM25_RLS_TABLES.length);
  }
);

test(
  '[PACK-W154-L3] live worker_fee_paise = 0 CHECK rejects every non-zero fee insert',
  { skip: LIVE_SKIP_REASON },
  async () => {
    const check = await assertLiveCheckPassed('L3');
    assert.equal(check.evidence?.zeroFeeAccepted, true);
    assert.ok(String(check.evidence?.feeRejections ?? '').includes('reject_worker_fee_positive_webhook=23514'));
    assert.ok(Number(check.evidence?.zeroFeeConstraintTables) >= GM25_WORKER_FEE_TABLES.length);
  }
);

test(
  '[PACK-W154-L4] live append-only ledger trigger rejects UPDATE and DELETE on gm25_event_ledger_chain',
  { skip: LIVE_SKIP_REASON },
  async () => {
    const check = await assertLiveCheckPassed('L4');
    assert.equal(check.evidence?.reject_ledger_updateState, PG_SQLSTATE.CHECK_VIOLATION);
    assert.equal(check.evidence?.reject_ledger_deleteState, PG_SQLSTATE.CHECK_VIOLATION);
    assert.equal(Number(check.evidence?.rowsAfterAttacks), 1);
    assert.equal(check.evidence?.truncateTriggerPresent, true);
  }
);

test(
  '[PACK-W154-L5] live composite tenant-scoped UNIQUE constraints are enforced and tenant-scoped',
  { skip: LIVE_SKIP_REASON },
  async () => {
    const check = await assertLiveCheckPassed('L5');
    for (const spec of GM25_COMPOSITE_TENANT_UNIQUE_KEYS) {
      assert.ok(
        String(check.evidence?.tenantScopedUniqueIndexes ?? '').includes(spec.index033j),
        `${spec.index033j} not verified live`
      );
    }
    assert.equal(check.evidence?.reject_duplicate_tenant_booking_seqState, PG_SQLSTATE.UNIQUE_VIOLATION);
    assert.equal(check.evidence?.reject_duplicate_webhook_utrState, PG_SQLSTATE.UNIQUE_VIOLATION);
    assert.equal(check.evidence?.ledgerCrossTenantSeqReuse, 'accepted');
  }
);

test(
  '[PACK-W154-L6] live rollback-only harness leaves zero residue after the run',
  { skip: LIVE_SKIP_REASON },
  async () => {
    const check = await assertLiveCheckPassed('L6');
    assert.equal(Number(check.evidence?.survivingProbeRows), 0);
    const report = await liveReport();
    assert.equal(report.liveMode, true);
    assert.equal(report.skipReason, null);
    assert.equal(report.summary.failed, 0, `failed live checks: ${report.liveChecks.filter((c) => c.outcome === 'failed').map((c) => c.id).join(',')}`);
    assert.match(report.receiptSha256, /^[0-9a-f]{64}$/);
    assert.equal(
      report.liveChecks.map((c) => c.id).join(','),
      GM25_LIVE_CHECK_SPECS.map((s) => s.id).join(',')
    );
  }
);
