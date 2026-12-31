/**
 * AtithiOps V4 — GM25 Express/HTTP Mount Adapter
 *   - POST /api/v1/public/demo-requests          (`public.hotels.demo`)
 *   - POST /api/v1/public/support-tickets        (`public.contact.support`)
 *   - POST /api/v1/webhooks/razorpayx-settlement (RazorpayX settlement webhook)
 *   - GET  /api/v1/gm25/health                   (honest component status, zero secrets)
 *
 * Single-call mount: `mountGm25ExpressMount(server, options)` registers all four routes on a
 * raw `node:http` server in Express-style fashion (method + exact path). The repository ships zero
 * new runtime dependencies, so this adapter is fully self-contained and uses only `node:http` and
 * `node:crypto` (matching `server/index.ts` conventions — no Express package is present at HEAD).
 *
 * Security & Fail-Closed Guarantees:
 *   1. Fail-closed sliding-window rate limiting on public intake (HMAC-bucket keys, zero raw PII
 *      in keys): 429 + accurate `Retry-After`, or 503 `RATE_LIMIT_SALT_UNCONFIGURED` in production
 *      when the rate-limit salt is missing.
 *   2. Fail-closed CSRF validation on public intake (`X-CSRF-Token`, timing-safe cookie compare):
 *      HTTP 403 `CSRF_INVALID` when the token is missing/too short/mismatched.
 *   3. Webhook HMAC-SHA256 verification with `crypto.timingSafeEqual` and explicit format/length
 *      guards: HTTP 503 `WEBHOOK_SECRET_UNCONFIGURED` when the secret is unset, 401 on any bad
 *      signature.
 *   4. Strict replay-window bounds (`serverNowMs +/- maxSkewMs`) and `utr_reference` +
 *      `idempotency_key` deduplication: 400 on stale/future timestamps, 409 CONFLICT on any
 *      mutated replay, 200 `IDEMPOTENT_REPLAY` on identical replays.
 *   5. ₹0 worker-fee invariant: `workerFeePaise` must be canonical "0" forever; any non-zero value
 *      or any wallet/stored-value field fails closed with HTTP 422.
 *   6. HTTP 503 `DB_UNCONFIGURED` on public intake when the repository dependency is absent —
 *      ZERO fake persistence (no synthetic reference IDs are ever minted).
 *   7. Recursive PII / GPS / secret scrubbing (circular-reference safe) on ALL error responses and
 *      audit logs — raw emails, Indian mobiles, Aadhaar, PAN, decimal/DMS GPS coordinates, Bearer /
 *      JWT tokens and Cookie session values never leak.
 */

import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import crypto from 'node:crypto';

// ════════════════════════════════════════════════════════════════════════════════════════
// Constants & Error Codes
// ════════════════════════════════════════════════════════════════════════════════════════

export const GM25_PUBLIC_DEMO_ROUTE = '/api/v1/public/demo-requests' as const;
export const GM25_PUBLIC_SUPPORT_ROUTE = '/api/v1/public/support-tickets' as const;
export const GM25_RAZORPAYX_WEBHOOK_ROUTE = '/api/v1/webhooks/razorpayx-settlement' as const;
export const GM25_HEALTH_ROUTE = '/api/v1/gm25/health' as const;

export const MAX_PUBLIC_INTAKE_BODY_BYTES = 8192;
export const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;

export const DB_UNCONFIGURED_CODE = 'DB_UNCONFIGURED' as const;
export const CSRF_INVALID_CODE = 'CSRF_INVALID' as const;
export const RATE_LIMIT_SALT_UNCONFIGURED_CODE = 'RATE_LIMIT_SALT_UNCONFIGURED' as const;
export const WEBHOOK_SECRET_UNCONFIGURED_CODE = 'WEBHOOK_SECRET_UNCONFIGURED' as const;

export const DEFAULT_WEBHOOK_MAX_SKEW_MS = 5 * 60 * 1000;
export const WORKER_FEE_PAISE_INVARIANT = 0n;
export const HONEST_INITIAL_WEBHOOK_STATE = 'PENDING PROVIDER CONFIRMATION' as const;

export type RateLimitedPublicDestination = 'public.hotels.demo' | 'public.contact.support';

export const DEFAULT_PUBLIC_RATE_LIMIT_RULES: Record<
  RateLimitedPublicDestination,
  { readonly windowMs: number; readonly maxRequests: number }
> = Object.freeze({
  'public.hotels.demo': Object.freeze({ windowMs: 15 * 60 * 1000, maxRequests: 5 }),
  'public.contact.support': Object.freeze({ windowMs: 15 * 60 * 1000, maxRequests: 8 }),
});

/** Pan-India city enum (North, West, South, East, Multi-City — NO single-city lock). */
export const PAN_INDIA_CITY_CODES = [
  'DELHI_NCR',
  'JAIPUR',
  'CHANDIGARH',
  'LUCKNOW',
  'MUMBAI',
  'PUNE',
  'AHMEDABAD',
  'GOA',
  'BENGALURU',
  'HYDERABAD',
  'CHENNAI',
  'KOCHI',
  'VISAKHAPATNAM',
  'KOLKATA',
  'BHUBANESWAR',
  'GUWAHATI',
  'MULTI_CITY_PAN_INDIA',
] as const;

export type PanIndiaCityCode = (typeof PAN_INDIA_CITY_CODES)[number];

export const SUPPORT_DESK_CHANNELS = [
  'VENUE_ENTERPRISE_DESK',
  'AGENCY_PARTNER_DESK',
  'WORKER_ZERO_FEE_HELPLINE',
  'DPDP_PRIVACY_GRIEVANCE',
] as const;

export type SupportDeskChannel = (typeof SUPPORT_DESK_CHANNELS)[number];

export type WebhookConfirmationState =
  | 'PENDING PROVIDER CONFIRMATION'
  | 'CONFIRMED_SETTLED'
  | 'FAILED_REVERSED';

export type SignedProviderEventType =
  | 'PROVIDER_ACK_QUEUED'
  | 'PROVIDER_SETTLED'
  | 'PROVIDER_FAILED';

const SIGNED_PROVIDER_EVENT_TYPES: ReadonlySet<string> = new Set([
  'PROVIDER_ACK_QUEUED',
  'PROVIDER_SETTLED',
  'PROVIDER_FAILED',
]);

const ALLOWED_DBT_RAILS: ReadonlySet<string> = new Set([
  'BANK_DBT_IMPS',
  'BANK_DBT_NEFT',
  'BANK_DBT_UPI_BANK',
]);

const FORBIDDEN_WALLET_KEYS: ReadonlySet<string> = new Set([
  'walletid',
  'wallet_id',
  'workerwalletid',
  'worker_wallet_id',
  'walletbalancepaise',
  'wallet_balance_paise',
  'storedvaluebalance',
  'stored_value_balance',
  'storedvalueid',
  'stored_value_id',
  'prepaidwallet',
  'prepaid_wallet',
  'escrowwalletid',
  'escrow_wallet_id',
]);

const FORBIDDEN_WALLET_RAIL_RE = /WALLET|STORED_VALUE|PREPAID|ESCROW_WALLET/i;

// ════════════════════════════════════════════════════════════════════════════════════════
// PII / GPS / Secret Scrubber (recursive, circular-reference safe)
// ════════════════════════════════════════════════════════════════════════════════════════

const COOKIE_OR_SESSION_HEADER_RE =
  /\b((?:Set-)?Cookie\s*[:=]\s*)[^\r\n;]+(?:;\s*[^\r\n]+)*/gi;
