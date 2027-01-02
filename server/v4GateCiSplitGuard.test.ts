/**
 * [V4-GATE-SPLIT] Guards the aggregate V4 contract gate wiring in .github/workflows/ci.yml.
 *
 * The gate runs TWICE, once per PostgreSQL privilege context, because the corpus contains suites that
 * require owner DDL rights and suites that require the runtime role to be least-privilege. Each run
 * excludes exactly the suites that need the OTHER context. That is only honest if the exclusions are
 * complementary — otherwise a suite silently runs in no job at all, which is the exact blind spot this
 * wiring was added to close.
 *
 * These tests are static analysis over ci.yml + the runner's own discovery, so they need no database and
 * fail closed if the workflow drifts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { discoverV4ContractTests } from '../scripts/run-all-v4-contract-tests.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CI = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
const ALL_SUITES = discoverV4ContractTests(ROOT);

interface GateInvocation {
  line: number;
  excludes: string[];
  allowSkips: string[];
  ownerDsn: boolean;
}

/**
 * Collect each `node scripts/run-all-v4-contract-tests.mjs ...` invocation, following shell line
 * continuations, and record whether the enclosing step overrides DATABASE_URL to the owner DSN.
 */
function findGateInvocations(): GateInvocation[] {
  const lines = CI.split('\n');
  const found: GateInvocation[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/node\s+scripts\/run-all-v4-contract-tests\.mjs/.test(lines[i])) continue;
    const excludes: string[] = [];
    const allowSkips: string[] = [];
    let j = i;
    for (; j < lines.length; j++) {
      const l = lines[j];
      for (const m of l.matchAll(/--exclude\s+(\S+)/g)) excludes.push(m[1]);
      for (const m of l.matchAll(/--allow-skip\s+'([^']+)'/g)) allowSkips.push(m[1]);
      if (!l.trimEnd().endsWith('\\')) break;
    }
    // Walk back over the step's own env: block to see if DATABASE_URL is overridden for this step.
    let ownerDsn = false;
    for (let k = i; k >= 0 && k > i - 40; k--) {
      if (/^\s*-\s+name:/.test(lines[k])) {
        ownerDsn = lines.slice(k, i).some((x) => /^\s*DATABASE_URL:.*PGPASSWORD/.test(x));
        break;
      }
    }
    found.push({ line: i + 1, excludes, allowSkips, ownerDsn });
  }
  return found;
}

const INVOCATIONS = findGateInvocations();
const RUN_A = INVOCATIONS.find((inv) => !inv.ownerDsn);
const RUN_B = INVOCATIONS.find((inv) => inv.ownerDsn);

test('[V4-GATE-SPLIT-01] ci.yml invokes the aggregate gate exactly twice, once per privilege context', () => {
  assert.equal(INVOCATIONS.length, 2, `expected 2 gate invocations, found ${INVOCATIONS.length}`);
  assert.ok(RUN_A, 'no least-privilege (job-default app_runtime) gate invocation found');
  assert.ok(RUN_B, 'no owner-DATABASE_URL gate invocation found');
  // The runtime pass must inherit the job default DSN (app_runtime), never an owner override.
  assert.match(CI, /DATABASE_URL:\s*postgresql:\/\/app_runtime:/, 'job default DATABASE_URL is not app_runtime');
});

test('[V4-GATE-SPLIT-02] every excluded suite is a real discovered suite (no stale/typo exclusions)', () => {
  for (const inv of INVOCATIONS) {
    for (const ex of inv.excludes) {
      assert.ok(ALL_SUITES.includes(ex), `excluded suite is not discovered by the runner: ${ex}`);
    }
  }
});

test('[V4-GATE-SPLIT-03] COMPLETENESS: every discovered suite runs in at least one gate invocation', () => {
  assert.ok(RUN_A && RUN_B);
  const covered = new Set([...ALL_SUITES.filter((s) => !RUN_A.excludes.includes(s) && !RUN_B.excludes.includes(s)),
    ...ALL_SUITES.filter((s) => !RUN_A.excludes.includes(s)),
    ...ALL_SUITES.filter((s) => !RUN_B.excludes.includes(s))]);
  const dropped = ALL_SUITES.filter((s) => !covered.has(s));
  assert.deepEqual(dropped, [], `suites excluded from BOTH gate runs would never execute: ${dropped.join(', ')}`);
});

test('[V4-GATE-SPLIT-04] the two exclusion sets are disjoint (a suite never runs in the wrong privilege context only)', () => {
  assert.ok(RUN_A && RUN_B);
  const overlap = RUN_A.excludes.filter((s) => RUN_B.excludes.includes(s));
  assert.deepEqual(overlap, [], `excluded by both runs: ${overlap.join(', ')}`);
});

test('[V4-GATE-SPLIT-05] documented skips are real test titles and their suite runs in the other pass', () => {
  assert.ok(RUN_A);
  assert.ok(RUN_B);
  const suiteSources = fs
    .readdirSync(path.join(ROOT, 'server'))
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => [f, fs.readFileSync(path.join(ROOT, 'server', f), 'utf8')] as const);
  for (const name of RUN_A.allowSkips) {
    const defining = suiteSources.filter(([, src]) => src.includes(name)).map(([f]) => `server/${f}`);
    assert.ok(defining.length > 0, `allowlisted skip is not a test title defined anywhere: ${name}`);
    // The suite that defines it must actually execute (and therefore not skip) in the owner pass.
    assert.ok(
      defining.every((d) => !RUN_B.excludes.includes(d)),
      `allowlisted skip's suite ${defining.join(',')} is also excluded from the owner pass, so the skip is real coverage loss`
    );
  }
  // The owner pass must be zero-skip: it is the run that proves those tests do execute somewhere.
  assert.deepEqual(RUN_B.allowSkips, [], 'owner gate pass must not allowlist any skip');
});

test('[V4-GATE-SPLIT-06] both passes hard-fail the job on any non-zero fail/todo/cancelled counter', () => {
  for (const tag of ['GATE-A', 'GATE-B']) {
    const idx = CI.indexOf(`${tag} FAILURE REASONS`);
    assert.ok(idx > -1, `${tag} does not print failure reasons on a non-ok summary`);
    const window = CI.slice(idx, idx + 400);
    assert.match(window, /process\.exit\(1\)/, `${tag} does not exit non-zero`);
  }
  assert.match(CI, /j\.fail !== 0 \|\| j\.todo !== 0 \|\| j\.cancelled !== 0/, 'counters not asserted');
  // Run B must additionally forbid skips, which is what makes [V4-GATE-SPLIT-05] meaningful.
  assert.match(CI, /j\.cancelled !== 0 \|\| j\.skipped !== 0/, 'owner pass does not forbid skips');
});
