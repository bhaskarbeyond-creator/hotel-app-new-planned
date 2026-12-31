/**
 * Pure deterministic metadata index mapping every destination in `src/navigation/manifest.ts`
 * to its live Hub binding category:
 *   - `WIRED_LIVE`: actively wired in manifest (`deliveryStatus === 'WIRED'`)
 *   - `LAZY_REGISTRY_BOUND`: bound in `v4HubUnifiedRegistry.ts` for zero-CSS lazy loading
 *   - `EXTERNAL_GATED_503`: deferred / integration-pending destination failing closed at 503
 *   - `PENDING_SLICE_MOUNT`: planned destination awaiting dedicated backend slice mount
 *
 * Strict invariants:
 *   - ZERO hardcoded fake counts (every count computed dynamically from manifest & lazy registry).
 *   - ZERO eager component imports and ZERO React/DOM runtime imports.
 *   - Strictly scoped to the 5 navigation surfaces (ADMIN, BUYER, AGENCY, WORKER, PUBLIC).
 */
import {
  NAVIGATION_MANIFEST,
  isPassingVerificationEvidence,
  type ManifestDestination,
} from './manifest';
import type {
  AppSurface,
  CapabilityStatus,
  DeliveryStatus,
  NavModule,
  VerificationStatus,
} from './types';
import {
  V4_HUB_UNIFIED_BY_ID,
  type HubLazyChunkSource,
  type HubUnifiedBinding,
} from './v4HubUnifiedRegistry';

export type HubBindingCategory =
  | 'WIRED_LIVE'
  | 'LAZY_REGISTRY_BOUND'
  | 'EXTERNAL_GATED_503'
  | 'PENDING_SLICE_MOUNT';

export const ALLOWED_HUB_SURFACES: readonly AppSurface[] = [
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
  'PUBLIC',
];

export interface HubManifestIndexEntry {
  readonly id: string;
  readonly surface: AppSurface;
  readonly moduleId: string;
  readonly label: string;
  readonly category: HubBindingCategory;
  readonly deliveryStatus: DeliveryStatus;
  readonly capabilityStatus: CapabilityStatus;
  readonly verificationStatus: VerificationStatus;
  readonly hasStructuredPassEvidence: boolean;
  readonly legacyTabId?: string;
  readonly unifiedChunkSource?: HubLazyChunkSource;
}

export interface HubIndexCategoryCounts {
  readonly total: number;
  readonly WIRED_LIVE: number;
  readonly LAZY_REGISTRY_BOUND: number;
  readonly EXTERNAL_GATED_503: number;
  readonly PENDING_SLICE_MOUNT: number;
  readonly verifiedWithPassEvidence: number;
}

export interface HubIndexSummary extends HubIndexCategoryCounts {
  readonly orphanUnifiedIds: readonly string[];
  readonly bySurface: Readonly<Record<AppSurface, HubIndexCategoryCounts>>;
}

interface MutableCategoryCounts {
  total: number;
  WIRED_LIVE: number;
  LAZY_REGISTRY_BOUND: number;
  EXTERNAL_GATED_503: number;
  PENDING_SLICE_MOUNT: number;
  verifiedWithPassEvidence: number;
}

function createEmptyCategoryCounts(): MutableCategoryCounts {
  return {
    total: 0,
    WIRED_LIVE: 0,
    LAZY_REGISTRY_BOUND: 0,
    EXTERNAL_GATED_503: 0,
    PENDING_SLICE_MOUNT: 0,
    verifiedWithPassEvidence: 0,
  };
}

export function classifyHubDestination(
  dest: ManifestDestination,
  unifiedBinding?: HubUnifiedBinding | null
): HubBindingCategory {
  if (
    dest.capabilityStatus === 'DEFERRED' ||
    dest.deliveryStatus === 'INTEGRATION_PENDING'
  ) {
    return 'EXTERNAL_GATED_503';
  }
  if (dest.deliveryStatus === 'WIRED') {
    return 'WIRED_LIVE';
  }
  if (unifiedBinding) {
    return 'LAZY_REGISTRY_BOUND';
  }
  return 'PENDING_SLICE_MOUNT';
}

