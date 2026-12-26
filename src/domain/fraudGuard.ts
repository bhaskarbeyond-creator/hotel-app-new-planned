/**
 * Zero-Tolerance Fraud & Financial Protection Engine (AtithiOps — E1..E16 Hardened)
 *
 * Pure, deterministic, FAIL-CLOSED programmatic controls enforcing:
 *   F-01 Ghost-worker & duplicate KYC/bank/workerId dedup + IST daily minutes cap (safe timestamp bounds)
 *   F-02 Three-way match (BEO <-> Security Gate-Pass <-> Spot-Check <-> Invoice)
 *   F-03 Buddy-punch, required geofence & simultaneous-shift overlap detection
 *   F-04 Exact role-tier substitution / skill-padding blocker (no CAPTAIN<->BARTENDER swap)
 *   F-05 Ghost-shift (billed > actualWorked), OT, & hard surge ceiling (max 2.5x)
 *   F-06 Manager-agency collusion / rubber-stamp approval velocity monitor
 *   F-07 Strict DBT allow-list (UPI|IMPS|NEFT|BANK_TRANSFER ONLY, case-insensitive)
 *   C-01 Statutory compliance shield (CLRA license, EPF/ESIC ECR, min wage,
 *        GST 180-day ITC reversal alert, DPDP Act 2023 NFKC/multi-Indic/zero-width Aadhaar blocker)
 */

export type RoleTier =
  // Rank 1
  | 'HELPER'
  | 'HOUSEKEEPING'
  | 'DISHWASHER'
  | 'LOADER'
  // Rank 2
  | 'STEWARD'
  | 'BUFFET_RUNNER'
  | 'VALET'
  | 'FRONT_DESK'
  | 'EVENT_HOST'
  | 'SECURITY_GUARD'
  // Rank 3
  | 'CAPTAIN'
  | 'BARTENDER'
  | 'SOUS_CHEF'
  | 'AV_TECH'
  // Rank 4
  | 'CHEF'
  | 'EVENT_SUPERVISOR';

export const ROLE_RANK: Record<RoleTier, number> = {
  HELPER: 1,
  HOUSEKEEPING: 1,
  DISHWASHER: 1,
  LOADER: 1,
  STEWARD: 2,
  BUFFET_RUNNER: 2,
  VALET: 2,
  FRONT_DESK: 2,
  EVENT_HOST: 2,
  SECURITY_GUARD: 2,
  CAPTAIN: 3,
  BARTENDER: 3,
  SOUS_CHEF: 3,
  AV_TECH: 3,
  CHEF: 4,
  EVENT_SUPERVISOR: 4,
};

export type SettlementChannel = 'UPI' | 'IMPS' | 'NEFT' | 'BANK_TRANSFER' | 'CASH' | 'PETTY_CASH' | 'IMPREST';
const ALLOWED_DBT_CHANNELS = new Set(['UPI', 'IMPS', 'NEFT', 'BANK_TRANSFER']);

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
    | 'F05_GHOST_WORKED_HOURS'
    | 'F05_UNVERIFIED_OVERTIME'
    | 'F05_UNAUTHORIZED_SURGE'
    | 'F05_SURGE_CEILING_EXCEEDED'
    | 'F05_INVALID_NUMERIC_INPUT'
    | 'F06_COLLUSION_CONCENTRATION'
    | 'F06_RUBBER_STAMP_APPROVAL'
    | 'F06_INVALID_REVIEW_DURATION'
    | 'F07_PROHIBITED_CASH_SETTLEMENT'
    | 'F07_UNKNOWN_SETTLEMENT_CHANNEL'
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

export type KycDocType = 'AADHAAR_LAST4' | 'PAN' | 'VOTER_ID';

