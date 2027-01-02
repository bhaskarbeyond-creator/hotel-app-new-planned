/**
 * AtithiOps V4 — GM25 Public Intake Route Handlers
 *   - POST /api/v1/public/demo-requests      (`public.hotels.demo`)
 *   - POST /api/v1/public/support-tickets    (`public.contact.support`)
 *
 * Security & Fail-Closed Guarantees:
 *   1. Sliding-window rate limiter -> explicit HTTP 429 + accurate `Retry-After` header;
 *      503 `RATE_LIMIT_SALT_UNCONFIGURED` in production if rate-limit salt is missing.
 *   2. Fail-closed CSRF validation -> explicit HTTP 403 `CSRF_INVALID` when header missing/invalid
 *      or mismatched against cookie/validator.
 *   3. Strict Zod validation, honeypot spam guard, pan-India city enum, and zero-PII enforcement.
 *   4. Explicit HTTP 503 `DB_UNCONFIGURED` when database/repository dependency is absent (zero fake persistence!).
 *   5. All logs and error responses pass through `gm25PiiScrubberMiddleware` (zero raw PII/GPS/token leaks).
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  validatePublicContactSupportIntake,
  validatePublicHotelsDemoIntake,
  type MaskedPublicIntakeProjection,
  type PublicContactSupportIntakeInput,
  type PublicHotelsDemoIntakeInput,
} from '../../src/domain/gm25/gm25PublicIntakeContract';
import {
  Gm25SlidingWindowRateLimiter,
  extractClientIpFromHeaders,
  type Gm25RateLimitGuardOptions,
} from './gm25RateLimitGuard';
import { createGm25PiiScrubberMiddleware } from './gm25PiiScrubberMiddleware';

export const GM25_PUBLIC_DEMO_ROUTE = '/api/v1/public/demo-requests' as const;
export const GM25_PUBLIC_SUPPORT_ROUTE = '/api/v1/public/support-tickets' as const;
export const MAX_PUBLIC_INTAKE_BODY_BYTES = 8192;

/**
 * Depth ceiling for the pre-parsed accounting below. The accepted payloads are flat form objects (a few
 * strings plus at most one nested selection), so anything deeper is either a crafted body or an upstream
 * middleware bug - and recursion is not a place to trust input.
 */
const MAX_PREPARSED_BODY_DEPTH = 3;

/**
 * Structural mirror of MAX_PUBLIC_INTAKE_BODY_BYTES for bodies that arrive already parsed.
 *
 * Why this exists: readJsonBodyStrict() returns early when req.body is already set, and that branch never
 * sees a byte count - the 8 KiB cap was enforced only on the `req.rawBody` branch and on the stream this
 * function reads itself. So any upstream body parser (Express body-parser, a gateway that parses and
 * re-serializes, a dev harness) could hand the intake handlers an unbounded object and silently disable
 * the cap. Bytes cannot be re-counted once parsed, so the same budget is accounted over the structure
 * instead: key names + string contents + fixed JSON punctuation, aborting as soon as the running total
 * passes the cap. Same limit, same units, one constant.
 *
 * Returns null when the value cannot fit inside the cap (too large, too deep, or not JSON-expressible at
 * all), else the accounted byte total. Own enumerable properties only - matching the Object.hasOwn()
 * discipline the webhook path uses - so prototype keys can never ride along.
 */
function measurePublicIntakeBodyBytes(value: unknown, depth: number): number | null {
  if (depth > MAX_PREPARSED_BODY_DEPTH) return null;
  if (value === null) return 4;
  const kind = typeof value;
  if (kind === 'string') return (value as string).length + 2;
  if (kind === 'number' || kind === 'boolean') return 8;
  if (Array.isArray(value)) {
    let total = 2;
    for (const item of value) {
      const itemBytes = measurePublicIntakeBodyBytes(item, depth + 1);
      if (itemBytes === null) return null;
      total += itemBytes + 1;
      if (total > MAX_PUBLIC_INTAKE_BODY_BYTES) return null;
    }
    return total;
  }
  if (kind === 'object') {
    let total = 2;
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      const nestedBytes = measurePublicIntakeBodyBytes(nested, depth + 1);
      if (nestedBytes === null) return null;
      total += key.length + nestedBytes + 5;
      if (total > MAX_PUBLIC_INTAKE_BODY_BYTES) return null;
    }
    return total;
  }
  return null;
}

export interface PublicDemoPersistedResult {
  referenceId: string;
}

export interface PublicSupportPersistedResult {
  referenceId: string;
}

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

export interface Gm25PublicIntakeRoutesOptions {
  repository?: Gm25PublicIntakeRepository | null;
  rateLimiter?: Gm25SlidingWindowRateLimiter;
  rateLimitOptions?: Gm25RateLimitGuardOptions;
  bucketSalt?: string;
  nowMs?: () => number;
  verifyCsrfToken?: (token: string, req: IncomingMessage) => boolean;
  onAuditLog?: (scrubbedSnapshot: Record<string, unknown>) => void;
}

