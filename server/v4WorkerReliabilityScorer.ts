/**
 * AtithiOps V4 — Zero-Dependency Worker Reliability Scorer & M3 k>=5 Cohort Suppression Engine
 *
 * Guarantees:
 *   - Deterministic integer basis-point (`0..10000`) scoring from on-time check-ins,
 *     shift completions, and no-show penalties (zero floating-point math).
 *   - Strict M3 `k >= 5` distinct-worker cohort privacy suppression so aggregate
 *     reports NEVER re-identify individuals or leak raw `workerId`s / exact counts.
 *   - Complementary differencing leak detector (`detectComplementaryCohortLeak`).
 */

export const M3_COHORT_MIN_K = 5 as const;

export type ReliabilityCohortBand = '0' | 'SUPPRESSED' | '5-9' | '10-19' | '20+';
export type ReliabilityTier = 'ELITE' | 'RELIABLE' | 'WATCH' | 'AT_RISK';

export type ReliabilityScorerErrorCode =
  | 'INVALID_INPUT'
  | 'TENANT_ISOLATION_VIOLATION'
  | 'COMPLEMENTARY_COHORT_LEAK';

export class WorkerReliabilityError extends Error {
  readonly code: ReliabilityScorerErrorCode;

  constructor(code: ReliabilityScorerErrorCode, message: string) {
    super(message);
    this.name = 'WorkerReliabilityError';
    this.code = code;
  }
}

export interface WorkerShiftPerformanceRecord {
  readonly tenantId: string;
  readonly workerId: string;
  readonly shiftId: string;
  readonly onTimeCheckIn: boolean;
  readonly completed: boolean;
  readonly noShow: boolean;
}

export interface ReliabilityWeights {
  /** Weight for on-time check-in rate in basis points (default: 4000). */
  readonly onTimeWeightBps: number;
  /** Weight for completion rate in basis points (default: 6000). */
  readonly completionWeightBps: number;
  /** Penalty multiplier applied to no-show rate in basis points (default: 5000 = 0.5x penalty). */
  readonly noShowPenaltyBps: number;
}

export const DEFAULT_RELIABILITY_WEIGHTS: ReliabilityWeights = Object.freeze({
  onTimeWeightBps: 4000,
  completionWeightBps: 6000,
  noShowPenaltyBps: 5000,
});

export interface ScoreComputationBps {
  readonly shiftCount: number;
  readonly onTimeCount: number;
  readonly completedCount: number;
  readonly noShowCount: number;
  readonly onTimeRateBps: number;
  readonly completionRateBps: number;
  readonly noShowRateBps: number;
  readonly compositeScoreBps: number;
  readonly tier: ReliabilityTier;
}

export interface CohortReliabilityReport {
  readonly tenantId: string;
  readonly cohortBand: ReliabilityCohortBand;
  readonly suppressed: boolean;
  readonly minK: number;
  readonly hasData: boolean;
  readonly suppressionReason: string | null;
  readonly metrics: ScoreComputationBps | null;
  readonly exactWorkerCountRedacted: true;
  readonly rawWorkerIdsRedacted: true;
}

export interface SummarizeCohortOptions {
  readonly expectedTenantId: string;
  readonly minK?: number;
  readonly weights?: ReliabilityWeights;
}

function validateWeights(weights: ReliabilityWeights): void {
  if (
    !Number.isInteger(weights.onTimeWeightBps) ||
    !Number.isInteger(weights.completionWeightBps) ||
    !Number.isInteger(weights.noShowPenaltyBps) ||
    weights.onTimeWeightBps < 0 ||
    weights.completionWeightBps < 0 ||
    weights.noShowPenaltyBps < 0 ||
    weights.onTimeWeightBps + weights.completionWeightBps !== 10_000
  ) {
    throw new WorkerReliabilityError(
      'INVALID_INPUT',
      'onTimeWeightBps and completionWeightBps must be non-negative integers summing to 10000'
    );
  }
}

function classifyTier(scoreBps: number): ReliabilityTier {
  if (scoreBps >= 9000) return 'ELITE';
  if (scoreBps >= 7500) return 'RELIABLE';
  if (scoreBps >= 5000) return 'WATCH';
  return 'AT_RISK';
}

function resolveCohortBand(distinctCount: number, effectiveMinK: number): ReliabilityCohortBand {
  if (distinctCount === 0) return '0';
  if (distinctCount < effectiveMinK) return 'SUPPRESSED';
  if (distinctCount <= 9) return '5-9';
  if (distinctCount <= 19) return '10-19';
  return '20+';
}

/**
 * Pure deterministic integer basis-point (`0..10000`) scorer across normalized shift records.
 */
