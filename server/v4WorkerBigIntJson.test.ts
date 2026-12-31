/**
 * AtithiOps V4 — PACK-W88 BigInt Paise Decimal-String JSON Serialization Tests
 *
 * Verifies:
 *   1. `paiseToDecimalString` converts `0n`, `5n`, `10050n`, and `9007199254740993n`
 *      (`> Number.MAX_SAFE_INTEGER`) to exact base-10 strings with zero float drift.
 *   2. `serializeWorkerEarningsDto`, `deserializeWorkerEarningsDto`,
 *      `serializeWorkerDbtPayoutSummaryDto`, `deserializeWorkerDbtPayoutSummaryDto`, and
 *      direct `JSON.stringify(...)` on computed BigInt objects never throw
 *      `TypeError: Do not know how to serialize a BigInt` and round-trip losslessly.
 *   3. Permanent invariants (`workerFeePaise === '0'`, `NO_WORKER_WALLET`,
 *      `walletBalanceSupported: false`, `DIRECT_BANK_DBT`, `INR`) & adversarial fail-closed checks.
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
  computeWorkerShiftEarningsBigInt,
  deserializeWorkerDbtPayoutSummaryDto,
  deserializeWorkerEarningsDto,
  paiseToDecimalString,
  serializeWorkerDbtPayoutSummaryDto,
  serializeWorkerEarningsDto,
  summarizeWorkerDbtPayouts,
} from '../src/domain/v4WorkerEarningsZeroFee';

test('[W88-JSON-01] paiseToDecimalString preserves exact integer paise precision across 0n, 5n, 10050n, and >MAX_SAFE_INTEGER', () => {
  assert.equal(paiseToDecimalString(0n), '0');
  assert.equal(paiseToDecimalString(5n), '5');
  assert.equal(paiseToDecimalString(10050n), '10050');
  assert.equal(paiseToDecimalString(9007199254740993n), '9007199254740993');
  assert.equal(paiseToDecimalString('0009007199254740993'), '9007199254740993');

  for (const invalid of [-1n, -50, 12.34, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '100.5', '1e5']) {
    assert.throws(
      () => paiseToDecimalString(invalid as unknown as bigint),
      (err: unknown) => err instanceof WorkerZeroFeeInvariantError
    );
  }
});

test('[W88-JSON-02] serializeWorkerEarningsDto & JSON.stringify round-trip cleanly across 0n, 5n, 10050n, and 9007199254740993n', () => {
  const cases: ReadonlyArray<{ shiftId: string; paise: bigint; expectedInr: string }> = [
    { shiftId: 'shift-w88-zero', paise: 0n, expectedInr: '₹0.00' },
    { shiftId: 'shift-w88-five', paise: 5n, expectedInr: '₹0.05' },
    { shiftId: 'shift-w88-10050', paise: 10050n, expectedInr: '₹100.50' },
    {
      shiftId: 'shift-w88-unsafe-plus-two',
      paise: 9007199254740993n,
      expectedInr: '₹9,00,71,99,25,47,409.93',
    },
  ];

  for (const item of cases) {
    const computed = computeWorkerShiftEarningsBigInt({
      shiftId: item.shiftId,
      basePayPaise: item.paise,
    });

    const dto = serializeWorkerEarningsDto(computed);
    assert.equal(dto.shiftId, item.shiftId);
    assert.equal(dto.currency, REQUIRED_WORKER_CURRENCY);
    assert.equal(dto.settlementRail, DIRECT_BANK_DBT_RAIL);
    assert.equal(dto.walletModel, ZERO_WORKER_WALLET_MODEL);
    assert.equal(dto.walletBalanceSupported, false);
    assert.equal(dto.basePayPaise, item.paise.toString(10));
    assert.equal(dto.overtimePayPaise, '0');
    assert.equal(dto.boosterPayPaise, '0');
    assert.equal(dto.reimbursementPaise, '0');
    assert.equal(dto.grossPayPaise, item.paise.toString(10));
    assert.equal(dto.workerFeePaise, '0');
    assert.equal(dto.netDbtPayablePaise, item.paise.toString(10));
    assert.equal(dto.formattedWorkerFeeInr, '₹0.00');
    assert.equal(dto.formattedNetInr, item.expectedInr);

    // Direct JSON.stringify(computed) MUST succeed (zero BigInt TypeError) and match explicit DTO
    const directJson = JSON.stringify(computed);
    const explicitJson = JSON.stringify(dto);
    assert.equal(directJson, explicitJson);

    const parsed = JSON.parse(directJson) as unknown;
    const restored = deserializeWorkerEarningsDto(parsed);
    assert.equal(restored.shiftId, item.shiftId);
    assert.equal(restored.basePayPaise, item.paise);
    assert.equal(restored.grossPayPaise, item.paise);
    assert.equal(restored.workerFeePaise, PERMANENT_WORKER_FEE_PAISE);
    assert.equal(restored.netDbtPayablePaise, item.paise);
    assert.equal(restored.formattedNetInr, item.expectedInr);
  }
});

test('[W88-JSON-03] serializeWorkerDbtPayoutSummaryDto & JSON.stringify preserve exact batch BigInt totals with ₹0 fee', () => {
  const shifts = [
    { shiftId: 's-zero', basePayPaise: 0n },
    { shiftId: 's-five', basePayPaise: 5n },
    { shiftId: 's-10050', basePayPaise: 10050n },
    { shiftId: 's-huge', basePayPaise: 9007199254740993n },
  ] as const;

  const expectedTotal = 0n + 5n + 10050n + 9007199254740993n; // 9007199254751048n
  assert.equal(expectedTotal, 9007199254751048n);

  const summary = summarizeWorkerDbtPayouts(shifts);
  const dto = serializeWorkerDbtPayoutSummaryDto(summary);
  assert.equal(dto.shiftCount, 4);
  assert.equal(dto.currency, REQUIRED_WORKER_CURRENCY);
  assert.equal(dto.settlementRail, DIRECT_BANK_DBT_RAIL);
  assert.equal(dto.walletModel, ZERO_WORKER_WALLET_MODEL);
  assert.equal(dto.walletBalanceSupported, false);
  assert.equal(dto.totalGrossPaise, '9007199254751048');
  assert.equal(dto.totalWorkerFeePaise, '0');
  assert.equal(dto.totalNetDbtPayablePaise, '9007199254751048');
  assert.equal(dto.formattedTotalWorkerFeeInr, '₹0.00');
  assert.equal(dto.formattedTotalNetInr, '₹9,00,71,99,25,47,510.48');

  const rawJson = JSON.stringify(summary);
  assert.equal(rawJson, JSON.stringify(dto));

  const restored = deserializeWorkerDbtPayoutSummaryDto(JSON.parse(rawJson));
  assert.equal(restored.shiftCount, 4);
  assert.equal(restored.totalGrossPaise, expectedTotal);
  assert.equal(restored.totalWorkerFeePaise, 0n);
  assert.equal(restored.totalNetDbtPayablePaise, expectedTotal);
  assert.equal(restored.formattedTotalNetInr, '₹9,00,71,99,25,47,510.48');
});

test('[W88-JSON-04] Adversarial: fails closed on tampered JSON fees, wallet modes/fields, unsafe JSON numbers, or mismatched totals', () => {
  const validDto = serializeWorkerEarningsDto({ shiftId: 'adv-1', basePayPaise: 9007199254740993n });

  assert.throws(
    () => deserializeWorkerEarningsDto({ ...validDto, workerFeePaise: '1' }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'NON_ZERO_WORKER_FEE'
  );

  assert.throws(
    () =>
      deserializeWorkerEarningsDto({
        ...validDto,
        walletModel: 'WALLET_LEDGER',
      }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'FORBIDDEN_WALLET_MODE'
  );

  assert.throws(
    () =>
      deserializeWorkerEarningsDto({
        ...validDto,
        walletBalanceSupported: true,
      }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'FORBIDDEN_WALLET_FIELD'
  );

  assert.throws(
    () =>
      deserializeWorkerEarningsDto({
        ...validDto,
        settlementRail: 'WALLET_CREDIT',
      }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'FORBIDDEN_WALLET_MODE'
  );

  assert.throws(
    () =>
      deserializeWorkerEarningsDto({
        ...validDto,
        currency: 'USD',
      }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'UNSUPPORTED_CURRENCY'
  );

  assert.throws(
    () =>
      deserializeWorkerEarningsDto({
        ...validDto,
        netDbtPayablePaise: '9007199254740992',
      }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'INVALID_PAYLOAD'
  );

  // Unsafe JS integer passed as JSON number instead of decimal string must be rejected
  assert.throws(
    () =>
      deserializeWorkerEarningsDto({
        ...validDto,
        basePayPaise: Number.MAX_SAFE_INTEGER + 1,
        grossPayPaise: Number.MAX_SAFE_INTEGER + 1,
        netDbtPayablePaise: Number.MAX_SAFE_INTEGER + 1,
      }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'UNSAFE_NUMBER_PAISE'
  );

  const validSummaryDto = serializeWorkerDbtPayoutSummaryDto([{ basePayPaise: 10050n }]);
  assert.throws(
    () => deserializeWorkerDbtPayoutSummaryDto({ ...validSummaryDto, totalWorkerFeePaise: '10' }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'NON_ZERO_WORKER_FEE'
  );
  assert.throws(
    () => deserializeWorkerDbtPayoutSummaryDto({ ...validSummaryDto, walletBalanceSupported: true }),
    (err: unknown) => err instanceof WorkerZeroFeeInvariantError && err.code === 'FORBIDDEN_WALLET_FIELD'
  );
});
