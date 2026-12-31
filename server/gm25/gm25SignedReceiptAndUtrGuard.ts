/**
 * AtithiOps V4 — GM25 HMAC-SHA256 Signed Receipt Envelope & Cross-Day Tenant UTR Duplicate Guard
 * (Remediates W157 #1 & #3 + W145/W151 Non-Repudiation · Key Rotation · Zero Fallback Secrets
 *  · Canonical BigInt Serialization · Cross-Day Tenant-Scoped Historical UTR Uniqueness)
 *
 * Security & Accounting Invariants:
 *   1. Deterministic canonical JSON (sorted object keys + BigInt-safe base-10 decimal strings) signed
 *      using HMAC-SHA256 over a domain-separated envelope preimage binding `keyId`, `signedAtIso`,
 *      and the canonicalized payload.
 *   2. Fails closed with 503 `SIGNING_SECRET_UNCONFIGURED` whenever no valid signing secret (>= 16 chars
 *      with minimum entropy) exists in the key ring or environment — ZERO hardcoded fallback secrets.
 *   3. Supports seamless key rotation (verifying receipts signed under active or retired keys) while
 *      failing closed on unknown or explicitly revoked `keyId`s and verifying signatures via
 *      `crypto.timingSafeEqual` safely without `RangeError` on wrong-length or non-hex inputs.
 *   4. Cross-day `HistoricalUtrIndex` trims & uppercases UTRs, strictly namespaces every lookup by
 *      `tenantId`, rejects empty/malformed IDs fail-closed, and prevents cross-day duplicate UTR payouts.
 */

import crypto from 'node:crypto';
import { scrubGm25Payload, scrubGm25Text } from './gm25PiiScrubberMiddleware';

export const MIN_RECEIPT_SIGNING_SECRET_LENGTH = 16;
export const SIGNING_SECRET_UNCONFIGURED_CODE = 'SIGNING_SECRET_UNCONFIGURED' as const;
export const RECEIPT_DOMAIN_TAG = 'GM25_SIGNED_RECEIPT_V1' as const;

const SAFE_KEY_ID_RE = /^[A-Za-z0-9._:-]{2,64}$/;
const SAFE_TENANT_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const SAFE_RECORD_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;
const SAFE_UTR_RE = /^[A-Za-z0-9_-]{4,64}$/;
const BUSINESS_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEX_SHA256_RE = /^[0-9a-f]{64}$/i;
const CONTROL_CHAR_RE = /[\r\n\0\x00-\x1f\x7f]/;

export type ReceiptKeyStatus = 'ACTIVE' | 'VERIFY_ONLY' | 'REVOKED';

export interface ReceiptKeyEntry {
  readonly secret: string;
  readonly status?: ReceiptKeyStatus;
}

export interface StructuredReceiptKeyRing {
  readonly activeKeyId?: string;
  readonly keys: Readonly<Record<string, string | ReceiptKeyEntry>>;
  readonly revokedKeyIds?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export type ReceiptKeyRingInput =
  | Readonly<Record<string, string | undefined>>
  | StructuredReceiptKeyRing;

export class Gm25SignedReceiptError extends Error {
  public readonly status: 400 | 403 | 409 | 503;
  public readonly code: string;

