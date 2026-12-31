import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  WORKER_FEE_PAISE_INVARIANT,
  parseExactNonNegativePaise,
  reconcileSettlementBatch,
} from './v4LedgerReconciliation';

test('[PACK-W27-01] Balanced BigInt paise batch reconciles cleanly with workerFeePaise === 0n', () => {
  const res = reconcileSettlementBatch({
    expectedPaise: 1_500_000n,
    settledPaise: 1_650_000n,
    reversedPaise: 150_000n,
    unmatchedWebhookCount: 0,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.status, 200);
    assert.equal(res.reconciled, true);
    assert.equal(res.expectedPaise, 1_500_000n);
    assert.equal(res.settledPaise, 1_650_000n);
    assert.equal(res.reversedPaise, 150_000n);
    assert.equal(res.netSettledPaise, 1_500_000n);
    assert.equal(res.variancePaise, 0n);
    assert.equal(res.absVariancePaise, 0n);
    assert.equal(res.unmatchedWebhookCount, 0);
    assert.equal(res.workerFeePaise, 0n);
    assert.equal(res.workerFeePaise, WORKER_FEE_PAISE_INVARIANT);
  }

  // Balanced batch with integer numbers and zero amounts also succeeds
  const zeroRes = reconcileSettlementBatch({
    expectedPaise: 0,
    settledPaise: 0,
    reversedPaise: 0,
    unmatchedWebhookCount: 0,
    workerFeePaise: 0n,
  });
  assert.equal(zeroRes.ok, true);
  if (zeroRes.ok) {
    assert.equal(zeroRes.reconciled, true);
    assert.equal(zeroRes.workerFeePaise, 0n);
  }
});

test('[PACK-W27-02] Unmatched webhooks or net-settlement variance force reconciled === false', () => {
  // Exact paise match, but 1 unmatched webhook -> reconciled MUST be false
  const unmatchedRes = reconcileSettlementBatch({
    expectedPaise: 2_500_000n,
    settledPaise: 2_500_000n,
    reversedPaise: 0n,
    unmatchedWebhookCount: 1,
  });
  assert.equal(unmatchedRes.ok, true);
  if (unmatchedRes.ok) {
    assert.equal(unmatchedRes.reconciled, false);
    assert.equal(unmatchedRes.variancePaise, 0n);
    assert.equal(unmatchedRes.unmatchedWebhookCount, 1);
    assert.equal(unmatchedRes.workerFeePaise, 0n);
  }

  // Shortfall by 1 paisa -> reconciled === false with exact signed variance
  const shortfallRes = reconcileSettlementBatch({
    expectedPaise: 500_000n,
    settledPaise: 500_000n,
    reversedPaise: 1n,
    unmatchedWebhookCount: 0,
  });
  assert.equal(shortfallRes.ok, true);
  if (shortfallRes.ok) {
    assert.equal(shortfallRes.reconciled, false);
    assert.equal(shortfallRes.netSettledPaise, 499_999n);
    assert.equal(shortfallRes.variancePaise, -1n);
    assert.equal(shortfallRes.absVariancePaise, 1n);
  }
});

test('[PACK-W27-03] Enforces reversedPaise <= settledPaise and workerFeePaise === 0n invariants', () => {
  const reversalTooHigh = reconcileSettlementBatch({
    expectedPaise: 100_000n,
    settledPaise: 100_000n,
    reversedPaise: 100_001n,
    unmatchedWebhookCount: 0,
  });
  assert.equal(reversalTooHigh.ok, false);
  if (!reversalTooHigh.ok) {
    assert.equal(reversalTooHigh.status, 422);
    assert.equal(reversalTooHigh.error, 'REVERSAL_EXCEEDS_SETTLED');
    assert.equal(reversalTooHigh.reconciled, false);
  }

  const nonZeroWorkerFee = reconcileSettlementBatch({
    expectedPaise: 100_000n,
    settledPaise: 100_000n,
    reversedPaise: 0n,
    unmatchedWebhookCount: 0,
    workerFeePaise: 1n,
  });
  assert.equal(nonZeroWorkerFee.ok, false);
  if (!nonZeroWorkerFee.ok) {
    assert.equal(nonZeroWorkerFee.status, 422);
    assert.equal(nonZeroWorkerFee.error, 'WORKER_FEE_FORBIDDEN');
    assert.equal(nonZeroWorkerFee.reconciled, false);
  }
});

