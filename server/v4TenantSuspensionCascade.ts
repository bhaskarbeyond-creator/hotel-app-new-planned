/**
 * AtithiOps V4 — Zero-Dependency Tenant & Agency Suspension Cascade Guard
 *
 * Deterministic state-machine, dual-control RBAC, revocation planner, and
 * statutory ledger preservation guard for Pan-India multi-tenant offboarding:
 *   - Lifecycle states: `ACTIVE -> SOFT_FROZEN -> SUSPENDED -> OFFBOARDING -> ARCHIVED`
 *     plus reversible reactivation (`SOFT_FROZEN | SUSPENDED -> ACTIVE`)
 *   - Strict 4-role model (`ADMIN | BUYER | AGENCY | WORKER` — zero `SYSTEM`/`OPERATOR`)
 *   - Checker strictly requires `ADMIN` + verified MFA step-up + `maker !== checker`
 *   - Hard suspension / offboarding / archive blocked while active shifts are in-flight
 *     (`IN_FLIGHT_SHIFT`) or BigInt worker DBT payouts remain unsettled (`UNSETTLED_PAYOUT`)
 *   - Always preserves 8-year read-only `tax` / `EPFO` / `audit` legal-hold ledgers
 *   - Emits deterministic SHA-256 cascade receipt hash
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedFourRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const TENANT_LIFECYCLE_STATES = [
  'ACTIVE',
  'SOFT_FROZEN',
  'SUSPENDED',
  'OFFBOARDING',
  'ARCHIVED',
] as const;
export type TenantLifecycleState = (typeof TENANT_LIFECYCLE_STATES)[number];

export type TenantEntityType = 'BUYER_TENANT' | 'AGENCY_VENDOR';

export type SuspensionBlockCode =
  | 'INVALID_INPUT'
  | 'INVALID_STATE_TRANSITION'
  | 'FORBIDDEN_ROLE'
  | 'NON_ADMIN_CHECKER'
  | 'NON_ADMIN_MAKER'
  | 'SELF_APPROVAL_FORBIDDEN'
  | 'MFA_STEP_UP_REQUIRED'
  | 'IN_FLIGHT_SHIFT'
  | 'UNSETTLED_PAYOUT'
  | 'LEGAL_HOLD_LEDGER_PRESERVATION_REQUIRED';

export interface TenantSuspensionRequest {
  tenantId: string;
  entityType: TenantEntityType;
  fromState: TenantLifecycleState;
  toState: TenantLifecycleState;
  makerActorId: string;
  makerRole: string;
  checkerActorId: string;
  checkerRole: string;
  checkerMfaVerified: boolean;
  checkerMfaGrantId?: string | null;
  reasonCode: string;
  executedAtIso: string;
  inFlightShiftCount: number;
  unsettledWorkerDbtPaise: bigint | string;
  purgeFinancialLedgers?: boolean;
  reactivationClearanceId?: string | null;
}

export interface RevocationPlan {
  blockNewBookings: boolean;
  revokeSessionTokens: boolean;
  revokeApiKeys: boolean;
  disableWebhookEndpoints: boolean;
  allowInFlightShiftCompletion: boolean;
  allowWorkerDbtSettlement: boolean;
  actions: readonly string[];
}

export interface PreservedLegalHoldLedger {
  ledgerId: string;
  retentionYears: 8;
  readOnly: true;
  legalHold: true;
}

export interface TenantSuspensionCascadeResult {
  allowed: boolean;
  status: 'EXECUTED' | 'BLOCKED';
  tenantId: string;
  entityType: TenantEntityType | string;
  fromState: TenantLifecycleState;
  toState: TenantLifecycleState;
  blockCodes: readonly SuspensionBlockCode[];
  reasons: readonly string[];
  revocationPlan: RevocationPlan | null;
  preservedReadOnlyLedgers: readonly PreservedLegalHoldLedger[];
  receiptSha256: string | null;
  executedAtIso: string;
}

const ALLOWED_TRANSITIONS: Readonly<Record<TenantLifecycleState, readonly TenantLifecycleState[]>> = {
  ACTIVE: ['SOFT_FROZEN', 'SUSPENDED'],
  SOFT_FROZEN: ['ACTIVE', 'SUSPENDED', 'OFFBOARDING'],
  SUSPENDED: ['ACTIVE', 'OFFBOARDING'],
  OFFBOARDING: ['ARCHIVED'],
  ARCHIVED: [],
};

const HARD_STOP_STATES = new Set<TenantLifecycleState>(['SUSPENDED', 'OFFBOARDING', 'ARCHIVED']);
const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_FOUR_ROLES);
const FORBIDDEN_ROLES = new Set<string>(['SYSTEM', 'OPERATOR', 'SUPER_ADMIN']);
const STATE_SET = new Set<string>(TENANT_LIFECYCLE_STATES);

const IDENT_RE = /^[A-Za-z0-9._:-]{3,96}$/;
const REASON_CODE_RE = /^[A-Z][A-Z0-9_]{2,63}$/;
const UNSIGNED_PAISE_RE = /^(?:0|[1-9]\d*)$/;
const ISO_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

const STATUTORY_READ_ONLY_LEDGERS: readonly PreservedLegalHoldLedger[] = Object.freeze([
  Object.freeze({ ledgerId: 'audit_digest_chain', retentionYears: 8, readOnly: true, legalHold: true }),
  Object.freeze({ ledgerId: 'epfo_esic_compliance_ledger', retentionYears: 8, readOnly: true, legalHold: true }),
  Object.freeze({ ledgerId: 'tax_gst_tds_ledger', retentionYears: 8, readOnly: true, legalHold: true }),
  Object.freeze({ ledgerId: 'worker_dbt_zero_fee_payouts', retentionYears: 8, readOnly: true, legalHold: true }),
]);

function parseBigIntPaise(raw: unknown): bigint | null {
  if (typeof raw === 'bigint') return raw >= 0n ? raw : null;
  if (typeof raw === 'string' && UNSIGNED_PAISE_RE.test(raw)) return BigInt(raw);
  return null;
}

function isValidIsoTimestamp(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const m = ISO_TS_RE.exec(raw);
  if (!m) return false;
  // Date.parse silently rolls 2027-02-31 over to March; reject impossible calendar dates.
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return false;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed);
}

/** Bounded, printable echo of caller-controlled text for reasons and messages. */
function safeEcho(raw: unknown): string {
  return String(raw).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 32);
}

