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

export type PublicIntakeBodyMeasure =
  | { ok: true; bytes: number }
  | { ok: false; reason: 'TOO_LARGE' | 'UNSERIALIZABLE' };

/**
 * Does JSON.stringify() emit this value, or drop it (undefined / function / symbol)?
 * Array slots are not dropped - they become `null` - so callers need both answers; see jsonNullBytes.
 */
const JSON_NULL_BYTES = 4;

function jsonEmitsMember(value: unknown): boolean {
  const kind = typeof value;
  return kind !== 'undefined' && kind !== 'function' && kind !== 'symbol';
}

/**
 * Exact UTF-8 size of the JSON serialization of an already-parsed body, measured against `maxBytes`.
 *
 * Why this exists: readJsonBodyStrict() used to return early when req.body was already set, so the
 * MAX_PUBLIC_INTAKE_BODY_BYTES cap applied only to `req.rawBody` and to the stream this function reads
 * itself - any upstream parser (Express body-parser, a gateway that re-serializes, a dev harness) could
 * hand the intake handlers an unbounded object. The first attempt at mirroring the cap walked the
 * structure counting JS `.length`, which is UTF-16 code units, not UTF-8 bytes: ChatGPT Researcher
 * reproduced a 9,177-byte UTF-8 payload counted as 3,190 "bytes" and accepted pre-parsed while the same
 * body arriving raw was correctly rejected with 413. Escape-heavy payloads (quotes, backslashes) were
 * undercounted the same way, and legal bodies just under the cap were over-counted into false 413s
 * because every member was charged a flat overhead.
 *
 * So this counts what the wire would actually carry: every leaf is sized with
 * Buffer.byteLength(JSON.stringify(leaf), 'utf8') - quotes, escapes and multibyte sequences included -
 * containers add their brackets plus one comma per EMITTED member, and undefined / function / symbol
 * members are not counted at all because JSON.stringify() drops the key (in arrays they become `null`,
 * which is counted at 4 bytes). The running total aborts as soon as it passes maxBytes, and members are
 * read lazily through Object.keys() rather than materializing Object.entries(), so a hostile object
 * cannot make this walk more work than the cap allows.
 *
 * `UNSERIALIZABLE` covers bodies that JSON.parse() could never have produced - NaN/Infinity (JSON has no
 * such literal), BigInt (JSON.stringify throws), or a throwing/recursive toJSON - and callers map it to
 * 400 INVALID_JSON rather than pretending the body was merely oversized.
 *
 * Throws if a property GETTER throws; the caller fails closed with 400 INVALID_JSON. Own enumerable
 * properties only, matching the Object.hasOwn() discipline the webhook path uses, so prototype keys can
 * never ride along.
 */
