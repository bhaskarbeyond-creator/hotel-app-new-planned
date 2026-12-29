/**
 * AtithiOps V15.10 — Chunk C Lazy Hub Wiring Registry (`036_` + `037_batch3`)
 *
 * Strictly typed LAZY-IMPORT registry (`() => import(...)`, ZERO eager component imports)
 * binding:
 *   - ALL 47 `036_` destinations:
 *       * ADMIN  (5) -> `V4AdminReportsPanel`
 *       * BUYER  (7) -> `V4BuyerReportsPanel`
 *       * AGENCY (2) -> `V4AgencyReportsPanel`
 *       * PUBLIC (33) -> `V4PublicLandingPage` (home `/`) + `V4PublicDestinationPage` (32 guides)
 *   - ALL 27 `037_batch3` WORKER destinations -> `V4WorkerShiftOpsPanel`,
 *     `V4WorkerScanOpsPanel`, `V4WorkerTrustOpsPanel`, `V4WorkerScheduleOpsPanel`,
 *     `V4WorkerSafetyGuidePanel`, `V4WorkerAccountOpsPanel`
 *
 * Honesty & Ownership Guarantees:
 *   - Every destination in Chunk C is explicitly marked `WIRED_UNVERIFIED`
 *     (`deliveryStatus: 'WIRED'`, `verificationStatus: 'UNVERIFIED'`) until live E2E proof lands.
 *   - Zero overlap with `038_` (`worker.trust.conduct` and `worker.appeals.rights` are cleanly
 *     annotated `OWNED_BY_038` / `activeInChunkC: false` per the canonical Hub Wiring winner table).
 */

import type { ComponentType } from 'react';
import type { AdminReportDestinationId, V4AdminReportsPanelProps } from '../components/V4AdminReportsPanel';
import type { AgencyReportDestinationId, V4AgencyReportsPanelProps } from '../components/V4AgencyReportsPanel';
import type { BuyerReportDestinationId, V4BuyerReportsPanelProps } from '../components/V4BuyerReportsPanel';
import type { V4WorkerAccountOpsPanelProps, WorkerAccountOpsSection } from '../components/V4WorkerAccountOpsPanel';
import type { V4WorkerSafetyGuidePanelProps, WorkerSafetyGuideSection } from '../components/V4WorkerSafetyGuidePanel';
import type { V4WorkerScanOpsPanelProps, WorkerScanOpsSection } from '../components/V4WorkerScanOpsPanel';
import type { V4WorkerScheduleOpsPanelProps, WorkerScheduleOpsSection } from '../components/V4WorkerScheduleOpsPanel';
import type { V4WorkerShiftOpsPanelProps, WorkerShiftOpsSection } from '../components/V4WorkerShiftOpsPanel';
import type { V4WorkerTrustOpsPanelProps, WorkerTrustOpsSection } from '../components/V4WorkerTrustOpsPanel';
import type { PublicDestinationId } from '../i18n/v4PublicCopy';
import type { V4PublicDestinationPageProps } from '../views/V4PublicDestinationPage';
import type { V4PublicLandingPageProps } from '../views/V4PublicLandingPage';
import type { AppSurface, DeliveryStatus, VerificationStatus } from './types';

export type ChunkCSliceId = '036_' | '037_batch3';
export type ChunkCHubStatus = 'WIRED_UNVERIFIED';
export type ChunkCOwnershipStatus = 'OWNED_BY_036' | 'OWNED_BY_037_BATCH3' | 'OWNED_BY_038';
export type ChunkCPanelName =
  | 'V4AdminReportsPanel'
  | 'V4BuyerReportsPanel'
  | 'V4AgencyReportsPanel'
  | 'V4PublicLandingPage'
  | 'V4PublicDestinationPage'
  | 'V4WorkerShiftOpsPanel'
  | 'V4WorkerScanOpsPanel'
  | 'V4WorkerTrustOpsPanel'
  | 'V4WorkerScheduleOpsPanel'
  | 'V4WorkerSafetyGuidePanel'
  | 'V4WorkerAccountOpsPanel';

export type ChunkCLazyComponentLoader<P = Record<string, unknown>> = () => Promise<{
  default: ComponentType<P>;
}>;

