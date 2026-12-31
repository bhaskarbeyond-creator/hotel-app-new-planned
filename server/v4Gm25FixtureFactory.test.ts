import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_FIXTURE_SEED,
  FIXTURE_ASSIGNED_WORKER_COUNT,
  FIXTURE_NO_SHOW_COUNT,
  FIXTURE_STANDBY_WORKER_COUNT,
  FIXTURE_TOTAL_ROSTER_COUNT,
  GM25_ACTOR_ROLES,
  createGm25AcceptanceAndChaosFixtures,
  serializeFixtureGraphJson,
} from './gm25/gm25FixtureFactory';
import {
  deserializeSettlementFromWireJson,
  WORKER_FEE_PAISE_INVARIANT,
} from '../src/domain/v4GstTdsSettlementContract';
import { MidEventSeatSwapCoordinator } from '../src/domain/v4MidEventAgencySwapContract';
import { divideBigIntHalfUp } from '../src/domain/v4PartialShiftOvertimeContract';
import {
  SupervisedOfflineRecoveryRegistry,
  validateAutonomousQrScan,
} from '../src/domain/v4SupervisedOfflineRecovery';
import { validateWebhookReplayWindow } from '../src/domain/gm25/gm25WebhookIntakeContract';

const RAW_AADHAAR_RE = /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_IN_MOBILE_RE = /(?<![A-Za-z0-9])(?:\+?91[\s-]*)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/;
const RAW_DECIMAL_GPS_RE = /(?<![A-Za-z0-9.])-?(?:[1-8]?\d\.\d{3,8})\s*[\s,;]+\s*-?(?:1[0-7]\d|\d{1,2})\.\d{3,8}(?![A-Za-z0-9.])/;
const RAW_DMS_GPS_RE = /\b\d{1,3}°\s*\d{1,2}['′]/;

// ============================================================================
// Tests 01-20
// ============================================================================

test('01. Deterministic repeatability: identical seed produces byte-identical serialized graph', () => {
  const f1 = createGm25AcceptanceAndChaosFixtures({ seed: 'alpha-smoke-seed-99' });
  const f2 = createGm25AcceptanceAndChaosFixtures({ seed: 'alpha-smoke-seed-99' });
  assert.equal(serializeFixtureGraphJson(f1), serializeFixtureGraphJson(f2));
  assert.equal(f1.seedDigestHex, f2.seedDigestHex);
});

test('02. Distinct seeds produce distinct deterministic IDs while keeping structural invariants', () => {
  const f1 = createGm25AcceptanceAndChaosFixtures({ seed: 'seed-one' });
  const f2 = createGm25AcceptanceAndChaosFixtures({ seed: 'seed-two' });
  assert.notEqual(f1.seedDigestHex, f2.seedDigestHex);
  assert.notEqual(f1.tenants.tenantA.tenantId, f2.tenants.tenantA.tenantId);
  assert.notEqual(
    f1.primaryAcceptanceBooking.bookingId,
    f2.primaryAcceptanceBooking.bookingId
  );
  assert.equal(f1.primaryAcceptanceBooking.totalRosterCount, FIXTURE_TOTAL_ROSTER_COUNT);
  assert.equal(f2.primaryAcceptanceBooking.totalRosterCount, FIXTURE_TOTAL_ROSTER_COUNT);
});

test('03. Exact headcount: 50 assigned workers + 6 eligible standby workers = 56 total roster', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const { assignedWorkers, standbyWorkers, totalRosterCount } = fx.primaryAcceptanceBooking;

  assert.equal(assignedWorkers.length, FIXTURE_ASSIGNED_WORKER_COUNT);
  assert.equal(standbyWorkers.length, FIXTURE_STANDBY_WORKER_COUNT);
  assert.equal(totalRosterCount, FIXTURE_TOTAL_ROSTER_COUNT);
  assert.equal(assignedWorkers.length + standbyWorkers.length, 56);

  const uniqueWorkerIds = new Set([
    ...assignedWorkers.map((w) => w.workerId),
    ...standbyWorkers.map((w) => w.workerId),
  ]);
  assert.equal(uniqueWorkerIds.size, 56);

  const uniqueSeats = new Set(assignedWorkers.map((w) => w.seatId));
  assert.equal(uniqueSeats.size, 50);
  assert.equal(uniqueSeats.has(null), false);
  for (const sw of standbyWorkers) {
    assert.equal(sw.poolType, 'ELIGIBLE_STANDBY');
    assert.equal(sw.seatId, null);
  }
});

