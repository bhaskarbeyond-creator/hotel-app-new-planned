/**
 * AtithiOps V15.05 — Lazy Hub Registry Chunk A + Server Route Mount Spec + Missing-33 Binding Scaffold
 *
 * Strictly isolated lazy-import registry (`() => import(...)` ONLY — ZERO eager panel imports
 * and ZERO runtime React imports) so `entryJsGzBytes <= 25,500 B` is preserved.
 *
 * Honest Workspace Scope Disclosure:
 *   - `034_` governance panels (`GovernanceEvidencePanel`, `AccessGovernancePanel`,
 *     `IntegrationHealthPanel`, `PlatformSettingsPanel`) and `db/migrations/034_*` are
 *     currently ABSENT in this workspace; their 5 governance destination slots are recorded
 *     with `panelPresence: 'ABSENT_IN_WORKSPACE'` and zero broken module imports.
 *   - `036_` and `038_` migration slices and external winner-table artifacts are also absent
 *     locally; the 11 (`036_`) + 3 (`Base`) + 7 (`038_`) = 21 excluded winner IDs below reflect
 *     deduplication against `V4_FINAL_BATCH1_DESTINATIONS` (49 -> 28 active `037_batch1`
 *     assignments + 5 `034_` governance scaffolds = 33 Chunk A assignments).
 *   - All 33 assignments carry honest `wiringStatus: 'WIRED_UNVERIFIED'` and
 *     `verificationStatus: 'UNVERIFIED'` (NEVER `'VERIFIED'`) until live PG16 + Playwright QA passes.
 */

import type { ComponentType } from 'react';
import type { ClientSessionUser } from '../domain/productApiClient';
import type { AppSurface } from './types';
import { V4_FINAL_BATCH1_DESTINATIONS, type V4Batch1PanelKey } from './v4FinalBatch1';

export type V4ChunkAWiringStatus = 'WIRED_UNVERIFIED';
export type V4ChunkAVerificationStatus = 'UNVERIFIED';
export type V4ChunkAPanelPresence = 'PRESENT_LAZY' | 'ABSENT_IN_WORKSPACE';
export type V4ChunkAOwnerSlice = '037_batch1' | '034_governance';
export type V4ChunkAWinnerSlice = '036_' | 'Base' | '038_';

export type V4ChunkA034PanelKey =
  | 'GovernanceEvidencePanel'
  | 'AccessGovernancePanel'
  | 'IntegrationHealthPanel'
  | 'PlatformSettingsPanel';

export type V4ChunkAPanelKey = V4Batch1PanelKey | V4ChunkA034PanelKey;

export interface V4ChunkAPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
  propertyId?: string | null;
}

export type V4ChunkALazyLoader = () => Promise<{
  default: ComponentType<V4ChunkAPanelProps>;
}>;

export interface V4ChunkAWinnerExclusion {
  readonly id: string;
  readonly owner: V4ChunkAWinnerSlice;
  readonly reason: string;
}

export interface V4ChunkAHandlerMountSpec {
  readonly routerModule: 'server/v4FinalAdminOpsApi.ts' | 'server/v4FinalBuyerOpsApi.ts' | '034_governance_pending';
  readonly handlerSymbol: 'handleV4FinalAdminOpsRequest' | 'handleV4FinalBuyerOpsRequest' | 'PENDING_034_HANDLER';
  readonly routePrefix: '/api/v1/final-ops/admin/' | '/api/v1/final-ops/buyer/' | '/api/v1/governance/';
  readonly resourcePath: string;
  readonly allowedMethods: readonly ('GET' | 'POST')[];
  readonly allowedRoles: readonly Exclude<AppSurface, 'PUBLIC'>[];
  readonly mountedInServerIndex: false;
}