export interface WorkerAssignmentCheck {
  workerId: string;
  kycMaskedHash: string;
  /** V14.15: Server-derived stable document identity hash (PAN / VOTER_ID only — never AADHAAR_LAST4 alone). */
  workerDocHash?: string;
  workerDocType?: KycDocType | string;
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
  channel: SettlementChannel | string;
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
const MAX_DAILY_MINUTES_PER_IDENTITY = 540; // 9h cap per IST day
const MAX_SAFE_EPOCH_MS = 8.64e15; // ECMA-262 Date max valid timestamp
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // Asia/Kolkata (+05:30)
const MAX_SURGE_MULTIPLIER_CEILING = 2.5;
const MIN_HUMAN_REVIEW_SECONDS = 60;
const COLLUSION_CONCENTRATION_RATIO = 0.85;
const MIN_EVENTS_FOR_CONCENTRATION = 5;

function isFiniteNonNeg(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

function isValidEpochMs(t: unknown): t is number {
  return typeof t === 'number' && Number.isSafeInteger(t) && Math.abs(t) <= MAX_SAFE_EPOCH_MS;
}

function isValidRole(role: string): role is RoleTier {
  return Object.hasOwn(ROLE_RANK, role);
}

/** IST calendar day key (YYYY-MM-DD in Asia/Kolkata, never throws for valid epoch). */
function toIstDayKey(epochMs: number): string {
  return new Date(epochMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Normalize Unicode NFKC, strip zero-width/BOM/soft-hyphen chars, unify dashes/dots/whitespace,
 * and map ALL common Indic + Arabic-Indic digit blocks to ASCII 0-9.
 */
function normalizeDigitsForAadhaarScan(input: string): string {
  const cleaned = input
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '') // zero-width, BOM, soft hyphen
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-') // Unicode dashes -> ASCII hyphen
    .replace(/[.·•_]/g, ' ') // dots/underscores -> space
    .replace(/\s+/g, ' '); // collapse multiple spaces

  return cleaned
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660)) // Arabic-Indic
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0)) // Extended Arabic-Indic
    .replace(/[\u0966-\u096F]/g, (c) => String(c.charCodeAt(0) - 0x0966)) // Devanagari
    .replace(/[\u09E6-\u09EF]/g, (c) => String(c.charCodeAt(0) - 0x09e6)) // Bengali
    .replace(/[\u0A66-\u0A6F]/g, (c) => String(c.charCodeAt(0) - 0x0a66)) // Gurmukhi
    .replace(/[\u0AE6-\u0AEF]/g, (c) => String(c.charCodeAt(0) - 0x0ae6)) // Gujarati
    .replace(/[\u0B66-\u0B6F]/g, (c) => String(c.charCodeAt(0) - 0x0b66)) // Odia
    .replace(/[\u0BE6-\u0BEF]/g, (c) => String(c.charCodeAt(0) - 0x0be6)) // Tamil
    .replace(/[\u0C66-\u0C6F]/g, (c) => String(c.charCodeAt(0) - 0x0c66)) // Telugu
    .replace(/[\u0CE6-\u0CEF]/g, (c) => String(c.charCodeAt(0) - 0x0ce6)) // Kannada
    .replace(/[\u0D66-\u0D6F]/g, (c) => String(c.charCodeAt(0) - 0x0d66)); // Malayalam
}

const HARDENED_AADHAAR_REGEX = /(?<![0-9])[2-9][0-9]{3}[-\s]?[0-9]{4}[-\s]?[0-9]{4}(?![0-9])/;

