/**
 * AtithiOps V4 — Pure HMAC-SHA256 Audit Hash-Chain Builder & Tamper-Evident Verifier
 *
 * Security & Integrity Guarantees:
 *   1. Deterministic canonical JSON payload serialization (sorted object keys,
 *      BigInt-safe decimal strings) -> SHA-256 `payloadDigestHex` commitment.
 *   2. Domain-separated HMAC-SHA256 link preimage binding:
 *        - schemaVersion + domain tag
 *        - tenantId
 *        - seq (strict monotonic 1-based sequence)
 *        - eventId + occurredAtIso + actorId + action
 *        - payloadDigestHex
 *        - prevMacHex (anchored to genesis digest at seq=1)
 *        - hmacKeyId (key-ID pinning prevents cross-key substitution)
 *   3. Constant-time digest comparison via `crypto.timingSafeEqual` (handles
 *      length mismatch & non-hex inputs cleanly without throwing RangeError).
 *   4. Seamless key rotation via `hmacKeyId` (`ACTIVE` for signing+verify,
 *      `VERIFY_ONLY` for retired historical entries, `REVOKED` rejected).
 *   5. Fail-closed on missing, empty, or weak secrets — ZERO hardcoded fallback.
 */

import crypto from 'node:crypto';

export const AUDIT_CHAIN_SCHEMA_VERSION = '1' as const;
export const AUDIT_CHAIN_DOMAIN_TAG = 'ATITHIOPS_V4_AUDIT_CHAIN_V1' as const;
export const AUDIT_CHAIN_GENESIS_DOMAIN = 'ATITHIOPS_V4_AUDIT_CHAIN_GENESIS_V1' as const;
export const AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE = 'AUDIT_CHAIN_SECRET_UNCONFIGURED' as const;
export const MIN_AUDIT_CHAIN_SECRET_LENGTH = 16;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const SAFE_KEY_ID_RE = /^[A-Za-z0-9._:-]{2,64}$/;
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{2,96}$/;
const CONTROL_CHAR_RE = /[\r\n\0\x00-\x1f\x7f]/;

export type AuditChainKeyStatus = 'ACTIVE' | 'VERIFY_ONLY' | 'REVOKED';

export interface AuditChainKeyEntry {
  readonly secret: string;
  readonly status?: AuditChainKeyStatus;
}

export interface AuditChainKeyRing {
  readonly activeKeyId?: string;
  readonly keys: Readonly<Record<string, string | AuditChainKeyEntry>>;
  readonly revokedKeyIds?: readonly string[];
}

export type AuditChainKeyRingInput =
  | AuditChainKeyRing
  | Readonly<Record<string, string | undefined>>;

export type AuditChainFailureCode =
  | 'AUDIT_CHAIN_SECRET_UNCONFIGURED'
  | 'CHAIN_EMPTY'
  | 'ENTRY_MALFORMED'
  | 'GENESIS_MISMATCH'
  | 'SEQ_GAP_OR_REORDER'
  | 'TENANT_MISMATCH'
  | 'TIMESTAMP_REGRESSION'
  | 'PAYLOAD_DIGEST_MISMATCH'
  | 'UNKNOWN_KEY_ID'
  | 'KEY_ID_REVOKED'
  | 'SIGNING_WITH_NON_ACTIVE_KEY'
  | 'HMAC_MISMATCH';

export class AuditChainError extends Error {
  public readonly status: 400 | 403 | 409 | 503;
  public readonly code: AuditChainFailureCode;

  constructor(
    status: 400 | 403 | 409 | 503,
    code: AuditChainFailureCode,
    message: string
  ) {
    super(message);
    this.name = 'AuditChainError';
    this.status = status;
    this.code = code;
  }
}

export interface AuditChainEventInput<TPayload = unknown> {
  readonly tenantId: string;
  readonly eventId: string;
  readonly occurredAtIso: string;
  readonly actorId: string;
  readonly action: string;
  readonly payload: TPayload;
}

