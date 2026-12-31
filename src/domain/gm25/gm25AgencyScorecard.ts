/**
 * AtithiOps V4 — GM25 Privacy-Preserving Agency SLA Scorecard (Competitor SWOT #7)
 *
 * Pure, deterministic TypeScript module enforcing:
 *   - M3 aggregation k >= 5 threshold (`GM25_MIN_COHORT_K = 5`): suppresses all
 *     rate/SLA outputs and returns `INSUFFICIENT_COHORT` whenever cohort size < 5.
 *   - Zero raw worker PII in inputs or outputs (never echoes worker IDs/phones/PAN/Aadhaar/GPS).
 *   - Pure BigInt / basis-point (`0..10000` bps) rate arithmetic with zero float math.
 *   - Immutable ₹0 worker fee invariant (`workerFeePaise === 0n`).
 */

export const GM25_MIN_COHORT_K = 5;
export const GM25_DEFAULT_STANDBY_SLA_MINUTES = 30;
export const SCORECARD_WORKER_FEE_PAISE = 0n as const;

export type AgencyScorecardTier = 'GOLD' | 'SILVER' | 'BRONZE' | 'WATCHLIST';

export type AgencyScorecardErrorCode =
  | 'INSUFFICIENT_COHORT'
  | 'RAW_PII_FORBIDDEN'
  | 'WORKER_FEE_FORBIDDEN'
  | 'INVALID_OBSERVATION'
  | 'INVALID_INPUT';

export interface AgencyShiftObservation {
  /** Opaque non-PII cohort key (never phone, email, Aadhaar, UAN, PAN, or GPS). */
  readonly workerCohortKey: string;
  readonly outcome: 'SHOWED_UP' | 'NO_SHOW';
  readonly standbyDispatched?: boolean;
  readonly standbyDispatchMinutes?: number;
  readonly slaCompliant: boolean;
}

export interface AgencyScorecardInput {
  readonly tenantId: string;
  readonly agencyId: string;
  readonly cohortPeriod: string;
  readonly standbySlaMinutes?: number;
  readonly workerFeePaise: bigint;
  readonly observations: readonly AgencyShiftObservation[];
}

export interface AgencyScorecardMetrics {
  readonly tenantId: string;
  readonly agencyId: string;
  readonly cohortPeriod: string;
  readonly minimumCohortK: typeof GM25_MIN_COHORT_K;
  readonly cohortSize: number;
  readonly totalShifts: number;
  readonly suppressed: false;
  readonly attendanceRateBps: number;
  readonly noShowRateBps: number;
  readonly standbySpeedComplianceBps: number;
  readonly standbyAvgDispatchMinutesRounded: number;
  readonly slaCompletionBps: number;
  readonly overallScoreBps: number;
  readonly attendanceRatePct: string;
  readonly noShowRatePct: string;
  readonly standbySpeedCompliancePct: string;
  readonly overallScorePct: string;
  readonly tier: AgencyScorecardTier;
  readonly workerFeePaise: 0n;
}

export type AgencyScorecardResult =
  | { readonly ok: true; readonly value: Readonly<AgencyScorecardMetrics> }
  | {
      readonly ok: false;
      readonly code: AgencyScorecardErrorCode;
      readonly suppressed: boolean;
      readonly cohortSize: number;
      readonly minimumCohortK: typeof GM25_MIN_COHORT_K;
      readonly message: string;
    };

// Detect raw PII (mobile, Aadhaar/12-digit, PAN, email, lat/lng GPS) in opaque cohort keys
const RAW_MOBILE_REGEX = /(?:\+91[-\s]?)?[6-9]\d{9}\b/;
const RAW_12_DIGIT_REGEX = /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b|\b\d{12}\b/;
const RAW_PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const RAW_GPS_REGEX = /[-+]?(?:[1-8]?\d(?:\.\d{3,})|90(?:\.0+)?)\s*,\s*[-+]?(?:1[0-7]\d|[1-9]?\d)(?:\.\d{3,})/;

function containsRawPii(value: string): boolean {
  return (
    RAW_MOBILE_REGEX.test(value) ||
    RAW_12_DIGIT_REGEX.test(value) ||
    RAW_PAN_REGEX.test(value) ||
    RAW_EMAIL_REGEX.test(value) ||
    RAW_GPS_REGEX.test(value)
  );
}

/**
 * Pure BigInt formatter converting integer basis points (`0..10000`) to `XX.XX%`.
 * Zero IEEE-754 floating-point division.
 */