export interface V4ChunkCBindingBase {
  readonly id: string;
  readonly surface: AppSurface;
  readonly sliceId: ChunkCSliceId;
  readonly hubStatus: ChunkCHubStatus;
  readonly deliveryStatus: DeliveryStatus;
  readonly verificationStatus: VerificationStatus;
  readonly ownershipStatus: ChunkCOwnershipStatus;
  readonly ownedBySlice: '036_' | '037_batch3' | '038_';
  readonly activeInChunkC: boolean;
  readonly panelName: ChunkCPanelName;
  readonly modulePath: string;
  readonly ownershipNote?: string;
}

export type V4ChunkCBinding =
  | (V4ChunkCBindingBase & {
      readonly surface: 'ADMIN';
      readonly sliceId: '036_';
      readonly ownershipStatus: 'OWNED_BY_036';
      readonly ownedBySlice: '036_';
      readonly activeInChunkC: true;
      readonly panelName: 'V4AdminReportsPanel';
      readonly modulePath: '../components/V4AdminReportsPanel';
      readonly initialSection: AdminReportDestinationId;
      readonly loadComponent: ChunkCLazyComponentLoader<V4AdminReportsPanelProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'BUYER';
      readonly sliceId: '036_';
      readonly ownershipStatus: 'OWNED_BY_036';
      readonly ownedBySlice: '036_';
      readonly activeInChunkC: true;
      readonly panelName: 'V4BuyerReportsPanel';
      readonly modulePath: '../components/V4BuyerReportsPanel';
      readonly initialSection: BuyerReportDestinationId;
      readonly loadComponent: ChunkCLazyComponentLoader<V4BuyerReportsPanelProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'AGENCY';
      readonly sliceId: '036_';
      readonly ownershipStatus: 'OWNED_BY_036';
      readonly ownedBySlice: '036_';
      readonly activeInChunkC: true;
      readonly panelName: 'V4AgencyReportsPanel';
      readonly modulePath: '../components/V4AgencyReportsPanel';
      readonly initialSection: AgencyReportDestinationId;
      readonly loadComponent: ChunkCLazyComponentLoader<V4AgencyReportsPanelProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'PUBLIC';
      readonly sliceId: '036_';
      readonly ownershipStatus: 'OWNED_BY_036';
      readonly ownedBySlice: '036_';
      readonly activeInChunkC: true;
      readonly panelName: 'V4PublicLandingPage';
      readonly modulePath: '../views/V4PublicLandingPage';
      readonly destinationId: PublicDestinationId;
      readonly slug: '/';
      readonly loadComponent: ChunkCLazyComponentLoader<V4PublicLandingPageProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'PUBLIC';
      readonly sliceId: '036_';
      readonly ownershipStatus: 'OWNED_BY_036';
      readonly ownedBySlice: '036_';
      readonly activeInChunkC: true;
      readonly panelName: 'V4PublicDestinationPage';
      readonly modulePath: '../views/V4PublicDestinationPage';
      readonly destinationId: PublicDestinationId;
      readonly slug: string;
      readonly loadComponent: ChunkCLazyComponentLoader<V4PublicDestinationPageProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'WORKER';
      readonly sliceId: '037_batch3';
      readonly ownershipStatus: 'OWNED_BY_037_BATCH3';
      readonly ownedBySlice: '037_batch3';
      readonly activeInChunkC: true;
      readonly panelName: 'V4WorkerShiftOpsPanel';
      readonly modulePath: '../components/V4WorkerShiftOpsPanel';
      readonly initialSection: WorkerShiftOpsSection;
      readonly loadComponent: ChunkCLazyComponentLoader<V4WorkerShiftOpsPanelProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'WORKER';
      readonly sliceId: '037_batch3';
      readonly ownershipStatus: 'OWNED_BY_037_BATCH3';
      readonly ownedBySlice: '037_batch3';
      readonly activeInChunkC: true;
      readonly panelName: 'V4WorkerScanOpsPanel';
      readonly modulePath: '../components/V4WorkerScanOpsPanel';
      readonly initialSection: WorkerScanOpsSection;
      readonly loadComponent: ChunkCLazyComponentLoader<V4WorkerScanOpsPanelProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'WORKER';
      readonly sliceId: '037_batch3';
      readonly ownershipStatus: 'OWNED_BY_037_BATCH3' | 'OWNED_BY_038';
      readonly ownedBySlice: '037_batch3' | '038_';
      readonly activeInChunkC: boolean;
      readonly panelName: 'V4WorkerTrustOpsPanel';
      readonly modulePath: '../components/V4WorkerTrustOpsPanel';
      readonly initialSection: WorkerTrustOpsSection;
      readonly loadComponent: ChunkCLazyComponentLoader<V4WorkerTrustOpsPanelProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'WORKER';
      readonly sliceId: '037_batch3';
      readonly ownershipStatus: 'OWNED_BY_037_BATCH3';
      readonly ownedBySlice: '037_batch3';
      readonly activeInChunkC: true;
      readonly panelName: 'V4WorkerScheduleOpsPanel';
      readonly modulePath: '../components/V4WorkerScheduleOpsPanel';
      readonly initialSection: WorkerScheduleOpsSection;
      readonly loadComponent: ChunkCLazyComponentLoader<V4WorkerScheduleOpsPanelProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'WORKER';
      readonly sliceId: '037_batch3';
      readonly ownershipStatus: 'OWNED_BY_037_BATCH3';
      readonly ownedBySlice: '037_batch3';
      readonly activeInChunkC: true;
      readonly panelName: 'V4WorkerSafetyGuidePanel';
      readonly modulePath: '../components/V4WorkerSafetyGuidePanel';
      readonly initialSection: WorkerSafetyGuideSection;
      readonly loadComponent: ChunkCLazyComponentLoader<V4WorkerSafetyGuidePanelProps>;
    })
  | (V4ChunkCBindingBase & {
      readonly surface: 'WORKER';
      readonly sliceId: '037_batch3';
      readonly ownershipStatus: 'OWNED_BY_037_BATCH3';
      readonly ownedBySlice: '037_batch3';
      readonly activeInChunkC: true;
      readonly panelName: 'V4WorkerAccountOpsPanel';
      readonly modulePath: '../components/V4WorkerAccountOpsPanel';
      readonly initialSection: WorkerAccountOpsSection;
      readonly loadComponent: ChunkCLazyComponentLoader<V4WorkerAccountOpsPanelProps>;
    });