export interface AuditChainEntry<TPayload = unknown> {
  readonly schemaVersion: typeof AUDIT_CHAIN_SCHEMA_VERSION;
  readonly algorithm: 'HMAC-SHA256';
  readonly tenantId: string;
  readonly seq: number;
  readonly eventId: string;
  readonly occurredAtIso: string;
  readonly actorId: string;
  readonly action: string;
  readonly payload: TPayload;
  readonly payloadDigestHex: string;
  readonly prevMacHex: string;
  readonly hmacKeyId: string;
  readonly macHex: string;
}

export interface BuildChainOptions {
  readonly hmacKeyId?: string;
  readonly startSeq?: number;
  readonly genesisMacHex?: string;
  readonly chainScope?: string;
}

export interface VerifyChainOptions {
  readonly expectedTenantId?: string;
  readonly expectedStartSeq?: number;
  readonly expectedGenesisMacHex?: string;
  readonly chainScope?: string;
  readonly allowEmpty?: boolean;
  readonly enforceMonotonicTimestamps?: boolean;
}

export interface AuditChainVerificationFailure {
  readonly index: number;
  readonly expectedSeq: number;
  readonly actualSeq: number | null;
  readonly eventId: string | null;
  readonly hmacKeyId: string | null;
  readonly code: AuditChainFailureCode;
  readonly reason: string;
}

export type AuditChainVerificationResult =
  | {
      readonly valid: true;
      readonly verifiedCount: number;
      readonly totalCount: number;
      readonly expectedGenesisMacHex: string;
      readonly headSeq: number;
      readonly headMacHex: string;
      readonly keyIdsUsed: readonly string[];
      readonly firstFailure: null;
    }
  | {
      readonly valid: false;
      readonly verifiedCount: number;
      readonly totalCount: number;
      readonly expectedGenesisMacHex: string;
      readonly headSeq: number | null;
      readonly headMacHex: string | null;
      readonly keyIdsUsed: readonly string[];
      readonly firstFailure: AuditChainVerificationFailure;
    };

function assertValidSecretEntropy(secret: unknown): string | null {
  if (typeof secret !== 'string') {
    return null;
  }
  const trimmed = secret.trim();
  if (trimmed.length < MIN_AUDIT_CHAIN_SECRET_LENGTH || CONTROL_CHAR_RE.test(trimmed)) {
    return null;
  }
  // Reject trivial repeated-character dummy secrets (e.g. "aaaaaaaaaaaaaaaa")
  if (new Set(trimmed).size < 4) {
    return null;
  }
  return trimmed;
}

function isStructuredKeyRing(input: AuditChainKeyRingInput): input is AuditChainKeyRing {
  return (
    typeof input === 'object' &&
    input !== null &&
    'keys' in input &&
    typeof (input as AuditChainKeyRing).keys === 'object' &&
    (input as AuditChainKeyRing).keys !== null &&
    !Array.isArray((input as AuditChainKeyRing).keys)
  );
}

function assertSafeIdentifier(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value) || CONTROL_CHAR_RE.test(value)) {
    throw new AuditChainError(
      400,
      'ENTRY_MALFORMED',
      `Invalid ${fieldName}: must match ${SAFE_ID_RE.source}.`
    );
  }
  return value;
}

function parseIsoTimestampMs(iso: unknown, fieldName = 'occurredAtIso'): number {
  if (typeof iso !== 'string' || iso.trim().length < 10 || CONTROL_CHAR_RE.test(iso)) {
    throw new AuditChainError(400, 'ENTRY_MALFORMED', `Invalid ${fieldName} ISO-8601 timestamp.`);
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new AuditChainError(400, 'ENTRY_MALFORMED', `Unparseable ${fieldName} timestamp.`);
  }
  return ms;
}

/**
 * Resolves an HMAC key ring purely from injected env mapping WITHOUT silent defaults.
 * Supports:
 *   - `V4_AUDIT_CHAIN_HMAC_KEYS`: JSON map of `{ keyId: secret | { secret, status } }`
 *   - `V4_AUDIT_CHAIN_ACTIVE_KEY_ID` (optional when only 1 active key or specified)
 *   - `V4_AUDIT_CHAIN_HMAC_SECRET` + optional `V4_AUDIT_CHAIN_HMAC_KEY_ID` (default single key id `'v1'`)
 */
