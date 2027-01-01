/**
 * AtithiOps V4 — Reserve-First Idempotency Guard Middleware & PostgreSQL Store
 *
 * Security & Concurrency Invariants:
 *   1. Reserve-first protocol (`INSERT ... ON CONFLICT DO NOTHING`) closes TOCTOU
 *      check-then-insert double-execution races completely.
 *   2. Strict 5-part composite scope: `(tenantId, actorId, method, path, idempotencyKey)`.
 *      Different tenants, actors, HTTP methods, or paths NEVER collide or leak responses.
 *   3. Canonical SHA-256 payload digest binding:
 *      - Concurrent in-flight request with identical payload -> `409 IDEMPOTENCY_IN_FLIGHT`
 *      - Any request (in-flight or completed) with different payload -> `409 IDEMPOTENCY_CONFLICT`
 *      - Completed request with identical payload -> memoized `200`/`201` replay
 *        with `Idempotent-Replayed: true`.
 *   4. Automatic atomic reservation rollback (`DELETE ... WHERE status = 'IN_FLIGHT'`)
 *      when handler execution throws, enabling clean client retries without wedged keys.
 *   5. Zero `Number` leaks, zero SQL string interpolation, and fail-closed `503 DB_UNCONFIGURED`
 *      when PG store is configured without a live pool/client.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key' as const;
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed' as const;
export const DEFAULT_IN_FLIGHT_LEASE_MS = 30_000;
export const DEFAULT_COMPLETED_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_IDEMPOTENCY_TABLE = 'atithi_product_v1.idempotency_reservations' as const;

const SAFE_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:/-]{1,128}$/;
const SAFE_SCOPE_TOKEN_RE = /^[A-Za-z0-9._:@-]{1,128}$/;
const SAFE_PATH_RE = /^\/[^\s\r\n\0]{0,511}$/;
const SAFE_TABLE_IDENT_RE = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const ALLOWED_HTTP_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const FORBIDDEN_WILDCARD_SCOPES = new Set(['all', 'global', 'wildcard', 'any', '*', 'null', 'undefined']);

export type IdempotencyErrorCode =
  | 'IDEMPOTENCY_KEY_REQUIRED'
  | 'INVALID_IDEMPOTENCY_KEY'
  | 'INVALID_IDEMPOTENCY_SCOPE'
  | 'METHOD_NOT_IDEMPOTENT_GUARDED'
  | 'IDEMPOTENCY_IN_FLIGHT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'DB_UNCONFIGURED';

export interface IdempotencyScope {
  readonly tenantId: string;
  readonly actorId: string;
  readonly method: string;
  readonly path: string;
  readonly idempotencyKey: string;
}

export interface IdempotencyRequestInput {
  readonly tenantId: string;
  readonly actorId: string;
  readonly method: string;
  readonly path: string;
  readonly idempotencyKey: string | readonly string[] | undefined | null;
  readonly body?: unknown;
  readonly requestHash?: string;
  readonly leaseMs?: number;
  readonly ttlMs?: number;
}

export interface IdempotencyHandlerResult<TBody = unknown> {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: TBody;
}

export type IdempotencyGuardSuccess<TBody = unknown> = {
  readonly ok: true;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: TBody;
  readonly replayed: boolean;
  readonly requestHash: string;
};

export type IdempotencyGuardFailure = {
  readonly ok: false;
  readonly status: 400 | 409 | 503;
  readonly code: IdempotencyErrorCode;
  readonly retryable: boolean;
  readonly message: string;
};

export type IdempotencyGuardOutcome<TBody = unknown> =
  | IdempotencyGuardSuccess<TBody>
  | IdempotencyGuardFailure;

export type ReserveAttemptResult =
  | {
      readonly outcome: 'RESERVED';
      readonly reservationId: string;
      readonly expiresAtMs: number;
    }
  | {
      readonly outcome: 'IN_FLIGHT';
      readonly reservationId: string;
    }
  | {
      readonly outcome: 'CONFLICT_PAYLOAD';
    }
  | {
      readonly outcome: 'COMPLETED';
      readonly status: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: unknown;
    };

export interface ReserveRecordInput {
  readonly scope: IdempotencyScope;
  readonly reservationId: string;
  readonly requestHash: string;
  readonly nowMs: number;
  readonly leaseExpiresAtMs: number;
  readonly recordExpiresAtMs: number;
}

export interface CommitRecordInput {
  readonly scope: IdempotencyScope;
  readonly reservationId: string;
  readonly requestHash: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly nowMs: number;
  readonly recordExpiresAtMs: number;
}

export interface IdempotencyStore {
  reserve(input: ReserveRecordInput): Promise<ReserveAttemptResult>;
  commit(input: CommitRecordInput): Promise<void>;
  releaseOnFailure(scope: IdempotencyScope, reservationId: string): Promise<void>;
}

export interface PgQueryableClient {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<{ rowCount: number | null; rows: R[] }>;
}

export interface PgPooledClient extends PgQueryableClient {
  release(destroy?: boolean | Error): void;
}

export interface PgPoolLike extends PgQueryableClient {
  connect?: () => Promise<PgPooledClient>;
}

export interface IdempotencyGuardDependencies {
  readonly store: IdempotencyStore;
  readonly now?: () => number;
  readonly generateReservationId?: () => string;
  readonly releaseOnHttp5xx?: boolean;
}

export class IdempotencyStoreError extends Error {
  readonly status: 400 | 409 | 503;
  readonly code: IdempotencyErrorCode;

  constructor(status: 400 | 409 | 503, code: IdempotencyErrorCode, message: string) {
    super(message);
    this.name = 'IdempotencyStoreError';
    this.status = status;
    this.code = code;
  }
}

function cloneJsonSafe<T>(value: T): T {
  if (value === undefined || value === null) return value;
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return value;
  return JSON.parse(serialized) as T;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return { $bigint: value.toString() };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('NON_FINITE_NUMBER_IN_BODY');
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (Buffer.isBuffer(value)) return { $base64: value.toString('base64') };
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicalizeValue(item)));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    for (const k of keys) {
      const v = record[k];
      if (v === undefined) continue;
      out[k] = canonicalizeValue(v);
    }
    return out;
  }
  return String(value);
}

/**
 * Computes deterministic SHA-256 hex digest binding HTTP method, normalized path, and canonical JSON body.
 */
