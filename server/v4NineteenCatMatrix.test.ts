import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  MANDATORY_19_CATEGORIES,
  NINETEEN_CAT_COVERAGE_MATRIX,
  audit19CatCompleteness,
  computeExactPassRate,
  evaluate19CatGate,
} from '../scripts/verify-19cat-completeness.mjs';

const ROOT = process.cwd();
const SCRIPT_PATH = path.join(ROOT, 'scripts', 'verify-19cat-completeness.mjs');

const EXPECTED_19_CATEGORIES = [
  'Smoke Test',
  'Authentication Test',
  'Authorization Test',
  'Core Workflow Test',
  'CRUD Test',
  'Form Validation Test',
  'Navigation Test',
  'UI Test',
  'API Integration Test',
  'Database Integration Test',
  'Notification Test',
  'Error Handling Test',
  'Recovery Test',
  'Security Test',
  'Compatibility Test',
  'Accessibility Test',
  'Localization Test',
  'Regression Test',
  'Performance Test',
] as const;

test('[W11-19CAT-01] Matrix declares all 19 mandatory test categories with zero duplicates and zero fabricated file paths', () => {
  assert.deepEqual([...MANDATORY_19_CATEGORIES], [...EXPECTED_19_CATEGORIES]);
  assert.equal(MANDATORY_19_CATEGORIES.length, 19);
  assert.equal(NINETEEN_CAT_COVERAGE_MATRIX.length, 19);

  // Zero duplicate category names
  const names = NINETEEN_CAT_COVERAGE_MATRIX.map((row) => row.category);
  assert.equal(new Set(names).size, 19);
  assert.deepEqual(names, [...EXPECTED_19_CATEGORIES]);

  // Every declared test file MUST actually exist on disk (`existsSync` — zero fabricated paths)
  for (const row of NINETEEN_CAT_COVERAGE_MATRIX) {
    assert.ok(row.testFiles.length >= 1, `Category ${row.category} must map to at least 1 real file`);
    for (const relPath of row.testFiles) {
      const fullPath = path.join(ROOT, relPath);
      assert.equal(
        fs.existsSync(fullPath) && fs.statSync(fullPath).isFile(),
        true,
        `Fabricated or missing test file in matrix (${row.category}): ${relPath}`
      );
    }
  }

  const audit = audit19CatCompleteness({ rootDir: ROOT });
  assert.equal(audit.totalCategories, 19);
  assert.equal(audit.coveredCount, 19);
  assert.equal(audit.partialCount, 0);
  assert.equal(audit.uncoveredCount, 0);
  assert.deepEqual(audit.missingCategories, []);
  assert.deepEqual(audit.uncoveredCategories, []);
  assert.deepEqual(audit.duplicateCategories, []);
  assert.deepEqual(audit.extraUnknownCategories, []);
  assert.deepEqual(audit.missingFiles, []);
  assert.equal(audit.matrixCoverageRate, 100);
  assert.equal(audit.matrixIntegrityOk, true);
  assert.equal(audit.presentMappedFiles, audit.totalMappedFiles);
});

test('[W11-19CAT-02] audit19CatCompleteness detects missing files, uncovered categories, and duplicate categories honestly', () => {
  const customMatrixWithBogusAndDup = [
    ...NINETEEN_CAT_COVERAGE_MATRIX.slice(0, 18),
    // Duplicate of category #1
    {
      index: 99,
      category: 'Smoke Test',
      gateCategory: 'Smoke',
      testFiles: ['server/server.test.ts'],
      runtimeRequires: [],
      scopeNote: 'Duplicate entry test',
    },
    // Category #19 mapped to a non-existent file; Category #19 missing vs covered check
    {
      index: 19,
      category: 'Performance Test',
      gateCategory: 'Performance',
      testFiles: ['server/does-not-exist-never-fabricated.test.ts'],
      runtimeRequires: [],
      scopeNote: 'Non-existent path test',
    },
  ];

  const audit = audit19CatCompleteness({
    rootDir: ROOT,
    matrix: customMatrixWithBogusAndDup,
  });

  assert.equal(audit.matrixIntegrityOk, false);
  assert.deepEqual(audit.duplicateCategories, ['Smoke Test']);
  assert.deepEqual(audit.uncoveredCategories, ['Performance Test']);
  assert.equal(audit.missingFiles.length, 1);
  assert.equal(audit.missingFiles[0].category, 'Performance Test');
  assert.equal(audit.missingFiles[0].file, 'server/does-not-exist-never-fabricated.test.ts');
  assert.equal(audit.coveredCount, 18);
  assert.equal(audit.uncoveredCount, 1);
});

