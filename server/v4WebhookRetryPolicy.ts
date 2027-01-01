/**
 * AtithiOps V4 — Deterministic Webhook Retry Policy & Timestamped HMAC-SHA256 Verifier
 *
 * Security & Reliability Invariants:
 *   1. Deterministic exponential backoff with SHA-256-seeded jitter strictly
 *      bounded within `[jitterMinMs, jitterMaxMs]` and capped at `maxDelayMs`
 *      (ZERO `Math.random()`).
 *   2. Dead-letter queue (DLQ) transition policy capping retries at `maxAttempts`
 *      and moving permanent 4xx rejections directly to `DEAD_LETTER`.
 *   3. Stripe-style timestamped HMAC-SHA256 header (`t=<unix_sec>,v1=<hex64>`)
 *      binding timestamp + raw payload bytes (`${t}.${rawBody}`).
 *   4. Strict replay-window verification (`<= 300s` default) + constant-time
 *      `crypto.timingSafeEqual` verification with zero secret/digest leakage.
 *   5. Fail-closed on missing, placeholder, or weak (< 32-byte) signing secrets.
 */

import crypto from 'node:crypto';

export const DEFAULT_BASE_DELAY_MS = 5_000;
export const DEFAULT_BACKOFF_MULTIPLIER = 2;
export const DEFAULT_MAX_DELAY_MS = 300_000;
export const DEFAULT_JITTER_RATIO = 0.25;
export const DEFAULT_MAX_ATTEMPTS = 6;
export const DEFAULT_REPLAY_WINDOW_SEC = 300;
export const DEFAULT_MAX_FUTURE_SKEW_SEC = 60;
export const DEFAULT_MIN_WEBHOOK_SECRET_BYTES = 32;
export const MAX_V1_SIGNATURES_PER_HEADER = 5;

const HEX64_RE = /^[0-9a-f]{64}$/i;
const DIGITS_ONLY_RE = /^[0-9]{1,15}$/;
const PLACEHOLDER_SECRET_RE =
  /^(changeme|placeholder|todo|your[_-].*|<.*>|example|sample|dummy|test[_-]?secret)$/i;

const PERMANENT_NON_RETRYABLE_STATUSES = new Set<number>([400, 401, 403, 404, 405, 410, 415, 422]);

export interface WebhookRetryPolicyConfig {
  readonly baseDelayMs?: number;
  readonly multiplier?: number;
  readonly maxDelayMs?: number;
  readonly jitterRatio?: number;
  readonly maxAttempts?: number;
  readonly deadLetterOnPermanent4xx?: boolean;
}

export interface NormalizedWebhookRetryPolicy {
  readonly baseDelayMs: number;
  readonly multiplier: number;
  readonly maxDelayMs: number;
  readonly jitterRatio: number;
  readonly maxAttempts: number;
  readonly deadLetterOnPermanent4xx: boolean;
}

export interface RetryBackoffCalculation {
  readonly attempt: number;
  readonly rawExponentialMs: number;
  readonly cappedBaseMs: number;
  readonly jitterMinMs: number;
  readonly jitterMaxMs: number;
  readonly jitterOffsetMs: number;
  readonly delayMs: number;
}

export type WebhookDeliveryTransition =
  | {
      readonly nextState: 'RETRY_SCHEDULED';
      readonly attempt: number;
      readonly nextAttempt: number;
      readonly remainingAttempts: number;
      readonly backoff: RetryBackoffCalculation;
      readonly nextRetryAtMs: number;
      readonly nextRetryAtIso: string;
    }
  | {
      readonly nextState: 'DEAD_LETTER';
      readonly attempt: number;
      readonly remainingAttempts: 0;
      readonly reason: 'MAX_ATTEMPTS_EXCEEDED' | 'PERMANENT_CLIENT_ERROR';
      readonly nextRetryAtMs: null;
      readonly nextRetryAtIso: null;
    };

