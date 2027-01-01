import crypto from 'node:crypto';

/**
 * AtithiOps V4 Canary Deployment Health & Automatic Rollback Trigger Evaluator
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Strictly 4 actor roles (`ADMIN | BUYER | AGENCY | WORKER`) — rejects SYSTEM / OPERATOR.
 *   - Uses Map / Set / Object.hasOwn ONLY — NEVER `key in obj`.
 *   - Strict boolean type checking (`typeof x === 'boolean'`).
 *   - Strict ISO-8601 UTC timestamp parsing with Gregorian calendar validation.
 *   - Hash-input identifiers forbid `|` and ASCII control characters to prevent delimiter injection.
 *   - Zero secret or PII literals; zero swallowed catches.
 */

export type SystemActorRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type CanaryDecisionVerdict = 'PROMOTE' | 'HOLD' | 'AUTO_ROLLBACK';

export type CanaryRollbackTriggerCode =
  | 'DB_POOL_EXHAUSTION_BREACH'
  | 'ERROR_RATE_SLO_BREACH'
  | 'HTTP_5XX_BURST_BREACH'
  | 'P95_LATENCY_SLO_BREACH'
  | 'P99_LATENCY_SLO_BREACH'
  | 'AUTH_401_SPIKE_BREACH';

export type CanaryHoldReasonCode =
  | 'INSUFFICIENT_SAMPLE_SIZE'
  | 'ADMIN_MFA_APPROVAL_REQUIRED';

export type CanaryEvaluatorErrorCode =
  | 'UNAUTHORIZED_ACTOR_ROLE'
  | 'UNAUTHORIZED_APPROVER_ROLE'
  | 'APPROVAL_MFA_REQUIRED'
  | 'MAKER_CHECKER_VIOLATION'
  | 'INVALID_BOOLEAN_FLAG'
  | 'INVALID_IDENTIFIER'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_TELEMETRY_METRIC'
  | 'MISSING_REQUIRED_FIELD';

export class CanaryRollbackEvaluatorError extends Error {
  readonly code: CanaryEvaluatorErrorCode;

  constructor(code: CanaryEvaluatorErrorCode, message: string) {
    super(message);
    this.name = 'CanaryRollbackEvaluatorError';
    this.code = code;
  }
}

