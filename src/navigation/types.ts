/**
 * Pure TypeScript navigation contracts for AtithiOps multi-surface IA.
 * Zero React or DOM imports so modules can be shared across runtime, selectors, and unit tests.
 */

export type AppSurface = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER' | 'PUBLIC';

export type RoleSurface = Exclude<AppSurface, 'PUBLIC'>;

export type CapabilityStatus = 'API_READY' | 'PLANNED_BACKEND' | 'DEFERRED';

export type DeliveryStatus = 'WIRED' | 'INTEGRATION_PENDING' | 'NOT_AVAILABLE' | 'STATIC_LOCAL';

export type VerificationStatus = 'VERIFIED' | 'UNVERIFIED';

export interface NavDestination {
  readonly id: string;
  readonly surface: AppSurface;
  readonly moduleId: string;
  readonly label: string;
  readonly shortLabel?: string;
  readonly description: string;
  readonly legacyTabId?: string;
  readonly capabilityStatus: CapabilityStatus;
  readonly deliveryStatus: DeliveryStatus;
  readonly verificationStatus: VerificationStatus;
  readonly mobilePrimary?: boolean;
  readonly showInCommandPalette?: boolean;
  readonly order: number;
}

export interface NavModule {
  readonly id: string;
  readonly surface: AppSurface;
  readonly label: string;
  readonly group: string;
  readonly order: number;
  readonly destinations: readonly NavDestination[];
}

export interface MobileDockItem {
  readonly id: string;
  readonly surface: AppSurface;
  readonly label: string;
  readonly targetNavId: string;
  readonly destinationId?: string;
  readonly isMore?: boolean;
  readonly order: number;
}

export interface SurfaceManifestCount {
  readonly modules: number;
  readonly destinations: number;
  readonly wiredDestinations: number;
  readonly apiReadyDestinations: number;
  readonly plannedDestinations: number;
}

export interface ManifestCounts {
  readonly totalModules: number;
  readonly totalDestinations: number;
  readonly bySurface: Record<AppSurface, SurfaceManifestCount>;
  readonly byCapability: Record<CapabilityStatus, number>;
  readonly byDelivery: Record<DeliveryStatus, number>;
  readonly byVerification: Record<VerificationStatus, number>;
}