function buildRevocationPlan(toState: TenantLifecycleState): RevocationPlan {
  if (toState === 'ACTIVE') {
    return {
      blockNewBookings: false,
      revokeSessionTokens: false,
      revokeApiKeys: false,
      disableWebhookEndpoints: false,
      allowInFlightShiftCompletion: true,
      allowWorkerDbtSettlement: true,
      actions: ['RESTORE_BOOKING_ACCEPTANCE', 'ENABLE_TENANT_SESSIONS'],
    };
  }
  if (toState === 'SOFT_FROZEN') {
    return {
      blockNewBookings: true,
      revokeSessionTokens: false,
      revokeApiKeys: false,
      disableWebhookEndpoints: false,
      allowInFlightShiftCompletion: true,
      allowWorkerDbtSettlement: true,
      actions: ['BLOCK_NEW_BOOKINGS', 'DRAIN_IN_FLIGHT_SHIFTS_AND_DBT_PAYOUTS'],
    };
  }
  return {
    blockNewBookings: true,
    revokeSessionTokens: true,
    revokeApiKeys: true,
    disableWebhookEndpoints: true,
    allowInFlightShiftCompletion: false,
    allowWorkerDbtSettlement: false,
    actions: [
      'BLOCK_NEW_BOOKINGS',
      'DISABLE_WEBHOOK_ENDPOINTS',
      'REVOKE_ALL_API_KEYS',
      'REVOKE_ALL_SESSION_TOKENS',
      'LOCK_STATUTORY_LEDGERS_READ_ONLY',
    ],
  };
}

/**
 * Evaluates a tenant/agency suspension, reactivation, or offboarding cascade
 * transition fail-closed and computes a deterministic SHA-256 audit receipt.
 */
