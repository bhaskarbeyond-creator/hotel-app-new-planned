/**
 * Pure TypeScript selectors for the shared 51-module navigation manifest.
 * Enforces fail-closed filtering so PLANNED_BACKEND/DEFERRED destinations never leak into live rails.
 */
import { NAVIGATION_MANIFEST, NAVIGATION_MODULES_BY_SURFACE } from './manifest';
import type {
  AppSurface,
  CapabilityStatus,
  DeliveryStatus,
  ManifestCounts,
  MobileDockItem,
  NavDestination,
  NavModule,
  SurfaceManifestCount,
  VerificationStatus,
} from './types';

function isLiveWired(dest: NavDestination): boolean {
  return (
    dest.capabilityStatus === 'API_READY' &&
    dest.deliveryStatus === 'WIRED' &&
    dest.verificationStatus === 'VERIFIED'
  );
}

/**
 * Returns only modules containing at least one live API_READY + WIRED destination,
 * with planned/deferred destinations stripped out.
 */
export function getVisibleRailModules(surface: AppSurface): NavModule[] {
  const modules = NAVIGATION_MODULES_BY_SURFACE[surface] ?? [];
  const visible: NavModule[] = [];
  for (const mod of modules) {
    const liveDestinations = mod.destinations.filter(isLiveWired);
    if (liveDestinations.length > 0) {
      visible.push({
        ...mod,
        destinations: liveDestinations,
      });
    }
  }
  return visible;
}

const EXPLICIT_MOBILE_DOCKS: Readonly<Record<AppSurface, readonly MobileDockItem[]>> = {
  ADMIN: [
    { id: 'admin-dock-command', surface: 'ADMIN', label: 'Command', targetNavId: 'command-centre', destinationId: 'admin.command.overview', order: 1 },
    { id: 'admin-dock-bookings', surface: 'ADMIN', label: 'Bookings', targetNavId: 'bookings', destinationId: 'admin.bookings.list', order: 2 },
    { id: 'admin-dock-approvals', surface: 'ADMIN', label: 'Approvals', targetNavId: 'approvals', destinationId: 'admin.approvals.inbox', order: 3 },
    { id: 'admin-dock-finance', surface: 'ADMIN', label: 'Finance', targetNavId: 'finance-gst', destinationId: 'admin.finance.overview', order: 4 },
    { id: 'admin-dock-more', surface: 'ADMIN', label: 'More', targetNavId: '__more__', isMore: true, order: 5 },
  ],
  BUYER: [
    { id: 'buyer-dock-home', surface: 'BUYER', label: 'Home', targetNavId: 'hotel-command', destinationId: 'buyer.home.overview', order: 1 },
    { id: 'buyer-dock-bookings', surface: 'BUYER', label: 'Bookings', targetNavId: 'bookings', destinationId: 'buyer.bookings.list', order: 2 },
    { id: 'buyer-dock-gate', surface: 'BUYER', label: 'Gate', targetNavId: 'detail', destinationId: 'buyer.gate.detail', order: 3 },
    { id: 'buyer-dock-approvals', surface: 'BUYER', label: 'OT & Edits', targetNavId: 'ot-corrections', destinationId: 'buyer.approvals.ot', order: 4 },
    { id: 'buyer-dock-more', surface: 'BUYER', label: 'More', targetNavId: '__more__', isMore: true, order: 5 },
  ],
  AGENCY: [
    { id: 'agency-dock-home', surface: 'AGENCY', label: 'Home', targetNavId: 'agency-command', destinationId: 'agency.home.overview', order: 1 },
    { id: 'agency-dock-jobs', surface: 'AGENCY', label: 'Jobs', targetNavId: 'bookings', destinationId: 'agency.jobs.list', order: 2 },
    { id: 'agency-dock-crew', surface: 'AGENCY', label: 'Crew', targetNavId: 'csv-import', destinationId: 'agency.crew.csv-import', order: 3 },
    { id: 'agency-dock-dispatch', surface: 'AGENCY', label: 'QR Gate', targetNavId: 'detail', destinationId: 'agency.dispatch.detail', order: 4 },
    { id: 'agency-dock-more', surface: 'AGENCY', label: 'More', targetNavId: '__more__', isMore: true, order: 5 },
  ],
  WORKER: [
    { id: 'worker-dock-shift', surface: 'WORKER', label: 'My Shift', targetNavId: 'my-shift', destinationId: 'worker.shift.current', order: 1 },
    { id: 'worker-dock-scan', surface: 'WORKER', label: 'Scan QR', targetNavId: 'scan-qr', destinationId: 'worker.scan.gate', order: 2 },
    { id: 'worker-dock-earnings', surface: 'WORKER', label: 'Earnings', targetNavId: 'earnings', destinationId: 'worker.earnings.overview', order: 3 },
    { id: 'worker-dock-trust', surface: 'WORKER', label: 'Trust & KYC', targetNavId: 'trust-kyc', destinationId: 'worker.trust.overview', order: 4 },
  ],
  PUBLIC: [],
};