test('04. Exactly 5 no-show triggers map 1-to-1 to exact assigned worker IDs and eligible standbys', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const { assignedWorkers, standbyWorkers, noShowTriggers } = fx.primaryAcceptanceBooking;

  assert.equal(noShowTriggers.length, FIXTURE_NO_SHOW_COUNT);
  const assignedById = new Map(assignedWorkers.map((w) => [w.workerId, w]));
  const standbyIds = new Set(standbyWorkers.map((w) => w.workerId));
  const triggeredAssignedIds = new Set<string>();
  const usedStandbyIds = new Set<string>();

  for (const trigger of noShowTriggers) {
    const matchedAssigned = assignedById.get(trigger.assignedWorkerId);
    assert.ok(matchedAssigned, `Trigger ${trigger.triggerId} references unknown assigned worker`);
    assert.equal(trigger.seatId, matchedAssigned.seatId);
    assert.equal(trigger.tenantId, fx.tenants.tenantA.tenantId);
    assert.equal(standbyIds.has(trigger.standbyReplacementWorkerId), true);
    assert.equal(triggeredAssignedIds.has(trigger.assignedWorkerId), false);
    assert.equal(usedStandbyIds.has(trigger.standbyReplacementWorkerId), false);
    triggeredAssignedIds.add(trigger.assignedWorkerId);
    usedStandbyIds.add(trigger.standbyReplacementWorkerId);
  }

  assert.equal(triggeredAssignedIds.size, 5);
  assert.equal(usedStandbyIds.size, 5);
  // 6 standby workers - 5 allocated = 1 reserve standby untouched
  const unusedStandby = standbyWorkers.filter((w) => !usedStandbyIds.has(w.workerId));
  assert.equal(unusedStandby.length, 1);
});

test('05. Two isolated tenants have distinct IDs, bookings, agencies, and workers with zero overlap', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const { tenantA, tenantB } = fx.tenants;

  assert.notEqual(tenantA.tenantId, tenantB.tenantId);
  assert.notEqual(tenantA.stateCode, tenantB.stateCode);
  assert.notEqual(fx.primaryAcceptanceBooking.bookingId, fx.secondaryTenantBooking.bookingId);
  assert.notEqual(fx.primaryAcceptanceBooking.agencyId, fx.secondaryTenantBooking.agencyId);

  const tenantAWorkerIds = new Set([
    ...fx.primaryAcceptanceBooking.assignedWorkers.map((w) => w.workerId),
    ...fx.primaryAcceptanceBooking.standbyWorkers.map((w) => w.workerId),
  ]);
  for (const wB of fx.secondaryTenantBooking.assignedWorkers) {
    assert.equal(wB.tenantId, tenantB.tenantId);
    assert.equal(tenantAWorkerIds.has(wB.workerId), false);
  }
});

test('06. All 4 roles (BUYER, AGENCY, WORKER, ADMIN) exist and are scoped cleanly per tenant', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  for (const role of GM25_ACTOR_ROLES) {
    const actorA = fx.rolesByTenant.tenantA[role];
    const actorB = fx.rolesByTenant.tenantB[role];
    assert.equal(actorA.role, role);
    assert.equal(actorA.tenantId, fx.tenants.tenantA.tenantId);
    assert.equal(actorB.role, role);
    assert.equal(actorB.tenantId, fx.tenants.tenantB.tenantId);
    assert.notEqual(actorA.actorId, actorB.actorId);
  }
  assert.equal(Object.keys(fx.rolesByTenant.tenantA).length, 4);
  assert.equal(Object.keys(fx.rolesByTenant.tenantB).length, 4);
});