test('[W11-19CAT-03] evaluate19CatGate vetoes 99.99%, any fail > 0, any skip > 0, any todo > 0, or missing categories and passes only on 100.00%', () => {
  assert.equal(computeExactPassRate(100, 100), 100);
  assert.equal(computeExactPassRate(9999, 10000), 99.99);
  assert.equal(computeExactPassRate(999999, 1000000), 99.99);

  // Exact 100.00% across all 19 categories passes cleanly
  const allPassingCategories = EXPECTED_19_CATEGORIES.map((category) => ({
    category,
    status: 'PASS',
    total: 5,
    passed: 5,
    failed: 0,
    skipped: 0,
    todo: 0,
  }));
  const passRes = evaluate19CatGate({
    passed: 95,
    total: 95,
    failed: 0,
    skipped: 0,
    todo: 0,
    categories: allPassingCategories,
  });
  assert.equal(passRes.ok, true);
  assert.equal(passRes.verdict, 'PASS');
  assert.equal(passRes.exitCode, 0);
  assert.equal(passRes.passRate, 100);
  assert.deepEqual(passRes.vetoReasons, []);

  // VETO 1: Explicit 99.99% passRate
  const vetoPct = evaluate19CatGate({
    passRate: 99.99,
    passed: 9999,
    total: 10000,
    failed: 0,
    skipped: 0,
    todo: 0,
  });
  assert.equal(vetoPct.ok, false);
  assert.equal(vetoPct.verdict, 'VETO');
  assert.equal(vetoPct.exitCode, 1);
  assert.equal(vetoPct.passRate, 99.99);

  // VETO 2: Huge ratio 999999/1000000 must still clamp to 99.99% and VETO
  const vetoHuge = evaluate19CatGate({
    passed: 999999,
    total: 1000000,
    failed: 0,
    skipped: 0,
    todo: 0,
  });
  assert.equal(vetoHuge.ok, false);
  assert.equal(vetoHuge.verdict, 'VETO');
  assert.equal(vetoHuge.passRate, 99.99);

  // VETO 3: fail > 0
  const vetoFail = evaluate19CatGate({
    passed: 19,
    total: 20,
    failed: 1,
    skipped: 0,
    todo: 0,
  });
  assert.equal(vetoFail.ok, false);
  assert.equal(vetoFail.verdict, 'VETO');
  assert.equal(vetoFail.exitCode, 1);
  assert.ok(vetoFail.vetoReasons.some((r) => /failed=1/i.test(r)));

  // VETO 4: skip > 0
  const vetoSkip = evaluate19CatGate({
    passed: 19,
    total: 20,
    failed: 0,
    skipped: 1,
    todo: 0,
  });
  assert.equal(vetoSkip.ok, false);
  assert.equal(vetoSkip.verdict, 'VETO');
  assert.equal(vetoSkip.exitCode, 1);
  assert.ok(vetoSkip.vetoReasons.some((r) => /skipped=1/i.test(r)));

  // VETO 5: todo > 0
  const vetoTodo = evaluate19CatGate({
    passed: 19,
    total: 20,
    failed: 0,
    skipped: 0,
    todo: 1,
  });
  assert.equal(vetoTodo.ok, false);
  assert.equal(vetoTodo.verdict, 'VETO');
  assert.equal(vetoTodo.exitCode, 1);
  assert.ok(vetoTodo.vetoReasons.some((r) => /todo=1/i.test(r)));

  // VETO 6: Missing 19th category in category report
  const vetoMissingCat = evaluate19CatGate({
    categories: allPassingCategories.slice(0, 18),
  });
  assert.equal(vetoMissingCat.ok, false);
  assert.equal(vetoMissingCat.verdict, 'VETO');
  assert.deepEqual(vetoMissingCat.missingCategories, ['Performance Test']);
});

test('[W11-19CAT-04] CLI prints valid 19/19 repo matrix and exits 1 when --report violates 100.00% gate', () => {
  const cliOk = spawnSync(process.execPath, [SCRIPT_PATH, '--strict'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(cliOk.status, 0, cliOk.stderr);
  assert.match(cliOk.stdout, /Matrix Coverage:\s+19\/19 COVERED \(100\.00%\)/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-w11-19cat-'));
  try {
    const vetoReportPath = path.join(tmpDir, 'report-9999.json');
    fs.writeFileSync(
      vetoReportPath,
      JSON.stringify({
        passRate: 99.99,
        passed: 9999,
        total: 10000,
        failed: 0,
        skipped: 1,
        todo: 0,
      }),
      'utf8'
    );

    const cliVeto = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--report', vetoReportPath, '--strict'],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.equal(cliVeto.status, 1);
    assert.match(cliVeto.stdout, /verdict=VETO/);
    assert.match(cliVeto.stderr, /Gate Veto Reasons/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