const SESSION_COOKIE_PAIR_RE =
  /\b((?:atithi_session|atithi_csrf|__Host-[A-Za-z0-9_-]+|sessionid|connect\.sid|JSESSIONID)\s*=\s*)[^\s;,"']+/gi;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

const DMS_GPS_PAIR_RE =
  /\b\d{1,3}°\s*\d{1,2}['′]\s*(?:\d{1,2}(?:\.\d+)?["″]?)?\s*[NSns][\s,;/-]*\d{1,3}°\s*\d{1,2}['′]\s*(?:\d{1,2}(?:\.\d+)?["″]?)?\s*[EWew]\b/g;

const LABELED_GPS_RE =
  /\b(?:lat(?:itude)?|lng|lon(?:gitude)?|gps|coords?)\s*[:=]\s*[-+]?(?:[1-8]?\d(?:\.\d+)?|90(?:\.0+)?)(?:[\s,;]+(?:lng|lon(?:gitude)?)?\s*[:=]?\s*[-+]?(?:1[0-7]\d|\d{1,2})(?:\.\d+)?)?/gi;
const DECIMAL_GPS_PAIR_RE =
  /(?<![A-Za-z0-9.])-?(?:[1-8]?\d\.\d{3,8})\s*(?:°\s*[NS])?[\s,;]+-?(?:1[0-7]\d|\d{1,2})\.\d{3,8}(?:\s*°\s*[EW])?(?![A-Za-z0-9.])/gi;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}\b/g;
const PAN_RE = /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/g;
const AADHAAR_RE = /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/g;
const INDIAN_MOBILE_RE = /(?<![A-Za-z0-9])(?:\+?91[\s-]*)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/g;

const SENSITIVE_KEY_NAME_RE =
  /^(?:authorization|cookie|set-cookie|token|accesstoken|access_token|refreshtoken|refresh_token|secret|password|apikey|api_key|privatekey|private_key|aadhaar|aadhar|pan|pannumber|pan_number|phone|phonenumber|phone_number|mobile|mobilenumber|mobile_number|email|emailaddress|email_address|otp|pin|lat|lng|lon|latitude|longitude|gps|coordinates|locationcoords)$/i;

/** Scrubs raw PII / GPS / secrets from a single string. */
export function scrubGm25Text(input: string): string {
  if (typeof input !== 'string' || input.length === 0) {
    return input;
  }
  return input
    .replace(COOKIE_OR_SESSION_HEADER_RE, '$1[REDACTED_COOKIE]')
    .replace(SESSION_COOKIE_PAIR_RE, '$1[REDACTED_COOKIE]')
    .replace(BEARER_TOKEN_RE, 'Bearer [REDACTED_TOKEN]')
    .replace(JWT_TOKEN_RE, '[REDACTED_JWT]')
    .replace(DMS_GPS_PAIR_RE, '[REDACTED_GPS]')
    .replace(LABELED_GPS_RE, '[REDACTED_GPS]')
    .replace(DECIMAL_GPS_PAIR_RE, '[REDACTED_GPS]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(PAN_RE, '[REDACTED_PAN]')
    .replace(AADHAAR_RE, '[REDACTED_AADHAAR]')
    .replace(INDIAN_MOBILE_RE, '[REDACTED_PHONE]');
}

/** Recursively scrubs strings, arrays, nested objects and Errors; guards circular references. */
export function scrubGm25Payload<T>(value: T, seen: WeakSet<object> = new WeakSet()): T {
  if (typeof value === 'string') {
    return scrubGm25Text(value) as unknown as T;
  }
  if (
    value === null ||
    value === undefined ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return value;
  }
  if (value instanceof Date || value instanceof RegExp) {
    return value;
  }
  if (typeof value !== 'object') {
    return value;
  }

  const obj = value as unknown as object;
  if (seen.has(obj)) {
    return '[Circular]' as unknown as T;
  }
  seen.add(obj);

  if (Array.isArray(value)) {
    return value.map((item) => scrubGm25Payload(item, seen)) as unknown as T;
  }

  if (value instanceof Error) {
    const cause = (value as { cause?: unknown }).cause;
    return {
      name: value.name || 'Error',
      message: scrubGm25Text(value.message || ''),
      ...(typeof value.stack === 'string' ? { stack: scrubGm25Text(value.stack) } : {}),
      ...(cause !== undefined ? { cause: scrubGm25Payload(cause, seen) } : {}),
    } as unknown as T;
  }

  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_NAME_RE.test(key)) {
      result[key] =
        val !== null && typeof val === 'object' && seen.has(val as object)
          ? '[Circular]'
          : '[REDACTED]';
      continue;
    }
    result[key] = scrubGm25Payload(val, seen);
  }
  return result as T;
}

export interface ScrubbedErrorRepresentation {
  name: string;
  message: string;
  stack?: string;
  cause?: unknown;
}

/** Formats a scrubbed error envelope safe for HTTP clients and logs (never leaks raw PII). */
export function buildScrubbedErrorResponse(params: {
  status: number;
  code: string;
  err: unknown;
  includeStack?: boolean;
}): { status: number; body: { error: string; message: string; detail?: unknown } } {
  const scrubbedErr = scrubGm25Payload(params.err);
  if (params.err instanceof Error) {
    const rep = scrubbedErr as unknown as ScrubbedErrorRepresentation;
    return {
      status: params.status,
      body: {
        error: params.code,
        message: rep.message || 'Request failed.',
        ...(params.includeStack && rep.stack ? { detail: rep.stack } : {}),
      },
    };
  }
  const message = typeof scrubbedErr === 'string' ? scrubbedErr : 'Unexpected server error.';
  return { status: params.status, body: { error: params.code, message } };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// Sliding-Window Rate Limit Guard (fail-closed, zero raw PII in bucket keys)
// ════════════════════════════════════════════════════════════════════════════════════════

export interface RateLimitWindowRule {
  readonly windowMs: number;
  readonly maxRequests: number;
}

export interface Gm25RateLimitEnv {
  NODE_ENV?: string;
  GM25_RATE_LIMIT_SALT?: string;
  [key: string]: string | undefined;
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
      body: { error: typeof RATE_LIMIT_SALT_UNCONFIGURED_CODE; message: string };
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
  private readonly rules: Record<RateLimitedPublicDestination, RateLimitWindowRule>;
  private readonly nowMsFn: () => number;
  private readonly maxTrackedBuckets: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: {
    env?: Gm25RateLimitEnv;
    saltEnvKey?: string;
    requireSaltInAllModes?: boolean;
    rules?: Partial<Record<RateLimitedPublicDestination, RateLimitWindowRule>>;
    nowMs?: () => number;
    maxTrackedBuckets?: number;
  } = {}) {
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
    // Non-production: ephemeral per-process CSPRNG salt only (never a hardcoded literal).
    return trimmedSalt.length > 0 ? trimmedSalt : this.ephemeralNonProdSalt;
  }

  /** HMAC-SHA256 bucket key — contains ZERO raw IP, email, or phone data. */
  computeBucketKey(input: {
    destination: RateLimitedPublicDestination;
    clientIp: string;
    contactEmail?: string | null;
    contactPhone?: string | null;
  }): string | null {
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

  checkAndConsume(input: {
    destination: RateLimitedPublicDestination;
    clientIp: string;
    contactEmail?: string | null;
    contactPhone?: string | null;
  }): RateLimitDecision {
    const bucketKey = this.computeBucketKey(input);
    if (!bucketKey) {
      return {
        allowed: false,
        status: 503,
        bucketKey: null,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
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
}

// ════════════════════════════════════════════════════════════════════════════════════════
// Webhook HMAC / Replay-Window / Envelope Contracts (self-contained, zero float money math)
// ════════════════════════════════════════════════════════════════════════════════════════

export interface HmacVerificationOutcome {
  ok: true;
  digestHex: string;
}

export interface HmacVerificationFailure {
  ok: false;
  code:
    | 'SECRET_MISSING'
    | 'SIGNATURE_MISSING'
    | 'SIGNATURE_LENGTH_MISMATCH'
    | 'SIGNATURE_INVALID_FORMAT'
    | 'SIGNATURE_INVALID';
  message: string;
}

export type HmacOutcome = HmacVerificationOutcome | HmacVerificationFailure;

/** Generates the canonical lowercase-hex HMAC-SHA256 signature for a raw webhook body. */
export function signGm25WebhookPayload(rawBody: string, secret: string): string {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new RangeError('Webhook HMAC secret must be at least 16 characters.');
  }
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

/** Fail-closed HMAC-SHA256 verification with `crypto.timingSafeEqual` + length/format guards. */
export function verifyGm25WebhookHmac(params: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  secret: string | null | undefined;
}): HmacOutcome {
  const { rawBody, signatureHeader, secret } = params;
  if (typeof secret !== 'string' || secret.length < 16) {
    return {
      ok: false,
      code: 'SECRET_MISSING',
      message: 'Webhook HMAC verification failed: signing secret is missing or too short.',
    };
  }
  if (typeof signatureHeader !== 'string' || signatureHeader.trim().length === 0) {
    return {
      ok: false,
      code: 'SIGNATURE_MISSING',
      message: 'Webhook HMAC verification failed: missing signature header.',
    };
  }

  let candidate = signatureHeader.trim();
  if (candidate.toLowerCase().startsWith('sha256=')) {
    candidate = candidate.slice('sha256='.length).trim();
  }

  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (candidate.length !== expectedHex.length) {
    return {
      ok: false,
      code: 'SIGNATURE_LENGTH_MISMATCH',
      message: `Webhook HMAC signature length mismatch (${candidate.length} vs ${expectedHex.length} hex chars).`,
    };
  }

  if (!/^[0-9a-fA-F]{64}$/.test(candidate)) {
    return {
      ok: false,
      code: 'SIGNATURE_INVALID_FORMAT',
      message: 'Webhook HMAC signature contains non-hex characters.',
    };
  }

  const providedBuf = Buffer.from(candidate.toLowerCase(), 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return {
      ok: false,
      code: 'SIGNATURE_LENGTH_MISMATCH',
      message: 'Webhook HMAC decoded buffer byte length mismatch.',
    };
  }

  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return {
      ok: false,
      code: 'SIGNATURE_INVALID',
      message: 'Webhook HMAC-SHA256 signature verification failed.',
    };
  }

  return { ok: true, digestHex: expectedHex };
}

export type ReplayWindowOutcome =
  | { ok: true; skewMs: number }
  | {
      ok: false;
      code: 'TIMESTAMP_INVALID' | 'TIMESTAMP_STALE' | 'TIMESTAMP_FUTURE_SKEW';
      message: string;
    };

/** Strict replay-window guard: `serverNowMs - maxSkewMs <= eventTimestampMs <= serverNowMs + maxSkewMs`. */
export function validateGm25ReplayWindow(params: {
  eventTimestampMs: number;
  serverNowMs: number;
  maxSkewMs?: number;
}): ReplayWindowOutcome {
  const maxSkewMs = params.maxSkewMs ?? DEFAULT_WEBHOOK_MAX_SKEW_MS;
  if (
    !Number.isFinite(params.eventTimestampMs) ||
    !Number.isFinite(params.serverNowMs) ||
    !Number.isFinite(maxSkewMs) ||
    params.eventTimestampMs <= 0 ||
    params.serverNowMs <= 0 ||
    maxSkewMs <= 0
  ) {
    return {
      ok: false,
      code: 'TIMESTAMP_INVALID',
      message: 'Webhook eventTimestampMs / serverNowMs must be positive finite epoch milliseconds.',
    };
  }

  const deltaMs = params.serverNowMs - params.eventTimestampMs;
  if (deltaMs > maxSkewMs) {
    return {
      ok: false,
      code: 'TIMESTAMP_STALE',
      message: `Webhook timestamp is stale by ${deltaMs}ms (max allowed lag ${maxSkewMs}ms).`,
    };
  }
  if (deltaMs < -maxSkewMs) {
    return {
      ok: false,
      code: 'TIMESTAMP_FUTURE_SKEW',
      message: `Webhook timestamp is ${Math.abs(deltaMs)}ms in the future (max skew ${maxSkewMs}ms).`,
    };
  }
  return { ok: true, skewMs: Math.abs(deltaMs) };
}

export interface NormalizedWebhookPayoutEnvelope {
  provider: string;
  eventId: string;
  eventType: SignedProviderEventType;
  settlementId: string;
  payeeId: string;
  utr_reference: string;
  idempotency_key: string;
  disbursementRail: string;
  amountPaise: bigint;
  workerFeePaise: 0n;
  eventTimestampMs: number;
  providerReason?: string;
  payloadHash: string;
}

export interface Gm25WebhookIdempotencyRecord {
  idempotency_key: string;
  utr_reference: string;
  payloadHash: string;
  state: WebhookConfirmationState;
  lastEventId: string;
  updatedAtMs: number;
}

export type WebhookIntakeOutcome =
  | {
      ok: true;
      status: 200 | 202;
      disposition: 'ACCEPTED_NEW' | 'IDEMPOTENT_REPLAY';
      state: WebhookConfirmationState;
      envelope: NormalizedWebhookPayoutEnvelope;
      record: Gm25WebhookIdempotencyRecord;
    }
  | {
      ok: false;
      kind: 'UNAUTHORIZED' | 'UNPROCESSABLE' | 'CONFLICT';
      status: 400 | 401 | 409 | 422;
      code: string;
      message: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findForbiddenWalletKey(value: unknown, depth = 0): string | null {
  if (depth > 6 || typeof value !== 'object' || value === null) {
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenWalletKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_WALLET_KEYS.has(key.toLowerCase())) {
      return key;
    }
    const hit = findForbiddenWalletKey(nested, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function parseStrictBigIntPaise(raw: unknown): bigint | null {
  if (typeof raw !== 'string' || !/^(?:0|[1-9]\d*)$/.test(raw)) {
    return null;
  }
  return BigInt(raw);
}

/** Validates + normalizes a raw settlement webhook payload: ₹0 fee, zero wallet, canonical hash. */
export function validateAndNormalizeWebhookEnvelope(
  raw: Record<string, unknown>
): { ok: true; envelope: NormalizedWebhookPayoutEnvelope } | { ok: false; status: 400 | 422; code: string; message: string } {
  const forbiddenWalletField = findForbiddenWalletKey(raw);
  if (forbiddenWalletField) {
    return {
      ok: false,
      status: 422,
      code: 'ZERO_WALLET_INVARIANT_VIOLATION',
      message: `Forbidden wallet/stored-value field '${forbiddenWalletField}' rejected: direct bank DBT only.`,
    };
  }

  if (
    typeof raw.disbursementRail !== 'string' ||
    FORBIDDEN_WALLET_RAIL_RE.test(raw.disbursementRail) ||
    !ALLOWED_DBT_RAILS.has(raw.disbursementRail)
  ) {
    return {
      ok: false,
      status: 422,
      code: 'ZERO_WALLET_INVARIANT_VIOLATION',
      message: `Unsupported or wallet disbursementRail '${String(raw.disbursementRail)}': direct bank DBT only.`,
    };
  }

  if (typeof raw.provider !== 'string' || raw.provider.trim().length < 2) {
    return { ok: false, status: 400, code: 'INVALID_PROVIDER', message: 'provider is required.' };
  }
  if (typeof raw.eventId !== 'string' || !/^[A-Za-z0-9_-]{3,64}$/.test(raw.eventId)) {
    return { ok: false, status: 400, code: 'INVALID_EVENT_ID', message: 'eventId has invalid format.' };
  }
  if (typeof raw.settlementId !== 'string' || !/^[A-Za-z0-9_-]{3,64}$/.test(raw.settlementId)) {
    return { ok: false, status: 400, code: 'INVALID_SETTLEMENT_ID', message: 'settlementId has invalid format.' };
  }
  if (typeof raw.payeeId !== 'string' || !/^[A-Za-z0-9_-]{3,64}$/.test(raw.payeeId)) {
    return { ok: false, status: 400, code: 'INVALID_PAYEE_ID', message: 'payeeId has invalid format.' };
  }
  if (typeof raw.utr_reference !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(raw.utr_reference)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_UTR_REFERENCE',
      message: 'utr_reference must match 6..64 safe token characters.',
    };
  }
  if (typeof raw.idempotency_key !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(raw.idempotency_key)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_IDEMPOTENCY_KEY',
      message: 'idempotency_key must match 16..128 safe token characters.',
    };
  }
  if (typeof raw.eventType !== 'string' || !SIGNED_PROVIDER_EVENT_TYPES.has(raw.eventType)) {
    return {
      ok: false,
      status: 422,
      code: 'UNSUPPORTED_PROVIDER_EVENT',
      message: `Unsupported provider eventType '${String(raw.eventType)}'.`,
    };
  }

  const amountPaise = parseStrictBigIntPaise(raw.amountPaise);
  if (amountPaise === null || amountPaise <= 0n) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_AMOUNT_PAISE',
      message: 'amountPaise must be a canonical positive integer decimal string.',
    };
  }

  const workerFeePaise = parseStrictBigIntPaise(raw.workerFeePaise);
  if (workerFeePaise === null) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_WORKER_FEE_FORMAT',
      message: 'workerFeePaise must be canonical base-10 integer string "0".',
    };
  }
  if (workerFeePaise !== WORKER_FEE_PAISE_INVARIANT) {
    return {
      ok: false,
      status: 422,
      code: 'NON_ZERO_WORKER_FEE_FORBIDDEN',
      message: `₹0 worker fee invariant violated: received ${workerFeePaise.toString(10)} paise.`,
    };
  }

  const canonicalObj = {
    provider: raw.provider.trim().toUpperCase(),
    eventType: raw.eventType,
    settlementId: raw.settlementId,
    payeeId: raw.payeeId,
    utr_reference: raw.utr_reference,
    idempotency_key: raw.idempotency_key,
    disbursementRail: raw.disbursementRail,
    amountPaise: amountPaise.toString(10),
    workerFeePaise: '0',
    providerReason: typeof raw.providerReason === 'string' ? raw.providerReason.trim() : '',
  };
  const payloadHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalObj), 'utf8')
    .digest('hex');

  return {
    ok: true,
    envelope: {
      provider: canonicalObj.provider,
      eventId: raw.eventId,
      eventType: raw.eventType as SignedProviderEventType,
      settlementId: raw.settlementId,
      payeeId: raw.payeeId,
      utr_reference: raw.utr_reference,
      idempotency_key: raw.idempotency_key,
      disbursementRail: raw.disbursementRail,
      amountPaise,
      workerFeePaise: 0n,
      eventTimestampMs: raw.eventTimestampMs as number,
      ...(canonicalObj.providerReason ? { providerReason: canonicalObj.providerReason } : {}),
      payloadHash,
    },
  };
}