export function bpsToPercentDisplay(bps: number): string {
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10_000) {
    throw new RangeError('bps must be an integer between 0 and 10000');
  }
  const big = BigInt(bps);
  const whole = big / 100n;
  const frac = (big % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${frac}%`;
}

function divideToBpsBigInt(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) return 0;
  const bps = (numerator * 10_000n + denominator / 2n) / denominator;
  return Number(bps > 10_000n ? 10_000n : bps < 0n ? 0n : bps);
}

function classifyAgencyTier(overallScoreBps: number): AgencyScorecardTier {
  if (overallScoreBps >= 9_000) return 'GOLD';
  if (overallScoreBps >= 7_500) return 'SILVER';
  if (overallScoreBps >= 6_000) return 'BRONZE';
  return 'WATCHLIST';
}

/**
 * Evaluates a privacy-preserving agency scorecard using strict BigInt bps arithmetic
 * and enforcing the M3 `k >= 5` distinct-worker cohort anonymity threshold.
 */
export function evaluateAgencyScorecard(input: AgencyScorecardInput): AgencyScorecardResult {
  if (!input || typeof input !== 'object') {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      suppressed: false,
      cohortSize: 0,
      minimumCohortK: GM25_MIN_COHORT_K,
      message: 'Scorecard input is required',
    };
  }

  const tenantId = typeof input.tenantId === 'string' ? input.tenantId.trim() : '';
  const agencyId = typeof input.agencyId === 'string' ? input.agencyId.trim() : '';
  const cohortPeriod = typeof input.cohortPeriod === 'string' ? input.cohortPeriod.trim() : '';

  if (!tenantId || !agencyId || !cohortPeriod) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      suppressed: false,
      cohortSize: 0,
      minimumCohortK: GM25_MIN_COHORT_K,
      message: 'tenantId, agencyId, and cohortPeriod are required',
    };
  }

  if (containsRawPii(tenantId) || containsRawPii(agencyId) || containsRawPii(cohortPeriod)) {
    return {
      ok: false,
      code: 'RAW_PII_FORBIDDEN',
      suppressed: false,
      cohortSize: 0,
      minimumCohortK: GM25_MIN_COHORT_K,
      message: 'Scorecard metadata must not contain raw worker PII or GPS coordinates',
    };
  }

  if (typeof input.workerFeePaise !== 'bigint' || input.workerFeePaise !== SCORECARD_WORKER_FEE_PAISE) {
    return {
      ok: false,
      code: 'WORKER_FEE_FORBIDDEN',
      suppressed: false,
      cohortSize: 0,
      minimumCohortK: GM25_MIN_COHORT_K,
      message: 'Zero-fee worker invariant violated: workerFeePaise must strictly equal 0n',
    };
  }

  const standbySlaMinutes = input.standbySlaMinutes ?? GM25_DEFAULT_STANDBY_SLA_MINUTES;
  if (!Number.isSafeInteger(standbySlaMinutes) || standbySlaMinutes <= 0 || standbySlaMinutes > 240) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      suppressed: false,
      cohortSize: 0,
      minimumCohortK: GM25_MIN_COHORT_K,
      message: 'standbySlaMinutes must be an integer between 1 and 240',
    };
  }

  if (!Array.isArray(input.observations)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      suppressed: false,
      cohortSize: 0,
      minimumCohortK: GM25_MIN_COHORT_K,
      message: 'observations array is required',
    };
  }

  const distinctWorkers = new Set<string>();
  let noShowCount = 0n;
  let standbyDispatchedCount = 0n;
  let standbyOnTimeCount = 0n;
  let standbyTotalMinutes = 0n;
  let slaCompliantCount = 0n;

  for (const obs of input.observations) {
    const cohortKey = typeof obs?.workerCohortKey === 'string' ? obs.workerCohortKey.trim() : '';
    if (!cohortKey) {
      return {
        ok: false,
        code: 'INVALID_OBSERVATION',
        suppressed: false,
        cohortSize: distinctWorkers.size,
        minimumCohortK: GM25_MIN_COHORT_K,
        message: 'Each observation requires a non-empty workerCohortKey',
      };
    }
    if (containsRawPii(cohortKey)) {
      return {
        ok: false,
        code: 'RAW_PII_FORBIDDEN',
        suppressed: false,
        cohortSize: distinctWorkers.size,
        minimumCohortK: GM25_MIN_COHORT_K,
        message: 'Raw worker PII / GPS forbidden in workerCohortKey; use opaque pseudonymous key',
      };
    }
    if (obs.outcome !== 'SHOWED_UP' && obs.outcome !== 'NO_SHOW') {
      return {
        ok: false,
        code: 'INVALID_OBSERVATION',
        suppressed: false,
        cohortSize: distinctWorkers.size,
        minimumCohortK: GM25_MIN_COHORT_K,
        message: 'Observation outcome must be SHOWED_UP or NO_SHOW',
      };
    }
    if (typeof obs.slaCompliant !== 'boolean') {
      return {
        ok: false,
        code: 'INVALID_OBSERVATION',
        suppressed: false,
        cohortSize: distinctWorkers.size,
        minimumCohortK: GM25_MIN_COHORT_K,
        message: 'Observation slaCompliant boolean is required',
      };
    }

    distinctWorkers.add(cohortKey);

    if (obs.outcome === 'NO_SHOW') {
      noShowCount += 1n;
      if (obs.standbyDispatched === true) {
        if (
          typeof obs.standbyDispatchMinutes !== 'number' ||
          !Number.isSafeInteger(obs.standbyDispatchMinutes) ||
          obs.standbyDispatchMinutes < 0
        ) {
          return {
            ok: false,
            code: 'INVALID_OBSERVATION',
            suppressed: false,
            cohortSize: distinctWorkers.size,
            minimumCohortK: GM25_MIN_COHORT_K,
            message: 'standbyDispatchMinutes must be a non-negative integer when standbyDispatched is true',
          };
        }
        standbyDispatchedCount += 1n;
        standbyTotalMinutes += BigInt(obs.standbyDispatchMinutes);
        if (obs.standbyDispatchMinutes <= standbySlaMinutes) {
          standbyOnTimeCount += 1n;
        }
      }
    }

    if (obs.slaCompliant) {
      slaCompliantCount += 1n;
    }
  }

  const cohortSize = distinctWorkers.size;
  // M3 k >= 5 privacy threshold: strictly suppress any rate/breakdown below 5 distinct workers
  if (cohortSize < GM25_MIN_COHORT_K || input.observations.length < GM25_MIN_COHORT_K) {
    return {
      ok: false,
      code: 'INSUFFICIENT_COHORT',
      suppressed: true,
      cohortSize,
      minimumCohortK: GM25_MIN_COHORT_K,
      message: `Agency scorecard suppressed under M3 k>=${GM25_MIN_COHORT_K} cohort rule (cohortSize=${cohortSize})`,
    };
  }

  const totalShiftsBig = BigInt(input.observations.length);
  const noShowRateBps = divideToBpsBigInt(noShowCount, totalShiftsBig);
  const attendanceRateBps = 10_000 - noShowRateBps;

  let standbySpeedComplianceBps: number;
  if (noShowCount === 0n) {
    standbySpeedComplianceBps = 10_000;
  } else {
    const standbyDenom = noShowCount > standbyDispatchedCount ? noShowCount : standbyDispatchedCount;
    standbySpeedComplianceBps = divideToBpsBigInt(standbyOnTimeCount, standbyDenom);
  }

  const standbyAvgDispatchMinutesRounded =
    standbyDispatchedCount > 0n
      ? Number((standbyTotalMinutes + standbyDispatchedCount / 2n) / standbyDispatchedCount)
      : 0;

  const slaCompletionBps = divideToBpsBigInt(slaCompliantCount, totalShiftsBig);

  // Weighted composite strictly in BigInt: 45% attendance + 35% standby speed + 20% SLA completion
  const overallScoreBps = Number(
    (BigInt(attendanceRateBps) * 45n +
      BigInt(standbySpeedComplianceBps) * 35n +
      BigInt(slaCompletionBps) * 20n +
      50n) /
      100n
  );

  return {
    ok: true,
    value: Object.freeze({
      tenantId,
      agencyId,
      cohortPeriod,
      minimumCohortK: GM25_MIN_COHORT_K,
      cohortSize,
      totalShifts: input.observations.length,
      suppressed: false,
      attendanceRateBps,
      noShowRateBps,
      standbySpeedComplianceBps,
      standbyAvgDispatchMinutesRounded,
      slaCompletionBps,
      overallScoreBps,
      attendanceRatePct: bpsToPercentDisplay(attendanceRateBps),
      noShowRatePct: bpsToPercentDisplay(noShowRateBps),
      standbySpeedCompliancePct: bpsToPercentDisplay(standbySpeedComplianceBps),
      overallScorePct: bpsToPercentDisplay(overallScoreBps),
      tier: classifyAgencyTier(overallScoreBps),
      workerFeePaise: SCORECARD_WORKER_FEE_PAISE,
    }),
  };
}
