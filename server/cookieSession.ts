/**
 * AtithiOps V14.83 — Wave V4-08A.1 Enterprise HttpOnly Cookie Session,
 * Session-Bound CSRF & Strict Origin Guard.
 *
 * Security invariants:
 *   - Cookie name: `__Host-ao_session` with `HttpOnly; Secure; SameSite=Lax; Path=/` (NO `Domain`).
 *   - Raw token: >= 32 CSPRNG bytes (`base64url`).
 *   - Digest-only storage: ONLY SHA-256 hex digest is persisted or indexed — raw token never stored/logged.
 *   - Session-bound CSRF: HMAC-SHA256(secret, `${sessionDigest}:csrf`), constant-time verified (`timingSafeEqual`).
 *   - Strict Origin guard: validates `Origin` (or `Referer` origin fallback) against same-origin host or allowlist.
 *   - Lifetimes: 15m sliding idle timeout (`ADMIN`), 30m sliding idle timeout (`BUYER` / `AGENCY` / `WORKER`),
 *     hard 8h absolute lifetime from `created_at` (never extended past `created_at + 8h`).
 */

import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { auditSetCookieHeader } from './v4CookieSecurityGuard';

export const SESSION_COOKIE_NAME = '__Host-ao_session' as const;
export const RAW_COOKIE_TOKEN_BYTES = 32;
export const ADMIN_IDLE_TIMEOUT_SEC = 15 * 60; // 15 minutes
export const STANDARD_IDLE_TIMEOUT_SEC = 30 * 60; // 30 minutes
export const ABSOLUTE_SESSION_LIFETIME_SEC = 8 * 60 * 60; // 8 hours

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const RAW_TOKEN_REGEX = /^[A-Za-z0-9_-]{43,256}$/;
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export type CookieSessionRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';

export type CookieRevokeReason =
  | 'LOGOUT'
  | 'ROTATED'
  | 'IDLE_TIMEOUT'
  | 'ABSOLUTE_EXPIRED'
  | 'ROLE_CHANGED'
  | 'REVOKED';

export interface CookieSessionRecord {
  sessionDigest: string;
  tenantId: string;
  userId: string;
  role: CookieSessionRole;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  revokedAt: string | null;
  revokeReason: CookieRevokeReason | null;
  rotatedToDigest: string | null;
}

export interface CookieSessionLookupResult {
  session: CookieSessionRecord;
  user: {
    id: string;
    tenantId: string;
    role: CookieSessionRole;
    displayName: string;
    propertyId: string | null;
    active: boolean;
  };
}

export interface IssuedCookieSession {
  rawToken: string;
  cookieHeader: string;
  csrfToken: string;
  record: CookieSessionRecord;
}

export function hashCookieSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function isValidRawCookieToken(rawToken: string): boolean {
  return typeof rawToken === 'string' && RAW_TOKEN_REGEX.test(rawToken);
}

export function generateCookieSessionToken(): { rawToken: string; sessionDigest: string } {
  const rawToken = crypto.randomBytes(RAW_COOKIE_TOKEN_BYTES).toString('base64url');
  const sessionDigest = hashCookieSessionToken(rawToken);
  return { rawToken, sessionDigest };
}

export function buildSessionSetCookieHeader(
  rawToken: string,
  maxAgeSec: number = ABSOLUTE_SESSION_LIFETIME_SEC
): string {
  if (!isValidRawCookieToken(rawToken)) {
    throw new Error('INVALID_COOKIE_TOKEN_FORMAT');
  }
  const safeMaxAge =
    Number.isSafeInteger(maxAgeSec) && maxAgeSec >= 0 && maxAgeSec <= ABSOLUTE_SESSION_LIFETIME_SEC
      ? maxAgeSec
      : ABSOLUTE_SESSION_LIFETIME_SEC;
  // Strictly NO Domain attribute on __Host- cookies
  const header = `${SESSION_COOKIE_NAME}=${rawToken}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${safeMaxAge}`;
  assertCookieHeaderAudited(header);
  return header;
}

