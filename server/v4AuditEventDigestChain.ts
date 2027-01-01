import crypto from 'node:crypto';

export type AuditChainViolationCode =
  | 'INVALID_INPUT'
  | 'EMPTY_CHAIN'
  | 'RAW_PII_KEY_REJECTED'
  | 'UNSAFE_NUMBER_OR_PAISE'
  | 'CIRCULAR_REFERENCE'
  | 'MAX_DEPTH_EXCEEDED'
  | 'MALFORMED_DIGEST'
  | 'TENANT_MISMATCH'
  | 'SEQUENCE_GAP'
  | 'PREV_DIGEST_MISMATCH'
  | 'DIGEST_VERIFICATION_FAILED';

export type AllowedAuditRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export interface AuditEventInput {
  tenantId: string;
  seq: number;
  occurredAt: string;
  actorId: string;
  actorRole?: AllowedAuditRole;
  action: string;
  payload: Record<string, unknown>;
}

export interface SignedAuditChainEntry {
  tenantId: string;
  seq: number;
  occurredAt: string;
  actorId: string;
  actorRole?: AllowedAuditRole;
  action: string;
  payload: Record<string, unknown>;
  prevDigest: string;
  eventDigest: string;
  canonicalEventJson: string;
}

export interface VerifyAuditChainOptions {
  tenantId: string;
  hmacKey: string | Buffer;
  genesisDigest?: string;
  startSeq?: number;
}

export interface AuditChainVerificationResult {
  ok: boolean;
  verifiedCount: number;
  headDigest: string | null;
  violation?: {
    index: number;
    seq: number | null;
    code: AuditChainViolationCode;
    message: string;
  };
}

export class AuditDigestChainError extends Error {
  readonly code: AuditChainViolationCode;

  constructor(code: AuditChainViolationCode, message: string) {
    super(message);
    this.name = 'AuditDigestChainError';
    this.code = code;
  }
}

const ALLOWED_ROLES = new Set<string>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
const BANNED_PII_SEGMENTS = new Set<string>([
  'aadhaar',
  'aadhar',
  'pan',
  'otp',
  'password',
  'secret',
  'token',
]);
const STRICT_HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const INTEGER_STRING_RE = /^-?(?:0|[1-9]\d*)$/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
const MAX_CANONICAL_DEPTH = 32;
const SHA256_BYTES = 32;

