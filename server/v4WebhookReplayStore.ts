import crypto from 'node:crypto';

export type WebhookRejectionCode =
  | 'INVALID_INPUT'
  | 'INVALID_TIMESTAMP'
  | 'TIMESTAMP_SKEW_EXCEEDED'
  | 'MALFORMED_SIGNATURE'
  | 'INVALID_SIGNATURE'
  | 'REPLAY_DETECTED';

export interface WebhookReplayStoreOptions {
  /** Maximum allowed timestamp skew in seconds (default: 300). Must be finite > 0. */
  maxSkewSeconds?: number;
  /** Maximum entries retained in memory before deterministic oldest-entry eviction (default: 10000). */
  maxEntries?: number;
  /** Replay retention TTL in milliseconds (default: maxSkewSeconds * 2 * 1000). Must be finite > 0. */
  ttlMs?: number;
  /** Optional clock provider in milliseconds for deterministic testing (default: Date.now). */
  nowMs?: () => number;
  /** Optional support for `sha256=<64-hex>` header formatting when true (default: false — strict 64-hex only). */
  allowSha256Prefix?: boolean;
}

export interface VerifyWebhookInput {
  tenantId: string;
  provider: string;
  deliveryId: string;
  timestamp: number | string;
  rawBody: string | Buffer;
  signatureHex: string;
  secret: string | Buffer;
}

export interface WebhookVerificationSuccess {
  ok: true;
  tenantId: string;
  provider: string;
  deliveryId: string;
  timestampSeconds: number;
  expiresAtMs: number;
}

export interface WebhookVerificationFailure {
  ok: false;
  code: WebhookRejectionCode;
  message: string;
}

export type WebhookVerificationResult =
  | WebhookVerificationSuccess
  | WebhookVerificationFailure;

export class WebhookReplayError extends Error {
  readonly code: WebhookRejectionCode;

  constructor(code: WebhookRejectionCode, message: string) {
    super(message);
    this.name = 'WebhookReplayError';
    this.code = code;
  }
}

const DEFAULT_MAX_SKEW_SECONDS = 300;
const DEFAULT_MAX_ENTRIES = 10_000;
const SHA256_DIGEST_BYTES = 32;
const STRICT_HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const STRICT_TIMESTAMP_DIGITS_RE = /^(?:0|[1-9]\d*)$/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

