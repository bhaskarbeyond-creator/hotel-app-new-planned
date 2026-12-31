/**
 * AtithiOps Pack W34 — Performance Latency Percentile, Sub-100ms Render SLO & Bundle-Budget Guard
 *
 * Pure deterministic evaluators and assertions:
 *   1. `computePercentiles(samplesMs)` — exact nearest-rank `p50`, `p95`, `p99` plus `min`/`max`/`mean`,
 *      explicitly rejecting empty arrays, `NaN`/`Infinity`, non-numeric values, and negative latencies.
 *   2. `assertLatencySlo(metrics, budget?)` — enforces strict sub-100ms default UI render budget
 *      (`p50 <= 50ms`, `p95 <= 90ms`, `p99 < 100ms`) or caller-provided budget overrides.
 *   3. `assertBundleBudget(metrics, budget?)` — enforces exact gzipped AtithiOps bundle ceilings:
 *      `entryJsGzBytes <= 25_500`, `initialCssGzBytes <= 9_724`, `largestLazyChunkGzBytes <= 124_732`.
 */

export class PerformanceSloInputError extends RangeError {
  readonly code = 'INVALID_PERFORMANCE_INPUT';

  constructor(message: string) {
    super(message);
    this.name = 'PerformanceSloInputError';
  }
}

export interface SloViolationDetail {
  readonly metric: string;
  readonly actual: number;
  readonly ceiling: number;
  readonly message: string;
}

export class PerformanceBudgetViolationError extends Error {
  readonly code = 'PERFORMANCE_BUDGET_VIOLATION';
  readonly violations: ReadonlyArray<SloViolationDetail>;

  constructor(message: string, violations: ReadonlyArray<SloViolationDetail>) {
    super(message);
    this.name = 'PerformanceBudgetViolationError';
    this.violations = violations;
  }
}

export interface PercentileStats {
  readonly count: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
  readonly mean: number;
}

export interface LatencyMetrics {
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
}

export interface LatencySloBudget {
  readonly p50?: number;
  readonly p95?: number;
  readonly p99?: number;
  readonly exclusiveP99?: boolean;
}

export const DEFAULT_LATENCY_SLO_BUDGET: Readonly<Required<LatencySloBudget>> = Object.freeze({
  p50: 50,
  p95: 90,
  p99: 100,
  exclusiveP99: true,
});

export interface BundleSizeMetrics {
  readonly entryJsGzBytes: number;
  readonly initialCssGzBytes: number;
  readonly largestLazyChunkGzBytes: number;
}

export const ATITHIOPS_BUNDLE_BUDGET_BYTES: Readonly<BundleSizeMetrics> = Object.freeze({
  entryJsGzBytes: 25_500,
  initialCssGzBytes: 9_724,
  largestLazyChunkGzBytes: 124_732,
});

function assertNonNegativeFinite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new PerformanceSloInputError(`${label} must be a finite number (received ${String(value)})`);
  }
  if (value < 0) {
    throw new PerformanceSloInputError(`${label} must be non-negative (received ${value})`);
  }
  return value;
}

function assertNonNegativeSafeInteger(value: unknown, label: string): number {
  const num = assertNonNegativeFinite(value, label);
  if (!Number.isSafeInteger(num)) {
    throw new PerformanceSloInputError(`${label} must be a safe integer byte count (received ${num})`);
  }
  return num;
}

function nearestRank(sortedAsc: ReadonlyArray<number>, percentile: number): number {
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedAsc.length) - 1)
  );
  return sortedAsc[idx];
}

/**
 * Computes exact nearest-rank percentiles (`p50`, `p95`, `p99`) plus `min`, `max`, `mean`.
 * Explicitly rejects empty arrays, `NaN`/`Infinity`, non-numeric values, and negative latencies.
 */
export function computePercentiles(samplesMs: ReadonlyArray<number>): PercentileStats {
  if (!Array.isArray(samplesMs) || samplesMs.length === 0) {
    throw new PerformanceSloInputError('samplesMs must be a non-empty array of millisecond latencies');
  }

  const sanitized: number[] = new Array(samplesMs.length);
  let sum = 0;
  for (let i = 0; i < samplesMs.length; i += 1) {
    const val = assertNonNegativeFinite(samplesMs[i], `samplesMs[${i}]`);
    sanitized[i] = val;
    sum += val;
  }

  sanitized.sort((a, b) => a - b);

  return {
    count: sanitized.length,
    min: sanitized[0],
    p50: nearestRank(sanitized, 50),
    p95: nearestRank(sanitized, 95),
    p99: nearestRank(sanitized, 99),
    max: sanitized[sanitized.length - 1],
    mean: sum / sanitized.length,
  };
}