export function resolveAuditChainKeyRingFromEnv(
  env: Readonly<Record<string, string | undefined>>
): AuditChainKeyRing {
  if (!env || typeof env !== 'object') {
    throw new AuditChainError(
      503,
      AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
      'Audit chain signing secrets are not configured (missing env).'
    );
  }

  const rawJson = env.V4_AUDIT_CHAIN_HMAC_KEYS?.trim();
  const activeKeyIdEnv = env.V4_AUDIT_CHAIN_ACTIVE_KEY_ID?.trim();
  if (rawJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new AuditChainError(
        503,
        AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
        'V4_AUDIT_CHAIN_HMAC_KEYS is not valid JSON.'
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new AuditChainError(
        503,
        AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
        'V4_AUDIT_CHAIN_HMAC_KEYS must decode to a JSON object.'
      );
    }
    const keys = parsed as Record<string, string | AuditChainKeyEntry>;
    if (Object.keys(keys).length === 0) {
      throw new AuditChainError(
        503,
        AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
        'V4_AUDIT_CHAIN_HMAC_KEYS contains zero key entries.'
      );
    }
    return {
      ...(activeKeyIdEnv ? { activeKeyId: activeKeyIdEnv } : {}),
      keys,
    };
  }

  const singleSecret = assertValidSecretEntropy(env.V4_AUDIT_CHAIN_HMAC_SECRET);
  if (!singleSecret) {
    throw new AuditChainError(
      503,
      AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
      'Audit chain signing secret missing or below minimum entropy/length.'
    );
  }

  const singleKeyId = env.V4_AUDIT_CHAIN_HMAC_KEY_ID?.trim() || 'v1';
  if (!SAFE_KEY_ID_RE.test(singleKeyId)) {
    throw new AuditChainError(
      503,
      AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
      'Invalid V4_AUDIT_CHAIN_HMAC_KEY_ID format.'
    );
  }

  return {
    activeKeyId: singleKeyId,
    keys: {
      [singleKeyId]: { secret: singleSecret, status: 'ACTIVE' },
    },
  };
}

function resolveKeyEntry(
  keyRing: AuditChainKeyRingInput | null | undefined,
  hmacKeyId: string
): { found: boolean; status: AuditChainKeyStatus; secret: string | null } {
  if (!keyRing || typeof keyRing !== 'object') {
    return { found: false, status: 'REVOKED', secret: null };
  }

  if (isStructuredKeyRing(keyRing)) {
    if (Array.isArray(keyRing.revokedKeyIds) && keyRing.revokedKeyIds.includes(hmacKeyId)) {
      return { found: true, status: 'REVOKED', secret: null };
    }
    if (!Object.prototype.hasOwnProperty.call(keyRing.keys, hmacKeyId)) {
      return { found: false, status: 'REVOKED', secret: null };
    }
    const raw = keyRing.keys[hmacKeyId];
    if (typeof raw === 'string') {
      return {
        found: true,
        status: 'ACTIVE',
        secret: assertValidSecretEntropy(raw),
      };
    }
    if (!raw || typeof raw !== 'object') {
      return { found: true, status: 'REVOKED', secret: null };
    }
    const status: AuditChainKeyStatus = raw.status ?? 'ACTIVE';
    if (status === 'REVOKED') {
      return { found: true, status: 'REVOKED', secret: null };
    }
    return {
      found: true,
      status,
      secret: assertValidSecretEntropy(raw.secret),
    };
  }

  const flat = keyRing as Readonly<Record<string, string | undefined>>;
  if (!Object.prototype.hasOwnProperty.call(flat, hmacKeyId)) {
    return { found: false, status: 'REVOKED', secret: null };
  }
  return {
    found: true,
    status: 'ACTIVE',
    secret: assertValidSecretEntropy(flat[hmacKeyId]),
  };
}