function normalizePathname(url: string | undefined): string {
  if (!url) return '/';
  const qIdx = url.indexOf('?');
  return qIdx >= 0 ? url.slice(0, qIdx) : url;
}

function readHeader(req: Pick<IncomingMessage, 'headers'>, name: string): string | undefined {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(req.headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function readCookieValue(cookieHeader: string | undefined, cookieName: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name === cookieName) {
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
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

async function readJsonBodyStrict(
  req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
  maxBytes = MAX_PUBLIC_INTAKE_BODY_BYTES
): Promise<{ ok: true; payload: unknown } | { ok: false; status: 400 | 413; code: string; message: string }> {
  if (req.body !== undefined && typeof req.body === 'object' && req.body !== null) {
    // Pre-parsed fast path. It used to be the cap-free path: size-bound it exactly like the raw branches.
    if (measurePublicIntakeBodyBytes(req.body, 0) === null) {
      return {
        ok: false,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: `Request body exceeds ${maxBytes} byte cap.`,
      };
    }
    return { ok: true, payload: req.body };
  }

  let rawText = '';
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
    rawText = buf.toString('utf8');
  } else {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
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
    rawText = Buffer.concat(chunks).toString('utf8');
  }

  if (rawText.trim().length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_BODY',
      message: 'JSON request body is required.',
    };
  }

  try {
    return { ok: true, payload: JSON.parse(rawText) };
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_JSON',
      message: 'Request body must be valid JSON.',
    };
  }
}

