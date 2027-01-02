import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runPayoutDispatchCycle, type PayoutProviderAdapter } from './payoutWorker';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const JOB_ID = '22222222-2222-4222-8222-222222222222';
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
}

function makeMockPool(initial: MockRow) {
  const row: MockRow = { ...initial };
  const queries: Array<{ sql: string; params: unknown[] }> = [];

  const client = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      if (/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config)/i.test(sql.trim())) {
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
      if (/UPDATE atithi_v14\.payout_outbox/i.test(sql) && /SET status = 'PENDING_RECONCILIATION'/i.test(sql)) {
        row.status = 'PENDING_RECONCILIATION';
        row.claim_owner = null;
        row.last_error = String(params[4] ?? '');
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      if (/UPDATE atithi_v14\.payout_outbox/i.test(sql) && /SET status = 'DEAD_LETTER'/i.test(sql)) {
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

function makeAdapter(overrides: Partial<PayoutProviderAdapter>): PayoutProviderAdapter {
  return {
    name: 'MOCK_RAZORPAYX',
    supportsProviderIdempotency: true,
    isConfigured: () => true,
    isDispatchEnabled: () => true,
    async dispatchPayout() {
      return { status: 'AMBIGUOUS_OUTCOME', error: 'DISPATCH_TIMEOUT_5000MS' };
    },
    async lookupPayoutStatus() {
      return { status: 'PENDING' };
    },
    ...overrides,
  };
}

test('[P0-PAYOUT-RECON-01] lookup=PENDING after AMBIGUOUS_OUTCOME moves row to PENDING_RECONCILIATION (NOT immutable DEAD_LETTER)', async () => {
  const { pool, row } = makeMockPool({
    id: JOB_ID,
    tenant_id: TENANT_ID,
    amount_paise: AMOUNT_PAISE.toString(),
    channel: 'IMPS',
    status: 'PENDING',
    attempts: 0,
    max_attempts: 5,
    claim_generation: 0,
    claim_owner: null,
    idempotency_key: 'idem-pending-recon-01',
    last_error: null,
  });

  const summary = await runPayoutDispatchCycle(pool as never, TENANT_ID, 'worker-test', makeAdapter({}), {
    batchLimit: 1,
    reclaimExpired: false,
  });

  assert.equal(row.status, 'PENDING_RECONCILIATION', 'accepted-but-pending payout must NOT be quarantined to immutable DEAD_LETTER');
  assert.equal(row.claim_owner, null, 'lease owner must be released cleanly');
  assert.match(row.last_error ?? '', /PROVIDER_PENDING_RECONCILIATION/);
  assert.deepEqual(summary.pendingReconciliationIds, [JOB_ID]);
  assert.deepEqual(summary.deadLetteredIds, []);
  assert.deepEqual(summary.ambiguousQuarantinedIds, []);
  assert.equal(BigInt(row.amount_paise), AMOUNT_PAISE, 'BigInt paise amount must remain exact');
});

test('[P0-PAYOUT-RECON-02] pre-dispatch lookup=PENDING on attempt > 1 moves row to PENDING_RECONCILIATION (NOT DEAD_LETTER)', async () => {
  const { pool, row } = makeMockPool({
    id: JOB_ID,
    tenant_id: TENANT_ID,
    amount_paise: AMOUNT_PAISE.toString(),
    channel: 'IMPS',
    status: 'RETRY_WAIT',
    attempts: 1,
    max_attempts: 5,
    claim_generation: 1,
    claim_owner: null,
    idempotency_key: 'idem-pending-recon-02',
    last_error: null,
  });

  const summary = await runPayoutDispatchCycle(pool as never, TENANT_ID, 'worker-test', makeAdapter({}), {
    batchLimit: 1,
    reclaimExpired: false,
  });

  assert.equal(row.status, 'PENDING_RECONCILIATION');
  assert.deepEqual(summary.pendingReconciliationIds, [JOB_ID]);
  assert.deepEqual(summary.deadLetteredIds, []);
});

test('[P0-PAYOUT-RECON-03] LOOKUP_TIMEOUT and LOOKUP_ERROR still fail closed to DEAD_LETTER', async () => {
  for (const mode of ['LOOKUP_TIMEOUT', 'LOOKUP_ERROR'] as const) {
    const { pool, row } = makeMockPool({
      id: JOB_ID,
      tenant_id: TENANT_ID,
      amount_paise: AMOUNT_PAISE.toString(),
      channel: 'IMPS',
      status: 'PENDING',
      attempts: 0,
      max_attempts: 5,
      claim_generation: 0,
      claim_owner: null,
      idempotency_key: `idem-${mode.toLowerCase()}`,
      last_error: null,
    });

    const summary = await runPayoutDispatchCycle(
      pool as never,
      TENANT_ID,
      'worker-test',
      makeAdapter({
        lookupPayoutStatus: async (_key, signal) => {
          if (mode === 'LOOKUP_ERROR') throw new Error('SYNTHETIC_LOOKUP_FAILURE');
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 250);
            signal?.addEventListener('abort', () => { clearTimeout(t); resolve(undefined); });
          });
          return { status: 'PENDING' };
        },
      }),
      { batchLimit: 1, reclaimExpired: false, lookupTimeoutMs: 25 }
    );

    assert.equal(row.status, 'DEAD_LETTER', `${mode} must remain quarantined to DEAD_LETTER`);
    assert.deepEqual(summary.deadLetteredIds, [JOB_ID]);
    assert.deepEqual(summary.pendingReconciliationIds, []);
  }
});