export const SYSTEM_ACTOR_ROLES: readonly SystemActorRole[] = Object.freeze([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

const ALLOWED_ROLE_SET: ReadonlySet<string> = new Set(SYSTEM_ACTOR_ROLES);

const UTC_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORBIDDEN_ID_CHARS_REGEX = /[|\u0000-\u001F\u007F]/;

export interface TelemetryWindowSnapshot {
  readonly sampleSize: number;
  readonly errorRateBps: number;
  readonly p95LatencyMs: number;
  readonly p99LatencyMs: number;
  readonly http5xxCount: number;
  readonly auth401SpikeRatio: number;
  readonly dbPoolExhaustionCount: number;
}

export interface CanarySloThresholds {
  readonly minSampleSize: number;
  readonly maxCanaryErrorRateBps: number;
  readonly maxErrorRateDeltaBps: number;
  readonly maxCanaryP95LatencyMs: number;
  readonly maxP95Multiplier: number;
  readonly maxCanaryP99LatencyMs: number;
  readonly maxP99Multiplier: number;
  readonly maxCanaryHttp5xxCount: number;
  readonly maxAuth401SpikeRatio: number;
  readonly maxDbPoolExhaustionCount: number;
}

export const DEFAULT_CANARY_SLO_THRESHOLDS: CanarySloThresholds = Object.freeze({
  minSampleSize: 200,
  maxCanaryErrorRateBps: 100, // 1.00%
  maxErrorRateDeltaBps: 50, // +0.50% over baseline
  maxCanaryP95LatencyMs: 800,
  maxP95Multiplier: 1.5,
  maxCanaryP99LatencyMs: 1500,
  maxP99Multiplier: 1.75,
  maxCanaryHttp5xxCount: 25,
  maxAuth401SpikeRatio: 2.5,
  maxDbPoolExhaustionCount: 0,
});

export interface CanaryPromotionApproval {
  readonly approverRole: string;
  readonly mfaVerified: boolean;
  readonly makerUserId: string;
  readonly checkerUserId: string;
  readonly approvedAtUtcIso: string;
}

export interface CanaryEvaluationInput {
  readonly deploymentId: string;
  readonly serviceName: string;
  readonly releaseSha: string;
  readonly requestedByRole?: SystemActorRole;
  readonly evaluatedAtUtcIso: string;
  readonly baseline: TelemetryWindowSnapshot;
  readonly canary: TelemetryWindowSnapshot;
  readonly thresholds?: Partial<CanarySloThresholds>;
  readonly promotionApproval?: CanaryPromotionApproval;
  readonly labels?: Readonly<Record<string, string>>;
}

export interface CanaryEvaluationResult {
  readonly deploymentId: string;
  readonly serviceName: string;
  readonly releaseSha: string;
  readonly evaluatedAtUtcIso: string;
  readonly verdict: CanaryDecisionVerdict;
  readonly shouldPromote: boolean;
  readonly shouldRollback: boolean;
  readonly rollbackTriggers: readonly CanaryRollbackTriggerCode[];
  readonly holdReasons: readonly CanaryHoldReasonCode[];
  readonly sanitizedLabelsCount: number;
  readonly decisionReceiptSha256: string;
}

function readOwnProperty(
  container: unknown,
  key: string,
  containerLabel: string
): unknown {
  if (
    container === null ||
    typeof container !== 'object' ||
    Array.isArray(container)
  ) {
    throw new CanaryRollbackEvaluatorError(
      'MISSING_REQUIRED_FIELD',
      `${containerLabel} must be a plain object.`
    );
  }
  const obj = container as Record<string, unknown>;
  if (!Object.hasOwn(obj, key)) {
    throw new CanaryRollbackEvaluatorError(
      'MISSING_REQUIRED_FIELD',
      `${containerLabel}.${key} must be an own property.`
    );
  }
  return obj[key];
}

function assertCleanHashIdentifier(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_IDENTIFIER',
      `${label} must be a non-empty string.`
    );
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_IDENTIFIER',
      `${label} cannot be empty.`
    );
  }
  if (FORBIDDEN_ID_CHARS_REGEX.test(trimmed)) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_IDENTIFIER',
      `${label} contains forbidden delimiter "|" or control characters.`
    );
  }
  return trimmed;
}

function assertStrictBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_BOOLEAN_FLAG',
      `${label} must strictly be a boolean value.`
    );
  }
  return value;
}

function assertNonNegativeFiniteNumber(
  value: unknown,
  label: string,
  requireInteger = false
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TELEMETRY_METRIC',
      `${label} must be a finite non-negative number.`
    );
  }
  if (requireInteger && !Number.isInteger(value)) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TELEMETRY_METRIC',
      `${label} must be a non-negative integer.`
    );
  }
  return value;
}

function parseStrictUtcIso(
  raw: unknown,
  label: string
): { ms: number; iso: string } {
  if (typeof raw !== 'string') {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TIMESTAMP',
      `${label} must be a strict UTC ISO-8601 string.`
    );
  }
  const trimmed = raw.trim();
  if (!UTC_ISO_REGEX.test(trimmed)) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TIMESTAMP',
      `${label} must match YYYY-MM-DDTHH:mm:ss(.sss)Z.`
    );
  }
  const cal = CALENDAR_DATE_REGEX.exec(trimmed.slice(0, 10));
  if (!cal) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TIMESTAMP',
      `${label} contains invalid date syntax.`
    );
  }
  const year = Number(cal[1]);
  const month = Number(cal[2]);
  const day = Number(cal[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TIMESTAMP',
      `${label} contains an impossible calendar date.`
    );
  }
  // Clock-range check before Date.parse, which would otherwise roll T24:00:00Z into the next day.
  const hour = Number(trimmed.slice(11, 13));
  const minute = Number(trimmed.slice(14, 16));
  const second = Number(trimmed.slice(17, 19));
  if (hour > 23 || minute > 59 || second > 59) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TIMESTAMP',
      `${label} contains an out-of-range clock value.`
    );
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TIMESTAMP',
      `${label} is not a valid UTC timestamp.`
    );
  }
  return { ms, iso: new Date(ms).toISOString() };
}

