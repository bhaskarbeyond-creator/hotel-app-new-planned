/**
 * Zero-Dependency Tenant + Actor + Route Sliding-Window Rate Limiter
 *
 * Security & Reliability Features:
 * - Strict composite isolation key: tenantId + actorId + bucket + normalized route.
 * - True per-timestamp sliding window (prevents fixed-window 2x boundary bursts).
 * - Bounded memory O(1) LRU eviction via JS Map insertion order (DoS-safe `maxKeys`).
 * - Deterministic injectable clock (`nowMs`) for repeatable tests and replay safety.
 * - Separate stricter quotas for `AUTH`, `MFA`, `OTP`, and `EXPORT` routes vs `WRITE` / `READ`.
 * - Standard `Retry-After` (seconds >= 1), `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.
 */

export type RateLimitBucketName =
  | 'AUTH'
  | 'MFA'
  | 'OTP'
  | 'EXPORT'
  | 'WRITE'
  | 'READ';

export interface BucketQuotaConfig {
  readonly maxRequests: number;
  readonly windowMs: number;
}

export type BucketPolicyMap = Readonly<Record<RateLimitBucketName, BucketQuotaConfig>>;

export const DEFAULT_RATE_LIMIT_POLICIES: BucketPolicyMap = {
  AUTH: { maxRequests: 10, windowMs: 60_000 },
  MFA: { maxRequests: 5, windowMs: 300_000 },
  OTP: { maxRequests: 5, windowMs: 600_000 },
  EXPORT: { maxRequests: 10, windowMs: 60_000 },
  WRITE: { maxRequests: 60, windowMs: 60_000 },
  READ: { maxRequests: 180, windowMs: 60_000 },
};

export type RateLimitErrorCode =
  | 'INVALID_RATE_LIMIT_CONFIG'
  | 'INVALID_RATE_LIMIT_INPUT';

export class RateLimitError extends Error {
  public readonly code: RateLimitErrorCode;

  public constructor(code: RateLimitErrorCode, message: string) {
    super(message);
    this.name = 'RateLimitError';
    this.code = code;
  }
}

export interface SlidingWindowLimiterOptions {
  readonly maxKeys?: number;
  readonly nowMs?: () => number;
  readonly policies?: Partial<Record<RateLimitBucketName, BucketQuotaConfig>>;
}

export interface RateLimitCheckInput {
  readonly tenantId: string;
  readonly actorId: string;
  readonly route: string;
  readonly method?: string;
  readonly bucket?: RateLimitBucketName;
  readonly nowMs?: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly statusCode: 200 | 429;
  readonly bucket: RateLimitBucketName;
  readonly compositeKey: string;
  readonly limit: number;
  readonly remaining: number;
  readonly retryAfterSec: number;
  readonly resetAfterSec: number;
  readonly headers: Readonly<Record<string, string>>;
}

export interface LimiterMetrics {
  readonly activeKeys: number;
  readonly maxKeys: number;
  readonly totalChecks: number;
  readonly totalAllowed: number;
  readonly totalDenied: number;
  readonly totalEvictedKeys: number;
}

interface BucketEntry {
  timestamps: number[];
  lastAccessMs: number;
  windowMs: number;
}

const DEFAULT_MAX_KEYS = 5_000;
const MAX_KEY_SEGMENT_LEN = 128;

function validatePositiveSafeInt(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new RateLimitError(
      'INVALID_RATE_LIMIT_CONFIG',
      `${label} must be a positive safe integer >= 1`
    );
  }
  return value;
}

function normalizeSegment(raw: string, label: string): string {
  if (typeof raw !== 'string') {
    throw new RateLimitError(
      'INVALID_RATE_LIMIT_INPUT',
      `${label} must be a non-empty string`
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new RateLimitError(
      'INVALID_RATE_LIMIT_INPUT',
      `${label} must not be blank`
    );
  }
  const bounded =
    trimmed.length > MAX_KEY_SEGMENT_LEN
      ? trimmed.slice(0, MAX_KEY_SEGMENT_LEN)
      : trimmed;
  return encodeURIComponent(bounded.toLowerCase());
}

/**
 * Normalizes route path by stripping query strings and canonicalizing UUID / numeric IDs
 * so parameterized requests share one route quota instead of fragmenting keys.
 */
export function normalizeRouteForRateLimit(rawRoute: string): string {
  const qIdx = rawRoute.indexOf('?');
  const pathOnly = (qIdx >= 0 ? rawRoute.slice(0, qIdx) : rawRoute).trim();
  if (pathOnly.length === 0) {
    throw new RateLimitError(
      'INVALID_RATE_LIMIT_INPUT',
      'route must not be blank'
    );
  }
  const canonical = pathOnly
    .replace(
      /\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?=\/|$)/gi,
      '/:id'
    )
    .replace(/\/\d+(?=\/|$)/g, '/:num')
    .replace(/\/+/g, '/');

  return encodeURIComponent(canonical.slice(0, MAX_KEY_SEGMENT_LEN).toLowerCase());
}

