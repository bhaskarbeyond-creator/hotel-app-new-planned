/**
 * AtithiOps V4 — Strict Cookie-Mutation CSRF & Origin Guard
 *
 * Security Invariants:
 *   1. Safe-method bypass ONLY for `GET`, `HEAD`, and `OPTIONS` (all state-changing
 *      and non-standard methods including `POST`, `PUT`, `PATCH`, `DELETE` are guarded).
 *   2. Exact `Origin` allowlist verification (`scheme://host[:port]`):
 *      - Zero wildcard `*` (throws on `*` / `*.` in allowlist configuration, and rejects `*` headers).
 *      - Rejects missing `Origin`, `"null"` origin, malformed URLs, embedded credentials,
 *        paths/queries, scheme downgrades, and spoofed domains/subdomains (e.g. `evil-atithiops.com`).
 *   3. `Sec-Fetch-Site` verification: blocks `cross-site`, `none`, or unrecognized fetch metadata
 *      (permits `same-origin` only unless explicitly configured).
 *   4. Double-submit CSRF token validation (`atithi_csrf` cookie vs `x-csrf-token` header)
 *      verified via constant-time `crypto.timingSafeEqual` safely across arbitrary lengths.
 *   5. Explicit fail-closed outcomes: `403 ORIGIN_FORBIDDEN` or `403 CSRF_REJECTED`.
 */

import crypto from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';

export const SAFE_IDEMPOTENT_METHODS = Object.freeze(['GET', 'HEAD', 'OPTIONS'] as const);
const SAFE_METHOD_SET = new Set<string>(SAFE_IDEMPOTENT_METHODS);

export const DEFAULT_CSRF_COOKIE_NAME = 'atithi_csrf' as const;
export const DEFAULT_CSRF_HEADER_NAME = 'x-csrf-token' as const;
export const DEFAULT_MIN_CSRF_TOKEN_LENGTH = 16;
export const MAX_CSRF_TOKEN_LENGTH = 512;

const SAFE_CSRF_TOKEN_RE = /^[A-Za-z0-9._~+/-]{16,512}$/;
const CONTROL_CHAR_RE = /[\r\n\0\x00-\x1f\x7f]/;

export type CsrfOriginRejectionCode = 'ORIGIN_FORBIDDEN' | 'CSRF_REJECTED';

export interface CsrfOriginGuardRequest {
  readonly method?: string;
  readonly headers: IncomingHttpHeaders | Readonly<Record<string, string | string[] | undefined>>;
}

export interface CsrfOriginGuardOptions {
  /** Exact allowed origins (e.g. `https://app.atithiops.com`). Wildcards (`*`) forbidden. */
  readonly allowedOrigins: readonly string[] | ReadonlySet<string>;
  /** Cookie name carrying the double-submit CSRF token (default: `atithi_csrf`). */
  readonly cookieName?: string;
  /** Request header carrying the double-submit CSRF token (default: `x-csrf-token`). */
  readonly headerName?: string;
  /** Minimum accepted CSRF token length in chars (default: `16`). */
  readonly minTokenLength?: number;
  /**
   * Optional allowlist of `Sec-Fetch-Site` values considered safe (default: `['same-origin']`).
   * Never permits `'cross-site'` or `'none'`.
   */
  readonly allowedSecFetchSites?: readonly ('same-origin' | 'same-site')[];
}

export type CsrfOriginCheckResult =
  | {
      readonly ok: true;
      readonly bypassed: boolean;
      readonly method: string;
      readonly origin: string | null;
    }
  | {
      readonly ok: false;
      readonly status: 403;
      readonly code: CsrfOriginRejectionCode;
      readonly reason: string;
      readonly method: string;
    };

function readHeaderValues(
  headers: CsrfOriginGuardRequest['headers'],
  targetName: string
): readonly string[] {
  if (!headers || typeof headers !== 'object') return [];
  const lower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== lower) continue;
    if (Array.isArray(v)) {
      return v.filter((item): item is string => typeof item === 'string');
    }
    if (typeof v === 'string') {
      return [v];
    }
  }
  return [];
}

