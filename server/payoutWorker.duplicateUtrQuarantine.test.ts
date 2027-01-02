/**
 * [P1-PAYOUT-DUPUTR] CPO #006 P1 + CPO #010 correction — `handleSucceeded` must take a duplicate-UTR
 * unique violation out of the lease loop WITHOUT making it immutable.
 *
 * CPO #006 routed it to DEAD_LETTER. The ChatGPT Researcher VETOed that: because 001_atithi_v14.sql:689
 * freezes SUCCEEDED/DEAD_LETTER rows and server/webhooks.ts:285 only settles
 * `status NOT IN ('SUCCEEDED','DEAD_LETTER')`, a provider-CONFIRMED payout parked in DEAD_LETTER can
 * never receive its authoritative payout.processed correction. CPO #010 parks it in the non-terminal
 * PENDING_RECONCILIATION instead (the same remedy 034e_payout_outbox_pending_reconciliation.sql chose
 * for the provider-PENDING case), which still releases the lease and is still never re-claimed.
 *
 * Before the fix, the fenced SUCCEEDED write in `server/payoutWorker.ts` (`completePayoutClaim` ->
 * `UPDATE atithi_v14.payout_outbox SET status = 'SUCCEEDED' ... provider_utr = $4`) only special-cased the
 * thrown Error with message `INVALID_PROVIDER_UTR` (P0-01). A Postgres `23505` raised by
 * `uq_payout_outbox_norm_utr` (`db/migrations/001_atithi_v14.sql:646`) fell through to `throw err`, so the
 * row stayed leased in `DISPATCHING` and every lease reclaim replayed the same permanently failing write.
 *
 * These tests pin the narrow behaviour, in both directions:
 *  1. the named constraint leaves the lease loop immediately, non-terminal (`PENDING_RECONCILIATION`),
 *     with zero retry dispatch and zero DEAD_LETTER writes;
 *  2. an unrelated `23505` on a different constraint still rethrows out of `handleSucceeded` (no silent
 *     swallow) and is then recorded by the CPO #008 per-job isolation, so the row is neither stranded nor
 *     silently quarantined under the duplicate-UTR reason;
 *  3. `INVALID_PROVIDER_UTR` still quarantines (P0-01 regression guard);
 *  4. a non-`23505` database error still rethrows.
 *
 * Harness: same in-memory pool style as `payoutWorker.pendingReconciliation.test.ts`, so the pg error shape
 * (`code` + `constraint`, as `pg` raises it) is asserted against the worker's real control flow. The DDL that
 * produces that error is pinned by test 05 below, so the two halves cannot drift apart silently.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runPayoutDispatchCycle, type PayoutProviderAdapter } from './payoutWorker';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const JOB_ID = '22222222-2222-4222-8222-222222222222';
const AMOUNT_PAISE = 125_000n;
const VALID_UTR = 'UTR2026000000001';
const DUP_CONSTRAINT = 'uq_payout_outbox_norm_utr';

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
}

/** pg raises `23505` as an Error carrying `code` and `constraint`; the worker must read exactly those. */
function pgUniqueViolation(constraint: string): Error {
  const err = new Error('duplicate key value violates unique constraint "' + constraint + '"') as Error & {
    code: string;
    constraint: string;
  };
  err.code = '23505';
  err.constraint = constraint;
  return err;
}