export interface LatencySloEvaluation {
  readonly ok: boolean;
  readonly metrics: LatencyMetrics;
  readonly budget: Required<LatencySloBudget>;
  readonly violations: ReadonlyArray<SloViolationDetail>;
}

/**
 * Non-throwing evaluator for latency SLO budgets (`sub-100ms` UI render default).
 */
export function evaluateLatencySlo(
  metrics: LatencyMetrics,
  budget?: LatencySloBudget
): LatencySloEvaluation {
  if (!metrics || typeof metrics !== 'object') {
    throw new PerformanceSloInputError('Latency metrics object is required');
  }

  const p50 = assertNonNegativeFinite(metrics.p50, 'metrics.p50');
  const p95 = assertNonNegativeFinite(metrics.p95, 'metrics.p95');
  const p99 = assertNonNegativeFinite(metrics.p99, 'metrics.p99');

  if (p95 < p50 || p99 < p95) {
    throw new PerformanceSloInputError(
      `Percentile ordering invariant violated (require p50 <= p95 <= p99; got p50=${p50}, p95=${p95}, p99=${p99})`
    );
  }

  const effectiveBudget: Required<LatencySloBudget> = {
    p50:
      budget?.p50 !== undefined
        ? assertNonNegativeFinite(budget.p50, 'budget.p50')
        : DEFAULT_LATENCY_SLO_BUDGET.p50,
    p95:
      budget?.p95 !== undefined
        ? assertNonNegativeFinite(budget.p95, 'budget.p95')
        : DEFAULT_LATENCY_SLO_BUDGET.p95,
    p99:
      budget?.p99 !== undefined
        ? assertNonNegativeFinite(budget.p99, 'budget.p99')
        : DEFAULT_LATENCY_SLO_BUDGET.p99,
    exclusiveP99:
      budget?.exclusiveP99 !== undefined
        ? budget.exclusiveP99
        : budget?.p99 === undefined
          ? DEFAULT_LATENCY_SLO_BUDGET.exclusiveP99
          : false,
  };

  const violations: SloViolationDetail[] = [];

  if (p50 > effectiveBudget.p50) {
    violations.push({
      metric: 'p50',
      actual: p50,
      ceiling: effectiveBudget.p50,
      message: `p50 latency ${p50}ms exceeds budget ${effectiveBudget.p50}ms`,
    });
  }

  if (p95 > effectiveBudget.p95) {
    violations.push({
      metric: 'p95',
      actual: p95,
      ceiling: effectiveBudget.p95,
      message: `p95 latency ${p95}ms exceeds budget ${effectiveBudget.p95}ms`,
    });
  }

  const p99Breached = effectiveBudget.exclusiveP99
    ? p99 >= effectiveBudget.p99
    : p99 > effectiveBudget.p99;
  if (p99Breached) {
    const comparator = effectiveBudget.exclusiveP99 ? '<' : '<=';
    violations.push({
      metric: 'p99',
      actual: p99,
      ceiling: effectiveBudget.p99,
      message: `p99 latency ${p99}ms violates sub-${effectiveBudget.p99}ms SLO (require ${comparator} ${effectiveBudget.p99}ms)`,
    });
  }

  return {
    ok: violations.length === 0,
    metrics: { p50, p95, p99 },
    budget: effectiveBudget,
    violations,
  };
}

/**
 * Asserts latency compliance against sub-100ms default or custom SLO budget.
 * Throws `PerformanceBudgetViolationError` on breach; returns evaluation when compliant.
 */
export function assertLatencySlo(
  metrics: LatencyMetrics,
  budget?: LatencySloBudget
): LatencySloEvaluation {
  const evaluation = evaluateLatencySlo(metrics, budget);
  if (!evaluation.ok) {
    throw new PerformanceBudgetViolationError(
      evaluation.violations.map((v) => v.message).join('; '),
      evaluation.violations
    );
  }
  return evaluation;
}

export interface BundleBudgetEvaluation {
  readonly ok: boolean;
  readonly metrics: BundleSizeMetrics;
  readonly budget: BundleSizeMetrics;
  readonly headroomBytes: BundleSizeMetrics;
  readonly violations: ReadonlyArray<SloViolationDetail>;
}

/**
 * Non-throwing evaluator for AtithiOps gzipped bundle ceilings (`25_500` / `9_724` / `124_732`).
 */