function readSingleHeader(
  headers: CsrfOriginGuardRequest['headers'],
  targetName: string
): { present: boolean; multiple: boolean; value: string } {
  const vals = readHeaderValues(headers, targetName);
  if (vals.length === 0) {
    return { present: false, multiple: false, value: '' };
  }
  if (vals.length > 1) {
    return { present: true, multiple: true, value: vals[0] };
  }
  return { present: true, multiple: false, value: vals[0] };
}

/**
 * Validates and normalizes an exact origin string (`http://host[:port]` or `https://host[:port]`).
 * Rejects wildcards (`*`), `"null"`, paths, queries, fragments, and embedded credentials.
 */
export function normalizeExactOrigin(rawOrigin: unknown): string {
  if (typeof rawOrigin !== 'string') {
    throw new Error('INVALID_ORIGIN_TYPE');
  }
  const trimmed = rawOrigin.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error('EMPTY_OR_CONTROL_CHAR_ORIGIN');
  }
  if (trimmed === '*' || trimmed.includes('*')) {
    throw new Error('WILDCARD_ORIGIN_FORBIDDEN');
  }
  if (trimmed.toLowerCase() === 'null') {
    throw new Error('NULL_ORIGIN_FORBIDDEN');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('MALFORMED_ORIGIN_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('UNSUPPORTED_ORIGIN_PROTOCOL');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('ORIGIN_CREDENTIALS_FORBIDDEN');
  }
  if (parsed.origin === 'null' || parsed.origin.toLowerCase() !== trimmed.toLowerCase()) {
    // Reject origins containing trailing slash, path, query, or hash
    throw new Error('NON_CANONICAL_ORIGIN');
  }

  return parsed.origin.toLowerCase();
}

/**
 * Builds an exact origin allowlist Set. Throws immediately on `*` wildcard entries.
 */
export function parseExactOriginAllowlist(
  rawOrigins: readonly string[] | ReadonlySet<string> | string
): Set<string> {
  const items =
    typeof rawOrigins === 'string'
      ? rawOrigins.split(',').map((s) => s.trim()).filter(Boolean)
      : [...rawOrigins];

  const normalized = new Set<string>();
  for (const item of items) {
    normalized.add(normalizeExactOrigin(item));
  }
  return normalized;
}

/**
 * Extracts all values matching `cookieName` from a `Cookie` header.
 * Rejects duplicate cookie definitions to prevent cookie-tossing ambiguity.
 */
export function extractCsrfCookieToken(
  headers: CsrfOriginGuardRequest['headers'],
  cookieName: string = DEFAULT_CSRF_COOKIE_NAME
): { found: boolean; duplicate: boolean; value: string } {
  const cookieHeaders = readHeaderValues(headers, 'cookie');
  if (cookieHeaders.length === 0) {
    return { found: false, duplicate: false, value: '' };
  }

  const matched: string[] = [];
  for (const headerLine of cookieHeaders) {
    for (const part of headerLine.split(';')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = part.slice(0, eqIdx).trim();
      if (name !== cookieName) continue;
      let rawVal = part.slice(eqIdx + 1).trim();
      if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
        rawVal = rawVal.slice(1, -1);
      }
      matched.push(rawVal);
    }
  }

  if (matched.length === 0) {
    return { found: false, duplicate: false, value: '' };
  }
  if (matched.length > 1) {
    return { found: true, duplicate: true, value: matched[0] };
  }
  return { found: true, duplicate: false, value: matched[0] };
}

/**
 * Constant-time token comparison backed by `crypto.timingSafeEqual`.
 * Uses fixed 32-byte SHA-256 digests + byte-length verification so mismatched lengths
 * never throw `RangeError` and never short-circuit on prefix bytes.
 */
