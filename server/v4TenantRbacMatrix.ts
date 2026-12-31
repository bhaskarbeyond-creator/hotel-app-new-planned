/**
 * Exhaustive 4-Role × Cross-Tenant Authorization Matrix Evaluator.
 *
 * Security invariants:
 *   - Default-deny RBAC: only the 4 authenticated application roles
 *     (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) are recognized; any other role fails closed (`403 FORBIDDEN`).
 *   - Strict tenant boundary: `actorTenantId` and `targetTenantId` must both be non-empty
 *     and equal — cross-tenant access is denied for ALL roles including `ADMIN`.
 *   - Property isolation: `BUYER` bookings & exports enforce matching `actorPropertyId === resourcePropertyId`;
 *     `BUYER` export jobs additionally enforce same-owner `actorUserId === resourceOwnerUserId`.
 *   - Agency isolation: `AGENCY` dispatch & export operations fail closed across agencies or owners.
 *   - Worker self-isolation: `WORKER` payout & KYC reads/submissions strictly require `actorUserId === resourceOwnerUserId`.
 *   - Maker-checker / privilege escalation protection: non-ADMIN role escalation fails closed; self-approval fails closed.
 */

export const APP_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AppRole = (typeof APP_ROLES)[number];

export const RBAC_RESOURCES = [
  'ADMIN_CONSOLE',
  'TENANT_SETTINGS',
  'BOOKING',
  'EXPORT_JOB',
  'AGENCY_DISPATCH',
  'WORKER_PAYOUT',
  'WORKER_KYC',
  'APPROVAL_DECISION',
] as const;
export type RbacResource = (typeof RBAC_RESOURCES)[number];

export const RBAC_ACTIONS = [
  'READ',
  'WRITE',
  'EXPORT',
  'APPROVE',
  'ESCALATE_ROLE',
] as const;
export type RbacAction = (typeof RBAC_ACTIONS)[number];

export interface TenantRbacRequest {
  readonly actorRole: AppRole | string | null | undefined;
  readonly actorTenantId: string | null | undefined;
  readonly targetTenantId: string | null | undefined;
  readonly resource: RbacResource | string;
  readonly action: RbacAction | string;
  readonly actorUserId?: string | null;
  readonly resourceOwnerUserId?: string | null;
  readonly actorPropertyId?: string | null;
  readonly resourcePropertyId?: string | null;
  readonly actorAgencyId?: string | null;
  readonly resourceAgencyId?: string | null;
}

export type TenantRbacReason =
  | 'AUTHORIZED'
  | 'INVALID_ROLE'
  | 'MISSING_TENANT_CONTEXT'
  | 'CROSS_TENANT_DENIED'
  | 'ROLE_ESCALATION_DENIED'
  | 'CROSS_PROPERTY_DENIED'
  | 'CROSS_AGENCY_DENIED'
  | 'OWNERSHIP_MISMATCH'
  | 'RESOURCE_OR_ACTION_DENIED';

export interface TenantRbacDecision {
  readonly allowed: boolean;
  readonly status: 200 | 403;
  readonly code: 'ALLOWED' | 'FORBIDDEN';
  readonly reason: TenantRbacReason;
}

const ALLOWED_ROLE_SET = new Set<string>(APP_ROLES);
const KNOWN_RESOURCE_SET = new Set<string>(RBAC_RESOURCES);
const KNOWN_ACTION_SET = new Set<string>(RBAC_ACTIONS);

function allow(): TenantRbacDecision {
  return {
    allowed: true,
    status: 200,
    code: 'ALLOWED',
    reason: 'AUTHORIZED',
  };
}

function deny(reason: Exclude<TenantRbacReason, 'AUTHORIZED'>): TenantRbacDecision {
  return {
    allowed: false,
    status: 403,
    code: 'FORBIDDEN',
    reason,
  };
}

function normId(raw: string | null | undefined): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

const ADMIN_MATRIX: Readonly<Record<RbacResource, readonly RbacAction[]>> = {
  ADMIN_CONSOLE: ['READ', 'WRITE', 'APPROVE', 'ESCALATE_ROLE'],
  TENANT_SETTINGS: ['READ', 'WRITE', 'APPROVE'],
  BOOKING: ['READ', 'WRITE'],
  EXPORT_JOB: ['READ', 'WRITE', 'EXPORT'],
  AGENCY_DISPATCH: ['READ', 'WRITE'],
  WORKER_PAYOUT: ['READ'],
  WORKER_KYC: ['READ'],
  APPROVAL_DECISION: ['READ', 'APPROVE'],
};

const BUYER_MATRIX: Readonly<Record<RbacResource, readonly RbacAction[]>> = {
  ADMIN_CONSOLE: [],
  TENANT_SETTINGS: [],
  BOOKING: ['READ', 'WRITE'],
  EXPORT_JOB: ['READ', 'WRITE', 'EXPORT'],
  AGENCY_DISPATCH: [],
  WORKER_PAYOUT: [],
  WORKER_KYC: [],
  APPROVAL_DECISION: ['READ'],
};

