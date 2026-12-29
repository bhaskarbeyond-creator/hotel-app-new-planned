/**
 * Unified lazy-import registry for V4 Hub destination panels across chunks:
 *   - v4WiredChunkA
 *   - v4WiredChunkC
 *   - v4Finance09aBindings
 *   - remaining038Bindings
 *
 * CRITICAL BUNDLE RULE:
 *   - ZERO eager/static panel component imports anywhere in this file.
 *   - Every component loader MUST be a pure dynamic import() thunk so entry JS stays <= 25,500 B gz.
 *   - Overlapping Chunk A <-> 038_ IDs resolve canonically to remaining038Bindings (038_ winner).
 *   - Inactive Chunk C IDs (worker.trust.conduct, worker.appeals.rights) are explicitly excluded.
 */
import type { ComponentType } from 'react';
import type { AppSurface } from './types';

export type HubLazyChunkSource =
  | 'v4WiredChunkA'
  | 'v4WiredChunkC'
  | 'v4Finance09aBindings'
  | 'remaining038Bindings';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type HubLazyComponentModule = { readonly default: ComponentType<any> };
export type HubLazyComponentLoader = () => Promise<HubLazyComponentModule>;

export interface HubChunkBindingInput {
  readonly destinationId: string;
  readonly surface: AppSurface;
  readonly legacyTabId: string;
  readonly loadComponent: HubLazyComponentLoader;
}

export interface HubUnifiedBinding extends HubChunkBindingInput {
  readonly sourceChunk: HubLazyChunkSource;
}

export interface HubChunkRegistriesInput {
  readonly v4WiredChunkA: readonly HubChunkBindingInput[];
  readonly v4WiredChunkC: readonly HubChunkBindingInput[];
  readonly v4Finance09aBindings: readonly HubChunkBindingInput[];
  readonly remaining038Bindings: readonly HubChunkBindingInput[];
}

export const OVERLAPPING_CHUNK_A_038_IDS = [
  'buyer.leads.briefing-notes',
  'buyer.agencies.preferences',
  'buyer.agencies.restrictions',
] as const;

export const EXCLUDED_INACTIVE_CHUNK_C_IDS = [
  'worker.trust.conduct',
  'worker.appeals.rights',
] as const;

const CHUNK_PRECEDENCE: readonly HubLazyChunkSource[] = [
  'remaining038Bindings',
  'v4Finance09aBindings',
  'v4WiredChunkA',
  'v4WiredChunkC',
];

const EXCLUDED_INACTIVE_SET = new Set<string>(EXCLUDED_INACTIVE_CHUNK_C_IDS);
const OVERLAPPING_ID_SET = new Set<string>(OVERLAPPING_CHUNK_A_038_IDS);

export const v4WiredChunkA: readonly HubChunkBindingInput[] = [
  {
    destinationId: 'buyer.home.today-shifts',
    surface: 'BUYER',
    legacyTabId: 'ops-views',
    loadComponent: () => import('../components/OpsViewsPanel').then((m) => ({ default: m.OpsViewsPanel })),
  },
  {
    destinationId: 'buyer.home.alerts',
    surface: 'BUYER',
    legacyTabId: 'readiness-views',
    loadComponent: () => import('../components/ReadinessViewsPanel').then((m) => ({ default: m.ReadinessViewsPanel })),
  },
  {
    destinationId: 'buyer.bookings.templates',
    surface: 'BUYER',
    legacyTabId: 'marketplace-ops',
    loadComponent: () => import('../components/MarketplaceOpsPanel').then((m) => ({ default: m.MarketplaceOpsPanel })),
  },
  {
    destinationId: 'buyer.bookings.quotes',
    surface: 'BUYER',
    legacyTabId: 'commercial-ops',
    loadComponent: () => import('../components/CommercialOpsPanel').then((m) => ({ default: m.CommercialOpsPanel })),
  },
  {
    destinationId: 'buyer.leads.briefing-notes',
    surface: 'BUYER',
    legacyTabId: 'marketplace-ops',
    loadComponent: () => import('../components/MarketplaceOpsPanel').then((m) => ({ default: m.MarketplaceOpsPanel })),
  },
  {
    destinationId: 'buyer.agencies.preferences',
    surface: 'BUYER',
    legacyTabId: 'marketplace-ops',
    loadComponent: () => import('../components/MarketplaceOpsPanel').then((m) => ({ default: m.MarketplaceOpsPanel })),
  },
  {
    destinationId: 'buyer.agencies.restrictions',
    surface: 'BUYER',
    legacyTabId: 'governance-ops',
    loadComponent: () => import('../components/GovernanceOpsPanel').then((m) => ({ default: m.GovernanceOpsPanel })),
  },
];

