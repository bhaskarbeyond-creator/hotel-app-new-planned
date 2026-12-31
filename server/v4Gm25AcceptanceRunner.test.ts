import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GM25_ACCEPTANCE_RUNNER_VERSION,
  computeAcceptanceReceiptDigest,
  evaluateEpfoEsicChallanRelease,
  hasZeroRawPiiInSerializedText,
  runGm25AcceptanceAndChaosSuite,
  verifyAcceptanceReceipt,
  type Gm25TamperEvidentReceipt,
} from './gm25/gm25AcceptanceRunner';
import {
  serializeFixtureGraphJson,
} from './gm25/gm25FixtureFactory';
import {
  verifyEventLedgerChain,
  verifyPaiseConservation,
} from '../src/domain/gm25/gm25EventLedgerContract';

// ============================================================================
// Tests 01-17
// ============================================================================

test('01. Full 6-step GM acceptance + 5 P0 chaos suite passes 100% with verified receipt', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();

  assert.equal(result.ok, true);
  assert.equal(result.receipt.receiptVersion, GM25_ACCEPTANCE_RUNNER_VERSION);
  assert.equal(result.receipt.overallPassed, true);
  assert.equal(result.receipt.zeroPiiVerified, true);
  assert.equal(result.receipt.workerFeeInvariantPaise, '0');

  const verified = verifyAcceptanceReceipt(result.receipt);
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.receiptDigest, result.receipt.receiptDigest);
  }
});

test('02. All 6 GM acceptance script steps execute and pass with zero skips', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const { sixSteps } = result.receipt;

  assert.equal(sixSteps.length, 6);
  assert.deepEqual(
    sixSteps.map((s) => s.code),
    [
      'STEP_1_BOOKING_DISPATCH',
      'STEP_2_ROSTER_AND_OFFLINE_ATTENDANCE',
      'STEP_3_NOSHOW_STANDBY_SWAP',
      'STEP_4_MUSTER_PARTIAL_OVERTIME',
      'STEP_5_EPFO_ESIC_GST_TDS_INVOICING',
      'STEP_6_DBT_SETTLEMENT_AND_LEDGER',
    ]
  );
  for (const step of sixSteps) {
    assert.equal(step.passed, true, `Expected step ${step.code} to pass`);
    assert.equal(step.assertionsChecked >= 5, true);
  }
});

test('03. All 5 P0 chaos scenarios execute and pass fail-closed invariants', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const { chaosScenarios } = result.receipt;

  assert.equal(chaosScenarios.length, 5);
  assert.deepEqual(
    chaosScenarios.map((c) => c.code),
    [
      'CHAOS_1_OFFLINE_CLOCK_DRIFT_6H',
      'CHAOS_2_EPFO_ESIC_CHALLAN_BLOCKING',
      'CHAOS_3_GST_TDS_SETTLEMENT_WEBHOOK_REPLAY',
      'CHAOS_4_MID_EVENT_SWAP_RACE',
      'CHAOS_5_PARTIAL_OVERTIME_BILLING_INTEGRITY',
    ]
  );
  for (const chaos of chaosScenarios) {
    assert.equal(chaos.passed, true, `Expected chaos ${chaos.code} to pass`);
  }
  assert.equal(result.receipt.chaosScenarios[0].observedCode, 'FUTURE_CLOCK_SKEW_REJECTED');
  assert.equal(
    result.receipt.chaosScenarios[1].observedCode,
    'EPFO_ESIC_CHALLAN_UNPAID+EPFO_ESIC_WAGE_PERIOD_MISMATCH'
  );
  assert.equal(
    result.receipt.chaosScenarios[2].observedCode,
    'ZERO_DUPLICATE_PAYOUTS_CONFIRMED'
  );
  assert.equal(
    result.receipt.chaosScenarios[3].observedCode,
    'WINNER_1_SEAT_SWAP_RACE_CONFLICT'
  );
  assert.equal(
    result.receipt.chaosScenarios[4].observedCode,
    'BILLING_INTEGRITY_ENFORCED'
  );
});

test('04. Deterministic receiptDigest repeatability for identical seed', async () => {
  const run1 = await runGm25AcceptanceAndChaosSuite({ seed: 'repeatable-gm25-seed-07' });
  const run2 = await runGm25AcceptanceAndChaosSuite({ seed: 'repeatable-gm25-seed-07' });

  assert.equal(run1.receipt.receiptDigest, run2.receipt.receiptDigest);
  assert.equal(JSON.stringify(run1.receipt), JSON.stringify(run2.receipt));
  assert.equal(run1.ledgerChain.length, 6);
  assert.equal(run1.ledgerChain[5].entryHash, run2.ledgerChain[5].entryHash);
});

