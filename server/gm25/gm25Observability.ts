/**
 * AtithiOps V4 — Authoritative GM25 Structured Observability & Bounded Metrics
 * (Strict JSON Logger · CSPRNG/Validated X-Request-Id · Recursive PII/Secret Redaction
 *  · Bounded Ring-Buffer Histogram · Integer-Safe Percentiles · p95 > 100ms SLA Breach Detector)
 *
 * Security & Reliability Invariants:
 *   - Rejects CRLF / control-character / URL-encoded CRLF header injection fail-closed.
 *   - Propagates validated X-Request-Id or generates CSPRNG UUID correlation IDs (NEVER Math.random).
 *   - Wraps server/gm25/gm25PiiScrubberMiddleware.ts to redact Indian mobile, Aadhaar, PAN, email,
 *     decimal/DMS GPS, Bearer/JWT, Cookie/Set-Cookie, and extra secret key patterns recursively
 *     across messages, structured fields, Errors, and circular references.
 *   - Bounded fixed-capacity ring buffer prevents unbounded memory growth under arbitrary load.
 *   - Computes integer-safe nearest-rank p50 / p95 / p99 latencies and detects p95 > 100ms SLA breaches.
 *   - Builds frozen, read-only, deterministic /api/v1/gm25/metrics snapshots with zero PII or secrets.
 */

import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { scrubGm25Payload, scrubGm25Text } from './gm25PiiScrubberMiddleware';

export const DEFAULT_HISTOGRAM_MAX_SIZE = 1024;
export const ABSOLUTE_HISTOGRAM_MAX_SIZE = 100_000;
export const DEFAULT_SLA_P95_THRESHOLD_MS = 100;
export const DEFAULT_MAX_ROUTE_BUCKETS = 64;

export type Gm25LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type CorrelationIdErrorCode =
  | 'CRLF_INJECTION_REJECTED'
  | 'INVALID_CORRELATION_ID';

export class Gm25ObservabilityError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'Gm25ObservabilityError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const VALID_CORRELATION_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const CONTROL_OR_CRLF_RE = /[\r\n\0\x00-\x1f\x7f]/;
const ENCODED_CRLF_RE = /%(?:0d|0a|00)/i;

// Additional secret / credential token patterns layered safely with gm25PiiScrubberMiddleware
const EXTRA_SECRET_VALUE_RE =
  /\b(?:whsec_[A-Za-z0-9_-]{8,}|rzp_(?:live|test)_[A-Za-z0-9]{6,}|sk_(?:live|test)_[A-Za-z0-9]{8,}|postgres(?:ql)?:\/\/[^\s"'`]+|AIza[0-9A-Za-z_-]{20,})\b/gi;
const EXTRA_SENSITIVE_KEY_RE =
  /^(?:x-csrf-token|csrfToken|x-razorpay-signature|webhookSecret|webhook_secret|hmacSecret|hmac_secret|signingKey|signing_key|rateLimitSalt|rate_limit_salt|databaseUrl|database_url|connectionString|connection_string|bearerToken|bearer_token|sessionToken|session_token|credentials)$/i;

/**
 * Generates a CSPRNG correlation ID suitable for X-Request-Id propagation.
 */
export function generateCorrelationId(): string {
  return `req_${randomUUID()}`;
}

export type CorrelationValidationResult =
  | { readonly valid: true; readonly correlationId: string }
  | { readonly valid: false; readonly code: CorrelationIdErrorCode; readonly reason: string };

/**
 * Validates an untrusted X-Request-Id header strictly, rejecting CRLF / control-char
 * injection and malformed formats fail-closed.
 */
export function validateCorrelationId(raw: unknown): CorrelationValidationResult {
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && (CONTROL_OR_CRLF_RE.test(item) || ENCODED_CRLF_RE.test(item))) {
        return {
          valid: false,
          code: 'CRLF_INJECTION_REJECTED',
          reason: 'Rejected CRLF or control characters in multi-value X-Request-Id header.',
        };
      }
    }
    return {
      valid: false,
      code: 'INVALID_CORRELATION_ID',
      reason: 'Duplicate X-Request-Id headers are rejected fail-closed.',
    };
  }

  if (typeof raw !== 'string') {
    return {
      valid: false,
      code: 'INVALID_CORRELATION_ID',
      reason: 'X-Request-Id header must be a string.',
    };
  }

  if (CONTROL_OR_CRLF_RE.test(raw) || ENCODED_CRLF_RE.test(raw)) {
    return {
      valid: false,
      code: 'CRLF_INJECTION_REJECTED',
      reason: 'Rejected CRLF or control-character sequence in X-Request-Id header.',
    };
  }

  const trimmed = raw.trim();
  if (trimmed !== raw || !VALID_CORRELATION_ID_RE.test(trimmed)) {
    return {
      valid: false,
      code: 'INVALID_CORRELATION_ID',
      reason: 'X-Request-Id must be 8-128 characters matching [A-Za-z0-9._:-] with no whitespace.',
    };
  }

  return { valid: true, correlationId: trimmed };
}

