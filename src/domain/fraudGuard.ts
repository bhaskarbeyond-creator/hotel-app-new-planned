/**
 * Zero-Tolerance Fraud & Financial Protection Engine (AtithiOps)
 *
 * Pure, deterministic, fail-closed programmatic controls enforcing:
 *   F-01 Ghost-worker & duplicate KYC/bank/phone deduplication
 *   F-02 Three-way match (BEO <-> Security Gate-Pass <-> Vendor Invoice)
 *   F-03 Buddy-punch, geofence & simultaneous-shift impossible-overlap detection
 *   F-04 Role-tier substitution / skill-padding blocker
 *   F-05 Overtime & surge-rate manipulation blocker
 *   F-06 Manager-agency collusion / rubber-stamp approval velocity monitor
 *   F-07 Zero-cash DBT enforcement (blocks off-book petty cash/imprest payouts)
 *   C-01 Statutory compliance shield (CLRA license, EPF/ESIC ECR, min wage,
 *        GST 180-day ITC reversal alert, DPDP Act 2023 raw-Aadhaar leak blocker)
 */

export type RoleTier = 'HELPER' | 'STEWARD' | 'CAPTAIN' | 'BARTENDER' | 'CHEF';

export const ROLE_RANK: Record<RoleTier, number> = {
  HELPER: 1,
  STEWARD: 2,
  CAPTAIN: 3,
  BARTENDER: 3,
  CHEF: 4,
};

export type SettlementChannel = 'UPI' | 'IMPS' | 'NEFT' | 'BANK_TRANSFER' | 'CASH' | 'PETTY_CASH' | 'IMPREST';

export type FraudSeverity = 'BLOCK' | 'HOLD_REVIEW' | 'WARN';

export interface FraudFinding {
  code:
    | 'F01_GHOST_DUPLICATE_IDENTITY'
    | 'F02_THREE_WAY_MISMATCH'
    | 'F02_BEO_ADDENDUM_MISSING'
    | 'F03_SIMULTANEOUS_SHIFT'
    | 'F03_OUT_OF_GEOFENCE'
    | 'F04_ROLE_TIER_PADDING'
    | 'F05_UNVERIFIED_OVERTIME'
    | 'F05_UNAUTHORIZED_SURGE'
    | 'F06_COLLUSION_CONCENTRATION'
    | 'F06_RUBBER_STAMP_APPROVAL'
    | 'F07_PROHIBITED_CASH_SETTLEMENT'
    | 'C01_EXPIRED_CLRA_LICENSE'
    | 'C01_MISSING_ECR_CHALLAN'
    | 'C01_BELOW_MIN_WAGE_FLOOR'
    | 'C01_GST_ITC_150D_WARNING'
    | 'C01_GST_ITC_180D_REVERSAL_RISK'
    | 'C01_DPDP_RAW_AADHAAR_EXPOSED'
    | 'C01_DPDP_MISSING_CONSENT';
  severity: FraudSeverity;
  message: string;
  evidenceRef?: string;
}

export interface FraudEvaluationResult {
  passed: boolean; // false if ANY BLOCK exists
  requiresManualReview: boolean; // true if ANY BLOCK or HOLD_REVIEW exists
  findings: FraudFinding[];
}

export interface WorkerAssignmentCheck {
  workerId: string;
  kycMaskedHash: string; // SHA-256 of verified KYC/PAN/bank tuple (never raw Aadhaar)
  propertyId: string;
  bookingId: string;
  shiftStartMs: number;
  shiftEndMs: number;
  verifiedRole: RoleTier;
  billedRole: RoleTier;
  clockInDistanceMeters?: number;
  scheduledMinutes: number;
  billedMinutes: number;
  actualWorkedMinutes: number;
  floorExtensionApproved: boolean;
  surgeMultiplierApplied: number;
  surgeApproved: boolean;
  dpdpConsentRecorded: boolean;
  rawNotes?: string;
}