export type WebhookSignatureErrorCode =
  | 'WEBHOOK_SECRET_MISSING'
  | 'WEBHOOK_SECRET_WEAK'
  | 'EMPTY_WEBHOOK_BODY'
  | 'INVALID_SIGNATURE_FORMAT'
  | 'SIGNATURE_EXPIRED'
  | 'SIGNATURE_FUTURE_TIMESTAMP'
  | 'SIGNATURE_MISMATCH';

export type WebhookSignatureVerifyResult =
  | {
      readonly ok: true;
      readonly status: 200;
      readonly timestampSec: number;
      readonly ageSec: number;
    }
  | {
      readonly ok: false;
      readonly status: 400 | 401 | 503;
      readonly code: WebhookSignatureErrorCode;
      readonly message: string;
    };

export class WebhookCryptoConfigError extends Error {
  readonly code: 'WEBHOOK_SECRET_MISSING' | 'WEBHOOK_SECRET_WEAK';

  constructor(code: 'WEBHOOK_SECRET_MISSING' | 'WEBHOOK_SECRET_WEAK', message: string) {
    super(message);
    this.name = 'WebhookCryptoConfigError';
    this.code = code;
  }
}

export function normalizeRetryPolicy(
  config: WebhookRetryPolicyConfig = {}
): NormalizedWebhookRetryPolicy {
  const baseDelayMs = config.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const multiplier = config.multiplier ?? DEFAULT_BACKOFF_MULTIPLIER;
  const maxDelayMs = config.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const jitterRatio = config.jitterRatio ?? DEFAULT_JITTER_RATIO;
  const maxAttempts = config.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const deadLetterOnPermanent4xx = config.deadLetterOnPermanent4xx ?? true;

  if (!Number.isSafeInteger(baseDelayMs) || baseDelayMs < 100) {
    throw new Error('INVALID_BASE_DELAY_MS');
  }
  if (!Number.isFinite(multiplier) || multiplier < 1 || multiplier > 10) {
    throw new Error('INVALID_BACKOFF_MULTIPLIER');
  }
  if (!Number.isSafeInteger(maxDelayMs) || maxDelayMs < baseDelayMs) {
    throw new Error('INVALID_MAX_DELAY_MS');
  }
  if (!Number.isFinite(jitterRatio) || jitterRatio < 0 || jitterRatio > 0.5) {
    throw new Error('INVALID_JITTER_RATIO');
  }
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 50) {
    throw new Error('INVALID_MAX_ATTEMPTS');
  }

  return {
    baseDelayMs,
    multiplier,
    maxDelayMs,
    jitterRatio,
    maxAttempts,
    deadLetterOnPermanent4xx,
  };
}

/**
 * Computes deterministic exponential backoff + SHA-256-seeded bounded jitter.
 * Strictly guarantees `jitterMinMs <= delayMs <= jitterMaxMs <= policy.maxDelayMs`.
 */
export function computeDeterministicBackoff(
  input: { readonly attempt: number; readonly seedKey: string },
  config: WebhookRetryPolicyConfig = {}
): RetryBackoffCalculation {
  if (!Number.isSafeInteger(input.attempt) || input.attempt < 1) {
    throw new Error('INVALID_RETRY_ATTEMPT');
  }
  const seedKey = typeof input.seedKey === 'string' ? input.seedKey.trim() : '';
  if (!seedKey) {
    throw new Error('RETRY_SEED_KEY_REQUIRED');
  }

  const policy = normalizeRetryPolicy(config);
  const rawExpFloat = policy.baseDelayMs * Math.pow(policy.multiplier, input.attempt - 1);
  const rawExponentialMs = Number.isFinite(rawExpFloat)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.round(rawExpFloat))
    : policy.maxDelayMs;
  const cappedBaseMs = Math.min(policy.maxDelayMs, rawExponentialMs);

  const jitterMinMs = Math.max(0, Math.floor(cappedBaseMs * (1 - policy.jitterRatio)));
  const jitterMaxMs = Math.min(
    policy.maxDelayMs,
    Math.ceil(cappedBaseMs * (1 + policy.jitterRatio))
  );

  const digest = crypto
    .createHash('sha256')
    .update(`${seedKey}:attempt:${input.attempt}`, 'utf8')
    .digest();
  const sampleUInt32 = digest.readUInt32BE(0);
  const span = Math.max(0, jitterMaxMs - jitterMinMs);
  const jitterOffsetMs =
    span === 0 ? 0 : Math.floor((sampleUInt32 / 0x1_0000_0000) * (span + 1));
  const delayMs = Math.min(jitterMaxMs, jitterMinMs + jitterOffsetMs);

  return {
    attempt: input.attempt,
    rawExponentialMs,
    cappedBaseMs,
    jitterMinMs,
    jitterMaxMs,
    jitterOffsetMs,
    delayMs,
  };
}