export function buildHubRegistryManifestIndex(
  modules: readonly NavModule[] = NAVIGATION_MANIFEST,
  unifiedById: ReadonlyMap<string, HubUnifiedBinding> = V4_HUB_UNIFIED_BY_ID
): Readonly<Record<string, HubManifestIndexEntry>> {
  const index: Record<string, HubManifestIndexEntry> = {};

  for (const mod of modules) {
    for (const rawDest of mod.destinations) {
      const dest = rawDest as ManifestDestination;
      if (Object.prototype.hasOwnProperty.call(index, dest.id)) {
        throw new Error(`Duplicate manifest destination ID detected: ${dest.id}`);
      }
      const unifiedBinding = unifiedById.get(dest.id);
      const category = classifyHubDestination(dest, unifiedBinding);
      const hasStructuredPassEvidence =
        dest.verificationStatus === 'VERIFIED' &&
        isPassingVerificationEvidence(dest.evidence, dest.id) && dest.evidenceRef === dest.evidence.ref && dest.capabilityStatus === 'API_READY' && dest.deliveryStatus === 'WIRED';

      const legacyTabId = dest.legacyTabId ?? unifiedBinding?.legacyTabId;

      index[dest.id] = Object.freeze({
        id: dest.id,
        surface: dest.surface,
        moduleId: dest.moduleId,
        label: dest.label,
        category,
        deliveryStatus: dest.deliveryStatus,
        capabilityStatus: dest.capabilityStatus,
        verificationStatus: dest.verificationStatus,
        hasStructuredPassEvidence,
        ...(legacyTabId ? { legacyTabId } : {}),
        ...(unifiedBinding ? { unifiedChunkSource: unifiedBinding.sourceChunk } : {}),
      });
    }
  }

  return Object.freeze(index);
}

export const V4_HUB_REGISTRY_MANIFEST_INDEX: Readonly<Record<string, HubManifestIndexEntry>> =
  buildHubRegistryManifestIndex();

export function getHubDestinationStatus(id: string): HubManifestIndexEntry | null {
  if (!id || !Object.prototype.hasOwnProperty.call(V4_HUB_REGISTRY_MANIFEST_INDEX, id)) {
    return null;
  }
  return V4_HUB_REGISTRY_MANIFEST_INDEX[id] ?? null;
}

export function computeHubIndexSummary(
  index: Readonly<Record<string, HubManifestIndexEntry>> = V4_HUB_REGISTRY_MANIFEST_INDEX,
  unifiedById: ReadonlyMap<string, HubUnifiedBinding> = V4_HUB_UNIFIED_BY_ID
): HubIndexSummary {
  const totals = createEmptyCategoryCounts();
  const bySurface: Record<AppSurface, MutableCategoryCounts> = {
    ADMIN: createEmptyCategoryCounts(),
    BUYER: createEmptyCategoryCounts(),
    AGENCY: createEmptyCategoryCounts(),
    WORKER: createEmptyCategoryCounts(),
    PUBLIC: createEmptyCategoryCounts(),
  };

  for (const entry of Object.values(index)) {
    const bucket = bySurface[entry.surface];
    totals.total += 1;
    bucket.total += 1;

    totals[entry.category] += 1;
    bucket[entry.category] += 1;

    if (entry.hasStructuredPassEvidence) {
      totals.verifiedWithPassEvidence += 1;
      bucket.verifiedWithPassEvidence += 1;
    }
  }

  const orphanUnifiedIds: string[] = [];
  for (const id of unifiedById.keys()) {
    if (!Object.prototype.hasOwnProperty.call(index, id)) {
      orphanUnifiedIds.push(id);
    }
  }

  return {
    ...totals,
    orphanUnifiedIds,
    bySurface,
  };
}

export function getHubIndexSummary(): HubIndexSummary {
  return computeHubIndexSummary(V4_HUB_REGISTRY_MANIFEST_INDEX, V4_HUB_UNIFIED_BY_ID);
}
