/**
 * AtithiOps V4 — Pure Zero-Dependency Hospitality SLA/SLO & Invariant Alert Evaluator
 *
 * Evaluates live production telemetry fail-closed against AtithiOps hospitality budgets:
 *   1. `₹0` Worker Fee & Direct DBT Invariant:
 *      `workerFeePaise > 0n` or `workerFeeViolations > 0` or `payoutChannel === 'WALLET'`
 *      ALWAYS triggers instant `P0_PAGE` (cannot be overridden or suppressed).
 *   2. API Latency Budgets:
 *      - `p95Ms <= 250ms` (`> 250ms` => `P1_HIGH`, `> 500ms` => `P0_PAGE`)
 *      - `p99Ms <= 800ms` (`> 800ms` => `P1_HIGH`, `> 1500ms` => `P0_PAGE`)
 *   3. API Error Rate Budget:
 *      - `errorRatePercent <= 0.5%` (`> 0.5%` => `P1_HIGH`, `>= 2.0%` => `P0_PAGE`)
 *   4. PostgreSQL 16 Connection Pool Saturation:
 *      - `>= 85%` => `P1_HIGH` (warn), `>= 95%` => `P0_PAGE` (critical)
 *   5. Webhook Dead-Letter Queue (DLQ) Backlog:
 *      - `>= 1` => `P2_TICKET` (warn), `>= 10` => `P0_PAGE` (critical)
 *
 * Security & Financial Precision:
 *   - Pure zero external dependencies (zero `import` / `require`).
 *   - NEVER uses `Number()` on paise money values (strict `bigint` or unsigned integer decimal string).
 *   - Fails closed with `SloEvaluationError` on `NaN`, `Infinity`, negative counts, or corrupted inputs.
 */

export type AlertSeverity = 'OK' | 'P2_TICKET' | 'P1_HIGH' | 'P0_PAGE';

export type SloAlertCode =
  | 'WORKER_ZERO_FEE_VIOLATION'
  | 'WORKER_WALLET_CHANNEL_VIOLATION'
  | 'API_P95_LATENCY_BREACH'
  | 'API_P95_LATENCY_CRITICAL'
  | 'API_P99_LATENCY_BREACH'
  | 'API_P99_LATENCY_CRITICAL'
  | 'API_ERROR_RATE_BREACH'
  | 'API_ERROR_RATE_CRITICAL'
  | 'PG_POOL_SATURATION_WARN'
  | 'PG_POOL_EXHAUSTION_CRIT'
  | 'PG_POOL_WAITERS_DETECTED'
  | 'WEBHOOK_DLQ_BACKLOG_WARN'
  | 'WEBHOOK_DLQ_BACKLOG_CRIT';

export interface SloAlertItem {
  readonly code: SloAlertCode;
  readonly severity: Exclude<AlertSeverity, 'OK'>;
  readonly metric: string;
  readonly actual: string;
  readonly threshold: string;
  readonly message: string;
}

export interface SloTelemetrySnapshot {
  /** API 95th percentile latency in milliseconds (target <= 250). */
  readonly apiP95Ms: number;
  /** API 99th percentile latency in milliseconds (target <= 800). */
  readonly apiP99Ms: number;
  /** Direct error rate percent (0..100, target <= 0.5). Optional if errors5xx & totalRequests supplied. */
  readonly errorRatePercent?: number;
  /** Count of HTTP 5xx responses in the evaluation window. */
  readonly errors5xx?: number;
  /** Total HTTP requests in the evaluation window. */
  readonly totalRequests?: number;
  /** Direct PG16 pool utilization percent (0..100, warn >= 85, crit >= 95). */
  readonly pgPoolUtilizationPercent?: number;
  /** Active/checked-out PG16 connections (alternative to pgPoolUtilizationPercent). */
  readonly pgPoolActiveConnections?: number;
  /** Maximum configured PG16 pool size (required if pgPoolActiveConnections is provided). */
  readonly pgPoolMaxConnections?: number;
  /** Optional count of queries queued waiting for a free PG16 connection. */
  readonly pgPoolWaitingCount?: number;
  /** Current number of events in webhook dead-letter queue (`DEAD_LETTER`). */
  readonly webhookDeadLetterCount: number;
  /** Maximum observed worker fee in paise across settlement events (`bigint` or decimal string; MUST equal 0n). */
  readonly workerFeePaise?: bigint | string;
  /** Count of detected non-zero worker fee ledger/API events (MUST equal 0). */
  readonly workerFeeViolations?: number;
  /** Observed worker payout channel (WALLET is permanently forbidden). */
  readonly payoutChannel?: 'DIRECT_BANK_DBT' | 'WALLET' | 'UNCONFIGURED';
}

