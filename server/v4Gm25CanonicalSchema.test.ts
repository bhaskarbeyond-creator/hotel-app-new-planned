/**
 * AtithiOps V4 — PACK-W142: GM25 Canonical Schema Registry Contract Tests
 *
 * 20 deterministic unit & cross-artifact reconciliation tests verifying:
 *   - Complete 5-table registry covering all GM25 modules with zero duplicate tables/columns
 *   - Composite tenant-scoped UNIQUE constraints (zero bare global UNIQUE on tenant-owned keys)
 *   - ENABLE + FORCE ROW LEVEL SECURITY (`app.tenant_id`) on every tenant-owned table
 *   - CHECK (worker_fee_paise = 0) and strict BIGINT/INTEGER money/timestamp types (zero floats)
 *   - Append-only BEFORE UPDATE OR DELETE trigger requirement on gm25_event_ledger_chain
 *   - Deterministic alias resolution across 033i DDL, gm25SqlBuilders.ts, and pgRepositories
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  GM25_CANONICAL_RLS_EXPRESSION,
  GM25_CANONICAL_TABLES,
  GM25_CANONICAL_TABLE_LIST,
  GM25_FORBIDDEN_MONEY_SQL_TYPES,
  Gm25CanonicalSchemaError,
  listAliasesBySource,
  resolveCanonicalTable,
  resolveCanonicalTableForSource,
  resolveCanonicalTableName,
  validateCanonicalSchemaRegistry,
} from './gm25/gm25CanonicalSchema';

const REPO_ROOT = process.cwd();
const REGISTRY_PATH = path.join(REPO_ROOT, 'server', 'gm25', 'gm25CanonicalSchema.ts');
const DDL_033I_PATH = path.join(REPO_ROOT, 'db', 'migrations', '033i_gm25_tables_and_rls.sql');
const SQL_BUILDERS_PATH = path.join(REPO_ROOT, 'server', 'gm25', 'gm25SqlBuilders.ts');
const PG_INTERFACES_PATH = path.join(REPO_ROOT, 'server', 'gm25', 'gm25PgStoreInterfaces.ts');

test('[PACK-W142-01] validateCanonicalSchemaRegistry passes cleanly across all 5 GM25 canonical tables', () => {
  const summary = validateCanonicalSchemaRegistry();
  assert.equal(summary.valid, true);
  assert.equal(summary.tableCount, 5);
  assert.ok(summary.totalColumns >= 60);
});

test('[PACK-W142-02] Covers all 5 required GM25 domains with zero duplicate table names', () => {
  const domains = new Set(GM25_CANONICAL_TABLE_LIST.map((t) => t.moduleDomain));
  assert.deepEqual(domains, new Set([
    'WEBHOOK_IDEMPOTENCY_SETTLEMENTS',
    'PUBLIC_INTAKE_SUBMISSIONS',
    'HASH_CHAINED_EVENT_LEDGER',
    'SUPERVISED_OFFLINE_RECOVERIES',
    'MID_EVENT_SEAT_SWAP_CAS',
  ]));
  const names = GM25_CANONICAL_TABLE_LIST.map((t) => t.canonicalName);
  assert.equal(new Set(names).size, 5);
});

test('[PACK-W142-03] Zero duplicate column names and every primary-key column is declared NOT NULL', () => {
  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    const colNames = spec.columns.map((c) => c.name);
    assert.equal(
      new Set(colNames).size,
      colNames.length,
      `Duplicate column found on ${spec.canonicalName}`
    );
    assert.ok(spec.primaryKey.length >= 1, `${spec.canonicalName} must define a primary key`);
    for (const pkCol of spec.primaryKey) {
      const col = spec.columns.find((c) => c.name === pkCol);
      assert.ok(col, `Primary key column ${pkCol} missing on ${spec.canonicalName}`);
      assert.equal(col.nullable, false, `Primary key column ${pkCol} on ${spec.canonicalName} must be NOT NULL`);
    }
  }
});

test('[PACK-W142-04] Zero bare global UNIQUE constraints on tenant-owned tables (composite tenant_id prefix enforced)', () => {
  const tenantTables = GM25_CANONICAL_TABLE_LIST.filter((t) => t.isTenantOwned);
  assert.equal(tenantTables.length, 4);

  for (const spec of tenantTables) {
    assert.ok(spec.uniqueConstraints.length >= 1, `${spec.canonicalName} must have composite unique constraints`);
    for (const uq of spec.uniqueConstraints) {
      assert.equal(uq.tenantScoped, true, `${spec.canonicalName}.${uq.name} must be tenantScoped`);
      assert.equal(
        uq.columns[0],
        'tenant_id',
        `${spec.canonicalName}.${uq.name} must lead with tenant_id (never bare global UNIQUE)`
      );
      assert.ok(
        uq.columns.length >= 2,
        `${spec.canonicalName}.${uq.name} must be composite (tenant_id + key columns)`
      );
    }
  }
});

test('[PACK-W142-05] Verifies required composite tenant-scoped UNIQUE tuples: idempotency_key, utr_reference, booking_id+seq', () => {
  const webhookUniqueTuples = GM25_CANONICAL_TABLES.gm25_webhook_idempotency.uniqueConstraints.map((u) =>
    u.columns.join(',')
  );
  assert.ok(webhookUniqueTuples.includes('tenant_id,idempotency_key'));
  assert.ok(webhookUniqueTuples.includes('tenant_id,utr_reference'));
  assert.ok(webhookUniqueTuples.includes('tenant_id,provider,utr_reference,idempotency_key'));

  const ledgerUniqueTuples = GM25_CANONICAL_TABLES.gm25_event_ledger_chain.uniqueConstraints.map((u) =>
    u.columns.join(',')
  );
  assert.ok(ledgerUniqueTuples.includes('tenant_id,booking_id,seq'));

  const recoveryUniqueTuples = GM25_CANONICAL_TABLES.gm25_supervised_offline_recoveries.uniqueConstraints.map(
    (u) => u.columns.join(',')
  );
  assert.ok(recoveryUniqueTuples.includes('tenant_id,idempotency_key'));
});

test('[PACK-W142-06] Enforces ENABLE + FORCE ROW LEVEL SECURITY and app.tenant_id policy on every tenant-owned table', () => {
  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    if (spec.isTenantOwned) {
      assert.equal(spec.enableRls, true, `${spec.canonicalName} must enable RLS`);
      assert.equal(spec.forceRls, true, `${spec.canonicalName} must FORCE RLS`);
      assert.equal(spec.rlsPolicyName, 'tenant_isolation');
      assert.equal(spec.rlsPolicyExpression, GM25_CANONICAL_RLS_EXPRESSION);
      assert.match(spec.rlsPolicyExpression ?? '', /current_setting\('app\.tenant_id',\s*true\)/);
    } else {
      assert.equal(spec.canonicalName, 'gm25_public_intake_submissions');
      assert.equal(spec.enableRls, false);
      assert.equal(spec.forceRls, false);
    }
  }
});

test('[PACK-W142-07] Enforces CHECK (worker_fee_paise = 0) on every table carrying worker_fee_paise', () => {
  const expectedWorkerFeeTables = new Set([
    'gm25_webhook_idempotency',
    'gm25_event_ledger_chain',
    'gm25_seat_swap_cas',
  ]);
  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    const col = spec.columns.find((c) => c.name === 'worker_fee_paise');
    if (expectedWorkerFeeTables.has(spec.canonicalName)) {
      assert.ok(col, `Expected worker_fee_paise on ${spec.canonicalName}`);
      assert.equal(col.sqlType, 'BIGINT');
      assert.equal(col.defaultSql, '0');
      assert.match(col.checkSql ?? '', /worker_fee_paise\s*=\s*0/);
      assert.ok(
        spec.checkConstraints.some(
          (chk) => chk.category === 'ZERO_WORKER_FEE' && /worker_fee_paise\s*=\s*0/.test(chk.expressionSql)
        )
      );
    } else {
      assert.equal(col, undefined, `Unexpected worker_fee_paise column on ${spec.canonicalName}`);
    }
  }
});

test('[PACK-W142-08] Strict BIGINT/INTEGER money & numeric types: zero FLOAT, DOUBLE, REAL, NUMERIC, DECIMAL, or MONEY columns', () => {
  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    for (const col of spec.columns) {
      assert.equal(
        GM25_FORBIDDEN_MONEY_SQL_TYPES.has(String(col.sqlType).toUpperCase()),
        false,
        `Forbidden float/numeric column type ${col.sqlType} on ${spec.canonicalName}.${col.name}`
      );
      if (col.isMoneyPaise || col.name.endsWith('_paise') || col.name.endsWith('_ms')) {
        assert.equal(
          col.sqlType,
          'BIGINT',
          `${spec.canonicalName}.${col.name} must strictly use BIGINT`
        );
      }
    }
  }
});

test('[PACK-W142-09] Enforces append-only BEFORE UPDATE OR DELETE (+ TRUNCATE) trigger exclusively on gm25_event_ledger_chain', () => {
  const ledger = GM25_CANONICAL_TABLES.gm25_event_ledger_chain;
  assert.equal(ledger.appendOnlyTrigger.required, true);
  assert.equal(ledger.appendOnlyTrigger.timing, 'BEFORE');
  assert.equal(ledger.appendOnlyTrigger.functionName, 'gm25_deny_ledger_mutation');
  assert.deepEqual(ledger.appendOnlyTrigger.events, ['UPDATE', 'DELETE', 'TRUNCATE']);

  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    if (spec.canonicalName !== 'gm25_event_ledger_chain') {
      assert.equal(spec.appendOnlyTrigger.required, false);
    }
  }
});

test('[PACK-W142-10] Enforces least-privilege appRuntimeGrants with zero DELETE or TRUNCATE privileges', () => {
  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    const grants = new Set<string>(spec.appRuntimeGrants);
    assert.ok(grants.has('SELECT'));
    assert.ok(grants.has('INSERT'));
    assert.equal(grants.has('DELETE'), false);
    assert.equal(grants.has('TRUNCATE'), false);
    if (spec.canonicalName === 'gm25_seat_swap_cas') {
      assert.equal(grants.has('UPDATE'), true, 'CAS table requires UPDATE privilege');
    } else {
      assert.equal(grants.has('UPDATE'), false, `${spec.canonicalName} should not grant UPDATE`);
    }
  }
});

test('[PACK-W142-11] Deterministic alias resolution reconciles 033i, gm25SqlBuilders, and pgRepositories names', () => {
  assert.equal(resolveCanonicalTableName('gm25_webhook_idempotency'), 'gm25_webhook_idempotency');
  assert.equal(resolveCanonicalTableName('gm25_public_intake_submissions'), 'gm25_public_intake_submissions');
  assert.equal(resolveCanonicalTableName('gm25_event_ledger_chain'), 'gm25_event_ledger_chain');
  assert.equal(resolveCanonicalTableName('gm25_hash_ledger_events'), 'gm25_event_ledger_chain');
  assert.equal(resolveCanonicalTableName('gm25_supervised_offline_recoveries'), 'gm25_supervised_offline_recoveries');
  assert.equal(resolveCanonicalTableName('gm25_supervised_recoveries'), 'gm25_supervised_offline_recoveries');
  assert.equal(resolveCanonicalTableName('gm25_seat_swap_cas'), 'gm25_seat_swap_cas');
  assert.equal(resolveCanonicalTableName('gm25_seat_assignments'), 'gm25_seat_swap_cas');

  const resolvedSpec = resolveCanonicalTable('gm25_seat_assignments');
  assert.equal(resolvedSpec.canonicalName, 'gm25_seat_swap_cas');
  assert.equal(resolvedSpec.moduleDomain, 'MID_EVENT_SEAT_SWAP_CAS');
});

test('[PACK-W142-12] Source-specific alias resolution handles sql_builders vs migration_033i vs pg_repositories deterministically', () => {
  const sqlBuilderMap = listAliasesBySource('sql_builders');
  assert.deepEqual(sqlBuilderMap, {
    gm25_webhook_idempotency: 'gm25_webhook_idempotency',
    gm25_public_intake_submissions: 'gm25_public_intake_submissions',
    gm25_event_ledger_chain: 'gm25_event_ledger_chain',
    gm25_hash_ledger_events: 'gm25_event_ledger_chain',
    gm25_supervised_offline_recoveries: 'gm25_supervised_offline_recoveries',
    gm25_supervised_recoveries: 'gm25_supervised_offline_recoveries',
    gm25_seat_swap_cas: 'gm25_seat_swap_cas',
    gm25_seat_assignments: 'gm25_seat_swap_cas',
  });

  const ddlMap = listAliasesBySource('migration_033i');
  assert.deepEqual(ddlMap, {
    gm25_webhook_idempotency: 'gm25_webhook_idempotency',
    gm25_public_intake_submissions: 'gm25_public_intake_submissions',
    gm25_event_ledger_chain: 'gm25_event_ledger_chain',
    gm25_supervised_offline_recoveries: 'gm25_supervised_offline_recoveries',
    gm25_seat_swap_cas: 'gm25_seat_swap_cas',
  });

  assert.equal(
    resolveCanonicalTableForSource('sql_builders', 'gm25_hash_ledger_events').canonicalName,
    'gm25_event_ledger_chain'
  );
  assert.equal(
    resolveCanonicalTableForSource('pg_repositories', 'Gm25SeatSwapCasStore').canonicalName,
    'gm25_seat_swap_cas'
  );
});

test('[PACK-W142-13] Rejects unknown, empty, SQL-injection, and wrong-source aliases fail-closed', () => {
  for (const bad of ['', '   ', 'users', 'gm25_unknown', "gm25_webhook_idempotency'; DROP TABLE--"]) {
    assert.throws(
      () => resolveCanonicalTableName(bad),
      (err: unknown) => err instanceof Gm25CanonicalSchemaError && err.code === 'UNKNOWN_TABLE_ALIAS'
    );
  }
  assert.throws(
    () => resolveCanonicalTableForSource('migration_033i', 'gm25_hash_ledger_events'),
    (err: unknown) => err instanceof Gm25CanonicalSchemaError && err.code === 'UNKNOWN_TABLE_ALIAS'
  );
});

test('[PACK-W142-14] Cross-checks every table and column in db/migrations/033i_gm25_tables_and_rls.sql against canonical registry', () => {
  const ddl = fs.readFileSync(DDL_033I_PATH, 'utf8');
  const tableBlocks = Array.from(
    ddl.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-z0-9_]+)\s*\(([\s\S]*?)\);/gi)
  );
  assert.equal(tableBlocks.length, 5, 'Expected 5 CREATE TABLE blocks in 033i migration');

  for (const [, ddlTableName, body] of tableBlocks) {
    const spec = resolveCanonicalTableForSource('migration_033i', ddlTableName);
    const canonicalCols = new Set(spec.columns.map((c) => c.name));

    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (
        !line ||
        line.startsWith('--') ||
        /^(PRIMARY\s+KEY|CONSTRAINT|UNIQUE|CHECK|FOREIGN\s+KEY)/i.test(line)
      ) {
        continue;
      }
      const m = line.match(/^([a-z_][a-z0-9_]*)\s+(UUID|TEXT|BIGINT|INTEGER|TIMESTAMPTZ|BOOLEAN)\b/i);
      assert.ok(m, `Unexpected column definition in 033i.${ddlTableName}: ${line}`);
      const colName = m[1].toLowerCase();
      const colType = m[2].toUpperCase();
      assert.ok(canonicalCols.has(colName), `033i column ${ddlTableName}.${colName} missing in canonical registry`);

      const canonicalCol = spec.columns.find((c) => c.name === colName)!;
      assert.equal(
        canonicalCol.sqlType,
        colType,
        `Type mismatch on ${ddlTableName}.${colName}: 033i=${colType}, canonical=${canonicalCol.sqlType}`
      );
      const isNotNull = /\bNOT\s+NULL\b/i.test(line);
      assert.equal(
        canonicalCol.nullable,
        !isNotNull,
        `Nullability mismatch on ${ddlTableName}.${colName}`
      );
    }
  }
});

test('[PACK-W142-15] Cross-checks every table name & INSERT column in server/gm25/gm25SqlBuilders.ts against canonical registry', () => {
  const src = fs.readFileSync(SQL_BUILDERS_PATH, 'utf8');
  const insertMatches = Array.from(
    src.matchAll(/INSERT\s+INTO\s+public\.([a-z0-9_]+)\s*\(([\s\S]*?)\)\s*VALUES/gi)
  );
  assert.equal(insertMatches.length, 4, 'Expected 4 INSERT builders in gm25SqlBuilders.ts');

  for (const [, builderTable, colList] of insertMatches) {
    const spec = resolveCanonicalTableForSource('sql_builders', builderTable);
    const canonicalCols = new Set(spec.columns.map((c) => c.name));
    const builderCols = colList
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    for (const col of builderCols) {
      assert.ok(
        canonicalCols.has(col),
        `gm25SqlBuilders column ${builderTable}.${col} missing in canonical ${spec.canonicalName}`
      );
    }
  }

  // Also verify SELECT / UPDATE tables in gm25SqlBuilders.ts resolve cleanly
  const fromUpdateTables = Array.from(
    src.matchAll(/(?:FROM|UPDATE)\s+public\.(gm25_[a-z0-9_]+)\b/gi)
  ).map((m) => m[1]);
  assert.ok(fromUpdateTables.length >= 7);
  for (const tbl of fromUpdateTables) {
    const spec = resolveCanonicalTableForSource('sql_builders', tbl);
    assert.ok(GM25_CANONICAL_TABLES[spec.canonicalName]);
  }
});

test('[PACK-W142-16] Cross-checks all 5 store interface names from gm25PgStoreInterfaces.ts resolve via pg_repositories', () => {
  const src = fs.readFileSync(PG_INTERFACES_PATH, 'utf8');
  const storeInterfaces = [
    'Gm25WebhookIdempotencyStore',
    'Gm25PublicIntakeStore',
    'Gm25HashChainedLedgerStore',
    'Gm25SupervisedRecoveryStore',
    'Gm25SeatSwapCasStore',
  ];
  for (const iface of storeInterfaces) {
    assert.ok(src.includes(`interface ${iface}`), `Missing ${iface} in gm25PgStoreInterfaces.ts`);
    const spec = resolveCanonicalTableForSource('pg_repositories', iface);
    assert.ok(GM25_CANONICAL_TABLES[spec.canonicalName]);
  }
});

test('[PACK-W142-17] Reconciliation notes explicitly capture composite tenant UNIQUE upgrade & legacy table name mappings', () => {
  const webhook = GM25_CANONICAL_TABLES.gm25_webhook_idempotency;
  assert.ok(
    webhook.reconciliationNotes.some((n) => n.includes('(tenant_id, idempotency_key)')),
    'Expected webhook reconciliation note on composite tenant UNIQUE upgrade'
  );
  assert.ok(
    GM25_CANONICAL_TABLES.gm25_event_ledger_chain.reconciliationNotes.some((n) =>
      n.includes('gm25_hash_ledger_events')
    )
  );
  assert.ok(
    GM25_CANONICAL_TABLES.gm25_supervised_offline_recoveries.reconciliationNotes.some((n) =>
      n.includes('gm25_supervised_recoveries')
    )
  );
  assert.ok(
    GM25_CANONICAL_TABLES.gm25_seat_swap_cas.reconciliationNotes.some((n) =>
      n.includes('gm25_seat_assignments')
    )
  );
});

test('[PACK-W142-18] Public intake canonical spec enforces masked-PII CHECKs and pan-India 5-locale parity', () => {
  const intake = GM25_CANONICAL_TABLES.gm25_public_intake_submissions;
  assert.equal(intake.isTenantOwned, false);
  const categories = new Set(intake.checkConstraints.map((c) => c.category));
  assert.ok(categories.has('PII_MASKING'));
  assert.ok(categories.has('HASH_FORMAT'));
  const localeCol = intake.columns.find((c) => c.name === 'locale');
  assert.match(localeCol?.checkSql ?? '', /'en',\s*'te',\s*'hi',\s*'ta',\s*'kn'/);
});

test('[PACK-W142-19] Supervised offline recovery spec enforces Maker != Checker CHECK constraint', () => {
  const recovery = GM25_CANONICAL_TABLES.gm25_supervised_offline_recoveries;
  assert.ok(
    recovery.checkConstraints.some(
      (c) =>
        c.category === 'MAKER_CHECKER' &&
        /worker_user_id\)\s*<>\s*lower\(\s*supervisor_user_id/i.test(c.expressionSql)
    )
  );
});

test('[PACK-W142-20] Static hygiene: zero Math.random, zero Number() money calls, and zero CSS in gm25CanonicalSchema.ts', () => {
  const src = fs.readFileSync(REGISTRY_PATH, 'utf8');
  assert.equal(src.includes('Math.random'), false);
  assert.equal(/\bNumber\s*\(/.test(src), false);
  assert.equal(/\bdark:|bg-white|className\b/.test(src), false);
  assert.equal(/\bpassword\b|\bAIza|\bsk-/i.test(src), false);
});
