/**
 * AtithiOps V12.2 — Least-Privilege RBAC & Tenant Isolation Matrix
 */

export type UserRole =
  | 'HOTEL_MANAGER'
  | 'HOTEL_FINANCE'
  | 'OPERATOR_ADMIN'
  | 'AGENCY_DISPATCHER'
  | 'WORKER'
  | 'PLATFORM_ADMIN'
  | 'FINANCE_OPS';

export type Permission =
  | 'event:create'
  | 'event:read'
  | 'attendance:clock'
  | 'attendance:approve'
  | 'shift:assign'
  | 'ledger:read'
  | 'ledger:post'
  | 'recovery:verify'
  | 'org:suspend'
  | 'dispute:resolve';

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  HOTEL_MANAGER: ['event:create', 'event:read', 'attendance:approve'],
  HOTEL_FINANCE: ['event:read', 'ledger:read'],
  OPERATOR_ADMIN: ['event:read', 'shift:assign', 'attendance:approve'],
  AGENCY_DISPATCHER: ['event:read', 'shift:assign'],
  WORKER: ['event:read', 'attendance:clock'],
  PLATFORM_ADMIN: ['event:read', 'org:suspend', 'dispute:resolve'],
  FINANCE_OPS: ['event:read', 'ledger:read', 'ledger:post', 'recovery:verify', 'dispute:resolve'],
};

export interface AuthContext {
  userId: string;
  role: UserRole;
  orgId: string;
}

export function hasPermission(ctx: AuthContext, permission: Permission): boolean {
  return ROLE_PERMISSIONS[ctx.role].includes(permission);
}

/**
 * Enforces strict tenant isolation (mirrored in PostgreSQL RLS policies).
 */
export function assertTenantAccess(ctx: AuthContext, recordOrgId: string): boolean {
  if (ctx.role === 'PLATFORM_ADMIN' || ctx.role === 'FINANCE_OPS') {
    return true;
  }
  return ctx.orgId === recordOrgId;
}
