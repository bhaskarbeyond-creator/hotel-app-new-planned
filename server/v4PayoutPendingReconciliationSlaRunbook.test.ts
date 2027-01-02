/**
 * [PENDING-RECON-SLA-RUNBOOK] CPO #010 follow-up: the non-terminal PENDING_RECONCILIATION state must
 * have an owner in the alert catalogue, and that catalogue must be pinned to the code that emits it.
 *
 * Why this exists: 96d7e31 (CPO #010, ChatGPT Researcher veto of ffd057d) re-routed the
 * `uq_payout_outbox_norm_utr` 23505 from immutable DEAD_LETTER to non-terminal PENDING_RECONCILIATION,
 * because 001_atithi_v14.sql:689 freezes terminal rows and server/webhooks.ts:285 only settles
 * `status NOT IN ('SUCCEEDED','DEAD_LETTER')`. The trade-off is deliberate but it moves the row out of
 * EVERY existing alert: ALT-DBT-QUARANTINE watches `[SUBMISSION_UNKNOWN_QUARANTINED]` DEAD_LETTER
 * transitions, and ALT-DBT-SLA only watched `PENDING / RETRY_WAIT`. Before this commit an unresolved
 * provider-confirmed payout (money may already have moved) was invisible to on-call.
 *
 * These tests are cross-file drift detectors, not prose checks: they read the worker source for the
 * marker constant and the reason literals it can actually emit, then require the runbook row to name
 * them. Falsification: `git checkout HEAD~1 -- docs/OBSERVABILITY_ALERTS_AND_SLO_RUNBOOK.md` ->
 * tests 1, 2 and 4 fail.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const RUNBOOK = path.join(ROOT, 'docs', 'OBSERVABILITY_ALERTS_AND_SLO_RUNBOOK.md');
const WORKER = path.join(ROOT, 'server', 'payoutWorker.ts');
const REPOS = path.join(ROOT, 'server', 'pgRepositories.ts');
const WEBHOOKS = path.join(ROOT, 'server', 'webhooks.ts');

const rowOf = (alertId: string): string => {
  const line = fs.readFileSync(RUNBOOK, 'utf8').split('\n').find((l) => l.includes(`**${alertId}**`));
  assert.ok(line, `${alertId} row must exist in ${path.basename(RUNBOOK)}`);
  return line;
};

/** The literal marker string the worker writes into last_error for non-terminal parking. */
const workerMarker = (): string => {
  const src = fs.readFileSync(WORKER, 'utf8');
  const m = /const PENDING_RECONCILIATION_MARKER = '([^']+)';/.exec(src);
  assert.ok(m, 'payoutWorker.ts must keep a single PENDING_RECONCILIATION_MARKER constant');
  return m[1] as string;
};

test('1. ALT-DBT-SLA watches PENDING_RECONCILIATION, not only PENDING / RETRY_WAIT', () => {
  const sla = rowOf('ALT-DBT-SLA');
  for (const status of ['PENDING', 'RETRY_WAIT', 'PENDING_RECONCILIATION', 'DEAD_LETTER']) {
    assert.ok(sla.includes(status), `ALT-DBT-SLA must still name ${status}`);
  }
  // The old, gap-containing form must be gone, not merely extended in a way that still reads as PENDING-only.
  assert.ok(!/still in PENDING \/ RETRY_WAIT with/.test(sla), 'the PENDING/RETRY_WAIT-only condition must be replaced');
});

test('2. the runbook names the exact marker constant the worker emits (cross-file drift pin)', () => {
  const marker = workerMarker();
  assert.equal(marker, '[PROVIDER_PENDING_RECONCILIATION]');
  assert.ok(rowOf('ALT-DBT-SLA').includes(marker), 'ALT-DBT-SLA must contain the verbatim marker string');
  // and the reason the duplicate-UTR guard now parks with
  const src = fs.readFileSync(WORKER, 'utf8');
  const dupReason = /markPendingReconciliation\(job, '([A-Z0-9_]+)'\)/.exec(src);
  assert.ok(dupReason, 'the duplicate-UTR branch must park via markPendingReconciliation');
  assert.equal(dupReason[1], 'DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION');
  assert.ok(rowOf('ALT-DBT-SLA').includes(dupReason[1] as string), 'the parked reason must be enumerated in the SLA row');
});