// Pure dynamic loaders — ZERO eager component imports
const loadV4AdminReportsPanel: ChunkCLazyComponentLoader<V4AdminReportsPanelProps> = () =>
  import('../components/V4AdminReportsPanel');
const loadV4BuyerReportsPanel: ChunkCLazyComponentLoader<V4BuyerReportsPanelProps> = () =>
  import('../components/V4BuyerReportsPanel');
const loadV4AgencyReportsPanel: ChunkCLazyComponentLoader<V4AgencyReportsPanelProps> = () =>
  import('../components/V4AgencyReportsPanel');
const loadV4PublicLandingPage: ChunkCLazyComponentLoader<V4PublicLandingPageProps> = () =>
  import('../views/V4PublicLandingPage');
const loadV4PublicDestinationPage: ChunkCLazyComponentLoader<V4PublicDestinationPageProps> = () =>
  import('../views/V4PublicDestinationPage');
const loadV4WorkerShiftOpsPanel: ChunkCLazyComponentLoader<V4WorkerShiftOpsPanelProps> = () =>
  import('../components/V4WorkerShiftOpsPanel');
const loadV4WorkerScanOpsPanel: ChunkCLazyComponentLoader<V4WorkerScanOpsPanelProps> = () =>
  import('../components/V4WorkerScanOpsPanel');
const loadV4WorkerTrustOpsPanel: ChunkCLazyComponentLoader<V4WorkerTrustOpsPanelProps> = () =>
  import('../components/V4WorkerTrustOpsPanel');
const loadV4WorkerScheduleOpsPanel: ChunkCLazyComponentLoader<V4WorkerScheduleOpsPanelProps> = () =>
  import('../components/V4WorkerScheduleOpsPanel');
const loadV4WorkerSafetyGuidePanel: ChunkCLazyComponentLoader<V4WorkerSafetyGuidePanelProps> = () =>
  import('../components/V4WorkerSafetyGuidePanel');
const loadV4WorkerAccountOpsPanel: ChunkCLazyComponentLoader<V4WorkerAccountOpsPanelProps> = () =>
  import('../components/V4WorkerAccountOpsPanel');

function adminReportBinding(id: AdminReportDestinationId): V4ChunkCBinding {
  return {
    id,
    surface: 'ADMIN',
    sliceId: '036_',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_036',
    ownedBySlice: '036_',
    activeInChunkC: true,
    panelName: 'V4AdminReportsPanel',
    modulePath: '../components/V4AdminReportsPanel',
    initialSection: id,
    loadComponent: loadV4AdminReportsPanel,
  };
}