test('[PACK-W27-04] Rejects float, negative, NaN, Infinity, malformed strings, and unsafe Number inputs with 422 INVALID_PAISE_AMOUNT', () => {
  const badAmounts: unknown[] = [
    -1n,
    -100,
    10.5,
    0.01,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1, // unsafe JS Number that lost precision
    '',
    ' 1000',
    '1000 ',
    '100.50',
    '-500',
    '1e6',
    null,
    undefined,
    {},
    [],
  ];

  for (const bad of badAmounts) {
    const parsed = parseExactNonNegativePaise(bad, 'expectedPaise');
    assert.equal(parsed.ok, false, `Expected ${String(bad)} to be rejected`);
    if (!parsed.ok) {
      assert.equal(parsed.status, 422);
      assert.equal(parsed.error, 'INVALID_PAISE_AMOUNT');
    }

    const res = reconcileSettlementBatch({
      expectedPaise: bad as bigint,
      settledPaise: 100n,
      reversedPaise: 0n,
      unmatchedWebhookCount: 0,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 422);
      assert.equal(res.error, 'INVALID_PAISE_AMOUNT');
      assert.equal(res.reconciled, false);
    }
  }

  // Negative/float unmatchedWebhookCount also fails closed 422
  for (const badCount of [-1, 1.5, Number.NaN]) {
    const res = reconcileSettlementBatch({
      expectedPaise: 100n,
      settledPaise: 100n,
      reversedPaise: 0n,
      unmatchedWebhookCount: badCount,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 422);
      assert.equal(res.error, 'INVALID_UNMATCHED_COUNT');
    }
  }
});

test('[PACK-W27-05] Preserves exact BigInt precision far above Number.MAX_SAFE_INTEGER without Number rounding', () => {
  // In IEEE-754 Number, (9007199254740992 + 1) rounds to 9007199254740992!
  // BigInt must keep 9007199254740993n and 9007199254740992n strictly distinct.
  const maxSafePlusOne = BigInt(Number.MAX_SAFE_INTEGER) + 1n; // 9007199254740992n
  const maxSafePlusTwo = BigInt(Number.MAX_SAFE_INTEGER) + 2n; // 9007199254740993n

  // Verify the IEEE-754 hazard exists in JS Number, proving why BigInt is required
  assert.equal(Number(maxSafePlusOne) === Number(maxSafePlusTwo), true);

  const mismatchLarge = reconcileSettlementBatch({
    expectedPaise: maxSafePlusTwo,
    settledPaise: maxSafePlusOne,
    reversedPaise: 0n,
    unmatchedWebhookCount: 0,
  });
  assert.equal(mismatchLarge.ok, true);
  if (mismatchLarge.ok) {
    assert.equal(mismatchLarge.reconciled, false);
    assert.equal(mismatchLarge.variancePaise, -1n);
    assert.equal(mismatchLarge.absVariancePaise, 1n);
  }

  // Exact match with huge 10^24 scale digit strings & BigInts
  const hugeBalanced = reconcileSettlementBatch({
    expectedPaise: '9007199254740993123456789',
    settledPaise: 9007199254740993123456889n,
    reversedPaise: '100',
    unmatchedWebhookCount: 0,
  });
  assert.equal(hugeBalanced.ok, true);
  if (hugeBalanced.ok) {
    assert.equal(hugeBalanced.reconciled, true);
    assert.equal(hugeBalanced.netSettledPaise, 9007199254740993123456789n);
    assert.equal(hugeBalanced.variancePaise, 0n);
    assert.equal(hugeBalanced.workerFeePaise, 0n);
  }
});

test('[PACK-W27-06] Standalone ledger module contains zero reserved service-role tokens', () => {
  const implSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4LedgerReconciliation.ts'),
    'utf8'
  );
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4LedgerReconciliation.test.ts'),
    'utf8'
  );
  const banned = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(banned), false);
  assert.equal(testSrc.includes(banned), false);
});
