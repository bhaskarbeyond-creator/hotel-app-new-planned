import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertStandbyCapacityAllocation,
  assertStandbyReliabilityWeight,
  computeRemainingStandbyCapacity,
} from './v4StandbyCapacityContract';

test('[PACK-W43-01] Multi-headcount remainingCapacity allows CLAIM_PROMOTED + OFFER_ACCEPTED when > 0', () => {
  // Batch of headcount=3: 1 accepted, 1 promoted -> remainingCapacity = 1
  const cap = computeRemainingStandbyCapacity({
    headcount: 3,
    acceptedCount: 1,
    promotedCount: 1,
  });
  assert.equal(cap.ok, true);
  if (cap.ok) {
    assert.equal(cap.remainingCapacity, 1);
  }

  // Both CLAIM_PROMOTED and OFFER_ACCEPTED are permitted individually while remainingCapacity > 0
  const promotedRes = assertStandbyCapacityAllocation({
    headcount: 3,
    acceptedCount: 1,
    promotedCount: 1,
    eventCode: 'CLAIM_PROMOTED',
  });
  assert.equal(promotedRes.ok, true);
  if (promotedRes.ok) {
    assert.equal(promotedRes.status, 200);
    assert.equal(promotedRes.remainingCapacity, 1);
    assert.equal(promotedRes.remainingAfterAllocation, 0);
  }

  const acceptedRes = assertStandbyCapacityAllocation({
    headcount: 3,
    acceptedCount: 1,
    promotedCount: 1,
    eventCode: 'OFFER_ACCEPTED',
  });
  assert.equal(acceptedRes.ok, true);
  if (acceptedRes.ok) {
    assert.equal(acceptedRes.status, 200);
    assert.equal(acceptedRes.remainingCapacity, 1);
    assert.equal(acceptedRes.remainingAfterAllocation, 0);
  }

  // Sequential multi-headcount fill (headcount=2): CLAIM_PROMOTED (rem=2->1) then OFFER_ACCEPTED (rem=1->0)
  const step1 = assertStandbyCapacityAllocation({
    headcount: 2,
    acceptedCount: 0,
    promotedCount: 0,
    eventCode: 'CLAIM_PROMOTED',
  });
  assert.equal(step1.ok, true);
  const step2 = assertStandbyCapacityAllocation({
    headcount: 2,
    acceptedCount: 0,
    promotedCount: 1,
    eventCode: 'OFFER_ACCEPTED',
  });
  assert.equal(step2.ok, true);
  if (step2.ok) {
    assert.equal(step2.remainingAfterAllocation, 0);
  }
});

test('[PACK-W43-02] Blocks over-allocation with 409 STANDBY_CAPACITY_EXHAUSTED when remainingCapacity === 0 or < seatsRequested', () => {
  for (const eventCode of ['CLAIM_PROMOTED', 'OFFER_ACCEPTED'] as const) {
    const fullZero = assertStandbyCapacityAllocation({
      headcount: 2,
      acceptedCount: 1,
      promotedCount: 1,
      eventCode,
    });
    assert.equal(fullZero.ok, false);
    if (!fullZero.ok) {
      assert.equal(fullZero.status, 409);
      assert.equal(fullZero.error, 'STANDBY_CAPACITY_EXHAUSTED');
      assert.equal(fullZero.remainingCapacity, 0);
    }

    // Already over-allocated state stays blocked fail-closed
    const negativeRem = assertStandbyCapacityAllocation({
      headcount: 2,
      acceptedCount: 2,
      promotedCount: 1,
      eventCode,
    });
    assert.equal(negativeRem.ok, false);
    if (!negativeRem.ok) {
      assert.equal(negativeRem.status, 409);
      assert.equal(negativeRem.error, 'STANDBY_CAPACITY_EXHAUSTED');
      assert.equal(negativeRem.remainingCapacity, -1);
    }
  }

  // Requesting 2 seats when only 1 seat remains fails closed 409
  const partialOverflow = assertStandbyCapacityAllocation({
    headcount: 3,
    acceptedCount: 1,
    promotedCount: 1,
    eventCode: 'OFFER_ACCEPTED',
    seatsRequested: 2,
  });
  assert.equal(partialOverflow.ok, false);
  if (!partialOverflow.ok) {
    assert.equal(partialOverflow.status, 409);
    assert.equal(partialOverflow.error, 'STANDBY_CAPACITY_EXHAUSTED');
    assert.equal(partialOverflow.remainingCapacity, 1);
  }
});

test('[PACK-W43-03] Rejects negative reliability weight on STANDBY_ACCEPTED and validates non-negative weights', () => {
  for (const badWeight of [-1, -250, -10_000]) {
    const res = assertStandbyReliabilityWeight({
      signalCode: 'STANDBY_ACCEPTED',
      weightBps: badWeight,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 422);
      assert.equal(res.error, 'NEGATIVE_STANDBY_WEIGHT_FORBIDDEN');
    }
  }

  // Non-integer / NaN rejected as INVALID_RELIABILITY_WEIGHT
  for (const malformedWeight of [1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const res = assertStandbyReliabilityWeight({
      signalCode: 'STANDBY_ACCEPTED',
      weightBps: malformedWeight,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 422);
      assert.equal(res.error, 'INVALID_RELIABILITY_WEIGHT');
    }
  }

  // 0 and positive weights pass on STANDBY_ACCEPTED; penalty signals (e.g. NO_SHOW) allow negative weights
  assert.equal(
    assertStandbyReliabilityWeight({ signalCode: 'STANDBY_ACCEPTED', weightBps: 0 }).ok,
    true
  );
  assert.equal(
    assertStandbyReliabilityWeight({ signalCode: 'STANDBY_ACCEPTED', weightBps: 250 }).ok,
    true
  );
  assert.equal(assertStandbyReliabilityWeight({ signalCode: 'NO_SHOW', weightBps: -500 }).ok, true);
});

test('[PACK-W43-04] Rejects invalid capacity bounds and contains zero reserved service-role tokens', () => {
  for (const badCap of [
    { headcount: 0, acceptedCount: 0, promotedCount: 0 },
    { headcount: -1, acceptedCount: 0, promotedCount: 0 },
    { headcount: 2.5, acceptedCount: 0, promotedCount: 0 },
    { headcount: 2, acceptedCount: -1, promotedCount: 0 },
    { headcount: 2, acceptedCount: 0, promotedCount: -1 },
  ]) {
    const res = assertStandbyCapacityAllocation({ ...badCap, eventCode: 'CLAIM_PROMOTED' });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 422);
      assert.equal(res.error, 'INVALID_CAPACITY_PARAMS');
    }
  }

  const implSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4StandbyCapacityContract.ts'),
    'utf8'
  );
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4StandbyCapacityContract.test.ts'),
    'utf8'
  );
  const banned = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(banned), false);
  assert.equal(testSrc.includes(banned), false);
});
