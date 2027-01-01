/**
 * Unified Zero-Dep Express & Node HTTP Security Middleware Composer.
 *
 * Composes AtithiOps V4 server security guards in strict fail-closed order:
 *   1. `correlationIdMiddleware` — validates/mints `X-Request-ID` & `X-Correlation-ID` (`./logger`).
 *   2. `csrfOriginMiddleware` — enforces same-origin & session-bound HMAC CSRF (`./cookieSession`) -> `403`.
 *   3. `rateLimitMiddleware` — bounded sliding-window rate limiter -> `429 RATE_LIMITED`.
 *   4. `securityHeadersMiddleware` — sets `X-Content-Type-Options: nosniff`, framing/referrer guards,
 *      and `Cache-Control: no-store` on auth & finance routes before passing to route handlers.
 *   5. `errorScrubberMiddleware` — catches downstream errors, scrubs DPDP PII & credentials
 *      via `./logger` (`redactDeep`) + `./v4PrivacyPiiShield` (`redactPii`), emits sanitized error logs,
 *      and returns fail-closed JSON without raw PII, secrets, or stack traces.
 *
 * Strictly zero external dependencies (`node:crypto`, `node:http`, and internal `./` guards only).
 * Strictly scoped to the 4 authenticated application roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`).
 */
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  extractSessionCookieFromRequest,
  hashCookieSessionToken,
  isStateChangingMethod,
  parseOriginAllowlist,
  validateSameOriginRequest,
  verifyCsrfToken,
} from './cookieSession';
import { redactDeep, resolveRequestId, sanitizeLogString } from './logger';
import { redactPii } from './v4PrivacyPiiShield';

export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 60;
export const DEFAULT_RATE_LIMIT_GLOBAL_MAX = 2_000;
export const DEFAULT_RATE_LIMIT_MAX_BUCKETS = 5_000;

export const DEFAULT_NO_STORE_ROUTE_PATTERNS: readonly RegExp[] = [
  /\/auth(?:\/|$)/i,
  /\/login(?:\/|$)/i,
  /\/logout(?:\/|$)/i,
  /\/mfa(?:\/|$)/i,
  /\/session(?:s)?(?:\/|$)/i,
  /\/payout(?:s)?(?:\/|$)/i,
  /\/settlement(?:s)?(?:\/|$)/i,
  /\/finance(?:-[a-z]+)?(?:\/|$)/i,
  /\/ledger(?:\/|$)/i,
  /\/wallet(?:\/|$)/i,
  /\/invoice(?:s)?(?:\/|$)/i,
  /\/accounting(?:-[a-z]+)?(?:\/|$)/i,
  /\/gst(?:\/|$)/i,
  /\/tds(?:\/|$)/i,
  /\/export(?:s)?(?:\/|$)/i,
  /\/admin(?:\/|$)/i,
];

export type SecurityMiddlewareStage =
  | 'correlationId'
  | 'csrfOrigin'
  | 'rateLimit'
  | 'securityHeaders'
  | 'errorScrubber';

export interface V4SecurityRequest extends IncomingMessage {
  requestId?: string;
  correlationId?: string;
  originalUrl?: string;
  path?: string;
  ip?: string;
  authSessionDigest?: string;
}

export interface V4SecurityResponse extends ServerResponse {
  locals?: Record<string, unknown>;
}

export type ExpressNextFunction = (err?: unknown) => void;

export type ExpressMiddleware = (
  req: V4SecurityRequest,
  res: V4SecurityResponse,
  next: ExpressNextFunction
) => void;

export type ExpressErrorMiddleware = (
  err: unknown,
  req: V4SecurityRequest,
  res: V4SecurityResponse,
  next: ExpressNextFunction
) => void;

export type AsyncRouteHandler = (
  req: V4SecurityRequest,
  res: V4SecurityResponse
) => void | Promise<void>;

export interface SlidingWindowRateLimitConfig {
  readonly windowMs?: number;
  readonly maxRequests?: number;
  readonly globalMaxRequests?: number;
  readonly maxBuckets?: number;
  readonly trustProxy?: boolean;
  readonly keyGenerator?: (req: V4SecurityRequest) => string;
  readonly state?: Map<string, number[]>;
  readonly globalTimestamps?: number[];
}

