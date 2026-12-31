/**
 * AtithiOps V14.84 — Pack W31 HTTP Security-Header & CSP Enforcer / Auditor
 *
 * Enforces baseline HTTP response security headers and verifies responses cleanly:
 *   - X-Content-Type-Options: nosniff
 *   - X-Frame-Options: DENY
 *   - Referrer-Policy: strict-origin-when-cross-origin
 *   - Permissions-Policy: camera=(), microphone=(), geolocation=()
 *   - Content-Security-Policy (forbidding 'unsafe-eval' and unsafe script wildcards/inline)
 *   - Cache-Control: no-store on /api/* auth, finance, export, and API responses
 */

export const DEFAULT_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'";

export const DEFAULT_PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=()';

export const DEFAULT_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': DEFAULT_PERMISSIONS_POLICY,
  'Content-Security-Policy': DEFAULT_CONTENT_SECURITY_POLICY,
  'Cache-Control': 'no-store',
};

const STRICT_REFERRER_POLICIES = new Set([
  'strict-origin-when-cross-origin',
  'no-referrer',
  'same-origin',
  'strict-origin',
]);

export type HeaderBagInput =
  | Record<string, string | string[] | number | undefined>
  | { get: (name: string) => string | null; forEach?: (cb: (val: string, key: string) => void) => void };

export interface SecurityHeaderTarget {
  setHeader: (name: string, value: string) => unknown;
}

export interface ApplySecurityHeadersOptions {
  pathname?: string;
  contentSecurityPolicy?: string;
  permissionsPolicy?: string;
  cacheControl?: string;
}

export type SecurityHeaderViolationCode =
  | 'MISSING_OR_WEAK_NOSNIFF'
  | 'MISSING_OR_WEAK_X_FRAME_OPTIONS'
  | 'MISSING_OR_WEAK_REFERRER_POLICY'
  | 'MISSING_OR_WEAK_PERMISSIONS_POLICY'
  | 'MISSING_CSP'
  | 'CSP_UNSAFE_EVAL_FORBIDDEN'
  | 'CSP_UNSAFE_DIRECTIVE'
  | 'MISSING_OR_WEAK_CACHE_CONTROL';

export interface SecurityHeaderViolation {
  header: string;
  code: SecurityHeaderViolationCode;
  severity: 'error';
  message: string;
  actualValue: string | null;
}

export interface SecurityHeadersAuditResult {
  ok: boolean;
  pathname: string;
  violations: SecurityHeaderViolation[];
  checkedHeaders: readonly string[];
}

export function isStrictNoStorePath(pathname: string): boolean {
  const normalized = String(pathname || '/').trim().toLowerCase();
  return (
    normalized === '/api' ||
    normalized.startsWith('/api/') ||
    /\/(?:auth|finance|export|payout|settlement|ledger|mfa|session)/.test(normalized)
  );
}

function normalizeHeadersMap(headers: HeaderBagInput | null | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!headers || typeof headers !== 'object') return map;

  if (typeof (headers as { forEach?: unknown }).forEach === 'function' && typeof (headers as { get?: unknown }).get === 'function') {
    (headers as { forEach: (cb: (v: string, k: string) => void) => void }).forEach((val, key) => {
      map.set(key.toLowerCase(), String(val));
    });
    return map;
  }

  for (const [k, v] of Object.entries(headers as Record<string, string | string[] | number | undefined>)) {
    if (v === undefined) continue;
    const joined = Array.isArray(v) ? v.join(', ') : String(v);
    map.set(k.toLowerCase(), joined);
  }
  return map;
}

function parseCspDirectives(csp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);
    const name = tokens[0].toLowerCase();
    directives.set(name, tokens.slice(1));
  }
  return directives;
}

function parsePermissionsPolicy(policy: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const directive of policy.split(',')) {
    const eqIdx = directive.indexOf('=');
    if (eqIdx <= 0) continue;
    const feature = directive.slice(0, eqIdx).trim().toLowerCase();
    const allowlist = directive.slice(eqIdx + 1).trim();
    map.set(feature, allowlist);
  }
  return map;
}

/**
 * Applies strict security headers onto a Node HTTP response (`setHeader`) or plain header record.
 */
export function applySecurityHeaders(
  target: SecurityHeaderTarget | Record<string, string> | null | undefined,
  options: ApplySecurityHeadersOptions = {}
): Record<string, string> {
  const pathname = options.pathname ?? '/';
  const csp = (options.contentSecurityPolicy ?? DEFAULT_CONTENT_SECURITY_POLICY).trim();
  const permissions = (options.permissionsPolicy ?? DEFAULT_PERMISSIONS_POLICY).trim();
  const cacheControl = isStrictNoStorePath(pathname)
    ? 'no-store'
    : (options.cacheControl ?? 'no-store').trim();

  const applied: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': permissions,
    'Content-Security-Policy': csp,
    'Cache-Control': cacheControl,
  };

  if (target && typeof target === 'object') {
    if (typeof (target as SecurityHeaderTarget).setHeader === 'function') {
      const setterTarget = target as SecurityHeaderTarget;
      for (const [k, v] of Object.entries(applied)) {
        setterTarget.setHeader(k, v);
      }
    } else {
      const recordTarget = target as Record<string, string>;
      for (const [k, v] of Object.entries(applied)) {
        recordTarget[k] = v;
      }
    }
  }

  return applied;
}

/**
 * Audits HTTP response headers against AtithiOps security-header & CSP baselines.
 */
