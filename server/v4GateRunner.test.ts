import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  discoverV4ContractTests,
  runAllV4ContractTests,
  verifyGateSummaryDigest,
} from '../scripts/run-all-v4-contract-tests.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RUNNER_CLI = path.join(ROOT, 'scripts', 'run-all-v4-contract-tests.mjs');

function writeSuite(dir: string, name: string, code: string): void {
  const full = path.join(dir, 'server', name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, code, 'utf8');
}

test('[PACK-W49-01] CLI discovers all v4*.test.ts suites, enforces 0 fail/skip/todo, and signs tamper-evident JSON summary', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w49-pass-'));
  try {
    writeSuite(
      tmpDir,
      'v4SampleA.test.ts',
      `import assert from 'node:assert/strict'; import test from 'node:test';
       test('sample A passes', () => { assert.equal(1 + 1, 2); });\n`
    );
    writeSuite(
      tmpDir,
      'v4SampleB.test.ts',
      `import assert from 'node:assert/strict'; import test from 'node:test';
       test('sample B passes', () => { assert.ok(true); });\n`
    );
    // Ignored non-v4 file
    writeSuite(
      tmpDir,
      'otherUnrelated.test.ts',
      `import test from 'node:test'; test('ignored', () => { throw new Error('should not run'); });\n`
    );

    const proc = spawnSync(process.execPath, [RUNNER_CLI, '--root', tmpDir], {
      cwd: ROOT,
      encoding: 'utf8',
    });

    assert.equal(proc.status, 0, `Expected exit 0, got ${proc.status}: ${proc.stderr}`);
    const summary = JSON.parse(proc.stdout);
    assert.equal(summary.ok, true);
    assert.equal(summary.suiteCount, 2);
    assert.deepEqual(summary.suites, ['server/v4SampleA.test.ts', 'server/v4SampleB.test.ts']);
    assert.equal(summary.tests, 2);
    assert.equal(summary.pass, 2);
    assert.equal(summary.fail, 0);
    assert.equal(summary.skipped, 0);
    assert.equal(summary.todo, 0);
    assert.equal(typeof summary.durationMs, 'number');
    assert.equal(summary.digestAlgorithm, 'sha256');
    assert.equal(verifyGateSummaryDigest(summary), true);

    // Tamper detection: changing any counter invalidates summarySha256
    assert.equal(verifyGateSummaryDigest({ ...summary, skipped: 1 }), false);
    assert.equal(verifyGateSummaryDigest({ ...summary, pass: 1 }), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[PACK-W49-02] Fails closed (exit 1) on failures, todos, or unallowlisted skips; permits explicit allowlisted skips', () => {
  // 1. Failing test -> exit 1
  const failDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w49-fail-'));
  try {
    writeSuite(
      failDir,
      'v4Fail.test.ts',
      `import assert from 'node:assert/strict'; import test from 'node:test';
       test('broken test', () => { assert.equal(1, 2); });\n`
    );
    const proc = spawnSync(process.execPath, [RUNNER_CLI, '--root', failDir], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(proc.status, 1);
    const summary = JSON.parse(proc.stdout);
    assert.equal(summary.ok, false);
    assert.equal(summary.fail, 1);
    assert.equal(verifyGateSummaryDigest(summary), true);
  } finally {
    fs.rmSync(failDir, { recursive: true, force: true });
  }

  // 2. Unallowlisted skip -> exit 1; allowlisted skip -> exit 0
  const skipDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w49-skip-'));
  try {
    writeSuite(
      skipDir,
      'v4Skip.test.ts',
      `import assert from 'node:assert/strict'; import test from 'node:test';
       test('normal test', () => { assert.ok(true); });
       test('optional allowlisted check', { skip: 'external pg absent' }, () => {});\n`
    );
    const blockedProc = spawnSync(process.execPath, [RUNNER_CLI, '--root', skipDir], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(blockedProc.status, 1);
    const blockedSummary = JSON.parse(blockedProc.stdout);
    assert.equal(blockedSummary.ok, false);
    assert.equal(blockedSummary.skipped, 1);
    assert.deepEqual(blockedSummary.unallowlistedSkips, ['optional allowlisted check']);

    const allowedProc = spawnSync(
      process.execPath,
      [RUNNER_CLI, '--root', skipDir, '--allow-skip', 'optional allowlisted check'],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.equal(allowedProc.status, 0);
    const allowedSummary = JSON.parse(allowedProc.stdout);
    assert.equal(allowedSummary.ok, true);
    assert.equal(allowedSummary.skipped, 1);
    assert.deepEqual(allowedSummary.unallowlistedSkips, []);
    assert.equal(verifyGateSummaryDigest(allowedSummary), true);
  } finally {
    fs.rmSync(skipDir, { recursive: true, force: true });
  }

  // 3. TODO test -> always exit 1
  const todoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w49-todo-'));
  try {
    writeSuite(
      todoDir,
      'v4Todo.test.ts',
      `import test from 'node:test';
       test('unfinished check', { todo: true }, () => {});\n`
    );
    const todoProc = spawnSync(process.execPath, [RUNNER_CLI, '--root', todoDir], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(todoProc.status, 1);
    const todoSummary = JSON.parse(todoProc.stdout);
    assert.equal(todoSummary.ok, false);
    assert.equal(todoSummary.todo, 1);
  } finally {
    fs.rmSync(todoDir, { recursive: true, force: true });
  }
});

test('[PACK-W49-03] Full repository discovery includes all v4 suites and runs cleanly with 0 fail, 0 skip, 0 todo', () => {
  const discovered = discoverV4ContractTests(ROOT);
  assert.ok(discovered.length >= 21);
  assert.ok(discovered.includes('server/v4GateRunner.test.ts'));
  assert.ok(discovered.includes('server/v4SafetySosContract.test.ts'));
  assert.ok(discovered.includes('server/v4AgencyCompliance.test.ts'));
  assert.ok(discovered.includes('server/v4NotificationContract.test.ts'));

  // Guard against spawning nested full-repo runs when invoked as a child of the CLI runner
  if (process.env.V4_GATE_RUNNER_CHILD !== '1') {
    const pgAllowlistedSkips = process.env.DATABASE_URL?.trim()
      ? []
      : [
          '[V4-09C-PG16-01] Migration 037_batch2.sql live PG16 idempotency & FORCE RLS verification',
          '[V4-09B-PG16-01] Real PG16: rejects cohort_size=3 & denominator<5 & numerator>denominator CHECKs, denies UPDATE/DELETE/TRUNCATE for app_runtime, and blocks cross-tenant FORCE RLS reads',
          "[W70-PG16-3B] concurrent MAX()+1 revisions: 30 parallel writers -> 0 23505, dense 1..30",
          "[W70-PG16-3C] concurrent preference versions per worker: 30 parallel writers -> 0 23505, dense 1..30",
          "[W70-PG16-3A] headcount cap: cap=5, 30 parallel assignments -> exactly 5 succeed, 0 over-allocation, 0 23505",
          "[W94-PG16] waveE commercial: cookie GET 200, Bearer GET 200, missing/invalid 401, cookie mutation CSRF/Origin enforced",
          "[W94-PG16] waveE commercial: revoked Bearer session -> 401 and WORKER still denied (no role widening)",
          "[W94-PG16] waveE commercial: cross-tenant isolation (tenant-B ADMIN cannot read tenant-A list rows)",
          "[W94-PG16] waveF governance: cookie GET 200, Bearer GET 200, missing/invalid 401, cookie mutation CSRF/Origin enforced",
          "[W94-PG16] waveF governance: revoked Bearer session -> 401 and WORKER still denied (no role widening)",
          "[W94-PG16] waveF governance: cross-tenant isolation (tenant-B ADMIN cannot read tenant-A list rows)",
          "[W94-PG16] waveD trust: cookie GET 200, Bearer GET 200, missing/invalid 401, cookie mutation CSRF/Origin enforced",
          "[W94-PG16] waveD trust: revoked Bearer session -> 401 and WORKER still denied (no role widening)",
          "[W94-PG16] waveD trust: cross-tenant isolation (tenant-B ADMIN cannot read tenant-A list rows)",
          "[W94-PG16] waveF cross-tenant: a template seeded by tenant A is invisible to tenant B",
          "[W96-PG16] waveJ finance-reports: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401",
          "[W96-PG16] waveL ops-views: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401",
          "[W96-PG16] waveM readiness-views: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401",
          "[W96-PG16] waveN final-views: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401",
          "[W96-PG16] waveO onboarding: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401",
          "[W96-PG16] waveP core-ops: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401",
          "[W96-PG16] waveR shell auth: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401",
          "[W96-PG16] waveX team-lead opt-in: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401",
          "[W96-PG16] waveX role allowlist still enforced after migration (cookie GET opt-in by WORKER allowed, unknown cookie 401)",
          "[W96-PG16] waveR OTP routes stay pre-auth reachable (no 401 without a session)",
          "[W96-PG16] pilot-ops worker-kyc accepts a valid idempotencyKey and rejects a PII-bearing one",
          "[W80-M-08] real PG16: authenticated WORKER on /api/v1/final-ops/worker/overview is router-owned (mount closed the 404 catch)",
          "[W80-M-09] real PG16: authenticated ADMIN summary is mounted and returns live response",
          "[PACK-W154-L0] live target really is PostgreSQL 16.x (server_version_num target guard)",
          "[PACK-W154-L1] live 033i_ + 033j_ double-apply replay succeeds with 0 errors",
          "[PACK-W154-L2] live FORCE ROW LEVEL SECURITY blocks Tenant A from reading / updating Tenant B",
          "[PACK-W154-L3] live worker_fee_paise = 0 CHECK rejects every non-zero fee insert",
          "[PACK-W154-L4] live append-only ledger trigger rejects UPDATE and DELETE on gm25_event_ledger_chain",
          "[PACK-W154-L5] live composite tenant-scoped UNIQUE constraints are enforced and tenant-scoped",
          "[PACK-W154-L6] live rollback-only harness leaves zero residue after the run",
          "[W56-MHC-04] Real PG16: standby_callout_batches CHECK (requested_headcount BETWEEN 1 AND 500) & trigger contract",
          '[PENDING-AGENCY-PG16-01] Runtime pool is app_runtime, non-superuser, non-BYPASSRLS',
          '[PENDING-AGENCY-PG16-02] AGENCY dispatch board executes and is scoped to the agency assignments',
          '[PENDING-AGENCY-PG16-03] AGENCY dispatch transport executes and returns only own-worker alerts',
          '[PENDING-AGENCY-PG16-04] AGENCY dispatch reports executes and joins bookings for titles',
          '[PENDING-AGENCY-PG16-05] AGENCY vault PF/ESIC, licences, insurance each return only their doc types and own docs',
          '[PENDING-AGENCY-PG16-06] AGENCY settlements summary returns exact BigInt paise totals and ₹0 worker fee',
          '[PENDING-AGENCY-PG16-07] ADMIN vendor-docs executes tenant-wide and AGENCY is denied',
          '[PENDING-AGENCY-PG16-08] Tenant B admin sees only tenant B data on every route it may call',
          '[PENDING-AGENCY-PG16-09] Keyset cursor paging executes on all 8 routes with correct parameter binding',
          '[PENDING-AGENCY-PG16-10] Cross-route cursor replay is rejected before SQL runs',
          '[PENDING-AGENCY-PG16-11] Database rows stay restricted: app_runtime sees no cross-tenant rows when tenant GUC is unset',
          '[PENDING-PG16] 14 mounted read endpoints: durable auth, PG16/RLS, populated 401/403/200, privacy, precision and keyset isolation',
          '[V4-BPM-T10-R5] live catalogue: canonical names absent and queue index present',
          // 034c shift-close integrity proofs (server/v4ShiftCloseIntegrity.pg16.test.ts): each one opens a
          // real PG16 connection, so they skip without a DSN. `summary.skipped` is asserted to equal this
          // list's length below, and the list is EMPTY whenever DATABASE_URL is present — i.e. in the
          // postgres16 job any one of these skipping still fails the gate.
          '[034c-01] finance_shift_closes carries UNIQUE (tenant_id, id)',
          '[034c-02] composite FK exists and is RESTRICT on both delete and update (never CASCADE)',
          '[034c-03] the FK-supporting index exists',
          '[034c-04/05/06/07] live insert behaviour: cross-tenant and dangling rejected, valid and NULL accepted',
          '[034c-08/09] RESTRICT is real and the UNIQUE is enforced',
          '[034c-10] RLS posture on both tables is unchanged by 034c',
        ];
    const { summary } = runAllV4ContractTests({
      rootDir: ROOT,
      excludeSuites: ['server/v4GateRunner.test.ts'],
      allowlistedSkips: pgAllowlistedSkips,
    });
    assert.equal(summary.ok, true, `V4 suites failed: ${summary.failureReasons.join(', ')}`);
    assert.equal(summary.fail, 0);
    assert.equal(summary.skipped, pgAllowlistedSkips.length);
    assert.equal(summary.todo, 0);
    assert.ok(summary.tests >= 60);
    assert.equal(verifyGateSummaryDigest(summary), true);
  }

  const cliSrc = fs.readFileSync(RUNNER_CLI, 'utf8');
  assert.equal(/\bSYSTEM\b/.test(cliSrc), false);
  assert.equal(new RegExp(`(?:^|[\\s"'\`])${'da'}rk:[a-zA-Z0-9_[\\]#/.-]+`).test(cliSrc), false);
  assert.equal(new RegExp(['vizag', 'pilot'].join('\\s+'), 'i').test(cliSrc), false);
});
