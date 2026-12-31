import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AUTONOMOUS_QR_TTL_MINUTES,
  AUTONOMOUS_QR_TTL_MS,
  SupervisedOfflineRecoveryRegistry,
  evaluateSupervisedOfflineRecovery,
  validateAutonomousQrScan,
  type SupervisedOfflineRecoveryInput,
} from '../src/domain/v4SupervisedOfflineRecovery.ts';
import {
  MidEventSeatSwapCoordinator,
  intervalsOverlap,
  type MidEventSwapCandidateInput,
} from '../src/domain/v4MidEventAgencySwapContract.ts';
import {
  DEFAULT_OVERTIME_MULTIPLIER_BPS,
  PartialShiftInvoiceLedger,
  divideBigIntHalfUp,
  evaluatePartialShiftOvertime,
  serializePartialShiftLineForWire,
  type PartialShiftOvertimeInput,
} from '../src/domain/v4PartialShiftOvertimeContract.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOMAIN_DIR = path.resolve(__dirname, '../src/domain');

function makeRecoveryInput(
  overrides: Partial<SupervisedOfflineRecoveryInput> = {}
): SupervisedOfflineRecoveryInput {
  return {
    recoveryId: 'rec_basement_001',
    idempotencyKey: 'idem_rec_001',
    shiftId: 'shift_taj_banquet_01',
    workerId: 'wrk_001',
    eventType: 'CHECK_IN',
    zoneCode: 'BASEMENT_B2',
    shiftStartIso: '2026-04-12T09:00:00.000Z',
    shiftEndIso: '2026-04-12T17:00:00.000Z',
    capturedAtIso: '2026-04-12T09:05:00.000Z',
    serverReceivedAtIso: '2026-04-12T09:42:00.000Z', // 37m basement outage (>15m)
    supervisorId: 'sup_captain_07',
    approvalReason: 'Confirmed worker physically present at Basement Dock B2 desk during outage',
    approvedAtIso: '2026-04-12T09:40:00.000Z',
    ...overrides,
  };
}

function makeSwapCoordinator(): MidEventSeatSwapCoordinator {
  const coord = new MidEventSeatSwapCoordinator();
  coord.registerSeat({
    seatId: 'seat_banquet_04',
    bookingId: 'bk_hyd_099',
    zoneCode: 'HALL_B',
    seatStartIso: '2026-04-12T09:00:00.000Z',
    seatEndIso: '2026-04-12T17:00:00.000Z', // 480m shift
    scheduledShiftWagePaise: 96_000n,
    occupiedByWorkerId: 'wrk_orig_01',
    occupiedByAssignmentId: 'asg_orig_01',
    occupiedByAgencyId: 'agency_alpha',
    originalVerifiedCheckInIso: '2026-04-12T09:00:00.000Z',
    version: 1,
    intervals: [
      {
        assignmentId: 'asg_orig_01',
        workerId: 'wrk_orig_01',
        agencyId: 'agency_alpha',
        startMs: Date.parse('2026-04-12T09:00:00.000Z'),
        endMs: Date.parse('2026-04-12T17:00:00.000Z'),
        status: 'ACTIVE',
      },
    ],
  });
  return coord;
}

function makeSwapCandidate(
  overrides: Partial<MidEventSwapCandidateInput> = {}
): MidEventSwapCandidateInput {
  return {
    swapId: 'swap_evt_001',
    seatId: 'seat_banquet_04',
    expectedSeatVersion: 1,
    outgoingWorkerId: 'wrk_orig_01',
    outgoingVerifiedCheckInIso: '2026-04-12T09:00:00.000Z',
    handoffAtIso: '2026-04-12T13:00:00.000Z', // exact 240m served (half shift => 48000n)
    replacementStartIso: '2026-04-12T13:00:00.000Z',
    replacementEndIso: '2026-04-12T17:00:00.000Z',
    incomingWorkerId: 'wrk_rep_02',
    incomingAssignmentId: 'asg_rep_02',
    incomingAgencyId: 'agency_alpha',
    workerConsent: {
      actorId: 'wrk_orig_01',
      consentedAtIso: '2026-04-12T12:55:00.000Z',
    },
    agencyConsent: {
      actorId: 'sup_agency_lead_01',
      consentedAtIso: '2026-04-12T12:58:00.000Z',
    },
    swapCommittedAtIso: '2026-04-12T13:00:00.000Z',
    preservedEarnedWagePaise: 48_000n,
    workerFeePaise: 0n,
    ...overrides,
  };
}

