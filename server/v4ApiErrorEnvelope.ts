/**
 * AtithiOps V4 — Unified Fail-Closed HTTP API Error Mapper & Envelope
 *
 * Security & Privacy Invariants:
 *   1. Emits STRICT minimal 4-field JSON envelope ONLY:
 *      `{ ok: false, code, requestId, retryable }`
 *   2. ZERO SQL text, table/column/constraint names, driver hints, file paths,
 *      stack traces, credentials, or PII ever appear in HTTP responses.
 *   3. Translates PostgreSQL SQLSTATE codes deterministically:
 *      - 23505 -> 409 RESOURCE_CONFLICT (retryable: false)
 *      - 23503 -> 409 FOREIGN_KEY_CONFLICT (on delete/restrict) or 422 INVALID_REFERENCE
 *      - 23502 -> 422 MISSING_REQUIRED_FIELD (retryable: false)
 *      - 23514 -> 422 CHECK_CONSTRAINT_VIOLATION (retryable: false)
 *      - 22P02 -> 400 INVALID_INPUT_FORMAT (retryable: false)
 *      - 42501 -> 403 FORBIDDEN_ACCESS (retryable: false)
 *      - 40001 -> 409 SERIALIZATION_CONFLICT (retryable: true)
 *      - 40P01 -> 409 DEADLOCK_CONFLICT (retryable: true)
 *      - 57014 -> 503 QUERY_TIMEOUT (retryable: true)
 *   4. Unknown / arbitrary runtime errors ALWAYS fail closed to:
 *      `500 { ok: false, code: 'INTERNAL_ERROR', requestId, retryable: false }`.
 */

import crypto from 'node:crypto';
import type { ServerResponse } from 'node:http';

export interface ApiErrorEnvelope {
  readonly ok: false;
  readonly code: string;
  readonly requestId: string;
  readonly retryable: boolean;
}

export interface MappedHttpError {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: ApiErrorEnvelope;
}

export interface MapErrorOptions {
  readonly requestId?: string | readonly string[] | null;
  readonly operation?: 'READ' | 'INSERT' | 'UPDATE' | 'DELETE';
  readonly fallbackRequestIdGenerator?: () => string;
}

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const SAFE_DOMAIN_CODE_RE = /^[A-Z][A-Z0-9_]{2,63}$/;
const PG_SQLSTATE_RE = /^[0-9A-Z]{5}$/;

const VALID_CLIENT_OR_GATEWAY_STATUSES = new Set<number>([
  400, 401, 403, 404, 405, 409, 410, 412, 413, 415, 422, 423, 428, 429, 502, 503, 504,
]);

const RETRYABLE_HTTP_STATUSES = new Set<number>([429, 502, 503, 504]);

const MAX_CAUSE_DEPTH = 5;

const INTERNAL_DOMAIN_ERROR_BRAND = Symbol.for('atithiops.v4.ApiDomainError');

export class ApiDomainError extends Error {
  readonly [INTERNAL_DOMAIN_ERROR_BRAND] = true;
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  override readonly cause?: unknown;

  constructor(options: {
    status: number;
    code: string;
    message?: string;
    retryable?: boolean;
    cause?: unknown;
  }) {
    const safeCode = SAFE_DOMAIN_CODE_RE.test(options.code)
      ? options.code
      : 'DOMAIN_ERROR';
    super(options.message ?? safeCode);
    this.name = 'ApiDomainError';
    this.status = VALID_CLIENT_OR_GATEWAY_STATUSES.has(options.status)
      ? options.status
      : 500;
    this.code = this.status === 500 ? 'INTERNAL_ERROR' : safeCode;
    this.retryable =
      typeof options.retryable === 'boolean'
        ? options.retryable
        : RETRYABLE_HTTP_STATUSES.has(this.status);
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export function isApiDomainError(err: unknown): err is ApiDomainError {
  if (err instanceof ApiDomainError) return true;
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as Record<symbol, unknown>)[INTERNAL_DOMAIN_ERROR_BRAND] === true
  );
}

/**
 * Validates an incoming request correlation ID or generates a fresh CSPRNG `req_*` ID.
 * Rejects CRLF, whitespace, encoded control sequences, or duplicate arrays fail-closed.
 */