export interface V4ChunkADestinationAssignment {
  readonly destinationId: string;
  readonly surface: Exclude<AppSurface, 'PUBLIC'>;
  readonly moduleId: string;
  readonly legacyTabId: string;
  readonly ownerSlice: V4ChunkAOwnerSlice;
  readonly panelKey: V4ChunkAPanelKey;
  readonly panelPresence: V4ChunkAPanelPresence;
  readonly wiringStatus: V4ChunkAWiringStatus;
  readonly verificationStatus: V4ChunkAVerificationStatus;
  readonly handlerMount: V4ChunkAHandlerMountSpec;
}

// ---------------------------------------------------------------------------
// 1. Excluded Winner Table (11 owned by 036_ + 3 owned by Base + 7 owned by 038_ = 21)
// ---------------------------------------------------------------------------
export const V4_CHUNK_A_EXCLUDED_036_IDS: readonly string[] = [
  'admin.reports.fill-rate',
  'admin.reports.attendance-sla',
  'admin.reports.dispute-ratios',
  'admin.reports.scheduled-exports',
  'admin.reports.board-pack',
  'buyer.analytics.spend',
  'buyer.analytics.role-mix',
  'buyer.analytics.overtime',
  'buyer.analytics.fill-speed',
  'buyer.analytics.exports',
  'buyer.agencies.scorecards',
] as const;

export const V4_CHUNK_A_EXCLUDED_BASE_IDS: readonly string[] = [
  'admin.disputes.arbitration',
  'admin.disputes.evidence-hashes',
  'admin.disputes.recovery-ledger',
] as const;

export const V4_CHUNK_A_EXCLUDED_038_IDS: readonly string[] = [
  'admin.compliance.retention',
  'admin.compliance.vendor-docs',
  'admin.compliance.grievance-log',
  'buyer.compliance.records',
  'buyer.compliance.muster-archive',
  'buyer.bookings.quotes',
  'buyer.agencies.agreements',
] as const;

export const V4_CHUNK_A_EXCLUDED_WINNERS: readonly V4ChunkAWinnerExclusion[] = [
  ...V4_CHUNK_A_EXCLUDED_036_IDS.map((id) => ({
    id,
    owner: '036_' as const,
    reason: 'Reporting, spend analytics, and scorecard slice owned by 036_.',
  })),
  ...V4_CHUNK_A_EXCLUDED_BASE_IDS.map((id) => ({
    id,
    owner: 'Base' as const,
    reason: 'Admin disputes arbitration/evidence/recovery covered by Base DisputesOpsPanel + waveIApi.',
  })),
  ...V4_CHUNK_A_EXCLUDED_038_IDS.map((id) => ({
    id,
    owner: '038_' as const,
    reason: 'Statutory compliance archive and commercial agreement records owned by 038_.',
  })),
];

const EXCLUDED_WINNER_ID_SET = new Set<string>(
  V4_CHUNK_A_EXCLUDED_WINNERS.map((entry) => entry.id)
);

// ---------------------------------------------------------------------------
// 2. Typed Lazy-Import Map (ZERO eager panel imports)
// ---------------------------------------------------------------------------
export type V4ChunkAActivePanelKey =
  | 'V4AdminCommandPanel'
  | 'V4BuyerHomeOpsPanel'
  | 'V4BuyerBookingOpsPanel'
  | 'V4BuyerVenueOpsPanel'
  | 'V4BuyerBriefingPanel'
  | 'V4BuyerPartnerOpsPanel'
  | 'V4BuyerSettingsOpsPanel';

export const V4_CHUNK_A_LAZY_PANELS: Readonly<Record<V4ChunkAActivePanelKey, V4ChunkALazyLoader>> = {
  V4AdminCommandPanel: () => import('../components/V4AdminCommandPanel'),
  V4BuyerHomeOpsPanel: () => import('../components/V4BuyerHomeOpsPanel'),
  V4BuyerBookingOpsPanel: () => import('../components/V4BuyerBookingOpsPanel'),
  V4BuyerVenueOpsPanel: () => import('../components/V4BuyerVenueOpsPanel'),
  V4BuyerBriefingPanel: () => import('../components/V4BuyerBriefingPanel'),
  V4BuyerPartnerOpsPanel: () => import('../components/V4BuyerPartnerOpsPanel'),
  V4BuyerSettingsOpsPanel: () => import('../components/V4BuyerSettingsOpsPanel'),
};