export function timingSafeCsrfTokenEqual(expected: unknown, provided: unknown): boolean {
  if (typeof expected !== 'string' || typeof provided !== 'string') {
    return false;
  }
  if (expected.length === 0 || provided.length === 0) {
    return false;
  }

  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const digestEqual = crypto.timingSafeEqual(expectedDigest, providedDigest);

  const expectedBytes = Buffer.from(expected, 'utf8');
  const providedBytes = Buffer.from(provided, 'utf8');
  if (expectedBytes.length !== providedBytes.length) {
    return false;
  }
  return digestEqual && crypto.timingSafeEqual(expectedBytes, providedBytes);
}

/**
 * Performs strict fail-closed Origin, Sec-Fetch-Site, and double-submit CSRF verification.
 */
export function verifyCsrfAndOrigin(
  req: CsrfOriginGuardRequest,
  options: CsrfOriginGuardOptions
): CsrfOriginCheckResult {
  const method = (req?.method ?? '').trim().toUpperCase();
  if (!method) {
    return {
      ok: false,
      status: 403,
      code: 'ORIGIN_FORBIDDEN',
      reason: 'Missing HTTP method on request.',
      method: '',
    };
  }

  // 1. Safe-method bypass ONLY for GET / HEAD / OPTIONS
  if (SAFE_METHOD_SET.has(method)) {
    return {
      ok: true,
      bypassed: true,
      method,
      origin: null,
    };
  }

  // 2. Validate allowlist strictly (fail closed if empty or contains wildcard *)
  let allowlist: Set<string>;
  try {
    allowlist = parseExactOriginAllowlist(options.allowedOrigins);
  } catch (err) {
    return {
      ok: false,
      status: 403,
      code: 'ORIGIN_FORBIDDEN',
      reason:
        err instanceof Error && err.message === 'WILDCARD_ORIGIN_FORBIDDEN'
          ? 'Wildcard "*" origins are strictly forbidden in CSRF allowlist.'
          : 'Invalid server Origin allowlist configuration.',
      method,
    };
  }

  if (allowlist.size === 0) {
    return {
      ok: false,
      status: 403,
      code: 'ORIGIN_FORBIDDEN',
      reason: 'Origin allowlist is empty; mutations fail closed.',
      method,
    };
  }

  // 3. Enforce strict Sec-Fetch-Site when present
  const allowedFetchSites = new Set<string>(
    (options.allowedSecFetchSites ?? ['same-origin']).filter(
      (s): s is 'same-origin' | 'same-site' => s === 'same-origin' || s === 'same-site'
    )
  );
  const secFetchSite = readSingleHeader(req.headers, 'sec-fetch-site');
  if (secFetchSite.multiple) {
    return {
      ok: false,
      status: 403,
      code: 'ORIGIN_FORBIDDEN',
      reason: 'Duplicate Sec-Fetch-Site headers are forbidden.',
      method,
    };
  }
  if (secFetchSite.present) {
    const normalizedSite = secFetchSite.value.trim().toLowerCase();
    if (!allowedFetchSites.has(normalizedSite)) {
      return {
        ok: false,
        status: 403,
        code: 'ORIGIN_FORBIDDEN',
        reason: `Blocked mutation with Sec-Fetch-Site "${normalizedSite || '(empty)'}".`,
        method,
      };
    }
  }

  // 4. Require explicit, canonical, exact-allowlisted Origin header (no missing, no "null", no "*")
  const originHeader = readSingleHeader(req.headers, 'origin');
  if (!originHeader.present || originHeader.value.trim() === '') {
    return {
      ok: false,
      status: 403,
      code: 'ORIGIN_FORBIDDEN',
      reason: 'Missing Origin header on state-changing request.',
      method,
    };
  }
  if (originHeader.multiple) {
    return {
      ok: false,
      status: 403,
      code: 'ORIGIN_FORBIDDEN',
      reason: 'Duplicate Origin headers are forbidden.',
      method,
    };
  }

  let normalizedOrigin: string;
  try {
    normalizedOrigin = normalizeExactOrigin(originHeader.value);
  } catch (err) {
    const codeMsg = err instanceof Error ? err.message : 'INVALID_ORIGIN';
    return {
      ok: false,
      status: 403,
      code: 'ORIGIN_FORBIDDEN',
      reason: `Rejected Origin header (${codeMsg}).`,
      method,
    };
  }

  if (!allowlist.has(normalizedOrigin)) {
    return {
      ok: false,
      status: 403,
      code: 'ORIGIN_FORBIDDEN',
      reason: `Origin "${normalizedOrigin}" is not in the exact allowlist.`,
      method,
    };
  }

  // 5. Enforce double-submit CSRF token match via constant-time timingSafeEqual
  const cookieName = options.cookieName ?? DEFAULT_CSRF_COOKIE_NAME;
  const headerName = options.headerName ?? DEFAULT_CSRF_HEADER_NAME;
  const minLength = Math.max(DEFAULT_MIN_CSRF_TOKEN_LENGTH, options.minTokenLength ?? DEFAULT_MIN_CSRF_TOKEN_LENGTH);

  const csrfCookie = extractCsrfCookieToken(req.headers, cookieName);
  if (!csrfCookie.found || !csrfCookie.value) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_REJECTED',
      reason: `Missing "${cookieName}" CSRF cookie on state-changing request.`,
      method,
    };
  }
  if (csrfCookie.duplicate) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_REJECTED',
      reason: `Duplicate "${cookieName}" cookies are forbidden.`,
      method,
    };
  }

  const csrfHeader = readSingleHeader(req.headers, headerName);
  if (!csrfHeader.present || csrfHeader.value.trim() === '') {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_REJECTED',
      reason: `Missing "${headerName}" CSRF header on state-changing request.`,
      method,
    };
  }
  if (csrfHeader.multiple) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_REJECTED',
      reason: `Duplicate "${headerName}" headers are forbidden.`,
      method,
    };
  }

  const cookieToken = csrfCookie.value.trim();
  const headerToken = csrfHeader.value.trim();

  if (
    cookieToken.length < minLength ||
    cookieToken.length > MAX_CSRF_TOKEN_LENGTH ||
    !SAFE_CSRF_TOKEN_RE.test(cookieToken) ||
    headerToken.length < minLength ||
    headerToken.length > MAX_CSRF_TOKEN_LENGTH ||
    !SAFE_CSRF_TOKEN_RE.test(headerToken)
  ) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_REJECTED',
      reason: 'CSRF token missing required length or character entropy.',
      method,
    };
  }

  if (!timingSafeCsrfTokenEqual(cookieToken, headerToken)) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_REJECTED',
      reason: 'Double-submit CSRF token mismatch.',
      method,
    };
  }

  return {
    ok: true,
    bypassed: false,
    method,
    origin: normalizedOrigin,
  };
}

/**
 * Generates a 32-byte URL-safe CSPRNG double-submit CSRF token.
 */
export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Builds an Express / Node HTTP middleware enforcing `verifyCsrfAndOrigin`.
 * Throws immediately on construction if `allowedOrigins` contains any `*` wildcard.
 */
export function createCsrfOriginMiddleware(options: CsrfOriginGuardOptions) {
  const allowlist = parseExactOriginAllowlist(options.allowedOrigins);
  if (allowlist.size === 0) {
    throw new Error('CSRF_ALLOWLIST_EMPTY');
  }

  return function csrfOriginGuardMiddleware(
    req: IncomingMessage | CsrfOriginGuardRequest,
    res: ServerResponse,
    next: () => void
  ): void {
    const result = verifyCsrfAndOrigin(req, { ...options, allowedOrigins: allowlist });
    if (result.ok) {
      next();
      return;
    }

    if (!res.headersSent) {
      res.writeHead(result.status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        Vary: 'Origin',
      });
      res.end(
        JSON.stringify({
          error: result.code,
          message: result.reason,
        })
      );
    }
  };
}