const AGENCY_MATRIX: Readonly<Record<RbacResource, readonly RbacAction[]>> = {
  ADMIN_CONSOLE: [],
  TENANT_SETTINGS: [],
  BOOKING: ['READ'],
  EXPORT_JOB: ['READ', 'WRITE', 'EXPORT'],
  AGENCY_DISPATCH: ['READ', 'WRITE'],
  WORKER_PAYOUT: [],
  WORKER_KYC: [],
  APPROVAL_DECISION: [],
};

const WORKER_MATRIX: Readonly<Record<RbacResource, readonly RbacAction[]>> = {
  ADMIN_CONSOLE: [],
  TENANT_SETTINGS: [],
  BOOKING: ['READ'],
  EXPORT_JOB: [],
  AGENCY_DISPATCH: [],
  WORKER_PAYOUT: ['READ'],
  WORKER_KYC: ['READ', 'WRITE'],
  APPROVAL_DECISION: [],
};

const ROLE_MATRICES: Readonly<Record<AppRole, Readonly<Record<RbacResource, readonly RbacAction[]>>>> = {
  ADMIN: ADMIN_MATRIX,
  BUYER: BUYER_MATRIX,
  AGENCY: AGENCY_MATRIX,
  WORKER: WORKER_MATRIX,
};

/**
 * Evaluates a fail-closed authorization decision over the 4-role × cross-tenant × ownership matrix.
 */
export function evaluateTenantRbacDecision(
  request: TenantRbacRequest
): TenantRbacDecision {
  const roleStr = typeof request.actorRole === 'string' ? request.actorRole : '';
  if (!ALLOWED_ROLE_SET.has(roleStr)) {
    return deny('INVALID_ROLE');
  }
  const role = roleStr as AppRole;

  const actorTenantId = normId(request.actorTenantId);
  const targetTenantId = normId(request.targetTenantId);
  if (!actorTenantId || !targetTenantId) {
    return deny('MISSING_TENANT_CONTEXT');
  }
  if (actorTenantId !== targetTenantId) {
    return deny('CROSS_TENANT_DENIED');
  }

  if (!KNOWN_RESOURCE_SET.has(request.resource) || !KNOWN_ACTION_SET.has(request.action)) {
    return deny('RESOURCE_OR_ACTION_DENIED');
  }
  const resource = request.resource as RbacResource;
  const action = request.action as RbacAction;

  // Privilege escalation guard
  if (
    role !== 'ADMIN' &&
    (action === 'ESCALATE_ROLE' ||
      resource === 'ADMIN_CONSOLE' ||
      resource === 'TENANT_SETTINGS')
  ) {
    return deny('ROLE_ESCALATION_DENIED');
  }

  const permittedActions = ROLE_MATRICES[role][resource];
  if (!permittedActions.includes(action)) {
    return deny('RESOURCE_OR_ACTION_DENIED');
  }

  const actorUserId = normId(request.actorUserId);
  const ownerUserId = normId(request.resourceOwnerUserId);
  const actorPropertyId = normId(request.actorPropertyId);
  const resourcePropertyId = normId(request.resourcePropertyId);
  const actorAgencyId = normId(request.actorAgencyId);
  const resourceAgencyId = normId(request.resourceAgencyId);

  if (role === 'ADMIN') {
    if (
      (action === 'APPROVE' || action === 'ESCALATE_ROLE') &&
      actorUserId &&
      ownerUserId &&
      actorUserId === ownerUserId
    ) {
      return deny('OWNERSHIP_MISMATCH');
    }
    return allow();
  }

  if (role === 'BUYER') {
    if (resource === 'BOOKING' || resource === 'EXPORT_JOB') {
      if (!actorPropertyId || !resourcePropertyId || actorPropertyId !== resourcePropertyId) {
        return deny('CROSS_PROPERTY_DENIED');
      }
    }
    // Strict per-buyer ownership on export jobs even within the same property
    if (resource === 'EXPORT_JOB') {
      if (!actorUserId || !ownerUserId || actorUserId !== ownerUserId) {
        return deny('OWNERSHIP_MISMATCH');
      }
    }
    return allow();
  }

  if (role === 'AGENCY') {
    if (actorAgencyId || resourceAgencyId) {
      if (!actorAgencyId || !resourceAgencyId || actorAgencyId !== resourceAgencyId) {
        return deny('CROSS_AGENCY_DENIED');
      }
    } else if (!actorUserId || !ownerUserId || actorUserId !== ownerUserId) {
      return deny('CROSS_AGENCY_DENIED');
    }

    if (resource === 'EXPORT_JOB') {
      if (!actorUserId || !ownerUserId || actorUserId !== ownerUserId) {
        return deny('OWNERSHIP_MISMATCH');
      }
    }
    return allow();
  }

  // WORKER: strictly self-owned resources only
  if (!actorUserId || !ownerUserId || actorUserId !== ownerUserId) {
    return deny('OWNERSHIP_MISMATCH');
  }
  return allow();
}
