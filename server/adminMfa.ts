/**
 * AtithiOps V14.88 — Wave V4-08A.3 (Commit 1 of 2):
 * Zero-dependency RFC-6238 TOTP MFA, AES-256-GCM seed encryption,
 * 128-bit single-use recovery codes, durable 5-strike lockout,
 * and action-bound 5-minute single-use step-up grants.
 *
 * Pure `node:crypto` only — zero new npm dependencies.
 */

import crypto from 'node:crypto';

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
  MFA_ENROLLMENT_EXPIRED: 400;
  MFA_LOCKED: 423;
  MFA_CODE_INVALID: 401;
  MFA_CODE_REPLAY: 401;
  RECOVERY_CODE_INVALID: 401;
  STEP_UP_INVALID: 403;
  STEP_UP_EXPIRED: 403;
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
 * - Production: strictly fails closed if `ADMIN_MFA_ENC_KEY` is unset.
 * - Non-production: derives a deterministic dev-only key from `PRODUCT_SESSION_SECRET` when unset.
 */
export function resolveAdminMfaKeyMaterial(options?: {
  encKey?: string;
  productSessionSecret?: string;
  nodeEnv?: string;
  keyVersion?: number;
}): AdminMfaKeyMaterial {
  const nodeEnv = options?.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const rawEncKey = options?.encKey ?? process.env.ADMIN_MFA_ENC_KEY;
  const rawSessionSecret = options?.productSessionSecret ?? process.env.PRODUCT_SESSION_SECRET;
  const keyVersion = options?.keyVersion ?? 1;

  if (!Number.isSafeInteger(keyVersion) || keyVersion < 1) {
    throw new AdminMfaError('ADMIN_MFA_KEY_INVALID', 500, 'keyVersion must be a positive integer.');
  }

  let masterKey: Buffer;
  if (typeof rawEncKey === 'string' && rawEncKey.trim().length > 0) {
    masterKey = decodeEncryptionKey(rawEncKey);
  } else if (nodeEnv === 'production') {
    throw new AdminMfaError(
      'ADMIN_MFA_KEY_REQUIRED',
      500,
      'ADMIN_MFA_ENC_KEY must be configured in production.'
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
      'ADMIN_MFA_ENC_KEY (or PRODUCT_SESSION_SECRET in non-production) is required.'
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

export function buildStepUpIntentDigest(input: {
  tenantId: string;
  userId: string;
  action: string;
  method: string;
  path: string;
  targetId?: string | null;
}): string {
  const canonical = JSON.stringify({
    v: 1,
    tenantId: normalizeId(input.tenantId, 'TENANT_ID'),
    userId: normalizeId(input.userId, 'USER_ID'),
    action: input.action.trim().toUpperCase(),
    method: input.method.trim().toUpperCase(),
    path: input.path.trim(),
    targetId: input.targetId ? input.targetId.trim().toLowerCase() : null,
  });
  return crypto
    .createHash('sha256')
    .update(`atithiops:step-up-intent:v1:${canonical}`, 'utf8')
    .digest('hex');
}

export function issueStepUpGrant(input: {
  tenantId: string;
  userId: string;
  sessionDigest: string;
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
  const rawToken = crypto.randomBytes(STEP_UP_TOKEN_BYTES).toString('base64url');
  const tokenDigest = hashOpaqueToken(rawToken);
  return {
    rawToken,
    record: {
      tenantId: normalizeId(input.tenantId, 'TENANT_ID'),
      tokenDigest,
      sessionDigest: assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST'),
      userId: normalizeId(input.userId, 'USER_ID'),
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

export interface AdminMfaService {
  beginEnrollment(input: {
    tenantId: string;
    userId: string;
    issuer: string;
    accountLabel: string;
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
    nowMs?: number;
  }): Promise<{
    consumedAt: string;
  }>;
  getMfaSessionState(tenantId: string, sessionDigest: string): Promise<AdminMfaSessionRecord | null>;
  exportSnapshot(): AdminMfaSnapshot;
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

function assertNotLocked(rec: AdminMfaRecord, nowMs: number): void {
  if (!rec.lockedUntil) return;
  const lockedUntilMs = Date.parse(rec.lockedUntil);
  if (Number.isFinite(lockedUntilMs) && nowMs < lockedUntilMs) {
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
 * Useful for unit/negative testing and Commit 2 wiring.
 */
export function createInMemoryAdminMfaService(options: {
  keyMaterial: AdminMfaKeyMaterial;
  initialSnapshot?: AdminMfaSnapshot;
}): AdminMfaService {
  const mfaByUser = new Map<string, AdminMfaRecord>();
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

  return {
    async beginEnrollment(input) {
      const nowMs = input.nowMs ?? Date.now();
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const existing = mfaByUser.get(keyForUser(tenantId, userId));
      if (existing) {
        assertNotLocked(existing, nowMs);
      }
      const nextEpoch = existing ? existing.epoch + 1 : 1;
      const rawSeed = generateTotpSeed();
      const encryptedSeed = encryptMfaSeed(rawSeed, {
        tenantId,
        userId,
        keyMaterial: options.keyMaterial,
      });
      const enrollmentToken = crypto.randomBytes(32).toString('base64url');
      const enrollmentExpiresAt = new Date(nowMs + ENROLLMENT_TTL_SEC * 1000).toISOString();

      mfaByUser.set(keyForUser(tenantId, userId), {
        tenantId,
        userId,
        encryptedSeed,
        keyVersion: options.keyMaterial.keyVersion,
        enabledAt: null,
        lastStep: -1,
        failedAttempts: 0,
        lockedUntil: null,
        epoch: nextEpoch,
        enrollmentDigest: hashOpaqueToken(enrollmentToken),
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
      const rec = mfaByUser.get(keyForUser(tenantId, userId));
      if (!rec || !rec.enrollmentDigest || !rec.enrollmentExpiresAt) {
        throw new AdminMfaError('MFA_NOT_ENROLLED', 403, 'No pending MFA enrollment found.');
      }
      if (nowMs >= Date.parse(rec.enrollmentExpiresAt)) {
        throw new AdminMfaError('MFA_ENROLLMENT_EXPIRED', 400, 'MFA enrollment challenge has expired.');
      }
      const tokenDigest = hashOpaqueToken(input.enrollmentToken);
      if (!timingSafeEqualHex(tokenDigest, rec.enrollmentDigest)) {
        throw new AdminMfaError('MFA_CODE_INVALID', 401, 'Invalid enrollment token.');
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
        recordFailedAttempt(rec, nowMs);
        throw new AdminMfaError(
          check.reason === 'REPLAY' ? 'MFA_CODE_REPLAY' : 'MFA_CODE_INVALID',
          401,
          'Invalid or replayed verification code.'
        );
      }

      const enabledAt = new Date(nowMs).toISOString();
      rec.enabledAt = enabledAt;
      rec.lastStep = check.matchedStep;
      rec.failedAttempts = 0;
      rec.lockedUntil = null;
      rec.enrollmentDigest = null;
      rec.enrollmentExpiresAt = null;

      const generated = generateRecoveryCodes({
        tenantId,
        userId,
        epoch: rec.epoch,
        digestKey: options.keyMaterial.digestKey,
      });
      recoveryByUserEpoch.set(`${tenantId}:${userId}:${rec.epoch}`, generated.records);

      if (input.sessionDigest && input.sessionExpiresAt) {
        const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
        sessionsByKey.set(keyForSession(tenantId, sDigest), {
          tenantId,
          sessionDigest: sDigest,
          userId,
          epoch: rec.epoch,
          state: 'VERIFIED',
          verifiedAt: enabledAt,
          expiresAt: input.sessionExpiresAt,
        });
      }

      return {
        enabledAt,
        epoch: rec.epoch,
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
        if (rec.lockedUntil && nowMs < Date.parse(rec.lockedUntil)) {
          throw new AdminMfaError(
            'MFA_LOCKED',
            423,
            `Admin MFA is locked until ${rec.lockedUntil} after repeated failed attempts.`
          );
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
        sessionsByKey.set(keyForSession(tenantId, sDigest), {
          tenantId,
          sessionDigest: sDigest,
          userId,
          epoch: rec.epoch,
          state: 'VERIFIED',
          verifiedAt,
          expiresAt: input.sessionExpiresAt,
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
        if (rec.lockedUntil && nowMs < Date.parse(rec.lockedUntil)) {
          throw new AdminMfaError(
            'MFA_LOCKED',
            423,
            `Admin MFA is locked until ${rec.lockedUntil} after repeated failed attempts.`
          );
        }
        throw new AdminMfaError('RECOVERY_CODE_INVALID', 401, 'Invalid or already used recovery code.');
      }

      const verifiedAt = new Date(nowMs).toISOString();
      matched.usedAt = verifiedAt;
      rec.failedAttempts = 0;
      rec.lockedUntil = null;

      if (input.sessionDigest && input.sessionExpiresAt) {
        const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
        sessionsByKey.set(keyForSession(tenantId, sDigest), {
          tenantId,
          sessionDigest: sDigest,
          userId,
          epoch: rec.epoch,
          state: 'RECOVERY',
          verifiedAt,
          expiresAt: input.sessionExpiresAt,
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
      if (
        !sessionState ||
        sessionState.userId !== userId ||
        sessionState.epoch !== mfaRec.epoch ||
        (sessionState.state !== 'VERIFIED' && sessionState.state !== 'RECOVERY') ||
        nowMs >= Date.parse(sessionState.expiresAt)
      ) {
        throw new AdminMfaError(
          'STEP_UP_INVALID',
          403,
          'Active MFA-verified session required to issue step-up grant.'
        );
      }

      const issued = issueStepUpGrant({
        tenantId,
        userId,
        sessionDigest: sDigest,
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
      const tenantId = normalizeId(input.tenantId, 'TENANT_ID');
      const userId = normalizeId(input.userId, 'USER_ID');
      const sDigest = assertSha256Hex(input.sessionDigest, 'SESSION_DIGEST');
      const intentDigest = assertSha256Hex(input.intentDigest, 'INTENT_DIGEST');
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
        intentDigest,
        rawToken: input.stepUpToken,
        nowMs,
      });
      if (!verdict.ok) {
        throw new AdminMfaError(verdict.code, 403, 'Step-up grant verification failed.');
      }

      const consumedAt = new Date(nowMs).toISOString();
      record.consumedAt = consumedAt;
      return { consumedAt };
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
