/**
 * AtithiOps V4 — GM25 Deterministic 6-Step + 5-Chaos Acceptance Runner
 * (Pure TypeScript · Zero Float Money Math · ₹0 Worker Fee · SHA-256 Ledger & Tamper-Evident Receipt)
 *
 * Executes end-to-end against real GM25 fixtures and authoritative domain contracts:
 *   - 6-Step GM Acceptance Script:
 *       1. Booking Dispatch (50 assigned + 6 eligible standby = 56, 2 tenants, 4 roles)
 *       2. Roster & 20m Basement Offline Outage Recovery (15m QR TTL intact + supervisor gate)
 *       3. 5 No-Show Triggers -> Standby Replacement Mapping
 *       4. Muster Roll (No-Show, Early-Exit, Partial-Shift Half-Up, Overtime)
 *       5. EPFO/ESIC Challan Compliance + Intra/Inter-State GST & TDS Invoicing
 *       6. Direct Bank DBT Settlement (₹0 Worker Fee, Zero Wallet) & SHA-256 Event Ledger
 *   - All 5 P0 Chaos Scenarios:
 *       1. +6h Future Clock Drift -> Fail-Closed FUTURE_CLOCK_SKEW_REJECTED / TIMESTAMP_FUTURE_SKEW
 *       2. Unpaid & Wage-Period-Mismatched EPFO/ESIC Challans -> Fail-Closed Compliance Block
 *       3. Intra/Inter-State GST+TDS + Signed Webhook & Replay Guard -> 0 Duplicate Payouts + 409 Conflict
 *       4. Mid-Event 2-Way Agency Swap Race -> Exactly 1 Winner, 1 Race Conflict, Earned Wages Preserved
 *       5. Partial-Shift / Overtime Integrity -> Maker != Checker Enforced, Duplicate Lines Rejected
 */

import crypto from 'node:crypto';
import {
  DEFAULT_FIXTURE_BASE_EPOCH_MS,
  DEFAULT_FIXTURE_SEED,
  GM25_ACTOR_ROLES,
  createGm25AcceptanceAndChaosFixtures,
  deepFreeze,
  serializeFixtureGraphJson,
  type FixtureEpfoEsicChallan,
  type Gm25AcceptanceAndChaosFixtures,
} from './gm25FixtureFactory';
import {
  appendLedgerEvent,
  verifyEventLedgerChain,
  verifyPaiseConservation,
  type Gm25LedgerEntry,
  type Gm25LedgerStage,
  type LedgerPaiseBreakdown,
} from '../../src/domain/gm25/gm25EventLedgerContract';
import {
  HONEST_INITIAL_WEBHOOK_STATE,
  WebhookIntakeProcessor,
  signWebhookPayloadHmacSha256,
} from '../../src/domain/gm25/gm25WebhookIntakeContract';
import {
  PaymentCallbackReplayGuard,
  deserializeSettlementFromWireJson,
  type PaymentCallbackEventInput,
} from '../../src/domain/v4GstTdsSettlementContract';
import { MidEventSeatSwapCoordinator } from '../../src/domain/v4MidEventAgencySwapContract';
import {
  PartialShiftInvoiceLedger,
  divideBigIntHalfUp,
  evaluatePartialShiftOvertime,
} from '../../src/domain/v4PartialShiftOvertimeContract';
import {
  SupervisedOfflineRecoveryRegistry,
  validateAutonomousQrScan,
} from '../../src/domain/v4SupervisedOfflineRecovery';

export const GM25_ACCEPTANCE_RUNNER_VERSION = 'gm25-acceptance-runner-v1' as const;
const ACCEPTANCE_SIGNING_SECRET = 'gm25_acceptance_webhook_secret_token_v4';

const RAW_AADHAAR_RE = /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_IN_MOBILE_RE = /(?<![A-Za-z0-9])(?:\+?91[\s-]*)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/;
const RAW_DECIMAL_GPS_RE =
  /(?<![A-Za-z0-9.])-?(?:[1-8]?\d\.\d{3,8})\s*[\s,;]+\s*-?(?:1[0-7]\d|\d{1,2})\.\d{3,8}(?![A-Za-z0-9.])/;
