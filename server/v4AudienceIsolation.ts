/**
 * AtithiOps V14.84 — Pack W10 Standalone Audience Isolation Contract
 *
 * Enforces strict token audience isolation between:
 *   - `'product-v1'` (Product API / Customer & Ops Portal routes)
 *   - `'engine-v1'`  (Internal Engine routes)
 *
 * Design invariants:
 *   - Fail closed (HTTP 401) on missing, malformed, non-string, or forged `aud` claims.
 *   - Explicit `401 AUDIENCE_MISMATCH` error envelope whenever cross-surface or forged audiences are presented.
 *   - Product session cookies (`__Host-ao_session`, `ao_session`) are unconditionally rejected on engine routes.
 *   - Standalone module: does not alter or weaken `server/auth.ts`.
 */

import type { IncomingMessage } from 'node:http';

export const PRODUCT_AUDIENCE = 'product-v1' as const;
export const ENGINE_AUDIENCE = 'engine-v1' as const;

export type TokenAudience = typeof PRODUCT_AUDIENCE | typeof ENGINE_AUDIENCE;

export const VALID_TOKEN_AUDIENCES: ReadonlySet<string> = new Set<TokenAudience>([
  PRODUCT_AUDIENCE,
  ENGINE_AUDIENCE,
]);

export const PRODUCT_SESSION_COOKIE_NAMES = ['__Host-ao_session', 'ao_session'] as const;

const PRODUCT_COOKIE_LOWER_MAP: ReadonlyMap<string, string> = new Map([
  ['__host-ao_session', '__Host-ao_session'],
  ['ao_session', 'ao_session'],
]);

export interface AudienceClaims {
  sub?: unknown;
  tenantId?: unknown;
  role?: unknown;
  aud?: unknown;
  audience?: unknown;
  typ?: unknown;
  jti?: unknown;
  iat?: unknown;
  exp?: unknown;
}

export interface AssertAudienceOptions {
  /**
   * Transitional flag permitting tokens with *absent* (`undefined`) `aud` only.
   * Present-but-mismatched, malformed, empty, or forged `aud` values are ALWAYS rejected.
   */
  allowLegacyFallback?: boolean;
}

export interface AudienceErrorEnvelope {
  error: 'AUDIENCE_MISMATCH' | 'UNAUTHORIZED';
  status: 401;
  message: string;
  expectedAudience: TokenAudience;
  actualAudience: string | null;
  rejectedCookies?: readonly string[];
}

export type AudienceGuardSuccess<T extends AudienceClaims = AudienceClaims> = {
  ok: true;
  status: 200;
  audience: TokenAudience;
  legacyFallbackUsed: boolean;
  claims: T;
};

export type AudienceGuardFailure = {
  ok: false;
  status: 401;
  error: 'AUDIENCE_MISMATCH' | 'UNAUTHORIZED';
  message: string;
  expectedAudience: TokenAudience;
  actualAudience: string | null;
  envelope: AudienceErrorEnvelope;
};

export type AudienceGuardResult<T extends AudienceClaims = AudienceClaims> =
  | AudienceGuardSuccess<T>
  | AudienceGuardFailure;

export type CookieHeaderSource =
  | Pick<IncomingMessage, 'headers'>
  | { headers?: { cookie?: string | string[] } }
  | string
  | null
  | undefined;

export type ProductCookieGuardResult =
  | { ok: true; status: 200 }
  | {
      ok: false;
      status: 401;
      error: 'AUDIENCE_MISMATCH';
      message: string;
      rejectedCookies: readonly string[];
      envelope: AudienceErrorEnvelope;
    };

