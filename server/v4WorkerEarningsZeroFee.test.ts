/**
 * AtithiOps V4 — PACK-W73 Financial ₹0 Worker-Fee & Direct-DBT Invariant Tests
 *
 * Covers `src/domain/v4WorkerEarningsZeroFee.ts`:
 *   - Exact BigInt arithmetic for large multi-shift / beyond-MAX_SAFE_INTEGER totals
 *   - Exact Indian-grouping INR string formatting with zero float drift
 *   - Permanent workerFeePaise === 0n enforcement (rejects fee=1n, platformFeePaise=50, floats)
 *   - Zero worker wallet / wallet credit / wallet debit / cash rejection
 *   - Rejecting negative amounts, NaN, Infinity, floats, unsafe JS integers, and cross-currency inputs
 *
 * Zero database/server boot required (0 fail, 0 skip).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DIRECT_BANK_DBT_RAIL,
  PERMANENT_WORKER_FEE_PAISE,
  REQUIRED_WORKER_CURRENCY,
  WorkerZeroFeeInvariantError,
  ZERO_WORKER_WALLET_MODEL,
  assertDirectBankDbtRail,
  assertInrCurrency,
  assertNoWorkerWalletOrFeeLeak,
  assertPermanentZeroWorkerFee,
  computeWorkerShiftEarningsBigInt,
  formatExactInrFromPaiseBigInt,
  parseExactPaiseBigInt,
  summarizeWorkerDbtPayouts,
} from '../src/domain/v4WorkerEarningsZeroFee';

test('[W73-ZFE-01] Exact BigInt shift earnings & large multi-crore batch totals with zero float drift', () => {
  assert.equal(PERMANENT_WORKER_FEE_PAISE, 0n);
  assert.equal(ZERO_WORKER_WALLET_MODEL, 'NO_WORKER_WALLET');
  assert.equal(DIRECT_BANK_DBT_RAIL, 'DIRECT_BANK_DBT');
  assert.equal(REQUIRED_WORKER_CURRENCY, 'INR');

  const single = computeWorkerShiftEarningsBigInt({
    shiftId: 'shift-hyd-01',
    basePayPaise: 120000n, // ₹1,200.00
    overtimePayPaise: 25050n, // ₹250.50
    boosterPayPaise: 15000, // ₹150.00
    reimbursementPaise: '5025', // ₹50.25
    workerFeePaise: 0n,
    currency: 'INR',
    settlementRail: 'DIRECT_BANK_DBT',
  });

  assert.equal(single.grossPayPaise, 165075n);
  assert.equal(single.workerFeePaise, 0n);
  assert.equal(single.netDbtPayablePaise, 165075n);
  assert.equal(single.settlementRail, 'DIRECT_BANK_DBT');
  assert.equal(single.walletModel, 'NO_WORKER_WALLET');
  assert.equal(single.walletBalanceSupported, false);
  assert.equal(single.formattedWorkerFeeInr, '₹0.00');
  assert.equal(single.formattedNetInr, '₹1,650.75');

  // Beyond Number.MAX_SAFE_INTEGER (9_007_199_254_740_991): exact integer precision preserved
  const hugeShiftA = 90_071_992_547_409_931n; // ₹90,07,19,92,54,74,099.31
  const hugeShiftB = 10_000_000_000_000_070n; // ₹10,00,00,00,00,00,000.70
  const summary = summarizeWorkerDbtPayouts([
    { shiftId: 's-1', basePayPaise: hugeShiftA, overtimePayPaise: 99n },
    { shiftId: 's-2', basePayPaise: hugeShiftB, boosterPayPaise: 1n },
  ]);

  const expectedTotal = hugeShiftA + 99n + hugeShiftB + 1n; // 100071992547410101n
  assert.equal(summary.shiftCount, 2);
  assert.equal(summary.totalGrossPaise, expectedTotal);
  assert.equal(summary.totalWorkerFeePaise, 0n);
  assert.equal(summary.totalNetDbtPayablePaise, expectedTotal);
  assert.equal(summary.formattedTotalWorkerFeeInr, '₹0.00');
  assert.equal(summary.formattedTotalNetInr, '₹1,00,07,19,92,54,74,101.01');
});

test('[W73-ZFE-02] Exact Indian-grouping INR formatter avoids float division drift', () => {
  assert.equal(formatExactInrFromPaiseBigInt(0n), '₹0.00');
  assert.equal(formatExactInrFromPaiseBigInt(5n), '₹0.05');
  assert.equal(formatExactInrFromPaiseBigInt(1999n), '₹19.99');
  assert.equal(formatExactInrFromPaiseBigInt(125000n), '₹1,250.00');
  assert.equal(formatExactInrFromPaiseBigInt(123456789n), '₹12,34,567.89');
  assert.equal(formatExactInrFromPaiseBigInt(125000n, { includePaiseDecimals: false }), '₹1,250');
  assert.equal(formatExactInrFromPaiseBigInt(125050n, { includePaiseDecimals: false }), '₹1,250.50');
  assert.equal(formatExactInrFromPaiseBigInt(9007199254740993n), '₹9,00,71,99,25,47,409.93');
});

test('[W73-ZFE-03] Adversarial: rejects non-zero worker fees (1n, 1, nested fee keys) forever', () => {
  for (const badFee of [1n, 100n, 1, 500, '1', '50']) {
    assert.throws(
      () => assertPermanentZeroWorkerFee(badFee),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'NON_ZERO_WORKER_FEE'
    );
    assert.throws(
      () =>
        computeWorkerShiftEarningsBigInt({
          basePayPaise: 100000n,
          workerFeePaise: badFee as unknown as 0n,
        }),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'NON_ZERO_WORKER_FEE'
    );
  }

  for (const feeKey of ['feePaise', 'platformFeePaise', 'commissionPaise', 'serviceChargePaise', 'deductionPaise']) {
    assert.throws(
      () =>
        computeWorkerShiftEarningsBigInt({
          basePayPaise: 100000n,
          [feeKey]: 1n,
        }),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'NON_ZERO_WORKER_FEE'
    );
  }
});

test('[W73-ZFE-04] Adversarial: rejects worker wallet modes (credit/debit/stored value), cash, and wallet fields', () => {
  for (const badRail of ['WALLET', 'WALLET_CREDIT', 'WALLET_DEBIT', 'STORED_VALUE', 'CASH', 'PREPAID_WALLET']) {
    assert.throws(
      () => assertDirectBankDbtRail(badRail),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'FORBIDDEN_WALLET_MODE'
    );
    assert.throws(
      () =>
        computeWorkerShiftEarningsBigInt({
          basePayPaise: 100000n,
          settlementRail: badRail,
        }),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'FORBIDDEN_WALLET_MODE'
    );
  }

  assert.throws(
    () => assertDirectBankDbtRail('UPI'),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'UNSUPPORTED_SETTLEMENT_RAIL'
  );

  for (const walletObj of [
    { walletBalancePaise: 0n },
    { workerWallet: { id: 'w-1' } },
    { walletBalanceSupported: true },
    { walletCreditPaise: 5000n },
    { walletDebitPaise: 100n },
    { ledgerBalancePaise: 0 },
    { nested: [{ walletId: 'wal_1' }] },
  ]) {
    assert.throws(
      () => assertNoWorkerWalletOrFeeLeak(walletObj),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'FORBIDDEN_WALLET_FIELD'
    );
  }

  assert.throws(
    () =>
      computeWorkerShiftEarningsBigInt({
        basePayPaise: 100000n,
        mode: 'WALLET_CREDIT',
      }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'FORBIDDEN_WALLET_MODE'
  );
});

test('[W73-ZFE-05] Adversarial: rejects negatives, floats, NaN, Infinity, unsafe JS ints, and cross-currency inputs', () => {
  for (const neg of [-1n, -100n, -1, '-500']) {
    assert.throws(
      () => parseExactPaiseBigInt(neg, 'basePayPaise'),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'NEGATIVE_PAISE_AMOUNT'
    );
    assert.throws(
      () => computeWorkerShiftEarningsBigInt({ basePayPaise: neg as unknown as bigint }),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'NEGATIVE_PAISE_AMOUNT'
    );
  }

  for (const flt of [12.34, 0.1 + 0.2, 100.5]) {
    assert.throws(
      () => parseExactPaiseBigInt(flt, 'basePayPaise'),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'NON_INTEGER_PAISE'
    );
  }

  for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '12.34', '', 'abc', null, true]) {
    assert.throws(
      () => parseExactPaiseBigInt(badNum, 'basePayPaise'),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'INVALID_PAISE_INPUT'
    );
  }

  assert.throws(
    () => parseExactPaiseBigInt(Number.MAX_SAFE_INTEGER + 1, 'basePayPaise'),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'UNSAFE_NUMBER_PAISE'
  );

  for (const fx of ['USD', 'EUR', 'AED', 'GBP', '', null]) {
    assert.throws(
      () => assertInrCurrency(fx),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'UNSUPPORTED_CURRENCY'
    );
    assert.throws(
      () => computeWorkerShiftEarningsBigInt({ basePayPaise: 50000n, currency: fx as string }),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'UNSUPPORTED_CURRENCY'
    );
  }
});
