/**
 * AtithiOps V14.88 — Wave V4-08A.3 (Commit 1 of 2):
 * Zero-dependency RFC-6238 TOTP MFA, AES-256-GCM seed encryption,
 * 128-bit single-use recovery codes, durable 5-strike lockout,
 * and action-bound 5-minute single-use step-up grants.
 *
 * Pure `node:crypto` only — zero new npm dependencies.
 */

import crypto from 'node:crypto';
import { withTenantTx, type QueryablePool } from './db';

export const TOTP_PERIOD_SEC = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW_STEPS = 1;
export const TOTP_SECRET_BYTES = 20; // 160-bit RFC 4226/6238 seed
export const MFA_MAX_FAILED_ATTEMPTS = 5;
export const MFA_LOCKOUT_SEC = 15 * 60; // 15 minutes
export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODE_BYTES = 16; // 128-bit entropy per recovery code
export const STEP_UP_TTL_SEC = 5 * 60; // 300s (5 minutes)
export const STEP_UP_TOKEN_BYTES = 32; // 256-bit CSPRNG token
export const ENROLLMENT_TTL_SEC = 10 * 60; // 10 minutes

const ENVELOPE_VERSION = 0x01;
const AES_GCM_NONCE_BYTES = 12; // 96-bit nonce
const AES_GCM_TAG_BYTES = 16; // 128-bit auth tag
const AES_KEY_BYTES = 32; // AES-256
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const SIX_DIGIT_CODE_REGEX = /^\d{6}$/;

export type AdminMfaSessionState = 'PENDING' | 'RECOVERY' | 'VERIFIED';

export interface AdminMfaRecord {
  tenantId: string;
  userId: string;
  encryptedSeed: Buffer;
  keyVersion: number;
  enabledAt: string | null;
  lastStep: number;
  failedAttempts: number;
  lockedUntil: string | null;
  epoch: number;
  enrollmentDigest: string | null;
  enrollmentExpiresAt: string | null;
}

export interface AdminMfaRecoveryCodeRecord {
  tenantId: string;
  id: string;
  userId: string;
  codeDigest: string;
  epoch: number;
  usedAt: string | null;
}

export interface AdminMfaSessionRecord {
  tenantId: string;
  sessionDigest: string;
  userId: string;
  epoch: number;
  state: AdminMfaSessionState;
  verifiedAt: string | null;
  expiresAt: string;
}

export interface AdminStepUpGrantRecord {
  tenantId: string;
  tokenDigest: string;
  sessionDigest: string;
  userId: string;
  epoch: number;
  intentDigest: string;
  issuedAt: string;
  expiresAt: string;
  consumedAt: string | null;
}

export interface AdminMfaKeyMaterial {
  encKey: Buffer;
  digestKey: Buffer;
  keyVersion: number;
}

export interface AdminMfaErrorCodeMap {
  ADMIN_MFA_KEY_REQUIRED: 500;
  ADMIN_MFA_KEY_INVALID: 500;
  MFA_NOT_ENROLLED: 403;
  MFA_STEP_UP_REQUIRED: 403;
  MFA_ENROLLMENT_EXPIRED: 400;
  MFA_LOCKED: 423;
  MFA_CODE_INVALID: 401;
  MFA_CODE_REPLAY: 401;
  RECOVERY_CODE_INVALID: 401;
  RECOVERY_RESTRICTED: 403;
  INVALID_SESSION_EXPIRY: 400;
  STEP_UP_INVALID: 403;
  STEP_UP_EXPIRED: 403;
  STEP_UP_EPOCH_MISMATCH: 403;
  STEP_UP_INTENT_MISMATCH: 403;
  STEP_UP_SESSION_MISMATCH: 403;
  STEP_UP_ALREADY_CONSUMED: 403;
}

export type AdminMfaErrorCode = keyof AdminMfaErrorCodeMap;

export class AdminMfaError extends Error {
  readonly code: AdminMfaErrorCode;
  readonly status: number;

  constructor(code: AdminMfaErrorCode, status: number, message: string) {
    super(message);
    this.name = 'AdminMfaError';
    this.code = code;
    this.status = status;
  }
}

function normalizeId(value: string, label: string): string {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!normalized) {
    throw new Error(`INVALID_${label}`);
  }
  return normalized;
}

function assertSha256Hex(value: string, label: string): string {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!SHA256_HEX_REGEX.test(normalized)) {
    throw new Error(`INVALID_${label}`);
  }
  return normalized;
}

function decodeEncryptionKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  const b64 = Buffer.from(trimmed, 'base64');
  if (b64.length === AES_KEY_BYTES) {
    return b64;
  }
  const b64u = Buffer.from(trimmed, 'base64url');
  if (b64u.length === AES_KEY_BYTES) {
    return b64u;
  }
  throw new AdminMfaError(
    'ADMIN_MFA_KEY_INVALID',
    500,
    'ADMIN_MFA_ENC_KEY must decode to exactly 32 bytes (64 hex chars or 32-byte base64/base64url).'
  );
}

/**
 * Resolves the AES-256-GCM seed encryption key and a domain-separated HMAC digest key.
 * - Fails closed unless `NODE_ENV` is explicitly `'development'` or `'test'` (unset/staging/production all require `ADMIN_MFA_ENC_KEY`).
 * - In explicit `'development'` or `'test'`, derives a deterministic dev-only key from `PRODUCT_SESSION_SECRET` when `ADMIN_MFA_ENC_KEY` is unset.
 */
export function resolveAdminMfaKeyMaterial(options?: {
  encKey?: string;
  productSessionSecret?: string;
  nodeEnv?: string;
  keyVersion?: number;
}): AdminMfaKeyMaterial {
  const nodeEnv = options?.nodeEnv !== undefined ? options.nodeEnv : process.env.NODE_ENV;
  const isExplicitDevOrTest = nodeEnv === 'development' || nodeEnv === 'test';
  const rawEncKey = options?.encKey ?? process.env.ADMIN_MFA_ENC_KEY;
  const rawSessionSecret = options?.productSessionSecret ?? process.env.PRODUCT_SESSION_SECRET;
  const keyVersion = options?.keyVersion ?? 1;

  if (!Number.isSafeInteger(keyVersion) || keyVersion < 1) {
    throw new AdminMfaError('ADMIN_MFA_KEY_INVALID', 500, 'keyVersion must be a positive integer.');
  }

  let masterKey: Buffer;
  if (typeof rawEncKey === 'string' && rawEncKey.trim().length > 0) {
    masterKey = decodeEncryptionKey(rawEncKey);
  } else if (!isExplicitDevOrTest) {
    throw new AdminMfaError(
      'ADMIN_MFA_KEY_REQUIRED',
      500,
      'ADMIN_MFA_ENC_KEY must be configured outside explicit development/test environments.'
    );
  } else if (typeof rawSessionSecret === 'string' && rawSessionSecret.trim().length > 0) {
    masterKey = crypto
      .createHmac('sha256', rawSessionSecret)
      .update('atithiops:v4-08a3:dev-only-admin-mfa-master-key', 'utf8')
      .digest();
  } else {
    throw new AdminMfaError(
      'ADMIN_MFA_KEY_REQUIRED',
      500,
      'ADMIN_MFA_ENC_KEY (or PRODUCT_SESSION_SECRET in explicit development/test) is required.'
    );
  }

  const encKey = crypto
    .createHmac('sha256', masterKey)
    .update(`atithiops:v4-08a3:seed-enc:v${keyVersion}`, 'utf8')
    .digest();
  const digestKey = crypto
    .createHmac('sha256', masterKey)
    .update(`atithiops:v4-08a3:recovery-digest:v${keyVersion}`, 'utf8')
    .digest();

  return { encKey, digestKey, keyVersion };
}

function buildSeedAad(tenantId: string, userId: string, keyVersion: number): Buffer {
  const t = normalizeId(tenantId, 'TENANT_ID');
  const u = normalizeId(userId, 'USER_ID');
  return Buffer.from(`atithiops:admin-mfa-seed:v1:${t}:${u}:kv${keyVersion}`, 'utf8');
}