/**
 * Automatically maps endpoints to strict security buckets (`MFA`, `OTP`, `AUTH`, `EXPORT`)
 * before falling back to `WRITE` / `READ`.
 */
export function classifyRouteBucket(
  route: string,
  method = 'GET'
): RateLimitBucketName {
  const qIdx = route.indexOf('?');
  const clean = (qIdx >= 0 ? route.slice(0, qIdx) : route).toLowerCase();

  if (/(?:^|\/)(?:mfa|step-up|totp|webauthn)(?:\/|$)/.test(clean)) {
    return 'MFA';
  }
  if (/(?:^|\/)(?:otp|verify-otp|send-otp|resend-otp)(?:\/|$)/.test(clean)) {
    return 'OTP';
  }
  if (
    /(?:^|\/)(?:auth|login|logout|token|refresh|session|oauth|password-reset)(?:\/|$)/.test(
      clean
    )
  ) {
    return 'AUTH';
  }
  if (
    /(?:^|\/)(?:export|exports|audit-export|streaming-export|download-csv|download-zip)(?:\/|$)/.test(
      clean
    )
  ) {
    return 'EXPORT';
  }

  const upperMethod = method.trim().toUpperCase();
  if (upperMethod === 'GET' || upperMethod === 'HEAD' || upperMethod === 'OPTIONS') {
    return 'READ';
  }
  return 'WRITE';
}

function ceilDivMsToSeconds(ms: number): number {
  if (ms <= 0) return 0;
  return Math.floor((ms + 999) / 1000);
}

export class SlidingWindowRateLimiter {
  private readonly maxKeys: number;
  private readonly nowClock: () => number;
  private readonly policies: Record<RateLimitBucketName, BucketQuotaConfig>;
  private readonly cache = new Map<string, BucketEntry>();

  private totalChecks = 0;
  private totalAllowed = 0;
  private totalDenied = 0;
  private totalEvictedKeys = 0;

  public constructor(options: SlidingWindowLimiterOptions = {}) {
    this.maxKeys = validatePositiveSafeInt(
      options.maxKeys ?? DEFAULT_MAX_KEYS,
      'maxKeys'
    );
    this.nowClock = options.nowMs ?? (() => Date.now());

    const merged: Record<RateLimitBucketName, BucketQuotaConfig> = {
      AUTH: DEFAULT_RATE_LIMIT_POLICIES.AUTH,
      MFA: DEFAULT_RATE_LIMIT_POLICIES.MFA,
      OTP: DEFAULT_RATE_LIMIT_POLICIES.OTP,
      EXPORT: DEFAULT_RATE_LIMIT_POLICIES.EXPORT,
      WRITE: DEFAULT_RATE_LIMIT_POLICIES.WRITE,
      READ: DEFAULT_RATE_LIMIT_POLICIES.READ,
    };

    if (options.policies) {
      for (const name of Object.keys(options.policies) as RateLimitBucketName[]) {
        const cfg = options.policies[name];
        if (!cfg) continue;
        merged[name] = {
          maxRequests: validatePositiveSafeInt(
            cfg.maxRequests,
            `policies.${name}.maxRequests`
          ),
          windowMs: validatePositiveSafeInt(
            cfg.windowMs,
            `policies.${name}.windowMs`
          ),
        };
      }
    }

    this.policies = merged;
  }

  public getPolicy(bucket: RateLimitBucketName): BucketQuotaConfig {
    return this.policies[bucket];
  }

  public size(): number {
    return this.cache.size;
  }

  public getMetrics(): LimiterMetrics {
    return {
      activeKeys: this.cache.size,
      maxKeys: this.maxKeys,
      totalChecks: this.totalChecks,
      totalAllowed: this.totalAllowed,
      totalDenied: this.totalDenied,
      totalEvictedKeys: this.totalEvictedKeys,
    };
  }

  public clear(): void {
    this.cache.clear();
  }