export interface ThreeWayMatchInput {
  bookingId: string;
  beoAuthorizedHeadcount: number;
  writtenAddendumApproved: boolean;
  securityGatePassCount: number;
  billedHeadcount: number;
  spotCheckCount?: number;
}

export interface SettlementComplianceInput {
  channel: SettlementChannel;
  agencyLicenseValidUntilMs: number;
  evaluationTimeMs: number;
  monthlyEcrUploaded: boolean;
  offeredDailyWagePaise: number;
  stateMinDailyWagePaise: number;
  invoiceAgeDays: number;
  invoicePaid: boolean;
}

export interface CollusionSignalInput {
  managerId: string;
  totalBookingsReviewed: number;
  topAgencyBookingsCount: number;
  reviewDurationSeconds: number;
}

const RAW_AADHAAR_REGEX = /\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/;
const MAX_GEOFENCE_METERS = 250;
const MIN_HUMAN_REVIEW_SECONDS = 60;
const COLLUSION_CONCENTRATION_RATIO = 0.85;
const MIN_EVENTS_FOR_CONCENTRATION = 5;

/** F-02: Strict 3-way match (BEO <-> Security Gate-Pass <-> Vendor Invoice) */
export function checkThreeWayMatch(input: ThreeWayMatchInput): FraudFinding[] {
  const findings: FraudFinding[] = [];
  if (input.billedHeadcount < 0 || input.beoAuthorizedHeadcount < 0 || input.securityGatePassCount < 0) {
    findings.push({
      code: 'F02_THREE_WAY_MISMATCH',
      severity: 'BLOCK',
      message: `Negative headcount is invalid for booking ${input.bookingId}`,
      evidenceRef: input.bookingId,
    });
    return findings;
  }

  const maxPhysical = input.spotCheckCount !== undefined
    ? Math.min(input.securityGatePassCount, input.spotCheckCount)
    : input.securityGatePassCount;

  if (input.billedHeadcount > maxPhysical) {
    findings.push({
      code: 'F02_THREE_WAY_MISMATCH',
      severity: 'BLOCK',
      message: `Three-way mismatch: billed ${input.billedHeadcount} exceeds physical gate/spot-check ceiling ${maxPhysical}`,
      evidenceRef: input.bookingId,
    });
  }

  if (input.billedHeadcount > input.beoAuthorizedHeadcount && !input.writtenAddendumApproved) {
    findings.push({
      code: 'F02_BEO_ADDENDUM_MISSING',
      severity: 'HOLD_REVIEW',
      message: `Billed ${input.billedHeadcount} exceeds BEO authorized ${input.beoAuthorizedHeadcount} without written addendum`,
      evidenceRef: input.bookingId,
    });
  }
  return findings;
}

