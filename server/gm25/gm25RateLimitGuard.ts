/**
 * AtithiOps V4 — GM25 Sliding-Window Rate Limit Guard
 * (Public Endpoints: `public.hotels.demo` & `public.contact.support` · Zero PII Bucket Keys · Fail-Closed 503 in Prod)
 *
 * Security & Privacy Invariants:
 *   1. Uses HMAC-SHA256 bucket hashing with env-supplied salt/secret (`GM25_RATE_LIMIT_SALT`).
 *      NEVER stores raw IP addresses, emails, or phone numbers in bucket keys.
 *   2. Fails closed with HTTP 503 `{ error: 'RATE_LIMIT_SALT_UNCONFIGURED' }` when unconfigured in production mode;
 *      outside production, generates an ephemeral per-instance CSPRNG salt (`crypto.randomBytes(32)`)
 *      with zero hardcoded secret literals.
 *   3. Exact per-key sliding-window eviction returns HTTP 429 JSON envelope with accurate `Retry-After` seconds.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export type RateLimitedPublicDestination = 'public.hotels.demo' | 'public.contact.support';

export const RATE_LIMIT_SALT_UNCONFIGURED_CODE = 'RATE_LIMIT_SALT_UNCONFIGURED' as const;

export interface DestinationWindowRule {
  readonly windowMs: number;
  readonly maxRequests: number;
}

export const DEFAULT_PUBLIC_RATE_LIMIT_RULES: Record<
  RateLimitedPublicDestination,
  DestinationWindowRule
> = Object.freeze({
  'public.hotels.demo': Object.freeze({ windowMs: 15 * 60 * 1000, maxRequests: 5 }),
  'public.contact.support': Object.freeze({ windowMs: 15 * 60 * 1000, maxRequests: 8 }),
});

export interface Gm25RateLimitEnv {
  NODE_ENV?: string;
  GM25_RATE_LIMIT_SALT?: string;
  [key: string]: string | undefined;
}

export interface Gm25RateLimitGuardOptions {
  env?: Gm25RateLimitEnv;
  saltEnvKey?: string;
  requireSaltInAllModes?: boolean;
  rules?: Partial<Record<RateLimitedPublicDestination, DestinationWindowRule>>;
  nowMs?: () => number;
  maxTrackedBuckets?: number;
}

export interface RateLimitCheckInput {
  destination: RateLimitedPublicDestination;
  clientIp: string;
  contactEmail?: string | null;
  contactPhone?: string | null;
}

export type RateLimitDecision =
  | {
      allowed: true;
      status: 200;
      bucketKey: string;
      remaining: number;
      limit: number;
      resetAfterSeconds: number;
    }
  | {
      allowed: false;
      status: 503;
      bucketKey: null;
      headers: Record<string, string>;
      body: {
        error: typeof RATE_LIMIT_SALT_UNCONFIGURED_CODE;
        message: string;
      };
    }
  | {
      allowed: false;
      status: 429;
      bucketKey: string;
      retryAfterSeconds: number;
      headers: Record<string, string>;
      body: {
        error: 'RATE_LIMIT_EXCEEDED';
        destination: RateLimitedPublicDestination;
        retryAfterSeconds: number;
        message: string;
      };
    };

export class Gm25SlidingWindowRateLimiter {
  private readonly envSource: Gm25RateLimitEnv;
  private readonly saltEnvKey: string;
  private readonly requireSaltInAllModes: boolean;
  private readonly ephemeralNonProdSalt: string;
  private readonly rules: Record<RateLimitedPublicDestination, DestinationWindowRule>;
  private readonly nowMsFn: () => number;
  private readonly maxTrackedBuckets: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: Gm25RateLimitGuardOptions = {}) {
    this.envSource = options.env ?? process.env;
    this.saltEnvKey = options.saltEnvKey ?? 'GM25_RATE_LIMIT_SALT';
    this.requireSaltInAllModes = options.requireSaltInAllModes ?? false;
    this.ephemeralNonProdSalt = crypto.randomBytes(32).toString('hex');
    this.rules = {
      'public.hotels.demo':
        options.rules?.['public.hotels.demo'] ?? DEFAULT_PUBLIC_RATE_LIMIT_RULES['public.hotels.demo'],
      'public.contact.support':
        options.rules?.['public.contact.support'] ??
        DEFAULT_PUBLIC_RATE_LIMIT_RULES['public.contact.support'],
    };
    this.nowMsFn = options.nowMs ?? (() => Date.now());
    this.maxTrackedBuckets = options.maxTrackedBuckets ?? 10_000;
  }

  private resolveSalt(): string | null {
    const rawSalt = this.envSource?.[this.saltEnvKey];
    const trimmedSalt = typeof rawSalt === 'string' ? rawSalt.trim() : '';
    if (trimmedSalt.length >= 16) {
      return trimmedSalt;
    }
    const isProd = String(this.envSource?.NODE_ENV ?? '').trim().toLowerCase() === 'production';
    if (isProd || this.requireSaltInAllModes) {
      return null;
    }
    // Non-production uses ephemeral CSPRNG per-process salt only (never hardcoded literal!)
    return trimmedSalt.length > 0 ? trimmedSalt : this.ephemeralNonProdSalt;
  }

  /**
   * Computes an HMAC-SHA256 bucket key containing ZERO raw IP, email, or phone data.
   */
  computeBucketKey(input: RateLimitCheckInput): string | null {
    const salt = this.resolveSalt();
    if (!salt) {
      return null;
    }
    const normIp = input.clientIp.trim().toLowerCase() || 'unknown-ip';
    const normEmail = (input.contactEmail ?? '').trim().toLowerCase();
    const normPhoneDigits = (input.contactPhone ?? '').replace(/\D/g, '');
    const digest = crypto
      .createHmac('sha256', salt)
      .update(`${input.destination}|${normIp}|${normEmail}|${normPhoneDigits}`, 'utf8')
      .digest('hex')
      .slice(0, 32);
    return `gm25:rl:${input.destination}:${digest}`;
  }

  private evictOldestBucketIfNeeded(): void {
    if (this.buckets.size < this.maxTrackedBuckets) {
      return;
    }
    const firstKey = this.buckets.keys().next().value;
    if (firstKey !== undefined) {
      this.buckets.delete(firstKey);
    }
  }

  checkAndConsume(input: RateLimitCheckInput): RateLimitDecision {
    const bucketKey = this.computeBucketKey(input);
    if (!bucketKey) {
      return {
        allowed: false,
        status: 503,
        bucketKey: null,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: {
          error: RATE_LIMIT_SALT_UNCONFIGURED_CODE,
          message: `${this.saltEnvKey} must be configured (>= 16 chars) in production mode.`,
        },
      };
    }

    const rule = this.rules[input.destination];
    const now = this.nowMsFn();
    const cutoff = now - rule.windowMs;

    const existing = this.buckets.get(bucketKey) ?? [];
    const activeWindow = existing.filter((ts) => ts > cutoff && ts <= now);

    if (activeWindow.length === 0) {
      this.buckets.delete(bucketKey);
    }

    if (activeWindow.length >= rule.maxRequests) {
      const oldestTs = activeWindow[0];
      const remainingMs = Math.max(1, oldestTs + rule.windowMs - now);
      const retryAfterSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
      this.buckets.set(bucketKey, activeWindow);
      return {
        allowed: false,
        status: 429,
        bucketKey,
        retryAfterSeconds,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Retry-After': String(retryAfterSeconds),
        },
        body: {
          error: 'RATE_LIMIT_EXCEEDED',
          destination: input.destination,
          retryAfterSeconds,
          message: `Too many requests for ${input.destination}. Retry after ${retryAfterSeconds}s.`,
        },
      };
    }

    activeWindow.push(now);
    this.evictOldestBucketIfNeeded();
    this.buckets.set(bucketKey, activeWindow);

    const oldestAfterPush = activeWindow[0];
    const resetAfterSeconds = Math.max(1, Math.ceil((oldestAfterPush + rule.windowMs - now) / 1000));

    return {
      allowed: true,
      status: 200,
      bucketKey,
      remaining: Math.max(0, rule.maxRequests - activeWindow.length),
      limit: rule.maxRequests,
      resetAfterSeconds,
    };
  }

  getTrackedBucketKeys(): string[] {
    return [...this.buckets.keys()];
  }
}

export function extractClientIpFromHeaders(req: Pick<IncomingMessage, 'headers' | 'socket'>): string {
  const xff = req.headers['x-forwarded-for'];
  const rawXff = Array.isArray(xff) ? xff[0] : xff;
  if (typeof rawXff === 'string' && rawXff.trim().length > 0) {
    return rawXff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress ?? 'unknown-ip';
}

export function createGm25RateLimitMiddleware(options: Gm25RateLimitGuardOptions = {}) {
  const limiter = new Gm25SlidingWindowRateLimiter(options);

  return function enforceRateLimit(
    req: Pick<IncomingMessage, 'headers' | 'socket'>,
    res: ServerResponse,
    destination: RateLimitedPublicDestination,
    extraIdentifiers: { contactEmail?: string | null; contactPhone?: string | null } = {}
  ): RateLimitDecision {
    const decision = limiter.checkAndConsume({
      destination,
      clientIp: extractClientIpFromHeaders(req),
      contactEmail: extraIdentifiers.contactEmail,
      contactPhone: extraIdentifiers.contactPhone,
    });

    if (!decision.allowed) {
      res.writeHead(decision.status, decision.headers);
      res.end(JSON.stringify(decision.body));
    }
    return decision;
  };
}
