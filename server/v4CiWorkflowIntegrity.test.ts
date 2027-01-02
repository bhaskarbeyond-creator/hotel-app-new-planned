import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  REQUIRED_CI_JOBS,
  inspectCiSecretLiterals,
  inspectReferencedFiles,
  inspectRequiredJobs,
  inspectYamlIndentationAndTabs,
  runCiWorkflowIntegrityCheck,
} from '../scripts/check-ci-workflow-integrity.mjs';

const ROOT = process.cwd();

function makeTempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-ci-yaml-test-'));
}

function writeFile(root: string, relPath: string, content: string) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function minimalValidCiYml() {
  return [
    'name: CI',
    'on:',
    '  push:',
    '    branches: [ main ]',
    'jobs:',
    '  verify:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: npx tsx --test server/server.test.ts',
    '  postgres16:',
    '    runs-on: ubuntu-latest',
    '    env:',
    '      PGPASSWORD: ci_test_password',
    '    steps:',
    '      - run: |',
    '          psql -f db/migrations/001_init.sql',
    '  e2e:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: npm run test:e2e',
    '',
  ].join('\n');
}

test('01. Rejects tab characters, odd YAML indentation, and unexpected indent jumps outside block scalars', () => {
  const valid = inspectYamlIndentationAndTabs(minimalValidCiYml());
  assert.equal(valid.ok, true);
  assert.equal(valid.tabLines.length, 0);
  assert.equal(valid.oddIndentLines.length, 0);

  // Tab character inside YAML triggers blocker
  const withTab = minimalValidCiYml().replace('      - run: npm run test:e2e', '\t- run: npm run test:e2e');
  const resTab = inspectYamlIndentationAndTabs(withTab);
  assert.equal(resTab.ok, false);
  assert.equal(resTab.tabLines.length, 1);

  // Odd 3-space indentation outside block scalar triggers blocker
  const withOddIndent = minimalValidCiYml().replace('    runs-on: ubuntu-latest', '   runs-on: ubuntu-latest');
  const resOdd = inspectYamlIndentationAndTabs(withOddIndent);
  assert.equal(resOdd.ok, false);
  assert.equal(resOdd.oddIndentLines.length, 1);
  assert.equal(resOdd.oddIndentLines[0].indent, 3);
});

test('02. Requires verify, postgres16, and e2e jobs with runs-on and steps cleanly', () => {
  const okRes = inspectRequiredJobs(minimalValidCiYml());
  assert.equal(okRes.ok, true);
  assert.deepEqual(okRes.missingJobs, []);

  // Removing e2e job fails cleanly
  const missingE2e = minimalValidCiYml().split('  e2e:')[0];
  const resMissing = inspectRequiredJobs(missingE2e);
  assert.equal(resMissing.ok, false);
  assert.deepEqual(resMissing.missingJobs, ['e2e']);

  // Duplicate verify job fails cleanly
  const duplicated = `${minimalValidCiYml()}\n  verify:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo dup\n`;
  const resDup = inspectRequiredJobs(duplicated);
  assert.equal(resDup.ok, false);
  assert.ok(resDup.blockers.some((b) => b.includes('Duplicate CI job "verify"')));
});

test('03. Flags broken db/migrations/*.sql and server/*.test.ts references on disk honestly', (t) => {
  const tmp = makeTempWorkspace();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  writeFile(tmp, 'db/migrations/001_init.sql', 'BEGIN; COMMIT;\n');
  writeFile(tmp, 'server/server.test.ts', 'import test from "node:test";\n');

  const ciWithBrokenPaths = [
    minimalValidCiYml(),
    '      - run: psql -f db/migrations/099_missing_migration.sql',
    '      - run: npx tsx --test server/nonExistentSuite.test.ts',
  ].join('\n');

  const refs = inspectReferencedFiles(ciWithBrokenPaths, tmp);
  assert.equal(refs.migrations.ok, false);
  assert.equal(refs.serverTests.ok, false);
  assert.deepEqual(
    refs.migrations.missing.map((m) => m.path),
    ['db/migrations/099_missing_migration.sql']
  );
  assert.deepEqual(
    refs.serverTests.missing.map((s) => s.path),
    ['server/nonExistentSuite.test.ts']
  );
  assert.equal(refs.blockers.length, 2);
});

test('04. Detects hardcoded secret literals in CI YAML while permitting CI test dummies & ${{ secrets.* }}', () => {
  const cleanRes = inspectCiSecretLiterals(minimalValidCiYml());
  assert.equal(cleanRes.ok, true);

  const syntheticGhp = ['ghp_', 'SynthSecretValue12345'].join('');
  const syntheticSk = ['sk_', 'live_', 'SynthKey99999'].join('');
  const dirtyYaml = [
    'jobs:',
    '  verify:',
    '    env:',
    `      GH_TOKEN: ${syntheticGhp}`,
    `      STRIPE_KEY: ${syntheticSk}`,
    '      SAFE_KEY: ${{ secrets.STRIPE_KEY }}',
    '      POSTGRES_PASSWORD: real_prod_password_leak',
  ].join('\n');

  const dirtyRes = inspectCiSecretLiterals(dirtyYaml);
  assert.equal(dirtyRes.ok, false);
  assert.equal(dirtyRes.findings.length, 3);
  assert.ok(dirtyRes.blockers.some((b) => b.includes('GitHub classic PAT')));
  assert.ok(dirtyRes.blockers.some((b) => b.includes('Stripe live key')));
  assert.ok(dirtyRes.blockers.some((b) => b.includes('POSTGRES_PASSWORD')));
});

