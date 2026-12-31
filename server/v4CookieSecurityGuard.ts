/**
 * AtithiOps V14.84 — Pack W33 HTTP Cookie Builder & Security Auditor
 *
 * Enforces strict `__Host-` session cookie hygiene:
 *   - Production cookies require `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Lax|Strict`
 *     (or `SameSite=None` only with `Secure`), `Path=/`, NO `Domain` attribute, and explicit
 *     `Max-Age <= 86400` (24 hours).
 *   - Local development cookies allow `http://localhost` (no `Secure` unless `__Host-` or `SameSite=None`),
 *     while still requiring `HttpOnly`, `SameSite`, `Path=/`, and bounded `Max-Age <= 86400`.
 */

export const MAX_SESSION_COOKIE_TTL_SEC = 86_400; // 24 hours
export const DEFAULT_PROD_SESSION_COOKIE_NAME = '__Host-ao_session' as const;
export const DEFAULT_DEV_SESSION_COOKIE_NAME = 'ao_session' as const;

const SAFE_COOKIE_NAME_REGEX = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const SAFE_COOKIE_VALUE_REGEX = /^[A-Za-z0-9._~+/=-]*$/;

export type CookieSameSite = 'Lax' | 'Strict' | 'None';

export interface BuildHardenedCookieOptions {
  value: string;
  name?: string;
  isProd?: boolean;
  maxAgeSec?: number;
  sameSite?: CookieSameSite;
}

export interface BuildClearCookieOptions {
  name?: string;
  isProd?: boolean;
  sameSite?: CookieSameSite;
}

export interface AuditSetCookieOptions {
  isProd?: boolean;
  nowMs?: number;
}

export type CookieViolationCode =
  | 'INVALID_SET_COOKIE_SYNTAX'
  | 'MISSING_HOST_PREFIX'
  | 'MISSING_HTTP_ONLY'
  | 'MISSING_SECURE'
  | 'SAMESITE_NONE_REQUIRES_SECURE'
  | 'MISSING_OR_WEAK_SAMESITE'
  | 'HOST_COOKIE_FORBIDDEN_DOMAIN'
  | 'HOST_COOKIE_REQUIRES_ROOT_PATH'
  | 'MISSING_EXPLICIT_TTL'
  | 'EXCESSIVE_COOKIE_TTL';

export interface CookieSecurityViolation {
  code: CookieViolationCode;
  severity: 'error';
  message: string;
  actualValue?: string | null;
}

export interface CookieAuditResult {
  ok: boolean;
  cookieName: string | null;
  isProd: boolean;
  violations: CookieSecurityViolation[];
}

function resolveCookieName(name: string | undefined, isProd: boolean): string {
  const chosen = (
    name ?? (isProd ? DEFAULT_PROD_SESSION_COOKIE_NAME : DEFAULT_DEV_SESSION_COOKIE_NAME)
  ).trim();
  if (!chosen || !SAFE_COOKIE_NAME_REGEX.test(chosen)) {
    throw new Error('INVALID_COOKIE_NAME');
  }
  if (isProd && !chosen.startsWith('__Host-')) {
    throw new Error('PROD_COOKIE_REQUIRES_HOST_PREFIX');
  }
  return chosen;
}

/**
 * Builds a hardened `Set-Cookie` header value obeying `__Host-` and bounded TTL invariants.
 */