function makePartialInput(
  overrides: Partial<PartialShiftOvertimeInput> = {}
): PartialShiftOvertimeInput {
  return {
    invoiceLineId: 'line_001',
    idempotencyKey: 'idem_line_001',
    shiftId: 'shift_001',
    workerId: 'wrk_001',
    outcome: 'FULL_SHIFT',
    scheduledMinutes: 480,
    workedMinutes: 480,
    scheduledShiftWagePaise: 96_000n,
    workerFeePaise: 0n,
    ...overrides,
  };
}

// --- Static Hygiene (Test 1) ---
test('PACK-W126-01: static hygiene across all 3 domain contracts (zero CSS, zero floats, zero sinks)', () => {
  const files = [
    'v4SupervisedOfflineRecovery.ts',
    'v4MidEventAgencySwapContract.ts',
    'v4PartialShiftOvertimeContract.ts',
  ];
  for (const name of files) {
    const src = fs.readFileSync(path.join(DOMAIN_DIR, name), 'utf8');
    assert.equal(/\.css['"]/.test(src), false, `${name} must have zero CSS imports`);
    assert.equal(/\bdark:/.test(src), false, `${name} must have zero dark-mode styling`);
    assert.equal(
      /\bMath\.(?:round|random)\s*\(/.test(src),
      false,
      `${name} must avoid float rounding/Math.random`
    );
    assert.equal(src.includes(`${'dangerously'}${'SetInnerHTML'}`), false);
    assert.equal(src.includes(`${'pending'}${'Blueprints'}`), false);
  }
});

// --- Contract 1: Supervised >15m Offline Recovery (Tests 2..9) ---
test('PACK-W126-02: autonomous QR scan rejects at 15m+1ms and never weakens expiry ceiling', () => {
  assert.equal(AUTONOMOUS_QR_TTL_MINUTES, 15);
  assert.equal(AUTONOMOUS_QR_TTL_MS, 900_000);

  const issued = '2026-04-12T09:00:00.000Z';
  const exactly15m = '2026-04-12T09:15:00.000Z';
  const over15mBy1ms = '2026-04-12T09:15:00.001Z';
  // Even if caller passes oversized expiresAt (+60m), hard 15m ceiling still rejects!
  const oversizedExpiry = '2026-04-12T10:00:00.000Z';

  const okAtLimit = validateAutonomousQrScan({
    qrIssuedAtIso: issued,
    qrExpiresAtIso: oversizedExpiry,
    scannedAtIso: exactly15m,
  });
  assert.equal(okAtLimit.ok, true);

  const rejectedPast15m = validateAutonomousQrScan({
    qrIssuedAtIso: issued,
    qrExpiresAtIso: oversizedExpiry,
    scannedAtIso: over15mBy1ms,
  });
  assert.equal(rejectedPast15m.ok, false);
  if (!rejectedPast15m.ok) {
    assert.equal(rejectedPast15m.code, 'QR_TOKEN_EXPIRED_USE_SUPERVISOR_FALLBACK');
  }
});

test('PACK-W126-03: supervised recovery succeeds for valid >15m basement outage with coarse zone', () => {
  const res = evaluateSupervisedOfflineRecovery(makeRecoveryInput());
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.status, 'RECORDED_VIA_SUPERVISOR');
    assert.equal(res.record.verificationSource, 'SUPERVISED_OFFLINE_RECOVERY');
    assert.equal(res.record.outageDelayMs, 37 * 60 * 1000);
    assert.equal(res.record.zoneCode, 'BASEMENT_B2');
  }
});

test('PACK-W126-04: supervised recovery rejects missing supervisor approval or blank reason', () => {
  const noSupervisor = evaluateSupervisedOfflineRecovery(
    makeRecoveryInput({ supervisorId: '' })
  );
  assert.equal(noSupervisor.ok, false);
  if (!noSupervisor.ok) assert.equal(noSupervisor.code, 'SUPERVISOR_APPROVAL_REQUIRED');

  const blankReason = evaluateSupervisedOfflineRecovery(
    makeRecoveryInput({ approvalReason: 'ok' })
  );
  assert.equal(blankReason.ok, false);
  if (!blankReason.ok) assert.equal(blankReason.code, 'SUPERVISOR_APPROVAL_REQUIRED');
});

test('PACK-W126-05: supervised recovery forbids worker self-approval and raw PII/GPS in reason', () => {
  const selfApprove = evaluateSupervisedOfflineRecovery(
    makeRecoveryInput({ supervisorId: 'WRK_001' })
  );
  assert.equal(selfApprove.ok, false);
  if (!selfApprove.ok) assert.equal(selfApprove.code, 'SELF_APPROVAL_FORBIDDEN');

  const rawGpsReason = evaluateSupervisedOfflineRecovery(
    makeRecoveryInput({ approvalReason: 'Gate check at 17.3850, 78.4867 near phone 9876543210' })
  );
  assert.equal(rawGpsReason.ok, false);
  if (!rawGpsReason.ok) assert.equal(rawGpsReason.code, 'PII_OR_GPS_FORBIDDEN');
});

test('PACK-W126-06: supervised recovery rejects future clock skew on capture and approval timestamps', () => {
  const futureCapture = evaluateSupervisedOfflineRecovery(
    makeRecoveryInput({
      capturedAtIso: '2026-04-12T09:42:00.001Z',
      serverReceivedAtIso: '2026-04-12T09:42:00.000Z',
    })
  );
  assert.equal(futureCapture.ok, false);
  if (!futureCapture.ok) assert.equal(futureCapture.code, 'FUTURE_CLOCK_SKEW_REJECTED');

  const futureApproval = evaluateSupervisedOfflineRecovery(
    makeRecoveryInput({
      approvedAtIso: '2026-04-12T09:43:00.000Z',
      serverReceivedAtIso: '2026-04-12T09:42:00.000Z',
    })
  );
  assert.equal(futureApproval.ok, false);
  if (!futureApproval.ok) assert.equal(futureApproval.code, 'FUTURE_CLOCK_SKEW_REJECTED');
});

test('PACK-W126-07: supervised recovery rejects expired recovery window (> maxRecoveryDelayMs)', () => {
  const expiredWindow = evaluateSupervisedOfflineRecovery(
    makeRecoveryInput({
      capturedAtIso: '2026-04-12T09:05:00.000Z',
      approvedAtIso: '2026-04-13T10:00:00.000Z',
      serverReceivedAtIso: '2026-04-13T10:00:01.000Z', // > 24h default window
    })
  );
  assert.equal(expiredWindow.ok, false);
  if (!expiredWindow.ok) assert.equal(expiredWindow.code, 'RECOVERY_WINDOW_EXPIRED');
});

test('PACK-W126-08: supervised recovery enforces shift bounds (+/- grace window) for CHECK_IN and CHECK_OUT', () => {
  const tooEarlyCheckIn = evaluateSupervisedOfflineRecovery(
    makeRecoveryInput({
      eventType: 'CHECK_IN',
      capturedAtIso: '2026-04-12T08:20:00.000Z', // 40m before shift start (>30m grace)
    })
  );
  assert.equal(tooEarlyCheckIn.ok, false);
  if (!tooEarlyCheckIn.ok) assert.equal(tooEarlyCheckIn.code, 'OUTSIDE_SHIFT_BOUNDS');

  const lateCheckOutPastGrace = evaluateSupervisedOfflineRecovery(
    makeRecoveryInput({
      eventType: 'CHECK_OUT',
      capturedAtIso: '2026-04-12T19:05:00.000Z', // >2h post-shift grace
      approvedAtIso: '2026-04-12T19:10:00.000Z',
      serverReceivedAtIso: '2026-04-12T19:12:00.000Z',
    })
  );
  assert.equal(lateCheckOutPastGrace.ok, false);
  if (!lateCheckOutPastGrace.ok) assert.equal(lateCheckOutPastGrace.code, 'OUTSIDE_SHIFT_BOUNDS');
});

test('PACK-W126-09: registry rejects duplicate (shiftId, workerId, eventType) attendance records idempotently', () => {
  const registry = new SupervisedOfflineRecoveryRegistry();
  const first = registry.submit(makeRecoveryInput());
  assert.equal(first.ok, true);
  assert.equal(registry.count(), 1);

  const dupTupleDifferentKey = registry.submit(
    makeRecoveryInput({ recoveryId: 'rec_002', idempotencyKey: 'idem_rec_002' })
  );
  assert.equal(dupTupleDifferentKey.ok, false);
  if (!dupTupleDifferentKey.ok) {
    assert.equal(dupTupleDifferentKey.code, 'DUPLICATE_ATTENDANCE_RECORD');
    assert.equal(dupTupleDifferentKey.idempotent, true);
    assert.equal(dupTupleDifferentKey.existingRecordId, 'rec_basement_001');
  }
  assert.equal(registry.count(), 1);
});

// --- Contract 2: Mid-Event Agency Swap (Tests 10..16) ---
test('PACK-W126-10: concurrent 2-way seat replacement race elects strictly 1 winner and rejects loser cleanly', async () => {
  const coord = makeSwapCoordinator();
  const candA = makeSwapCandidate({
    swapId: 'swap_cand_A',
    incomingWorkerId: 'wrk_rep_A',
    incomingAssignmentId: 'asg_rep_A',
  });
  const candB = makeSwapCandidate({
    swapId: 'swap_cand_B',
    incomingWorkerId: 'wrk_rep_B',
    incomingAssignmentId: 'asg_rep_B',
  });

  const [resA, resB] = await Promise.all([
    coord.commitSwapAsync(candA),
    coord.commitSwapAsync(candB),
  ]);

  const winners = [resA, resB].filter((r) => r.ok);
  const losers = [resA, resB].filter((r) => !r.ok);
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  if (!losers[0].ok) {
    assert.equal(losers[0].code, 'SEAT_SWAP_RACE_CONFLICT');
  }
  assert.equal(coord.getSeat('seat_banquet_04')?.version, 2);
});

test('PACK-W126-11: swap commits cleanly and freezes outgoing worker attendance + BigInt wages with workerFeePaise=0n', () => {
  const coord = makeSwapCoordinator();
  const res = coord.commitSwapSync(makeSwapCandidate());
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.commit.newSeatVersion, 2);
    assert.equal(res.commit.preservedOriginalWorker.workerId, 'wrk_orig_01');
    assert.equal(res.commit.preservedOriginalWorker.assignmentId, 'asg_orig_01');
    assert.equal(res.commit.preservedOriginalWorker.verifiedMinutesServed, 240);
    assert.equal(res.commit.preservedOriginalWorker.preservedEarnedWagePaise, 48_000n);
    assert.equal(res.commit.preservedOriginalWorker.workerFeePaise, 0n);
    assert.equal(res.commit.replacementAssignment.status, 'ACTIVE');
  }
});

