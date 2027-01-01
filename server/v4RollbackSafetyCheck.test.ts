import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  analyzeRollbackSql,
  buildUpMigrationCatalogFromSqlFiles,
  loadUpCatalogFromRepo,
} from './v4RollbackSafetyCheck';

const ROOT = process.cwd();

function sampleUpCatalog() {
  return buildUpMigrationCatalogFromSqlFiles([
    {
      file: '001_up.sql',
      sql: [
        'CREATE SCHEMA IF NOT EXISTS app_v4;',
        'CREATE TABLE IF NOT EXISTS app_v4.parents (id TEXT PRIMARY KEY);',
        'CREATE TABLE IF NOT EXISTS app_v4.children (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES app_v4.parents(id));',
        'CREATE FUNCTION app_v4.guard_children() RETURNS TRIGGER AS $$ BEGIN RETURN NEW; END; $$;',
        'CREATE TRIGGER trg_children_guard BEFORE INSERT ON app_v4.children FOR EACH ROW EXECUTE FUNCTION app_v4.guard_children();',
      ].join('\n'),
    },
  ]);
}

test('01. Clean rollback script passes transaction, IF EXISTS, non-CASCADE, dependency order, and orphan checks', () => {
  const upCatalog = sampleUpCatalog();
  const goodRollback = [
    '-- Safe explicit rollback',
    'BEGIN;',
    'DROP TRIGGER IF EXISTS trg_children_guard ON app_v4.children;',
    'DROP TABLE IF EXISTS app_v4.children;',
    'DROP TABLE IF EXISTS app_v4.parents;',
    'DROP FUNCTION IF EXISTS app_v4.guard_children();',
    'DROP SCHEMA IF EXISTS app_v4;',
    'COMMIT;',
  ].join('\n');

  const report = analyzeRollbackSql(goodRollback, { upCatalog });
  assert.equal(report.safe, true);
  assert.equal(report.hasBegin, true);
  assert.equal(report.hasCommit, true);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.orphanedTriggersInScope, []);
  assert.deepEqual(report.orphanedFunctionsInScope, []);
  assert.deepEqual(report.crossSchemaFkBlockers, []);
});

test('02. Rejects missing IF EXISTS, unsafe CASCADE, missing BEGIN/COMMIT, and outside-tx DDL', () => {
  const noGuardOrTx = [
    'DROP TABLE app_v4.children CASCADE;',
    'DROP SCHEMA IF EXISTS app_v4;',
  ].join('\n');

  const report = analyzeRollbackSql(noGuardOrTx);
  assert.equal(report.safe, false);
  const codes = new Set(report.errors.map((e) => e.code));
  assert.equal(codes.has('MISSING_BEGIN'), true);
  assert.equal(codes.has('MISSING_COMMIT'), true);
  assert.equal(codes.has('DDL_OUTSIDE_TRANSACTION'), true);
  assert.equal(codes.has('MISSING_IF_EXISTS'), true);
  assert.equal(codes.has('UNSAFE_CASCADE'), true);
});

test('03. Rejects phase ordering and FK parent-before-child ordering violations', () => {
  const upCatalog = sampleUpCatalog();

  // Bad phase + bad FK order:
  //   1) FUNCTION dropped before TRIGGER
  //   2) PARENT dropped before CHILD
  //   3) TRIGGER dropped after TABLE
  //   4) SCHEMA dropped before FUNCTION
  const badOrderSql = [
    'BEGIN;',
    'DROP TABLE IF EXISTS app_v4.parents;',
    'DROP TABLE IF EXISTS app_v4.children;',
    'DROP TRIGGER IF EXISTS trg_children_guard ON app_v4.children;',
    'DROP SCHEMA IF EXISTS app_v4;',
    'DROP FUNCTION IF EXISTS app_v4.guard_children();',
    'COMMIT;',
  ].join('\n');

  const report = analyzeRollbackSql(badOrderSql, { upCatalog });
  assert.equal(report.safe, false);
  const codes = new Set(report.errors.map((e) => e.code));
  assert.equal(codes.has('DROP_ORDER_PARENT_BEFORE_CHILD_FK'), true);
  assert.equal(codes.has('DROP_ORDER_TRIGGER_AFTER_TABLE'), true);
  assert.equal(codes.has('DROP_ORDER_SCHEMA_BEFORE_OBJECT'), true);
});