export function buildClearSessionCookieHeader(): string {
  // Strictly NO Domain attribute on __Host- cookies
  const header = `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
  assertCookieHeaderAudited(header);
  return header;
}

/**
 * Fail-closed gate: every Set-Cookie header this module emits must pass the v4 cookie
 * hygiene audit (`__Host-` prefix, HttpOnly, Secure, SameSite, Path=/, no Domain, bounded Max-Age).
 */
function assertCookieHeaderAudited(header: string): void {
  const audit = auditSetCookieHeader(header, { isProd: true });
  if (!audit.ok) {
    throw new Error(`SESSION_COOKIE_AUDIT_FAILED:${audit.violations.map((v) => v.code).join(',')}`);
  }
}

export function extractSessionCookieFromRequest(req: IncomingMessage): string | null {
  const rawHeader = req.headers.cookie;
  const cookieHeader = Array.isArray(rawHeader) ? rawHeader.join('; ') : rawHeader;
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;

  const matches: string[] = [];
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = pair.slice(0, eqIdx).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    let value = pair.slice(eqIdx + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1);
    }
    try {
      value = decodeURIComponent(value);
    } catch {
      return null;
    }
    matches.push(value);
  }

  if (matches.length !== 1) {
    // Reject missing or duplicate __Host-ao_session cookies to avoid cookie-tossing ambiguity
    return null;
  }
  return isValidRawCookieToken(matches[0]) ? matches[0] : null;
}

export function deriveCsrfToken(sessionDigest: string, secret: string): string {
  const normalizedDigest = typeof sessionDigest === 'string' ? sessionDigest.trim().toLowerCase() : '';
  if (!SHA256_HEX_REGEX.test(normalizedDigest)) {
    throw new Error('INVALID_SESSION_DIGEST_FOR_CSRF');
  }
  if (!secret || !secret.trim()) {
    throw new Error('CSRF_SECRET_REQUIRED');
  }
  return crypto
    .createHmac('sha256', secret)
    .update(`${normalizedDigest}:csrf`, 'utf8')
    .digest('base64url');
}

export function verifyCsrfToken(
  providedToken: string | undefined | null,
  sessionDigest: string,
  secret: string
): boolean {
  if (typeof providedToken !== 'string') return false;
  const trimmed = providedToken.trim();
  if (!trimmed || !secret || !secret.trim()) return false;
  const normalizedDigest = typeof sessionDigest === 'string' ? sessionDigest.trim().toLowerCase() : '';
  if (!SHA256_HEX_REGEX.test(normalizedDigest)) return false;

  const expected = deriveCsrfToken(normalizedDigest, secret);
  const providedBuf = Buffer.from(trimmed, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function isStateChangingMethod(method: string | undefined): boolean {
  return STATE_CHANGING_METHODS.has((method ?? 'GET').toUpperCase());
}

export function parseOriginAllowlist(raw?: string): Set<string> {
  const set = new Set<string>();
  if (!raw || typeof raw !== 'string') return set;
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin !== 'null') {
        set.add(parsed.origin.toLowerCase());
      }
    } catch (err) {
      const safeCode = err instanceof TypeError ? 'INVALID_ORIGIN_URL' : 'ORIGIN_PARSE_ERROR';
      console.warn(`[cookie-session] ignored malformed ALLOWED_ORIGINS entry code=${safeCode}`);
    }
  }
  return set;
}

function singleHeaderValue(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === 'string' ? raw : undefined;
}

export function validateSameOriginRequest(
  req: IncomingMessage,
  options?: { nodeEnv?: string; allowedOrigins?: ReadonlySet<string> }
): { ok: true; origin: string } | { ok: false; code: 'ORIGIN_FORBIDDEN'; reason: string } {
  const secFetchSite = singleHeaderValue(req, 'sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Cross-site request forbidden.' };
  }

  const rawOrigin = singleHeaderValue(req, 'origin')?.trim();
  const rawReferer = singleHeaderValue(req, 'referer')?.trim();
  let candidateOrigin: string | null = null;

  if (rawOrigin !== undefined && rawOrigin !== '') {
    if (rawOrigin.toLowerCase() === 'null') {
      return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Null Origin is forbidden.' };
    }
    try {
      const parsed = new URL(rawOrigin);
      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        parsed.origin === 'null' ||
        parsed.origin.toLowerCase() !== rawOrigin.toLowerCase()
      ) {
        return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Malformed Origin header.' };
      }
      candidateOrigin = parsed.origin.toLowerCase();
    } catch {
      return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Invalid Origin header.' };
    }
  } else if (rawReferer !== undefined && rawReferer !== '') {
    try {
      const parsed = new URL(rawReferer);
      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        parsed.origin === 'null'
      ) {
        return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Invalid Referer origin.' };
      }
      candidateOrigin = parsed.origin.toLowerCase();
    } catch {
      return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Invalid Referer header.' };
    }
  } else {
    return {
      ok: false,
      code: 'ORIGIN_FORBIDDEN',
      reason: 'Missing Origin and Referer headers on cookie-authenticated mutation.',
    };
  }

  if (options?.allowedOrigins && options.allowedOrigins.has(candidateOrigin)) {
    return { ok: true, origin: candidateOrigin };
  }

  const rawXfHost = singleHeaderValue(req, 'x-forwarded-host');
  const rawHost = rawXfHost?.split(',')[0]?.trim() || singleHeaderValue(req, 'host')?.trim() || '';
  if (!rawHost || /[\s/?#@]/.test(rawHost)) {
    return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Missing or invalid Host header.' };
  }

  const rawXfProto = singleHeaderValue(req, 'x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  let allowedProtocols: readonly string[];
  if (rawXfProto === 'http' || rawXfProto === 'https') {
    allowedProtocols = [`${rawXfProto}:`];
  } else if (options?.nodeEnv === 'production') {
    allowedProtocols = ['https:'];
  } else {
    allowedProtocols = ['http:', 'https:'];
  }

  let candidateUrl: URL;
  try {
    candidateUrl = new URL(candidateOrigin);
  } catch {
    return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Invalid candidate origin.' };
  }

  if (!allowedProtocols.includes(candidateUrl.protocol)) {
    return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Origin scheme mismatch.' };
  }

  let expectedHostNormalized: string;
  try {
    expectedHostNormalized = new URL(`${candidateUrl.protocol}//${rawHost}`).host.toLowerCase();
  } catch {
    return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Invalid Host header.' };
  }

  if (candidateUrl.host.toLowerCase() !== expectedHostNormalized) {
    return { ok: false, code: 'ORIGIN_FORBIDDEN', reason: 'Cross-origin mutation forbidden.' };
  }

  return { ok: true, origin: candidateOrigin };
}

