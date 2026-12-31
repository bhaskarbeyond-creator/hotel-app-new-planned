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
