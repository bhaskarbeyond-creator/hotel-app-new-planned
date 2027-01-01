/**
 * AtithiOps V4 — HMAC-Signed Opaque Keyset Pagination Cursor Codec
 *
 * Pure, zero-external-dependency (`node:crypto` built-in only) pagination security helper:
 *   1. Encodes `{ createdAtIso, id, tenantId, surface, sortKey, exp }` as `<base64url>.<hmacSha256B64u>`.
 *   2. Verifies HMAC-SHA256 signatures with constant-time `crypto.timingSafeEqual`.
 *   3. Hard-rejects cross-tenant, cross-surface, cross-sortKey replay, expired,
 *      tampered, malformed, prototype-polluting, or oversized (>1024 B) cursors
 *      with structured `400 INVALID_CURSOR`.
 *   4. Exports `clampPageLimit(raw, { defaultLimit: 25, maxLimit: 100 })` failing
 *      closed (`400 INVALID_LIMIT`) on NaN, float, negative, zero, or non-numeric inputs.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_SIGNED_CURSOR_BYTES = 1024;
export const DEFAULT_CURSOR_TTL_MS = 3_600_000; // 1 hour
export const MIN_CURSOR_HMAC_SECRET_BYTES = 16;

export interface PaginationCursorInput {
  readonly createdAtIso: string;
  readonly id: string;
  readonly tenantId: string;
  readonly surface: string;
  readonly sortKey: string;
}

export interface DecodedPaginationCursor extends PaginationCursorInput {
  readonly expiresAtMs: number;
}

export interface CursorContextExpectation {
  readonly tenantId: string;
  readonly surface: string;
  readonly sortKey: string;
}

export interface EncodeCursorOptions {
  readonly ttlMs?: number;
  readonly nowMs?: number;
  readonly maxBytes?: number;
}

export interface DecodeCursorOptions {
  readonly nowMs?: number;
  readonly maxBytes?: number;
}

export type CursorResult<T> =
  | { readonly ok: true; readonly cursor: T }
  | {
      readonly ok: false;
      readonly httpStatus: 400;
      readonly code: 'INVALID_CURSOR';
      readonly reason: string;
    };

export interface ClampPageLimitOptions {
  readonly defaultLimit?: number;
  readonly maxLimit?: number;
}

export type ClampPageLimitResult =
  | { readonly ok: true; readonly limit: number }
  | {
      readonly ok: false;
      readonly httpStatus: 400;
      readonly code: 'INVALID_LIMIT';
      readonly reason: string;
    };

interface SignedWirePayload {
  readonly v: 1;
  readonly createdAtIso: string;
  readonly id: string;
  readonly tenantId: string;
  readonly surface: string;
  readonly sortKey: string;
  readonly exp: number;
}

const BASE64URL_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;
const ISO_8601_UTC_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/;
const CONTROL_OR_NULL_RE = /[\u0000-\u001F\u007F]/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_WIRE_KEYS: ReadonlySet<string> = new Set([
  'v',
  'createdAtIso',
  'id',
  'tenantId',
  'surface',
  'sortKey',
  'exp',
]);

function invalidCursor<T>(reason: string): CursorResult<T> {
  return Object.freeze({
    ok: false,
    httpStatus: 400,
    code: 'INVALID_CURSOR',
    reason,
  });
}

function assertValidSecret(secret: string): void {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < MIN_CURSOR_HMAC_SECRET_BYTES) {
    throw new Error(`Pagination cursor HMAC secret must be at least ${MIN_CURSOR_HMAC_SECRET_BYTES} bytes`);
  }
}

function isValidIsoTimestamp(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 40) return false;
  const m = ISO_8601_UTC_RE.exec(raw);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (hour > 23 || minute > 59 || second > 59) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return false;
  }
  return Number.isFinite(Date.parse(raw));
}

function isSafeTokenField(raw: unknown, maxLen: number): raw is string {
  return (
    typeof raw === 'string' &&
    raw.trim().length > 0 &&
    raw.length <= maxLen &&
    !CONTROL_OR_NULL_RE.test(raw)
  );
}

/**
 * Constant-time SHA-256 equality check for bound context values so mismatched
 * lengths do not short-circuit timing checks.
 */
function constantTimeFieldEqual(a: string, b: string): boolean {
  const dA = createHash('sha256').update(a, 'utf8').digest();
  const dB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(dA, dB);
}

function computeHmacSignature(payloadB64u: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(payloadB64u, 'utf8').digest();
}

/**
 * Encodes `{ createdAtIso, id, tenantId, surface, sortKey }` into an opaque,
 * HMAC-SHA256 signed base64url cursor (`<payloadB64u>.<sigB64u>`), bounded to <= 1024 bytes.
 */