/**
 * Resolves a validated correlation ID from incoming request headers or generates one via CSPRNG.
 * Rejects CRLF / malformed X-Request-Id fail-closed by throwing Gm25ObservabilityError.
 */
export function resolveRequestCorrelationId(
  headers: Record<string, string | string[] | undefined>,
  options: { generate?: () => string } = {}
): { correlationId: string; generated: boolean } {
  let rawHeader: string | string[] | undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'x-request-id') {
      if (rawHeader !== undefined) {
        throw new Gm25ObservabilityError(
          'INVALID_CORRELATION_ID',
          'Duplicate X-Request-Id header is not permitted.',
          400
        );
      }
      rawHeader = value;
    }
  }

  if (rawHeader === undefined || (typeof rawHeader === 'string' && rawHeader.length === 0)) {
    const id = (options.generate ?? generateCorrelationId)();
    const check = validateCorrelationId(id);
    if (!check.valid) {
      throw new Gm25ObservabilityError(check.code, check.reason, 400);
    }
    return { correlationId: check.correlationId, generated: true };
  }

  const validation = validateCorrelationId(rawHeader);
  if (!validation.valid) {
    throw new Gm25ObservabilityError(validation.code, validation.reason, 400);
  }

  return { correlationId: validation.correlationId, generated: false };
}

