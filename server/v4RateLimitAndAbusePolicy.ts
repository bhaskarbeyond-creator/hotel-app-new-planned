/**
 * V4 Hospitality Route-Tier Rate-Limit & Abuse Policy Matrix.
 * Pure, zero-dependency policy engine with fail-closed 429 headers and an
 * unbreakable emergency floor for SAFETY_SOS endpoints.
 */

export type RateLimitTier =
  | 'AUTH_OTP_MFA'
  | 'WEBHOOK_INGRESS'
  | 'EXPENSIVE_EXPORT'
  | 'MUTATION_STANDARD'
  | 'READ_STANDARD'
  | 'PUBLIC_CATALOG'
  | 'SAFETY_SOS';

export type RateLimitKeyScope = 'IP' | 'USER' | 'TENANT' | 'DEVICE';

export interface TierRateLimitPolicy {
  readonly tier: RateLimitTier;
  readonly windowSec: number;
  readonly maxRequests: number;
  readonly burst: number;
  readonly keyScope: RateLimitKeyScope;
  readonly failClosed: boolean;
  readonly emergencyFloorRequests: number;
  readonly description: string;
}

export interface PolicyOverrideInput {
  windowSec?: number;
  maxRequests?: number;
  burst?: number;
  keyScope?: RateLimitKeyScope;
}

export interface ScopedKeyInput {
  tier: RateLimitTier;
  policy?: TierRateLimitPolicy;
  ip?: string | null;
  userId?: string | null;
  tenantId?: string | null;
  deviceId?: string | null;
  routeGroup?: string | null;
}

export interface RateLimitEvaluationInput {
  tier: RateLimitTier;
  currentCount: number;
  nowMs: number;
  windowStartMs: number;
  override?: PolicyOverrideInput;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly status: 200 | 429;
  readonly tier: RateLimitTier;
  readonly keyScope: RateLimitKeyScope;
  readonly limit: number;
  readonly effectiveCeiling: number;
  readonly remaining: number;
  readonly resetEpochSec: number;
  readonly retryAfterSec: number;
  readonly emergencyFloorApplied: boolean;
  readonly policy: TierRateLimitPolicy;
}

export interface RateLimitHeaders {
  readonly 'X-RateLimit-Limit': string;
  readonly 'X-RateLimit-Remaining': string;
  readonly 'X-RateLimit-Reset': string;
  readonly 'X-RateLimit-Policy': string;
  readonly 'Retry-After'?: string;
  readonly 'Cache-Control'?: string;
}

export interface RateLimitDeniedResponse {
  readonly status: 429;
  readonly headers: RateLimitHeaders;
  readonly body: {
    readonly error: 'RATE_LIMIT_EXCEEDED';
    readonly code: 'RATE_LIMIT_EXCEEDED';
    readonly tier: RateLimitTier;
    readonly keyScope: RateLimitKeyScope;
    readonly retryAfterSec: number;
    readonly message: string;
  };
}

export const SAFETY_SOS_EMERGENCY_FLOOR_REQUESTS = 15;
export const SAFETY_SOS_EMERGENCY_FLOOR_BURST = 5;

export const VALID_KEY_SCOPES: ReadonlySet<RateLimitKeyScope> = new Set([
  'IP',
  'USER',
  'TENANT',
  'DEVICE',
]);

export const HOSPITALITY_RATE_LIMIT_POLICY_MATRIX: Readonly<
  Record<RateLimitTier, TierRateLimitPolicy>
