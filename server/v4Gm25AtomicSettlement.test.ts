/**
 * AtithiOps V4 — PACK-W165: Atomic Settlement & Historical UTR Adversarial Tests
 *
 * 17 deterministic tests using a realistic PostgreSQL 16 transaction simulator
 * enforcing FORCE RLS (`app.tenant_id`), 25P02 aborted-tx state semantics, SAVEPOINT
 * stack management, composite tenant-scoped UNIQUE constraints, and client release.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  Gm25AtomicSettlementError,
  buildInsertHistoricalUtrSql,
  buildInsertSettlementSql,
  buildInsertSettlementWebhookSql,
  executeAtomicSettlement,
  type AtomicPoolClient,
  type AtomicQueryablePool,
  type Gm25AtomicSettlementInput,
} from './gm25/gm25AtomicSettlementService';
import type { ParameterizedSqlQuery, QueryResult, SqlBindPrimitive } from './gm25/gm25PgStoreInterfaces';

const TENANT_A = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const TENANT_B = 'f1e2d3c4-b5a6-4987-8654-3210fedcba98';
const PAYLOAD_HASH = 'c'.repeat(64);
const EPFO_DIGEST = 'd'.repeat(64);

interface SimRow {
  tenant_id: string;
  webhook_id?: string;
  settlement_id?: string;
  utr_reference: string;
  idempotency_key?: string;
  amount_paise: string;
  worker_fee_paise: string;
  epfo_verification_digest?: string | null;
}

class PgAbortedTxError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface SimulatorState {
  webhooks: SimRow[];
  settlements: SimRow[];
  historicalUtrs: SimRow[];
}

function createPgTxSimulator(options?: {
  initialState?: Partial<SimulatorState>;
  injectErrorOnTable?: { table: 'webhooks' | 'settlements' | 'historicalUtrs'; sqlState: string };
  failOnRollback?: boolean;
}) {
  const committed: SimulatorState = {
    webhooks: [...(options?.initialState?.webhooks ?? [])],
    settlements: [...(options?.initialState?.settlements ?? [])],
    historicalUtrs: [...(options?.initialState?.historicalUtrs ?? [])],
  };

  const queryLog: Array<{ text: string; values: readonly SqlBindPrimitive[] }> = [];
  let connectCount = 0;
  let beginCount = 0;
  let commitCount = 0;
  let rollbackCount = 0;
  let releaseCalls: Array<Error | boolean | undefined> = [];

  const pool: AtomicQueryablePool = {
    async connect(): Promise<AtomicPoolClient> {
      connectCount += 1;
      let inTx = false;
      let txAborted25P02 = false;
      let boundTenantId: string | null = null;
      let boundRole: string | null = null;
      let activeState: SimulatorState = structuredClone(committed);
      const savepoints = new Map<string, { state: SimulatorState; aborted: boolean }>();

      const client: AtomicPoolClient = {
        async query<TRow = Record<string, unknown>>(
          textOrQuery: string | ParameterizedSqlQuery,
          values: ReadonlyArray<SqlBindPrimitive> = []
        ): Promise<QueryResult<TRow>> {
          const text = typeof textOrQuery === 'string' ? textOrQuery.trim() : textOrQuery.text.trim();
          const bindValues = typeof textOrQuery === 'string' ? values : textOrQuery.values;
          queryLog.push({ text, values: [...bindValues] });

          const upper = text.toUpperCase();

          if (upper === 'BEGIN') {
            inTx = true;
            txAborted25P02 = false;
            boundTenantId = null;
            boundRole = null;
            activeState = structuredClone(committed);
            savepoints.clear();
            beginCount += 1;
            return { rows: [], rowCount: 0, command: 'BEGIN' };
          }

          if (upper === 'ROLLBACK') {
            if (options?.failOnRollback) {
              throw new Error('Connection lost during ROLLBACK');
            }
            inTx = false;
            txAborted25P02 = false;
            savepoints.clear();
            activeState = structuredClone(committed);
            rollbackCount += 1;
            return { rows: [], rowCount: 0, command: 'ROLLBACK' };
          }

          if (upper.startsWith('ROLLBACK TO SAVEPOINT ')) {
            const spName = text.slice('ROLLBACK TO SAVEPOINT '.length).trim();
            const snap = savepoints.get(spName);
            if (!snap) throw new Error(`Savepoint ${spName} does not exist`);
            activeState = structuredClone(snap.state);
            txAborted25P02 = snap.aborted;
            return { rows: [], rowCount: 0, command: 'ROLLBACK' };
          }

          if (upper.startsWith('RELEASE SAVEPOINT ')) {
            if (txAborted25P02) {
              throw new PgAbortedTxError('25P02', 'current transaction is aborted, commands ignored');
            }
            const spName = text.slice('RELEASE SAVEPOINT '.length).trim();
            savepoints.delete(spName);
            return { rows: [], rowCount: 0, command: 'RELEASE' };
          }

          if (upper === 'COMMIT') {
            if (txAborted25P02) {
              // In PG, COMMIT on aborted tx rolls back cleanly, OR rejects if app didn't catch; simulate poisoning detection:
              throw new PgAbortedTxError('25P02', 'COMMIT attempted on poisoned 25P02 transaction');
            }
            committed.webhooks = activeState.webhooks;
            committed.settlements = activeState.settlements;
            committed.historicalUtrs = activeState.historicalUtrs;
            inTx = false;
            commitCount += 1;
            return { rows: [], rowCount: 0, command: 'COMMIT' };
          }

          if (txAborted25P02) {
            throw new PgAbortedTxError(
              '25P02',
              'current transaction is aborted, commands ignored until end of transaction block'
            );
          }

          if (upper.startsWith('SAVEPOINT ')) {
            const spName = text.slice('SAVEPOINT '.length).trim();
            savepoints.set(spName, { state: structuredClone(activeState), aborted: false });
            return { rows: [], rowCount: 0, command: 'SAVEPOINT' };
          }

          if (upper === 'SET LOCAL ROLE APP_RUNTIME') {
            boundRole = 'app_runtime';
            return { rows: [], rowCount: 0, command: 'SET' };
          }

          if (text.includes("set_config('app.tenant_id'")) {
            boundTenantId = String(bindValues[0] ?? '');
            return { rows: [{ set_config: boundTenantId } as TRow], rowCount: 1, command: 'SELECT' };
          }

          // Enforce FORCE RLS before any table operation
          if (!inTx || !boundTenantId) {
            txAborted25P02 = true;
            throw new PgAbortedTxError('42501', 'FORCE RLS violation: app.tenant_id is unset');
          }

          try {
            if (text.startsWith('INSERT INTO gm25_settlement_webhooks')) {
              if (options?.injectErrorOnTable?.table === 'webhooks') {
                throw new PgAbortedTxError(
                  options.injectErrorOnTable.sqlState,
                  'Injected webhook error'
                );
              }
              const [tenantId, webhookId, , , , utrRef, idemKey, amtPaise, feePaise] = bindValues as string[];
              if (tenantId !== boundTenantId) throw new PgAbortedTxError('42501', 'RLS tenant mismatch');
              const dup = activeState.webhooks.find(
                (w) =>
                  w.tenant_id === tenantId &&
                  (w.utr_reference === utrRef || w.idempotency_key === idemKey)
              );
              if (dup) {
                throw new PgAbortedTxError('23505', 'duplicate key violates unique constraint');
              }
              const row: SimRow = {
                tenant_id: tenantId,
                webhook_id: webhookId,
                utr_reference: utrRef,
                idempotency_key: idemKey,
                amount_paise: amtPaise,
                worker_fee_paise: feePaise,
              };
              activeState.webhooks.push(row);
              return { rows: [row as unknown as TRow], rowCount: 1, command: 'INSERT' };
            }

            if (text.startsWith('INSERT INTO gm25_settlements')) {
              if (options?.injectErrorOnTable?.table === 'settlements') {
                throw new PgAbortedTxError(
                  options.injectErrorOnTable.sqlState,
                  'Injected settlement error'
                );
              }
              const [
                tenantId,
                settlementId,
                ,
                webhookId,
                utrRef,
                idemKey,
                ,
                ,
                ,
                ,
                ,
                ,
                netPaise,
                feePaise,
                ,
                epfoDigest,
              ] = bindValues as Array<string | null>;
              if (tenantId !== boundTenantId) throw new PgAbortedTxError('42501', 'RLS tenant mismatch');
              const dup = activeState.settlements.find(
                (s) =>
                  s.tenant_id === tenantId &&
                  (s.utr_reference === utrRef || s.idempotency_key === idemKey)
              );
              if (dup) {
                throw new PgAbortedTxError('23505', 'duplicate settlement UTR');
              }
              const row: SimRow = {
                tenant_id: tenantId!,
                settlement_id: settlementId!,
                webhook_id: webhookId!,
                utr_reference: utrRef!,
                idempotency_key: idemKey!,
                amount_paise: netPaise!,
                worker_fee_paise: feePaise!,
                epfo_verification_digest: epfoDigest ?? null,
              };
              activeState.settlements.push(row);
              return { rows: [row as unknown as TRow], rowCount: 1, command: 'INSERT' };
            }

            if (text.startsWith('INSERT INTO "033k_gm25_historical_utrs"')) {
              if (options?.injectErrorOnTable?.table === 'historicalUtrs') {
                throw new PgAbortedTxError(
                  options.injectErrorOnTable.sqlState,
                  'Injected historical UTR error'
                );
              }
              const [tenantId, utrRef, settlementId, webhookId, , netPaise, feePaise] =
                bindValues as string[];
              if (tenantId !== boundTenantId) throw new PgAbortedTxError('42501', 'RLS tenant mismatch');
              const dup = activeState.historicalUtrs.find(
                (h) => h.tenant_id === tenantId && h.utr_reference === utrRef
              );
              if (dup) {
                throw new PgAbortedTxError('23505', 'duplicate historical UTR');
              }
              const row: SimRow = {
                tenant_id: tenantId,
                utr_reference: utrRef,
                settlement_id: settlementId,
                webhook_id: webhookId,
                amount_paise: netPaise,
                worker_fee_paise: feePaise,
              };
              activeState.historicalUtrs.push(row);
              return { rows: [row as unknown as TRow], rowCount: 1, command: 'INSERT' };
            }

            if (text.includes('FROM "033k_gm25_historical_utrs"')) {
              const [tenantId, utrRef, idemKey] = bindValues as string[];
              const hist = activeState.historicalUtrs.find(
                (h) => h.tenant_id === tenantId && h.utr_reference === utrRef
              );
              if (!hist) return { rows: [], rowCount: 0, command: 'SELECT' };
              const settle = activeState.settlements.find(
                (s) => s.tenant_id === tenantId && s.utr_reference === hist.utr_reference
              );
              const wh = activeState.webhooks.find(
                (w) =>
                  w.tenant_id === tenantId &&
                  (w.utr_reference === hist.utr_reference || w.idempotency_key === idemKey)
              );
              return {
                rows: [
                  {
                    webhook_id: wh?.webhook_id ?? hist.webhook_id ?? null,
                    settlement_id: settle?.settlement_id ?? hist.settlement_id ?? null,
                    historical_utr_present: true,
                  } as unknown as TRow,
                ],
                rowCount: 1,
                command: 'SELECT',
              };
            }

            if (text.includes('FROM gm25_settlement_webhooks')) {
              const [tenantId, utrRef, idemKey] = bindValues as string[];
              const wh = activeState.webhooks.find(
                (w) =>
                  w.tenant_id === tenantId &&
                  (w.utr_reference === utrRef || w.idempotency_key === idemKey)
              );
              if (!wh) return { rows: [], rowCount: 0, command: 'SELECT' };
              const settle = activeState.settlements.find(
                (s) => s.tenant_id === tenantId && s.utr_reference === wh.utr_reference
              );
              return {
                rows: [
                  {
                    webhook_id: wh.webhook_id ?? null,
                    settlement_id: settle?.settlement_id ?? null,
                  } as unknown as TRow,
                ],
                rowCount: 1,
                command: 'SELECT',
              };
            }

            throw new Error(`Unexpected SQL statement in simulator: ${text}`);
          } catch (err) {
            txAborted25P02 = true;
            throw err;
          }
        },
        release(err?: Error | boolean): void {
          releaseCalls.push(err);
        },
      };
      void boundRole;
      return client;
    },
  };

  return {
    pool,
    committed,
    queryLog,
    getMetrics: () => ({ connectCount, beginCount, commitCount, rollbackCount, releaseCalls }),
  };
}

function makeValidInput(overrides: Partial<Gm25AtomicSettlementInput> = {}): Gm25AtomicSettlementInput {
  return {
    tenantId: TENANT_A,
    bookingId: 'bk-gm25-001',
    settlementId: 'stl-gm25-001',
    webhookId: 'wh-gm25-001',
    provider: 'RAZORPAY',
    eventType: 'payout.processed',
    utrReference: 'UTR-AXIS-20261230-001',
    idempotencyKey: 'idem-gm25-001',
    taxSupplyType: 'INTRA_STATE',
    baseAmountPaise: 1_000_000n,
    cgstPaise: 90_000n,
    sgstPaise: 90_000n,
    igstPaise: 0n,
    tdsPaise: 20_000n,
    netPayablePaise: 1_160_000n,
    workerFeePaise: 0n,
    payloadSha256: PAYLOAD_HASH,
    receivedAtIso: '2026-12-30T18:00:00.000Z',
    role: 'app_runtime',
    ...overrides,
  };
}

test('[PACK-W165-01] Executes webhook, settlement ledger, and 033k historical UTR inside ONE shared atomic transaction', async () => {
  const sim = createPgTxSimulator();
  const res = await executeAtomicSettlement({ pool: sim.pool }, makeValidInput());

  assert.equal(res.outcome, 'COMMITTED');
  if (res.outcome !== 'COMMITTED') return;
  assert.equal(res.netPayablePaise, '1160000');
  assert.equal(res.workerFeePaise, '0');
  assert.match(res.receiptSha256, /^[0-9a-f]{64}$/);

  const m = sim.getMetrics();
  assert.equal(m.connectCount, 1);
  assert.equal(m.beginCount, 1);
  assert.equal(m.commitCount, 1);
  assert.equal(m.rollbackCount, 0);
  assert.equal(m.releaseCalls.length, 1);
  assert.equal(m.releaseCalls[0], undefined);

  assert.equal(sim.committed.webhooks.length, 1);
  assert.equal(sim.committed.settlements.length, 1);
  assert.equal(sim.committed.historicalUtrs.length, 1);
});

test('[PACK-W165-02] SAVEPOINT / ROLLBACK TO SAVEPOINT recovers cleanly from 23505 on webhook without 25P02 poison', async () => {
  const sim = createPgTxSimulator({
    initialState: {
      webhooks: [
        {
          tenant_id: TENANT_A,
          webhook_id: 'wh-orig-01',
          utr_reference: 'UTR-AXIS-20261230-001',
          idempotency_key: 'idem-gm25-001',
          amount_paise: '1160000',
          worker_fee_paise: '0',
        },
      ],
      settlements: [
        {
          tenant_id: TENANT_A,
          settlement_id: 'stl-orig-01',
          webhook_id: 'wh-orig-01',
          utr_reference: 'UTR-AXIS-20261230-001',
          idempotency_key: 'idem-gm25-001',
          amount_paise: '1160000',
          worker_fee_paise: '0',
        },
      ],
      historicalUtrs: [
        {
          tenant_id: TENANT_A,
          utr_reference: 'UTR-AXIS-20261230-001',
          settlement_id: 'stl-orig-01',
          webhook_id: 'wh-orig-01',
          amount_paise: '1160000',
          worker_fee_paise: '0',
        },
      ],
    },
  });

  const res = await executeAtomicSettlement(
    { pool: sim.pool },
    makeValidInput({ webhookId: 'wh-retry-02', settlementId: 'stl-retry-02' })
  );

  assert.equal(res.outcome, 'DUPLICATE_UTR');
  if (res.outcome !== 'DUPLICATE_UTR') return;
  assert.equal(res.recoveredFrom23505, true);
  assert.equal(res.existingWebhookId, 'wh-orig-01');
  assert.equal(res.existingSettlementId, 'stl-orig-01');
  assert.equal(res.existingHistoricalUtrPresent, true);
  assert.equal(sim.getMetrics().commitCount, 1);
  assert.ok(sim.queryLog.some((q) => q.text.startsWith('ROLLBACK TO SAVEPOINT ')));
});

test('[PACK-W165-03] SAVEPOINT rolls back 1st+2nd inserts atomically when 3rd insert (033k_gm25_historical_utrs) hits 23505', async () => {
  const sim = createPgTxSimulator({
    initialState: {
      // Pre-seeded historical UTR only (simulates archived UTR from legacy backfill before current batch)
      historicalUtrs: [
        {
          tenant_id: TENANT_A,
          utr_reference: 'UTR-LEGACY-999',
          settlement_id: 'stl-legacy-999',
          webhook_id: 'wh-legacy-999',
          amount_paise: '1160000',
          worker_fee_paise: '0',
        },
      ],
    },
  });

  const res = await executeAtomicSettlement(
    { pool: sim.pool },
    makeValidInput({
      utrReference: 'UTR-LEGACY-999',
      idempotencyKey: 'idem-new-attempt',
      webhookId: 'wh-new-attempt',
      settlementId: 'stl-new-attempt',
    })
  );

  assert.equal(res.outcome, 'DUPLICATE_UTR');
  if (res.outcome !== 'DUPLICATE_UTR') return;
  assert.equal(res.recoveredFrom23505, true);
  assert.equal(res.existingHistoricalUtrPresent, true);
  // Crucial two-table atomicity proof: webhooks & settlements must NOT contain orphaned partial rows!
  assert.equal(sim.committed.webhooks.length, 0);
  assert.equal(sim.committed.settlements.length, 0);
  assert.equal(sim.committed.historicalUtrs.length, 1);
});

test('[PACK-W165-04] Simulator proves 25P02 would poison COMMIT without SAVEPOINT recovery', async () => {
  const sim = createPgTxSimulator();
  const client = await sim.pool.connect();
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT_A]);
  await assert.rejects(() =>
    client.query(
      buildInsertHistoricalUtrSql({
        tenantId: 'wrong-tenant',
        utrReference: 'U1',
        settlementId: 'S1',
        webhookId: 'W1',
        provider: 'RAZORPAY',
        netPayablePaise: '100',
        workerFeePaise: '0',
        recordedAtIso: '2026-12-30T18:00:00.000Z',
      })
    )
  );
  await assert.rejects(
    () => client.query('COMMIT'),
    (err: unknown) => (err as { code?: string }).code === '25P02'
  );
  client.release();
});

test('[PACK-W165-05] Unexpected DB error (non-23505) triggers full ROLLBACK, zero COMMIT, and releases client', async () => {
  const sim = createPgTxSimulator({
    injectErrorOnTable: { table: 'settlements', sqlState: '23514' },
  });

  await assert.rejects(
    () => executeAtomicSettlement({ pool: sim.pool }, makeValidInput()),
    (err: unknown) =>
      err instanceof Gm25AtomicSettlementError &&
      err.code === 'DB_TRANSACTION_FAILED' &&
      err.sqlState === '23514'
  );

  const m = sim.getMetrics();
  assert.equal(m.beginCount, 1);
  assert.equal(m.commitCount, 0);
  assert.equal(m.rollbackCount, 1);
  assert.deepEqual(m.releaseCalls, [undefined]);
  assert.equal(sim.committed.webhooks.length, 0);
  assert.equal(sim.committed.settlements.length, 0);
});

test('[PACK-W165-06] Passes Error to client.release(err) when ROLLBACK itself fails so poisoned client is destroyed', async () => {
  const sim = createPgTxSimulator({
    injectErrorOnTable: { table: 'settlements', sqlState: '40001' },
    failOnRollback: true,
  });

  await assert.rejects(() => executeAtomicSettlement({ pool: sim.pool }, makeValidInput()));
  const m = sim.getMetrics();
  assert.equal(m.commitCount, 0);
  assert.equal(m.releaseCalls.length, 1);
  assert.ok(m.releaseCalls[0] instanceof Error);
});

test('[PACK-W165-07] Executes FORCE RLS set_config(app.tenant_id, $1, true) and SET LOCAL ROLE before any table write', async () => {
  const sim = createPgTxSimulator();
  await executeAtomicSettlement({ pool: sim.pool }, makeValidInput());

  assert.equal(sim.queryLog[0].text, 'BEGIN');
  assert.equal(sim.queryLog[1].text, 'SET LOCAL ROLE app_runtime');
  assert.equal(sim.queryLog[2].text, "SELECT set_config('app.tenant_id', $1, true)");
  assert.deepEqual(sim.queryLog[2].values, [TENANT_A.toLowerCase()]);
  assert.ok(sim.queryLog[3].text.startsWith('SAVEPOINT '));
});

test('[PACK-W165-08] Rejects empty or invalid tenantId fail-closed BEFORE pool.connect() or BEGIN', async () => {
  const sim = createPgTxSimulator();
  for (const badTenant of ['', 'not-a-uuid', '00000000-0000-0000-0000-000000000000']) {
    await assert.rejects(
      () => executeAtomicSettlement({ pool: sim.pool }, makeValidInput({ tenantId: badTenant })),
      (err: unknown) => err instanceof Gm25AtomicSettlementError && err.code === 'INVALID_TENANT_ID'
    );
  }
  assert.equal(sim.getMetrics().connectCount, 0);
});

test('[PACK-W165-09] Enforces worker_fee_paise === 0 invariant fail-closed before BEGIN', async () => {
  const sim = createPgTxSimulator();
  for (const badFee of [1n, '25', -1n, 0 as unknown as bigint]) {
    await assert.rejects(
      () => executeAtomicSettlement({ pool: sim.pool }, makeValidInput({ workerFeePaise: badFee })),
      (err: unknown) =>
        err instanceof Gm25AtomicSettlementError && err.code === 'WORKER_FEE_FORBIDDEN'
    );
  }
  assert.equal(sim.getMetrics().connectCount, 0);
});

test('[PACK-W165-10] Rejects JS Number, floats, scientific notation, whitespace, and negative paise fail-closed', async () => {
  const sim = createPgTxSimulator();
  for (const badAmt of [1000, 100.5, '100.50', '1e6', ' 100 ', -50n]) {
    await assert.rejects(
      () =>
        executeAtomicSettlement(
          { pool: sim.pool },
          makeValidInput({ baseAmountPaise: badAmt as bigint })
        ),
      (err: unknown) =>
        err instanceof Gm25AtomicSettlementError && err.code === 'INVALID_PAISE_AMOUNT'
    );
  }
  assert.equal(sim.getMetrics().connectCount, 0);
});

test('[PACK-W165-11] Preserves BigInt paise precision strictly above Number.MAX_SAFE_INTEGER across all 3 tables', async () => {
  const sim = createPgTxSimulator();
  const hugeBase = '900719925474099301';
  const hugeNet = (BigInt(hugeBase) + 18_000n - 2_000n).toString();
  const res = await executeAtomicSettlement(
    { pool: sim.pool },
    makeValidInput({
      taxSupplyType: 'INTER_STATE',
      baseAmountPaise: hugeBase,
      cgstPaise: '0',
      sgstPaise: '0',
      igstPaise: '18000',
      tdsPaise: '2000',
      netPayablePaise: hugeNet,
    })
  );
  assert.equal(res.outcome, 'COMMITTED');
  if (res.outcome !== 'COMMITTED') return;
  assert.equal(res.netPayablePaise, hugeNet);
  assert.equal(sim.committed.settlements[0].amount_paise, hugeNet);
  assert.equal(sim.committed.historicalUtrs[0].amount_paise, hugeNet);
});

test('[PACK-W165-12] Enforces GST intra/inter-state rules and GST+TDS netPayablePaise reconciliation math', async () => {
  const sim = createPgTxSimulator();
  await assert.rejects(
    () => executeAtomicSettlement({ pool: sim.pool }, makeValidInput({ igstPaise: 100n })),
    (err: unknown) =>
      err instanceof Gm25AtomicSettlementError && err.code === 'GST_TDS_MATH_MISMATCH'
  );
  await assert.rejects(
    () =>
      executeAtomicSettlement(
        { pool: sim.pool },
        makeValidInput({ netPayablePaise: 999_999n })
      ),
    (err: unknown) =>
      err instanceof Gm25AtomicSettlementError && err.code === 'GST_TDS_MATH_MISMATCH'
  );
  assert.equal(sim.getMetrics().connectCount, 0);
});

test('[PACK-W165-13] Strict parameterized SQL audit: contiguous $1..$N placeholders & zero interpolated values', () => {
  const q1 = buildInsertSettlementWebhookSql({
    tenantId: TENANT_A,
    webhookId: 'wh-sentinel-01',
    settlementId: 'stl-sentinel-01',
    provider: 'CASHFREE',
    eventType: 'payout.settled',
    utrReference: 'UTR-SENTINEL-VAL',
    idempotencyKey: 'idem-sentinel-val',
    amountPaise: '50000',
    workerFeePaise: '0',
    payloadSha256: PAYLOAD_HASH,
    receivedAtIso: '2026-12-30T18:00:00.000Z',
  });
  const q2 = buildInsertSettlementSql({
    tenantId: TENANT_A,
    settlementId: 'stl-sentinel-01',
    bookingId: 'bk-sentinel-01',
    webhookId: 'wh-sentinel-01',
    utrReference: 'UTR-SENTINEL-VAL',
    idempotencyKey: 'idem-sentinel-val',
    taxSupplyType: 'INTRA_STATE',
    baseAmountPaise: '50000',
    cgstPaise: '0',
    sgstPaise: '0',
    igstPaise: '0',
    tdsPaise: '0',
    netPayablePaise: '50000',
    workerFeePaise: '0',
    reconciliationStatus: 'SETTLED',
    epfoVerificationDigest: EPFO_DIGEST,
    settledAtIso: '2026-12-30T18:00:00.000Z',
  });
  const q3 = buildInsertHistoricalUtrSql({
    tenantId: TENANT_A,
    utrReference: 'UTR-SENTINEL-VAL',
    settlementId: 'stl-sentinel-01',
    webhookId: 'wh-sentinel-01',
    provider: 'CASHFREE',
    netPayablePaise: '50000',
    workerFeePaise: '0',
    recordedAtIso: '2026-12-30T18:00:00.000Z',
  });

  for (const q of [q1, q2, q3]) {
    assert.equal(q.text.includes('UTR-SENTINEL-VAL'), false);
    assert.equal(q.text.includes('idem-sentinel-val'), false);
    assert.equal(q.text.includes(TENANT_A), false);
    const nums = Array.from(q.text.matchAll(/\$(\d+)/g)).map((m) => Number(m[1]));
    const uniqueSorted = Array.from(new Set(nums)).sort((a, b) => a - b);
    assert.equal(uniqueSorted.length, q.values.length);
  }
});

test('[PACK-W165-14] Multi-tenant composite uniqueness: same UTR & idempotencyKey succeed cleanly across Tenant A and Tenant B', async () => {
  const sim = createPgTxSimulator();
  const resA = await executeAtomicSettlement({ pool: sim.pool }, makeValidInput({ tenantId: TENANT_A }));
  const resB = await executeAtomicSettlement({ pool: sim.pool }, makeValidInput({ tenantId: TENANT_B }));
  assert.equal(resA.outcome, 'COMMITTED');
  assert.equal(resB.outcome, 'COMMITTED');
  assert.equal(sim.committed.webhooks.length, 2);
  assert.equal(sim.committed.settlements.length, 2);
  assert.equal(sim.committed.historicalUtrs.length, 2);
});

test('[PACK-W165-15] Rejects raw Aadhaar, PAN, or Indian mobile numbers in identifiers before BEGIN', async () => {
  const sim = createPgTxSimulator();
  const rawPan = `${'ABCDE'}${'1234F'}`;
  await assert.rejects(
    () =>
      executeAtomicSettlement(
        { pool: sim.pool },
        makeValidInput({ bookingId: `bk-${rawPan}` })
      ),
    (err: unknown) =>
      err instanceof Gm25AtomicSettlementError && err.code === 'UNMASKED_PII_REJECTED'
  );
  assert.equal(sim.getMetrics().connectCount, 0);
});

test('[PACK-W165-16] Optional EPFO verification digest hook binds digest on success and rejects before BEGIN on failure', async () => {
  const sim = createPgTxSimulator();

  await assert.rejects(
    () =>
      executeAtomicSettlement(
        {
          pool: sim.pool,
          epfoDigestHook: {
            async verifyDigest() {
              return { verified: false, code: 'UNPAID_CHALLAN' };
            },
          },
        },
        makeValidInput()
      ),
    (err: unknown) =>
      err instanceof Gm25AtomicSettlementError && err.code === 'EPFO_DIGEST_REJECTED'
  );
  assert.equal(sim.getMetrics().connectCount, 0);

  const okRes = await executeAtomicSettlement(
    {
      pool: sim.pool,
      epfoDigestHook: {
        async verifyDigest() {
          return { verified: true, digest: EPFO_DIGEST };
        },
      },
    },
    makeValidInput()
  );
  assert.equal(okRes.outcome, 'COMMITTED');
  if (okRes.outcome !== 'COMMITTED') return;
  assert.equal(okRes.epfoVerificationDigest, EPFO_DIGEST);
  assert.equal(sim.committed.settlements[0].epfo_verification_digest, EPFO_DIGEST);
});

test('[PACK-W165-17] Static hygiene: zero Number()/parseFloat() money calls, zero Math.random, zero secrets, zero CSS', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'gm25', 'gm25AtomicSettlementService.ts'),
    'utf8'
  );
  assert.equal(src.includes('Math.random'), false);
  assert.equal(/\bNumber\s*\(/.test(src), false);
  assert.equal(/\bparseFloat\s*\(/.test(src), false);
  assert.equal(/dark:|bg-white|className/.test(src), false);
  assert.equal(/sk_live_|AKIA[0-9A-Z]{16}|-----BEGIN/.test(src), false);
});
