/**
 * Zero-Tolerance Fraud & Financial Protection Engine (AtithiOps — Hardened)
 *
 * Pure, deterministic, FAIL-CLOSED programmatic controls enforcing:
 *   F-01 Ghost-worker & duplicate KYC/bank/workerId dedup + daily minutes cap
 *   F-02 Three-way match (BEO <-> Security Gate-Pass <-> Spot-Check <-> Invoice)
 *   F-03 Buddy-punch, required geofence & simultaneous-shift overlap detection
 *   F-04 Exact role-tier substitution / skill-padding blocker (no CAPTAIN<->BARTENDER swap)
 *   F-05 Overtime & surge-rate manipulation blocker (finite/non-negative validated)
 *   F-06 Manager-agency collusion / rubber-stamp approval velocity monitor
 *   F-07 Zero-cash DBT enforcement (blocks off-book petty cash/imprest payouts)
 *   C-01 Statutory compliance shield (CLRA license, EPF/ESIC ECR, min wage,
 *        GST 180-day ITC reversal alert, DPDP Act 2023 NFKC/Indic/dashed Aadhaar blocker)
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
    | 'F01_INVALID_KYC_HASH'
    | 'F01_DAILY_SHIFT_FATIGUE_CAP'
    | 'F02_THREE_WAY_MISMATCH'
    | 'F02_BEO_ADDENDUM_MISSING'
    | 'F02_MISSING_SPOT_CHECK'
    | 'F03_SIMULTANEOUS_SHIFT'
    | 'F03_OUT_OF_GEOFENCE'
    | 'F03_MISSING_GEOFENCE_DATA'
    | 'F04_ROLE_TIER_PADDING'
    | 'F04_ROLE_CROSS_SUBSTITUTION'
    | 'F04_INVALID_ROLE_TIER'
    | 'F05_UNVERIFIED_OVERTIME'
    | 'F05_UNAUTHORIZED_SURGE'
    | 'F05_INVALID_NUMERIC_INPUT'
    | 'F06_COLLUSION_CONCENTRATION'
    | 'F06_RUBBER_STAMP_APPROVAL'
    | 'F06_INVALID_REVIEW_DURATION'
    | 'F07_PROHIBITED_CASH_SETTLEMENT'
    | 'C01_EXPIRED_CLRA_LICENSE'
    | 'C01_MISSING_ECR_CHALLAN'
    | 'C01_BELOW_MIN_WAGE_FLOOR'
    | 'C01_GST_ITC_150D_WARNING'
    | 'C01_GST_ITC_180D_REVERSAL_RISK'
    | 'C01_DPDP_RAW_AADHAAR_EXPOSED'
    | 'C01_DPDP_MISSING_CONSENT'
    | 'C01_INVALID_COMPLIANCE_INPUT';
  severity: FraudSeverity;
  message: string;
  evidenceRef?: string;
}

export interface FraudEvaluationResult {
  /** Strictly true ONLY when ZERO BLOCK and ZERO HOLD_REVIEW findings exist */
  passed: boolean;
  /** True when zero hard BLOCK findings exist (still check requiresManualReview!) */
  noBlock: boolean;
  requiresManualReview: boolean;
  findings: FraudFinding[];
}