function splitKeySegments(key: string): string[] {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  return spaced
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isRejectedPiiKey(key: string): boolean {
  const segments = splitKeySegments(key);
  return segments.some((seg) => BANNED_PII_SEGMENTS.has(seg));
}

function isPaiseKey(key: string): boolean {
  const segments = splitKeySegments(key);
  return segments.length > 0 && segments[segments.length - 1] === 'paise';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateIdentifier(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new AuditDigestChainError('INVALID_INPUT', `${fieldName} must be a non-empty string.`);
  }
  if (value.length === 0 || value.trim() !== value || CONTROL_CHARS_RE.test(value)) {
    throw new AuditDigestChainError(
      'INVALID_INPUT',
      `${fieldName} must be trimmed, non-empty, and free of control characters.`
    );
  }
  return value;
}

function assertValidHmacKey(hmacKey: unknown): string | Buffer {
  if (typeof hmacKey === 'string') {
    if (hmacKey.length === 0) {
      throw new AuditDigestChainError('INVALID_INPUT', 'HMAC key must be non-empty.');
    }
    return hmacKey;
  }
  if (Buffer.isBuffer(hmacKey)) {
    if (hmacKey.length === 0) {
      throw new AuditDigestChainError('INVALID_INPUT', 'HMAC key buffer must be non-empty.');
    }
    return hmacKey;
  }
  throw new AuditDigestChainError('INVALID_INPUT', 'HMAC key must be a string or Buffer.');
}

function assertValidHexDigest(value: unknown, label: string): string {
  if (typeof value !== 'string' || !STRICT_HEX_64_RE.test(value)) {
    throw new AuditDigestChainError(
      'MALFORMED_DIGEST',
      `${label} must be an exact 64-character SHA-256 hex digest.`
    );
  }
  return value.toLowerCase();
}

function canonicalizeNode(
  value: unknown,
  path: string,
  depth: number,
  seen: WeakSet<object>,
  insidePaiseKey: boolean
): string {
  if (depth > MAX_CANONICAL_DEPTH) {
    throw new AuditDigestChainError(
      'MAX_DEPTH_EXCEEDED',
      `Audit payload exceeded max nesting depth (${MAX_CANONICAL_DEPTH}) at ${path}.`
    );
  }

  if (value === null) {
    if (insidePaiseKey) {
      throw new AuditDigestChainError(
        'UNSAFE_NUMBER_OR_PAISE',
        `Paise field at ${path} cannot be null; use bigint or exact integer string.`
      );
    }
    return 'null';
  }

  if (typeof value === 'boolean') {
    if (insidePaiseKey) {
      throw new AuditDigestChainError(
        'UNSAFE_NUMBER_OR_PAISE',
        `Paise field at ${path} cannot be boolean.`
      );
    }
    return value ? 'true' : 'false';
  }

  if (typeof value === 'bigint') {
    return JSON.stringify(value.toString(10));
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new AuditDigestChainError(
        'UNSAFE_NUMBER_OR_PAISE',
        `Non-finite number encountered at ${path}.`
      );
    }
    if (insidePaiseKey) {
      throw new AuditDigestChainError(
        'UNSAFE_NUMBER_OR_PAISE',
        `Unsafe raw numeric money value at ${path}; serialize *_paise/*Paise fields as bigint or integer string.`
      );
    }
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }

  if (typeof value === 'string') {
    if (insidePaiseKey && !INTEGER_STRING_RE.test(value)) {
      throw new AuditDigestChainError(
        'UNSAFE_NUMBER_OR_PAISE',
        `Malformed paise integer string "${value}" at ${path}.`
      );
    }
    return JSON.stringify(value);
  }

  if (typeof value !== 'object') {
    throw new AuditDigestChainError(
      'INVALID_INPUT',
      `Unsupported value type "${typeof value}" at ${path}.`
    );
  }

  if (insidePaiseKey) {
    throw new AuditDigestChainError(
      'UNSAFE_NUMBER_OR_PAISE',
      `Paise field at ${path} must be bigint or integer string, not an object/array.`
    );
  }

  if (seen.has(value)) {
    throw new AuditDigestChainError(
      'CIRCULAR_REFERENCE',
      `Circular reference detected at ${path}.`
    );
  }
  seen.add(value);

  try {
    if (Array.isArray(value)) {
      const serializedItems = value.map((item, idx) =>
        canonicalizeNode(
          item === undefined ? null : item,
          `${path}[${idx}]`,
          depth + 1,
          seen,
          false
        )
      );
      return `[${serializedItems.join(',')}]`;
    }

    if (!isPlainObject(value)) {
      throw new AuditDigestChainError(
        'INVALID_INPUT',
        `Non-plain object prototype encountered at ${path}.`
      );
    }

    const sortedKeys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const pairs: string[] = [];

    for (const key of sortedKeys) {
      const childPath = `${path}.${key}`;
      if (isRejectedPiiKey(key)) {
        throw new AuditDigestChainError(
          'RAW_PII_KEY_REJECTED',
          `Raw PII or secret key "${key}" rejected at ${childPath}.`
        );
      }

      const childVal = value[key];
      if (childVal === undefined) {
        continue;
      }

      const serializedVal = canonicalizeNode(
        childVal,
        childPath,
        depth + 1,
        seen,
        isPaiseKey(key)
      );
      pairs.push(`${JSON.stringify(key)}:${serializedVal}`);
    }

    return `{${pairs.join(',')}}`;
  } finally {
    seen.delete(value);
  }
}