export function resolveSafeRequestId(
  rawRequestId?: string | readonly string[] | null,
  generator?: () => string
): string {
  if (typeof rawRequestId === 'string') {
    const trimmed = rawRequestId.trim();
    if (
      SAFE_REQUEST_ID_RE.test(trimmed) &&
      !/[\r\n\0]/.test(trimmed) &&
      !/(?:%0d|%0a|%00)/i.test(trimmed)
    ) {
      return trimmed;
    }
  }
  if (typeof generator === 'function') {
    const generated = generator().trim();
    if (SAFE_REQUEST_ID_RE.test(generated)) {
      return generated;
    }
  }
  return `req_${crypto.randomBytes(12).toString('hex')}`;
}

interface SqlStateSpec {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
}

const STATIC_SQLSTATE_MAP: Readonly<Record<string, SqlStateSpec>> = Object.freeze({
  // Integrity constraint violations
  '23505': { status: 409, code: 'RESOURCE_CONFLICT', retryable: false },
  '23502': { status: 422, code: 'MISSING_REQUIRED_FIELD', retryable: false },
  '23514': { status: 422, code: 'CHECK_CONSTRAINT_VIOLATION', retryable: false },
  '23P01': { status: 409, code: 'EXCLUSION_CONFLICT', retryable: false },

  // Data exception / malformed parameter representation
  '22P02': { status: 400, code: 'INVALID_INPUT_FORMAT', retryable: false },
  '22001': { status: 400, code: 'INPUT_TOO_LONG', retryable: false },
  '22003': { status: 400, code: 'NUMERIC_OUT_OF_RANGE', retryable: false },
  '22007': { status: 400, code: 'INVALID_DATETIME_FORMAT', retryable: false },

  // RLS / RBAC privilege rejection
  '42501': { status: 403, code: 'FORBIDDEN_ACCESS', retryable: false },

  // Serializable / Deadlock transaction contention (safe to retry)
  '40001': { status: 409, code: 'SERIALIZATION_CONFLICT', retryable: true },
  '40P01': { status: 409, code: 'DEADLOCK_CONFLICT', retryable: true },

  // Statement timeout / cancellation / connection saturation / shutdown
  '57014': { status: 503, code: 'QUERY_TIMEOUT', retryable: true },
  '53300': { status: 503, code: 'SERVICE_BUSY', retryable: true },
  '57P01': { status: 503, code: 'SERVICE_UNAVAILABLE', retryable: true },
  '57P02': { status: 503, code: 'SERVICE_UNAVAILABLE', retryable: true },
  '57P03': { status: 503, code: 'SERVICE_UNAVAILABLE', retryable: true },
  '08001': { status: 503, code: 'DB_UNAVAILABLE', retryable: true },
  '08003': { status: 503, code: 'DB_UNAVAILABLE', retryable: true },
  '08006': { status: 503, code: 'DB_UNAVAILABLE', retryable: true },
});