test('07. 20m basement offline outage fixture fails autonomous QR check (15m TTL intact) and passes supervised recovery', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const outage = fx.chaosOutageAndDrift.basementOutage20m;

  assert.equal(outage.outageDurationMinutes, 20);
  assert.equal(outage.autonomousQrTtlMinutes, 15);

  // Autonomous scan after 20m outage MUST fail closed (QR TTL never weakened!)
  const qrRes = validateAutonomousQrScan(outage.qrValidationInput);
  assert.equal(qrRes.ok, false);
  if (!qrRes.ok) {
    assert.equal(qrRes.code, 'QR_TOKEN_EXPIRED_USE_SUPERVISOR_FALLBACK');
  }

  // Supervised recovery succeeds with explicit supervisor approval and 20m+ outage delay
  const registry = new SupervisedOfflineRecoveryRegistry();
  const recRes = registry.submit(outage.supervisedRecoveryInput);
  assert.equal(recRes.ok, true);
  if (recRes.ok) {
    assert.equal(recRes.status, 'RECORDED_VIA_SUPERVISOR');
    assert.equal(recRes.record.zoneCode, 'ZONE_BASEMENT_DOCK_B2');
    assert.equal(recRes.record.outageDelayMs >= 3 * 60 * 1000, true);
  }
});

test('08. Adversarial +6h clock-drift fixture fails closed across QR, offline recovery, and webhook contracts', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const drift = fx.chaosOutageAndDrift.adversarialClockDrift6h;

  assert.equal(drift.driftHours, 6);
  assert.equal(drift.driftOffsetMs, 6 * 60 * 60 * 1000);

  // +6h future timestamp is past 15m TTL so autonomous QR scan rejects fail-closed
  const qrDrift = validateAutonomousQrScan(drift.futureQrInput);
  assert.equal(qrDrift.ok, false);

  const registry = new SupervisedOfflineRecoveryRegistry();
  const recDrift = registry.submit(drift.futureRecoveryInput);
  assert.equal(recDrift.ok, false);
  if (!recDrift.ok) {
    assert.equal(recDrift.code, 'FUTURE_CLOCK_SKEW_REJECTED');
  }

  const whDrift = validateWebhookReplayWindow({
    eventTimestampMs: drift.webhookFutureTimestampMs,
    serverNowMs: drift.webhookServerNowMs,
  });
  assert.equal(whDrift.ok, false);
  if (!whDrift.ok) {
    assert.equal(whDrift.code, 'TIMESTAMP_FUTURE_SKEW');
  }
});

test('09. Intra-state (CGST + SGST) BigInt paise fixture preserves exact conservation and SGST odd-paisa rule', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const { settlement, wire } = fx.settlements.intraStateCgstSgst;

  assert.equal(settlement.supplyType, 'INTRA_STATE');
  assert.equal(settlement.buyerStateCode, settlement.supplierStateCode);
  assert.equal(settlement.igstPaise, 0n);
  assert.equal(settlement.cgstPaise + settlement.sgstPaise, settlement.totalGstPaise);
  assert.equal(settlement.sgstPaise >= settlement.cgstPaise, true);
  assert.equal(
    settlement.invoiceGrossTotalPaise,
    settlement.taxableAmountPaise + settlement.totalGstPaise
  );
  assert.equal(
    settlement.netSettlementPayablePaise,
    settlement.invoiceGrossTotalPaise - settlement.tdsDeductedPaise
  );
  assert.equal(settlement.workerFeePaise, WORKER_FEE_PAISE_INVARIANT);
  assert.equal(settlement.walletUsed, false);

  const roundTrip = deserializeSettlementFromWireJson(wire);
  assert.deepEqual(roundTrip, settlement);
});

test('10. Inter-state (IGST) + TDS BigInt paise fixture preserves exact conservation and zero CGST/SGST', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const { settlement, wire } = fx.settlements.interStateIgst;

  assert.equal(settlement.supplyType, 'INTER_STATE');
  assert.notEqual(settlement.buyerStateCode, settlement.supplierStateCode);
  assert.equal(settlement.cgstPaise, 0n);
  assert.equal(settlement.sgstPaise, 0n);
  assert.equal(settlement.igstPaise, settlement.totalGstPaise);
  assert.equal(
    settlement.tdsDeductedPaise,
    (settlement.taxableAmountPaise * 200n) / 10_000n
  );
  assert.equal(
    settlement.netSettlementPayablePaise,
    settlement.taxableAmountPaise + settlement.igstPaise - settlement.tdsDeductedPaise
  );
  assert.equal(settlement.workerFeePaise, 0n);

  const roundTrip = deserializeSettlementFromWireJson(wire);
  assert.deepEqual(roundTrip, settlement);
});