export function auditResponseSecurityHeaders(
  headers: HeaderBagInput | null | undefined,
  pathname: string = '/'
): SecurityHeadersAuditResult {
  const map = normalizeHeadersMap(headers);
  const violations: SecurityHeaderViolation[] = [];
  const checkedHeaders = [
    'x-content-type-options',
    'x-frame-options',
    'referrer-policy',
    'permissions-policy',
    'content-security-policy',
    'cache-control',
  ] as const;

  // 1. X-Content-Type-Options: nosniff
  const xcto = map.get('x-content-type-options')?.trim().toLowerCase() ?? null;
  if (xcto !== 'nosniff') {
    violations.push({
      header: 'X-Content-Type-Options',
      code: 'MISSING_OR_WEAK_NOSNIFF',
      severity: 'error',
      message: "X-Content-Type-Options must be set strictly to 'nosniff'.",
      actualValue: map.get('x-content-type-options') ?? null,
    });
  }

  // 2. X-Frame-Options: DENY (reject missing, SAMEORIGIN, ALLOW-FROM)
  const xfoRaw = map.get('x-frame-options')?.trim() ?? null;
  if (!xfoRaw || xfoRaw.toUpperCase() !== 'DENY') {
    violations.push({
      header: 'X-Frame-Options',
      code: 'MISSING_OR_WEAK_X_FRAME_OPTIONS',
      severity: 'error',
      message: "X-Frame-Options must be set strictly to 'DENY' (ALLOW-FROM and missing are forbidden).",
      actualValue: xfoRaw,
    });
  }

  // 3. Referrer-Policy
  const referrerRaw = map.get('referrer-policy')?.trim() ?? null;
  if (!referrerRaw || !STRICT_REFERRER_POLICIES.has(referrerRaw.toLowerCase())) {
    violations.push({
      header: 'Referrer-Policy',
      code: 'MISSING_OR_WEAK_REFERRER_POLICY',
      severity: 'error',
      message: "Referrer-Policy must be 'strict-origin-when-cross-origin' (or stricter).",
      actualValue: referrerRaw,
    });
  }

  // 4. Permissions-Policy (camera, microphone, geolocation denied by default)
  const permsRaw = map.get('permissions-policy')?.trim() ?? null;
  const permsMap = permsRaw ? parsePermissionsPolicy(permsRaw) : new Map<string, string>();
  const requiredDeniedFeatures = ['camera', 'microphone', 'geolocation'] as const;
  const missingOrWeakFeatures = requiredDeniedFeatures.filter((feat) => {
    const val = permsMap.get(feat);
    return val !== '()';
  });
  if (!permsRaw || missingOrWeakFeatures.length > 0) {
    violations.push({
      header: 'Permissions-Policy',
      code: 'MISSING_OR_WEAK_PERMISSIONS_POLICY',
      severity: 'error',
      message: `Permissions-Policy must explicitly deny (${missingOrWeakFeatures.join(', ')}) with '()'.`,
      actualValue: permsRaw,
    });
  }

  // 5. Content-Security-Policy ('unsafe-eval' forbidden; unsafe script directives rejected)
  const cspRaw = map.get('content-security-policy')?.trim() ?? null;
  if (!cspRaw) {
    violations.push({
      header: 'Content-Security-Policy',
      code: 'MISSING_CSP',
      severity: 'error',
      message: 'Content-Security-Policy header is required.',
      actualValue: null,
    });
  } else {
    if (/'unsafe-eval'/i.test(cspRaw)) {
      violations.push({
        header: 'Content-Security-Policy',
        code: 'CSP_UNSAFE_EVAL_FORBIDDEN',
        severity: 'error',
        message: "Content-Security-Policy must never permit 'unsafe-eval'.",
        actualValue: cspRaw,
      });
    }
    const directives = parseCspDirectives(cspRaw);
    const scriptTokens = directives.get('script-src') ?? directives.get('default-src') ?? [];
    const normalizedScriptTokens = scriptTokens.map((t) => t.toLowerCase());
    if (
      scriptTokens.length === 0 ||
      normalizedScriptTokens.includes("'unsafe-inline'") ||
      normalizedScriptTokens.includes('*')
    ) {
      violations.push({
        header: 'Content-Security-Policy',
        code: 'CSP_UNSAFE_DIRECTIVE',
        severity: 'error',
        message: "Content-Security-Policy script-src/default-src must restrict scripts without 'unsafe-inline' or '*'.",
        actualValue: cspRaw,
      });
    }
  }

  // 6. Cache-Control: strict no-store on /api/* auth, finance, export, and API paths
  if (isStrictNoStorePath(pathname)) {
    const ccRaw = map.get('cache-control')?.trim() ?? null;
    const ccLower = ccRaw?.toLowerCase() ?? '';
    const tokens = ccLower.split(',').map((t) => t.trim()).filter(Boolean);
    const hasNoStore = tokens.includes('no-store');
    const hasPublic = tokens.includes('public');
    const hasPositiveMaxAge = tokens.some((t) => /^(?:s-)?max-age=[1-9]\d*$/.test(t));

    if (!ccRaw || !hasNoStore || hasPublic || hasPositiveMaxAge) {
      violations.push({
        header: 'Cache-Control',
        code: 'MISSING_OR_WEAK_CACHE_CONTROL',
        severity: 'error',
        message: `Sensitive route '${pathname}' must set strict 'Cache-Control: no-store' without public or positive max-age.`,
        actualValue: ccRaw,
      });
    }
  }

  return {
    ok: violations.length === 0,
    pathname,
    violations,
    checkedHeaders,
  };
}