/**
 * Evaluates whether a failed webhook delivery schedules another bounded retry
 * or transitions terminally to `DEAD_LETTER`.
 */
export function evaluateWebhookDeliveryTransition(
  input: {
    readonly attempt: number;
    readonly seedKey: string;
    readonly httpStatus?: number;
    readonly nowMs?: number;
  },
  config: WebhookRetryPolicyConfig = {}
): WebhookDeliveryTransition {
  const policy = normalizeRetryPolicy(config);
  if (!Number.isSafeInteger(input.attempt) || input.attempt < 1) {
    throw new Error('INVALID_RETRY_ATTEMPT');
  }

  if (
    policy.deadLetterOnPermanent4xx &&
    input.httpStatus !== undefined &&
    PERMANENT_NON_RETRYABLE_STATUSES.has(input.httpStatus)
  ) {
    return {
      nextState: 'DEAD_LETTER',
      attempt: input.attempt,
      remainingAttempts: 0,
      reason: 'PERMANENT_CLIENT_ERROR',
      nextRetryAtMs: null,
      nextRetryAtIso: null,
    };
  }

  if (input.attempt >= policy.maxAttempts) {
    return {
      nextState: 'DEAD_LETTER',
      attempt: input.attempt,
      remainingAttempts: 0,
      reason: 'MAX_ATTEMPTS_EXCEEDED',
      nextRetryAtMs: null,
      nextRetryAtIso: null,
    };
  }

  const nowMs = input.nowMs ?? Date.now();
  const backoff = computeDeterministicBackoff(
    { attempt: input.attempt, seedKey: input.seedKey },
    policy
  );
  const nextRetryAtMs = nowMs + backoff.delayMs;

  return {
    nextState: 'RETRY_SCHEDULED',
    attempt: input.attempt,
    nextAttempt: input.attempt + 1,
    remainingAttempts: policy.maxAttempts - input.attempt,
    backoff,
    nextRetryAtMs,
    nextRetryAtIso: new Date(nextRetryAtMs).toISOString(),
  };
}

/**
 * Builds the complete deterministic retry + dead-letter schedule across attempts `1..maxAttempts`.
 */
export function buildWebhookRetrySchedule(
  seedKey: string,
  startNowMs: number,
  config: WebhookRetryPolicyConfig = {}
): readonly WebhookDeliveryTransition[] {
  const policy = normalizeRetryPolicy(config);
  const schedule: WebhookDeliveryTransition[] = [];
  let cursorMs = startNowMs;

  for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
    const step = evaluateWebhookDeliveryTransition(
      { attempt, seedKey, nowMs: cursorMs },
      policy
    );
    schedule.push(step);
    if (step.nextState === 'RETRY_SCHEDULED') {
      cursorMs = step.nextRetryAtMs;
    }
  }
  return schedule;
}