// Full 12-panel Batch-1 lazy map (also zero eager imports) retained for reference completeness
export const V4_BATCH1_ALL_LAZY_PANELS: Readonly<Record<V4Batch1PanelKey, V4ChunkALazyLoader>> = {
  ...V4_CHUNK_A_LAZY_PANELS,
  V4AdminReportingPanel: () => import('../components/V4AdminReportingPanel'),
  V4AdminDisputeDeskPanel: () => import('../components/V4AdminDisputeDeskPanel'),
  V4AdminComplianceDeskPanel: () => import('../components/V4AdminComplianceDeskPanel'),
  V4BuyerAnalyticsPanel: () => import('../components/V4BuyerAnalyticsPanel'),
  V4BuyerComplianceDeskPanel: () => import('../components/V4BuyerComplianceDeskPanel'),
};

export interface V4ChunkA034PanelDescriptor {
  readonly panelKey: V4ChunkA034PanelKey;
  readonly componentPath: string;
  readonly panelPresence: 'ABSENT_IN_WORKSPACE';
  readonly wiringStatus: V4ChunkAWiringStatus;
  readonly verificationStatus: V4ChunkAVerificationStatus;
}

export const V4_034_GOVERNANCE_PANELS: Readonly<Record<V4ChunkA034PanelKey, V4ChunkA034PanelDescriptor>> = {
  GovernanceEvidencePanel: {
    panelKey: 'GovernanceEvidencePanel',
    componentPath: 'src/components/GovernanceEvidencePanel.tsx',
    panelPresence: 'ABSENT_IN_WORKSPACE',
    wiringStatus: 'WIRED_UNVERIFIED',
    verificationStatus: 'UNVERIFIED',
  },
  AccessGovernancePanel: {
    panelKey: 'AccessGovernancePanel',
    componentPath: 'src/components/AccessGovernancePanel.tsx',
    panelPresence: 'ABSENT_IN_WORKSPACE',
    wiringStatus: 'WIRED_UNVERIFIED',
    verificationStatus: 'UNVERIFIED',
  },
  IntegrationHealthPanel: {
    panelKey: 'IntegrationHealthPanel',
    componentPath: 'src/components/IntegrationHealthPanel.tsx',
    panelPresence: 'ABSENT_IN_WORKSPACE',
    wiringStatus: 'WIRED_UNVERIFIED',
    verificationStatus: 'UNVERIFIED',
  },
  PlatformSettingsPanel: {
    panelKey: 'PlatformSettingsPanel',
    componentPath: 'src/components/PlatformSettingsPanel.tsx',
    panelPresence: 'ABSENT_IN_WORKSPACE',
    wiringStatus: 'WIRED_UNVERIFIED',
    verificationStatus: 'UNVERIFIED',
  },
};

// ---------------------------------------------------------------------------
// 3. Server Route Mount Spec (unmounted in server/index.ts per isolated scope)
// ---------------------------------------------------------------------------
const ADMIN_COMMAND_MOUNT: V4ChunkAHandlerMountSpec = {
  routerModule: 'server/v4FinalAdminOpsApi.ts',
  handlerSymbol: 'handleV4FinalAdminOpsRequest',
  routePrefix: '/api/v1/final-ops/admin/',
  resourcePath: '/api/v1/final-ops/admin/command',
  allowedMethods: ['GET', 'POST'],
  allowedRoles: ['ADMIN'],
  mountedInServerIndex: false,
};

function buyerMount(
  resource: 'home' | 'bookings' | 'venues' | 'briefings' | 'partners' | 'settings'
): V4ChunkAHandlerMountSpec {
  return {
    routerModule: 'server/v4FinalBuyerOpsApi.ts',
    handlerSymbol: 'handleV4FinalBuyerOpsRequest',
    routePrefix: '/api/v1/final-ops/buyer/',
    resourcePath: `/api/v1/final-ops/buyer/${resource}`,
    allowedMethods: ['GET', 'POST'],
    allowedRoles: ['BUYER', 'ADMIN'],
    mountedInServerIndex: false,
  };
}