export function computeCanonicalRequestHash(input: {
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
}): string {
  const method = input.method.trim().toUpperCase();
  const path = normalizeRoutePath(input.path);
  let bodyCanonical: string;
  if (input.body === undefined || input.body === null) {
    bodyCanonical = '';
  } else if (typeof input.body === 'string') {
    const trimmed = input.body.trim();
    if (!trimmed) {
      bodyCanonical = '';
    } else {
      try {
        bodyCanonical = JSON.stringify(canonicalizeValue(JSON.parse(trimmed)));
      } catch {
        bodyCanonical = input.body;
      }
    }
  } else if (Buffer.isBuffer(input.body)) {
    const utf8 = input.body.toString('utf8');
    try {
      bodyCanonical = utf8.trim()
        ? JSON.stringify(canonicalizeValue(JSON.parse(utf8)))
        : '';
    } catch {
      bodyCanonical = `base64:${input.body.toString('base64')}`;
    }
  } else {
    bodyCanonical = JSON.stringify(canonicalizeValue(input.body));
  }

  return crypto
    .createHash('sha256')
    .update(`${method}\n${path}\n${bodyCanonical}`, 'utf8')
    .digest('hex');
}

function normalizeRoutePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  const qIdx = trimmed.indexOf('?');
  const pathname = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

function sanitizeHeaders(
  headers?: Readonly<Record<string, string>>
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [k, v] of Object.entries(headers)) {
    if (typeof k !== 'string' || typeof v !== 'string') continue;
    const cleanKey = k.trim();
    if (!cleanKey || /[\r\n\0:]/.test(cleanKey)) continue;
    if (/[\r\n\0]/.test(v)) continue;
    if (cleanKey.toLowerCase() === IDEMPOTENT_REPLAYED_HEADER.toLowerCase()) continue;
    out[cleanKey] = v;
  }
  return out;
}

function scopeCompositeKey(scope: IdempotencyScope): string {
  return JSON.stringify([
    scope.tenantId,
    scope.actorId,
    scope.method,
    scope.path,
    scope.idempotencyKey,
  ]);
}