export interface SloThresholds {
  readonly p95WarnMs?: number;
  readonly p95CritMs?: number;
  readonly p99WarnMs?: number;
  readonly p99CritMs?: number;
  readonly errorRateWarnPercent?: number;
  readonly errorRateCritPercent?: number;
  readonly pgPoolWarnPercent?: number;
  readonly pgPoolCritPercent?: number;
  readonly webhookDlqWarnCount?: number;
  readonly webhookDlqCritCount?: number;
}

export interface ResolvedSloThresholds {
  readonly p95WarnMs: number;
  readonly p95CritMs: number;
  readonly p99WarnMs: number;
  readonly p99CritMs: number;
  readonly errorRateWarnPercent: number;
  readonly errorRateCritPercent: number;
  readonly pgPoolWarnPercent: number;
  readonly pgPoolCritPercent: number;
  readonly webhookDlqWarnCount: number;
  readonly webhookDlqCritCount: number;
}

export interface SloEvaluationReport {
  readonly sloPass: boolean;
  readonly overallSeverity: AlertSeverity;
  readonly shouldPageOnCall: boolean;
  readonly zeroFeeInvariantIntact: boolean;
  readonly computed: {
    readonly errorRatePercent: number;
    readonly pgPoolUtilizationPercent: number;
    readonly workerFeePaise: string;
  };
  readonly thresholds: ResolvedSloThresholds;
  readonly alerts: readonly SloAlertItem[];
}

export const DEFAULT_SLO_THRESHOLDS: Readonly<ResolvedSloThresholds> = Object.freeze({
  p95WarnMs: 250,
  p95CritMs: 500,
  p99WarnMs: 800,
  p99CritMs: 1500,
  errorRateWarnPercent: 0.5,
  errorRateCritPercent: 2.0,
  pgPoolWarnPercent: 85,
  pgPoolCritPercent: 95,
  webhookDlqWarnCount: 1,
  webhookDlqCritCount: 10,
});

const SEVERITY_RANK: Readonly<Record<AlertSeverity, number>> = {
  OK: 0,
  P2_TICKET: 1,
  P1_HIGH: 2,
  P0_PAGE: 3,
};

export class SloEvaluationError extends RangeError {
  readonly code = 'INVALID_SLO_METRIC';

  constructor(message: string) {
    super(message);
    this.name = 'SloEvaluationError';
  }
}

function assertFiniteNonNegative(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new SloEvaluationError(`${label} must be a finite non-negative number (received ${String(value)})`);
  }
  return value;
}

function assertNonNegativeInt(value: unknown, label: string): number {
  const num = assertFiniteNonNegative(value, label);
  if (!Number.isSafeInteger(num)) {
    throw new SloEvaluationError(`${label} must be a safe integer (received ${num})`);
  }
  return num;
}

function parseWorkerFeePaiseStrict(raw: unknown): bigint {
  if (raw === undefined) return 0n;
  if (typeof raw === 'number') {
    throw new SloEvaluationError(
      'workerFeePaise must be passed as bigint or integer decimal string (Number() is forbidden on money)'
    );
  }
  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      throw new SloEvaluationError(`workerFeePaise cannot be negative (received ${raw.toString()}n)`);
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^(?:0|[1-9]\d*)$/.test(trimmed)) {
      throw new SloEvaluationError(`workerFeePaise must be an unsigned integer decimal string (received "${raw}")`);
    }
    return BigInt(trimmed);
  }
  throw new SloEvaluationError(`Invalid workerFeePaise type: ${typeof raw}`);
}