> = Object.freeze({
  AUTH_OTP_MFA: Object.freeze({
    tier: 'AUTH_OTP_MFA',
    windowSec: 60,
    maxRequests: 5,
    burst: 2,
    keyScope: 'IP',
    failClosed: true,
    emergencyFloorRequests: 0,
    description:
      'Strictest tier protecting login, OTP verification, session exchange, and admin MFA step-up.',
  }),
  WEBHOOK_INGRESS: Object.freeze({
    tier: 'WEBHOOK_INGRESS',
    windowSec: 60,
    maxRequests: 120,
    burst: 30,
    keyScope: 'IP',
    failClosed: true,
    emergencyFloorRequests: 0,
    description:
      'Signed payment/messaging webhook ingress (Razorpay, WhatsApp) keyed by verified edge IP.',
  }),
  EXPENSIVE_EXPORT: Object.freeze({
    tier: 'EXPENSIVE_EXPORT',
    windowSec: 300,
    maxRequests: 10,
    burst: 2,
    keyScope: 'TENANT',
    failClosed: true,
    emergencyFloorRequests: 0,
    description:
      'Heavy GST/TDS ledger exports, PDF invoice bundles, and DPDP data package generation.',
  }),
  MUTATION_STANDARD: Object.freeze({
    tier: 'MUTATION_STANDARD',
    windowSec: 60,
    maxRequests: 45,
    burst: 10,
    keyScope: 'USER',
    failClosed: true,
    emergencyFloorRequests: 0,
    description:
      'Authenticated write operations: bookings, approvals, standby swaps, clock-ins, and payouts.',
  }),
  READ_STANDARD: Object.freeze({
    tier: 'READ_STANDARD',
    windowSec: 60,
    maxRequests: 180,
    burst: 40,
    keyScope: 'USER',
    failClosed: true,
    emergencyFloorRequests: 0,
    description:
      'Authenticated queue reads, rosters, availability grids, and operational dashboards.',
  }),
  PUBLIC_CATALOG: Object.freeze({
    tier: 'PUBLIC_CATALOG',
    windowSec: 60,
    maxRequests: 120,
    burst: 25,
    keyScope: 'IP',
    failClosed: true,
    emergencyFloorRequests: 0,
    description:
      'Unauthenticated health probes, public venue catalog, and marketplace discovery reads.',
  }),
  SAFETY_SOS: Object.freeze({
    tier: 'SAFETY_SOS',
    windowSec: 60,
    maxRequests: 60,
    burst: 20,
    keyScope: 'DEVICE',
    failClosed: false,
    emergencyFloorRequests: SAFETY_SOS_EMERGENCY_FLOOR_REQUESTS,
    description:
      'Worker & venue distress SOS triggers, immediate ACKs, and urgent safety incident reports; never blocked below emergency floor.',
  }),
});

export const ALL_RATE_LIMIT_TIERS: readonly RateLimitTier[] = Object.freeze([
  'AUTH_OTP_MFA',
  'WEBHOOK_INGRESS',
  'EXPENSIVE_EXPORT',
  'MUTATION_STANDARD',
  'READ_STANDARD',
  'PUBLIC_CATALOG',
  'SAFETY_SOS',
]);

export function getTierPolicy(tier: RateLimitTier): TierRateLimitPolicy {
  return HOSPITALITY_RATE_LIMIT_POLICY_MATRIX[tier];
}

export function resolveEffectiveTierPolicy(
  tier: RateLimitTier,
  override?: PolicyOverrideInput
): TierRateLimitPolicy {
  const base = HOSPITALITY_RATE_LIMIT_POLICY_MATRIX[tier];
  if (!override) {
    return base;
  }

  const windowSec =
    override.windowSec !== undefined ? Math.floor(override.windowSec) : base.windowSec;
  if (!Number.isSafeInteger(windowSec) || windowSec < 1) {
    throw new RangeError(`Invalid windowSec for ${tier}: ${override.windowSec}`);
  }

  let maxRequests =
    override.maxRequests !== undefined
      ? Math.floor(override.maxRequests)
      : base.maxRequests;
  if (!Number.isSafeInteger(maxRequests) || maxRequests < 1) {
    throw new RangeError(`Invalid maxRequests for ${tier}: ${override.maxRequests}`);
  }

  let burst = override.burst !== undefined ? Math.floor(override.burst) : base.burst;
  if (!Number.isSafeInteger(burst) || burst < 0) {
    throw new RangeError(`Invalid burst for ${tier}: ${override.burst}`);
  }

  const keyScope = override.keyScope ?? base.keyScope;
  if (!VALID_KEY_SCOPES.has(keyScope)) {
    throw new RangeError(`Invalid keyScope for ${tier}: ${String(keyScope)}`);
  }

  // Enforce strict invariant: SAFETY_SOS can never be pushed below emergency floor.
  if (tier === 'SAFETY_SOS') {
    if (maxRequests < SAFETY_SOS_EMERGENCY_FLOOR_REQUESTS) {
      maxRequests = SAFETY_SOS_EMERGENCY_FLOOR_REQUESTS;
    }
    if (burst < SAFETY_SOS_EMERGENCY_FLOOR_BURST) {
      burst = SAFETY_SOS_EMERGENCY_FLOOR_BURST;
    }
  }

  return Object.freeze({
    ...base,
    windowSec,
    maxRequests,
    burst,
    keyScope,
  });
}