export function encodeSignedPaginationCursor(
  input: PaginationCursorInput,
  secret: string,
  options: EncodeCursorOptions = {}
): string {
  assertValidSecret(secret);

  if (!isValidIsoTimestamp(input.createdAtIso)) {
    throw new Error('INVALID_CURSOR_CREATED_AT_ISO');
  }
  if (!isSafeTokenField(input.id, 128)) {
    throw new Error('INVALID_CURSOR_ID');
  }
  if (!isSafeTokenField(input.tenantId, 128)) {
    throw new Error('INVALID_CURSOR_TENANT_ID');
  }
  if (!isSafeTokenField(input.surface, 128)) {
    throw new Error('INVALID_CURSOR_SURFACE');
  }
  if (!isSafeTokenField(input.sortKey, 128)) {
    throw new Error('INVALID_CURSOR_SORT_KEY');
  }

  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? DEFAULT_CURSOR_TTL_MS;
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new Error('INVALID_NOW_MS');
  }
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error('INVALID_TTL_MS');
  }

  const wire: SignedWirePayload = {
    v: 1,
    createdAtIso: input.createdAtIso,
    id: input.id.trim(),
    tenantId: input.tenantId.trim().toLowerCase(),
    surface: input.surface.trim(),
    sortKey: input.sortKey.trim(),
    exp: Math.floor(nowMs + ttlMs),
  };

  const payloadB64u = Buffer.from(JSON.stringify(wire), 'utf8').toString('base64url');
  const sigB64u = computeHmacSignature(payloadB64u, secret).toString('base64url');
  const encoded = `${payloadB64u}.${sigB64u}`;

  const maxBytes = Math.min(options.maxBytes ?? MAX_SIGNED_CURSOR_BYTES, MAX_SIGNED_CURSOR_BYTES);
  if (Buffer.byteLength(encoded, 'utf8') > maxBytes) {
    throw new Error(`Encoded pagination cursor exceeds ${maxBytes} byte cap`);
  }

  return encoded;
}

/**
 * Verifies signature (`crypto.timingSafeEqual`), byte size (`<= 1024 B`), expiration,
 * JSON prototype safety, and context binding (`tenantId`, `surface`, `sortKey`).
 */