function buildFailure(
  error: 'AUDIENCE_MISMATCH' | 'UNAUTHORIZED',
  expectedAudience: TokenAudience,
  actualAudience: string | null,
  message: string,
  rejectedCookies?: readonly string[]
): AudienceGuardFailure {
  const envelope: AudienceErrorEnvelope = {
    error,
    status: 401,
    message,
    expectedAudience,
    actualAudience,
    ...(rejectedCookies && rejectedCookies.length > 0 ? { rejectedCookies } : {}),
  };
  return {
    ok: false,
    status: 401,
    error,
    message,
    expectedAudience,
    actualAudience,
    envelope,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Strictly validates token audience claims against the expected surface (`'product-v1'` or `'engine-v1'`).
 * Fails closed with `401` on null claims, missing/malformed/non-string/forged `aud`, or cross-audience reuse.
 */
export function assertAudience<T extends AudienceClaims>(
  claims: T | null | undefined,
  expectedAud: TokenAudience,
  options: AssertAudienceOptions = {}
): AudienceGuardResult<T> {
  if (!VALID_TOKEN_AUDIENCES.has(expectedAud)) {
    return buildFailure(
      'AUDIENCE_MISMATCH',
      PRODUCT_AUDIENCE,
      null,
      'Invalid expected token audience configuration.'
    );
  }

  if (!isPlainRecord(claims)) {
    return buildFailure(
      'UNAUTHORIZED',
      expectedAud,
      null,
      'Authenticated token claims are required.'
    );
  }

  const rawAud = claims.aud;
  const rawSecondaryAudience = claims.audience;

  // Reject conflicting secondary `audience` attribute if present alongside or without `aud`.
  if (rawSecondaryAudience !== undefined) {
    if (typeof rawSecondaryAudience !== 'string' || rawSecondaryAudience !== expectedAud) {
      const actualStr = typeof rawSecondaryAudience === 'string' ? rawSecondaryAudience : null;
      return buildFailure(
        'AUDIENCE_MISMATCH',
        expectedAud,
        actualStr,
        `Token audience mismatch: expected '${expectedAud}'.`
      );
    }
  }

  // Handle absent `aud` claim.
  if (rawAud === undefined) {
    if (options.allowLegacyFallback === true) {
      return {
        ok: true,
        status: 200,
        audience: expectedAud,
        legacyFallbackUsed: true,
        claims,
      };
    }
    return buildFailure(
      'AUDIENCE_MISMATCH',
      expectedAud,
      null,
      `Missing token audience claim: expected '${expectedAud}'.`
    );
  }

  // Non-string, null, empty, or whitespace-padded values are malformed and fail closed even under legacy fallback.
  if (typeof rawAud !== 'string' || rawAud.length === 0 || rawAud.trim() !== rawAud) {
    return buildFailure(
      'AUDIENCE_MISMATCH',
      expectedAud,
      null,
      `Malformed token audience claim: expected '${expectedAud}'.`
    );
  }

  if (!VALID_TOKEN_AUDIENCES.has(rawAud) || rawAud !== expectedAud) {
    return buildFailure(
      'AUDIENCE_MISMATCH',
      expectedAud,
      rawAud,
      `Token audience '${rawAud}' is not permitted for '${expectedAud}' routes.`
    );
  }

  return {
    ok: true,
    status: 200,
    audience: expectedAud,
    legacyFallbackUsed: false,
    claims,
  };
}

/**
 * Extracts raw `Cookie` header text from a Node IncomingMessage, header container, or string.
 */
function readCookieHeader(source: CookieHeaderSource): string {
  if (!source) return '';
  if (typeof source === 'string') return source;
  const raw = source.headers?.cookie;
  if (Array.isArray(raw)) return raw.join('; ');
  return typeof raw === 'string' ? raw : '';
}

/**
 * Detects any product session cookies (`__Host-ao_session`, `ao_session`) present in the request Cookie header.
 */
export function extractPresentProductCookieNames(source: CookieHeaderSource): string[] {
  const cookieHeader = readCookieHeader(source);
  if (!cookieHeader) return [];

  const found = new Set<string>();
  for (const segment of cookieHeader.split(';')) {
    const eqIdx = segment.indexOf('=');
    if (eqIdx <= 0) continue;
    const cookieName = segment.slice(0, eqIdx).trim();
    const canonical = PRODUCT_COOKIE_LOWER_MAP.get(cookieName.toLowerCase());
    if (canonical) {
      found.add(canonical);
    }
  }
  return [...found];
}

export function hasProductSessionCookie(source: CookieHeaderSource): boolean {
  return extractPresentProductCookieNames(source).length > 0;
}

/**
 * Unconditionally rejects product session cookies (`__Host-ao_session`, `ao_session`) on engine routes
 * with an explicit `401 AUDIENCE_MISMATCH` error envelope.
 */
export function rejectProductCookiesOnEngineRoute(
  source: CookieHeaderSource
): ProductCookieGuardResult {
  const rejectedCookies = extractPresentProductCookieNames(source);
  if (rejectedCookies.length === 0) {
    return { ok: true, status: 200 };
  }
  const message = `Product session cookie (${rejectedCookies.join(', ')}) cannot be used to authenticate engine-v1 routes.`;
  return {
    ok: false,
    status: 401,
    error: 'AUDIENCE_MISMATCH',
    message,
    rejectedCookies,
    envelope: {
      error: 'AUDIENCE_MISMATCH',
      status: 401,
      message,
      expectedAudience: ENGINE_AUDIENCE,
      actualAudience: PRODUCT_AUDIENCE,
      rejectedCookies,
    },
  };
}

export function assertProductAudience<T extends AudienceClaims>(
  claims: T | null | undefined,
  options: AssertAudienceOptions = {}
): AudienceGuardResult<T> {
  return assertAudience(claims, PRODUCT_AUDIENCE, options);
}

export function assertEngineAudience<T extends AudienceClaims>(
  claims: T | null | undefined,
  options: AssertAudienceOptions = {}
): AudienceGuardResult<T> {
  return assertAudience(claims, ENGINE_AUDIENCE, options);
}

/**
 * Combined engine-route guard:
 *  1) Rejects any product session cookie (`__Host-ao_session`, `ao_session`) with `401 AUDIENCE_MISMATCH`.
 *  2) Validates `claims` against `'engine-v1'`.
 */
export function assertEngineRouteRequest<T extends AudienceClaims>(
  req: CookieHeaderSource,
  claims: T | null | undefined,
  options: AssertAudienceOptions = {}
): AudienceGuardResult<T> {
  const cookieGuard = rejectProductCookiesOnEngineRoute(req);
  if (!cookieGuard.ok) {
    return {
      ok: false,
      status: 401,
      error: 'AUDIENCE_MISMATCH',
      message: cookieGuard.message,
      expectedAudience: ENGINE_AUDIENCE,
      actualAudience: PRODUCT_AUDIENCE,
      envelope: cookieGuard.envelope,
    };
  }
  return assertAudience(claims, ENGINE_AUDIENCE, options);
}