const BUYER_MOUNT_BY_PANEL: Readonly<Record<Exclude<V4ChunkAActivePanelKey, 'V4AdminCommandPanel'>, V4ChunkAHandlerMountSpec>> = {
  V4BuyerHomeOpsPanel: buyerMount('home'),
  V4BuyerBookingOpsPanel: buyerMount('bookings'),
  V4BuyerVenueOpsPanel: buyerMount('venues'),
  V4BuyerBriefingPanel: buyerMount('briefings'),
  V4BuyerPartnerOpsPanel: buyerMount('partners'),
  V4BuyerSettingsOpsPanel: buyerMount('settings'),
};

function gov034Mount(resource: string): V4ChunkAHandlerMountSpec {
  return {
    routerModule: '034_governance_pending',
    handlerSymbol: 'PENDING_034_HANDLER',
    routePrefix: '/api/v1/governance/',
    resourcePath: `/api/v1/governance/${resource}`,
    allowedMethods: ['GET', 'POST'],
    allowedRoles: ['ADMIN'],
    mountedInServerIndex: false,
  };
}

export const V4_CHUNK_A_SERVER_ROUTE_MOUNTS: readonly V4ChunkAHandlerMountSpec[] = [
  ADMIN_COMMAND_MOUNT,
  BUYER_MOUNT_BY_PANEL.V4BuyerHomeOpsPanel,
  BUYER_MOUNT_BY_PANEL.V4BuyerBookingOpsPanel,
  BUYER_MOUNT_BY_PANEL.V4BuyerVenueOpsPanel,
  BUYER_MOUNT_BY_PANEL.V4BuyerBriefingPanel,
  BUYER_MOUNT_BY_PANEL.V4BuyerPartnerOpsPanel,
  BUYER_MOUNT_BY_PANEL.V4BuyerSettingsOpsPanel,
];

// ---------------------------------------------------------------------------
// 4. Deduplicated 037_batch1 (28) + 034_ Governance Scaffolds (5) = 33 Assignments
// ---------------------------------------------------------------------------
export const V4_CHUNK_A_DEDUP_BATCH1_ASSIGNMENTS: readonly V4ChunkADestinationAssignment[] =
  V4_FINAL_BATCH1_DESTINATIONS.filter((dest) => !EXCLUDED_WINNER_ID_SET.has(dest.id)).map((dest) => {
    const mount =
      dest.panelKey === 'V4AdminCommandPanel'
        ? ADMIN_COMMAND_MOUNT
        : BUYER_MOUNT_BY_PANEL[dest.panelKey as keyof typeof BUYER_MOUNT_BY_PANEL];

    if (!mount) {
      throw new Error(`Unexpected non-deduplicated Batch1 panelKey in Chunk A: ${dest.panelKey}`);
    }

    return {
      destinationId: dest.id,
      surface: dest.surface as Exclude<AppSurface, 'PUBLIC'>,
      moduleId: dest.moduleId,
      legacyTabId: dest.legacyTabId ?? `v4-${dest.moduleId}`,
      ownerSlice: '037_batch1',
      panelKey: dest.panelKey,
      panelPresence: 'PRESENT_LAZY',
      wiringStatus: 'WIRED_UNVERIFIED',
      verificationStatus: 'UNVERIFIED',
      handlerMount: mount,
    };
  });

