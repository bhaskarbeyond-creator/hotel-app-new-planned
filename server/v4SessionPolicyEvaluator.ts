/**
 * AtithiOps V4 — Session & MFA Step-Up Lifecycle Policy Evaluator
 *
 * Security & Compliance Guarantees:
 *   - Strict 4-role model (`ADMIN|BUYER|AGENCY|WORKER` only — rejects `SYSTEM`/`OPERATOR`)
 *   - Per-role idle timeouts (`30m` ADMIN/BUYER; `24h` AGENCY/WORKER)
 *   - Per-role absolute max lifetimes (`12h` ADMIN; `24h` BUYER; `7d` AGENCY/WORKER)
 *   - Strict MFA step-up freshness (`<= 10m`) permitted strictly for `ADMIN`/`BUYER` ONLY
 *     (`AGENCY` and `WORKER` cannot hold an MFA step-up grant)
 *   - Instant kill on revocation epoch mismatch (`session.epoch < user.revokedEpoch`)
 *   - Deterministic concurrent session eviction planner returning exact oldest session IDs
 *   - Network masking (`a.b.0.0/16` IPv4, `x:y:z::/48` IPv6) — zero raw IPs in findings/errors
 *   - `Map`/`Set`/`Object.hasOwn` ONLY (zero `key in obj` operator usage)
 *   - Strict ISO-8601 UTC timestamp parser & deterministic SHA-256 policy receipt hash
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedFourRole = (typeof ALLOWED_FOUR_ROLES)[number];

export interface RoleSessionLimits {
  readonly role: AllowedFourRole;
  readonly idleTimeoutMs: number;
  readonly absoluteMaxLifetimeMs: number;
  readonly mfaStepUpAllowed: boolean;
  readonly defaultMaxConcurrentSessions: number;
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const MFA_STEP_UP_MAX_AGE_MS = 10 * MINUTE_MS;

export const ROLE_SESSION_POLICY_MAP: ReadonlyMap<AllowedFourRole, RoleSessionLimits> = new Map<
  AllowedFourRole,
  RoleSessionLimits
>([
  [
    'ADMIN',
    Object.freeze({
      role: 'ADMIN',
      idleTimeoutMs: 30 * MINUTE_MS,
      absoluteMaxLifetimeMs: 12 * HOUR_MS,
      mfaStepUpAllowed: true,
      defaultMaxConcurrentSessions: 2,
    }),
  ],
  [
    'BUYER',
    Object.freeze({
      role: 'BUYER',
      idleTimeoutMs: 30 * MINUTE_MS,
      absoluteMaxLifetimeMs: 24 * HOUR_MS,
      mfaStepUpAllowed: true,
      defaultMaxConcurrentSessions: 3,
    }),
  ],
  [
    'AGENCY',
    Object.freeze({
      role: 'AGENCY',
      idleTimeoutMs: 24 * HOUR_MS,
      absoluteMaxLifetimeMs: 7 * DAY_MS,
      mfaStepUpAllowed: false,
      defaultMaxConcurrentSessions: 5,
    }),
  ],
  [
    'WORKER',
    Object.freeze({
      role: 'WORKER',
      idleTimeoutMs: 24 * HOUR_MS,
      absoluteMaxLifetimeMs: 7 * DAY_MS,
      mfaStepUpAllowed: false,
      defaultMaxConcurrentSessions: 3,
    }),
  ],
]);

export type SessionPolicyFailureCode =
  | 'INVALID_INPUT'
  | 'INVALID_TIMESTAMP'
  | 'FORBIDDEN_ROLE'
  | 'REVOCATION_EPOCH_KILLED'
  | 'IDLE_TIMEOUT_EXCEEDED'
  | 'ABSOLUTE_LIFETIME_EXCEEDED'
  | 'MFA_STEP_UP_FORBIDDEN_FOR_ROLE'
  | 'MFA_STEP_UP_REQUIRED'
  | 'MFA_STEP_UP_STALE'
  | 'CONCURRENT_SESSION_LIMIT_EXCEEDED';

export interface SessionRecordInput {
  sessionId: string;
  userId: string;
  tenantId: string;
  role: string;
  epoch: number;
  createdAtUtc: string;
  lastActivityAtUtc: string;
  mfaStepUpVerifiedAtUtc?: string | null;
  mfaStepUpGranted?: boolean;
  sourceIp?: string | null;
}

export interface SessionEvaluationContext {
  userRevokedEpoch: number;
  nowUtc: string;
  requireMfaStepUp?: boolean;
  maxConcurrentSessions?: number;
  activeSessionsForUser?: readonly Pick<SessionRecordInput, 'sessionId' | 'createdAtUtc' | 'lastActivityAtUtc'>[];
}

export interface SessionPolicyFinding {
  readonly code: SessionPolicyFailureCode;
  readonly severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  readonly message: string;
  readonly maskedNetworkPrefix: string;
}

export interface ConcurrentEvictionPlan {
  readonly maxAllowed: number;
  readonly totalActive: number;
  readonly revokeSessionIds: readonly string[];
  readonly keepSessionIds: readonly string[];
}

export interface SessionPolicyDecision {
  readonly allowed: boolean;
  readonly sessionId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly role: AllowedFourRole | 'INVALID';
  readonly maskedNetworkPrefix: string;
  readonly mfaStepUpValid: boolean;
  readonly findings: readonly SessionPolicyFinding[];
  readonly evictionPlan: ConcurrentEvictionPlan | null;
  readonly evaluatedAtUtc: string;
  readonly policyReceiptSha256: string;
}

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_FOUR_ROLES);
const IDENT_RE = /^[A-Za-z0-9._:-]{3,96}$/;
const STRICT_UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * Masks any IPv4/IPv6 client IP to an irreversible coarse network prefix so raw IPs never appear in findings.
 */