export function evaluateTenantSuspensionCascade(
  req: TenantSuspensionRequest
): TenantSuspensionCascadeResult {
  const blockCodes: SuspensionBlockCode[] = [];
  const reasons: string[] = [];

  if (!req || typeof req !== 'object') {
    return {
      allowed: false,
      status: 'BLOCKED',
      tenantId: '',
      entityType: '',
      fromState: 'ACTIVE',
      toState: 'SUSPENDED',
      blockCodes: ['INVALID_INPUT'],
      reasons: ['Request payload must be an object'],
      revocationPlan: null,
      preservedReadOnlyLedgers: STATUTORY_READ_ONLY_LEDGERS,
      receiptSha256: null,
      executedAtIso: '',
    };
  }

  if (typeof req.tenantId !== 'string' || !IDENT_RE.test(req.tenantId)) {
    blockCodes.push('INVALID_INPUT');
    reasons.push('Valid tenantId is required');
  }
  if (req.entityType !== 'BUYER_TENANT' && req.entityType !== 'AGENCY_VENDOR') {
    blockCodes.push('INVALID_INPUT');
    reasons.push('entityType must be BUYER_TENANT or AGENCY_VENDOR');
  }
  if (typeof req.reasonCode !== 'string' || !REASON_CODE_RE.test(req.reasonCode)) {
    blockCodes.push('INVALID_INPUT');
    reasons.push('reasonCode must be UPPER_SNAKE_CASE (3..64 chars)');
  }
  if (!isValidIsoTimestamp(req.executedAtIso)) {
    blockCodes.push('INVALID_INPUT');
    reasons.push('executedAtIso must be a valid ISO-8601 timestamp');
  }
  if (!STATE_SET.has(req.fromState) || !STATE_SET.has(req.toState)) {
    blockCodes.push('INVALID_STATE_TRANSITION');
    reasons.push(`Unsupported lifecycle state transition "${safeEcho(req.fromState)} -> ${safeEcho(req.toState)}"`);
  } else if (!ALLOWED_TRANSITIONS[req.fromState].includes(req.toState)) {
    blockCodes.push('INVALID_STATE_TRANSITION');
    reasons.push(`Transition ${req.fromState} -> ${req.toState} is not permitted`);
  }

  // Strict 4-role RBAC + maker-checker enforcement
  const makerRoleUpper = typeof req.makerRole === 'string' ? req.makerRole.trim().toUpperCase() : '';
  const checkerRoleUpper = typeof req.checkerRole === 'string' ? req.checkerRole.trim().toUpperCase() : '';

  if (FORBIDDEN_ROLES.has(makerRoleUpper) || FORBIDDEN_ROLES.has(checkerRoleUpper)) {
    blockCodes.push('FORBIDDEN_ROLE');
    reasons.push('Non-product roles SYSTEM/OPERATOR are permanently forbidden');
  } else {
    if (!ALLOWED_ROLE_SET.has(makerRoleUpper) || makerRoleUpper !== 'ADMIN') {
      blockCodes.push('NON_ADMIN_MAKER');
      reasons.push('Maker initiating tenant suspension must hold ADMIN role');
    }
    if (!ALLOWED_ROLE_SET.has(checkerRoleUpper) || checkerRoleUpper !== 'ADMIN') {
      blockCodes.push('NON_ADMIN_CHECKER');
      reasons.push('Checker approving tenant suspension strictly requires ADMIN role');
    }
  }

  if (
    typeof req.makerActorId !== 'string' ||
    !IDENT_RE.test(req.makerActorId) ||
    typeof req.checkerActorId !== 'string' ||
    !IDENT_RE.test(req.checkerActorId)
  ) {
    blockCodes.push('INVALID_INPUT');
    reasons.push('Valid makerActorId and checkerActorId are required');
  } else if (req.makerActorId.trim().toLowerCase() === req.checkerActorId.trim().toLowerCase()) {
    blockCodes.push('SELF_APPROVAL_FORBIDDEN');
    reasons.push('Dual-control maker !== checker invariant violated');
  }

  if (
    req.checkerMfaVerified !== true ||
    typeof req.checkerMfaGrantId !== 'string' ||
    !IDENT_RE.test(req.checkerMfaGrantId)
  ) {
    blockCodes.push('MFA_STEP_UP_REQUIRED');
    reasons.push('Checker ADMIN must present verified MFA step-up grant');
  }

  // In-flight shifts & unsettled BigInt DBT payout checks for hard stop / offboard states
  if (!Number.isInteger(req.inFlightShiftCount) || req.inFlightShiftCount < 0) {
    blockCodes.push('INVALID_INPUT');
    reasons.push('inFlightShiftCount must be a non-negative integer');
  }
  const unsettledPaise = parseBigIntPaise(req.unsettledWorkerDbtPaise);
  if (unsettledPaise === null) {
    blockCodes.push('INVALID_INPUT');
    reasons.push('unsettledWorkerDbtPaise must be a non-negative integer bigint or decimal string');
  }

  if (HARD_STOP_STATES.has(req.toState)) {
    if (req.inFlightShiftCount > 0) {
      blockCodes.push('IN_FLIGHT_SHIFT');
      reasons.push(
        `Cannot move to ${req.toState} while ${req.inFlightShiftCount} in-flight shift(s) are active; apply SOFT_FROZEN first`
      );
    }
    if (unsettledPaise !== null && unsettledPaise > 0n) {
      blockCodes.push('UNSETTLED_PAYOUT');
      reasons.push(
        `Cannot move to ${req.toState} with unsettled worker DBT payouts (${unsettledPaise.toString()} paise remaining)`
      );
    }
  }

  if (req.toState === 'ACTIVE' && (typeof req.reactivationClearanceId !== 'string' || !IDENT_RE.test(req.reactivationClearanceId))) {
    blockCodes.push('INVALID_INPUT');
    reasons.push('Reactivation to ACTIVE requires non-empty reactivationClearanceId');
  }

  if (req.purgeFinancialLedgers !== undefined && req.purgeFinancialLedgers !== false) {
    blockCodes.push('LEGAL_HOLD_LEDGER_PRESERVATION_REQUIRED');
    reasons.push('Statutory tax, EPFO/ESIC, DBT payout, and audit ledgers are immutable and cannot be purged');
  }

  const uniqueCodes = [...new Set(blockCodes)].sort();
  if (uniqueCodes.length > 0) {
    return {
      allowed: false,
      status: 'BLOCKED',
      tenantId: String(req.tenantId ?? ''),
      entityType: String(req.entityType ?? ''),
      fromState: req.fromState,
      toState: req.toState,
      blockCodes: uniqueCodes,
      reasons,
      revocationPlan: null,
      preservedReadOnlyLedgers: STATUTORY_READ_ONLY_LEDGERS,
      receiptSha256: null,
      executedAtIso: String(req.executedAtIso ?? ''),
    };
  }

  const revocationPlan = buildRevocationPlan(req.toState);
  const canonicalReceiptPayload = JSON.stringify({
    checkerActorId: req.checkerActorId,
    checkerMfaGrantId: req.checkerMfaGrantId,
    entityType: req.entityType,
    executedAtIso: req.executedAtIso,
    fromState: req.fromState,
    inFlightShiftCount: req.inFlightShiftCount,
    makerActorId: req.makerActorId,
    preservedLedgerIds: STATUTORY_READ_ONLY_LEDGERS.map((l) => l.ledgerId),
    reactivationClearanceId: req.reactivationClearanceId ?? null,
    reasonCode: req.reasonCode,
    revocationActions: revocationPlan.actions,
    tenantId: req.tenantId,
    toState: req.toState,
    unsettledWorkerDbtPaise: unsettledPaise!.toString(),
  });
  const receiptSha256 = crypto.createHash('sha256').update(canonicalReceiptPayload, 'utf8').digest('hex');

  return {
    allowed: true,
    status: 'EXECUTED',
    tenantId: req.tenantId,
    entityType: req.entityType,
    fromState: req.fromState,
    toState: req.toState,
    blockCodes: [],
    reasons: [],
    revocationPlan,
    preservedReadOnlyLedgers: STATUTORY_READ_ONLY_LEDGERS,
    receiptSha256,
    executedAtIso: req.executedAtIso,
  };
}
