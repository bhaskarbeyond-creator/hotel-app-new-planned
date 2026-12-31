/**
 * Constant-Time Raw-Byte Webhook HMAC-SHA256 & Anti-Replay Timestamp Guard.
 *
 * Security invariants:
 *   - Strictly signs/verifies raw `Buffer` / `Uint8Array` bytes (NEVER re-serialized JSON).
 *   - Constant-time comparison via `crypto.timingSafeEqual` over decoded 32-byte digests.
 *   - Fails closed with `503 WEBHOOK_SECRET_NOT_CONFIGURED` when webhook secret is missing,
 *     blank, or a placeholder value.
 *   - Fails closed with `401` on missing, malformed, length-mismatched, or forged signatures.
 *   - Anti-replay window rejects stale or future-skewed timestamps beyond `maxSkewSec` (default 300s).
 *   - Strictly scoped to the 4 authenticated application roles (ADMIN, BUYER, AGENCY, WORKER).
 */
import crypto from 'node:crypto';

export const DEFAULT_WEBHOOK_MAX_SKEW_SEC = 300;
const HEX64_REGEX = /^[0-9a-f]{64}$/i;
const SIGNATURE_HEADER_REGEX = /^(?:sha256=)?([0-9a-f]{64})$/i;

const PLACEHOLDER_SECRET_VALUES = new Set([
  'changeme',
  'change-me',
  'change_me',
  'replace_me',
  'replace-me',
  'placeholder',
  'your_secret_here',
  'your-secret-here',
  'dummy',
  'mock',
  'fake',
  'todo',
  'tbd',
  'none',
  'null',
  'undefined',
  'unset',
  'xxx',
  'xxxx',
]);

export class WebhookCryptoGuardError extends Error {
  readonly status: 401 | 503;
  readonly code: string;

  constructor(status: 401 | 503, code: string, message: string) {
    super(message);
    this.name = 'WebhookCryptoGuardError';
    this.status = status;
    this.code = code;
  }
}

export function isNonPlaceholderWebhookSecret(raw: string | null | undefined): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/^<[^>]+>$/.test(trimmed) || /^\$\{[^}]+\}$/.test(trimmed) || /^\{\{[^}]+\}\}$/.test(trimmed)) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  if (PLACEHOLDER_SECRET_VALUES.has(lower)) {
    return false;
  }
  if (
    lower.startsWith('your_') ||
    lower.startsWith('your-') ||
    lower.startsWith('placeholder') ||
    lower.startsWith('changeme') ||
    lower.startsWith('dummy_') ||
    lower.startsWith('mock_')
  ) {
    return false;
  }
  return true;
}

export interface VerifyRawWebhookSignatureInput {
  readonly rawBody: Buffer | Uint8Array;
  readonly signatureHeader: string | string[] | undefined | null;
  readonly secret: string | undefined | null;
}

export type VerifyRawWebhookSignatureResult =
  | {
      readonly ok: true;
      readonly status: 200;
      readonly code: 'SIGNATURE_VALID';
    }
  | {
      readonly ok: false;
      readonly status: 503;
      readonly code: 'WEBHOOK_SECRET_NOT_CONFIGURED';
      readonly error: 'WEBHOOK_SECRET_NOT_CONFIGURED';
    }
  | {
      readonly ok: false;
      readonly status: 401;
      readonly code: 'INVALID_WEBHOOK_SIGNATURE';
      readonly error: 'INVALID_WEBHOOK_SIGNATURE';
    };

/**
 * Computes raw-byte HMAC-SHA256 hex digest over exact `Buffer` / `Uint8Array` bytes.
 */
export function computeRawWebhookHmacHex(rawBody: Buffer | Uint8Array, secret: string): string {
  if (!(rawBody instanceof Uint8Array)) {
    throw new WebhookCryptoGuardError(
      401,
      'INVALID_WEBHOOK_SIGNATURE',
      'Raw byte buffer required for webhook HMAC calculation.'
    );
  }
  if (!isNonPlaceholderWebhookSecret(secret)) {
    throw new WebhookCryptoGuardError(
      503,
      'WEBHOOK_SECRET_NOT_CONFIGURED',
      'Webhook signing secret is not configured.'
    );
  }
  const rawBuf = Buffer.isBuffer(rawBody)
    ? rawBody
    : Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
  return crypto.createHmac('sha256', secret.trim()).update(rawBuf).digest('hex');
}

/**
 * Verifies raw webhook bytes against `signatureHeader` using constant-time `crypto.timingSafeEqual`.
 * Fails closed (`503`) if `secret` is blank/placeholder, and (`401`) on invalid/forged/length-mismatched signatures.
 */