test('PACK-W126-12: swap fails closed when worker or agency consent is missing or future-dated', () => {
  const coord = makeSwapCoordinator();
  const noWorkerConsent = coord.commitSwapSync(makeSwapCandidate({ workerConsent: null }));
  assert.equal(noWorkerConsent.ok, false);
  if (!noWorkerConsent.ok) assert.equal(noWorkerConsent.code, 'MISSING_WORKER_CONSENT');

  const noAgencyConsent = coord.commitSwapSync(makeSwapCandidate({ agencyConsent: undefined }));
  assert.equal(noAgencyConsent.ok, false);
  if (!noAgencyConsent.ok) assert.equal(noAgencyConsent.code, 'MISSING_AGENCY_CONSENT');

  const futureConsent = coord.commitSwapSync(
    makeSwapCandidate({
      workerConsent: {
        actorId: 'wrk_orig_01',
        consentedAtIso: '2026-04-12T13:05:00.000Z',
      },
    })
  );
  assert.equal(futureConsent.ok, false);
  if (!futureConsent.ok) assert.equal(futureConsent.code, 'INVALID_CONSENT_TIMESTAMP');
});

test('PACK-W126-13: swap forbids self-replacement (incoming === outgoing worker)', () => {
  const coord = makeSwapCoordinator();
  const res = coord.commitSwapSync(
    makeSwapCandidate({ incomingWorkerId: 'wrk_orig_01' })
  );
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.code, 'SELF_REPLACEMENT_FORBIDDEN');
});