function hasAnyUsableVerificationSecret(keyRing: AuditChainKeyRingInput | null | undefined): boolean {
  if (!keyRing || typeof keyRing !== 'object') {
    return false;
  }
  const map = isStructuredKeyRing(keyRing) ? keyRing.keys : keyRing;
  for (const keyId of Object.keys(map)) {
    const resolved = resolveKeyEntry(keyRing, keyId);
    if (resolved.found && resolved.status !== 'REVOKED' && resolved.secret !== null) {
      return true;
    }
  }
  return false;
}

function resolveSigningKey(
  keyRing: AuditChainKeyRingInput | null | undefined,
  requestedKeyId?: string
): { hmacKeyId: string; secret: string } {
  if (!keyRing || typeof keyRing !== 'object') {
    throw new AuditChainError(
      503,
      AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
      'Audit chain keyRing is required; refusing silent fallback.'
    );
  }

  const candidateKeyId =
    requestedKeyId ??
    (isStructuredKeyRing(keyRing) && keyRing.activeKeyId
      ? keyRing.activeKeyId
      : (() => {
          const map = isStructuredKeyRing(keyRing) ? keyRing.keys : keyRing;
          for (const k of Object.keys(map)) {
            const entry = resolveKeyEntry(keyRing, k);
            if (entry.found && entry.status === 'ACTIVE' && entry.secret !== null) {
              return k;
            }
          }
          return undefined;
        })());

  if (!candidateKeyId) {
    throw new AuditChainError(
      503,
      AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
      'No active HMAC signing key configured in keyRing.'
    );
  }

  if (!SAFE_KEY_ID_RE.test(candidateKeyId)) {
    throw new AuditChainError(400, 'ENTRY_MALFORMED', `Invalid hmacKeyId "${candidateKeyId}".`);
  }

  const resolved = resolveKeyEntry(keyRing, candidateKeyId);
  if (!resolved.found) {
    throw new AuditChainError(
      hasAnyUsableVerificationSecret(keyRing) ? 403 : 503,
      hasAnyUsableVerificationSecret(keyRing)
        ? 'UNKNOWN_KEY_ID'
        : AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
      `Unknown hmacKeyId "${candidateKeyId}".`
    );
  }
  if (resolved.status === 'REVOKED') {
    throw new AuditChainError(
      403,
      'KEY_ID_REVOKED',
      `Cannot sign audit entry with revoked hmacKeyId "${candidateKeyId}".`
    );
  }
  if (resolved.status !== 'ACTIVE') {
    throw new AuditChainError(
      403,
      'SIGNING_WITH_NON_ACTIVE_KEY',
      `Cannot sign new audit entry with non-active hmacKeyId "${candidateKeyId}" (status=${resolved.status}).`
    );
  }
  if (!resolved.secret) {
    throw new AuditChainError(
      503,
      AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
      `Signing secret for hmacKeyId "${candidateKeyId}" is missing or fails minimum entropy.`
    );
  }

  return { hmacKeyId: candidateKeyId, secret: resolved.secret };
}

/**
 * Deterministic canonical JSON value normalization:
 *   - Object keys sorted lexicographically (UTF-16 code unit order)
 *   - `bigint` encoded as canonical base-10 decimal string
 *   - Arrays preserve exact element order (with undefined normalized cleanly)
 *   - Rejects non-finite numbers (`NaN`, `Infinity`), functions, and symbols
 */
function toCanonicalJsonValue(value: unknown): unknown {
  if (value === null) {
    return null;
  }
  if (typeof value === 'bigint') {
    return value.toString(10);
  }
  if (typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new AuditChainError(
        400,
        'ENTRY_MALFORMED',
        'Audit payload cannot contain NaN or Infinity numbers.'
      );
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : toCanonicalJsonValue(item)));
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      const prop = obj[key];
      if (prop === undefined) continue;
      sorted[key] = toCanonicalJsonValue(prop);
    }
    return sorted;
  }
  throw new AuditChainError(
    400,
    'ENTRY_MALFORMED',
    `Unsupported audit payload value type "${typeof value}".`
  );
}

export function canonicalizeAuditPayload(payload: unknown): string {
  return JSON.stringify(toCanonicalJsonValue(payload));
}