const DESTINATION_BY_ID: ReadonlyMap<string, NavDestination> = new Map(
  NAVIGATION_MANIFEST.flatMap((mod) => mod.destinations.map((dest) => [dest.id, dest] as const))
);

/**
 * Runtime guard ensuring mobile bottom docks never expose NOT_AVAILABLE destinations
 * and WORKER mobile dock never includes overflow/unavailable shortcuts.
 */
export function validateMobileDockItems(
  surface: AppSurface,
  items: readonly MobileDockItem[]
): readonly MobileDockItem[] {
  for (const item of items) {
    if (surface === 'WORKER' && item.isMore) {
      throw new Error(`WORKER mobile dock must not include overflow item: ${item.id}`);
    }
    if (!item.isMore && item.destinationId) {
      const dest = DESTINATION_BY_ID.get(item.destinationId);
      if (!dest) {
        throw new Error(`Mobile dock item ${item.id} references unknown destination ${item.destinationId}`);
      }
      if (dest.deliveryStatus === 'NOT_AVAILABLE') {
        throw new Error(`Mobile dock item ${item.id} must not expose NOT_AVAILABLE destination ${dest.id}`);
      }
    }
  }
  return items;
}

/**
 * Returns the explicit role-specific mobile bottom dock items for a surface.
 */
export function getMobileDockItems(surface: AppSurface): readonly MobileDockItem[] {
  return validateMobileDockItems(surface, EXPLICIT_MOBILE_DOCKS[surface] ?? []);
}

/**
 * Returns non-WIRED destinations across all surfaces (or a specific surface) for roadmap/coming-soon previews.
 */
export function getPendingDestinations(surface?: AppSurface): NavDestination[] {
  const modules = surface ? NAVIGATION_MODULES_BY_SURFACE[surface] ?? [] : NAVIGATION_MANIFEST;
  const pending: NavDestination[] = [];
  for (const mod of modules) {
    for (const dest of mod.destinations) {
      if (dest.deliveryStatus !== 'WIRED') {
        pending.push(dest);
      }
    }
  }
  return pending;
}

/**
 * Returns live command-palette-eligible destinations for a surface.
 */
export function getCommandPaletteDestinations(surface: AppSurface): NavDestination[] {
  const modules = NAVIGATION_MODULES_BY_SURFACE[surface] ?? [];
  const items: NavDestination[] = [];
  for (const mod of modules) {
    for (const dest of mod.destinations) {
      if (isLiveWired(dest) && dest.showInCommandPalette !== false) {
        items.push(dest);
      }
    }
  }
  return items;
}

/**
 * Computes exact manifest totals across all 5 surfaces and status dimensions.
 */
export function getManifestCounts(): ManifestCounts {
  const surfaces: AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
  const bySurface = {} as Record<AppSurface, SurfaceManifestCount>;
  const byCapability: Record<CapabilityStatus, number> = {
    API_READY: 0,
    PLANNED_BACKEND: 0,
    DEFERRED: 0,
  };
  const byDelivery: Record<DeliveryStatus, number> = {
    WIRED: 0,
    INTEGRATION_PENDING: 0,
    NOT_AVAILABLE: 0,
  };
  const byVerification: Record<VerificationStatus, number> = {
    VERIFIED: 0,
    UNVERIFIED: 0,
  };

  let totalDestinations = 0;

  for (const surface of surfaces) {
    const mods = NAVIGATION_MODULES_BY_SURFACE[surface];
    let destinations = 0;
    let wiredDestinations = 0;
    let apiReadyDestinations = 0;
    let plannedDestinations = 0;

    for (const mod of mods) {
      for (const dest of mod.destinations) {
        destinations += 1;
        totalDestinations += 1;
        byCapability[dest.capabilityStatus] += 1;
        byDelivery[dest.deliveryStatus] += 1;
        byVerification[dest.verificationStatus] += 1;

        if (dest.deliveryStatus === 'WIRED') wiredDestinations += 1;
        if (dest.capabilityStatus === 'API_READY') apiReadyDestinations += 1;
        if (dest.capabilityStatus === 'PLANNED_BACKEND') plannedDestinations += 1;
      }
    }

    bySurface[surface] = {
      modules: mods.length,
      destinations,
      wiredDestinations,
      apiReadyDestinations,
      plannedDestinations,
    };
  }

  return {
    totalModules: NAVIGATION_MANIFEST.length,
    totalDestinations,
    bySurface,
    byCapability,
    byDelivery,
    byVerification,
  };
}