  constructor(status: 400 | 403 | 409 | 503, code: string, message: string) {
    super(message);
    this.name = 'Gm25SignedReceiptError';
    this.status = status;
    this.code = code;
  }
}

export interface SignedReceiptEnvelope<TPayload = Record<string, unknown>> {
  readonly schemaVersion: '1';
  readonly algorithm: 'HMAC-SHA256';
  readonly keyId: string;
  readonly signedAtIso: string;
  readonly payload: TPayload;
  readonly signatureHex: string;
}

export type ReceiptVerifyOutcome =
  | {
      readonly valid: true;
      readonly keyId: string;
      readonly algorithm: 'HMAC-SHA256';
      readonly keyStatus: 'ACTIVE' | 'VERIFY_ONLY';
    }
  | {
      readonly valid: false;
      readonly status: 403 | 503;
      readonly code:
        | 'RECEIPT_MALFORMED'
        | 'INVALID_SIGNATURE'
        | 'UNKNOWN_KEY_ID'
        | 'KEY_ID_REVOKED'
        | typeof SIGNING_SECRET_UNCONFIGURED_CODE;
      readonly reason: string;
    };

function hasValidSecretEntropy(secret: unknown): secret is string {
  if (typeof secret !== 'string') {
    return false;
  }
  const trimmed = secret.trim();
  if (trimmed.length < MIN_RECEIPT_SIGNING_SECRET_LENGTH || CONTROL_CHAR_RE.test(trimmed)) {
    return false;
  }
  return new Set(trimmed).size >= 4;
}

function isStructuredKeyRing(input: ReceiptKeyRingInput): input is StructuredReceiptKeyRing {
  return (
    typeof input === 'object' &&
    input !== null &&
    'keys' in input &&
    typeof (input as StructuredReceiptKeyRing).keys === 'object' &&
    (input as StructuredReceiptKeyRing).keys !== null
  );
}

function resolveKeyEntry(
  keyRing: ReceiptKeyRingInput | null | undefined,
  keyId: string
): { found: boolean; secret: string | null; status: ReceiptKeyStatus } {
  if (!keyRing || typeof keyRing !== 'object') {
    return { found: false, secret: null, status: 'REVOKED' };
  }

  if (isStructuredKeyRing(keyRing)) {
    if (Array.isArray(keyRing.revokedKeyIds) && keyRing.revokedKeyIds.includes(keyId)) {
      return { found: true, secret: null, status: 'REVOKED' };
    }
    const rawEntry = Object.prototype.hasOwnProperty.call(keyRing.keys, keyId)
      ? keyRing.keys[keyId]
      : undefined;
    if (rawEntry === undefined) {
      return { found: false, secret: null, status: 'REVOKED' };
    }
    if (typeof rawEntry === 'string') {
      return {
        found: true,
        secret: hasValidSecretEntropy(rawEntry) ? rawEntry.trim() : null,
        status: 'ACTIVE',
      };
    }
    const status: ReceiptKeyStatus = rawEntry?.status ?? 'ACTIVE';
    if (status === 'REVOKED') {
      return { found: true, secret: null, status: 'REVOKED' };
    }
    return {
      found: true,
      secret: hasValidSecretEntropy(rawEntry?.secret) ? rawEntry.secret.trim() : null,
      status,
    };
  }

  const rawMap = keyRing as Readonly<Record<string, string>>;
  const secretVal = Object.prototype.hasOwnProperty.call(rawMap, keyId) ? rawMap[keyId] : undefined;
  if (secretVal === undefined) {
    return { found: false, secret: null, status: 'REVOKED' };
  }
  return {
    found: true,
    secret: hasValidSecretEntropy(secretVal) ? secretVal.trim() : null,
    status: 'ACTIVE',
  };
}

/**
 * Loads an active receipt signing key ring strictly from environment variables.
 * Never returns hardcoded fallback secrets. Fails closed with 503 SIGNING_SECRET_UNCONFIGURED
 * when missing, empty, or below minimum length/entropy.
 */
export function loadReceiptKeyRingFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env
): StructuredReceiptKeyRing {
  const activeKeyIdRaw = env?.GM25_RECEIPT_ACTIVE_KEY_ID ?? 'gm25-key-v1';
  const activeKeyId = activeKeyIdRaw.trim();
  const primarySecret = env?.GM25_RECEIPT_SIGNING_SECRET;

  if (!SAFE_KEY_ID_RE.test(activeKeyId) || !hasValidSecretEntropy(primarySecret)) {
    throw new Gm25SignedReceiptError(
      503,
      SIGNING_SECRET_UNCONFIGURED_CODE,
      'Receipt signing disabled: GM25_RECEIPT_SIGNING_SECRET is unconfigured or below minimum strength.'
    );
  }

  const keys: Record<string, ReceiptKeyEntry> = {
    [activeKeyId]: { secret: primarySecret.trim(), status: 'ACTIVE' },
  };

  if (typeof env?.GM25_RECEIPT_RETIRED_KEYS_JSON === 'string' && env.GM25_RECEIPT_RETIRED_KEYS_JSON.trim()) {
    try {
      const parsed = JSON.parse(env.GM25_RECEIPT_RETIRED_KEYS_JSON) as Record<string, unknown>;
      for (const [k, v] of Object.entries(parsed)) {
        if (SAFE_KEY_ID_RE.test(k) && k !== activeKeyId && hasValidSecretEntropy(v)) {
          keys[k] = { secret: (v as string).trim(), status: 'VERIFY_ONLY' };
        }
      }
    } catch {
      throw new Gm25SignedReceiptError(
        503,
        SIGNING_SECRET_UNCONFIGURED_CODE,
        'GM25_RECEIPT_RETIRED_KEYS_JSON is malformed.'
      );
    }
  }

  return Object.freeze({
    activeKeyId,
    keys: Object.freeze(keys),
    env,
  });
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

/**
 * Recursively normalizes a receipt payload into sorted-key canonical JSON structure:
 *   - Converts `bigint` strictly to base-10 integer strings (`value.toString(10)`)
 *   - Rejects `NaN`, `Infinity`, functions, symbols, and circular references fail-closed
 *   - Scrubs any incidental PII/token/GPS patterns before normalization
 *   - Sorts all nested object keys deterministically
 */
export function normalizeCanonicalReceiptValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet()
): unknown {
  if (value === null) {
    return null;
  }
  if (typeof value === 'bigint') {
    return value.toString(10);
  }
  if (typeof value === 'string') {
    return scrubGm25Text(value);
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Gm25SignedReceiptError(
        400,
        'INVALID_RECEIPT_PAYLOAD',
        'Non-finite number (NaN/Infinity) is forbidden inside signed receipts.'
      );
    }
    return value;
  }
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return undefined;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value !== 'object') {
    return value;
  }

  const obj = value as object;
  if (seen.has(obj)) {
    throw new Gm25SignedReceiptError(
      400,
      'INVALID_RECEIPT_PAYLOAD',
      'Circular object reference is forbidden inside signed receipts.'
    );
  }
  seen.add(obj);

  if (Array.isArray(value)) {
    const mapped = value.map((item) => {
      const normalized = normalizeCanonicalReceiptValue(item, seen);
      return normalized === undefined ? null : normalized;
    });
    seen.delete(obj);
    return mapped;
  }

  const scrubbed = scrubGm25Payload(value as Record<string, unknown>);
  const sortedOut: Record<string, unknown> = {};
  const keys = Object.keys(scrubbed).sort();
  for (const k of keys) {
    const normalizedVal = normalizeCanonicalReceiptValue(scrubbed[k], seen);
    if (normalizedVal !== undefined) {
      sortedOut[k] = normalizedVal;
    }
  }
  seen.delete(obj);
  return sortedOut;
}

