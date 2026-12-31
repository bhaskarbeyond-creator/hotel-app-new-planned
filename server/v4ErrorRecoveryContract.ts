/**
 * AtithiOps Pack W20 — API Error Envelope, Bounded Sliding-Window Rate Limiter & Fail-Closed Timeout Guard
 *
 * Pure server-side contract utilities designed for clean HTTP handlers:
 *   1. `toSafeErrorEnvelope(err, requestId)` — maps PostgreSQL SQLSTATE codes (`23505`, `23503`,
 *      `23514`, `42501`, `53300`/`08006`) and fail-closed errors into safe client JSON without ever
 *      exposing SQL text, table names, constraint names, stack traces, or secret environment values.
 *   2. `evaluateSlidingWindowRateLimit(...)` — deterministic bounded sliding-window rate limiter
 *      with automatic expired-bucket pruning and optional bucket cap eviction.
 *   3. `withTimeoutFailClosed(fn, timeoutMs, fallbackCode)` — fail-closed `AbortController` timeout
 *      wrapper rejecting hung upstream/DB calls with explicit `503`/`504` status and never hiding errors.
 */

import crypto from 'node:crypto';

export type SafeErrorCode =
  | 'CONFLICT'
  | 'INVALID_REFERENCE'
  | 'CHECK_VIOLATION'
  | 'FORBIDDEN'
  | 'DB_UNAVAILABLE'
  | 'SERVICE_UNAVAILABLE'
  | 'GATEWAY_TIMEOUT'
  | 'BAD_REQUEST'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR'
  | (string & {});

export interface SafeErrorBody {
  ok: false;
  code: SafeErrorCode;
  error: string;
  message: string;
  requestId: string;
  retryable: boolean;
}

export interface SafeErrorEnvelope {
  status: number;
  code: SafeErrorCode;
  message: string;
  requestId: string;
  retryable: boolean;
  body: SafeErrorBody;
}

export class TimeoutFailClosedError extends Error {
  readonly status: 503 | 504;
  readonly code: SafeErrorCode;
  readonly retryable = true;
  readonly timeoutMs: number;

  constructor(code: SafeErrorCode, status: 503 | 504, timeoutMs: number) {
    super(`Upstream operation timed out after ${timeoutMs}ms`);
    this.name = 'TimeoutFailClosedError';
    this.code = code;
    this.status = status;
    this.timeoutMs = timeoutMs;
  }
}

export interface SqlstateHttpMapping {
  status: number;
  code: SafeErrorCode;
  message: string;
  retryable: boolean;
}

const SQLSTATE_MAP: Readonly<Record<string, SqlstateHttpMapping>> = Object.freeze({
  '23505': {
    status: 409,
    code: 'CONFLICT',
    message: 'A conflicting record already exists.',
    retryable: false,
  },
  '23503': {
    status: 400,
    code: 'INVALID_REFERENCE',
    message: 'The referenced resource could not be found or is invalid.',
    retryable: false,
  },
  '23514': {
    status: 422,
    code: 'CHECK_VIOLATION',
    message: 'Submitted values violate domain validation rules.',
    retryable: false,
  },
  '42501': {
    status: 403,
    code: 'FORBIDDEN',
    message: 'You do not have permission to perform this operation.',
    retryable: false,
  },
  '53300': {
    status: 503,
    code: 'DB_UNAVAILABLE',
    message: 'Service database is temporarily unavailable. Please retry shortly.',
    retryable: true,
  },
  '08006': {
    status: 503,
    code: 'DB_UNAVAILABLE',
    message: 'Service database connection was interrupted. Please retry shortly.',
    retryable: true,
  },
  '08001': {
    status: 503,
    code: 'DB_UNAVAILABLE',
    message: 'Service database is temporarily unreachable. Please retry shortly.',
    retryable: true,
  },
  '08003': {
    status: 503,
    code: 'DB_UNAVAILABLE',
    message: 'Service database connection is unavailable. Please retry shortly.',
    retryable: true,
  },
  '57P01': {
    status: 503,
    code: 'DB_UNAVAILABLE',
    message: 'Service database is temporarily restarting. Please retry shortly.',
    retryable: true,
  },
  '57014': {
    status: 504,
    code: 'GATEWAY_TIMEOUT',
    message: 'Database request timed out before completion.',
    retryable: true,
  },
});

