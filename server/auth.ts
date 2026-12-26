import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { STRICT_UUID_REGEX } from './db';

export type AuthRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN' | 'SYSTEM';

export const MIN_PRODUCTION_SESSION_SECRET_LEN = 32;
export const MAX_SESSION_LIFETIME_SEC = 86_400; // 24 hours max session lifetime
const MAX_IAT_FUTURE_SKEW_SEC = 60;

export const VALID_AUTH_ROLES: ReadonlySet<string> = new Set<AuthRole>([
  'BUYER',
  'AGENCY',
  'WORKER',
  'ADMIN',
  'SYSTEM',
]);

export interface SessionClaims {
  sub: string;
  tenantId: string;
  role: AuthRole;
  /** Token type discriminator; must be `'session'`. */
  typ?: 'session';
  /** Unix issued-at timestamp in seconds. */
  iat?: number;
  /** Unix expiration timestamp in seconds (must be strictly > current time). */
  exp: number;
}

export interface AuthenticateOptions {
  secret?: string;
  nowSec?: number;
}

export type RoleCheckResult =
  | { ok: true; ctx: SessionClaims }
  | { ok: false; status: 401 | 403; error: 'UNAUTHORIZED' | 'FORBIDDEN' };

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecodeStrict(input: string): Buffer | null {
  // Reject padding chars (=), whitespace, or non-base64url chars
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  if (input.length % 4 === 1) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const rem = padded.length % 4;
  const b64 = rem === 0 ? padded : padded + '='.repeat(4 - rem);
  const buf = Buffer.from(b64, 'base64');
  // Reject non-canonical trailing bits
  if (base64UrlEncode(buf) !== input) return null;
  return buf;
}

function computeHmacSignature(payloadB64: string, secret: string): string {
  const sig = crypto.createHmac('sha256', secret).update(payloadB64, 'utf8').digest();
  return base64UrlEncode(sig);
}

/**
 * Resolves session signing secret from override or `process.env.SESSION_SECRET`.
 * Fails closed in production when unset or shorter than 32 characters; never uses a hardcoded fallback.
 */
export function resolveSessionSecret(overrideSecret?: string, nodeEnv?: string): string {
  const secret = (overrideSecret ?? process.env.SESSION_SECRET ?? '').trim();
  const env = nodeEnv ?? process.env.NODE_ENV ?? 'development';
  if (env === 'production') {
    if (!secret) {
      throw new Error('SESSION_SECRET_REQUIRED_IN_PRODUCTION');
    }
    if (secret.length < MIN_PRODUCTION_SESSION_SECRET_LEN) {
      throw new Error('SESSION_SECRET_TOO_WEAK_IN_PRODUCTION');
    }
  }
  return secret;
}

/**
 * Signs session claims using HMAC-SHA256 (`<base64url-payload>.<base64url-hmac>`).
 * Always stamps `typ: 'session'` and enforces max 24h lifetime (`exp - iat <= 86400`).
 */
