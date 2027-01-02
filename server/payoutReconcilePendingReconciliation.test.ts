/**
 * [P0-01] GET /api/payouts/reconcile must treat PENDING_RECONCILIATION as UNRESOLVED.
 *
 * Before this fix the reconcile query, the JSON response and the fullySettled/reconciled formula all ignored
 * the state introduced by 034e_payout_outbox_pending_reconciliation.sql and used by CPO #010. With
 * `pending_reconciliation_count = 1` (a provider-CONFIRMED payout parked for reconciliation) and every other
 * unresolved counter at 0, the endpoint returned `fullySettled: true, reconciled: true` — an admin dashboard
 * and any CI/launch gate reading it were told the payout ledger was fully settled while money had already
 * left the building and no one had reconciled it.
 *
 * Handler-level proof (no live DB needed): createAtithiOpsServer() accepts an injected pgPool, so the exact
 * aggregate row is supplied here while the real route, real auth and real formula in server/index.ts run
 * unmodified. Falsification: revert the reconcile block in server/index.ts and tests 1, 2, 4 and 5 go red.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';

import { createAtithiOpsServer } from './index';
import { createProductApiContext } from './productApi';
import { DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION_REASON } from './payoutWorker';

const ADMIN_EMAIL = 'admin@atithiops.demo';
const ADMIN_PASSWORD = 'Reconcile-Pending-Recon-Test-Pass!91';
const SESSION_SECRET = 'reconcile-pending-recon-session-secret-32ch';
const PRODUCT_SESSION_SECRET = 'reconcile-pending-recon-product-session-secret-32ch';

interface ReconcileCounters {
  pending_count?: number;
  dispatching_count?: number;
  retry_wait_count?: number;
  succeeded_count?: number;
  dead_letter_count?: number;
  stale_lease_count?: number;
  missing_utr_count?: number;
  ambiguous_outcome_count?: number;
  pending_reconciliation_count?: number;
  duplicate_utr_reconciliation_count?: number;
  total_succeeded_paise?: string;
  pending_reconciliation_paise?: string;
  unmatched_webhook_count?: number;
  reversal_outstanding_paise?: string;
}

/** Fake pool that answers only the reconcile queries and records the SQL + params it was handed. */
function makeReconcilePool(counters: ReconcileCounters) {
  const seen: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    async connect() {
      return {
        async query(sql: string, params: unknown[] = []) {
          seen.push({ sql, params });
          if (sql.includes('total_succeeded_paise')) {
            const { unmatched_webhook_count: _u, reversal_outstanding_paise: _r, ...counterRow } = counters;
            return {
              rows: [
                {
                  pending_count: 0,
                  dispatching_count: 0,
                  retry_wait_count: 0,
                  succeeded_count: 0,
                  dead_letter_count: 0,
                  stale_lease_count: 0,
                  missing_utr_count: 0,
                  ambiguous_outcome_count: 0,
                  ...counterRow,
                  // Deliberately absent by default so a missing SELECT list cannot be masked by a default.
                  ...(counters.pending_reconciliation_count !== undefined
                    ? { pending_reconciliation_count: counters.pending_reconciliation_count }
                    : {}),
                  ...(counters.duplicate_utr_reconciliation_count !== undefined
                    ? { duplicate_utr_reconciliation_count: counters.duplicate_utr_reconciliation_count }
                    : {}),
                  total_succeeded_paise: counters.total_succeeded_paise ?? '0',
                  pending_reconciliation_paise: counters.pending_reconciliation_paise ?? '0',
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('unmatched_webhook_count')) {
            return { rows: [{ unmatched_webhook_count: counters.unmatched_webhook_count ?? 0 }], rowCount: 1 };
          }
          if (sql.includes('reversal_outstanding_paise')) {
            return { rows: [{ reversal_outstanding_paise: counters.reversal_outstanding_paise ?? '0' }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query() {
      return { rows: [] };
    },
    async end() {},
  };
  return { pool, seen };
}

async function withServer<T>(counters: ReconcileCounters, fn: (base: string, seen: Array<{ sql: string; params: unknown[] }>) => Promise<T>): Promise<T> {
  const { pool, seen } = makeReconcilePool(counters);
  const productRepository = createProductApiContext({
    nodeEnv: 'test',
    devPasswordMap: { [ADMIN_EMAIL]: ADMIN_PASSWORD },
  }).repository;
  const server = createAtithiOpsServer({
    pgPool: pool as unknown as NonNullable<Parameters<typeof createAtithiOpsServer>[0]>['pgPool'],
    sessionSecret: SESSION_SECRET,
    productSessionSecret: PRODUCT_SESSION_SECRET,
    productRepository,
    productDevPasswordMap: { [ADMIN_EMAIL]: ADMIN_PASSWORD },
    nodeEnv: 'test',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const login = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    assert.equal(login.status, 200, 'durable ADMIN login must succeed for the handler to be exercised');
    const { token } = (await login.json()) as { token: string };
    return await fn(base, seen);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const getReconcile = async (base: string, token: string) => {
  const res = await fetch(`${base}/api/payouts/reconcile`, { method: 'GET', headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};

const adminToken = async (base: string) => {
  const login = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  return ((await login.json()) as { token: string }).token;
};

test('[P0-01-1] pendingReconciliationCount = 1 with every other unresolved counter at 0 => fullySettled false, reconciled false', async () => {
  await withServer(
    {
      // The exact vetoed scenario: ONE provider-confirmed duplicate-UTR park, nothing else outstanding.
      pending_reconciliation_count: 1,
      duplicate_utr_reconciliation_count: 1,
      pending_reconciliation_paise: '250000',
      succeeded_count: 0,
      total_succeeded_paise: '0',
    },
    async (base) => {
      const token = await adminToken(base);
      const { status, json } = await getReconcile(base, token);
      assert.equal(status, 200);
      assert.equal(json.pendingReconciliationCount, 1, 'the state must be visible in the response at all');
      assert.equal(json.duplicateUtrReconciliationCount, 1, 'the duplicate-UTR subset must be reported distinctly');
      assert.equal(json.fullySettled, false, 'a provider-confirmed park is NOT a settled ledger');
      assert.equal(json.reconciled, false, 'and it is NOT reconciled');
      // Money safety: the unresolved payout must not be folded into the disbursed totals.
      assert.equal(json.pendingReconciliationPaise, 250_000, 'unresolved amount is reported on its own line');
      assert.equal(json.totalSucceededPaise, 0, 'PENDING_RECONCILIATION paise must never enter totalSucceededPaise');
      assert.equal(json.totalDisbursedPaise, 0, 'nor into totalDisbursedPaise');
      assert.equal(json.netDisbursedPaise, 0);
    }
  );
});

test('[P0-01-2] pendingReconciliationCount = 0 with nothing else outstanding => fullySettled true, reconciled true', async () => {
  await withServer(
    {
      pending_reconciliation_count: 0,
      duplicate_utr_reconciliation_count: 0,
      succeeded_count: 2,
      total_succeeded_paise: '120000',
    },
    async (base) => {
      const token = await adminToken(base);
      const { status, json } = await getReconcile(base, token);
      assert.equal(status, 200);
      assert.equal(json.pendingReconciliationCount, 0);
      assert.equal(json.fullySettled, true, 'a genuinely clean outbox must still read as settled');
      assert.equal(json.reconciled, true);
      assert.equal(json.totalSucceededPaise, 120_000);
      assert.equal(json.pendingReconciliationPaise, 0);
    }
  );
});

test('[P0-01-3] the SQL and the worker cannot drift: the LIKE parameter is the worker-exported reason literal', async () => {
  await withServer({ pending_reconciliation_count: 1, duplicate_utr_reconciliation_count: 1 }, async (base, seen) => {
    const token = await adminToken(base);
    await getReconcile(base, token);
    const metrics = seen.find((q) => q.sql.includes('total_succeeded_paise'));
    assert.ok(metrics, 'the reconcile query must have been issued');
    assert.ok(
      metrics.sql.includes("status = 'PENDING_RECONCILIATION'"),
      'the SELECT must count PENDING_RECONCILIATION rows explicitly'
    );
    assert.ok(metrics.sql.includes('duplicate_utr_reconciliation_count'), 'the duplicate-UTR subset must be selected');
    assert.ok(metrics.sql.includes('pending_reconciliation_paise'), 'the unresolved amount must be selected separately');
    assert.equal(
      metrics.params[2],
      `%${DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION_REASON}%`,
      'reason filter must come from the worker export, not a hand-copied string'
    );
    assert.equal(
      DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION_REASON,
      'DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION',
      'the exported reason must equal the literal the worker writes into last_error'
    );
  });
});

test('[P0-01-4] an unsafe bigint in pending_reconciliation_paise fails closed with 500 SAFE_INTEGER_OVERFLOW (no silent rounding)', async () => {
  await withServer(
    { pending_reconciliation_count: 1, duplicate_utr_reconciliation_count: 0, pending_reconciliation_paise: '9007199254740993' },
    async (base) => {
      const token = await adminToken(base);
      const { status, json } = await getReconcile(base, token);
      assert.equal(status, 500);
      assert.equal(json.error, 'SAFE_INTEGER_OVERFLOW');
    }
  );
});

test('[P0-01-5] the fix is additive, not a substitution: DEAD_LETTER / RETRY_WAIT / stale-lease still gate the verdict', async () => {
  for (const counters of [
    { dead_letter_count: 1 },
    { retry_wait_count: 1 },
    { pending_count: 1 },
    { dispatching_count: 1 },
    { stale_lease_count: 1 },
    { missing_utr_count: 1 },
    { ambiguous_outcome_count: 1 },
    { unmatched_webhook_count: 1 },
    { reversal_outstanding_paise: '1' },
  ]) {
    await withServer(counters, async (base) => {
      const token = await adminToken(base);
      const { status, json } = await getReconcile(base, token);
      assert.equal(status, 200, JSON.stringify(counters));
      assert.equal(json.fullySettled, false, `${JSON.stringify(counters)} must keep the ledger unresolved`);
      assert.equal(json.reconciled, false, JSON.stringify(counters));
    });
  }
});
