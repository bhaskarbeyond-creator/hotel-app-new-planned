/**
 * Fail-Closed Maintenance + Idempotency-Key Guard (Wave V4)
 *
 * Security & Concurrency Invariants (strict execution order):
 *   1. Authenticate session FIRST (`401` on missing/expired/revoked session BEFORE
 *      touching idempotency store or revealing maintenance state).
 *   2. Canonicalize request payload + SHA-256 fingerprint, validate `Idempotency-Key`.
 *   3. Acquire single-flight concurrency lock scoped strictly by
 *      `(tenantId, actorId, operation, idempotencyKey)` so concurrent duplicate
 *      requests cannot race into double execution and cross-tenant keys never leak.
 *   4. Lookup existing completed receipt scoped to `(tenantId, actorId, operation, idempotencyKey)`:
 *      - If present & fingerprint mismatches -> `409 IDEMPOTENCY_CONFLICT` (even during maintenance).
 *      - If present & fingerprint matches -> return ORIGINAL stored receipt (`200`/`201`,
 *        `replayed: true`, header `X-Idempotency-Replayed: true`) EVEN during active maintenance.
 *   5. Only if NO completed receipt exists (brand-new write):
 *      - Check maintenance gate (fail-closed if provider throws/returns invalid).
 *      - If maintenance active -> `503 MAINTENANCE_ACTIVE` with `Retry-After` header,
 *        WITHOUT burning the `Idempotency-Key`.
 *   6. Otherwise execute write handler; persist receipt ONLY on successful `2xx` outcome
 *      (never burn `Idempotency-Key` on `4xx`/`5xx` or thrown errors).
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import {
  authenticateProductRequest,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

export const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:/-]{1,128}$/;
export const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
export const DEFAULT_MAINTENANCE_RETRY_AFTER_SEC = 300;
export const MAX_MAINTENANCE_RETRY_AFTER_SEC = 86_400;

export interface AuthenticatedGuardPrincipal {
  readonly userId: string;
  readonly tenantId: string;
  readonly role: ProductRole | string;
}

export type SessionVerifierResult =
  | { ok: true; principal: AuthenticatedGuardPrincipal }
  | {
      ok: false;
      status: 401 | 403;
      code: string;
      error: string;
    };

export type SessionVerifier = (
  req?: IncomingMessage
) => Promise<SessionVerifierResult> | SessionVerifierResult;

export interface MaintenanceWindowState {
  readonly active: boolean;
  readonly retryAfterSeconds?: number;
  readonly message?: string;
}

export type MaintenanceProvider =
  | boolean
  | MaintenanceWindowState
  | (() => Promise<boolean | MaintenanceWindowState> | boolean | MaintenanceWindowState);

export interface StoredIdempotencyReceipt {
  readonly tenantId: string;
  readonly actorId: string;
  readonly operation: string;
  readonly idempotencyKey: string;
  readonly requestFingerprint: string;
  readonly responseStatus: number;
  readonly responseBody: unknown;
  readonly createdAt: string;
}

export interface GuardIdempotencyLookupParams {
  readonly tenantId: string;
  readonly actorId: string;
  readonly operation: string;
  readonly idempotencyKey: string;
}

export interface IdempotencyReceiptStore {
  /**
   * Executes `fn` inside a serialized lock / transaction scoped by
   * `(tenantId, actorId, operation, idempotencyKey)`.
   */
  withKeyLock<T>(
    params: GuardIdempotencyLookupParams,
    fn: (txOps: {
      findCompleted(): Promise<StoredIdempotencyReceipt | null>;
      saveCompleted(receipt: Omit<StoredIdempotencyReceipt, 'createdAt'>): Promise<void>;
    }) => Promise<T>
  ): Promise<T>;
}

export interface GuardWriteSuccessResult {
  readonly status: number; // 200 | 201 | other 2xx
  readonly body: unknown;
  readonly headers?: Record<string, string>;
}

export interface GuardWriteResult {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
  readonly replayed: boolean;
  readonly burnedKey: boolean;
}

export interface ExecuteMaintenanceIdempotentWriteParams {
  readonly req?: IncomingMessage;
  readonly verifySession: SessionVerifier;
  readonly store: IdempotencyReceiptStore;
  readonly maintenance: MaintenanceProvider;
  readonly operation: string;
  readonly method: string;
  readonly idempotencyKey: string | null | undefined;
  readonly payload: unknown;
  readonly requireIdempotencyKey?: boolean;
  readonly handler: (ctx: {
    principal: AuthenticatedGuardPrincipal;
    requestFingerprint: string;
    idempotencyKey: string;
  }) => Promise<GuardWriteSuccessResult>;
}

