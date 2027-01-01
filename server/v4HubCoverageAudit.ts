/**
 * Read-only live manifest coverage audit helper.
 * Computes exact live counts directly from `src/navigation/manifest.ts`
 * with ZERO hardcoded fake totals and ZERO non-app role references.
 *
 * Strictly scoped to the 5 navigation surfaces (ADMIN, BUYER, AGENCY, WORKER, PUBLIC).
 */
import {
  NAVIGATION_MANIFEST,
  isPassingVerificationEvidence,
  type ManifestDestination,
} from '../src/navigation/manifest';
import type { AppSurface, NavModule } from '../src/navigation/types';
import { V4_HUB_UNIFIED_BY_ID } from '../src/navigation/v4HubUnifiedRegistry';

export const AUDIT_SURFACES: readonly AppSurface[] = [
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
  'PUBLIC',
];

export interface RoleCoverageSummary {
  readonly total: number;
  readonly wired: number;
  readonly verified: number;
  readonly stub: number;
  readonly externalGated: number;
  readonly unifiedLazyBound: number;
  integrationPending: number;
  readonly staticLocal: number;
  readonly notAvailable: number;
}

export interface HubCoverageAuditSummary {
  readonly total: number;
  readonly wired: number;
  readonly verified: number;
  readonly stub: number;
  readonly externalGated: number;
  readonly unifiedLazyBound: number;
  integrationPending: number;
  readonly staticLocal: number;
  readonly notAvailable: number;
  readonly unverifiedClaims: readonly string[];
  readonly byRole: Readonly<Record<AppSurface, RoleCoverageSummary>>;
}

interface MutableRoleSummary {
  total: number;
  wired: number;
  verified: number;
  stub: number;
  externalGated: number;
  unifiedLazyBound: number;
  integrationPending: number;
  staticLocal: number;
  notAvailable: number;
}

export function hasValidStructuredVerificationEvidence(
  dest: ManifestDestination
): boolean {
  return (
    dest.verificationStatus === 'VERIFIED' &&
    isPassingVerificationEvidence(dest.evidence, dest.id) && dest.evidenceRef === dest.evidence.ref && dest.capabilityStatus === 'API_READY' && dest.deliveryStatus === 'WIRED'
  );
}

function createEmptyRoleSummary(): MutableRoleSummary {
  return {
    total: 0,
    wired: 0,
    verified: 0,
    stub: 0,
    externalGated: 0,
    unifiedLazyBound: 0,
    integrationPending: 0,
    staticLocal: 0,
    notAvailable: 0,
  };
}

/**
 * Computes exact live manifest coverage metrics by iterating every destination
 * in `modules` (defaulting to `NAVIGATION_MANIFEST`).
 */
export function computeHubCoverageAudit(
  modules: readonly NavModule[] = NAVIGATION_MANIFEST
): HubCoverageAuditSummary {
  const byRoleMutable: Record<AppSurface, MutableRoleSummary> = {
    ADMIN: createEmptyRoleSummary(),
    BUYER: createEmptyRoleSummary(),
    AGENCY: createEmptyRoleSummary(),
    WORKER: createEmptyRoleSummary(),
    PUBLIC: createEmptyRoleSummary(),
  };

  let total = 0;
  let wired = 0;
  let verified = 0;
  let stub = 0;
  let externalGated = 0;
  let unifiedLazyBound = 0;
  let integrationPending = 0;
  let staticLocal = 0;
  let notAvailable = 0;
  const unverifiedClaims: string[] = [];

  for (const mod of modules) {
    for (const rawDest of mod.destinations) {
      const dest = rawDest as ManifestDestination;
      const roleBucket = byRoleMutable[dest.surface];

      total += 1;
      roleBucket.total += 1;

      if (dest.deliveryStatus === 'WIRED') {
        wired += 1;
        roleBucket.wired += 1;
      } else if (
        dest.capabilityStatus === 'DEFERRED'
      ) {
        externalGated += 1;
        roleBucket.externalGated += 1;
      } else {
        stub += 1;
        roleBucket.stub += 1;
      }

      if (dest.deliveryStatus === 'INTEGRATION_PENDING') { integrationPending += 1; roleBucket.integrationPending += 1; }
      if (dest.deliveryStatus === 'STATIC_LOCAL') { staticLocal += 1; roleBucket.staticLocal += 1; }
      if (dest.deliveryStatus === 'NOT_AVAILABLE') { notAvailable += 1; roleBucket.notAvailable += 1; }
      if (dest.verificationStatus === 'VERIFIED') {
        if (hasValidStructuredVerificationEvidence(dest)) {
          verified += 1;
          roleBucket.verified += 1;
        } else {
          unverifiedClaims.push(dest.id);
        }
      }

      if (V4_HUB_UNIFIED_BY_ID.has(dest.id)) {
        unifiedLazyBound += 1;
        roleBucket.unifiedLazyBound += 1;
      }
    }
  }

  return {
    total,
    wired,
    verified,
    stub,
    externalGated,
    unifiedLazyBound,
    integrationPending,
    staticLocal,
    notAvailable,
    unverifiedClaims,
    byRole: byRoleMutable,
  };
}