test('11. Worker direct DBT settlement fixture charges ₹0 platform fee, ₹0 TDS, and uses zero wallet', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const { settlement, wire } = fx.settlements.workerDirectDbt;

  assert.equal(settlement.payeeType, 'WORKER_DIRECT_DBT');
  assert.equal(settlement.settlementMode, 'DIRECT_BANK_DBT_ONLY');
  assert.equal(settlement.walletUsed, false);
  assert.equal(settlement.workerFeePaise, 0n);
  assert.equal(settlement.tdsDeductedPaise, 0n);
  assert.equal(settlement.netSettlementPayablePaise, 120_000n);
  assert.equal(wire.workerFeePaise, '0');
});

test('12. workerFeePaise === 0n invariant holds across every single worker, challan, settlement, swap, and payroll item', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  assert.equal(fx.workerFeeInvariantPaise, 0n);

  for (const w of [
    ...fx.primaryAcceptanceBooking.assignedWorkers,
    ...fx.primaryAcceptanceBooking.standbyWorkers,
    ...fx.secondaryTenantBooking.assignedWorkers,
  ]) {
    assert.equal(w.workerFeePaise, 0n);
    assert.equal(typeof w.scheduledShiftWagePaise, 'bigint');
  }

  assert.equal(fx.primaryAcceptanceBooking.midEventSwapScenario.swapCandidateA.workerFeePaise, 0n);
  assert.equal(fx.primaryAcceptanceBooking.midEventSwapScenario.swapCandidateB.workerFeePaise, 0n);

  assert.equal(fx.epfoEsicChallans.compliantPaid.workerFeePaise, 0n);
  assert.equal(fx.epfoEsicChallans.unpaidBlocked.workerFeePaise, 0n);
  assert.equal(fx.epfoEsicChallans.periodMismatchedBlocked.workerFeePaise, 0n);

  assert.equal(fx.payrollOutcomes.noShowLine.workerFeePaise, 0n);
  assert.equal(fx.payrollOutcomes.earlyExitLine.workerFeePaise, 0n);
  assert.equal(fx.payrollOutcomes.partialShiftHalfUpLine.workerFeePaise, 0n);
  assert.equal(fx.payrollOutcomes.overtimeLine.workerFeePaise, 0n);
});

test('13. Unpaid & wage-period-mismatched EPFO/ESIC challans block cleanly with masked UAN/ESIC tokens only', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const { compliantPaid, unpaidBlocked, periodMismatchedBlocked } = fx.epfoEsicChallans;

  assert.equal(compliantPaid.paymentStatus, 'PAID_VERIFIED');
  assert.equal(compliantPaid.periodMismatch, false);
  assert.equal(compliantPaid.complianceBlocked, false);
  assert.equal(compliantPaid.blockReasonCode, null);

  assert.equal(unpaidBlocked.paymentStatus, 'UNPAID_TRRN_PENDING');
  assert.equal(unpaidBlocked.complianceBlocked, true);
  assert.equal(unpaidBlocked.blockReasonCode, 'EPFO_ESIC_CHALLAN_UNPAID');

  assert.equal(periodMismatchedBlocked.paymentStatus, 'PAID_VERIFIED');
  assert.equal(periodMismatchedBlocked.wagePeriod, '2026-10');
  assert.equal(periodMismatchedBlocked.billedShiftPeriod, '2026-12');
  assert.equal(periodMismatchedBlocked.periodMismatch, true);
  assert.equal(periodMismatchedBlocked.complianceBlocked, true);
  assert.equal(periodMismatchedBlocked.blockReasonCode, 'EPFO_ESIC_WAGE_PERIOD_MISMATCH');

  assert.equal(typeof unpaidBlocked.epfContributionPaise, 'bigint');
  assert.equal(typeof unpaidBlocked.esicContributionPaise, 'bigint');
});