function parseTelemetrySnapshot(
  raw: unknown,
  label: string
): TelemetryWindowSnapshot {
  const sampleSize = assertNonNegativeFiniteNumber(
    readOwnProperty(raw, 'sampleSize', label),
    `${label}.sampleSize`,
    true
  );
  const errorRateBps = assertNonNegativeFiniteNumber(
    readOwnProperty(raw, 'errorRateBps', label),
    `${label}.errorRateBps`
  );
  if (errorRateBps > 10_000) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TELEMETRY_METRIC',
      `${label}.errorRateBps cannot exceed 10000 bps (100%).`
    );
  }
  const p95LatencyMs = assertNonNegativeFiniteNumber(
    readOwnProperty(raw, 'p95LatencyMs', label),
    `${label}.p95LatencyMs`
  );
  const p99LatencyMs = assertNonNegativeFiniteNumber(
    readOwnProperty(raw, 'p99LatencyMs', label),
    `${label}.p99LatencyMs`
  );
  const http5xxCount = assertNonNegativeFiniteNumber(
    readOwnProperty(raw, 'http5xxCount', label),
    `${label}.http5xxCount`,
    true
  );
  const auth401SpikeRatio = assertNonNegativeFiniteNumber(
    readOwnProperty(raw, 'auth401SpikeRatio', label),
    `${label}.auth401SpikeRatio`
  );
  const dbPoolExhaustionCount = assertNonNegativeFiniteNumber(
    readOwnProperty(raw, 'dbPoolExhaustionCount', label),
    `${label}.dbPoolExhaustionCount`,
    true
  );

  return Object.freeze({
    sampleSize,
    errorRateBps,
    p95LatencyMs,
    p99LatencyMs,
    http5xxCount,
    auth401SpikeRatio,
    dbPoolExhaustionCount,
  });
}

function resolveThresholds(
  overrides?: Partial<CanarySloThresholds>
): CanarySloThresholds {
  if (overrides === undefined) {
    return DEFAULT_CANARY_SLO_THRESHOLDS;
  }
  const pick = (
    key: keyof CanarySloThresholds,
    integer = false
  ): number => {
    const rawObj = overrides as Record<string, unknown>;
    if (!Object.hasOwn(rawObj, key) || rawObj[key] === undefined) {
      return DEFAULT_CANARY_SLO_THRESHOLDS[key];
    }
    return assertNonNegativeFiniteNumber(
      rawObj[key],
      `thresholds.${key}`,
      integer
    );
  };
  return Object.freeze({
    minSampleSize: pick('minSampleSize', true),
    maxCanaryErrorRateBps: pick('maxCanaryErrorRateBps'),
    maxErrorRateDeltaBps: pick('maxErrorRateDeltaBps'),
    maxCanaryP95LatencyMs: pick('maxCanaryP95LatencyMs'),
    maxP95Multiplier: pick('maxP95Multiplier'),
    maxCanaryP99LatencyMs: pick('maxCanaryP99LatencyMs'),
    maxP99Multiplier: pick('maxP99Multiplier'),
    maxCanaryHttp5xxCount: pick('maxCanaryHttp5xxCount', true),
    maxAuth401SpikeRatio: pick('maxAuth401SpikeRatio'),
    maxDbPoolExhaustionCount: pick('maxDbPoolExhaustionCount', true),
  });
}

function sanitizeLabels(
  labels?: Readonly<Record<string, string>>
): Map<string, string> {
  const safeMap = new Map<string, string>();
  if (labels === undefined) {
    return safeMap;
  }
  if (labels === null || typeof labels !== 'object' || Array.isArray(labels)) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_IDENTIFIER',
      'labels must be a plain key-value object.'
    );
  }
  const obj = labels as Record<string, unknown>;
  for (const key of Object.keys(obj).sort()) {
    if (!Object.hasOwn(obj, key)) {
      continue;
    }
    const cleanKey = assertCleanHashIdentifier(key, `labels key`);
    const cleanVal = assertCleanHashIdentifier(obj[key], `labels[${cleanKey}]`);
    safeMap.set(cleanKey, cleanVal);
  }
  return safeMap;
}

