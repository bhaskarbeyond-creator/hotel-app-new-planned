import React, { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Compass,
  FileSpreadsheet,
  FileText,
  Gavel,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  QrCode,
  RefreshCw,
  Scale,
  Search,
  Settings2,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  ConflictBanner,
  DocumentExpiredCard,
  EmptyState,
  ErrorBanner,
  ForbiddenCard,
  LoadingSkeleton,
  MaintenanceBanner,
  OfflineBanner,
  OtpCooldownTimer,
  PartialSuccessPanel,
  PrepaidExhaustedCard,
  RateLimitBanner,
  SessionExpiryDraftBar,
  StaleDataChip,
  SuccessToast,
  UnauthenticatedCard,
  ZeroResultsCard,
} from '../components/AppStates';
import { OfflineQrTokenCard, type QrTokenLifecycleStatus } from '../components/OfflineQrTokenCard';
import { WorkerMobileNavigationSheet } from '../components/WorkerMobileNavigationSheet';
import { CITY_LAUNCH_REGISTRY, getPilotCity } from '../data/cityLaunchConfig';
import type { SupervisorSignOffCapture } from '../components/SupervisorSignOffPad';
import {
  defaultOfflineActionQueue,
  parseV3GateTokenStructure,
  type OfflineActionRecord,
} from '../domain/offlineActionQueue';
import {
  getCommandPaletteDestinations,
  getMobileDockItems,
  getPendingDestinations,
  getVisibleRailModules,
} from '../navigation/selectors';
import type { NavDestination } from '../navigation/types';
import { resolveLegacyTabToDestinationId } from '../navigation/legacyBindings';
import { resolveGm25Entry } from '../navigation/gm25Catalog';
import { resolveHubUnifiedBinding } from '../navigation/v4HubUnifiedRegistry';
import {
  COOKIE_SESSION_MARKER,
  buildCookieRequestHeaders,
  classifyOfflineRetryError,
  computeSecondsRemainingFromIso,
  createDetailRequestTracker,
  createSelectionNavTracker,
  createSessionGenGuard,
  formatReauthBannerMessage,
  getClientCsrfToken,
  isClockConfirmationMatched,
  setClientCsrfToken,
  shouldClearSessionForAuthError,
  shouldMarkQrRedeemed,
  shouldPreserveDraftForIdentity,
  validateAssignmentMutationResponse,
  validateAssignmentsMutationResponse,
  validateBookingDateRange,
  validateBookingDetailResponse,
  validateBookingMutationResponse,
  validateBookingsListResponse,
  validateClockResponse,
  validateDisputeMutationResponse,
  validateGateTokenResponse,
  validateLoginResponse,
  validateLogoutResponse,
  validateReportMutationResponse,
  validateReportReviewResponse,
  validateSessionProbeResponse,
  validateSessionUser,
  type ClientAssignmentItem as AssignmentItem,
  type ClientBookingDetail as BookingDetail,
  type ClientBookingItem as BookingItem,
  type ClientBookingStatus as BookingStatus,
  type ClientDisputeItem as DisputeItem,
  type ClientQrPurpose as QrPurpose,
  type ClientSessionUser as SessionUser,
  type ClientUserRole as UserRole,
  type ClientWorkerOption as WorkerOption,
  type PreservedDraftEnvelope,
  type SchemaValidator,
} from '../domain/productApiClient';
import {
  fetchNotifications,
  markNotificationRead,
  type NotificationItem,
} from '../domain/waveQClient';
import {
  fetchSessionStatus,
  requestOtpChallenge,
  sendReauthPing,
  verifyOtpChallenge,
} from '../domain/waveRClient';
import { useI18n } from '../i18n';
import {
  AppShellRail,
  BrandMonogram,
  Button,
  CommandPalette,
  LanguageSelectorPill,
  MobileBottomDock,
  StatusPill,
  SurfaceCard,
  TopAppBar,
  type AppShellRailItem,
  type CommandPaletteItem,
  type MobileBottomDockItem,
} from '../ui';

const LazyQrCameraScannerPanel = lazy(() => import('../components/QrCameraScannerPanel'));
const LazyActiveSessionsPanel = lazy(() => import('../components/ActiveSessionsPanel'));
const LazyAdminMfaPanel = lazy(() => import('../components/AdminMfaPanel'));
const LazyScheduleCalendarPanel = lazy(() => import('../components/ScheduleCalendarPanel'));
const LazyStandbyReplacementsPanel = lazy(() => import('../components/StandbyReplacementsPanel'));
const LazyWaveCDestinationRoute = lazy(() => import('../components/waveC/WaveCDestinationRoute'));
const LazyGm25AuthenticatedRoute = lazy(() => import('../components/gm25/Gm25AuthenticatedRoute'));
const LazyPendingDestinationBlueprint = lazy(() => import('../components/PendingDestinationBlueprint'));
const LazyUserDirectoryPanel = lazy(() => import('../components/UserDirectoryPanel'));
const LazyUnifiedApprovalsPanel = lazy(() => import('../components/UnifiedApprovalsPanel'));
const LazySafetySosIncidentsPanel = lazy(() => import('../components/SafetySosIncidentsPanel'));
const LazyAdminControlsPanel = lazy(() => import('../components/AdminControlsPanel'));
const LazyDayOneOpsPanel = lazy(() => import('../components/DayOneOpsPanel'));
const LazyFinalSixOpsPanel = lazy(() => import('../components/FinalSixOpsPanel'));
const LazyShellAuthOpsPanel = lazy(() => import('../components/ShellAuthOpsPanel'));
const LazySupervisorSignOffPad = lazy(() => import('../components/SupervisorSignOffPad'));
const LazyTeamLeadOpsPanel = lazy(() => import('../components/TeamLeadOpsPanel'));
const LazyTeamReliabilityPanel = lazy(() => import('../components/TeamReliabilityPanel'));
const LazyStandbyCalloutsPanel = lazy(() => import('../components/StandbyCalloutsPanel'));

const LazyBuyerMusterPanel = lazy(() =>
  import('../components/BuyerMusterPanel').then((m) => ({ default: m.BuyerMusterPanel }))
);
const LazyCommercialOpsPanel = lazy(() =>
  import('../components/CommercialOpsPanel').then((m) => ({ default: m.CommercialOpsPanel }))
);
const LazyCoreOpsPanel = lazy(() =>
  import('../components/CoreOpsPanel').then((m) => ({ default: m.CoreOpsPanel }))
);
const LazyDisputesOpsPanel = lazy(() =>
  import('../components/DisputesOpsPanel').then((m) => ({ default: m.DisputesOpsPanel }))
);
const LazyDpdpConsentPanel = lazy(() =>
  import('../components/DpdpConsentPanel').then((m) => ({ default: m.DpdpConsentPanel }))
);
const LazyFinalViewsPanel = lazy(() =>
  import('../components/FinalViewsPanel').then((m) => ({ default: m.FinalViewsPanel }))
);
const LazyFinanceReportsPanel = lazy(() =>
  import('../components/FinanceReportsPanel').then((m) => ({ default: m.FinanceReportsPanel }))
);
const LazyGovernanceOpsPanel = lazy(() =>
  import('../components/GovernanceOpsPanel').then((m) => ({ default: m.GovernanceOpsPanel }))
);
const LazyMarketplaceOpsPanel = lazy(() =>
  import('../components/MarketplaceOpsPanel').then((m) => ({ default: m.MarketplaceOpsPanel }))
);
const LazyOnboardingOpsPanel = lazy(() =>
  import('../components/OnboardingOpsPanel').then((m) => ({ default: m.OnboardingOpsPanel }))
);
const LazyOpsEnginePanel = lazy(() =>
  import('../components/OpsEnginePanel').then((m) => ({ default: m.OpsEnginePanel }))
);
const LazyOpsViewsPanel = lazy(() =>
  import('../components/OpsViewsPanel').then((m) => ({ default: m.OpsViewsPanel }))
);
const LazyOwnerCommandCentrePanel = lazy(() =>
  import('../components/OwnerCommandCentrePanel').then((m) => ({ default: m.OwnerCommandCentrePanel }))
);
const LazyPortalReadViewsPanel = lazy(() =>
  import('../components/PortalReadViewsPanel').then((m) => ({ default: m.PortalReadViewsPanel }))
);
const LazyReadinessViewsPanel = lazy(() =>
  import('../components/ReadinessViewsPanel').then((m) => ({ default: m.ReadinessViewsPanel }))
);
const LazyWorkerKycPanel = lazy(() =>
  import('../components/WorkerKycPanel').then((m) => ({ default: m.WorkerKycPanel }))
);
const LazyWorkerMyShiftPanel = lazy(() =>
  import('../components/WorkerMyShiftPanel').then((m) => ({ default: m.WorkerMyShiftPanel }))
);
const LazyWorkerTrustPanel = lazy(() =>
  import('../components/WorkerTrustPanel').then((m) => ({ default: m.WorkerTrustPanel }))
);

const LazyV4AdminDisputeDeskPanel = lazy(() => import('../components/V4AdminDisputeDeskPanel'));
const LazyV4AgencyOnboardingOpsPanel = lazy(() => import('../components/V4AgencyOnboardingOpsPanel'));
const LazyV4AgencySettingsOpsPanel = lazy(() => import('../components/V4AgencySettingsOpsPanel'));
const LazyV4BuyerSettingsOpsPanel = lazy(() => import('../components/V4BuyerSettingsOpsPanel'));
const LazyV4BuyerVenueOpsPanel = lazy(() => import('../components/V4BuyerVenueOpsPanel'));
const LazyV4ExtAdminPlatformPanel = lazy(() => import('../components/V4ExtAdminPlatformPanel'));
const LazyV4ExtAdminWorkforcePanel = lazy(() => import('../components/V4ExtAdminWorkforcePanel'));
const LazyV4ExtAgencyReliabilityPanel = lazy(() => import('../components/V4ExtAgencyReliabilityPanel'));
const LazyV4ExtBuyerRelationsPanel = lazy(() => import('../components/V4ExtBuyerRelationsPanel'));
const LazyV4ExtWorkerRightsPanel = lazy(() => import('../components/V4ExtWorkerRightsPanel'));
import type { V4ExtWorkerRightsTab } from '../components/V4ExtWorkerRightsPanel';

const LazyV4AdminCommandPanel = lazy(() => import('../components/V4AdminCommandPanel'));
const LazyV4AgencyHomeOpsPanel = lazy(() => import('../components/V4AgencyHomeOpsPanel'));
const LazyV4BuyerHomeOpsPanel = lazy(() => import('../components/V4BuyerHomeOpsPanel'));
const LazyV4ExtBuyerApprovalsPanel = lazy(() => import('../components/V4ExtBuyerApprovalsPanel'));

const LazyV4AgencyCaptainOpsPanel = lazy(() => import('../components/V4AgencyCaptainOpsPanel'));
const LazyV4AgencyCrewOpsPanel = lazy(() => import('../components/V4AgencyCrewOpsPanel'));
const LazyV4AgencyDispatchOpsPanel = lazy(() => import('../components/V4AgencyDispatchOpsPanel'));
const LazyV4AgencyJobsOpsPanel = lazy(() => import('../components/V4AgencyJobsOpsPanel'));
const LazyV4BuyerBookingOpsPanel = lazy(() => import('../components/V4BuyerBookingOpsPanel'));
const LazyV4ExtAdminApprovalsPanel = lazy(() => import('../components/V4ExtAdminApprovalsPanel'));
const LazyV4ExtAdminCompliancePanel = lazy(() => import('../components/V4ExtAdminCompliancePanel'));
const LazyV4ExtAgencyCompliancePanel = lazy(() => import('../components/V4ExtAgencyCompliancePanel'));
const LazyV4ExtBuyerGatePanel = lazy(() => import('../components/V4ExtBuyerGatePanel'));
const LazyAdminFinanceControlsPanel = lazy(() =>
  import('../components/AdminFinanceControlsPanel').then((m) => ({ default: m.AdminFinanceControlsPanel }))
);
const LazyAgencySettlementControlsPanel = lazy(() =>
  import('../components/AgencySettlementControlsPanel').then((m) => ({ default: m.AgencySettlementControlsPanel }))
);
const LazyGovernanceEvidencePanel = lazy(() =>
  import('../components/GovernanceEvidencePanel').then((m) => ({ default: m.GovernanceEvidencePanel }))
);
const LazyV4AdminReportsPanel = lazy(() =>
  import('../components/V4AdminReportsPanel').then((m) => ({ default: m.V4AdminReportsPanel }))
);
const LazyV4BuyerReportsPanel = lazy(() =>
  import('../components/V4BuyerReportsPanel').then((m) => ({ default: m.V4BuyerReportsPanel }))
);
const LazyV4BuyerComplianceDeskPanel = lazy(() =>
  import('../components/V4BuyerComplianceDeskPanel').then((m) => ({ default: m.V4BuyerComplianceDeskPanel }))
);
const LazyV4WorkerScanOpsPanel = lazy(() =>
  import('../components/V4WorkerScanOpsPanel').then((m) => ({ default: m.V4WorkerScanOpsPanel }))
);
const LazyV4AgencyReportsPanel = lazy(() =>
  import('../components/V4AgencyReportsPanel').then((m) => ({ default: m.V4AgencyReportsPanel }))
);
const LazyV4WorkerShiftOpsPanel = lazy(() =>
  import('../components/V4WorkerShiftOpsPanel').then((m) => ({ default: m.V4WorkerShiftOpsPanel }))
);
const LazyV4WorkerScheduleOpsPanel = lazy(() =>
  import('../components/V4WorkerScheduleOpsPanel').then((m) => ({ default: m.V4WorkerScheduleOpsPanel }))
);
const LazyV4WorkerTrustOpsPanel = lazy(() =>
  import('../components/V4WorkerTrustOpsPanel').then((m) => ({ default: m.V4WorkerTrustOpsPanel }))
);
const LazyV4WorkerAccountOpsPanel = lazy(() =>
  import('../components/V4WorkerAccountOpsPanel').then((m) => ({ default: m.V4WorkerAccountOpsPanel }))
);

const BATCH3_ADMIN_APPROVAL_TABS = ['credit-limits', 'rate-cards', 'waivers'] as const;
const BATCH3_ADMIN_COMPLIANCE_TABS = ['certifications', 'grievance-log'] as const;
const BATCH3_AGENCY_COMPLIANCE_TABS = ['gst', 'kyb'] as const;
const BATCH3_AGENCY_ONBOARDING_TABS = ['agreements', 'service-cities', 'audits'] as const;

// Exact shell destinations from the Batch 1 mount spec. This allowlist is separate
// from pending/unified fallback routes: a destination is mounted only if its live
// manifest row, rail tab and authenticated role agree.
type Batch1MountProps = {
  user: SessionUser;
  token: string | null;
  onSessionExpired: (message: string) => void;
  onCurrentSessionRevoked: (notice?: ApiErrorState) => void;
};
const BATCH1_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['admin.disputes.arbitration', { role: 'ADMIN', render: ({ user, onSessionExpired }) => <LazyV4AdminDisputeDeskPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="admin.disputes.arbitration" /> }],
  ['admin.disputes.evidence-hashes', { role: 'ADMIN', render: ({ user, onSessionExpired }) => <LazyV4AdminDisputeDeskPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="admin.disputes.evidence-hashes" /> }],
  ['admin.disputes.recovery-ledger', { role: 'ADMIN', render: ({ user, onSessionExpired }) => <LazyV4AdminDisputeDeskPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="admin.disputes.recovery-ledger" /> }],
  ['admin.team-leads.escalations', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminWorkforcePanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="escalations" /> }],
  ['admin.tenants.provisioning', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminPlatformPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="provisioning" /> }],
  ['admin.tenants.quotas', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminPlatformPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="quotas" /> }],
  ['admin.tenants.rollouts', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminPlatformPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="rollouts" /> }],
  ['agency.disputes.appeals', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAgencyReliabilityPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="appeals" /> }],
  ['agency.disputes.evidence', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencySettingsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="disputes.evidence" /> }],
  ['agency.disputes.history', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencySettingsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="disputes.history" /> }],
  ['agency.disputes.sla', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencySettingsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="disputes.sla" /> }],
  ['agency.disputes.splits', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencySettingsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="disputes.splits" /> }],
  ['agency.onboarding.service-cities', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyOnboardingOpsPanel allowedTabs={BATCH3_AGENCY_ONBOARDING_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="service-cities" /> }],
  ['agency.settings.notifications', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencySettingsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="notifications" /> }],
  ['agency.settings.profile', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencySettingsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="profile" /> }],
  ['agency.settings.team', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencySettingsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="team" /> }],
  ['agency.settings.templates', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencySettingsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="templates" /> }],
  ['buyer.agencies.preferences', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerRelationsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="preferences" /> }],
  ['buyer.agencies.restrictions', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerRelationsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="restrictions" /> }],
  ['buyer.settings.approvals', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerSettingsOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.settings.approvals" propertyId={user.propertyId ?? null} /> }],
  ['buyer.settings.notifications', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerSettingsOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.settings.notifications" propertyId={user.propertyId ?? null} /> }],
  ['buyer.settings.profile', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerSettingsOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.settings.profile" propertyId={user.propertyId ?? null} /> }],
  ['buyer.settings.team', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerSettingsOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.settings.team" propertyId={user.propertyId ?? null} /> }],
  ['buyer.venues.assets', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerVenueOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.venues.assets" propertyId={user.propertyId ?? null} /> }],
  ['buyer.venues.check-in-rules', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerVenueOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.venues.check-in-rules" propertyId={user.propertyId ?? null} /> }],
  ['buyer.venues.map', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerVenueOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.venues.map" propertyId={user.propertyId ?? null} /> }],
  ['buyer.venues.multi-property', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerVenueOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.venues.multi-property" propertyId={user.propertyId ?? null} /> }],
  ['buyer.venues.walkthrough', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerVenueOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.venues.walkthrough" propertyId={user.propertyId ?? null} /> }],
  ['buyer.venues.zones', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerVenueOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.venues.zones" propertyId={user.propertyId ?? null} /> }],
  ['worker.appeals.evidence', { role: 'WORKER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtWorkerRightsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="evidence" /> }],
  ['worker.appeals.resolved', { role: 'WORKER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtWorkerRightsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="resolved" /> }],
  ['worker.appeals.sla', { role: 'WORKER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtWorkerRightsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="sla" /> }],
]);

const BATCH2_BUYER_HOME_TABS = [
  'buyer.home.today-shifts', 'buyer.home.alerts', 'buyer.home.shift-feed', 'buyer.home.contacts', 'buyer.home.quick-rebook',
] as const;
const BATCH2_BUYER_APPROVAL_TABS = ['pending-reports', 'history', 'break-rules', 'early-release', 'headcount-edits'] as const;

// Exact Batch 2 proof cohort; keep separate from legacy GM25 compatibility routes.
const BATCH2_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['admin.command.broadcasts', { role: 'ADMIN', render: ({ user, onSessionExpired }) => <LazyV4AdminCommandPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="admin.command.broadcasts" /> }],
  ['admin.command.city-board', { role: 'ADMIN', render: ({ user, onSessionExpired }) => <LazyV4AdminCommandPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="admin.command.city-board" /> }],
  ['admin.command.handover', { role: 'ADMIN', render: ({ user, onSessionExpired }) => <LazyV4AdminCommandPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="admin.command.handover" /> }],
  ['admin.command.sla-timers', { role: 'ADMIN', render: ({ user, onSessionExpired }) => <LazyV4AdminCommandPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="admin.command.sla-timers" /> }],
  ['agency.home.check-in-live', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyHomeOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="check-in-live" /> }],
  ['agency.home.handover', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyHomeOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="handover" /> }],
  ['agency.home.notifications', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyHomeOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="notifications" /> }],
  ['agency.home.urgent-fill', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyHomeOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="urgent-fill" /> }],
  ['buyer.approvals.history', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerApprovalsPanel allowedTabs={BATCH2_BUYER_APPROVAL_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="history" /> }],
  ['buyer.approvals.pending-reports', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerApprovalsPanel allowedTabs={BATCH2_BUYER_APPROVAL_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="pending-reports" /> }],
  ['buyer.home.alerts', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerHomeOpsPanel allowedTabs={BATCH2_BUYER_HOME_TABS} user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.home.alerts" propertyId={user.propertyId ?? null} /> }],
  ['buyer.home.contacts', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerHomeOpsPanel allowedTabs={BATCH2_BUYER_HOME_TABS} user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.home.contacts" propertyId={user.propertyId ?? null} /> }],
  ['buyer.home.shift-feed', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerHomeOpsPanel allowedTabs={BATCH2_BUYER_HOME_TABS} user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.home.shift-feed" propertyId={user.propertyId ?? null} /> }],
  ['buyer.home.today-shifts', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerHomeOpsPanel allowedTabs={BATCH2_BUYER_HOME_TABS} user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.home.today-shifts" propertyId={user.propertyId ?? null} /> }],
]);

// Batch 3 exact PG16-proven destination cohort, disjoint from earlier mounts.
const BATCH3_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['admin.approvals.credit-limits', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminApprovalsPanel allowedTabs={BATCH3_ADMIN_APPROVAL_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="credit-limits" /> }],
  ['admin.approvals.rate-cards', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminApprovalsPanel allowedTabs={BATCH3_ADMIN_APPROVAL_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="rate-cards" /> }],
  ['admin.approvals.waivers', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminApprovalsPanel allowedTabs={BATCH3_ADMIN_APPROVAL_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="waivers" /> }],
  ['admin.compliance.certifications', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminCompliancePanel allowedTabs={BATCH3_ADMIN_COMPLIANCE_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="certifications" /> }],
  ['admin.compliance.grievance-log', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminCompliancePanel allowedTabs={BATCH3_ADMIN_COMPLIANCE_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="grievance-log" /> }],
  ['admin.team-leads.briefings', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAdminWorkforcePanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="briefings" /> }],
  ['agency.crew.attendance-log', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyCrewOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="attendance-log" /> }],
  ['agency.crew.availability', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyCrewOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="availability" /> }],
  ['agency.crew.directory', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyCrewOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="directory" /> }],
  ['agency.crew.skills', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyCrewOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="skills" /> }],
  ['agency.crew.training', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyCrewOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="training" /> }],
  ['agency.dispatch.board', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyDispatchOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="board" /> }],
  ['agency.dispatch.reports', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyDispatchOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="reports" /> }],
  ['agency.dispatch.transport', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyDispatchOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="transport" /> }],
  ['agency.jobs.history', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyJobsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="history" /> }],
  ['agency.jobs.open-bids', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyJobsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="open-bids" /> }],
  ['agency.leads.checklists', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyCaptainOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="checklists" /> }],
  ['agency.leads.communications', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyCaptainOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="communications" /> }],
  ['agency.onboarding.agreements', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyOnboardingOpsPanel allowedTabs={BATCH3_AGENCY_ONBOARDING_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="agreements" /> }],
  ['agency.onboarding.kyb', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAgencyCompliancePanel allowedTabs={BATCH3_AGENCY_COMPLIANCE_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="kyb" /> }],
  ['agency.settings.privacy', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencySettingsOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="privacy" /> }],
  ['agency.vault.audits', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4AgencyOnboardingOpsPanel allowedTabs={BATCH3_AGENCY_ONBOARDING_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="audits" /> }],
  ['agency.vault.gst', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtAgencyCompliancePanel allowedTabs={BATCH3_AGENCY_COMPLIANCE_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="gst" /> }],
  ['buyer.agencies.agreements', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerRelationsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="agreements" /> }],
  ['buyer.approvals.break-rules', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerApprovalsPanel allowedTabs={BATCH2_BUYER_APPROVAL_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="break-rules" /> }],
  ['buyer.approvals.early-release', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerApprovalsPanel allowedTabs={BATCH2_BUYER_APPROVAL_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="early-release" /> }],
  ['buyer.approvals.headcount-edits', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerApprovalsPanel allowedTabs={BATCH2_BUYER_APPROVAL_TABS} authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="headcount-edits" /> }],
  ['buyer.bookings.drafts', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerBookingOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.bookings.drafts" propertyId={user.propertyId ?? null} /> }],
  ['buyer.bookings.quotes', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerBookingOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.bookings.quotes" propertyId={user.propertyId ?? null} /> }],
  ['buyer.bookings.templates', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerBookingOpsPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.bookings.templates" propertyId={user.propertyId ?? null} /> }],
  ['buyer.gate.checkouts', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerGatePanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="checkouts" /> }],
  ['buyer.gate.supervisor-pad', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerGatePanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="supervisor-pad" /> }],
  ['buyer.gate.uniform-check', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerGatePanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="uniform-check" /> }],
  ['buyer.home.quick-rebook', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerHomeOpsPanel allowedTabs={BATCH2_BUYER_HOME_TABS} user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.home.quick-rebook" propertyId={user.propertyId ?? null} /> }],
  ['buyer.leads.briefing-notes', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyV4ExtBuyerRelationsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="briefing-notes" /> }],
]);

// Batch 4 exact PG16-proven destination cohort (finance and governance), disjoint from Batch 1-3 mounts.
// Governance tabs follow the F1 fix: change-log -> GovernanceEvidencePanel `audit`, board-evidence -> `evidence`.
const BATCH4_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['admin.finance.tds-register', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyAdminFinanceControlsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="tds-register" /> }],
  ['admin.finance.month-close', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyAdminFinanceControlsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="month-close" /> }],
  ['admin.governance.change-log', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyGovernanceEvidencePanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="audit" /> }],
  ['admin.governance.board-evidence', { role: 'ADMIN', render: ({ user, token, onCurrentSessionRevoked }) => <LazyGovernanceEvidencePanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="evidence" /> }],
  ['agency.settlements.tds', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyAgencySettlementControlsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="tds" /> }],
  ['agency.settlements.exports', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyAgencySettlementControlsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} initialTab="exports" /> }],
]);

// Batch 5 exact chunk-C reports/analytics cohort (11 PG16-proven). Canonical binding: src/navigation/v4WiredChunkC.ts.
// Each destination mounts its panel with initialSection = destinationId so the panel requests the matching reportKey.
const BATCH5_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['admin.reports.fill-rate', { role: 'ADMIN', render: ({ user, token }) => <LazyV4AdminReportsPanel authToken={token} authUser={user} initialSection="admin.reports.fill-rate" /> }],
  ['admin.reports.attendance-sla', { role: 'ADMIN', render: ({ user, token }) => <LazyV4AdminReportsPanel authToken={token} authUser={user} initialSection="admin.reports.attendance-sla" /> }],
  ['admin.reports.dispute-ratios', { role: 'ADMIN', render: ({ user, token }) => <LazyV4AdminReportsPanel authToken={token} authUser={user} initialSection="admin.reports.dispute-ratios" /> }],
  ['admin.reports.scheduled-exports', { role: 'ADMIN', render: ({ user, token }) => <LazyV4AdminReportsPanel authToken={token} authUser={user} initialSection="admin.reports.scheduled-exports" /> }],
  ['admin.reports.board-pack', { role: 'ADMIN', render: ({ user, token }) => <LazyV4AdminReportsPanel authToken={token} authUser={user} initialSection="admin.reports.board-pack" /> }],
  ['buyer.analytics.spend', { role: 'BUYER', render: ({ user, token }) => <LazyV4BuyerReportsPanel authToken={token} authUser={user} initialSection="buyer.analytics.spend" /> }],
  ['buyer.analytics.role-mix', { role: 'BUYER', render: ({ user, token }) => <LazyV4BuyerReportsPanel authToken={token} authUser={user} initialSection="buyer.analytics.role-mix" /> }],
  ['buyer.analytics.overtime', { role: 'BUYER', render: ({ user, token }) => <LazyV4BuyerReportsPanel authToken={token} authUser={user} initialSection="buyer.analytics.overtime" /> }],
  ['buyer.analytics.fill-speed', { role: 'BUYER', render: ({ user, token }) => <LazyV4BuyerReportsPanel authToken={token} authUser={user} initialSection="buyer.analytics.fill-speed" /> }],
  ['buyer.analytics.exports', { role: 'BUYER', render: ({ user, token }) => <LazyV4BuyerReportsPanel authToken={token} authUser={user} initialSection="buyer.analytics.exports" /> }],
  ['buyer.agencies.scorecards', { role: 'BUYER', render: ({ user, token }) => <LazyV4BuyerReportsPanel authToken={token} authUser={user} initialSection="buyer.agencies.scorecards" /> }],
]);