const SAFE_EXPLICIT_CODE_MESSAGES: Readonly<Record<string, { status: number; message: string; retryable: boolean }>> =
  Object.freeze({
    CONFLICT: {
      status: 409,
      message: 'A conflicting record already exists.',
      retryable: false,
    },
    INVALID_REFERENCE: {
      status: 400,
      message: 'The referenced resource could not be found or is invalid.',
      retryable: false,
    },
    CHECK_VIOLATION: {
      status: 422,
      message: 'Submitted values violate domain validation rules.',
      retryable: false,
    },
    FORBIDDEN: {
      status: 403,
      message: 'You do not have permission to perform this operation.',
      retryable: false,
    },
    DB_UNAVAILABLE: {
      status: 503,
      message: 'Service database is temporarily unavailable. Please retry shortly.',
      retryable: true,
    },
    SERVICE_UNAVAILABLE: {
      status: 503,
      message: 'Dependent service is temporarily unavailable. Please retry shortly.',
      retryable: true,
    },
    GATEWAY_TIMEOUT: {
      status: 504,
      message: 'Request timed out waiting on upstream dependency.',
      retryable: true,
    },
    RATE_LIMITED: {
      status: 429,
      message: 'Too many requests. Please retry after the cooldown window.',
      retryable: true,
    },
  });

/**
 * Normalizes a request correlation ID strictly so untrusted headers or control characters
 * cannot pollute JSON error responses. Generates a fresh UUID when missing or invalid.
 */
export function normalizeRequestId(requestId?: unknown): string {
  if (typeof requestId === 'string') {
    const cleaned = requestId.trim();
    if (/^[A-Za-z0-9._-]{4,128}$/.test(cleaned)) {
      return cleaned;
    }
  }
  return crypto.randomUUID();
}

function buildEnvelope(
  status: number,
  code: SafeErrorCode,
  message: string,
  requestId: string,
  retryable: boolean
): SafeErrorEnvelope {
  return {
    status,
    code,
    message,
    requestId,
    retryable,
    body: {
      ok: false,
      code,
      error: message,
      message,
      requestId,
      retryable,
    },
  };
}

/**
 * Maps PostgreSQL SQLSTATE errors (`23505`, `23503`, `23514`, `42501`, `53300`, `08006`, etc.),
 * fail-closed timeouts, and arbitrary exceptions into a safe client JSON envelope.
 *
 * Security guarantee: static safe descriptions ONLY — raw `err.message`, `err.detail`,
 * `err.hint`, `err.table`, `err.constraint`, `err.query`, `err.stack`, and environment secrets
 * are NEVER forwarded into client payloads.
 */
export function toSafeErrorEnvelope(err: unknown, requestId?: unknown): SafeErrorEnvelope {
  const safeRequestId = normalizeRequestId(requestId);

  if (err instanceof TimeoutFailClosedError) {
    const safeMsg =
      err.status === 503
        ? 'Dependent service timed out and is temporarily unavailable. Please retry shortly.'
        : 'Upstream operation timed out before completion. Please retry shortly.';
    return buildEnvelope(err.status, err.code, safeMsg, safeRequestId, true);
  }

  if (err && typeof err === 'object') {
    const candidate = err as {
      code?: unknown;
      status?: unknown;
      statusCode?: unknown;
      cause?: unknown;
    };

    const pgCode =
      typeof candidate.code === 'string'
        ? candidate.code.trim().toUpperCase()
        : candidate.cause &&
            typeof candidate.cause === 'object' &&
            typeof (candidate.cause as { code?: unknown }).code === 'string'
          ? String((candidate.cause as { code: string }).code).trim().toUpperCase()
          : '';

    if (pgCode && Object.prototype.hasOwnProperty.call(SQLSTATE_MAP, pgCode)) {
      const mapped = SQLSTATE_MAP[pgCode];
      return buildEnvelope(mapped.status, mapped.code, mapped.message, safeRequestId, mapped.retryable);
    }

    if (pgCode && Object.prototype.hasOwnProperty.call(SAFE_EXPLICIT_CODE_MESSAGES, pgCode)) {
      const explicit = SAFE_EXPLICIT_CODE_MESSAGES[pgCode];
      const rawStatus =
        typeof candidate.status === 'number'
          ? candidate.status
          : typeof candidate.statusCode === 'number'
            ? candidate.statusCode
            : explicit.status;
      const clampedStatus = rawStatus >= 400 && rawStatus <= 599 ? rawStatus : explicit.status;
      return buildEnvelope(clampedStatus, pgCode, explicit.message, safeRequestId, explicit.retryable);
    }
  }

  return buildEnvelope(
    500,
    'INTERNAL_ERROR',
    'An unexpected internal error occurred. Quote requestId if escalating to support.',
    safeRequestId,
    false
  );
}

export interface SlidingWindowRateLimitInput {
  key: string;
  limit: number;
  windowMs: number;
  nowMs?: number;
  buckets?: Map<string, number[]>;
  maxBuckets?: number;
}

export interface SlidingWindowRateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

