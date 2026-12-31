/**
 * AtithiOps V14.84 — Pack W19 Standalone Maker-Checker, Single-Use MFA & Atomic Tx Order Contract
 *
 * Pure, framework-agnostic guard functions closing maker-checker bypass, MFA replay/scope/TTL
 * bypass, and non-atomic financial decision commit ordering:
 *   (a) `assertMakerCheckerSeparation` — ignores untrusted `bodyMakerUserId`, requires persisted maker,
 *       blocks self-approval (`400 SELF_APPROVAL_FORBIDDEN`).
 *   (b) `assertStepUpGrantValid` — enforces single-use (`409 MFA_GRANT_REUSED`), bounded <=5m TTL
 *       (`400 MFA_GRANT_TTL_EXCEEDED`), non-expiry (`401 STEP_UP_GRANT_EXPIRED`), tenant isolation
 *       (`403 FORBIDDEN`), and action binding (`403 FORBIDDEN`).
 *   (c) `assertAtomicFinanceDecisionOrder` — verifies exact 7-step commit sequence:
 *       `maker_checker -> advisory_lock -> terminal_check -> consume_mfa -> insert_decision -> insert_posting -> commit`.
 */

export const DEFAULT_MFA_STEP_UP_MAX_TTL_MS = 300_000; // 5 minutes

export const ATOMIC_FINANCE_DECISION_ORDER = [
  'maker_checker',
  'advisory_lock',
  'terminal_check',
  'consume_mfa',
  'insert_decision',
  'insert_posting',
  'commit',
] as const;

export type AtomicFinanceDecisionStep = (typeof ATOMIC_FINANCE_DECISION_ORDER)[number];

export interface MakerCheckerInput {
  persistedMakerUserId: string | null | undefined;
  checkerUserId: string | null | undefined;
  /** Untrusted request-body maker hint — intentionally ignored for all security decisions. */
  bodyMakerUserId?: unknown;
}

export type MakerCheckerResult =
  | {
      ok: true;
      status: 200;
      makerUserId: string;
      checkerUserId: string;
      bodyMakerIgnored: true;
    }
  | {
      ok: false;
      status: 409 | 401 | 400;
      error: 'PROPOSAL_MAKER_MISSING' | 'CHECKER_IDENTITY_REQUIRED' | 'SELF_APPROVAL_FORBIDDEN';
      message: string;
      bodyMakerIgnored: true;
    };

export interface StepUpGrantRecord {
  id?: string | null;
  tenantId?: string | null;
  tenant_id?: string | null;
  userId?: string | null;
  user_id?: string | null;
  action?: string | null;
  issuedAt?: number | string | Date | null;
  issued_at?: number | string | Date | null;
  createdAt?: number | string | Date | null;
  created_at?: number | string | Date | null;
  expiresAt?: number | string | Date | null;
  expires_at?: number | string | Date | null;
  consumedAt?: number | string | Date | null;
  consumed_at?: number | string | Date | null;
  used?: boolean | null;
  revokedAt?: number | string | Date | null;
  revoked_at?: number | string | Date | null;
}

export interface StepUpGrantValidationInput {
  grant: StepUpGrantRecord | null | undefined;
  nowMs?: number;
  maxTtlMs?: number;
  requiredAction: string;
  tenantId: string;
  expectedUserId?: string;
}

export type StepUpGrantValidationResult =
  | {
      ok: true;
      status: 200;
      tenantId: string;
      action: string;
      expiresAtMs: number;
      ttlMs: number;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 409;
      error:
        | 'STEP_UP_GRANT_REQUIRED'
        | 'FORBIDDEN'
        | 'MFA_GRANT_REUSED'
        | 'MFA_GRANT_TTL_EXCEEDED'
        | 'STEP_UP_GRANT_EXPIRED';
      message: string;
    };

export type AtomicOrderValidationResult =
  | {
      ok: true;
      status: 200;
      steps: readonly AtomicFinanceDecisionStep[];
    }
  | {
      ok: false;
      status: 409;
      error: 'INVALID_ATOMIC_TX_ORDER';
      message: string;
      expectedOrder: readonly AtomicFinanceDecisionStep[];
      actualOrder: readonly string[];
      mismatchIndex: number;
    };