test('PACK-W126-14: overlapping replacement intervals [startMs, endMs) fail closed while exact handoff boundary touches cleanly', () => {
  assert.equal(intervalsOverlap(100, 200, 200, 300), false);
  assert.equal(intervalsOverlap(100, 201, 200, 300), true);

  const coord = makeSwapCoordinator();
  const overlapping = coord.commitSwapSync(
    makeSwapCandidate({
      handoffAtIso: '2026-04-12T13:00:00.000Z',
      replacementStartIso: '2026-04-12T12:59:00.000Z', // overlaps outgoing interval by 1 minute
    })
  );
  assert.equal(overlapping.ok, false);
  if (!overlapping.ok) assert.equal(overlapping.code, 'OVERLAPPING_ASSIGNMENT_INTERVAL');
});

test('PACK-W126-15: swap refuses silent zeroing or pro-rata truncation of original worker BigInt wages', () => {
  const coord = makeSwapCoordinator();
  const zeroed = coord.commitSwapSync(
    makeSwapCandidate({ preservedEarnedWagePaise: 0n })
  );
  assert.equal(zeroed.ok, false);
  if (!zeroed.ok) assert.equal(zeroed.code, 'EARNED_WAGE_TRUNCATION_FORBIDDEN');

  const underpaid = coord.commitSwapSync(
    makeSwapCandidate({ preservedEarnedWagePaise: 47_999n }) // 1 paisa below 48000n pro-rata floor
  );
  assert.equal(underpaid.ok, false);
  if (!underpaid.ok) assert.equal(underpaid.code, 'EARNED_WAGE_TRUNCATION_FORBIDDEN');
});