test('[P0-PAYOUT-RECON-04] migration 034e is additive, 0 CASCADE, keeps DEAD_LETTER/SUCCEEDED immutable, and webhooks settle PENDING_RECONCILIATION', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const mig = fs.readFileSync(path.join(root, 'db/migrations/034e_payout_outbox_pending_reconciliation.sql'), 'utf8');
  assert.match(mig, /PENDING_RECONCILIATION/);
  assert.match(mig, /SUCCEEDED/);
  assert.match(mig, /DEAD_LETTER/);
  assert.equal(/ON DELETE CASCADE/i.test(mig), false, '0 ON DELETE CASCADE invariant');
  assert.equal(/DROP\s+TABLE/i.test(mig), false, 'zero destructive DROP TABLE');

  const webhooks = fs.readFileSync(path.join(root, 'server/webhooks.ts'), 'utf8');
  assert.match(
    webhooks,
    /AND status NOT IN \('SUCCEEDED', 'DEAD_LETTER'\)/,
    'webhooks.ts must settle non-terminal PENDING_RECONCILIATION forward while rejecting terminal DEAD_LETTER/SUCCEEDED'
  );
});

// [P0-PAYOUT-RECON-05] The 034e state machine is closed in BOTH directions:
//   * PENDING_RECONCILIATION is a legal status value (034e allowlist) yet is NEVER claimable for
//     redispatch — claimNextPayoutBatch selects only ('PENDING','RETRY_WAIT') — so a settled-pending
//     payout cannot be paid twice while it waits for its webhook.
//   * The two terminal states remain the only immutable ones; the trigger guard was not widened.
test('[P0-PAYOUT-RECON-05] PENDING_RECONCILIATION is legal but never re-claimable; terminal guard unchanged', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const mig = fs.readFileSync(path.join(root, 'db/migrations/034e_payout_outbox_pending_reconciliation.sql'), 'utf8');
  const allow = /CHECK \(status IN \(([^)]*)\)\)/.exec(mig);
  assert.ok(allow, '034e must (re)declare the status CHECK allowlist');
  const states = allow[1].split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.deepEqual(states, ['PENDING', 'DISPATCHING', 'RETRY_WAIT', 'PENDING_RECONCILIATION', 'SUCCEEDED', 'DEAD_LETTER']);
  assert.equal(mig.includes('guard_payout_outbox_update'), false, '034e must not touch the terminal-immutability trigger');

  const claim = fs.readFileSync(path.join(root, 'server/pgRepositories.ts'), 'utf8');
  const claimBlock = /export async function claimNextPayoutBatch[\s\S]*?\n}/.exec(claim);
  assert.ok(claimBlock, 'claimNextPayoutBatch must exist');
  assert.match(claimBlock[0], /WHERE status IN \('PENDING', 'RETRY_WAIT'\)/);
  assert.equal(
    claimBlock[0].includes("'PENDING_RECONCILIATION'"),
    false,
    'a PENDING_RECONCILIATION row must NEVER be re-claimed for dispatch (double-payout guard)'
  );

  const guard = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  assert.match(guard, /IF OLD\.status IN \('SUCCEEDED', 'DEAD_LETTER'\) THEN/);
  assert.equal(
    /IF OLD\.status IN \([^)]*PENDING_RECONCILIATION/.test(guard),
    false,
    'PENDING_RECONCILIATION must stay NON-terminal, otherwise the webhook can never settle it'
  );

  // Runtime half of the same invariant: the worker only ever moves a DISPATCHING row into the
  // non-terminal state (WHERE status = 'DISPATCHING'), never out of a terminal one.
  const worker = fs.readFileSync(path.join(root, 'server/payoutWorker.ts'), 'utf8');
  const transition = /const transitionToPendingReconciliation[\s\S]*?RETURNING id/.exec(worker)
    ?? /SET status = 'PENDING_RECONCILIATION'[\s\S]{0,400}?RETURNING id/.exec(worker);
  assert.ok(transition, 'transitionToPendingReconciliation must be present');
  assert.match(transition[0], /AND status = 'DISPATCHING'/);
});