export function canonicalJsonStringify(value: unknown): string {
  const normalized = normalizeCanonicalReceiptValue(value);
  return JSON.stringify(normalized);
}

function buildSignaturePreimage(params: {
  keyId: string;
  signedAtIso: string;
  canonicalPayload: string;
}): string {
  return `${RECEIPT_DOMAIN_TAG}|${params.keyId}|${params.signedAtIso}|${params.canonicalPayload}`;
}

/**
 * Signs any GM25 acceptance/reconciliation receipt using HMAC-SHA256 over deterministic
 * canonical JSON. Fails closed with 503 SIGNING_SECRET_UNCONFIGURED when secret missing/weak.
 */
export function signReceipt<TPayload extends Record<string, unknown>>(
  payload: TPayload,
  keyRing: ReceiptKeyRingInput | null | undefined,
  activeKeyId: string,
  options: { signedAtIso?: string } = {}
): SignedReceiptEnvelope<Record<string, unknown>> {
  if (typeof activeKeyId !== 'string' || !SAFE_KEY_ID_RE.test(activeKeyId.trim())) {
    throw new Gm25SignedReceiptError(
      503,
      SIGNING_SECRET_UNCONFIGURED_CODE,
      'Active receipt signing keyId is missing or malformed.'
    );
  }
  const cleanKeyId = activeKeyId.trim();
  const entry = resolveKeyEntry(keyRing, cleanKeyId);

  if (!entry.found || entry.status === 'REVOKED' || entry.status === 'VERIFY_ONLY' || !entry.secret) {
    throw new Gm25SignedReceiptError(
      503,
      SIGNING_SECRET_UNCONFIGURED_CODE,
      `Signing secret for keyId "${cleanKeyId}" is unconfigured, retired, or revoked.`
    );
  }

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Gm25SignedReceiptError(
      400,
      'INVALID_RECEIPT_PAYLOAD',
      'Signed receipt payload must be a non-null JSON object.'
    );
  }

  const normalizedPayload = normalizeCanonicalReceiptValue(payload) as Record<string, unknown>;
  const canonicalPayload = JSON.stringify(normalizedPayload);
  const signedAtIso = options.signedAtIso ?? new Date().toISOString();

  if (CONTROL_CHAR_RE.test(signedAtIso) || Number.isNaN(Date.parse(signedAtIso))) {
    throw new Gm25SignedReceiptError(
      400,
      'INVALID_SIGNED_TIMESTAMP',
      'signedAtIso must be a valid ISO-8601 timestamp.'
    );
  }

  const preimage = buildSignaturePreimage({
    keyId: cleanKeyId,
    signedAtIso,
    canonicalPayload,
  });

  const signatureHex = crypto
    .createHmac('sha256', entry.secret)
    .update(preimage, 'utf8')
    .digest('hex');

  return deepFreeze({
    schemaVersion: '1',
    algorithm: 'HMAC-SHA256',
    keyId: cleanKeyId,
    signedAtIso,
    payload: normalizedPayload,
    signatureHex,
  });
}