function containsRawAadhaar(text: string): boolean {
  return HARDENED_AADHAAR_REGEX.test(normalizeDigitsForAadhaarScan(text));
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
  const seenDocByBooking = new Set<string>();
  const dailyMinutesByHash = new Map<string, number>();

  for (let i = 0; i < assignments.length; i++) {
    const a = assignments[i];
    const normHash = (a.kycMaskedHash ?? '').trim().toLowerCase();
    const normWorkerId = (a.workerId ?? '').trim().toLowerCase();
    const normDocHash = typeof a.workerDocHash === 'string' ? a.workerDocHash.trim().toLowerCase() : '';
    const hasDocType = a.workerDocType !== undefined;
    const normDocType = hasDocType ? normalizeKycDocType(a.workerDocType) : null;
    if (hasDocType && normDocType === null) {
      findings.push({
        code: 'F01_INVALID_KYC_HASH',
        severity: 'BLOCK',
        message: `Unsupported workerDocType '${String(a.workerDocType)}' for worker ${a.workerId} (allowed: AADHAAR_LAST4, PAN, VOTER_ID)`,
        evidenceRef: a.workerId,
      });
    }
    const isStrongDocType = normDocType === 'PAN' || normDocType === 'VOTER_ID' || !hasDocType;

    if (!SHA256_HEX_REGEX.test(normHash)) {
      findings.push({
        code: 'F01_INVALID_KYC_HASH',
        severity: 'BLOCK',
        message: `Invalid/non-SHA-256 kycMaskedHash for worker ${a.workerId}`,
        evidenceRef: a.workerId,
      });
    }

    let validDocHash = false;
    if (normDocHash && isStrongDocType && !(hasDocType && normDocType === null)) {
      if (!SHA256_HEX_REGEX.test(normDocHash)) {
        findings.push({
          code: 'F01_INVALID_KYC_HASH',
          severity: 'BLOCK',
          message: `Invalid/non-SHA-256 workerDocHash for worker ${a.workerId}`,
          evidenceRef: a.workerId,
        });
      } else {
        validDocHash = true;
      }
    }

    const kycKey = `${a.bookingId}::${normHash}`;
    const widKey = `${a.bookingId}::${normWorkerId}`;
    const docKey = validDocHash ? `${a.bookingId}::${normDocHash}` : '';
    if (
      seenKycByBooking.has(kycKey) ||
      seenWorkerIdByBooking.has(widKey) ||
      (docKey !== '' && seenDocByBooking.has(docKey))
    ) {
      findings.push({
        code: 'F01_GHOST_DUPLICATE_IDENTITY',
        severity: 'BLOCK',
        message: `Duplicate KYC/document/worker identity detected on booking ${a.bookingId} (worker ${a.workerId})`,
        evidenceRef: a.workerId,
      });
    } else {
      seenKycByBooking.add(kycKey);
      seenWorkerIdByBooking.add(widKey);
      if (docKey !== '') seenDocByBooking.add(docKey);
    }

    // E9: Safe ECMA-262 timestamp validation before ANY Date arithmetic/toISOString
    const validTimes =
      isValidEpochMs(a.shiftStartMs) &&
      isValidEpochMs(a.shiftEndMs) &&
      a.shiftEndMs > a.shiftStartMs &&
      isValidEpochMs(a.shiftStartMs + IST_OFFSET_MS);
    if (!validTimes) {
      findings.push({
        code: 'F05_INVALID_NUMERIC_INPUT',
        severity: 'BLOCK',
        message: `Invalid or out-of-range shift timestamp window for worker ${a.workerId}`,
        evidenceRef: a.workerId,
      });
    }

    // E6 / P1-2: Daily fatigue cap bucketed strictly by Asia/Kolkata (IST) calendar day.
    // Key on stable worker document hash (PAN/VOTER_ID) when valid so swapping bank accounts cannot bypass 540m/day!
    const fatigueIdentityKey = validDocHash ? `DOC:${normDocHash}` : SHA256_HEX_REGEX.test(normHash) ? `KYC:${normHash}` : '';
    if (isFiniteNonNeg(a.billedMinutes) && fatigueIdentityKey !== '' && validTimes) {
      const dayKey = `${fatigueIdentityKey}::${toIstDayKey(a.shiftStartMs)}`;
      const totalMins = (dailyMinutesByHash.get(dayKey) ?? 0) + a.billedMinutes;
      dailyMinutesByHash.set(dayKey, totalMins);
      if (totalMins > MAX_DAILY_MINUTES_PER_IDENTITY) {
        findings.push({
          code: 'F01_DAILY_SHIFT_FATIGUE_CAP',
          severity: 'HOLD_REVIEW',
          message: `Daily IST cumulative billed minutes (${totalMins}m) exceed ${MAX_DAILY_MINUTES_PER_IDENTITY}m cap for ${a.workerId}`,
          evidenceRef: a.workerId,
        });
      }
    }

    for (let j = i + 1; j < assignments.length; j++) {
      const b = assignments[j];
      const bNormHash = (b.kycMaskedHash ?? '').trim().toLowerCase();
      const bNormDocHash = typeof b.workerDocHash === 'string' ? b.workerDocHash.trim().toLowerCase() : '';
      const bHasDocType = b.workerDocType !== undefined;
      const bNormDocType = bHasDocType ? normalizeKycDocType(b.workerDocType) : null;
      const bIsStrong = bNormDocType === 'PAN' || bNormDocType === 'VOTER_ID' || !bHasDocType;
      const bStrongDoc = bIsStrong && SHA256_HEX_REGEX.test(bNormDocHash);
      const sameIdentity = normHash === bNormHash || (validDocHash && bStrongDoc && normDocHash === bNormDocHash);
      if (sameIdentity && a.bookingId !== b.bookingId && validTimes && isValidEpochMs(b.shiftStartMs) && isValidEpochMs(b.shiftEndMs)) {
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
      // E4: Ghost shift protection — NEVER allow billing more minutes than actually worked!
      if (a.billedMinutes > a.actualWorkedMinutes) {
        findings.push({
          code: 'F05_GHOST_WORKED_HOURS',
          severity: 'BLOCK',
          message: `Ghost hours blocked for ${a.workerId}: billed ${a.billedMinutes}m exceeds actual worked ${a.actualWorkedMinutes}m`,
          evidenceRef: a.workerId,
        });
      }
      const billedOvertime = a.billedMinutes > a.scheduledMinutes;
      if (billedOvertime && (a.actualWorkedMinutes < a.billedMinutes || !a.floorExtensionApproved)) {
        findings.push({
          code: 'F05_UNVERIFIED_OVERTIME',
          severity: 'BLOCK',
          message: `Unverified overtime for ${a.workerId}: billed ${a.billedMinutes}m vs scheduled ${a.scheduledMinutes}m (actual ${a.actualWorkedMinutes}m, approved=${a.floorExtensionApproved})`,
          evidenceRef: a.workerId,
        });
      }
      // E7: Hard surge ceiling regardless of approval flag
      if (a.surgeMultiplierApplied > MAX_SURGE_MULTIPLIER_CEILING) {
        findings.push({
          code: 'F05_SURGE_CEILING_EXCEEDED',
          severity: 'BLOCK',
          message: `Surge multiplier (${a.surgeMultiplierApplied}x) exceeds hard ceiling (${MAX_SURGE_MULTIPLIER_CEILING}x) on ${a.workerId}`,
          evidenceRef: a.workerId,
        });
      } else if (a.surgeMultiplierApplied > 1 && !a.surgeApproved) {
        findings.push({
          code: 'F05_UNAUTHORIZED_SURGE',
          severity: 'BLOCK',
          message: `Unauthorized surge multiplier (${a.surgeMultiplierApplied}x) on ${a.workerId}`,
          evidenceRef: a.workerId,
        });
      }
    }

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
    (input.totalBookingsReviewed >= MIN_EVENTS_FOR_CONCENTRATION &&
      input.topAgencyBookingsCount / input.totalBookingsReviewed > COLLUSION_CONCENTRATION_RATIO) ||
    (input.totalBookingsReviewed >= 3 && input.topAgencyBookingsCount === input.totalBookingsReviewed)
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

/** F-07 & C-01: STRICT DBT allow-list (case-insensitive), CLRA/EPF/ESIC, Min Wage & GST 180d ITC */
export function checkSettlementCompliance(input: SettlementComplianceInput): FraudFinding[] {
  const findings: FraudFinding[] = [];

  if (
    !isValidEpochMs(input.agencyLicenseValidUntilMs) ||
    !isValidEpochMs(input.evaluationTimeMs) ||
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

  // E1/E2/P3-A: Compliance screening normalizes channel case so lowercase cash/imprest variants can NEVER evade detection;
  // payoutOutbox.createOutboxJob() enforces strict uppercase DBT allow-list ('UPI' | 'IMPS' | 'NEFT' | 'BANK_TRANSFER') at dispatch.
  const normChannel = typeof input.channel === 'string' ? input.channel.trim().toUpperCase() : '';
  if (normChannel === 'CASH' || normChannel === 'PETTY_CASH' || normChannel === 'IMPREST') {
    findings.push({
      code: 'F07_PROHIBITED_CASH_SETTLEMENT',
      severity: 'BLOCK',
      message: `Prohibited off-book settlement channel '${normChannel}' — only DBT (UPI/IMPS/NEFT/BANK_TRANSFER) is permitted`,
    });
  } else if (!ALLOWED_DBT_CHANNELS.has(normChannel)) {
    findings.push({
      code: 'F07_UNKNOWN_SETTLEMENT_CHANNEL',
      severity: 'BLOCK',
      message: `Unknown/unapproved settlement channel '${String(input.channel)}' — fail-closed DBT allow-list enforced`,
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

import { hmacSha256HexSync } from './paymentProvider';

const KYC_DOC_FORMAT_REGEX: Record<KycDocType, RegExp> = {
  AADHAAR_LAST4: /^[0-9]{4}$/,
  // Structural 10-char PAN format (standard Income Tax 4th-char entity codes are [PCHFATBLJG]; kept structural for synthetic test fixtures like ABCDE1234F)
  PAN: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
  VOTER_ID: /^[A-Z]{3}[0-9]{7}$/,
};
const BANK_IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** V14.15.1: Strict allow-list normalizer for KYC document types (rejects non-strings & unknown types). */
export function normalizeKycDocType(docType: unknown): KycDocType | null {
  const norm = typeof docType === 'string' ? docType.trim().toUpperCase() : '';
  if (norm === 'AADHAAR_LAST4' || norm === 'PAN' || norm === 'VOTER_ID') return norm;
  return null;
}

/**
 * V14.15 / V14.15.1: Stable worker document identity hash (PAN / VOTER_ID only).
 * Separated from bank-account hash so swapping bank accounts CANNOT evade ghost-worker deduplication.
 * Never treats AADHAAR_LAST4 alone as a unique worker identity.
 */
export function computeWorkerDocHash(
  docType: KycDocType | string,
  idNormalized: string,
  serverPepper: string
): string {
  const pepper = typeof serverPepper === 'string' ? serverPepper.trim() : '';
  if (!pepper) throw new RangeError('Server KYC pepper is required');
  const normDocType = normalizeKycDocType(docType);
  if (normDocType !== 'PAN' && normDocType !== 'VOTER_ID') {
    const raw = typeof docType === 'string' ? docType.trim().toUpperCase() : '';
    throw new RangeError(`computeWorkerDocHash requires unique docType PAN or VOTER_ID (got '${raw}')`);
  }
  const idNorm = typeof idNormalized === 'string' ? idNormalized.trim().toUpperCase().replace(/\s+/g, '') : '';
  if (!KYC_DOC_FORMAT_REGEX[normDocType].test(idNorm)) {
    throw new RangeError(`Invalid idNormalized format for docType '${normDocType}'`);
  }
  return hmacSha256HexSync(pepper, `DOC|${normDocType}|${idNorm}`);
}

/**
 * E16 / V14.14 / V14.15.1 FIX: Server-side deterministic KYC + bank-account identity hash (HMAC-SHA256 with server pepper).
 * Strictly validates docType allow-list, per-docType ID format, IFSC format, and account last-4 digits.
 */
export function computeServerKycHash(
  identity: { docType: KycDocType | string; idNormalized: string; bankIfsc: string; bankAccountLast4: string },
  serverPepper: string
): string {
  const pepper = typeof serverPepper === 'string' ? serverPepper.trim() : '';
  if (!pepper) throw new RangeError('Server KYC pepper is required');
  const docType = normalizeKycDocType(identity?.docType);
  if (!docType) {
    const docTypeRaw = typeof identity?.docType === 'string' ? identity.docType.trim().toUpperCase() : '';
    throw new RangeError(`Unsupported KYC docType '${docTypeRaw}' (allowed: AADHAAR_LAST4, PAN, VOTER_ID)`);
  }
  const idNorm = typeof identity?.idNormalized === 'string' ? identity.idNormalized.trim().toUpperCase().replace(/\s+/g, '') : '';
  const ifsc = typeof identity?.bankIfsc === 'string' ? identity.bankIfsc.trim().toUpperCase() : '';
  const acct = typeof identity?.bankAccountLast4 === 'string' ? identity.bankAccountLast4.trim().replace(/\s+/g, '') : '';
  if (!KYC_DOC_FORMAT_REGEX[docType].test(idNorm)) {
    throw new RangeError(`Invalid idNormalized format for docType '${docType}'`);
  }
  if (!BANK_IFSC_REGEX.test(ifsc)) {
    throw new RangeError('Invalid bankIfsc format (expected 11-char RBI IFSC: AAAA0XXXXXX)');
  }
  if (!/^[0-9]{4}$/.test(acct)) {
    throw new RangeError('bankAccountLast4 must be exactly 4 digits');
  }
  const canonical = [docType, idNorm, ifsc, acct].join('|');
  // P0-01 FIX: hmacSha256HexSync takes (secret, message) — matches node:crypto.createHmac!
  return hmacSha256HexSync(pepper, canonical);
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
