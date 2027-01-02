/**
 * [P1-PAYOUT-JOB-ISOLATION] CPO #008 P2 (/u/0 finding) — one unexpected failure must not strand a batch.
 *
 * Before this fix `runPayoutDispatchCycle` iterated `for (const job of jobsToDispatch)` with NO per-job
 * error boundary. Any unexpected throw inside one iteration - a DB error from
 * `verifyClaimOwnershipAndHeadroom`, a failing transition write, an adapter exception escaping
 * `dispatchWithTimeout`, or an error rethrown by `handleSucceeded` (the narrow CPO #006 catch keeps
 * unrelated errors rethrowing) - propagated out of the loop. The cycle then rejected, the summary arrays
 * were discarded, and every job still claimed in that batch stayed `DISPATCHING` with `claim_owner` set
 * until `leaseExpiresAt`: one bad row stalled the whole tenant queue and forced a lease-expiry replay.
 *
 * These tests pin the new behaviour from both sides:
 *   1. a PRE-dispatch failure releases that job's claim cleanly (attempts not burned) and the remaining
 *      jobs are still dispatched and settled in the same cycle;
 *   2. a POST-provider-call failure quarantines that job to DEAD_LETTER (never released for a blind
 *      retry - double-DBT risk) and the remaining jobs still succeed;
 *   3. when the recovery write fails too, the job is reported in `unrecoverableJobIds` (its lease is
 *      left to expire) instead of being swallowed or crashing the loop;
 *   4. source pins so the isolation boundary cannot be removed silently.
 *
 * Harness: same in-memory pool style as `payoutWorker.pendingReconciliation.test.ts`, extended to a
 * multi-job batch with per-id failure injection.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runPayoutDispatchCycle, type PayoutProviderAdapter } from './payoutWorker';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const J1 = '22222222-2222-4222-8222-222222222221';
const J2 = '22222222-2222-4222-8222-222222222222';
const J3 = '22222222-2222-4222-8222-222222222223';
const VALID_UTR = 'UTR2026000000001';
const AMOUNT_PAISE = 125_000n;

interface MockRow {
  id: string;
  tenant_id: string;
  amount_paise: string;
  channel: string;
  status: string;
  attempts: number;
  max_attempts: number;
  claim_generation: number;
  claim_owner: string | null;
  idempotency_key: string;
  last_error: string | null;
  provider_utr: string | null;
}

interface Inject {
  /** job ids whose pre-dispatch ownership/headroom read throws (simulated DB failure). */
  failVerify?: Set<string>;
  /** job ids whose fenced SUCCEEDED write throws. */
  failSucceededWrite?: Set<string>;
  /** error factory for the injected failure. */
  error?: () => Error;
  /** when true, every state-transition write throws (storage fully unhealthy). */
  failAllTransitions?: boolean;
}

function jobRow(id: string, key: string): MockRow {
  return {
    id,
    tenant_id: TENANT_ID,
    amount_paise: AMOUNT_PAISE.toString(),
    channel: 'IMPS',
    status: 'PENDING',
    attempts: 0,
    max_attempts: 5,
    claim_generation: 0,
    claim_owner: null,
    idempotency_key: key,
    last_error: null,
    provider_utr: null,
  };
}

function defaultError(): Error {
  return Object.assign(new Error('connection was closed during batch write'), { code: '08006' }) as Error;
}