export function verifyRawWebhookSignature(
  input: VerifyRawWebhookSignatureInput
): VerifyRawWebhookSignatureResult {
  if (!isNonPlaceholderWebhookSecret(input?.secret)) {
    return {
      ok: false,
      status: 503,
      code: 'WEBHOOK_SECRET_NOT_CONFIGURED',
      error: 'WEBHOOK_SECRET_NOT_CONFIGURED',
    };
  }

  if (!input?.rawBody || !(input.rawBody instanceof Uint8Array)) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_WEBHOOK_SIGNATURE',
      error: 'INVALID_WEBHOOK_SIGNATURE',
    };
  }

  if (typeof input.signatureHeader !== 'string') {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_WEBHOOK_SIGNATURE',
      error: 'INVALID_WEBHOOK_SIGNATURE',
    };
  }

  const trimmedSig = input.signatureHeader.trim();
  const sigMatch = SIGNATURE_HEADER_REGEX.exec(trimmedSig);
  if (!sigMatch || !HEX64_REGEX.test(sigMatch[1])) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_WEBHOOK_SIGNATURE',
      error: 'INVALID_WEBHOOK_SIGNATURE',
    };
  }

  const rawBuf = Buffer.isBuffer(input.rawBody)
    ? input.rawBody
    : Buffer.from(input.rawBody.buffer, input.rawBody.byteOffset, input.rawBody.byteLength);
  const expectedHex = crypto
    .createHmac('sha256', input.secret.trim())
    .update(rawBuf)
    .digest('hex');

  const expectedDigest = Buffer.from(expectedHex, 'hex');
  const providedDigest = Buffer.from(sigMatch[1].toLowerCase(), 'hex');

  if (expectedDigest.length !== 32 || providedDigest.length !== 32) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_WEBHOOK_SIGNATURE',
      error: 'INVALID_WEBHOOK_SIGNATURE',
    };
  }

  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_WEBHOOK_SIGNATURE',
      error: 'INVALID_WEBHOOK_SIGNATURE',
    };
  }

  return {
    ok: true,
    status: 200,
    code: 'SIGNATURE_VALID',
  };
}

export interface AssertWebhookTimestampFreshInput {
  readonly timestampSec: number | string;
  readonly nowMs?: number;
  readonly maxSkewSec?: number;
}

/**
 * Enforces an anti-replay timestamp tolerance window (default `+-300s`).
 * Rejects missing, malformed, stale, or far-future timestamps with `401 WEBHOOK_TIMESTAMP_OUT_OF_WINDOW`.
 */
export function assertWebhookTimestampFresh(
  input: AssertWebhookTimestampFreshInput
): number {
  const nowMs = input?.nowMs ?? Date.now();
  const maxSkewSec = input?.maxSkewSec ?? DEFAULT_WEBHOOK_MAX_SKEW_SEC;

  if (!Number.isFinite(nowMs) || !Number.isFinite(maxSkewSec) || maxSkewSec <= 0) {
    throw new WebhookCryptoGuardError(
      401,
      'WEBHOOK_TIMESTAMP_OUT_OF_WINDOW',
      'Invalid timestamp evaluation clock or window.'
    );
  }

  let tsSec: number;
  if (typeof input?.timestampSec === 'number') {
    tsSec = input.timestampSec;
  } else if (typeof input?.timestampSec === 'string') {
    const trimmed = input.timestampSec.trim();
    if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
      throw new WebhookCryptoGuardError(
        401,
        'WEBHOOK_TIMESTAMP_OUT_OF_WINDOW',
        'Webhook timestamp header must be a positive numeric epoch seconds value.'
      );
    }
    tsSec = Number(trimmed);
  } else {
    throw new WebhookCryptoGuardError(
      401,
      'WEBHOOK_TIMESTAMP_OUT_OF_WINDOW',
      'Webhook timestamp is required.'
    );
  }

  if (!Number.isFinite(tsSec) || tsSec <= 0) {
    throw new WebhookCryptoGuardError(
      401,
      'WEBHOOK_TIMESTAMP_OUT_OF_WINDOW',
      'Webhook timestamp must be a finite positive epoch seconds value.'
    );
  }

  const nowSec = nowMs / 1000;
  const deltaSec = Math.abs(nowSec - tsSec);
  if (deltaSec > maxSkewSec) {
    throw new WebhookCryptoGuardError(
      401,
      'WEBHOOK_TIMESTAMP_OUT_OF_WINDOW',
      'Webhook timestamp fell outside allowed anti-replay window.'
    );
  }

  return tsSec;
}