test('PACK-W126-16: swap rejects non-zero workerFeePaise on preserved worker ledger', () => {
  const coord = makeSwapCoordinator();
  const feeViolation = coord.commitSwapSync(makeSwapCandidate({ workerFeePaise: 100n }));
  assert.equal(feeViolation.ok, false);
  if (!feeViolation.ok) assert.equal(feeViolation.code, 'ZERO_WORKER_FEE_VIOLATION');
});

// --- Contract 3: Partial-Shift & Overtime (Tests 17..24) ---
test('PACK-W126-17: NO_SHOW pays 0n and rejects mismatched non-zero workedMinutes', () => {
  const noShow = evaluatePartialShiftOvertime(
    makePartialInput({ outcome: 'NO_SHOW', workedMinutes: 0 })
  );
  assert.equal(noShow.ok, true);
  if (noShow.ok) {
    assert.equal(noShow.line.totalWorkerPayablePaise, 0n);
    assert.equal(noShow.line.workerFeePaise, 0n);
  }

  const badNoShow = evaluatePartialShiftOvertime(
    makePartialInput({ outcome: 'NO_SHOW', workedMinutes: 10 })
  );
  assert.equal(badNoShow.ok, false);
  if (!badNoShow.ok) assert.equal(badNoShow.code, 'OUTCOME_MINUTES_MISMATCH');
});