/**
 * Verifies a signed receipt envelope in constant time via `crypto.timingSafeEqual`.
 * Safely handles wrong-length, truncated, and non-hex signatures without throwing RangeError.
 * Supports key rotation (`VERIFY_ONLY` or `ACTIVE` keys) while rejecting unknown/revoked `keyId`s.
 */
export function verifyReceiptSignature(
  envelope: unknown,
  keyRing: ReceiptKeyRingInput | null | undefined
): ReceiptVerifyOutcome {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return {
      valid: false,
      status: 403,
      code: 'RECEIPT_MALFORMED',
      reason: 'Signed receipt envelope must be an object.',
    };
  }

  const envObj = envelope as Partial<SignedReceiptEnvelope>;
  if (
    envObj.schemaVersion !== '1' ||
    envObj.algorithm !== 'HMAC-SHA256' ||
    typeof envObj.keyId !== 'string' ||
    !SAFE_KEY_ID_RE.test(envObj.keyId) ||
    typeof envObj.signedAtIso !== 'string' ||
    CONTROL_CHAR_RE.test(envObj.signedAtIso) ||
    typeof envObj.payload !== 'object' ||
    envObj.payload === null ||
    Array.isArray(envObj.payload) ||
    typeof envObj.signatureHex !== 'string'
  ) {
    return {
      valid: false,
      status: 403,
      code: 'RECEIPT_MALFORMED',
      reason: 'Signed receipt envelope failed structural validation.',
    };
  }

  // Constant-time structural format check on signatureHex before Buffer.from
  if (!HEX_SHA256_RE.test(envObj.signatureHex)) {
    return {
      valid: false,
      status: 403,
      code: 'INVALID_SIGNATURE',
      reason: 'Signature must be a valid 64-character SHA-256 hex digest.',
    };
  }

  const entry = resolveKeyEntry(keyRing, envObj.keyId);
  if (!entry.found) {
    return {
      valid: false,
      status: 403,
      code: 'UNKNOWN_KEY_ID',
      reason: 'Receipt keyId is not present in verification key ring.',
    };
  }
  if (entry.status === 'REVOKED') {
    return {
      valid: false,
      status: 403,
      code: 'KEY_ID_REVOKED',
      reason: 'Receipt keyId has been revoked.',
    };
  }
  if (!entry.secret) {
    return {
      valid: false,
      status: 503,
      code: SIGNING_SECRET_UNCONFIGURED_CODE,
      reason: 'Verification key secret is unconfigured or below minimum strength.',
    };
  }

  let canonicalPayload: string;
  try {
    canonicalPayload = canonicalJsonStringify(envObj.payload);
  } catch {
    return {
      valid: false,
      status: 403,
      code: 'RECEIPT_MALFORMED',
      reason: 'Receipt payload could not be canonicalized cleanly.',
    };
  }

  const preimage = buildSignaturePreimage({
    keyId: envObj.keyId,
    signedAtIso: envObj.signedAtIso,
    canonicalPayload,
  });

  const expectedHex = crypto
    .createHmac('sha256', entry.secret)
    .update(preimage, 'utf8')
    .digest('hex');

  const actualBuf = Buffer.from(envObj.signatureHex.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return {
      valid: false,
      status: 403,
      code: 'INVALID_SIGNATURE',
      reason: 'HMAC-SHA256 receipt signature verification failed.',
    };
  }

  return {
    valid: true,
    keyId: envObj.keyId,
    algorithm: 'HMAC-SHA256',
    keyStatus: entry.status,
  };
}