const TRANSIENT_NETWORK_ERROR_CODES = new Set<string>([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const KNOWN_TEXT_DOMAIN_SIGNALS: Readonly<Record<string, SqlStateSpec>> = Object.freeze({
  DB_UNCONFIGURED: { status: 503, code: 'DB_UNCONFIGURED', retryable: true },
  DATABASE_URL_REQUIRED: { status: 503, code: 'DB_UNCONFIGURED', retryable: true },
  PG_HEALTH_TIMEOUT: { status: 503, code: 'QUERY_TIMEOUT', retryable: true },
  INVALID_TENANT_ID: { status: 400, code: 'INVALID_TENANT_ID', retryable: false },
  PAYLOAD_TOO_LARGE: { status: 413, code: 'PAYLOAD_TOO_LARGE', retryable: false },
  CSRF_REJECTED: { status: 403, code: 'CSRF_REJECTED', retryable: false },
  ORIGIN_FORBIDDEN: { status: 403, code: 'ORIGIN_FORBIDDEN', retryable: false },
  SELF_LOCKOUT_PREVENTED: { status: 422, code: 'SELF_LOCKOUT_PREVENTED', retryable: false },
  WORKER_FEE_MUST_BE_ZERO: { status: 422, code: 'WORKER_FEE_FORBIDDEN', retryable: false },
});

function mapSqlState(
  sqlState: string,
  errObj: Record<string, unknown>,
  options?: MapErrorOptions
): SqlStateSpec | null {
  if (sqlState === '23503') {
    const detail = typeof errObj.detail === 'string' ? errObj.detail : '';
    const isDeleteConflict =
      options?.operation === 'DELETE' || /is still referenced/i.test(detail);
    return isDeleteConflict
      ? { status: 409, code: 'FOREIGN_KEY_CONFLICT', retryable: false }
      : { status: 422, code: 'INVALID_REFERENCE', retryable: false };
  }
  return STATIC_SQLSTATE_MAP[sqlState] ?? null;
}

function tryMapSingleErrorObject(
  err: unknown,
  options?: MapErrorOptions
): SqlStateSpec | null {
  if (!err || typeof err !== 'object') return null;
  const obj = err as Record<string, unknown>;

  // 1. Explicit ApiDomainError instance
  if (isApiDomainError(err)) {
    return {
      status: err.status,
      code: err.code,
      retryable: err.retryable,
    };
  }

  // 2. PostgreSQL SQLSTATE code (must be checked BEFORE generic status/code)
  const rawCode = typeof obj.code === 'string' ? obj.code.trim().toUpperCase() : '';
  if (PG_SQLSTATE_RE.test(rawCode)) {
    const mappedPg = mapSqlState(rawCode, obj, options);
    if (mappedPg) return mappedPg;
  }

  // 3. Transient socket/driver network failures
  if (TRANSIENT_NETWORK_ERROR_CODES.has(rawCode)) {
    return { status: 503, code: 'SERVICE_UNAVAILABLE', retryable: true };
  }

  // 4. Structural AtithiOps domain error (e.g. Gm25PgRepositoryError, ProductApiError, etc.)
  // Requires explicit valid HTTP status (4xx/502-504) AND clean uppercase SAFE_DOMAIN_CODE_RE.
  const rawStatus =
    typeof obj.status === 'number'
      ? obj.status
      : typeof obj.statusCode === 'number'
        ? obj.statusCode
        : undefined;

  if (
    rawStatus !== undefined &&
    Number.isInteger(rawStatus) &&
    VALID_CLIENT_OR_GATEWAY_STATUSES.has(rawStatus) &&
    SAFE_DOMAIN_CODE_RE.test(rawCode)
  ) {
    const retryable =
      typeof obj.retryable === 'boolean'
        ? obj.retryable
        : RETRYABLE_HTTP_STATUSES.has(rawStatus);
    return {
      status: rawStatus,
      code: rawCode,
      retryable,
    };
  }

  // 5. Well-known fail-closed symbolic domain signals thrown via plain Error(CODE)
  if (err instanceof Error && typeof err.message === 'string') {
    const exactMsg = err.message.trim();
    if (Object.prototype.hasOwnProperty.call(KNOWN_TEXT_DOMAIN_SIGNALS, exactMsg)) {
      return KNOWN_TEXT_DOMAIN_SIGNALS[exactMsg];
    }
  }
  if (rawCode && Object.prototype.hasOwnProperty.call(KNOWN_TEXT_DOMAIN_SIGNALS, rawCode)) {
    return KNOWN_TEXT_DOMAIN_SIGNALS[rawCode];
  }

  return null;
}

/**
 * Maps any PostgreSQL driver error, domain error, or unknown exception into a strict
 * 4-field JSON envelope `{ ok: false, code, requestId, retryable }` with ZERO leakage
 * of SQL text, table/column/constraint identifiers, stack traces, or PII.
 */
export function mapErrorToHttpEnvelope(
  err: unknown,
  options?: MapErrorOptions
): MappedHttpError {
  const requestId = resolveSafeRequestId(
    options?.requestId,
    options?.fallbackRequestIdGenerator
  );

  let matched: SqlStateSpec | null = null;
  let current: unknown = err;
  const visited = new WeakSet<object>();

  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current !== null && current !== undefined; depth += 1) {
    if (typeof current === 'object') {
      if (visited.has(current)) break;
      visited.add(current);
    }
    matched = tryMapSingleErrorObject(current, options);
    if (matched) break;

    if (typeof current === 'object' && 'cause' in current) {
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }

  const finalSpec: SqlStateSpec = matched ?? {
    status: 500,
    code: 'INTERNAL_ERROR',
    retryable: false,
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-Request-Id': requestId,
    ...(finalSpec.retryable ? { 'Retry-After': '1' } : {}),
  };

  return {
    status: finalSpec.status,
    headers,
    body: {
      ok: false,
      code: finalSpec.code,
      requestId,
      retryable: finalSpec.retryable,
    },
  };
}

/**
 * Serializes and writes the mapped error envelope onto a Node `ServerResponse`.
 */
export function writeApiErrorResponse(
  res: ServerResponse,
  err: unknown,
  options?: MapErrorOptions
): MappedHttpError {
  const mapped = mapErrorToHttpEnvelope(err, options);
  const payload = JSON.stringify(mapped.body);
  res.writeHead(mapped.status, {
    ...mapped.headers,
    'Content-Length': String(Buffer.byteLength(payload, 'utf8')),
  });
  res.end(payload);
  return mapped;
}