function makeMockPool(
  initial: MockRow,
  succeedWrite: () => never | { rows: unknown[]; rowCount: number },
  // Optional hook so a test can inject a failure INSIDE the PENDING_RECONCILIATION park write (CPO P0-02).
  // Omitted by every pre-existing test, whose behaviour is unchanged.
  parkWrite?: (row: MockRow, params: unknown[]) => { rows: unknown[]; rowCount: number }
) {
  const row: MockRow = { ...initial };
  const queries: Array<{ sql: string; params: unknown[] }> = [];

  const client = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      const trimmed = sql.trim();
      if (/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config)/i.test(trimmed)) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('lease_expires_at <= now()')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM claimed_rows') || sql.includes('FOR UPDATE SKIP LOCKED')) {
        row.status = 'DISPATCHING';
        row.attempts += 1;
        row.claim_generation += 1;
        row.claim_owner = 'worker-test';
        return {
          rows: [{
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
            provider_utr: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('remaining_ms')) {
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
      // The write under test: completePayoutClaim's fenced SUCCEEDED update.
      if (/UPDATE atithi_v14\.payout_outbox/i.test(sql) && sql.includes("SET status = 'SUCCEEDED'")) {
        return succeedWrite() as { rows: unknown[]; rowCount: number };
      }
      if (/UPDATE atithi_v14\.payout_outbox/i.test(sql) && sql.includes("SET status = 'PENDING_RECONCILIATION'")) {
        if (parkWrite) return parkWrite(row, params) as { rows: unknown[]; rowCount: number };
        row.status = 'PENDING_RECONCILIATION';
        row.claim_owner = null;
        row.last_error = String(params[4] ?? '');
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      if (/UPDATE atithi_v14\.payout_outbox/i.test(sql) && sql.includes("SET status = 'RETRY_WAIT'")) {
        row.status = 'RETRY_WAIT';
        row.claim_owner = null;
        row.last_error = String(params[4] ?? '');
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      if (/UPDATE atithi_v14\.payout_outbox/i.test(sql) && sql.includes("SET status = 'DEAD_LETTER'")) {
        row.status = 'DEAD_LETTER';
        row.claim_owner = null;
        row.last_error = String(params[4] ?? '');
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };

  return {
    row,
    queries,
    pool: {
      async connect() {
        return client;
      },
    },
  };
}

function freshJob(idempotencyKey: string): MockRow {
  return {
    id: JOB_ID,
    tenant_id: TENANT_ID,
    amount_paise: AMOUNT_PAISE.toString(),
    channel: 'IMPS',
    status: 'PENDING',
    attempts: 0,
    max_attempts: 5,
    claim_generation: 0,
    claim_owner: null,
    idempotency_key: idempotencyKey,
    last_error: null,
  };
}

/** Adapter that reports SUCCEEDED with a valid UTR, counting every dispatch call (retry detector). */
function succeedingAdapter(succeedWriteError: Error | null, counter: { dispatch: number }): PayoutProviderAdapter {
  return {
    name: 'MOCK_RAZORPAYX',
    supportsProviderIdempotency: true,
    isConfigured: () => true,
    isDispatchEnabled: () => true,
    async dispatchPayout() {
      counter.dispatch += 1;
      if (succeedWriteError && succeedWriteError.message === 'INVALID_PROVIDER_UTR') {
        return { status: 'SUCCEEDED', providerUtr: 'badutr' };
      }
      return { status: 'SUCCEEDED', providerUtr: VALID_UTR };
    },
    async lookupPayoutStatus() {
      return { status: 'PENDING' };
    },
  };
}

async function runOnce(succeedWrite: () => never | { rows: unknown[]; rowCount: number }, key: string, error: Error | null) {
  const counter = { dispatch: 0 };
  const harness = makeMockPool(freshJob(key), succeedWrite);
  const summary = await runPayoutDispatchCycle(harness.pool as never, TENANT_ID, 'worker-test', succeedingAdapter(error, counter), {
    batchLimit: 1,
    reclaimExpired: false,
  });
  return { ...harness, summary, counter };
}

const throwing = (err: Error) => () => { throw err; };

/**
 * CPO #010 (ChatGPT Researcher VETO on ffd057d): the duplicate UTR must leave the row NON-TERMINAL.
 * `atithi_v14.guard_payout_outbox_update` (db/migrations/001_atithi_v14.sql:689) makes
 * SUCCEEDED/DEAD_LETTER immutable except last_error, and the settlement webhook only accepts
 * `status NOT IN ('SUCCEEDED', 'DEAD_LETTER')` (server/webhooks.ts:285) - so the original
 * DEAD_LETTER routing permanently blocked the provider's authoritative correction, the same P0
 * funds defect 034e_payout_outbox_pending_reconciliation.sql exists to remove.
 * Everything the quarantine was for is still pinned here: lease released (zero reclaim loop),
 * never re-claimed (claimNextPayoutBatch takes only PENDING/RETRY_WAIT), zero double-dispatch.
 */
test('[P1-PAYOUT-DUPUTR-01] 23505 on uq_payout_outbox_norm_utr during the SUCCEEDED write parks PENDING_RECONCILIATION with zero retry dispatch', async () => {
  const { row, queries, summary, counter } = await runOnce(throwing(pgUniqueViolation(DUP_CONSTRAINT)), 'idem-dup-utr-01', null);

  assert.equal(row.status, 'PENDING_RECONCILIATION', 'provider-confirmed payout must stay non-terminal and webhook-settleable, never left leased');
  assert.equal(counter.dispatch, 1, 'the payout must be dispatched exactly once (no redispatch after the conflict)');
  assert.deepEqual(summary.pendingReconciliationIds, [JOB_ID], 'reported as a pending-reconciliation handoff');
  assert.deepEqual(summary.ambiguousQuarantinedIds, [], 'CPO #010: it must NOT be counted as an ambiguous quarantine');
  assert.deepEqual(summary.deadLetteredIds, [], 'CPO #010: zero DEAD_LETTER transitions (immutability would block the webhook)');
  assert.deepEqual(summary.retryWaitIds, [], 'a duplicate UTR must never enter RETRY_WAIT (money already moved)');
  assert.deepEqual(summary.succeededIds, [], 'the write failed, so the payout is not SUCCEEDED');
  assert.deepEqual(summary.unexpectedJobFailureIds, [], 'the named branch still handles it, not the generic catcher');
  assert.equal(row.claim_owner, null, 'the lease owner must be released, so no reclaim replays the failing write');
  assert.match(row.last_error ?? '', /PROVIDER_PENDING_RECONCILIATION/);
  assert.match(row.last_error ?? '', /DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION/, 'the reason must name the duplicate UTR');
  assert.equal(queries.some((q) => q.sql.includes("SET status = 'RETRY_WAIT'")), false, 'no RETRY_WAIT write may be issued at all');
  assert.equal(queries.some((q) => q.sql.includes("SET status = 'DEAD_LETTER'")), false, 'no DEAD_LETTER write may be issued at all');
  assert.equal(queries.filter((q) => q.sql.includes("SET status = 'PENDING_RECONCILIATION'")).length, 1, 'exactly one PENDING_RECONCILIATION transition');
  assert.equal(BigInt(row.amount_paise), AMOUNT_PAISE, 'BigInt paise amount must remain exact');
  assert.deepEqual(summary.unexpectedJobFailureIds, [], 'the named branch handled it, so the generic isolation catcher never fires');
  assert.deepEqual(summary.unrecoverableJobIds, []);
});

test('[P1-PAYOUT-DUPUTR-02] an unrelated 23505 is NOT taken by the narrow branch: it rethrows out of handleSucceeded and is surfaced per-job (no swallow)', async () => {
  const { row, queries, counter, summary } = await runOnceThrowing(pgUniqueViolation('uq_payout_outbox_idempotency_key'), 'idem-dup-utr-02');

  assert.equal(counter.dispatch, 1, 'the dispatch happened once before the unrelated conflict');
  // CPO #006 narrowness, still exact: the generic path took it, NOT the named duplicate-UTR branch.
  assert.doesNotMatch(row.last_error ?? '', /DUPLICATE_PROVIDER_UTR_ON_SUCCEEDED/, 'the named branch must not claim an unrelated constraint');
  assert.doesNotMatch(row.last_error ?? '', /INVALID_PROVIDER_UTR_ON_SUCCEEDED/);
  // CPO #008 per-job isolation: the escape is recorded, not swallowed, and the row is never stranded.
  assert.deepEqual(summary.unexpectedJobFailureIds, [JOB_ID], 'the unrelated error must be surfaced in the summary');
  assert.deepEqual(summary.unrecoverableJobIds, []);
  assert.equal(row.status, 'DEAD_LETTER', 'provider said SUCCEEDED, so the unknown write outcome must quarantine, never stay leased');
  assert.match(row.last_error ?? '', /UNEXPECTED_JOB_FAILURE_AFTER_PROVIDER_CALL/, 'the generic reason must name the phase');
  assert.ok((row.last_error ?? '').includes('uq_payout_outbox_idempotency_key'), 'the original pg message must survive into last_error (error identity)');
  assert.equal(row.claim_owner, null, 'the lease must be released');
  assert.equal(queries.some((q) => q.sql.includes("SET status = 'RETRY_WAIT'")), false, 'no blind retry: money already moved');
  assert.equal(queries.filter((q) => q.sql.includes("SET status = 'DEAD_LETTER'")).length, 1, 'exactly one quarantine transition');
});

/**
 * Helper: the injected error must still escape `handleSucceeded` (proven by the reason string naming the
 * generic path rather than the duplicate-UTR branch) and must be RECORDED by the per-job isolation of
 * CPO #008 instead of rejecting the whole cycle. The error's identity is preserved because the generic
 * reason embeds the original pg message text.
 */
async function runOnceThrowing(error: Error, key: string) {
  const counter = { dispatch: 0 };
  const harness = makeMockPool(freshJob(key), throwing(error));
  const summary = await runPayoutDispatchCycle(harness.pool as never, TENANT_ID, 'worker-test', succeedingAdapter(error, counter), {
    batchLimit: 1,
    reclaimExpired: false,
  });
  assert.ok(summary, 'the cycle must complete and report a summary instead of rejecting');
  return { ...harness, counter, summary };
}

test('[P1-PAYOUT-DUPUTR-03] INVALID_PROVIDER_UTR still quarantines immediately (P0-01 regression guard)', async () => {
  const invalid = new Error('INVALID_PROVIDER_UTR');
  const counter = { dispatch: 0 };
  const harness = makeMockPool(freshJob('idem-dup-utr-03'), () => { throw invalid; });
  const summary = await runPayoutDispatchCycle(harness.pool as never, TENANT_ID, 'worker-test', succeedingAdapter(invalid, counter), {
    batchLimit: 1,
    reclaimExpired: false,
  });
  assert.equal(harness.row.status, 'DEAD_LETTER', 'P0-01 behaviour must survive the new branch');
  assert.match(harness.row.last_error ?? '', /INVALID_PROVIDER_UTR_ON_SUCCEEDED/);
  assert.deepEqual(summary.ambiguousQuarantinedIds, [JOB_ID]);
  assert.deepEqual(summary.retryWaitIds, []);
});

test('[P1-PAYOUT-DUPUTR-04] a non-23505 database error stays narrow (never claimed by the dup branch) and is surfaced per-job', async () => {
  const connLost = Object.assign(new Error('connection was closed'), { code: '08006' }) as Error;
  const { row, summary } = await runOnceThrowing(connLost, 'idem-dup-utr-04');
  assert.doesNotMatch(row.last_error ?? '', /DUPLICATE_PROVIDER_UTR_ON_SUCCEEDED/, 'the narrow branch must not claim a connection error');
  assert.deepEqual(summary.unexpectedJobFailureIds, [JOB_ID], 'surfaced, not swallowed');
  assert.equal(row.status, 'DEAD_LETTER', 'ambiguous post-dispatch outcome must be quarantined, not left leased');
  assert.ok((row.last_error ?? '').includes('connection was closed'), 'original diagnostic preserved');
});

test('[P1-PAYOUT-DUPUTR-05] the schema still raises the constraint the worker now names', () => {
  const ddl = fs.readFileSync(path.join(process.cwd(), 'db', 'migrations', '001_atithi_v14.sql'), 'utf8');
  assert.ok(ddl.includes('CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_outbox_norm_utr'), 'the unique norm_utr index must exist');
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'server', 'payoutWorker.ts'), 'utf8');
  assert.ok(workerSrc.includes("pgError.constraint === '" + DUP_CONSTRAINT + "'"), 'the catch must match the constraint name exactly');
  assert.ok(workerSrc.includes("pgError?.code === '23505'"), 'the catch must be gated on code 23505');
  assert.ok(workerSrc.includes("markPendingReconciliation(job, 'DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION')"), 'the narrow branch must park PENDING_RECONCILIATION (CPO #010), never quarantine or rethrow');
  assert.ok(!workerSrc.includes("quarantineJob(job, 'DUPLICATE_PROVIDER_UTR_ON_SUCCEEDED')"), 'the immutable DEAD_LETTER routing must be gone');
  // CPO #010 load-bearing invariants, pinned where they live so they cannot silently regress:
  const ddl001 = fs.readFileSync(path.join(process.cwd(), 'db', 'migrations', '001_atithi_v14.sql'), 'utf8');
  assert.ok(ddl001.includes("Terminal payout_outbox rows (SUCCEEDED / DEAD_LETTER) are immutable"), 'the immutability trigger that motivated the veto must still exist');
  const webhooksSrc = fs.readFileSync(path.join(process.cwd(), 'server', 'webhooks.ts'), 'utf8');
  assert.ok(webhooksSrc.includes("status NOT IN ('SUCCEEDED', 'DEAD_LETTER')"), 'the webhook must keep accepting non-terminal rows for settlement');
  const repoSrc = fs.readFileSync(path.join(process.cwd(), 'server', 'pgRepositories.ts'), 'utf8');
  assert.ok(repoSrc.includes("WHERE status IN ('PENDING', 'RETRY_WAIT')"), 'claimNextPayoutBatch must never re-claim PENDING_RECONCILIATION (zero double-dispatch)');
  assert.equal(workerSrc.split('throw err;').length - 1, 1, 'handleSucceeded must keep exactly one rethrow for everything else');
});

/**
 * CPO P0-02 (merge blocker). In `catch (jobErr)` the recovery path branched only on
 * `providerCallAttempted`, so when the DUPLICATE-UTR park write itself threw after the provider had already
 * confirmed the payout, control fell through to `quarantineJob()` -> immutable DEAD_LETTER: the very routing
 * CPO #010 vetoed, just reached through the back door. A DEAD_LETTER row is frozen by
 * atithi_v14.guard_payout_outbox_update (db/migrations/001_atithi_v14.sql:689) and is excluded by the
 * settlement webhook (`status NOT IN ('SUCCEEDED','DEAD_LETTER')`, server/webhooks.ts:285), so the
 * provider-confirmed money would have been permanently unreconcilable.
 *
 * The worker now tracks that a provider-confirmed, must-stay-reconcilable outcome was observed on this job
 * (`providerConfirmedOutcomePending`) and re-parks non-terminally instead of quarantining. The park is fenced
 * on (tenant, id, claim_owner, claim_generation), so the retry cannot double-dispatch or clobber a row that
 * someone else already settled.
 */
async function runOnceWithParkFailure(
  key: string,
  parkFails: 'always' | 'first',
  rowSink: { attempts: number; row: MockRow | null }
) {
  const counter = { dispatch: 0 };
  const error = pgUniqueViolation(DUP_CONSTRAINT);
  const harness = makeMockPool(freshJob(key), throwing(error), (row, params) => {
    rowSink.attempts += 1;
    rowSink.row = row;
    if (parkFails === 'always' || rowSink.attempts === 1) {
      throw new Error('park write failed: connection terminated mid-transaction');
    }
    row.status = 'PENDING_RECONCILIATION';
    row.claim_owner = null;
    row.last_error = String(params[4] ?? '');
    return { rows: [{ id: row.id }], rowCount: 1 };
  });
  const summary = await runPayoutDispatchCycle(harness.pool as never, TENANT_ID, 'worker-test', succeedingAdapter(error, counter), {
    batchLimit: 1,
    reclaimExpired: false,
  });
  return { ...harness, summary, counter, row: rowSink.row ?? harness.row };
}

test('[P1-PAYOUT-DUPUTR-06] CPO P0-02: when the PENDING_RECONCILIATION park THROWS after the provider call, recovery issues ZERO DEAD_LETTER writes and reports the job as unrecoverable', async () => {
  const sink = { attempts: 0, row: null as MockRow | null };
  const { queries, summary, counter, row } = await runOnceWithParkFailure('idem-dup-utr-p002-always', 'always', sink);

  assert.equal(queries.some((q) => q.sql.includes("SET status = 'DEAD_LETTER'")), false, 'P0-02: a provider-confirmed payout must NEVER be written to immutable DEAD_LETTER');
  assert.equal(queries.some((q) => q.sql.includes("SET status = 'RETRY_WAIT'")), false, 'and never into RETRY_WAIT (second DBT risk)');
  assert.notEqual(row.status, 'DEAD_LETTER', 'the row itself must not be in a terminal state');
  assert.equal(row.status, 'DISPATCHING', 'with every write path failing, the lease is left in place rather than stranding the payout in a frozen state');
  assert.equal(counter.dispatch, 1, 'zero double-dispatch: exactly one provider call');
  assert.deepEqual(summary.deadLetteredIds, [], 'nothing is reported as dead-lettered');
  assert.deepEqual(summary.retryWaitIds, []);
  assert.deepEqual(summary.succeededIds, [], 'the SUCCEEDED write failed, so it is not counted as succeeded');
  assert.deepEqual(summary.unexpectedJobFailureIds, [JOB_ID], 'the failure is surfaced, never swallowed');
  assert.deepEqual(summary.unrecoverableJobIds, [JOB_ID], 'and honestly reported as needing manual/lease-expiry recovery');
  assert.equal(sink.attempts, 2, 'the arm attempted the park once and recovery re-parked once - two attempts, no quarantine');
  assert.equal(queries.filter((q) => q.sql.includes("SET status = 'PENDING_RECONCILIATION'")).length, 2, 'both attempts target the non-terminal park');
});

test('[P1-PAYOUT-DUPUTR-07] CPO P0-02: a TRANSIENT park failure recovers into PENDING_RECONCILIATION with zero DEAD_LETTER writes and one dispatch', async () => {
  const sink = { attempts: 0, row: null as MockRow | null };
  const { queries, summary, counter, row } = await runOnceWithParkFailure('idem-dup-utr-p002-transient', 'first', sink);

  assert.equal(row.status, 'PENDING_RECONCILIATION', 'the re-park must land the provider-confirmed payout in the non-terminal, webhook-settleable state');
  assert.equal(row.claim_owner, null, 'the successful park releases the lease (no reclaim loop)');
  assert.match(row.last_error ?? '', /PROVIDER_PENDING_RECONCILIATION/);
  assert.match(row.last_error ?? '', /DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION/);
  assert.match(row.last_error ?? '', /UNEXPECTED_JOB_FAILURE_AFTER_PROVIDER_CALL/, 'the recovery reason names the unexpected failure too');
  assert.equal(queries.some((q) => q.sql.includes("SET status = 'DEAD_LETTER'")), false, 'P0-02: no immutable DEAD_LETTER on the recovery path');
  assert.equal(queries.some((q) => q.sql.includes("SET status = 'RETRY_WAIT'")), false);
  assert.equal(counter.dispatch, 1, 'zero double-dispatch');
  assert.deepEqual(summary.pendingReconciliationIds, [JOB_ID]);
  assert.deepEqual(summary.deadLetteredIds, []);
  assert.deepEqual(summary.ambiguousQuarantinedIds, []);
  assert.deepEqual(summary.unrecoverableJobIds, [], 'the retry succeeded, so nothing is left unrecoverable');
  assert.deepEqual(summary.unexpectedJobFailureIds, [JOB_ID], 'the injected write failure is still reported');
  assert.equal(sink.attempts, 2);
});