function validatePromotionApproval(
  approval: CanaryPromotionApproval,
  evaluatedAtMs: number
): {
  makerUserId: string;
  checkerUserId: string;
  approvedAtUtcIso: string;
} {
  const approverRole = readOwnProperty(
    approval,
    'approverRole',
    'promotionApproval'
  );
  if (approverRole !== 'ADMIN') {
    throw new CanaryRollbackEvaluatorError(
      'UNAUTHORIZED_APPROVER_ROLE',
      'Only ADMIN role with MFA step-up may authorize canary promotion.'
    );
  }
  const mfaVerified = assertStrictBoolean(
    readOwnProperty(approval, 'mfaVerified', 'promotionApproval'),
    'promotionApproval.mfaVerified'
  );
  if (!mfaVerified) {
    throw new CanaryRollbackEvaluatorError(
      'APPROVAL_MFA_REQUIRED',
      'ADMIN MFA step-up verification is mandatory for canary promotion.'
    );
  }

  const makerUserId = assertCleanHashIdentifier(
    readOwnProperty(approval, 'makerUserId', 'promotionApproval'),
    'promotionApproval.makerUserId'
  );
  const checkerUserId = assertCleanHashIdentifier(
    readOwnProperty(approval, 'checkerUserId', 'promotionApproval'),
    'promotionApproval.checkerUserId'
  );
  if (makerUserId.toLowerCase() === checkerUserId.toLowerCase()) {
    throw new CanaryRollbackEvaluatorError(
      'MAKER_CHECKER_VIOLATION',
      'Dual-control invariant violated: makerUserId and checkerUserId must differ.'
    );
  }

  const approvedAt = parseStrictUtcIso(
    readOwnProperty(approval, 'approvedAtUtcIso', 'promotionApproval'),
    'promotionApproval.approvedAtUtcIso'
  );
  if (approvedAt.ms > evaluatedAtMs) {
    throw new CanaryRollbackEvaluatorError(
      'INVALID_TIMESTAMP',
      'promotionApproval.approvedAtUtcIso cannot be in the future relative to evaluatedAtUtcIso.'
    );
  }

  return {
    makerUserId,
    checkerUserId,
    approvedAtUtcIso: approvedAt.iso,
  };
}