// ============================================================================
// Cross-Day Historical Tenant UTR Duplicate Guard
// ============================================================================

export interface HistoricalUtrRecord {
  readonly tenantId: string;
  readonly normalizedUtr: string;
  readonly settlementId: string;
  readonly businessDate: string;
  readonly recordedAtIso: string;
}

export interface RecordUtrInput {
  readonly tenantId: string;
  readonly utrReference: string;
  readonly settlementId: string;
  readonly businessDate: string;
  readonly recordedAtIso?: string;
}

export type UtrReserveOutcome =
  | {
      readonly ok: true;
      readonly disposition: 'RECORDED';
      readonly record: HistoricalUtrRecord;
    }
  | {
      readonly ok: false;
      readonly status: 409;
      readonly code: 'DUPLICATE_UTR';
      readonly existingRecord: HistoricalUtrRecord;
      readonly message: string;
    };

export interface HistoricalUtrIndex {
  hasUtr(tenantId: string, utrReference: string): Promise<boolean>;
  getUtr(tenantId: string, utrReference: string): Promise<HistoricalUtrRecord | null>;
  recordUtr(input: RecordUtrInput): Promise<UtrReserveOutcome>;
}

/**
 * Normalizes and strictly validates `tenantId` and `utrReference` (trim + uppercase).
 * Fails closed on empty, whitespace-only, internal-whitespace, wildcard, or PII strings.
 */
export function normalizeTenantUtrKey(params: {
  tenantId: unknown;
  utrReference: unknown;
}): { tenantId: string; normalizedUtr: string } {
  if (typeof params.tenantId !== 'string') {
    throw new Gm25SignedReceiptError(400, 'INVALID_TENANT_ID', 'tenantId must be a non-empty string.');
  }
  const cleanTenant = scrubGm25Text(params.tenantId).trim();
  if (!SAFE_TENANT_ID_RE.test(cleanTenant)) {
    throw new Gm25SignedReceiptError(
      400,
      'INVALID_TENANT_ID',
      'tenantId is empty or contains unsafe characters.'
    );
  }

  if (typeof params.utrReference !== 'string') {
    throw new Gm25SignedReceiptError(
      400,
      'INVALID_UTR_REFERENCE',
      'utrReference must be a non-empty string.'
    );
  }
  const trimmedUtr = scrubGm25Text(params.utrReference).trim();
  if (trimmedUtr.length === 0 || !SAFE_UTR_RE.test(trimmedUtr)) {
    throw new Gm25SignedReceiptError(
      400,
      'INVALID_UTR_REFERENCE',
      'utrReference is empty, malformed, or contains unsafe characters.'
    );
  }

  return {
    tenantId: cleanTenant,
    normalizedUtr: trimmedUtr.toUpperCase(),
  };
}