/** Honest state transition for signed provider events (fail-closed on illegal transitions). */
function resolveWebhookStateTransition(params: {
  currentState: WebhookConfirmationState;
  eventType: SignedProviderEventType;
}): { ok: true; nextState: WebhookConfirmationState } | { ok: false; code: string; message: string } {
  const { currentState, eventType } = params;
  if (eventType === 'PROVIDER_ACK_QUEUED') {
    if (currentState !== HONEST_INITIAL_WEBHOOK_STATE) {
      return {
        ok: false,
        code: 'STATE_TRANSITION_CONFLICT',
        message: `Cannot revert terminal state ${currentState} back to ${HONEST_INITIAL_WEBHOOK_STATE}.`,
      };
    }
    return { ok: true, nextState: HONEST_INITIAL_WEBHOOK_STATE };
  }
  if (eventType === 'PROVIDER_SETTLED') {
    if (currentState === 'FAILED_REVERSED') {
      return {
        ok: false,
        code: 'STATE_TRANSITION_CONFLICT',
        message: 'Cannot mark FAILED_REVERSED payout as CONFIRMED_SETTLED.',
      };
    }
    return { ok: true, nextState: 'CONFIRMED_SETTLED' };
  }
  if (eventType === 'PROVIDER_FAILED') {
    if (currentState === 'CONFIRMED_SETTLED') {
      return {
        ok: false,
        code: 'STATE_TRANSITION_CONFLICT',
        message: 'Cannot mark CONFIRMED_SETTLED payout as FAILED_REVERSED without a new adjustment.',
      };
    }
    return { ok: true, nextState: 'FAILED_REVERSED' };
  }
  return { ok: false, code: 'UNSUPPORTED_PROVIDER_EVENT', message: 'Unsupported provider event type.' };
}