function buyerReportBinding(id: BuyerReportDestinationId): V4ChunkCBinding {
  return {
    id,
    surface: 'BUYER',
    sliceId: '036_',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_036',
    ownedBySlice: '036_',
    activeInChunkC: true,
    panelName: 'V4BuyerReportsPanel',
    modulePath: '../components/V4BuyerReportsPanel',
    initialSection: id,
    loadComponent: loadV4BuyerReportsPanel,
  };
}

function agencyReportBinding(id: AgencyReportDestinationId): V4ChunkCBinding {
  return {
    id,
    surface: 'AGENCY',
    sliceId: '036_',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_036',
    ownedBySlice: '036_',
    activeInChunkC: true,
    panelName: 'V4AgencyReportsPanel',
    modulePath: '../components/V4AgencyReportsPanel',
    initialSection: id,
    loadComponent: loadV4AgencyReportsPanel,
  };
}

function publicHomeBinding(): V4ChunkCBinding {
  return {
    id: 'public.overview.home',
    surface: 'PUBLIC',
    sliceId: '036_',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_036',
    ownedBySlice: '036_',
    activeInChunkC: true,
    panelName: 'V4PublicLandingPage',
    modulePath: '../views/V4PublicLandingPage',
    destinationId: 'public.overview.home',
    slug: '/',
    loadComponent: loadV4PublicLandingPage,
  };
}

function publicTopicBinding(id: Exclude<PublicDestinationId, 'public.overview.home'>, slug: string): V4ChunkCBinding {
  return {
    id,
    surface: 'PUBLIC',
    sliceId: '036_',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_036',
    ownedBySlice: '036_',
    activeInChunkC: true,
    panelName: 'V4PublicDestinationPage',
    modulePath: '../views/V4PublicDestinationPage',
    destinationId: id,
    slug,
    loadComponent: loadV4PublicDestinationPage,
  };
}

function workerShiftBinding(id: string, initialSection: WorkerShiftOpsSection): V4ChunkCBinding {
  return {
    id,
    surface: 'WORKER',
    sliceId: '037_batch3',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_037_BATCH3',
    ownedBySlice: '037_batch3',
    activeInChunkC: true,
    panelName: 'V4WorkerShiftOpsPanel',
    modulePath: '../components/V4WorkerShiftOpsPanel',
    initialSection,
    loadComponent: loadV4WorkerShiftOpsPanel,
  };
}

function workerScanBinding(id: string, initialSection: WorkerScanOpsSection): V4ChunkCBinding {
  return {
    id,
    surface: 'WORKER',
    sliceId: '037_batch3',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_037_BATCH3',
    ownedBySlice: '037_batch3',
    activeInChunkC: true,
    panelName: 'V4WorkerScanOpsPanel',
    modulePath: '../components/V4WorkerScanOpsPanel',
    initialSection,
    loadComponent: loadV4WorkerScanOpsPanel,
  };
}

function workerTrustBinding(
  id: string,
  initialSection: WorkerTrustOpsSection,
  ownedBy038 = false
): V4ChunkCBinding {
  return {
    id,
    surface: 'WORKER',
    sliceId: '037_batch3',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: ownedBy038 ? 'OWNED_BY_038' : 'OWNED_BY_037_BATCH3',
    ownedBySlice: ownedBy038 ? '038_' : '037_batch3',
    activeInChunkC: !ownedBy038,
    panelName: 'V4WorkerTrustOpsPanel',
    modulePath: '../components/V4WorkerTrustOpsPanel',
    initialSection,
    loadComponent: loadV4WorkerTrustOpsPanel,
    ...(ownedBy038
      ? {
          ownershipNote:
            'OWNED_BY_038 per Hub Wiring winner table; suppressed from active Chunk C routing so zero overlap occurs with 038_.',
        }
      : {}),
  };
}

function workerScheduleBinding(id: string, initialSection: WorkerScheduleOpsSection): V4ChunkCBinding {
  return {
    id,
    surface: 'WORKER',
    sliceId: '037_batch3',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_037_BATCH3',
    ownedBySlice: '037_batch3',
    activeInChunkC: true,
    panelName: 'V4WorkerScheduleOpsPanel',
    modulePath: '../components/V4WorkerScheduleOpsPanel',
    initialSection,
    loadComponent: loadV4WorkerScheduleOpsPanel,
  };
}

