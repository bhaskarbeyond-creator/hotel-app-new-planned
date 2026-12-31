/**
 * AtithiOps Pack W40 — Direct-DBT Payout & Dispute State-Machine Contract Tests
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PayoutContractViolationError,
  createDisputeRecord,
  createPayoutRecord,
  parseStrictPaiseBigInt,
  transitionDisputeState,
  transitionPayoutState,
  validateBankUtr,
} from './v4PayoutDisputeContract.ts';

test('[W40-PAY-01] Happy path PENDING_APPROVAL -> APPROVED -> QUEUED_DBT -> SETTLED_BANK preserves 0n workerFeePaise and exact BigInt paise', () => {
  const init = createPayoutRecord({
    payoutId: 'pay-001',
    workerId: 'worker-001',
    grossPaise: 145000n,
    workerFeePaise: 0n,
    payoutRail: 'DIRECT_BANK_DBT',
  });

  assert.equal(init.state, 'PENDING_APPROVAL');
  assert.equal(init.payoutRail, 'DIRECT_BANK_DBT');
  assert.equal(init.walletBalanceSupported, false);
  assert.equal(init.grossPaise, 145000n);
  assert.equal(init.workerFeePaise, 0n);
  assert.equal(init.netPayablePaise, 145000n);
  assert.equal(init.settledPaise, 0n);

  const approved = transitionPayoutState(init, { nextState: 'APPROVED' });
  assert.equal(approved.state, 'APPROVED');

  const queued = transitionPayoutState(approved, { nextState: 'QUEUED_DBT' });
  assert.equal(queued.state, 'QUEUED_DBT');

  const settled = transitionPayoutState(queued, {
    nextState: 'SETTLED_BANK',
    utrReference: 'HDFCR5202612301234',
  });
  assert.equal(settled.state, 'SETTLED_BANK');
  assert.equal(settled.settledPaise, 145000n);
  assert.equal(settled.workerFeePaise, 0n);
  assert.equal(settled.utrReference, 'HDFCR5202612301234');
});

test('[W40-PAY-02] Retryable DBT failures & dispute resolution paths transition strictly and preserve 0n fee', () => {
  const init = createPayoutRecord({
    payoutId: 'pay-002',
    workerId: 'worker-002',
    grossPaise: 90000n,
  });

  // Dispute prior to settlement -> review -> resolve -> re-approve -> queue -> retry -> settle
  const disputed = transitionPayoutState(init, {
    nextState: 'DISPUTED',
    reason: 'Attendance muster variance flagged by supervisor',
  });
  assert.equal(disputed.state, 'DISPUTED');

  const underReview = transitionPayoutState(disputed, { nextState: 'UNDER_REVIEW' });
  assert.equal(underReview.state, 'UNDER_REVIEW');

  const resolved = transitionPayoutState(underReview, {
    nextState: 'RESOLVED',
    reason: 'Gate QR log verified; approve full shift payout',
  });
  assert.equal(resolved.state, 'RESOLVED');

  const approved = transitionPayoutState(resolved, { nextState: 'APPROVED' });
  const queued1 = transitionPayoutState(approved, { nextState: 'QUEUED_DBT' });
  const failedRetry = transitionPayoutState(queued1, { nextState: 'FAILED_RETRYABLE' });
  assert.equal(failedRetry.state, 'FAILED_RETRYABLE');
  assert.equal(failedRetry.settledPaise, 0n);

  const queued2 = transitionPayoutState(failedRetry, { nextState: 'QUEUED_DBT' });
  const settled = transitionPayoutState(queued2, {
    nextState: 'SETTLED_BANK',
    utrReference: 'SBINR123456789012',
  });
  assert.equal(settled.state, 'SETTLED_BANK');
  assert.equal(settled.settledPaise, 90000n);

  // Standalone Dispute FSM: DISPUTED -> UNDER_REVIEW -> RESOLVED
  const d0 = createDisputeRecord({
    disputeId: 'disp-001',
    payoutId: 'pay-002',
    disputedPaise: 90000n,
    reason: 'Overtime hours confirmation',
  });
  assert.throws(
    () => transitionDisputeState(d0, 'RESOLVED', 'skip review'),
    (err: unknown) => err instanceof PayoutContractViolationError && err.code === 'INVALID_DISPUTE_TRANSITION'
  );
  const d1 = transitionDisputeState(d0, 'UNDER_REVIEW');
  const d2 = transitionDisputeState(d1, 'RESOLVED', 'Confirmed against supervisor sign-off');
  assert.equal(d2.state, 'RESOLVED');
  assert.throws(
    () => transitionDisputeState(d2, 'DISPUTED'),
    (err: unknown) => err instanceof PayoutContractViolationError && err.code === 'INVALID_DISPUTE_TRANSITION'
  );
});

test('[W40-PAY-03] Blocks illegal jumps (PENDING_APPROVAL -> SETTLED_BANK) and reversals past settledPaise', () => {
  const init = createPayoutRecord({
    payoutId: 'pay-003',
    workerId: 'worker-003',
    grossPaise: 120000n,
  });

  // Straight jump PENDING_APPROVAL -> SETTLED_BANK blocked
  assert.throws(
    () =>
      transitionPayoutState(init, {
        nextState: 'SETTLED_BANK',
        utrReference: 'HDFCR5202612301234',
      }),
    (err: unknown) =>
      err instanceof PayoutContractViolationError && err.code === 'INVALID_STATE_TRANSITION'
  );

  // PENDING_APPROVAL -> QUEUED_DBT (skipping APPROVED) blocked
  assert.throws(
    () => transitionPayoutState(init, { nextState: 'QUEUED_DBT' }),
    (err: unknown) =>
      err instanceof PayoutContractViolationError && err.code === 'INVALID_STATE_TRANSITION'
  );

  const approved = transitionPayoutState(init, { nextState: 'APPROVED' });
  // APPROVED -> SETTLED_BANK (skipping QUEUED_DBT) blocked
  assert.throws(
    () =>
      transitionPayoutState(approved, {
        nextState: 'SETTLED_BANK',
        utrReference: 'HDFCR5202612301234',
      }),
    (err: unknown) =>
      err instanceof PayoutContractViolationError && err.code === 'INVALID_STATE_TRANSITION'
  );

  const queued = transitionPayoutState(approved, { nextState: 'QUEUED_DBT' });
  const failed = transitionPayoutState(queued, { nextState: 'FAILED_RETRYABLE' });
  // FAILED_RETRYABLE -> SETTLED_BANK without returning through QUEUED_DBT blocked
  assert.throws(
    () =>
      transitionPayoutState(failed, {
        nextState: 'SETTLED_BANK',
        utrReference: 'HDFCR5202612301234',
      }),
    (err: unknown) =>
      err instanceof PayoutContractViolationError && err.code === 'INVALID_STATE_TRANSITION'
  );

  const requeued = transitionPayoutState(failed, { nextState: 'QUEUED_DBT' });
  const settled = transitionPayoutState(requeued, {
    nextState: 'SETTLED_BANK',
    utrReference: 'ICICR000011112222',
  });

  // Cannot transition out of SETTLED_BANK or reduce settledPaise
  for (const badNext of ['PENDING_APPROVAL', 'APPROVED', 'QUEUED_DBT', 'FAILED_RETRYABLE', 'DISPUTED'] as const) {
    assert.throws(
      () =>
        transitionPayoutState(settled, {
          nextState: badNext,
          settledPaise: 0n,
          reason: 'Attempted reversal',
        }),
      (err: unknown) =>
        err instanceof PayoutContractViolationError && err.code === 'SETTLED_PAISE_REVERSAL_FORBIDDEN'
    );
  }
});

test('[W40-PAY-04] Rejects worker wallet fields, non-DBT rails, and any non-zero workerFeePaise', () => {
  // Wallet fields forbidden at top level and nested objects
  for (const badWalletPayload of [
    { payoutId: 'p1', workerId: 'w1', grossPaise: 50000n, walletBalance: 0n },
    { payoutId: 'p1', workerId: 'w1', grossPaise: 50000n, workerWalletPaise: 100n },
    { payoutId: 'p1', workerId: 'w1', grossPaise: 50000n, meta: { walletId: 'wal-1' } },
  ]) {
    assert.throws(
      () => createPayoutRecord(badWalletPayload),
      (err: unknown) => err instanceof PayoutContractViolationError && err.code === 'WALLET_FORBIDDEN'
    );
  }

  // Non-DBT rail forbidden
  assert.throws(
    () =>
      createPayoutRecord({
        payoutId: 'p1',
        workerId: 'w1',
        grossPaise: 50000n,
        payoutRail: 'WALLET' as unknown as 'DIRECT_BANK_DBT',
      }),
    (err: unknown) => err instanceof PayoutContractViolationError && err.code === 'INVALID_PAYOUT_RAIL'
  );

  // Non-zero workerFeePaise rejected on create & transition
  for (const badFee of [1n, 500n, -1n, 100, '50']) {
    assert.throws(
      () =>
        createPayoutRecord({
          payoutId: 'p1',
          workerId: 'w1',
          grossPaise: 50000n,
          workerFeePaise: badFee as 0n,
        }),
      (err: unknown) =>
        err instanceof PayoutContractViolationError && err.code === 'NON_ZERO_WORKER_FEE'
    );
  }

  const ok = createPayoutRecord({ payoutId: 'p-ok', workerId: 'w-ok', grossPaise: 75000n });
  assert.throws(
    () =>
      transitionPayoutState(ok, {
        nextState: 'APPROVED',
        workerFeePaise: 100n,
      }),
    (err: unknown) =>
      err instanceof PayoutContractViolationError && err.code === 'NON_ZERO_WORKER_FEE'
  );
  assert.throws(
    () =>
      transitionPayoutState(ok, {
        nextState: 'APPROVED',
        walletCreditPaise: 75000n,
      }),
    (err: unknown) => err instanceof PayoutContractViolationError && err.code === 'WALLET_FORBIDDEN'
  );
});

test('[W40-PAY-05] Enforces strict 12-22 alphanumeric UTR on SETTLED_BANK and exact BigInt paise safety', () => {
  // Valid boundary UTRs (12 chars and 22 chars alphanumeric)
  assert.equal(validateBankUtr('UTR123456789'), 'UTR123456789');
  assert.equal(validateBankUtr('HDFCR52026123012345678'), 'HDFCR52026123012345678');

  const init = createPayoutRecord({
    payoutId: 'pay-utr',
    workerId: 'worker-utr',
    grossPaise: 100000n,
  });
  const queued = transitionPayoutState(transitionPayoutState(init, { nextState: 'APPROVED' }), {
    nextState: 'QUEUED_DBT',
  });

  // Invalid UTRs rejected before SETTLED_BANK
  for (const badUtr of [
    undefined,
    null,
    '',
    '   ',
    'SHORT11CHAR',
    'TOOLONGUTR1234567890123',
    'HDFC-123456789',
    'HDFC 123456789',
    'HDFC@123456789',
  ]) {
    assert.throws(
      () =>
        transitionPayoutState(queued, {
          nextState: 'SETTLED_BANK',
          utrReference: badUtr,
        }),
      (err: unknown) =>
        err instanceof PayoutContractViolationError && err.code === 'INVALID_UTR_REFERENCE',
      `Expected INVALID_UTR_REFERENCE for ${JSON.stringify(badUtr)}`
    );
  }

  // Exact BigInt amounts > Number.MAX_SAFE_INTEGER work with zero precision loss
  const largeExact = 9_007_199_254_740_995n;
  assert.equal(parseStrictPaiseBigInt(largeExact), largeExact);

  // Floats, NaN, Infinity, negatives, zero, and unsafe JS numbers rejected
  for (const badAmount of [
    125.75,
    0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    -1n,
    -500,
    0n,
    Number.MAX_SAFE_INTEGER + 1,
    '125.50',
    'abc',
  ]) {
    assert.throws(
      () => parseStrictPaiseBigInt(badAmount),
      (err: unknown) => err instanceof PayoutContractViolationError,
      `Expected failure for invalid paise amount ${String(badAmount)}`
    );
  }
});