export function resolveSloThresholds(overrides: SloThresholds = {}): ResolvedSloThresholds {
  const p95WarnMs = assertFiniteNonNegative(overrides.p95WarnMs ?? DEFAULT_SLO_THRESHOLDS.p95WarnMs, 'p95WarnMs');
  const p95CritMs = assertFiniteNonNegative(overrides.p95CritMs ?? DEFAULT_SLO_THRESHOLDS.p95CritMs, 'p95CritMs');
  const p99WarnMs = assertFiniteNonNegative(overrides.p99WarnMs ?? DEFAULT_SLO_THRESHOLDS.p99WarnMs, 'p99WarnMs');
  const p99CritMs = assertFiniteNonNegative(overrides.p99CritMs ?? DEFAULT_SLO_THRESHOLDS.p99CritMs, 'p99CritMs');
  const errorRateWarnPercent = assertFiniteNonNegative(
    overrides.errorRateWarnPercent ?? DEFAULT_SLO_THRESHOLDS.errorRateWarnPercent,
    'errorRateWarnPercent'
  );
  const errorRateCritPercent = assertFiniteNonNegative(
    overrides.errorRateCritPercent ?? DEFAULT_SLO_THRESHOLDS.errorRateCritPercent,
    'errorRateCritPercent'
  );
  const pgPoolWarnPercent = assertFiniteNonNegative(
    overrides.pgPoolWarnPercent ?? DEFAULT_SLO_THRESHOLDS.pgPoolWarnPercent,
    'pgPoolWarnPercent'
  );
  const pgPoolCritPercent = assertFiniteNonNegative(
    overrides.pgPoolCritPercent ?? DEFAULT_SLO_THRESHOLDS.pgPoolCritPercent,
    'pgPoolCritPercent'
  );
  const webhookDlqWarnCount = assertNonNegativeInt(
    overrides.webhookDlqWarnCount ?? DEFAULT_SLO_THRESHOLDS.webhookDlqWarnCount,
    'webhookDlqWarnCount'
  );
  const webhookDlqCritCount = assertNonNegativeInt(
    overrides.webhookDlqCritCount ?? DEFAULT_SLO_THRESHOLDS.webhookDlqCritCount,
    'webhookDlqCritCount'
  );

  if (p95CritMs < p95WarnMs || p99CritMs < p99WarnMs) {
    throw new SloEvaluationError('Latency critical threshold must be >= warning threshold');
  }
  if (errorRateCritPercent < errorRateWarnPercent) {
    throw new SloEvaluationError('Error rate critical threshold must be >= warning threshold');
  }
  if (pgPoolWarnPercent > 100 || pgPoolCritPercent > 100 || pgPoolCritPercent < pgPoolWarnPercent) {
    throw new SloEvaluationError('PG16 pool thresholds must obey 0 <= warn <= crit <= 100');
  }
  if (webhookDlqCritCount < webhookDlqWarnCount) {
    throw new SloEvaluationError('Webhook DLQ critical threshold must be >= warning threshold');
  }

  return {
    p95WarnMs,
    p95CritMs,
    p99WarnMs,
    p99CritMs,
    errorRateWarnPercent,
    errorRateCritPercent,
    pgPoolWarnPercent,
    pgPoolCritPercent,
    webhookDlqWarnCount,
    webhookDlqCritCount,
  };
}

function resolveErrorRate(snapshot: SloTelemetrySnapshot): number {
  if (snapshot.errorRatePercent !== undefined) {
    const rate = assertFiniteNonNegative(snapshot.errorRatePercent, 'errorRatePercent');
    if (rate > 100) {
      throw new SloEvaluationError(`errorRatePercent cannot exceed 100 (received ${rate})`);
    }
    return rate;
  }
  if (snapshot.errors5xx !== undefined || snapshot.totalRequests !== undefined) {
    const errors = assertNonNegativeInt(snapshot.errors5xx ?? 0, 'errors5xx');
    const total = assertNonNegativeInt(snapshot.totalRequests, 'totalRequests');
    if (errors > total) {
      throw new SloEvaluationError(`errors5xx (${errors}) cannot exceed totalRequests (${total})`);
    }
    if (total === 0) return 0;
    return Number(((errors * 100) / total).toFixed(4));
  }
  throw new SloEvaluationError('Either errorRatePercent or totalRequests/errors5xx must be provided');
}

function resolvePgPoolUtilization(snapshot: SloTelemetrySnapshot): number {
  if (snapshot.pgPoolUtilizationPercent !== undefined) {
    const pct = assertFiniteNonNegative(snapshot.pgPoolUtilizationPercent, 'pgPoolUtilizationPercent');
    if (pct > 100) {
      throw new SloEvaluationError(`pgPoolUtilizationPercent cannot exceed 100 (received ${pct})`);
    }
    return pct;
  }
  if (snapshot.pgPoolActiveConnections !== undefined || snapshot.pgPoolMaxConnections !== undefined) {
    const active = assertNonNegativeInt(snapshot.pgPoolActiveConnections, 'pgPoolActiveConnections');
    const max = assertNonNegativeInt(snapshot.pgPoolMaxConnections, 'pgPoolMaxConnections');
    if (max <= 0) {
      throw new SloEvaluationError(`pgPoolMaxConnections must be > 0 (received ${max})`);
    }
    if (active > max) {
      throw new SloEvaluationError(`pgPoolActiveConnections (${active}) cannot exceed pgPoolMaxConnections (${max})`);
    }
    return Number(((active * 100) / max).toFixed(2));
  }
  throw new SloEvaluationError(
    'Either pgPoolUtilizationPercent or pgPoolActiveConnections/pgPoolMaxConnections must be provided'
  );
}