/**
 * Deterministically canonicalizes an audit event payload into recursive key-sorted,
 * BigInt-safe JSON while failing closed on any raw PII/secret key or unsafe paise number.
 */
export function canonicalizeAuditEvent(event: AuditEventInput): string {
  if (!event || typeof event !== 'object') {
    throw new AuditDigestChainError('INVALID_INPUT', 'Audit event object is required.');
  }

  const tenantId = validateIdentifier(event.tenantId, 'tenantId');
  const occurredAt = validateIdentifier(event.occurredAt, 'occurredAt');
  const actorId = validateIdentifier(event.actorId, 'actorId');
  const action = validateIdentifier(event.action, 'action');

  if (!Number.isSafeInteger(event.seq) || event.seq < 0) {
    throw new AuditDigestChainError(
      'INVALID_INPUT',
      'Audit event seq must be a non-negative safe integer.'
    );
  }

  if (event.actorRole !== undefined && !ALLOWED_ROLES.has(event.actorRole)) {
    throw new AuditDigestChainError(
      'INVALID_INPUT',
      `Invalid actorRole "${String(event.actorRole)}"; expected ADMIN | BUYER | AGENCY | WORKER.`
    );
  }

  if (!isPlainObject(event.payload)) {
    throw new AuditDigestChainError(
      'INVALID_INPUT',
      'Audit event payload must be a plain record object.'
    );
  }

  const normalizedRecord: Record<string, unknown> = {
    action,
    actorId,
    occurredAt,
    payload: event.payload,
    seq: event.seq,
    tenantId,
  };
  if (event.actorRole !== undefined) {
    normalizedRecord.actorRole = event.actorRole;
  }

  return canonicalizeNode(normalizedRecord, '$', 0, new WeakSet<object>(), false);
}

/**
 * Computes an explicit tenant-bound HMAC-SHA256 genesis digest anchor.
 */
export function computeAuditGenesisDigest(
  tenantId: string,
  hmacKey: string | Buffer
): string {
  const validTenant = validateIdentifier(tenantId, 'tenantId');
  const validKey = assertValidHmacKey(hmacKey);
  return crypto
    .createHmac('sha256', validKey)
    .update(`ATITHIOPS_V4_AUDIT_GENESIS:${JSON.stringify([validTenant])}`, 'utf8')
    .digest('hex');
}

function computeChainLinkDigest(
  prevDigest: string,
  canonicalEventJson: string,
  hmacKey: string | Buffer
): string {
  return crypto
    .createHmac('sha256', hmacKey)
    .update(`ATITHIOPS_V4_AUDIT_LINK:${prevDigest}:${canonicalEventJson}`, 'utf8')
    .digest('hex');
}