export const V4_CHUNK_A_034_ASSIGNMENTS: readonly V4ChunkADestinationAssignment[] = [
  {
    destinationId: 'admin.governance.rbac-matrix',
    surface: 'ADMIN',
    moduleId: 'admin-governance',
    legacyTabId: 'v4-governance-access',
    ownerSlice: '034_governance',
    panelKey: 'AccessGovernancePanel',
    panelPresence: 'ABSENT_IN_WORKSPACE',
    wiringStatus: 'WIRED_UNVERIFIED',
    verificationStatus: 'UNVERIFIED',
    handlerMount: gov034Mount('rbac-matrix'),
  },
  {
    destinationId: 'admin.governance.rls-register',
    surface: 'ADMIN',
    moduleId: 'admin-governance',
    legacyTabId: 'v4-governance-evidence',
    ownerSlice: '034_governance',
    panelKey: 'GovernanceEvidencePanel',
    panelPresence: 'ABSENT_IN_WORKSPACE',
    wiringStatus: 'WIRED_UNVERIFIED',
    verificationStatus: 'UNVERIFIED',
    handlerMount: gov034Mount('rls-register'),
  },
  {
    destinationId: 'admin.governance.change-log',
    surface: 'ADMIN',
    moduleId: 'admin-governance',
    legacyTabId: 'v4-governance-evidence',
    ownerSlice: '034_governance',
    panelKey: 'GovernanceEvidencePanel',
    panelPresence: 'ABSENT_IN_WORKSPACE',
    wiringStatus: 'WIRED_UNVERIFIED',
    verificationStatus: 'UNVERIFIED',
    handlerMount: gov034Mount('change-log'),
  },
  {
    destinationId: 'admin.governance.risk-register',
    surface: 'ADMIN',
    moduleId: 'admin-governance',
    legacyTabId: 'v4-governance-evidence',
    ownerSlice: '034_governance',
    panelKey: 'GovernanceEvidencePanel',
    panelPresence: 'ABSENT_IN_WORKSPACE',
    wiringStatus: 'WIRED_UNVERIFIED',
    verificationStatus: 'UNVERIFIED',
    handlerMount: gov034Mount('risk-register'),
  },
  {
    destinationId: 'admin.governance.board-evidence',
    surface: 'ADMIN',
    moduleId: 'admin-governance',
    legacyTabId: 'v4-governance-evidence',
    ownerSlice: '034_governance',
    panelKey: 'GovernanceEvidencePanel',
    panelPresence: 'ABSENT_IN_WORKSPACE',
    wiringStatus: 'WIRED_UNVERIFIED',
    verificationStatus: 'UNVERIFIED',
    handlerMount: gov034Mount('board-evidence'),
  },
];

export const V4_CHUNK_A_ASSIGNMENTS: readonly V4ChunkADestinationAssignment[] = [
  ...V4_CHUNK_A_DEDUP_BATCH1_ASSIGNMENTS,
  ...V4_CHUNK_A_034_ASSIGNMENTS,
];

export const V4_CHUNK_A_BY_DESTINATION_ID: Readonly<Record<string, V4ChunkADestinationAssignment>> =
  Object.fromEntries(V4_CHUNK_A_ASSIGNMENTS.map((item) => [item.destinationId, item]));

export const V4_CHUNK_A_COUNTS = {
  excluded036: V4_CHUNK_A_EXCLUDED_036_IDS.length, // 11
  excludedBase: V4_CHUNK_A_EXCLUDED_BASE_IDS.length, // 3
  excluded038: V4_CHUNK_A_EXCLUDED_038_IDS.length, // 7
  excludedTotal: V4_CHUNK_A_EXCLUDED_WINNERS.length, // 21
  dedupBatch1: V4_CHUNK_A_DEDUP_BATCH1_ASSIGNMENTS.length, // 28
  governance034Scaffolds: V4_CHUNK_A_034_ASSIGNMENTS.length, // 5
  totalChunkA: V4_CHUNK_A_ASSIGNMENTS.length, // 33
  verifiedCount: 0,
} as const;

export function getV4ChunkAAssignment(destinationId: string): V4ChunkADestinationAssignment | undefined {
  return V4_CHUNK_A_BY_DESTINATION_ID[destinationId];
}

export function getV4ChunkALazyLoader(panelKey: V4ChunkAActivePanelKey): V4ChunkALazyLoader {
  return V4_CHUNK_A_LAZY_PANELS[panelKey];
}
