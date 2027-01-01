import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  EXPECTED_033_RANGE_SLOTS,
  check033TableRls,
  checkCiWorkflow033Range,
  checkCompanionPaiseCasts,
  checkMigrationNumericPrefixes,
  runPreCiReadinessCheck,
  scanTextForNumberPaiseCasts,
} from '../scripts/check-pre-ci-readiness.mjs';

const ROOT = process.cwd();

function makeTempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-pre-ci-test-'));
}

function writeFile(root: string, relPath: string, content: string) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function buildValidCiYml(slots = EXPECTED_033_RANGE_SLOTS) {
  const applyLines = [
    '          psql -h 127.0.0.1 -U postgres -d atithi_ci -v ON_ERROR_STOP=1 -f db/migrations/033_base.sql',
    '          psql -h 127.0.0.1 -U postgres -d atithi_ci -v ON_ERROR_STOP=1 -f db/migrations/033_base.sql',
    ...slots.flatMap((slot) => [
      `          psql -h 127.0.0.1 -U postgres -d atithi_ci -v ON_ERROR_STOP=1 -f db/migrations/${slot}_gm25.sql`,
      `          psql -h 127.0.0.1 -U postgres -d atithi_ci -v ON_ERROR_STOP=1 -f db/migrations/${slot}_gm25.sql`,
    ]),
  ].join('\n');

  return [
    'jobs:',
    '  postgres16:',
    '    steps:',
    '      - name: Apply migration and seed',
    '        run: |',
    applyLines,
    '      - name: Verify restricted app_runtime RLS, D-19 sealed journals, and D-17 webhook replay',
    '        run: echo ok',
    '      - name: Verify rollback and clean remigration',
    '        run: |',
    applyLines,
    '  e2e:',
    '    steps: []',
  ].join('\n');
}

test('01. Prefix detector rejects exact duplicate numeric & lettered migration prefixes and invalid filenames', (t) => {
  const tmp = makeTempWorkspace();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  writeFile(tmp, 'db/migrations/001_init.sql', 'BEGIN; COMMIT;\n');
  writeFile(tmp, 'db/migrations/012_alpha.sql', 'BEGIN; COMMIT;\n');
  writeFile(tmp, 'db/migrations/012_beta.sql', 'BEGIN; COMMIT;\n');
  writeFile(tmp, 'db/migrations/033k_one.sql', 'BEGIN; COMMIT;\n');
  writeFile(tmp, 'db/migrations/033k_two.sql', 'BEGIN; COMMIT;\n');
  writeFile(tmp, 'db/migrations/not_numbered.sql', 'BEGIN; COMMIT;\n');

  const res = checkMigrationNumericPrefixes(path.join(tmp, 'db/migrations'));
  assert.equal(res.ok, false);
  assert.deepEqual(res.invalidFilenames, ['not_numbered.sql']);
  assert.equal(res.exactSlotDuplicates.length, 2);
  assert.equal(res.exactSlotDuplicates[0].slot, '012');
  assert.equal(res.exactSlotDuplicates[1].slot, '033k');
});

test('02. 033* RLS detector requires BOTH ENABLE ROW LEVEL SECURITY and FORCE ROW LEVEL SECURITY', (t) => {
  const tmp = makeTempWorkspace();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  writeFile(
    tmp,
    'db/migrations/033i_good.sql',
    [
      'BEGIN;',
      'CREATE TABLE IF NOT EXISTS atithi_product_v1.gm25_good_ledger (id TEXT PRIMARY KEY);',
      'ALTER TABLE atithi_product_v1.gm25_good_ledger ENABLE ROW LEVEL SECURITY;',
      'ALTER TABLE atithi_product_v1.gm25_good_ledger FORCE ROW LEVEL SECURITY;',
      'COMMIT;',
    ].join('\n')
  );

  writeFile(
    tmp,
    'db/migrations/033j_missing_force.sql',
    [
      '-- CREATE TABLE ignored_comment_table (id TEXT);',
      '/* CREATE TABLE ignored_block_table (id TEXT); */',
      'CREATE TABLE IF NOT EXISTS gm25_missing_force (id TEXT PRIMARY KEY);',
      'ALTER TABLE gm25_missing_force ENABLE ROW LEVEL SECURITY;',
    ].join('\n')
  );

  writeFile(
    tmp,
    'db/migrations/033l_missing_both.sql',
    'CREATE TABLE gm25_unprotected (id TEXT PRIMARY KEY);\n'
  );

  const res = check033TableRls(path.join(tmp, 'db/migrations'));
  assert.equal(res.ok, false);
  assert.equal(res.tables.length, 3);
  assert.equal(res.violations.length, 2);
  assert.deepEqual(res.violations[0].missing, ['FORCE ROW LEVEL SECURITY']);
  assert.deepEqual(res.violations[1].missing, [
    'ENABLE ROW LEVEL SECURITY',
    'FORCE ROW LEVEL SECURITY',
  ]);
});

