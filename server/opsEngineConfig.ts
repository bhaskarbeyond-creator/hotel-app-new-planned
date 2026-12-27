/**
 * AtithiOps V14.58 — Wave H Option D Metadata-Driven CRUD Engine Allowlist
 *
 * Explicit compile-time catalog mapping ONLY genuine CRUD_ONLY canonical screens
 * (non-API_READY, non-Design-System, non-financial-ledger, non-GST, non-payout,
 * non-wallet, non-KYC, non-maker-checker, non-external-gateway, non-auto-erasure).
 *
 * CRITICAL: Any `resourceKey` absent from this allowlist MUST fail closed with
 * `404 RESOURCE_NOT_REGISTERED`.
 */

import type { ProductRole } from './productApi';

export const OPS_RECORD_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED'] as const;
export type OpsRecordStatus = (typeof OPS_RECORD_STATUSES)[number];

export const OPS_RECORD_PRIORITIES = ['LOW', 'NORMAL', 'HIGH'] as const;
export type OpsRecordPriority = (typeof OPS_RECORD_PRIORITIES)[number];

export interface OpsResourceDefinition {
  readonly resourceKey: string;
  readonly screenId: string;
  readonly label: string;
  readonly allowedReadRoles: readonly ProductRole[];
  readonly allowedWriteRoles: readonly ProductRole[];
  readonly allowedStatuses: readonly OpsRecordStatus[];
  readonly defaultOwnerScoped: boolean;
}

const DEFAULT_STATUSES: readonly OpsRecordStatus[] = ['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED'];

export const OPS_ENGINE_RESOURCES: readonly OpsResourceDefinition[] = [
  {
    resourceKey: 'owner-red-flag-playbook',
    screenId: 'O-03',
    label: 'Owner Red-Flag Playbook (RF-01..RF-06)',
    allowedReadRoles: ['ADMIN'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
  {
    resourceKey: 'audit-evidence-register',
    screenId: 'O-07',
    label: 'Audit Evidence & Defect Register',
    allowedReadRoles: ['ADMIN'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
  {
    resourceKey: 'pilot-readiness-checklist',
    screenId: 'O-08',
    label: 'Pilot Readiness & Stage A Checklist',
    allowedReadRoles: ['ADMIN'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
  {
    resourceKey: 'buyer-delegation-notes',
    screenId: 'B-03',
    label: 'Manager Delegation & RBAC Notes',
    allowedReadRoles: ['BUYER', 'ADMIN'],
    allowedWriteRoles: ['BUYER', 'ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: true,
  },
  {
    resourceKey: 'repeat-event-templates',
    screenId: 'B12',
    label: 'Repeat-Event Template Library',
    allowedReadRoles: ['BUYER', 'ADMIN'],
    allowedWriteRoles: ['BUYER', 'ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: true,
  },
  {
    resourceKey: 'roster-import-batches',
    screenId: 'A-02',
    label: 'Worker Roster Import Batch Log',
    allowedReadRoles: ['AGENCY', 'ADMIN'],
    allowedWriteRoles: ['AGENCY', 'ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: true,
  },
  {
    resourceKey: 'agency-supervisor-scopes',
    screenId: 'C9',
    label: 'Agency Staff & Supervisor Scopes',
    allowedReadRoles: ['AGENCY', 'ADMIN'],
    allowedWriteRoles: ['AGENCY', 'ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: true,
  },
  {
    resourceKey: 'stage-c-gate-tracker',
    screenId: 'M1',
    label: 'Stage C Marketplace Gate Tracker',
    allowedReadRoles: ['ADMIN'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
  {
    resourceKey: 'key-rotation-checklist',
    screenId: 'G4',
    label: 'Key Rotation & Secrets Checklist',
    allowedReadRoles: ['ADMIN'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
  {
    resourceKey: 'backup-restore-drill-log',
    screenId: 'J1',
    label: 'Backup & Restore Drill Verification Log',
    allowedReadRoles: ['ADMIN'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
  {
    resourceKey: 'buyer-walkthrough-checklist',
    screenId: 'B-05',
    label: 'First-Event Guided Walkthrough Checklist',
    allowedReadRoles: ['BUYER', 'ADMIN'],
    allowedWriteRoles: ['BUYER', 'ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: true,
  },
  {
    resourceKey: 'hospitality-role-catalog',
    screenId: 'B3',
    label: 'Hospitality Role Selector Catalog (16 Roles)',
    allowedReadRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
  {
    resourceKey: 'rbac-matrix-register',
    screenId: 'G1',
    label: 'RBAC Matrix & Role Permissions Reference',
    allowedReadRoles: ['ADMIN'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
  {
    resourceKey: 'rls-audit-register',
    screenId: 'G2',
    label: 'RLS Tenant Isolation Policy Audit Register',
    allowedReadRoles: ['ADMIN'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
  {
    resourceKey: 'board-evidence-snapshots',
    screenId: 'G5',
    label: 'Board / Investor Evidence Snapshot Register',
    allowedReadRoles: ['ADMIN'],
    allowedWriteRoles: ['ADMIN'],
    allowedStatuses: DEFAULT_STATUSES,
    defaultOwnerScoped: false,
  },
] as const;

const RESOURCE_MAP: ReadonlyMap<string, OpsResourceDefinition> = new Map(
  OPS_ENGINE_RESOURCES.map((def) => [def.resourceKey, def])
);

export function getOpsResourceDefinition(resourceKey: string): OpsResourceDefinition | null {
  return RESOURCE_MAP.get(resourceKey) ?? null;
}

export function getOpsResourcesForRole(role: ProductRole): OpsResourceDefinition[] {
  return OPS_ENGINE_RESOURCES.filter((def) => def.allowedReadRoles.includes(role));
}