function constantTimeHexEquals(hexA: string, hexB: string): boolean {
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  if (bufA.length !== SHA256_BYTES || bufB.length !== SHA256_BYTES) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Canonicalizes an audit event and appends a keyed HMAC-SHA256 chain link
 * bound to `prevDigest`.
 */
export function appendAuditChainEvent(
  event: AuditEventInput,
  prevDigest: string,
  hmacKey: string | Buffer
): SignedAuditChainEntry {
  const validKey = assertValidHmacKey(hmacKey);
  const normalizedPrev = assertValidHexDigest(prevDigest, 'prevDigest');
  const canonicalEventJson = canonicalizeAuditEvent(event);
  const eventDigest = computeChainLinkDigest(normalizedPrev, canonicalEventJson, validKey);

  return {
    tenantId: event.tenantId,
    seq: event.seq,
    occurredAt: event.occurredAt,
    actorId: event.actorId,
    ...(event.actorRole !== undefined ? { actorRole: event.actorRole } : {}),
    action: event.action,
    payload: event.payload,
    prevDigest: normalizedPrev,
    eventDigest,
    canonicalEventJson,
  };
}

/**
 * Builds a complete cryptographic audit digest chain starting from the explicit genesis digest.
 */
export function buildAuditDigestChain(
  events: readonly AuditEventInput[],
  options: VerifyAuditChainOptions
): { genesisDigest: string; entries: SignedAuditChainEntry[]; headDigest: string } {
  const validTenant = validateIdentifier(options.tenantId, 'tenantId');
  const validKey = assertValidHmacKey(options.hmacKey);
  if (!Array.isArray(events) || events.length === 0) {
    throw new AuditDigestChainError('EMPTY_CHAIN', 'Cannot build an empty audit chain.');
  }

  const startSeq = options.startSeq ?? 1;
  if (!Number.isSafeInteger(startSeq) || startSeq < 0) {
    throw new AuditDigestChainError('INVALID_INPUT', 'startSeq must be a non-negative integer.');
  }

  const genesisDigest =
    options.genesisDigest !== undefined
      ? assertValidHexDigest(options.genesisDigest, 'genesisDigest')
      : computeAuditGenesisDigest(validTenant, validKey);

  let currentPrev = genesisDigest;
  const entries: SignedAuditChainEntry[] = [];

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    if (ev.tenantId !== validTenant) {
      throw new AuditDigestChainError(
        'TENANT_MISMATCH',
        `Event at index ${i} belongs to tenant "${ev.tenantId}", expected "${validTenant}".`
      );
    }
    const expectedSeq = startSeq + i;
    if (ev.seq !== expectedSeq) {
      throw new AuditDigestChainError(
        'SEQUENCE_GAP',
        `Event at index ${i} has seq ${ev.seq}, expected contiguous seq ${expectedSeq}.`
      );
    }
    const entry = appendAuditChainEvent(ev, currentPrev, validKey);
    entries.push(entry);
    currentPrev = entry.eventDigest;
  }

  return {
    genesisDigest,
    entries,
    headDigest: currentPrev,
  };
}

/**
 * Verifies an append-only audit digest chain fail-closed, detecting single-byte tampering,
 * sequence gaps, reordered events, PII leaks, or cross-tenant splice attacks.
 */