function validateWebhookSecretFailClosed(
  secret: string | undefined | null,
  minSecretBytes: number
):
  | { ok: true; secret: string }
  | { ok: false; code: 'WEBHOOK_SECRET_MISSING' | 'WEBHOOK_SECRET_WEAK'; message: string } {
  const trimmed = typeof secret === 'string' ? secret.trim() : '';
  if (!trimmed) {
    return {
      ok: false,
      code: 'WEBHOOK_SECRET_MISSING',
      message: 'Webhook signing secret is not configured.',
    };
  }
  if (
    PLACEHOLDER_SECRET_RE.test(trimmed) ||
    Buffer.byteLength(trimmed, 'utf8') < minSecretBytes ||
    /^(.)\1+$/.test(trimmed)
  ) {
    return {
      ok: false,
      code: 'WEBHOOK_SECRET_WEAK',
      message: `Webhook signing secret must be non-placeholder and at least ${minSecretBytes} bytes.`,
    };
  }
  return { ok: true, secret: trimmed };
}

function toRawBodyBuffer(rawBody: string | Buffer): Buffer {
  return Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody ?? '', 'utf8');
}

function computeTimestampedHmacDigest(
  secret: string,
  timestampSec: number,
  rawBody: Buffer
): Buffer {
  const signedPayload = Buffer.concat([
    Buffer.from(`${timestampSec}.`, 'utf8'),
    rawBody,
  ]);
  return crypto.createHmac('sha256', secret).update(signedPayload).digest();
}

/**
 * Produces a timestamped HMAC-SHA256 webhook signature header `t=<unix_sec>,v1=<hex64>`.
 * Fails closed without leaking the secret if missing, placeholder, or under 32 bytes.
 */
export function signTimestampedWebhookPayload(input: {
  readonly rawBody: string | Buffer;
  readonly secret: string | undefined | null;
  readonly timestampSec?: number;
  readonly minSecretBytes?: number;
}): {
  readonly signatureHeader: string;
  readonly timestampSec: number;
  readonly signatureHex: string;
} {
  const minBytes = Math.max(
    DEFAULT_MIN_WEBHOOK_SECRET_BYTES,
    input.minSecretBytes ?? DEFAULT_MIN_WEBHOOK_SECRET_BYTES
  );
  const secretCheck = validateWebhookSecretFailClosed(input.secret, minBytes);
  if (!secretCheck.ok) {
    throw new WebhookCryptoConfigError(secretCheck.code, secretCheck.message);
  }

  const rawBuf = toRawBodyBuffer(input.rawBody);
  if (rawBuf.length === 0) {
    throw new Error('EMPTY_WEBHOOK_BODY');
  }

  const timestampSec = input.timestampSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(timestampSec) || timestampSec <= 0) {
    throw new Error('INVALID_WEBHOOK_TIMESTAMP');
  }

  const signatureHex = computeTimestampedHmacDigest(
    secretCheck.secret,
    timestampSec,
    rawBuf
  ).toString('hex');

  return {
    signatureHeader: `t=${timestampSec},v1=${signatureHex}`,
    timestampSec,
    signatureHex,
  };
}

interface ParsedSignatureHeader {
  readonly timestampSec: number;
  readonly v1HexList: readonly string[];
}

function parseTimestampedSignatureHeader(
  headerValue: string | readonly string[] | undefined | null
): ParsedSignatureHeader | null {
  if (Array.isArray(headerValue) || typeof headerValue !== 'string') {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    return null;
  }

  let parsedTimestamp: number | null = null;
  const v1List: string[] = [];

  for (const part of trimmed.split(',')) {
    const cleanPart = part.trim();
    if (!cleanPart) continue;
    const eqIdx = cleanPart.indexOf('=');
    if (eqIdx <= 0) return null;

    const k = cleanPart.slice(0, eqIdx).trim();
    const v = cleanPart.slice(eqIdx + 1).trim();

    if (k === 't') {
      if (!DIGITS_ONLY_RE.test(v)) return null;
      const num = Number(v);
      if (!Number.isSafeInteger(num) || num <= 0) return null;
      if (parsedTimestamp !== null && parsedTimestamp !== num) return null;
      parsedTimestamp = num;
    } else if (k === 'v1') {
      if (!HEX64_RE.test(v)) return null;
      if (v1List.length >= MAX_V1_SIGNATURES_PER_HEADER) return null;
      v1List.push(v.toLowerCase());
    }
  }

  if (parsedTimestamp === null || v1List.length === 0) {
    return null;
  }

  return {
    timestampSec: parsedTimestamp,
    v1HexList: v1List,
  };
}