export function evaluateCanaryHealthAndRollback(
  input: CanaryEvaluationInput
): CanaryEvaluationResult {
  if (input.requestedByRole !== undefined) {
    if (
      typeof input.requestedByRole !== 'string' ||
      !ALLOWED_ROLE_SET.has(input.requestedByRole)
    ) {
      throw new CanaryRollbackEvaluatorError(
        'UNAUTHORIZED_ACTOR_ROLE',
        'Actor role is outside allowed roles (ADMIN | BUYER | AGENCY | WORKER).'
      );
    }
  }

  const deploymentId = assertCleanHashIdentifier(
    input.deploymentId,
    'deploymentId'
  );
  const serviceName = assertCleanHashIdentifier(
    input.serviceName,
    'serviceName'
  );
  const releaseSha = assertCleanHashIdentifier(input.releaseSha, 'releaseSha');
  const evaluatedAt = parseStrictUtcIso(
    input.evaluatedAtUtcIso,
    'evaluatedAtUtcIso'
  );
  const baseline = parseTelemetrySnapshot(input.baseline, 'baseline');
  const canary = parseTelemetrySnapshot(input.canary, 'canary');
  const thresholds = resolveThresholds(input.thresholds);
  const safeLabels = sanitizeLabels(input.labels);

  // Validate approval upfront so unauthorized roles, string booleans, or maker===checker fail closed immediately.
  const validatedApproval =
    input.promotionApproval !== undefined
      ? validatePromotionApproval(input.promotionApproval, evaluatedAt.ms)
      : null;

  const rollbackTriggers: CanaryRollbackTriggerCode[] = [];

  if (canary.dbPoolExhaustionCount > thresholds.maxDbPoolExhaustionCount) {
    rollbackTriggers.push('DB_POOL_EXHAUSTION_BREACH');
  }
  if (
    canary.errorRateBps > thresholds.maxCanaryErrorRateBps ||
    canary.errorRateBps > baseline.errorRateBps + thresholds.maxErrorRateDeltaBps
  ) {
    rollbackTriggers.push('ERROR_RATE_SLO_BREACH');
  }
  if (canary.http5xxCount > thresholds.maxCanaryHttp5xxCount) {
    rollbackTriggers.push('HTTP_5XX_BURST_BREACH');
  }
  if (
    canary.p95LatencyMs > thresholds.maxCanaryP95LatencyMs ||
    (baseline.p95LatencyMs > 0 &&
      canary.p95LatencyMs > baseline.p95LatencyMs * thresholds.maxP95Multiplier)
  ) {
    rollbackTriggers.push('P95_LATENCY_SLO_BREACH');
  }
  if (
    canary.p99LatencyMs > thresholds.maxCanaryP99LatencyMs ||
    (baseline.p99LatencyMs > 0 &&
      canary.p99LatencyMs > baseline.p99LatencyMs * thresholds.maxP99Multiplier)
  ) {
    rollbackTriggers.push('P99_LATENCY_SLO_BREACH');
  }
  if (canary.auth401SpikeRatio >= thresholds.maxAuth401SpikeRatio) {
    rollbackTriggers.push('AUTH_401_SPIKE_BREACH');
  }

  rollbackTriggers.sort();

  const holdReasons: CanaryHoldReasonCode[] = [];
  if (
    canary.sampleSize < thresholds.minSampleSize ||
    baseline.sampleSize < thresholds.minSampleSize
  ) {
    holdReasons.push('INSUFFICIENT_SAMPLE_SIZE');
  }
  if (validatedApproval === null) {
    holdReasons.push('ADMIN_MFA_APPROVAL_REQUIRED');
  }
  holdReasons.sort();

  let verdict: CanaryDecisionVerdict;
  if (rollbackTriggers.length > 0) {
    verdict = 'AUTO_ROLLBACK';
  } else if (holdReasons.length > 0) {
    verdict = 'HOLD';
  } else {
    verdict = 'PROMOTE';
  }

  const labelString = Array.from(safeLabels.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join(',');

  const canonical = [
    deploymentId,
    serviceName,
    releaseSha,
    evaluatedAt.iso,
    verdict,
    String(baseline.sampleSize),
    String(baseline.errorRateBps),
    String(baseline.p95LatencyMs),
    String(baseline.p99LatencyMs),
    String(canary.sampleSize),
    String(canary.errorRateBps),
    String(canary.p95LatencyMs),
    String(canary.p99LatencyMs),
    String(canary.http5xxCount),
    String(canary.auth401SpikeRatio),
    String(canary.dbPoolExhaustionCount),
    rollbackTriggers.join(','),
    holdReasons.join(','),
    validatedApproval
      ? `ADMIN:${validatedApproval.makerUserId}:${validatedApproval.checkerUserId}:${validatedApproval.approvedAtUtcIso}`
      : 'NO_APPROVAL',
    labelString,
  ].join('|');

  const decisionReceiptSha256 = crypto
    .createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return Object.freeze({
    deploymentId,
    serviceName,
    releaseSha,
    evaluatedAtUtcIso: evaluatedAt.iso,
    verdict,
    shouldPromote: verdict === 'PROMOTE',
    shouldRollback: verdict === 'AUTO_ROLLBACK',
    rollbackTriggers: Object.freeze(rollbackTriggers),
    holdReasons: Object.freeze(verdict === 'AUTO_ROLLBACK' ? [] : holdReasons),
    sanitizedLabelsCount: safeLabels.size,
    decisionReceiptSha256,
  });
}