test('PACK-W126-18: EARLY_DEPARTURE enforces exact symmetric BigInt half-up rounding on odd denominators', () => {
  // 1/3 -> 0 (rem*2=2 < 3); 2/3 -> 1 (rem*2=4 >= 3); 1/2 -> 1 (rem*2=2 >= 2)
  assert.equal(divideBigIntHalfUp(1n, 3n), 0n);
  assert.equal(divideBigIntHalfUp(2n, 3n), 1n);
  assert.equal(divideBigIntHalfUp(1n, 2n), 1n);

  // Wage 1000n over 300m, worked 100m => 100_000 / 300 = 333 remainder 100 (100*2 < 300 => 333n)
  const r1 = evaluatePartialShiftOvertime(
    makePartialInput({
      outcome: 'EARLY_DEPARTURE',
      scheduledMinutes: 300,
      workedMinutes: 100,
      scheduledShiftWagePaise: 1_000n,
    })
  );
  assert.equal(r1.ok, true);
  if (r1.ok) assert.equal(r1.line.baseEarnedPaise, 333n);

  // Wage 1000n over 300m, worked 200m => 200_000 / 300 = 666 remainder 200 (200*2 >= 300 => 667n)
  const r2 = evaluatePartialShiftOvertime(
    makePartialInput({
      invoiceLineId: 'line_002',
      idempotencyKey: 'idem_line_002',
      outcome: 'EARLY_DEPARTURE',
      scheduledMinutes: 300,
      workedMinutes: 200,
      scheduledShiftWagePaise: 1_000n,
    })
  );
  assert.equal(r2.ok, true);
  if (r2.ok) assert.equal(r2.line.baseEarnedPaise, 667n);
});

test('PACK-W126-19: OVERTIME threshold boundary (495m FULL_SHIFT 0n OT vs 496m triggers 1.5x OT for 16m)', () => {
  assert.equal(DEFAULT_OVERTIME_MULTIPLIER_BPS, 15_000n);

  const atThreshold = evaluatePartialShiftOvertime(
    makePartialInput({ outcome: 'FULL_SHIFT', scheduledMinutes: 480, workedMinutes: 495 })
  );
  assert.equal(atThreshold.ok, true);
  if (atThreshold.ok) {
    assert.equal(atThreshold.line.overtimePayPaise, 0n);
    assert.equal(atThreshold.line.totalWorkerPayablePaise, 96_000n);
  }

  // 496m -> 16m OT at 1.5x on 96000n / 480m (200n/min * 1.5 = 300n/min => 16 * 300n = 4800n)
  const oneMinPast = evaluatePartialShiftOvertime(
    makePartialInput({ outcome: 'OVERTIME', scheduledMinutes: 480, workedMinutes: 496 })
  );
  assert.equal(oneMinPast.ok, true);
  if (oneMinPast.ok) {
    assert.equal(oneMinPast.line.overtimeMinutes, 16);
    assert.equal(oneMinPast.line.overtimePayPaise, 4_800n);
    assert.equal(oneMinPast.line.totalWorkerPayablePaise, 100_800n);
  }
});

test('PACK-W126-20: Maker === Checker (including case/whitespace normalization) is rejected on manual adjustments', () => {
  const selfApproved = evaluatePartialShiftOvertime(
    makePartialInput({
      manualAdjustment: {
        adjustmentPaise: 5_000n,
        makerId: 'Captain_09',
        checkerId: '  captain_09  ',
        reason: 'Adjusted transit allowance after late gate lock',
        approvedAtIso: '2026-04-12T18:00:00.000Z',
      },
    })
  );
  assert.equal(selfApproved.ok, false);
  if (!selfApproved.ok) {
    assert.equal(selfApproved.code, 'MAKER_CHECKER_SELF_APPROVAL_FORBIDDEN');
  }

  const dualApproved = evaluatePartialShiftOvertime(
    makePartialInput({
      manualAdjustment: {
        adjustmentPaise: 5_000n,
        makerId: 'Captain_09',
        checkerId: 'Buyer_Mgr_02',
        reason: 'Verified late kitchen handoff allowance',
        approvedAtIso: '2026-04-12T18:00:00.000Z',
      },
    })
  );
  assert.equal(dualApproved.ok, true);
  if (dualApproved.ok) {
    assert.equal(dualApproved.line.totalWorkerPayablePaise, 101_000n);
  }
});