function workerSafetyBinding(id: string, initialSection: WorkerSafetyGuideSection): V4ChunkCBinding {
  return {
    id,
    surface: 'WORKER',
    sliceId: '037_batch3',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_037_BATCH3',
    ownedBySlice: '037_batch3',
    activeInChunkC: true,
    panelName: 'V4WorkerSafetyGuidePanel',
    modulePath: '../components/V4WorkerSafetyGuidePanel',
    initialSection,
    loadComponent: loadV4WorkerSafetyGuidePanel,
  };
}

function workerAccountBinding(id: string, initialSection: WorkerAccountOpsSection): V4ChunkCBinding {
  return {
    id,
    surface: 'WORKER',
    sliceId: '037_batch3',
    hubStatus: 'WIRED_UNVERIFIED',
    deliveryStatus: 'WIRED',
    verificationStatus: 'UNVERIFIED',
    ownershipStatus: 'OWNED_BY_037_BATCH3',
    ownedBySlice: '037_batch3',
    activeInChunkC: true,
    panelName: 'V4WorkerAccountOpsPanel',
    modulePath: '../components/V4WorkerAccountOpsPanel',
    initialSection,
    loadComponent: loadV4WorkerAccountOpsPanel,
  };
}

export const V4_WIRED_CHUNK_C_ENTRIES: readonly V4ChunkCBinding[] = [
  // =========================================================================
  // 036_ Reports & Exports (14 = ADMIN 5 + BUYER 7 + AGENCY 2)
  // =========================================================================
  adminReportBinding('admin.reports.fill-rate'),
  adminReportBinding('admin.reports.attendance-sla'),
  adminReportBinding('admin.reports.dispute-ratios'),
  adminReportBinding('admin.reports.scheduled-exports'),
  adminReportBinding('admin.reports.board-pack'),

  buyerReportBinding('buyer.analytics.spend'),
  buyerReportBinding('buyer.analytics.role-mix'),
  buyerReportBinding('buyer.analytics.overtime'),
  buyerReportBinding('buyer.analytics.fill-speed'),
  buyerReportBinding('buyer.analytics.exports'),
  buyerReportBinding('buyer.disputes.patterns'),
  buyerReportBinding('buyer.agencies.scorecards'),

  agencyReportBinding('agency.reliability.metrics'),
  agencyReportBinding('agency.reliability.variance'),

  // =========================================================================
  // 036_ PUBLIC Surface (33 = Home 1 + Guided Topics 32)
  // =========================================================================
  publicHomeBinding(),
  publicTopicBinding('public.overview.how-it-works', '/how-it-works'),
  publicTopicBinding('public.overview.cities', '/cities'),
  publicTopicBinding('public.overview.roles', '/roles'),
  publicTopicBinding('public.overview.zero-fee', '/zero-fee'),

  publicTopicBinding('public.hotels.overview', '/hotels'),
  publicTopicBinding('public.hotels.qr-gate', '/hotels/qr-gate'),
  publicTopicBinding('public.hotels.reconciliation', '/hotels/reconciliation'),
  publicTopicBinding('public.hotels.chains', '/hotels/chains'),
  publicTopicBinding('public.hotels.demo', '/hotels/demo'),

  publicTopicBinding('public.agencies.overview', '/agencies'),
  publicTopicBinding('public.agencies.csv', '/agencies/csv'),
  publicTopicBinding('public.agencies.replacements', '/agencies/replacements'),
  publicTopicBinding('public.agencies.settlements', '/agencies/settlements'),
  publicTopicBinding('public.agencies.apply', '/agencies/apply'),

  publicTopicBinding('public.workers.overview', '/workers'),
  publicTopicBinding('public.workers.safety', '/workers/safety'),
  publicTopicBinding('public.workers.appeals', '/workers/appeals'),
  publicTopicBinding('public.workers.privacy', '/workers/privacy'),
  publicTopicBinding('public.workers.guides', '/workers/guides'),

  publicTopicBinding('public.security.architecture', '/security/architecture'),
  publicTopicBinding('public.security.dpdp', '/security/dpdp'),
  publicTopicBinding('public.security.audit', '/security/audit'),
  publicTopicBinding('public.security.disclosures', '/security/disclosures'),
  publicTopicBinding('public.security.terms', '/security/terms'),

  publicTopicBinding('public.pricing.overview', '/pricing'),
  publicTopicBinding('public.pricing.gst', '/pricing/gst'),
  publicTopicBinding('public.pricing.enterprise', '/pricing/enterprise'),
  publicTopicBinding('public.pricing.faq', '/pricing/faq'),

  publicTopicBinding('public.access.sign-in', '/login'),
  publicTopicBinding('public.access.invite', '/invite'),
  publicTopicBinding('public.access.support', '/support'),
  publicTopicBinding('public.access.status', '/status'),

  // =========================================================================
  // 037_batch3 WORKER Surface (27 = 25 owned by 037_batch3 + 2 OWNED_BY_038)
  // =========================================================================
  workerShiftBinding('worker.shift.reporting', 'reporting'),
  workerShiftBinding('worker.shift.captain', 'captain'),
  workerShiftBinding('worker.shift.checklist', 'checklist'),
  workerShiftBinding('worker.shift.break-timer', 'break-timer'),
  workerShiftBinding('worker.shift.summary', 'summary'),

  workerScanBinding('worker.scan.offline-queue', 'offline-queue'),
  workerScanBinding('worker.scan.receipts', 'receipts'),
  workerScanBinding('worker.scan.fallback', 'fallback'),
  workerScanBinding('worker.scan.history', 'history'),
  workerScanBinding('worker.scan.tips', 'tips'),

  workerTrustBinding('worker.trust.badges', 'badges', false),
  workerTrustBinding('worker.trust.conduct', 'conduct', true),
  workerTrustBinding('worker.trust.support', 'support', false),
  workerTrustBinding('worker.appeals.rights', 'appeals.rights', true),

  workerScheduleBinding('worker.schedule.availability', 'availability'),
  workerScheduleBinding('worker.schedule.past', 'past'),
  workerScheduleBinding('worker.schedule.reminders', 'reminders'),
  workerScheduleBinding('worker.schedule.cancellation', 'cancellation'),

  workerSafetyBinding('worker.safety.emergency', 'emergency'),
  workerSafetyBinding('worker.safety.guidelines', 'guidelines'),
  workerSafetyBinding('worker.safety.respect', 'respect'),
  workerSafetyBinding('worker.safety.check-in', 'check-in'),
  workerSafetyBinding('worker.safety.training', 'training'),

  workerAccountBinding('worker.account.language', 'language'),
  workerAccountBinding('worker.account.profile', 'profile'),
  workerAccountBinding('worker.account.notifications', 'notifications'),
  workerAccountBinding('worker.account.help', 'help'),
] as const;