function scrubExtraSecretsDeep<T>(value: T, seen: WeakSet<object> = new WeakSet()): T {
  if (typeof value === 'string') {
    return value.replace(EXTRA_SECRET_VALUE_RE, '[REDACTED_SECRET]') as unknown as T;
  }
  if (typeof value === 'bigint') {
    return value.toString(10) as unknown as T;
  }
  if (
    value === null ||
    value === undefined ||
    typeof value !== 'object' ||
    value instanceof Date ||
    value instanceof RegExp
  ) {
    return value;
  }
  const obj = value as unknown as object;
  if (seen.has(obj)) {
    return '[Circular]' as unknown as T;
  }
  seen.add(obj);

  if (Array.isArray(value)) {
    return value.map((item) => scrubExtraSecretsDeep(item, seen)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (EXTRA_SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
      continue;
    }
    out[k] = scrubExtraSecretsDeep(v, seen);
  }
  return out as T;
}

/**
 * Recursively scrubs strings, nested objects, arrays, Errors, BigInt values, and circular
 * graphs for logs and metrics. Wraps server/gm25/gm25PiiScrubberMiddleware.ts cleanly.
 */
export function sanitizeObservabilityValue<T>(value: T): T {
  const firstPass = scrubGm25Payload(value);
  return scrubExtraSecretsDeep(firstPass);
}

export function sanitizeObservabilityText(text: string): string {
  return scrubGm25Text(text).replace(EXTRA_SECRET_VALUE_RE, '[REDACTED_SECRET]');
}

export interface StructuredLogRecord {
  readonly timestamp: string;
  readonly level: Gm25LogLevel;
  readonly service: string;
  readonly correlationId: string;
  readonly event: string;
  readonly message: string;
  readonly fields?: Record<string, unknown>;
  readonly error?: unknown;
}

export interface StructuredLoggerOptions {
  readonly service?: string;
  readonly correlationId?: string;
  readonly sink?: (jsonLine: string, record: StructuredLogRecord) => void;
  readonly nowMs?: () => number;
}

export interface StructuredLogger {
  readonly correlationId: string;
  log(
    level: Gm25LogLevel,
    event: string,
    message: string,
    fields?: Record<string, unknown>,
    err?: unknown
  ): StructuredLogRecord;
  debug(event: string, message: string, fields?: Record<string, unknown>): StructuredLogRecord;
  info(event: string, message: string, fields?: Record<string, unknown>): StructuredLogRecord;
  warn(event: string, message: string, fields?: Record<string, unknown>, err?: unknown): StructuredLogRecord;
  error(event: string, message: string, err?: unknown, fields?: Record<string, unknown>): StructuredLogRecord;
  withCorrelation(correlationId: string): StructuredLogger;
  forRequestHeaders(headers: Record<string, string | string[] | undefined>): StructuredLogger;
}

function defaultLogSink(jsonLine: string): void {
  process.stdout.write(`${jsonLine}\n`);
}

function sanitizeEventOrServiceToken(raw: string, fallback: string): string {
  const scrubbed = sanitizeObservabilityText(String(raw ?? ''))
    .replace(/[\r\n\0\x00-\x1f\x7f]/g, '_')
    .trim();
  return scrubbed.length > 0 ? scrubbed : fallback;
}

/**
 * Creates a fail-closed, recursive PII/secret-scrubbing structured JSON logger
 * with deterministic request correlation ID propagation.
 */
export function createGm25StructuredLogger(
  options: StructuredLoggerOptions = {}
): StructuredLogger {
  const service = sanitizeEventOrServiceToken(options.service ?? 'atithiops-gm25', 'atithiops-gm25');
  const sink = options.sink ?? defaultLogSink;
  const nowMs = options.nowMs ?? (() => Date.now());

  let activeCorrelationId: string;
  if (options.correlationId !== undefined) {
    const check = validateCorrelationId(options.correlationId);
    if (!check.valid) {
      throw new Gm25ObservabilityError(check.code, check.reason, 400);
    }
    activeCorrelationId = check.correlationId;
  } else {
    activeCorrelationId = generateCorrelationId();
  }

  const logger: StructuredLogger = {
    correlationId: activeCorrelationId,

    log(level, event, message, fields, err) {
      const scrubbedMessage = sanitizeObservabilityText(String(message ?? ''));
      const scrubbedEvent = sanitizeEventOrServiceToken(event, 'GM25_EVENT');

      let scrubbedFields: Record<string, unknown> | undefined;
      if (fields !== undefined && fields !== null) {
        const sanitized = sanitizeObservabilityValue(fields);
        if (typeof sanitized === 'object' && !Array.isArray(sanitized)) {
          scrubbedFields = sanitized as Record<string, unknown>;
        }
      }

      const scrubbedError = err !== undefined ? sanitizeObservabilityValue(err) : undefined;

      const record: StructuredLogRecord = {
        timestamp: new Date(nowMs()).toISOString(),
        level,
        service,
        correlationId: activeCorrelationId,
        event: scrubbedEvent,
        message: scrubbedMessage,
        ...(scrubbedFields !== undefined ? { fields: scrubbedFields } : {}),
        ...(scrubbedError !== undefined ? { error: scrubbedError } : {}),
      };

      const jsonLine = JSON.stringify(record);
      sink(jsonLine, record);
      return record;
    },

    debug(event, message, fields) {
      return logger.log('debug', event, message, fields);
    },

    info(event, message, fields) {
      return logger.log('info', event, message, fields);
    },

    warn(event, message, fields, err) {
      return logger.log('warn', event, message, fields, err);
    },

    error(event, message, err, fields) {
      return logger.log('error', event, message, fields, err);
    },

    withCorrelation(correlationId: string) {
      return createGm25StructuredLogger({
        service,
        correlationId,
        sink,
        nowMs,
      });
    },

    forRequestHeaders(headers: Record<string, string | string[] | undefined>) {
      const { correlationId } = resolveRequestCorrelationId(headers);
      return createGm25StructuredLogger({
        service,
        correlationId,
        sink,
        nowMs,
      });
    },
  };

  return logger;
}

export interface PercentileSnapshot {
  readonly maxSize: number;
  readonly retainedSamples: number;
  readonly totalRecorded: number;
  readonly evictedCount: number;
  readonly minMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
}

/**
 * Computes integer-safe nearest-rank index in `[0, n - 1]` using exact integer arithmetic
 * (`ceil(pct * n / 100) - 1 = floor((pct * n + 99) / 100) - 1`), preventing IEEE-754
 * fractional boundary drift such as `0.95 * 100`.
 */
export function nearestRankIndex(sampleCount: number, percentile: 50 | 95 | 99): number {
  if (!Number.isInteger(sampleCount) || sampleCount <= 0) {
    return 0;
  }
  const rank = Math.floor((percentile * sampleCount + 99) / 100);
  const idx = rank - 1;
  if (idx < 0) return 0;
  if (idx >= sampleCount) return sampleCount - 1;
  return idx;
}

/**
 * Fixed-capacity circular ring buffer for request latencies.
 * Allocates a fixed Int32Array/Float64Array up front — ZERO unbounded memory growth.
 */
export class BoundedLatencyHistogram {
  public readonly maxSize: number;
  private readonly ring: Float64Array;
  private writeCursor = 0;
  private retained = 0;
  private totalCount = 0;
  private evicted = 0;

  constructor(maxSize: number = DEFAULT_HISTOGRAM_MAX_SIZE) {
    if (!Number.isInteger(maxSize) || maxSize < 1 || maxSize > ABSOLUTE_HISTOGRAM_MAX_SIZE) {
      throw new Gm25ObservabilityError(
        'INVALID_HISTOGRAM_SIZE',
        `Histogram maxSize must be an integer between 1 and ${ABSOLUTE_HISTOGRAM_MAX_SIZE}.`,
        400
      );
    }
    this.maxSize = maxSize;
    this.ring = new Float64Array(maxSize);
  }

  public record(latencyMs: number): void {
    if (typeof latencyMs !== 'number' || !Number.isFinite(latencyMs) || latencyMs < 0) {
      throw new Gm25ObservabilityError(
        'INVALID_LATENCY_SAMPLE',
        'Latency sample must be a finite non-negative number in milliseconds.',
        400
      );
    }

    // Store sub-millisecond inputs cleanly while snapping exact integer millisecond inputs accurately
    const safeSample = Math.round(latencyMs * 1000) / 1000;
    this.ring[this.writeCursor] = safeSample;
    this.writeCursor = (this.writeCursor + 1) % this.maxSize;
    this.totalCount += 1;
    if (this.retained < this.maxSize) {
      this.retained += 1;
    } else {
      this.evicted += 1;
    }
  }

  public getSnapshot(): PercentileSnapshot {
    if (this.retained === 0) {
      return Object.freeze({
        maxSize: this.maxSize,
        retainedSamples: 0,
        totalRecorded: this.totalCount,
        evictedCount: this.evicted,
        minMs: 0,
        p50Ms: 0,
        p95Ms: 0,
        p99Ms: 0,
        maxMs: 0,
      });
    }

    const sorted = Array.from(this.ring.subarray(0, this.retained)).sort((a, b) => a - b);
    const n = sorted.length;

    return Object.freeze({
      maxSize: this.maxSize,
      retainedSamples: n,
      totalRecorded: this.totalCount,
      evictedCount: this.evicted,
      minMs: sorted[0],
      p50Ms: sorted[nearestRankIndex(n, 50)],
      p95Ms: sorted[nearestRankIndex(n, 95)],
      p99Ms: sorted[nearestRankIndex(n, 99)],
      maxMs: sorted[n - 1],
    });
  }
}

export interface SlaBreachEvaluation {
  readonly slaBreached: boolean;
  readonly severity: 'OK' | 'WARN_SLA_P95_BREACH';
  readonly thresholdMs: number;
  readonly observedP95Ms: number;
  readonly breachDeltaMs: number;
  readonly sampleCount: number;
}

/**
 * Evaluates whether p95 exceeds the SLA threshold (strictly `p95Ms > thresholdMs`, default 100ms).
 */
export function evaluateSlaP95(
  snapshot: PercentileSnapshot,
  thresholdMs: number = DEFAULT_SLA_P95_THRESHOLD_MS
): SlaBreachEvaluation {
  if (!Number.isFinite(thresholdMs) || thresholdMs <= 0) {
    throw new Gm25ObservabilityError(
      'INVALID_SLA_THRESHOLD',
      'SLA p95 threshold must be a positive finite number.',
      400
    );
  }

  const breached = snapshot.retainedSamples > 0 && snapshot.p95Ms > thresholdMs;
  const delta = breached
    ? Math.round((snapshot.p95Ms - thresholdMs) * 1000) / 1000
    : 0;

  return Object.freeze({
    slaBreached: breached,
    severity: breached ? 'WARN_SLA_P95_BREACH' : 'OK',
    thresholdMs,
    observedP95Ms: snapshot.p95Ms,
    breachDeltaMs: delta,
    sampleCount: snapshot.retainedSamples,
  });
}

export interface RouteMetricsSummary {
  readonly route: string;
  readonly requests: number;
  readonly errors: number;
  readonly p95Ms: number;
}

export interface Gm25MetricsSnapshot {
  readonly service: string;
  readonly endpoint: '/api/v1/gm25/metrics';
  readonly readOnly: true;
  readonly generatedAtIso: string;
  readonly requests: {
    readonly total: number;
    readonly ok2xx: number;
    readonly clientError4xx: number;
    readonly serverError5xx: number;
  };
  readonly histogram: PercentileSnapshot;
  readonly sla: SlaBreachEvaluation & {
    readonly breachEventsCount: number;
  };
  readonly routes: readonly RouteMetricsSummary[];
}

export interface ObservabilityCollectorOptions {
  readonly service?: string;
  readonly maxHistogramSize?: number;
  readonly maxRouteBuckets?: number;
  readonly slaP95ThresholdMs?: number;
  readonly logger?: StructuredLogger;
  readonly nowMs?: () => number;
}

function normalizeRouteKey(rawRoute: string): string {
  const withoutQuery = String(rawRoute ?? '/').split('?')[0] ?? '/';
  const scrubbed = sanitizeObservabilityText(withoutQuery)
    .replace(/[\r\n\0\x00-\x1f\x7f]/g, '')
    .trim();
  if (!scrubbed) {
    return '/';
  }
  return scrubbed.slice(0, 96);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

export interface ObservabilityCollector {
  readonly logger: StructuredLogger;
  readonly histogram: BoundedLatencyHistogram;
  recordObservation(params: {
    route: string;
    statusCode: number;
    latencyMs: number;
    correlationId?: string;
  }): SlaBreachEvaluation;
  evaluateCurrentSla(): SlaBreachEvaluation;
  buildMetricsSnapshot(): Gm25MetricsSnapshot;
}

/**
 * Unified bounded GM25 observability collector tracking HTTP counts, bounded p50/p95/p99
 * latency percentiles, p95 > 100ms SLA breaches, and zero-PII/zero-secret snapshots.
 */
export function createGm25ObservabilityCollector(
  options: ObservabilityCollectorOptions = {}
): ObservabilityCollector {
  const service = sanitizeEventOrServiceToken(options.service ?? 'atithiops-gm25', 'atithiops-gm25');
  const nowMs = options.nowMs ?? (() => Date.now());
  const logger =
    options.logger ??
    createGm25StructuredLogger({
      service,
      nowMs,
      sink: () => {
        // Silent default sink unless caller provides a log stream to avoid stdout noise
      },
    });
  const histogram = new BoundedLatencyHistogram(
    options.maxHistogramSize ?? DEFAULT_HISTOGRAM_MAX_SIZE
  );
  const slaThresholdMs = options.slaP95ThresholdMs ?? DEFAULT_SLA_P95_THRESHOLD_MS;
  const maxRouteBuckets = options.maxRouteBuckets ?? DEFAULT_MAX_ROUTE_BUCKETS;
  const routeHistogramSize = Math.min(256, histogram.maxSize);

  let total = 0;
  let ok2xx = 0;
  let clientError4xx = 0;
  let serverError5xx = 0;
  let breachEventsCount = 0;

  const routeMap = new Map<
    string,
    { requests: number; errors: number; histogram: BoundedLatencyHistogram }
  >();

  return {
    logger,
    histogram,

    recordObservation(params) {
      if (!Number.isInteger(params.statusCode) || params.statusCode < 100 || params.statusCode > 599) {
        throw new Gm25ObservabilityError(
          'INVALID_STATUS_CODE',
          'HTTP statusCode must be an integer between 100 and 599.',
          400
        );
      }

      histogram.record(params.latencyMs);
      total += 1;
      if (params.statusCode >= 200 && params.statusCode < 400) {
        ok2xx += 1;
      } else if (params.statusCode >= 400 && params.statusCode < 500) {
        clientError4xx += 1;
      } else if (params.statusCode >= 500) {
        serverError5xx += 1;
      }

      const rawNormalized = normalizeRouteKey(params.route);
      const bucketKey =
        routeMap.has(rawNormalized) || routeMap.size < maxRouteBuckets
          ? rawNormalized
          : 'OTHER';

      let bucket = routeMap.get(bucketKey);
      if (!bucket) {
        bucket = {
          requests: 0,
          errors: 0,
          histogram: new BoundedLatencyHistogram(routeHistogramSize),
        };
        routeMap.set(bucketKey, bucket);
      }
      bucket.requests += 1;
      if (params.statusCode >= 400) {
        bucket.errors += 1;
      }
      bucket.histogram.record(params.latencyMs);

      const snapshot = histogram.getSnapshot();
      const sla = evaluateSlaP95(snapshot, slaThresholdMs);
      if (sla.slaBreached) {
        breachEventsCount += 1;
        const activeLogger = params.correlationId
          ? logger.withCorrelation(params.correlationId)
          : logger;
        activeLogger.warn('GM25_SLA_P95_BREACH', 'p95 latency exceeded SLA threshold.', {
          route: bucketKey,
          thresholdMs: sla.thresholdMs,
          observedP95Ms: sla.observedP95Ms,
          breachDeltaMs: sla.breachDeltaMs,
          severity: sla.severity,
          sampleCount: sla.sampleCount,
        });
      }

      return sla;
    },

    evaluateCurrentSla() {
      return evaluateSlaP95(histogram.getSnapshot(), slaThresholdMs);
    },

    buildMetricsSnapshot() {
      const histSnap = histogram.getSnapshot();
      const sla = evaluateSlaP95(histSnap, slaThresholdMs);

      const routes: RouteMetricsSummary[] = Array.from(routeMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([route, stats]) => ({
          route: sanitizeObservabilityText(route),
          requests: stats.requests,
          errors: stats.errors,
          p95Ms: stats.histogram.getSnapshot().p95Ms,
        }));

      const rawSnapshot: Gm25MetricsSnapshot = {
        service,
        endpoint: '/api/v1/gm25/metrics',
        readOnly: true,
        generatedAtIso: new Date(nowMs()).toISOString(),
        requests: {
          total,
          ok2xx,
          clientError4xx,
          serverError5xx,
        },
        histogram: histSnap,
        sla: {
          ...sla,
          breachEventsCount,
        },
        routes,
      };

      const scrubbed = sanitizeObservabilityValue(rawSnapshot);
      return deepFreeze(scrubbed);
    },
  };
}

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  if (!res.headersSent) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(payload));
  }
}

/**
 * Read-only HTTP handler for `GET /api/v1/gm25/metrics` with X-Request-Id propagation
 * and fail-closed CRLF header rejection. Returns `false` if path does not match.
 */
export function handleGm25MetricsRequest(
  req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
  res: ServerResponse,
  collector: ObservabilityCollector
): boolean {
  const pathname = (req.url ?? '').split('?')[0] ?? '';
  if (pathname !== '/api/v1/gm25/metrics') {
    return false;
  }

  let correlationId: string;
  try {
    correlationId = resolveRequestCorrelationId(req.headers ?? {}).correlationId;
  } catch (err) {
    const code = err instanceof Gm25ObservabilityError ? err.code : 'INVALID_CORRELATION_ID';
    sendJson(res, 400, {
      error: code,
      message: 'Invalid or unsafe X-Request-Id header.',
    });
    return true;
  }

  res.setHeader('X-Request-Id', correlationId);

  if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
    sendJson(res, 405, {
      error: 'METHOD_NOT_ALLOWED',
      message: 'GET required for read-only metrics endpoint.',
    });
    return true;
  }

  const snapshot = collector.buildMetricsSnapshot();
  sendJson(res, 200, snapshot as unknown as Record<string, unknown>);
  return true;
}