export interface SanitizedErrorLogEntry {
  readonly event: 'UNHANDLED_ROUTE_ERROR';
  readonly requestId: string;
  readonly correlationId: string;
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly code: string;
  readonly error: unknown;
}

export interface SecurityMiddlewareLogger {
  error: (obj: Record<string, unknown>, msg?: string) => void;
}

export interface V4SecurityMiddlewareBundleConfig {
  readonly nodeEnv?: string;
  readonly csrfSecret?: string;
  readonly allowedOrigins?: ReadonlySet<string> | string;
  readonly csrfExemptPaths?: readonly string[];
  readonly allowBearerWithoutOrigin?: boolean;
  readonly resolveSessionDigest?: (req: V4SecurityRequest) => string | null;
  readonly rateLimit?: SlidingWindowRateLimitConfig;
  readonly noStoreRoutePatterns?: readonly RegExp[];
  readonly alwaysNoStore?: boolean;
  readonly logger?: SecurityMiddlewareLogger;
  readonly onErrorLog?: (entry: SanitizedErrorLogEntry) => void;
  readonly onStage?: (stage: SecurityMiddlewareStage, req: V4SecurityRequest) => void;
  readonly nowMs?: () => number;
}

export interface V4SecurityMiddlewareBundle {
  readonly correlationIdMiddleware: ExpressMiddleware;
  readonly csrfOriginMiddleware: ExpressMiddleware;
  readonly rateLimitMiddleware: ExpressMiddleware;
  readonly securityHeadersMiddleware: ExpressMiddleware;
  readonly errorScrubberMiddleware: ExpressErrorMiddleware;
  readonly requestMiddlewares: readonly [
    ExpressMiddleware,
    ExpressMiddleware,
    ExpressMiddleware,
    ExpressMiddleware,
  ];
  readonly middleware: ExpressMiddleware;
  readonly handleHttpRequest: (
    req: V4SecurityRequest,
    res: V4SecurityResponse,
    routeHandler: AsyncRouteHandler
  ) => Promise<void>;
}

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/g;
const UNDERSCORE_SAFE_PAN_REGEX = /(?<![A-Za-z0-9])[A-Za-z]{5}\d{4}[A-Za-z](?![A-Za-z0-9])/g;
const STRICT_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getSingleHeader(req: IncomingMessage, headerName: string): string | undefined {
  const raw = req.headers[headerName.toLowerCase()];
  if (Array.isArray(raw)) {
    return raw[0];
  }
  return typeof raw === 'string' ? raw : undefined;
}

function getRequestPathname(req: V4SecurityRequest): string {
  const candidate = req.path ?? req.originalUrl ?? req.url ?? '/';
  const clean = candidate.replace(CONTROL_CHARS_REGEX, '');
  const qIdx = clean.indexOf('?');
  return qIdx >= 0 ? clean.slice(0, qIdx) : clean;
}

function hasSessionCookiePresent(req: IncomingMessage): boolean {
  const rawCookie = getSingleHeader(req, 'cookie');
  return typeof rawCookie === 'string' && rawCookie.includes('__Host-ao_session=');
}

function hasNonEmptyBearerAuth(req: IncomingMessage): boolean {
  const rawAuth = getSingleHeader(req, 'authorization');
  return typeof rawAuth === 'string' && /^Bearer\s+\S+/i.test(rawAuth.trim());
}

/**
 * Recursively scrubs DPDP PII (Indian mobiles, Aadhaar, PAN, UPI handles, GPS coordinates)
 * and credentials (Bearer/Basic tokens, cookies, Razorpay/provider keys, nested secrets)
 * from objects, arrays, Errors, and free-form strings.
 */
export function scrubDpdpErrorPayload<T>(value: T): T {
  const redactedByLogger = redactDeep(value);

  const deepPiiPass = (node: unknown, seen: WeakSet<object>): unknown => {
    if (typeof node === 'string') {
      if (STRICT_UUID_REGEX.test(node)) {
        return node;
      }
      const piiClean = redactPii(node).replace(UNDERSCORE_SAFE_PAN_REGEX, '[REDACTED_PAN]');
      return sanitizeLogString(piiClean);
    }
    if (node === null || node === undefined || typeof node !== 'object') {
      return node;
    }
    if (node instanceof Date || node instanceof RegExp) {
      return node;
    }
    if (seen.has(node as object)) {
      return '[Circular]';
    }
    seen.add(node as object);

    if (Array.isArray(node)) {
      return node.map((item) => deepPiiPass(item, seen));
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = deepPiiPass(v, seen);
    }
    return out;
  };

  return deepPiiPass(redactedByLogger, new WeakSet()) as T;
}