const DEFAULT_MAX_BUCKETS = 10_000;
const defaultRateLimitBuckets = new Map<string, number[]>();

/**
 * Deterministic bounded sliding-window rate limiter.
 *
 * Prunes all expired timestamps and stale buckets on every evaluation and enforces an upper
 * bucket capacity (`maxBuckets`) so attackers rotating keys cannot trigger unbounded memory growth.
 */
export function evaluateSlidingWindowRateLimit(
  input: SlidingWindowRateLimitInput
): SlidingWindowRateLimitResult {
  const buckets = input.buckets ?? defaultRateLimitBuckets;
  const nowMs =
    typeof input.nowMs === 'number' && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const windowMs =
    typeof input.windowMs === 'number' && Number.isFinite(input.windowMs) && input.windowMs > 0
      ? Math.floor(input.windowMs)
      : 60_000;
  const limit =
    typeof input.limit === 'number' && Number.isFinite(input.limit)
      ? Math.max(0, Math.floor(input.limit))
      : 0;
  const maxBuckets =
    typeof input.maxBuckets === 'number' && Number.isFinite(input.maxBuckets) && input.maxBuckets > 0
      ? Math.floor(input.maxBuckets)
      : DEFAULT_MAX_BUCKETS;
  const rawKey = typeof input.key === 'string' ? input.key.trim() : '';
  const key = rawKey.length > 0 ? rawKey.slice(0, 256) : 'anonymous';
  const cutoff = nowMs - windowMs;

  // Prune expired timestamps and drop empty buckets so stale entries never accumulate
  for (const [bucketKey, timestamps] of buckets.entries()) {
    let firstValid = 0;
    while (firstValid < timestamps.length && timestamps[firstValid] <= cutoff) {
      firstValid += 1;
    }
    if (firstValid >= timestamps.length) {
      buckets.delete(bucketKey);
    } else if (firstValid > 0) {
      buckets.set(bucketKey, timestamps.slice(firstValid));
    }
  }

  if (limit <= 0) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)),
    };
  }

  const currentHits = buckets.get(key) ?? [];
  if (currentHits.length >= limit) {
    // Refresh insertion order for active throttled key
    buckets.delete(key);
    buckets.set(key, currentHits);
    const oldestHit = currentHits[0];
    const waitMs = Math.max(1, oldestHit + windowMs - nowMs);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)),
    };
  }

  // Enforce bounded bucket cardinality before inserting a brand-new key
  if (!buckets.has(key)) {
    while (buckets.size >= maxBuckets) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  } else {
    buckets.delete(key);
  }

  const nextHits = [...currentHits, nowMs];
  buckets.set(key, nextHits);

  return {
    allowed: true,
    remaining: Math.max(0, limit - nextHits.length),
    retryAfterSec: 0,
  };
}

function resolveTimeoutStatus(fallbackCode: SafeErrorCode): 503 | 504 {
  const normalized = String(fallbackCode).toUpperCase();
  if (
    normalized === 'DB_UNAVAILABLE' ||
    normalized === 'SERVICE_UNAVAILABLE' ||
    normalized.includes('UNAVAILABLE') ||
    normalized.includes('503')
  ) {
    return 503;
  }
  return 504;
}

/**
 * Executes an async operation with a strict fail-closed timeout and `AbortSignal`.
 *
 * - Rejects immediately if `timeoutMs <= 0` or invalid.
 * - Rejects with `TimeoutFailClosedError` (`status: 503 | 504`, `code: fallbackCode`) if `fn` exceeds `timeoutMs`.
 * - Propagates underlying operational errors faithfully when `fn` rejects before the deadline (never swallows errors).
 */
export function withTimeoutFailClosed<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  fallbackCode: SafeErrorCode = 'GATEWAY_TIMEOUT'
): Promise<T> {
  const resolvedCode: SafeErrorCode =
    typeof fallbackCode === 'string' && fallbackCode.trim().length > 0
      ? fallbackCode.trim()
      : 'GATEWAY_TIMEOUT';
  const status = resolveTimeoutStatus(resolvedCode);

  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(new TimeoutFailClosedError(resolvedCode, status, 0));
  }

  const effectiveTimeoutMs = Math.floor(timeoutMs);
  const controller = new AbortController();

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      controller.abort(new TimeoutFailClosedError(resolvedCode, status, effectiveTimeoutMs));
      reject(new TimeoutFailClosedError(resolvedCode, status, effectiveTimeoutMs));
    }, effectiveTimeoutMs);

    let resultPromise: Promise<T>;
    try {
      resultPromise = Promise.resolve(fn(controller.signal));
    } catch (syncErr) {
      clearTimeout(timer);
      settled = true;
      reject(syncErr);
      return;
    }

    resultPromise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}