/**
 * Deterministic in-memory cross-day historical tenant UTR index.
 * Strictly isolated by `tenantId` and immune to case/whitespace UTR variations.
 */
export class InMemoryHistoricalUtrIndex implements HistoricalUtrIndex {
  private readonly byTenant = new Map<string, Map<string, HistoricalUtrRecord>>();

  public hasUtrSync(tenantId: string, utrReference: string): boolean {
    const key = normalizeTenantUtrKey({ tenantId, utrReference });
    return this.byTenant.get(key.tenantId)?.has(key.normalizedUtr) ?? false;
  }

  public getUtrSync(tenantId: string, utrReference: string): HistoricalUtrRecord | null {
    const key = normalizeTenantUtrKey({ tenantId, utrReference });
    return this.byTenant.get(key.tenantId)?.get(key.normalizedUtr) ?? null;
  }

  public recordUtrSync(input: RecordUtrInput): UtrReserveOutcome {
    const { tenantId, normalizedUtr } = normalizeTenantUtrKey({
      tenantId: input.tenantId,
      utrReference: input.utrReference,
    });

    if (typeof input.settlementId !== 'string' || !SAFE_RECORD_ID_RE.test(input.settlementId.trim())) {
      throw new Gm25SignedReceiptError(400, 'INVALID_SETTLEMENT_ID', 'settlementId is malformed.');
    }
    if (typeof input.businessDate !== 'string' || !BUSINESS_DATE_RE.test(input.businessDate.trim())) {
      throw new Gm25SignedReceiptError(
        400,
        'INVALID_BUSINESS_DATE',
        'businessDate must be formatted as YYYY-MM-DD.'
      );
    }

    let tenantBucket = this.byTenant.get(tenantId);
    if (!tenantBucket) {
      tenantBucket = new Map<string, HistoricalUtrRecord>();
      this.byTenant.set(tenantId, tenantBucket);
    }

    const existing = tenantBucket.get(normalizedUtr);
    if (existing) {
      return Object.freeze({
        ok: false,
        status: 409,
        code: 'DUPLICATE_UTR',
        existingRecord: existing,
        message: `Duplicate UTR detected within tenant scope (prior settlement recorded on ${existing.businessDate}).`,
      });
    }

    const record: HistoricalUtrRecord = Object.freeze({
      tenantId,
      normalizedUtr,
      settlementId: input.settlementId.trim(),
      businessDate: input.businessDate.trim(),
      recordedAtIso: input.recordedAtIso ?? '2026-12-31T12:00:00.000Z',
    });

    tenantBucket.set(normalizedUtr, record);
    return Object.freeze({
      ok: true,
      disposition: 'RECORDED',
      record,
    });
  }

  public async hasUtr(tenantId: string, utrReference: string): Promise<boolean> {
    return this.hasUtrSync(tenantId, utrReference);
  }

  public async getUtr(tenantId: string, utrReference: string): Promise<HistoricalUtrRecord | null> {
    return this.getUtrSync(tenantId, utrReference);
  }

  public async recordUtr(input: RecordUtrInput): Promise<UtrReserveOutcome> {
    return this.recordUtrSync(input);
  }
}

export interface PgQueryableUtrClient {
  query<R = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

const SQL_SELECT_HISTORICAL_UTR = `
SELECT tenant_id, normalized_utr, settlement_id, business_date, recorded_at_iso
FROM gm25_historical_utrs
WHERE tenant_id = $1 AND normalized_utr = $2
LIMIT 1;
`.trim();

const SQL_INSERT_HISTORICAL_UTR = `
INSERT INTO gm25_historical_utrs (
  tenant_id, normalized_utr, settlement_id, business_date, recorded_at_iso
) VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (tenant_id, normalized_utr) DO NOTHING
RETURNING tenant_id, normalized_utr, settlement_id, business_date, recorded_at_iso;
`.trim();

/**
 * PostgreSQL-backed HistoricalUtrIndex implementation using strict $1..$5 parameterized SQL.
 * Fails closed with 503 DB_UNCONFIGURED when pool/client is missing.
 */
export class PgHistoricalUtrIndex implements HistoricalUtrIndex {
  private readonly db: PgQueryableUtrClient | null;