export const v4WiredChunkC: readonly HubChunkBindingInput[] = [
  {
    destinationId: 'worker.trust.badges',
    surface: 'WORKER',
    legacyTabId: 'worker-trust',
    loadComponent: () => import('../components/WorkerTrustPanel').then((m) => ({ default: m.WorkerTrustPanel })),
  },
  {
    destinationId: 'worker.trust.conduct',
    surface: 'WORKER',
    legacyTabId: 'worker-trust',
    loadComponent: () => import('../components/WorkerTrustPanel').then((m) => ({ default: m.WorkerTrustPanel })),
  },
  {
    destinationId: 'worker.trust.documents',
    surface: 'WORKER',
    legacyTabId: 'worker-trust',
    loadComponent: () => import('../components/WorkerTrustPanel').then((m) => ({ default: m.WorkerTrustPanel })),
  },
  {
    destinationId: 'worker.appeals.resolved',
    surface: 'WORKER',
    legacyTabId: 'disputes-ops',
    loadComponent: () => import('../components/DisputesOpsPanel').then((m) => ({ default: m.DisputesOpsPanel })),
  },
  {
    destinationId: 'worker.appeals.rights',
    surface: 'WORKER',
    legacyTabId: 'disputes-ops',
    loadComponent: () => import('../components/DisputesOpsPanel').then((m) => ({ default: m.DisputesOpsPanel })),
  },
  {
    destinationId: 'worker.safety.emergency',
    surface: 'WORKER',
    legacyTabId: 'safety-incidents',
    loadComponent: () => import('../components/SafetySosIncidentsPanel'),
  },
  {
    destinationId: 'worker.account.data-copy',
    surface: 'WORKER',
    legacyTabId: 'dpdp-privacy',
    loadComponent: () => import('../components/DpdpConsentPanel').then((m) => ({ default: m.DpdpConsentPanel })),
  },
];

export const v4Finance09aBindings: readonly HubChunkBindingInput[] = [
  {
    destinationId: 'admin.finance.payout-batches',
    surface: 'ADMIN',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'admin.finance.dead-letter',
    surface: 'ADMIN',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'admin.finance.credit-notes',
    surface: 'ADMIN',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'admin.finance.tds-register',
    surface: 'ADMIN',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'admin.finance.month-close',
    surface: 'ADMIN',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'buyer.invoices.fy-schedule',
    surface: 'BUYER',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'buyer.invoices.gst-downloads',
    surface: 'BUYER',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'buyer.analytics.spend',
    surface: 'BUYER',
    legacyTabId: 'portal-read-views',
    loadComponent: () => import('../components/PortalReadViewsPanel').then((m) => ({ default: m.PortalReadViewsPanel })),
  },
  {
    destinationId: 'buyer.analytics.exports',
    surface: 'BUYER',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'agency.settlements.summary',
    surface: 'AGENCY',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'agency.settlements.invoices',
    surface: 'AGENCY',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
  {
    destinationId: 'agency.settlements.tds',
    surface: 'AGENCY',
    legacyTabId: 'finance-reports',
    loadComponent: () => import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel })),
  },
];