// Batch 6 exact INTEGRATION_PENDING cohort promoted on live PG16 (6): buyer.compliance x2 and worker.scan x4.
// Buyer destinations mount V4BuyerComplianceDeskPanel with activeDestinationId; worker destinations mount
// V4WorkerScanOpsPanel with initialSection = the destination's section slug (no onCurrentSessionRevoked prop).
const BATCH6_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['buyer.compliance.records', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerComplianceDeskPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.compliance.records" /> }],
  ['buyer.compliance.muster-archive', { role: 'BUYER', render: ({ user, onSessionExpired }) => <LazyV4BuyerComplianceDeskPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="buyer.compliance.muster-archive" /> }],
  ['worker.scan.offline-queue', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerScanOpsPanel authToken={token} authUser={user} initialSection="offline-queue" /> }],
  ['worker.scan.receipts', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerScanOpsPanel authToken={token} authUser={user} initialSection="receipts" /> }],
  ['worker.scan.fallback', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerScanOpsPanel authToken={token} authUser={user} initialSection="fallback" /> }],
  ['worker.scan.history', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerScanOpsPanel authToken={token} authUser={user} initialSection="history" /> }],
]);

// Batch 7 exact NOT_AVAILABLE cohort promoted on live PG16 (5): buyer.disputes.patterns, agency.reliability.metrics,
// agency.reliability.variance (reports-exports panels, PG16 proof batch7-reports-proof.json) and worker.shift.summary,
// worker.schedule.reminders (shift/availability writers, PG16 proof batch7-worker-proof.json).
const BATCH7_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['buyer.disputes.patterns', { role: 'BUYER', render: ({ user, token }) => <LazyV4BuyerReportsPanel authToken={token} authUser={user} initialSection="buyer.disputes.patterns" /> }],
  ['agency.reliability.metrics', { role: 'AGENCY', render: ({ user, token }) => <LazyV4AgencyReportsPanel authToken={token} authUser={user} initialSection="agency.reliability.metrics" /> }],
  ['agency.reliability.variance', { role: 'AGENCY', render: ({ user, token }) => <LazyV4AgencyReportsPanel authToken={token} authUser={user} initialSection="agency.reliability.variance" /> }],
  ['worker.shift.summary', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerShiftOpsPanel authToken={token} authUser={user} initialSection="summary" /> }],
  ['worker.schedule.reminders', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerScheduleOpsPanel authToken={token} authUser={user} initialSection="reminders" /> }],
]);

// Batch 8 gate-free NEEDS_DECISION rows promoted on live PG16.16 (proof: batch8-worker-proof.json): shift-ops writer
// (captain, checklist, break-timer), availability writer (availability, cancellation), ADMIN-granted qualification (badges),
// preferences writer (language, profile, notifications).
const BATCH8_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['worker.shift.captain', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerShiftOpsPanel authToken={token} authUser={user} initialSection="captain" /> }],
  ['worker.shift.checklist', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerShiftOpsPanel authToken={token} authUser={user} initialSection="checklist" /> }],
  ['worker.shift.break-timer', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerShiftOpsPanel authToken={token} authUser={user} initialSection="break-timer" /> }],
  ['worker.schedule.availability', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerScheduleOpsPanel authToken={token} authUser={user} initialSection="availability" /> }],
  ['worker.schedule.cancellation', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerScheduleOpsPanel authToken={token} authUser={user} initialSection="cancellation" /> }],
  ['worker.trust.badges', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerTrustOpsPanel authToken={token} authUser={user} initialSection="badges" /> }],
  ['worker.account.language', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerAccountOpsPanel authToken={token} authUser={user} initialSection="language" /> }],
  ['worker.account.profile', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerAccountOpsPanel authToken={token} authUser={user} initialSection="profile" /> }],
  ['worker.account.notifications', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerAccountOpsPanel authToken={token} authUser={user} initialSection="notifications" /> }],
]);
// Batch 9 gate-free NEEDS_DECISION rows promoted on live PG16.16 (proof: batch9-sessions-proof.json): zero-PII
// session projection (no display_name) rendered by the ActiveSessionsPanel for the caller's own sessions.
const BATCH9_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['buyer.settings.sessions', { role: 'BUYER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyActiveSessionsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} /> }],
  ['agency.settings.sessions', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) => <LazyActiveSessionsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} /> }],
  ['worker.account.devices', { role: 'WORKER', render: ({ user, token, onCurrentSessionRevoked }) => <LazyActiveSessionsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} /> }],
]);
// Batch 11 (B11): three gate-free rows bound to real APIs. History = ADMIN read-only ledger; inbox = unified queue with
// intent-bound step-up; offers = H.2 standby-callouts adapter (own worker, ₹0 fee). Lazy-loaded.
const LazyV4AdminApprovalsHistoryPanel = lazy(() => import('../components/V4AdminApprovalsHistoryPanel'));
const LazyV4AdminUnifiedApprovalsInboxPanel = lazy(() => import('../components/V4AdminUnifiedApprovalsInboxPanel'));
const LazyV4WorkerStandbyOffersPanel = lazy(() => import('../components/V4WorkerStandbyOffersPanel'));

// Batch 14 (CPO Ruling #015 E1–E6): six destinations promoted from the pending/fallback route onto
// their own dedicated panels. Every one targets a route that was already mounted and DB-backed;
// each panel keeps its own dynamic import so no cohort code lands in the entry chunk.
const LazyBulkBuyerInvoicePaymentStatusPanel = lazy(() =>
  import('../components/v4bulk/BulkBuyerInvoicePaymentStatusPanel').then((m) => ({ default: m.BulkBuyerInvoicePaymentStatusPanel }))
);
const LazyBulkAgencySettlementsSummaryPanel = lazy(() =>
  import('../components/v4bulk/BulkAgencySettlementsSummaryPanel').then((m) => ({ default: m.BulkAgencySettlementsSummaryPanel }))
);
const LazyBulkWorkerEarningsOvertimePanel = lazy(() =>
  import('../components/v4bulk/BulkWorkerEarningsOvertimePanel').then((m) => ({ default: m.BulkWorkerEarningsOvertimePanel }))
);
const LazyBulkWorkerEarningsHistoryPanel = lazy(() =>
  import('../components/v4bulk/BulkWorkerEarningsHistoryPanel').then((m) => ({ default: m.BulkWorkerEarningsHistoryPanel }))
);
const LazyBulkAgencySettlementsHoldsPanel = lazy(() =>
  import('../components/v4bulk/BulkAgencySettlementsHoldsPanel').then((m) => ({ default: m.BulkAgencySettlementsHoldsPanel }))
);
const LazyBulkBuyerDisputesSlaStatusPanel = lazy(() =>
  import('../components/v4bulk/BulkBuyerDisputesSlaStatusPanel').then((m) => ({ default: m.BulkBuyerDisputesSlaStatusPanel }))
);

// Batch 10 gate-free NEEDS_DECISION row promoted on live PG16.16 (proof: batch10-past-proof.json): worker past-shifts
// reader (own worker only, workerFeePaise 0), rendered by the V4WorkerScheduleOpsPanel 'past' section.
const BATCH10_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['worker.schedule.past', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerScheduleOpsPanel authToken={token} authUser={user} initialSection="past" /> }],
]);

const BATCH11_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['admin.approvals.inbox', { role: 'ADMIN', render: ({ user, token }) => <LazyV4AdminUnifiedApprovalsInboxPanel authToken={token} authUser={user} /> }],
  ['admin.approvals.history', { role: 'ADMIN', render: ({ user, token }) => <LazyV4AdminApprovalsHistoryPanel authToken={token} authUser={user} /> }],
  ['worker.schedule.offers', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerStandbyOffersPanel authToken={token} authUser={user} /> }],
]);

// Batch 14: E1–E6. Role here mirrors the RBAC the mounted route itself enforces, so the rail can
// never offer a tab that the endpoint would answer with 403.
const BATCH14_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['buyer.invoices.payment-status', { role: 'BUYER', render: ({ user, token }) => <LazyBulkBuyerInvoicePaymentStatusPanel authToken={token} authUser={user} /> }],
  ['agency.settlements.summary', { role: 'AGENCY', render: ({ user, token }) => <LazyBulkAgencySettlementsSummaryPanel authToken={token} authUser={user} /> }],
  ['worker.earnings.overtime', { role: 'WORKER', render: ({ user, token }) => <LazyBulkWorkerEarningsOvertimePanel authToken={token} authUser={user} /> }],
  ['worker.earnings.history', { role: 'WORKER', render: ({ user, token }) => <LazyBulkWorkerEarningsHistoryPanel authToken={token} authUser={user} /> }],
  ['agency.settlements.holds', { role: 'AGENCY', render: ({ user, token }) => <LazyBulkAgencySettlementsHoldsPanel authToken={token} authUser={user} /> }],
  ['buyer.disputes.sla-status', { role: 'BUYER', render: ({ user, token }) => <LazyBulkBuyerDisputesSlaStatusPanel authToken={token} authUser={user} /> }],
]);

// Batch 12: Wave C contract-driven destinations. Each one is backed by an existing Wave C binding
// (/api/v1/wave-c-bindings/...) with RLS-enforced writes and is proven on PG16.16 app_runtime.
// Batch 13: worker fairness rights & conduct. Owned by the 038_ slice (OWNED_BY_038 winner), backed by the
// FORCE RLS ext038_ops_records table through /api/v1/ext-038/records. Same panel as worker.appeals.*, own tab.
const BATCH13_WORKER_RIGHTS_ROLE = new Map<string, UserRole>([
  ['worker.trust.conduct', 'WORKER'],
  ['worker.appeals.rights', 'WORKER'],
]);
const BATCH13_WORKER_RIGHTS_TAB = new Map<string, V4ExtWorkerRightsTab>([
  ['worker.trust.conduct', 'conduct'],
  ['worker.appeals.rights', 'rights'],
]);

const BATCH12_WAVE_C_ROLE = new Map<string, UserRole>([
  ['admin.tenants.maintenance', 'ADMIN'],
  ['buyer.settings.integrations', 'BUYER'],
  ['agency.crew.csv-import', 'AGENCY'],
]);

function renderLazyPanel(node: React.ReactNode, label: string) {
  return <Suspense fallback={<LoadingSkeleton rows={3} label={label} />}>{node}</Suspense>;
}

const lazyHubComponentCache = new Map<
  string,
  React.LazyExoticComponent<React.ComponentType<Record<string, unknown>>>
>();

function getLazyHubComponent(destinationId: string) {
  let cached = lazyHubComponentCache.get(destinationId);
  if (cached) return cached;
  const binding = resolveHubUnifiedBinding(destinationId);
  if (!binding) return null;
  cached = lazy(binding.loadComponent);
  lazyHubComponentCache.set(destinationId, cached);
  return cached;
}

class LazyDestinationErrorBoundary extends React.Component<
  {
    resetKey: string;
    onBack: () => void;
    backLabel?: string;
    fallbackMessage?: string;
    hideErrorDetail?: boolean;
    children: React.ReactNode;
  },
  { hasError: boolean; errorMessage: string; resetting: boolean }
> {
  constructor(props: { resetKey: string; onBack: () => void; backLabel?: string; fallbackMessage?: string; hideErrorDetail?: boolean; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '', resetting: false };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      errorMessage: error?.message || '',
    };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '', resetting: true });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" data-testid="lazy-destination-error">
          <p>{(!this.props.hideErrorDetail && this.state.errorMessage) || this.props.fallbackMessage || 'Failed to load view.'}</p>
          <button
            type="button"
            className="ao-focus min-h-11 min-w-11 px-3 py-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)] hover:bg-[var(--ao-tonal-soft)]"
            onClick={() => {
              this.setState({ hasError: false, errorMessage: '' });
              this.props.onBack();
            }}
          >
            {this.props.backLabel || 'Back to overview'}
          </button>
        </div>
      );
    }
    // Resetting after a back/error navigation remounts the lazy panel — show an honest loading state.
    if (this.state.resetting) {
      this.setState({ resetting: false });
      return <div role="status" aria-live="polite">{'Loading…'}</div>;
    }
    return this.props.children;
  }
}

interface PilotHint {
  email: string;
  role: UserRole;
  label: string;
  tenantLabel: string;
}

// Synthetic email/role autofill hints only — NO passwords are ever stored or displayed in the browser.
const PILOT_HINTS: readonly PilotHint[] = [
  { email: 'buyer@grandpalace.demo', role: 'BUYER', label: 'Ananya Rao (Grand Palace)', tenantLabel: 'Tenant A' },
  { email: 'agency@deccancrew.demo', role: 'AGENCY', label: 'Vikram Nair (Deccan Crew)', tenantLabel: 'Tenant A' },
  { email: 'worker@deccancrew.demo', role: 'WORKER', label: 'Ravi Kumar (Banquet Captain)', tenantLabel: 'Tenant A' },
  { email: 'worker2@deccancrew.demo', role: 'WORKER', label: 'Suresh Reddy (Steward)', tenantLabel: 'Tenant A' },
  { email: 'admin@atithiops.demo', role: 'ADMIN', label: 'Ops Admin (Tenant A)', tenantLabel: 'Tenant A' },
  { email: 'buyer@royalcourt.demo', role: 'BUYER', label: 'Meera Desai (Royal Court)', tenantLabel: 'Tenant B' },
  { email: 'admin@royalcourt.demo', role: 'ADMIN', label: 'Ops Admin (Tenant B)', tenantLabel: 'Tenant B' },
];

const STATUS_BADGE: Record<BookingStatus, string> = {
  OPEN: 'bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)] border-[var(--ao-petrol-border)]',
  ALLOCATED: 'bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)] border-[var(--ao-petrol-border)]',
  IN_PROGRESS: 'bg-[var(--ao-warn-bg)] text-[var(--ao-warn-fg)] border-[var(--ao-warn-border)]',
  RECONCILING: 'bg-[var(--ao-warn-bg)] text-[var(--ao-warn-fg)] border-[var(--ao-warn-border)]',
  CLOSED: 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] border-[var(--ao-success-border)]',
  CANCELLED: 'bg-[var(--ao-tonal)] text-[var(--ao-muted)] border-[var(--ao-border-strong)]',
};

const NEXT_BOOKING_STATUSES: Record<BookingStatus, BookingStatus[]> = {
  OPEN: ['ALLOCATED', 'CANCELLED'],
  ALLOCATED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['RECONCILING', 'CANCELLED'],
  RECONCILING: ['CLOSED', 'CANCELLED'],
  CLOSED: [],
  CANCELLED: [],
};

interface ApiErrorState {
  status: number;
  code: string;
  message: string;
  retryAfterSec?: number;
}

function makeUuidLikeKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function toLocalDateTimeInput(offsetHours: number): string {
  const dt = new Date(Date.now() + offsetHours * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

interface BookingDraftSnapshot {
  title: string;
  roleCode: string;
  headcount: number;
  startsAt: string;
  endsAt: string;
  idempotencyKey: string;
}

interface PartialSuccessState {
  succeededCount: number;
  failedCount: number;
  summary: string;
  retryBookingId?: string;
}

interface MintedQrEntry {
  token: string;
  jti: string;
  purpose: QrPurpose;
  expiresAtMs: number;
  status: QrTokenLifecycleStatus;
}

const DEFAULT_BOOKING_TITLE = 'Poolside Cocktail Dinner';

export interface ProductShellViewProps {
  authToken?: string | null;
  onAuthTokenChange?: (next: string | null) => void;
  authUser?: SessionUser | null;
  onAuthUserChange?: (next: SessionUser | null) => void;
  onSelectedBookingIdChange?: (bookingId: string | null) => void;
  initialPersistenceMode?: string;
  onPersistenceModeChange?: (next: string) => void;
  initialAudience?: string;
  onAudienceChange?: (next: string) => void;
  standalone?: boolean;
  onNavigate?: (path: string) => void;
  initialRoleHint?: UserRole;
}

const ROLE_ROUTE: Record<UserRole, string> = {
  ADMIN: '/admin',
  BUYER: '/buyer',
  AGENCY: '/agency',
  WORKER: '/worker',
};

const ROLE_DEFAULT_EMAIL: Record<UserRole, string> = {
  ADMIN: 'admin@atithiops.demo',
  BUYER: 'buyer@grandpalace.demo',
  AGENCY: 'agency@deccancrew.demo',
  WORKER: 'worker@deccancrew.demo',
};

const ROLE_WORKSPACE_EYEBROW: Record<UserRole, string> = {
  ADMIN: 'AtithiOps HQ · Operator Console',
  BUYER: 'Hotel & Venue Workspace',
  AGENCY: 'Staffing Agency Workspace',
  WORKER: 'Worker Shift Workspace · ₹0 Fee',
};

const DEFAULT_NAV_BY_ROLE: Record<UserRole, string> = {
  ADMIN: 'command-centre',
  BUYER: 'hotel-command',
  AGENCY: 'agency-command',
  WORKER: 'my-shift',
};

export function ProductShellView({
  authToken,
  onAuthTokenChange,
  authUser,
  onAuthUserChange,
  onSelectedBookingIdChange,
  initialPersistenceMode,
  onPersistenceModeChange,
  initialAudience,
  onAudienceChange,
  standalone = false,
  onNavigate,
  initialRoleHint,
}: ProductShellViewProps = {}) {
  const { locale, setLang, t } = useI18n();
  const pilotCity = useMemo(() => getPilotCity(), []);
  const isAdminDeepLink = useMemo(
    () =>
      initialRoleHint === 'ADMIN' ||
      (typeof window !== 'undefined' && /^\/(admin|hq)\/?$/i.test(window.location.pathname)),
    [initialRoleHint]
  );
  const resolvedInitialRole: UserRole =
    initialRoleHint ??
    (typeof window !== 'undefined' && /^\/(admin|hq)\/?$/i.test(window.location.pathname)
      ? 'ADMIN'
      : 'BUYER');
  const loginEmailInputRef = useRef<HTMLInputElement | null>(null);
  const tenantInputRef = useRef<HTMLInputElement | null>(null);

  // HttpOnly cookie session marker, CSRF token, and user identity stay strictly in React memory (zero raw Bearer tokens, zero browser storage APIs).
  const [token, setTokenState] = useState<string | null>(authToken ?? null);
  const setToken = useCallback(
    (next: string | null) => {
      setTokenState(next);
      onAuthTokenChange?.(next);
    },
    [onAuthTokenChange]
  );
  const csrfTokenRef = useRef<string | null>(getClientCsrfToken());
  const setCsrfToken = useCallback((next: string | null) => {
    setClientCsrfToken(next);
    csrfTokenRef.current = getClientCsrfToken();
  }, []);
  const [user, setUserState] = useState<SessionUser | null>(authToken ? (authUser ?? null) : null);
  const setUser = useCallback(
    (next: SessionUser | null) => {
      setUserState(next);
      onAuthUserChange?.(next);
    },
    [onAuthUserChange]
  );
  const [persistenceMode, setPersistenceModeState] = useState<string>(initialPersistenceMode ?? 'memory');
  const setPersistenceMode = useCallback(
    (next: string) => {
      setPersistenceModeState(next);
      onPersistenceModeChange?.(next);
    },
    [onPersistenceModeChange]
  );
  const [audience, setAudienceState] = useState<string>(initialAudience ?? 'product-v1');
  const setAudience = useCallback(
    (next: string) => {
      setAudienceState(next);
      onAudienceChange?.(next);
    },
    [onAudienceChange]
  );

  // P1-09B / P1-09C: Monotonic session generation + detail request + selectionNavGen race guards
  const sessionGuardRef = useRef(createSessionGenGuard());
  const detailTrackerRef = useRef(createDetailRequestTracker());
  const selectionNavRef = useRef(createSelectionNavTracker());
  const userRef = useRef<SessionUser | null>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Login form state (per-user email + optional tenant + password; zero stored passwords)
  const [email, setEmail] = useState(() => ROLE_DEFAULT_EMAIL[resolvedInitialRole]);
  const [tenantId, setTenantId] = useState('');
  const [role, setRole] = useState<UserRole>(() => resolvedInitialRole);
  const [activeNavId, setActiveNavId] = useState<string>(() =>
    standalone && authUser ? DEFAULT_NAV_BY_ROLE[authUser.role] : 'bookings'
  );
  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false);
  const moreDrawerId = useId();
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const moreCloseRef = useRef<HTMLButtonElement>(null);

  // Do not carry open navigation across identity changes or into the desktop rail.
  useEffect(() => setMoreDrawerOpen(false), [standalone, user?.role, user?.sub, user?.tenantId]);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => {
      if (desktop.matches) setMoreDrawerOpen(false);
    };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);
  const [selectedPendingDest, setSelectedPendingDest] = useState<NavDestination | null>(null);
  const [waveCDeepLinkId, setWaveCDeepLinkId] = useState<string | null>(null);
  useEffect(() => {
    if (!standalone || !user) return;
    const query = new URLSearchParams(window.location.search);
    const deepLink = query.get('wave-c');
    if (!deepLink) return;
    query.delete('wave-c');
    window.history.replaceState(null, '', window.location.pathname + (query.size ? '?' + query.toString() : '') + window.location.hash);
    const pendingDest = getPendingDestinations(user.role).find(d => d.id === deepLink && (d.deliveryStatus === 'NOT_AVAILABLE' || d.deliveryStatus === 'STATIC_LOCAL'));
    if (pendingDest) {
      setWaveCDeepLinkId(pendingDest.id);
      setSelectedPendingDest(pendingDest);
      return;
    }
    let cancelled = false;
    import('../navigation/waveC/registry').then(({ getWaveCContract }) => {
      if (cancelled) return;
      const contract = getWaveCContract(deepLink);
      if (!contract || contract.surface !== user.role) return;
      const wiredDest = getVisibleRailModules(user.role).flatMap((m) => m.destinations).find((d) => d.id === deepLink);
      if (wiredDest) {
        setWaveCDeepLinkId(wiredDest.id);
        setSelectedPendingDest(wiredDest);
      }
    }).catch(() => {
      if (!cancelled) setApiError({ status: 0, code: 'WAVE_C_VIEW_LOAD_FAILED', message: t('shell.error.failedToLoad') });
    });
    return () => { cancelled = true; };
  }, [standalone, user]);
  const [comingSoonDrawerOpen, setComingSoonDrawerOpen] = useState(false);
  const [reportsSubTab, setReportsSubTab] = useState<'finance' | 'tally'>('finance');
  const [showSignOffPad, setShowSignOffPad] = useState(false);
  const [lastSignOff, setLastSignOff] = useState<SupervisorSignOffCapture | null>(null);
  useEffect(() => {
    if (!user && initialRoleHint) {
      setRole(initialRoleHint);
      setEmail(ROLE_DEFAULT_EMAIL[initialRoleHint]);
    }
  }, [initialRoleHint, user]);
  useEffect(() => {
    if (standalone && user) {
      setActiveNavId((prev) => (prev === 'bookings' ? DEFAULT_NAV_BY_ROLE[user.role] : prev));
    }
  }, [standalone, user?.sub, user?.role]);
  const [password, setPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  // Network & feedback state
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [apiError, setApiError] = useState<ApiErrorState | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [partialSuccess, setPartialSuccess] = useState<PartialSuccessState | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(0);

  // V4-03 Productivity Core state (strictly cleared on logout/clearSession)
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [sessionsDrawerOpen, setSessionsDrawerOpen] = useState(false);
  const [notifItems, setNotifItems] = useState<NotificationItem[]>([]);
  const [notifUnread, setNotifUnread] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [notifBusyId, setNotifBusyId] = useState<string | null>(null);

  const [sessionSecondsRemaining, setSessionSecondsRemaining] = useState<number | null>(null);
  const [reauthBusy, setReauthBusy] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);

  // Sandbox Phone OTP login toggle state
  const [otpDest, setOtpDest] = useState('');
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpMaskedDest, setOtpMaskedDest] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpCooldownSec, setOtpCooldownSec] = useState(0);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpMsg, setOtpMsg] = useState<string | null>(null);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpVerified, setOtpVerified] = useState(false);

  // Bookings list, pagination & filters
  const [bookings, setBookings] = useState<BookingItem[]>([]);
  const [bookingsTotal, setBookingsTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [availableWorkers, setAvailableWorkers] = useState<WorkerOption[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Selected booking detail (with ref for P1-09C race-free mutation refreshes)
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedIdRef.current = selectedId;
    onSelectedBookingIdChange?.(selectedId);
  }, [selectedId, onSelectedBookingIdChange]);
  const [detail, setDetail] = useState<BookingDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Create booking draft + stable idempotency key reused on retry (P1-08)
  const [newTitle, setNewTitle] = useState(DEFAULT_BOOKING_TITLE);
  const [newRoleCode, setNewRoleCode] = useState('BANQUET_SERVER');
  const [newHeadcount, setNewHeadcount] = useState(6);
  const [newStartsAt, setNewStartsAt] = useState(() => toLocalDateTimeInput(3));
  const [newEndsAt, setNewEndsAt] = useState(() => toLocalDateTimeInput(9));
  const [bookingIdemKey, setBookingIdemKey] = useState<string>(() => makeUuidLikeKey('ui-bk'));
  const [bookingFormError, setBookingFormError] = useState<string | null>(null);
  const [preservedDraft, setPreservedDraft] = useState<PreservedDraftEnvelope<BookingDraftSnapshot> | null>(null);
  const preservedDraftRef = useRef<PreservedDraftEnvelope<BookingDraftSnapshot> | null>(null);
  useEffect(() => {
    preservedDraftRef.current = preservedDraft;
  }, [preservedDraft]);

  // Roster form
  const [selectedWorkerId, setSelectedWorkerId] = useState('');
  const [seatNoInput, setSeatNoInput] = useState(1);

  // Purpose-bound QR token state & lazy camera scanner toggle (held in memory only)
  const [mintedQrByAssignment, setMintedQrByAssignment] = useState<Record<string, MintedQrEntry>>({});
  const [activeScannerAssignmentId, setActiveScannerAssignmentId] = useState<string | null>(null);
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now());

  // P1-OFFLINE-02: Owner-scoped offline action queue recovery panel state
  const [pendingOfflineActions, setPendingOfflineActions] = useState<OfflineActionRecord[]>([]);
  const [expiredOfflineActions, setExpiredOfflineActions] = useState<OfflineActionRecord[]>([]);
  const [retryingOfflineKey, setRetryingOfflineKey] = useState<string | null>(null);

  // Report & Dispute drafts (cleared on logout per P1-10)
  const [reportNotes, setReportNotes] = useState('Shift completed smoothly; gate attendance verified.');
  const [disputeEvidence, setDisputeEvidence] = useState('Gate register shows 25 minutes post-event breakdown.');
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});

  // Latest draft ref so 401 expiry can preserve unsaved booking draft safely in tab memory
  const latestDraftRef = useRef<BookingDraftSnapshot>({
    title: newTitle,
    roleCode: newRoleCode,
    headcount: newHeadcount,
    startsAt: newStartsAt,
    endsAt: newEndsAt,
    idempotencyKey: bookingIdemKey,
  });
  useEffect(() => {
    latestDraftRef.current = {
      title: newTitle,
      roleCode: newRoleCode,
      headcount: newHeadcount,
      startsAt: newStartsAt,
      endsAt: newEndsAt,
      idempotencyKey: bookingIdemKey,
    };
  }, [newTitle, newRoleCode, newHeadcount, newStartsAt, newEndsAt, bookingIdemKey]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const guard = sessionGuardRef.current;
    const detailTracker = detailTrackerRef.current;
    const selectionNav = selectionNavRef.current;
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      detailTracker.cancel();
      selectionNav.navigateTo(null);
      guard.invalidate();
    };
  }, []);

  // P2-QR-03: Refresh expiry status clock while any active QR token is displayed
  useEffect(() => {
    const hasActiveQr = Object.values(mintedQrByAssignment).some((q) => q.status === 'ACTIVE');
    if (!hasActiveQr) return;
    const timer = window.setInterval(() => {
      setClockNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mintedQrByAssignment]);

  const refreshOfflineQueue = useCallback(async (owner?: { userId: string; tenantId: string } | null) => {
    const target = owner ?? (userRef.current ? { userId: userRef.current.sub, tenantId: userRef.current.tenantId } : null);
    if (!target || typeof indexedDB === 'undefined') {
      setPendingOfflineActions([]);
      setExpiredOfflineActions([]);
      return;
    }
    try {
      const [pending, expired] = await Promise.all([
        defaultOfflineActionQueue.listPendingForOwner(target),
        defaultOfflineActionQueue.listExpiredForOwner(target),
      ]);
      if (
        userRef.current &&
        userRef.current.sub === target.userId &&
        userRef.current.tenantId === target.tenantId
      ) {
        setPendingOfflineActions(pending);
        setExpiredOfflineActions(expired);
      }
    } catch (err: unknown) {
      console.warn(
        '[ProductShellView] Offline action queue unavailable; clearing in-memory queue view:',
        err instanceof Error ? err.message : String(err)
      );
      if (
        userRef.current &&
        userRef.current.sub === target.userId &&
        userRef.current.tenantId === target.tenantId
      ) {
        setPendingOfflineActions([]);
        setExpiredOfflineActions([]);
      }
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setPendingOfflineActions([]);
      setExpiredOfflineActions([]);
      return;
    }
    void refreshOfflineQueue({ userId: user.sub, tenantId: user.tenantId });
  }, [user, refreshOfflineQueue]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    if (otpCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setOtpCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpCooldownSec]);

  useEffect(() => {
    if (!standalone || !user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [standalone, user]);

  const loadNotifications = useCallback(async (activeTok: string, silent = false) => {
    const opGen = sessionGuardRef.current.current();
    if (!silent) {
      setNotifLoading(true);
      setNotifError(null);
    }
    const res = await fetchNotifications(activeTok, { limit: 25 });
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    if (!silent) setNotifLoading(false);
    if (res.ok) {
      setNotifItems(res.data.items);
      setNotifUnread(res.data.unreadCount);
      setNotifError(null);
    } else if (!silent) {
      setNotifError(res.mode === 'OFFLINE' ? 'Notifications unavailable offline.' : res.error);
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast(null);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!standalone || !token || !user) return;
    void loadNotifications(token, true);
  }, [standalone, token, user, loadNotifications]);

  useEffect(() => {
    if (!standalone || !token || !user) {
      setSessionSecondsRemaining(null);
      setReauthError(null);
      return;
    }
    let cancelled = false;
    const opGen = sessionGuardRef.current.current();
    const poll = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const res = await fetchSessionStatus(token);
      if (cancelled || !sessionGuardRef.current.isCurrent(opGen)) return;
      if (res.ok && res.data.hasActiveMeta) {
        setSessionSecondsRemaining(res.data.secondsRemaining);
      }
    };
    void poll();
    const interval = window.setInterval(() => {
      void poll();
    }, 60000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [standalone, token, user]);

  useEffect(() => {
    if (!standalone || !user || sessionSecondsRemaining === null || sessionSecondsRemaining <= 0) return;
    const timer = window.setInterval(() => {
      setSessionSecondsRemaining((prev) => (prev === null ? null : Math.max(0, prev - 1)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [standalone, user, sessionSecondsRemaining !== null]);

  const handleMarkNotifRead = async (item: NotificationItem) => {
    if (!token || item.read) return;
    const opGen = sessionGuardRef.current.current();
    setNotifBusyId(`${item.itemKind}:${item.itemId}`);
    const res = await markNotificationRead(token, { itemKind: item.itemKind, itemId: item.itemId });
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setNotifBusyId(null);
    if (res.ok) {
      setNotifItems((prev) =>
        prev.map((n) =>
          n.itemKind === item.itemKind && n.itemId === item.itemId
            ? { ...n, read: true, readAt: new Date().toISOString() }
            : n
        )
      );
      setNotifUnread((prev) => Math.max(0, prev - 1));
    } else {
      setNotifError(res.error);
    }
  };

  const handleStaySignedIn = async () => {
    if (!token) return;
    const opGen = sessionGuardRef.current.current();
    setReauthBusy(true);
    setReauthError(null);
    const res = await sendReauthPing(token);
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setReauthBusy(false);
    if (res.ok) {
      setSessionSecondsRemaining(res.data.secondsRemaining);
      setToast('Draft preserved — session cannot be extended in-place; sign in again before expiry to continue.');
    } else {
      setReauthError(res.error);
    }
  };

  const handleRequestOtp = async () => {
    const dest = otpDest.trim();
    if (!dest) {
      setOtpError('Enter a phone number.');
      return;
    }
    setOtpBusy(true);
    setOtpError(null);
    setOtpMsg(null);
    setOtpVerified(false);
    const res = await requestOtpChallenge({
      channel: 'PHONE',
      destination: dest,
      ...(tenantId.trim() ? { tenantId: tenantId.trim() } : {}),
    });
    setOtpBusy(false);
    if (res.ok) {
      setOtpChallengeId(res.data.challengeId);
      setOtpMaskedDest(res.data.maskedDestination);
      const msLeft = new Date(res.data.cooldownUntil).getTime() - Date.now();
      setOtpCooldownSec(msLeft > 0 ? Math.ceil(msLeft / 1000) : 30);
      setOtpMsg('SMS verification unavailable. Sign in with your password.');
    } else {
      if (res.status === 429) {
        setOtpCooldownSec(30);
        setApiError({ status: 429, code: res.code, message: res.error, retryAfterSec: 30 });
      }
      setOtpError(res.status === 503 ? 'SMS verification unavailable. Sign in with your password.' : res.error);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpChallengeId || otpCode.trim().length < 4) {
      setOtpError('SMS verification unavailable. Sign in with your password.');
      return;
    }
    setOtpBusy(true);
    setOtpError(null);
    const res = await verifyOtpChallenge({
      challengeId: otpChallengeId,
      otp: otpCode.trim(),
      ...(tenantId.trim() ? { tenantId: tenantId.trim() } : {}),
    });
    setOtpBusy(false);
    if (res.ok) {
      setOtpVerified(true);
      setOtpMsg('SMS verification unavailable. Sign in with your password.');
    } else {
      setOtpError(res.status === 503 ? 'SMS verification unavailable. Sign in with your password.' : res.error);
    }
  };

  const resetDrafts = useCallback(() => {
    setNewTitle(DEFAULT_BOOKING_TITLE);
    setNewRoleCode('BANQUET_SERVER');
    setNewHeadcount(6);
    setNewStartsAt(toLocalDateTimeInput(3));
    setNewEndsAt(toLocalDateTimeInput(9));
    setBookingIdemKey(makeUuidLikeKey('ui-bk'));
    setBookingFormError(null);
    setReportNotes('Shift completed smoothly; gate attendance verified.');
    setDisputeEvidence('Gate register shows 25 minutes post-event breakdown.');
    setResolutionNotes({});
    setMintedQrByAssignment({});
    setSelectedWorkerId('');
    setSeatNoInput(1);
    setSearchQuery('');
    setStatusFilter('ALL');
  }, []);

  const clearSession = useCallback(
    (notice?: ApiErrorState, options?: { preserveDraft?: boolean }) => {
      detailTrackerRef.current.cancel();
      selectionNavRef.current.navigateTo(null);
      sessionGuardRef.current.invalidate();
      const activeUser = userRef.current;
      const canPreserve = Boolean(options?.preserveDraft && activeUser?.sub && activeUser?.tenantId);
      if (canPreserve && activeUser) {
        setPreservedDraft({
          owner: { userId: activeUser.sub, tenantId: activeUser.tenantId },
          draft: { ...latestDraftRef.current },
        });
      } else {
        setPreservedDraft(null);
      }
      setToken(null);
      setCsrfToken(null);
      setUser(null);
      setPassword('');
      setLoginLoading(false);
      setLoadingList(false);
      setLoadingDetail(false);
      setActionBusy(false);
      setCmdPaletteOpen(false);
      setNotifOpen(false);
      setSessionsDrawerOpen(false);
      setComingSoonDrawerOpen(false);
      setSelectedPendingDest(null);
      setWaveCDeepLinkId(null);
      setNotifItems([]);
      setNotifUnread(0);
      setNotifError(null);
      setNotifBusyId(null);
      setNotifLoading(false);
      setSessionSecondsRemaining(null);
      setReauthError(null);
      setBookings([]);
      setBookingsTotal(0);
      setLastSyncedAt('');
      setNextCursor(null);
      setAvailableWorkers([]);
      selectedIdRef.current = null;
      setSelectedId(null);
      setDetail(null);
      setMintedQrByAssignment({});
      setActiveScannerAssignmentId(null);
      setPendingOfflineActions([]);
      setExpiredOfflineActions([]);
      setRetryingOfflineKey(null);
      setPartialSuccess(null);
      setBookingFormError(null);
      // Always clear non-booking sensitive drafts on session clear/expiry
      setReportNotes('');
      setDisputeEvidence('');
      setResolutionNotes({});
      setReportsSubTab('finance');
      if (!canPreserve) {
        resetDrafts();
      }
      setApiError(notice ?? null);
    },
    [resetDrafts, setCsrfToken, setToken, setUser]
  );

  const handleCurrentSessionRevoked = useCallback(
    (notice?: ApiErrorState) => {
      clearSession(notice, { preserveDraft: true });
    },
    [clearSession]
  );

  const handleBatch1SessionExpired = useCallback(
    (message: string) => handleCurrentSessionRevoked({ status: 401, code: 'SESSION_EXPIRED', message }),
    [handleCurrentSessionRevoked]
  );

  const handleRoleSwitch = useCallback(
    (nextRole: UserRole) => {
      // P1-09: invalidate any in-flight requests from prior role context
      sessionGuardRef.current.invalidate();
      setRole(nextRole);
      setApiError(null);
      setLoginLoading(false);
    },
    []
  );

  const apiFetch = useCallback(
    async <T,>(
      path: string,
      validator: SchemaValidator<T>,
      options: {
        method?: string;
        body?: unknown;
        headers?: Record<string, string>;
        overrideToken?: string | null;
        expectedGen?: number;
        externalSignal?: AbortSignal;
      } = {}
    ): Promise<
      | { ok: true; status: number; data: T; gen: number }
      | { ok: false; aborted?: boolean; stale?: boolean; error: ApiErrorState }
    > => {
      // P1-09B: Never dispatch a follow-up request from a superseded session generation
      if (options.expectedGen !== undefined && !sessionGuardRef.current.isCurrent(options.expectedGen)) {
        return {
          ok: false,
          aborted: true,
          stale: true,
          error: { status: 0, code: 'STALE_SESSION_RESPONSE', message: 'Ignored stale session request.' },
        };
      }
      const { gen, controller, release } = sessionGuardRef.current.beginRequest();
      const onExternalAbort = () => {
        if (!controller.signal.aborted) controller.abort();
      };
      if (options.externalSignal) {
        if (options.externalSignal.aborted) {
          release();
          return {
            ok: false,
            aborted: true,
            error: { status: 0, code: 'ABORTED', message: 'Request cancelled.' },
          };
        }
        options.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
      const method = options.method ?? 'GET';
      const headers = buildCookieRequestHeaders({
        method,
        csrfToken: csrfTokenRef.current,
        includeCsrf: path !== '/api/v1/auth/login',
        hasJsonBody: options.body !== undefined,
        extraHeaders: options.headers,
      });
      const hasActiveSession =
        options.overrideToken !== undefined ? Boolean(options.overrideToken) : Boolean(token);
      try {
        const res = await fetch(path, {
          method,
          credentials: 'include',
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: controller.signal,
        });
        // P1-09B: discard response if session generation changed while in flight
        if (!sessionGuardRef.current.isCurrent(gen)) {
          return {
            ok: false,
            aborted: true,
            stale: true,
            error: { status: 0, code: 'STALE_SESSION_RESPONSE', message: 'Ignored stale session response.' },
          };
        }
        const retryHeader = res.headers.get('retry-after');
        const retryAfterSec = retryHeader ? Number(retryHeader) : undefined;
        const contentType = res.headers.get('content-type') ?? '';
        // P1-10: Reject non-JSON responses instead of silently returning {}
        if (!contentType.toLowerCase().includes('application/json')) {
          return {
            ok: false,
            error: {
              status: res.status,
              code: 'NON_JSON_RESPONSE',
              message: `Expected JSON response from ${path}, received "${contentType || 'unknown'}".`,
            },
          };
        }
        let payload: unknown;
        try {
          payload = (await res.json()) as unknown;
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new Error('INVALID_JSON_OBJECT');
          }
        } catch {
          return {
            ok: false,
            error: {
              status: res.status,
              code: 'MALFORMED_JSON_RESPONSE',
              message: `Server returned malformed JSON for ${path}.`,
            },
          };
        }
        if (!sessionGuardRef.current.isCurrent(gen)) {
          return {
            ok: false,
            aborted: true,
            stale: true,
            error: { status: 0, code: 'STALE_SESSION_RESPONSE', message: 'Ignored stale session response.' },
          };
        }
        const objPayload = payload as Record<string, unknown>;
        if (!res.ok) {
          const code =
            typeof objPayload.error === 'string'
              ? objPayload.error
              : typeof objPayload.code === 'string'
                ? objPayload.code
                : `HTTP_${res.status}`;
          const detailMsg = typeof objPayload.reason === 'string' ? objPayload.reason : code;
          const payloadRetry =
            typeof objPayload.retryAfterSec === 'number' && Number.isFinite(objPayload.retryAfterSec)
              ? objPayload.retryAfterSec
              : undefined;
          const safeRetry =
            typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) && retryAfterSec > 0
              ? Math.ceil(retryAfterSec)
              : payloadRetry && payloadRetry > 0
                ? Math.ceil(payloadRetry)
                : undefined;
          const errState: ApiErrorState = {
            status: res.status,
            code,
            message: detailMsg,
            retryAfterSec: safeRetry,
          };
          if (res.status === 429) {
            setCooldownSeconds(safeRetry ?? 30);
          }
          // V14.39 / V4-08A.1: Never clear session on QR-domain 401s like INVALID_QR_TOKEN;
          // clear with draft preservation on genuine 401 session errors and 403 CSRF_INVALID.
          if (
            shouldClearSessionForAuthError(res.status, code) &&
            hasActiveSession &&
            path !== '/api/v1/auth/login' &&
            path !== '/api/v1/auth/session'
          ) {
            clearSession(
              {
                status: res.status,
                code,
                message: formatReauthBannerMessage(code),
              },
              { preserveDraft: true }
            );
          }
          return { ok: false, error: errState };
        }
        // P1-10: Runtime schema validation fails closed into explicit ErrorBanner
        const validated = validator(payload);
        if (!validated.ok) {
          return {
            ok: false,
            error: {
              status: res.status,
              code: 'INVALID_RESPONSE_SCHEMA',
              message: `Unexpected payload from ${path}: ${validated.reason}`,
            },
          };
        }
        return { ok: true, status: res.status, data: validated.value, gen };
      } catch (err) {
        if (
          !sessionGuardRef.current.isCurrent(gen) ||
          options.externalSignal?.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return {
            ok: false,
            aborted: true,
            error: { status: 0, code: 'ABORTED', message: 'Request cancelled.' },
          };
        }
        return {
          ok: false,
          error: { status: 0, code: 'NETWORK_ERROR', message: 'Unable to reach /api/v1 server.' },
        };
      } finally {
        if (options.externalSignal) {
          options.externalSignal.removeEventListener('abort', onExternalAbort);
        }
        release();
      }
    },
    [token, clearSession]
  );

  const loadBookings = useCallback(
    async (opts?: {
      activeToken?: string | null;
      cursor?: string;
      append?: boolean;
      opGen?: number;
    }): Promise<boolean> => {
      const callGen = opts?.opGen ?? sessionGuardRef.current.current();
      if (!sessionGuardRef.current.isCurrent(callGen)) return false;
      setLoadingList(true);
      const q = new URLSearchParams({ limit: '10' });
      if (opts?.cursor) q.set('cursor', opts.cursor);
      const res = await apiFetch(`/api/v1/bookings?${q.toString()}`, validateBookingsListResponse, {
        overrideToken: opts?.activeToken,
        expectedGen: callGen,
      });
      if (!sessionGuardRef.current.isCurrent(callGen)) return false;
      setLoadingList(false);
      if (!res.ok) {
        if (!res.aborted) setApiError(res.error);
        return false;
      }
      setBookings((prev) => (opts?.append ? [...prev, ...res.data.items] : res.data.items));
      setNextCursor(res.data.nextCursor);
      setBookingsTotal(res.data.total);
      if (res.data.availableWorkers) {
        setAvailableWorkers(res.data.availableWorkers);
        if (!selectedWorkerId && res.data.availableWorkers[0]) {
          setSelectedWorkerId(res.data.availableWorkers[0].id);
        }
      }
      if (res.data.persistenceMode) setPersistenceMode(res.data.persistenceMode);
      setLastSyncedAt(new Date().toLocaleTimeString());
      return true;
    },
    [apiFetch, selectedWorkerId, setPersistenceMode]
  );

  // V4-08A.1: Authoritative session bootstrap via GET /api/v1/auth/session using HttpOnly cookie
  const restoredOnMountRef = useRef(false);
  useEffect(() => {
    if (restoredOnMountRef.current) return;
    restoredOnMountRef.current = true;
    const opGen = sessionGuardRef.current.current();
    if (token && userRef.current && csrfTokenRef.current) {
      void loadBookings({ activeToken: COOKIE_SESSION_MARKER, opGen });
      return;
    }
    void (async () => {
      const sessionRes = await apiFetch('/api/v1/auth/session', validateSessionProbeResponse, {
        overrideToken: null,
        expectedGen: opGen,
      });
      if (!sessionGuardRef.current.isCurrent(opGen)) return;
      if (!sessionRes.ok || !sessionRes.data.authenticated) {
        if (token) {
          clearSession();
        }
        return;
      }
      setCsrfToken(sessionRes.data.csrfToken ?? null);
      setToken(COOKIE_SESSION_MARKER);
      setAudience(sessionRes.data.audience);
      setPersistenceMode(sessionRes.data.persistenceMode);
      setUser(sessionRes.data.user);
      const secs = computeSecondsRemainingFromIso(
        sessionRes.data.idleExpiresAt ?? sessionRes.data.expiresAt ?? null
      );
      if (secs !== null) {
        setSessionSecondsRemaining(secs);
      }
      await loadBookings({ activeToken: COOKIE_SESSION_MARKER, opGen });
    })();
  }, [
    token,
    apiFetch,
    loadBookings,
    clearSession,
    setAudience,
    setCsrfToken,
    setPersistenceMode,
    setToken,
    setUser,
  ]);

  const loadBookingDetail = useCallback(
    async (bookingId: string, activeToken?: string | null, opGen?: number): Promise<boolean> => {
      const callGen = opGen ?? sessionGuardRef.current.current();
      if (!sessionGuardRef.current.isCurrent(callGen)) return false;
      // P1-09C: Bump monotonic selectionNavGen on every navigation (defeats A -> B -> A races)
      selectionNavRef.current.navigateTo(bookingId);
      selectedIdRef.current = bookingId;
      const detailSlot = detailTrackerRef.current.begin();
      setLoadingDetail(true);
      try {
        const res = await apiFetch(
          `/api/v1/bookings/${encodeURIComponent(bookingId)}`,
          validateBookingDetailResponse,
          {
            overrideToken: activeToken,
            expectedGen: callGen,
            externalSignal: detailSlot.controller.signal,
          }
        );
        if (!sessionGuardRef.current.isCurrent(callGen) || !detailTrackerRef.current.isLatest(detailSlot.seq)) {
          return false;
        }
        setLoadingDetail(false);
        if (!res.ok) {
          if (!res.aborted) setApiError(res.error);
          return false;
        }
        setDetail(res.data);
        setSelectedId(bookingId);
        return true;
      } finally {
        detailSlot.release();
      }
    },
    [apiFetch]
  );

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    detailTrackerRef.current.cancel();
    const opGen = sessionGuardRef.current.invalidate();
    setLoginLoading(true);
    setApiError(null);
    setToast(null);
    const trimmedTenant = tenantId.trim();
    const loginRes = await apiFetch('/api/v1/auth/login', validateLoginResponse, {
      method: 'POST',
      overrideToken: null,
      expectedGen: opGen,
      body: {
        email: email.trim(),
        password,
        role,
        ...(trimmedTenant ? { tenantId: trimmedTenant } : {}),
      },
    });
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    if (!loginRes.ok) {
      setLoginLoading(false);
      if (!loginRes.aborted) setApiError(loginRes.error);
      return;
    }
    setPassword('');
    // Hold ONLY non-secret cookie session marker + session-bound CSRF token in memory (zero raw Bearer token).
    setCsrfToken(loginRes.data.csrfToken ?? null);
    setToken(COOKIE_SESSION_MARKER);
    setAudience(loginRes.data.audience);
    setPersistenceMode(loginRes.data.persistenceMode);
    const initialSecs = computeSecondsRemainingFromIso(
      loginRes.data.idleExpiresAt ?? loginRes.data.expiresAt ?? null
    );
    if (initialSecs !== null) {
      setSessionSecondsRemaining(initialSecs);
    }

    const meRes = await apiFetch('/api/v1/me', validateSessionUser, {
      overrideToken: COOKIE_SESSION_MARKER,
      expectedGen: opGen,
    });
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setLoginLoading(false);
    if (!meRes.ok) {
      if (!meRes.aborted) setApiError(meRes.error);
      return;
    }
    // P1-09A: Only retain preserved draft if the new session matches exact userId + tenantId
    const priorDraft = preservedDraftRef.current;
    if (
      !shouldPreserveDraftForIdentity(priorDraft?.owner, {
        userId: meRes.data.sub,
        tenantId: meRes.data.tenantId,
      })
    ) {
      setPreservedDraft(null);
      resetDrafts();
    }
    setUser(meRes.data);
    setActiveNavId(standalone ? DEFAULT_NAV_BY_ROLE[meRes.data.role] : 'bookings');
    setMoreDrawerOpen(false);
    setShowSignOffPad(false);
    setLastSignOff(null);
    setCooldownSeconds(0);
    setToast(`Signed in as ${meRes.data.displayName} (${meRes.data.role})`);
    if (standalone && onNavigate) {
      const requested = new URLSearchParams(window.location.search).get('wave-c');
      let permitted = Boolean(requested && getPendingDestinations(meRes.data.role).some(d => d.id === requested && (d.deliveryStatus === 'NOT_AVAILABLE' || d.deliveryStatus === 'STATIC_LOCAL')));
      if (requested && !permitted) {
        try {
          const { getWaveCContract } = await import('../navigation/waveC/registry');
          permitted = getWaveCContract(requested)?.surface === meRes.data.role;
        } catch {
          permitted = false;
        }
      }
      onNavigate(ROLE_ROUTE[meRes.data.role] + (permitted && requested ? '?wave-c=' + encodeURIComponent(requested) : ''));
    }
    await loadBookings({ activeToken: COOKIE_SESSION_MARKER, opGen });
  };

  const handleLogout = async () => {
    detailTrackerRef.current.cancel();
    const opGen = sessionGuardRef.current.invalidate();
    const activeUser = userRef.current;
    setActionBusy(true);
    const res = await apiFetch('/api/v1/auth/logout', validateLogoutResponse, {
      method: 'POST',
      expectedGen: opGen,
    });
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok && !res.aborted && res.error.status !== 401 && res.error.status !== 403) {
      setApiError(res.error);
      return;
    }
    // Wave C locale-draft snapshots are in-memory and session-scoped: purge this
    // principal's snapshots on logout so they never outlive the session (P1 hygiene).
    if (activeUser?.sub && activeUser?.tenantId) {
      try {
        const drafts = await import('../domain/waveCLocaleDraftPreserver');
        drafts.clearWaveCDraftsForPrincipal({ tenantId: activeUser.tenantId, userId: activeUser.sub });
      } catch (err) {
        // In-memory only: a purge failure never blocks or fakes a successful logout.
        console.warn('[waveC] Draft purge skipped on logout:', err instanceof Error ? err.name : 'unknown');
      }
    }
    // P1-OFFLINE-02: Await clearForOwner explicitly on logout and surface cleanup errors honestly
    let queueCleanupError: string | null = null;
    if (activeUser?.sub && activeUser?.tenantId && typeof indexedDB !== 'undefined') {
      try {
        await defaultOfflineActionQueue.clearForOwner({
          userId: activeUser.sub,
          tenantId: activeUser.tenantId,
        });
      } catch (err) {
        queueCleanupError =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to clear local offline queue from browser storage.';
      }
    }
    clearSession(
      queueCleanupError
        ? {
            status: 0,
            code: 'OFFLINE_QUEUE_CLEANUP_FAILED',
            message: `Signed out, but clearing local offline queue failed: ${queueCleanupError}`,
          }
        : undefined
    );
    if (!queueCleanupError) {
      setToast('Signed out, cancelled in-flight requests, cleared drafts/offline queue, and revoked cookie session.');
    }
    if (standalone && onNavigate) {
      onNavigate('/login');
    }
  };

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    // P2-03: Validate date range before flipping busy state or invoking toISOString()
    const dateCheck = validateBookingDateRange(newStartsAt, newEndsAt);
    if (!dateCheck.ok) {
      setBookingFormError(dateCheck.reason);
      return;
    }
    setBookingFormError(null);
    const opGen = sessionGuardRef.current.current();
    const navGenAtStart = selectionNavRef.current.currentGen();
    setActionBusy(true);
    setApiError(null);
    setPartialSuccess(null);
    const res = await apiFetch('/api/v1/bookings', validateBookingMutationResponse, {
      method: 'POST',
      expectedGen: opGen,
      headers: { 'Idempotency-Key': bookingIdemKey },
      body: {
        title: newTitle.trim(),
        roleCode: newRoleCode.trim().toUpperCase(),
        headcount: Number(newHeadcount),
        startsAt: dateCheck.startsAtIso,
        endsAt: dateCheck.endsAtIso,
      },
    });
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    // Rotate Idempotency-Key only after confirmed success so retries reuse the same key!
    setBookingIdemKey(makeUuidLikeKey('ui-bk'));
    setPreservedDraft(null);
    setToast(`Created booking "${res.data.booking.title}" (v${res.data.booking.rowVersion}).`);
    // P1-09C: Never override selection if the user navigated anywhere while creation was in flight (even A -> B -> A)
    const shouldSelectCreated = selectionNavRef.current.currentGen() === navGenAtStart;
    const [listOk, detailOk] = await Promise.all([
      loadBookings({ opGen }),
      shouldSelectCreated
        ? loadBookingDetail(res.data.booking.id, undefined, opGen)
        : Promise.resolve(true),
    ]);
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    if (!listOk || !detailOk) {
      const failedCount = (listOk ? 0 : 1) + (detailOk ? 0 : 1);
      setPartialSuccess({
        succeededCount: 1 + (listOk ? 1 : 0) + (detailOk ? 1 : 0),
        failedCount,
        summary: `Booking "${res.data.booking.title}" was saved, but refreshing the workspace view partially failed.`,
        retryBookingId: res.data.booking.id,
      });
    }
  };

  const handleTransitionStatus = async (booking: BookingItem, nextStatus: BookingStatus) => {
    const opGen = sessionGuardRef.current.current();
    const navGenAtStart = selectionNavRef.current.currentGen();
    const targetBookingId = booking.id;
    setActionBusy(true);
    setApiError(null);
    setPartialSuccess(null);
    const res = await apiFetch(
      `/api/v1/bookings/${encodeURIComponent(targetBookingId)}`,
      validateBookingMutationResponse,
      {
        method: 'PATCH',
        expectedGen: opGen,
        body: { status: nextStatus, expectedVersion: booking.rowVersion },
      }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Booking moved to ${res.data.booking.status} (v${res.data.booking.rowVersion}).`);
    const shouldRefreshDetail = selectionNavRef.current.shouldRefresh(navGenAtStart, targetBookingId);
    const [listOk, detailOk] = await Promise.all([
      loadBookings({ opGen }),
      shouldRefreshDetail ? loadBookingDetail(targetBookingId, undefined, opGen) : Promise.resolve(true),
    ]);
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    if (!listOk || !detailOk) {
      setPartialSuccess({
        succeededCount: 1 + (listOk ? 1 : 0) + (detailOk ? 1 : 0),
        failedCount: (listOk ? 0 : 1) + (detailOk ? 0 : 1),
        summary: 'Status update committed, but refreshing bookings/detail partially failed.',
        retryBookingId: targetBookingId,
      });
    }
  };

  const handleAssignRoster = async (booking: BookingItem) => {
    if (!selectedWorkerId) {
      setApiError({ status: 400, code: 'WORKER_REQUIRED', message: 'Select a worker from the roster.' });
      return;
    }
    const opGen = sessionGuardRef.current.current();
    const navGenAtStart = selectionNavRef.current.currentGen();
    const targetBookingId = booking.id;
    setActionBusy(true);
    setApiError(null);
    setPartialSuccess(null);
    const res = await apiFetch(
      `/api/v1/bookings/${encodeURIComponent(targetBookingId)}/assignments`,
      validateAssignmentsMutationResponse,
      {
        method: 'PUT',
        expectedGen: opGen,
        body: {
          expectedVersion: booking.rowVersion,
          assignments: [{ seatNo: Number(seatNoInput), workerId: selectedWorkerId }],
        },
      }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Assigned seat #${seatNoInput} non-destructively.`);
    const shouldRefreshDetail = selectionNavRef.current.shouldRefresh(navGenAtStart, targetBookingId);
    const [listOk, detailOk] = await Promise.all([
      loadBookings({ opGen }),
      shouldRefreshDetail ? loadBookingDetail(targetBookingId, undefined, opGen) : Promise.resolve(true),
    ]);
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    if (!listOk || !detailOk) {
      setPartialSuccess({
        succeededCount: 1 + (listOk ? 1 : 0) + (detailOk ? 1 : 0),
        failedCount: (listOk ? 0 : 1) + (detailOk ? 0 : 1),
        summary: 'Seat assignment saved, but refreshing the workspace partially failed.',
        retryBookingId: targetBookingId,
      });
    }
  };

  const handleAssignmentDecision = async (a: AssignmentItem, status: 'ACCEPTED' | 'DECLINED') => {
    if (!selectedId) return;
    const opGen = sessionGuardRef.current.current();
    const navGenAtStart = selectionNavRef.current.currentGen();
    const targetBookingId = selectedId;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(
      `/api/v1/assignments/${encodeURIComponent(a.id)}`,
      validateAssignmentMutationResponse,
      {
        method: 'PATCH',
        expectedGen: opGen,
        body: { status, expectedVersion: a.rowVersion },
      }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Assignment updated to ${res.data.assignment.status} (v${res.data.assignment.rowVersion}).`);
    if (selectionNavRef.current.shouldRefresh(navGenAtStart, targetBookingId)) {
      await loadBookingDetail(targetBookingId, undefined, opGen);
    }
  };

  const handleMintGateToken = async (assignmentId: string, purpose: QrPurpose) => {
    const opGen = sessionGuardRef.current.current();
    setActionBusy(true);
    setApiError(null);
    const ttlMs = 5 * 60 * 1000;
    const res = await apiFetch(
      `/api/v1/assignments/${encodeURIComponent(assignmentId)}/gate-token`,
      validateGateTokenResponse,
      { method: 'POST', expectedGen: opGen, body: { purpose, ttlMs } }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    const expiresAtMs = res.data.expiresAtMs ?? Date.now() + ttlMs;
    setClockNowMs(Date.now());
    setMintedQrByAssignment((prev) => ({
      ...prev,
      [assignmentId]: {
        token: res.data.token,
        jti: res.data.jti,
        purpose: res.data.purpose,
        expiresAtMs,
        status: 'ACTIVE',
      },
    }));
    setToast(`Minted single-use ${res.data.purpose} QR (jti: ${res.data.jti.slice(0, 8)}…).`);
  };

  const handleRedeemSignedToken = async (
    assignmentId: string,
    signedToken: string,
    action: QrPurpose
  ) => {
    if (!selectedId || !user) return;
    const opGen = sessionGuardRef.current.current();
    const navGenAtStart = selectionNavRef.current.currentGen();
    const targetBookingId = selectedId;
    if (!online) {
      try {
        const queued = await defaultOfflineActionQueue.enqueue({
          userId: user.sub,
          tenantId: user.tenantId,
          assignmentId,
          action,
          token: signedToken,
        });
        if (!sessionGuardRef.current.isCurrent(opGen)) return;
        setToast(
          `Queued ${action} locally as Pending verification (key: ${queued.idempotencyKey.slice(0, 12)}…). Not confirmed by server.`
        );
        setActiveScannerAssignmentId(null);
        await refreshOfflineQueue({ userId: user.sub, tenantId: user.tenantId });
      } catch (err) {
        if (!sessionGuardRef.current.isCurrent(opGen)) return;
        setApiError({
          status: 0,
          code: 'OFFLINE_QUEUE_ERROR',
          message: err instanceof Error ? err.message : 'Unable to save pending scan locally.',
        });
      }
      return;
    }
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(
      `/api/v1/assignments/${encodeURIComponent(assignmentId)}/clock`,
      validateClockResponse,
      { method: 'POST', expectedGen: opGen, body: { token: signedToken, action } }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setActiveScannerAssignmentId(null);
    // V14.40 (P1-QR-CONFIRMATION-01): Require explicit exact jti + action confirmation (zero fallback)
    const parsedToken = parseV3GateTokenStructure(signedToken);
    const expectedJti = parsedToken.ok
      ? parsedToken.value.jti
      : mintedQrByAssignment[assignmentId]?.token === signedToken
        ? mintedQrByAssignment[assignmentId].jti
        : '';
    if (
      !isClockConfirmationMatched(
        { jti: expectedJti, action },
        { jti: res.data.jti, action: res.data.action }
      )
    ) {
      setApiError({
        status: res.status,
        code: 'CLOCK_CONFIRMATION_MISMATCH',
        message:
          'Server returned a mismatched or incomplete QR clock confirmation (jti/action mismatch). Verify attendance status on the booking before retrying.',
      });
      await loadBookings({ opGen });
      if (!sessionGuardRef.current.isCurrent(opGen)) return;
      if (selectionNavRef.current.shouldRefresh(navGenAtStart, targetBookingId)) {
        await loadBookingDetail(targetBookingId, undefined, opGen);
      }
      return;
    }
    const serverConfirmedPurpose = res.data.action;
    setMintedQrByAssignment((prev) => {
      const existing = prev[assignmentId];
      if (!shouldMarkQrRedeemed(existing, res.data.jti, serverConfirmedPurpose)) return prev;
      return {
        ...prev,
        [assignmentId]: { ...existing, status: 'REDEEMED' },
      };
    });
    setToast(
      `Recorded ${serverConfirmedPurpose} event via single-use QR (${res.data.jti.slice(0, 8)}…).`
    );
    await loadBookings({ opGen });
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    if (selectionNavRef.current.shouldRefresh(navGenAtStart, targetBookingId)) {
      await loadBookingDetail(targetBookingId, undefined, opGen);
    }
  };

  // P1-OFFLINE-01 / P1-OFFLINE-02: Retry queued v3 token with stored Idempotency-Key and honest error classification
  const handleRetryOfflineAction = async (record: OfflineActionRecord) => {
    if (!user || !online) return;
    const opGen = sessionGuardRef.current.current();
    const owner = { userId: user.sub, tenantId: user.tenantId };
    setRetryingOfflineKey(record.idempotencyKey);
    setApiError(null);
    const res = await apiFetch(
      `/api/v1/assignments/${encodeURIComponent(record.assignmentId)}/clock`,
      validateClockResponse,
      {
        method: 'POST',
        expectedGen: opGen,
        headers: { 'Idempotency-Key': record.idempotencyKey },
        body: { token: record.token, action: record.action },
      }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setRetryingOfflineKey(null);
    if (!res.ok) {
      if (res.aborted) return;
      const errKind = classifyOfflineRetryError(res.error.status, res.error.code);
      if (errKind === 'AUTH_REQUIRED') {
        // Keep queued for re-auth; prompt honestly without altering token status
        setApiError({
          ...res.error,
          message: `Session authorization required (${res.error.code}). Item remains queued — sign in again to retry.`,
        });
      } else if (errKind === 'QR_ALREADY_USED') {
        await defaultOfflineActionQueue.markOutcome(
          record.idempotencyKey,
          owner,
          'AMBIGUOUS_USED',
          res.error.code,
          'Already used / verify attendance status'
        );
        if (!sessionGuardRef.current.isCurrent(opGen)) return;
        setApiError({
          ...res.error,
          message: 'Already used / verify attendance status on the booking before discarding.',
        });
        await refreshOfflineQueue(owner);
      } else if (errKind === 'QR_INVALID_OR_EXPIRED') {
        await defaultOfflineActionQueue.markOutcome(
          record.idempotencyKey,
          owner,
          'FAILED_EXPIRED',
          res.error.code,
          res.error.message
        );
        if (!sessionGuardRef.current.isCurrent(opGen)) return;
        setApiError({
          ...res.error,
          message: `Queued QR rejected (${res.error.code}). Marked expired/failed — discard and mint a fresh QR.`,
        });
        await refreshOfflineQueue(owner);
      } else {
        setApiError(res.error);
      }
      return;
    }
    // V14.40 (P1-QR-CONFIRMATION-01): Only delete queued record & confirm success on exact jti + action match
    const serverConfirmedPurpose = res.data.action;
    if (
      !isClockConfirmationMatched(
        { jti: record.jti, action: record.action },
        { jti: res.data.jti, action: serverConfirmedPurpose }
      )
    ) {
      await defaultOfflineActionQueue.markOutcome(
        record.idempotencyKey,
        owner,
        'AMBIGUOUS_USED',
        'CLOCK_CONFIRMATION_MISMATCH',
        'Server confirmation did not match queued jti/action. Verify attendance status before discarding.'
      );
      if (!sessionGuardRef.current.isCurrent(opGen)) return;
      setApiError({
        status: res.status,
        code: 'CLOCK_CONFIRMATION_MISMATCH',
        message:
          'Queued item retained for reconciliation: server confirmation did not match the queued QR jti and action. Verify attendance status on the booking before discarding.',
      });
      await Promise.all([refreshOfflineQueue(owner), loadBookings({ opGen })]);
      return;
    }
    setMintedQrByAssignment((prev) => {
      const existing = prev[record.assignmentId];
      if (!shouldMarkQrRedeemed(existing, res.data.jti, serverConfirmedPurpose)) return prev;
      return {
        ...prev,
        [record.assignmentId]: { ...existing, status: 'REDEEMED' },
      };
    });
    // Purge synced record from IndexedDB ONLY after exact jti + action confirmation
    await defaultOfflineActionQueue.markSynced(record.idempotencyKey, owner);
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setToast(
      `Synced queued ${serverConfirmedPurpose} with server confirmation (jti: ${res.data.jti.slice(0, 8)}…).`
    );
    await Promise.all([refreshOfflineQueue(owner), loadBookings({ opGen })]);
  };

  const handleDiscardOfflineAction = async (record: OfflineActionRecord) => {
    if (!user) return;
    await defaultOfflineActionQueue.discard(record.idempotencyKey, {
      userId: user.sub,
      tenantId: user.tenantId,
    });
    setToast(`Discarded local queued item (${record.idempotencyKey.slice(0, 12)}…).`);
    await refreshOfflineQueue({ userId: user.sub, tenantId: user.tenantId });
  };

  const handleClockWithQr = async (assignmentId: string, action: QrPurpose) => {
    const qr = mintedQrByAssignment[assignmentId];
    if (!qr || qr.status !== 'ACTIVE' || qr.expiresAtMs <= Date.now()) {
      setApiError({
        status: 400,
        code: 'QR_TOKEN_REQUIRED',
        message: `Mint a fresh active ${action} QR token first.`,
      });
      return;
    }
    await handleRedeemSignedToken(assignmentId, qr.token, action);
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    const opGen = sessionGuardRef.current.current();
    const navGenAtStart = selectionNavRef.current.currentGen();
    const targetBookingId = selectedId;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(
      `/api/v1/bookings/${encodeURIComponent(targetBookingId)}/reports`,
      validateReportMutationResponse,
      {
        method: 'POST',
        expectedGen: opGen,
        body: { notes: reportNotes.trim() },
      }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(
      `Submitted report revision #${res.data.report.revisionNo} (server-verified headcount: ${res.data.report.verifiedHeadcount}).`
    );
    await loadBookings({ opGen });
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    if (selectionNavRef.current.shouldRefresh(navGenAtStart, targetBookingId)) {
      await loadBookingDetail(targetBookingId, undefined, opGen);
    }
  };

  const handleReviewReport = async (reportId: string, status: 'APPROVED' | 'REVISION_REQUESTED') => {
    if (!selectedId) return;
    const opGen = sessionGuardRef.current.current();
    const navGenAtStart = selectionNavRef.current.currentGen();
    const targetBookingId = selectedId;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(
      `/api/v1/reports/${encodeURIComponent(reportId)}`,
      validateReportReviewResponse,
      {
        method: 'PATCH',
        expectedGen: opGen,
        body: {
          status,
          notes: status === 'APPROVED' ? 'Verified against attendance events.' : 'Please verify shift breakdown.',
        },
      }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Report #${res.data.report.revisionNo} marked ${res.data.report.status}.`);
    await loadBookings({ opGen });
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    if (selectionNavRef.current.shouldRefresh(navGenAtStart, targetBookingId)) {
      await loadBookingDetail(targetBookingId, undefined, opGen);
    }
  };

  const handleOpenDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    const opGen = sessionGuardRef.current.current();
    const navGenAtStart = selectionNavRef.current.currentGen();
    const targetBookingId = selectedId;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(
      `/api/v1/bookings/${encodeURIComponent(targetBookingId)}/disputes`,
      validateDisputeMutationResponse,
      {
        method: 'POST',
        expectedGen: opGen,
        body: { evidenceNote: disputeEvidence.trim() },
      }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Dispute opened (${res.data.dispute.status}) for Ops Admin review.`);
    if (selectionNavRef.current.shouldRefresh(navGenAtStart, targetBookingId)) {
      await loadBookingDetail(targetBookingId, undefined, opGen);
    }
  };

  const handleResolveDispute = async (d: DisputeItem, status: 'RESOLVED' | 'REJECTED') => {
    if (!selectedId) return;
    const note = (resolutionNotes[d.id] ?? '').trim() || `Marked ${status.toLowerCase()} by Ops Admin.`;
    const opGen = sessionGuardRef.current.current();
    const navGenAtStart = selectionNavRef.current.currentGen();
    const targetBookingId = selectedId;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(
      `/api/v1/disputes/${encodeURIComponent(d.id)}`,
      validateDisputeMutationResponse,
      {
        method: 'PATCH',
        expectedGen: opGen,
        body: { status, resolutionNote: note, expectedVersion: d.rowVersion },
      }
    );
    if (!sessionGuardRef.current.isCurrent(opGen)) return;
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Dispute ${res.data.dispute.status.toLowerCase()} (v${res.data.dispute.rowVersion}).`);
    if (selectionNavRef.current.shouldRefresh(navGenAtStart, targetBookingId)) {
      await loadBookingDetail(targetBookingId, undefined, opGen);
    }
  };

  const filteredBookings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bookings.filter((b) => {
      if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.roleCode.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q)
      );
    });
  }, [bookings, searchQuery, statusFilter]);

  const renderApiError = () => {
    if (!apiError) return null;
    const upperCode = apiError.code.toUpperCase();
    if (upperCode === 'WAVE_C_VIEW_LOAD_FAILED') {
      return <ErrorBanner message={t('shell.error.failedToLoad')} />;
    }
    if (upperCode === 'INVALID_RESPONSE_SCHEMA') {
      return <ErrorBanner title={t('shell.error.failedToLoad')} message={t('shell.error.invalidResponse')}
        onRetry={() => { setApiError(null); if (user) void loadBookings(); }} />;
    }
    if (apiError.status === 401 || (apiError.status === 403 && upperCode === 'CSRF_INVALID')) {
      return (
        <div className="space-y-2" data-testid="reauth-session-banner">
          <UnauthenticatedCard
            title={t('state.401-unauth.title')}
            message={`${apiError.code} — ${apiError.message}`}
            actionLabel={t('state.401-unauth.cta')}
            onAction={() => loginEmailInputRef.current?.focus()}
          />
          {!user && preservedDraft && (
            <p
              role="status"
              data-testid="reauth-draft-preserved-note"
              className="text-xs text-[var(--ao-warn-fg)] bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] px-3 py-2"
            >
              Unsaved form draft preserved safely in tab memory. Re-enter your password below for the same account to restore it.
            </p>
          )}
        </div>
      );
    }
    // Legacy backend alias for B2B buyer booking credit only; never a worker wallet.
    const isLegacyBuyerCreditError = upperCode === 'WALLET_EXHAUSTED';
    if (isLegacyBuyerCreditError && user?.role !== 'BUYER') {
      return <ErrorBanner title={t('shell.error.failedToLoad')} message={t('shell.error.invalidResponse')}
        onRetry={() => { setApiError(null); if (user) void loadBookings(); }} />;
    }
    if (user?.role === 'BUYER' && (
      apiError.status === 402 ||
      upperCode.includes('PREPAID') ||
      upperCode.includes('INSUFFICIENT_BALANCE') ||
      isLegacyBuyerCreditError
    )) {
      // No self-serve credit action or fabricated available balance.
      return (
        <div className="space-y-2">
          <PrepaidExhaustedCard />
          <p className="text-xs text-[var(--ao-warn-fg)] bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] px-3 py-2">
            {t('shell.prepaid.creditNote')}
          </p>
        </div>
      );
    }
    if (
      upperCode.includes('DOCUMENT_EXPIRED') ||
      upperCode.includes('LICENCE_EXPIRED') ||
      upperCode.includes('LICENSE_EXPIRED') ||
      upperCode.includes('COMPLIANCE_HOLD') ||
      upperCode.includes('PSARA')
    ) {
      // P1-UI-01: Never fake a renewal upload toast — surface honest unavailable status
      return (
        <div className="space-y-2">
          <DocumentExpiredCard documentName="PSARA / Labour Licence" />
          <p className="text-xs text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] px-3 py-2">
            Self-serve document upload is not enabled in this pilot shell. Send renewed compliance documents to Operations for verification.
          </p>
        </div>
      );
    }
    if (upperCode === 'TENANT_SELECTION_REQUIRED') {
      // P1-UI-02: Explicit tenant disambiguation flow instead of generic 409 conflict banner
      return (
        <div
          role="alert"
          className="bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-[var(--ao-radius-lg)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[var(--ao-petrol)]"
        >
          <div className="space-y-1">
            <h3 className="font-semibold text-sm">Tenant Selection Required</h3>
            <p>
              Multiple accounts match this email and role. Enter your Tenant ID in the sign-in form and submit again.
            </p>
          </div>
          <Button
            variant="primary"
            onClick={() => tenantInputRef.current?.focus()}
            className="text-xs whitespace-nowrap self-start sm:self-center"
          >
            Enter Tenant ID
          </Button>
        </div>
      );
    }
    if (apiError.status === 409) {
      return (
        <ConflictBanner
          message={`${apiError.code} — ${apiError.message}`}
          onRefresh={() => {
            setApiError(null);
            if (user) {
              void loadBookings();
              if (selectedId) void loadBookingDetail(selectedId);
            }
          }}
        />
      );
    }
    if (apiError.status === 429) {
      return (
        <div className="space-y-2">
          <RateLimitBanner retryAfterSec={apiError.retryAfterSec} />
          <OtpCooldownTimer
            secondsRemaining={cooldownSeconds}
            onResend={() => {
              setApiError(null);
              if (user) void loadBookings();
            }}
          />
        </div>
      );
    }
    if (apiError.status === 503) {
      return <MaintenanceBanner message={`${t('state.503-maintenance.title')} · ${apiError.code} — ${apiError.message}`} />;
    }
    if (apiError.status === 403) {
      return <ForbiddenCard roleLabel={user?.role} message={`${t('state.403-forbidden.title')} · ${apiError.code} — ${apiError.message}`} />;
    }
    return (
      <ErrorBanner
        title={`${t('state.error-500.title')} (${apiError.status || 'Network'})`}
        message={`${apiError.code} — ${apiError.message}`}
        onRetry={
          user
            ? () => {
                setApiError(null);
                void loadBookings();
              }
            : () => setApiError(null)
        }
      />
    );
  };

  const offlineBadgeCount = pendingOfflineActions.length + expiredOfflineActions.length;
  const offlineNavItem: AppShellRailItem[] =
    offlineBadgeCount > 0
      ? [
          {
            id: 'offline',
            label: 'Offline Queue',
            icon: <RefreshCw className="h-4 w-4" />,
            badgeCount: offlineBadgeCount,
          },
        ]
      : [];

  const legacyRailItems: AppShellRailItem[] =
    standalone && user
      ? user.role === 'ADMIN'
        ? [
            { id: 'command-centre', label: 'Command', group: 'Command', icon: <LayoutDashboard className="h-4 w-4" /> },
            { id: 'bookings', label: 'Bookings', group: 'Command', icon: <ClipboardList className="h-4 w-4" />, badgeCount: bookingsTotal },
            { id: 'create', label: 'New Booking', group: 'Command', icon: <Plus className="h-4 w-4" /> },
            { id: 'detail', label: 'Shift & QR Gate', group: 'Command', icon: <QrCode className="h-4 w-4" /> },
            { id: 'schedule-calendar', label: 'Schedule Calendar', group: 'Command', icon: <Calendar className="h-4 w-4" /> },
            { id: 'live-muster', label: 'Muster & Shortfall', group: 'Command', icon: <Users className="h-4 w-4" /> },
            { id: 'standby-replacements', label: 'No-Show Recovery', group: 'Command', icon: <RefreshCw className="h-4 w-4" /> },
            { id: 'safety-incidents', label: 'Incident Command', group: 'Command', icon: <AlertTriangle className="h-4 w-4" /> },
            { id: 'finance-gst', label: 'Finance & GST', group: 'Operations & Finance', icon: <Wallet className="h-4 w-4" /> },
            { id: 'reports', label: 'Reports', group: 'Operations & Finance', icon: <BarChart3 className="h-4 w-4" /> },
            { id: 'team-leads', label: 'Team Leads', group: 'Operations & Finance', icon: <Users className="h-4 w-4" /> },
            { id: 'captain-roster', label: 'Captain Directory', group: 'Operations & Finance', icon: <UserCheck className="h-4 w-4" /> },
            { id: 'captain-reliability', label: 'Reliability Scores', group: 'Operations & Finance', icon: <BarChart3 className="h-4 w-4" /> },
            { id: 'zone-coverage', label: 'Zone Coverage Map', group: 'Operations & Finance', icon: <Compass className="h-4 w-4" /> },
            { id: 'disputes-trust', label: 'Disputes & Trust', group: 'Trust & Compliance', icon: <Scale className="h-4 w-4" /> },
            { id: 'worker-appeals', label: 'Worker Appeals', group: 'Trust & Compliance', icon: <Scale className="h-4 w-4" /> },
            { id: 'compliance-dpdp', label: 'DPDP & Vault', group: 'Trust & Compliance', icon: <ShieldCheck className="h-4 w-4" /> },
            { id: 'dpdp-privacy', label: 'Privacy Requests', group: 'Trust & Compliance', icon: <ShieldCheck className="h-4 w-4" /> },
            { id: 'governance-ops', label: 'Governance', group: 'Trust & Compliance', icon: <Gavel className="h-4 w-4" /> },
            { id: 'adapters-final', label: 'Adapters & Final', group: 'Trust & Compliance', icon: <FileText className="h-4 w-4" /> },
            { id: 'tenants-flags', label: 'Tenants & Flags', group: 'Platform & Access', icon: <Settings2 className="h-4 w-4" /> },
            { id: 'user-directory', label: 'User Directory', group: 'Platform & Access', icon: <Users className="h-4 w-4" /> },
            { id: 'active-sessions', label: 'Active Sessions', group: 'Platform & Access', icon: <KeyRound className="h-4 w-4" /> },
            { id: 'roadmap-browser', label: 'Roadmap Browser', group: 'Platform & Access', icon: <Compass className="h-4 w-4" /> },
            ...offlineNavItem.map((it) => ({ ...it, group: 'Platform & Access' })),
          ]
        : user.role === 'BUYER'
          ? (() => {
              const buyerIconByTab: Record<string, React.ReactNode> = {
                'hotel-command': <Building2 className="h-4 w-4" />,
                bookings: <ClipboardList className="h-4 w-4" />,
                create: <Plus className="h-4 w-4" />,
                detail: <QrCode className="h-4 w-4" />,
                'ot-corrections': <AlertTriangle className="h-4 w-4" />,
                'team-leads': <Users className="h-4 w-4" />,
                'preferred-captains': <UserCheck className="h-4 w-4" />,
                'captain-feedback': <CheckCircle2 className="h-4 w-4" />,
                'approved-agencies': <Building2 className="h-4 w-4" />,
                'invoices-gst': <Wallet className="h-4 w-4" />,
                disputes: <Scale className="h-4 w-4" />,
              };
              const mapped: AppShellRailItem[] = getVisibleRailModules('BUYER')
                .flatMap((mod) =>
                  mod.destinations.map((dest) => {
                    const tabId = dest.legacyTabId;
                    if (!tabId) return null;
                    const icon = buyerIconByTab[tabId];
                    if (!icon) return null;
                    return {
                      id: tabId,
                      label: dest.label,
                      group: mod.group,
                      icon,
                      ...(tabId === 'bookings' ? { badgeCount: bookingsTotal } : {}),
                    } as AppShellRailItem;
                  })
                )
                .filter((item): item is AppShellRailItem => item !== null);
              return [
                ...mapped,
                { id: 'schedule-calendar', label: 'Event Calendar', group: 'Operations', icon: <Calendar className="h-4 w-4" /> },
                { id: 'live-muster', label: 'Live Muster Sheet', group: 'Operations', icon: <Users className="h-4 w-4" /> },
                { id: 'standby-replacements', label: 'Replacement Log', group: 'Operations', icon: <RefreshCw className="h-4 w-4" /> },
                { id: 'safety-incidents', label: 'Floor Incident Notes', group: 'Venues & Partners', icon: <AlertTriangle className="h-4 w-4" /> },
                { id: 'safety-sos', label: 'HSE & SOS Register', group: 'Finance & Issues', icon: <AlertTriangle className="h-4 w-4" /> },
                { id: 'dpdp-privacy', label: 'Data Privacy Controls', group: 'Finance & Issues', icon: <ShieldCheck className="h-4 w-4" /> },
                ...offlineNavItem.map((it) => ({ ...it, group: 'Operations' })),
              ];
            })()
          : user.role === 'AGENCY'
            ? (() => {
                const agencyIconByTab: Record<string, React.ReactNode> = {
                  'agency-command': <LayoutDashboard className="h-4 w-4" />,
                  'agency-sla': <BarChart3 className="h-4 w-4" />,
                  bookings: <ClipboardList className="h-4 w-4" />,
                  detail: <QrCode className="h-4 w-4" />,
                  'no-show-desk': <AlertTriangle className="h-4 w-4" />,
                  'team-leads': <Users className="h-4 w-4" />,
                  'captain-assignments': <UserCheck className="h-4 w-4" />,
                  'captain-performance': <BarChart3 className="h-4 w-4" />,
                  'compliance-vault': <ShieldCheck className="h-4 w-4" />,
                  onboarding: <Building2 className="h-4 w-4" />,
                  disputes: <Scale className="h-4 w-4" />,
                  'hotel-feedback': <Building2 className="h-4 w-4" />,
                  'standing-tier': <ShieldCheck className="h-4 w-4" />,
                  'standby-pool': <Users className="h-4 w-4" />,
                  'rapid-callouts': <Bell className="h-4 w-4" />,
                  'confirmation-queue': <CheckCircle2 className="h-4 w-4" />,
                  'standby-zones': <Compass className="h-4 w-4" />,
                  'standby-history': <Clock className="h-4 w-4" />,
                };
                const mapped: AppShellRailItem[] = getVisibleRailModules('AGENCY')
                  .flatMap((mod) =>
                    mod.destinations.map((dest) => {
                      const tabId = dest.legacyTabId;
                      if (!tabId) return null;
                      const icon = agencyIconByTab[tabId];
                      if (!icon) return null;
                      return {
                        id: tabId,
                        label: dest.label,
                        group: mod.group,
                        icon,
                        ...(tabId === 'bookings' ? { badgeCount: bookingsTotal } : {}),
                      } as AppShellRailItem;
                    })
                  )
                  .filter((item): item is AppShellRailItem => item !== null);
                return [
                  ...mapped,
                  { id: 'schedule-calendar', label: 'Confirmed Calendar', group: 'Dispatch', icon: <Calendar className="h-4 w-4" /> },
                  { id: 'standby-replacements', label: 'Swap & Replace', group: 'Dispatch', icon: <RefreshCw className="h-4 w-4" /> },
                  { id: 'quote-builder', label: 'Quote Builder', group: 'Dispatch', icon: <FileText className="h-4 w-4" /> },
                  { id: 'safety-incidents', label: 'On-Site Escalations', group: 'Crew & Supply', icon: <AlertTriangle className="h-4 w-4" /> },
                  { id: 'unified-approvals', label: 'Client Changes', group: 'Dispatch', icon: <CheckCircle2 className="h-4 w-4" /> },
                  ...offlineNavItem.map((it) => ({ ...it, group: 'Dispatch' })),
                ];
              })()
            : [
                { id: 'my-shift', label: 'My Shift', icon: <ClipboardList className="h-4 w-4" /> },
                { id: 'scan-qr', label: 'Scan QR', icon: <QrCode className="h-4 w-4" /> },
                { id: 'earnings', label: 'Earnings', icon: <Wallet className="h-4 w-4" /> },
                { id: 'trust-kyc', label: 'Trust & KYC', icon: <ShieldCheck className="h-4 w-4" /> },
                { id: 'schedule-calendar', label: 'Upcoming Shifts', icon: <Calendar className="h-4 w-4" /> },
                { id: 'safety-incidents', label: 'Safety & SOS', icon: <AlertTriangle className="h-4 w-4" /> },
                { id: 'worker-appeals', label: 'Raise Appeal', icon: <Scale className="h-4 w-4" /> },
                { id: 'worker-appeals-open', label: 'Active Appeals', icon: <CheckCircle2 className="h-4 w-4" /> },
                { id: 'dpdp-privacy', label: 'Privacy Consent', icon: <ShieldCheck className="h-4 w-4" /> },
                ...offlineNavItem,
              ]
      : [
          {
            id: 'bookings',
            label: 'Bookings',
            icon: <ClipboardList className="h-4 w-4" />,
            badgeCount: bookingsTotal,
          },
          ...(user && (user.role === 'BUYER' || user.role === 'ADMIN')
            ? [
                {
                  id: 'create',
                  label: 'New Booking',
                  icon: <Plus className="h-4 w-4" />,
                },
              ]
            : []),
          {
            id: 'detail',
            label: 'Shift & QR Gate',
            icon: <QrCode className="h-4 w-4" />,
          },
          ...offlineNavItem,
        ];

  const batch1RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH1_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch2RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH2_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch3RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH3_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch4RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH4_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch5RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH5_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch6RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH6_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch7RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH7_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch8RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH8_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];

  const batch9RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH9_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];

  const batch10RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH10_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];

  const batch11RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH11_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch12RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH12_WAVE_C_ROLE.get(dest.id) === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch13RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH13_WORKER_RIGHTS_ROLE.get(dest.id) === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const batch14RailItems: AppShellRailItem[] = standalone && user
    ? getVisibleRailModules(user.role).flatMap((mod) =>
        mod.destinations.flatMap((dest) =>
          dest.legacyTabId === dest.id && BATCH14_MOUNTS.get(dest.id)?.role === user.role
            ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="h-4 w-4" /> }]
            : []
        )
      )
    : [];
  const railItems = [...legacyRailItems, ...batch1RailItems, ...batch2RailItems, ...batch3RailItems, ...batch4RailItems, ...batch5RailItems, ...batch6RailItems, ...batch7RailItems, ...batch8RailItems, ...batch9RailItems, ...batch10RailItems, ...batch11RailItems, ...batch12RailItems, ...batch13RailItems, ...batch14RailItems];

  const pendingCatalog = useMemo(
    () => (standalone && user?.role === 'ADMIN' ? getPendingDestinations() : []),
    [standalone, user?.role]
  );
  const rolePendingDestinations = useMemo(
    () =>
      standalone && user && (user.role === 'BUYER' || user.role === 'AGENCY' || user.role === 'WORKER')
        ? getPendingDestinations(user.role)
        : [],
    [standalone, user?.role]
  );

  const effectiveNavId =
    user && railItems.some((item) => item.id === activeNavId)
      ? activeNavId
      : standalone && user
        ? DEFAULT_NAV_BY_ROLE[user.role]
        : 'bookings';

  const batch1Mount = standalone && user && batch1RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH1_MOUNTS.get(effectiveNavId)
    : undefined;

  const batch2Mount = standalone && user && batch2RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH2_MOUNTS.get(effectiveNavId)
    : undefined;

  const batch3Mount = standalone && user && batch3RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH3_MOUNTS.get(effectiveNavId)
    : undefined;

  const batch4Mount = standalone && user && batch4RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH4_MOUNTS.get(effectiveNavId)
    : undefined;
  const batch5Mount = standalone && user && batch5RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH5_MOUNTS.get(effectiveNavId)
    : undefined;
  const batch6Mount = standalone && user && batch6RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH6_MOUNTS.get(effectiveNavId)
    : undefined;
  const batch7Mount = standalone && user && batch7RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH7_MOUNTS.get(effectiveNavId)
    : undefined;
  const batch8Mount = standalone && user && batch8RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH8_MOUNTS.get(effectiveNavId)
    : undefined;
  const batch9Mount = standalone && user && batch9RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH9_MOUNTS.get(effectiveNavId)
    : undefined;
  const batch10Mount = standalone && user && batch10RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH10_MOUNTS.get(effectiveNavId)
    : undefined;
  const batch13Mount = standalone && user && batch13RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH13_WORKER_RIGHTS_ROLE.get(effectiveNavId)
    : undefined;
  const batch12Mount = standalone && user && batch12RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH12_WAVE_C_ROLE.get(effectiveNavId)
    : undefined;
  const batch11Mount = standalone && user && batch11RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH11_MOUNTS.get(effectiveNavId)
    : undefined;
  const batch14Mount = standalone && user && batch14RailItems.some((item) => item.id === effectiveNavId)
    ? BATCH14_MOUNTS.get(effectiveNavId)
    : undefined;

  const toShortDockLabel = (label: string) =>
    label === 'Shift & QR Gate' || label === 'Roster & QR Gate' || label === 'QR & Sign-Off'
      ? 'QR Gate'
      : label === 'Offline Queue'
        ? 'Queue'
        : label === 'New Booking'
          ? 'New'
          : label === 'Hotel Home' || label === 'Agency Home' || label === 'Command'
            ? 'Home'
            : label === 'Trust & KYC'
              ? 'KYC'
              : label;

  const explicitDockSpec = standalone && user ? getMobileDockItems(user.role) : [];
  const railItemById = new Map(railItems.map((item) => [item.id, item]));
  const explicitPrimarySpecs = explicitDockSpec.filter((spec) => !spec.isMore);
  const explicitHasMore = explicitDockSpec.some((spec) => spec.isMore);

  const dockPrimaryItems: AppShellRailItem[] =
    standalone && user && explicitPrimarySpecs.length > 0
      ? explicitPrimarySpecs
          .map((spec) => {
            const matched = railItemById.get(spec.targetNavId);
            if (!matched) return null;
            return { ...matched, label: spec.label };
          })
          .filter((item): item is AppShellRailItem => item !== null)
      : railItems.length > 4
        ? railItems.slice(0, 4)
        : railItems;

  const dockPrimaryIdSet = new Set(dockPrimaryItems.map((item) => item.id));
  const dockOverflowItems = railItems.filter((item) => !dockPrimaryIdSet.has(item.id));
  const hasOverflowDockItems =
    standalone && user && explicitPrimarySpecs.length > 0
      ? explicitHasMore && dockOverflowItems.length > 0
      : dockOverflowItems.length > 0;
  const isOverflowActive = dockOverflowItems.some((item) => item.id === effectiveNavId);
  const closeMoreDrawer = () => {
    setMoreDrawerOpen(false);
    moreTriggerRef.current?.focus();
  };
  useEffect(() => {
    if (moreDrawerOpen && hasOverflowDockItems) moreCloseRef.current?.focus();
  }, [moreDrawerOpen, hasOverflowDockItems]);

  const isWorkerStandalone = Boolean(standalone && user?.role === 'WORKER');
  const dockItems: MobileBottomDockItem[] = [
    ...dockPrimaryItems.map((item) => ({
      id: item.id,
      label: standalone && user && explicitPrimarySpecs.length > 0 ? item.label : toShortDockLabel(item.label),
      icon: item.icon ?? <ClipboardList className="h-4 w-4" />,
      badgeCount: item.badgeCount,
      disabled: item.disabled,
    })),
    ...(isWorkerStandalone && !hasOverflowDockItems
      ? [
          {
            id: '__signout__',
            label: t('auth.signOut'),
            icon: <LogOut className="h-4 w-4" />,
          },
        ]
      : []),
    ...(hasOverflowDockItems
      ? [
          {
            id: '__more__',
            label: 'More',
            ariaExpanded: moreDrawerOpen,
            ariaControls: moreDrawerId,
            buttonRef: moreTriggerRef,
            icon: <Menu className="h-4 w-4" />,
            badgeCount: dockOverflowItems.reduce((sum, item) => sum + (item.badgeCount ?? 0), 0) || undefined,
          },
        ]
      : []),
  ];

  const handleShellNavSelect = (id: string) => {
    if (id === '__signout__') {
      void handleLogout();
      return;
    }
    if (id === '__more__') {
      if (!hasOverflowDockItems) return;
      if (moreDrawerOpen) closeMoreDrawer();
      else setMoreDrawerOpen(true);
      return;
    }
    setActiveNavId(id);
    setMoreDrawerOpen(false);
    setComingSoonDrawerOpen(false);
    if (id !== 'roadmap-browser') {
      setSelectedPendingDest(null);
      setWaveCDeepLinkId(null);
    }
    if (typeof document === 'undefined') return;
    if (id === 'create' || id === 'detail' || id === 'offline' || id === 'bookings') {
      const targetId =
        id === 'create'
          ? 'new-booking-title'
          : id === 'detail'
            ? 'live-booking-detail-section'
            : id === 'offline'
              ? 'live-offline-queue-section'
              : 'booking-search';
      requestAnimationFrame(() => {
        const el = document.getElementById(targetId);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    } else if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const renderHintButtons = (compact = false) => (
    <div className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] overflow-hidden">
      {PILOT_HINTS.map((hint) => {
        const isHighlighted =
          (initialRoleHint ? hint.role === initialRoleHint : isAdminDeepLink && hint.role === 'ADMIN') &&
          hint.tenantLabel === 'Tenant A';
        return (
          <button
            key={`${hint.email}-${hint.role}`}
            type="button"
            onClick={() => {
              sessionGuardRef.current.invalidate();
              setEmail(hint.email);
              setRole(hint.role);
              setTenantId('');
              setApiError(null);
              setLoginLoading(false);
            }}
            className={`ao-focus w-full min-h-11 text-left ${compact ? 'px-3 py-2' : 'px-3.5 py-2.5'} flex items-center justify-between gap-3 transition-colors ${
              isHighlighted
                ? 'bg-[var(--ao-petrol-tint)] hover:bg-[var(--ao-hover-tint)]'
                : 'bg-[var(--ao-surface)] hover:bg-[var(--ao-hover-tint)]'
            }`}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--ao-ink)] truncate">{hint.label}</div>
              <div className="text-xs ao-tabular text-[var(--ao-muted)] truncate">{hint.email}</div>
            </div>
            <div className="text-right shrink-0">
              <StatusPill tone={isHighlighted ? 'petrol' : 'neutral'} label={hint.role} showDot={false} mono />
              <div className="text-xs text-[var(--ao-muted)] mt-0.5">{hint.tenantLabel}</div>
            </div>
          </button>
        );
      })}
    </div>
  );

  const renderLoginFields = () => (
    <>
      <div className="space-y-1.5">
        <label htmlFor="product-email" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
          {t('auth.email')}
        </label>
        <input
          ref={loginEmailInputRef}
          id="product-email"
          type="email"
          required
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="ao-focus w-full min-h-11 px-3 text-sm border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="product-role" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
          {t('auth.role')}
        </label>
        <select
          id="product-role"
          value={role}
          onChange={(e) => handleRoleSwitch(e.target.value as UserRole)}
          className="ao-focus w-full min-h-11 px-3 text-sm border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
        >
          <option value="BUYER">{t('auth.role.BUYER')}</option>
          <option value="AGENCY">{t('auth.role.AGENCY')}</option>
          <option value="WORKER">{t('auth.role.WORKER')}</option>
          <option value="ADMIN">{t('auth.role.ADMIN')}</option>
        </select>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="product-tenant-id" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
          {t('auth.tenantId')}
        </label>
        <input
          ref={tenantInputRef}
          id="product-tenant-id"
          type="text"
          autoComplete="organization"
          value={tenantId}
          onChange={(e) => setTenantId(e.target.value)}
          placeholder={t('shell.placeholder.tenantOptional')}
          className="ao-focus w-full min-h-11 px-3 text-xs ao-tabular border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]"
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="product-password" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
          {t('auth.password')}
        </label>
        <input
          id="product-password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('shell.placeholder.password')}
          className="ao-focus w-full min-h-11 px-3 text-sm border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]"
        />
      </div>
      {standalone && apiError?.status === 429 && (
        <div data-testid="login-lockout-banner" className="space-y-2">
          <RateLimitBanner retryAfterSec={cooldownSeconds > 0 ? cooldownSeconds : apiError.retryAfterSec} />
          <OtpCooldownTimer secondsRemaining={cooldownSeconds} />
        </div>
      )}
      {cooldownSeconds > 0 && apiError?.status !== 429 && (
        <OtpCooldownTimer secondsRemaining={cooldownSeconds} />
      )}
      <Button
        type="submit"
        variant="primary"
        fullWidth
        loading={loginLoading}
        disabled={!online || cooldownSeconds > 0}
      >
        {loginLoading
          ? t('auth.signingIn')
          : cooldownSeconds > 0
            ? `Wait ${cooldownSeconds}s`
            : t('auth.signIn')}
      </Button>
    </>
  );

  const MainContainer = standalone ? 'main' : 'div';
  const workerAssignmentUnknown = !detail?.assignments[0] && (
    !online || !lastSyncedAt || loadingList || loadingDetail || Boolean(apiError) || bookingsTotal !== 0
  );
  const workerAssignmentMessage = workerAssignmentUnknown
    ? (loadingList || loadingDetail ? t('shell.loading.generic') : t('shell.worker.assignmentUnavailable'))
    : t('myShift.noActiveShift');

  return (
    <div className={standalone ? 'min-h-screen flex flex-col bg-[var(--ao-canvas)] text-[var(--ao-ink)]' : 'space-y-6'}>
      {standalone && !user ? (
        <header className="w-full max-w-[1320px] mx-auto px-4 sm:px-6 pt-4 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onNavigate?.('/')}
            className="ao-focus inline-flex items-center gap-2 min-h-11 text-base font-bold tracking-tight text-[var(--ao-ink)] rounded-[var(--ao-radius-sm)]"
          >
            <BrandMonogram size={28} title="" />
            <span>AtithiOps</span>
          </button>
          <LanguageSelectorPill
            value={locale}
            onChange={setLang}
            groupLabel={t('app.langSelectorLabel')}
          />
        </header>
      ) : (
        <>
          {standalone && user && user.role === 'WORKER' && (
            <header
              data-testid="worker-mobile-header"
              className="md:hidden sticky top-0 z-[var(--ao-z-header)] flex items-center justify-between gap-2 px-3 py-1.5 bg-[var(--ao-surface)] border-b border-[var(--ao-border)]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <BrandMonogram size={26} tone="petrol" title="" />
                <span className="text-sm font-bold tracking-tight text-[var(--ao-ink)] truncate">
                  AtithiOps
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  role="status"
                  title={online ? (lastSyncedAt ? `Synced ${lastSyncedAt}` : 'Online') : 'Offline'}
                  aria-label={online ? 'Online and synced' : 'Offline'}
                  className="inline-flex items-center justify-center min-h-11 px-1.5"
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      online && !apiError ? 'bg-[var(--ao-success-fg)]' : 'bg-[var(--ao-warn-fg)]'
                    }`}
                  />
                </span>
                <button
                  type="button"
                  data-testid="worker-mobile-bell"
                  onClick={() => {
                    setNotifOpen(true);
                    if (token) void loadNotifications(token, false);
                  }}
                  aria-label={notifUnread > 0 ? t('shell.notif.bellUnread').replace('{count}', String(notifUnread)) : t('shell.notif.title')}
                  className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 px-2 gap-1 rounded-[var(--ao-radius-md)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal-soft)]"
                >
                  <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {notifUnread > 0 && (
                    <span className="px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded-full bg-[var(--ao-petrol)] text-[var(--ao-inverse)]">
                      {notifUnread}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  data-testid="worker-mobile-sessions"
                  onClick={() => setSessionsDrawerOpen(true)}
                  aria-label={t('shell.sessions.title')}
                  className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 px-2 rounded-[var(--ao-radius-md)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal-soft)]"
                >
                  <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              </div>
            </header>
          )}
          <div className={standalone && user && user.role === 'WORKER' ? 'hidden md:flex flex-col' : ''}>
          <TopAppBar
            eyebrow={
              standalone && user
                ? ROLE_WORKSPACE_EYEBROW[user.role]
                : isAdminDeepLink
                  ? 'AtithiOps HQ · Operator Command'
                  : `Live Workspace · ${pilotCity.name} (${pilotCity.code})`
            }
            title={
              standalone && user
                ? user.displayName
                : 'Banquet Reconciliation Lite — Live App (/api/v1)'
            }
            subtitle={
              standalone && user
                ? `${pilotCity.name} · ${pilotCity.currency} · ${pilotCity.timezone}`
                : `Audience: ${audience} · Persistence: ${persistenceMode} · ${pilotCity.currency} · ${pilotCity.timezone}`
            }
            roleBadge={
              <StatusPill
                tone={user ? 'petrol' : isAdminDeepLink ? 'warn' : 'neutral'}
                label={user ? (standalone ? user.role : `ROLE: ${user.role}`) : isAdminDeepLink ? 'ADMIN HQ' : 'SIGN IN'}
                mono
              />
            }
            leadingAction={<BrandMonogram size={32} tone={isAdminDeepLink || (standalone && user?.role === 'ADMIN') ? 'brass' : 'petrol'} title="" />}
            secondaryActions={
              <div className="hidden sm:flex flex-wrap items-center gap-2">
                {standalone && user && (
                  <>
                    <button
                      type="button"
                      data-testid="cmd-palette-trigger"
                      onClick={() => setCmdPaletteOpen(true)}
                      aria-label="⌘K — Search commands (Cmd+K)"
                      title="Search (Cmd+K / Ctrl+K)"
                      className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 px-2.5 gap-1.5 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-xs text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal-soft)] hover:text-[var(--ao-ink)]"
                    >
                      <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="font-mono text-[11px]">⌘K</span>
                    </button>
                    <button
                      type="button"
                      data-testid="notifications-bell-trigger"
                      onClick={() => {
                        setNotifOpen(true);
                        if (token) void loadNotifications(token, false);
                      }}
                      aria-label={notifUnread > 0 ? t('shell.notif.bellUnread').replace('{count}', String(notifUnread)) : t('shell.notif.title')}
                      className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 px-2.5 gap-1 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal-soft)] hover:text-[var(--ao-ink)]"
                    >
                      <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {notifUnread > 0 && (
                        <span className="px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded-full bg-[var(--ao-petrol)] text-[var(--ao-inverse)]">
                          {notifUnread}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid="active-sessions-trigger"
                      onClick={() => setSessionsDrawerOpen(true)}
                      aria-label="Active sessions"
                      title="Active sessions & devices"
                      className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 px-2.5 gap-1.5 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-xs text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal-soft)] hover:text-[var(--ao-ink)]"
                    >
                      <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="hidden lg:inline">Sessions</span>
                    </button>
                  </>
                )}
                <LanguageSelectorPill
                  value={locale}
                  onChange={setLang}
                  groupLabel={t('app.langSelectorLabel')}
                />
                {user && lastSyncedAt && (
                  <StaleDataChip
                    lastSyncedLabel={lastSyncedAt}
                    isOffline={!online}
                    hasError={Boolean(apiError)}
                    onRefresh={() => {
                      void loadBookings();
                      if (selectedId) void loadBookingDetail(selectedId);
                    }}
                  />
                )}
              </div>
            }
            primaryAction={
              user ? (
                <Button
                  variant="secondary"
                  onClick={handleLogout}
                  disabled={actionBusy}
                  leftIcon={<LogOut className="h-3.5 w-3.5" aria-hidden="true" />}
                  className="text-xs"
                >
                  {t('auth.signOut')}
                </Button>
              ) : undefined
            }
            className={
              standalone
                ? 'bg-[var(--ao-surface)] border-b border-[var(--ao-border)]'
                : 'rounded-[var(--ao-radius-card)] border shadow-[var(--ao-elevation-1)]'
            }
          />
          </div>
          {user && user.role !== 'WORKER' && (
            <div className="sm:hidden flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-[var(--ao-surface)] border-b border-[var(--ao-border)]">
              <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                {standalone && (
                  <>
                    <button
                      type="button"
                      onClick={() => setCmdPaletteOpen(true)}
                      aria-label="Search commands"
                      className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal-soft)]"
                    >
                      <Search className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(true);
                        if (token) void loadNotifications(token, false);
                      }}
                      aria-label={notifUnread > 0 ? t('shell.notif.bellUnread').replace('{count}', String(notifUnread)) : t('shell.notif.title')}
                      className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 px-2 gap-1 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal-soft)]"
                    >
                      <Bell className="h-4 w-4" aria-hidden="true" />
                      {notifUnread > 0 && (
                        <span className="text-[11px] font-mono font-semibold text-[var(--ao-petrol)]">
                          {notifUnread}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid="mobile-active-sessions-trigger"
                      onClick={() => setSessionsDrawerOpen(true)}
                      aria-label="Active sessions"
                      className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 px-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal-soft)]"
                    >
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </>
                )}
                <LanguageSelectorPill
                  value={locale}
                  onChange={setLang}
                  groupLabel={t('app.langSelectorLabel')}
                />
              </div>
              {lastSyncedAt && (
                <StaleDataChip
                  lastSyncedLabel={lastSyncedAt}
                  isOffline={!online}
                  hasError={Boolean(apiError)}
                  onRefresh={() => {
                    void loadBookings();
                    if (selectedId) void loadBookingDetail(selectedId);
                  }}
                />
              )}
            </div>
          )}
        </>
      )}

      <MainContainer
        className={
          standalone
            ? user
              ? 'flex-1 w-full flex flex-col'
              : 'flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 py-6 space-y-6'
            : 'space-y-6'
        }
      >

      {!online && <OfflineBanner message={t('state.offline.title')} />}
      {/* P1-09A: Never expose a previous user's draft title or Restore action before authentication */}
      {user &&
        preservedDraft &&
        shouldPreserveDraftForIdentity(preservedDraft.owner, {
          userId: user.sub,
          tenantId: user.tenantId,
        }) && (
          <SessionExpiryDraftBar
            draftLabel={preservedDraft.draft.title || 'unsaved booking draft'}
            onRestore={() => {
              setNewTitle(preservedDraft.draft.title);
              setNewRoleCode(preservedDraft.draft.roleCode);
              setNewHeadcount(preservedDraft.draft.headcount);
              setNewStartsAt(preservedDraft.draft.startsAt);
              setNewEndsAt(preservedDraft.draft.endsAt);
              setBookingIdemKey(preservedDraft.draft.idempotencyKey);
              setPreservedDraft(null);
            }}
            onDiscard={() => {
              setPreservedDraft(null);
              resetDrafts();
            }}
          />
        )}
      {partialSuccess && (
        <PartialSuccessPanel
          succeededCount={partialSuccess.succeededCount}
          failedCount={partialSuccess.failedCount}
          summary={partialSuccess.summary}
          onRetryFailed={() => {
            const targetId = partialSuccess.retryBookingId;
            setPartialSuccess(null);
            void loadBookings();
            if (targetId) void loadBookingDetail(targetId);
          }}
        />
      )}
      {toast && (
        <div className="fixed bottom-20 md:bottom-4 right-0 z-50 w-full max-w-sm p-4">
          <SuccessToast message={toast} onDismiss={() => setToast(null)} />
        </div>
      )}
      {renderApiError()}

      {!user ? (
        standalone ? (
          <div className="max-w-md mx-auto py-6 space-y-5">
            <form
              onSubmit={handleLogin}
              className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] shadow-[var(--ao-elevation-2)] p-6 space-y-4"
            >
              <div className="text-center space-y-2 pb-1">
                <BrandMonogram size={40} tone={initialRoleHint === 'ADMIN' || isAdminDeepLink ? 'brass' : 'petrol'} title="" />
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--ao-ink)]">
                  {t('auth.title')}
                </h1>
                <p className="text-xs text-[var(--ao-ink-soft)]">
                  {initialRoleHint === 'ADMIN' || isAdminDeepLink
                    ? 'Operator command sign-in (ADMIN).'
                    : 'Role-isolated workspace for hotels, agencies, and shift crews.'}
                </p>
              </div>
              {renderLoginFields()}
              <details data-testid="login-otp-sandbox-toggle" className="pt-2 border-t border-[var(--ao-border)]">
                <summary className="ao-focus cursor-pointer text-xs font-medium text-[var(--ao-petrol)] hover:text-[var(--ao-ink)] min-h-11 flex items-center rounded-[var(--ao-radius-sm)]">
                  Phone OTP verification
                </summary>
                <div className="pt-2 space-y-2.5">
                  <p className="text-xs text-[var(--ao-muted)]">
                    SMS verification unavailable. Sign in with your password.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="tel"
                      value={otpDest}
                      onChange={(e) => setOtpDest(e.target.value)}
                      placeholder={t('shell.placeholder.phoneSample')}
                      aria-label="Phone number"
                      className="ao-focus flex-1 min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      loading={otpBusy && !otpChallengeId}
                      disabled={otpBusy || otpCooldownSec > 0 || !online}
                      onClick={() => void handleRequestOtp()}
                    >
                      {otpCooldownSec > 0 ? `${otpCooldownSec}s` : 'Send OTP'}
                    </Button>
                  </div>
                  {otpChallengeId && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder={t('shell.placeholder.otpFor').replace('{dest}', otpMaskedDest ?? t('shell.placeholder.phoneFallback'))}
                        aria-label="OTP verification code"
                        className="ao-focus flex-1 min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        loading={otpBusy}
                        disabled={otpBusy || !online}
                        onClick={() => void handleVerifyOtp()}
                      >
                        Verify OTP
                      </Button>
                    </div>
                  )}
                  {otpCooldownSec > 0 && <OtpCooldownTimer secondsRemaining={otpCooldownSec} />}
                  {otpError && (
                    <p role="alert" className="text-xs text-[var(--ao-danger-fg)]">
                      {otpError}
                    </p>
                  )}
                  {otpMsg && (
                    <p role="status" className={`text-xs ${otpVerified ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-ink-soft)]'}`}>
                      {otpMsg}
                    </p>
                  )}
                </div>
              </details>
              <details className="pt-2 border-t border-[var(--ao-border)]">
                <summary className="ao-focus cursor-pointer text-xs font-medium text-[var(--ao-muted)] hover:text-[var(--ao-ink)] min-h-11 flex items-center rounded-[var(--ao-radius-sm)]">
                  Demo accounts (local sandbox)
                </summary>
                <div className="pt-2 space-y-2">
                  <p className="text-xs text-[var(--ao-muted)]">
                    Select an account to autofill email and role. Passwords are never stored or prefilled.
                  </p>
                  {renderHintButtons(true)}
                </div>
              </details>
            </form>
            <div className="flex items-center gap-3 text-xs text-[var(--ao-muted)] px-1">
              <button
                type="button"
                onClick={() => onNavigate?.('/')}
                className="ao-focus min-h-11 px-1 hover:text-[var(--ao-ink)] underline rounded-[var(--ao-radius-sm)]"
              >
                ← Back to home
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={handleLogin}
              className="lg:col-span-6 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] shadow-[var(--ao-elevation-2)] p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <h2 className="text-base font-semibold text-[var(--ao-ink)]">{t('auth.title')}</h2>
              </div>
              <p className="text-xs text-[var(--ao-ink-soft)]">
                {t('auth.subtitle')}
              </p>
              {renderLoginFields()}
            </form>

            <SurfaceCard as="section" elevation={1} padding="md" className="lg:col-span-6 space-y-3">
              <h2 className="text-sm font-semibold text-[var(--ao-ink)]">Synthetic Pilot Account Hints</h2>
              <p className="text-xs text-[var(--ao-muted)]">
                Select a synthetic account to autofill email and role. Account passwords are never stored, exposed, or prefilled in the browser.
              </p>
              {renderHintButtons(false)}
            </SurfaceCard>
          </div>
        )
      ) : (
        <div className={standalone ? 'flex flex-col lg:flex-row flex-1 items-stretch' : 'flex flex-col lg:flex-row gap-6 items-start'}>
          <div
            className={
              standalone
                ? 'hidden lg:flex sticky top-0 self-start h-screen max-h-screen bg-[var(--ao-surface)]'
                : 'hidden lg:flex sticky top-0 self-start rounded-[var(--ao-radius-card)] overflow-hidden border border-[var(--ao-border)] shadow-[var(--ao-elevation-1)]'
            }
          >
            <AppShellRail
              roleLabel={`${user.role} Workspace`}
              items={railItems}
              activeId={effectiveNavId}
              onSelect={handleShellNavSelect}
              ariaLabel="Live workspace navigation"
              collapsible={standalone}
              footerSlot={
                <div className="space-y-2">
                  <div className="space-y-1">
                    <div className="font-semibold text-[var(--ao-ink)] truncate">{user.displayName}</div>
                    <div className="font-mono text-[11px] text-[var(--ao-muted)] truncate">
                      Tenant: {user.tenantId}
                    </div>
                  </div>
                  {standalone && (user.role === 'BUYER' || user.role === 'AGENCY') && rolePendingDestinations.length > 0 && (
                    <button
                      type="button"
                      data-testid="rail-coming-soon-btn"
                      onClick={() => setComingSoonDrawerOpen(true)}
                      className="ao-focus w-full min-h-11 px-2.5 py-2 flex items-center justify-between gap-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-xs font-medium text-[var(--ao-ink-soft)] hover:bg-[var(--ao-hover-tint)] hover:text-[var(--ao-ink)]"
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        <Compass className="h-3.5 w-3.5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                        <span>{t('shell.more.comingSoon')}</span>
                      </span>
                      <StatusPill tone="neutral" label={`${rolePendingDestinations.length}`} mono showDot={false} />
                    </button>
                  )}
                </div>
              }
            />
          </div>
          <div className={standalone ? 'flex-1 min-w-0 w-full px-3 py-3 sm:p-5 space-y-5' : 'flex-1 min-w-0 w-full space-y-6'}>
          {isWorkerStandalone && (
            <WorkerMobileNavigationSheet
              key={`${user.tenantId}:${user.sub}:${user.role}`}
              surface={user.role}
              railItems={railItems}
              activeNavId={selectedPendingDest ? selectedPendingDest.legacyTabId ?? '' : effectiveNavId}
              label={t('nav.primaryLabel')}
              onSelect={handleShellNavSelect}
            />
          )}
          {!standalone && (
            <SurfaceCard elevation={1} padding="sm" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <UserCheck className="h-5 w-5 text-[var(--ao-success-fg)] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[var(--ao-ink)] truncate">{user.displayName}</div>
                  <div className="text-xs ao-tabular text-[var(--ao-muted)] truncate">
                    sub: {user.sub} · tenant: {user.tenantId}
                  </div>
                </div>
              </div>
              <StatusPill
                tone="petrol"
                label={`ROLE: ${user.role}`}
                mono
                className="shrink-0 self-start sm:self-center"
              />
            </SurfaceCard>
          )}

          {/* P1-OFFLINE-02: Owner-Scoped Pending Offline Actions Recovery Panel */}
          {(pendingOfflineActions.length > 0 || expiredOfflineActions.length > 0) && (
            <section
              id="live-offline-queue-section"
              role="region"
              aria-label="Pending offline QR actions recovery"
              className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-lg)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[var(--ao-warn-fg)]">
                  Pending Offline Actions ({pendingOfflineActions.length} ready · {expiredOfflineActions.length} expired)
                </h2>
                <Button
                  variant="secondary"
                  onClick={() => void refreshOfflineQueue({ userId: user.sub, tenantId: user.tenantId })}
                  className="text-xs border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)]"
                >
                  Refresh Queue
                </Button>
              </div>
              <p className="text-xs text-[var(--ao-warn-fg)]">
                Queued scans stay unverified until accepted online by <code>/api/v1/assignments/:id/clock</code> with their stored idempotency key.
              </p>
              {pendingOfflineActions.length > 0 && (
                <div className="space-y-2">
                  {pendingOfflineActions.map((item) => {
                    const isAmbiguous = item.status === 'AMBIGUOUS_USED';
                    return (
                      <div
                        key={item.idempotencyKey}
                        className={`bg-[var(--ao-surface)] border rounded-[var(--ao-radius-md)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                          isAmbiguous ? 'border-[var(--ao-petrol-border)]' : 'border-[var(--ao-warn-border)]'
                        }`}
                      >
                        <div className="text-xs space-y-0.5 min-w-0">
                          <div className="ao-tabular font-semibold text-[var(--ao-ink)] flex flex-wrap items-center gap-1.5">
                            <span>
                              {item.action} · assignment {item.assignmentId.slice(0, 12)}
                            </span>
                            {isAmbiguous && (
                              <StatusPill
                                tone="petrol"
                                label="Already used / verify attendance status"
                                showDot={false}
                              />
                            )}
                          </div>
                          <div className="text-[11px] ao-tabular text-[var(--ao-muted)] truncate">
                            jti: {item.jti.slice(0, 10)} · key: {item.idempotencyKey} · expires{' '}
                            {new Date(item.expiresAt).toLocaleTimeString()}
                          </div>
                        </div>
                        <div className="flex gap-2 shrink-0">
                          <Button
                            variant="primary"
                            disabled={!online || retryingOfflineKey === item.idempotencyKey}
                            onClick={() => void handleRetryOfflineAction(item)}
                            className="text-xs"
                          >
                            {retryingOfflineKey === item.idempotencyKey ? 'Syncing…' : 'Retry Online'}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => void handleDiscardOfflineAction(item)}
                            className="text-xs text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)]"
                          >
                            Discard
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {expiredOfflineActions.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[var(--ao-warn-border)]">
                  <p className="text-[11px] font-semibold text-[var(--ao-danger-fg)]">
                    Expired / Rejected Queued Items (cannot be synced — discard and mint fresh QR)
                  </p>
                  {expiredOfflineActions.map((item) => (
                    <div
                      key={item.idempotencyKey}
                      className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="text-xs ao-tabular text-[var(--ao-danger-fg)] truncate">
                        {item.status === 'FAILED_EXPIRED' ? 'REJECTED' : 'EXPIRED'} {item.action} ·{' '}
                        {item.assignmentId.slice(0, 12)} · jti {item.jti.slice(0, 10)}
                        {item.lastErrorCode ? ` (${item.lastErrorCode})` : ''}
                      </div>
                      <Button
                        variant="secondary"
                        onClick={() => void handleDiscardOfflineAction(item)}
                        className="text-xs text-[var(--ao-danger-fg)] border-[var(--ao-danger-border)] shrink-0"
                      >
                        Discard
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {standalone && user.role === 'BUYER' && (() => {
            const buyerDestById = new Map(
              getVisibleRailModules('BUYER')
                .flatMap((mod) => mod.destinations)
                .map((dest) => [dest.id, dest])
            );
            const quickJumpTabs = ['detail', 'ot-corrections', 'invoices-gst', 'disputes'] as const;
            const quickJumps = quickJumpTabs
              .map((tabId) => {
                const destId = resolveLegacyTabToDestinationId('BUYER', tabId);
                const dest = destId ? buyerDestById.get(destId) : undefined;
                if (!dest || !dest.legacyTabId) return null;
                return { tabId: dest.legacyTabId, label: dest.label };
              })
              .filter((item): item is { tabId: string; label: string } => item !== null);
            const activeBooking = detail?.booking ?? null;
            const statusTone =
              activeBooking?.status === 'CLOSED'
                ? 'success'
                : activeBooking?.status === 'CANCELLED'
                  ? 'danger'
                  : activeBooking?.status === 'ALLOCATED' || activeBooking?.status === 'OPEN'
                    ? 'petrol'
                    : 'neutral';
            return (
              <div
                data-testid="buyer-event-context-bar"
                className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-[11px] font-semibold uppercase text-[var(--ao-muted)]">
                    Event Context
                  </span>
                  {activeBooking ? (
                    <>
                      <span
                        data-testid="buyer-event-context-title"
                        className="text-sm font-semibold text-[var(--ao-ink)] truncate"
                      >
                        {activeBooking.title}
                      </span>
                      <StatusPill tone={statusTone} label={activeBooking.status} mono showDot={false} />
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-testid="buyer-event-context-empty"
                        className="text-xs font-medium text-[var(--ao-ink-soft)]"
                      >
                        Select an event
                      </span>
                      <button
                        type="button"
                        onClick={() => handleShellNavSelect('bookings')}
                        className="ao-focus min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-tonal-soft)] text-xs font-medium text-[var(--ao-ink)] hover:bg-[var(--ao-hover-tint)]"
                      >
                        Bookings
                      </button>
                    </div>
                  )}
                </div>
                <nav
                  aria-label="Event context quick jumps"
                  className="flex flex-wrap items-center gap-2"
                >
                  {quickJumps.map((jump) => {
                    const isActive = effectiveNavId === jump.tabId;
                    return (
                      <button
                        key={jump.tabId}
                        type="button"
                        data-testid={`buyer-ctx-jump-${jump.tabId}`}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => handleShellNavSelect(jump.tabId)}
                        className={`ao-focus min-h-11 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium transition-colors ${
                          isActive
                            ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                            : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                        }`}
                      >
                        {jump.label}
                      </button>
                    );
                  })}
                </nav>
              </div>
            );
          })()}

          {standalone && selectedPendingDest && (user.role !== 'ADMIN' || selectedPendingDest.surface === user.role || resolveGm25Entry(selectedPendingDest.id)?.surface === user.role) ? (() => {
            const LazyUnifiedDestinationPanel = getLazyHubComponent(selectedPendingDest.id);
            const resetToOverview = () => {
              setSelectedPendingDest(null);
              setWaveCDeepLinkId(null);
              handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role]);
            };
            if (selectedPendingDest.surface === user.role && (selectedPendingDest.deliveryStatus === 'NOT_AVAILABLE' || selectedPendingDest.deliveryStatus === 'STATIC_LOCAL' || waveCDeepLinkId === selectedPendingDest.id)) {
              const resetKey = `${user.tenantId}:${user.sub}:${user.role}:wave-c:${selectedPendingDest.id}`;
              return <LazyDestinationErrorBoundary resetKey={resetKey} onBack={resetToOverview} backLabel={t('shell.error.backToOverview')} fallbackMessage={t('shell.error.failedToLoad')}><Suspense fallback={<div role="status">{t('shell.loading.generic')}</div>}><LazyWaveCDestinationRoute key={resetKey} navKey={'wave-c:'+selectedPendingDest.id} surface={user.role} onBack={resetToOverview} draftPrincipal={{tenantId:user.tenantId,userId:user.sub,role:user.role}} sessionsPanel={['buyer.settings.sessions','agency.settings.sessions','worker.account.devices'].includes(selectedPendingDest.id)?<LazyActiveSessionsPanel authToken={token} authUser={user} onCurrentSessionRevoked={handleCurrentSessionRevoked}/>:undefined}/></Suspense></LazyDestinationErrorBoundary>;
            }
            if (resolveGm25Entry(selectedPendingDest.id)?.surface === user.role) {
              const resetKey = `${user.tenantId}:${user.sub}:${user.role}:${selectedPendingDest.id}`;
              return (
                <LazyDestinationErrorBoundary resetKey={resetKey} onBack={resetToOverview} backLabel={t('shell.error.backToOverview')} fallbackMessage={t('shell.error.failedToLoad')}>
                  <Suspense fallback={<div role="status">{t('shell.loading.generic')}</div>}>
                    <LazyGm25AuthenticatedRoute key={resetKey} destinationId={selectedPendingDest.id} authToken={token} authUser={user} onBack={resetToOverview} />
                  </Suspense>
                </LazyDestinationErrorBoundary>
              );
            }
            if (LazyUnifiedDestinationPanel && selectedPendingDest.surface === user.role) {
              return (
                <LazyDestinationErrorBoundary
                  resetKey={selectedPendingDest.id}
                  onBack={resetToOverview}
                  backLabel={t('shell.error.backToOverview')}
                  fallbackMessage={t('shell.error.failedToLoad')}
                >
                  <Suspense fallback={<div role="status">{t('shell.loading.generic')}</div>}>
                    <LazyUnifiedDestinationPanel authToken={token} authUser={user} />
                  </Suspense>
                </LazyDestinationErrorBoundary>
              );
            }
            return renderLazyPanel(
              <LazyPendingDestinationBlueprint
                destination={selectedPendingDest}
                onBackToOverview={resetToOverview}
              />,
              t('shell.loading.generic')
            );
          })() : (
            <>
          {batch1Mount && batch1Mount.role === user.role && (
            <div data-testid="batch1-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch1Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch2Mount && batch2Mount.role === user.role && (
            <div data-testid="batch2-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch2Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch3Mount && batch3Mount.role === user.role && (
            <div data-testid="batch3-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch3Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch4Mount && batch4Mount.role === user.role && (
            <div data-testid="batch4-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch4Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch5Mount && batch5Mount.role === user.role && (
            <div data-testid="batch5-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch5Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch6Mount && batch6Mount.role === user.role && (
            <div data-testid="batch6-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch6Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch7Mount && batch7Mount.role === user.role && (
            <div data-testid="batch7-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch7Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch8Mount && batch8Mount.role === user.role && (
            <div data-testid="batch8-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch8Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch9Mount && batch9Mount.role === user.role && (
            <div data-testid="batch9-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch9Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch10Mount && batch10Mount.role === user.role && (
            <div data-testid="batch10-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch10Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch13Mount && batch13Mount === user.role && (
            <div data-testid="batch13-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  <LazyV4ExtWorkerRightsPanel authToken={token} authUser={user} onCurrentSessionRevoked={handleCurrentSessionRevoked} initialTab={BATCH13_WORKER_RIGHTS_TAB.get(effectiveNavId) ?? 'rights'} />
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch12Mount && batch12Mount === user.role && (
            <div data-testid="batch12-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  <LazyWaveCDestinationRoute
                    key={`${user.tenantId}:${user.sub}:${user.role}:wave-c:${effectiveNavId}`}
                    navKey={'wave-c:' + effectiveNavId}
                    surface={user.role}
                    onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                    draftPrincipal={{tenantId: user.tenantId, userId: user.sub, role: user.role}}
                  />
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch11Mount && batch11Mount.role === user.role && (
            <div data-testid="batch11-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch11Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {batch14Mount && batch14Mount.role === user.role && (
            <div data-testid="batch14-live-destination" data-destination-id={effectiveNavId}
              className="min-w-0 max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] [&_form_div]:min-w-0 [&_input]:min-w-0 [&_input]:min-h-11 [&_select]:min-w-0 [&_select]:min-h-11 [&_textarea]:max-w-full [&_textarea]:min-w-0 [&_textarea]:min-h-11 [&_summary]:min-h-11 [&_input]:max-w-full [&_select]:max-w-full [&_[role=tab]]:max-w-full [&_[role=tab]]:whitespace-normal">
              <LazyDestinationErrorBoundary
                key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`}
                resetKey={effectiveNavId}
                onBack={() => handleShellNavSelect(DEFAULT_NAV_BY_ROLE[user.role])}
                backLabel={t('shell.error.backToOverview')}
                fallbackMessage={t('shell.error.failedToLoad')}
                hideErrorDetail
              >
                <Suspense fallback={<LoadingSkeleton rows={3} label={t('shell.loading.generic')} />}>
                  {batch14Mount.render({ user, token, onCurrentSessionRevoked: handleCurrentSessionRevoked, onSessionExpired: handleBatch1SessionExpired })}
                </Suspense>
              </LazyDestinationErrorBoundary>
            </div>
          )}
          {standalone && effectiveNavId === 'command-centre' && user.role === 'ADMIN' &&
            renderLazyPanel(
              <LazyOwnerCommandCentrePanel
                authToken={token}
                authUser={user}
                onSelectSection={handleShellNavSelect}
              />,
              'Loading Operator Command Centre…'
            )}

          {standalone && effectiveNavId === 'tenants-flags' && user.role === 'ADMIN' && (
            <div className="space-y-6">
              {renderLazyPanel(<LazyAdminControlsPanel authToken={token} authUser={user} />, 'Loading Tenant & Feature Flag Controls…')}
              <SurfaceCard
                elevation={1}
                padding="md"
                data-testid="tenants-people-access-link-card"
                className="flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                    User Directory &amp; Access Controls
                  </h3>
                  <p className="text-xs text-[var(--ao-muted)]">
                    Manage tenant users, suspensions, role changes, and active sessions from the canonical People &amp; Access workspace.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="tenants-open-user-directory-btn"
                  onClick={() => handleShellNavSelect('user-directory')}
                  leftIcon={<Users className="h-4 w-4" aria-hidden="true" />}
                  className="min-h-11 text-xs font-semibold"
                >
                  Open People &amp; Access
                </Button>
              </SurfaceCard>
            </div>
          )}

          {standalone && effectiveNavId === 'user-directory' && user.role === 'ADMIN' &&
            renderLazyPanel(
              <LazyUserDirectoryPanel
                authToken={token}
                authUser={user}
                onNavigateSessions={() => handleShellNavSelect('active-sessions')}
              />,
              'Loading User Directory…'
            )}

          {standalone && effectiveNavId === 'active-sessions' && user.role === 'ADMIN' && (
            <div className="space-y-6">
              {renderLazyPanel(
                <LazyAdminMfaPanel
                  authToken={token}
                  authUser={user}
                  onCurrentSessionRevoked={handleCurrentSessionRevoked}
                />,
                'Loading Admin MFA…'
              )}
              {renderLazyPanel(
                <LazyActiveSessionsPanel
                  authToken={token}
                  authUser={user}
                  allowTenantScope
                  onCurrentSessionRevoked={handleCurrentSessionRevoked}
                />,
                'Loading Active Sessions…'
              )}
            </div>
          )}

          {standalone && effectiveNavId === 'roadmap-browser' && user.role === 'ADMIN' &&
            renderLazyPanel(
              <LazyPendingDestinationBlueprint
                destination={selectedPendingDest ?? pendingCatalog[0] ?? null}
                onBackToOverview={() => {
                  setSelectedPendingDest(null);
                  setWaveCDeepLinkId(null);
                  handleShellNavSelect('command-centre');
                }}
                pendingCatalog={pendingCatalog}
                onSelectDestination={setSelectedPendingDest}
                showCatalogBrowser
              />,
              'Loading Roadmap Browser…'
            )}

          {standalone && effectiveNavId === 'schedule-calendar' &&
            renderLazyPanel(
              <LazyScheduleCalendarPanel
                authToken={token}
                authUser={user}
                onOpenBooking={(bookingId) => {
                  setSelectedId(bookingId);
                  void loadBookingDetail(bookingId);
                  handleShellNavSelect(user.role === 'WORKER' ? 'my-shift' : 'detail');
                }}
                onBookingScheduleUpdated={(bookingId) => {
                  void loadBookings();
                  if (selectedId === bookingId) void loadBookingDetail(bookingId);
                }}
                onCurrentSessionRevoked={handleCurrentSessionRevoked}
              />,
              'Loading Schedule Calendar…'
            )}

          {standalone &&
            ((effectiveNavId === 'standby-replacements' && user.role !== 'WORKER') ||
              (effectiveNavId === 'quote-builder' && user.role === 'AGENCY')) &&
            renderLazyPanel(
              <LazyStandbyReplacementsPanel
                authToken={token}
                authUser={user}
                bookingId={detail?.booking.id ?? selectedId ?? bookings[0]?.id ?? null}
                bookings={bookings}
                detail={detail}
                availableWorkers={availableWorkers}
                initialTab={effectiveNavId === 'quote-builder' ? 'quotes' : 'swaps'}
                onBookingUpdated={(updatedBookingId) => {
                  void loadBookings();
                  if (selectedId === updatedBookingId) void loadBookingDetail(updatedBookingId);
                }}
                onCurrentSessionRevoked={handleCurrentSessionRevoked}
              />,
              'Loading Standby Pool & Replacements…'
            )}

          {standalone &&
            effectiveNavId === 'unified-approvals' &&
            user.role === 'AGENCY' &&
            renderLazyPanel(
              <LazyUnifiedApprovalsPanel
                authToken={token}
                authUser={user}
                initialViewMode="queue"
                onDecisionCommitted={() => {
                  void loadBookings();
                  if (selectedId) void loadBookingDetail(selectedId);
                }}
                onCurrentSessionRevoked={handleCurrentSessionRevoked}
              />,
              'Loading Client Changes…'
            )}

          {standalone &&
            (effectiveNavId === 'safety-incidents' ||
              effectiveNavId === 'safety-sos' ||
              effectiveNavId === 'dpdp-privacy' ||
              ((effectiveNavId === 'worker-appeals' || effectiveNavId === 'worker-appeals-open') &&
                (user.role === 'WORKER' || user.role === 'ADMIN'))) &&
            renderLazyPanel(
              <LazySafetySosIncidentsPanel
                authToken={token}
                authUser={user}
                bookings={bookings}
                selectedBookingId={detail?.booking.id ?? selectedId ?? bookings[0]?.id ?? null}
                initialSection={
                  effectiveNavId === 'safety-sos'
                    ? 'sos'
                    : effectiveNavId === 'dpdp-privacy'
                      ? 'dpdp'
                      : effectiveNavId === 'worker-appeals' || effectiveNavId === 'worker-appeals-open'
                        ? 'appeals'
                        : user.role === 'WORKER'
                          ? 'sos'
                          : 'incidents'
                }
                appealFilter={effectiveNavId === 'worker-appeals-open' ? 'OPEN' : 'ALL'}
                onOpenMfaSettings={
                  user.role === 'ADMIN' ? () => handleShellNavSelect('active-sessions') : undefined
                }
                onCurrentSessionRevoked={handleCurrentSessionRevoked}
              />,
              'Loading Safety, SOS, Appeals & DPDP Console…'
            )}

          {standalone && effectiveNavId === 'team-leads' &&
            renderLazyPanel(<LazyTeamLeadOpsPanel authToken={token} authUser={user} />, 'Loading Team Leads & Attendance Ops…')}

          {standalone &&
            user.role !== 'WORKER' &&
            (effectiveNavId === 'captain-roster' ||
              effectiveNavId === 'captain-reliability' ||
              effectiveNavId === 'zone-coverage' ||
              effectiveNavId === 'preferred-captains' ||
              effectiveNavId === 'captain-feedback' ||
              effectiveNavId === 'approved-agencies' ||
              effectiveNavId === 'agency-sla' ||
              effectiveNavId === 'captain-assignments' ||
              effectiveNavId === 'captain-performance' ||
              effectiveNavId === 'hotel-feedback' ||
              effectiveNavId === 'standing-tier') &&
            renderLazyPanel(
              <LazyTeamReliabilityPanel
                key={`reliability-${effectiveNavId}`}
                authToken={token}
                authUser={user}
                initialView={
                  effectiveNavId === 'zone-coverage' || effectiveNavId === 'captain-performance'
                    ? 'coverage'
                    : effectiveNavId === 'approved-agencies'
                      ? 'partners'
                      : effectiveNavId === 'captain-feedback' || effectiveNavId === 'hotel-feedback'
                        ? 'feedback'
                        : effectiveNavId === 'agency-sla'
                          ? 'sla'
                          : effectiveNavId === 'captain-reliability' || effectiveNavId === 'standing-tier'
                            ? 'tier'
                            : 'captains'
                }
                onCurrentSessionRevoked={handleCurrentSessionRevoked}
              />,
              'Loading Team Reliability & Partner Standing…'
            )}

          {standalone &&
            user.role === 'AGENCY' &&
            (effectiveNavId === 'no-show-desk' ||
              effectiveNavId === 'standby-pool' ||
              effectiveNavId === 'rapid-callouts' ||
              effectiveNavId === 'confirmation-queue' ||
              effectiveNavId === 'standby-zones' ||
              effectiveNavId === 'standby-history') &&
            renderLazyPanel(
              <LazyStandbyCalloutsPanel
                key={`callout-${effectiveNavId}`}
                authToken={token}
                authUser={user}
                bookingId={selectedId}
                bookings={bookings}
                detail={detail}
                initialTab={
                  effectiveNavId === 'standby-pool'
                    ? 'pool'
                    : effectiveNavId === 'confirmation-queue'
                      ? 'confirmations'
                      : effectiveNavId === 'standby-zones'
                        ? 'zones'
                        : effectiveNavId === 'standby-history'
                          ? 'history'
                          : 'callouts'
                }
                onBookingUpdated={(updatedBookingId) => {
                  void loadBookings();
                  if (selectedId === updatedBookingId) void loadBookingDetail(updatedBookingId);
                }}
                onCurrentSessionRevoked={handleCurrentSessionRevoked}
              />,
              'Loading Standby Bench & Rapid Callouts…'
            )}

          {standalone && effectiveNavId === 'finance-gst' && user.role === 'ADMIN' && (
            <div className="space-y-6">
              {renderLazyPanel(<LazyFinanceReportsPanel authToken={token} authUser={user} />, 'Loading Finance Reports…')}
              {renderLazyPanel(<LazyCommercialOpsPanel authToken={token} authUser={user} />, 'Loading Commercial GST & Settlements…')}
            </div>
          )}

          {standalone && effectiveNavId === 'reports' && user.role === 'ADMIN' && (
            <div className="space-y-5" data-testid="admin-reports-destination">
              <SurfaceCard elevation={1} padding="md" className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="ao-editorial-h1 text-xl text-[var(--ao-ink)]">
                        Reports &amp; Analytics
                      </h2>
                    </div>
                    <p className="text-xs text-[var(--ao-ink-soft)]">
                      Read-only 6-category finance reconciliation and formula-safe Tally CSV export (verification pending live PG16 run).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant={reportsSubTab === 'finance' ? 'primary' : 'secondary'}
                      onClick={() => setReportsSubTab('finance')}
                      aria-pressed={reportsSubTab === 'finance'}
                      className="text-xs"
                    >
                      6-Category Reports
                    </Button>
                    <Button
                      type="button"
                      variant={reportsSubTab === 'tally' ? 'primary' : 'secondary'}
                      onClick={() => setReportsSubTab('tally')}
                      aria-pressed={reportsSubTab === 'tally'}
                      leftIcon={<FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />}
                      className="text-xs"
                    >
                      Tally CSV Export
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setActiveNavId('compliance-dpdp')}
                      leftIcon={<ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />}
                      className="text-xs"
                    >
                      DPDP Export
                    </Button>
                  </div>
                </div>
                <p className="text-xs text-[var(--ao-muted)] border-t border-[var(--ao-border)] pt-3">
                  Extended analytics (Growth trends, Historical BI warehousing, and Scheduled report delivery) are Planned — requires backend API.
                </p>
              </SurfaceCard>
              {reportsSubTab === 'finance'
                ? renderLazyPanel(<LazyFinanceReportsPanel authToken={token} authUser={user} />, 'Loading Finance Reports…')
                : renderLazyPanel(<LazyDayOneOpsPanel authToken={token} authUser={user} initialTab="tally-export" />, 'Loading Tally CSV Export…')}
            </div>
          )}

          {standalone && (effectiveNavId === 'disputes-trust' || effectiveNavId === 'disputes') &&
            renderLazyPanel(<LazyDisputesOpsPanel authToken={token} authUser={user} />, 'Loading Disputes & Recovery Split…')}

          {standalone && effectiveNavId === 'compliance-dpdp' && user.role === 'ADMIN' && (
            <div className="space-y-6">
              {renderLazyPanel(<LazyDpdpConsentPanel authToken={token} currentUserId={user.sub} />, 'Loading DPDP Consent Console…')}
              {renderLazyPanel(<LazyMarketplaceOpsPanel authToken={token} authUser={user} />, 'Loading Marketplace Compliance…')}
              {renderLazyPanel(<LazyReadinessViewsPanel authToken={token} authUser={user} />, 'Loading Readiness Views…')}
            </div>
          )}

          {standalone && effectiveNavId === 'governance-ops' && user.role === 'ADMIN' && (
            <div className="space-y-6">
              {renderLazyPanel(<LazyGovernanceOpsPanel authToken={token} authUser={user} />, 'Loading Governance Ops…')}
              {renderLazyPanel(<LazyOpsEnginePanel authToken={token} authUser={user} />, 'Loading Ops Engine…')}
              {renderLazyPanel(<LazyOpsViewsPanel authToken={token} authUser={user} />, 'Loading Operational Views…')}
            </div>
          )}

          {standalone && effectiveNavId === 'adapters-final' && user.role === 'ADMIN' && (
            <div className="space-y-6">
              {renderLazyPanel(<LazyFinalSixOpsPanel authToken={token} authUser={user} />, 'Loading Final Ops & Density…')}
              {renderLazyPanel(<LazyFinalViewsPanel authToken={token} authUser={user} />, 'Loading Final Read Views…')}
              {renderLazyPanel(<LazyShellAuthOpsPanel authToken={token} authUser={user} />, 'Loading Shell & Auth Ops…')}
            </div>
          )}

          {standalone && effectiveNavId === 'live-muster' && (user.role === 'BUYER' || user.role === 'ADMIN') &&
            renderLazyPanel(
              <LazyBuyerMusterPanel
                isAuthenticated={Boolean(token)}
                authToken={token}
                bookingId={detail?.booking.id ?? selectedId ?? bookings[0]?.id ?? null}
                authUserRole={user.role}
                onSelectBooking={(nextBookingId) => {
                  setSelectedId(nextBookingId);
                  void loadBookingDetail(nextBookingId);
                }}
                onCurrentSessionRevoked={handleCurrentSessionRevoked}
              />,
              'Loading Live Muster & Venue Coverage…'
            )}

          {standalone && effectiveNavId === 'hotel-command' && user.role === 'BUYER' && (
            <div className="space-y-6">
              {renderLazyPanel(
                <LazyBuyerMusterPanel
                  isAuthenticated={Boolean(token)}
                  authToken={token}
                  bookingId={detail?.booking.id ?? selectedId ?? bookings[0]?.id ?? null}
                  authUserRole={user.role}
                  onSelectBooking={(nextBookingId) => {
                    setSelectedId(nextBookingId);
                    void loadBookingDetail(nextBookingId);
                  }}
                  onCurrentSessionRevoked={handleCurrentSessionRevoked}
                />,
                'Loading Hotel Muster Board…'
              )}
              {renderLazyPanel(
                <LazyPortalReadViewsPanel authToken={token} authUser={user} lockedRole="BUYER" />,
                'Loading Hotel Portal Views…'
              )}
            </div>
          )}

          {standalone && effectiveNavId === 'ot-corrections' && user.role === 'BUYER' &&
            renderLazyPanel(<LazyCoreOpsPanel authToken={token} authUser={user} />, 'Loading OT & Shift Corrections…')}

          {standalone && effectiveNavId === 'invoices-gst' && user.role === 'BUYER' && (
            <div className="space-y-6">
              {renderLazyPanel(<LazyCommercialOpsPanel authToken={token} authUser={user} />, 'Loading Invoices & GST…')}
              {renderLazyPanel(<LazyOpsViewsPanel authToken={token} authUser={user} />, 'Loading Billing Views…')}
            </div>
          )}

          {standalone && effectiveNavId === 'agency-command' && user.role === 'AGENCY' && (
            <div className="space-y-6">
              {renderLazyPanel(
                <LazyPortalReadViewsPanel authToken={token} authUser={user} lockedRole="AGENCY" />,
                'Loading Agency Bookings…'
              )}
              {renderLazyPanel(<LazyDayOneOpsPanel authToken={token} authUser={user} />, 'Loading Day-One Agency Ops…')}
            </div>
          )}

          {standalone && effectiveNavId === 'compliance-vault' && user.role === 'AGENCY' && (
            <div className="space-y-6">
              {renderLazyPanel(<LazyMarketplaceOpsPanel authToken={token} authUser={user} />, 'Loading Compliance Vault…')}
              {renderLazyPanel(<LazyReadinessViewsPanel authToken={token} authUser={user} />, 'Loading Readiness Checklist…')}
            </div>
          )}

          {standalone && effectiveNavId === 'onboarding' && user.role === 'AGENCY' &&
            renderLazyPanel(<LazyOnboardingOpsPanel authToken={token} authUser={user} />, 'Loading Agency Onboarding…')}

          {standalone && effectiveNavId === 'my-shift' && user.role === 'WORKER' &&
            renderLazyPanel(
              <LazyWorkerMyShiftPanel
                authToken={token}
                shiftCode={detail?.booking.id ?? '—'}
                roleTitle={detail?.booking.roleCode ?? t('auth.role.WORKER')}
                venueName={detail?.booking.title ?? t('myShift.title')}
                reportingTime={
                  detail?.booking
                    ? `${detail.booking.status} · Shift ${detail.booking.id.slice(0, 8)}`
                    : workerAssignmentMessage
                }
                online={online}
                pendingOfflineCount={pendingOfflineActions.length}
                hasActiveAssignment={Boolean(detail?.assignments[0])}
                unavailableAssignmentLabel={workerAssignmentMessage}
                onScanQrClick={detail?.assignments[0] ? () => setActiveNavId('scan-qr') : undefined}
              />,
              t('shell.loading.generic')
            )}

          {standalone && effectiveNavId === 'earnings' && user.role === 'WORKER' && (
            <div className="space-y-4">
              <SurfaceCard
                elevation={1}
                padding="sm"
                data-testid="worker-earnings-zero-fee-banner"
                className="flex flex-wrap items-center justify-between gap-2 bg-[var(--ao-tonal-soft)]"
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-semibold text-[var(--ao-ink)]">
                    ₹0 worker fee forever · No worker wallet · Direct bank DBT
                  </p>
                  <p className="text-[11px] text-[var(--ao-muted)]">
                    No stored-value balances or hidden platform deductions. Payout status mirrors verified shift closes only.
                  </p>
                </div>
                <StatusPill tone="success" label="DBT Only · ₹0 Fee" showDot={false} />
              </SurfaceCard>
              {renderLazyPanel(
                <LazyFinalSixOpsPanel authToken={token} authUser={user} initialScreen="W-06" />,
                t('shell.loading.generic')
              )}
            </div>
          )}

          {standalone && effectiveNavId === 'trust-kyc' && user.role === 'WORKER' && (
            <div className="space-y-6">
              <SurfaceCard elevation={1} padding="md" className="md:hidden space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
                      Profile &amp; Preferences
                    </p>
                    <p className="text-sm font-semibold text-[var(--ao-ink)] truncate">
                      {user.displayName}
                    </p>
                  </div>
                  <StatusPill tone="petrol" label={user.role} mono />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ao-border)]">
                  <LanguageSelectorPill
                    value={locale}
                    onChange={setLang}
                    groupLabel={t('app.langSelectorLabel')}
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setCmdPaletteOpen(true)}
                      leftIcon={<Search className="h-3.5 w-3.5" aria-hidden="true" />}
                      className="text-xs"
                    >
                      Search
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleLogout}
                      disabled={actionBusy}
                      leftIcon={<LogOut className="h-3.5 w-3.5" aria-hidden="true" />}
                      className="text-xs"
                    >
                      {t('auth.signOut')}
                    </Button>
                  </div>
                </div>
              </SurfaceCard>
              <SurfaceCard elevation={1} padding="sm" className="space-y-2" data-testid="worker-safety-appeals-shortcuts">
                <p className="text-xs font-semibold text-[var(--ao-ink)]">Safety, SOS &amp; ₹0 Worker Rights</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => handleShellNavSelect('safety-incidents')}
                    className="min-h-11 text-xs"
                    data-testid="worker-jump-safety-sos"
                  >
                    Safety &amp; SOS Console
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => handleShellNavSelect('worker-appeals')}
                    className="min-h-11 text-xs"
                    data-testid="worker-jump-appeals"
                  >
                    Fairness Appeals (₹0)
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => handleShellNavSelect('dpdp-privacy')}
                    className="min-h-11 text-xs"
                    data-testid="worker-jump-dpdp"
                  >
                    DPDP Privacy Consent
                  </Button>
                </div>
                {standalone && batch1RailItems.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 lg:hidden">
                    {batch1RailItems.map((item) => (
                      <button key={item.id} type="button" onClick={() => handleShellNavSelect(item.id)}
                        className="ao-focus min-h-11 min-w-11 px-3 py-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] text-sm text-left [overflow-wrap:anywhere]">
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
              </SurfaceCard>
              {renderLazyPanel(<LazyWorkerKycPanel authToken={token} />, 'Loading Worker KYC…')}
              {renderLazyPanel(<LazyWorkerTrustPanel authToken={token} authUser={user} />, 'Loading Trust & Reliability…')}
              {renderLazyPanel(<LazyTeamLeadOpsPanel authToken={token} authUser={user} />, 'Loading Shift Support…')}
              {renderLazyPanel(<LazyDpdpConsentPanel authToken={token} currentUserId={user.sub} />, 'Loading DPDP Privacy Consent…')}
              {standalone && rolePendingDestinations.length > 0 && (
                <details
                  data-testid="worker-account-help-roadmap"
                  className="rounded-[var(--ao-radius-card)] border border-[var(--ao-border)] bg-[var(--ao-surface)] p-4 space-y-3"
                >
                  <summary className="ao-focus cursor-pointer min-h-11 flex items-center justify-between gap-2 text-sm font-semibold text-[var(--ao-ink)] rounded-[var(--ao-radius-sm)]">
                    <span>Account / Help · Upcoming Features</span>
                    <StatusPill tone="neutral" label={`${rolePendingDestinations.length}`} mono showDot={false} />
                  </summary>
                  <p className="text-xs text-[var(--ao-muted)]">
                    Optional preview of upcoming worker tools. Active shifts, QR scanner, and bank DBT pay stay in your main navigation.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {rolePendingDestinations.map((dest) => (
                      <button
                        key={dest.id}
                        type="button"
                        data-testid={`worker-pending-item-${dest.id}`}
                        onClick={() => setSelectedPendingDest(dest)}
                        className="ao-focus min-h-11 px-3 py-2 text-left rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] hover:bg-[var(--ao-hover-tint)] text-xs font-medium text-[var(--ao-ink)] flex items-center justify-between gap-2"
                      >
                        <span className="truncate">{dest.label}</span>
                        <StatusPill tone="neutral" label="Soon" showDot={false} className="shrink-0" />
                      </button>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {standalone && effectiveNavId === 'scan-qr' && user.role === 'WORKER' && detail?.assignments[0] && (
            <SurfaceCard elevation={1} padding="md" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[var(--ao-ink)]">Shift QR Camera Scanner</h2>
                  <p className="text-xs text-[var(--ao-muted)]">
                    Scan or paste a signed gate token for {detail.booking.title}. Offline scans stay queued until verified online.
                  </p>
                </div>
              </div>
              {renderLazyPanel(
                <LazyQrCameraScannerPanel
                  assignmentId={activeScannerAssignmentId ?? detail.assignments[0].id}
                  defaultPurpose={detail.assignments[0].checkedInAt ? 'CHECK_OUT' : 'CHECK_IN'}
                  online={online}
                  busy={actionBusy}
                  onSubmitSignedToken={handleRedeemSignedToken}
                  onClose={() => setActiveNavId('my-shift')}
                />,
                'Loading camera QR scanner…'
              )}
            </SurfaceCard>
          )}

          {standalone && effectiveNavId === 'scan-qr' && user.role === 'WORKER' && !detail?.assignments[0] && (
            <SurfaceCard
              elevation={1}
              padding="md"
              data-testid="worker-scan-no-assignment"
              className="max-w-lg mx-auto text-center space-y-3"
            >
              <QrCode className="h-10 w-10 text-[var(--ao-muted)] mx-auto" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[var(--ao-ink)]">
                  {t('myShift.scanCheckInQrBtn')}
                </h2>
                <p className="text-xs text-[var(--ao-muted)]">
                  {workerAssignmentMessage}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleShellNavSelect('my-shift')}
                className="min-h-11 text-xs font-semibold"
              >
                {t('action.back')} · {t('myShift.title')}
              </Button>
            </SurfaceCard>
          )}

          {(!standalone ||
            effectiveNavId === 'bookings' ||
            effectiveNavId === 'create' ||
            effectiveNavId === 'detail' ||
            (effectiveNavId === 'scan-qr' && user.role !== 'WORKER') ||
            effectiveNavId === 'offline') && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-1.5">
                    <ClipboardList className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                    <span>{bookingsTotal > 0 ? `Bookings (${bookingsTotal})` : 'Bookings'}</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => void loadBookings()}
                    disabled={loadingList}
                    className="inline-flex items-center gap-1 min-h-11 px-3 py-1 text-xs font-medium text-[var(--ao-ink-soft)] border border-[var(--ao-border-strong)] rounded hover:bg-[var(--ao-tonal-soft)]"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingList ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>{t('action.refresh')}</span>
                  </button>
                </div>

                {bookings.length > 0 && (
                  <div className="space-y-1">
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <label htmlFor="booking-search" className="sr-only">
                          Filter loaded page bookings
                        </label>
                        <Search className="h-3.5 w-3.5 text-[var(--ao-muted)] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                        <input
                          id="booking-search"
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder={t('shell.placeholder.filterBookings')}
                          className="w-full min-h-11 pl-9 pr-3 text-xs border border-[var(--ao-border-strong)] rounded-md"
                        />
                      </div>
                      <label htmlFor="booking-status-filter" className="sr-only">
                        Filter by booking status
                      </label>
                      <select
                        id="booking-status-filter"
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        className="min-h-11 px-2 text-xs border border-[var(--ao-border-strong)] rounded-md bg-[var(--ao-surface)]"
                      >
                        <option value="ALL">{t('action.filterAll')}</option>
                        <option value="OPEN">OPEN</option>
                        <option value="ALLOCATED">ALLOCATED</option>
                        <option value="IN_PROGRESS">IN_PROGRESS</option>
                        <option value="RECONCILING">RECONCILING</option>
                        <option value="CLOSED">CLOSED</option>
                        <option value="CANCELLED">CANCELLED</option>
                      </select>
                    </div>
                    <p className="text-[11px] text-[var(--ao-muted)]">
                      Filters loaded page only: showing {filteredBookings.length} of {bookings.length} loaded ({bookingsTotal} total across pages).
                    </p>
                  </div>
                )}

                {loadingList && bookings.length === 0 ? (
                  <LoadingSkeleton rows={3} label={t('state.loading.title')} />
                ) : bookings.length === 0 ? (
                  <EmptyState
                    title={t('state.empty.title')}
                    description={
                      user.role === 'WORKER'
                        ? 'No assigned shifts yet — confirmed shifts assigned to you will appear here.'
                        : user.role === 'AGENCY'
                          ? 'No assigned bookings yet — quote invites and confirmed venue bookings will appear here.'
                          : 'Create a booking to begin the banquet reconciliation workflow.'
                    }
                    actionLabel={
                      (user.role === 'BUYER' || user.role === 'ADMIN') && effectiveNavId !== 'create'
                        ? '+ Create Booking'
                        : undefined
                    }
                    onAction={
                      (user.role === 'BUYER' || user.role === 'ADMIN') && effectiveNavId !== 'create'
                        ? () => handleShellNavSelect('create')
                        : undefined
                    }
                  />
                ) : (
                  <div className="space-y-2">
                    {filteredBookings.length === 0 ? (
                      <ZeroResultsCard
                        query={searchQuery}
                        onReset={() => {
                          setSearchQuery('');
                          setStatusFilter('ALL');
                        }}
                      />
                    ) : (
                      filteredBookings.map((b) => {
                        const isSelected = selectedId === b.id;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => void loadBookingDetail(b.id)}
                            className={`w-full min-h-11 text-left p-3 rounded-md border transition-colors ${
                              isSelected
                                ? 'border-[var(--ao-petrol)] bg-[var(--ao-petrol-tint)]'
                                : 'border-[var(--ao-border)] bg-[var(--ao-surface)] hover:bg-[var(--ao-tonal-soft)]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs font-semibold text-[var(--ao-ink)]">{b.title}</span>
                              <span className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold border rounded shrink-0 ${STATUS_BADGE[b.status]}`}>
                                {b.status}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--ao-muted)] mt-1 font-mono">
                              {b.roleCode} · {b.headcount} staff · v{b.rowVersion}
                            </div>
                          </button>
                        );
                      })
                    )}
                    {nextCursor && (
                      <button
                        type="button"
                        disabled={loadingList}
                        onClick={() => void loadBookings({ cursor: nextCursor, append: true })}
                        className="w-full min-h-11 px-3 py-2 text-xs font-medium text-[var(--ao-petrol)] bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-md hover:bg-[var(--ao-petrol-tint)] disabled:opacity-60"
                      >
                        {loadingList ? 'Loading more…' : 'Load More Bookings'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {(effectiveNavId === 'create' || (!standalone && (user.role === 'BUYER' || user.role === 'ADMIN'))) &&
                ((user.role === 'BUYER' || user.role === 'ADMIN') ? (
                <form
                  onSubmit={handleCreateBooking}
                  className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-4 space-y-3"
                >
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-1.5">
                    <Plus className="h-4 w-4 text-[var(--ao-success-fg)]" aria-hidden="true" />
                    <span>Create Booking</span>
                  </h3>
                  <div className="space-y-1">
                    <label htmlFor="new-booking-title" className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                      Event Title
                    </label>
                    <input
                      id="new-booking-title"
                      type="text"
                      required
                      minLength={3}
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      className="w-full min-h-11 px-2.5 text-xs border border-[var(--ao-border-strong)] rounded-md"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label htmlFor="new-booking-role" className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                        Role Code
                      </label>
                      <input
                        id="new-booking-role"
                        type="text"
                        required
                        value={newRoleCode}
                        onChange={(e) => setNewRoleCode(e.target.value)}
                        className="w-full min-h-11 px-2.5 text-xs font-mono border border-[var(--ao-border-strong)] rounded-md"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="new-booking-headcount" className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                        Headcount
                      </label>
                      <input
                        id="new-booking-headcount"
                        type="number"
                        required
                        min={1}
                        max={500}
                        value={newHeadcount}
                        onChange={(e) => setNewHeadcount(Number(e.target.value))}
                        className="w-full min-h-11 px-2.5 text-xs font-mono border border-[var(--ao-border-strong)] rounded-md"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label htmlFor="new-booking-start" className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                        Starts At
                      </label>
                      <input
                        id="new-booking-start"
                        type="datetime-local"
                        required
                        value={newStartsAt}
                        onChange={(e) => {
                          setNewStartsAt(e.target.value);
                          setBookingFormError(null);
                        }}
                        className="w-full min-h-11 px-2 text-[11px] border border-[var(--ao-border-strong)] rounded-md"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="new-booking-end" className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                        Ends At
                      </label>
                      <input
                        id="new-booking-end"
                        type="datetime-local"
                        required
                        value={newEndsAt}
                        onChange={(e) => {
                          setNewEndsAt(e.target.value);
                          setBookingFormError(null);
                        }}
                        className="w-full min-h-11 px-2 text-[11px] border border-[var(--ao-border-strong)] rounded-md"
                      />
                    </div>
                  </div>
                  {bookingFormError && (
                    <p
                      role="alert"
                      className="text-xs text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-md px-3 py-2"
                    >
                      {bookingFormError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={actionBusy || !online}
                    className="w-full min-h-11 px-3 py-2 text-xs font-medium text-white bg-[var(--ao-ink)] rounded-md hover:bg-[var(--ao-petrol-dark)] disabled:opacity-60"
                  >
                    Create Booking
                  </button>
                  <p className="text-[10px] font-mono text-[var(--ao-muted)] truncate">
                    Retry-safe Idempotency-Key: {bookingIdemKey}
                  </p>
                </form>
              ) : (
                <ForbiddenCard
                  roleLabel={user.role}
                  message="Only BUYER or ADMIN roles can create new banquet bookings."
                />
              ))}
            </div>

            <div id="live-booking-detail-section" className="lg:col-span-7 space-y-4">
              {loadingDetail ? (
                <LoadingSkeleton rows={4} label="Loading booking detail..." />
              ) : !detail ? (
                <EmptyState
                  title="Select a booking to inspect its workflow"
                  description="Manage non-destructive seat rosters, mint purpose-bound single-use QR grants, record CHECK_IN before CHECK_OUT, submit server-verified reports, and resolve disputes."
                />
              ) : (
                <div className="space-y-4">
                  <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-[var(--ao-ink)]">{detail.booking.title}</h2>
                        <div className="text-[11px] font-mono text-[var(--ao-muted)] mt-0.5 break-all">
                          ID: {detail.booking.id} · v{detail.booking.rowVersion} · Property: {detail.booking.propertyId}
                        </div>
                      </div>
                      <span className={`px-2 py-1 text-xs font-mono font-semibold border rounded self-start ${STATUS_BADGE[detail.booking.status]}`}>
                        {detail.booking.status}
                      </span>
                    </div>

                    {(user.role === 'BUYER' || user.role === 'ADMIN') &&
                      NEXT_BOOKING_STATUSES[detail.booking.status].length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--ao-border)]">
                          <span className="text-[11px] font-medium text-[var(--ao-muted)]">Transition:</span>
                          {NEXT_BOOKING_STATUSES[detail.booking.status].map((nextSt) => (
                            <button
                              key={nextSt}
                              type="button"
                              disabled={actionBusy}
                              onClick={() => void handleTransitionStatus(detail.booking, nextSt)}
                              className="min-h-11 px-3 py-1.5 text-xs font-mono font-medium bg-[var(--ao-tonal-soft)] border border-[var(--ao-border-strong)] text-[var(--ao-ink)] rounded hover:bg-[var(--ao-hover-tint)] disabled:opacity-60"
                            >
                              → {nextSt}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>

                  {standalone && user.role === 'BUYER' && (
                    <SurfaceCard elevation={1} padding="md" className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Supervisor Sign-Off Pad</h3>
                          <p className="text-xs text-[var(--ao-muted)]">
                            Capture drawn or typed attestation bound to {detail.booking.title} (local SHA-256 preview).
                          </p>
                        </div>
                        <Button
                          variant="secondary"
                          onClick={() => setShowSignOffPad((prev) => !prev)}
                          className="text-xs"
                        >
                          {showSignOffPad ? 'Hide Sign-Off Pad' : 'Open Sign-Off Pad'}
                        </Button>
                      </div>
                      {lastSignOff && (
                        <p className="text-xs font-mono text-[var(--ao-success-fg)] break-all">
                          Captured ({lastSignOff.method}) · sha256: {lastSignOff.sha256Hex.slice(0, 16)}…
                        </p>
                      )}
                      {showSignOffPad &&
                        renderLazyPanel(
                          <LazySupervisorSignOffPad
                            signerLabel={user.displayName}
                            disabled={actionBusy}
                            onCapture={(capture) => {
                              setLastSignOff(capture);
                              setToast('Supervisor sign-off captured locally (SHA-256 computed).');
                            }}
                          />,
                          'Loading supervisor sign-off pad…'
                        )}
                    </SurfaceCard>
                  )}

                  {/* Roster Assignments & Purpose-Bound QR Gate Flow */}
                  <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-1.5">
                      <Users className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                      <span>Seat Assignments &amp; Purpose-Bound QR Gate</span>
                    </h3>

                    {(user.role === 'AGENCY' || user.role === 'ADMIN') &&
                      detail.booking.status !== 'CLOSED' &&
                      detail.booking.status !== 'CANCELLED' && (
                        <div className="flex flex-col sm:flex-row gap-2 pb-3 border-b border-[var(--ao-border)] items-end">
                          <div className="space-y-1 w-full sm:w-20">
                            <label htmlFor="assign-seat-no" className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                              Seat #
                            </label>
                            <input
                              id="assign-seat-no"
                              type="number"
                              min={1}
                              max={detail.booking.headcount}
                              value={seatNoInput}
                              onChange={(e) => setSeatNoInput(Number(e.target.value))}
                              className="w-full min-h-11 px-2 text-xs font-mono border border-[var(--ao-border-strong)] rounded-md"
                            />
                          </div>
                          <div className="space-y-1 flex-1 w-full">
                            <label htmlFor="assign-worker-select" className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                              Worker
                            </label>
                            <select
                              id="assign-worker-select"
                              value={selectedWorkerId}
                              onChange={(e) => setSelectedWorkerId(e.target.value)}
                              className="w-full min-h-11 px-2.5 text-xs border border-[var(--ao-border-strong)] rounded-md bg-[var(--ao-surface)]"
                            >
                              {availableWorkers.length === 0 && <option value="">No workers available</option>}
                              {availableWorkers.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.displayName}
                                </option>
                              ))}
                            </select>
                          </div>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleAssignRoster(detail.booking)}
                            className="min-h-11 px-3 py-2 text-xs font-medium text-white bg-[var(--ao-petrol)] rounded-md hover:bg-[var(--ao-petrol-dark)] disabled:opacity-60 whitespace-nowrap w-full sm:w-auto"
                          >
                            Assign Seat
                          </button>
                        </div>
                      )}

                    {detail.assignments.length === 0 ? (
                      <p className="text-xs text-[var(--ao-muted)]">No crew assigned yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {detail.assignments.map((a) => {
                          const qr = mintedQrByAssignment[a.id];
                          const qrLifecycle: QrTokenLifecycleStatus | null = qr
                            ? qr.status === 'REDEEMED'
                              ? 'REDEEMED'
                              : qr.expiresAtMs <= clockNowMs
                                ? 'EXPIRED'
                                : 'ACTIVE'
                            : null;
                          return (
                            <div key={a.id} className="p-3 border border-[var(--ao-border)] rounded-md bg-[var(--ao-tonal-soft)] space-y-2.5">
                              <div className="text-xs font-semibold text-[var(--ao-ink)]">
                                Seat #{a.seatNo} · {a.workerName}{' '}
                                <span className="font-mono font-normal text-[var(--ao-muted)]">
                                  ({a.status} · v{a.rowVersion})
                                </span>
                              </div>
                              <div className="text-[11px] font-mono text-[var(--ao-muted)]">
                                In: {a.checkedInAt ? new Date(a.checkedInAt).toLocaleTimeString() : '—'} · Out:{' '}
                                {a.checkedOutAt ? new Date(a.checkedOutAt).toLocaleTimeString() : '—'}
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {a.status === 'OFFERED' &&
                                  (user.role === 'WORKER' || user.role === 'AGENCY' || user.role === 'ADMIN') && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={actionBusy}
                                        onClick={() => void handleAssignmentDecision(a, 'ACCEPTED')}
                                        className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-[var(--ao-success-fg)] rounded"
                                      >
                                        Accept
                                      </button>
                                      <button
                                        type="button"
                                        disabled={actionBusy}
                                        onClick={() => void handleAssignmentDecision(a, 'DECLINED')}
                                        className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[var(--ao-surface)] border border-[var(--ao-border-strong)] text-[var(--ao-ink-soft)] rounded"
                                      >
                                        Decline
                                      </button>
                                    </>
                                  )}
                                {(user.role === 'BUYER' || user.role === 'AGENCY' || user.role === 'ADMIN') && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleMintGateToken(a.id, 'CHECK_IN')}
                                      className="inline-flex items-center gap-1 min-h-11 px-3 py-1.5 text-xs font-medium bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] text-[var(--ao-petrol)] rounded"
                                    >
                                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Mint CHECK_IN QR</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleMintGateToken(a.id, 'CHECK_OUT')}
                                      className="inline-flex items-center gap-1 min-h-11 px-3 py-1.5 text-xs font-medium bg-[var(--ao-surface)] border border-[var(--ao-border-strong)] text-[var(--ao-ink)] rounded"
                                    >
                                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Mint CHECK_OUT QR</span>
                                    </button>
                                  </>
                                )}
                                {qr &&
                                  qrLifecycle === 'ACTIVE' &&
                                  (user.role === 'AGENCY' || user.role === 'WORKER' || user.role === 'ADMIN') && (
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleClockWithQr(a.id, qr.purpose)}
                                      className="min-h-11 px-3 py-1.5 text-xs font-medium text-white bg-[var(--ao-ink)] rounded hover:bg-[var(--ao-petrol-dark)]"
                                    >
                                      Redeem {qr.purpose} QR
                                    </button>
                                  )}
                                {(user.role === 'AGENCY' || user.role === 'WORKER' || user.role === 'ADMIN') && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setActiveScannerAssignmentId((prev) => (prev === a.id ? null : a.id))
                                    }
                                    className="inline-flex items-center gap-1 min-h-11 px-3 py-1.5 text-xs font-medium bg-[var(--ao-surface)] border border-[var(--ao-petrol)] text-[var(--ao-petrol)] rounded hover:bg-[var(--ao-petrol-tint)]"
                                  >
                                    <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>
                                      {activeScannerAssignmentId === a.id ? 'Hide Scanner' : 'Scan QR / Paste Token'}
                                    </span>
                                  </button>
                                )}
                              </div>
                              {qr && qrLifecycle && (
                                <OfflineQrTokenCard
                                  jti={qr.jti}
                                  signedToken={qr.token}
                                  purpose={qr.purpose}
                                  lifecycleStatus={qrLifecycle}
                                  expiresAtMs={qr.expiresAtMs}
                                />
                              )}
                              {activeScannerAssignmentId === a.id && (
                                <Suspense
                                  fallback={
                                    <LoadingSkeleton rows={2} label="Loading camera QR scanner…" />
                                  }
                                >
                                  <LazyQrCameraScannerPanel
                                    assignmentId={a.id}
                                    defaultPurpose={qr?.purpose ?? (a.checkedInAt ? 'CHECK_OUT' : 'CHECK_IN')}
                                    online={online}
                                    busy={actionBusy}
                                    onSubmitSignedToken={handleRedeemSignedToken}
                                    onClose={() => setActiveScannerAssignmentId(null)}
                                  />
                                </Suspense>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Reports (hidden from WORKER per object-level privacy) */}
                  {user.role !== 'WORKER' && (
                    <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-3">
                      <h3 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4 text-[var(--ao-success-fg)]" aria-hidden="true" />
                        <span>Report Revisions (Server-Verified Headcount)</span>
                      </h3>

                      {(user.role === 'AGENCY' || user.role === 'ADMIN') && (
                        <form onSubmit={handleSubmitReport} className="space-y-2 pb-3 border-b border-[var(--ao-border)]">
                          <label htmlFor="report-notes" className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                            Revision Notes
                          </label>
                          <input
                            id="report-notes"
                            type="text"
                            required
                            value={reportNotes}
                            onChange={(e) => setReportNotes(e.target.value)}
                            className="w-full min-h-11 px-2.5 text-xs border border-[var(--ao-border-strong)] rounded-md"
                          />
                          <button
                            type="submit"
                            disabled={actionBusy}
                            className="min-h-11 px-3 py-2 text-xs font-medium text-white bg-[var(--ao-ink)] rounded-md hover:bg-[var(--ao-petrol-dark)]"
                          >
                            Submit Report Revision
                          </button>
                        </form>
                      )}

                      {detail.reports.length === 0 ? (
                        <p className="text-xs text-[var(--ao-muted)]">No report revisions submitted yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {detail.reports.map((r) => (
                            <div key={r.id} className="p-3 border border-[var(--ao-border)] rounded-md space-y-1.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[var(--ao-ink)]">
                                  Rev #{r.revisionNo} — {r.notes}
                                </span>
                                <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[var(--ao-tonal)] border border-[var(--ao-border-strong)] rounded">
                                  {r.status}
                                </span>
                              </div>
                              <div className="text-[11px] font-mono text-[var(--ao-muted)]">
                                Server-verified headcount: {r.verifiedHeadcount}
                              </div>
                              {r.status !== 'APPROVED' &&
                                r.submittedBy !== user.sub &&
                                (user.role === 'BUYER' || user.role === 'ADMIN') && (
                                  <div className="flex gap-2 pt-1">
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleReviewReport(r.id, 'APPROVED')}
                                      className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-[var(--ao-success-fg)] rounded"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleReviewReport(r.id, 'REVISION_REQUESTED')}
                                      className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded"
                                    >
                                      Request Revision
                                    </button>
                                  </div>
                                )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Disputes */}
                  <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Disputes</h3>
                    <form onSubmit={handleOpenDispute} className="space-y-2 pb-3 border-b border-[var(--ao-border)]">
                      <label htmlFor="dispute-evidence" className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                        Evidence Note
                      </label>
                      <input
                        id="dispute-evidence"
                        type="text"
                        required
                        value={disputeEvidence}
                        onChange={(e) => setDisputeEvidence(e.target.value)}
                        className="w-full min-h-11 px-2.5 text-xs border border-[var(--ao-border-strong)] rounded-md"
                      />
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="min-h-11 px-3 py-2 text-xs font-medium bg-[var(--ao-surface)] border border-[var(--ao-border-strong)] text-[var(--ao-ink)] rounded-md hover:bg-[var(--ao-tonal-soft)]"
                      >
                        Open Dispute
                      </button>
                    </form>

                    {detail.disputes.length === 0 ? (
                      <p className="text-xs text-[var(--ao-muted)]">No disputes recorded for this booking.</p>
                    ) : (
                      <div className="space-y-2">
                        {detail.disputes.map((d) => (
                          <div key={d.id} className="p-3 border border-[var(--ao-border)] rounded-md space-y-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[var(--ao-ink)]">
                                {d.evidenceNote} <span className="font-mono font-normal text-[var(--ao-muted)]">(v{d.rowVersion})</span>
                              </span>
                              <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[var(--ao-tonal)] border border-[var(--ao-border-strong)] rounded">
                                {d.status}
                              </span>
                            </div>
                            {d.resolutionNote && (
                              <p className="text-[11px] font-medium text-[var(--ao-success-fg)]">Resolution: {d.resolutionNote}</p>
                            )}
                            {user.role === 'ADMIN' &&
                              d.openedBy !== user.sub &&
                              d.status !== 'RESOLVED' &&
                              d.status !== 'REJECTED' && (
                                <div className="flex flex-col sm:flex-row gap-2 pt-1 items-end">
                                  <div className="flex-1 w-full space-y-1">
                                    <label htmlFor={`res-note-${d.id}`} className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                                      Resolution Note
                                    </label>
                                    <input
                                      id={`res-note-${d.id}`}
                                      type="text"
                                      value={resolutionNotes[d.id] ?? ''}
                                      onChange={(e) =>
                                        setResolutionNotes((prev) => ({ ...prev, [d.id]: e.target.value }))
                                      }
                                      className="w-full min-h-11 px-2.5 text-xs border border-[var(--ao-border-strong)] rounded"
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => void handleResolveDispute(d, 'RESOLVED')}
                                    className="min-h-11 px-3 py-1.5 text-xs font-medium text-white bg-[var(--ao-success-fg)] rounded w-full sm:w-auto"
                                  >
                                    Resolve
                                  </button>
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => void handleResolveDispute(d, 'REJECTED')}
                                    className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded w-full sm:w-auto"
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
          )}
            </>
          )}
          </div>
          <div
            className="lg:hidden sticky bottom-0 z-[var(--ao-z-header)] w-full"
            onKeyDown={(event) => {
              if (moreDrawerOpen && event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeMoreDrawer();
              }
            }}
          >
            <div id={moreDrawerId}>
            {moreDrawerOpen && hasOverflowDockItems && (
              <div
                role="dialog"
                aria-label={t('shell.more.ariaLabel')}
                className="bg-[var(--ao-surface)] border-t border-[var(--ao-border-strong)] shadow-[var(--ao-elevation-2)] p-4 space-y-2 max-h-[65dvh] overflow-y-auto"
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--ao-border)]">
                  <span className="text-xs font-semibold text-[var(--ao-ink)]">{t('shell.more.title')}</span>
                  <button
                    type="button"
                    ref={moreCloseRef}
                    onClick={closeMoreDrawer}
                    aria-label={t('shell.more.close')}
                    className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-sm)] text-[var(--ao-muted)] hover:bg-[var(--ao-tonal-soft)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {dockOverflowItems.map((item) => {
                    const isActive = effectiveNavId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-nav-id={item.id}
                        disabled={item.disabled}
                        aria-label={item.label}
                        onClick={() => {
                          closeMoreDrawer();
                          handleShellNavSelect(item.id);
                        }}
                        aria-current={isActive ? 'page' : undefined}
                        className={`ao-focus flex items-center gap-2 min-h-11 min-w-11 px-3 py-2 text-xs font-medium rounded-[var(--ao-radius-md)] border text-left ${
                          isActive
                            ? 'border-[var(--ao-petrol)] bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)]'
                            : 'border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal-soft)]'
                        }`}
                      >
                        <span className="shrink-0" aria-hidden="true">{item.icon}</span>
                        <span className="min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
                {standalone && (user.role === 'BUYER' || user.role === 'AGENCY') && rolePendingDestinations.length > 0 && (
                  <details
                    data-testid="more-coming-soon-section"
                    className="pt-2 border-t border-[var(--ao-border)] space-y-2"
                  >
                    <summary className="ao-focus cursor-pointer min-h-11 min-w-11 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ao-ink)] rounded-[var(--ao-radius-sm)]">
                      <span>{t('shell.more.comingSoon')}</span>
                      <StatusPill tone="neutral" label={`${rolePendingDestinations.length}`} mono showDot={false} />
                    </summary>
                    <div className="max-h-48 overflow-y-auto grid grid-cols-1 gap-1.5 pr-1">
                      {rolePendingDestinations.map((dest) => (
                        <button
                          key={dest.id}
                          type="button"
                          data-testid={`more-coming-soon-item-${dest.id}`}
                          aria-label={`${dest.label} — ${t('shell.more.comingSoon')}`}
                          onClick={() => {
                            setSelectedPendingDest(dest);
                            closeMoreDrawer();
                          }}
                          className="ao-focus min-h-11 min-w-11 px-3 py-2 text-xs font-medium rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-hover-tint)] text-left flex items-center justify-between gap-2"
                        >
                          <span className="truncate">{dest.label}</span>
                          <StatusPill tone="neutral" label="Soon" showDot={false} className="shrink-0" />
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            )}
            </div>
            <MobileBottomDock
              items={dockItems}
              activeId={isOverflowActive ? '__more__' : effectiveNavId}
              onSelect={handleShellNavSelect}
              ariaLabel="Mobile live workspace navigation"
            />
          </div>
        </div>
      )}

      </MainContainer>

      {standalone ? (
        user ? (
          <footer className="border-t border-[var(--ao-border)] bg-[var(--ao-surface)]">
            <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--ao-muted)]">
              <span>
                AtithiOps · {pilotCity.currency} · {pilotCity.timezone} · ₹0 worker fee forever · No worker wallet · Direct bank DBT
              </span>
              {user.role === 'ADMIN' && (
                <button
                  type="button"
                  data-testid="admin-engineering-workbench-link"
                  onClick={() => onNavigate?.('/dev')}
                  className="ao-focus min-h-11 px-1 text-xs text-[var(--ao-muted)] hover:text-[var(--ao-ink)] underline rounded-[var(--ao-radius-sm)]"
                >
                  Engineering Workbench → /dev
                </button>
              )}
            </div>
          </footer>
        ) : null
      ) : (
        <footer className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-lg px-4 py-3 text-[11px] text-[var(--ao-muted)] space-y-1">
          <p>
            <strong className="text-[var(--ao-ink)]">Multi-City Rollout:</strong>{' '}
            {CITY_LAUNCH_REGISTRY.map((c) => `${c.name} (${c.code}${c.launchStatus === 'PILOT' ? ' · Pilot #1' : ''})`).join(', ')} — Currency: INR, Timezone: Asia/Kolkata.
          </p>
          <p>
            <strong className="text-[var(--ao-ink)]">Privacy &amp; Grievance (DPDP Act 2023):</strong> Synthetic pilot data only; sessions use HttpOnly cookies with session-bound CSRF tokens, in-flight requests are aborted on logout, and sessions are durably revoked server-side. Grievance Officer contact: pending pilot entity incorporation.
          </p>
          <p>
            <strong className="text-[var(--ao-ink)]">FY 2026–27 Tax &amp; SAC Notice:</strong> TDS reference{' '}
            <span className="font-mono">§393 (Income-tax Act 2025, formerly 194-O — CA confirmation required)</span>. SAC codes{' '}
            <span className="font-mono">998513 / 998514 / 998519 / 998596 / 998315</span> pending CA confirmation (no predetermined <span className="font-mono">998434</span> SaaS SAC).
          </p>
        </footer>
      )}
      {standalone && user && (
        <>
          <CommandPalette
            open={cmdPaletteOpen}
            onClose={() => setCmdPaletteOpen(false)}
            userRole={user.role}
            items={[
              ...getCommandPaletteDestinations(user.role)
                .filter((dest) => Boolean(dest.legacyTabId && railItemById.has(dest.legacyTabId)))
                .map<CommandPaletteItem>((dest) => {
                  const targetTab = dest.legacyTabId!;
                  const railMeta = railItemById.get(targetTab);
                  return {
                    id: `dest-${dest.id}`,
                    label: dest.label,
                    description: dest.description,
                    category: 'Navigation',
                    keywords: [
                      dest.id,
                      targetTab,
                      dest.surface,
                      ...(dest.shortLabel ? [dest.shortLabel] : []),
                      ...(targetTab === 'create' ? ['create booking'] : []),
                      ...(targetTab === 'user-directory' ? ['people', 'access', 'users'] : []),
                      ...(targetTab === 'active-sessions' ? ['sessions', 'devices', 'revoke'] : []),
                    ],
                    allowedRoles: [dest.surface],
                    icon: railMeta?.icon,
                    onSelect: () => handleShellNavSelect(targetTab),
                  };
                }),
              ...offlineNavItem.map<CommandPaletteItem>((item) => ({
                id: `nav-${item.id}`,
                label: item.label,
                description: 'Pending offline sync actions',
                category: 'Navigation',
                icon: item.icon,
                onSelect: () => handleShellNavSelect(item.id),
              })),
              {
                id: 'action-refresh',
                label: t('shell.palette.refreshBookings'),
                category: 'Quick Action',
                icon: <RefreshCw className="h-4 w-4" />,
                onSelect: () => {
                  void loadBookings();
                  if (selectedId) void loadBookingDetail(selectedId);
                },
              },
              {
                id: 'action-notifications',
                label: t('shell.palette.openNotifications'),
                description: `${notifUnread} unread`,
                category: 'Quick Action',
                icon: <Bell className="h-4 w-4" />,
                onSelect: () => {
                  setNotifOpen(true);
                  if (token) void loadNotifications(token, false);
                },
              },
              ...(user.role !== 'ADMIN'
                ? [
                    {
                      id: 'action-active-sessions',
                      label: t('shell.palette.activeSessions'),
                      category: 'Quick Action' as const,
                      icon: <KeyRound className="h-4 w-4" />,
                      onSelect: () => {
                        setSessionsDrawerOpen(true);
                      },
                    },
                  ]
                : []),
              {
                id: 'lang-en',
                label: t('shell.palette.langSwitch') + ' English',
                category: 'Language',
                keywords: ['en', 'language'],
                onSelect: () => setLang('en'),
              },
              {
                id: 'lang-te',
                label: t('shell.palette.langSwitch') + ' తెలుగు',
                category: 'Language',
                keywords: ['te', 'telugu', 'language'],
                onSelect: () => setLang('te'),
              },
              {
                id: 'lang-hi',
                label: t('shell.palette.langSwitch') + ' हिन्दी',
                category: 'Language',
                keywords: ['hi', 'hindi', 'language'],
                onSelect: () => setLang('hi'),
              },
              {
                id: 'lang-ta',
                label: t('shell.palette.langSwitch') + ' தமிழ்',
                category: 'Language',
                keywords: ['ta', 'tamil', 'language'],
                onSelect: () => setLang('ta'),
              },
              {
                id: 'lang-kn',
                label: t('shell.palette.langSwitch') + ' ಕನ್ನಡ',
                category: 'Language',
                keywords: ['kn', 'kannada', 'language'],
                onSelect: () => setLang('kn'),
              },
              {
                id: 'action-sign-out',
                label: t('auth.signOut'),
                category: 'Quick Action',
                icon: <LogOut className="h-4 w-4" />,
                onSelect: () => {
                  void handleLogout();
                },
              },
              ...bookings.slice(0, 12).map<CommandPaletteItem>((bk) => ({
                id: `bk-${bk.id}`,
                label: bk.title,
                description: `${bk.roleCode} · ${bk.status} · ${bk.headcount} pax`,
                category: 'Booking',
                keywords: [bk.id, bk.roleCode, bk.status],
                icon: <ClipboardList className="h-4 w-4" />,
                onSelect: () => {
                  setSelectedId(bk.id);
                  void loadBookingDetail(bk.id);
                  handleShellNavSelect('detail');
                },
              })),
            ]}
          />

          {notifOpen && (
            <div
              className="fixed inset-0 z-50 flex justify-end bg-black/50"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setNotifOpen(false);
              }}
            >
              <aside
                role="dialog"
                aria-modal="true"
                aria-label={t('shell.notif.title')}
                data-testid="notifications-drawer"
                className="w-full max-w-sm h-full bg-[var(--ao-surface)] border border-[var(--ao-border)] shadow-[var(--ao-elevation-4)] flex flex-col"
              >
                <div className="px-4 py-3 border-b border-[var(--ao-border)] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Bell className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                    <h2 className="font-display text-lg font-semibold text-[var(--ao-ink)] truncate">
                      {t('shell.notif.title')}
                    </h2>
                    {notifUnread > 0 && <StatusPill tone="petrol" label={`${notifUnread}`} showDot={false} mono />}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => token && void loadNotifications(token, false)}
                      disabled={notifLoading}
                      aria-label={t('shell.notif.refresh')}
                      className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-sm)] text-[var(--ao-muted)] hover:bg-[var(--ao-tonal-soft)]"
                    >
                      <RefreshCw className={`h-4 w-4 ${notifLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      aria-label={t('shell.notif.close')}
                      className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-sm)] text-[var(--ao-muted)] hover:bg-[var(--ao-tonal-soft)]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {notifError && (
                    <div role="alert" className="px-3 py-2 text-xs text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)]">
                      {notifError}
                    </div>
                  )}
                  {notifLoading && notifItems.length === 0 ? (
                    <p className="text-xs text-[var(--ao-muted)]">{t('shell.notif.loading')}</p>
                  ) : notifItems.length === 0 ? (
                    <div className="px-4 py-6 text-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-1">
                      <p className="text-sm font-medium text-[var(--ao-ink)]">{t('shell.notif.allCaughtUp')}</p>
                      <p className="text-xs text-[var(--ao-muted)]">
                        {t('shell.notif.emptyHint')}
                      </p>
                    </div>
                  ) : (
                    notifItems.map((n) => (
                      <article
                        key={`${n.itemKind}:${n.itemId}`}
                        className={`p-3 rounded-[var(--ao-radius-md)] border space-y-2 ${
                          n.read
                            ? 'bg-[var(--ao-surface)] border-[var(--ao-border)]'
                            : 'bg-[var(--ao-tonal-soft)] border-[var(--ao-petrol-border)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <StatusPill
                            tone={n.severity === 'HIGH' ? 'danger' : n.severity === 'MEDIUM' ? 'warn' : 'neutral'}
                            label={n.itemKind}
                            showDot={false}
                            mono
                          />
                          <span className="text-[11px] font-mono tabular-nums text-[var(--ao-muted)]">
                            {n.createdAt.slice(0, 16).replace('T', ' ')}
                          </span>
                        </div>
                        <p className="text-xs font-medium text-[var(--ao-ink)]">{n.title}</p>
                        {!n.read && (
                          <Button
                            type="button"
                            variant="secondary"
                            loading={notifBusyId === `${n.itemKind}:${n.itemId}`}
                            onClick={() => void handleMarkNotifRead(n)}
                          >
                            {t('shell.notif.markRead')}
                          </Button>
                        )}
                      </article>
                    ))
                  )}
                </div>
              </aside>
            </div>
          )}

          {sessionsDrawerOpen && (
            <div
              className="fixed inset-0 z-50 flex justify-end bg-black/50"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setSessionsDrawerOpen(false);
              }}
            >
              <aside
                role="dialog"
                aria-modal="true"
                aria-label={t('shell.sessions.titleLong')}
                data-testid="active-sessions-drawer"
                className="w-full max-w-lg h-full bg-[var(--ao-surface)] border border-[var(--ao-border)] shadow-[var(--ao-elevation-4)] flex flex-col"
              >
                <div className="px-4 py-3 border-b border-[var(--ao-border)] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <KeyRound className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                    <h2 className="font-display text-lg font-semibold text-[var(--ao-ink)] truncate">
                      {t('shell.sessions.titleLong')}
                    </h2>
                  </div>
                  <button
                    type="button"
                    data-testid="close-active-sessions-drawer"
                    onClick={() => setSessionsDrawerOpen(false)}
                    aria-label={t('shell.sessions.close')}
                    className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-sm)] text-[var(--ao-muted)] hover:bg-[var(--ao-tonal-soft)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-4">
                  {renderLazyPanel(
                    <LazyActiveSessionsPanel
                      authToken={token}
                      authUser={user}
                      compact
                      onCurrentSessionRevoked={handleCurrentSessionRevoked}
                    />,
                    t('shell.loading.generic')
                  )}
                </div>
              </aside>
            </div>
          )}

          {comingSoonDrawerOpen && standalone && (user.role === 'BUYER' || user.role === 'AGENCY') && (
            <div
              className="fixed inset-0 z-50 flex justify-end bg-black/50"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setComingSoonDrawerOpen(false);
              }}
            >
              <aside
                role="dialog"
                aria-modal="true"
                aria-label={t('shell.more.comingSoon')}
                data-testid="coming-soon-drawer"
                className="w-full max-w-md h-full bg-[var(--ao-surface)] border border-[var(--ao-border)] shadow-[var(--ao-elevation-4)] flex flex-col"
              >
                <div className="px-4 py-3 border-b border-[var(--ao-border)] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Compass className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                    <h2 className="font-display text-lg font-semibold text-[var(--ao-ink)] truncate">
                      {t('shell.more.comingSoon')}
                    </h2>
                  </div>
                  <button
                    type="button"
                    data-testid="close-coming-soon-drawer"
                    onClick={() => setComingSoonDrawerOpen(false)}
                    aria-label={t('shell.comingSoon.close')}
                    className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-sm)] text-[var(--ao-muted)] hover:bg-[var(--ao-tonal-soft)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-2">
                  <p className="text-xs text-[var(--ao-muted)] pb-1">
                    {t('shell.more.previewHint')}
                  </p>
                  {rolePendingDestinations.map((dest) => (
                    <button
                      key={dest.id}
                      type="button"
                      data-testid={`drawer-coming-soon-item-${dest.id}`}
                      onClick={() => {
                        setSelectedPendingDest(dest);
                        setComingSoonDrawerOpen(false);
                      }}
                      className="ao-focus w-full min-h-11 px-3 py-2.5 text-left rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] hover:bg-[var(--ao-tonal-soft)] flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-semibold text-[var(--ao-ink)] truncate">{dest.label}</span>
                      <StatusPill tone="neutral" label={t('shell.more.comingSoon')} showDot={false} className="shrink-0" />
                    </button>
                  ))}
                </div>
              </aside>
            </div>
          )}

          {sessionSecondsRemaining !== null && sessionSecondsRemaining < 120 && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <div
                role="dialog"
                aria-modal="true"
                aria-label={t('shell.session.expiringTitle')}
                data-testid="idle-timeout-modal"
                className="w-full max-w-md bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] shadow-[var(--ao-elevation-4)] p-6 space-y-4"
              >
                <div className="flex items-start gap-3">
                  <Clock className="h-5 w-5 text-[var(--ao-warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
                      {t('shell.session.expiringTitle')}
                    </h2>
                    <p className="text-xs text-[var(--ao-ink-soft)]">
                      {t('shell.session.expiringPrefix')}
                      <strong className="font-mono tabular-nums text-[var(--ao-ink)]">
                        {sessionSecondsRemaining}s
                      </strong>
                      {t('shell.session.expiringSuffix')}
                    </p>
                  </div>
                </div>
                {reauthError && (
                  <p role="alert" className="text-xs text-[var(--ao-danger-fg)]">
                    {reauthError}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--ao-border)]">
                  <Button type="button" variant="secondary" onClick={handleLogout} disabled={reauthBusy}>
                    {t('auth.signOut')}
                  </Button>
                  <Button type="button" variant="secondary" loading={reauthBusy} onClick={() => void handleStaySignedIn()}>
                    {t('shell.session.refreshTimer')}
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={reauthBusy}
                    onClick={() => {
                      const activeToken = token;
                      const activeCsrf = csrfTokenRef.current;
                      if (activeToken && typeof fetch === 'function') {
                        void fetch('/api/v1/auth/logout', {
                          method: 'POST',
                          credentials: 'include',
                          headers: buildCookieRequestHeaders({
                            method: 'POST',
                            csrfToken: activeCsrf,
                          }),
                          keepalive: true,
                        }).catch((err: unknown) => {
                          console.warn(
                            '[ProductShellView] Best-effort logout notification failed before re-auth:',
                            err instanceof Error ? err.message : String(err)
                          );
                        });
                      }
                      clearSession(undefined, { preserveDraft: true });
                      if (standalone && onNavigate) onNavigate('/login');
                    }}
                  >
                    {t('shell.session.signInAgain')}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