export function createGm25PublicIntakeRoutes(options: Gm25PublicIntakeRoutesOptions = {}) {
  const nowMsFn = options.nowMs ?? (() => Date.now());
  const limiter =
    options.rateLimiter ??
    new Gm25SlidingWindowRateLimiter({
      ...options.rateLimitOptions,
      nowMs: nowMsFn,
    });
  const scrubber = createGm25PiiScrubberMiddleware({
    onAuditLog: options.onAuditLog,
  });

  /**
   * Double-submit CSRF check, fail-CLOSED.
   *
   * The header token is required, and when the double-submit cookie is present it must match that cookie
   * byte-for-byte in constant time. When the cookie is absent the only remaining authority is an injected
   * verifier; if that hook was not wired either there is nothing left to check the token against, so the
   * request is refused instead of being waved through on the strength of a 16-character guess. A CSRF guard
   * that returns true when its own dependency is missing is not a guard - and unlike the repository gate
   * (which degrades to a loud 503 DB_UNCONFIGURED), a skipped CSRF check produces a silent 201 that stores
   * attacker-chosen content as if it were a real enquiry.
   */
  function validateCsrfFailClosed(req: IncomingMessage): { ok: true; token: string } | { ok: false } {
    const headerToken = readHeader(req, 'x-csrf-token')?.trim() ?? '';
    if (headerToken.length < 16) {
      return { ok: false };
    }

    if (options.verifyCsrfToken && !options.verifyCsrfToken(headerToken, req)) {
      return { ok: false };
    }

    const cookieHeader = readHeader(req, 'cookie');
    const cookieToken = readCookieValue(cookieHeader, 'atithi_csrf');
    if (cookieToken === null && typeof options.verifyCsrfToken !== 'function') {
      // No cookie to compare against and no verifier to ask: fail closed.
      return { ok: false };
    }
    if (cookieToken !== null && !timingSafeStringMatch(headerToken, cookieToken)) {
      return { ok: false };
    }

    return { ok: true, token: headerToken };
  }

  async function handleDemoRequest(
    req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
    res: ServerResponse
  ): Promise<void> {
    if ((req.method ?? 'GET').toUpperCase() !== 'POST') {
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Use POST for demo requests.' });
      return;
    }

    const clientIp = extractClientIpFromHeaders(req);
    const rateDecision = limiter.checkAndConsume({
      destination: 'public.hotels.demo',
      clientIp,
    });
    if (!rateDecision.allowed) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_RATE_LIMITED',
        destination: 'public.hotels.demo',
        status: rateDecision.status,
      });
      sendJson(res, rateDecision.status, rateDecision.body, rateDecision.headers);
      return;
    }

    const csrfCheck = validateCsrfFailClosed(req);
    if (!csrfCheck.ok) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_CSRF_REJECTED',
        destination: 'public.hotels.demo',
        headers: req.headers,
      });
      sendJson(res, 403, {
        error: 'CSRF_INVALID',
        message: 'Missing or invalid X-CSRF-Token.',
      });
      return;
    }

    const bodyRead = await readJsonBodyStrict(req);
    if (!bodyRead.ok) {
      sendJson(res, bodyRead.status, {
        error: bodyRead.code,
        message: bodyRead.message,
      });
      return;
    }

    const validation = validatePublicHotelsDemoIntake({
      payload: bodyRead.payload,
      csrfToken: csrfCheck.token,
      clientIp,
      nowMs: nowMsFn(),
      bucketSalt: options.bucketSalt,
    });

    if (!validation.ok) {
      const scrubbedIssues = validation.issues ? scrubber.sanitizeLogRecord(validation.issues) : undefined;
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_DEMO_VALIDATION_FAILED',
        code: validation.code,
        issues: scrubbedIssues,
      });
      sendJson(res, validation.status, {
        error: validation.code,
        message: scrubber.sanitizeLogRecord(validation.message),
        ...(scrubbedIssues ? { issues: scrubbedIssues } : {}),
      });
      return;
    }

    if (!options.repository) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_DEMO_DB_UNCONFIGURED',
        projection: validation.maskedLogProjection,
      });
      sendJson(res, 503, {
        error: 'DB_UNCONFIGURED',
        message: 'Database persistence is unconfigured; walkthrough inquiry was not recorded.',
      });
      return;
    }

    try {
      const persisted = await options.repository.saveDemoRequest(
        validation.data,
        validation.maskedLogProjection
      );
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_DEMO_SAVED',
        referenceId: persisted.referenceId,
        projection: validation.maskedLogProjection,
      });
      sendJson(res, 201, {
        ok: true,
        destination: 'public.hotels.demo',
        referenceId: persisted.referenceId,
        maskedSummary: validation.maskedLogProjection,
      });
    } catch (err) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_DEMO_DB_ERROR',
        error: err,
        projection: validation.maskedLogProjection,
      });
      scrubber.sendScrubbedError(res, 500, 'DEMO_PERSISTENCE_FAILED', err);
    }
  }

  async function handleSupportTicket(
    req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
    res: ServerResponse
  ): Promise<void> {
    if ((req.method ?? 'GET').toUpperCase() !== 'POST') {
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Use POST for support tickets.' });
      return;
    }

    const clientIp = extractClientIpFromHeaders(req);
    const rateDecision = limiter.checkAndConsume({
      destination: 'public.contact.support',
      clientIp,
    });
    if (!rateDecision.allowed) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_RATE_LIMITED',
        destination: 'public.contact.support',
        status: rateDecision.status,
      });
      sendJson(res, rateDecision.status, rateDecision.body, rateDecision.headers);
      return;
    }

    const csrfCheck = validateCsrfFailClosed(req);
    if (!csrfCheck.ok) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_CSRF_REJECTED',
        destination: 'public.contact.support',
        headers: req.headers,
      });
      sendJson(res, 403, {
        error: 'CSRF_INVALID',
        message: 'Missing or invalid X-CSRF-Token.',
      });
      return;
    }

    const bodyRead = await readJsonBodyStrict(req);
    if (!bodyRead.ok) {
      sendJson(res, bodyRead.status, {
        error: bodyRead.code,
        message: bodyRead.message,
      });
      return;
    }

    const validation = validatePublicContactSupportIntake({
      payload: bodyRead.payload,
      csrfToken: csrfCheck.token,
      clientIp,
      nowMs: nowMsFn(),
      bucketSalt: options.bucketSalt,
    });

    if (!validation.ok) {
      const scrubbedIssues = validation.issues ? scrubber.sanitizeLogRecord(validation.issues) : undefined;
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_SUPPORT_VALIDATION_FAILED',
        code: validation.code,
        issues: scrubbedIssues,
      });
      sendJson(res, validation.status, {
        error: validation.code,
        message: scrubber.sanitizeLogRecord(validation.message),
        ...(scrubbedIssues ? { issues: scrubbedIssues } : {}),
      });
      return;
    }

    if (!options.repository) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_SUPPORT_DB_UNCONFIGURED',
        projection: validation.maskedLogProjection,
      });
      sendJson(res, 503, {
        error: 'DB_UNCONFIGURED',
        message: 'Database persistence is unconfigured; support ticket was not recorded.',
      });
      return;
    }

    try {
      const persisted = await options.repository.saveSupportTicket(
        validation.data,
        validation.maskedLogProjection
      );
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_SUPPORT_SAVED',
        referenceId: persisted.referenceId,
        projection: validation.maskedLogProjection,
      });
      sendJson(res, 201, {
        ok: true,
        destination: 'public.contact.support',
        referenceId: persisted.referenceId,
        maskedSummary: validation.maskedLogProjection,
      });
    } catch (err) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_PUBLIC_SUPPORT_DB_ERROR',
        error: err,
        projection: validation.maskedLogProjection,
      });
      scrubber.sendScrubbedError(res, 500, 'SUPPORT_PERSISTENCE_FAILED', err);
    }
  }

  async function handleRequest(
    req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
    res: ServerResponse
  ): Promise<boolean> {
    const pathname = normalizePathname(req.url);
    if (pathname === GM25_PUBLIC_DEMO_ROUTE) {
      await handleDemoRequest(req, res);
      return true;
    }
    if (pathname === GM25_PUBLIC_SUPPORT_ROUTE) {
      await handleSupportTicket(req, res);
      return true;
    }
    return false;
  }

  return {
    handleDemoRequest,
    handleSupportTicket,
    handleRequest,
  };
}