export function verifyAuditDigestChain(
  entries: readonly SignedAuditChainEntry[],
  options: VerifyAuditChainOptions
): AuditChainVerificationResult {
  let validTenant: string;
  let validKey: string | Buffer;
  let expectedPrevDigest: string;
  const startSeq = options.startSeq ?? 1;

  try {
    validTenant = validateIdentifier(options.tenantId, 'tenantId');
    validKey = assertValidHmacKey(options.hmacKey);
    if (!Number.isSafeInteger(startSeq) || startSeq < 0) {
      throw new AuditDigestChainError('INVALID_INPUT', 'startSeq must be a non-negative integer.');
    }
    expectedPrevDigest =
      options.genesisDigest !== undefined
        ? assertValidHexDigest(options.genesisDigest, 'genesisDigest')
        : computeAuditGenesisDigest(validTenant, validKey);
  } catch (err) {
    const chainErr =
      err instanceof AuditDigestChainError
        ? err
        : new AuditDigestChainError('INVALID_INPUT', String(err));
    return {
      ok: false,
      verifiedCount: 0,
      headDigest: null,
      violation: {
        index: -1,
        seq: null,
        code: chainErr.code,
        message: chainErr.message,
      },
    };
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      ok: false,
      verifiedCount: 0,
      headDigest: null,
      violation: {
        index: -1,
        seq: null,
        code: 'EMPTY_CHAIN',
        message: 'Audit chain must contain at least one entry.',
      },
    };
  }

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const expectedSeq = startSeq + i;

    if (!entry || typeof entry !== 'object') {
      return {
        ok: false,
        verifiedCount: i,
        headDigest: i === 0 ? null : expectedPrevDigest,
        violation: {
          index: i,
          seq: null,
          code: 'INVALID_INPUT',
          message: `Chain entry at index ${i} is missing or non-object.`,
        },
      };
    }

    if (entry.tenantId !== validTenant) {
      return {
        ok: false,
        verifiedCount: i,
        headDigest: i === 0 ? null : expectedPrevDigest,
        violation: {
          index: i,
          seq: typeof entry.seq === 'number' ? entry.seq : null,
          code: 'TENANT_MISMATCH',
          message: `Cross-tenant splice or tenant mismatch at index ${i}: got "${String(entry.tenantId)}", expected "${validTenant}".`,
        },
      };
    }

    if (entry.seq !== expectedSeq) {
      return {
        ok: false,
        verifiedCount: i,
        headDigest: i === 0 ? null : expectedPrevDigest,
        violation: {
          index: i,
          seq: typeof entry.seq === 'number' ? entry.seq : null,
          code: 'SEQUENCE_GAP',
          message: `Sequence mismatch at index ${i}: got ${String(entry.seq)}, expected ${expectedSeq}.`,
        },
      };
    }

    let providedPrev: string;
    let providedEventDigest: string;
    try {
      providedPrev = assertValidHexDigest(entry.prevDigest, `entries[${i}].prevDigest`);
      providedEventDigest = assertValidHexDigest(entry.eventDigest, `entries[${i}].eventDigest`);
    } catch (err) {
      const chainErr = err as AuditDigestChainError;
      return {
        ok: false,
        verifiedCount: i,
        headDigest: i === 0 ? null : expectedPrevDigest,
        violation: {
          index: i,
          seq: entry.seq,
          code: chainErr.code,
          message: chainErr.message,
        },
      };
    }

    if (!constantTimeHexEquals(providedPrev, expectedPrevDigest)) {
      return {
        ok: false,
        verifiedCount: i,
        headDigest: i === 0 ? null : expectedPrevDigest,
        violation: {
          index: i,
          seq: entry.seq,
          code: 'PREV_DIGEST_MISMATCH',
          message: `Previous digest link broken at index ${i} (seq ${entry.seq}).`,
        },
      };
    }

    let recomputedCanonical: string;
    try {
      recomputedCanonical = canonicalizeAuditEvent({
        tenantId: entry.tenantId,
        seq: entry.seq,
        occurredAt: entry.occurredAt,
        actorId: entry.actorId,
        ...(entry.actorRole !== undefined ? { actorRole: entry.actorRole } : {}),
        action: entry.action,
        payload: entry.payload,
      });
    } catch (err) {
      const chainErr =
        err instanceof AuditDigestChainError
          ? err
          : new AuditDigestChainError('INVALID_INPUT', String(err));
      return {
        ok: false,
        verifiedCount: i,
        headDigest: i === 0 ? null : expectedPrevDigest,
        violation: {
          index: i,
          seq: entry.seq,
          code: chainErr.code,
          message: chainErr.message,
        },
      };
    }

    if (entry.canonicalEventJson !== recomputedCanonical) {
      return {
        ok: false,
        verifiedCount: i,
        headDigest: i === 0 ? null : expectedPrevDigest,
        violation: {
          index: i,
          seq: entry.seq,
          code: 'DIGEST_VERIFICATION_FAILED',
          message: `Stored canonicalEventJson drifted from canonicalized fields at index ${i} (seq ${entry.seq}).`,
        },
      };
    }

    const expectedEventDigest = computeChainLinkDigest(
      expectedPrevDigest,
      recomputedCanonical,
      validKey
    );

    if (!constantTimeHexEquals(providedEventDigest, expectedEventDigest)) {
      return {
        ok: false,
        verifiedCount: i,
        headDigest: i === 0 ? null : expectedPrevDigest,
        violation: {
          index: i,
          seq: entry.seq,
          code: 'DIGEST_VERIFICATION_FAILED',
          message: `HMAC-SHA256 digest mismatch at index ${i} (seq ${entry.seq}).`,
        },
      };
    }

    expectedPrevDigest = expectedEventDigest;
  }

  return {
    ok: true,
    verifiedCount: entries.length,
    headDigest: expectedPrevDigest,
  };
}