function validateNonEmptyIdentifier(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new WebhookReplayError('INVALID_INPUT', `${fieldName} must be a non-empty string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed !== value || CONTROL_CHARS_RE.test(trimmed)) {
    throw new WebhookReplayError(
      'INVALID_INPUT',
      `${fieldName} must be non-empty, untrimmed-free, and free of control characters.`
    );
  }
  if (trimmed.length > 256) {
    throw new WebhookReplayError('INVALID_INPUT', `${fieldName} exceeds maximum length (256).`);
  }
  return trimmed;
}

function parseTimestampSeconds(timestamp: unknown): number {
  if (typeof timestamp === 'number') {
    if (!Number.isFinite(timestamp) || !Number.isInteger(timestamp) || timestamp < 0) {
      throw new WebhookReplayError(
        'INVALID_TIMESTAMP',
        'Webhook timestamp number must be a finite non-negative integer in Unix seconds.'
      );
    }
    return timestamp;
  }

  if (typeof timestamp === 'string') {
    if (!STRICT_TIMESTAMP_DIGITS_RE.test(timestamp)) {
      throw new WebhookReplayError(
        'INVALID_TIMESTAMP',
        'Webhook timestamp string must be an unsigned integer in Unix seconds.'
      );
    }
    const parsed = Number(timestamp);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new WebhookReplayError(
        'INVALID_TIMESTAMP',
        'Webhook timestamp exceeds safe integer bounds.'
      );
    }
    return parsed;
  }

  throw new WebhookReplayError(
    'INVALID_TIMESTAMP',
    'Webhook timestamp is missing or has an unsupported type.'
  );
}

function extractStrictSignatureHex(
  signatureHex: unknown,
  allowSha256Prefix: boolean
): string {
  if (typeof signatureHex !== 'string' || signatureHex.length === 0) {
    throw new WebhookReplayError(
      'MALFORMED_SIGNATURE',
      'Webhook signature must be a non-empty 64-character hex string.'
    );
  }

  let candidate = signatureHex;
  if (allowSha256Prefix && candidate.startsWith('sha256=')) {
    candidate = candidate.slice('sha256='.length);
  }

  if (!STRICT_HEX_64_RE.test(candidate)) {
    throw new WebhookReplayError(
      'MALFORMED_SIGNATURE',
      'Webhook signature must be an exact 64-character hexadecimal SHA-256 digest.'
    );
  }

  return candidate;
}

function buildTenantCompositeKey(
  tenantId: string,
  provider: string,
  deliveryId: string
): string {
  // Injective JSON tuple encoding guarantees zero delimiter-collision across arbitrary IDs.
  return JSON.stringify([tenantId, provider, deliveryId]);
}

export class TenantWebhookReplayStore {
  private readonly maxSkewSeconds: number;
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly nowMs: () => number;
  private readonly allowSha256Prefix: boolean;
  private readonly seenDeliveries = new Map<string, number>();

  constructor(options: WebhookReplayStoreOptions = {}) {
    const maxSkewSeconds = options.maxSkewSeconds ?? DEFAULT_MAX_SKEW_SECONDS;
    if (!Number.isFinite(maxSkewSeconds) || maxSkewSeconds <= 0) {
      throw new RangeError('maxSkewSeconds must be a positive finite number.');
    }

    const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw new RangeError('maxEntries must be a positive integer.');
    }

    const ttlMs = options.ttlMs ?? maxSkewSeconds * 2 * 1000;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RangeError('ttlMs must be a positive finite number.');
    }

    this.maxSkewSeconds = maxSkewSeconds;
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.allowSha256Prefix = options.allowSha256Prefix ?? false;
  }

  get size(): number {
    this.pruneExpired();
    return this.seenDeliveries.size;
  }

  clear(): void {
    this.seenDeliveries.clear();
  }

  /**
   * Deterministically purges all entries whose TTL has expired at `currentNowMs`.
   */
  pruneExpired(currentNowMs: number = this.nowMs()): number {
    let removed = 0;
    for (const [key, expiresAtMs] of this.seenDeliveries.entries()) {
      if (expiresAtMs <= currentNowMs) {
        this.seenDeliveries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  has(tenantId: string, provider: string, deliveryId: string): boolean {
    const currentNowMs = this.nowMs();
    this.pruneExpired(currentNowMs);
    const key = buildTenantCompositeKey(tenantId, provider, deliveryId);
    const expiresAtMs = this.seenDeliveries.get(key);
    return expiresAtMs !== undefined && expiresAtMs > currentNowMs;
  }

  /**
   * Verifies timestamp skew, constant-time HMAC-SHA256 signature over `${timestamp}.${rawBody}`,
   * and tenant-scoped replay uniqueness fail-closed.
   */
  verifyAndConsume(input: VerifyWebhookInput): WebhookVerificationResult {
    try {
      const success = this.assertValidAndConsume(input);
      return success;
    } catch (err) {
      if (err instanceof WebhookReplayError) {
        return {
          ok: false,
          code: err.code,
          message: err.message,
        };
      }
      throw err;
    }
  }

  /**
   * Same as `verifyAndConsume`, but throws `WebhookReplayError` fail-closed on any violation.
   */
  assertValidAndConsume(input: VerifyWebhookInput): WebhookVerificationSuccess {
    if (!input || typeof input !== 'object') {
      throw new WebhookReplayError('INVALID_INPUT', 'Webhook verification input is required.');
    }

    const tenantId = validateNonEmptyIdentifier(input.tenantId, 'tenantId');
    const provider = validateNonEmptyIdentifier(input.provider, 'provider');
    const deliveryId = validateNonEmptyIdentifier(input.deliveryId, 'deliveryId');

    const secretIsEmpty =
      typeof input.secret === 'string'
        ? input.secret.length === 0
        : Buffer.isBuffer(input.secret)
          ? input.secret.length === 0
          : true;
    if (secretIsEmpty) {
      throw new WebhookReplayError('INVALID_INPUT', 'Webhook signing secret must be non-empty.');
    }

    if (typeof input.rawBody !== 'string' && !Buffer.isBuffer(input.rawBody)) {
      throw new WebhookReplayError('INVALID_INPUT', 'Webhook rawBody must be a string or Buffer.');
    }

    const currentNowMs = this.nowMs();
    if (!Number.isFinite(currentNowMs) || currentNowMs < 0) {
      throw new WebhookReplayError('INVALID_TIMESTAMP', 'Clock returned an invalid timestamp.');
    }

    const timestampSeconds = parseTimestampSeconds(input.timestamp);
    const nowSeconds = Math.floor(currentNowMs / 1000);
    const deltaSeconds = Math.abs(nowSeconds - timestampSeconds);

    if (deltaSeconds > this.maxSkewSeconds) {
      throw new WebhookReplayError(
        'TIMESTAMP_SKEW_EXCEEDED',
        `Webhook timestamp skew (${deltaSeconds}s) exceeds allowed window (±${this.maxSkewSeconds}s).`
      );
    }

    const normalizedHex = extractStrictSignatureHex(
      input.signatureHex,
      this.allowSha256Prefix
    );

    const canonicalPayload = Buffer.isBuffer(input.rawBody)
      ? Buffer.concat([Buffer.from(`${timestampSeconds}.`, 'utf8'), input.rawBody])
      : Buffer.from(`${timestampSeconds}.${input.rawBody}`, 'utf8');

    const expectedDigest = crypto
      .createHmac('sha256', input.secret)
      .update(canonicalPayload)
      .digest();

    const providedDigest = Buffer.from(normalizedHex, 'hex');
    if (
      expectedDigest.length !== SHA256_DIGEST_BYTES ||
      providedDigest.length !== expectedDigest.length ||
      !crypto.timingSafeEqual(providedDigest, expectedDigest)
    ) {
      throw new WebhookReplayError(
        'INVALID_SIGNATURE',
        'Webhook HMAC-SHA256 signature verification failed.'
      );
    }

    // Only touch replay store AFTER timestamp & cryptographic signature succeed so
    // unauthenticated requests cannot probe or poison legitimate delivery IDs.
    this.pruneExpired(currentNowMs);

    const compositeKey = buildTenantCompositeKey(tenantId, provider, deliveryId);
    const existingExpiry = this.seenDeliveries.get(compositeKey);
    if (existingExpiry !== undefined && existingExpiry > currentNowMs) {
      throw new WebhookReplayError(
        'REPLAY_DETECTED',
        `Duplicate webhook delivery detected for tenant "${tenantId}" (${provider}).`
      );
    }

    while (this.seenDeliveries.size >= this.maxEntries) {
      const oldestKey = this.seenDeliveries.keys().next().value;
      if (oldestKey === undefined) break;
      this.seenDeliveries.delete(oldestKey);
    }

    const expiresAtMs = currentNowMs + this.ttlMs;
    this.seenDeliveries.set(compositeKey, expiresAtMs);

    return {
      ok: true,
      tenantId,
      provider,
      deliveryId,
      timestampSeconds,
      expiresAtMs,
    };
  }
}

export function signWebhookCanonicalPayload(
  timestampSeconds: number | string,
  rawBody: string | Buffer,
  secret: string | Buffer
): string {
  const ts = parseTimestampSeconds(timestampSeconds);
  const canonicalPayload = Buffer.isBuffer(rawBody)
    ? Buffer.concat([Buffer.from(`${ts}.`, 'utf8'), rawBody])
    : Buffer.from(`${ts}.${rawBody}`, 'utf8');

  return crypto.createHmac('sha256', secret).update(canonicalPayload).digest('hex');
}