test('14. Partial-shift, early-exit, no-show, and overtime payroll fixtures obey strict BigInt half-up math', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const { noShowLine, earlyExitLine, partialShiftHalfUpLine, overtimeLine } = fx.payrollOutcomes;

  assert.equal(noShowLine.outcome, 'NO_SHOW');
  assert.equal(noShowLine.baseEarnedPaise, 0n);
  assert.equal(noShowLine.totalWorkerPayablePaise, 0n);

  // 300/480 * 120_000 = 75_000n exact
  assert.equal(earlyExitLine.outcome, 'EARLY_DEPARTURE');
  assert.equal(earlyExitLine.baseEarnedPaise, 75_000n);
  assert.equal(earlyExitLine.overtimePayPaise, 0n);
  assert.equal(earlyExitLine.totalWorkerPayablePaise, 75_000n);

  // Odd wage half-up rounding check: 125_003 * 245 / 480
  const expectedPartial = divideBigIntHalfUp(125_003n * 245n, 480n);
  assert.equal(partialShiftHalfUpLine.baseEarnedPaise, expectedPartial);
  assert.equal(partialShiftHalfUpLine.totalWorkerPayablePaise, expectedPartial);

  // Overtime: 600 - 480 = 120m @ 1.5x => 120_000 + 45_000 = 165_000n
  assert.equal(overtimeLine.outcome, 'OVERTIME');
  assert.equal(overtimeLine.overtimeMinutes, 120);
  assert.equal(overtimeLine.baseEarnedPaise, 120_000n);
  assert.equal(overtimeLine.overtimePayPaise, 45_000n);
  assert.equal(overtimeLine.totalWorkerPayablePaise, 165_000n);
});

test('15. Mid-event swap scenario commits first standby winner and rejects CAS race loser', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const { seatSnapshot, swapCandidateA, swapCandidateB } =
    fx.primaryAcceptanceBooking.midEventSwapScenario;

  const coordinator = new MidEventSeatSwapCoordinator();
  coordinator.registerSeat(seatSnapshot);

  const win = coordinator.commitSwapSync(swapCandidateA);
  assert.equal(win.ok, true);
  if (!win.ok) return;

  assert.equal(win.commit.newSeatVersion, 2);
  assert.equal(win.commit.preservedOriginalWorker.preservedEarnedWagePaise, 60_000n);
  assert.equal(win.commit.preservedOriginalWorker.workerFeePaise, 0n);

  // Racing second candidate against stale version 1 fails deterministically
  const lose = coordinator.commitSwapSync(swapCandidateB);
  assert.equal(lose.ok, false);
  if (!lose.ok) {
    assert.equal(lose.code, 'SEAT_SWAP_RACE_CONFLICT');
  }
});

test('16. ZERO raw Aadhaar, PAN, Indian mobile, or GPS regex hits across entire JSON-serialized graph', () => {
  const collectStrings = (node: unknown, acc: string[]): void => {
    if (typeof node === 'string') {
      acc.push(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) collectStrings(item, acc);
      return;
    }
    if (node !== null && typeof node === 'object') {
      for (const val of Object.values(node as Record<string, unknown>)) {
        collectStrings(val, acc);
      }
    }
  };

  for (const seed of [DEFAULT_FIXTURE_SEED, 'zero-pii-scan-2', 'zero-pii-scan-3']) {
    const fx = createGm25AcceptanceAndChaosFixtures({ seed });
    const serialized = serializeFixtureGraphJson(fx);

    assert.equal(RAW_AADHAAR_RE.test(serialized), false, `Aadhaar pattern leaked for seed ${seed}`);
    assert.equal(RAW_PAN_RE.test(serialized), false, `PAN pattern leaked for seed ${seed}`);
    assert.equal(RAW_IN_MOBILE_RE.test(serialized), false, `Mobile pattern leaked for seed ${seed}`);
    assert.equal(RAW_DECIMAL_GPS_RE.test(serialized), false, `Decimal GPS leaked for seed ${seed}`);
    assert.equal(RAW_DMS_GPS_RE.test(serialized), false, `DMS GPS leaked for seed ${seed}`);

    const allStrings: string[] = [];
    collectStrings(fx, allStrings);
    for (const s of allStrings) {
      assert.equal(/\d{10,}/.test(s), false, `Unmasked 10+ digit string found: ${s}`);
    }
  }
});