  private resolveNowMs(override?: number): number {
    const t = override ?? this.nowClock();
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) {
      throw new RateLimitError(
        'INVALID_RATE_LIMIT_INPUT',
        'Clock timestamp nowMs must be a finite non-negative number'
      );
    }
    return t;
  }

  private buildCompositeKey(
    input: RateLimitCheckInput,
    bucket: RateLimitBucketName
  ): string {
    const tenantPart = normalizeSegment(input.tenantId, 'tenantId');
    const actorPart = normalizeSegment(input.actorId, 'actorId');
    const routePart = normalizeRouteForRateLimit(input.route);
    return `t=${tenantPart}|a=${actorPart}|b=${bucket}|r=${routePart}`;
  }

  private pruneTimestamps(timestamps: number[], cutoffMs: number): number[] {
    let firstValid = 0;
    while (firstValid < timestamps.length && timestamps[firstValid] <= cutoffMs) {
      firstValid += 1;
    }
    return firstValid === 0 ? timestamps : timestamps.slice(firstValid);
  }

  private promoteOrInsertEntry(key: string, entry: BucketEntry): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
      this.cache.set(key, entry);
      return;
    }

    while (this.cache.size >= this.maxKeys) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
      this.totalEvictedKeys += 1;
    }

    this.cache.set(key, entry);
  }

  /**
   * Consumes 1 quota unit for `(tenantId, actorId, bucket, route)` if within limit,
   * or denies with `statusCode: 429` + `Retry-After` headers.
   */
  public check(input: RateLimitCheckInput): RateLimitDecision {
    const bucket =
      input.bucket ?? classifyRouteBucket(input.route, input.method ?? 'GET');
    const policy = this.policies[bucket];
    const now = this.resolveNowMs(input.nowMs);
    const compositeKey = this.buildCompositeKey(input, bucket);

    this.totalChecks += 1;

    const cutoffMs = now - policy.windowMs;
    const existing = this.cache.get(compositeKey);
    const activeTimestamps = existing
      ? this.pruneTimestamps(existing.timestamps, cutoffMs)
      : [];

    if (activeTimestamps.length >= policy.maxRequests) {
      // Denied (429): promote active LRU entry without pushing extra rejected timestamps
      const updatedEntry: BucketEntry = {
        timestamps: activeTimestamps,
        lastAccessMs: now,
        windowMs: policy.windowMs,
      };
      this.promoteOrInsertEntry(compositeKey, updatedEntry);
      this.totalDenied += 1;

      const oldest = activeTimestamps[0];
      const waitMs = Math.max(1, oldest + policy.windowMs - now);
      const retryAfterSec = Math.max(1, ceilDivMsToSeconds(waitMs));

      const headers: Record<string, string> = {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(policy.maxRequests),
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(retryAfterSec),
      };

      return {
        allowed: false,
        statusCode: 429,
        bucket,
        compositeKey,
        limit: policy.maxRequests,
        remaining: 0,
        retryAfterSec,
        resetAfterSec: retryAfterSec,
        headers,
      };
    }

    activeTimestamps.push(now);
    const updatedEntry: BucketEntry = {
      timestamps: activeTimestamps,
      lastAccessMs: now,
      windowMs: policy.windowMs,
    };
    this.promoteOrInsertEntry(compositeKey, updatedEntry);
    this.totalAllowed += 1;

    const remaining = Math.max(0, policy.maxRequests - activeTimestamps.length);
    const oldest = activeTimestamps[0];
    const resetMs = Math.max(0, oldest + policy.windowMs - now);
    const resetAfterSec = Math.max(1, ceilDivMsToSeconds(resetMs));

    const headers: Record<string, string> = {
      'X-RateLimit-Limit': String(policy.maxRequests),
      'X-RateLimit-Remaining': String(remaining),
      'X-RateLimit-Reset': String(resetAfterSec),
    };

    return {
      allowed: true,
      statusCode: 200,
      bucket,
      compositeKey,
      limit: policy.maxRequests,
      remaining,
      retryAfterSec: 0,
      resetAfterSec,
      headers,
    };
  }

  /**
   * Read-only inspection without consuming quota or altering LRU order.
   */
  public peek(input: RateLimitCheckInput): RateLimitDecision {
    const bucket =
      input.bucket ?? classifyRouteBucket(input.route, input.method ?? 'GET');
    const policy = this.policies[bucket];
    const now = this.resolveNowMs(input.nowMs);
    const compositeKey = this.buildCompositeKey(input, bucket);

    const existing = this.cache.get(compositeKey);
    const cutoffMs = now - policy.windowMs;
    const activeTimestamps = existing
      ? this.pruneTimestamps(existing.timestamps, cutoffMs)
      : [];

    const remaining = Math.max(0, policy.maxRequests - activeTimestamps.length);
    const allowed = remaining > 0;
    const oldest = activeTimestamps[0];
    const resetMs =
      oldest !== undefined ? Math.max(1, oldest + policy.windowMs - now) : policy.windowMs;
    const resetAfterSec = Math.max(1, ceilDivMsToSeconds(resetMs));

    return {
      allowed,
      statusCode: allowed ? 200 : 429,
      bucket,
      compositeKey,
      limit: policy.maxRequests,
      remaining,
      retryAfterSec: allowed ? 0 : resetAfterSec,
      resetAfterSec,
      headers: allowed
        ? {
            'X-RateLimit-Limit': String(policy.maxRequests),
            'X-RateLimit-Remaining': String(remaining),
            'X-RateLimit-Reset': String(resetAfterSec),
          }
        : {
            'Retry-After': String(resetAfterSec),
            'X-RateLimit-Limit': String(policy.maxRequests),
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': String(resetAfterSec),
          },
    };
  }
}