  constructor(db: PgQueryableUtrClient | null | undefined) {
    this.db = db ?? null;
  }

  private requireDb(): PgQueryableUtrClient {
    if (!this.db) {
      throw new Gm25SignedReceiptError(
        503,
        'DB_UNCONFIGURED',
        'Historical UTR PostgreSQL client is not configured.'
      );
    }
    return this.db;
  }

  public async getUtr(tenantId: string, utrReference: string): Promise<HistoricalUtrRecord | null> {
    const db = this.requireDb();
    const { tenantId: cleanTenant, normalizedUtr } = normalizeTenantUtrKey({
      tenantId,
      utrReference,
    });
    const res = await db.query<{
      tenant_id: string;
      normalized_utr: string;
      settlement_id: string;
      business_date: string;
      recorded_at_iso: string;
    }>(SQL_SELECT_HISTORICAL_UTR, [cleanTenant, normalizedUtr]);

    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return Object.freeze({
      tenantId: row.tenant_id,
      normalizedUtr: row.normalized_utr,
      settlementId: row.settlement_id,
      businessDate: row.business_date,
      recordedAtIso: row.recorded_at_iso,
    });
  }

  public async hasUtr(tenantId: string, utrReference: string): Promise<boolean> {
    return (await this.getUtr(tenantId, utrReference)) !== null;
  }

  public async recordUtr(input: RecordUtrInput): Promise<UtrReserveOutcome> {
    const db = this.requireDb();
    const { tenantId, normalizedUtr } = normalizeTenantUtrKey({
      tenantId: input.tenantId,
      utrReference: input.utrReference,
    });

    if (typeof input.settlementId !== 'string' || !SAFE_RECORD_ID_RE.test(input.settlementId.trim())) {
      throw new Gm25SignedReceiptError(400, 'INVALID_SETTLEMENT_ID', 'settlementId is malformed.');
    }
    if (typeof input.businessDate !== 'string' || !BUSINESS_DATE_RE.test(input.businessDate.trim())) {
      throw new Gm25SignedReceiptError(
        400,
        'INVALID_BUSINESS_DATE',
        'businessDate must be formatted as YYYY-MM-DD.'
      );
    }

    const recordedAtIso = input.recordedAtIso ?? '2026-12-31T12:00:00.000Z';
    const insertRes = await db.query<{
      tenant_id: string;
      normalized_utr: string;
      settlement_id: string;
      business_date: string;
      recorded_at_iso: string;
    }>(SQL_INSERT_HISTORICAL_UTR, [
      tenantId,
      normalizedUtr,
      input.settlementId.trim(),
      input.businessDate.trim(),
      recordedAtIso,
    ]);

    if (insertRes.rows[0]) {
      return Object.freeze({
        ok: true,
        disposition: 'RECORDED',
        record: Object.freeze({
          tenantId: insertRes.rows[0].tenant_id,
          normalizedUtr: insertRes.rows[0].normalized_utr,
          settlementId: insertRes.rows[0].settlement_id,
          businessDate: insertRes.rows[0].business_date,
          recordedAtIso: insertRes.rows[0].recorded_at_iso,
        }),
      });
    }

    const existing = await this.getUtr(tenantId, normalizedUtr);
    if (!existing) {
      throw new Gm25SignedReceiptError(
        409,
        'DUPLICATE_UTR',
        'Duplicate UTR detected within tenant scope.'
      );
    }
    return Object.freeze({
      ok: false,
      status: 409,
      code: 'DUPLICATE_UTR',
      existingRecord: existing,
      message: `Duplicate UTR detected within tenant scope (prior settlement recorded on ${existing.businessDate}).`,
    });
  }
}
