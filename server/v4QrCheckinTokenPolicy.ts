/**
 * AtithiOps V4 — Dynamic Rotating Shift QR Check-In Token Policy & Replay Guard
 *
 * Security & Anti-Proxy Guarantees:
 *   - HMAC-SHA256 rotating TOTP-style time window (`30s..120s` step, max `±1` step skew)
 *   - Single-use nonce replay prevention (records consumed nonce ONLY after full verification)
 *   - Cryptographic binding to `tenantId`, `venueId`, `shiftId`, `stepIndex`, and `nonce`
 *   - Constant-time HMAC comparison via `crypto.timingSafeEqual`
 *   - Forbids `|` delimiter & control characters in all hash-input identifiers
 *   - Strict UTC ISO-8601 date validation rejecting Feb 31, rollover dates, and `T24:00`
 *   - Strict boolean checks (`typeof x === 'boolean'`) and `Map`/`Set`/`Object.hasOwn` ONLY
 *   - Strict 4-role model (`ADMIN|BUYER|AGENCY|WORKER` only — rejects `SYSTEM`/`OPERATOR`)
 *   - Zero raw QR secret or token echoes in error responses or deterministic SHA-256 receipts
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export const ALLOWED_FOUR_ROLES: Readonly<Record<string, 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER'>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER'>, {
    ADMIN: 'ADMIN',
    BUYER: 'BUYER',
    AGENCY: 'AGENCY',
    WORKER: 'WORKER',
  })
);
export type AllowedFourRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export const MIN_STEP_SECONDS = 30;
export const MAX_STEP_SECONDS = 120;
export const MIN_QR_SECRET_LENGTH = 16;

export type QrCheckinErrorCode =
  | 'INVALID_POLICY_CONFIG'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_IDENTIFIER'
  | 'FORBIDDEN_ROLE'
  | 'CROSS_TENANT_MISMATCH'
  | 'CROSS_VENUE_MISMATCH'
  | 'CROSS_SHIFT_MISMATCH'
  | 'STEP_WINDOW_EXPIRED'
  | 'NONCE_REPLAYED'
  | 'INVALID_SIGNATURE';

export interface DynamicQrToken {
  readonly tenantId: string;
  readonly venueId: string;
  readonly shiftId: string;
  readonly stepIndex: number;
  readonly stepSec: number;
  readonly nonce: string;
  readonly signatureHex: string;
}

export interface IssueQrTokenInput {
  tenantId: string;
  venueId: string;
  shiftId: string;
  nonce: string;
  nowUtc: string;
  stepSec: number;
  signingSecret: string;
}

export interface IssueQrTokenResult {
  readonly token: DynamicQrToken;
  readonly windowStartUtc: string;
  readonly windowEndUtc: string;
}

export interface VerifyQrScanInput {
  token: DynamicQrToken;
  expectedTenantId: string;
  expectedVenueId: string;
  expectedShiftId: string;
  scannerId: string;
  scannerRole: string;
  nowUtc: string;
  stepSec: number;
  allowOneStepSkew: boolean;
  signingSecret: string;
  consumedNonces?: Set<string>;
}

export interface QrScanReceipt {
  readonly accepted: boolean;
  readonly reasonCode: QrCheckinErrorCode | 'VERIFIED';
  readonly message: string;
  readonly tenantId: string;
  readonly venueId: string;
  readonly shiftId: string;
  readonly stepIndex: number;
  readonly nonceDigestSha256: string;
  readonly verifiedAtUtc: string;
  readonly scanReceiptSha256: string;
}

const CONTROL_OR_PIPE_RE = /[\u0000-\u001F\u007F|]/;
const SAFE_IDENT_RE = /^[A-Za-z0-9._:-]{3,96}$/;
const SAFE_NONCE_RE = /^[A-Za-z0-9_-]{12,96}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const STRICT_UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/;

export class QrCheckinPolicyError extends Error {
  readonly code: QrCheckinErrorCode;

  constructor(code: QrCheckinErrorCode, safeMessage: string) {
    super(safeMessage);
    this.name = 'QrCheckinPolicyError';
    this.code = code;
  }
}

/**
 * Strict UTC ISO-8601 parser rejecting `T24:00`, timezone offsets, and Feb 31 calendar rollovers.
 */
