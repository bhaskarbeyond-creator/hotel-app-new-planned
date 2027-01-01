import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  SettlementReconciliationError,
  assertValidSettlementBatch,
  reconcileSettlementBatch,
  type SettlementBatchInput,
} from './v4SettlementBatchReconciler.js';

describe('AtithiOps V4 — BigInt-Paise Double-Entry Settlement & UTR Reconciler', () => {
  it('1. reconciles multi-line DBT batch with exact BigInt conservation and JSON.stringify round-trip safety', () => {
    const batch: SettlementBatchInput = {
      batchId: 'batch-hyd-2026-12-31-01',
      tenantId: 'tenant-atithi-v4',
      // (120000 + 80000) + (15000 + 10000) + (40500) - (2500) = 263000n
      buyerInvoiceTotalPaise: '263000',
      lineItems: [
        {
          lineId: 'ln-1',
          workerId: 'wrk-1',
          utr: 'utr_hdfc_20261231_001',
          payoutChannel: 'DIRECT_BANK_DBT',
          workerDirectDbtPaise: 120000n,
          workerPlatformFeePaise: 0n,
          agencyMarginPaise: 15000n,
          gstPaise: 24300n,
          tdsPaise: 1500n,
        },
        {
          lineId: 'ln-2',
          workerId: 'wrk-2',
          utr: 'UTR_ICICI_20261231_002',
          payoutChannel: 'IMPS_DBT',
          workerDirectDbtPaise: '80000',
          workerPlatformFeePaise: '0',
          agencyMarginPaise: '10000',
          gstPaise: '16200',
          tdsPaise: '1000',
        },
      ],
    };

    const res = reconcileSettlementBatch(batch);
    assert.equal(res.ok, true, `Unexpected violations: ${JSON.stringify(res.violations)}`);
    assert.equal(res.directDbtOnly, true);
    assert.equal(res.zeroWorkerFeeEnforced, true);
    assert.equal(res.lines.length, 2);
    assert.equal(res.lines[0].normalizedUtr, 'UTR_HDFC_20261231_001');
    assert.deepEqual(res.totals, {
      lineCount: '2',
      workerDirectDbtPaise: '200000',
      workerPlatformFeePaise: '0',
      agencyMarginPaise: '25000',
      gstPaise: '40500',
      tdsPaise: '2500',
      computedTotalPaise: '263000',
      buyerInvoiceTotalPaise: '263000',
      driftPaise: '0',
    });

    // Must serialize cleanly through JSON.stringify without throwing BigInt TypeError
    const jsonRoundTrip = JSON.parse(JSON.stringify(res)) as typeof res;
    assert.equal(jsonRoundTrip.totals?.computedTotalPaise, '263000');
  });

  it('2. fails closed on even 1n paisa double-entry conservation drift (+1n and -1n)', () => {
    const baseLine = {
      lineId: 'ln-exact',
      workerId: 'wrk-1',
      utr: 'UTR_DRIFT_0001',
      payoutChannel: 'DIRECT_BANK_DBT' as const,
      workerDirectDbtPaise: 100000n,
      workerPlatformFeePaise: 0n,
      agencyMarginPaise: 12000n,
      gstPaise: 20160n,
      tdsPaise: 1200n, // computed = 130960n
    };

    const plusOneDrift = reconcileSettlementBatch({
      batchId: 'batch-drift-plus',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: 130959n, // computed - buyer = +1n drift
      lineItems: [baseLine],
    });
    assert.equal(plusOneDrift.ok, false);
    assert.equal(plusOneDrift.totals?.driftPaise, '1');
    assert.equal(plusOneDrift.violations[0]?.code, 'DOUBLE_ENTRY_CONSERVATION_DRIFT');

    const minusOneDrift = reconcileSettlementBatch({
      batchId: 'batch-drift-minus',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: '130961', // computed - buyer = -1n drift
      lineItems: [baseLine],
    });
    assert.equal(minusOneDrift.ok, false);
    assert.equal(minusOneDrift.totals?.driftPaise, '-1');
    assert.equal(minusOneDrift.violations[0]?.code, 'DOUBLE_ENTRY_CONSERVATION_DRIFT');
  });

  it('3. reconciles high-precision batch totals > Number.MAX_SAFE_INTEGER with zero float rounding drift', () => {
    // 9007199254740993n + 9007199254740995n + 500001n + 90001n - 10001n = 18014398510061989n
    const largeBatch: SettlementBatchInput = {
      batchId: 'batch-mega-precision',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: '18014398510061989',
      lineItems: [
        {
          lineId: 'big-1',
          workerId: 'wrk-1',
          utr: 'UTR_MEGA_2026_001',
          payoutChannel: 'NEFT_DBT',
          workerDirectDbtPaise: 9007199254740993n,
          workerPlatformFeePaise: 0n,
          agencyMarginPaise: 300000n,
          gstPaise: 54000n,
          tdsPaise: 6000n,
        },
        {
          lineId: 'big-2',
          workerId: 'wrk-2',
          utr: 'UTR_MEGA_2026_002',
          payoutChannel: 'UPI_DBT',
          workerDirectDbtPaise: '9007199254740995',
          workerPlatformFeePaise: '0',
          agencyMarginPaise: '200001',
          gstPaise: '36001',
          tdsPaise: '4001',
        },
      ],
    };

    const res = reconcileSettlementBatch(largeBatch);
    assert.equal(res.ok, true);
    assert.equal(res.totals?.workerDirectDbtPaise, '18014398509481988');
    assert.equal(res.totals?.computedTotalPaise, '18014398510061989');
    assert.equal(res.totals?.driftPaise, '0');

    // Verify 1n difference beyond MAX_SAFE_INTEGER is still caught!
    const offByOneLarge = reconcileSettlementBatch({
      ...largeBatch,
      buyerInvoiceTotalPaise: '18014398510061988',
    });
    assert.equal(offByOneLarge.ok, false);
    assert.equal(offByOneLarge.totals?.driftPaise, '1');
    assert.equal(offByOneLarge.violations[0]?.code, 'DOUBLE_ENTRY_CONSERVATION_DRIFT');
  });

  it('4. permanently rejects non-zero workerPlatformFeePaise on any line item', () => {
    const res = reconcileSettlementBatch({
      batchId: 'batch-fee-violation',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: '118000',
      lineItems: [
        {
          lineId: 'fee-bad-1',
          workerId: 'wrk-1',
          utr: 'UTR_FEE_TEST_01',
          payoutChannel: 'DIRECT_BANK_DBT',
          workerDirectDbtPaise: '100000',
          workerPlatformFeePaise: '1', // Even 1 paisa worker fee is forbidden forever!
          agencyMarginPaise: '10000',
          gstPaise: '9000',
          tdsPaise: '1000',
        },
      ],
    });

    assert.equal(res.ok, false);
    assert.equal(res.zeroWorkerFeeEnforced, false);
    assert.ok(
      res.violations.some(
        (v) => v.code === 'WORKER_FEE_INVARIANT_VIOLATION' && v.lineId === 'fee-bad-1'
      )
    );
  });

  it('5. strictly forbids WALLET payout channels and enforces Direct Bank DBT rails only', () => {
    const walletAttempt = reconcileSettlementBatch({
      batchId: 'batch-wallet-attempt',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: '100000',
      lineItems: [
        {
          lineId: 'wal-1',
          workerId: 'wrk-1',
          utr: 'UTR_WALLET_0001',
          payoutChannel: 'WALLET',
          workerDirectDbtPaise: '100000',
          workerPlatformFeePaise: '0',
          agencyMarginPaise: '0',
          gstPaise: '0',
          tdsPaise: '0',
        },
      ],
    });

    assert.equal(walletAttempt.ok, false);
    assert.equal(walletAttempt.directDbtOnly, false);
    assert.ok(walletAttempt.violations.some((v) => v.code === 'FORBIDDEN_WALLET_CHANNEL'));

    const unknownChannel = reconcileSettlementBatch({
      batchId: 'batch-unknown-chan',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: '100000',
      lineItems: [
        {
          lineId: 'unk-1',
          workerId: 'wrk-1',
          utr: 'UTR_UNKNOWN_001',
          payoutChannel: 'CASH_COUNTER',
          workerDirectDbtPaise: '100000',
          workerPlatformFeePaise: '0',
          agencyMarginPaise: '0',
          gstPaise: '0',
          tdsPaise: '0',
        },
      ],
    });
    assert.equal(unknownChannel.ok, false);
    assert.ok(unknownChannel.violations.some((v) => v.code === 'INVALID_PAYOUT_CHANNEL'));
  });

  it('6. detects case-insensitive & whitespace duplicate UTRs, duplicate lineIds, and malformed UTRs', () => {
    const res = reconcileSettlementBatch({
      batchId: 'batch-dup-utr',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: '200000',
      lineItems: [
        {
          lineId: 'ln-a',
          workerId: 'wrk-1',
          utr: 'utr_bank_998877',
          payoutChannel: 'DIRECT_BANK_DBT',
          workerDirectDbtPaise: '100000',
          workerPlatformFeePaise: '0',
          agencyMarginPaise: '0',
          gstPaise: '0',
          tdsPaise: '0',
        },
        {
          lineId: 'ln-b',
          workerId: 'wrk-2',
          utr: '  UTR_BANK_998877 ', // Same UTR in uppercase + spaces
          payoutChannel: 'DIRECT_BANK_DBT',
          workerDirectDbtPaise: '100000',
          workerPlatformFeePaise: '0',
          agencyMarginPaise: '0',
          gstPaise: '0',
          tdsPaise: '0',
        },
      ],
    });

    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.code === 'DUPLICATE_UTR' && v.lineId === 'ln-b'));

    const badUtrRes = reconcileSettlementBatch({
      batchId: 'batch-bad-utr',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: '100000',
      lineItems: [
        {
          lineId: 'ln-a',
          workerId: 'wrk-1',
          utr: '123',
          payoutChannel: 'DIRECT_BANK_DBT',
          workerDirectDbtPaise: '100000',
          workerPlatformFeePaise: '0',
          agencyMarginPaise: '0',
          gstPaise: '0',
          tdsPaise: '0',
        },
      ],
    });
    assert.equal(badUtrRes.ok, false);
    assert.ok(badUtrRes.violations.some((v) => v.code === 'INVALID_UTR'));
  });

  it('7. rejects raw JS number money, negative BigInt, malformed strings (007/10.50/-5), and empty batches', () => {
    const floatRes = reconcileSettlementBatch({
      batchId: 'batch-float',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: 100000 as unknown as bigint,
      lineItems: [
        {
          lineId: 'ln-f',
          workerId: 'wrk-1',
          utr: 'UTR_FLOAT_0001',
          payoutChannel: 'DIRECT_BANK_DBT',
          workerDirectDbtPaise: 100000.5 as unknown as bigint,
          workerPlatformFeePaise: '0',
          agencyMarginPaise: '-5',
          gstPaise: '007',
          tdsPaise: -1n,
        },
      ],
    });

    assert.equal(floatRes.ok, false);
    const codes = new Set(floatRes.violations.map((v) => v.code));
    assert.ok(codes.has('UNSAFE_NUMBER_MONEY'));
    assert.ok(codes.has('INVALID_PAISE_AMOUNT'));

    const emptyRes = reconcileSettlementBatch({
      batchId: 'batch-empty',
      tenantId: 'tenant-1',
      buyerInvoiceTotalPaise: '0',
      lineItems: [],
    });
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.violations[0]?.code, 'EMPTY_BATCH');
  });

  it('8. throws SettlementReconciliationError from assertValidSettlementBatch on violations', () => {
    assert.throws(
      () =>
        assertValidSettlementBatch({
          batchId: 'batch-throw',
          tenantId: 'tenant-1',
          buyerInvoiceTotalPaise: '999999',
          lineItems: [
            {
              lineId: 'ln-throw',
              workerId: 'wrk-1',
              utr: 'UTR_THROW_0001',
              payoutChannel: 'DIRECT_BANK_DBT',
              workerDirectDbtPaise: '100000',
              workerPlatformFeePaise: '0',
              agencyMarginPaise: '0',
              gstPaise: '0',
              tdsPaise: '0',
            },
          ],
        }),
      (err: unknown) =>
        err instanceof SettlementReconciliationError &&
        err.code === 'SETTLEMENT_RECONCILIATION_FAILED' &&
        err.violations.some((v) => v.code === 'DOUBLE_ENTRY_CONSERVATION_DRIFT')
    );
  });

  it('9. guarantees ZERO Number() usage and zero external dependencies inside server/v4SettlementBatchReconciler.ts', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4SettlementBatchReconciler.ts'),
      'utf8'
    );
    // Strip block comments and check runtime code contains zero Number() calls
    const withoutComments = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.equal(/\bNumber\s*\(/.test(withoutComments), false, 'Must use zero Number() on money');
    assert.equal(/\bimport\s+/.test(source), false);
    assert.equal(/\brequire\s*\(/.test(source), false);
  });
});