export interface WorkerAssignmentCheck {
  workerId: string;
  kycMaskedHash: string; // 64-hex SHA-256 of verified KYC/PAN/bank tuple (never raw Aadhaar)
  propertyId: string;
  bookingId: string;
  shiftStartMs: number;
  shiftEndMs: number;
  verifiedRole: RoleTier;
  billedRole: RoleTier;
  clockInDistanceMeters?: number; // If omitted/NaN/negative -> HOLD_REVIEW (fail-closed!)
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
  spotCheckCount?: number; // If omitted -> HOLD_REVIEW (fail-closed!)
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

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const MAX_GEOFENCE_METERS = 250;
const MAX_DAILY_MINUTES_PER_IDENTITY = 540; // 9h cap across sequential bookings
const MIN_HUMAN_REVIEW_SECONDS = 60;
const COLLUSION_CONCENTRATION_RATIO = 0.85;
const MIN_EVENTS_FOR_CONCENTRATION = 5;

function isFiniteNonNeg(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

function isValidRole(role: string): role is RoleTier {
  return Object.prototype.hasOwnProperty.call(ROLE_RANK, role);
}

/**
 * Normalize Unicode NFKC (handles full-width digits ０-９) and map Devanagari (०-९),
 * Telugu (౦-౯), Tamil (௦-௯), Kannada (೦-೯), Bengali (০-৯), Gujarati (૦-૯) digits to ASCII.
 */
function normalizeDigitsForAadhaarScan(input: string): string {
  const nfkc = input.normalize('NFKC');
  return nfkc
    .replace(/[\u0966-\u096F]/g, (c) => String(c.charCodeAt(0) - 0x0966)) // Devanagari
    .replace(/[\u09E6-\u09EF]/g, (c) => String(c.charCodeAt(0) - 0x09e6)) // Bengali
    .replace(/[\u0AE6-\u0AEF]/g, (c) => String(c.charCodeAt(0) - 0x0ae6)) // Gujarati
    .replace(/[\u0BE6-\u0BEF]/g, (c) => String(c.charCodeAt(0) - 0x0be6)) // Tamil
    .replace(/[\u0C66-\u0C6F]/g, (c) => String(c.charCodeAt(0) - 0x0c66)) // Telugu
    .replace(/[\u0CE6-\u0CEF]/g, (c) => String(c.charCodeAt(0) - 0x0ce6)); // Kannada
}

// Catches unspaced, spaced, dashed (9876-5432-1234), and glued alphanumeric tokens (X987654321234)
const HARDENED_AADHAAR_REGEX = /(?<![0-9])[2-9][0-9]{3}[-\s]?[0-9]{4}[-\s]?[0-9]{4}(?![0-9])/;

function containsRawAadhaar(text: string): boolean {
  const normalized = normalizeDigitsForAadhaarScan(text);
  return HARDENED_AADHAAR_REGEX.test(normalized);
}

/** F-02: Strict 3-way match (BEO <-> Security Gate-Pass <-> Spot-Check <-> Vendor Invoice) */
export function checkThreeWayMatch(input: ThreeWayMatchInput): FraudFinding[] {
  const findings: FraudFinding[] = [];
  if (
    !isFiniteNonNeg(input.billedHeadcount) ||
    !isFiniteNonNeg(input.beoAuthorizedHeadcount) ||
    !isFiniteNonNeg(input.securityGatePassCount)
  ) {
    findings.push({
      code: 'F02_THREE_WAY_MISMATCH',
      severity: 'BLOCK',
      message: `Invalid/non-finite/negative headcount for booking ${input.bookingId}`,
      evidenceRef: input.bookingId,
    });
    return findings;
  }

  let maxPhysical = input.securityGatePassCount;
  if (input.spotCheckCount === undefined) {
    findings.push({
      code: 'F02_MISSING_SPOT_CHECK',
      severity: 'HOLD_REVIEW',
      message: `Physical spot-check count missing for booking ${input.bookingId} — manual verification required`,
      evidenceRef: input.bookingId,
    });
  } else if (!isFiniteNonNeg(input.spotCheckCount)) {
    findings.push({
      code: 'F02_THREE_WAY_MISMATCH',
      severity: 'BLOCK',
      message: `Invalid spot-check count for booking ${input.bookingId}`,
      evidenceRef: input.bookingId,
    });
    return findings;
  } else {
    maxPhysical = Math.min(input.securityGatePassCount, input.spotCheckCount);
  }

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
  const seenKycByBooking = new Set<string>();
  const seenWorkerIdByBooking = new Set<string>();
  const dailyMinutesByHash = new Map<string, number>();

  for (let i = 0; i < assignments.length; i++) {
    const a = assignments[i];
    const normHash = (a.kycMaskedHash ?? '').trim().toLowerCase();
    const normWorkerId = (a.workerId ?? '').trim().toLowerCase();

    // Validate 64-hex SHA-256 KYC hash
    if (!SHA256_HEX_REGEX.test(normHash)) {
      findings.push({
        code: 'F01_INVALID_KYC_HASH',
        severity: 'BLOCK',
        message: `Invalid/non-SHA-256 kycMaskedHash for worker ${a.workerId}`,
        evidenceRef: a.workerId,
      });
    }

    // F-01: Duplicate KYC hash OR duplicate workerId inside the same booking
    const kycKey = `${a.bookingId}::${normHash}`;
    const widKey = `${a.bookingId}::${normWorkerId}`;
    if (seenKycByBooking.has(kycKey) || seenWorkerIdByBooking.has(widKey)) {
      findings.push({
        code: 'F01_GHOST_DUPLICATE_IDENTITY',
        severity: 'BLOCK',
        message: `Duplicate KYC/worker identity detected on booking ${a.bookingId} (worker ${a.workerId})`,
        evidenceRef: a.workerId,
      });
    } else {
      seenKycByBooking.add(kycKey);
      seenWorkerIdByBooking.add(widKey);
    }

    // Validate timestamps and shift window
    if (
      !Number.isFinite(a.shiftStartMs) ||
      !Number.isFinite(a.shiftEndMs) ||
      a.shiftEndMs <= a.shiftStartMs
    ) {
      findings.push({
        code: 'F05_INVALID_NUMERIC_INPUT',
        severity: 'BLOCK',
        message: `Invalid shift timestamp window for worker ${a.workerId}`,
        evidenceRef: a.workerId,
      });
    }

    // F-01: Cross-booking daily cumulative minutes cap per KYC identity
    if (isFiniteNonNeg(a.billedMinutes) && SHA256_HEX_REGEX.test(normHash) && Number.isFinite(a.shiftStartMs)) {
      const dayKey = `${normHash}::${new Date(a.shiftStartMs).toISOString().slice(0, 10)}`;
      const totalMins = (dailyMinutesByHash.get(dayKey) ?? 0) + a.billedMinutes;
      dailyMinutesByHash.set(dayKey, totalMins);
      if (totalMins > MAX_DAILY_MINUTES_PER_IDENTITY) {
        findings.push({
          code: 'F01_DAILY_SHIFT_FATIGUE_CAP',
          severity: 'HOLD_REVIEW',
          message: `Daily cumulative billed minutes (${totalMins}m) exceed ${MAX_DAILY_MINUTES_PER_IDENTITY}m cap for ${a.workerId}`,
          evidenceRef: a.workerId,
        });
      }
    }

    // F-03: Simultaneous overlapping shift across bookings for same normalized KYC identity
    for (let j = i + 1; j < assignments.length; j++) {
      const b = assignments[j];
      const bNormHash = (b.kycMaskedHash ?? '').trim().toLowerCase();
      if (normHash === bNormHash && a.bookingId !== b.bookingId) {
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

    // F-03: Fail-closed geofence enforcement (missing / NaN / negative -> HOLD_REVIEW)
    if (a.clockInDistanceMeters === undefined || !isFiniteNonNeg(a.clockInDistanceMeters)) {
      findings.push({
        code: 'F03_MISSING_GEOFENCE_DATA',
        severity: 'HOLD_REVIEW',
        message: `Geofence distance missing or invalid for ${a.workerId} — manual clock-in review required`,
        evidenceRef: a.workerId,
      });
    } else if (a.clockInDistanceMeters > MAX_GEOFENCE_METERS) {
      findings.push({
        code: 'F03_OUT_OF_GEOFENCE',
        severity: 'HOLD_REVIEW',
        message: `Clock-in for ${a.workerId} is ${a.clockInDistanceMeters}m from property (limit ${MAX_GEOFENCE_METERS}m)`,
        evidenceRef: a.workerId,
      });
    }

    // F-04: Validate role enums + block rank inflation AND same-rank cross-substitution (CAPTAIN <-> BARTENDER)
    if (!isValidRole(a.verifiedRole) || !isValidRole(a.billedRole)) {
      findings.push({
        code: 'F04_INVALID_ROLE_TIER',
        severity: 'BLOCK',
        message: `Unknown role tier for ${a.workerId} (verified='${String(a.verifiedRole)}', billed='${String(a.billedRole)}')`,
        evidenceRef: a.workerId,
      });
    } else if (ROLE_RANK[a.billedRole] > ROLE_RANK[a.verifiedRole]) {
      findings.push({
        code: 'F04_ROLE_TIER_PADDING',
        severity: 'BLOCK',
        message: `Skill padding blocked: ${a.workerId} verified as ${a.verifiedRole} but billed as ${a.billedRole}`,
        evidenceRef: a.workerId,
      });
    } else if (a.billedRole !== a.verifiedRole && ROLE_RANK[a.billedRole] === ROLE_RANK[a.verifiedRole]) {
      findings.push({
        code: 'F04_ROLE_CROSS_SUBSTITUTION',
        severity: 'BLOCK',
        message: `Cross-specialty substitution blocked: ${a.workerId} verified as ${a.verifiedRole} but billed as ${a.billedRole}`,
        evidenceRef: a.workerId,
      });
    }

    // F-05: Validate minutes + surge numerics (no NaN/negative bypass)
    if (
      !isFiniteNonNeg(a.scheduledMinutes) ||
      !isFiniteNonNeg(a.billedMinutes) ||
      !isFiniteNonNeg(a.actualWorkedMinutes) ||
      typeof a.surgeMultiplierApplied !== 'number' ||
      !Number.isFinite(a.surgeMultiplierApplied) ||
      a.surgeMultiplierApplied < 1
    ) {
      findings.push({
        code: 'F05_INVALID_NUMERIC_INPUT',
        severity: 'BLOCK',
        message: `Invalid/negative/NaN minutes or surge multiplier (<1) for ${a.workerId}`,
        evidenceRef: a.workerId,
      });
    } else {
      const billedOvertime = a.billedMinutes > a.scheduledMinutes;
      if (billedOvertime && (a.actualWorkedMinutes < a.billedMinutes || !a.floorExtensionApproved)) {
        findings.push({
          code: 'F05_UNVERIFIED_OVERTIME',
          severity: 'BLOCK',
          message: `Unverified overtime for ${a.workerId}: billed ${a.billedMinutes}m vs scheduled ${a.scheduledMinutes}m (actual ${a.actualWorkedMinutes}m, approved=${a.floorExtensionApproved})`,
          evidenceRef: a.workerId,
        });
      }
      if (a.surgeMultiplierApplied > 1 && !a.surgeApproved) {
        findings.push({
          code: 'F05_UNAUTHORIZED_SURGE',
          severity: 'BLOCK',
          message: `Unauthorized surge multiplier (${a.surgeMultiplierApplied}x) on ${a.workerId}`,
          evidenceRef: a.workerId,
        });
      }
    }

    // C-01: DPDP Act 2023 explicit consent + hardened raw Aadhaar blocker
    if (!a.dpdpConsentRecorded) {
      findings.push({
        code: 'C01_DPDP_MISSING_CONSENT',
        severity: 'BLOCK',
        message: `DPDP consent record missing for worker ${a.workerId}`,
        evidenceRef: a.workerId,
      });
    }
    if (a.rawNotes && containsRawAadhaar(a.rawNotes)) {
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
    !isFiniteNonNeg(input.totalBookingsReviewed) ||
    !isFiniteNonNeg(input.topAgencyBookingsCount) ||
    !isFiniteNonNeg(input.reviewDurationSeconds)
  ) {
    findings.push({
      code: 'F06_INVALID_REVIEW_DURATION',
      severity: 'HOLD_REVIEW',
      message: `Invalid/negative/NaN collusion metrics for manager ${input.managerId}`,
      evidenceRef: input.managerId,
    });
    return findings;
  }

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
  if (input.reviewDurationSeconds < MIN_HUMAN_REVIEW_SECONDS) {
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

  if (
    !Number.isFinite(input.agencyLicenseValidUntilMs) ||
    !Number.isFinite(input.evaluationTimeMs) ||
    !isFiniteNonNeg(input.offeredDailyWagePaise) ||
    !isFiniteNonNeg(input.stateMinDailyWagePaise) ||
    !isFiniteNonNeg(input.invoiceAgeDays)
  ) {
    findings.push({
      code: 'C01_INVALID_COMPLIANCE_INPUT',
      severity: 'BLOCK',
      message: 'Invalid/NaN/negative numeric compliance input — fail-closed payout block',
    });
    return findings;
  }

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
    passed: !hasBlock && !hasHold,
    noBlock: !hasBlock,
    requiresManualReview: hasBlock || hasHold,
    findings,
  };
}