function normalizePath(rawPath: string): string {
  const qIdx = rawPath.indexOf('?');
  const clean = (qIdx >= 0 ? rawPath.slice(0, qIdx) : rawPath).trim().toLowerCase();
  if (!clean) return '/';
  return clean.length > 1 && clean.endsWith('/') ? clean.slice(0, -1) : clean;
}

export function classifyHospitalityRouteTier(
  rawMethod: string,
  rawPathname: string
): RateLimitTier {
  const method = rawMethod.trim().toUpperCase();
  const path = normalizePath(rawPathname);

  // 1. Emergency safety/SOS must match before generic mutation/read tiers.
  if (
    path === '/api/v1/safety/sos' ||
    path.startsWith('/api/v1/safety/sos/') ||
    (method === 'POST' && path === '/api/v1/safety/incidents')
  ) {
    return 'SAFETY_SOS';
  }

  // 2. Strictest tier: login, OTP, MFA step-up, token refresh/revocation.
  if (
    path === '/api/v1/auth/login' ||
    path === '/api/v1/auth/logout' ||
    path.startsWith('/api/v1/auth/otp') ||
    path.startsWith('/api/v1/auth/mfa') ||
    path.startsWith('/api/v1/admin/mfa') ||
    path === '/api/v1/auth/verify'
  ) {
    return 'AUTH_OTP_MFA';
  }

  // 3. External signed webhook ingress.
  if (
    path.startsWith('/api/v1/webhooks/') ||
    path.startsWith('/api/webhooks/') ||
    path.startsWith('/webhooks/')
  ) {
    return 'WEBHOOK_INGRESS';
  }

  // 4. Expensive exports, bulk ledger reports, PDF generation, DPDP bundles.
  if (
    path.includes('/export') ||
    path.endsWith('.pdf') ||
    path.endsWith('.csv') ||
    path === '/api/v1/finance-reports/trial-balance' ||
    path === '/api/v1/finance-reports/gst-summary' ||
    (method === 'POST' && path === '/api/v1/safety/dpdp/requests')
  ) {
    return 'EXPENSIVE_EXPORT';
  }

  // 5. Public catalog & health probes.
  if (
    (method === 'GET' || method === 'HEAD') &&
    (path === '/healthz' ||
      path === '/readyz' ||
      path.startsWith('/api/v1/public/') ||
      path.startsWith('/api/v1/catalog') ||
      path.startsWith('/api/v1/marketplace/public'))
  ) {
    return 'PUBLIC_CATALOG';
  }

  // 6. Standard authenticated reads.
  if (method === 'GET' || method === 'HEAD') {
    return 'READ_STANDARD';
  }

  // 7. Mutations and any unrecognized/non-read methods fail closed to MUTATION_STANDARD.
  return 'MUTATION_STANDARD';
}

function sanitizeKeyPart(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 96);
}

export function buildScopedRateLimitKey(input: ScopedKeyInput): string {
  const policy = input.policy ?? getTierPolicy(input.tier);
  const routeSegment = sanitizeKeyPart(input.routeGroup) || 'default';
  const ip = sanitizeKeyPart(input.ip) || 'unknown_ip';
  const tenant = sanitizeKeyPart(input.tenantId) || 'anon_tenant';
  const user = sanitizeKeyPart(input.userId);
  const device = sanitizeKeyPart(input.deviceId);

  let scopeSegment: string;
  switch (policy.keyScope) {
    case 'IP':
      scopeSegment = `ip:${ip}`;
      break;
    case 'TENANT':
      // Fail-closed: if tenant is absent, isolate by IP rather than collapsing into a shared empty key.
      scopeSegment = input.tenantId ? `tenant:${tenant}` : `tenant_fallback_ip:${ip}`;
      break;
    case 'USER':
      scopeSegment = user ? `tenant:${tenant}:user:${user}` : `user_fallback_ip:${ip}`;
      break;
    case 'DEVICE':
      scopeSegment = device
        ? `tenant:${tenant}:device:${device}`
        : user
          ? `tenant:${tenant}:user:${user}`
          : `device_fallback_ip:${ip}`;
      break;
  }

  return `v4rl:${policy.tier}:${policy.keyScope}:${routeSegment}:${scopeSegment}`;
}