export function measurePublicIntakeBodyBytes(
  value: unknown,
  maxBytes: number,
  depth = 0
): PublicIntakeBodyMeasure {
  if (depth > MAX_PREPARSED_BODY_DEPTH) return { ok: false, reason: 'TOO_LARGE' };
  if (value === null) return JSON_NULL_BYTES <= maxBytes ? { ok: true, bytes: JSON_NULL_BYTES } : { ok: false, reason: 'TOO_LARGE' };

  const kind = typeof value;
  if (kind === 'string' || kind === 'number' || kind === 'boolean') {
    if (kind === 'number' && !Number.isFinite(value as number)) return { ok: false, reason: 'UNSERIALIZABLE' };
    const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
    return bytes > maxBytes ? { ok: false, reason: 'TOO_LARGE' } : { ok: true, bytes };
  }
  if (kind === 'bigint') return { ok: false, reason: 'UNSERIALIZABLE' };
  if (!jsonEmitsMember(value)) return { ok: true, bytes: 0 };

  const record = value as Record<string, unknown>;
  if (typeof record.toJSON === 'function') {
    // Date-like objects serialize through toJSON(), so measuring their own properties would undercount.
    return measurePublicIntakeBodyBytes(record.toJSON(), maxBytes, depth + 1);
  }

  if (Array.isArray(value)) {
    let total = 2;
    let emitted = 0;
    for (const item of value) {
      // JSON.stringify turns a dropped slot into `null` rather than removing it.
      const member = jsonEmitsMember(item)
        ? measurePublicIntakeBodyBytes(item, maxBytes, depth + 1)
        : { ok: true as const, bytes: JSON_NULL_BYTES };
      if (!member.ok) return member;
      emitted += 1;
      total += member.bytes + 1; // one separator per item, the last one dropped below
      if (total > maxBytes) return { ok: false, reason: 'TOO_LARGE' };
    }
    const bytes = emitted > 0 ? total - 1 : total;
    return bytes > maxBytes ? { ok: false, reason: 'TOO_LARGE' } : { ok: true, bytes };
  }

  if (kind === 'object') {
    let total = 2;
    let emitted = 0;
    for (const key of Object.keys(record)) {
      const child = record[key]; // lazy read: a throwing getter must surface to the caller
      if (!jsonEmitsMember(child)) continue; // JSON.stringify drops the key entirely
      const member = measurePublicIntakeBodyBytes(child, maxBytes, depth + 1);
      if (!member.ok) return member;
      emitted += 1;
      total += Buffer.byteLength(JSON.stringify(key), 'utf8') + 1 + member.bytes; // "key" + ':'
      if (total > maxBytes) return { ok: false, reason: 'TOO_LARGE' };
    }
    // JSON.stringify separates EMITTED members with a comma; dropped keys emit nothing, so the comma
    // count is (emitted - 1) and never the raw key count.
    const bytes = total + Math.max(0, emitted - 1);
    return bytes > maxBytes ? { ok: false, reason: 'TOO_LARGE' } : { ok: true, bytes };
  }

  return { ok: false, reason: 'UNSERIALIZABLE' };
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

/**
 * Header value with the array case preserved. Node folds duplicate headers into an array, and a request
 * that carries x-csrf-token twice is presenting two credentials at once - never silently take the first.
 */
function readHeaderRaw(req: Pick<IncomingMessage, 'headers'>, name: string): string | string[] | undefined {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(req.headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

/**
 * All occurrences of a cookie, plus how many there were.
 *
 * A Cookie header may repeat the same name (`atithi_csrf=A; atithi_csrf=B`). Taking the first occurrence
 * makes the double-submit comparison depend on parser ordering, and cookie-splitting/injection probes
 * exploit exactly that: one implementation sees A, another sees B. The CSRF check therefore refuses any
 * request that repeats the CSRF cookie instead of picking a winner.
 */
function readCookieValueOccurrences(
  cookieHeader: string | undefined,
  cookieName: string
): { value: string | null; count: number } {
  if (!cookieHeader) return { value: null, count: 0 };
  let value: string | null = null;
  let count = 0;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    if (part.slice(0, eqIdx).trim() !== cookieName) continue;
    count += 1;
    if (value !== null) continue;
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!rawVal) continue;
    try {
      value = decodeURIComponent(rawVal) || null;
    } catch {
      value = rawVal;
    }
  }
  return { value, count };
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
  // Order matters. req.rawBody is the exact byte sequence that was received, so whenever it exists it is
  // authoritative over req.body: a middleware that parses first would otherwise get a different (and
  // structurally estimated) verdict for the same request than the raw path, which is how an 8,191-byte
  // body could 413 on one path and a 9,161-byte escape-heavy body could slip through the other.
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
  } else if (req.body !== undefined && typeof req.body === 'object' && req.body !== null) {
    // Pre-parsed fast path. It used to be the cap-free path, so size it exactly - and against the
    // caller's maxBytes, not a hardcoded constant.
    let measured: PublicIntakeBodyMeasure;
    try {
      measured = measurePublicIntakeBodyBytes(req.body, maxBytes);
    } catch {
      // A property getter threw (or a toJSON() re-entered): the body cannot be represented as JSON, so it
      // is refused instead of being processed half-measured. Fail closed, never a 500.
      return {
        ok: false,
        status: 400,
        code: 'INVALID_JSON',
        message: 'Request body must be valid JSON.',
      };
    }
    if (!measured.ok && measured.reason === 'TOO_LARGE') {
      return {
        ok: false,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: `Request body exceeds ${maxBytes} byte cap.`,
      };
    }
    if (!measured.ok) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_JSON',
        message: 'Request body must be valid JSON.',
      };
    }
    return { ok: true, payload: req.body };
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
    const rawCsrfHeader = readHeaderRaw(req, 'x-csrf-token');
    if (Array.isArray(rawCsrfHeader)) {
      // Two credentials at once: there is no safe way to choose, so refuse.
      return { ok: false };
    }
    const headerToken = (rawCsrfHeader ?? '').trim();
    if (headerToken.length < 16) {
      return { ok: false };
    }

    if (options.verifyCsrfToken) {
      // A verifier is third-party code. If it throws, its answer is unknown, and an unknown answer to a
      // CSRF question must be a refusal - never a fall-through to the cookie comparison below.
      let verdict = false;
      try {
        verdict = options.verifyCsrfToken(headerToken, req);
      } catch {
        return { ok: false };
      }
      if (!verdict) {
        return { ok: false };
      }
    }

    const cookieHeader = readHeader(req, 'cookie');
    const csrfCookie = readCookieValueOccurrences(cookieHeader, 'atithi_csrf');
    if (csrfCookie.count > 1) {
      // Repeated CSRF cookie: which occurrence wins is implementation-defined, so none of them do.
      return { ok: false };
    }
    const cookieToken = csrfCookie.value;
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