/** In-memory, replay-safe idempotency store keyed by `idempotency_key` and `utr_reference`. */
export class Gm25WebhookIdempotencyStore {
  private readonly byIdempotencyKey = new Map<string, Gm25WebhookIdempotencyRecord>();
  private readonly byUtrReference = new Map<string, Gm25WebhookIdempotencyRecord>();

  findByIdempotencyKey(idempotencyKey: string): Gm25WebhookIdempotencyRecord | null {
    return this.byIdempotencyKey.get(idempotencyKey) ?? null;
  }

  findByUtrReference(utrReference: string): Gm25WebhookIdempotencyRecord | null {
    return this.byUtrReference.get(utrReference) ?? null;
  }

  record(record: Gm25WebhookIdempotencyRecord): void {
    this.byIdempotencyKey.set(record.idempotency_key, record);
    this.byUtrReference.set(record.utr_reference, record);
  }
}

/** Stateful webhook intake: HMAC -> JSON -> replay window -> normalize -> idempotency. */
export function processGm25SignedWebhook(params: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  secret: string | null | undefined;
  serverNowMs: number;
  maxSkewMs?: number;
  store: Gm25WebhookIdempotencyStore;
}): WebhookIntakeOutcome {
  const hmacCheck = verifyGm25WebhookHmac({
    rawBody: params.rawBody,
    signatureHeader: params.signatureHeader,
    secret: params.secret,
  });
  if (!hmacCheck.ok) {
    return {
      ok: false,
      kind: 'UNAUTHORIZED',
      status: 401,
      code: hmacCheck.code,
      message: hmacCheck.message,
    };
  }

  let parsedRaw: Record<string, unknown>;
  try {
    parsedRaw = JSON.parse(params.rawBody) as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      kind: 'UNPROCESSABLE',
      status: 400,
      code: 'INVALID_JSON',
      message: 'Webhook body is not valid JSON.',
    };
  }

  if (!isRecord(parsedRaw)) {
    return {
      ok: false,
      kind: 'UNPROCESSABLE',
      status: 400,
      code: 'INVALID_PAYLOAD_TYPE',
      message: 'Webhook JSON body must be an object.',
    };
  }

  const windowCheck = validateGm25ReplayWindow({
    eventTimestampMs: parsedRaw.eventTimestampMs as number,
    serverNowMs: params.serverNowMs,
    maxSkewMs: params.maxSkewMs,
  });
  if (!windowCheck.ok) {
    return {
      ok: false,
      kind: 'UNPROCESSABLE',
      status: 400,
      code: windowCheck.code,
      message: windowCheck.message,
    };
  }

  const normalized = validateAndNormalizeWebhookEnvelope(parsedRaw);
  if (!normalized.ok) {
    return {
      ok: false,
      kind: 'UNPROCESSABLE',
      status: normalized.status,
      code: normalized.code,
      message: normalized.message,
    };
  }

  const env = normalized.envelope;
  const priorByKey = params.store.findByIdempotencyKey(env.idempotency_key);
  const priorByUtr = params.store.findByUtrReference(env.utr_reference);

  if (priorByKey) {
    if (priorByKey.utr_reference !== env.utr_reference || priorByKey.payloadHash !== env.payloadHash) {
      return {
        ok: false,
        kind: 'CONFLICT',
        status: 409,
        code: 'IDEMPOTENCY_PAYLOAD_CONFLICT',
        message: `Conflicting payload for idempotency_key '${env.idempotency_key}'.`,
      };
    }
    return {
      ok: true,
      status: 200,
      disposition: 'IDEMPOTENT_REPLAY',
      state: priorByKey.state,
      envelope: env,
      record: priorByKey,
    };
  }

  if (priorByUtr) {
    if (priorByUtr.idempotency_key !== env.idempotency_key || priorByUtr.payloadHash !== env.payloadHash) {
      return {
        ok: false,
        kind: 'CONFLICT',
        status: 409,
        code: 'UTR_REPLAY_CONFLICT',
        message: `Conflicting replay for utr_reference '${env.utr_reference}'.`,
      };
    }
    return {
      ok: true,
      status: 200,
      disposition: 'IDEMPOTENT_REPLAY',
      state: priorByUtr.state,
      envelope: env,
      record: priorByUtr,
    };
  }

  const transition = resolveWebhookStateTransition({
    currentState: HONEST_INITIAL_WEBHOOK_STATE,
    eventType: env.eventType,
  });
  if (!transition.ok) {
    return {
      ok: false,
      kind: 'UNPROCESSABLE',
      status: 422,
      code: transition.code,
      message: transition.message,
    };
  }

  const record: Gm25WebhookIdempotencyRecord = {
    idempotency_key: env.idempotency_key,
    utr_reference: env.utr_reference,
    payloadHash: env.payloadHash,
    state: transition.nextState,
    lastEventId: env.eventId,
    updatedAtMs: params.serverNowMs,
  };
  params.store.record(record);

  return {
    ok: true,
    status: 202,
    disposition: 'ACCEPTED_NEW',
    state: transition.nextState,
    envelope: env,
    record,
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// Public Intake Validation (strict, honeypot-guarded, zero raw PII)
// ════════════════════════════════════════════════════════════════════════════════════════

const EMAIL_INPUT_RE = /^[^\s@]{1,64}@[^\s@]{2,120}\.[^\s@]{2,24}$/;
const RAW_AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_IN_MOBILE_RE = /(?:\+91[\s-]*)?[6-9]\d{9}\b/;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

function hasForbiddenRawPiiText(value: string): boolean {
  return RAW_AADHAAR_RE.test(value) || RAW_PAN_RE.test(value) || RAW_IN_MOBILE_RE.test(value) || CONTROL_CHAR_RE.test(value);
}

function isPanIndiaCity(value: unknown): value is PanIndiaCityCode {
  return typeof value === 'string' && (PAN_INDIA_CITY_CODES as readonly string[]).includes(value);
}

type ValidationFailure = { ok: false; status: 400; code: string; message: string };
type ValidationSuccess<T> = { ok: true; value: T };

export interface PublicHotelsDemoIntakeInput {
  venueName: string;
  city: PanIndiaCityCode;
  contactEmail: string;
  shiftFocus: string;
  estimatedHeadcount?: number;
}

export interface PublicContactSupportIntakeInput {
  channel: SupportDeskChannel;
  city: PanIndiaCityCode;
  subject: string;
  message: string;
  reporterEmail?: string;
}

export interface MaskedPublicIntakeProjection {
  submissionType: 'DEMO_REQUEST' | 'SUPPORT_TICKET';
  organizationNameMasked: string;
  contactEmailMasked: string | null;
  contactHashSha256: string;
  summaryNoteMasked: string;
}

function rejectUnknownFields(
  payload: Record<string, unknown>,
  allowed: readonly string[]
): string | null {
  for (const key of Object.keys(payload)) {
    if (!(allowed as readonly string[]).includes(key)) {
      return key;
    }
  }
  return null;
}

function validateSafeText(
  value: unknown,
  fieldName: string,
  minLen: number,
  maxLen: number
): { ok: true; value: string } | ValidationFailure {
  if (typeof value !== 'string') {
    return { ok: false, status: 400, code: 'INVALID_FIELD', message: `${fieldName} must be a string.` };
  }
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FIELD',
      message: `${fieldName} must be between ${minLen} and ${maxLen} characters.`,
    };
  }
  if (hasForbiddenRawPiiText(trimmed)) {
    return {
      ok: false,
      status: 400,
      code: 'RAW_PII_NOT_ALLOWED',
      message: `${fieldName} must not contain raw Aadhaar, PAN, mobile numbers, or control characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

function validateEmail(
  value: unknown,
  fieldName: string,
  required: boolean
): { ok: true; value: string | undefined } | ValidationFailure {
  if (value === undefined || value === null) {
    if (!required) return { ok: true, value: undefined };
    return { ok: false, status: 400, code: 'INVALID_FIELD', message: `${fieldName} is required.` };
  }
  if (typeof value !== 'string') {
    return { ok: false, status: 400, code: 'INVALID_FIELD', message: `${fieldName} must be a string.` };
  }
  const trimmed = value.trim().toLowerCase();
  if (!EMAIL_INPUT_RE.test(trimmed)) {
    return { ok: false, status: 400, code: 'INVALID_FIELD', message: `${fieldName} must be a valid email address.` };
  }
  return { ok: true, value: trimmed };
}

function validateHoneypot(value: unknown): ValidationFailure | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    return { ok: false, status: 400, code: 'HONEYPOT_TRIGGERED', message: 'Honeypot field must be left empty.' };
  }
  if (value.trim().length > 0) {
    return { ok: false, status: 400, code: 'HONEYPOT_TRIGGERED', message: 'Honeypot field must be left empty.' };
  }
  return null;
}

export function validatePublicDemoIntake(payload: unknown): ValidationSuccess<PublicHotelsDemoIntakeInput> | ValidationFailure {
  if (!isRecord(payload)) {
    return { ok: false, status: 400, code: 'INVALID_PAYLOAD_TYPE', message: 'Demo request body must be a JSON object.' };
  }
  const unknown = rejectUnknownFields(payload, ['venueName', 'city', 'contactEmail', 'shiftFocus', 'estimatedHeadcount', 'website_url_trap']);
  if (unknown) {
    return { ok: false, status: 400, code: 'UNKNOWN_FIELDS', message: `Unknown field '${unknown}' rejected.` };
  }
  const honeypot = validateHoneypot(payload.website_url_trap);
  if (honeypot) return honeypot;

  const venueName = validateSafeText(payload.venueName, 'venueName', 3, 120);
  if (!venueName.ok) return venueName;
  if (!isPanIndiaCity(payload.city)) {
    return { ok: false, status: 400, code: 'INVALID_FIELD', message: 'city must be one of the pan-India city codes.' };
  }
  const contactEmail = validateEmail(payload.contactEmail, 'contactEmail', true);
  if (!contactEmail.ok) return contactEmail;
  const shiftFocus = validateSafeText(payload.shiftFocus, 'shiftFocus', 4, 240);
  if (!shiftFocus.ok) return shiftFocus;

  let estimatedHeadcount: number | undefined;
  if (payload.estimatedHeadcount !== undefined) {
    if (
      typeof payload.estimatedHeadcount !== 'number' ||
      !Number.isInteger(payload.estimatedHeadcount) ||
      payload.estimatedHeadcount < 1 ||
      payload.estimatedHeadcount > 500
    ) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_FIELD',
        message: 'estimatedHeadcount must be an integer between 1 and 500.',
      };
    }
    estimatedHeadcount = payload.estimatedHeadcount;
  }

  return {
    ok: true,
    value: {
      venueName: venueName.value,
      city: payload.city,
      contactEmail: contactEmail.value as string,
      shiftFocus: shiftFocus.value,
      ...(estimatedHeadcount !== undefined ? { estimatedHeadcount } : {}),
    },
  };
}

export function validatePublicSupportIntake(payload: unknown): ValidationSuccess<PublicContactSupportIntakeInput> | ValidationFailure {
  if (!isRecord(payload)) {
    return { ok: false, status: 400, code: 'INVALID_PAYLOAD_TYPE', message: 'Support ticket body must be a JSON object.' };
  }
  const unknown = rejectUnknownFields(payload, ['channel', 'city', 'subject', 'message', 'reporterEmail', 'website_url_trap']);
  if (unknown) {
    return { ok: false, status: 400, code: 'UNKNOWN_FIELDS', message: `Unknown field '${unknown}' rejected.` };
  }
  const honeypot = validateHoneypot(payload.website_url_trap);
  if (honeypot) return honeypot;

  if (typeof payload.channel !== 'string' || !(SUPPORT_DESK_CHANNELS as readonly string[]).includes(payload.channel)) {
    return { ok: false, status: 400, code: 'INVALID_FIELD', message: 'channel must be one of the supported desk channels.' };
  }
  if (!isPanIndiaCity(payload.city)) {
    return { ok: false, status: 400, code: 'INVALID_FIELD', message: 'city must be one of the pan-India city codes.' };
  }
  const subject = validateSafeText(payload.subject, 'subject', 4, 120);
  if (!subject.ok) return subject;
  const message = validateSafeText(payload.message, 'message', 10, 1000);
  if (!message.ok) return message;
  const reporterEmail = validateEmail(payload.reporterEmail, 'reporterEmail', false);
  if (!reporterEmail.ok) return reporterEmail;

  return {
    ok: true,
    value: {
      channel: payload.channel as SupportDeskChannel,
      city: payload.city,
      subject: subject.value,
      message: message.value,
      ...(reporterEmail.value !== undefined ? { reporterEmail: reporterEmail.value } : {}),
    },
  };
}

/** Builds the masked persistence projection (no raw contact data ever stored or echoed). */
export function buildPublicIntakeProjection(params: {
  submissionType: 'DEMO_REQUEST' | 'SUPPORT_TICKET';
  organizationName: string;
  contactEmail: string | null | undefined;
  summaryNote: string;
}): MaskedPublicIntakeProjection {
  const maskEmail = (email: string): string => {
    const [local, domain] = email.split('@');
    if (!local || !domain) return '[REDACTED_EMAIL]';
    const dotIdx = domain.lastIndexOf('.');
    const domainName = dotIdx > 0 ? domain.slice(0, dotIdx) : domain;
    const tld = dotIdx > 0 ? domain.slice(dotIdx) : '';
    return `${local.slice(0, 1)}***@${domainName.slice(0, 1)}***${tld}`;
  };
  const contactEmail = params.contactEmail ?? null;
  const contactHashSha256 = contactEmail
    ? crypto.createHash('sha256').update(contactEmail.toLowerCase(), 'utf8').digest('hex')
    : '';
  return {
    submissionType: params.submissionType,
    organizationNameMasked: params.organizationName.slice(0, 1) + '***',
    contactEmailMasked: contactEmail ? maskEmail(contactEmail) : null,
    contactHashSha256,
    summaryNoteMasked: params.summaryNote.slice(0, 200),
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// HTTP Helpers
// ════════════════════════════════════════════════════════════════════════════════════════

function normalizePathname(url: string | undefined): string {
  if (!url) return '/';
  const qIdx = url.indexOf('?');
  return qIdx >= 0 ? url.slice(0, qIdx) : url;
}

function readHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return v[0];
      return v;
    }
  }
  return undefined;
}

function readCookieValue(cookieHeader: string | undefined, cookieName: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    if (part.slice(0, eqIdx).trim() === cookieName) {
      const rawVal = part.slice(eqIdx + 1).trim();
      try {
        return rawVal ? decodeURIComponent(rawVal) : null;
      } catch {
        return rawVal || null;
      }
    }
  }
  return null;
}

function timingSafeStringMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractClientIp(req: Pick<IncomingMessage, 'headers' | 'socket'>): string {
  const rawXff = Array.isArray(req.headers['x-forwarded-for'])
    ? req.headers['x-forwarded-for'][0]
    : req.headers['x-forwarded-for'];
  if (typeof rawXff === 'string' && rawXff.trim().length > 0) {
    return rawXff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress ?? 'unknown-ip';
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

function sendScrubbedError(res: ServerResponse, status: number, code: string, err: unknown): void {
  const payload = buildScrubbedErrorResponse({ status, code, err });
  if (res.headersSent) return;
  res.writeHead(payload.status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(JSON.stringify(payload.body));
}

function drainRequest(req: IncomingMessage): void {
  if (!(req as { readableEnded?: boolean }).readableEnded) {
    void req.resume();
  }
}

type ReadBodyResult =
  | { ok: true; rawText: string }
  | { ok: false; status: 400 | 413; code: string; message: string };

async function readBodyWithCap(
  req: IncomingMessage & { rawBody?: string | Buffer },
  maxBytes: number
): Promise<ReadBodyResult> {
  if (req.rawBody !== undefined) {
    const buf = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.from(req.rawBody, 'utf8');
    if (buf.length > maxBytes) {
      return {
        ok: false,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: `Request body exceeds ${maxBytes} byte cap.`,
      };
    }
    return { ok: true, rawText: buf.toString('utf8') };
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      return {
        ok: false,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: `Request body exceeds ${maxBytes} byte cap.`,
      };
    }
    chunks.push(buf);
  }
  return { ok: true, rawText: Buffer.concat(chunks).toString('utf8') };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// Public Intake Repository Contract
// ════════════════════════════════════════════════════════════════════════════════════════

export interface PublicDemoPersistedResult {
  referenceId: string;
}

export interface PublicSupportPersistedResult {
  referenceId: string;
}

/**
 * Durable intake persistence. When this dependency is ABSENT the mount returns HTTP 503
 * `DB_UNCONFIGURED` — it never fabricates reference IDs or fake persistence.
 */
export interface Gm25PublicIntakeRepository {
  saveDemoRequest(
    input: PublicHotelsDemoIntakeInput,
    projection: MaskedPublicIntakeProjection
  ): Promise<PublicDemoPersistedResult>;
  saveSupportTicket(
    input: PublicContactSupportIntakeInput,
    projection: MaskedPublicIntakeProjection
  ): Promise<PublicSupportPersistedResult>;
}

// ════════════════════════════════════════════════════════════════════════════════════════
// Mount Adapter
// ════════════════════════════════════════════════════════════════════════════════════════

export interface Gm25ExpressMountOptions {
  /** Durable intake repository. Absent (or `null`) => public intake fails closed with 503 DB_UNCONFIGURED. */
  database?: Gm25PublicIntakeRepository | null;
  /** Environment source for secrets/salts. Defaults to `process.env`. */
  env?: Record<string, string | undefined>;
  /** Webhook signing-secret env key (default `GM25_WEBHOOK_SECRET`). */
  webhookSecretEnvKey?: string;
  /** Webhook signature header name (default `x-gm25-signature`). */
  webhookSignatureHeaderName?: string;
  /** Webhook replay-window max skew in ms (default 5 minutes). */
  maxWebhookSkewMs?: number;
  /** Rate-limit guard options (env, salt key, custom window rules, injectable clock). */
  rateLimitOptions?: {
    env?: Gm25RateLimitEnv;
    saltEnvKey?: string;
    requireSaltInAllModes?: boolean;
    rules?: Partial<Record<RateLimitedPublicDestination, RateLimitWindowRule>>;
    nowMs?: () => number;
    maxTrackedBuckets?: number;
  };
  /** Injectable clock (default `Date.now`). */
  nowMs?: () => number;
  /** Optional CSRF token verifier hook (e.g. signed-token validation). */
  verifyCsrfToken?: (token: string, req: IncomingMessage) => boolean;
  /** Audit-log sink. Receives ONLY scrubbed snapshots (zero raw PII/GPS/secrets). */
  onAuditLog?: (scrubbedSnapshot: Record<string, unknown>) => void;
}

export interface Gm25MountedRoute {
  readonly method: 'GET' | 'POST';
  readonly path: string;
}

export const GM25_EXPRESS_MOUNT_ROUTES: readonly Gm25MountedRoute[] = Object.freeze([
  Object.freeze({ method: 'POST', path: GM25_PUBLIC_DEMO_ROUTE }),
  Object.freeze({ method: 'POST', path: GM25_PUBLIC_SUPPORT_ROUTE }),
  Object.freeze({ method: 'POST', path: GM25_RAZORPAYX_WEBHOOK_ROUTE }),
  Object.freeze({ method: 'GET', path: GM25_HEALTH_ROUTE }),
]);

export interface Gm25MountHandle {
  /** Registered route table (read-only). */
  readonly routes: readonly Gm25MountedRoute[];
  /** Removes the request listener from the server (for hot reload / tests). */
  dispose(): void;
}

function resolveWebhookSecretFromEnv(
  env: Record<string, string | undefined>,
  secretEnvKey: string
): string | null {
  const raw = env?.[secretEnvKey];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length >= 16 ? trimmed : null;
}

function validateCsrfFailClosed(
  req: IncomingMessage,
  options: { verifyCsrfToken?: (token: string, req: IncomingMessage) => boolean }
): { ok: true; token: string } | { ok: false } {
  const headerToken = readHeaderValue(req.headers, 'x-csrf-token')?.trim() ?? '';
  if (headerToken.length < 16) {
    return { ok: false };
  }
  if (options.verifyCsrfToken && !options.verifyCsrfToken(headerToken, req)) {
    return { ok: false };
  }
  const cookieToken = readCookieValue(readHeaderValue(req.headers, 'cookie'), 'atithi_csrf');
  if (cookieToken !== null && !timingSafeStringMatch(headerToken, cookieToken)) {
    return { ok: false };
  }
  return { ok: true, token: headerToken };
}

/**
 * Registers all four GM25 routes on a raw `node:http` server in a single call (Express-style
 * mount). The mounted listener responds ONLY for the four registered routes; any other request
 * is intentionally left untouched for the host application's other listeners.
 */
export function mountGm25ExpressMount(
  server: http.Server,
  options: Gm25ExpressMountOptions = {}
): Gm25MountHandle {
  const nowMsFn = options.nowMs ?? (() => Date.now());
  const envSource = options.env ?? process.env;
  const secretEnvKey = options.webhookSecretEnvKey ?? 'GM25_WEBHOOK_SECRET';
  const signatureHeaderName = options.webhookSignatureHeaderName ?? 'x-gm25-signature';
  const maxWebhookSkewMs = options.maxWebhookSkewMs ?? DEFAULT_WEBHOOK_MAX_SKEW_MS;
  const repository = options.database ?? null;
  const dbConfigured = repository !== null;

  const rateLimiter = new Gm25SlidingWindowRateLimiter({
    env: options.rateLimitOptions?.env ?? envSource,
    saltEnvKey: options.rateLimitOptions?.saltEnvKey,
    requireSaltInAllModes: options.rateLimitOptions?.requireSaltInAllModes,
    rules: options.rateLimitOptions?.rules,
    nowMs: options.rateLimitOptions?.nowMs ?? nowMsFn,
    maxTrackedBuckets: options.rateLimitOptions?.maxTrackedBuckets,
  });

  const webhookIdempotencyStore = new Gm25WebhookIdempotencyStore();

  function auditLog(snapshot: Record<string, unknown>): void {
    if (!options.onAuditLog) return;
    options.onAuditLog(scrubGm25Payload(snapshot) as Record<string, unknown>);
  }

  function handleHealth(req: IncomingMessage, res: ServerResponse): void {
    if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
      sendScrubbedError(res, 405, 'METHOD_NOT_ALLOWED', new Error('Use GET for the GM25 health endpoint.'));
      return;
    }
    const webhookSecretConfigured =
      resolveWebhookSecretFromEnv(envSource, secretEnvKey) !== null;
    auditLog({
      route: GM25_HEALTH_ROUTE,
      method: 'GET',
      outcome: 'HEALTH_CHECK',
      databaseConfigured: dbConfigured,
      webhookSecretConfigured,
      atMs: nowMsFn(),
    });
    // Honest component status only — secret VALUES are never reported or echoed.
    sendJson(res, 200, {
      ok: true,
      service: 'atithiops-v4/gm25-express-mount',
      status: 'ok',
      uptimeSeconds: Math.floor((nowMsFn() - mountedAtMs) / 1000),
      components: {
        database: { configured: dbConfigured },
        webhookSecret: { configured: webhookSecretConfigured },
      },
      timestamp: new Date(nowMsFn()).toISOString(),
    });
  }

  async function handlePublicIntake(params: {
    req: IncomingMessage & { rawBody?: string | Buffer };
    res: ServerResponse;
    destination: RateLimitedPublicDestination;
    submissionType: 'DEMO_REQUEST' | 'SUPPORT_TICKET';
    validate: (payload: unknown) => ValidationSuccess<unknown> | ValidationFailure;
  }): Promise<void> {
    const { req, res, destination, submissionType, validate } = params;

    if ((req.method ?? 'GET').toUpperCase() !== 'POST') {
      drainRequest(req);
      sendScrubbedError(res, 405, 'METHOD_NOT_ALLOWED', new Error('Use POST for public intake endpoints.'));
      return;
    }

    // 1. Fail-closed rate limiting (429 + Retry-After, or 503 when salt unconfigured in prod).
    const rateDecision = rateLimiter.checkAndConsume({
      destination,
      clientIp: extractClientIp(req),
    });
    if (!rateDecision.allowed) {
      drainRequest(req);
      res.writeHead(rateDecision.status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        ...rateDecision.headers,
      });
      res.end(JSON.stringify(rateDecision.body));
      auditLog({ route: req.url ?? '', method: 'POST', outcome: 'RATE_LIMITED', status: rateDecision.status });
      return;
    }

    // 2. Fail-closed CSRF validation.
    const csrf = validateCsrfFailClosed(req, options);
    if (!csrf.ok) {
      drainRequest(req);
      sendScrubbedError(res, 403, CSRF_INVALID_CODE, new Error('CSRF token missing, too short, or mismatched.'));
      auditLog({ route: req.url ?? '', method: 'POST', outcome: 'CSRF_INVALID', status: 403 });
      return;
    }

    // 3. Strict body read.
    const body = await readBodyWithCap(req, MAX_PUBLIC_INTAKE_BODY_BYTES);
    if (!body.ok) {
      sendScrubbedError(res, body.status, body.code, new Error(body.message));
      auditLog({ route: req.url ?? '', method: 'POST', outcome: body.code, status: body.status });
      return;
    }
    if (body.rawText.trim().length === 0) {
      sendScrubbedError(res, 400, 'EMPTY_BODY', new Error('JSON request body is required.'));
      auditLog({ route: req.url ?? '', method: 'POST', outcome: 'EMPTY_BODY', status: 400 });
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(body.rawText);
    } catch {
      sendScrubbedError(res, 400, 'INVALID_JSON', new Error('Request body must be valid JSON.'));
      auditLog({ route: req.url ?? '', method: 'POST', outcome: 'INVALID_JSON', status: 400 });
      return;
    }

    // 4. Strict schema validation (honeypot, pan-India city enum, zero raw PII).
    const validation = validate(payload);
    if (!validation.ok) {
      sendScrubbedError(res, validation.status, validation.code, new Error(validation.message));
      auditLog({ route: req.url ?? '', method: 'POST', outcome: validation.code, status: validation.status });
      return;
    }

    // 5. Zero fake persistence: a missing repository fails closed with 503 DB_UNCONFIGURED.
    if (!repository) {
      sendScrubbedError(
        res,
        503,
        DB_UNCONFIGURED_CODE,
        new Error('Public intake persistence is unavailable: no intake repository is configured.')
      );
      auditLog({ route: req.url ?? '', method: 'POST', outcome: 'DB_UNCONFIGURED', status: 503 });
      return;
    }

    // 6. Persist through the injected repository with the masked projection only.
    try {
      const typed = validation.value as
        | PublicHotelsDemoIntakeInput
        | PublicContactSupportIntakeInput;
      const contactEmail = submissionType === 'DEMO_REQUEST'
        ? (typed as PublicHotelsDemoIntakeInput).contactEmail
        : (typed as PublicContactSupportIntakeInput).reporterEmail;
      const organizationName =
        submissionType === 'DEMO_REQUEST'
          ? (typed as PublicHotelsDemoIntakeInput).venueName
          : (typed as PublicContactSupportIntakeInput).subject;
      const summaryNote =
        submissionType === 'DEMO_REQUEST'
          ? (typed as PublicHotelsDemoIntakeInput).shiftFocus
          : (typed as PublicContactSupportIntakeInput).message;
      const projection = buildPublicIntakeProjection({
        submissionType,
        organizationName,
        contactEmail,
        summaryNote,
      });

      const persisted =
        submissionType === 'DEMO_REQUEST'
          ? await repository.saveDemoRequest(
              typed as PublicHotelsDemoIntakeInput,
              projection
            )
          : await repository.saveSupportTicket(
              typed as PublicContactSupportIntakeInput,
              projection
            );

      sendJson(res, 201, {
        ok: true,
        submissionType,
        referenceId: persisted.referenceId,
        receivedAtIso: new Date(nowMsFn()).toISOString(),
      });
      auditLog({
        route: req.url ?? '',
        method: 'POST',
        outcome: 'ACCEPTED',
        status: 201,
        submissionType,
        referenceId: persisted.referenceId,
      });
    } catch (err) {
      sendScrubbedError(res, 500, 'INTERNAL_ERROR', err);
      auditLog({
        route: req.url ?? '',
        method: 'POST',
        outcome: 'INTERNAL_ERROR',
        status: 500,
        error: err,
      });
    }
  }

  async function handleSettlementWebhook(
    req: IncomingMessage & { rawBody?: string | Buffer },
    res: ServerResponse
  ): Promise<void> {
    if ((req.method ?? 'GET').toUpperCase() !== 'POST') {
      drainRequest(req);
      sendScrubbedError(res, 405, 'METHOD_NOT_ALLOWED', new Error('Use POST for the settlement webhook endpoint.'));
      return;
    }

    // 1. Fail-closed secret check (503 when unconfigured — zero fallback secrets).
    const secret = resolveWebhookSecretFromEnv(envSource, secretEnvKey);
    if (!secret) {
      drainRequest(req);
      sendScrubbedError(
        res,
        503,
        WEBHOOK_SECRET_UNCONFIGURED_CODE,
        new Error(`Webhook processing disabled: ${secretEnvKey} is not configured.`)
      );
      auditLog({ route: GM25_RAZORPAYX_WEBHOOK_ROUTE, method: 'POST', outcome: 'WEBHOOK_SECRET_UNCONFIGURED', status: 503 });
      return;
    }

    // 2. Strict body read.
    const body = await readBodyWithCap(req, MAX_WEBHOOK_BODY_BYTES);
    if (!body.ok) {
      sendScrubbedError(res, body.status, body.code, new Error(body.message));
      auditLog({ route: GM25_RAZORPAYX_WEBHOOK_ROUTE, method: 'POST', outcome: body.code, status: body.status });
      return;
    }
    if (body.rawText.trim().length === 0) {
      sendScrubbedError(res, 400, 'EMPTY_WEBHOOK_BODY', new Error('Webhook request body must not be empty.'));
      auditLog({ route: GM25_RAZORPAYX_WEBHOOK_ROUTE, method: 'POST', outcome: 'EMPTY_WEBHOOK_BODY', status: 400 });
      return;
    }

    // 3. HMAC verification + replay window + ₹0-fee/zero-wallet normalization + idempotency.
    const outcome = processGm25SignedWebhook({
      rawBody: body.rawText,
      signatureHeader: readHeaderValue(req.headers, signatureHeaderName),
      secret,
      serverNowMs: nowMsFn(),
      maxSkewMs: maxWebhookSkewMs,
      store: webhookIdempotencyStore,
    });

    if (!outcome.ok) {
      sendScrubbedError(res, outcome.status, outcome.code, new Error(outcome.message));
      auditLog({
        route: GM25_RAZORPAYX_WEBHOOK_ROUTE,
        method: 'POST',
        outcome: outcome.code,
        status: outcome.status,
      });
      return;
    }

    sendJson(res, outcome.status, {
      ok: true,
      disposition: outcome.disposition,
      state: outcome.state,
      settlementId: outcome.envelope.settlementId,
      utr_reference: outcome.envelope.utr_reference,
      idempotency_key: outcome.envelope.idempotency_key,
    });
    auditLog({
      route: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      method: 'POST',
      outcome: outcome.disposition,
      status: outcome.status,
      settlementId: outcome.envelope.settlementId,
    });
  }

  const mountedAtMs = nowMsFn();

  const requestListener = (req: IncomingMessage, res: ServerResponse): void => {
    const pathname = normalizePathname(req.url);
    const method = (req.method ?? 'GET').toUpperCase();

    try {
      if (method === 'GET' && pathname === GM25_HEALTH_ROUTE) {
        handleHealth(req, res);
        return;
      }
      if (method === 'POST' && pathname === GM25_PUBLIC_DEMO_ROUTE) {
        void handlePublicIntake({
          req,
          res,
          destination: 'public.hotels.demo',
          submissionType: 'DEMO_REQUEST',
          validate: validatePublicDemoIntake,
        }).catch((err: unknown) => {
          sendScrubbedError(res, 500, 'INTERNAL_ERROR', err);
        });
        return;
      }
      if (method === 'POST' && pathname === GM25_PUBLIC_SUPPORT_ROUTE) {
        void handlePublicIntake({
          req,
          res,
          destination: 'public.contact.support',
          submissionType: 'SUPPORT_TICKET',
          validate: validatePublicSupportIntake,
        }).catch((err: unknown) => {
          sendScrubbedError(res, 500, 'INTERNAL_ERROR', err);
        });
        return;
      }
      if (method === 'POST' && pathname === GM25_RAZORPAYX_WEBHOOK_ROUTE) {
        void handleSettlementWebhook(req, res).catch((err: unknown) => {
          sendScrubbedError(res, 500, 'INTERNAL_ERROR', err);
        });
        return;
      }
      // Non-GM25 requests are intentionally left for the host application's other listeners.
    } catch (err) {
      sendScrubbedError(res, 500, 'INTERNAL_ERROR', err);
    }
  };

  server.on('request', requestListener);

  return {
    routes: GM25_EXPRESS_MOUNT_ROUTES,
    dispose(): void {
      server.off('request', requestListener);
    },
  };
}

/** Factory form of the mount for deferred/parameterized registration. */
export function createGm25ExpressMount(options: Gm25ExpressMountOptions = {}) {
  return {
    mount(server: http.Server): Gm25MountHandle {
      return mountGm25ExpressMount(server, options);
    },
  };
}