export function decodeSignedPaginationCursor(
  rawCursor: unknown,
  expected: CursorContextExpectation,
  secret: string,
  options: DecodeCursorOptions = {}
): CursorResult<DecodedPaginationCursor> {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < MIN_CURSOR_HMAC_SECRET_BYTES) {
    return invalidCursor('Pagination signing context is unavailable');
  }

  if (typeof rawCursor !== 'string' || rawCursor.length === 0) {
    return invalidCursor('Pagination cursor must be a non-empty string');
  }

  const maxBytes = Math.min(options.maxBytes ?? MAX_SIGNED_CURSOR_BYTES, MAX_SIGNED_CURSOR_BYTES);
  if (Buffer.byteLength(rawCursor, 'utf8') > maxBytes) {
    return invalidCursor(`Pagination cursor exceeds ${maxBytes} byte limit`);
  }

  const parts = rawCursor.split('.');
  if (parts.length !== 2) {
    return invalidCursor('Malformed signed cursor structure');
  }
  const [payloadB64u, sigB64u] = parts;
  if (
    !payloadB64u ||
    !sigB64u ||
    !BASE64URL_SEGMENT_RE.test(payloadB64u) ||
    !BASE64URL_SEGMENT_RE.test(sigB64u)
  ) {
    return invalidCursor('Malformed base64url encoding in cursor');
  }

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64u, 'base64url');
  } catch {
    return invalidCursor('Invalid signature encoding');
  }
  if (providedSig.length !== 32) {
    return invalidCursor('Invalid cursor HMAC digest length');
  }

  const expectedSig = computeHmacSignature(payloadB64u, secret);
  if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
    return invalidCursor('Cursor signature verification failed');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64u, 'base64url').toString('utf8'));
  } catch {
    return invalidCursor('Cursor payload is not valid UTF-8 JSON');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return invalidCursor('Cursor payload must be a plain JSON object');
  }
  const proto = Object.getPrototypeOf(parsed);
  if (proto !== Object.prototype && proto !== null) {
    return invalidCursor('Cursor payload has unexpected prototype');
  }

  const ownKeys = Object.getOwnPropertyNames(parsed);
  if (ownKeys.length !== ALLOWED_WIRE_KEYS.size) {
    return invalidCursor('Cursor payload has unexpected fields');
  }
  for (const key of ownKeys) {
    if (FORBIDDEN_KEYS.has(key) || !ALLOWED_WIRE_KEYS.has(key)) {
      return invalidCursor('Cursor payload contains disallowed field');
    }
  }

  const wire = parsed as Partial<SignedWirePayload>;
  if (wire.v !== 1) {
    return invalidCursor('Unsupported cursor version');
  }
  if (!isValidIsoTimestamp(wire.createdAtIso)) {
    return invalidCursor('Invalid cursor timestamp');
  }
  if (
    !isSafeTokenField(wire.id, 128) ||
    !isSafeTokenField(wire.tenantId, 128) ||
    !isSafeTokenField(wire.surface, 128) ||
    !isSafeTokenField(wire.sortKey, 128)
  ) {
    return invalidCursor('Invalid cursor identity or sort metadata');
  }
  if (typeof wire.exp !== 'number' || !Number.isFinite(wire.exp) || wire.exp <= 0) {
    return invalidCursor('Invalid cursor expiration timestamp');
  }

  const nowMs = options.nowMs ?? Date.now();
  if (!Number.isFinite(nowMs) || nowMs > wire.exp) {
    return invalidCursor('Pagination cursor has expired');
  }

  if (
    !isSafeTokenField(expected.tenantId, 128) ||
    !isSafeTokenField(expected.surface, 128) ||
    !isSafeTokenField(expected.sortKey, 128)
  ) {
    return invalidCursor('Expected pagination context is invalid');
  }

  const normalizedActualTenant = wire.tenantId.trim().toLowerCase();
  const normalizedExpectedTenant = expected.tenantId.trim().toLowerCase();
  if (!constantTimeFieldEqual(normalizedActualTenant, normalizedExpectedTenant)) {
    return invalidCursor('Cursor tenant scope mismatch');
  }
  if (!constantTimeFieldEqual(wire.surface, expected.surface.trim())) {
    return invalidCursor('Cursor surface scope mismatch');
  }
  if (!constantTimeFieldEqual(wire.sortKey, expected.sortKey.trim())) {
    return invalidCursor('Cursor sortKey mismatch');
  }

  return Object.freeze({
    ok: true,
    cursor: Object.freeze({
      createdAtIso: wire.createdAtIso,
      id: wire.id,
      tenantId: normalizedActualTenant,
      surface: wire.surface,
      sortKey: wire.sortKey,
      expiresAtMs: wire.exp,
    }),
  });
}

/**
 * Clamps a page `limit` parameter to `[1, maxLimit]` (returning `defaultLimit` ONLY
 * when `raw` is omitted/undefined/null/empty). Fails closed (`400 INVALID_LIMIT`)
 * on `NaN`, `Infinity`, floats, negatives, zero, or non-integer inputs.
 */
export function clampPageLimit(
  raw: unknown,
  options: ClampPageLimitOptions = {}
): ClampPageLimitResult {
  const maxLimit = options.maxLimit ?? 100;
  const defaultLimit = options.defaultLimit ?? 25;

  if (!Number.isSafeInteger(maxLimit) || maxLimit < 1) {
    throw new Error('maxLimit must be a positive safe integer');
  }
  if (!Number.isSafeInteger(defaultLimit) || defaultLimit < 1 || defaultLimit > maxLimit) {
    throw new Error('defaultLimit must be a positive safe integer <= maxLimit');
  }

  if (raw === undefined || raw === null) {
    return Object.freeze({ ok: true, limit: defaultLimit });
  }

  let parsedInt: number;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) {
      return Object.freeze({
        ok: false,
        httpStatus: 400,
        code: 'INVALID_LIMIT',
        reason: 'limit must be a finite whole integer',
      });
    }
    parsedInt = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') {
      return Object.freeze({ ok: true, limit: defaultLimit });
    }
    if (!/^[+-]?\d+$/.test(trimmed)) {
      return Object.freeze({
        ok: false,
        httpStatus: 400,
        code: 'INVALID_LIMIT',
        reason: 'limit must be an integer without decimals or non-digit characters',
      });
    }
    parsedInt = Number(trimmed);
  } else {
    return Object.freeze({
      ok: false,
      httpStatus: 400,
      code: 'INVALID_LIMIT',
      reason: 'limit must be an integer',
    });
  }

  if (!Number.isSafeInteger(parsedInt) || parsedInt <= 0) {
    return Object.freeze({
      ok: false,
      httpStatus: 400,
      code: 'INVALID_LIMIT',
      reason: 'limit must be a positive safe integer >= 1',
    });
  }

  return Object.freeze({
    ok: true,
    limit: Math.min(parsedInt, maxLimit),
  });
}
