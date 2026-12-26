/**
 * AtithiOps V13.0 — Hardened Least-Privilege RBAC & Strict Tenant Isolation
 * Fixes V12.2 defect: removes PLATFORM_ADMIN / FINANCE_OPS cross-tenant bypass.
 * Every access requires explicit tenant + site delegation and independent reviewer checks.
 */

export type UserRole =
  | 'HOTEL_MANAGER'
  | 'HOTEL_FINANCE'
  | 'OPERATOR_ADMIN'
  | 'AGENCY_DISPATCHER'
  | 'WORKER'
  | 'SUPPORT_AUDITOR'
  | 'FINANCE_OPS';

export type Permission =
  | 'event:create'
  | 'event:read'
  | 'attendance:clock'
  | 'attendance:approve'
  | 'report:submit'
  | 'report:accept'
  | 'report:export'
  | 'shift:assign'
  | 'ledger:read'
  | 'ledger:post'
  | 'dispute:open'
  | 'dispute:resolve'
  | 'org:suspend';

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  HOTEL_MANAGER: ['event:create', 'event:read', 'attendance:approve', 'report:accept', 'report:export', 'dispute:open'],
  HOTEL_FINANCE: ['event:read', 'ledger:read', 'report:export', 'dispute:open'],
  OPERATOR_ADMIN: ['event:read', 'report:submit', 'report:export', 'dispute:open'],
  AGENCY_DISPATCHER: ['event:read', 'shift:assign', 'attendance:clock'],
  WORKER: ['event:read', 'attendance:clock', 'dispute:open'],
  // D-09 FIX: SUPPORT_AUDITOR is strictly read-only + independent dispute review (NO org:suspend).
  SUPPORT_AUDITOR: ['event:read', 'dispute:resolve'],
  // D-09 FIX: FINANCE_OPS ledger:post requires explicit dual-control co-approval (see requiresDualControl).
  FINANCE_OPS: ['event:read', 'ledger:read', 'ledger:post', 'report:export', 'dispute:resolve'],
};

/** Permissions requiring a second distinct approver before execution (dual-control / four-eyes). */
export const DUAL_CONTROL_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'ledger:post',
  'org:suspend',
]);

export function requiresDualControl(permission: Permission): boolean {
  return DUAL_CONTROL_PERMISSIONS.has(permission);
}

export interface AuthContext {
  userId: string;
  role: UserRole;
  orgId: string;
  delegatedSiteIds: string[];
  sessionRevoked?: boolean;
  sessionExpiresAtIso: string; // V14.0: mandatory explicit expiry (fail-closed!)
}

export function isSessionActive(ctx: AuthContext, nowMs = Date.now()): boolean {
  if (ctx.sessionRevoked) return false;
  if (!ctx.sessionExpiresAtIso || typeof ctx.sessionExpiresAtIso !== 'string') return false;
  const exp = Date.parse(ctx.sessionExpiresAtIso);
  if (Number.isNaN(exp) || exp <= nowMs) return false;
  return true;
}

export function hasPermission(ctx: AuthContext, permission: Permission, nowMs = Date.now()): boolean {
  if (!isSessionActive(ctx, nowMs)) return false;
  return ROLE_PERMISSIONS[ctx.role].includes(permission);
}

/**
 * V14.0 Strict Tenant & Site Scoping (Fail-Closed):
 * ZERO global role bypass. Requires active non-expired session, exact orgId match,
 * and explicit site delegation when accessing property-scoped records.
 */
export function assertTenantAccess(
  ctx: AuthContext,
  recordOrgId: string,
  recordSiteId?: string,
  nowMs = Date.now()
): boolean {
  if (!isSessionActive(ctx, nowMs)) return false;
  if (!recordOrgId || ctx.orgId !== recordOrgId) return false;
  if (recordSiteId !== undefined) {
    if (!recordSiteId || !ctx.delegatedSiteIds.includes(recordSiteId)) return false;
  } else if (ctx.delegatedSiteIds.length === 0) {
    return false;
  }
  return true;
}