export function maskNetworkPrefix(rawIp?: string | null): string {
  if (typeof rawIp !== 'string') {
    return '[UNSPECIFIED_NET]';
  }
  const trimmed = rawIp.trim();
  if (!trimmed) {
    return '[UNSPECIFIED_NET]';
  }
  const v4 = IPV4_RE.exec(trimmed);
  if (v4) {
    const octets = [v4[1], v4[2], v4[3], v4[4]].map((part) => Number.parseInt(part, 10));
    if (octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      return `${octets[0]}.${octets[1]}.0.0/16`;
    }
    return '[MASKED_NET]';
  }
  if (trimmed.includes(':')) {
    // IPv4-mapped IPv6 (::ffff:a.b.c.d) is masked as the embedded IPv4 network.
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(trimmed);
    if (mapped) {
      return maskNetworkPrefix(mapped[1]);
    }
    // Strict IPv6 shape only: hex groups, at most one '::', at most 8 groups. Anything else
    // (for example `10.20.30.40:8080`) must not be echoed, because it would leak a raw IPv4.
    if (
      !/^[0-9a-f:]+$/i.test(trimmed) ||
      trimmed.split('::').length > 2 ||
      trimmed.split(':').length > 8 ||
      trimmed.split(':').some((seg) => !/^[0-9a-f]{0,4}$/i.test(seg))
    ) {
      return '[MASKED_NET]';
    }
    const segments = trimmed.toLowerCase().split(':');
    const prefixSegments = segments.slice(0, 3).map((seg) => (seg.length > 0 ? seg : '0'));
    while (prefixSegments.length < 3) {
      prefixSegments.push('0');
    }
    return `${prefixSegments.join(':')}::/48`;
  }
  return '[MASKED_NET]';
}

/**
 * Strict UTC ISO-8601 timestamp parser rejecting non-Z offsets and calendar rollovers.
 */
export function parseStrictUtcIsoTimestamp(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const match = STRICT_UTC_ISO_RE.exec(raw.trim());
  if (!match) return null;

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = Number.parseInt(match[6], 10);
  const ms = match[7] ? Number.parseInt(match[7], 10) : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(epochMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return null;
  }
  return epochMs;
}

/**
 * Plans deterministic concurrent-session eviction returning exact oldest session IDs to revoke.
 */
export function planConcurrentSessionEvictions(
  sessions: readonly Pick<SessionRecordInput, 'sessionId' | 'createdAtUtc' | 'lastActivityAtUtc'>[],
  maxConcurrentSessions: number
): ConcurrentEvictionPlan {
  if (!Number.isInteger(maxConcurrentSessions) || maxConcurrentSessions < 1) {
    throw new RangeError('maxConcurrentSessions must be a positive integer');
  }

  const normalized = sessions.map((item) => {
    const createdMs = parseStrictUtcIsoTimestamp(item.createdAtUtc);
    const activityMs = parseStrictUtcIsoTimestamp(item.lastActivityAtUtc);
    if (createdMs === null || activityMs === null || !IDENT_RE.test(item.sessionId)) {
      throw new RangeError(`Invalid concurrent session record "${String(item.sessionId)}"`);
    }
    return {
      sessionId: item.sessionId,
      createdMs,
      activityMs,
    };
  });

  normalized.sort((a, b) => {
    if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
    if (a.activityMs !== b.activityMs) return a.activityMs - b.activityMs;
    return a.sessionId.localeCompare(b.sessionId);
  });

  const excessCount = Math.max(0, normalized.length - maxConcurrentSessions);
  const revokeSessionIds = Object.freeze(normalized.slice(0, excessCount).map((s) => s.sessionId));
  const keepSessionIds = Object.freeze(normalized.slice(excessCount).map((s) => s.sessionId));

  return Object.freeze({
    maxAllowed: maxConcurrentSessions,
    totalActive: normalized.length,
    revokeSessionIds,
    keepSessionIds,
  });
}