export function getIdleTimeoutSecForRole(role: CookieSessionRole): number {
  return role === 'ADMIN' ? ADMIN_IDLE_TIMEOUT_SEC : STANDARD_IDLE_TIMEOUT_SEC;
}

export function computeCookieSessionWindow(
  role: CookieSessionRole,
  createdAtMs: number,
  nowMs: number = createdAtMs
): {
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
} {
  const absoluteExpiresAtMs = createdAtMs + ABSOLUTE_SESSION_LIFETIME_SEC * 1000;
  const idleTimeoutMs = getIdleTimeoutSecForRole(role) * 1000;
  const idleExpiresAtMs = Math.min(nowMs + idleTimeoutMs, absoluteExpiresAtMs);
  return {
    createdAt: new Date(createdAtMs).toISOString(),
    lastSeenAt: new Date(nowMs).toISOString(),
    idleExpiresAt: new Date(idleExpiresAtMs).toISOString(),
    absoluteExpiresAt: new Date(absoluteExpiresAtMs).toISOString(),
  };
}

export function buildNewCookieSession(input: {
  tenantId: string;
  userId: string;
  role: CookieSessionRole;
  secret: string;
  nowMs?: number;
}): IssuedCookieSession {
  const nowMs = input.nowMs ?? Date.now();
  const { rawToken, sessionDigest } = generateCookieSessionToken();
  const win = computeCookieSessionWindow(input.role, nowMs, nowMs);
  const record: CookieSessionRecord = {
    sessionDigest,
    tenantId: input.tenantId.toLowerCase(),
    userId: input.userId.toLowerCase(),
    role: input.role,
    createdAt: win.createdAt,
    lastSeenAt: win.lastSeenAt,
    idleExpiresAt: win.idleExpiresAt,
    absoluteExpiresAt: win.absoluteExpiresAt,
    revokedAt: null,
    revokeReason: null,
    rotatedToDigest: null,
  };
  return {
    rawToken,
    cookieHeader: buildSessionSetCookieHeader(rawToken, ABSOLUTE_SESSION_LIFETIME_SEC),
    csrfToken: deriveCsrfToken(sessionDigest, input.secret),
    record,
  };
}

export type CookieSessionValidity =
  | {
      valid: true;
      lastSeenAtIso: string;
      nextIdleExpiresAtIso: string;
    }
  | {
      valid: false;
      reason: 'REVOKED' | 'IDLE_TIMEOUT' | 'ABSOLUTE_EXPIRED' | 'ROLE_CHANGED';
    };

export function evaluateCookieSessionValidity(
  record: {
    role: CookieSessionRole;
    createdAt: string;
    idleExpiresAt: string;
    absoluteExpiresAt: string;
    revokedAt: string | null;
    userActive?: boolean;
    userRole?: CookieSessionRole;
  },
  nowMs: number = Date.now()
): CookieSessionValidity {
  if (record.revokedAt !== null) {
    return { valid: false, reason: 'REVOKED' };
  }
  if (record.userActive === false) {
    return { valid: false, reason: 'REVOKED' };
  }
  if (record.userRole && record.userRole !== record.role) {
    return { valid: false, reason: 'ROLE_CHANGED' };
  }

  const createdAtMs = Date.parse(record.createdAt);
  const idleExpiresAtMs = Date.parse(record.idleExpiresAt);
  const absoluteExpiresAtMs = Date.parse(record.absoluteExpiresAt);
  if (
    !Number.isFinite(createdAtMs) ||
    !Number.isFinite(idleExpiresAtMs) ||
    !Number.isFinite(absoluteExpiresAtMs)
  ) {
    return { valid: false, reason: 'ABSOLUTE_EXPIRED' };
  }

  const hardAbsoluteCapMs = Math.min(
    absoluteExpiresAtMs,
    createdAtMs + ABSOLUTE_SESSION_LIFETIME_SEC * 1000
  );
  if (nowMs >= hardAbsoluteCapMs) {
    return { valid: false, reason: 'ABSOLUTE_EXPIRED' };
  }
  if (nowMs >= idleExpiresAtMs) {
    return { valid: false, reason: 'IDLE_TIMEOUT' };
  }

  const nextIdleMs = Math.min(nowMs + getIdleTimeoutSecForRole(record.role) * 1000, hardAbsoluteCapMs);
  return {
    valid: true,
    lastSeenAtIso: new Date(nowMs).toISOString(),
    nextIdleExpiresAtIso: new Date(nextIdleMs).toISOString(),
  };
}