/**
 * Separation of Duties:
 * Approver of an attendance verification or signed report MUST be a distinct actor
 * with active site delegation and explicit approval authority.
 */
export function canIndependentlyApprove(
  approver: AuthContext,
  submitterUserId: string,
  recordOrgId: string,
  recordSiteId: string,
  nowMs = Date.now()
): { allowed: boolean; reason?: string } {
  if (!recordSiteId) {
    return { allowed: false, reason: 'Denied: missing site identifier for property-scoped approval.' };
  }
  if (!assertTenantAccess(approver, recordOrgId, recordSiteId, nowMs)) {
    return { allowed: false, reason: 'Denied: actor lacks active session or site delegation.' };
  }
  if (!hasPermission(approver, 'report:accept', nowMs) && !hasPermission(approver, 'attendance:approve', nowMs)) {
    return { allowed: false, reason: `Denied: role ${approver.role} cannot approve reports/attendance.` };
  }
  if (!submitterUserId || approver.userId === submitterUserId) {
    return { allowed: false, reason: 'Denied: self-approval blocked (approver must differ from submitter).' };
  }
  return { allowed: true };
}

/**
 * Independent Dispute Resolution Guard:
 * Reviewer must differ from BOTH the dispute opener and the subject actor being audited.
 */
export function canIndependentlyResolveDispute(
  resolver: AuthContext,
  openedByUserId: string,
  subjectActorId: string,
  recordOrgId: string,
  recordSiteId: string,
  nowMs = Date.now()
): { allowed: boolean; reason?: string } {
  if (!assertTenantAccess(resolver, recordOrgId, recordSiteId, nowMs)) {
    return { allowed: false, reason: 'Denied: resolver lacks active session or site delegation.' };
  }
  if (!hasPermission(resolver, 'dispute:resolve', nowMs)) {
    return { allowed: false, reason: `Denied: role ${resolver.role} cannot resolve disputes.` };
  }
  if (!openedByUserId || !subjectActorId) {
    return { allowed: false, reason: 'Denied: opener and subject actor IDs are required.' };
  }
  if (resolver.userId === openedByUserId || resolver.userId === subjectActorId) {
    return { allowed: false, reason: 'Denied: self-resolution blocked (reviewer must be independent).' };
  }
  return { allowed: true };
}

/**
 * D-09 Dual-Control Guard for privileged ledger posting (FINANCE_OPS `ledger:post`):
 * Requires an active initiating actor AND a distinct active co-approver in the same tenant/site.
 */
export function canPostLedgerWithDualControl(
  initiator: AuthContext,
  coApprover: AuthContext | null | undefined,
  recordOrgId: string,
  recordSiteId: string,
  nowMs = Date.now()
): { allowed: boolean; reason?: string } {
  if (!assertTenantAccess(initiator, recordOrgId, recordSiteId, nowMs)) {
    return { allowed: false, reason: 'Denied: initiator lacks active session or site delegation.' };
  }
  if (!hasPermission(initiator, 'ledger:post', nowMs)) {
    return { allowed: false, reason: `Denied: role ${initiator.role} cannot initiate ledger:post.` };
  }
  if (!coApprover) {
    return { allowed: false, reason: 'Denied (dual-control): ledger:post requires a distinct co-approver.' };
  }
  if (!assertTenantAccess(coApprover, recordOrgId, recordSiteId, nowMs)) {
    return { allowed: false, reason: 'Denied (dual-control): co-approver lacks active session or site delegation.' };
  }
  if (coApprover.userId === initiator.userId) {
    return { allowed: false, reason: 'Denied (dual-control): initiator cannot self-approve ledger:post.' };
  }
  if (!hasPermission(coApprover, 'ledger:read', nowMs)) {
    return { allowed: false, reason: `Denied (dual-control): co-approver role ${coApprover.role} lacks ledger oversight.` };
  }
  return { allowed: true };
}