function buildPolicyReceiptHash(params: {
  allowed: boolean;
  sessionId: string;
  userId: string;
  tenantId: string;
  role: string;
  maskedNetworkPrefix: string;
  mfaStepUpValid: boolean;
  codes: readonly SessionPolicyFailureCode[];
  revokeSessionIds: readonly string[];
  evaluatedAtUtc: string;
}): string {
  const canonical = [
    params.allowed ? 'ALLOW' : 'DENY',
    params.sessionId,
    params.userId,
    params.tenantId,
    params.role,
    params.maskedNetworkPrefix,
    params.mfaStepUpValid ? 'MFA_OK' : 'MFA_NO',
    [...params.codes].sort().join(','),
    [...params.revokeSessionIds].join(','),
    params.evaluatedAtUtc,
  ].join('|');

  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Evaluates a user session against AtithiOps V4 role TTLs, MFA step-up restrictions,
 * revocation epoch, and concurrent session caps fail-closed.
 */
export function evaluateSessionPolicy(
  session: SessionRecordInput,
  context: SessionEvaluationContext
): SessionPolicyDecision {
  const maskedNetworkPrefix = maskNetworkPrefix(session.sourceIp);
  const findings: SessionPolicyFinding[] = [];

  const pushFinding = (
    code: SessionPolicyFailureCode,
    severity: SessionPolicyFinding['severity'],
    message: string
  ) => {
    findings.push(
      Object.freeze({
        code,
        severity,
        message,
        maskedNetworkPrefix,
      })
    );
  };

  if (!IDENT_RE.test(session.sessionId) || !IDENT_RE.test(session.userId) || !IDENT_RE.test(session.tenantId)) {
    pushFinding('INVALID_INPUT', 'HIGH', 'Session identifiers failed validation');
  }

  const normalizedRole = typeof session.role === 'string' ? session.role.trim().toUpperCase() : '';
  const validRole = ALLOWED_ROLE_SET.has(normalizedRole) ? (normalizedRole as AllowedFourRole) : null;
  if (!validRole) {
    pushFinding(
      'FORBIDDEN_ROLE',
      'CRITICAL',
      `Role "${normalizedRole || 'EMPTY'}" forbidden; only ADMIN|BUYER|AGENCY|WORKER permitted`
    );
  }

  const nowMs = parseStrictUtcIsoTimestamp(context.nowUtc);
  const createdMs = parseStrictUtcIsoTimestamp(session.createdAtUtc);
  const lastActivityMs = parseStrictUtcIsoTimestamp(session.lastActivityAtUtc);

  if (nowMs === null || createdMs === null || lastActivityMs === null) {
    pushFinding('INVALID_TIMESTAMP', 'HIGH', 'One or more session timestamps failed strict UTC ISO-8601 parsing');
  } else if (createdMs > nowMs || lastActivityMs > nowMs || lastActivityMs < createdMs) {
    pushFinding('INVALID_TIMESTAMP', 'HIGH', 'Session timestamp chronology is inconsistent');
  }

  if (
    !Number.isInteger(session.epoch) ||
    session.epoch < 0 ||
    !Number.isInteger(context.userRevokedEpoch) ||
    context.userRevokedEpoch < 0
  ) {
    pushFinding('INVALID_INPUT', 'HIGH', 'Session epoch counters must be non-negative integers');
  } else if (session.epoch < context.userRevokedEpoch) {
    pushFinding(
      'REVOCATION_EPOCH_KILLED',
      'CRITICAL',
      `Session epoch ${session.epoch} killed by user revocation epoch ${context.userRevokedEpoch}`
    );
  }

  const limits = validRole ? ROLE_SESSION_POLICY_MAP.get(validRole) ?? null : null;

  if (limits && nowMs !== null && createdMs !== null && lastActivityMs !== null) {
    if (nowMs - lastActivityMs > limits.idleTimeoutMs) {
      pushFinding(
        'IDLE_TIMEOUT_EXCEEDED',
        'HIGH',
        `Role ${limits.role} idle timeout exceeded on network ${maskedNetworkPrefix}`
      );
    }
    if (nowMs - createdMs > limits.absoluteMaxLifetimeMs) {
      pushFinding(
        'ABSOLUTE_LIFETIME_EXCEEDED',
        'HIGH',
        `Role ${limits.role} absolute session lifetime exceeded on network ${maskedNetworkPrefix}`
      );
    }
  }

  let mfaStepUpValid = false;
  const hasMfaGrantSignal =
    session.mfaStepUpGranted === true ||
    (typeof session.mfaStepUpVerifiedAtUtc === 'string' && session.mfaStepUpVerifiedAtUtc.trim().length > 0);

  if (limits && !limits.mfaStepUpAllowed && hasMfaGrantSignal) {
    pushFinding(
      'MFA_STEP_UP_FORBIDDEN_FOR_ROLE',
      'CRITICAL',
      `Role ${limits.role} is strictly forbidden from holding MFA step-up grants`
    );
  } else if (hasMfaGrantSignal) {
    if (!session.mfaStepUpVerifiedAtUtc) {
      pushFinding('MFA_STEP_UP_REQUIRED', 'HIGH', 'MFA step-up verification timestamp missing');
    } else {
      const mfaMs = parseStrictUtcIsoTimestamp(session.mfaStepUpVerifiedAtUtc);
      if (mfaMs === null || nowMs === null) {
        pushFinding('INVALID_TIMESTAMP', 'HIGH', 'MFA step-up timestamp failed strict UTC ISO-8601 parsing');
      } else if (mfaMs > nowMs || nowMs - mfaMs > MFA_STEP_UP_MAX_AGE_MS) {
        pushFinding('MFA_STEP_UP_STALE', 'HIGH', 'MFA step-up freshness exceeded 10m ceiling');
      } else {
        mfaStepUpValid = true;
      }
    }
  }

  if (context.requireMfaStepUp === true) {
    if (limits && !limits.mfaStepUpAllowed) {
      pushFinding(
        'MFA_STEP_UP_FORBIDDEN_FOR_ROLE',
        'CRITICAL',
        `Action requiring MFA step-up cannot be performed by role ${limits.role}`
      );
    } else if (!hasMfaGrantSignal) {
      pushFinding('MFA_STEP_UP_REQUIRED', 'HIGH', 'Fresh MFA step-up (<=10m) is required');
    }
  }

  let evictionPlan: ConcurrentEvictionPlan | null = null;
  if (context.activeSessionsForUser && limits) {
    const cap = context.maxConcurrentSessions ?? limits.defaultMaxConcurrentSessions;
    try {
      evictionPlan = planConcurrentSessionEvictions(context.activeSessionsForUser, cap);
      if (evictionPlan.revokeSessionIds.includes(session.sessionId)) {
        pushFinding(
          'CONCURRENT_SESSION_LIMIT_EXCEEDED',
          'MEDIUM',
          `Session evicted due to concurrent limit (${cap}) on network ${maskedNetworkPrefix}`
        );
      }
    } catch (err) {
      pushFinding(
        'INVALID_INPUT',
        'HIGH',
        err instanceof Error ? err.message : 'Invalid concurrent session list'
      );
    }
  }

  const allowed = findings.length === 0;
  const policyReceiptSha256 = buildPolicyReceiptHash({
    allowed,
    sessionId: session.sessionId,
    userId: session.userId,
    tenantId: session.tenantId,
    role: validRole ?? 'INVALID',
    maskedNetworkPrefix,
    mfaStepUpValid,
    codes: findings.map((f) => f.code),
    revokeSessionIds: evictionPlan ? evictionPlan.revokeSessionIds : [],
    evaluatedAtUtc: context.nowUtc,
  });

  return Object.freeze({
    allowed,
    sessionId: session.sessionId,
    userId: session.userId,
    tenantId: session.tenantId,
    role: validRole ?? 'INVALID',
    maskedNetworkPrefix,
    mfaStepUpValid,
    findings: Object.freeze(findings),
    evictionPlan,
    evaluatedAtUtc: context.nowUtc,
    policyReceiptSha256,
  });
}