function normalizeNonEmptyId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.toLowerCase() : null;
}

function parseEpochMs(value: number | string | Date | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/**
 * Enforces strict maker-checker separation using ONLY the persisted proposal maker identity.
 * Untrusted `bodyMakerUserId` is unconditionally ignored to prevent request-body spoofing.
 */
export function assertMakerCheckerSeparation(input: MakerCheckerInput): MakerCheckerResult {
  // Explicitly ignore untrusted bodyMakerUserId; only persistedMakerUserId is authoritative.
  void input.bodyMakerUserId;

  const makerUserId = normalizeNonEmptyId(input.persistedMakerUserId);
  if (!makerUserId) {
    return {
      ok: false,
      status: 409,
      error: 'PROPOSAL_MAKER_MISSING',
      message: 'Proposal maker identity is missing from durable storage; approval blocked.',
      bodyMakerIgnored: true,
    };
  }

  const checkerUserId = normalizeNonEmptyId(input.checkerUserId);
  if (!checkerUserId) {
    return {
      ok: false,
      status: 401,
      error: 'CHECKER_IDENTITY_REQUIRED',
      message: 'Authenticated checker identity is required.',
      bodyMakerIgnored: true,
    };
  }

  if (makerUserId === checkerUserId) {
    return {
      ok: false,
      status: 400,
      error: 'SELF_APPROVAL_FORBIDDEN',
      message: 'Proposal maker cannot approve or post their own finance control decision.',
      bodyMakerIgnored: true,
    };
  }

  return {
    ok: true,
    status: 200,
    makerUserId,
    checkerUserId,
    bodyMakerIgnored: true,
  };
}

/**
 * Validates a single-use MFA step-up grant for tenant scope, action binding, single-use state,
 * maximum TTL (<= 300,000 ms / 5 min), and expiration boundary.
 */
export function assertStepUpGrantValid(
  input: StepUpGrantValidationInput
): StepUpGrantValidationResult {
  const { grant } = input;
  if (!grant || typeof grant !== 'object' || Array.isArray(grant)) {
    return {
      ok: false,
      status: 401,
      error: 'STEP_UP_GRANT_REQUIRED',
      message: 'Valid MFA step-up grant is required.',
    };
  }

  const expectedTenant = normalizeNonEmptyId(input.tenantId);
  const grantTenant = normalizeNonEmptyId(grant.tenantId ?? grant.tenant_id);
  if (!expectedTenant || !grantTenant || grantTenant !== expectedTenant) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: 'MFA step-up grant does not belong to the active tenant.',
    };
  }

  if (input.expectedUserId !== undefined) {
    const expectedUser = normalizeNonEmptyId(input.expectedUserId);
    const grantUser = normalizeNonEmptyId(grant.userId ?? grant.user_id);
    if (!expectedUser || !grantUser || grantUser !== expectedUser) {
      return {
        ok: false,
        status: 403,
        error: 'FORBIDDEN',
        message: 'MFA step-up grant does not match the authenticated checker.',
      };
    }
  }

  const expectedAction = typeof input.requiredAction === 'string' ? input.requiredAction.trim() : '';
  const grantAction = typeof grant.action === 'string' ? grant.action.trim() : '';
  if (!expectedAction || !grantAction || grantAction !== expectedAction) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: 'MFA step-up grant action does not match the requested operation.',
    };
  }

  const isConsumed =
    grant.used === true ||
    (grant.consumedAt !== null && grant.consumedAt !== undefined) ||
    (grant.consumed_at !== null && grant.consumed_at !== undefined) ||
    (grant.revokedAt !== null && grant.revokedAt !== undefined) ||
    (grant.revoked_at !== null && grant.revoked_at !== undefined);
  if (isConsumed) {
    return {
      ok: false,
      status: 409,
      error: 'MFA_GRANT_REUSED',
      message: 'MFA step-up grant has already been consumed or revoked.',
    };
  }

  const nowMs =
    typeof input.nowMs === 'number' && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const requestedMaxTtl =
    typeof input.maxTtlMs === 'number' && Number.isFinite(input.maxTtlMs) && input.maxTtlMs > 0
      ? input.maxTtlMs
      : DEFAULT_MFA_STEP_UP_MAX_TTL_MS;
  const effectiveMaxTtlMs = Math.min(requestedMaxTtl, DEFAULT_MFA_STEP_UP_MAX_TTL_MS);

  const expiresAtMs = parseEpochMs(grant.expiresAt ?? grant.expires_at);
  if (expiresAtMs === null) {
    return {
      ok: false,
      status: 401,
      error: 'STEP_UP_GRANT_EXPIRED',
      message: 'MFA step-up grant expiration timestamp is missing or malformed.',
    };
  }

  const issuedAtMs = parseEpochMs(
    grant.issuedAt ?? grant.issued_at ?? grant.createdAt ?? grant.created_at
  );
  const ttlMs = issuedAtMs !== null ? expiresAtMs - issuedAtMs : expiresAtMs - nowMs;

  if (issuedAtMs !== null && expiresAtMs <= issuedAtMs) {
    return {
      ok: false,
      status: 401,
      error: 'STEP_UP_GRANT_EXPIRED',
      message: 'MFA step-up grant has an invalid lifetime.',
    };
  }

  if (ttlMs > effectiveMaxTtlMs) {
    return {
      ok: false,
      status: 400,
      error: 'MFA_GRANT_TTL_EXCEEDED',
      message: `MFA step-up grant TTL (${ttlMs}ms) exceeds maximum allowed (${effectiveMaxTtlMs}ms).`,
    };
  }

  if (nowMs >= expiresAtMs) {
    return {
      ok: false,
      status: 401,
      error: 'STEP_UP_GRANT_EXPIRED',
      message: 'MFA step-up grant has expired.',
    };
  }

  return {
    ok: true,
    status: 200,
    tenantId: grantTenant,
    action: grantAction,
    expiresAtMs,
    ttlMs,
  };
}