/** F-01, F-03, F-04, F-05, DPDP checks across a batch of worker assignments */
export function checkAssignmentsFraud(assignments: WorkerAssignmentCheck[]): FraudFinding[] {
  const findings: FraudFinding[] = [];
  const seenKeyByBooking = new Map<string, string>();

  for (let i = 0; i < assignments.length; i++) {
    const a = assignments[i];

    // F-01: Duplicate worker / KYC hash inside the same booking
    const dedupKey = `${a.bookingId}::${a.kycMaskedHash}`;
    if (seenKeyByBooking.has(dedupKey)) {
      findings.push({
        code: 'F01_GHOST_DUPLICATE_IDENTITY',
        severity: 'BLOCK',
        message: `Duplicate KYC/bank identity detected on booking ${a.bookingId} (worker ${a.workerId})`,
        evidenceRef: a.workerId,
      });
    } else {
      seenKeyByBooking.set(dedupKey, a.workerId);
    }

    // F-03: Simultaneous overlapping shift across properties/bookings for same KYC identity
    for (let j = i + 1; j < assignments.length; j++) {
      const b = assignments[j];
      if (a.kycMaskedHash === b.kycMaskedHash && a.bookingId !== b.bookingId) {
        const overlaps = a.shiftStartMs < b.shiftEndMs && b.shiftStartMs < a.shiftEndMs;
        if (overlaps) {
          findings.push({
            code: 'F03_SIMULTANEOUS_SHIFT',
            severity: 'BLOCK',
            message: `Impossible overlapping shift for identity ${a.workerId} across ${a.bookingId} and ${b.bookingId}`,
            evidenceRef: `${a.bookingId}|${b.bookingId}`,
          });
        }
      }
    }

    // F-03: Geofence enforcement
    if (a.clockInDistanceMeters !== undefined && a.clockInDistanceMeters > MAX_GEOFENCE_METERS) {
      findings.push({
        code: 'F03_OUT_OF_GEOFENCE',
        severity: 'HOLD_REVIEW',
        message: `Clock-in for ${a.workerId} is ${a.clockInDistanceMeters}m from property (limit ${MAX_GEOFENCE_METERS}m)`,
        evidenceRef: a.workerId,
      });
    }

    // F-04: Role-tier substitution / skill padding
    if (ROLE_RANK[a.billedRole] > ROLE_RANK[a.verifiedRole]) {
      findings.push({
        code: 'F04_ROLE_TIER_PADDING',
        severity: 'BLOCK',
        message: `Skill padding blocked: ${a.workerId} verified as ${a.verifiedRole} but billed as ${a.billedRole}`,
        evidenceRef: a.workerId,
      });
    }

    // F-05: Overtime inflation
    const billedOvertime = a.billedMinutes > a.scheduledMinutes;
    if (billedOvertime && (a.actualWorkedMinutes < a.billedMinutes || !a.floorExtensionApproved)) {
      findings.push({
        code: 'F05_UNVERIFIED_OVERTIME',
        severity: 'BLOCK',
        message: `Unverified overtime for ${a.workerId}: billed ${a.billedMinutes}m vs scheduled ${a.scheduledMinutes}m (actual ${a.actualWorkedMinutes}m, approved=${a.floorExtensionApproved})`,
        evidenceRef: a.workerId,
      });
    }

    // F-05: Unauthorized surge multiplier
    if (a.surgeMultiplierApplied > 1 && !a.surgeApproved) {
      findings.push({
        code: 'F05_UNAUTHORIZED_SURGE',
        severity: 'BLOCK',
        message: `Unauthorized surge multiplier (${a.surgeMultiplierApplied}x) on ${a.workerId}`,
        evidenceRef: a.workerId,
      });
    }

    // C-01: DPDP Act 2023 explicit consent + zero raw Aadhaar exposure
    if (!a.dpdpConsentRecorded) {
      findings.push({
        code: 'C01_DPDP_MISSING_CONSENT',
        severity: 'BLOCK',
        message: `DPDP consent record missing for worker ${a.workerId}`,
        evidenceRef: a.workerId,
      });
    }
    if (a.rawNotes && RAW_AADHAAR_REGEX.test(a.rawNotes)) {
      findings.push({
        code: 'C01_DPDP_RAW_AADHAAR_EXPOSED',
        severity: 'BLOCK',
        message: `Raw 12-digit Aadhaar-like number detected in notes for ${a.workerId} — store masked last-4 only`,
        evidenceRef: a.workerId,
      });
    }
  }

  return findings;
}

/** F-06: Manager-agency kickback concentration & rubber-stamp approval velocity */
export function checkCollusionSignals(input: CollusionSignalInput): FraudFinding[] {
  const findings: FraudFinding[] = [];
  if (
    input.totalBookingsReviewed >= MIN_EVENTS_FOR_CONCENTRATION &&
    input.topAgencyBookingsCount / input.totalBookingsReviewed > COLLUSION_CONCENTRATION_RATIO
  ) {
    const pct = ((input.topAgencyBookingsCount / input.totalBookingsReviewed) * 100).toFixed(1);
    findings.push({
      code: 'F06_COLLUSION_CONCENTRATION',
      severity: 'HOLD_REVIEW',
      message: `Single-agency award concentration ${pct}% (${input.topAgencyBookingsCount}/${input.totalBookingsReviewed}) for manager ${input.managerId} — trigger independent audit`,
      evidenceRef: input.managerId,
    });
  }
  if (input.reviewDurationSeconds >= 0 && input.reviewDurationSeconds < MIN_HUMAN_REVIEW_SECONDS) {
    findings.push({
      code: 'F06_RUBBER_STAMP_APPROVAL',
      severity: 'HOLD_REVIEW',
      message: `Report approved in ${input.reviewDurationSeconds}s (< ${MIN_HUMAN_REVIEW_SECONDS}s) by ${input.managerId} — flagged as potential rubber-stamp`,
      evidenceRef: input.managerId,
    });
  }
  return findings;
}