export function evaluateSloAndAlerts(
  snapshot: SloTelemetrySnapshot,
  thresholdOverrides: SloThresholds = {}
): SloEvaluationReport {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new SloEvaluationError('Telemetry snapshot must be a non-null object');
  }

  const thresholds = resolveSloThresholds(thresholdOverrides);
  const apiP95Ms = assertFiniteNonNegative(snapshot.apiP95Ms, 'apiP95Ms');
  const apiP99Ms = assertFiniteNonNegative(snapshot.apiP99Ms, 'apiP99Ms');
  if (apiP99Ms < apiP95Ms) {
    throw new SloEvaluationError(`apiP99Ms (${apiP99Ms}) cannot be lower than apiP95Ms (${apiP95Ms})`);
  }

  const errorRatePercent = resolveErrorRate(snapshot);
  const pgPoolUtilizationPercent = resolvePgPoolUtilization(snapshot);
  const pgPoolWaitingCount =
    snapshot.pgPoolWaitingCount === undefined
      ? 0
      : assertNonNegativeInt(snapshot.pgPoolWaitingCount, 'pgPoolWaitingCount');
  const webhookDeadLetterCount = assertNonNegativeInt(snapshot.webhookDeadLetterCount, 'webhookDeadLetterCount');
  const workerFeePaise = parseWorkerFeePaiseStrict(snapshot.workerFeePaise);
  const workerFeeViolations =
    snapshot.workerFeeViolations === undefined
      ? 0
      : assertNonNegativeInt(snapshot.workerFeeViolations, 'workerFeeViolations');

  const alerts: SloAlertItem[] = [];

  // 1. Permanent ₹0 worker fee & zero-wallet invariant (UNCONDITIONAL instant P0_PAGE)
  if (workerFeePaise > 0n || workerFeeViolations > 0) {
    alerts.push({
      code: 'WORKER_ZERO_FEE_VIOLATION',
      severity: 'P0_PAGE',
      metric: 'workerFeePaise',
      actual: `${workerFeePaise.toString()}n (violations=${workerFeeViolations})`,
      threshold: '0n (violations=0)',
      message: 'CRITICAL: Non-zero worker fee invariant violation detected — freeze payout pipeline immediately.',
    });
  }
  if (snapshot.payoutChannel === 'WALLET') {
    alerts.push({
      code: 'WORKER_WALLET_CHANNEL_VIOLATION',
      severity: 'P0_PAGE',
      metric: 'payoutChannel',
      actual: 'WALLET',
      threshold: 'DIRECT_BANK_DBT | UNCONFIGURED',
      message: 'CRITICAL: Forbidden worker WALLET channel detected — direct bank DBT only.',
    });
  }

  // 2. API latency p95 & p99 budgets
  if (apiP95Ms > thresholds.p95CritMs) {
    alerts.push({
      code: 'API_P95_LATENCY_CRITICAL',
      severity: 'P0_PAGE',
      metric: 'apiP95Ms',
      actual: `${apiP95Ms}ms`,
      threshold: `<= ${thresholds.p95CritMs}ms`,
      message: `API p95 latency ${apiP95Ms}ms exceeded critical ceiling ${thresholds.p95CritMs}ms`,
    });
  } else if (apiP95Ms > thresholds.p95WarnMs) {
    alerts.push({
      code: 'API_P95_LATENCY_BREACH',
      severity: 'P1_HIGH',
      metric: 'apiP95Ms',
      actual: `${apiP95Ms}ms`,
      threshold: `<= ${thresholds.p95WarnMs}ms`,
      message: `API p95 latency ${apiP95Ms}ms breached ${thresholds.p95WarnMs}ms SLO target`,
    });
  }

  if (apiP99Ms > thresholds.p99CritMs) {
    alerts.push({
      code: 'API_P99_LATENCY_CRITICAL',
      severity: 'P0_PAGE',
      metric: 'apiP99Ms',
      actual: `${apiP99Ms}ms`,
      threshold: `<= ${thresholds.p99CritMs}ms`,
      message: `API p99 latency ${apiP99Ms}ms exceeded critical ceiling ${thresholds.p99CritMs}ms`,
    });
  } else if (apiP99Ms > thresholds.p99WarnMs) {
    alerts.push({
      code: 'API_P99_LATENCY_BREACH',
      severity: 'P1_HIGH',
      metric: 'apiP99Ms',
      actual: `${apiP99Ms}ms`,
      threshold: `<= ${thresholds.p99WarnMs}ms`,
      message: `API p99 latency ${apiP99Ms}ms breached ${thresholds.p99WarnMs}ms SLO target`,
    });
  }

  // 3. API 5xx error rate
  if (errorRatePercent >= thresholds.errorRateCritPercent) {
    alerts.push({
      code: 'API_ERROR_RATE_CRITICAL',
      severity: 'P0_PAGE',
      metric: 'errorRatePercent',
      actual: `${errorRatePercent}%`,
      threshold: `<= ${thresholds.errorRateCritPercent}%`,
      message: `API 5xx error rate ${errorRatePercent}% exceeded critical threshold ${thresholds.errorRateCritPercent}%`,
    });
  } else if (errorRatePercent > thresholds.errorRateWarnPercent) {
    alerts.push({
      code: 'API_ERROR_RATE_BREACH',
      severity: 'P1_HIGH',
      metric: 'errorRatePercent',
      actual: `${errorRatePercent}%`,
      threshold: `<= ${thresholds.errorRateWarnPercent}%`,
      message: `API 5xx error rate ${errorRatePercent}% breached ${thresholds.errorRateWarnPercent}% SLO target`,
    });
  }

  // 4. PG16 connection pool exhaustion
  if (pgPoolUtilizationPercent >= thresholds.pgPoolCritPercent) {
    alerts.push({
      code: 'PG_POOL_EXHAUSTION_CRIT',
      severity: 'P0_PAGE',
      metric: 'pgPoolUtilizationPercent',
      actual: `${pgPoolUtilizationPercent}%`,
      threshold: `< ${thresholds.pgPoolCritPercent}%`,
      message: `PG16 pool utilization at ${pgPoolUtilizationPercent}% (>= ${thresholds.pgPoolCritPercent}% critical)`,
    });
  } else if (pgPoolUtilizationPercent >= thresholds.pgPoolWarnPercent) {
    alerts.push({
      code: 'PG_POOL_SATURATION_WARN',
      severity: 'P1_HIGH',
      metric: 'pgPoolUtilizationPercent',
      actual: `${pgPoolUtilizationPercent}%`,
      threshold: `< ${thresholds.pgPoolWarnPercent}%`,
      message: `PG16 pool utilization at ${pgPoolUtilizationPercent}% (>= ${thresholds.pgPoolWarnPercent}% warning)`,
    });
  }

  if (pgPoolWaitingCount > 0) {
    alerts.push({
      code: 'PG_POOL_WAITERS_DETECTED',
      severity: pgPoolWaitingCount >= 10 ? 'P0_PAGE' : 'P2_TICKET',
      metric: 'pgPoolWaitingCount',
      actual: String(pgPoolWaitingCount),
      threshold: '0',
      message: `${pgPoolWaitingCount} PostgreSQL queries queued waiting for pool slots`,
    });
  }

  // 5. Webhook dead-letter backlog
  if (webhookDeadLetterCount >= thresholds.webhookDlqCritCount) {
    alerts.push({
      code: 'WEBHOOK_DLQ_BACKLOG_CRIT',
      severity: 'P0_PAGE',
      metric: 'webhookDeadLetterCount',
      actual: String(webhookDeadLetterCount),
      threshold: `< ${thresholds.webhookDlqCritCount}`,
      message: `Webhook dead-letter backlog at ${webhookDeadLetterCount} (>= ${thresholds.webhookDlqCritCount} critical)`,
    });
  } else if (webhookDeadLetterCount >= thresholds.webhookDlqWarnCount) {
    alerts.push({
      code: 'WEBHOOK_DLQ_BACKLOG_WARN',
      severity: 'P2_TICKET',
      metric: 'webhookDeadLetterCount',
      actual: String(webhookDeadLetterCount),
      threshold: `< ${thresholds.webhookDlqWarnCount}`,
      message: `Webhook dead-letter queue has ${webhookDeadLetterCount} unacknowledged event(s)`,
    });
  }

  alerts.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  let overallSeverity: AlertSeverity = 'OK';
  for (const a of alerts) {
    if (SEVERITY_RANK[a.severity] > SEVERITY_RANK[overallSeverity]) {
      overallSeverity = a.severity;
    }
  }

  const zeroFeeInvariantIntact =
    workerFeePaise === 0n && workerFeeViolations === 0 && snapshot.payoutChannel !== 'WALLET';

  return {
    sloPass: alerts.length === 0,
    overallSeverity,
    shouldPageOnCall: overallSeverity === 'P0_PAGE',
    zeroFeeInvariantIntact,
    computed: {
      errorRatePercent,
      pgPoolUtilizationPercent,
      workerFeePaise: workerFeePaise.toString(),
    },
    thresholds,
    alerts,
  };
}
