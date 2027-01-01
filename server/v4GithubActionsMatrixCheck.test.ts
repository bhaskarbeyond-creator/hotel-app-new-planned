import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inspectCiWorkflowFile,
  inspectGithubActionsMatrix,
} from './v4GithubActionsMatrixCheck';

function buildCanonicalStrictCiYaml(): string {
  return [
    'name: CI',
    'on:',
    '  push:',
    '    branches: [ main ]',
    'jobs:',
    '  verify:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v5',
    '      - uses: actions/setup-node@v5',
    '        with:',
    "          node-version: '22'",
    '      - run: npm ci',
    '      - run: npx tsc --noEmit',
    '      - run: npx tsx --test server/v4StaticSecurityAudit.test.ts',
    '      - run: npm run build',
    '  postgres16:',
    '    runs-on: ubuntu-latest',
    '    services:',
    '      postgres:',
    '        image: postgres:16',
    '        env:',
    '          POSTGRES_PASSWORD: ci_test_password',
    '    steps:',
    '      - uses: actions/checkout@v5',
    '      - uses: actions/setup-node@v5',
    '        with:',
    '          node-version: 22',
    '      - run: npm ci',
    '      - run: |',
    '          npm run db:migrate',
    '          npm run db:migrate',
    '      - run: |',
    '          psql -f db/rollback.sql',
    '          npm run db:migrate',
    '  e2e:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v5',
    '      - uses: actions/setup-node@v5',
    '        with:',
    "          node-version: '22'",
    '      - run: npm ci',
    '      - run: npm run test:e2e',
    '',
  ].join('\n');
}

test('1. Passes cleanly on canonical strict CI YAML with verify, postgres16, e2e, pins, db:migrate double-apply/rollback/remigrate, and static audit test', () => {
  const report = inspectGithubActionsMatrix(buildCanonicalStrictCiYaml(), {
    requireDbMigrateCommand: true,
    requireStaticSecurityAuditTest: true,
  });

  assert.equal(report.ok, true, JSON.stringify(report.violations));
  assert.deepEqual(report.missingJobs, []);
  assert.deepEqual(report.jobsFound, ['verify', 'postgres16', 'e2e']);
  assert.deepEqual(report.nodeVersions, ['22', '22', '22']);
  assert.deepEqual(report.postgresImages, ['postgres:16']);
  assert.equal(report.migrationProfile.usesDbMigrateScript, true);
  assert.equal(report.migrationProfile.hasDoubleApply, true);
  assert.equal(report.migrationProfile.hasRollback, true);
  assert.equal(report.migrationProfile.hasRemigrateAfterRollback, true);
  assert.equal(report.gates.hasTscNoEmit, true);
  assert.equal(report.gates.hasNpmRunBuild, true);
  assert.equal(report.gates.hasStaticSecurityAuditTest, true);
});

test('2. Fails closed when a required job is missing, duplicated, or Node/Postgres version is unpinned or downgraded', () => {
  const missingE2e = buildCanonicalStrictCiYaml().split('  e2e:')[0];
  const rMissing = inspectGithubActionsMatrix(missingE2e);
  assert.equal(rMissing.ok, false);
  assert.deepEqual(rMissing.missingJobs, ['e2e']);
  assert.ok(rMissing.violations.some((v) => v.code === 'MISSING_REQUIRED_JOB'));

  const badPins = buildCanonicalStrictCiYaml()
    .replace("node-version: '22'", "node-version: 'latest'")
    .replace('image: postgres:16', 'image: postgres:15');
  const rPins = inspectGithubActionsMatrix(badPins);
  assert.equal(rPins.ok, false);
  assert.ok(rPins.violations.some((v) => v.code === 'UNPINNED_NODE_VERSION'));
  assert.ok(rPins.violations.some((v) => v.code === 'INVALID_POSTGRES_VERSION'));

  const dupJob = `${buildCanonicalStrictCiYaml()}\n  verify:\n    runs-on: ubuntu-latest\n`;
  const rDup = inspectGithubActionsMatrix(dupJob);
  assert.equal(rDup.ok, false);
  assert.ok(rDup.violations.some((v) => v.code === 'DUPLICATE_JOB'));
});

test('3. Enforces migration double-apply, rollback, and clean re-migrate after rollback', () => {
  // Remove second db:migrate -> missing double-apply
  const singleApply = buildCanonicalStrictCiYaml().replace(
    '          npm run db:migrate\n          npm run db:migrate',
    '          npm run db:migrate',
  );
  const rSingle = inspectGithubActionsMatrix(singleApply, { requireDbMigrateCommand: true });
  assert.equal(rSingle.ok, false);
  assert.equal(rSingle.migrationProfile.hasDoubleApply, false);
  assert.ok(rSingle.violations.some((v) => v.code === 'MISSING_DOUBLE_APPLY'));

  // Remove re-migrate after rollback -> fails MISSING_REMIGRATE
  const noRemigrate = buildCanonicalStrictCiYaml().replace(
    '          psql -f db/rollback.sql\n          npm run db:migrate',
    '          psql -f db/rollback.sql',
  );
  const rNoRemig = inspectGithubActionsMatrix(noRemigrate, { requireDbMigrateCommand: true });
  assert.equal(rNoRemig.ok, false);
  assert.equal(rNoRemig.migrationProfile.hasRollback, true);
  assert.equal(rNoRemig.migrationProfile.hasRemigrateAfterRollback, false);
  assert.ok(rNoRemig.violations.some((v) => v.code === 'MISSING_REMIGRATE'));
});

