/**
 * AtithiOps V14.84 — Pack W14 Standalone Durable Callback & Idempotency Guard
 *
 * Enforces fail-closed invariants for webhook/callback handlers (P1-07):
 *   1. `requireDurableStoreForCallback(activePool, res, meta)` fails closed with HTTP 503
 *      and `{ ok: false, error: 'DURABLE_STORE_REQUIRED', accepted: false, persisted: false, durableStorage: false }`
 *      whenever `activePool` is null/undefined (or lacks `.query`). NEVER falls back to in-memory
 *      acknowledgment and NEVER emits HTTP 200 without durable persistence.
 *   2. `validateCallbackIdempotencyKey(key)` validates callback idempotency keys, rejecting
 *      non-string, empty, whitespace-padded, malformed, or oversized (> 128 chars) keys with
 *      HTTP 400 `INVALID_IDEMPOTENCY_KEY`.
 */

import type { ServerResponse } from 'node:http';

export const MAX_CALLBACK_IDEMPOTENCY_KEY_LENGTH = 128;

const SAFE_IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:/-]+$/;
const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface DurablePoolLike {
  query: (sql: string, params?: readonly unknown[]) => Promise<unknown>;
}

export interface CallbackResponseLike {
  writableEnded?: boolean;
  statusCode: number;
  setHeader: (name: string, value: string) => unknown;
  end: (chunk?: string) => unknown;
}

export interface CallbackGuardMeta {
  route?: string;
  provider?: string;
  requestId?: string;
  eventType?: string;
}

export interface DurableStoreRequiredPayload {
  ok: false;
  error: 'DURABLE_STORE_REQUIRED';
  accepted: false;
  persisted: false;
  durableStorage: false;
  message?: string;
  meta?: CallbackGuardMeta;
}

export type DurableCallbackGuardResult<TPool extends DurablePoolLike = DurablePoolLike> =
  | {
      ok: true;
      pool: TPool;
      durableStorage: true;
    }
  | {
      ok: false;
      status: 503;
      error: 'DURABLE_STORE_REQUIRED';
      accepted: false;
      persisted: false;
      durableStorage: false;
      pool: null;
      payload: DurableStoreRequiredPayload;
    };

export type IdempotencyKeyRejectionReason =
  | 'NON_STRING'
  | 'EMPTY'
  | 'WHITESPACE_PADDED'
  | 'CONTAINS_WHITESPACE'
  | 'OVERSIZED'
  | 'MALFORMED_CHARS';

export interface InvalidIdempotencyKeyEnvelope {
  ok: false;
  status: 400;
  error: 'INVALID_IDEMPOTENCY_KEY';
  accepted: false;
  persisted: false;
  message: string;
}

export type IdempotencyKeyValidationResult =
  | {
      ok: true;
      key: string;
      isUuid: boolean;
    }
  | {
      ok: false;
      status: 400;
      error: 'INVALID_IDEMPOTENCY_KEY';
      reason: IdempotencyKeyRejectionReason;
      message: string;
      envelope: InvalidIdempotencyKeyEnvelope;
    };

export type CombinedCallbackGuardResult<TPool extends DurablePoolLike = DurablePoolLike> =
  | {
      ok: true;
      pool: TPool;
      key: string;
      isUuid: boolean;
      durableStorage: true;
    }
  | Exclude<DurableCallbackGuardResult<TPool>, { ok: true }>
  | Exclude<IdempotencyKeyValidationResult, { ok: true }>;

function isValidDurablePool<TPool extends DurablePoolLike>(
  pool: TPool | null | undefined
): pool is TPool {
  return (
    Boolean(pool) &&
    typeof pool === 'object' &&
    typeof (pool as DurablePoolLike).query === 'function'
  );
}