export function evaluateRateLimitDecision(
  input: RateLimitEvaluationInput
): RateLimitDecision {
  const policy = resolveEffectiveTierPolicy(input.tier, input.override);
  const windowMs = policy.windowSec * 1000;
  const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const safeWindowStart =
    Number.isFinite(input.windowStartMs) && input.windowStartMs <= nowMs
      ? input.windowStartMs
      : nowMs;

  const elapsedMs = Math.max(0, nowMs - safeWindowStart);
  const windowResetMs =
    elapsedMs >= windowMs ? nowMs + windowMs : safeWindowStart + windowMs;
  const resetEpochSec = Math.ceil(windowResetMs / 1000);
  const retryAfterSec = Math.max(1, Math.ceil((windowResetMs - nowMs) / 1000));

  const count = Math.max(0, Math.floor(input.currentCount));
  const effectiveCeiling = policy.maxRequests + policy.burst;

  // Hard life-safety guarantee: SAFETY_SOS is never blocked at or below its emergency floor.
  if (
    policy.tier === 'SAFETY_SOS' &&
    count < policy.emergencyFloorRequests
  ) {
    const remaining = Math.max(1, effectiveCeiling - count);
    return {
      allowed: true,
      status: 200,
      tier: policy.tier,
      keyScope: policy.keyScope,
      limit: policy.maxRequests,
      effectiveCeiling,
      remaining,
      resetEpochSec,
      retryAfterSec: 0,
      emergencyFloorApplied: true,
      policy,
    };
  }

  const allowed = count < effectiveCeiling;
  if (allowed) {
    return {
      allowed: true,
      status: 200,
      tier: policy.tier,
      keyScope: policy.keyScope,
      limit: policy.maxRequests,
      effectiveCeiling,
      remaining: Math.max(0, effectiveCeiling - count - 1),
      resetEpochSec,
      retryAfterSec: 0,
      emergencyFloorApplied: false,
      policy,
    };
  }

  return {
    allowed: false,
    status: 429,
    tier: policy.tier,
    keyScope: policy.keyScope,
    limit: policy.maxRequests,
    effectiveCeiling,
    remaining: 0,
    resetEpochSec,
    retryAfterSec,
    emergencyFloorApplied: false,
    policy,
  };
}

export function buildRateLimitHeaders(
  decision: RateLimitDecision
): RateLimitHeaders {
  const policyHeader = `${decision.policy.maxRequests};w=${decision.policy.windowSec};burst=${decision.policy.burst};scope=${decision.keyScope}`;
  if (decision.allowed) {
    return {
      'X-RateLimit-Limit': String(decision.limit),
      'X-RateLimit-Remaining': String(decision.remaining),
      'X-RateLimit-Reset': String(decision.resetEpochSec),
      'X-RateLimit-Policy': policyHeader,
    };
  }

  return {
    'X-RateLimit-Limit': String(decision.limit),
    'X-RateLimit-Remaining': '0',
    'X-RateLimit-Reset': String(decision.resetEpochSec),
    'X-RateLimit-Policy': policyHeader,
    'Retry-After': String(Math.max(1, Math.ceil(decision.retryAfterSec))),
    'Cache-Control': 'no-store',
  };
}

export function buildRateLimitDeniedResponse(
  decision: RateLimitDecision
): RateLimitDeniedResponse {
  if (decision.allowed) {
    throw new Error('Cannot build 429 denied response for an allowed decision');
  }
  const headers = buildRateLimitHeaders(decision);
  return {
    status: 429,
    headers,
    body: {
      error: 'RATE_LIMIT_EXCEEDED',
      code: 'RATE_LIMIT_EXCEEDED',
      tier: decision.tier,
      keyScope: decision.keyScope,
      retryAfterSec: decision.retryAfterSec,
      message: `Rate limit exceeded for ${decision.tier}. Retry after ${decision.retryAfterSec}s.`,
    },
  };
}