/** F-07 & C-01: Zero-cash DBT enforcement, CLRA/EPF/ESIC, Min Wage & GST 180-day ITC shield */
export function checkSettlementCompliance(input: SettlementComplianceInput): FraudFinding[] {
  const findings: FraudFinding[] = [];

  if (input.channel === 'CASH' || input.channel === 'PETTY_CASH' || input.channel === 'IMPREST') {
    findings.push({
      code: 'F07_PROHIBITED_CASH_SETTLEMENT',
      severity: 'BLOCK',
      message: `Prohibited off-book settlement channel '${input.channel}' — only DBT (UPI/IMPS/NEFT/BANK_TRANSFER) is permitted`,
    });
  }

  if (input.agencyLicenseValidUntilMs < input.evaluationTimeMs) {
    findings.push({
      code: 'C01_EXPIRED_CLRA_LICENSE',
      severity: 'BLOCK',
      message: 'Contractor CLRA license expired — Principal Employer payout hold activated',
    });
  }

  if (!input.monthlyEcrUploaded) {
    findings.push({
      code: 'C01_MISSING_ECR_CHALLAN',
      severity: 'BLOCK',
      message: 'Monthly EPF/ESIC ECR challan proof missing — payout blocked under Principal Employer shield',
    });
  }

  if (input.offeredDailyWagePaise < input.stateMinDailyWagePaise) {
    findings.push({
      code: 'C01_BELOW_MIN_WAGE_FLOOR',
      severity: 'BLOCK',
      message: `Daily wage (${input.offeredDailyWagePaise}p) is below state minimum wage floor (${input.stateMinDailyWagePaise}p)`,
    });
  }

  if (!input.invoicePaid && input.invoiceAgeDays >= 180) {
    findings.push({
      code: 'C01_GST_ITC_180D_REVERSAL_RISK',
      severity: 'HOLD_REVIEW',
      message: `Unpaid vendor invoice aged ${input.invoiceAgeDays} days (>=180d) — mandatory GST ITC reversal risk`,
    });
  } else if (!input.invoicePaid && input.invoiceAgeDays >= 150) {
    findings.push({
      code: 'C01_GST_ITC_150D_WARNING',
      severity: 'WARN',
      message: `Unpaid vendor invoice aged ${input.invoiceAgeDays} days (>=150d) — settle before day 180 to protect ITC`,
    });
  }

  return findings;
}

/** Combined fail-closed evaluator for pre-settlement release */
export function evaluateZeroToleranceFraudGate(params: {
  threeWay: ThreeWayMatchInput;
  assignments: WorkerAssignmentCheck[];
  collusion: CollusionSignalInput;
  settlement: SettlementComplianceInput;
}): FraudEvaluationResult {
  const findings = [
    ...checkThreeWayMatch(params.threeWay),
    ...checkAssignmentsFraud(params.assignments),
    ...checkCollusionSignals(params.collusion),
    ...checkSettlementCompliance(params.settlement),
  ];
  const hasBlock = findings.some((f) => f.severity === 'BLOCK');
  const hasHold = findings.some((f) => f.severity === 'HOLD_REVIEW');
  return {
    passed: !hasBlock,
    requiresManualReview: hasBlock || hasHold,
    findings,
  };
}