export function parseStrictUtcIsoTimestampMs(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const match = STRICT_UTC_ISO_RE.exec(raw.trim());
  if (!match) return null;

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = Number.parseInt(match[6], 10);
  const ms = match[7] ? Number.parseInt(match[7], 10) : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(epochMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return null;
  }
  return epochMs;
}

function assertCleanHashIdentifier(value: string, label: string): string {
  if (typeof value !== 'string') {
    throw new QrCheckinPolicyError('INVALID_IDENTIFIER', `${label} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (CONTROL_OR_PIPE_RE.test(trimmed) || !SAFE_IDENT_RE.test(trimmed)) {
    throw new QrCheckinPolicyError(
      'INVALID_IDENTIFIER',
      `${label} failed identifier safety check (forbids pipe delimiters and control chars)`
    );
  }
  return trimmed;
}

function assertCleanNonce(value: string): string {
  if (typeof value !== 'string' || CONTROL_OR_PIPE_RE.test(value) || !SAFE_NONCE_RE.test(value)) {
    throw new QrCheckinPolicyError('INVALID_IDENTIFIER', 'QR nonce must be 12..96 safe alphanumeric/dash/underscore chars');
  }
  return value;
}

function validateStepSeconds(stepSec: number): void {
  if (!Number.isInteger(stepSec) || stepSec < MIN_STEP_SECONDS || stepSec > MAX_STEP_SECONDS) {
    throw new QrCheckinPolicyError(
      'INVALID_POLICY_CONFIG',
      `stepSec must be an integer within ${MIN_STEP_SECONDS}..${MAX_STEP_SECONDS} seconds`
    );
  }
}

function computeQrHmacHex(params: {
  tenantId: string;
  venueId: string;
  shiftId: string;
  stepIndex: number;
  stepSec: number;
  nonce: string;
  signingSecret: string;
}): string {
  const canonicalPayload = [
    'V4QR',
    params.tenantId,
    params.venueId,
    params.shiftId,
    String(params.stepIndex),
    String(params.stepSec),
    params.nonce,
  ].join('|');

  return crypto.createHmac('sha256', params.signingSecret).update(canonicalPayload, 'utf8').digest('hex');
}

function hashDigest(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function buildScanReceipt(params: {
  accepted: boolean;
  reasonCode: QrCheckinErrorCode | 'VERIFIED';
  message: string;
  tenantId: string;
  venueId: string;
  shiftId: string;
  stepIndex: number;
  nonce: string;
  verifiedAtUtc: string;
}): QrScanReceipt {
  const nonceDigestSha256 = params.nonce ? hashDigest(params.nonce) : hashDigest('INVALID_NONCE');
  const canonicalReceipt = [
    params.accepted ? 'ACCEPT' : 'REJECT',
    params.reasonCode,
    params.tenantId,
    params.venueId,
    params.shiftId,
    String(params.stepIndex),
    nonceDigestSha256,
    params.verifiedAtUtc,
  ].join('|');

  return Object.freeze({
    accepted: params.accepted,
    reasonCode: params.reasonCode,
    message: params.message,
    tenantId: params.tenantId,
    venueId: params.venueId,
    shiftId: params.shiftId,
    stepIndex: params.stepIndex,
    nonceDigestSha256,
    verifiedAtUtc: params.verifiedAtUtc,
    scanReceiptSha256: hashDigest(canonicalReceipt),
  });
}

/**
 * Issues a time-windowed, venue/shift/tenant-bound HMAC-SHA256 rotating QR token.
 */
export function issueDynamicQrToken(input: IssueQrTokenInput): IssueQrTokenResult {
  validateStepSeconds(input.stepSec);
  if (typeof input.signingSecret !== 'string' || input.signingSecret.length < MIN_QR_SECRET_LENGTH) {
    throw new QrCheckinPolicyError('INVALID_POLICY_CONFIG', 'QR signing secret missing or below minimum length');
  }

  const nowMs = parseStrictUtcIsoTimestampMs(input.nowUtc);
  if (nowMs === null) {
    throw new QrCheckinPolicyError('INVALID_TIMESTAMP', 'nowUtc must be a valid strict UTC ISO-8601 timestamp');
  }

  const tenantId = assertCleanHashIdentifier(input.tenantId, 'tenantId');
  const venueId = assertCleanHashIdentifier(input.venueId, 'venueId');
  const shiftId = assertCleanHashIdentifier(input.shiftId, 'shiftId');
  const nonce = assertCleanNonce(input.nonce);

  const stepIndex = Math.floor(nowMs / (input.stepSec * 1000));
  const signatureHex = computeQrHmacHex({
    tenantId,
    venueId,
    shiftId,
    stepIndex,
    stepSec: input.stepSec,
    nonce,
    signingSecret: input.signingSecret,
  });

  const windowStartMs = stepIndex * input.stepSec * 1000;
  const windowEndMs = (stepIndex + 1) * input.stepSec * 1000;

  return Object.freeze({
    token: Object.freeze({
      tenantId,
      venueId,
      shiftId,
      stepIndex,
      stepSec: input.stepSec,
      nonce,
      signatureHex,
    }),
    windowStartUtc: new Date(windowStartMs).toISOString(),
    windowEndUtc: new Date(windowEndMs).toISOString(),
  });
}

/**
 * Verifies a scanned dynamic QR token fail-closed without ever echoing secrets or raw token signatures.
 */
export function verifyDynamicQrScan(input: VerifyQrScanInput): QrScanReceipt {
  const safeFail = (
    reasonCode: QrCheckinErrorCode,
    message: string,
    ctx: { tenantId: string; venueId: string; shiftId: string; stepIndex: number; nonce: string; verifiedAtUtc: string }
  ): QrScanReceipt =>
    buildScanReceipt({
      accepted: false,
      reasonCode,
      message,
      ...ctx,
    });

  const verifiedAtUtc = typeof input.nowUtc === 'string' ? input.nowUtc.trim() : 'INVALID_UTC';
  const fallbackCtx = {
    tenantId: 'INVALID',
    venueId: 'INVALID',
    shiftId: 'INVALID',
    stepIndex: -1,
    nonce: '',
    verifiedAtUtc,
  };

  if (typeof input.allowOneStepSkew !== 'boolean') {
    return safeFail('INVALID_POLICY_CONFIG', 'allowOneStepSkew must be a strict boolean', fallbackCtx);
  }
  if (!Number.isInteger(input.stepSec) || input.stepSec < MIN_STEP_SECONDS || input.stepSec > MAX_STEP_SECONDS) {
    return safeFail('INVALID_POLICY_CONFIG', 'stepSec outside allowed 30s..120s window', fallbackCtx);
  }
  if (typeof input.signingSecret !== 'string' || input.signingSecret.length < MIN_QR_SECRET_LENGTH) {
    return safeFail('INVALID_POLICY_CONFIG', 'QR signing secret below minimum length', fallbackCtx);
  }

  const nowMs = parseStrictUtcIsoTimestampMs(input.nowUtc);
  if (nowMs === null) {
    return safeFail('INVALID_TIMESTAMP', 'Verification timestamp failed strict UTC ISO-8601 parsing', fallbackCtx);
  }

  const roleNorm = typeof input.scannerRole === 'string' ? input.scannerRole.trim() : '';
  if (!Object.hasOwn(ALLOWED_FOUR_ROLES, roleNorm)) {
    return safeFail(
      'FORBIDDEN_ROLE',
      'Scanner role forbidden; only ADMIN|BUYER|AGENCY|WORKER permitted',
      fallbackCtx
    );
  }

  let expectedTenantId: string;
  let expectedVenueId: string;
  let expectedShiftId: string;
  let tokenTenantId: string;
  let tokenVenueId: string;
  let tokenShiftId: string;
  let tokenNonce: string;

  try {
    assertCleanHashIdentifier(input.scannerId, 'scannerId');
    expectedTenantId = assertCleanHashIdentifier(input.expectedTenantId, 'expectedTenantId');
    expectedVenueId = assertCleanHashIdentifier(input.expectedVenueId, 'expectedVenueId');
    expectedShiftId = assertCleanHashIdentifier(input.expectedShiftId, 'expectedShiftId');

    if (!input.token) {
      return safeFail('INVALID_IDENTIFIER', 'Missing dynamic QR token payload', {
        ...fallbackCtx,
        tenantId: expectedTenantId,
        venueId: expectedVenueId,
        shiftId: expectedShiftId,
      });
    }
    tokenTenantId = assertCleanHashIdentifier(input.token.tenantId, 'token.tenantId');
    tokenVenueId = assertCleanHashIdentifier(input.token.venueId, 'token.venueId');
    tokenShiftId = assertCleanHashIdentifier(input.token.shiftId, 'token.shiftId');
    tokenNonce = assertCleanNonce(input.token.nonce);
  } catch (err) {
    return safeFail(
      'INVALID_IDENTIFIER',
      err instanceof Error ? err.message : 'Malformed QR check-in identifier',
      fallbackCtx
    );
  }

  const stepIndex = input.token.stepIndex;
  const ctx = {
    tenantId: expectedTenantId,
    venueId: expectedVenueId,
    shiftId: expectedShiftId,
    stepIndex: Number.isInteger(stepIndex) ? stepIndex : -1,
    nonce: tokenNonce,
    verifiedAtUtc,
  };

  if (
    !Number.isInteger(stepIndex) ||
    stepIndex < 0 ||
    input.token.stepSec !== input.stepSec ||
    typeof input.token.signatureHex !== 'string' ||
    !SHA256_HEX_RE.test(input.token.signatureHex)
  ) {
    return safeFail('INVALID_SIGNATURE', 'Malformed QR step metadata or signature format', ctx);
  }

  // Constant-time HMAC verification BEFORE exposing domain mismatch or replay decisions
  const expectedSigHex = computeQrHmacHex({
    tenantId: tokenTenantId,
    venueId: tokenVenueId,
    shiftId: tokenShiftId,
    stepIndex,
    stepSec: input.token.stepSec,
    nonce: tokenNonce,
    signingSecret: input.signingSecret,
  });

  const expectedBuf = Buffer.from(expectedSigHex, 'hex');
  const providedBuf = Buffer.from(input.token.signatureHex.toLowerCase(), 'hex');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return safeFail('INVALID_SIGNATURE', 'QR cryptographic HMAC verification failed', ctx);
  }

  if (tokenTenantId !== expectedTenantId) {
    return safeFail('CROSS_TENANT_MISMATCH', 'QR token belongs to a different tenant', ctx);
  }
  if (tokenVenueId !== expectedVenueId) {
    return safeFail('CROSS_VENUE_MISMATCH', 'QR token belongs to a different hospitality venue', ctx);
  }
  if (tokenShiftId !== expectedShiftId) {
    return safeFail('CROSS_SHIFT_MISMATCH', 'QR token belongs to a different shift allocation', ctx);
  }

  const currentStep = Math.floor(nowMs / (input.stepSec * 1000));
  const maxSkew = input.allowOneStepSkew ? 1 : 0;
  if (Math.abs(currentStep - stepIndex) > maxSkew) {
    return safeFail('STEP_WINDOW_EXPIRED', 'Dynamic QR rotation window expired', ctx);
  }

  // Single-use is a security control: without a replay store a valid token could be accepted indefinitely.
  if (!(input.consumedNonces instanceof Set)) {
    return safeFail('INVALID_POLICY_CONFIG', 'consumedNonces single-use store is required for QR verification', ctx);
  }

  const nonceCacheKey = `${tokenTenantId}|${tokenShiftId}|${stepIndex}|${tokenNonce}`;
  if (input.consumedNonces.has(nonceCacheKey)) {
    return safeFail('NONCE_REPLAYED', 'Single-use QR check-in nonce has already been consumed', ctx);
  }

  input.consumedNonces.add(nonceCacheKey);

  return buildScanReceipt({
    accepted: true,
    reasonCode: 'VERIFIED',
    message: 'Dynamic QR shift check-in verified',
    ...ctx,
  });
}