test('04. Detects orphaned triggers and orphaned functions left behind in rolled-back schema', () => {
  const upCatalog = sampleUpCatalog();

  const partialRollback = [
    'BEGIN;',
    'DROP TABLE IF EXISTS app_v4.children;',
    'DROP TABLE IF EXISTS app_v4.parents;',
    'DROP SCHEMA IF EXISTS app_v4;',
    'COMMIT;',
  ].join('\n');

  const report = analyzeRollbackSql(partialRollback, { upCatalog });
  assert.equal(report.safe, false);
  assert.deepEqual(report.orphanedTriggersInScope, ['trg_children_guard ON app_v4.children']);
  assert.deepEqual(report.orphanedFunctionsInScope, ['app_v4.guard_children']);
});

test('05. Real db/rollback.sql scan verifies atithi_v14 hygiene and honestly surfaces cross-schema FK blocker & uncovered schemas', (t) => {
  const rollbackPath = path.join(ROOT, 'db/rollback.sql');
  assert.equal(fs.existsSync(rollbackPath), true, 'Expected db/rollback.sql in repo');

  const rollbackSql = fs.readFileSync(rollbackPath, 'utf8');
  const standAlone = analyzeRollbackSql(rollbackSql);

  // 1. Structural SQL safety of db/rollback.sql itself passes cleanly
  assert.equal(standAlone.safe, true);
  assert.equal(standAlone.hasBegin, true);
  assert.equal(standAlone.hasCommit, true);
  // 159 original trigger drops + 66 explicit drops of triggers on functions dropped below
  // (V4-RBDEP: required so DROP FUNCTION succeeds without CASCADE), deduplicated by name
  assert.equal(standAlone.droppedTriggers.length, 225);
  // 19 atithi_v14 + 2 atithi_product_v1 + 7 public gm25 table drops
  assert.equal(standAlone.droppedTables.length, 28);
  // 50 atithi_product_v1 + 21 atithi_v14 (incl. 001 functions) + 2 public function drops
  assert.equal(standAlone.droppedFunctions.length, 73);
  assert.deepEqual(standAlone.droppedSchemas, ['atithi_v14']);

  // 2. Cross-reference against ALL db/migrations/*.sql honestly surfaces real cross-schema state
  const upCatalog = loadUpCatalogFromRepo(ROOT);
  const fullReport = analyzeRollbackSql(rollbackSql, { upCatalog });

  t.diagnostic(`atithi_v14 orphaned triggers: ${fullReport.orphanedTriggersInScope.length}`);
  t.diagnostic(`atithi_v14 orphaned functions: ${fullReport.orphanedFunctionsInScope.length}`);
  t.diagnostic(
    `Cross-schema FK blockers: ${fullReport.crossSchemaFkBlockers.join(' | ') || 'NONE'}`
  );
  t.diagnostic(
    `Uncovered migration schemas in db/rollback.sql: ${fullReport.uncoveredSchemas.join(', ') || 'NONE'}`
  );

  // Zero orphans inside atithi_v14 itself (and in atithi_product_v1, whose tables/triggers/functions
  // are now explicitly dropped by the merged rollback)
  assert.deepEqual(fullReport.orphanedTriggersInScope, []);
  assert.deepEqual(fullReport.orphanedFunctionsInScope, []);

  // Merged-tree state: the slice's rollback drops the cross-schema children
  // (atithi_product_v1.provider_webhook_attempts/events) BEFORE the atithi_v14 parents, so the
  // fk_provider_webhook_tenant cross-schema FK blocker from 033c is resolved by child-first drops
  // (the same ordering CI's pre-drop step achieves manually). atithi_product_v1 is now covered;
  // only the `public` schema remains uncovered.
  assert.equal(fullReport.safe, true);
  assert.equal(fullReport.crossSchemaFkBlockers.length, 0);
  assert.ok(!fullReport.uncoveredSchemas.includes('atithi_product_v1'));
  // public.gm25_* tables from 033l now have explicit IF EXISTS drops - public is covered.
  assert.ok(!fullReport.uncoveredSchemas.includes('public'));

  // Verify explicitly dropping that cross-schema constraint BEFORE rollback also keeps the report clean
  const withPreDropConstraint = `BEGIN;\nALTER TABLE IF EXISTS atithi_product_v1.provider_webhook_events DROP CONSTRAINT IF EXISTS fk_provider_webhook_tenant;\n${rollbackSql.replace(/^\s*BEGIN;\s*/i, '')}`;
  const clearedReport = analyzeRollbackSql(withPreDropConstraint, { upCatalog });
  assert.deepEqual(clearedReport.crossSchemaFkBlockers, []);
  assert.equal(clearedReport.safe, true);
});