function validateAndNormalizeScope(
  input: IdempotencyRequestInput
): { ok: true; scope: IdempotencyScope } | { ok: false; failure: IdempotencyGuardFailure } {
  if (Array.isArray(input.idempotencyKey)) {
    return {
      ok: false,
      failure: {
        ok: false,
        status: 400,
        code: 'INVALID_IDEMPOTENCY_KEY',
        retryable: false,
        message: 'Duplicate Idempotency-Key headers are rejected.',
      },
    };
  }

  if (typeof input.idempotencyKey !== 'string' || input.idempotencyKey.trim().length === 0) {
    return {
      ok: false,
      failure: {
        ok: false,
        status: 400,
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        retryable: false,
        message: 'Idempotency-Key is required for mutating requests.',
      },
    };
  }

  const trimmedKey = input.idempotencyKey.trim();
  if (
    trimmedKey !== input.idempotencyKey ||
    !SAFE_IDEMPOTENCY_KEY_RE.test(trimmedKey) ||
    /[\r\n\0]/.test(trimmedKey)
  ) {
    return {
      ok: false,
      failure: {
        ok: false,
        status: 400,
        code: 'INVALID_IDEMPOTENCY_KEY',
        retryable: false,
        message: 'Idempotency-Key must be 1-128 safe printable characters.',
      },
    };
  }

  const tenantId = typeof input.tenantId === 'string' ? input.tenantId.trim().toLowerCase() : '';
  const actorId = typeof input.actorId === 'string' ? input.actorId.trim().toLowerCase() : '';
  if (
    !SAFE_SCOPE_TOKEN_RE.test(tenantId) ||
    !SAFE_SCOPE_TOKEN_RE.test(actorId) ||
    FORBIDDEN_WILDCARD_SCOPES.has(tenantId) ||
    FORBIDDEN_WILDCARD_SCOPES.has(actorId)
  ) {
    return {
      ok: false,
      failure: {
        ok: false,
        status: 400,
        code: 'INVALID_IDEMPOTENCY_SCOPE',
        retryable: false,
        message: 'Valid tenantId and actorId scope are required.',
      },
    };
  }

  const method = typeof input.method === 'string' ? input.method.trim().toUpperCase() : '';
  if (!ALLOWED_HTTP_METHODS.has(method)) {
    return {
      ok: false,
      failure: {
        ok: false,
        status: 400,
        code: 'METHOD_NOT_IDEMPOTENT_GUARDED',
        retryable: false,
        message: 'Idempotency guard applies only to POST, PUT, PATCH, or DELETE.',
      },
    };
  }

  const rawPath = typeof input.path === 'string' ? input.path.trim() : '';
  const path = normalizeRoutePath(rawPath);
  if (!SAFE_PATH_RE.test(path)) {
    return {
      ok: false,
      failure: {
        ok: false,
        status: 400,
        code: 'INVALID_IDEMPOTENCY_SCOPE',
        retryable: false,
        message: 'Valid request path is required.',
      },
    };
  }

  return {
    ok: true,
    scope: {
      tenantId,
      actorId,
      method,
      path,
      idempotencyKey: trimmedKey,
    },
  };
}

interface InMemoryRow {
  status: 'IN_FLIGHT' | 'COMPLETED';
  reservationId: string;
  requestHash: string;
  leaseExpiresAtMs: number;
  recordExpiresAtMs: number;
  responseStatus?: number;
  responseHeaders?: Record<string, string>;
  responseBody?: unknown;
}

/**
 * In-memory atomic reserve-first idempotency store (`INSERT ... ON CONFLICT DO NOTHING` semantics).
 * All Map mutations inside reserve/commit/release happen synchronously before any `await`,
 * making concurrent Promise races 100% atomic.
 */