/**
 * Verifies the strict atomic transaction sequence for finance decision commits:
 *   maker_checker -> advisory_lock -> terminal_check -> consume_mfa -> insert_decision -> insert_posting -> commit
 */
export function assertAtomicFinanceDecisionOrder(
  steps: readonly string[] | null | undefined
): AtomicOrderValidationResult {
  if (!Array.isArray(steps)) {
    return {
      ok: false,
      status: 409,
      error: 'INVALID_ATOMIC_TX_ORDER',
      message: 'Atomic finance decision transaction steps must be an ordered array.',
      expectedOrder: ATOMIC_FINANCE_DECISION_ORDER,
      actualOrder: [],
      mismatchIndex: 0,
    };
  }

  const actualOrder = steps.map((s) => String(s));
  const minLen = Math.min(actualOrder.length, ATOMIC_FINANCE_DECISION_ORDER.length);
  for (let i = 0; i < minLen; i++) {
    if (actualOrder[i] !== ATOMIC_FINANCE_DECISION_ORDER[i]) {
      return {
        ok: false,
        status: 409,
        error: 'INVALID_ATOMIC_TX_ORDER',
        message: `Atomic finance transaction order mismatch at step ${i}: expected '${ATOMIC_FINANCE_DECISION_ORDER[i]}', got '${actualOrder[i]}'.`,
        expectedOrder: ATOMIC_FINANCE_DECISION_ORDER,
        actualOrder,
        mismatchIndex: i,
      };
    }
  }

  if (actualOrder.length !== ATOMIC_FINANCE_DECISION_ORDER.length) {
    return {
      ok: false,
      status: 409,
      error: 'INVALID_ATOMIC_TX_ORDER',
      message: `Atomic finance transaction step count mismatch: expected ${ATOMIC_FINANCE_DECISION_ORDER.length}, got ${actualOrder.length}.`,
      expectedOrder: ATOMIC_FINANCE_DECISION_ORDER,
      actualOrder,
      mismatchIndex: minLen,
    };
  }

  return {
    ok: true,
    status: 200,
    steps: [...ATOMIC_FINANCE_DECISION_ORDER],
  };
}