export function computeReliabilityScoreBps(
  records: readonly WorkerShiftPerformanceRecord[],
  weights: ReliabilityWeights = DEFAULT_RELIABILITY_WEIGHTS
): ScoreComputationBps {
  validateWeights(weights);

  if (records.length === 0) {
    return {
      shiftCount: 0,
      onTimeCount: 0,
      completedCount: 0,
      noShowCount: 0,
      onTimeRateBps: 0,
      completionRateBps: 0,
      noShowRateBps: 0,
      compositeScoreBps: 0,
      tier: 'AT_RISK',
    };
  }

  let onTimeCount = 0;
  let completedCount = 0;
  let noShowCount = 0;

  for (const r of records) {
    if (r.noShow) {
      noShowCount += 1;
      continue;
    }
    if (r.onTimeCheckIn) onTimeCount += 1;
    if (r.completed) completedCount += 1;
  }

  const total = records.length;
  const onTimeRateBps = Math.trunc((onTimeCount * 10_000) / total);
  const completionRateBps = Math.trunc((completedCount * 10_000) / total);
  const noShowRateBps = Math.trunc((noShowCount * 10_000) / total);

  const weightedBase = Math.trunc(
    (onTimeRateBps * weights.onTimeWeightBps +
      completionRateBps * weights.completionWeightBps) /
      10_000
  );
  const penalty = Math.trunc((noShowRateBps * weights.noShowPenaltyBps) / 10_000);
  const compositeScoreBps = Math.max(0, Math.min(10_000, weightedBase - penalty));

  return {
    shiftCount: total,
    onTimeCount,
    completedCount,
    noShowCount,
    onTimeRateBps,
    completionRateBps,
    noShowRateBps,
    compositeScoreBps,
    tier: classifyTier(compositeScoreBps),
  };
}

/**
 * Computes tenant-scoped cohort reliability metrics with strict M3 `k >= 5` distinct-worker
 * suppression. Redacts all raw worker IDs and exact distinct worker counts.
 */
export function summarizeCohortReliability(
  records: readonly WorkerShiftPerformanceRecord[],
  options: SummarizeCohortOptions
): CohortReliabilityReport {
  if (!options || typeof options.expectedTenantId !== 'string' || !options.expectedTenantId.trim()) {
    throw new WorkerReliabilityError('INVALID_INPUT', 'expectedTenantId is required');
  }
  const expectedTenant = options.expectedTenantId.trim().toLowerCase();
  const minK = Math.max(
    M3_COHORT_MIN_K,
    typeof options.minK === 'number' && Number.isFinite(options.minK)
      ? Math.floor(options.minK)
      : M3_COHORT_MIN_K
  );

  const distinctWorkers = new Set<string>();
  const validated: WorkerShiftPerformanceRecord[] = [];

  for (const r of records) {
    if (
      !r ||
      typeof r.tenantId !== 'string' ||
      typeof r.workerId !== 'string' ||
      typeof r.shiftId !== 'string' ||
      !r.workerId.trim() ||
      !r.shiftId.trim()
    ) {
      throw new WorkerReliabilityError(
        'INVALID_INPUT',
        'Every shift performance record requires tenantId, workerId, and shiftId'
      );
    }
    if (r.tenantId.trim().toLowerCase() !== expectedTenant) {
      throw new WorkerReliabilityError(
        'TENANT_ISOLATION_VIOLATION',
        'Cross-tenant worker shift record rejected in cohort scoring'
      );
    }
    if (r.noShow && (r.onTimeCheckIn || r.completed)) {
      throw new WorkerReliabilityError(
        'INVALID_INPUT',
        'No-show shift record cannot simultaneously mark onTimeCheckIn or completed'
      );
    }
    distinctWorkers.add(r.workerId.trim().toLowerCase());
    validated.push(r);
  }

  const band = resolveCohortBand(distinctWorkers.size, minK);

  if (distinctWorkers.size === 0) {
    return {
      tenantId: expectedTenant,
      cohortBand: '0',
      suppressed: true,
      minK,
      hasData: false,
      suppressionReason: 'EMPTY_COHORT',
      metrics: null,
      exactWorkerCountRedacted: true,
      rawWorkerIdsRedacted: true,
    };
  }

  if (distinctWorkers.size < minK) {
    return {
      tenantId: expectedTenant,
      cohortBand: band,
      suppressed: true,
      minK,
      hasData: true,
      suppressionReason: 'M3_DISTINCT_WORKER_K_LT_5',
      metrics: null,
      exactWorkerCountRedacted: true,
      rawWorkerIdsRedacted: true,
    };
  }

  const metrics = computeReliabilityScoreBps(
    validated,
    options.weights ?? DEFAULT_RELIABILITY_WEIGHTS
  );

  return {
    tenantId: expectedTenant,
    cohortBand: band,
    suppressed: false,
    minK,
    hasData: true,
    suppressionReason: null,
    metrics,
    exactWorkerCountRedacted: true,
    rawWorkerIdsRedacted: true,
  };
}

/**
 * Prevents complementary differencing attacks where a total cohort and an almost-identical
 * sub-cohort expose 1..(k-1) remaining individuals by set subtraction.
 */
export function assertNoComplementaryDifferencingLeak(
  fullCohortRecords: readonly WorkerShiftPerformanceRecord[],
  subCohortRecords: readonly WorkerShiftPerformanceRecord[],
  minK = M3_COHORT_MIN_K
): void {
  const effectiveK = Math.max(M3_COHORT_MIN_K, Math.floor(minK));
  const fullSet = new Set(fullCohortRecords.map((r) => r.workerId.trim().toLowerCase()));
  const subSet = new Set(subCohortRecords.map((r) => r.workerId.trim().toLowerCase()));

  let diffCount = 0;
  for (const w of fullSet) {
    if (!subSet.has(w)) diffCount += 1;
  }

  if (diffCount > 0 && diffCount < effectiveK) {
    throw new WorkerReliabilityError(
      'COMPLEMENTARY_COHORT_LEAK',
      `Complementary differencing risk: subset exposes ${diffCount} excluded workers (< minK=${effectiveK})`
    );
  }
}