const RAW_DMS_GPS_RE = /\b\d{1,3}°\s*\d{1,2}['′]/;

// ============================================================================
// Result & Tamper-Evident Receipt Types
// ============================================================================

export type AcceptanceStepCode =
  | 'STEP_1_BOOKING_DISPATCH'
  | 'STEP_2_ROSTER_AND_OFFLINE_ATTENDANCE'
  | 'STEP_3_NOSHOW_STANDBY_SWAP'
  | 'STEP_4_MUSTER_PARTIAL_OVERTIME'
  | 'STEP_5_EPFO_ESIC_GST_TDS_INVOICING'
  | 'STEP_6_DBT_SETTLEMENT_AND_LEDGER';

export type ChaosScenarioCode =
  | 'CHAOS_1_OFFLINE_CLOCK_DRIFT_6H'
  | 'CHAOS_2_EPFO_ESIC_CHALLAN_BLOCKING'
  | 'CHAOS_3_GST_TDS_SETTLEMENT_WEBHOOK_REPLAY'
  | 'CHAOS_4_MID_EVENT_SWAP_RACE'
  | 'CHAOS_5_PARTIAL_OVERTIME_BILLING_INTEGRITY';

export interface MatrixCheckRecord {
  readonly code: AcceptanceStepCode | ChaosScenarioCode;
  readonly passed: boolean;
  readonly observedCode: string;
  readonly assertionsChecked: number;
  readonly summary: string;
}

export interface EpfoEsicReleaseEvaluation {
  readonly allowed: boolean;
  readonly code:
    | 'CHALLAN_COMPLIANT_RELEASED'
    | 'ZERO_WORKER_FEE_VIOLATION'
    | 'EPFO_ESIC_CHALLAN_UNPAID'
    | 'EPFO_ESIC_WAGE_PERIOD_MISMATCH';
  readonly reason: string;
}

export interface AcceptancePaiseWireTotals {
  readonly workerWagePaise: string;
  readonly agencyCommissionPaise: string;
  readonly platformFeePaise: string;
  readonly grossTaxablePaise: string;
  readonly gstPaise: string;
  readonly tdsPaise: string;
  readonly netPayablePaise: string;
  readonly workerFeePaise: '0';
}

export interface Gm25TamperEvidentReceiptBody {
  readonly receiptVersion: typeof GM25_ACCEPTANCE_RUNNER_VERSION;
  readonly seed: string;
  readonly seedDigestHex: string;
  readonly baseEpochMs: number;
  readonly overallPassed: boolean;
  readonly zeroPiiVerified: boolean;
  readonly workerFeeInvariantPaise: '0';
  readonly rosterSummary: {
    readonly tenantCount: 2;
    readonly roleCountPerTenant: 4;
    readonly assignedCount: number;
    readonly standbyCount: number;
    readonly totalRosterCount: number;
    readonly noShowTriggersCount: number;
  };
  readonly sixSteps: readonly MatrixCheckRecord[];
  readonly chaosScenarios: readonly MatrixCheckRecord[];
  readonly ledgerVerification: {
    readonly ok: boolean;
    readonly length: number;
    readonly headSeq: number;
    readonly headHash: string;
    readonly stageTrace: readonly Gm25LedgerStage[];
  };
  readonly paiseTotals: AcceptancePaiseWireTotals;
}

export interface Gm25TamperEvidentReceipt extends Gm25TamperEvidentReceiptBody {
  readonly receiptDigest: string;
}

export interface Gm25AcceptanceRunResult {
  readonly ok: boolean;
  readonly fixtures: Gm25AcceptanceAndChaosFixtures;
  readonly ledgerChain: readonly Gm25LedgerEntry[];
  readonly receipt: Gm25TamperEvidentReceipt;
  readonly totalsBigInt: {
    readonly workerWagePaise: bigint;
    readonly agencyCommissionPaise: bigint;
    readonly platformFeePaise: bigint;
    readonly grossTaxablePaise: bigint;
    readonly gstPaise: bigint;
    readonly tdsPaise: bigint;
    readonly netPayablePaise: bigint;
    readonly workerFeePaise: 0n;
  };
}

export type ReceiptVerificationOutcome =
  | { ok: true; receiptDigest: string }
  | {
      ok: false;
      code:
        | 'RECEIPT_MALFORMED'
        | 'RECEIPT_DIGEST_TAMPERED'
        | 'RECEIPT_PII_LEAK_DETECTED'
        | 'RECEIPT_WORKER_FEE_VIOLATION'
        | 'RECEIPT_RUN_FAILED';
      message: string;
    };

// ============================================================================
// Pure Helpers: EPFO/ESIC Compliance Gate & Canonical SHA-256 Digest
// ============================================================================

export function evaluateEpfoEsicChallanRelease(
  challan: FixtureEpfoEsicChallan
): EpfoEsicReleaseEvaluation {
  if (challan.workerFeePaise !== 0n) {
    return {
      allowed: false,
      code: 'ZERO_WORKER_FEE_VIOLATION',
      reason: '₹0 worker fee invariant violated on statutory challan.',
    };
  }
  if (challan.paymentStatus !== 'PAID_VERIFIED') {
    return {
      allowed: false,
      code: 'EPFO_ESIC_CHALLAN_UNPAID',
      reason: `Challan '${challan.trrnToken}' paymentStatus is '${challan.paymentStatus}'.`,
    };
  }
  if (challan.periodMismatch || challan.wagePeriod !== challan.billedShiftPeriod) {
    return {
      allowed: false,
      code: 'EPFO_ESIC_WAGE_PERIOD_MISMATCH',
      reason: `Challan wagePeriod '${challan.wagePeriod}' does not match billedShiftPeriod '${challan.billedShiftPeriod}'.`,
    };
  }
  return {
    allowed: true,
    code: 'CHALLAN_COMPLIANT_RELEASED',
    reason: `Verified challan '${challan.trrnToken}' cleared for period '${challan.wagePeriod}'.`,
  };
}

function serializeCanonicalSorted(value: unknown): string {
  if (typeof value === 'bigint') {
    return JSON.stringify(value.toString(10));
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => serializeCanonicalSorted(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${serializeCanonicalSorted(v)}`)
    .join(',')}}`;
}

export function computeAcceptanceReceiptDigest(body: Gm25TamperEvidentReceiptBody): string {
  const canonical = serializeCanonicalSorted(body);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function hasZeroRawPiiInSerializedText(serialized: string): boolean {
  return (
    !RAW_AADHAAR_RE.test(serialized) &&
    !RAW_PAN_RE.test(serialized) &&
    !RAW_IN_MOBILE_RE.test(serialized) &&
    !RAW_DECIMAL_GPS_RE.test(serialized) &&
    !RAW_DMS_GPS_RE.test(serialized)
  );
}

function buildStageFinancials(params: {
  workerWagePaise: bigint;
  agencyCommissionPaise: bigint;
  platformFeePaise: bigint;
  gstPaise: bigint;
  tdsPaise: bigint;
}): LedgerPaiseBreakdown {
  const grossTaxablePaise =
    params.workerWagePaise + params.agencyCommissionPaise + params.platformFeePaise;
  const grossWithGstPaise = grossTaxablePaise + params.gstPaise;
  const netPayablePaise = grossWithGstPaise - params.tdsPaise;
  return {
    workerWagePaise: params.workerWagePaise,
    agencyCommissionPaise: params.agencyCommissionPaise,
    platformFeePaise: params.platformFeePaise,
    workerFeePaise: 0n,
    grossTaxablePaise,
    gstPaise: params.gstPaise,
    grossWithGstPaise,
    tdsPaise: params.tdsPaise,
    netPayablePaise,
  };
}

// ============================================================================
// End-to-End Acceptance + 5-Chaos Runner
// ============================================================================

export interface Gm25AcceptanceRunnerOptions {
  seed?: string | number;
  baseEpochMs?: number;
}

export async function runGm25AcceptanceAndChaosSuite(
  options: Gm25AcceptanceRunnerOptions = {}
): Promise<Gm25AcceptanceRunResult> {
  const seed = String(options.seed ?? DEFAULT_FIXTURE_SEED);
  const baseEpochMs = options.baseEpochMs ?? DEFAULT_FIXTURE_BASE_EPOCH_MS;
  const fixtures = createGm25AcceptanceAndChaosFixtures({ seed, baseEpochMs });
  const bookingId = fixtures.primaryAcceptanceBooking.bookingId;
  const actorA = fixtures.rolesByTenant.tenantA;

  let ledgerChain: Gm25LedgerEntry[] = [];
  const sixSteps: MatrixCheckRecord[] = [];
  const chaosScenarios: MatrixCheckRecord[] = [];

  // --------------------------------------------------------------------------
  // STEP 1: Booking Dispatch (50 Assigned + 6 Standby = 56, 2 Tenants, 4 Roles)
  // --------------------------------------------------------------------------
  const { assignedWorkers, standbyWorkers, noShowTriggers } = fixtures.primaryAcceptanceBooking;
  const allWorkers = [
    ...assignedWorkers,
    ...standbyWorkers,
    ...fixtures.secondaryTenantBooking.assignedWorkers,
  ];
  const allWorkersZeroFee = allWorkers.every((w) => w.workerFeePaise === 0n);
  const step1Passed =
    fixtures.tenants.tenantA.tenantId !== fixtures.tenants.tenantB.tenantId &&
    GM25_ACTOR_ROLES.length === 4 &&
    Object.keys(actorA).length === 4 &&
    Object.keys(fixtures.rolesByTenant.tenantB).length === 4 &&
    assignedWorkers.length === 50 &&
    standbyWorkers.length === 6 &&
    fixtures.primaryAcceptanceBooking.totalRosterCount === 56 &&
    allWorkersZeroFee;

  if (step1Passed) {
    ledgerChain = appendLedgerEvent(ledgerChain, {
      eventId: `led_step1_${fixtures.seedDigestHex.slice(0, 8)}`,
      bookingId,
      stage: 'dispatch',
      occurredAtIso: fixtures.chaosOutageAndDrift.shiftStartIso,
      actorId: actorA.BUYER.actorId,
      metadata: {
        assignedCount: 50,
        standbyCount: 6,
        totalRosterCount: 56,
        tenantId: fixtures.tenants.tenantA.tenantId,
      },
      financials: buildStageFinancials({
        workerWagePaise: 6_000_000n,
        agencyCommissionPaise: 720_000n,
        platformFeePaise: 180_000n,
        gstPaise: 0n,
        tdsPaise: 0n,
      }),
    });
  }

  sixSteps.push({
    code: 'STEP_1_BOOKING_DISPATCH',
    passed: step1Passed,
    observedCode: step1Passed ? 'ROSTER_56_DISPATCHED' : 'DISPATCH_INVARIANT_FAILED',
    assertionsChecked: 8,
    summary: `Dispatched 50 assigned + 6 standby workers (total 56) across 2 isolated tenants and 4 roles.`,
  });

  // --------------------------------------------------------------------------
  // STEP 2: 20m Basement Offline Outage -> QR TTL Intact + Supervised Recovery
  // --------------------------------------------------------------------------
  const outage = fixtures.chaosOutageAndDrift.basementOutage20m;
  const qrOutageResult = validateAutonomousQrScan(outage.qrValidationInput);
  const offlineRegistry = new SupervisedOfflineRecoveryRegistry();
  const supervisedRec = offlineRegistry.submit(outage.supervisedRecoveryInput);
  const dupSupervised = offlineRegistry.submit(outage.supervisedRecoveryInput);

  const step2Passed =
    !qrOutageResult.ok &&
    qrOutageResult.code === 'QR_TOKEN_EXPIRED_USE_SUPERVISOR_FALLBACK' &&
    supervisedRec.ok &&
    supervisedRec.status === 'RECORDED_VIA_SUPERVISOR' &&
    supervisedRec.record.zoneCode === 'ZONE_BASEMENT_DOCK_B2' &&
    !dupSupervised.ok &&
    dupSupervised.code === 'DUPLICATE_ATTENDANCE_RECORD';

  if (step2Passed) {
    ledgerChain = appendLedgerEvent(ledgerChain, {
      eventId: `led_step2_${fixtures.seedDigestHex.slice(0, 8)}`,
      bookingId,
      stage: 'attendance',
      occurredAtIso: outage.supervisedRecoveryInput.serverReceivedAtIso,
      actorId: actorA.BUYER.actorId,
      metadata: {
        outageDurationMinutes: 20,
        zoneCode: outage.supervisedRecoveryInput.zoneCode,
        qrExpiredFailClosed: true,
      },
      financials: buildStageFinancials({
        workerWagePaise: 0n,
        agencyCommissionPaise: 0n,
        platformFeePaise: 0n,
        gstPaise: 0n,
        tdsPaise: 0n,
      }),
    });
  }

  sixSteps.push({
    code: 'STEP_2_ROSTER_AND_OFFLINE_ATTENDANCE',
    passed: step2Passed,
    observedCode:
      supervisedRec.ok && !qrOutageResult.ok
        ? supervisedRec.status
        : 'OFFLINE_RECOVERY_FAILED',
    assertionsChecked: 6,
    summary: `20m basement outage rejected autonomous QR (${qrOutageResult.ok ? 'UNEXPECTED_PASS' : qrOutageResult.code}) and recorded supervised recovery.`,
  });

  // --------------------------------------------------------------------------
  // STEP 3: 5 No-Show Triggers -> Standby Replacement Allocation
  // --------------------------------------------------------------------------
  const assignedIdSet = new Set(assignedWorkers.map((w) => w.workerId));
  const standbyIdSet = new Set(standbyWorkers.map((w) => w.workerId));
  const uniqueReplaced = new Set(noShowTriggers.map((t) => t.assignedWorkerId));
  const uniqueStandbysUsed = new Set(noShowTriggers.map((t) => t.standbyReplacementWorkerId));

  const step3Passed =
    noShowTriggers.length === 5 &&
    uniqueReplaced.size === 5 &&
    uniqueStandbysUsed.size === 5 &&
    noShowTriggers.every(
      (t) =>
        assignedIdSet.has(t.assignedWorkerId) &&
        standbyIdSet.has(t.standbyReplacementWorkerId)
    );

  if (step3Passed) {
    ledgerChain = appendLedgerEvent(ledgerChain, {
      eventId: `led_step3_${fixtures.seedDigestHex.slice(0, 8)}`,
      bookingId,
      stage: 'standby',
      occurredAtIso: noShowTriggers[noShowTriggers.length - 1].triggeredAtIso,
      actorId: actorA.AGENCY.actorId,
      metadata: {
        noShowTriggersCount: 5,
        standbyReplacementsAllocated: 5,
        standbyReserveRemaining: 1,
      },
      financials: buildStageFinancials({
        workerWagePaise: 0n,
        agencyCommissionPaise: 0n,
        platformFeePaise: 0n,
        gstPaise: 0n,
        tdsPaise: 0n,
      }),
    });
  }

  sixSteps.push({
    code: 'STEP_3_NOSHOW_STANDBY_SWAP',
    passed: step3Passed,
    observedCode: step3Passed ? 'STANDBY_5_ALLOCATED' : 'STANDBY_MAPPING_FAILED',
    assertionsChecked: 5,
    summary: `5 no-show triggers linked to assigned seats allocated 5 eligible standbys (1 reserve remaining).`,
  });

  // --------------------------------------------------------------------------
  // STEP 4: Muster Roll (No-Show / Early-Exit / Partial-Shift / Overtime)
  // --------------------------------------------------------------------------
  const po = fixtures.payrollOutcomes;
  const expectedPartial = divideBigIntHalfUp(125_003n * 245n, 480n);
  const musterWorkerTotalPaise =
    po.noShowLine.totalWorkerPayablePaise +
    po.earlyExitLine.totalWorkerPayablePaise +
    po.partialShiftHalfUpLine.totalWorkerPayablePaise +
    po.overtimeLine.totalWorkerPayablePaise;

  const step4Passed =
    po.noShowLine.totalWorkerPayablePaise === 0n &&
    po.earlyExitLine.totalWorkerPayablePaise === 75_000n &&
    po.partialShiftHalfUpLine.totalWorkerPayablePaise === expectedPartial &&
    po.overtimeLine.overtimePayPaise === 45_000n &&
    po.overtimeLine.totalWorkerPayablePaise === 165_000n &&
    po.noShowLine.workerFeePaise === 0n &&
    po.earlyExitLine.workerFeePaise === 0n &&
    po.partialShiftHalfUpLine.workerFeePaise === 0n &&
    po.overtimeLine.workerFeePaise === 0n;

  if (step4Passed) {
    ledgerChain = appendLedgerEvent(ledgerChain, {
      eventId: `led_step4_${fixtures.seedDigestHex.slice(0, 8)}`,
      bookingId,
      stage: 'muster',
      occurredAtIso: fixtures.chaosOutageAndDrift.shiftEndIso,
      actorId: actorA.AGENCY.actorId,
      metadata: {
        outcomesEvaluated: 4,
        musterSampleNetPaise: musterWorkerTotalPaise.toString(10),
      },
      financials: buildStageFinancials({
        workerWagePaise: musterWorkerTotalPaise,
        agencyCommissionPaise: 0n,
        platformFeePaise: 0n,
        gstPaise: 0n,
        tdsPaise: 0n,
      }),
    });
  }

  sixSteps.push({
    code: 'STEP_4_MUSTER_PARTIAL_OVERTIME',
    passed: step4Passed,
    observedCode: step4Passed ? 'MUSTER_BIGINT_RECONCILED' : 'MUSTER_ROUNDING_FAILED',
    assertionsChecked: 9,
    summary: `No-show, early-exit, partial-shift half-up, and 1.5x overtime outcomes reconciled with ₹0 worker fee.`,
  });

  // --------------------------------------------------------------------------
  // STEP 5: EPFO/ESIC Challan Release + Intra/Inter-State GST & TDS Invoicing
  // --------------------------------------------------------------------------
  const compliantRelease = evaluateEpfoEsicChallanRelease(fixtures.epfoEsicChallans.compliantPaid);
  const intraRoundTrip = deserializeSettlementFromWireJson(fixtures.settlements.intraStateCgstSgst.wire);
  const interRoundTrip = deserializeSettlementFromWireJson(fixtures.settlements.interStateIgst.wire);

  const step5Passed =
    compliantRelease.allowed &&
    intraRoundTrip.supplyType === 'INTRA_STATE' &&
    intraRoundTrip.cgstPaise + intraRoundTrip.sgstPaise === intraRoundTrip.totalGstPaise &&
    intraRoundTrip.igstPaise === 0n &&
    interRoundTrip.supplyType === 'INTER_STATE' &&
    interRoundTrip.cgstPaise === 0n &&
    interRoundTrip.sgstPaise === 0n &&
    interRoundTrip.igstPaise === interRoundTrip.totalGstPaise &&
    intraRoundTrip.workerFeePaise === 0n &&
    interRoundTrip.workerFeePaise === 0n;

  if (step5Passed) {
    const invoiceGst = intraRoundTrip.totalGstPaise + interRoundTrip.totalGstPaise;
    const invoiceTds = intraRoundTrip.tdsDeductedPaise + interRoundTrip.tdsDeductedPaise;
    const combinedWorkerPassThrough =
      intraRoundTrip.workerPassThroughWagePaise + interRoundTrip.workerPassThroughWagePaise;
    const combinedAgencyPlatformTaxable =
      intraRoundTrip.taxableAmountPaise + interRoundTrip.taxableAmountPaise - combinedWorkerPassThrough;

    ledgerChain = appendLedgerEvent(ledgerChain, {
      eventId: `led_step5_${fixtures.seedDigestHex.slice(0, 8)}`,
      bookingId,
      stage: 'invoice',
      occurredAtIso: new Date(baseEpochMs + 9 * 60 * 60 * 1000).toISOString(),
      actorId: actorA.ADMIN.actorId,
      metadata: {
        challanStatus: compliantRelease.code,
        intraGstPaise: intraRoundTrip.totalGstPaise.toString(10),
        interGstPaise: interRoundTrip.totalGstPaise.toString(10),
      },
      financials: buildStageFinancials({
        workerWagePaise: combinedWorkerPassThrough,
        agencyCommissionPaise: combinedAgencyPlatformTaxable,
        platformFeePaise: 0n,
        gstPaise: invoiceGst,
        tdsPaise: invoiceTds,
      }),
    });
  }

  sixSteps.push({
    code: 'STEP_5_EPFO_ESIC_GST_TDS_INVOICING',
    passed: step5Passed,
    observedCode: step5Passed ? 'GST_TDS_CHALLAN_VERIFIED' : 'INVOICING_COMPLIANCE_FAILED',
    assertionsChecked: 10,
    summary: `Verified compliant EPFO/ESIC challan release plus intra-state CGST+SGST & inter-state IGST + TDS conservation.`,
  });

  // --------------------------------------------------------------------------
  // STEP 6: Direct Bank DBT Settlement & Tamper-Evident SHA-256 Ledger
  // --------------------------------------------------------------------------
  const wDbt = deserializeSettlementFromWireJson(fixtures.settlements.workerDirectDbt.wire);
  const step6PrePassed =
    wDbt.payeeType === 'WORKER_DIRECT_DBT' &&
    wDbt.settlementMode === 'DIRECT_BANK_DBT_ONLY' &&
    wDbt.walletUsed === false &&
    wDbt.workerFeePaise === 0n &&
    wDbt.tdsDeductedPaise === 0n;

  if (step6PrePassed) {
    ledgerChain = appendLedgerEvent(ledgerChain, {
      eventId: `led_step6_${fixtures.seedDigestHex.slice(0, 8)}`,
      bookingId,
      stage: 'settlement',
      occurredAtIso: new Date(baseEpochMs + 10 * 60 * 60 * 1000).toISOString(),
      actorId: actorA.ADMIN.actorId,
      metadata: {
        disbursementRail: wDbt.disbursementRail,
        walletUsed: false,
        workerDirectNetPaise: wDbt.netSettlementPayablePaise.toString(10),
      },
      financials: buildStageFinancials({
        workerWagePaise: wDbt.netSettlementPayablePaise,
        agencyCommissionPaise: 0n,
        platformFeePaise: 0n,
        gstPaise: 0n,
        tdsPaise: 0n,
      }),
    });
  }

  const ledgerVerify = verifyEventLedgerChain(ledgerChain);
  const conservationOk = ledgerChain.every((entry) => verifyPaiseConservation(entry.financials).ok);
  const step6Passed =
    step6PrePassed &&
    ledgerVerify.ok &&
    ledgerVerify.length === 6 &&
    ledgerVerify.headSeq === 6 &&
    conservationOk;

  sixSteps.push({
    code: 'STEP_6_DBT_SETTLEMENT_AND_LEDGER',
    passed: step6Passed,
    observedCode:
      step6Passed && ledgerVerify.ok ? 'LEDGER_6_STAGE_VERIFIED' : 'LEDGER_VERIFICATION_FAILED',
    assertionsChecked: 9,
    summary: `Direct bank DBT settled with ₹0 worker fee, zero wallet, and verified 6-stage SHA-256 ledger hash chain.`,
  });

  // --------------------------------------------------------------------------
  // CHAOS 1: Offline +6h Future Clock Manipulation -> Reject Fail-Closed
  // --------------------------------------------------------------------------
  const drift = fixtures.chaosOutageAndDrift.adversarialClockDrift6h;
  const driftRegistry = new SupervisedOfflineRecoveryRegistry();
  const driftRecRes = driftRegistry.submit(drift.futureRecoveryInput);

  const whProcessor = new WebhookIntakeProcessor();
  const whDriftPayload = JSON.stringify({
    provider: 'RAZORPAYX',
    eventId: `evt_drift_${fixtures.seedDigestHex.slice(0, 6)}`,
    eventType: 'PROVIDER_SETTLED',
    settlementId: fixtures.settlements.intraStateCgstSgst.settlement.settlementId,
    payeeId: fixtures.primaryAcceptanceBooking.agencyId,
    utr_reference: `UTR_DRIFT_${fixtures.seedDigestHex.slice(0, 8)}`,
    idempotency_key: `idem_drift_${fixtures.seedDigestHex.slice(0, 16)}`,
    disbursementRail: 'BANK_DBT_NEFT',
    amountPaise: '500000',
    workerFeePaise: '0',
    eventTimestampMs: drift.webhookFutureTimestampMs,
  });
  const whDriftRes = whProcessor.processSignedWebhook({
    rawBody: whDriftPayload,
    signatureHeader: signWebhookPayloadHmacSha256(whDriftPayload, ACCEPTANCE_SIGNING_SECRET),
    secret: ACCEPTANCE_SIGNING_SECRET,
    serverNowMs: drift.webhookServerNowMs,
  });

  const chaos1Passed =
    !driftRecRes.ok &&
    driftRecRes.code === 'FUTURE_CLOCK_SKEW_REJECTED' &&
    !whDriftRes.ok &&
    whDriftRes.code === 'TIMESTAMP_FUTURE_SKEW';

  chaosScenarios.push({
    code: 'CHAOS_1_OFFLINE_CLOCK_DRIFT_6H',
    passed: chaos1Passed,
    observedCode: !driftRecRes.ok ? driftRecRes.code : 'UNEXPECTED_ACCEPT',
    assertionsChecked: 4,
    summary: `Adversarial +6h future clock skew rejected fail-closed on offline recovery and webhook replay guard.`,
  });

  // --------------------------------------------------------------------------
  // CHAOS 2: Unpaid & Wage-Period-Mismatched EPFO/ESIC Challans -> Blocked
  // --------------------------------------------------------------------------
  const unpaidCheck = evaluateEpfoEsicChallanRelease(fixtures.epfoEsicChallans.unpaidBlocked);
  const mismatchCheck = evaluateEpfoEsicChallanRelease(
    fixtures.epfoEsicChallans.periodMismatchedBlocked
  );

  const chaos2Passed =
    !unpaidCheck.allowed &&
    unpaidCheck.code === 'EPFO_ESIC_CHALLAN_UNPAID' &&
    !mismatchCheck.allowed &&
    mismatchCheck.code === 'EPFO_ESIC_WAGE_PERIOD_MISMATCH' &&
    compliantRelease.allowed;

  chaosScenarios.push({
    code: 'CHAOS_2_EPFO_ESIC_CHALLAN_BLOCKING',
    passed: chaos2Passed,
    observedCode:
      !unpaidCheck.allowed && !mismatchCheck.allowed
        ? `${unpaidCheck.code}+${mismatchCheck.code}`
        : 'COMPLIANCE_BYPASSED',
    assertionsChecked: 5,
    summary: `Unpaid and wage-period-mismatched EPFO/ESIC challans failed closed while verified current-period challan cleared.`,
  });

  // --------------------------------------------------------------------------
  // CHAOS 3: GST+TDS Settlement + Signed Webhook Delivery & Idempotent Replay
  // --------------------------------------------------------------------------
  const replayGuard = new PaymentCallbackReplayGuard();
  const intraStl = fixtures.settlements.intraStateCgstSgst.settlement;
  const cbEvent: PaymentCallbackEventInput = {
    idempotencyKey: `cb_idem_${fixtures.seedDigestHex.slice(0, 12)}`,
    providerEventId: `prv_evt_${fixtures.seedDigestHex.slice(0, 10)}`,
    utrReference: `UTR_CB_${fixtures.seedDigestHex.slice(0, 10)}`,
    settlementId: intraStl.settlementId,
    payeeType: intraStl.payeeType,
    disbursementRail: intraStl.disbursementRail,
    netPayablePaise: intraStl.netSettlementPayablePaise,
    tdsDeductedPaise: intraStl.tdsDeductedPaise,
    workerFeePaise: 0n,
    status: 'SETTLED',
  };

  const cbFirst = replayGuard.processCallback(cbEvent);
  const cbReplay = replayGuard.processCallback(cbEvent);
  let cbMutatedConflict = false;
  try {
    replayGuard.processCallback({
      ...cbEvent,
      netPayablePaise: intraStl.netSettlementPayablePaise + 1n,
    });
  } catch {
    cbMutatedConflict = true;
  }

  // Also run WebhookIntakeProcessor honest initial state -> settled -> idempotent replay
  const whQueuedBody = JSON.stringify({
    provider: 'RAZORPAYX',
    eventId: `evt_q_${fixtures.seedDigestHex.slice(0, 8)}`,
    eventType: 'PROVIDER_ACK_QUEUED',
    settlementId: intraStl.settlementId,
    payeeId: intraStl.payeeId,
    utr_reference: `UTR_Q_${fixtures.seedDigestHex.slice(0, 10)}`,
    idempotency_key: `idem_wh_q_${fixtures.seedDigestHex.slice(0, 16)}`,
    disbursementRail: intraStl.disbursementRail,
    amountPaise: intraStl.netSettlementPayablePaise.toString(10),
    workerFeePaise: '0',
    eventTimestampMs: baseEpochMs + 1_000,
  });
  const whQueuedRes = whProcessor.processSignedWebhook({
    rawBody: whQueuedBody,
    signatureHeader: signWebhookPayloadHmacSha256(whQueuedBody, ACCEPTANCE_SIGNING_SECRET),
    secret: ACCEPTANCE_SIGNING_SECRET,
    serverNowMs: baseEpochMs + 2_000,
  });
  // This deterministic acceptance simulation models a successful durable commit.
  if (whQueuedRes.ok) whProcessor.recordCommittedWebhookReplay(whQueuedRes);
  const whQueuedReplay = whProcessor.processSignedWebhook({
    rawBody: whQueuedBody,
    signatureHeader: signWebhookPayloadHmacSha256(whQueuedBody, ACCEPTANCE_SIGNING_SECRET),
    secret: ACCEPTANCE_SIGNING_SECRET,
    serverNowMs: baseEpochMs + 3_000,
  });

  const chaos3Passed =
    cbFirst.outcome === 'ACCEPTED_FIRST_EXECUTION' &&
    cbFirst.payoutCountDelta === 1 &&
    cbReplay.outcome === 'IDEMPOTENT_REPLAY_IGNORED' &&
    cbReplay.payoutCountDelta === 0 &&
    cbMutatedConflict &&
    whQueuedRes.ok &&
    whQueuedRes.state === HONEST_INITIAL_WEBHOOK_STATE &&
    whQueuedReplay.ok &&
    whQueuedReplay.disposition === 'IDEMPOTENT_REPLAY';

  chaosScenarios.push({
    code: 'CHAOS_3_GST_TDS_SETTLEMENT_WEBHOOK_REPLAY',
    passed: chaos3Passed,
    observedCode: chaos3Passed ? 'ZERO_DUPLICATE_PAYOUTS_CONFIRMED' : 'REPLAY_GUARD_FAILED',
    assertionsChecked: 9,
    summary: `Callback & webhook replay performed 0 duplicate payouts, rejected payload mutation, and kept initial state PENDING PROVIDER CONFIRMATION.`,
  });

  // --------------------------------------------------------------------------
  // CHAOS 4: Mid-Event 2-Way Agency Swap Race -> 1 Winner, 1 Conflict, Wage Safe
  // --------------------------------------------------------------------------
  const { seatSnapshot, swapCandidateA, swapCandidateB } =
    fixtures.primaryAcceptanceBooking.midEventSwapScenario;
  const swapCoord = new MidEventSeatSwapCoordinator();
  swapCoord.registerSeat(seatSnapshot);

  const [raceResA, raceResB] = await Promise.all([
    swapCoord.commitSwapAsync(swapCandidateA),
    swapCoord.commitSwapAsync(swapCandidateB),
  ]);

  const raceWinners = [raceResA, raceResB].filter((r) => r.ok);
  const raceLosers = [raceResA, raceResB].filter((r) => !r.ok);
  const winnerCommit = raceWinners[0]?.ok ? raceWinners[0].commit : null;
  const loserOutcome = raceLosers[0] && !raceLosers[0].ok ? raceLosers[0] : null;

  const chaos4Passed =
    raceWinners.length === 1 &&
    raceLosers.length === 1 &&
    winnerCommit !== null &&
    winnerCommit.newSeatVersion === 2 &&
    winnerCommit.preservedOriginalWorker.preservedEarnedWagePaise === 60_000n &&
    winnerCommit.preservedOriginalWorker.workerFeePaise === 0n &&
    loserOutcome !== null &&
    loserOutcome.code === 'SEAT_SWAP_RACE_CONFLICT';

  chaosScenarios.push({
    code: 'CHAOS_4_MID_EVENT_SWAP_RACE',
    passed: chaos4Passed,
    observedCode:
      chaos4Passed && loserOutcome ? `WINNER_1_${loserOutcome.code}` : 'SWAP_RACE_FAILED',
    assertionsChecked: 7,
    summary: `2-way async swap race produced 1 winner (v2), 1 SEAT_SWAP_RACE_CONFLICT, and preserved 60000n paise earned wage.`,
  });

  // --------------------------------------------------------------------------
  // CHAOS 5: Partial-Shift / Overtime Billing + Maker != Checker + Duplicate Guard
  // --------------------------------------------------------------------------
  const billingLedger = new PartialShiftInvoiceLedger();
  const recEarly = billingLedger.recordLine({
    invoiceLineId: `ch5_early_${fixtures.seedDigestHex.slice(0, 8)}`,
    idempotencyKey: `ch5_idem_e_${fixtures.seedDigestHex.slice(0, 8)}`,
    shiftId: fixtures.primaryAcceptanceBooking.shiftId,
    workerId: assignedWorkers[10].workerId,
    outcome: 'EARLY_DEPARTURE',
    scheduledMinutes: 480,
    workedMinutes: 300,
    scheduledShiftWagePaise: 120_000n,
    workerFeePaise: 0n,
  });
  const dupLineAttempt = billingLedger.recordLine({
    invoiceLineId: `ch5_early_${fixtures.seedDigestHex.slice(0, 8)}`,
    idempotencyKey: `ch5_idem_e2_${fixtures.seedDigestHex.slice(0, 8)}`,
    shiftId: fixtures.primaryAcceptanceBooking.shiftId,
    workerId: assignedWorkers[10].workerId,
    outcome: 'EARLY_DEPARTURE',
    scheduledMinutes: 480,
    workedMinutes: 300,
    scheduledShiftWagePaise: 120_000n,
    workerFeePaise: 0n,
  });
  const selfApprovalAdj = evaluatePartialShiftOvertime({
    invoiceLineId: `ch5_adj1_${fixtures.seedDigestHex.slice(0, 8)}`,
    idempotencyKey: `ch5_idem_a1_${fixtures.seedDigestHex.slice(0, 8)}`,
    shiftId: fixtures.primaryAcceptanceBooking.shiftId,
    workerId: assignedWorkers[11].workerId,
    outcome: 'FULL_SHIFT',
    scheduledMinutes: 480,
    workedMinutes: 480,
    scheduledShiftWagePaise: 120_000n,
    workerFeePaise: 0n,
    manualAdjustment: {
      adjustmentPaise: 5_000n,
      makerId: actorA.BUYER.actorId,
      checkerId: actorA.BUYER.actorId,
      reason: 'Floor bonus test',
      approvedAtIso: fixtures.chaosOutageAndDrift.shiftEndIso,
    },
  });
  const validMakerCheckerAdj = billingLedger.recordLine({
    invoiceLineId: `ch5_adj2_${fixtures.seedDigestHex.slice(0, 8)}`,
    idempotencyKey: `ch5_idem_a2_${fixtures.seedDigestHex.slice(0, 8)}`,
    shiftId: fixtures.primaryAcceptanceBooking.shiftId,
    workerId: assignedWorkers[11].workerId,
    outcome: 'FULL_SHIFT',
    scheduledMinutes: 480,
    workedMinutes: 480,
    scheduledShiftWagePaise: 120_000n,
    workerFeePaise: 0n,
    manualAdjustment: {
      adjustmentPaise: 5_000n,
      makerId: actorA.BUYER.actorId,
      checkerId: actorA.ADMIN.actorId,
      reason: 'Floor safety marshal verified bonus.',
      approvedAtIso: fixtures.chaosOutageAndDrift.shiftEndIso,
    },
  });

  const chaos5Passed =
    recEarly.ok &&
    recEarly.line.totalWorkerPayablePaise === 75_000n &&
    !dupLineAttempt.ok &&
    dupLineAttempt.code === 'DUPLICATE_INVOICE_LINE_ID' &&
    !selfApprovalAdj.ok &&
    selfApprovalAdj.code === 'MAKER_CHECKER_SELF_APPROVAL_FORBIDDEN' &&
    validMakerCheckerAdj.ok &&
    validMakerCheckerAdj.line.totalWorkerPayablePaise === 125_000n &&
    validMakerCheckerAdj.line.workerFeePaise === 0n;

  chaosScenarios.push({
    code: 'CHAOS_5_PARTIAL_OVERTIME_BILLING_INTEGRITY',
    passed: chaos5Passed,
    observedCode: chaos5Passed ? 'BILLING_INTEGRITY_ENFORCED' : 'BILLING_INTEGRITY_FAILED',
    assertionsChecked: 8,
    summary: `Duplicate invoice line rejected, self-approval Maker==Checker blocked, and distinct Maker!=Checker adjustment reconciled in BigInt paise.`,
  });

  // --------------------------------------------------------------------------
  // Aggregate Totals, Zero-PII Verification & Tamper-Evident Receipt Signing
  // --------------------------------------------------------------------------
  const totalsBigInt = ledgerVerify.ok
    ? {
        workerWagePaise: ledgerVerify.totals.workerWagePaise,
        agencyCommissionPaise: ledgerVerify.totals.agencyCommissionPaise,
        platformFeePaise: ledgerVerify.totals.platformFeePaise,
        grossTaxablePaise: ledgerVerify.totals.grossTaxablePaise,
        gstPaise: ledgerVerify.totals.gstPaise,
        tdsPaise: ledgerVerify.totals.tdsPaise,
        netPayablePaise: ledgerVerify.totals.netPayablePaise,
        workerFeePaise: 0n as const,
      }
    : {
        workerWagePaise: 0n,
        agencyCommissionPaise: 0n,
        platformFeePaise: 0n,
        grossTaxablePaise: 0n,
        gstPaise: 0n,
        tdsPaise: 0n,
        netPayablePaise: 0n,
        workerFeePaise: 0n as const,
      };

  const zeroPiiFixtures = hasZeroRawPiiInSerializedText(serializeFixtureGraphJson(fixtures));
  const preliminaryPassed =
    zeroPiiFixtures &&
    sixSteps.every((s) => s.passed) &&
    chaosScenarios.every((c) => c.passed);

  const receiptBody: Gm25TamperEvidentReceiptBody = {
    receiptVersion: GM25_ACCEPTANCE_RUNNER_VERSION,
    seed,
    seedDigestHex: fixtures.seedDigestHex,
    baseEpochMs,
    overallPassed: preliminaryPassed,
    zeroPiiVerified: zeroPiiFixtures,
    workerFeeInvariantPaise: '0',
    rosterSummary: {
      tenantCount: 2,
      roleCountPerTenant: 4,
      assignedCount: assignedWorkers.length,
      standbyCount: standbyWorkers.length,
      totalRosterCount: fixtures.primaryAcceptanceBooking.totalRosterCount,
      noShowTriggersCount: noShowTriggers.length,
    },
    sixSteps,
    chaosScenarios,
    ledgerVerification: ledgerVerify.ok
      ? {
          ok: true,
          length: ledgerVerify.length,
          headSeq: ledgerVerify.headSeq,
          headHash: ledgerVerify.headHash,
          stageTrace: ledgerVerify.stageTrace,
        }
      : {
          ok: false,
          length: ledgerChain.length,
          headSeq: ledgerChain.length,
          headHash: '',
          stageTrace: ledgerChain.map((e) => e.stage),
        },
    paiseTotals: {
      workerWagePaise: totalsBigInt.workerWagePaise.toString(10),
      agencyCommissionPaise: totalsBigInt.agencyCommissionPaise.toString(10),
      platformFeePaise: totalsBigInt.platformFeePaise.toString(10),
      grossTaxablePaise: totalsBigInt.grossTaxablePaise.toString(10),
      gstPaise: totalsBigInt.gstPaise.toString(10),
      tdsPaise: totalsBigInt.tdsPaise.toString(10),
      netPayablePaise: totalsBigInt.netPayablePaise.toString(10),
      workerFeePaise: '0',
    },
  };

  const receiptJson = JSON.stringify(receiptBody);
  const receiptZeroPii = zeroPiiFixtures && hasZeroRawPiiInSerializedText(receiptJson);
  const finalizedBody: Gm25TamperEvidentReceiptBody = {
    ...receiptBody,
    zeroPiiVerified: receiptZeroPii,
    overallPassed: preliminaryPassed && receiptZeroPii,
  };

  const receiptDigest = computeAcceptanceReceiptDigest(finalizedBody);
  const receipt: Gm25TamperEvidentReceipt = deepFreeze({
    ...finalizedBody,
    receiptDigest,
  });

  return deepFreeze({
    ok: finalizedBody.overallPassed,
    fixtures,
    ledgerChain,
    receipt,
    totalsBigInt,
  });
}

export function verifyAcceptanceReceipt(
  receipt: Gm25TamperEvidentReceipt
): ReceiptVerificationOutcome {
  if (!receipt || typeof receipt !== 'object' || typeof receipt.receiptDigest !== 'string') {
    return {
      ok: false,
      code: 'RECEIPT_MALFORMED',
      message: 'Acceptance receipt is missing required metadata or receiptDigest.',
    };
  }

  const { receiptDigest, ...body } = receipt;
  const expectedDigest = computeAcceptanceReceiptDigest(body);
  if (receiptDigest !== expectedDigest) {
    return {
      ok: false,
      code: 'RECEIPT_DIGEST_TAMPERED',
      message: 'Receipt SHA-256 digest mismatch: step results or totals were altered.',
    };
  }

  if (
    receipt.workerFeeInvariantPaise !== '0' ||
    receipt.paiseTotals.workerFeePaise !== '0'
  ) {
    return {
      ok: false,
      code: 'RECEIPT_WORKER_FEE_VIOLATION',
      message: '₹0 worker fee invariant violated inside acceptance receipt.',
    };
  }

  if (!receipt.zeroPiiVerified || !hasZeroRawPiiInSerializedText(JSON.stringify(receipt))) {
    return {
      ok: false,
      code: 'RECEIPT_PII_LEAK_DETECTED',
      message: 'Acceptance receipt failed zero-PII regex audit.',
    };
  }

  if (!receipt.overallPassed) {
    return {
      ok: false,
      code: 'RECEIPT_RUN_FAILED',
      message: 'Acceptance run recorded one or more failed step/chaos assertions.',
    };
  }

  return { ok: true, receiptDigest };
}