export function createInMemoryIdempotencyStore(): IdempotencyStore {
  const rows = new Map<string, InMemoryRow>();

  return {
    async reserve(input: ReserveRecordInput): Promise<ReserveAttemptResult> {
      const key = scopeCompositeKey(input.scope);
      const existing = rows.get(key);

      if (existing) {
        if (existing.recordExpiresAtMs <= input.nowMs) {
          rows.delete(key);
        } else if (existing.requestHash !== input.requestHash) {
          return { outcome: 'CONFLICT_PAYLOAD' };
        } else if (existing.status === 'COMPLETED') {
          return {
            outcome: 'COMPLETED',
            status: existing.responseStatus ?? 200,
            headers: { ...(existing.responseHeaders ?? {}) },
            body: cloneJsonSafe(existing.responseBody),
          };
        } else if (existing.leaseExpiresAtMs > input.nowMs) {
          return {
            outcome: 'IN_FLIGHT',
            reservationId: existing.reservationId,
          };
        } else {
          // Stale in-flight lease expired -> atomic CAS takeover
          rows.set(key, {
            status: 'IN_FLIGHT',
            reservationId: input.reservationId,
            requestHash: input.requestHash,
            leaseExpiresAtMs: input.leaseExpiresAtMs,
            recordExpiresAtMs: input.recordExpiresAtMs,
          });
          return {
            outcome: 'RESERVED',
            reservationId: input.reservationId,
            expiresAtMs: input.leaseExpiresAtMs,
          };
        }
      }

      rows.set(key, {
        status: 'IN_FLIGHT',
        reservationId: input.reservationId,
        requestHash: input.requestHash,
        leaseExpiresAtMs: input.leaseExpiresAtMs,
        recordExpiresAtMs: input.recordExpiresAtMs,
      });

      return {
        outcome: 'RESERVED',
        reservationId: input.reservationId,
        expiresAtMs: input.leaseExpiresAtMs,
      };
    },

    async commit(input: CommitRecordInput): Promise<void> {
      const key = scopeCompositeKey(input.scope);
      const existing = rows.get(key);
      if (
        !existing ||
        existing.status !== 'IN_FLIGHT' ||
        existing.reservationId !== input.reservationId
      ) {
        return;
      }

      rows.set(key, {
        status: 'COMPLETED',
        reservationId: input.reservationId,
        requestHash: input.requestHash,
        leaseExpiresAtMs: input.recordExpiresAtMs,
        recordExpiresAtMs: input.recordExpiresAtMs,
        responseStatus: input.status,
        responseHeaders: sanitizeHeaders(input.headers),
        responseBody: cloneJsonSafe(input.body),
      });
    },

    async releaseOnFailure(scope: IdempotencyScope, reservationId: string): Promise<void> {
      const key = scopeCompositeKey(scope);
      const existing = rows.get(key);
      if (
        existing &&
        existing.status === 'IN_FLIGHT' &&
        existing.reservationId === reservationId
      ) {
        rows.delete(key);
      }
    },
  };
}

interface PgIdempotencyRow extends Record<string, unknown> {
  status: 'IN_FLIGHT' | 'COMPLETED';
  reservation_id: string;
  request_hash: string;
  lease_expires_at_ms: string | number;
  record_expires_at_ms: string | number;
  response_status: number | null;
  response_headers: Record<string, string> | null;
  response_body: unknown;
}

/**
 * Parameterized PostgreSQL reserve-first store (`INSERT ... ON CONFLICT DO NOTHING`).
 * Uses strict `$1..$n` SQL placeholders and sets `app.tenant_id` GUC inside transactions.
 * Fails closed with `503 DB_UNCONFIGURED` when pool/client is absent.
 */