test('05. Real .github/workflows/ci.yml passes structural, job, path, and secret checks and reports unwired disk coverage honestly', (t) => {
  const report = runCiWorkflowIntegrityCheck(ROOT);

  t.diagnostic(`CI lines checked: ${report.summary.totalLines}`);
  t.diagnostic(`Required jobs present: ${REQUIRED_CI_JOBS.join(', ')}`);
  t.diagnostic(
    `Referenced db/migrations/*.sql: ${report.summary.referencedMigrationsCount} (missing=${report.summary.missingMigrationsCount})`
  );
  t.diagnostic(
    `Referenced server/*.test.ts: ${report.summary.referencedServerTestsCount} (missing=${report.summary.missingServerTestsCount})`
  );
  t.diagnostic(
    `Unwired disk migrations (${report.checks.migrations.unreferencedOnDisk.length}): ${report.checks.migrations.unreferencedOnDisk.join(', ') || 'NONE'}`
  );
  t.diagnostic(
    `Unwired server test files: ${report.checks.serverTests.unreferencedOnDisk.length}`
  );

  // Real CI workflow assertions (honest reporting — if any broken ref exists in ci.yml this fails loudly)
  assert.equal(report.checks.yamlStructure.ok, true, report.checks.yamlStructure.blockers.join('; '));
  assert.equal(report.summary.tabLineCount, 0);
  assert.equal(report.summary.oddIndentCount, 0);

  assert.equal(report.checks.jobs.ok, true, report.checks.jobs.blockers.join('; '));
  assert.deepEqual(report.checks.jobs.missingJobs, []);

  assert.equal(report.checks.migrations.ok, true, `Broken migration refs: ${JSON.stringify(report.checks.migrations.missing)}`);
  assert.equal(report.summary.missingMigrationsCount, 0);
  assert.ok(report.summary.referencedMigrationsCount >= 35);

  assert.equal(report.checks.serverTests.ok, true, `Broken server test refs: ${JSON.stringify(report.checks.serverTests.missing)}`);
  assert.equal(report.summary.missingServerTestsCount, 0);
  assert.ok(report.summary.referencedServerTestsCount >= 41);

  assert.equal(report.checks.secrets.ok, true, report.checks.secrets.blockers.join('; '));
  assert.equal(report.summary.secretFindingsCount, 0);

  // Zero silent omission, in BOTH directions.
  //
  // This assertion used to demand the opposite: it pinned 034_v4_08h3_settings_governance.sql as "genuinely
  // unwired". That was a false negative in the checker, not a gap in CI — the checker matched literal
  // `db/migrations/<file>.sql` strings only, so it could not see that ci.yml applies the whole 034-038 range
  // through a shell glob (`for prefix in 034 035 036 037 038; do files=(db/migrations/${prefix}*.sql ...)`,
  // ci.yml:292). Verified empirically: a fresh database built solely from scripts/ci-apply-database.sh
  // contains `governance_setting_proposals` and `governance_evidence_events`, both with RLS enabled AND forced,
  // `app_runtime` holding INSERT but not UPDATE, and the migration applies twice without error.
  //
  // So the honest expectation is now: 034 must be recognised as glob-covered and must NOT be listed as
  // unwired. A test that defends a stale tooling artifact would have made the next reader re-wire a migration
  // that is already wired.
  const unwired = report.checks.migrations.unreferencedOnDisk;
  const globCovered = report.checks.migrations.globCoveredOnDisk ?? [];
  assert.ok(
    !unwired.includes('db/migrations/034_v4_08h3_settings_governance.sql'),
    `034_v4_08h3_settings_governance.sql is applied by the 034* prefix glob; listing it as unwired is a false negative: ${unwired.join(', ')}`
  );
  assert.ok(
    globCovered.includes('db/migrations/034_v4_08h3_settings_governance.sql'),
    'the checker must attribute 034 to prefix-glob coverage rather than drop it silently'
  );
  assert.deepEqual(
    [...new Set([...unwired, ...globCovered])].sort(),
    [...unwired, ...globCovered].sort(),
    'a migration cannot be both unwired and glob-covered'
  );
  // Prefix detection must be driven by the loop body, not by the mere mention of a prefix anywhere.
  assert.deepEqual(report.checks.migrations.globPrefixes, ['034', '035', '036', '037', '038']);
  assert.equal(report.ok, true);
});

test('06. CLI entrypoint scripts/check-ci-workflow-integrity.mjs --json succeeds and emits valid JSON report', () => {
  const proc = spawnSync(process.execPath, ['scripts/check-ci-workflow-integrity.mjs', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });

  assert.equal(proc.status, 0);
  assert.equal(proc.stderr, '');
  const parsed = JSON.parse(proc.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.summary.missingMigrationsCount, 0);
  assert.equal(parsed.summary.missingServerTestsCount, 0);
  assert.equal(parsed.summary.requiredJobsFound, 3);
});