export const remaining038Bindings: readonly HubChunkBindingInput[] = [
  {
    destinationId: 'buyer.leads.briefing-notes',
    surface: 'BUYER',
    legacyTabId: 'portal-read-views',
    loadComponent: () => import('../components/PortalReadViewsPanel').then((m) => ({ default: m.PortalReadViewsPanel })),
  },
  {
    destinationId: 'buyer.agencies.preferences',
    surface: 'BUYER',
    legacyTabId: 'commercial-ops',
    loadComponent: () => import('../components/CommercialOpsPanel').then((m) => ({ default: m.CommercialOpsPanel })),
  },
  {
    destinationId: 'buyer.agencies.restrictions',
    surface: 'BUYER',
    legacyTabId: 'governance-ops',
    loadComponent: () => import('../components/GovernanceOpsPanel').then((m) => ({ default: m.GovernanceOpsPanel })),
  },
  {
    destinationId: 'buyer.leads.preferred',
    surface: 'BUYER',
    legacyTabId: 'team-leads',
    loadComponent: () => import('../components/TeamLeadOpsPanel'),
  },
  {
    destinationId: 'buyer.leads.feedback',
    surface: 'BUYER',
    legacyTabId: 'final-views',
    loadComponent: () => import('../components/FinalViewsPanel').then((m) => ({ default: m.FinalViewsPanel })),
  },
  {
    destinationId: 'buyer.agencies.directory',
    surface: 'BUYER',
    legacyTabId: 'user-directory',
    loadComponent: () => import('../components/UserDirectoryPanel'),
  },
  {
    destinationId: 'buyer.agencies.scorecards',
    surface: 'BUYER',
    legacyTabId: 'readiness-views',
    loadComponent: () => import('../components/ReadinessViewsPanel').then((m) => ({ default: m.ReadinessViewsPanel })),
  },
  {
    destinationId: 'buyer.agencies.agreements',
    surface: 'BUYER',
    legacyTabId: 'commercial-ops',
    loadComponent: () => import('../components/CommercialOpsPanel').then((m) => ({ default: m.CommercialOpsPanel })),
  },
  {
    destinationId: 'buyer.approvals.pending-reports',
    surface: 'BUYER',
    legacyTabId: 'unified-approvals',
    loadComponent: () => import('../components/UnifiedApprovalsPanel'),
  },
  {
    destinationId: 'buyer.approvals.history',
    surface: 'BUYER',
    legacyTabId: 'core-ops',
    loadComponent: () => import('../components/CoreOpsPanel').then((m) => ({ default: m.CoreOpsPanel })),
  },
  {
    destinationId: 'worker.schedule.offers',
    surface: 'WORKER',
    legacyTabId: 'schedule-calendar',
    loadComponent: () => import('../components/ScheduleCalendarPanel'),
  },
  {
    destinationId: 'buyer.gate.supervisor-pad',
    surface: 'BUYER',
    legacyTabId: 'ops-engine',
    loadComponent: () => import('../components/OpsEnginePanel').then((m) => ({ default: m.OpsEnginePanel })),
  },
];

export const V4_HUB_CHUNK_REGISTRIES: HubChunkRegistriesInput = {
  v4WiredChunkA,
  v4WiredChunkC,
  v4Finance09aBindings,
  remaining038Bindings,
};

/**
 * Unifies the four chunk registries into a single deduplicated list:
 *  - Excludes inactive Chunk C destination IDs (worker.trust.conduct, worker.appeals.rights).
 *  - Canonicalizes overlapping Chunk A <-> 038_ IDs using remaining038Bindings (038_) as winner.
 *  - Guarantees zero duplicate destinationId entries.
 */
export function unifyHubChunkRegistries(
  chunks: HubChunkRegistriesInput = V4_HUB_CHUNK_REGISTRIES
): readonly HubUnifiedBinding[] {
  const byId = new Map<string, HubUnifiedBinding>();

  for (const sourceChunk of CHUNK_PRECEDENCE) {
    for (const item of chunks[sourceChunk]) {
      const id = item.destinationId.trim();
      if (!id || EXCLUDED_INACTIVE_SET.has(id)) {
        continue;
      }
      if (OVERLAPPING_ID_SET.has(id) && sourceChunk === 'v4WiredChunkA') {
        // Explicit deduplication: remaining038Bindings (038_) is canonical winner over Chunk A.
        continue;
      }
      if (byId.has(id)) {
        continue;
      }
      byId.set(id, {
        ...item,
        destinationId: id,
        sourceChunk,
      });
    }
  }

  return Object.freeze(Array.from(byId.values()));
}

export const V4_HUB_UNIFIED_REGISTRY: readonly HubUnifiedBinding[] = unifyHubChunkRegistries();

export const V4_HUB_UNIFIED_BY_ID: ReadonlyMap<string, HubUnifiedBinding> = new Map(
  V4_HUB_UNIFIED_REGISTRY.map((entry) => [entry.destinationId, entry])
);

export function resolveHubUnifiedBinding(destinationId: string): HubUnifiedBinding | null {
  if (!destinationId || EXCLUDED_INACTIVE_SET.has(destinationId)) {
    return null;
  }
  return V4_HUB_UNIFIED_BY_ID.get(destinationId) ?? null;
}

export function getHubBindingsForSurface(surface: AppSurface): readonly HubUnifiedBinding[] {
  return V4_HUB_UNIFIED_REGISTRY.filter((entry) => entry.surface === surface);
}