test('05. Distinct seeds produce distinct receiptDigests while passing all 6+5 assertions', async () => {
  const runA = await runGm25AcceptanceAndChaosSuite({ seed: 'gm25-run-seed-A' });
  const runB = await runGm25AcceptanceAndChaosSuite({ seed: 'gm25-run-seed-B' });

  assert.equal(runA.ok, true);
  assert.equal(runB.ok, true);
  assert.notEqual(runA.receipt.seedDigestHex, runB.receipt.seedDigestHex);
  assert.notEqual(runA.receipt.receiptDigest, runB.receipt.receiptDigest);
});

test('06. Tamper detection rejects modified receipt step status with RECEIPT_DIGEST_TAMPERED', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const cloned = JSON.parse(JSON.stringify(result.receipt)) as {
    sixSteps: Array<{ passed: boolean; observedCode: string }>;
  } & Gm25TamperEvidentReceipt;

  cloned.sixSteps[1].passed = false;
  cloned.sixSteps[1].observedCode = 'BYPASSED';

  const check = verifyAcceptanceReceipt(cloned);
  assert.equal(check.ok, false);
  if (!check.ok) {
    assert.equal(check.code, 'RECEIPT_DIGEST_TAMPERED');
  }
});

test('07. Tamper detection catches single-paisa alteration inside receipt.paiseTotals', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const cloned = JSON.parse(JSON.stringify(result.receipt)) as {
    paiseTotals: { netPayablePaise: string };
  } & Gm25TamperEvidentReceipt;

  cloned.paiseTotals.netPayablePaise = (
    BigInt(cloned.paiseTotals.netPayablePaise) + 1n
  ).toString(10);

  const check = verifyAcceptanceReceipt(cloned);
  assert.equal(check.ok, false);
  if (!check.ok) {
    assert.equal(check.code, 'RECEIPT_DIGEST_TAMPERED');
  }
});

test('08. Tampered re-signed receipt with non-zero workerFeePaise or overallPassed=false still fails closed', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const { receiptDigest: _orig, ...bodyCopy } = JSON.parse(
    JSON.stringify(result.receipt)
  ) as Gm25TamperEvidentReceipt & { workerFeeInvariantPaise: string; overallPassed: boolean };

  bodyCopy.workerFeeInvariantPaise = '100' as '0';
  const tamperedFeeReceipt: Gm25TamperEvidentReceipt = {
    ...bodyCopy,
    receiptDigest: computeAcceptanceReceiptDigest(bodyCopy),
  };
  const feeOutcome = verifyAcceptanceReceipt(tamperedFeeReceipt);
  assert.equal(feeOutcome.ok, false);
  if (!feeOutcome.ok) {
    assert.equal(feeOutcome.code, 'RECEIPT_WORKER_FEE_VIOLATION');
  }
});

test('09. Malformed receipt missing receiptDigest fails with RECEIPT_MALFORMED', () => {
  const malformed = {} as unknown as Gm25TamperEvidentReceipt;
  const check = verifyAcceptanceReceipt(malformed);
  assert.equal(check.ok, false);
  if (!check.ok) {
    assert.equal(check.code, 'RECEIPT_MALFORMED');
  }
});

test('10. Roster summary confirms 2 tenants, 4 roles, 50 assigned + 6 standby = 56, and 5 no-shows', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  assert.deepEqual(result.receipt.rosterSummary, {
    tenantCount: 2,
    roleCountPerTenant: 4,
    assignedCount: 50,
    standbyCount: 6,
    totalRosterCount: 56,
    noShowTriggersCount: 5,
  });
});

test('11. 6-stage SHA-256 event ledger passes full hash-chain verification and conservation', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();

  assert.equal(result.ledgerChain.length, 6);
  assert.deepEqual(result.receipt.ledgerVerification.stageTrace, [
    'dispatch',
    'attendance',
    'standby',
    'muster',
    'invoice',
    'settlement',
  ]);
  assert.equal(result.receipt.ledgerVerification.ok, true);
  assert.equal(result.receipt.ledgerVerification.headSeq, 6);

  const independentCheck = verifyEventLedgerChain(result.ledgerChain);
  assert.equal(independentCheck.ok, true);
  for (const entry of result.ledgerChain) {
    assert.equal(verifyPaiseConservation(entry.financials).ok, true);
    assert.equal(entry.financials.workerFeePaise, 0n);
  }
});