function shouldApplyNoStore(
  pathname: string,
  patterns: readonly RegExp[],
  alwaysNoStore: boolean
): boolean {
  if (alwaysNoStore) {
    return true;
  }
  return patterns.some((pattern) => pattern.test(pathname));
}

export function applyBaselineSecurityHeaders(
  req: V4SecurityRequest,
  res: V4SecurityResponse,
  options: {
    readonly patterns: readonly RegExp[];
    readonly alwaysNoStore: boolean;
  }
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  const pathname = getRequestPathname(req);
  if (shouldApplyNoStore(pathname, options.patterns, options.alwaysNoStore)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}

function sendFailClosedJson(
  req: V4SecurityRequest,
  res: V4SecurityResponse,
  status: number,
  body: Record<string, unknown>,
  headerPolicy: {
    readonly patterns: readonly RegExp[];
    readonly alwaysNoStore: boolean;
  }
): void {
  if (res.headersSent || res.writableEnded) {
    return;
  }
  applyBaselineSecurityHeaders(req, res, headerPolicy);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

interface NormalizedRateLimitOptions {
  readonly windowMs: number;
  readonly maxRequests: number;
  readonly globalMaxRequests: number;
  readonly maxBuckets: number;
  readonly trustProxy: boolean;
  readonly keyGenerator?: (req: V4SecurityRequest) => string;
  readonly state: Map<string, number[]>;
  readonly globalTimestamps: number[];
}

function normalizeRateLimitOptions(
  input: SlidingWindowRateLimitConfig = {}
): NormalizedRateLimitOptions {
  const windowMs = input.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const maxRequests = input.maxRequests ?? DEFAULT_RATE_LIMIT_MAX_REQUESTS;
  const globalMaxRequests = input.globalMaxRequests ?? DEFAULT_RATE_LIMIT_GLOBAL_MAX;
  const maxBuckets = input.maxBuckets ?? DEFAULT_RATE_LIMIT_MAX_BUCKETS;

  if (!Number.isSafeInteger(windowMs) || windowMs < 100 || windowMs > 3_600_000) {
    throw new Error('INVALID_RATE_LIMIT_WINDOW_MS');
  }
  if (!Number.isSafeInteger(maxRequests) || maxRequests < 1 || maxRequests > 100_000) {
    throw new Error('INVALID_RATE_LIMIT_MAX_REQUESTS');
  }
  if (!Number.isSafeInteger(globalMaxRequests) || globalMaxRequests < maxRequests) {
    throw new Error('INVALID_RATE_LIMIT_GLOBAL_MAX');
  }
  if (!Number.isSafeInteger(maxBuckets) || maxBuckets < 1 || maxBuckets > 100_000) {
    throw new Error('INVALID_RATE_LIMIT_MAX_BUCKETS');
  }

  return {
    windowMs,
    maxRequests,
    globalMaxRequests,
    maxBuckets,
    trustProxy: input.trustProxy ?? false,
    keyGenerator: input.keyGenerator,
    state: input.state ?? new Map<string, number[]>(),
    globalTimestamps: input.globalTimestamps ?? [],
  };
}

function defaultRateLimitKey(req: V4SecurityRequest, trustProxy: boolean): string {
  const rawXff = trustProxy ? getSingleHeader(req, 'x-forwarded-for') : undefined;
  const forwardedIp = rawXff?.split(',')[0]?.trim();
  const socketIp = req.ip ?? req.socket?.remoteAddress ?? 'local';
  const clientIp = (forwardedIp || socketIp).slice(0, 64);
  const rawPathname = getRequestPathname(req).slice(0, 96);
  // Hash key components so no session handle or query artifact is retained verbatim in rate maps.
  return crypto.createHash('sha256').update(`${clientIp}|${rawPathname}`, 'utf8').digest('hex').slice(0, 32);
}

function checkSlidingWindowRateLimit(
  opts: NormalizedRateLimitOptions,
  key: string,
  nowMs: number
):
  | { readonly allowed: true; readonly remaining: number; readonly resetAfterSec: number }
  | { readonly allowed: false; readonly retryAfterSec: number; readonly scope: 'KEY' | 'GLOBAL' | 'CAPACITY' } {
  const cutoff = nowMs - opts.windowMs;

  // 1. Global cap across all active buckets
  let writeIdx = 0;
  for (let i = 0; i < opts.globalTimestamps.length; i += 1) {
    if (opts.globalTimestamps[i] > cutoff) {
      opts.globalTimestamps[writeIdx] = opts.globalTimestamps[i];
      writeIdx += 1;
    }
  }
  opts.globalTimestamps.length = writeIdx;

  if (opts.globalTimestamps.length >= opts.globalMaxRequests) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((opts.globalTimestamps[0] + opts.windowMs - nowMs) / 1000)
    );
    return { allowed: false, retryAfterSec, scope: 'GLOBAL' };
  }

  // 2. Prune expired timestamps before checking bucket capacity
  for (const [bucketKey, timestamps] of opts.state) {
    const kept = timestamps.filter((ts) => ts > cutoff);
    if (kept.length === 0) {
      opts.state.delete(bucketKey);
    } else if (kept.length !== timestamps.length) {
      opts.state.set(bucketKey, kept);
    }
  }

  const bucket = (opts.state.get(key) ?? []).filter((ts) => ts > cutoff);
  if (bucket.length >= opts.maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket[0] + opts.windowMs - nowMs) / 1000));
    opts.state.set(key, bucket);
    return { allowed: false, retryAfterSec, scope: 'KEY' };
  }

  // 3. Enforce maxBuckets cap WITHOUT evicting active locked-out buckets
  if (!opts.state.has(key) && opts.state.size >= opts.maxBuckets) {
    let earliestResetMs = Number.POSITIVE_INFINITY;
    for (const [, timestamps] of opts.state) {
      if (timestamps[0] < earliestResetMs) {
        earliestResetMs = timestamps[0];
      }
    }
    const retryAfterSec = Number.isFinite(earliestResetMs)
      ? Math.max(1, Math.ceil((earliestResetMs + opts.windowMs - nowMs) / 1000))
      : Math.max(1, Math.ceil(opts.windowMs / 1000));
    return { allowed: false, retryAfterSec, scope: 'CAPACITY' };
  }

  bucket.push(nowMs);
  opts.state.set(key, bucket);
  opts.globalTimestamps.push(nowMs);

  const remaining = Math.max(0, opts.maxRequests - bucket.length);
  const resetAfterSec = Math.max(1, Math.ceil((bucket[0] + opts.windowMs - nowMs) / 1000));
  return { allowed: true, remaining, resetAfterSec };
}