test('4. Rejects workflows missing tsc --noEmit, npm run build, or v4StaticSecurityAudit.test.ts', () => {
  const missingTsc = buildCanonicalStrictCiYaml().replace('npx tsc --noEmit', 'echo skipped');
  assert.ok(
    inspectGithubActionsMatrix(missingTsc).violations.some((v) => v.code === 'MISSING_TSC_CHECK'),
  );

  const missingBuild = buildCanonicalStrictCiYaml().replace('npm run build', 'echo skipped');
  assert.ok(
    inspectGithubActionsMatrix(missingBuild).violations.some((v) => v.code === 'MISSING_BUILD_STEP'),
  );

  const missingSecTest = buildCanonicalStrictCiYaml().replace(
    'npx tsx --test server/v4StaticSecurityAudit.test.ts',
    'echo skipped',
  );
  assert.ok(
    inspectGithubActionsMatrix(missingSecTest, { requireStaticSecurityAuditTest: true }).violations.some(
      (v) => v.code === 'MISSING_STATIC_SECURITY_TEST',
    ),
  );
});

test('5. Fails closed on failure suppression (continue-on-error: true and || true on build/test commands)', () => {
  const withContinueOnError = buildCanonicalStrictCiYaml().replace(
    '      - run: npm run test:e2e',
    '      - continue-on-error: true\n        run: npm run test:e2e',
  );
  const r1 = inspectGithubActionsMatrix(withContinueOnError);
  assert.equal(r1.ok, false);
  assert.equal(r1.gates.hasContinueOnErrorTrue, true);
  assert.ok(r1.violations.some((v) => v.code === 'FAILURE_SUPPRESSION_DETECTED'));

  const withPipeTrue = buildCanonicalStrictCiYaml().replace(
    'npx tsc --noEmit',
    'npx tsc --noEmit || true',
  );
  const r2 = inspectGithubActionsMatrix(withPipeTrue);
  assert.equal(r2.ok, false);
  assert.equal(r2.gates.suppressedCommands.length, 1);
  assert.ok(r2.violations.some((v) => v.code === 'FAILURE_SUPPRESSION_DETECTED'));
});

test('6. Rejects hardcoded secret literals while permitting ${{ secrets.* }} and CI dummy passwords', () => {
  const synthGhp = ['ghp_', 'UnitTestLeakedToken987654'].join('');
  const synthRzp = ['rzp_live_', 'UnitTestSecret998877'].join('');
  const leaky = buildCanonicalStrictCiYaml()
    .replace('ci_test_password', 'prod_db_password_leak_9911')
    .replace(
      '      - run: npm run build',
      `      - env:\n          GH: ${synthGhp}\n          RZP: ${synthRzp}\n          OK_SECRET: \${{ secrets.PROD_KEY }}\n        run: npm run build`,
    );

  const report = inspectGithubActionsMatrix(leaky);
  assert.equal(report.ok, false);
  assert.equal(report.gates.secretFindings.length, 3);
  assert.ok(report.violations.some((v) => v.code === 'SECRET_LITERAL_DETECTED'));
});

test('7. Audits real .github/workflows/ci.yml on disk and surfaces current psql/static-audit delta honestly', () => {
  // Check baseline repository posture without masking current snapshot differences
  const repoBaseline = inspectCiWorkflowFile(process.cwd(), {
    requireDbMigrateCommand: false,
    requireStaticSecurityAuditTest: false,
  });

  assert.equal(repoBaseline.ok, true, JSON.stringify(repoBaseline.violations));
  assert.deepEqual(repoBaseline.missingJobs, []);
  // Real ci.yml pins the stricter patch-level image postgres:16.16 (16 family, never latest).
  assert.deepEqual(repoBaseline.postgresImages, ['postgres:16.16']);
  assert.equal(repoBaseline.migrationProfile.hasForwardMigrate, true);
  assert.equal(repoBaseline.migrationProfile.hasDoubleApply, true);
  assert.equal(repoBaseline.migrationProfile.hasRollback, true);
  assert.equal(repoBaseline.migrationProfile.hasRemigrateAfterRollback, true);
  assert.equal(repoBaseline.gates.hasTscNoEmit, true);
  assert.equal(repoBaseline.gates.hasNpmRunBuild, true);
  assert.equal(repoBaseline.gates.hasContinueOnErrorTrue, false);
  assert.deepEqual(repoBaseline.gates.suppressedCommands, []);
  assert.deepEqual(repoBaseline.gates.secretFindings, []);

  // Strict check surfaces cleanly that `db:migrate` script & `v4StaticSecurityAudit.test.ts` are not yet wired into ci.yml
  const strictCheck = inspectCiWorkflowFile(process.cwd(), {
    requireDbMigrateCommand: true,
    requireStaticSecurityAuditTest: true,
  });
  assert.equal(strictCheck.ok, false);
  assert.ok(strictCheck.violations.some((v) => v.code === 'MISSING_DB_MIGRATE_SCRIPT'));
  assert.ok(strictCheck.violations.some((v) => v.code === 'MISSING_STATIC_SECURITY_TEST'));
});

test('8. Rejects empty YAML input and tab indentation fail-closed', () => {
  const emptyReport = inspectGithubActionsMatrix('   \n  ');
  assert.equal(emptyReport.ok, false);
  assert.equal(emptyReport.violations[0]?.code, 'INVALID_YAML_INPUT');

  const tabbed = buildCanonicalStrictCiYaml().replace('      - run: npm ci', '\t- run: npm ci');
  const tabReport = inspectGithubActionsMatrix(tabbed);
  assert.equal(tabReport.ok, false);
  assert.ok(tabReport.violations.some((v) => v.code === 'YAML_SYNTAX_ERROR'));
});