/**
 * Verifies a timestamped HMAC-SHA256 webhook signature (`t=...,v1=...`) in constant time
 * (`crypto.timingSafeEqual`) with strict replay-window enforcement (`<= 300s`).
 * Fails closed on missing/weak secrets and NEVER exposes secret values or expected digests.
 */
export function verifyTimestampedWebhookSignature(input: {
  readonly rawBody: string | Buffer;
  readonly signatureHeader: string | readonly string[] | undefined | null;
  readonly secret: string | undefined | null;
  readonly nowSec?: number;
  readonly maxReplayWindowSec?: number;
  readonly maxFutureSkewSec?: number;
  readonly minSecretBytes?: number;
}): WebhookSignatureVerifyResult {
  const minBytes = Math.max(
    DEFAULT_MIN_WEBHOOK_SECRET_BYTES,
    input.minSecretBytes ?? DEFAULT_MIN_WEBHOOK_SECRET_BYTES
  );
  const secretCheck = validateWebhookSecretFailClosed(input.secret, minBytes);
  if (!secretCheck.ok) {
    return {
      ok: false,
      status: 503,
      code: secretCheck.code,
      message: secretCheck.message,
    };
  }

  const rawBuf = toRawBodyBuffer(input.rawBody);
  if (rawBuf.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_WEBHOOK_BODY',
      message: 'Webhook request body must not be empty.',
    };
  }

  const parsed = parseTimestampedSignatureHeader(input.signatureHeader);
  if (!parsed) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_SIGNATURE_FORMAT',
      message: 'Webhook signature header must follow t=<unix_sec>,v1=<hex64>.',
    };
  }

  // Constant-time HMAC verification against all v1 entries before evaluating replay window
  const expectedDigest = computeTimestampedHmacDigest(
    secretCheck.secret,
    parsed.timestampSec,
    rawBuf
  );

  let matchedAny = false;
  for (const hexSig of parsed.v1HexList) {
    const candidateDigest = Buffer.from(hexSig, 'hex');
    if (candidateDigest.length === expectedDigest.length) {
      if (crypto.timingSafeEqual(expectedDigest, candidateDigest)) {
        matchedAny = true;
      }
    }
  }

  if (!matchedAny) {
    return {
      ok: false,
      status: 401,
      code: 'SIGNATURE_MISMATCH',
      message: 'Webhook HMAC-SHA256 signature verification failed.',
    };
  }

  const maxWindowSec = Math.min(
    DEFAULT_REPLAY_WINDOW_SEC,
    Math.max(1, input.maxReplayWindowSec ?? DEFAULT_REPLAY_WINDOW_SEC)
  );
  const maxFutureSkewSec = Math.min(
    maxWindowSec,
    Math.max(0, input.maxFutureSkewSec ?? DEFAULT_MAX_FUTURE_SKEW_SEC)
  );
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const ageSec = nowSec - parsed.timestampSec;

  if (parsed.timestampSec - nowSec > maxFutureSkewSec) {
    return {
      ok: false,
      status: 401,
      code: 'SIGNATURE_FUTURE_TIMESTAMP',
      message: 'Webhook signature timestamp exceeds allowed clock skew.',
    };
  }

  if (ageSec > maxWindowSec) {
    return {
      ok: false,
      status: 401,
      code: 'SIGNATURE_EXPIRED',
      message: `Webhook signature timestamp exceeded ${maxWindowSec}s replay window.`,
    };
  }

  return {
    ok: true,
    status: 200,
    timestampSec: parsed.timestampSec,
    ageSec,
  };
}