/**
 * Recursive canonical JSON stringifier so property insertion order never causes
 * false idempotency conflicts, while preserving exact array ordering and scalar types.
 */
export function canonicalizeJsonForFingerprint(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') {
    if (!Number.isFinite(value as number) && typeof value === 'number') {
      throw new Error('NON_FINITE_NUMBER_IN_PAYLOAD');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalizeJsonForFingerprint(item))).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((k) => record[k] !== undefined && k !== '__proto__' && k !== 'constructor' && k !== 'prototype')
      .sort();
    const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJsonForFingerprint(record[k])}`);
    return `{${entries.join(',')}}`;
  }
  return 'null';
}

/**
 * Computes tenant- and operation-bound SHA-256 fingerprint for idempotency verification.
 */
export function computeIdempotencyRequestFingerprint(params: {
  readonly tenantId: string;
  readonly actorId: string;
  readonly operation: string;
  readonly method: string;
  readonly payload: unknown;
}): string {
  const canonical = canonicalizeJsonForFingerprint({
    tenantId: params.tenantId.toLowerCase(),
    actorId: params.actorId.toLowerCase(),
    operation: params.operation,
    method: params.method.toUpperCase(),
    payload: params.payload ?? null,
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function timingSafeHexEquals(a: string, b: string): boolean {
  if (!SHA256_HEX_REGEX.test(a) || !SHA256_HEX_REGEX.test(b)) {
    return a === b;
  }
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeRetryAfterSeconds(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_MAINTENANCE_RETRY_AFTER_SEC;
  }
  const floored = Math.floor(raw);
  if (floored < 1) return 1;
  if (floored > MAX_MAINTENANCE_RETRY_AFTER_SEC) return MAX_MAINTENANCE_RETRY_AFTER_SEC;
  return floored;
}

async function resolveMaintenanceFailClosed(
  provider: MaintenanceProvider
): Promise<{ active: boolean; retryAfterSeconds: number; message: string }> {
  try {
    const raw = typeof provider === 'function' ? await provider() : provider;
    if (typeof raw === 'boolean') {
      return {
        active: raw,
        retryAfterSeconds: DEFAULT_MAINTENANCE_RETRY_AFTER_SEC,
        message: 'Service is temporarily in maintenance mode; new writes are paused.',
      };
    }
    if (raw && typeof raw === 'object' && typeof raw.active === 'boolean') {
      return {
        active: raw.active,
        retryAfterSeconds: normalizeRetryAfterSeconds(raw.retryAfterSeconds),
        message:
          typeof raw.message === 'string' && raw.message.trim().length > 0
            ? raw.message.trim().slice(0, 240)
            : 'Service is temporarily in maintenance mode; new writes are paused.',
      };
    }
  } catch (err) {
    // Fail-closed: unable to verify maintenance state -> treat maintenance as active.
    // Log only a sanitized error code; never echo the raw error (may carry tenant data).
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    console.error('[maintenanceIdempotency] maintenance-state verify failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(code) ? code : 'UNKNOWN'));
  }
  return {
    active: true,
    retryAfterSeconds: DEFAULT_MAINTENANCE_RETRY_AFTER_SEC,
    message: 'Maintenance status unavailable; new writes are temporarily paused.',
  };
}

function withReplayFlag(body: unknown): Record<string, unknown> {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    return { ...(body as Record<string, unknown>), replayed: true };
  }
  return { ok: true, data: body ?? null, replayed: true };
}

function cloneReceiptBody(body: unknown): unknown {
  if (body === undefined) return null;
  return JSON.parse(JSON.stringify(body));
}

function makeCompositeLockKey(params: GuardIdempotencyLookupParams): string {
  return `${params.tenantId.toLowerCase()}|${params.actorId.toLowerCase()}|${params.operation}|${params.idempotencyKey}`;
}

/**
 * In-memory tenant-scoped receipt store with per-key async mutex serialization.
 * Guarantees concurrent duplicate requests serialize cleanly without race conditions.
 */
export function createInMemoryIdempotencyReceiptStore(): IdempotencyReceiptStore & {
  size(): number;
  clear(): void;
} {
  const receipts = new Map<string, StoredIdempotencyReceipt>();
  const keyChains = new Map<string, Promise<void>>();

  return {
    size(): number {
      return receipts.size;
    },
    clear(): void {
      receipts.clear();
      keyChains.clear();
    },
    async withKeyLock<T>(
      params: GuardIdempotencyLookupParams,
      fn: (txOps: {
        findCompleted(): Promise<StoredIdempotencyReceipt | null>;
        saveCompleted(receipt: Omit<StoredIdempotencyReceipt, 'createdAt'>): Promise<void>;
      }) => Promise<T>
    ): Promise<T> {
      const compositeKey = makeCompositeLockKey(params);
      const previous = keyChains.get(compositeKey) ?? Promise.resolve();
      let releaseCurrent!: () => void;
      const current = new Promise<void>((resolve) => {
        releaseCurrent = resolve;
      });
      const chained = previous.then(() => current);
      keyChains.set(compositeKey, chained);

      await previous;
      try {
        return await fn({
          async findCompleted(): Promise<StoredIdempotencyReceipt | null> {
            const existing = receipts.get(compositeKey);
            if (!existing) return null;
            return {
              ...existing,
              responseBody: cloneReceiptBody(existing.responseBody),
            };
          },
          async saveCompleted(receipt): Promise<void> {
            if (receipts.has(compositeKey)) return;
            receipts.set(compositeKey, {
              tenantId: receipt.tenantId.toLowerCase(),
              actorId: receipt.actorId.toLowerCase(),
              operation: receipt.operation,
              idempotencyKey: receipt.idempotencyKey,
              requestFingerprint: receipt.requestFingerprint,
              responseStatus: receipt.responseStatus,
              responseBody: cloneReceiptBody(receipt.responseBody),
              createdAt: new Date().toISOString(),
            });
          },
        });
      } finally {
        releaseCurrent();
        if (keyChains.get(compositeKey) === chained) {
          keyChains.delete(compositeKey);
        }
      }
    },
  };
}

/**
 * PostgreSQL-backed store over `atithi_product_v1.idempotency_keys` (SELECT, INSERT only)
 * with `withTenantTx` (FORCED RLS) + `pg_advisory_xact_lock`.
 */
export function createPgIdempotencyReceiptStore(
  pool: QueryablePool,
  options?: { readonly txRole?: 'app_runtime' }
): IdempotencyReceiptStore {
  return {
    async withKeyLock<T>(
      params: GuardIdempotencyLookupParams,
      fn: (txOps: {
        findCompleted(): Promise<StoredIdempotencyReceipt | null>;
        saveCompleted(receipt: Omit<StoredIdempotencyReceipt, 'createdAt'>): Promise<void>;
      }) => Promise<T>
    ): Promise<T> {
      const tenantId = params.tenantId.toLowerCase();
      const actorId = params.actorId.toLowerCase();
      const lockInput = `maint-idem|${tenantId}|${actorId}|${params.operation}|${params.idempotencyKey}`;

      return withTenantTx(
        pool,
        { tenantId, ...(options?.txRole ? { role: options.txRole } : {}) },
        async (client) => {
          await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [lockInput]);
          return fn({
            async findCompleted(): Promise<StoredIdempotencyReceipt | null> {
              const q = await client.query<{
                request_fingerprint: string;
                response_status: number;
                response_body: unknown;
                created_at_text: string;
              }>(
                `SELECT request_fingerprint, response_status, response_body, created_at::text AS created_at_text
                   FROM atithi_product_v1.idempotency_keys
                  WHERE tenant_id = $1::uuid
                    AND actor_id = $2::uuid
                    AND operation = $3
                    AND idempotency_key = $4
                  LIMIT 1`,
                [tenantId, actorId, params.operation, params.idempotencyKey]
              );
              if (q.rows.length === 0) return null;
              const row = q.rows[0];
              return {
                tenantId,
                actorId,
                operation: params.operation,
                idempotencyKey: params.idempotencyKey,
                requestFingerprint: String(row.request_fingerprint),
                responseStatus: Number(row.response_status),
                responseBody: cloneReceiptBody(row.response_body),
                createdAt: String(row.created_at_text),
              };
            },
            async saveCompleted(receipt): Promise<void> {
              await client.query(
                `INSERT INTO atithi_product_v1.idempotency_keys (
                   tenant_id, actor_id, operation, idempotency_key,
                   request_fingerprint, response_status, response_body
                 )
                 VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::jsonb)
                 ON CONFLICT (tenant_id, actor_id, operation, idempotency_key) DO NOTHING`,
                [
                  tenantId,
                  actorId,
                  params.operation,
                  params.idempotencyKey,
                  receipt.requestFingerprint,
                  receipt.responseStatus,
                  JSON.stringify(receipt.responseBody ?? null),
                ]
              );
            },
          });
        }
      );
    },
  };
}

/**
 * Adapts `authenticateProductRequest` into `SessionVerifier` so expired/revoked
 * cookie or bearer sessions fail closed with `401` before any maintenance/idempotency logic.
 */
export function createProductSessionVerifier(productApiCtx: ProductApiContext): SessionVerifier {
  return async (req?: IncomingMessage): Promise<SessionVerifierResult> => {
    if (!req) {
      return {
        ok: false,
        status: 401,
        code: 'UNAUTHORIZED',
        error: 'Authentication request context missing',
      };
    }
    const auth = await authenticateProductRequest(req, productApiCtx);
    if (!auth.ok) {
      return {
        ok: false,
        status: auth.status,
        code: auth.error,
        error: auth.reason ?? 'Authentication failed',
      };
    }
    return {
      ok: true,
      principal: {
        userId: auth.claims.sub,
        tenantId: auth.claims.tenantId,
        role: auth.claims.role,
      },
    };
  };
}

/**
 * Core fail-closed guard orchestrator.
 */
export async function executeMaintenanceIdempotentWrite(
  params: ExecuteMaintenanceIdempotentWriteParams
): Promise<GuardWriteResult> {
  // 1. Session authentication ALWAYS runs first (401 before maintenance or idempotency replay)
  let sessionRes: SessionVerifierResult;
  try {
    sessionRes = await params.verifySession(params.req);
  } catch {
    return {
      status: 401,
      headers: { 'Cache-Control': 'no-store' },
      body: { ok: false, code: 'UNAUTHORIZED', error: 'Session verification failed' },
      replayed: false,
      burnedKey: false,
    };
  }

  if (!sessionRes.ok) {
    return {
      status: sessionRes.status,
      headers: { 'Cache-Control': 'no-store' },
      body: { ok: false, code: sessionRes.code, error: sessionRes.error },
      replayed: false,
      burnedKey: false,
    };
  }

  const principal = sessionRes.principal;
  if (!STRICT_UUID_REGEX.test(principal.tenantId) || !STRICT_UUID_REGEX.test(principal.userId)) {
    return {
      status: 401,
      headers: { 'Cache-Control': 'no-store' },
      body: { ok: false, code: 'UNAUTHORIZED', error: 'Invalid session identity scope' },
      replayed: false,
      burnedKey: false,
    };
  }

  const tenantId = principal.tenantId.toLowerCase();
  const actorId = principal.userId.toLowerCase();
  const operation = params.operation.trim();
  if (operation.length === 0 || operation.length > 80) {
    return {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
      body: { ok: false, code: 'INVALID_OPERATION', error: 'Invalid write operation identifier' },
      replayed: false,
      burnedKey: false,
    };
  }

  const rawKey = typeof params.idempotencyKey === 'string' ? params.idempotencyKey.trim() : '';

  // 2. Validate Idempotency-Key presence/format cleanly
  if (rawKey.length > 0 && !IDEMPOTENCY_KEY_REGEX.test(rawKey)) {
    return {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        ok: false,
        code: 'INVALID_IDEMPOTENCY_KEY',
        error: 'Idempotency-Key must be 1..128 safe characters',
      },
      replayed: false,
      burnedKey: false,
    };
  }

  if (!rawKey) {
    const maint = await resolveMaintenanceFailClosed(params.maintenance);
    if (maint.active) {
      return {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
          'Retry-After': String(maint.retryAfterSeconds),
        },
        body: {
          ok: false,
          code: 'MAINTENANCE_ACTIVE',
          error: maint.message,
          retryAfterSeconds: maint.retryAfterSeconds,
        },
        replayed: false,
        burnedKey: false,
      };
    }
    if (params.requireIdempotencyKey !== false) {
      return {
        status: 400,
        headers: { 'Cache-Control': 'no-store' },
        body: {
          ok: false,
          code: 'IDEMPOTENCY_KEY_REQUIRED',
          error: 'Idempotency-Key header is required',
        },
        replayed: false,
        burnedKey: false,
      };
    }
  }

  let requestFingerprint: string;
  try {
    requestFingerprint = computeIdempotencyRequestFingerprint({
      tenantId,
      actorId,
      operation,
      method: params.method,
      payload: params.payload,
    });
  } catch {
    return {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
      body: { ok: false, code: 'INVALID_PAYLOAD', error: 'Request payload is not serializable' },
      replayed: false,
      burnedKey: false,
    };
  }

  // Unkeyed non-maintenance write (only when requireIdempotencyKey === false)
  if (!rawKey) {
    const out = await params.handler({ principal, requestFingerprint, idempotencyKey: '' });
    const bodyObj =
      out.body && typeof out.body === 'object' && !Array.isArray(out.body)
        ? { ...(out.body as Record<string, unknown>), replayed: false }
        : { ok: true, data: out.body ?? null, replayed: false };
    return {
      status: out.status,
      headers: { 'Cache-Control': 'no-store', ...(out.headers ?? {}) },
      body: bodyObj,
      replayed: false,
      burnedKey: false,
    };
  }

  // 3. Serialized tenant+actor+operation+key lock
  return params.store.withKeyLock<GuardWriteResult>(
    { tenantId, actorId, operation, idempotencyKey: rawKey },
    async (txOps): Promise<GuardWriteResult> => {
      // 4. Always check completed receipt BEFORE checking maintenance gate
      const existing = await txOps.findCompleted();
      if (existing) {
        if (!timingSafeHexEquals(existing.requestFingerprint, requestFingerprint)) {
          return {
            status: 409,
            headers: { 'Cache-Control': 'no-store' },
            body: {
              ok: false,
              code: 'IDEMPOTENCY_CONFLICT',
              error: 'Idempotency-Key was reused with a different payload',
            },
            replayed: false,
            burnedKey: false,
          };
        }
        return {
          status: existing.responseStatus,
          headers: {
            'Cache-Control': 'no-store',
            'X-Idempotency-Replayed': 'true',
          },
          body: withReplayFlag(existing.responseBody),
          replayed: true,
          burnedKey: false,
        };
      }

      // 5. Brand-new write: fail closed during active maintenance window without burning key
      const maint = await resolveMaintenanceFailClosed(params.maintenance);
      if (maint.active) {
        return {
          status: 503,
          headers: {
            'Cache-Control': 'no-store',
            'Retry-After': String(maint.retryAfterSeconds),
          },
          body: {
            ok: false,
            code: 'MAINTENANCE_ACTIVE',
            error: maint.message,
            retryAfterSeconds: maint.retryAfterSeconds,
          },
          replayed: false,
          burnedKey: false,
        };
      }

      // 6. Execute write handler; persist idempotency receipt only for successful 2xx responses
      const out = await params.handler({
        principal: { ...principal, tenantId, userId: actorId },
        requestFingerprint,
        idempotencyKey: rawKey,
      });

      const baseBodyObj =
        out.body && typeof out.body === 'object' && !Array.isArray(out.body)
          ? { ...(out.body as Record<string, unknown>) }
          : { ok: out.status >= 200 && out.status < 300, data: out.body ?? null };

      const isSuccess = out.status >= 200 && out.status < 300;
      if (isSuccess) {
        await txOps.saveCompleted({
          tenantId,
          actorId,
          operation,
          idempotencyKey: rawKey,
          requestFingerprint,
          responseStatus: out.status,
          responseBody: cloneReceiptBody(baseBodyObj),
        });
      }

      return {
        status: out.status,
        headers: { 'Cache-Control': 'no-store', ...(out.headers ?? {}) },
        body: { ...baseBodyObj, replayed: false },
        replayed: false,
        burnedKey: isSuccess,
      };
    }
  );
}

/**
 * Convenience HTTP response writer for Node `http.ServerResponse`.
 */
export function writeGuardResult(res: ServerResponse, result: GuardWriteResult): void {
  const payload = Buffer.from(JSON.stringify(result.body), 'utf8');
  res.writeHead(result.status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Length': payload.length,
    ...result.headers,
  });
  res.end(payload);
}