function sanitizeMeta(meta?: CallbackGuardMeta): CallbackGuardMeta | undefined {
  if (!meta || typeof meta !== 'object') return undefined;
  const cleaned: CallbackGuardMeta = {};
  if (typeof meta.route === 'string' && meta.route.trim()) cleaned.route = meta.route.trim();
  if (typeof meta.provider === 'string' && meta.provider.trim()) {
    cleaned.provider = meta.provider.trim();
  }
  if (typeof meta.requestId === 'string' && meta.requestId.trim()) {
    cleaned.requestId = meta.requestId.trim();
  }
  if (typeof meta.eventType === 'string' && meta.eventType.trim()) {
    cleaned.eventType = meta.eventType.trim();
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function writeJsonResponse(
  res: ServerResponse | CallbackResponseLike | null | undefined,
  status: number,
  body: unknown
): void {
  if (!res || res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/**
 * Fails closed with HTTP 503 `{ ok: false, error: 'DURABLE_STORE_REQUIRED', accepted: false, persisted: false, durableStorage: false }`
 * whenever `activePool` is null/undefined (or does not expose a `.query` method).
 * Never falls back to in-memory acknowledgment and never writes HTTP 200 on pass-through.
 */
export function requireDurableStoreForCallback<TPool extends DurablePoolLike = DurablePoolLike>(
  activePool: TPool | null | undefined,
  res?: ServerResponse | CallbackResponseLike | null,
  meta?: CallbackGuardMeta
): DurableCallbackGuardResult<TPool> {
  if (isValidDurablePool(activePool)) {
    return {
      ok: true,
      pool: activePool,
      durableStorage: true,
    };
  }

  const cleanedMeta = sanitizeMeta(meta);
  const payload: DurableStoreRequiredPayload = {
    ok: false,
    error: 'DURABLE_STORE_REQUIRED',
    accepted: false,
    persisted: false,
    durableStorage: false,
    ...(cleanedMeta ? { meta: cleanedMeta } : {}),
  };

  writeJsonResponse(res, 503, payload);

  return {
    ok: false,
    status: 503,
    error: 'DURABLE_STORE_REQUIRED',
    accepted: false,
    persisted: false,
    durableStorage: false,
    pool: null,
    payload,
  };
}

function buildInvalidIdempotencyKey(
  reason: IdempotencyKeyRejectionReason,
  message: string
): Exclude<IdempotencyKeyValidationResult, { ok: true }> {
  return {
    ok: false,
    status: 400,
    error: 'INVALID_IDEMPOTENCY_KEY',
    reason,
    message,
    envelope: {
      ok: false,
      status: 400,
      error: 'INVALID_IDEMPOTENCY_KEY',
      accepted: false,
      persisted: false,
      message,
    },
  };
}

/**
 * Validates callback/webhook idempotency keys strictly.
 * Rejects non-strings, empty values, leading/trailing/internal whitespace, oversized keys (> 128 chars),
 * and unsafe/malformed characters with `400 INVALID_IDEMPOTENCY_KEY`.
 */
export function validateCallbackIdempotencyKey(key: unknown): IdempotencyKeyValidationResult {
  if (typeof key !== 'string') {
    return buildInvalidIdempotencyKey(
      'NON_STRING',
      'Callback idempotency key must be a non-empty string.'
    );
  }
  if (key.length === 0) {
    return buildInvalidIdempotencyKey('EMPTY', 'Callback idempotency key must not be empty.');
  }
  if (key.trim() !== key) {
    return buildInvalidIdempotencyKey(
      'WHITESPACE_PADDED',
      'Callback idempotency key must not have leading or trailing whitespace.'
    );
  }
  if (/\s/.test(key)) {
    return buildInvalidIdempotencyKey(
      'CONTAINS_WHITESPACE',
      'Callback idempotency key must not contain whitespace.'
    );
  }
  if (key.length > MAX_CALLBACK_IDEMPOTENCY_KEY_LENGTH) {
    return buildInvalidIdempotencyKey(
      'OVERSIZED',
      `Callback idempotency key exceeds maximum length of ${MAX_CALLBACK_IDEMPOTENCY_KEY_LENGTH} characters.`
    );
  }
  if (!SAFE_IDEMPOTENCY_KEY_REGEX.test(key) || key.includes('..')) {
    return buildInvalidIdempotencyKey(
      'MALFORMED_CHARS',
      'Callback idempotency key contains unsupported characters.'
    );
  }

  return {
    ok: true,
    key,
    isUuid: STRICT_UUID_REGEX.test(key),
  };
}

/**
 * Combined callback preflight guard:
 *   1. Validates `idempotencyKey` (`400 INVALID_IDEMPOTENCY_KEY` on malformed/empty/oversized input).
 *   2. Requires a live `activePool` (`503 DURABLE_STORE_REQUIRED` when absent).
 */
export function guardDurableCallbackRequest<TPool extends DurablePoolLike = DurablePoolLike>(
  activePool: TPool | null | undefined,
  res: ServerResponse | CallbackResponseLike | null | undefined,
  idempotencyKey: unknown,
  meta?: CallbackGuardMeta
): CombinedCallbackGuardResult<TPool> {
  const keyCheck = validateCallbackIdempotencyKey(idempotencyKey);
  if (!keyCheck.ok) {
    writeJsonResponse(res, 400, keyCheck.envelope);
    return keyCheck;
  }
  const storeCheck = requireDurableStoreForCallback(activePool, res, meta);
  if (!storeCheck.ok) {
    return storeCheck;
  }
  return {
    ok: true,
    pool: storeCheck.pool,
    key: keyCheck.key,
    isUuid: keyCheck.isUuid,
    durableStorage: true,
  };
}