export function buildHardenedSessionCookie(options: BuildHardenedCookieOptions): string {
  const isProd = options.isProd ?? true;
  const sameSite: CookieSameSite = options.sameSite ?? 'Lax';
  const maxAgeSec = options.maxAgeSec ?? 28_800; // 8h default

  if (!options || typeof options.value !== 'string' || options.value.length === 0) {
    throw new Error('COOKIE_VALUE_REQUIRED');
  }
  if (!SAFE_COOKIE_VALUE_REGEX.test(options.value)) {
    throw new Error('INVALID_COOKIE_VALUE_CHARS');
  }
  if (
    typeof maxAgeSec !== 'number' ||
    !Number.isSafeInteger(maxAgeSec) ||
    maxAgeSec < 0 ||
    maxAgeSec > MAX_SESSION_COOKIE_TTL_SEC
  ) {
    throw new Error('COOKIE_TTL_EXCEEDS_24H_OR_INVALID');
  }
  if (sameSite !== 'Lax' && sameSite !== 'Strict' && sameSite !== 'None') {
    throw new Error('INVALID_SAMESITE_ATTRIBUTE');
  }

  const cookieName = resolveCookieName(options.name, isProd);
  const needsSecure = isProd || cookieName.startsWith('__Host-') || sameSite === 'None';

  const parts = [`${cookieName}=${options.value}`, 'HttpOnly'];
  if (needsSecure) {
    parts.push('Secure');
  }
  parts.push(`SameSite=${sameSite}`, 'Path=/', `Max-Age=${maxAgeSec}`);
  // Strictly NO Domain attribute.
  return parts.join('; ');
}

/**
 * Builds an expired `Set-Cookie` clearing header (`Max-Age=0`, epoch `Expires`, NO `Domain`).
 */
export function buildClearHardenedSessionCookie(options: BuildClearCookieOptions = {}): string {
  const isProd = options.isProd ?? true;
  const sameSite: CookieSameSite = options.sameSite ?? 'Lax';
  const cookieName = resolveCookieName(options.name, isProd);
  const needsSecure = isProd || cookieName.startsWith('__Host-') || sameSite === 'None';

  const parts = [`${cookieName}=`, 'HttpOnly'];
  if (needsSecure) {
    parts.push('Secure');
  }
  parts.push(
    `SameSite=${sameSite}`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  );
  return parts.join('; ');
}

/**
 * Audits a `Set-Cookie` header string for production (`__Host-`) and dev cookie security invariants.
 */