export function signSessionToken(claims: SessionClaims, secret: string): string {
  if (!secret || !secret.trim()) {
    throw new Error('SESSION_SECRET_REQUIRED');
  }
  if (!claims || typeof claims.sub !== 'string' || !claims.sub.trim()) {
    throw new Error('INVALID_SESSION_SUB');
  }
  if (typeof claims.tenantId !== 'string' || !STRICT_UUID_REGEX.test(claims.tenantId.trim())) {
    throw new Error('INVALID_SESSION_TENANT_ID');
  }
  if (!VALID_AUTH_ROLES.has(claims.role)) {
    throw new Error('INVALID_SESSION_ROLE');
  }
  if (claims.typ !== undefined && claims.typ !== 'session') {
    throw new Error('INVALID_SESSION_TYP');
  }
  if (typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp) || claims.exp <= 0) {
    throw new Error('INVALID_SESSION_EXP');
  }

  const iat =
    claims.iat !== undefined ? claims.iat : Math.floor(Date.now() / 1000);
  if (
    typeof iat !== 'number' ||
    !Number.isSafeInteger(iat) ||
    iat <= 0 ||
    claims.exp <= iat ||
    claims.exp - iat > MAX_SESSION_LIFETIME_SEC
  ) {
    throw new Error('INVALID_SESSION_LIFETIME');
  }

  const canonical: Required<SessionClaims> = {
    sub: claims.sub.trim(),
    tenantId: claims.tenantId.trim().toLowerCase(),
    role: claims.role,
    typ: 'session',
    iat,
    exp: claims.exp,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(canonical));
  const sigB64 = computeHmacSignature(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

/**
 * Verifies an HMAC-SHA256 signed session token in constant time (`timingSafeEqual`).
 * Enforces canonical base64url, `typ === 'session'`, strict `exp`, and max 24h lifetime.
 */
export function verifySessionToken(
  token: string,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): SessionClaims | null {
  if (!token || !secret || !secret.trim()) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  // Enforce strict canonical base64url on signature and payload
  if (!base64UrlDecodeStrict(providedSig)) return null;
  const payloadBuf = base64UrlDecodeStrict(payloadB64);
  if (!payloadBuf) return null;

  const expectedSig = computeHmacSignature(payloadB64, secret);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const raw = parsed as Partial<SessionClaims> & { typ?: unknown };
  if (raw.typ !== 'session') return null;
  if (typeof raw.sub !== 'string' || !raw.sub.trim()) return null;
  if (typeof raw.tenantId !== 'string' || !STRICT_UUID_REGEX.test(raw.tenantId.trim())) return null;
  if (typeof raw.role !== 'string' || !VALID_AUTH_ROLES.has(raw.role)) return null;
  if (typeof raw.exp !== 'number' || !Number.isSafeInteger(raw.exp) || raw.exp <= nowSec) {
    return null;
  }
  if (raw.exp - nowSec > MAX_SESSION_LIFETIME_SEC) {
    return null;
  }
  if (raw.iat !== undefined) {
    if (
      typeof raw.iat !== 'number' ||
      !Number.isSafeInteger(raw.iat) ||
      raw.iat <= 0 ||
      raw.iat > nowSec + MAX_IAT_FUTURE_SKEW_SEC ||
      raw.exp <= raw.iat ||
      raw.exp - raw.iat > MAX_SESSION_LIFETIME_SEC
    ) {
      return null;
    }
  }

  return {
    sub: raw.sub.trim(),
    tenantId: raw.tenantId.trim().toLowerCase(),
    role: raw.role as AuthRole,
    typ: 'session',
    ...(raw.iat !== undefined ? { iat: raw.iat } : {}),
    exp: raw.exp,
  };
}

/**
 * Authenticates an HTTP request strictly from `Authorization: Bearer <token>`.
 * NEVER reads `tenantId` or `role` from untrusted client headers (e.g. `x-tenant-id`) or request body.
 */
export function authenticateRequest(
  req: IncomingMessage,
  options?: AuthenticateOptions
): SessionClaims | null {
  const secret = (options?.secret ?? process.env.SESSION_SECRET ?? '').trim();
  if (!secret) return null;

  const rawHeader = Array.isArray(req.headers.authorization)
    ? req.headers.authorization[0]
    : req.headers.authorization;
  if (!rawHeader || typeof rawHeader !== 'string') return null;
  if (!rawHeader.startsWith('Bearer ')) return null;

  const token = rawHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  return verifySessionToken(token, secret, options?.nowSec);
}

/**
 * Enforces deny-by-default RBAC:
 *   - Unauthenticated (`null`) -> 401 UNAUTHORIZED
 *   - Role not in `allowedRoles` -> 403 FORBIDDEN
 */
export function requireRoles(
  ctx: SessionClaims | null,
  allowedRoles: readonly AuthRole[]
): RoleCheckResult {
  if (!ctx) {
    return { ok: false, status: 401, error: 'UNAUTHORIZED' };
  }
  if (!allowedRoles.includes(ctx.role)) {
    return { ok: false, status: 403, error: 'FORBIDDEN' };
  }
  return { ok: true, ctx };
}