function makePool(rows: MockRow[], inject: Inject) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ids = new Set(byId.keys());
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const err = inject.error ?? defaultError;

  const jobIdIn = (params: unknown[]): string | null => {
    for (const p of params) if (typeof p === 'string' && ids.has(p)) return p;
    return null;
  };

  const client = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      const trimmed = sql.trim();
      if (/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config)/i.test(trimmed)) return { rows: [], rowCount: 0 };
      if (sql.includes('lease_expires_at <= now()')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM claimed_rows') || sql.includes('FOR UPDATE SKIP LOCKED')) {
        for (const r of byId.values()) {
          if (r.status !== 'PENDING') continue;
          r.status = 'DISPATCHING';
          r.attempts += 1;
          r.claim_generation += 1;
          r.claim_owner = 'worker-test';
        }
        return {
          rows: rows.map((row) => ({
            id: row.id,
            tenant_id: row.tenant_id,
            booking_id: '33333333-3333-4333-8333-333333333333',
            worker_id: '44444444-4444-4444-8444-444444444444',
            amount_paise: row.amount_paise,
            worker_fee_paise: '0',
            channel: row.channel,
            beneficiary_masked: 'XXXX1234',
            idempotency_key: row.idempotency_key,
            attempts: row.attempts,
            max_attempts: row.max_attempts,
            claim_generation: row.claim_generation,
            claim_owner: row.claim_owner,
            status: row.status,
            lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
            next_attempt_at: new Date().toISOString(),
            last_error: row.last_error,
            provider_utr: row.provider_utr,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })),
          rowCount: rows.length,
        };
      }
      if (sql.includes('remaining_ms')) {
        const id = jobIdIn(params);
        if (id && inject.failVerify?.has(id)) throw err();
        const row = id ? byId.get(id) : undefined;
        if (!row) return { rows: [], rowCount: 0 };
        return {
          rows: [{
            claim_owner: row.claim_owner,
            claim_generation: row.claim_generation,
            lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
            remaining_ms: '60000',
          }],
          rowCount: 1,
        };
      }
      if (/UPDATE atithi_v14\.payout_outbox/i.test(sql)) {
        const id = jobIdIn(params);
        const row = id ? byId.get(id) : undefined;
        if (!row) return { rows: [], rowCount: 0 };
        if (inject.failAllTransitions && !sql.includes("SET status = 'SUCCEEDED'")) throw err();
        if (sql.includes("SET status = 'SUCCEEDED'")) {
          if (inject.failSucceededWrite?.has(row.id)) throw err();
          row.status = 'SUCCEEDED';
          row.claim_owner = null;
          row.provider_utr = String(params[3] ?? VALID_UTR);
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
        if (sql.includes("SET status = 'PENDING_RECONCILIATION'")) {
          row.status = 'PENDING_RECONCILIATION';
          row.claim_owner = null;
          row.last_error = String(params[4] ?? '');
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
        if (sql.includes("SET status = 'RETRY_WAIT'")) {
          row.status = 'RETRY_WAIT';
          row.claim_owner = null;
          row.last_error = String(params[4] ?? '');
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
        if (sql.includes("SET status = 'DEAD_LETTER'")) {
          row.status = 'DEAD_LETTER';
          row.claim_owner = null;
          row.last_error = String(params[4] ?? '');
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
        // releaseClaimNotDispatched: attempts <= 1 -> back to PENDING, attempt refunded.
        if (/SET status = CASE WHEN attempts <= 1 THEN 'PENDING'/i.test(sql)) {
          row.status = row.attempts <= 1 ? 'PENDING' : 'RETRY_WAIT';
          row.attempts = Math.max(0, row.attempts - 1);
          row.claim_owner = null;
          row.last_error = String(params[4] ?? '');
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return { byId, queries, pool: { async connect() { return client; } } };
}

function adapterFor(dispatched: string[]): PayoutProviderAdapter {
  return {
    name: 'MOCK_RAZORPAYX',
    supportsProviderIdempotency: true,
    isConfigured: () => true,
    isDispatchEnabled: () => true,
    async dispatchPayout(job) {
      dispatched.push(job.id);
      return { status: 'SUCCEEDED', providerUtr: VALID_UTR };
    },
    async lookupPayoutStatus() {
      return { status: 'PENDING' };
    },
  };
}

async function runCycle(inject: Inject) {
  const rows = [jobRow(J1, 'k-iso-1'), jobRow(J2, 'k-iso-2'), jobRow(J3, 'k-iso-3')];
  const h = makePool(rows, inject);
  const dispatched: string[] = [];
  const summary = await runPayoutDispatchCycle(h.pool as never, TENANT_ID, 'worker-test', adapterFor(dispatched), {
    batchLimit: 3,
    reclaimExpired: false,
  });
  return { ...h, dispatched, summary, rows: h.byId };
}

test('[PAYOUT-ISO-01] a pre-dispatch DB failure on one job releases it and the rest of the batch still dispatches', async () => {
  const { rows, dispatched, summary } = await runCycle({ failVerify: new Set([J2]) });

  assert.deepEqual(dispatched, [J1, J3], 'J3 must still be dispatched after J2 threw - the loop survived');
  assert.deepEqual(summary.succeededIds, [J1, J3], 'the other jobs settle in the SAME cycle');
  assert.deepEqual(summary.unexpectedJobFailureIds, [J2], 'the failed job is reported, never swallowed');
  assert.deepEqual(summary.unrecoverableJobIds, []);
  assert.equal(rows.get(J2)!.status, 'PENDING', 'nothing reached the provider, so the claim is released for retry');
  assert.equal(rows.get(J2)!.attempts, 0, 'a pre-dispatch failure must not burn an attempt');
  assert.equal(rows.get(J2)!.claim_owner, null, 'the lease must not linger until leaseExpiresAt');
  assert.match(rows.get(J2)!.last_error ?? '', /UNEXPECTED_JOB_FAILURE_BEFORE_PROVIDER_CALL/);
  assert.ok((rows.get(J2)!.last_error ?? '').includes('connection was closed'), 'original diagnostic preserved');
  assert.equal(rows.get(J1)!.provider_utr, VALID_UTR, 'BigInt/UTR writes unaffected');
  assert.equal(BigInt(rows.get(J3)!.amount_paise), AMOUNT_PAISE, 'amounts stay exact');
});

test('[PAYOUT-ISO-02] a post-provider-call failure quarantines that job to DEAD_LETTER and never releases it for retry', async () => {
  const { rows, dispatched, queries, summary } = await runCycle({ failSucceededWrite: new Set([J2]) });

  assert.deepEqual(dispatched, [J1, J2, J3], 'all three jobs reached the provider: the batch ran to completion');
  assert.deepEqual(summary.succeededIds, [J1, J3]);
  assert.deepEqual(summary.unexpectedJobFailureIds, [J2]);
  assert.deepEqual(summary.ambiguousQuarantinedIds, [J2], 'unknown money outcome must be an ambiguous quarantine');
  assert.deepEqual(summary.deadLetteredIds, [J2]);
  assert.deepEqual(summary.notDispatchedIds, [], 'a post-call failure must never be treated as not-dispatched');
  assert.deepEqual(summary.retryWaitIds, [], 'and never blind-retried: double-DBT risk');
  assert.equal(rows.get(J2)!.status, 'DEAD_LETTER');
  assert.equal(rows.get(J2)!.claim_owner, null);
  assert.match(rows.get(J2)!.last_error ?? '', /SUBMISSION_UNKNOWN_QUARANTINED/);
  assert.match(rows.get(J2)!.last_error ?? '', /UNEXPECTED_JOB_FAILURE_AFTER_PROVIDER_CALL/);
  assert.equal(queries.some((q) => q.sql.includes("SET status = 'RETRY_WAIT'")), false, 'no RETRY_WAIT write issued at all');
  assert.equal(queries.filter((q) => q.sql.includes("SET status = 'DEAD_LETTER'")).length, 1, 'exactly one quarantine');
});

test('[PAYOUT-ISO-03] when the recovery write also fails the job is reported as unrecoverable and the loop still finishes', async () => {
  const { rows, dispatched, summary } = await runCycle({
    failVerify: new Set([J2]),
    failAllTransitions: true,
  });

  assert.deepEqual(dispatched, [J1, J3], 'J1 and J3 were already settled before J2 needed recovery');
  assert.deepEqual(summary.unexpectedJobFailureIds, [J2]);
  assert.deepEqual(summary.unrecoverableJobIds, [J2], 'recovery failed too -> surfaced as unrecoverable, not hidden');
  assert.equal(rows.get(J2)!.status, 'DISPATCHING', 'the lease is deliberately left intact so reclaim/lease expiry recovers it');
  assert.equal(rows.get(J2)!.claim_owner, 'worker-test');
  assert.deepEqual(summary.deadLetteredIds, [], 'nothing was falsely reported as dead-lettered');
});

test('[PAYOUT-ISO-04] source pins: the isolation boundary, the phase marker and honest reporting exist', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server', 'payoutWorker.ts'), 'utf8');
  assert.ok(src.includes('for (const job of jobsToDispatch) {'), 'the batch loop still exists');
  assert.ok(src.includes('let providerCallAttempted = false;'), 'each iteration tracks the money-safety phase');
  assert.ok(src.includes('unexpectedJobFailureIds.push(job.id);'), 'the failure is recorded per job');
  assert.ok(src.includes('unrecoverableJobIds.push(job.id);'), 'a failed recovery is recorded too');
  assert.ok(src.includes('UNEXPECTED_JOB_FAILURE_${providerCallAttempted ?'), 'the reason names the phase');
  assert.ok(src.includes('  unexpectedJobFailureIds: string[];'), 'the summary interface exposes it');
  assert.ok(src.includes('  unrecoverableJobIds: string[];'), 'the summary interface exposes it');
  assert.equal(src.split('throw err;').length - 1, 1, 'handleSucceeded still rethrows exactly once (CPO #006 narrowness intact)');
});