export function createPgIdempotencyStore(
  pool: PgPoolLike | null | undefined,
  options?: { readonly tableName?: string }
): IdempotencyStore {
  const tableName = options?.tableName?.trim() || DEFAULT_IDEMPOTENCY_TABLE;
  if (!SAFE_TABLE_IDENT_RE.test(tableName)) {
    throw new Error('INVALID_IDEMPOTENCY_TABLE_NAME');
  }

  function assertPool(): PgPoolLike {
    if (!pool || typeof pool.query !== 'function') {
      throw new IdempotencyStoreError(
        503,
        'DB_UNCONFIGURED',
        'PostgreSQL idempotency store is unconfigured; failing closed.'
      );
    }
    return pool;
  }

  async function withScopedTx<T>(
    tenantId: string,
    fn: (client: PgQueryableClient) => Promise<T>
  ): Promise<T> {
    const activePool = assertPool();
    if (typeof activePool.connect === 'function') {
      const client = await activePool.connect();
      let releaseErr: Error | undefined;
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          releaseErr = rbErr instanceof Error ? rbErr : new Error('ROLLBACK_FAILED');
        }
        throw err;
      } finally {
        client.release(releaseErr);
      }
    }
    return fn(activePool);
  }

  return {
    async reserve(input: ReserveRecordInput): Promise<ReserveAttemptResult> {
      const { scope } = input;
      return withScopedTx(scope.tenantId, async (client) => {
        // 1. Purge expired rows for this exact composite scope before attempting reserve
        await client.query(
          `DELETE FROM ${tableName}
           WHERE tenant_id = $1
             AND actor_id = $2
             AND method = $3
             AND path = $4
             AND idempotency_key = $5
             AND record_expires_at_ms <= $6`,
          [
            scope.tenantId,
            scope.actorId,
            scope.method,
            scope.path,
            scope.idempotencyKey,
            String(input.nowMs),
          ]
        );

        // 2. Reserve-first INSERT ... ON CONFLICT DO NOTHING
        const insertRes = await client.query<{ reservation_id: string }>(
          `INSERT INTO ${tableName}
             (tenant_id, actor_id, method, path, idempotency_key,
              status, reservation_id, request_hash, lease_expires_at_ms, record_expires_at_ms)
           VALUES ($1, $2, $3, $4, $5, 'IN_FLIGHT', $6, $7, $8, $9)
           ON CONFLICT (tenant_id, actor_id, method, path, idempotency_key) DO NOTHING
           RETURNING reservation_id`,
          [
            scope.tenantId,
            scope.actorId,
            scope.method,
            scope.path,
            scope.idempotencyKey,
            input.reservationId,
            input.requestHash,
            String(input.leaseExpiresAtMs),
            String(input.recordExpiresAtMs),
          ]
        );

        if ((insertRes.rowCount ?? 0) === 1 && insertRes.rows.length === 1) {
          return {
            outcome: 'RESERVED',
            reservationId: input.reservationId,
            expiresAtMs: input.leaseExpiresAtMs,
          };
        }

        // 3. Conflict occurred -> inspect existing committed row
        const selectRes = await client.query<PgIdempotencyRow>(
          `SELECT status, reservation_id, request_hash, lease_expires_at_ms,
                  record_expires_at_ms, response_status, response_headers, response_body
           FROM ${tableName}
           WHERE tenant_id = $1
             AND actor_id = $2
             AND method = $3
             AND path = $4
             AND idempotency_key = $5`,
          [
            scope.tenantId,
            scope.actorId,
            scope.method,
            scope.path,
            scope.idempotencyKey,
          ]
        );

        const existing = selectRes.rows[0];
        if (!existing) {
          // Concurrent rollback deleted the row right between INSERT and SELECT -> caller retries safely as in-flight
          return {
            outcome: 'IN_FLIGHT',
            reservationId: input.reservationId,
          };
        }

        if (existing.request_hash !== input.requestHash) {
          return { outcome: 'CONFLICT_PAYLOAD' };
        }

        if (existing.status === 'COMPLETED') {
          return {
            outcome: 'COMPLETED',
            status: Number(existing.response_status ?? 200),
            headers: sanitizeHeaders(existing.response_headers ?? undefined),
            body: cloneJsonSafe(existing.response_body),
          };
        }

        const existingLeaseMs = Number(existing.lease_expires_at_ms);
        if (Number.isFinite(existingLeaseMs) && existingLeaseMs <= input.nowMs) {
          // Atomic CAS takeover of expired IN_FLIGHT lease
          const takeoverRes = await client.query<{ reservation_id: string }>(
            `UPDATE ${tableName}
             SET reservation_id = $6,
                 lease_expires_at_ms = $7,
                 record_expires_at_ms = $8
             WHERE tenant_id = $1
               AND actor_id = $2
               AND method = $3
               AND path = $4
               AND idempotency_key = $5
               AND status = 'IN_FLIGHT'
               AND reservation_id = $9
               AND lease_expires_at_ms <= $10
             RETURNING reservation_id`,
            [
              scope.tenantId,
              scope.actorId,
              scope.method,
              scope.path,
              scope.idempotencyKey,
              input.reservationId,
              String(input.leaseExpiresAtMs),
              String(input.recordExpiresAtMs),
              existing.reservation_id,
              String(input.nowMs),
            ]
          );
          if ((takeoverRes.rowCount ?? 0) === 1 && takeoverRes.rows.length === 1) {
            return {
              outcome: 'RESERVED',
              reservationId: input.reservationId,
              expiresAtMs: input.leaseExpiresAtMs,
            };
          }
        }

        return {
          outcome: 'IN_FLIGHT',
          reservationId: existing.reservation_id,
        };
      });
    },

    async commit(input: CommitRecordInput): Promise<void> {
      const { scope } = input;
      await withScopedTx(scope.tenantId, async (client) => {
        await client.query(
          `UPDATE ${tableName}
           SET status = 'COMPLETED',
               response_status = $7,
               response_headers = $8::jsonb,
               response_body = $9::jsonb,
               lease_expires_at_ms = $10,
               record_expires_at_ms = $10
           WHERE tenant_id = $1
             AND actor_id = $2
             AND method = $3
             AND path = $4
             AND idempotency_key = $5
             AND reservation_id = $6
             AND status = 'IN_FLIGHT'`,
          [
            scope.tenantId,
            scope.actorId,
            scope.method,
            scope.path,
            scope.idempotencyKey,
            input.reservationId,
            input.status,
            JSON.stringify(sanitizeHeaders(input.headers)),
            JSON.stringify(input.body ?? null),
            String(input.recordExpiresAtMs),
          ]
        );
      });
    },

    async releaseOnFailure(scope: IdempotencyScope, reservationId: string): Promise<void> {
      await withScopedTx(scope.tenantId, async (client) => {
        await client.query(
          `DELETE FROM ${tableName}
           WHERE tenant_id = $1
             AND actor_id = $2
             AND method = $3
             AND path = $4
             AND idempotency_key = $5
             AND reservation_id = $6
             AND status = 'IN_FLIGHT'`,
          [
            scope.tenantId,
            scope.actorId,
            scope.method,
            scope.path,
            scope.idempotencyKey,
            reservationId,
          ]
        );
      });
    },
  };
}