export const V4_WIRED_CHUNK_C_MAP: Readonly<Record<string, V4ChunkCBinding>> = Object.fromEntries(
  V4_WIRED_CHUNK_C_ENTRIES.map((entry) => [entry.id, entry])
);

export const V4_WIRED_CHUNK_C_ACTIVE_MAP: Readonly<Record<string, V4ChunkCBinding>> = Object.fromEntries(
  V4_WIRED_CHUNK_C_ENTRIES.filter((entry) => entry.activeInChunkC && entry.ownedBySlice !== '038_').map((entry) => [
    entry.id,
    entry,
  ])
);

export const V4_CHUNK_C_038_WINNER_OVERRIDES: Readonly<Record<string, 'OWNED_BY_038'>> = {
  'worker.trust.conduct': 'OWNED_BY_038',
  'worker.appeals.rights': 'OWNED_BY_038',
};

export const V4_CHUNK_C_SUMMARY = {
  status: 'WIRED_UNVERIFIED' as const,
  totalScopedDestinations: V4_WIRED_CHUNK_C_ENTRIES.length,
  slice036Destinations: V4_WIRED_CHUNK_C_ENTRIES.filter((e) => e.sliceId === '036_').length,
  slice037Batch3Destinations: V4_WIRED_CHUNK_C_ENTRIES.filter((e) => e.sliceId === '037_batch3').length,
  activeOwnedDestinations: Object.keys(V4_WIRED_CHUNK_C_ACTIVE_MAP).length,
  ownedBy038Destinations: V4_WIRED_CHUNK_C_ENTRIES.filter((e) => e.ownershipStatus === 'OWNED_BY_038').length,
} as const;

export function getV4ChunkCBinding(destinationId: string): V4ChunkCBinding | null {
  return V4_WIRED_CHUNK_C_MAP[destinationId] ?? null;
}

export function resolveV4ChunkCActiveBinding(destinationId: string): V4ChunkCBinding | null {
  return V4_WIRED_CHUNK_C_ACTIVE_MAP[destinationId] ?? null;
}