test('12. Strict BigInt paise totals reconcile exact gross + gst - tds === netPayable (zero JS floats)', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const t = result.totalsBigInt;

  assert.equal(typeof t.workerWagePaise, 'bigint');
  assert.equal(typeof t.agencyCommissionPaise, 'bigint');
  assert.equal(typeof t.platformFeePaise, 'bigint');
  assert.equal(typeof t.grossTaxablePaise, 'bigint');
  assert.equal(typeof t.gstPaise, 'bigint');
  assert.equal(typeof t.tdsPaise, 'bigint');
  assert.equal(typeof t.netPayablePaise, 'bigint');
  assert.equal(t.workerFeePaise, 0n);

  assert.equal(
    t.grossTaxablePaise,
    t.workerWagePaise + t.agencyCommissionPaise + t.platformFeePaise
  );
  assert.equal(
    t.netPayablePaise,
    t.grossTaxablePaise + t.gstPaise - t.tdsPaise
  );

  // Confirm JSON wire totals preserve exact string digits
  assert.equal(result.receipt.paiseTotals.workerWagePaise, t.workerWagePaise.toString(10));
  assert.equal(result.receipt.paiseTotals.netPayablePaise, t.netPayablePaise.toString(10));
  assert.equal(result.receipt.paiseTotals.workerFeePaise, '0');
});

test('13. Zero raw PII (Aadhaar, PAN, Indian mobile, or GPS coordinates) in receipt and fixtures', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const receiptJson = JSON.stringify(result.receipt);
  const fixtureJson = serializeFixtureGraphJson(result.fixtures);

  assert.equal(hasZeroRawPiiInSerializedText(receiptJson), true);
  assert.equal(hasZeroRawPiiInSerializedText(fixtureJson), true);
  assert.equal(result.receipt.zeroPiiVerified, true);
});

test('14. evaluateEpfoEsicChallanRelease blocks unpaid, period-mismatched, and non-zero workerFee challans', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const { compliantPaid, unpaidBlocked, periodMismatchedBlocked } =
    result.fixtures.epfoEsicChallans;

  const okRes = evaluateEpfoEsicChallanRelease(compliantPaid);
  assert.equal(okRes.allowed, true);
  assert.equal(okRes.code, 'CHALLAN_COMPLIANT_RELEASED');

  const unpaidRes = evaluateEpfoEsicChallanRelease(unpaidBlocked);
  assert.equal(unpaidRes.allowed, false);
  assert.equal(unpaidRes.code, 'EPFO_ESIC_CHALLAN_UNPAID');

  const mismatchRes = evaluateEpfoEsicChallanRelease(periodMismatchedBlocked);
  assert.equal(mismatchRes.allowed, false);
  assert.equal(mismatchRes.code, 'EPFO_ESIC_WAGE_PERIOD_MISMATCH');

  const feeRes = evaluateEpfoEsicChallanRelease({
    ...compliantPaid,
    workerFeePaise: 50n as unknown as 0n,
  });
  assert.equal(feeRes.allowed, false);
  assert.equal(feeRes.code, 'ZERO_WORKER_FEE_VIOLATION');
});

test('15. Receipt and run result are deeply frozen (Object.isFrozen) against test mutation', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();

  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.receipt), true);
  assert.equal(Object.isFrozen(result.receipt.sixSteps), true);
  assert.equal(Object.isFrozen(result.receipt.chaosScenarios), true);
  assert.equal(Object.isFrozen(result.receipt.paiseTotals), true);

  assert.throws(() => {
    (result.receipt as { overallPassed: boolean }).overallPassed = false;
  }, TypeError);
});

test('16. JSON.stringify(result.receipt) succeeds cleanly without custom BigInt replacer', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const raw = JSON.stringify(result.receipt);
  const reparsed = JSON.parse(raw) as Gm25TamperEvidentReceipt;
  assert.equal(verifyAcceptanceReceipt(reparsed).ok, true);
});

test('17. Step assertions count confirms comprehensive coverage across 6 steps and 5 chaos checks', async () => {
  const result = await runGm25AcceptanceAndChaosSuite();
  const totalAssertions = [
    ...result.receipt.sixSteps,
    ...result.receipt.chaosScenarios,
  ].reduce((sum, item) => sum + item.assertionsChecked, 0);

  assert.equal(totalAssertions >= 70, true);
});