export function auditSetCookieHeader(
  header: string | null | undefined,
  options: AuditSetCookieOptions = {}
): CookieAuditResult {
  const isProd = options.isProd ?? true;
  const nowMs =
    typeof options.nowMs === 'number' && Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const violations: CookieSecurityViolation[] = [];

  if (typeof header !== 'string' || !header.trim()) {
    violations.push({
      code: 'INVALID_SET_COOKIE_SYNTAX',
      severity: 'error',
      message: 'Set-Cookie header must be a non-empty string.',
      actualValue: header ?? null,
    });
    return { ok: false, cookieName: null, isProd, violations };
  }

  const segments = header.split(';').map((s) => s.trim());
  const firstPair = segments[0] ?? '';
  const eqIdx = firstPair.indexOf('=');
  if (eqIdx <= 0) {
    violations.push({
      code: 'INVALID_SET_COOKIE_SYNTAX',
      severity: 'error',
      message: 'Set-Cookie header must start with a valid name=value pair.',
      actualValue: firstPair,
    });
    return { ok: false, cookieName: null, isProd, violations };
  }

  const cookieName = firstPair.slice(0, eqIdx).trim();
  const isHostPrefixed = cookieName.startsWith('__Host-');

  let hasHttpOnly = false;
  let hasSecure = false;
  let hasDomain = false;
  let domainValue: string | null = null;
  let pathValue: string | null = null;
  let sameSiteValue: string | null = null;
  let maxAgeValue: string | null = null;
  let expiresValue: string | null = null;

  for (const attr of segments.slice(1)) {
    if (!attr) continue;
    const attrEq = attr.indexOf('=');
    const attrName = (attrEq === -1 ? attr : attr.slice(0, attrEq)).trim().toLowerCase();
    const attrVal = attrEq === -1 ? '' : attr.slice(attrEq + 1).trim();

    switch (attrName) {
      case 'httponly':
        hasHttpOnly = true;
        break;
      case 'secure':
        hasSecure = true;
        break;
      case 'domain':
        hasDomain = true;
        domainValue = attrVal;
        break;
      case 'path':
        pathValue = attrVal;
        break;
      case 'samesite':
        sameSiteValue = attrVal;
        break;
      case 'max-age':
        maxAgeValue = attrVal;
        break;
      case 'expires':
        expiresValue = attrVal;
        break;
      default:
        break;
    }
  }

  if (isProd && !isHostPrefixed) {
    violations.push({
      code: 'MISSING_HOST_PREFIX',
      severity: 'error',
      message: 'Production session cookies must use the __Host- prefix.',
      actualValue: cookieName,
    });
  }

  if (!hasHttpOnly) {
    violations.push({
      code: 'MISSING_HTTP_ONLY',
      severity: 'error',
      message: 'Session cookies must set HttpOnly to block document.cookie access.',
    });
  }

  const normalizedSameSite = sameSiteValue?.toLowerCase() ?? null;
  if (!normalizedSameSite || !['lax', 'strict', 'none'].includes(normalizedSameSite)) {
    violations.push({
      code: 'MISSING_OR_WEAK_SAMESITE',
      severity: 'error',
      message: 'Session cookies must declare SameSite=Lax, Strict, or None (with Secure).',
      actualValue: sameSiteValue,
    });
  }

  if (normalizedSameSite === 'none' && !hasSecure) {
    violations.push({
      code: 'SAMESITE_NONE_REQUIRES_SECURE',
      severity: 'error',
      message: 'SameSite=None cookies must include the Secure attribute.',
      actualValue: sameSiteValue,
    });
  } else if ((isProd || isHostPrefixed) && !hasSecure) {
    violations.push({
      code: 'MISSING_SECURE',
      severity: 'error',
      message: 'Production and __Host- cookies must include the Secure attribute.',
    });
  }

  if (hasDomain && (isHostPrefixed || isProd)) {
    violations.push({
      code: 'HOST_COOKIE_FORBIDDEN_DOMAIN',
      severity: 'error',
      message: '__Host- and production session cookies must NOT specify a Domain attribute.',
      actualValue: domainValue,
    });
  }

  if ((isHostPrefixed || isProd) && pathValue !== '/') {
    violations.push({
      code: 'HOST_COOKIE_REQUIRES_ROOT_PATH',
      severity: 'error',
      message: '__Host- cookies must specify Path=/.',
      actualValue: pathValue,
    });
  }

  // Bounded TTL (Max-Age <= 86400s / Expires <= now + 24h)
  if (maxAgeValue === null && expiresValue === null) {
    violations.push({
      code: 'MISSING_EXPLICIT_TTL',
      severity: 'error',
      message: `Session cookies must specify an explicit Max-Age <= ${MAX_SESSION_COOKIE_TTL_SEC}s.`,
    });
  } else {
    if (maxAgeValue !== null) {
      if (!/^-?\d+$/.test(maxAgeValue)) {
        violations.push({
          code: 'EXCESSIVE_COOKIE_TTL',
          severity: 'error',
          message: 'Cookie Max-Age must be a valid integer.',
          actualValue: maxAgeValue,
        });
      } else {
        const parsedMaxAge = Number(maxAgeValue);
        if (!Number.isSafeInteger(parsedMaxAge) || parsedMaxAge > MAX_SESSION_COOKIE_TTL_SEC) {
          violations.push({
            code: 'EXCESSIVE_COOKIE_TTL',
            severity: 'error',
            message: `Cookie Max-Age (${maxAgeValue}s) exceeds maximum allowed ${MAX_SESSION_COOKIE_TTL_SEC}s (24h).`,
            actualValue: maxAgeValue,
          });
        }
      }
    }
    if (expiresValue !== null) {
      const expiresMs = Date.parse(expiresValue);
      if (!Number.isFinite(expiresMs) || expiresMs - nowMs > MAX_SESSION_COOKIE_TTL_SEC * 1000) {
        violations.push({
          code: 'EXCESSIVE_COOKIE_TTL',
          severity: 'error',
          message: `Cookie Expires exceeds maximum allowed 24h window (${MAX_SESSION_COOKIE_TTL_SEC}s).`,
          actualValue: expiresValue,
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    cookieName,
    isProd,
    violations,
  };
}