test('3. every static markPendingReconciliation reason in the worker is enumerated in the runbook', () => {
  const src = fs.readFileSync(WORKER, 'utf8');
  const statics = new Set<string>();
  for (const m of src.matchAll(/markPendingReconciliation\(\s*job,\s*'([A-Z0-9_{}$.\s]+?)'\s*\)/g)) statics.add(m[1] as string);
  // template-literal reasons are composed at runtime (diagnostics), so the row must document the marker
  // family instead of a fixed list - assert both halves rather than pretending the set is closed.
  assert.ok(statics.has('PRE_DISPATCH_LOOKUP_PENDING'), `expected PRE_DISPATCH_LOOKUP_PENDING, got ${[...statics]}`);
  assert.ok(statics.has('DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION'));
  const sla = rowOf('ALT-DBT-SLA');
  for (const reason of statics) assert.ok(sla.includes(reason), `ALT-DBT-SLA must name ${reason}`);
  assert.ok(/lookup=PENDING/.test(sla), 'the runtime-composed lookup=PENDING family must be described too');
});

test('4. the state is classified as non-quarantine, and the vetoed routing is gone from code and docs', () => {
  const src = fs.readFileSync(WORKER, 'utf8');
  assert.ok(!src.includes("quarantineJob(job, 'DUPLICATE_PROVIDER_UTR_ON_SUCCEEDED')"), 'immutable DEAD_LETTER routing must stay removed');
  assert.ok(!src.includes('DUPLICATE_PROVIDER_UTR_ON_SUCCEEDED'), 'the vetoed reason string must not survive anywhere in the worker');
  const quarantine = rowOf('ALT-DBT-QUARANTINE');
  assert.ok(!quarantine.includes('DUPLICATE_PROVIDER_UTR'), 'a non-terminal park must not be listed under the DEAD_LETTER quarantine row');
  assert.ok(quarantine.includes('[SUBMISSION_UNKNOWN_QUARANTINED]'), 'ALT-DBT-QUARANTINE keeps watching the quarantine marker');
  assert.ok(quarantine.includes('INVALID_PROVIDER_UTR_ON_SUCCEEDED'), 'the P0-01 quarantine reason is still enumerated');
  const docs = fs.readFileSync(RUNBOOK, 'utf8');
  assert.ok(!docs.includes('DUPLICATE_PROVIDER_UTR_ON_SUCCEEDED'), 'no stale doc reference to the vetoed reason');
});

test('5. the money-safety premises that justify the non-terminal routing are still true in code', () => {
  // PENDING_RECONCILIATION is alertable-but-not-redispatchable only while these hold; if any one flips,
  // the SLA row above becomes a silent lie, so fail the build here instead.
  const repos = fs.readFileSync(REPOS, 'utf8');
  assert.ok(repos.includes("WHERE status IN ('PENDING', 'RETRY_WAIT')"), 'claimNextPayoutBatch must never re-claim PENDING_RECONCILIATION');
  const hooks = fs.readFileSync(WEBHOOKS, 'utf8');
  assert.ok(hooks.includes("status NOT IN ('SUCCEEDED', 'DEAD_LETTER')"), 'webhooks must still be able to settle PENDING_RECONCILIATION forward');
  const worker = fs.readFileSync(WORKER, 'utf8');
  const transition = /const transitionToPendingReconciliation[\s\S]*?RETURNING id/.exec(worker) ??
    /async function transitionToPendingReconciliation[\s\S]*?RETURNING id/.exec(worker);
  assert.ok(transition, 'transitionToPendingReconciliation must exist');
  assert.ok(transition[0].includes('claim_owner = NULL') && transition[0].includes('lease_expires_at = NULL'), 'the park must release the lease (zero reclaim loop)');
});
