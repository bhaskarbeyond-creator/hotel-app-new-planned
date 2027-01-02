/**
 * AtithiOps V4 — Unit & Real-Repo Verification Tests for `server/v4MigrationOrderGuard.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkMigrationSqlSafety,
  stripSqlComments,
  validateMigrationSequence,
  validateRollbackSql,
  verifyMigrationSetAndRollback,
} from './v4MigrationOrderGuard';

test('[MIG-GUARD-01] Module is pure zero-dependency TypeScript with zero Number() on paise', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server/v4MigrationOrderGuard.ts'), 'utf8');
  assert.equal(/\bfrom\s+['"][^'"]+['"]/.test(src), false, 'Expected zero external or node imports');
  assert.equal(/Number\([^)]*paise/i.test(src), false, 'Expected zero Number() casts on *_paise');
});

test('[MIG-GUARD-02] Sequence validator detects invalid filenames, gaps, duplicates, and out-of-order files', () => {
  const valid = validateMigrationSequence([
    '001_init.sql',
    '002_upgrade.sql',
    '003a_slice.sql',
    '003b_slice_two.sql',
  ]);
  assert.equal(valid.issues.length, 0);

  const invalidName = validateMigrationSequence(['001_init.sql', 'bad-migration.sql']);
  assert.equal(invalidName.issues.some((i) => i.code === 'INVALID_FILENAME'), true);

  const withGap = validateMigrationSequence(['001_init.sql', '003_later.sql']);
  assert.equal(withGap.issues.some((i) => i.code === 'MIGRATION_NUMBER_GAP'), true);

  const withAllowedGap = validateMigrationSequence(['001_init.sql', '003_later.sql'], {
    allowGaps: [2],
  });
  assert.equal(withAllowedGap.issues.length, 0);

  const withDuplicate = validateMigrationSequence(['001_a.sql', '001_b.sql']);
  assert.equal(withDuplicate.issues.some((i) => i.code === 'DUPLICATE_MIGRATION_NUMBER'), true);

  const outOfOrder = validateMigrationSequence(['002_b.sql', '001_a.sql']);
  assert.equal(outOfOrder.issues.some((i) => i.code === 'OUT_OF_ORDER_SEQUENCE'), true);
});

test('[MIG-GUARD-03] Double-apply idempotency check catches bare DDL, unguarded triggers/policies, and forward CASCADE', () => {
  const badTable = checkMigrationSqlSafety({
    filename: '010_bad.sql',
    sql: 'CREATE TABLE tenants (id UUID PRIMARY KEY);',
  });
  assert.equal(badTable.issues.some((i) => i.code === 'NON_IDEMPOTENT_DDL'), true);

  const badIndex = checkMigrationSqlSafety({
    filename: '010_bad_idx.sql',
    sql: 'CREATE UNIQUE INDEX idx_foo ON tenants (id);',
  });
  assert.equal(badIndex.issues.some((i) => i.code === 'NON_IDEMPOTENT_DDL'), true);

  const badFn = checkMigrationSqlSafety({
    filename: '010_bad_fn.sql',
    sql: 'CREATE FUNCTION fn_test() RETURNS VOID AS $$ BEGIN END; $$ LANGUAGE plpgsql;',
  });
  assert.equal(badFn.issues.some((i) => i.code === 'NON_IDEMPOTENT_DDL'), true);

  const badTrigger = checkMigrationSqlSafety({
    filename: '010_bad_trg.sql',
    sql: 'CREATE TRIGGER trg_foo BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION fn_test();',
  });
  assert.equal(badTrigger.issues.some((i) => i.code === 'NON_IDEMPOTENT_DDL'), true);

  const badPolicy = checkMigrationSqlSafety({
    filename: '010_bad_pol.sql',
    sql: 'CREATE POLICY p_foo ON t USING (true);',
  });
  assert.equal(badPolicy.issues.some((i) => i.code === 'NON_IDEMPOTENT_DDL'), true);

  const badCascade = checkMigrationSqlSafety({
    filename: '010_bad_drop.sql',
    sql: 'DROP TABLE IF EXISTS legacy_tmp CASCADE;',
  });
  assert.equal(badCascade.issues.some((i) => i.code === 'UNSAFE_FORWARD_CASCADE'), true);

  const clean = checkMigrationSqlSafety({
    filename: '010_clean.sql',
    sql: `
      CREATE SCHEMA IF NOT EXISTS atithi_v14;
      CREATE TABLE IF NOT EXISTS atithi_v14.demo (tenant_id UUID NOT NULL, id UUID PRIMARY KEY);
      CREATE INDEX IF NOT EXISTS idx_demo_tenant ON atithi_v14.demo (tenant_id);
      CREATE OR REPLACE FUNCTION atithi_v14.fn_demo() RETURNS TRIGGER AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS trg_demo ON atithi_v14.demo;
      CREATE TRIGGER trg_demo BEFORE UPDATE ON atithi_v14.demo FOR EACH ROW EXECUTE FUNCTION atithi_v14.fn_demo();
      DROP POLICY IF EXISTS p_demo ON atithi_v14.demo;
      CREATE POLICY p_demo ON atithi_v14.demo USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
      ALTER TABLE atithi_v14.demo ENABLE ROW LEVEL SECURITY;
      ALTER TABLE atithi_v14.demo FORCE ROW LEVEL SECURITY;
    `,
  });
  assert.equal(clean.issues.length, 0);
});

test('[MIG-GUARD-04] FORCE ROW LEVEL SECURITY guard catches missing FORCE on static and dynamic ALTER TABLE statements', () => {
  const staticMissing = checkMigrationSqlSafety({
    filename: '012_missing_force.sql',
    sql: `
      ALTER TABLE atithi_v14.bookings ENABLE ROW LEVEL SECURITY;
      ALTER TABLE atithi_v14.assignments ENABLE ROW LEVEL SECURITY;
      ALTER TABLE atithi_v14.assignments FORCE ROW LEVEL SECURITY;
    `,
  });
  assert.equal(staticMissing.issues.length, 1);
  assert.equal(staticMissing.issues[0].code, 'MISSING_FORCE_RLS');
  assert.ok(staticMissing.issues[0].message.includes('atithi_v14.bookings'));

  const loopMissing = checkMigrationSqlSafety({
    filename: '012_loop_missing_force.sql',
    sql: `EXECUTE format('ALTER TABLE atithi_v14.%I ENABLE ROW LEVEL SECURITY', t);`,
  });
  assert.equal(loopMissing.issues.length, 1);
  assert.equal(loopMissing.issues[0].code, 'MISSING_FORCE_RLS');
});

test('[MIG-GUARD-05] Rollback validator rejects CASCADE, phase inversions, and unbalanced transactions', () => {
  const cascadeRes = validateRollbackSql('BEGIN; DROP SCHEMA IF EXISTS atithi_v14 CASCADE; COMMIT;');
  assert.equal(cascadeRes.issues.some((i) => i.code === 'UNSAFE_ROLLBACK_CASCADE'), true);

  const wrongPhase = validateRollbackSql(`
    BEGIN;
    DROP TABLE IF EXISTS atithi_v14.bookings;
    DROP TRIGGER IF EXISTS trg_bookings ON atithi_v14.bookings;
    COMMIT;
  `);
  assert.equal(wrongPhase.issues.some((i) => i.code === 'ROLLBACK_ORDER_VIOLATION'), true);

  const schemaBeforeTable = validateRollbackSql(`
    BEGIN;
    DROP SCHEMA IF EXISTS atithi_v14;
    DROP TABLE IF EXISTS atithi_v14.bookings;
    COMMIT;
  `);
  assert.equal(schemaBeforeTable.issues.some((i) => i.code === 'ROLLBACK_ORDER_VIOLATION'), true);

  const unbalanced = validateRollbackSql('BEGIN; DROP TABLE IF EXISTS foo;');
  assert.equal(unbalanced.issues.some((i) => i.code === 'UNBALANCED_TRANSACTION'), true);
});

test('[MIG-GUARD-06] Rollback reverse dependency check detects parent table dropped before child table', () => {
  const reversed = validateRollbackSql(
    `
      BEGIN;
      DROP TABLE IF EXISTS atithi_v14.journal_entries;
      DROP TABLE IF EXISTS atithi_v14.journal_lines;
      COMMIT;
    `,
    { rollbackChildBeforeParent: [['journal_lines', 'journal_entries']] }
  );
  assert.equal(reversed.issues.some((i) => i.code === 'ROLLBACK_ORDER_VIOLATION'), true);

  const proper = validateRollbackSql(
    `
      BEGIN;
      DROP TABLE IF EXISTS atithi_v14.journal_lines;
      DROP TABLE IF EXISTS atithi_v14.journal_entries;
      COMMIT;
    `,
    { rollbackChildBeforeParent: [['journal_lines', 'journal_entries']] }
  );
  assert.equal(proper.issues.length, 0);
});

test('[MIG-GUARD-07] SQL comment stripping prevents commented DDL or CASCADE prose from triggering false positives', () => {
  const sql = `
    -- DROP TABLE foo CASCADE; (commented prose note)
    /* CREATE TABLE unguarded_comment (id int); */
    SELECT 'literal -- not a comment' AS ok;
    CREATE TABLE IF NOT EXISTS real_table (id UUID PRIMARY KEY);
  `;
  const stripped = stripSqlComments(sql);
  assert.ok(stripped.includes("'literal -- not a comment'"));
  assert.equal(checkMigrationSqlSafety({ filename: '002_comments.sql', sql }).issues.length, 0);
});

test('[MIG-GUARD-08] Real workspace db/migrations/*.sql and db/rollback.sql pass all idempotency, FORCE RLS, and rollback order invariants', () => {
  const root = process.cwd();
  const migDir = path.join(root, 'db/migrations');
  const filenames = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const migrations = filenames.map((filename) => ({
    filename,
    sql: fs.readFileSync(path.join(migDir, filename), 'utf8'),
  }));
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');

  const report = verifyMigrationSetAndRollback(migrations, rollbackSql, {
    allowGaps: [32],
    rollbackChildBeforeParent: [
      ['journal_lines', 'journal_entries'],
      ['assignments', 'bookings'],
      ['properties', 'tenants'],
    ],
  });

  assert.equal(report.ok, true, `Unexpected migration/rollback issues: ${JSON.stringify(report.issues)}`);
  // 62 = prior 61 + 034b_venue_zone_geometry.sql (turn 7, additive geometry column).
  // 63 = prior 62 + 034c_finance_shift_close_integrity.sql (shift-close tenant-scoped UNIQUE + payout FK).
  // Exact equality is the point: any further migration must be declared here.
  // 64 adds the tenant-scoped canonical UTR unique-index migration.
  // 65 adds 034e_payout_outbox_pending_reconciliation.sql. This test's own invariants already pass on
  // 034e (report.ok === true above: sequence gap-free with allowGaps:[32], idempotent, ENABLE==FORCE RLS,
  // child-before-parent rollback order, no CASCADE), and rollbackDrop* / rollbackDropSchemas===1 below are
  // unchanged by it. Exact equality is still the point: this line must be edited for every new migration.
  assert.equal(report.stats.migrationCount, 65);
  assert.equal(report.stats.enableRlsStatements, report.stats.forceRlsStatements);
  assert.ok(report.stats.rollbackDropTriggers > 0);
  assert.ok(report.stats.rollbackDropTables > 0);
  assert.ok(report.stats.rollbackDropFunctions > 0);
  assert.equal(report.stats.rollbackDropSchemas, 1);
});