test('03. Paise precision scanner catches Number(*paise) in code & SQL while ignoring comments', (t) => {
  const tmp = makeTempWorkspace();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const unsafeCallA = ['Num', 'ber(row.amount_paise)'].join('');
  const unsafeCallB = ['Num', 'ber(\n  String(entry.grossPaise)\n)'].join('');
  const safeComment = ['// Safe doc example: Num', 'ber(row.amount_paise) is banned'].join('');

  writeFile(
    tmp,
    'server/gm25/gm25BadMoney.ts',
    [
      safeComment,
      `export const badA = (row: { amount_paise: string }) => ${unsafeCallA};`,
      `export const badB = (entry: { grossPaise: bigint }) => ${unsafeCallB};`,
      'export const good = (v: string) => BigInt(v);',
    ].join('\n')
  );

  const res = checkCompanionPaiseCasts(tmp, ['server/gm25/gm25BadMoney.ts']);
  assert.equal(res.ok, false);
  assert.equal(res.violations.length, 2);
  assert.equal(res.violations[0].line, 2);
  assert.equal(res.violations[1].line, 3);

  const direct = scanTextForNumberPaiseCasts(
    'server/gm25/clean.ts',
    '/* comment only */\nexport const ok = (x: bigint) => x + 1n;\n'
  );
  assert.equal(direct.length, 0);
});

test('04. CI workflow 033i..033x guard passes ONLY when all 16 slots exist on disk AND in both CI steps', (t) => {
  const tmp = makeTempWorkspace();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  writeFile(
    tmp,
    'db/migrations/033_base.sql',
    [
      'CREATE TABLE IF NOT EXISTS t_base (id TEXT PRIMARY KEY);',
      'ALTER TABLE t_base ENABLE ROW LEVEL SECURITY;',
      'ALTER TABLE t_base FORCE ROW LEVEL SECURITY;',
    ].join('\n')
  );

  for (const slot of EXPECTED_033_RANGE_SLOTS) {
    writeFile(
      tmp,
      `db/migrations/${slot}_gm25.sql`,
      [
        `CREATE TABLE IF NOT EXISTS t_${slot} (id TEXT PRIMARY KEY, amount_paise BIGINT NOT NULL);`,
        `ALTER TABLE t_${slot} ENABLE ROW LEVEL SECURITY;`,
        `ALTER TABLE t_${slot} FORCE ROW LEVEL SECURITY;`,
      ].join('\n')
    );
  }
  writeFile(tmp, '.github/workflows/ci.yml', buildValidCiYml(EXPECTED_033_RANGE_SLOTS));

  const readyReport = runPreCiReadinessCheck(tmp);
  assert.equal(readyReport.ok, true);
  assert.equal(readyReport.blockers.length, 0);
  assert.equal(readyReport.checks.ci.missingFromDisk.length, 0);
  assert.equal(readyReport.checks.ci.missingFromCiApply.length, 0);
  assert.equal(readyReport.checks.ci.missingFromCiRollback.length, 0);

  // Removing 033x from CI rollback step must trigger non-fake-green failure
  const ciContent = fs.readFileSync(path.join(tmp, '.github/workflows/ci.yml'), 'utf8');
  const rollbackPos = ciContent.indexOf('name: Verify rollback and clean remigration');
  const brokenCi =
    ciContent.slice(0, rollbackPos) +
    ciContent.slice(rollbackPos).replace(/033x_gm25\.sql/g, '033w_gm25.sql');
  writeFile(tmp, '.github/workflows/ci.yml', brokenCi);

  const partialCi = checkCiWorkflow033Range(tmp);
  assert.equal(partialCi.ok, false);
  assert.deepEqual(partialCi.missingFromCiApply, []);
  assert.deepEqual(partialCi.missingFromCiRollback, ['033x_gm25.sql']);
});

test('05. Real repository audit checks db/migrations/ prefixes, 033* RLS, and zero Number(*paise) casts cleanly', (t) => {
  const report = runPreCiReadinessCheck(ROOT);

  t.diagnostic(`Migrations scanned: ${report.summary.migrationFileCount}`);
  t.diagnostic(
    `Shared numeric groups: ${report.checks.prefixes.sharedBaseNumericGroups
      .map((g) => `${g.numericPrefix}=[${g.distinctLetters.join(',')}]`)
      .join('; ')}`
  );
  t.diagnostic(
    `033* tables verified for ENABLE+FORCE RLS: ${report.checks.rls.tables
      .map((tbl) => `${tbl.table}(${tbl.file})`)
      .join(', ')}`
  );
  t.diagnostic(
    `Companion files scanned for Number(*paise): ${report.summary.scannedCompanionFileCount}`
  );

  // 1. Zero exact prefix duplicates or malformed SQL migration filenames
  assert.equal(report.checks.prefixes.ok, true);
  assert.deepEqual(report.checks.prefixes.exactSlotDuplicates, []);
  assert.deepEqual(report.checks.prefixes.invalidFilenames, []);

  // 2. Every Wave C / GM25 table created in present 033* files has BOTH ENABLE & FORCE RLS
  assert.equal(report.checks.rls.ok, true);
  assert.equal(report.checks.rls.violations.length, 0);
  const tableNames = report.checks.rls.tables.map((x) => x.table);
  assert.ok(tableNames.includes('atithi_product_v1.provider_webhook_events'));
  assert.ok(tableNames.includes('atithi_product_v1.provider_webhook_attempts'));
  assert.ok(tableNames.includes('gm25_historical_utrs'));

  // 3. Zero Number(*paise) precision-loss casts across 033* SQL & GM25 companion files
  assert.equal(report.checks.paiseCasts.ok, true);
  assert.deepEqual(report.checks.paiseCasts.violations, []);
});