export function encryptMfaSeed(
  rawSeed: Buffer,
  context: { tenantId: string; userId: string; keyMaterial: AdminMfaKeyMaterial }
): Buffer {
  if (!Buffer.isBuffer(rawSeed) || rawSeed.length < 16) {
    throw new Error('INVALID_MFA_SEED_LENGTH');
  }
  const nonce = crypto.randomBytes(AES_GCM_NONCE_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', context.keyMaterial.encKey, nonce, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  cipher.setAAD(buildSeedAad(context.tenantId, context.userId, context.keyMaterial.keyVersion));
  const ciphertext = Buffer.concat([cipher.update(rawSeed), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([ENVELOPE_VERSION]), nonce, authTag, ciphertext]);
}

export function decryptMfaSeed(
  envelope: Buffer,
  context: { tenantId: string; userId: string; keyVersion: number; keyMaterial: AdminMfaKeyMaterial }
): Buffer {
  if (
    !Buffer.isBuffer(envelope) ||
    envelope.length <= 1 + AES_GCM_NONCE_BYTES + AES_GCM_TAG_BYTES ||
    envelope[0] !== ENVELOPE_VERSION
  ) {
    throw new Error('INVALID_ENCRYPTED_MFA_SEED');
  }
  const nonceStart = 1;
  const tagStart = nonceStart + AES_GCM_NONCE_BYTES;
  const cipherStart = tagStart + AES_GCM_TAG_BYTES;
  const nonce = envelope.subarray(nonceStart, tagStart);
  const authTag = envelope.subarray(tagStart, cipherStart);
  const ciphertext = envelope.subarray(cipherStart);

  const decipher = crypto.createDecipheriv('aes-256-gcm', context.keyMaterial.encKey, nonce, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  decipher.setAAD(buildSeedAad(context.tenantId, context.userId, context.keyVersion));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 0x1f];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.replace(/=+$/g, '').replace(/\s+/g, '').toUpperCase();
  if (!cleaned || !/^[A-Z2-7]+$/.test(cleaned)) {
    throw new Error('INVALID_BASE32');
  }
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSeed(): Buffer {
  return crypto.randomBytes(TOTP_SECRET_BYTES);
}

export function buildTotpProvisioningUri(input: {
  issuer: string;
  accountLabel: string;
  rawSeed: Buffer;
}): string {
  const secret = base32Encode(input.rawSeed);
  const label = encodeURIComponent(`${input.issuer}:${input.accountLabel}`);
  const issuer = encodeURIComponent(input.issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SEC}`;
}

export function computeTotpStep(nowMs: number, periodSec: number = TOTP_PERIOD_SEC): number {
  return Math.floor(nowMs / 1000 / periodSec);
}

export function generateHotpCode(seed: Buffer, counter: number, digits: number = TOTP_DIGITS): string {
  if (!Number.isSafeInteger(counter) || counter < 0) {
    throw new Error('INVALID_HOTP_COUNTER');
  }
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', seed).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

export function generateTotpCode(seed: Buffer, nowMs: number): string {
  return generateHotpCode(seed, computeTotpStep(nowMs), TOTP_DIGITS);
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (!SHA256_HEX_REGEX.test(a) || !SHA256_HEX_REGEX.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export type TotpVerifyResult =
  | { ok: true; matchedStep: number }
  | { ok: false; reason: 'INVALID_FORMAT' | 'INVALID_CODE' | 'REPLAY' };

/**
 * Verifies a 6-digit RFC-6238 TOTP code within ±1 30s window using constant-time comparison
 * and strictly increasing `lastStep` anti-replay enforcement.
 */
export function verifyTotpCode(input: {
  seed: Buffer;
  code: string;
  nowMs: number;
  lastStep: number;
  windowSteps?: number;
}): TotpVerifyResult {
  const candidate = typeof input.code === 'string' ? input.code.trim() : '';
  if (!SIX_DIGIT_CODE_REGEX.test(candidate)) {
    return { ok: false, reason: 'INVALID_FORMAT' };
  }

  const windowSteps = input.windowSteps ?? TOTP_WINDOW_STEPS;
  const currentStep = computeTotpStep(input.nowMs);
  let matchedStep: number | null = null;
  let replayMatched = false;

  for (let delta = -windowSteps; delta <= windowSteps; delta += 1) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = generateHotpCode(input.seed, step, TOTP_DIGITS);
    const eq = timingSafeEqualStrings(candidate, expected);
    if (eq) {
      if (step > input.lastStep) {
        if (matchedStep === null || step > matchedStep) {
          matchedStep = step;
        }
      } else {
        replayMatched = true;
      }
    }
  }

  if (matchedStep !== null) {
    return { ok: true, matchedStep };
  }
  if (replayMatched) {
    return { ok: false, reason: 'REPLAY' };
  }
  return { ok: false, reason: 'INVALID_CODE' };
}

export function normalizeRecoveryCode(rawCode: string): string {
  return typeof rawCode === 'string'
    ? rawCode.replace(/[\s-]+/g, '').trim().toLowerCase()
    : '';
}

function formatRecoveryCode(hex32: string): string {
  const parts: string[] = [];
  for (let i = 0; i < hex32.length; i += 4) {
    parts.push(hex32.slice(i, i + 4));
  }
  return parts.join('-');
}

export function hashRecoveryCode(input: {
  tenantId: string;
  userId: string;
  epoch: number;
  rawCode: string;
  digestKey: Buffer;
}): string {
  const t = normalizeId(input.tenantId, 'TENANT_ID');
  const u = normalizeId(input.userId, 'USER_ID');
  const normalized = normalizeRecoveryCode(input.rawCode);
  return crypto
    .createHmac('sha256', input.digestKey)
    .update(`atithiops:mfa-recovery:v1:${t}:${u}:ep${input.epoch}:${normalized}`, 'utf8')
    .digest('hex');
}

export function generateRecoveryCodes(input: {
  tenantId: string;
  userId: string;
  epoch: number;
  digestKey: Buffer;
  count?: number;
}): {
  plaintextCodes: string[];
  records: AdminMfaRecoveryCodeRecord[];
} {
  const count = input.count ?? RECOVERY_CODE_COUNT;
  const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
  const userId = normalizeId(input.userId, 'USER_ID');
  const plaintextCodes: string[] = [];
  const records: AdminMfaRecoveryCodeRecord[] = [];
  const seenDigests = new Set<string>();

  while (plaintextCodes.length < count) {
    const rawHex = crypto.randomBytes(RECOVERY_CODE_BYTES).toString('hex'); // 128-bit entropy
    const formatted = formatRecoveryCode(rawHex);
    const codeDigest = hashRecoveryCode({
      tenantId,
      userId,
      epoch: input.epoch,
      rawCode: formatted,
      digestKey: input.digestKey,
    });
    if (seenDigests.has(codeDigest)) continue;
    seenDigests.add(codeDigest);
    plaintextCodes.push(formatted);
    records.push({
      tenantId,
      id: crypto.randomUUID(),
      userId,
      codeDigest,
      epoch: input.epoch,
      usedAt: null,
    });
  }

  return { plaintextCodes, records };
}

export function hashOpaqueToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export const MFA_RESET_PATH = '/api/v1/auth/mfa/enroll';

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item === undefined ? null : item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(',')}}`;
}

export function computeStepUpBodyDigest(body: unknown): string {
  const canonical = canonicalizeJson(body === undefined ? null : body);
  return crypto
    .createHash('sha256')
    .update(`atithiops:step-up-body:v1:${canonical}`, 'utf8')
    .digest('hex');
}

export function buildStepUpIntentDigest(input: {
  tenantId: string;
  userId: string;
  action: string;
  method: string;
  path: string;
  targetId?: string | null;
  bodyDigest?: string | null;
  body?: unknown;
}): string {
  const normalizedMethod = input.method.trim().toUpperCase();
  let resolvedBodyDigest: string | null = null;
  if (input.bodyDigest !== undefined && input.bodyDigest !== null) {
    resolvedBodyDigest = assertSha256Hex(input.bodyDigest, 'BODY_DIGEST');
  }
  if (input.body !== undefined) {
    const computed = computeStepUpBodyDigest(input.body);
    if (resolvedBodyDigest !== null && !timingSafeEqualHex(resolvedBodyDigest, computed)) {
      throw new Error('INVALID_BODY_DIGEST_MISMATCH');
    }
    resolvedBodyDigest = computed;
  }
  if (resolvedBodyDigest === null) {
    if (normalizedMethod === 'GET') {
      resolvedBodyDigest = computeStepUpBodyDigest({});
    } else {
      throw new Error('MISSING_BODY_DIGEST');
    }
  }

  const canonical = JSON.stringify({
    v: 2,
    tenantId: normalizeId(input.tenantId, 'TENANT_ID'),
    userId: normalizeId(input.userId, 'USER_ID'),
    action: input.action.trim().toUpperCase(),
    method: normalizedMethod,
    path: input.path.trim(),
    targetId: input.targetId ? input.targetId.trim().toLowerCase() : null,
    bodyDigest: resolvedBodyDigest,
  });
  return crypto
    .createHash('sha256')
    .update(`atithiops:step-up-intent:v2:${canonical}`, 'utf8')
    .digest('hex');
}

function assertPositiveEpoch(epoch: number): number {
  if (!Number.isSafeInteger(epoch) || epoch < 1) {
    throw new Error('INVALID_MFA_EPOCH');
  }
  return epoch;
}

export function issueStepUpGrant(input: {
  tenantId: string;
  userId: string;
  sessionDigest: string;
  epoch: number;
  intentDigest: string;
  nowMs?: number;
  ttlSec?: number;
}): {
  rawToken: string;
  record: AdminStepUpGrantRecord;
} {
  const nowMs = input.nowMs ?? Date.now();
  const ttlSec = input.ttlSec ?? STEP_UP_TTL_SEC;
  if (!Number.isSafeInteger(ttlSec) || ttlSec <= 0 || ttlSec > STEP_UP_TTL_SEC) {
    throw new Error('INVALID_STEP_UP_TTL');
  }
  const epoch = assertPositiveEpoch(input.epoch);
  const rawToken = crypto.randomBytes(STEP_UP_TOKEN_BYTES).toString('base64url');
  const tokenDigest = hashOpaqueToken(rawToken);
  return {
    rawToken,
    record: {
      tenantId: normalizeId(input.tenantId, 'TENANT_ID'),
      tokenDigest,
      sessionDigest: assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST'),
      userId: normalizeId(input.userId, 'USER_ID'),
      epoch,
      intentDigest: assertSha256Hex(input.intentDigest, 'INTENT_DIGEST'),
      issuedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + ttlSec * 1000).toISOString(),
      consumedAt: null,
    },
  };
}

export function verifyStepUpGrantRecord(
  record: AdminStepUpGrantRecord,
  input: {
    tenantId: string;
    userId: string;
    sessionDigest: string;
    epoch: number;
    intentDigest: string;
    rawToken: string;
    nowMs?: number;
  }
): { ok: true } | { ok: false; code: AdminMfaErrorCode } {
  const nowMs = input.nowMs ?? Date.now();
  if (typeof input.rawToken !== 'string' || !input.rawToken.trim()) {
    return { ok: false, code: 'STEP_UP_INVALID' };
  }
  const candidateDigest = hashOpaqueToken(input.rawToken.trim());
  if (!timingSafeEqualHex(candidateDigest, record.tokenDigest)) {
    return { ok: false, code: 'STEP_UP_INVALID' };
  }
  if (
    normalizeId(input.tenantId, 'TENANT_ID') !== record.tenantId ||
    normalizeId(input.userId, 'USER_ID') !== record.userId
  ) {
    return { ok: false, code: 'STEP_UP_INVALID' };
  }
  if (!timingSafeEqualHex(assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST'), record.sessionDigest)) {
    return { ok: false, code: 'STEP_UP_SESSION_MISMATCH' };
  }
  if (record.epoch !== assertPositiveEpoch(input.epoch)) {
    return { ok: false, code: 'STEP_UP_EPOCH_MISMATCH' };
  }
  if (!timingSafeEqualHex(assertSha256Hex(input.intentDigest, 'INTENT_DIGEST'), record.intentDigest)) {
    return { ok: false, code: 'STEP_UP_INTENT_MISMATCH' };
  }
  if (record.consumedAt !== null) {
    return { ok: false, code: 'STEP_UP_ALREADY_CONSUMED' };
  }
  const expiresMs = Date.parse(record.expiresAt);
  if (!Number.isFinite(expiresMs) || nowMs >= expiresMs) {
    return { ok: false, code: 'STEP_UP_EXPIRED' };
  }
  return { ok: true };
}

export interface AdminMfaSnapshot {
  mfa: AdminMfaRecord[];
  recoveryCodes: AdminMfaRecoveryCodeRecord[];
  mfaSessions: AdminMfaSessionRecord[];
  stepUpGrants: AdminStepUpGrantRecord[];
}

export interface AdminMfaStatus {
  enrolled: boolean;
  enabledAt: string | null;
  locked: boolean;
  lockedUntil: string | null;
  failedAttempts: number;
  epoch: number;
  remainingRecoveryCodes: number;
  sessionState: AdminMfaSessionState | null;
  sessionVerifiedAt: string | null;
  pendingEnrollment: boolean;
}

export interface AdminMfaQueryClient {
  query: (
    text: string,
    values?: unknown[]
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export interface AdminMfaService {
  getStatus(input: {
    tenantId: string;
    userId: string;
    sessionDigest?: string;
    nowMs?: number;
  }): Promise<AdminMfaStatus>;
  beginEnrollment(input: {
    tenantId: string;
    userId: string;
    issuer: string;
    accountLabel: string;
    sessionDigest?: string;
    stepUpToken?: string;
    nowMs?: number;
  }): Promise<{
    enrollmentToken: string;
    provisioningUri: string;
    secretBase32: string;
    epoch: number;
    expiresAt: string;
  }>;
  confirmEnrollment(input: {
    tenantId: string;
    userId: string;
    enrollmentToken: string;
    code: string;
    sessionDigest?: string;
    sessionExpiresAt?: string;
    nowMs?: number;
  }): Promise<{
    enabledAt: string;
    epoch: number;
    recoveryCodes: string[];
  }>;
  verifyTotp(input: {
    tenantId: string;
    userId: string;
    code: string;
    sessionDigest?: string;
    sessionExpiresAt?: string;
    nowMs?: number;
  }): Promise<{
    verifiedAt: string;
    matchedStep: number;
    epoch: number;
  }>;
  redeemRecoveryCode(input: {
    tenantId: string;
    userId: string;
    rawCode: string;
    sessionDigest?: string;
    sessionExpiresAt?: string;
    nowMs?: number;
  }): Promise<{
    verifiedAt: string;
    remainingCodes: number;
    epoch: number;
  }>;
  issueActionStepUp(input: {
    tenantId: string;
    userId: string;
    sessionDigest: string;
    intentDigest: string;
    allowRecovery?: boolean;
    nowMs?: number;
  }): Promise<{
    stepUpToken: string;
    expiresAt: string;
  }>;
  consumeActionStepUp(input: {
    tenantId: string;
    userId: string;
    sessionDigest: string;
    intentDigest: string;
    stepUpToken: string;
    allowRecovery?: boolean;
    nowMs?: number;
    txClient?: AdminMfaQueryClient;
  }): Promise<{
    consumedAt: string;
  }>;
  getMfaSessionState(tenantId: string, sessionDigest: string): Promise<AdminMfaSessionRecord | null>;
  exportSnapshot(): AdminMfaSnapshot;
}

interface PendingEnrollmentRecord {
  tenantId: string;
  userId: string;
  encryptedSeed: Buffer;
  keyVersion: number;
  epoch: number;
  enrollmentDigest: string;
  enrollmentExpiresAt: string;
}

function keyForUser(tenantId: string, userId: string): string {
  return `${tenantId}:${userId}`;
}

function keyForSession(tenantId: string, sessionDigest: string): string {
  return `${tenantId}:${sessionDigest}`;
}

function cloneMfa(r: AdminMfaRecord): AdminMfaRecord {
  return { ...r, encryptedSeed: Buffer.from(r.encryptedSeed) };
}

function assertValidFutureSessionExpiry(sessionExpiresAt: string, nowMs: number): string {
  if (typeof sessionExpiresAt !== 'string' || !sessionExpiresAt.trim()) {
    throw new AdminMfaError(
      'INVALID_SESSION_EXPIRY',
      400,
      'sessionExpiresAt must be a valid ISO timestamp strictly in the future.'
    );
  }
  const parsed = Date.parse(sessionExpiresAt);
  if (!Number.isFinite(parsed) || parsed <= nowMs) {
    throw new AdminMfaError(
      'INVALID_SESSION_EXPIRY',
      400,
      'sessionExpiresAt must be a valid ISO timestamp strictly in the future.'
    );
  }
  return sessionExpiresAt;
}

function assertNotLocked(rec: AdminMfaRecord, nowMs: number): void {
  if (rec.lockedUntil === null || rec.lockedUntil === undefined) return;
  const lockedUntilMs = Date.parse(rec.lockedUntil);
  // Fail closed when lockedUntil is unparseable (never allow nowMs < NaN to return false).
  if (!Number.isFinite(lockedUntilMs) || nowMs < lockedUntilMs) {
    throw new AdminMfaError(
      'MFA_LOCKED',
      423,
      `Admin MFA is locked until ${rec.lockedUntil} after repeated failed attempts.`
    );
  }
}

function recordFailedAttempt(rec: AdminMfaRecord, nowMs: number): void {
  if (rec.lockedUntil) {
    const lockedUntilMs = Date.parse(rec.lockedUntil);
    if (Number.isFinite(lockedUntilMs) && nowMs >= lockedUntilMs) {
      rec.failedAttempts = 0;
      rec.lockedUntil = null;
    }
  }
  rec.failedAttempts = Math.min(MFA_MAX_FAILED_ATTEMPTS, rec.failedAttempts + 1);
  if (rec.failedAttempts >= MFA_MAX_FAILED_ATTEMPTS) {
    rec.lockedUntil = new Date(nowMs + MFA_LOCKOUT_SEC * 1000).toISOString();
  }
}

/**
 * In-memory durable-semantics service matching migration 024 constraints.
 * Pending re-enrollments stay isolated in `pendingByUser` so an active `enabledAt`/`encryptedSeed`
 * is never nulled or overwritten until `confirmEnrollment` verifies the new TOTP.
 */
export function createInMemoryAdminMfaService(options: {
  keyMaterial: AdminMfaKeyMaterial;
  initialSnapshot?: AdminMfaSnapshot;
}): AdminMfaService {
  const mfaByUser = new Map<string, AdminMfaRecord>();
  const pendingByUser = new Map<string, PendingEnrollmentRecord>();
  const recoveryByUserEpoch = new Map<string, AdminMfaRecoveryCodeRecord[]>();
  const sessionsByKey = new Map<string, AdminMfaSessionRecord>();
  const stepUpsByKey = new Map<string, AdminStepUpGrantRecord>();

  if (options.initialSnapshot) {
    for (const row of options.initialSnapshot.mfa) {
      mfaByUser.set(keyForUser(row.tenantId, row.userId), cloneMfa(row));
    }
    for (const row of options.initialSnapshot.recoveryCodes) {
      const k = `${row.tenantId}:${row.userId}:${row.epoch}`;
      const list = recoveryByUserEpoch.get(k) ?? [];
      list.push({ ...row });
      recoveryByUserEpoch.set(k, list);
    }
    for (const row of options.initialSnapshot.mfaSessions) {
      sessionsByKey.set(keyForSession(row.tenantId, row.sessionDigest), { ...row });
    }
    for (const row of options.initialSnapshot.stepUpGrants) {
      stepUpsByKey.set(keyForSession(row.tenantId, row.tokenDigest), { ...row });
    }
  }

  function consumeActionStepUpInternal(input: {
    tenantId: string;
    userId: string;
    sessionDigest: string;
    intentDigest: string;
    stepUpToken: string;
    allowRecovery?: boolean;
    nowMs: number;
  }): { consumedAt: string } {
    const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
    const userId = normalizeId(input.userId, 'USER_ID');
    const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
    const intentDigest = assertSha256Hex(input.intentDigest, 'INTENT_DIGEST');

    const mfaRec = mfaByUser.get(keyForUser(tenantId, userId));
    if (!mfaRec || !mfaRec.enabledAt) {
      throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
    }
    assertNotLocked(mfaRec, input.nowMs);

    const sessionState = sessionsByKey.get(keyForSession(tenantId, sDigest));
    if (!sessionState) {
      throw new AdminMfaError('STEP_UP_INVALID', 403, 'MFA session state missing');
    }
    if (
      sessionState.userId !== userId ||
      sessionState.epoch !== mfaRec.epoch ||
      !Number.isFinite(Date.parse(sessionState.expiresAt)) ||
      input.nowMs >= Date.parse(sessionState.expiresAt)
    ) {
      throw new AdminMfaError(
        'STEP_UP_INVALID',
        403,
        'Active MFA-verified session required to consume step-up grant.'
      );
    }
    if (sessionState.state === 'RECOVERY' && !input.allowRecovery) {
      throw new AdminMfaError(
        'RECOVERY_RESTRICTED',
        403,
        'Recovery sessions are restricted to MFA re-enrollment only.'
      );
    }

    if (typeof input.stepUpToken !== 'string' || !input.stepUpToken.trim()) {
      throw new AdminMfaError('STEP_UP_INVALID', 403, 'Missing step-up grant token.');
    }
    const tokenDigest = hashOpaqueToken(input.stepUpToken.trim());
    const record = stepUpsByKey.get(keyForSession(tenantId, tokenDigest));
    if (!record) {
      throw new AdminMfaError('STEP_UP_INVALID', 403, 'Invalid step-up grant token.');
    }

    const verdict = verifyStepUpGrantRecord(record, {
      tenantId,
      userId,
      sessionDigest: sDigest,
      epoch: mfaRec.epoch,
      intentDigest,
      rawToken: input.stepUpToken,
      nowMs: input.nowMs,
    });
    if (!verdict.ok) {
      throw new AdminMfaError(verdict.code, 403, 'Step-up grant verification failed.');
    }

    const consumedAt = new Date(input.nowMs).toISOString();
    record.consumedAt = consumedAt;
    return { consumedAt };
  }

  return {
    async beginEnrollment(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const userKey = keyForUser(tenantId, userId);
      const existing = mfaByUser.get(userKey);

      if (existing) {
        assertNotLocked(existing, nowMs);
      }

      // P0-1: Active MFA accounts MUST present a valid MFA_RESET step-up grant before re-enrollment.
      if (existing && existing.enabledAt !== null) {
        if (
          typeof input.sessionDigest !== 'string' ||
          !input.sessionDigest.trim() ||
          typeof input.stepUpToken !== 'string' ||
          !input.stepUpToken.trim()
        ) {
          throw new AdminMfaError(
            'MFA_STEP_UP_REQUIRED',
            403,
            'Re-enrolling active MFA requires a valid MFA_RESET step-up grant.'
          );
        }
        const resetIntentDigest = buildStepUpIntentDigest({
          tenantId,
          userId,
          action: 'MFA_RESET',
          method: 'POST',
          path: MFA_RESET_PATH,
          targetId: userId,
          body: {},
        });
        consumeActionStepUpInternal({
          tenantId,
          userId,
          sessionDigest: input.sessionDigest,
          intentDigest: resetIntentDigest,
          stepUpToken: input.stepUpToken,
          allowRecovery: true,
          nowMs,
        });
      }

      const nextEpoch = existing ? existing.epoch + 1 : 1;
      const rawSeed = generateTotpSeed();
      const encryptedSeed = encryptMfaSeed(rawSeed, {
        tenantId,
        userId,
        keyMaterial: options.keyMaterial,
      });
      const enrollmentToken = crypto.randomBytes(32).toString('base64url');
      const enrollmentDigest = hashOpaqueToken(enrollmentToken);
      const enrollmentExpiresAt = new Date(nowMs + ENROLLMENT_TTL_SEC * 1000).toISOString();

      // P1-1: Keep pending enrollment isolated; NEVER overwrite or null an active enabledAt/encryptedSeed!
      pendingByUser.set(userKey, {
        tenantId,
        userId,
        encryptedSeed,
        keyVersion: options.keyMaterial.keyVersion,
        epoch: nextEpoch,
        enrollmentDigest,
        enrollmentExpiresAt,
      });

      return {
        enrollmentToken,
        provisioningUri: buildTotpProvisioningUri({
          issuer: input.issuer,
          accountLabel: input.accountLabel,
          rawSeed,
        }),
        secretBase32: base32Encode(rawSeed),
        epoch: nextEpoch,
        expiresAt: enrollmentExpiresAt,
      };
    },

    async confirmEnrollment(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const userKey = keyForUser(tenantId, userId);
      const existing = mfaByUser.get(userKey);
      const pending =
        pendingByUser.get(userKey) ??
        (existing &&
        existing.enabledAt === null &&
        existing.enrollmentDigest &&
        existing.enrollmentExpiresAt
          ? {
              tenantId: existing.tenantId,
              userId: existing.userId,
              encryptedSeed: existing.encryptedSeed,
              keyVersion: existing.keyVersion,
              epoch: existing.epoch,
              enrollmentDigest: existing.enrollmentDigest,
              enrollmentExpiresAt: existing.enrollmentExpiresAt,
            }
          : null);

      if (!pending) {
        throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'No pending MFA enrollment found.');
      }
      const enrollExpiresMs = Date.parse(pending.enrollmentExpiresAt);
      if (!Number.isFinite(enrollExpiresMs) || nowMs >= enrollExpiresMs) {
        pendingByUser.delete(userKey);
        throw new AdminMfaError('MFA_ENROLLMENT_EXPIRED', 400, 'MFA enrollment challenge has expired.');
      }
      const tokenDigest = hashOpaqueToken(input.enrollmentToken);
      if (!timingSafeEqualHex(tokenDigest, pending.enrollmentDigest)) {
        throw new AdminMfaError('MFA_CODE_INVALID', 401, 'Invalid enrollment token.');
      }
      if (existing) {
        assertNotLocked(existing, nowMs);
      }

      if (input.sessionExpiresAt !== undefined) {
        assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
      }

      const rawSeed = decryptMfaSeed(pending.encryptedSeed, {
        tenantId,
        userId,
        keyVersion: pending.keyVersion,
        keyMaterial: options.keyMaterial,
      });
      const check = verifyTotpCode({
        seed: rawSeed,
        code: input.code,
        nowMs,
        lastStep: -1,
      });
      if (!check.ok) {
        if (existing) {
          recordFailedAttempt(existing, nowMs);
          if (existing.lockedUntil) {
            const lockedMs = Date.parse(existing.lockedUntil);
            if (!Number.isFinite(lockedMs) || nowMs < lockedMs) {
              throw new AdminMfaError(
                'MFA_LOCKED',
                423,
                `Admin MFA is locked until ${existing.lockedUntil} after repeated failed attempts.`
              );
            }
          }
        }
        throw new AdminMfaError(
          check.reason === 'REPLAY' ? 'MFA_CODE_REPLAY' : 'MFA_CODE_INVALID',
          401,
          'Invalid or replayed verification code.'
        );
      }

      const enabledAt = new Date(nowMs).toISOString();
      const updatedRecord: AdminMfaRecord = {
        tenantId,
        userId,
        encryptedSeed: Buffer.from(pending.encryptedSeed),
        keyVersion: pending.keyVersion,
        enabledAt,
        lastStep: check.matchedStep,
        failedAttempts: 0,
        lockedUntil: null,
        epoch: pending.epoch,
        enrollmentDigest: null,
        enrollmentExpiresAt: null,
      };
      mfaByUser.set(userKey, updatedRecord);
      pendingByUser.delete(userKey);

      const generated = generateRecoveryCodes({
        tenantId,
        userId,
        epoch: updatedRecord.epoch,
        digestKey: options.keyMaterial.digestKey,
      });
      recoveryByUserEpoch.set(`${tenantId}:${userId}:${updatedRecord.epoch}`, generated.records);

      if (input.sessionDigest && input.sessionExpiresAt) {
        const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
        const validExpiresAt = assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
        sessionsByKey.set(keyForSession(tenantId, sDigest), {
          tenantId,
          sessionDigest: sDigest,
          userId,
          epoch: updatedRecord.epoch,
          state: 'VERIFIED',
          verifiedAt: enabledAt,
          expiresAt: validExpiresAt,
        });
      }

      return {
        enabledAt,
        epoch: updatedRecord.epoch,
        recoveryCodes: generated.plaintextCodes,
      };
    },

    async verifyTotp(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const rec = mfaByUser.get(keyForUser(tenantId, userId));
      if (!rec || !rec.enabledAt) {
        throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
      }
      assertNotLocked(rec, nowMs);
      if (input.sessionExpiresAt !== undefined) {
        assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
      }

      const rawSeed = decryptMfaSeed(rec.encryptedSeed, {
        tenantId,
        userId,
        keyVersion: rec.keyVersion,
        keyMaterial: options.keyMaterial,
      });
      const check = verifyTotpCode({
        seed: rawSeed,
        code: input.code,
        nowMs,
        lastStep: rec.lastStep,
      });
      if (!check.ok) {
        recordFailedAttempt(rec, nowMs);
        if (rec.lockedUntil) {
          const lockedMs = Date.parse(rec.lockedUntil);
          if (!Number.isFinite(lockedMs) || nowMs < lockedMs) {
            throw new AdminMfaError(
              'MFA_LOCKED',
              423,
              `Admin MFA is locked until ${rec.lockedUntil} after repeated failed attempts.`
            );
          }
        }
        throw new AdminMfaError(
          check.reason === 'REPLAY' ? 'MFA_CODE_REPLAY' : 'MFA_CODE_INVALID',
          401,
          check.reason === 'REPLAY'
            ? 'Verification code was already used.'
            : 'Invalid verification code.'
        );
      }

      const verifiedAt = new Date(nowMs).toISOString();
      rec.lastStep = check.matchedStep;
      rec.failedAttempts = 0;
      rec.lockedUntil = null;

      if (input.sessionDigest && input.sessionExpiresAt) {
        const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
        const validExpiresAt = assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
        sessionsByKey.set(keyForSession(tenantId, sDigest), {
          tenantId,
          sessionDigest: sDigest,
          userId,
          epoch: rec.epoch,
          state: 'VERIFIED',
          verifiedAt,
          expiresAt: validExpiresAt,
        });
      }

      return {
        verifiedAt,
        matchedStep: check.matchedStep,
        epoch: rec.epoch,
      };
    },

    async redeemRecoveryCode(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const rec = mfaByUser.get(keyForUser(tenantId, userId));
      if (!rec || !rec.enabledAt) {
        throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
      }
      assertNotLocked(rec, nowMs);
      if (input.sessionExpiresAt !== undefined) {
        assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
      }

      const candidateDigest = hashRecoveryCode({
        tenantId,
        userId,
        epoch: rec.epoch,
        rawCode: input.rawCode,
        digestKey: options.keyMaterial.digestKey,
      });
      const list = recoveryByUserEpoch.get(`${tenantId}:${userId}:${rec.epoch}`) ?? [];

      // Atomic check-and-mark (no await between find and mutate)
      let matched: AdminMfaRecoveryCodeRecord | null = null;
      for (const row of list) {
        if (timingSafeEqualHex(candidateDigest, row.codeDigest) && row.usedAt === null) {
          matched = row;
        }
      }
      if (!matched) {
        recordFailedAttempt(rec, nowMs);
        if (rec.lockedUntil) {
          const lockedMs = Date.parse(rec.lockedUntil);
          if (!Number.isFinite(lockedMs) || nowMs < lockedMs) {
            throw new AdminMfaError(
              'MFA_LOCKED',
              423,
              `Admin MFA is locked until ${rec.lockedUntil} after repeated failed attempts.`
            );
          }
        }
        throw new AdminMfaError('RECOVERY_CODE_INVALID', 401, 'Invalid or already used recovery code.');
      }

      const verifiedAt = new Date(nowMs).toISOString();
      matched.usedAt = verifiedAt;
      rec.failedAttempts = 0;
      rec.lockedUntil = null;

      if (input.sessionDigest && input.sessionExpiresAt) {
        const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
        const validExpiresAt = assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
        sessionsByKey.set(keyForSession(tenantId, sDigest), {
          tenantId,
          sessionDigest: sDigest,
          userId,
          epoch: rec.epoch,
          state: 'RECOVERY',
          verifiedAt,
          expiresAt: validExpiresAt,
        });
      }

      const remainingCodes = list.filter((r) => r.usedAt === null).length;
      return {
        verifiedAt,
        remainingCodes,
        epoch: rec.epoch,
      };
    },

    async issueActionStepUp(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
      const intentDigest = assertSha256Hex(input.intentDigest, 'INTENT_DIGEST');
      const mfaRec = mfaByUser.get(keyForUser(tenantId, userId));
      if (!mfaRec || !mfaRec.enabledAt) {
        throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
      }
      assertNotLocked(mfaRec, nowMs);

      const sessionState = sessionsByKey.get(keyForSession(tenantId, sDigest));
      const sessionExpiresMs = sessionState ? Date.parse(sessionState.expiresAt) : NaN;
      if (
        !sessionState ||
        sessionState.userId !== userId ||
        sessionState.epoch !== mfaRec.epoch ||
        (sessionState.state !== 'VERIFIED' && sessionState.state !== 'RECOVERY') ||
        !Number.isFinite(sessionExpiresMs) ||
        nowMs >= sessionExpiresMs
      ) {
        throw new AdminMfaError(
          'STEP_UP_INVALID',
          403,
          'Active MFA-verified session required to issue step-up grant.'
        );
      }

      // P2-2: RECOVERY sessions are strictly restricted to MFA re-enrollment (MFA_RESET).
      if (sessionState.state === 'RECOVERY') {
        const mfaResetIntent = buildStepUpIntentDigest({
          tenantId,
          userId,
          action: 'MFA_RESET',
          method: 'POST',
          path: MFA_RESET_PATH,
          targetId: userId,
          body: {},
        });
        if (!input.allowRecovery || !timingSafeEqualHex(intentDigest, mfaResetIntent)) {
          throw new AdminMfaError(
            'RECOVERY_RESTRICTED',
            403,
            'Recovery sessions are restricted to MFA re-enrollment only.'
          );
        }
      }

      const issued = issueStepUpGrant({
        tenantId,
        userId,
        sessionDigest: sDigest,
        epoch: mfaRec.epoch,
        intentDigest,
        nowMs,
      });
      stepUpsByKey.set(keyForSession(tenantId, issued.record.tokenDigest), issued.record);
      return {
        stepUpToken: issued.rawToken,
        expiresAt: issued.record.expiresAt,
      };
    },

    async consumeActionStepUp(input) {
      const nowMs = input.nowMs ?? Date.now();
      return consumeActionStepUpInternal({
        tenantId: input.tenantId,
        userId: input.userId,
        sessionDigest: input.sessionDigest,
        intentDigest: input.intentDigest,
        stepUpToken: input.stepUpToken,
        allowRecovery: input.allowRecovery,
        nowMs,
      });
    },

    async getStatus(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const userKey = keyForUser(tenantId, userId);
      const rec = mfaByUser.get(userKey);
      const pending = pendingByUser.get(userKey);
      const lockedUntil = rec?.lockedUntil ?? null;
      const lockedMs = lockedUntil ? Date.parse(lockedUntil) : NaN;
      const locked = Boolean(lockedUntil && (!Number.isFinite(lockedMs) || nowMs < lockedMs));
      const enrolled = Boolean(rec && rec.enabledAt);
      const epoch = rec?.epoch ?? 0;
      const remainingRecoveryCodes = enrolled
        ? (recoveryByUserEpoch.get(`${tenantId}:${userId}:${epoch}`) ?? []).filter(
            (r) => r.usedAt === null
          ).length
        : 0;
      let sessionState: AdminMfaSessionState | null = null;
      let sessionVerifiedAt: string | null = null;
      if (input.sessionDigest) {
        const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
        const sess = sessionsByKey.get(keyForSession(tenantId, sDigest));
        if (
          sess &&
          sess.userId === userId &&
          rec &&
          sess.epoch === rec.epoch &&
          Number.isFinite(Date.parse(sess.expiresAt)) &&
          nowMs < Date.parse(sess.expiresAt)
        ) {
          sessionState = sess.state;
          sessionVerifiedAt = sess.verifiedAt;
        }
      }
      const pendingExpiresMs = pending ? Date.parse(pending.enrollmentExpiresAt) : NaN;
      const hasLivePending = Boolean(pending && Number.isFinite(pendingExpiresMs) && nowMs < pendingExpiresMs);
      const legacyPending = Boolean(
        rec &&
          !rec.enabledAt &&
          rec.enrollmentExpiresAt &&
          Number.isFinite(Date.parse(rec.enrollmentExpiresAt)) &&
          nowMs < Date.parse(rec.enrollmentExpiresAt)
      );
      return {
        enrolled,
        enabledAt: rec?.enabledAt ?? null,
        locked,
        lockedUntil: locked ? lockedUntil : null,
        failedAttempts: locked ? (rec?.failedAttempts ?? 0) : (lockedUntil ? 0 : (rec?.failedAttempts ?? 0)),
        epoch,
        remainingRecoveryCodes,
        sessionState,
        sessionVerifiedAt,
        pendingEnrollment: hasLivePending || legacyPending,
      };
    },

    async getMfaSessionState(tenantId, sessionDigest) {
      const t = normalizeId(tenantId, 'TENANT_ID');
      const s = assertSha256Hex(sessionDigest, 'SESSION_DIGEST');
      const found = sessionsByKey.get(keyForSession(t, s));
      return found ? { ...found } : null;
    },

    exportSnapshot() {
      const recoveryCodes: AdminMfaRecoveryCodeRecord[] = [];
      for (const list of recoveryByUserEpoch.values()) {
        for (const row of list) recoveryCodes.push({ ...row });
      }
      return {
        mfa: [...mfaByUser.values()].map(cloneMfa),
        recoveryCodes,
        mfaSessions: [...sessionsByKey.values()].map((r) => ({ ...r })),
        stepUpGrants: [...stepUpsByKey.values()].map((r) => ({ ...r })),
      };
    },
  };
}

function toIsoString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString();
  const str = String(val);
  return str.trim() ? str : null;
}

function mapPgMfaRow(row: Record<string, unknown>): AdminMfaRecord {
  const rawSeed = row.encrypted_seed;
  const encryptedSeed = Buffer.isBuffer(rawSeed)
    ? rawSeed
    : rawSeed instanceof Uint8Array
      ? Buffer.from(rawSeed)
      : Buffer.from(String(rawSeed ?? ''), 'hex');
  return {
    tenantId: String(row.tenant_id).toLowerCase(),
    userId: String(row.user_id).toLowerCase(),
    encryptedSeed,
    keyVersion: Number(row.key_version),
    enabledAt: toIsoString(row.enabled_at),
    lastStep: Number(row.last_step),
    failedAttempts: Number(row.failed_attempts),
    lockedUntil: toIsoString(row.locked_until),
    epoch: Number(row.epoch),
    enrollmentDigest: row.enrollment_digest ? String(row.enrollment_digest).toLowerCase() : null,
    enrollmentExpiresAt: toIsoString(row.enrollment_expires_at),
  };
}

function mapPgSessionRow(row: Record<string, unknown>): AdminMfaSessionRecord {
  return {
    tenantId: String(row.tenant_id).toLowerCase(),
    sessionDigest: String(row.session_digest).toLowerCase(),
    userId: String(row.user_id).toLowerCase(),
    epoch: Number(row.epoch),
    state: String(row.state) as AdminMfaSessionState,
    verifiedAt: toIsoString(row.verified_at),
    expiresAt: toIsoString(row.expires_at) ?? '',
  };
}

/**
 * PostgreSQL 16 forced-RLS adapter matching migration 024 (`atithi_product_v1.admin_mfa*`)
 * with ZERO schema drift. Pending re-enrollments for already-active MFA accounts are kept
 * isolated in memory until `confirmEnrollment` verifies the new TOTP so active `enabled_at`
 * and `encrypted_seed` are never overwritten or nulled mid-enrollment.
 */
export function createPgAdminMfaService(options: {
  pool: QueryablePool;
  keyMaterial: AdminMfaKeyMaterial;
  txRole?: 'app_runtime';
}): AdminMfaService {
  const pendingReenrollments = new Map<string, PendingEnrollmentRecord>();

  const runTx = <T,>(
    tenantId: string,
    fn: (client: { query: QueryablePool['query'] }) => Promise<T>
  ) =>
    withTenantTx(
      options.pool,
      { tenantId, ...(options.txRole ? { role: options.txRole } : {}) },
      async (client) => fn(client)
    );

  async function hasCookieSession(
    client: { query: QueryablePool['query'] },
    tenantId: string,
    sessionDigest: string
  ): Promise<boolean> {
    const q = await client.query(
      `SELECT 1 FROM atithi_product_v1.cookie_sessions
       WHERE tenant_id = $1 AND session_digest = $2
       LIMIT 1`,
      [tenantId, sessionDigest]
    );
    return q.rows.length > 0;
  }

  async function consumeStepUpInTx(
    client: AdminMfaQueryClient,
    input: {
      tenantId: string;
      userId: string;
      sessionDigest: string;
      intentDigest: string;
      stepUpToken: string;
      allowRecovery?: boolean;
      nowMs: number;
    }
  ): Promise<{ consumedAt: string }> {
    const parseDbNowMs = (row: Record<string, unknown> | undefined): number | null => {
      if (!row || row.db_now === undefined || row.db_now === null) return null;
      const parsed = row.db_now instanceof Date ? row.db_now.getTime() : Date.parse(String(row.db_now));
      return Number.isFinite(parsed) ? parsed : null;
    };

    const mfaQ = await client.query(
      `SELECT *, clock_timestamp() AS db_now FROM atithi_product_v1.admin_mfa
       WHERE tenant_id = $1 AND user_id = $2
       FOR UPDATE`,
      [input.tenantId, input.userId]
    );
    if (mfaQ.rows.length === 0) {
      throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
    }
    const mfaRow = mfaQ.rows[0] as Record<string, unknown>;
    const mfaNowMs = Math.max(input.nowMs, parseDbNowMs(mfaRow) ?? input.nowMs);
    const mfaRec = mapPgMfaRow(mfaRow);
    if (!mfaRec.enabledAt) {
      throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
    }
    assertNotLocked(mfaRec, mfaNowMs);

    const sessQ = await client.query(
      `SELECT *, clock_timestamp() AS db_now FROM atithi_product_v1.admin_mfa_sessions
       WHERE tenant_id = $1 AND session_digest = $2
       FOR UPDATE`,
      [input.tenantId, input.sessionDigest]
    );
    if (sessQ.rows.length === 0) {
      throw new AdminMfaError('STEP_UP_INVALID', 403, 'MFA session state missing');
    }
    const sessRow = sessQ.rows[0] as Record<string, unknown>;
    const sessNowMs = Math.max(mfaNowMs, parseDbNowMs(sessRow) ?? mfaNowMs);
    const sessionState = mapPgSessionRow(sessRow);
    if (
      sessionState.userId !== input.userId ||
      sessionState.epoch !== mfaRec.epoch ||
      !Number.isFinite(Date.parse(sessionState.expiresAt)) ||
      sessNowMs >= Date.parse(sessionState.expiresAt)
    ) {
      throw new AdminMfaError(
        'STEP_UP_INVALID',
        403,
        'Active MFA-verified session required to consume step-up grant.'
      );
    }
    if (sessionState.state === 'RECOVERY' && !input.allowRecovery) {
      throw new AdminMfaError(
        'RECOVERY_RESTRICTED',
        403,
        'Recovery sessions are restricted to MFA re-enrollment only.'
      );
    }

    if (typeof input.stepUpToken !== 'string' || !input.stepUpToken.trim()) {
      throw new AdminMfaError('STEP_UP_INVALID', 403, 'Missing step-up grant token.');
    }
    const tokenDigest = hashOpaqueToken(input.stepUpToken.trim());
    const grantQ = await client.query(
      `SELECT *, clock_timestamp() AS db_now FROM atithi_product_v1.admin_step_up_grants
       WHERE tenant_id = $1 AND token_digest = $2
       FOR UPDATE`,
      [input.tenantId, tokenDigest]
    );
    if (grantQ.rows.length === 0) {
      throw new AdminMfaError('STEP_UP_INVALID', 403, 'Invalid step-up grant token.');
    }
    const g = grantQ.rows[0] as Record<string, unknown>;
    const grantNowMs = Math.max(sessNowMs, parseDbNowMs(g) ?? sessNowMs);
    if (grantNowMs >= Date.parse(sessionState.expiresAt)) {
      throw new AdminMfaError(
        'STEP_UP_INVALID',
        403,
        'Active MFA-verified session required to consume step-up grant.'
      );
    }
    const issuedAtIso = toIsoString(g.issued_at) ?? '';
    const record: AdminStepUpGrantRecord = {
      tenantId: String(g.tenant_id).toLowerCase(),
      tokenDigest: String(g.token_digest).toLowerCase(),
      sessionDigest: String(g.session_digest).toLowerCase(),
      userId: String(g.user_id).toLowerCase(),
      epoch: mfaRec.epoch,
      intentDigest: String(g.intent_digest).toLowerCase(),
      issuedAt: issuedAtIso,
      expiresAt: toIsoString(g.expires_at) ?? '',
      consumedAt: toIsoString(g.consumed_at),
    };

    // Since migration 024 has no epoch column on admin_step_up_grants, bind grant freshness to verified_at.
    const verifiedMs = sessionState.verifiedAt ? Date.parse(sessionState.verifiedAt) : NaN;
    const issuedMs = Date.parse(issuedAtIso);
    if (Number.isFinite(verifiedMs) && Number.isFinite(issuedMs) && issuedMs < verifiedMs) {
      throw new AdminMfaError(
        'STEP_UP_EPOCH_MISMATCH',
        403,
        'Step-up grant predates current MFA verification.'
      );
    }

    const verdict = verifyStepUpGrantRecord(record, {
      tenantId: input.tenantId,
      userId: input.userId,
      sessionDigest: input.sessionDigest,
      epoch: mfaRec.epoch,
      intentDigest: input.intentDigest,
      rawToken: input.stepUpToken,
      nowMs: grantNowMs,
    });
    if (!verdict.ok) {
      throw new AdminMfaError(verdict.code, 403, 'Step-up grant verification failed.');
    }

    const consumedAt = new Date(grantNowMs).toISOString();
    const upd = await client.query(
      `UPDATE atithi_product_v1.admin_step_up_grants
       SET consumed_at = $3
       WHERE tenant_id = $1 AND token_digest = $2 AND consumed_at IS NULL`,
      [input.tenantId, tokenDigest, consumedAt]
    );
    if ((upd.rowCount ?? upd.rows.length) === 0) {
      throw new AdminMfaError('STEP_UP_ALREADY_CONSUMED', 403, 'Step-up grant already consumed.');
    }
    return { consumedAt };
  }

  async function persistFailureAttempt(
    client: { query: QueryablePool['query'] },
    rec: AdminMfaRecord,
    nowMs: number
  ): Promise<void> {
    recordFailedAttempt(rec, nowMs);
    await client.query(
      `UPDATE atithi_product_v1.admin_mfa
       SET failed_attempts = $3, locked_until = $4
       WHERE tenant_id = $1 AND user_id = $2`,
      [rec.tenantId, rec.userId, rec.failedAttempts, rec.lockedUntil]
    );
  }

  return {
    async getStatus(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      return runTx(tenantId, async (client) => {
        const mfaQ = await client.query(
          `SELECT * FROM atithi_product_v1.admin_mfa
           WHERE tenant_id = $1 AND user_id = $2
           LIMIT 1`,
          [tenantId, userId]
        );
        const rec = mfaQ.rows.length > 0 ? mapPgMfaRow(mfaQ.rows[0] as Record<string, unknown>) : null;
        const lockedUntil = rec?.lockedUntil ?? null;
        const lockedMs = lockedUntil ? Date.parse(lockedUntil) : NaN;
        const locked = Boolean(lockedUntil && (!Number.isFinite(lockedMs) || nowMs < lockedMs));
        const enrolled = Boolean(rec && rec.enabledAt);
        const epoch = rec?.epoch ?? 0;

        let remainingRecoveryCodes = 0;
        if (enrolled && rec) {
          const rcQ = await client.query(
            `SELECT COUNT(*)::int AS cnt
             FROM atithi_product_v1.admin_mfa_recovery_codes
             WHERE tenant_id = $1 AND user_id = $2 AND epoch = $3 AND used_at IS NULL`,
            [tenantId, userId, rec.epoch]
          );
          remainingRecoveryCodes = Number((rcQ.rows[0] as { cnt?: unknown } | undefined)?.cnt ?? 0);
        }

        let sessionState: AdminMfaSessionState | null = null;
        let sessionVerifiedAt: string | null = null;
        if (input.sessionDigest && rec) {
          const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
          const sessQ = await client.query(
            `SELECT * FROM atithi_product_v1.admin_mfa_sessions
             WHERE tenant_id = $1 AND session_digest = $2
             LIMIT 1`,
            [tenantId, sDigest]
          );
          if (sessQ.rows.length > 0) {
            const sess = mapPgSessionRow(sessQ.rows[0] as Record<string, unknown>);
            if (
              sess.userId === userId &&
              sess.epoch === rec.epoch &&
              Number.isFinite(Date.parse(sess.expiresAt)) &&
              nowMs < Date.parse(sess.expiresAt)
            ) {
              sessionState = sess.state;
              sessionVerifiedAt = sess.verifiedAt;
            }
          }
        }

        const pendingMem = pendingReenrollments.get(keyForUser(tenantId, userId));
        const memPendingValid = Boolean(
          pendingMem &&
            Number.isFinite(Date.parse(pendingMem.enrollmentExpiresAt)) &&
            nowMs < Date.parse(pendingMem.enrollmentExpiresAt)
        );
        const dbPendingValid = Boolean(
          rec &&
            !rec.enabledAt &&
            rec.enrollmentExpiresAt &&
            Number.isFinite(Date.parse(rec.enrollmentExpiresAt)) &&
            nowMs < Date.parse(rec.enrollmentExpiresAt)
        );

        return {
          enrolled,
          enabledAt: rec?.enabledAt ?? null,
          locked,
          lockedUntil: locked ? lockedUntil : null,
          failedAttempts: locked ? (rec?.failedAttempts ?? 0) : (lockedUntil ? 0 : (rec?.failedAttempts ?? 0)),
          epoch,
          remainingRecoveryCodes,
          sessionState,
          sessionVerifiedAt,
          pendingEnrollment: memPendingValid || dbPendingValid,
        };
      });
    },

    async beginEnrollment(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const userKey = keyForUser(tenantId, userId);

      return runTx(tenantId, async (client) => {
        const mfaQ = await client.query(
          `SELECT * FROM atithi_product_v1.admin_mfa
           WHERE tenant_id = $1 AND user_id = $2
           FOR UPDATE`,
          [tenantId, userId]
        );
        const existing = mfaQ.rows.length > 0 ? mapPgMfaRow(mfaQ.rows[0] as Record<string, unknown>) : null;
        if (existing) {
          assertNotLocked(existing, nowMs);
        }

        if (existing && existing.enabledAt !== null) {
          if (
            typeof input.sessionDigest !== 'string' ||
            !input.sessionDigest.trim() ||
            typeof input.stepUpToken !== 'string' ||
            !input.stepUpToken.trim()
          ) {
            throw new AdminMfaError(
              'MFA_STEP_UP_REQUIRED',
              403,
              'Re-enrolling active MFA requires a valid MFA_RESET step-up grant.'
            );
          }
          const resetIntentDigest = buildStepUpIntentDigest({
            tenantId,
            userId,
            action: 'MFA_RESET',
            method: 'POST',
            path: MFA_RESET_PATH,
            targetId: userId,
            body: {},
          });
          await consumeStepUpInTx(client, {
            tenantId,
            userId,
            sessionDigest: assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST'),
            intentDigest: resetIntentDigest,
            stepUpToken: input.stepUpToken,
            allowRecovery: true,
            nowMs,
          });
        }

        const nextEpoch = existing ? existing.epoch + 1 : 1;
        const rawSeed = generateTotpSeed();
        const encryptedSeed = encryptMfaSeed(rawSeed, {
          tenantId,
          userId,
          keyMaterial: options.keyMaterial,
        });
        const enrollmentToken = crypto.randomBytes(32).toString('base64url');
        const enrollmentDigest = hashOpaqueToken(enrollmentToken);
        const enrollmentExpiresAt = new Date(nowMs + ENROLLMENT_TTL_SEC * 1000).toISOString();

        if (existing && existing.enabledAt !== null) {
          // Keep active enabled_at & encrypted_seed intact until confirmEnrollment verifies the new code.
          pendingReenrollments.set(userKey, {
            tenantId,
            userId,
            encryptedSeed,
            keyVersion: options.keyMaterial.keyVersion,
            epoch: nextEpoch,
            enrollmentDigest,
            enrollmentExpiresAt,
          });
        } else {
          await client.query(
            `INSERT INTO atithi_product_v1.admin_mfa
               (tenant_id, user_id, encrypted_seed, key_version, enabled_at, last_step, failed_attempts, locked_until, epoch, enrollment_digest, enrollment_expires_at)
             VALUES ($1, $2, $3, $4, NULL, -1, 0, NULL, $5, $6, $7)
             ON CONFLICT (tenant_id, user_id) DO UPDATE
               SET encrypted_seed = EXCLUDED.encrypted_seed,
                   key_version = EXCLUDED.key_version,
                   epoch = EXCLUDED.epoch,
                   enrollment_digest = EXCLUDED.enrollment_digest,
                   enrollment_expires_at = EXCLUDED.enrollment_expires_at`,
            [
              tenantId,
              userId,
              encryptedSeed,
              options.keyMaterial.keyVersion,
              nextEpoch,
              enrollmentDigest,
              enrollmentExpiresAt,
            ]
          );
        }

        return {
          enrollmentToken,
          provisioningUri: buildTotpProvisioningUri({
            issuer: input.issuer,
            accountLabel: input.accountLabel,
            rawSeed,
          }),
          secretBase32: base32Encode(rawSeed),
          epoch: nextEpoch,
          expiresAt: enrollmentExpiresAt,
        };
      });
    },

    async confirmEnrollment(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const userKey = keyForUser(tenantId, userId);

      // Fail closed outside TX if invalid session expiry supplied
      if (input.sessionExpiresAt !== undefined) {
        assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
      }

      return runTx(tenantId, async (client) => {
        const mfaQ = await client.query(
          `SELECT * FROM atithi_product_v1.admin_mfa
           WHERE tenant_id = $1 AND user_id = $2
           FOR UPDATE`,
          [tenantId, userId]
        );
        const existing = mfaQ.rows.length > 0 ? mapPgMfaRow(mfaQ.rows[0] as Record<string, unknown>) : null;
        const pending =
          pendingReenrollments.get(userKey) ??
          (existing &&
          existing.enabledAt === null &&
          existing.enrollmentDigest &&
          existing.enrollmentExpiresAt
            ? {
                tenantId: existing.tenantId,
                userId: existing.userId,
                encryptedSeed: existing.encryptedSeed,
                keyVersion: existing.keyVersion,
                epoch: existing.epoch,
                enrollmentDigest: existing.enrollmentDigest,
                enrollmentExpiresAt: existing.enrollmentExpiresAt,
              }
            : null);

        if (!pending) {
          throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'No pending MFA enrollment found.');
        }
        const enrollExpiresMs = Date.parse(pending.enrollmentExpiresAt);
        if (!Number.isFinite(enrollExpiresMs) || nowMs >= enrollExpiresMs) {
          pendingReenrollments.delete(userKey);
          throw new AdminMfaError('MFA_ENROLLMENT_EXPIRED', 400, 'MFA enrollment challenge has expired.');
        }
        const tokenDigest = hashOpaqueToken(input.enrollmentToken);
        if (!timingSafeEqualHex(tokenDigest, pending.enrollmentDigest)) {
          throw new AdminMfaError('MFA_CODE_INVALID', 401, 'Invalid enrollment token.');
        }
        if (existing) {
          assertNotLocked(existing, nowMs);
        }

        const rawSeed = decryptMfaSeed(pending.encryptedSeed, {
          tenantId,
          userId,
          keyVersion: pending.keyVersion,
          keyMaterial: options.keyMaterial,
        });
        const check = verifyTotpCode({
          seed: rawSeed,
          code: input.code,
          nowMs,
          lastStep: -1,
        });
        if (!check.ok) {
          if (existing) {
            await persistFailureAttempt(client, existing, nowMs);
            if (existing.lockedUntil) {
              const lockedMs = Date.parse(existing.lockedUntil);
              if (!Number.isFinite(lockedMs) || nowMs < lockedMs) {
                throw new AdminMfaError(
                  'MFA_LOCKED',
                  423,
                  `Admin MFA is locked until ${existing.lockedUntil} after repeated failed attempts.`
                );
              }
            }
          }
          throw new AdminMfaError(
            check.reason === 'REPLAY' ? 'MFA_CODE_REPLAY' : 'MFA_CODE_INVALID',
            401,
            'Invalid or replayed verification code.'
          );
        }

        const enabledAt = new Date(nowMs).toISOString();
        await client.query(
          `INSERT INTO atithi_product_v1.admin_mfa
             (tenant_id, user_id, encrypted_seed, key_version, enabled_at, last_step, failed_attempts, locked_until, epoch, enrollment_digest, enrollment_expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, 0, NULL, $7, NULL, NULL)
           ON CONFLICT (tenant_id, user_id) DO UPDATE
             SET encrypted_seed = EXCLUDED.encrypted_seed,
                 key_version = EXCLUDED.key_version,
                 enabled_at = EXCLUDED.enabled_at,
                 last_step = EXCLUDED.last_step,
                 failed_attempts = 0,
                 locked_until = NULL,
                 epoch = EXCLUDED.epoch,
                 enrollment_digest = NULL,
                 enrollment_expires_at = NULL`,
          [
            tenantId,
            userId,
            pending.encryptedSeed,
            pending.keyVersion,
            enabledAt,
            check.matchedStep,
            pending.epoch,
          ]
        );
        pendingReenrollments.delete(userKey);

        const generated = generateRecoveryCodes({
          tenantId,
          userId,
          epoch: pending.epoch,
          digestKey: options.keyMaterial.digestKey,
        });
        for (const row of generated.records) {
          await client.query(
            `INSERT INTO atithi_product_v1.admin_mfa_recovery_codes
               (tenant_id, id, user_id, code_digest, epoch, used_at)
             VALUES ($1, $2, $3, $4, $5, NULL)`,
            [tenantId, row.id, userId, row.codeDigest, row.epoch]
          );
        }

        if (input.sessionDigest && input.sessionExpiresAt) {
          const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
          const validExpiresAt = assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
          if (await hasCookieSession(client, tenantId, sDigest)) {
            await client.query(
              `INSERT INTO atithi_product_v1.admin_mfa_sessions
                 (tenant_id, session_digest, user_id, epoch, state, verified_at, expires_at)
               VALUES ($1, $2, $3, $4, 'VERIFIED', $5, $6)
               ON CONFLICT (tenant_id, session_digest) DO UPDATE
                 SET user_id = EXCLUDED.user_id,
                     epoch = EXCLUDED.epoch,
                     state = 'VERIFIED',
                     verified_at = EXCLUDED.verified_at,
                     expires_at = EXCLUDED.expires_at`,
              [tenantId, sDigest, userId, pending.epoch, enabledAt, validExpiresAt]
            );
          }
        }

        return {
          enabledAt,
          epoch: pending.epoch,
          recoveryCodes: generated.plaintextCodes,
        };
      });
    },

    async verifyTotp(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      if (input.sessionExpiresAt !== undefined) {
        assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
      }

      return runTx(tenantId, async (client) => {
        const mfaQ = await client.query(
          `SELECT * FROM atithi_product_v1.admin_mfa
           WHERE tenant_id = $1 AND user_id = $2
           FOR UPDATE`,
          [tenantId, userId]
        );
        if (mfaQ.rows.length === 0) {
          throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
        }
        const rec = mapPgMfaRow(mfaQ.rows[0] as Record<string, unknown>);
        if (!rec.enabledAt) {
          throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
        }
        assertNotLocked(rec, nowMs);

        const rawSeed = decryptMfaSeed(rec.encryptedSeed, {
          tenantId,
          userId,
          keyVersion: rec.keyVersion,
          keyMaterial: options.keyMaterial,
        });
        const check = verifyTotpCode({
          seed: rawSeed,
          code: input.code,
          nowMs,
          lastStep: rec.lastStep,
        });
        if (!check.ok) {
          await persistFailureAttempt(client, rec, nowMs);
          if (rec.lockedUntil) {
            const lockedMs = Date.parse(rec.lockedUntil);
            if (!Number.isFinite(lockedMs) || nowMs < lockedMs) {
              throw new AdminMfaError(
                'MFA_LOCKED',
                423,
                `Admin MFA is locked until ${rec.lockedUntil} after repeated failed attempts.`
              );
            }
          }
          throw new AdminMfaError(
            check.reason === 'REPLAY' ? 'MFA_CODE_REPLAY' : 'MFA_CODE_INVALID',
            401,
            check.reason === 'REPLAY'
              ? 'Verification code was already used.'
              : 'Invalid verification code.'
          );
        }

        const verifiedAt = new Date(nowMs).toISOString();
        await client.query(
          `UPDATE atithi_product_v1.admin_mfa
           SET last_step = $3, failed_attempts = 0, locked_until = NULL
           WHERE tenant_id = $1 AND user_id = $2`,
          [tenantId, userId, check.matchedStep]
        );

        if (input.sessionDigest && input.sessionExpiresAt) {
          const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
          const validExpiresAt = assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
          if (await hasCookieSession(client, tenantId, sDigest)) {
            await client.query(
              `INSERT INTO atithi_product_v1.admin_mfa_sessions
                 (tenant_id, session_digest, user_id, epoch, state, verified_at, expires_at)
               VALUES ($1, $2, $3, $4, 'VERIFIED', $5, $6)
               ON CONFLICT (tenant_id, session_digest) DO UPDATE
                 SET user_id = EXCLUDED.user_id,
                     epoch = EXCLUDED.epoch,
                     state = 'VERIFIED',
                     verified_at = EXCLUDED.verified_at,
                     expires_at = EXCLUDED.expires_at`,
              [tenantId, sDigest, userId, rec.epoch, verifiedAt, validExpiresAt]
            );
          }
        }

        return {
          verifiedAt,
          matchedStep: check.matchedStep,
          epoch: rec.epoch,
        };
      });
    },

    async redeemRecoveryCode(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      if (input.sessionExpiresAt !== undefined) {
        assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
      }

      return runTx(tenantId, async (client) => {
        const mfaQ = await client.query(
          `SELECT * FROM atithi_product_v1.admin_mfa
           WHERE tenant_id = $1 AND user_id = $2
           FOR UPDATE`,
          [tenantId, userId]
        );
        if (mfaQ.rows.length === 0) {
          throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
        }
        const rec = mapPgMfaRow(mfaQ.rows[0] as Record<string, unknown>);
        if (!rec.enabledAt) {
          throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
        }
        assertNotLocked(rec, nowMs);

        const candidateDigest = hashRecoveryCode({
          tenantId,
          userId,
          epoch: rec.epoch,
          rawCode: input.rawCode,
          digestKey: options.keyMaterial.digestKey,
        });
        const verifiedAt = new Date(nowMs).toISOString();
        const upd = await client.query(
          `UPDATE atithi_product_v1.admin_mfa_recovery_codes
           SET used_at = $5
           WHERE tenant_id = $1 AND user_id = $2 AND epoch = $3 AND code_digest = $4 AND used_at IS NULL
           RETURNING id`,
          [tenantId, userId, rec.epoch, candidateDigest, verifiedAt]
        );
        if (upd.rows.length === 0) {
          await persistFailureAttempt(client, rec, nowMs);
          if (rec.lockedUntil) {
            const lockedMs = Date.parse(rec.lockedUntil);
            if (!Number.isFinite(lockedMs) || nowMs < lockedMs) {
              throw new AdminMfaError(
                'MFA_LOCKED',
                423,
                `Admin MFA is locked until ${rec.lockedUntil} after repeated failed attempts.`
              );
            }
          }
          throw new AdminMfaError('RECOVERY_CODE_INVALID', 401, 'Invalid or already used recovery code.');
        }

        await client.query(
          `UPDATE atithi_product_v1.admin_mfa
           SET failed_attempts = 0, locked_until = NULL
           WHERE tenant_id = $1 AND user_id = $2`,
          [tenantId, userId]
        );

        if (input.sessionDigest && input.sessionExpiresAt) {
          const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
          const validExpiresAt = assertValidFutureSessionExpiry(input.sessionExpiresAt, nowMs);
          if (await hasCookieSession(client, tenantId, sDigest)) {
            await client.query(
              `INSERT INTO atithi_product_v1.admin_mfa_sessions
                 (tenant_id, session_digest, user_id, epoch, state, verified_at, expires_at)
               VALUES ($1, $2, $3, $4, 'RECOVERY', $5, $6)
               ON CONFLICT (tenant_id, session_digest) DO UPDATE
                 SET user_id = EXCLUDED.user_id,
                     epoch = EXCLUDED.epoch,
                     state = 'RECOVERY',
                     verified_at = EXCLUDED.verified_at,
                     expires_at = EXCLUDED.expires_at`,
              [tenantId, sDigest, userId, rec.epoch, verifiedAt, validExpiresAt]
            );
          }
        }

        const remQ = await client.query(
          `SELECT COUNT(*)::int AS cnt
           FROM atithi_product_v1.admin_mfa_recovery_codes
           WHERE tenant_id = $1 AND user_id = $2 AND epoch = $3 AND used_at IS NULL`,
          [tenantId, userId, rec.epoch]
        );
        return {
          verifiedAt,
          remainingCodes: Number((remQ.rows[0] as { cnt?: unknown } | undefined)?.cnt ?? 0),
          epoch: rec.epoch,
        };
      });
    },

    async issueActionStepUp(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
      const intentDigest = assertSha256Hex(input.intentDigest, 'INTENT_DIGEST');

      return runTx(tenantId, async (client) => {
        const mfaQ = await client.query(
          `SELECT * FROM atithi_product_v1.admin_mfa
           WHERE tenant_id = $1 AND user_id = $2
           FOR UPDATE`,
          [tenantId, userId]
        );
        if (mfaQ.rows.length === 0) {
          throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
        }
        const mfaRec = mapPgMfaRow(mfaQ.rows[0] as Record<string, unknown>);
        if (!mfaRec.enabledAt) {
          throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'MFA is not enabled for this admin account.');
        }
        assertNotLocked(mfaRec, nowMs);

        const sessQ = await client.query(
          `SELECT * FROM atithi_product_v1.admin_mfa_sessions
           WHERE tenant_id = $1 AND session_digest = $2
           LIMIT 1`,
          [tenantId, sDigest]
        );
        const sessionState = sessQ.rows.length > 0 ? mapPgSessionRow(sessQ.rows[0] as Record<string, unknown>) : null;
        const sessionExpiresMs = sessionState ? Date.parse(sessionState.expiresAt) : NaN;
        if (
          !sessionState ||
          sessionState.userId !== userId ||
          sessionState.epoch !== mfaRec.epoch ||
          (sessionState.state !== 'VERIFIED' && sessionState.state !== 'RECOVERY') ||
          !Number.isFinite(sessionExpiresMs) ||
          nowMs >= sessionExpiresMs
        ) {
          throw new AdminMfaError(
            'STEP_UP_INVALID',
            403,
            'Active MFA-verified session required to issue step-up grant.'
          );
        }

        if (sessionState.state === 'RECOVERY') {
          const mfaResetIntent = buildStepUpIntentDigest({
            tenantId,
            userId,
            action: 'MFA_RESET',
            method: 'POST',
            path: MFA_RESET_PATH,
            targetId: userId,
            body: {},
          });
          if (!input.allowRecovery || !timingSafeEqualHex(intentDigest, mfaResetIntent)) {
            throw new AdminMfaError(
              'RECOVERY_RESTRICTED',
              403,
              'Recovery sessions are restricted to MFA re-enrollment only.'
            );
          }
        }

        const issued = issueStepUpGrant({
          tenantId,
          userId,
          sessionDigest: sDigest,
          epoch: mfaRec.epoch,
          intentDigest,
          nowMs,
        });
        await client.query(
          `INSERT INTO atithi_product_v1.admin_step_up_grants
             (tenant_id, token_digest, session_digest, user_id, intent_digest, issued_at, expires_at, consumed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NULL)`,
          [
            tenantId,
            issued.record.tokenDigest,
            sDigest,
            userId,
            intentDigest,
            issued.record.issuedAt,
            issued.record.expiresAt,
          ]
        );
        return {
          stepUpToken: issued.rawToken,
          expiresAt: issued.record.expiresAt,
        };
      });
    },

    async consumeActionStepUp(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
      const intentDigest = assertSha256Hex(input.intentDigest, 'INTENT_DIGEST');
      const stepUpInput = {
        tenantId,
        userId,
        sessionDigest: sDigest,
        intentDigest,
        stepUpToken: input.stepUpToken,
        allowRecovery: input.allowRecovery,
        nowMs,
      };
      if (input.txClient) {
        return consumeStepUpInTx(input.txClient, stepUpInput);
      }
      return runTx(tenantId, (client) => consumeStepUpInTx(client, stepUpInput));
    },

    async getMfaSessionState(tenantId, sessionDigest) {
      const t = normalizeId(tenantId, 'TENANT_ID');
      const s = assertSha256Hex(sessionDigest, 'SESSION_DIGEST');
      return runTx(t, async (client) => {
        const q = await client.query(
          `SELECT * FROM atithi_product_v1.admin_mfa_sessions
           WHERE tenant_id = $1 AND session_digest = $2
           LIMIT 1`,
          [t, s]
        );
        return q.rows.length > 0 ? mapPgSessionRow(q.rows[0] as Record<string, unknown>) : null;
      });
    },

    exportSnapshot() {
      throw new Error('ADMIN_MFA_SNAPSHOT_UNSUPPORTED_IN_POSTGRES');
    },
  };
}