test('17. Fixture graph is deeply frozen (Object.freeze) and rejects runtime mutation', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();

  assert.equal(Object.isFrozen(fx), true);
  assert.equal(Object.isFrozen(fx.primaryAcceptanceBooking.assignedWorkers), true);
  assert.equal(Object.isFrozen(fx.primaryAcceptanceBooking.assignedWorkers[0]), true);
  assert.equal(Object.isFrozen(fx.settlements.intraStateCgstSgst.settlement), true);
  assert.equal(Object.isFrozen(fx.epfoEsicChallans.unpaidBlocked), true);
  assert.equal(Object.isFrozen(fx.payrollOutcomes.overtimeLine), true);

  assert.throws(() => {
    (fx.primaryAcceptanceBooking.assignedWorkers as unknown[]).push({});
  }, TypeError);
  assert.throws(() => {
    (fx.primaryAcceptanceBooking.assignedWorkers[0] as { assignedZoneCode: string }).assignedZoneCode =
      'MUTATED';
  }, TypeError);
  assert.throws(() => {
    (fx.epfoEsicChallans.unpaidBlocked as { complianceBlocked: boolean }).complianceBlocked = false;
  }, TypeError);
});

test('18. 6-step GM acceptance script steps are complete and ordered 1..6', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  assert.equal(fx.sixStepAcceptanceSteps.length, 6);
  assert.deepEqual(
    fx.sixStepAcceptanceSteps.map((s) => s.stepNumber),
    [1, 2, 3, 4, 5, 6]
  );
  for (const step of fx.sixStepAcceptanceSteps) {
    assert.equal(step.stepCode.startsWith(`STEP_${step.stepNumber}_`), true);
    assert.equal(step.summary.length > 20, true);
  }
});

test('19. Default anchor epoch & ISO timestamps remain valid chronological bounds', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const startMs = Date.parse(fx.chaosOutageAndDrift.shiftStartIso);
  const endMs = Date.parse(fx.chaosOutageAndDrift.shiftEndIso);
  const outageCapturedMs = Date.parse(
    fx.chaosOutageAndDrift.basementOutage20m.supervisedRecoveryInput.capturedAtIso
  );
  const outageServerMs = Date.parse(
    fx.chaosOutageAndDrift.basementOutage20m.supervisedRecoveryInput.serverReceivedAtIso
  );

  assert.equal(Number.isFinite(startMs), true);
  assert.equal(endMs - startMs, 8 * 60 * 60 * 1000);
  assert.equal(outageCapturedMs - startMs, 20 * 60 * 1000);
  assert.equal(outageServerMs > outageCapturedMs, true);
});

test('20. Zero IEEE-754 number money fields exist anywhere inside settlements or payroll lines', () => {
  const fx = createGm25AcceptanceAndChaosFixtures();
  const moneyContainers: Array<Record<string, unknown>> = [
    fx.settlements.intraStateCgstSgst.settlement as unknown as Record<string, unknown>,
    fx.settlements.interStateIgst.settlement as unknown as Record<string, unknown>,
    fx.settlements.workerDirectDbt.settlement as unknown as Record<string, unknown>,
    fx.payrollOutcomes.noShowLine as unknown as Record<string, unknown>,
    fx.payrollOutcomes.earlyExitLine as unknown as Record<string, unknown>,
    fx.payrollOutcomes.partialShiftHalfUpLine as unknown as Record<string, unknown>,
    fx.payrollOutcomes.overtimeLine as unknown as Record<string, unknown>,
  ];

  for (const item of moneyContainers) {
    for (const [k, v] of Object.entries(item)) {
      if (k.endsWith('Paise')) {
        assert.equal(typeof v, 'bigint', `Field ${k} must be bigint, got ${typeof v}`);
      }
    }
  }
});