export function evaluateBundleBudget(
  metrics: BundleSizeMetrics,
  budget: Partial<BundleSizeMetrics> = ATITHIOPS_BUNDLE_BUDGET_BYTES
): BundleBudgetEvaluation {
  if (!metrics || typeof metrics !== 'object') {
    throw new PerformanceSloInputError('Bundle size metrics object is required');
  }

  const entryJsGzBytes = assertNonNegativeSafeInteger(
    metrics.entryJsGzBytes,
    'metrics.entryJsGzBytes'
  );
  const initialCssGzBytes = assertNonNegativeSafeInteger(
    metrics.initialCssGzBytes,
    'metrics.initialCssGzBytes'
  );
  const largestLazyChunkGzBytes = assertNonNegativeSafeInteger(
    metrics.largestLazyChunkGzBytes,
    'metrics.largestLazyChunkGzBytes'
  );

  const effectiveBudget: BundleSizeMetrics = {
    entryJsGzBytes:
      budget.entryJsGzBytes !== undefined
        ? assertNonNegativeSafeInteger(budget.entryJsGzBytes, 'budget.entryJsGzBytes')
        : ATITHIOPS_BUNDLE_BUDGET_BYTES.entryJsGzBytes,
    initialCssGzBytes:
      budget.initialCssGzBytes !== undefined
        ? assertNonNegativeSafeInteger(budget.initialCssGzBytes, 'budget.initialCssGzBytes')
        : ATITHIOPS_BUNDLE_BUDGET_BYTES.initialCssGzBytes,
    largestLazyChunkGzBytes:
      budget.largestLazyChunkGzBytes !== undefined
        ? assertNonNegativeSafeInteger(
            budget.largestLazyChunkGzBytes,
            'budget.largestLazyChunkGzBytes'
          )
        : ATITHIOPS_BUNDLE_BUDGET_BYTES.largestLazyChunkGzBytes,
  };

  const violations: SloViolationDetail[] = [];

  if (entryJsGzBytes > effectiveBudget.entryJsGzBytes) {
    violations.push({
      metric: 'entryJsGzBytes',
      actual: entryJsGzBytes,
      ceiling: effectiveBudget.entryJsGzBytes,
      message: `entryJsGzBytes ${entryJsGzBytes} B exceeds ceiling ${effectiveBudget.entryJsGzBytes} B`,
    });
  }

  if (initialCssGzBytes > effectiveBudget.initialCssGzBytes) {
    violations.push({
      metric: 'initialCssGzBytes',
      actual: initialCssGzBytes,
      ceiling: effectiveBudget.initialCssGzBytes,
      message: `initialCssGzBytes ${initialCssGzBytes} B exceeds ceiling ${effectiveBudget.initialCssGzBytes} B`,
    });
  }

  if (largestLazyChunkGzBytes > effectiveBudget.largestLazyChunkGzBytes) {
    violations.push({
      metric: 'largestLazyChunkGzBytes',
      actual: largestLazyChunkGzBytes,
      ceiling: effectiveBudget.largestLazyChunkGzBytes,
      message: `largestLazyChunkGzBytes ${largestLazyChunkGzBytes} B exceeds ceiling ${effectiveBudget.largestLazyChunkGzBytes} B`,
    });
  }

  return {
    ok: violations.length === 0,
    metrics: { entryJsGzBytes, initialCssGzBytes, largestLazyChunkGzBytes },
    budget: effectiveBudget,
    headroomBytes: {
      entryJsGzBytes: effectiveBudget.entryJsGzBytes - entryJsGzBytes,
      initialCssGzBytes: effectiveBudget.initialCssGzBytes - initialCssGzBytes,
      largestLazyChunkGzBytes: effectiveBudget.largestLazyChunkGzBytes - largestLazyChunkGzBytes,
    },
    violations,
  };
}

/**
 * Asserts bundle sizes stay within AtithiOps gzipped ceilings (`25_500`, `9_724`, `124_732`).
 * Throws `PerformanceBudgetViolationError` on any ceiling breach.
 */
export function assertBundleBudget(
  metrics: BundleSizeMetrics,
  budget: Partial<BundleSizeMetrics> = ATITHIOPS_BUNDLE_BUDGET_BYTES
): BundleBudgetEvaluation {
  const evaluation = evaluateBundleBudget(metrics, budget);
  if (!evaluation.ok) {
    throw new PerformanceBudgetViolationError(
      evaluation.violations.map((v) => v.message).join('; '),
      evaluation.violations
    );
  }
  return evaluation;
}