export function computePayloadDigestHex(payload: unknown): string {
  const canonical = canonicalizeAuditPayload(payload);
  return crypto
    .createHash('sha256')
    .update('PAYLOAD_V1\0')
    .update(canonical, 'utf8')
    .digest('hex');
}

/**
 * Computes the deterministic SHA-256 genesis anchor hash for a chain.
 * Scoping by `tenantId` (when supplied) prevents cross-tenant chain grafting.
 */
export function computeGenesisAnchorHex(options?: {
  readonly tenantId?: string;
  readonly chainScope?: string;
}): string {
  const tenantPart = options?.tenantId ? assertSafeIdentifier(options.tenantId, 'tenantId') : '';
  const scopePart = options?.chainScope ? assertSafeIdentifier(options.chainScope, 'chainScope') : 'default';
  return crypto
    .createHash('sha256')
    .update(`${AUDIT_CHAIN_GENESIS_DOMAIN}\0${scopePart}\0${tenantPart}`, 'utf8')
    .digest('hex');
}

/**
 * Constant-time comparison of two 64-character SHA-256 hex digests via `crypto.timingSafeEqual`.
 * Rejects malformed or wrong-length hex strings safely without throwing `RangeError`.
 */
export function timingSafeHexEqual(actualHex: unknown, expectedHex: unknown): boolean {
  if (typeof actualHex !== 'string' || typeof expectedHex !== 'string') {
    return false;
  }
  if (!SHA256_HEX_RE.test(actualHex) || !SHA256_HEX_RE.test(expectedHex)) {
    return false;
  }
  const actualBuf = Buffer.from(actualHex.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (actualBuf.length !== 32 || expectedBuf.length !== 32 || actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function buildLinkPreimage(fields: {
  readonly schemaVersion: string;
  readonly tenantId: string;
  readonly seq: number;
  readonly eventId: string;
  readonly occurredAtIso: string;
  readonly actorId: string;
  readonly action: string;
  readonly payloadDigestHex: string;
  readonly prevMacHex: string;
  readonly hmacKeyId: string;
}): string {
  return JSON.stringify([
    AUDIT_CHAIN_DOMAIN_TAG,
    fields.schemaVersion,
    fields.tenantId,
    fields.seq,
    fields.eventId,
    fields.occurredAtIso,
    fields.actorId,
    fields.action,
    fields.payloadDigestHex.toLowerCase(),
    fields.prevMacHex.toLowerCase(),
    fields.hmacKeyId,
  ]);
}

function computeEntryHmacHex(secret: string, preimage: string): string {
  return crypto.createHmac('sha256', secret).update(preimage, 'utf8').digest('hex');
}

/**
 * Appends a single HMAC-SHA256 hash-chained audit entry on top of `prevMacHex`.
 */
export function appendAuditChainEntry<TPayload = unknown>(params: {
  readonly input: AuditChainEventInput<TPayload>;
  readonly seq: number;
  readonly prevMacHex: string;
  readonly keyRing: AuditChainKeyRingInput;
  readonly hmacKeyId?: string;
}): AuditChainEntry<TPayload> {
  const { input, seq, prevMacHex, keyRing, hmacKeyId } = params;

  if (!Number.isSafeInteger(seq) || seq < 1) {
    throw new AuditChainError(400, 'SEQ_GAP_OR_REORDER', `seq must be a positive safe integer (got ${seq}).`);
  }
  if (typeof prevMacHex !== 'string' || !SHA256_HEX_RE.test(prevMacHex)) {
    throw new AuditChainError(400, 'ENTRY_MALFORMED', 'prevMacHex must be a valid 64-char hex digest.');
  }

  const tenantId = assertSafeIdentifier(input.tenantId, 'tenantId');
  const eventId = assertSafeIdentifier(input.eventId, 'eventId');
  const actorId = assertSafeIdentifier(input.actorId, 'actorId');
  const action = assertSafeIdentifier(input.action, 'action');
  parseIsoTimestampMs(input.occurredAtIso, 'occurredAtIso');

  const signing = resolveSigningKey(keyRing, hmacKeyId);
  const payloadDigestHex = computePayloadDigestHex(input.payload);
  const normalizedPrev = prevMacHex.toLowerCase();

  const preimage = buildLinkPreimage({
    schemaVersion: AUDIT_CHAIN_SCHEMA_VERSION,
    tenantId,
    seq,
    eventId,
    occurredAtIso: input.occurredAtIso,
    actorId,
    action,
    payloadDigestHex,
    prevMacHex: normalizedPrev,
    hmacKeyId: signing.hmacKeyId,
  });

  const macHex = computeEntryHmacHex(signing.secret, preimage);

  return Object.freeze({
    schemaVersion: AUDIT_CHAIN_SCHEMA_VERSION,
    algorithm: 'HMAC-SHA256',
    tenantId,
    seq,
    eventId,
    occurredAtIso: input.occurredAtIso,
    actorId,
    action,
    payload: input.payload,
    payloadDigestHex,
    prevMacHex: normalizedPrev,
    hmacKeyId: signing.hmacKeyId,
    macHex,
  });
}

/**
 * Builds a sequential HMAC-SHA256 hash chain from an ordered list of event inputs.
 */
export function buildAuditChain<TPayload = unknown>(
  inputs: readonly AuditChainEventInput<TPayload>[],
  keyRing: AuditChainKeyRingInput,
  options: BuildChainOptions = {}
): readonly AuditChainEntry<TPayload>[] {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new AuditChainError(400, 'CHAIN_EMPTY', 'Cannot build an audit chain from an empty event array.');
  }

  const startSeq = options.startSeq ?? 1;
  if (!Number.isSafeInteger(startSeq) || startSeq < 1) {
    throw new AuditChainError(400, 'SEQ_GAP_OR_REORDER', `Invalid startSeq ${startSeq}.`);
  }

  const genesisMacHex =
    options.genesisMacHex ??
    computeGenesisAnchorHex({
      tenantId: inputs[0].tenantId,
      ...(options.chainScope ? { chainScope: options.chainScope } : {}),
    });

  const entries: AuditChainEntry<TPayload>[] = [];
  let prevMac = genesisMacHex;

  for (let i = 0; i < inputs.length; i += 1) {
    const seq = startSeq + i;
    const entry = appendAuditChainEntry<TPayload>({
      input: inputs[i],
      seq,
      prevMacHex: prevMac,
      keyRing,
      ...(options.hmacKeyId ? { hmacKeyId: options.hmacKeyId } : {}),
    });
    entries.push(entry);
    prevMac = entry.macHex;
  }

  return Object.freeze(entries);
}

/**
 * Verifies a complete (or anchored) audit hash chain for structural, sequence,
 * genesis-anchor, payload-digest, key-status, and constant-time HMAC integrity.
 */
export function verifyAuditChain<TPayload = unknown>(
  entries: readonly AuditChainEntry<TPayload>[],
  keyRing: AuditChainKeyRingInput | null | undefined,
  options: VerifyChainOptions = {}
): AuditChainVerificationResult {
  const expectedStartSeq = options.expectedStartSeq ?? 1;
  const fallbackGenesisTenant =
    options.expectedTenantId ?? (entries[0] && typeof entries[0].tenantId === 'string' ? entries[0].tenantId : undefined);
  const expectedGenesisMacHex =
    options.expectedGenesisMacHex ??
    (fallbackGenesisTenant && SAFE_ID_RE.test(fallbackGenesisTenant)
      ? computeGenesisAnchorHex({
          tenantId: fallbackGenesisTenant,
          ...(options.chainScope ? { chainScope: options.chainScope } : {}),
        })
      : computeGenesisAnchorHex(options.chainScope ? { chainScope: options.chainScope } : undefined));

  const makeFailure = (
    verifiedCount: number,
    failure: AuditChainVerificationFailure
  ): AuditChainVerificationResult =>
    Object.freeze({
      valid: false,
      verifiedCount,
      totalCount: Array.isArray(entries) ? entries.length : 0,
      expectedGenesisMacHex,
      headSeq: verifiedCount > 0 ? entries[verifiedCount - 1].seq : null,
      headMacHex: verifiedCount > 0 ? entries[verifiedCount - 1].macHex : null,
      keyIdsUsed: Object.freeze([...new Set(entries.slice(0, verifiedCount).map((e) => e.hmacKeyId))]),
      firstFailure: Object.freeze(failure),
    });

  if (!hasAnyUsableVerificationSecret(keyRing)) {
    return makeFailure(0, {
      index: 0,
      expectedSeq: expectedStartSeq,
      actualSeq: Array.isArray(entries) && entries[0] && typeof entries[0].seq === 'number' ? entries[0].seq : null,
      eventId: Array.isArray(entries) && entries[0] && typeof entries[0].eventId === 'string' ? entries[0].eventId : null,
      hmacKeyId:
        Array.isArray(entries) && entries[0] && typeof entries[0].hmacKeyId === 'string'
          ? entries[0].hmacKeyId
          : null,
      code: AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
      reason: 'Audit chain verification keyRing has no configured valid HMAC secret.',
    });
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    if (options.allowEmpty) {
      return Object.freeze({
        valid: true,
        verifiedCount: 0,
        totalCount: 0,
        expectedGenesisMacHex,
        headSeq: 0,
        headMacHex: expectedGenesisMacHex,
        keyIdsUsed: Object.freeze([]),
        firstFailure: null,
      });
    }
    return makeFailure(0, {
      index: 0,
      expectedSeq: expectedStartSeq,
      actualSeq: null,
      eventId: null,
      hmacKeyId: null,
      code: 'CHAIN_EMPTY',
      reason: 'Audit chain contains zero entries.',
    });
  }

  let expectedPrevMac = expectedGenesisMacHex;
  let lastTimestampMs: number | null = null;
  const keyIdsUsed = new Set<string>();
  const pinnedTenantId = options.expectedTenantId ?? entries[0]?.tenantId;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const expectedSeq = expectedStartSeq + i;
    const actualSeq = typeof entry?.seq === 'number' ? entry.seq : null;
    const eventId = typeof entry?.eventId === 'string' ? entry.eventId : null;
    const hmacKeyId = typeof entry?.hmacKeyId === 'string' ? entry.hmacKeyId : null;

    if (
      !entry ||
      typeof entry !== 'object' ||
      entry.schemaVersion !== AUDIT_CHAIN_SCHEMA_VERSION ||
      entry.algorithm !== 'HMAC-SHA256'
    ) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq,
        eventId,
        hmacKeyId,
        code: 'ENTRY_MALFORMED',
        reason: `Entry at index ${i} is missing valid schemaVersion/algorithm headers.`,
      });
    }

    let tsMs: number;
    try {
      assertSafeIdentifier(entry.tenantId, 'tenantId');
      assertSafeIdentifier(entry.eventId, 'eventId');
      assertSafeIdentifier(entry.actorId, 'actorId');
      assertSafeIdentifier(entry.action, 'action');
      tsMs = parseIsoTimestampMs(entry.occurredAtIso, 'occurredAtIso');
    } catch (err) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq,
        eventId,
        hmacKeyId,
        code: 'ENTRY_MALFORMED',
        reason: err instanceof Error ? err.message : 'Malformed audit entry field.',
      });
    }

    if (entry.tenantId !== pinnedTenantId) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq,
        eventId: entry.eventId,
        hmacKeyId,
        code: 'TENANT_MISMATCH',
        reason: `Tenant boundary violation at index ${i}: expected "${pinnedTenantId}", got "${entry.tenantId}".`,
      });
    }

    if (!Number.isSafeInteger(entry.seq) || entry.seq !== expectedSeq) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq,
        eventId: entry.eventId,
        hmacKeyId,
        code: 'SEQ_GAP_OR_REORDER',
        reason: `Sequence discontinuity at index ${i}: expected seq ${expectedSeq}, got ${String(entry.seq)}.`,
      });
    }

    if (options.enforceMonotonicTimestamps && lastTimestampMs !== null && tsMs < lastTimestampMs) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq: entry.seq,
        eventId: entry.eventId,
        hmacKeyId,
        code: 'TIMESTAMP_REGRESSION',
        reason: `Timestamp regression at seq ${entry.seq}: "${entry.occurredAtIso}" precedes previous entry.`,
      });
    }
    lastTimestampMs = tsMs;

    if (!timingSafeHexEqual(entry.prevMacHex, expectedPrevMac)) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq: entry.seq,
        eventId: entry.eventId,
        hmacKeyId,
        code: i === 0 ? 'GENESIS_MISMATCH' : 'HMAC_MISMATCH',
        reason:
          i === 0
            ? `Genesis anchor mismatch at seq ${entry.seq}: prevMacHex does not match expected genesis digest.`
            : `Broken previous hash link at seq ${entry.seq}: prevMacHex does not match predecessor macHex.`,
      });
    }

    let recomputedPayloadDigest: string;
    try {
      recomputedPayloadDigest = computePayloadDigestHex(entry.payload);
    } catch (err) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq: entry.seq,
        eventId: entry.eventId,
        hmacKeyId,
        code: 'ENTRY_MALFORMED',
        reason: err instanceof Error ? err.message : 'Unable to canonicalize payload.',
      });
    }

    if (!timingSafeHexEqual(entry.payloadDigestHex, recomputedPayloadDigest)) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq: entry.seq,
        eventId: entry.eventId,
        hmacKeyId,
        code: 'PAYLOAD_DIGEST_MISMATCH',
        reason: `Payload digest mismatch at seq ${entry.seq} (${entry.eventId}): payload was altered or corrupted.`,
      });
    }

    if (!hmacKeyId || !SAFE_KEY_ID_RE.test(hmacKeyId)) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq: entry.seq,
        eventId: entry.eventId,
        hmacKeyId,
        code: 'ENTRY_MALFORMED',
        reason: `Invalid hmacKeyId at seq ${entry.seq}.`,
      });
    }

    const keyEntry = resolveKeyEntry(keyRing, hmacKeyId);
    if (!keyEntry.found) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq: entry.seq,
        eventId: entry.eventId,
        hmacKeyId,
        code: 'UNKNOWN_KEY_ID',
        reason: `Unknown hmacKeyId "${hmacKeyId}" at seq ${entry.seq}.`,
      });
    }
    if (keyEntry.status === 'REVOKED') {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq: entry.seq,
        eventId: entry.eventId,
        hmacKeyId,
        code: 'KEY_ID_REVOKED',
        reason: `Revoked hmacKeyId "${hmacKeyId}" referenced at seq ${entry.seq}.`,
      });
    }
    if (!keyEntry.secret) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq: entry.seq,
        eventId: entry.eventId,
        hmacKeyId,
        code: AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
        reason: `Key "${hmacKeyId}" at seq ${entry.seq} has missing or weak secret.`,
      });
    }

    const preimage = buildLinkPreimage({
      schemaVersion: entry.schemaVersion,
      tenantId: entry.tenantId,
      seq: entry.seq,
      eventId: entry.eventId,
      occurredAtIso: entry.occurredAtIso,
      actorId: entry.actorId,
      action: entry.action,
      payloadDigestHex: recomputedPayloadDigest,
      prevMacHex: expectedPrevMac,
      hmacKeyId,
    });

    const expectedMacHex = computeEntryHmacHex(keyEntry.secret, preimage);
    if (!timingSafeHexEqual(entry.macHex, expectedMacHex)) {
      return makeFailure(i, {
        index: i,
        expectedSeq,
        actualSeq: entry.seq,
        eventId: entry.eventId,
        hmacKeyId,
        code: 'HMAC_MISMATCH',
        reason: `HMAC-SHA256 verification failed at seq ${entry.seq} (${entry.eventId}) under key "${hmacKeyId}".`,
      });
    }

    keyIdsUsed.add(hmacKeyId);
    expectedPrevMac = expectedMacHex;
  }

  const head = entries[entries.length - 1];
  return Object.freeze({
    valid: true,
    verifiedCount: entries.length,
    totalCount: entries.length,
    expectedGenesisMacHex,
    headSeq: head.seq,
    headMacHex: expectedPrevMac,
    keyIdsUsed: Object.freeze([...keyIdsUsed]),
    firstFailure: null,
  });
}