test('PACK-W126-21: workerFeePaise !== 0n and negative net payout fail closed', () => {
  const workerFeeRejected = evaluatePartialShiftOvertime(
    makePartialInput({ workerFeePaise: 1n })
  );
  assert.equal(workerFeeRejected.ok, false);
  if (!workerFeeRejected.ok) assert.equal(workerFeeRejected.code, 'ZERO_WORKER_FEE_VIOLATION');

  const negativeTotal = evaluatePartialShiftOvertime(
    makePartialInput({
      manualAdjustment: {
        adjustmentPaise: -96_001n,
        makerId: 'Captain_09',
        checkerId: 'Buyer_Mgr_02',
        reason: 'Over-deduction test',
        approvedAtIso: '2026-04-12T18:00:00.000Z',
      },
    })
  );
  assert.equal(negativeTotal.ok, false);
  if (!negativeTotal.ok) assert.equal(negativeTotal.code, 'NEGATIVE_NET_PAYABLE_FORBIDDEN');
});

test('PACK-W126-22: PartialShiftInvoiceLedger rejects duplicate invoiceLineId cleanly', () => {
  const ledger = new PartialShiftInvoiceLedger();
  const first = ledger.recordLine(makePartialInput());
  assert.equal(first.ok, true);
  assert.equal(ledger.count(), 1);

  const dupLine = ledger.recordLine(
    makePartialInput({ idempotencyKey: 'idem_new_key_999' })
  );
  assert.equal(dupLine.ok, false);
  if (!dupLine.ok) {
    assert.equal(dupLine.code, 'DUPLICATE_INVOICE_LINE_ID');
    assert.equal(dupLine.existingLineId, 'line_001');
  }
  assert.equal(ledger.count(), 1);
});

test('PACK-W126-23: PartialShiftInvoiceLedger rejects duplicate idempotencyKey even with fresh invoiceLineId', () => {
  const ledger = new PartialShiftInvoiceLedger();
  assert.equal(ledger.recordLine(makePartialInput()).ok, true);

  const dupIdem = ledger.recordLine(makePartialInput({ invoiceLineId: 'line_002' }));
  assert.equal(dupIdem.ok, false);
  if (!dupIdem.ok) {
    assert.equal(dupIdem.code, 'DUPLICATE_IDEMPOTENCY_KEY');
    assert.equal(dupIdem.existingLineId, 'line_001');
  }
  assert.equal(ledger.count(), 1);
});

test('PACK-W126-24: large BigInt amounts above Number.MAX_SAFE_INTEGER compute & serialize cleanly with zero float drift', () => {
  const hugeWage = 900_719_925_474_099_999n;
  assert.equal(hugeWage > BigInt(Number.MAX_SAFE_INTEGER), true);

  const hugeOt = evaluatePartialShiftOvertime(
    makePartialInput({
      invoiceLineId: 'line_huge_01',
      idempotencyKey: 'idem_huge_01',
      outcome: 'OVERTIME',
      scheduledMinutes: 480,
      workedMinutes: 720, // +240m OT at 2.0x => exactly 1.0x extra hugeWage!
      scheduledShiftWagePaise: hugeWage,
      overtimeMultiplierBps: 20_000n,
    })
  );
  assert.equal(hugeOt.ok, true);
  if (hugeOt.ok) {
    assert.equal(hugeOt.line.overtimePayPaise, hugeWage);
    assert.equal(hugeOt.line.totalWorkerPayablePaise, hugeWage * 2n);
    const wire = serializePartialShiftLineForWire(hugeOt.line);
    const roundTrip = JSON.parse(JSON.stringify(wire));
    assert.equal(roundTrip.totalWorkerPayablePaise, (hugeWage * 2n).toString(10));
    assert.equal(roundTrip.workerFeePaise, '0');
  }
});
