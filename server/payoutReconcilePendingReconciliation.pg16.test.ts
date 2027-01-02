/**
 * [P0-01 + P0-02 LIFECYCLE / REAL PG16] The duplicate-UTR park must be REAL, end to end:
 *
 *   fresh tenant -> outbox empty            -> GET /api/payouts/reconcile says fullySettled: true (control)
 *   dispatch A   -> SUCCEEDED with UTR X    -> committed
 *   dispatch B   -> SUCCEEDED with SAME UTR -> real Postgres 23505 from the real uq_payout_outbox_norm_utr index
 *             -> B parked PENDING_RECONCILIATION (lease released, never re-claimed, never DEAD_LETTER)
 *             -> reconcile counts it (pendingReconciliationCount / duplicateUtrReconciliationCount /
 *                pendingReconciliationPaise) and REFUSES fullySettled / reconciled            <-- P0-01
 *             -> the authoritative payout.processed webhook can still settle B               <-- why #010 vetoed DEAD_LETTER
 *             -> after settlement the unresolved bucket is empty again and the amount moves to SUCCEEDED
 *
 * Why mock pools are not enough: only a real PG16 raises the real 23505 with the real index name, only the real
 * guard trigger decides whether the row can still be updated afterwards, and only the real route plus the real
 * formula can prove the reconcile endpoint counts the state.
 *
 * WHERE PG16 RUNS: this file skips unless BOTH DATABASE_URL and MIGRATION_DATABASE_URL are set, exactly like the
 * other server/*.pg16.test.ts suites, so in CI it runs in the postgres16 job. Locally it was run against a live
 * PostgreSQL 16.16 on 127.0.0.1:5433 (db atithi_ci):
 *   DATABASE_URL='postgres://app_runtime:ci_runtime_password@127.0.0.1:5433/atithi_ci' \
 *   MIGRATION_DATABASE_URL='postgres://postgres@127.0.0.1:5433/atithi_ci' \
 *   npx tsx --test server/payoutReconcilePendingReconciliation.pg16.test.ts
 *
 * ISOLATION: it provisions its OWN tenant (payout_outbox.tenant_id has an FK to atithi_v14.tenants, and the CI
 * pg job runs the pg16 files as parallel test processes over shared tenants), so every counter asserted here is
 * an absolute number for a tenant nothing else touches. MIGRATION_DATABASE_URL is used only to mint that tenant
 * row and to drop the rows this test created - never to weaken an assertion.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { createPgPool, withTenantTx } from './db';
import { createAtithiOpsServer } from './index';
import { hashPassword } from './productApi';
import { createPgProductRepository } from './productPgRepository';
import type { PayoutProviderAdapter } from './payoutWorker';

const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const MIGRATION_DATABASE_URL = process.env.MIGRATION_DATABASE_URL?.trim() ?? '';
const skipReason =
  DATABASE_URL && MIGRATION_DATABASE_URL
    ? false
    : 'DATABASE_URL / MIGRATION_DATABASE_URL not set (runs in the CI postgres16 job; reproducible locally against PG16.16 on 127.0.0.1:5433)';

const JOB_A_AMOUNT_PAISE = 150_000;
const JOB_B_AMOUNT_PAISE = 300_000;

interface ReconcileJson {
  pendingCount: number;
  dispatchingCount: number;
  retryWaitCount: number;
  pendingReconciliationCount: number;
  duplicateUtrReconciliationCount: number;
  pendingReconciliationPaise: number;
  succeededCount: number;
  deadLetterCount: number;
  totalSucceededPaise: number;
  outboxConsistent: boolean;
  fullySettled: boolean;
  reconciled: boolean;
}

test(
  '[PG16-DUPUTR-LIFECYCLE] real 23505 on uq_payout_outbox_norm_utr parks PENDING_RECONCILIATION, reconcile refuses fullySettled, and the webhook still settles it',
  { skip: skipReason },
  async () => {
    const { runPayoutDispatchCycle } = await import('./payoutWorker');
    const pool = createPgPool({ connectionString: DATABASE_URL });
    const adminPool = createPgPool({ connectionString: MIGRATION_DATABASE_URL });
    const productRepository = createPgProductRepository(pool, { role: 'app_runtime' });

    const tenantId = crypto.randomUUID();
    const adminId = crypto.randomUUID();
    const adminEmail = `usr_p0_01_admin-${adminId.slice(0, 8)}@test.local`;
    const adminPassword = `PgDurable!${adminId}`;
    const jobA = crypto.randomUUID();
    const jobB = crypto.randomUUID();
    const dupUtr = `duputr${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    // Own tenant, so every reconcile number below is absolute rather than a delta against other suites' rows.
    await adminPool.query(`INSERT INTO atithi_v14.tenants (id, slug, status) VALUES ($1, $2, 'ACTIVE')`, [
      tenantId,
      `p0-01-${tenantId.slice(0, 8)}`,
    ]);
    await adminPool.query(
      `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
       VALUES ($1, $2, $3, 'ADMIN', $4, NULL, $5)`,
      [tenantId, adminId, adminEmail, 'usr_p0_01_admin', hashPassword(adminPassword)]
    );

    const server = createAtithiOpsServer({
      pgPool: pool,
      sessionSecret: 'ci-p0-01-pending-recon-session-secret-32ch!',
      productSessionSecret: 'ci-p0-01-pending-recon-product-secret-32!',
      productRepository,
      razorpayWebhookSecret: 'ci-p0-01-razorpay-webhook-secret',
      razorpayWebhookTenantId: tenantId,
      nodeEnv: 'test',
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const webhookSecret = 'ci-p0-01-razorpay-webhook-secret';

    try {
      const login = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: adminEmail, password: adminPassword, tenantId }),
      });
      const loginBody = (await login.json()) as { token?: string; error?: string };
      assert.equal(login.status, 200, `durable ADMIN login must succeed: ${login.status} ${loginBody.error ?? ''}`);
      const adminHeaders = { 'content-type': 'application/json', authorization: `Bearer ${loginBody.token}` };

      const readReconcile = async (): Promise<ReconcileJson> => {
        const res = await fetch(`${base}/api/payouts/reconcile`, { method: 'GET', headers: adminHeaders });
        const text = await res.text();
        assert.equal(res.status, 200, `reconcile must be authorized: ${res.status} ${text}`);
        return JSON.parse(text) as ReconcileJson;
      };

      // The DDL half of the proof: the index the worker's narrow arm names must be the live one. Looked up by
      // name through pg_class/pg_namespace because a `::regclass` cast needs schema USAGE the runtime lacks.
      const ddl = await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
        const r = await client.query<{ name: string; uniq: boolean }>(
          `SELECT i.relname AS name, ix.indisunique AS uniq
           FROM pg_class t
           JOIN pg_namespace n ON n.oid = t.relnamespace
           JOIN pg_index ix ON ix.indrelid = t.oid
           JOIN pg_class i ON i.oid = ix.indexrelid
           WHERE i.relname = 'uq_payout_outbox_norm_utr' AND n.nspname = 'atithi_v14' AND t.relname = 'payout_outbox'`
        );
        return r.rows.map((row) => `${row.name}:${row.uniq}`);
      });
      assert.deepEqual(ddl, ['uq_payout_outbox_norm_utr:true'], 'the duplicate-UTR UNIQUE index must exist on payout_outbox');

      // ---- CONTROL: an empty, genuinely settled outbox must still read as settled (no over-tightening) ----
      const before = await readReconcile();
      assert.equal(before.pendingReconciliationCount, 0);
      assert.equal(before.duplicateUtrReconciliationCount, 0);
      assert.equal(before.succeededCount, 0);
      assert.equal(before.fullySettled, true, 'an empty tenant outbox is genuinely fully settled');
      assert.equal(before.reconciled, true);

      await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts)
           VALUES ($1, $2, $4, $5, 'UPI', 'PENDING', 0, 5),
                  ($1, $3, $6, $7, 'UPI', 'PENDING', 0, 5)`,
          [
            tenantId,
            jobA,
            jobB,
            `p001-a-${jobA}`,
            JOB_A_AMOUNT_PAISE.toString(),
            `p001-b-${jobB}`,
            JOB_B_AMOUNT_PAISE.toString(),
          ]
        );
      });

      // Both jobs report SUCCEEDED with the SAME provider UTR, so the second one hits the real unique index.
      const adapter: PayoutProviderAdapter = {
        name: 'CI_P0_01_ADAPTER',
        isConfigured: () => true,
        isDispatchEnabled: () => true,
        async dispatchPayout() {
          return { status: 'SUCCEEDED', providerUtr: dupUtr };
        },
      };

      const summary = await runPayoutDispatchCycle(pool, tenantId, 'worker-p0-01', adapter, {
        batchLimit: 10,
        leaseSeconds: 120,
        reclaimExpired: false,
      });

      assert.equal(summary.claimedCount, 2, 'both seeded jobs must be claimed');
      assert.equal(summary.succeededIds.length, 1, 'exactly one job lands SUCCEEDED');
      assert.equal(summary.pendingReconciliationIds.length, 1, 'exactly one job parks for reconciliation');
      assert.deepEqual(summary.retryWaitIds, [], 'a provider-confirmed duplicate must never enter RETRY_WAIT');
      assert.deepEqual(summary.deadLetteredIds, [], 'P0-01/#010: a provider-confirmed payout must never be dead-lettered');
      assert.deepEqual(summary.ambiguousQuarantinedIds, []);
      assert.deepEqual(summary.unrecoverableJobIds, [], 'the park succeeded on the real database, so nothing is stranded');
      // Claim order across two identically-dated rows is not deterministic, so the amounts are derived from
      // which job actually parked rather than assumed.
      const parkedId = summary.pendingReconciliationIds[0] as string;
      assert.ok(parkedId);
      const parkedAmountPaise = parkedId === jobA ? JOB_A_AMOUNT_PAISE : JOB_B_AMOUNT_PAISE;
      const settledFirstAmountPaise = parkedId === jobA ? JOB_B_AMOUNT_PAISE : JOB_A_AMOUNT_PAISE;

      const parkedRow = await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
        const r = await client.query<{ status: string; last_error: string | null; claim_owner: string | null }>(
          `SELECT status, last_error, claim_owner FROM atithi_v14.payout_outbox WHERE tenant_id = $1 AND id = $2`,
          [tenantId, parkedId]
        );
        return r.rows[0];
      });
      assert.equal(parkedRow.status, 'PENDING_RECONCILIATION');
      assert.equal(parkedRow.claim_owner, null, 'the park must release the lease (zero reclaim loop)');
      assert.ok((parkedRow.last_error ?? '').includes('[PROVIDER_PENDING_RECONCILIATION]'), `marker required: ${parkedRow.last_error}`);
      assert.ok(
        (parkedRow.last_error ?? '').includes('DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION'),
        `the reason must name the duplicate UTR: ${parkedRow.last_error}`
      );

      // ---- P0-01: the endpoint must see the parked payout and refuse to call the ledger settled ----
      const after = await readReconcile();
      assert.equal(after.pendingReconciliationCount, 1, 'the parked row must be counted');
      assert.equal(after.duplicateUtrReconciliationCount, 1, 'and counted distinctly as a duplicate-UTR reconciliation');
      assert.equal(after.pendingReconciliationPaise, parkedAmountPaise, 'its amount is reported as unresolved');
      assert.equal(
        after.totalSucceededPaise,
        settledFirstAmountPaise,
        'ONLY the genuinely SUCCEEDED payout may enter totalSucceededPaise; the parked amount must not'
      );
      assert.equal(after.succeededCount, 1);
      assert.equal(after.deadLetterCount, 0);
      assert.equal(after.fullySettled, false, 'P0-01: a provider-confirmed unresolved payout means NOT fully settled');
      assert.equal(after.reconciled, false, 'P0-01: and NOT reconciled');

      // ---- why #010 vetoed DEAD_LETTER: the authoritative webhook can still settle the parked row ----
      // payout.processed is only accepted when the amount matches the row exactly
      // (server/webhooks.ts:255-262 -> AMOUNT_MISSING_OR_MISMATCH), so the authoritative correction has to carry
      // it. And it must carry THAT payout's own UTR: re-presenting the duplicate UTR is refused by the same
      // unique index that parked the row (409 RESOURCE_CONFLICT), which is exactly why the parked row has to stay
      // NON-TERMINAL - a dead-lettered row could never accept the correct UTR afterwards.
      const authoritativeUtr = `setlutr${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

      const dupAttemptId = `evt_p0_01_dup_${crypto.randomUUID()}`;
      const dupBody = JSON.stringify({
        id: dupAttemptId,
        event: 'payout.processed',
        payoutId: parkedId,
        providerUtr: dupUtr,
        amountPaise: parkedAmountPaise,
      });
      const dupSig = crypto.createHmac('sha256', webhookSecret).update(dupBody, 'utf8').digest('hex');
      const dupWh = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': dupSig },
        body: dupBody,
      });
      const dupText = await dupWh.text();
      assert.equal(dupWh.status, 409, `settling with the duplicate UTR must conflict, not corrupt: ${dupWh.status} ${dupText}`);
      assert.equal((JSON.parse(dupText) as { error?: string }).error, 'RESOURCE_CONFLICT');
      const stillParked = await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
        const r = await client.query<{ status: string }>(
          `SELECT status FROM atithi_v14.payout_outbox WHERE tenant_id = $1 AND id = $2`,
          [tenantId, parkedId]
        );
        return r.rows[0].status;
      });
      assert.equal(stillParked, 'PENDING_RECONCILIATION', 'a rejected correction must leave the payout non-terminal and retryable');

      const eventId = `evt_p0_01_${crypto.randomUUID()}`;
      const rawBody = JSON.stringify({
        id: eventId,
        event: 'payout.processed',
        payoutId: parkedId,
        providerUtr: authoritativeUtr,
        amountPaise: parkedAmountPaise,
      });
      const sig = crypto.createHmac('sha256', webhookSecret).update(rawBody, 'utf8').digest('hex');
      const wh = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig },
        body: rawBody,
      });
      const whText = await wh.text();
      assert.equal(wh.status, 200, `a PENDING_RECONCILIATION row must be settleable by webhook: ${wh.status} ${whText}`);
      assert.equal(
        (JSON.parse(whText) as { payoutReconciled?: boolean }).payoutReconciled,
        true,
        `the webhook must actually reconcile the parked payout: ${whText}`
      );

      const settledRow = await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
        const r = await client.query<{ status: string; provider_utr: string | null }>(
          `SELECT status, provider_utr FROM atithi_v14.payout_outbox WHERE tenant_id = $1 AND id = $2`,
          [tenantId, parkedId]
        );
        return r.rows[0];
      });
      assert.equal(
        settledRow.status,
        'SUCCEEDED',
        'PENDING_RECONCILIATION is reconcilable - a DEAD_LETTER row could never receive this correction'
      );
      // normalizeBankUtr() upper-cases, which is also what makes the unique index a case-insensitive guard.
      assert.equal(settledRow.provider_utr, authoritativeUtr.toUpperCase(), 'the authoritative UTR is what lands on the settled row');

      const finalRec = await readReconcile();
      assert.equal(finalRec.pendingReconciliationCount, 0, 'the unresolved bucket empties once the payout is settled');
      assert.equal(finalRec.duplicateUtrReconciliationCount, 0);
      assert.equal(finalRec.pendingReconciliationPaise, 0);
      assert.equal(
        finalRec.totalSucceededPaise,
        JOB_A_AMOUNT_PAISE + JOB_B_AMOUNT_PAISE,
        'settled money moves into the succeeded total exactly once'
      );
    } finally {
      // Tenant-scoped cleanup of only the rows this test created, so the shared CI database stays clean.
      await adminPool
        .query(`DELETE FROM atithi_v14.payout_outbox WHERE tenant_id = $1 AND id = ANY($2::uuid[])`, [
          tenantId,
          [jobA, jobB],
        ])
        .catch(() => undefined);
      await adminPool.query(`DELETE FROM atithi_v14.webhook_events WHERE tenant_id = $1`, [tenantId]).catch(() => undefined);
      await adminPool.query(`DELETE FROM atithi_product_v1.users WHERE tenant_id = $1`, [tenantId]).catch(() => undefined);
      await adminPool.query(`DELETE FROM atithi_v14.tenants WHERE id = $1`, [tenantId]).catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
      await adminPool.end();
    }
  }
);