/**
 * Executes `handler` under reserve-first idempotency semantics:
 *   1. Validates composite scope + Idempotency-Key fail-closed (`400`).
 *   2. Reserves `(tenantId, actorId, method, path, idempotencyKey)` BEFORE invoking `handler`.
 *   3. Returns `409 IDEMPOTENCY_IN_FLIGHT` for concurrent races, `409 IDEMPOTENCY_CONFLICT`
 *      for payload SHA-256 mismatch, or memoized `200`/`201` with `Idempotent-Replayed: true`.
 *   4. Releases reservation on handler throw (or optional 5xx) so safe retries succeed.
 */
export async function executeWithIdempotencyGuard<TBody = unknown>(
  deps: IdempotencyGuardDependencies,
  input: IdempotencyRequestInput,
  handler: () => Promise<IdempotencyHandlerResult<TBody>>
): Promise<IdempotencyGuardOutcome<TBody>> {
  const scopeResult = validateAndNormalizeScope(input);
  if (!scopeResult.ok) {
    return scopeResult.failure;
  }

  const scope = scopeResult.scope;
  const nowFn = deps.now ?? Date.now;
  const nowMs = nowFn();
  const leaseMs = Math.max(1_000, input.leaseMs ?? DEFAULT_IN_FLIGHT_LEASE_MS);
  const ttlMs = Math.max(leaseMs, input.ttlMs ?? DEFAULT_COMPLETED_TTL_MS);

  const requestHash =
    typeof input.requestHash === 'string' && SHA256_HEX_RE.test(input.requestHash)
      ? input.requestHash.toLowerCase()
      : computeCanonicalRequestHash({
          method: scope.method,
          path: scope.path,
          body: input.body,
        });

  const reservationId =
    deps.generateReservationId?.() ?? crypto.randomBytes(16).toString('hex');

  let reserveOutcome: ReserveAttemptResult;
  try {
    reserveOutcome = await deps.store.reserve({
      scope,
      reservationId,
      requestHash,
      nowMs,
      leaseExpiresAtMs: nowMs + leaseMs,
      recordExpiresAtMs: nowMs + ttlMs,
    });
  } catch (err) {
    if (err instanceof IdempotencyStoreError) {
      return {
        ok: false,
        status: err.status,
        code: err.code,
        retryable: err.status === 503,
        message: err.message,
      };
    }
    throw err;
  }

  if (reserveOutcome.outcome === 'CONFLICT_PAYLOAD') {
    return {
      ok: false,
      status: 409,
      code: 'IDEMPOTENCY_CONFLICT',
      retryable: false,
      message: 'Idempotency-Key was already used with a different request payload.',
    };
  }

  if (reserveOutcome.outcome === 'IN_FLIGHT') {
    return {
      ok: false,
      status: 409,
      code: 'IDEMPOTENCY_IN_FLIGHT',
      retryable: true,
      message: 'A matching request with this Idempotency-Key is currently executing.',
    };
  }

  if (reserveOutcome.outcome === 'COMPLETED') {
    return {
      ok: true,
      status: reserveOutcome.status,
      headers: {
        ...reserveOutcome.headers,
        'Cache-Control': 'no-store',
        [IDEMPOTENT_REPLAYED_HEADER]: 'true',
      },
      body: reserveOutcome.body as TBody,
      replayed: true,
      requestHash,
    };
  }

  // Only the single reservation winner executes the side-effect handler.
  let handlerResult: IdempotencyHandlerResult<TBody>;
  try {
    handlerResult = await handler();
  } catch (err) {
    try {
      await deps.store.releaseOnFailure(scope, reserveOutcome.reservationId);
    } catch (releaseErr) {
      const releaseCode =
        typeof releaseErr === 'object' && releaseErr !== null && 'code' in releaseErr
          ? String((releaseErr as { code?: unknown }).code)
          : '';
      console.error('[v4IdempotencyReserveGuard] releaseOnFailure failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(releaseCode) ? releaseCode : 'UNKNOWN'));
    }
    throw err;
  }

  const shouldReleaseOn5xx = deps.releaseOnHttp5xx ?? true;
  if (shouldReleaseOn5xx && handlerResult.status >= 500) {
    await deps.store.releaseOnFailure(scope, reserveOutcome.reservationId);
    return {
      ok: true,
      status: handlerResult.status,
      headers: {
        ...sanitizeHeaders(handlerResult.headers),
        'Cache-Control': 'no-store',
      },
      body: cloneJsonSafe(handlerResult.body),
      replayed: false,
      requestHash,
    };
  }

  const cleanHeaders = sanitizeHeaders(handlerResult.headers);
  const safeBody = cloneJsonSafe(handlerResult.body);
  const commitNowMs = nowFn();

  await deps.store.commit({
    scope,
    reservationId: reserveOutcome.reservationId,
    requestHash,
    status: handlerResult.status,
    headers: cleanHeaders,
    body: safeBody,
    nowMs: commitNowMs,
    recordExpiresAtMs: commitNowMs + ttlMs,
  });

  return {
    ok: true,
    status: handlerResult.status,
    headers: {
      ...cleanHeaders,
      'Cache-Control': 'no-store',
    },
    body: cloneJsonSafe(safeBody),
    replayed: false,
    requestHash,
  };
}

/**
 * Node HTTP helper reading `Idempotency-Key` from `req.headers`, enforcing the guard,
 * and writing JSON + `Idempotent-Replayed: true` (on replay) onto `res`.
 */
export async function handleHttpIdempotency<TBody = unknown>(
  req: IncomingMessage,
  res: ServerResponse,
  context: {
    readonly deps: IdempotencyGuardDependencies;
    readonly tenantId: string;
    readonly actorId: string;
    readonly path: string;
    readonly body?: unknown;
  },
  handler: () => Promise<IdempotencyHandlerResult<TBody>>
): Promise<IdempotencyGuardOutcome<TBody>> {
  const outcome = await executeWithIdempotencyGuard(
    context.deps,
    {
      tenantId: context.tenantId,
      actorId: context.actorId,
      method: req.method ?? 'POST',
      path: context.path,
      idempotencyKey: req.headers[IDEMPOTENCY_KEY_HEADER],
      body: context.body,
    },
    handler
  );

  if (!outcome.ok) {
    const payload = JSON.stringify({
      ok: false,
      code: outcome.code,
      retryable: outcome.retryable,
      message: outcome.message,
    });
    res.writeHead(outcome.status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(outcome.retryable ? { 'Retry-After': '1' } : {}),
      'Content-Length': String(Buffer.byteLength(payload, 'utf8')),
    });
    res.end(payload);
    return outcome;
  }

  const payload = JSON.stringify(outcome.body);
  res.writeHead(outcome.status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    ...outcome.headers,
    'Content-Length': String(Buffer.byteLength(payload, 'utf8')),
  });
  res.end(payload);
  return outcome;
}