/**
 * Creates a unified zero-dep Express & Node HTTP security middleware bundle composing:
 * correlation ID -> CSRF/Origin guard -> sliding-window rate limiter -> fail-closed headers ->
 * DPDP PII-scrubbing error handler.
 */
export function createV4SecurityMiddlewareBundle(
  config: V4SecurityMiddlewareBundleConfig = {}
): V4SecurityMiddlewareBundle {
  const nodeEnv = config.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const csrfSecret = config.csrfSecret?.trim() ?? '';
  const allowedOrigins =
    typeof config.allowedOrigins === 'string'
      ? parseOriginAllowlist(config.allowedOrigins)
      : config.allowedOrigins;
  const csrfExemptPaths = new Set(config.csrfExemptPaths ?? []);
  const allowBearerWithoutOrigin = config.allowBearerWithoutOrigin ?? true;
  const noStorePatterns = config.noStoreRoutePatterns ?? DEFAULT_NO_STORE_ROUTE_PATTERNS;
  const alwaysNoStore = config.alwaysNoStore ?? false;
  const rateLimitOpts = normalizeRateLimitOptions(config.rateLimit);
  const nowFn = config.nowMs ?? (() => Date.now());

  const headerPolicy = {
    patterns: noStorePatterns,
    alwaysNoStore,
  };

  const resolveDigest = (req: V4SecurityRequest): string | null => {
    if (config.resolveSessionDigest) {
      return config.resolveSessionDigest(req);
    }
    if (typeof req.authSessionDigest === 'string' && /^[0-9a-f]{64}$/i.test(req.authSessionDigest)) {
      return req.authSessionDigest.toLowerCase();
    }
    const rawCookieToken = extractSessionCookieFromRequest(req);
    return rawCookieToken ? hashCookieSessionToken(rawCookieToken) : null;
  };

  const readAssignedReqId = (req: V4SecurityRequest): string | undefined => {
    const rawId = (req as unknown as { id?: unknown }).id;
    return typeof rawId === 'string' ? rawId : req.requestId;
  };

  const correlationIdMiddleware: ExpressMiddleware = (req, res, next) => {
    config.onStage?.('correlationId', req);
    const inbound =
      readAssignedReqId(req) ??
      getSingleHeader(req, 'x-request-id') ??
      getSingleHeader(req, 'x-correlation-id');
    const requestId = resolveRequestId(inbound);
    (req as unknown as { id: string }).id = requestId;
    req.requestId = requestId;
    req.correlationId = requestId;
    if (typeof res.setHeader === 'function' && !res.headersSent) {
      res.setHeader('X-Request-ID', requestId);
      res.setHeader('X-Correlation-ID', requestId);
    }
    next();
  };

  const csrfOriginMiddleware: ExpressMiddleware = (req, res, next) => {
    config.onStage?.('csrfOrigin', req);
    if (!isStateChangingMethod(req.method)) {
      next();
      return;
    }

    const pathname = getRequestPathname(req);
    for (const exemptPrefix of csrfExemptPaths) {
      if (pathname === exemptPrefix || pathname.startsWith(exemptPrefix)) {
        next();
        return;
      }
    }

    const hasCookie = hasSessionCookiePresent(req) || Boolean(req.authSessionDigest);
    const hasBearer = hasNonEmptyBearerAuth(req);
    const hasOriginMetadata =
      getSingleHeader(req, 'origin') !== undefined ||
      getSingleHeader(req, 'referer') !== undefined ||
      getSingleHeader(req, 'sec-fetch-site') !== undefined;

    // Non-cookie server-to-server Bearer calls without browser Origin/Referer headers may bypass
    // browser Origin/CSRF checks if explicitly permitted. Any browser Origin/Sec-Fetch-Site is always validated.
    const isPureBearerServerCall = allowBearerWithoutOrigin && hasBearer && !hasCookie && !hasOriginMetadata;
    if (isPureBearerServerCall) {
      next();
      return;
    }

    const originCheck = validateSameOriginRequest(req, {
      nodeEnv,
      allowedOrigins,
    });
    if (!originCheck.ok) {
      sendFailClosedJson(
        req,
        res,
        403,
        {
          error: 'ORIGIN_FORBIDDEN',
          code: 'ORIGIN_FORBIDDEN',
          requestId: readAssignedReqId(req) ?? null,
        },
        headerPolicy
      );
      return;
    }

    // State-changing browser requests without Bearer must present a valid session-bound X-CSRF-Token.
    if (hasCookie || !hasBearer) {
      const sessionDigest = resolveDigest(req);
      const csrfHeader = getSingleHeader(req, 'x-csrf-token');
      if (!sessionDigest || !csrfSecret || !verifyCsrfToken(csrfHeader, sessionDigest, csrfSecret)) {
        sendFailClosedJson(
          req,
          res,
          403,
          {
            error: 'CSRF_INVALID',
            code: 'CSRF_INVALID',
            requestId: readAssignedReqId(req) ?? null,
          },
          headerPolicy
        );
        return;
      }
    }

    next();
  };

  const rateLimitMiddleware: ExpressMiddleware = (req, res, next) => {
    config.onStage?.('rateLimit', req);
    const key = rateLimitOpts.keyGenerator
      ? rateLimitOpts.keyGenerator(req)
      : defaultRateLimitKey(req, rateLimitOpts.trustProxy);
    const verdict = checkSlidingWindowRateLimit(rateLimitOpts, key, nowFn());

    if (!res.headersSent) {
      res.setHeader('RateLimit-Limit', String(rateLimitOpts.maxRequests));
    }

    if (!verdict.allowed) {
      if (!res.headersSent) {
        res.setHeader('RateLimit-Remaining', '0');
        res.setHeader('RateLimit-Reset', String(verdict.retryAfterSec));
        res.setHeader('Retry-After', String(verdict.retryAfterSec));
      }
      sendFailClosedJson(
        req,
        res,
        429,
        {
          error: 'RATE_LIMITED',
          code: 'RATE_LIMITED',
          scope: verdict.scope,
          retryAfterSec: verdict.retryAfterSec,
          requestId: readAssignedReqId(req) ?? null,
        },
        headerPolicy
      );
      return;
    }

    if (!res.headersSent) {
      res.setHeader('RateLimit-Remaining', String(verdict.remaining));
      res.setHeader('RateLimit-Reset', String(verdict.resetAfterSec));
    }
    next();
  };

  const securityHeadersMiddleware: ExpressMiddleware = (req, res, next) => {
    config.onStage?.('securityHeaders', req);
    if (!res.headersSent) {
      applyBaselineSecurityHeaders(req, res, headerPolicy);
    }
    next();
  };

  const errorScrubberMiddleware: ExpressErrorMiddleware = (err, req, res, _next) => {
    config.onStage?.('errorScrubber', req);
    const requestId =
      readAssignedReqId(req) ?? resolveRequestId(getSingleHeader(req, 'x-request-id'));
    const correlationId = req.correlationId ?? requestId;
    if (!res.headersSent && typeof res.setHeader === 'function') {
      res.setHeader('X-Request-ID', requestId);
      res.setHeader('X-Correlation-ID', correlationId);
    }

    const rawStatus =
      err && typeof err === 'object' && 'status' in err
        ? (err as { status?: unknown }).status
        : undefined;
    const status =
      typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599
        ? rawStatus
        : 500;

    const rawCode =
      err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code
        : status >= 500
          ? 'INTERNAL_ERROR'
          : 'REQUEST_FAILED';

    const sanitizedCode = scrubDpdpErrorPayload(rawCode).slice(0, 64) || 'INTERNAL_ERROR';
    const scrubbedError = scrubDpdpErrorPayload(err);

    const logEntry: SanitizedErrorLogEntry = {
      event: 'UNHANDLED_ROUTE_ERROR',
      requestId,
      correlationId,
      method: req.method ?? 'GET',
      path: scrubDpdpErrorPayload(getRequestPathname(req)),
      status,
      code: sanitizedCode,
      error: scrubbedError,
    };

    config.onErrorLog?.(logEntry);
    config.logger?.error(logEntry as unknown as Record<string, unknown>, 'Request failed cleanly');

    sendFailClosedJson(
      req,
      res,
      status,
      {
        error: sanitizedCode,
        code: sanitizedCode,
        requestId,
        correlationId,
      },
      headerPolicy
    );
  };

  const requestMiddlewares: readonly [
    ExpressMiddleware,
    ExpressMiddleware,
    ExpressMiddleware,
    ExpressMiddleware,
  ] = [
    correlationIdMiddleware,
    csrfOriginMiddleware,
    rateLimitMiddleware,
    securityHeadersMiddleware,
  ];

  const middleware: ExpressMiddleware = (req, res, next) => {
    let idx = 0;
    const step: ExpressNextFunction = (err) => {
      if (err !== undefined && err !== null) {
        errorScrubberMiddleware(err, req, res, next);
        return;
      }
      if (res.writableEnded) {
        return;
      }
      if (idx >= requestMiddlewares.length) {
        next();
        return;
      }
      const current = requestMiddlewares[idx];
      idx += 1;
      try {
        current(req, res, step);
      } catch (thrown) {
        errorScrubberMiddleware(thrown, req, res, next);
      }
    };
    step();
  };

  const handleHttpRequest = async (
    req: V4SecurityRequest,
    res: V4SecurityResponse,
    routeHandler: AsyncRouteHandler
  ): Promise<void> => {
    await new Promise<void>((resolve) => {
      middleware(req, res, (err) => {
        if (err !== undefined && err !== null) {
          errorScrubberMiddleware(err, req, res, () => resolve());
          resolve();
          return;
        }
        Promise.resolve()
          .then(() => routeHandler(req, res))
          .then(() => resolve())
          .catch((routeErr) => {
            errorScrubberMiddleware(routeErr, req, res, () => resolve());
            resolve();
          });
      });

      // Resolve immediately if a guard short-circuited and ended the response cleanly.
      if (res.writableEnded) {
        resolve();
      }
    });
  };

  return {
    correlationIdMiddleware,
    csrfOriginMiddleware,
    rateLimitMiddleware,
    securityHeadersMiddleware,
    errorScrubberMiddleware,
    requestMiddlewares,
    middleware,
    handleHttpRequest,
  };
}