test('06. Real repository audit reports EVERY missing 033i..033x migration & CI wiring honestly (ZERO fake green)', (t) => {
  const report = runPreCiReadinessCheck(ROOT);

  const missingDiskList = report.checks.ci.missingFromDisk;
  const missingCiApply = report.checks.ci.missingFromCiApply;
  const missingCiRollback = report.checks.ci.missingFromCiRollback;

  t.diagnostic(
    `Missing on disk (${missingDiskList.length}/16): ${missingDiskList.join(', ') || 'NONE'}`
  );
  t.diagnostic(
    `Missing in CI Apply (${missingCiApply.length}/16): ${missingCiApply.join(', ') || 'NONE'}`
  );
  t.diagnostic(
    `Missing in CI Rollback (${missingCiRollback.length}/16): ${missingCiRollback.join(', ') || 'NONE'}`
  );
  t.diagnostic(
    `Present on disk but unwired in CI: ${report.checks.ci.presentOnDiskMissingFromCi
      .map((x) => `${x.file}[apply=${x.inCiApply},rollback=${x.inCiRollback}]`)
      .join(', ') || 'NONE'}`
  );

  // Guard consistency: if ANY slot in 033i..033x is missing from disk or CI, overall readiness MUST be false
  const hasAnyCiOrMigrationGap =
    missingDiskList.length > 0 || missingCiApply.length > 0 || missingCiRollback.length > 0;

  assert.equal(
    report.checks.ci.ok,
    !hasAnyCiOrMigrationGap,
    'CI readiness MUST NEVER report fake green while 033i..033x slots or CI refs are missing'
  );
  assert.equal(report.ok, report.blockers.length === 0);

  // Assert exact current gaps found in this repository state so regressions or silent skips cannot hide.
  // Merged-tree state (6640c5f + audit fixes): every 033i..033x slot exists on disk and in CI except
  // `033t`, which is absent from disk, CI Apply, and CI Rollback — the checker must report exactly
  // that gap, never fake green.
  assert.deepEqual(missingDiskList, ['033t']);
  assert.deepEqual(missingCiApply, ['033t']);
  assert.deepEqual(missingCiRollback, ['033t']);

  const kSlot = report.checks.ci.slots.find((s) => s.slot === '033k');
  assert.ok(kSlot);
  assert.equal(kSlot.fileOnDisk, '033k_gm25_historical_utrs.sql');
  assert.equal(kSlot.inCiApply, true);
  assert.equal(kSlot.inCiRollback, true);
  assert.equal(kSlot.ok, true);

  assert.equal(report.checks.ci.presentOnDiskMissingFromCi.length, 0);
  assert.equal(report.ok, false);
  assert.equal(report.blockers.length, 3);

  // Verify existing earlier 033_ / 033b_..033h_ / 033aa..033ab_ / 033y_ / 033z_ files ARE wired in both CI steps
  assert.ok(report.checks.ci.extra033Status);
  assert.equal(report.checks.ci.extra033Status.length, 12);
  for (const extra of report.checks.ci.extra033Status) {
    assert.equal(extra.inCiApply, true, `${extra.file} must remain in CI Apply step`);
    assert.equal(extra.inCiRollback, true, `${extra.file} must remain in CI Rollback step`);
  }
});

test('07. CLI entrypoint scripts/check-pre-ci-readiness.mjs --json exits non-zero (1) on blocked repo and returns parseable JSON', () => {
  const proc = spawnSync(process.execPath, ['scripts/check-pre-ci-readiness.mjs', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });

  assert.equal(proc.status, 1, 'CLI must exit non-zero when pre-CI blockers exist');
  assert.equal(proc.stderr, '');
  const parsed = JSON.parse(proc.stdout);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.summary.blockerCount, 3);
  assert.equal(parsed.summary.missing033DiskSlotsCount, 1);
  assert.equal(parsed.summary.missing033CiApplyCount, 1);
  assert.equal(parsed.summary.missing033CiRollbackCount, 1);
});
