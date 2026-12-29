/**
 * AtithiOps V15.08 — Wave V4-09C/D-BATCH2: AGENCY 32-Destination Manifest-Ready Entries
 *
 * Pure TypeScript navigation metadata module (zero React or DOM imports).
 * Covers all 32 AGENCY destinations assigned to the 7 isolated Batch-2 lazy panels:
 *   1. V4AgencyHomeOpsPanel       (4): urgent-fill, check-in-live, notifications, handover
 *   2. V4AgencyJobsOpsPanel       (2): open-bids, history
 *   3. V4AgencyDispatchOpsPanel   (3): board, transport, reports
 *   4. V4AgencyCrewOpsPanel       (5): directory, skills, availability, attendance-log, training
 *   5. V4AgencyCaptainOpsPanel    (2): checklists, communications
 *   6. V4AgencyOnboardingOpsPanel (7): agreements, service-cities, go-live, licences, pf-esic, insurance, audits
 *   7. V4AgencySettingsOpsPanel   (9): profile, team, notifications, templates, privacy, disputes.{evidence,sla,splits,history}
 *
 * Honest capability/delivery/verification flags:
 *   - `capabilityStatus: 'API_READY'` (backed by `server/v4FinalAgencyOpsApi.ts`)
 *   - `deliveryStatus: 'INTEGRATION_PENDING'` until explicitly wired into `manifest.ts` + `ProductShellView.tsx`
 *   - `verificationStatus: 'UNVERIFIED'` until live PG16 + browser verification passes
 */

import type { NavDestination } from './types';

export type V4FinalBatch2PanelId =
  | 'V4AgencyHomeOpsPanel'
  | 'V4AgencyJobsOpsPanel'
  | 'V4AgencyDispatchOpsPanel'
  | 'V4AgencyCrewOpsPanel'
  | 'V4AgencyCaptainOpsPanel'
  | 'V4AgencyOnboardingOpsPanel'
  | 'V4AgencySettingsOpsPanel';

export interface V4FinalBatch2DestinationEntry extends NavDestination {
  readonly panelComponent: V4FinalBatch2PanelId;
  readonly panelTab: string;
  readonly apiEndpoint: string;
}

function batch2Entry(
  moduleId: string,
  order: number,
  id: string,
  label: string,
  shortLabel: string,
  description: string,
  panelComponent: V4FinalBatch2PanelId,
  panelTab: string,
  apiEndpoint: string
): V4FinalBatch2DestinationEntry {
  return {
    id,
    surface: 'AGENCY',
    moduleId,
    label,
    shortLabel,
    description,
    legacyTabId: `v4-batch2-${id.replace(/\./g, '-')}`,
    capabilityStatus: 'API_READY',
    deliveryStatus: 'INTEGRATION_PENDING',
    verificationStatus: 'UNVERIFIED',
    mobilePrimary: false,
    showInCommandPalette: false,
    order,
    panelComponent,
    panelTab,
    apiEndpoint,
  };
}

export const V4_FINAL_BATCH2_AGENCY_DESTINATIONS: readonly V4FinalBatch2DestinationEntry[] = [
  // 1. V4AgencyHomeOpsPanel (4 destinations)
  batch2Entry(
    'agency-home',
    2,
    'agency.home.urgent-fill',
    'Urgent Gaps',
    'Urgent Gaps',
    'Shifts starting within 24 hours needing confirmed crew.',
    'V4AgencyHomeOpsPanel',
    'urgent-fill',
    '/api/v1/final-ops/agency/home'
  ),
  batch2Entry(
    'agency-home',
    3,
    'agency.home.check-in-live',
    'Live Arrival Pulse',
    'Arrivals',
    'Real-time check-in tracking across active venues.',
    'V4AgencyHomeOpsPanel',
    'check-in-live',
    '/api/v1/final-ops/agency/home'
  ),
  batch2Entry(
    'agency-home',
    5,
    'agency.home.notifications',
    'Dispatch Feed',
    'Feed',
    'Hotel booking updates, edits, and approvals.',
    'V4AgencyHomeOpsPanel',
    'notifications',
    '/api/v1/final-ops/agency/home'
  ),
  batch2Entry(
    'agency-home',
    6,
    'agency.home.handover',
    'Desk Handover',
    'Handover',
    'Night/day dispatcher shift notes.',
    'V4AgencyHomeOpsPanel',
    'handover',
    '/api/v1/final-ops/agency/home'
  ),

  // 2. V4AgencyJobsOpsPanel (2 destinations)
  batch2Entry(
    'agency-jobs',
    2,
    'agency.jobs.open-bids',
    'Open Shift Bids',
    'Open Bids',
    'Respond to incoming hotel staffing demands.',
    'V4AgencyJobsOpsPanel',
    'open-bids',
    '/api/v1/final-ops/agency/jobs'
  ),
  batch2Entry(
    'agency-jobs',
    6,
    'agency.jobs.history',
    'Completed Shifts',
    'History',
    'Closed bookings with verified muster counts.',
    'V4AgencyJobsOpsPanel',
    'history',
    '/api/v1/final-ops/agency/jobs'
  ),

  // 3. V4AgencyDispatchOpsPanel (3 destinations)
  batch2Entry(
    'agency-dispatch',
    2,
    'agency.dispatch.board',
    'Dispatch Board',
    'Board',
    'Seat-by-seat fill progress with confirmation tags.',
    'V4AgencyDispatchOpsPanel',
    'board',
    '/api/v1/final-ops/agency/dispatch'
  ),
  batch2Entry(
    'agency-dispatch',
    5,
    'agency.dispatch.transport',
    'Reporting Logistics',
    'Logistics',
    'Reporting times, gate notes, and uniform checks.',
    'V4AgencyDispatchOpsPanel',
    'transport',
    '/api/v1/final-ops/agency/dispatch'
  ),
  batch2Entry(
    'agency-dispatch',
    6,
    'agency.dispatch.reports',
    'Submit Shift Report',
    'Reports',
    'Send verified muster revisions for hotel approval.',
    'V4AgencyDispatchOpsPanel',
    'reports',
    '/api/v1/final-ops/agency/dispatch'
  ),

  // 4. V4AgencyCrewOpsPanel (5 destinations)
  batch2Entry(
    'agency-crew',
    2,
    'agency.crew.directory',
    'Crew Directory',
    'Directory',
    'Verified staff profiles filtered by hospitality skill.',
    'V4AgencyCrewOpsPanel',
    'directory',
    '/api/v1/final-ops/agency/crew'
  ),
  batch2Entry(
    'agency-crew',
    3,
    'agency.crew.skills',
    'Role Skill Tags',
    'Skills',
    'Banquet, steward, kitchen helper, and housekeeping tags.',
    'V4AgencyCrewOpsPanel',
    'skills',
    '/api/v1/final-ops/agency/crew'
  ),
  batch2Entry(
    'agency-crew',
    4,
    'agency.crew.availability',
    'Availability Grid',
    'Availability',
    'Track weekly crew availability and rest windows.',
    'V4AgencyCrewOpsPanel',
    'availability',
    '/api/v1/final-ops/agency/crew'
  ),
  batch2Entry(
    'agency-crew',
    5,
    'agency.crew.attendance-log',
    'Attendance History',
    'Attendance',
    'Verified shift completion counts per worker.',
    'V4AgencyCrewOpsPanel',
    'attendance-log',
    '/api/v1/final-ops/agency/crew'
  ),
  batch2Entry(
    'agency-crew',
    6,
    'agency.crew.training',
    'Grooming & Safety',
    'Training',
    'Orientation and service standard completion logs.',
    'V4AgencyCrewOpsPanel',
    'training',
    '/api/v1/final-ops/agency/crew'
  ),

  // 5. V4AgencyCaptainOpsPanel (2 destinations)
  batch2Entry(
    'agency-leads',
    3,
    'agency.leads.checklists',
    'Pre-Shift Checklists',
    'Checklists',
    'Confirm reporting, uniform, and gate briefing status.',
    'V4AgencyCaptainOpsPanel',
    'checklists',
    '/api/v1/final-ops/agency/captain'
  ),
  batch2Entry(
    'agency-leads',
    6,
    'agency.leads.communications',
    'Briefing Notices',
    'Briefings',
    'Push gate and timing updates to shift leads.',
    'V4AgencyCaptainOpsPanel',
    'communications',
    '/api/v1/final-ops/agency/captain'
  ),

  // 6. V4AgencyOnboardingOpsPanel (7 destinations)
  batch2Entry(
    'agency-onboarding',
    4,
    'agency.onboarding.agreements',
    'Platform Terms',
    'Agreements',
    'Signed SLA, zero-worker-fee, and conduct terms.',
    'V4AgencyOnboardingOpsPanel',
    'agreements',
    '/api/v1/final-ops/agency/onboarding'
  ),
  batch2Entry(
    'agency-onboarding',
    5,
    'agency.onboarding.service-cities',
    'Operating Cities',
    'Cities',
    'Configure zones and banquet hubs you serve.',
    'V4AgencyOnboardingOpsPanel',
    'service-cities',
    '/api/v1/final-ops/agency/onboarding'
  ),
  batch2Entry(
    'agency-onboarding',
    6,
    'agency.onboarding.go-live',
    'Go-Live Checklist',
    'Go-Live',
    'Final gate check before bidding on live hotel shifts.',
    'V4AgencyOnboardingOpsPanel',
    'go-live',
    '/api/v1/final-ops/agency/onboarding'
  ),
  batch2Entry(
    'agency-vault',
    2,
    'agency.vault.licences',
    'Labour Licences',
    'Licences',
    'Track statutory registration expiry reminders.',
    'V4AgencyOnboardingOpsPanel',
    'licences',
    '/api/v1/final-ops/agency/onboarding'
  ),
  batch2Entry(
    'agency-vault',
    3,
    'agency.vault.pf-esic',
    'PF & ESIC Proof',
    'PF & ESIC',
    'Monthly statutory deposit verification pack.',
    'V4AgencyOnboardingOpsPanel',
    'pf-esic',
    '/api/v1/final-ops/agency/onboarding'
  ),
  batch2Entry(
    'agency-vault',
    5,
    'agency.vault.insurance',
    'Liability Cover',
    'Insurance',
    'Active group accident and venue cover certificates.',
    'V4AgencyOnboardingOpsPanel',
    'insurance',
    '/api/v1/final-ops/agency/onboarding'
  ),
  batch2Entry(
    'agency-vault',
    6,
    'agency.vault.audits',
    'Audit Findings',
    'Audits',
    'Track remediation items from periodic compliance checks.',
    'V4AgencyOnboardingOpsPanel',
    'audits',
    '/api/v1/final-ops/agency/onboarding'
  ),

  // 7. V4AgencySettingsOpsPanel (9 destinations)
  batch2Entry(
    'agency-settings',
    1,
    'agency.settings.profile',
    'Agency Profile',
    'Profile',
    'Legal name, GSTIN, and primary operations contacts.',
    'V4AgencySettingsOpsPanel',
    'profile',
    '/api/v1/final-ops/agency/settings'
  ),
  batch2Entry(
    'agency-settings',
    2,
    'agency.settings.team',
    'Dispatcher Access',
    'Team',
    'Manage dispatcher and compliance staff roles.',
    'V4AgencySettingsOpsPanel',
    'team',
    '/api/v1/final-ops/agency/settings'
  ),
  batch2Entry(
    'agency-settings',
    3,
    'agency.settings.notifications',
    'Alert Rules',
    'Alerts',
    'Configure urgent gap and dispute notifications.',
    'V4AgencySettingsOpsPanel',
    'notifications',
    '/api/v1/final-ops/agency/settings'
  ),
  batch2Entry(
    'agency-settings',
    4,
    'agency.settings.templates',
    'Roster Templates',
    'Templates',
    'Save recurring crew mixes for fast assignment.',
    'V4AgencySettingsOpsPanel',
    'templates',
    '/api/v1/final-ops/agency/settings'
  ),
  batch2Entry(
    'agency-settings',
    5,
    'agency.settings.privacy',
    'Data Handling',
    'Privacy',
    'Zero raw-PII export rules and consent summary.',
    'V4AgencySettingsOpsPanel',
    'privacy',
    '/api/v1/final-ops/agency/settings'
  ),
  batch2Entry(
    'agency-disputes',
    2,
    'agency.disputes.evidence',
    'Evidence Submissions',
    'Evidence',
    'Upload SHA-256 digest metadata for contested shifts.',
    'V4AgencySettingsOpsPanel',
    'disputes.evidence',
    '/api/v1/final-ops/agency/settings'
  ),
  batch2Entry(
    'agency-disputes',
    4,
    'agency.disputes.sla',
    'Response Timers',
    'SLA Timers',
    'Track dispute SLA deadlines to avoid default rulings.',
    'V4AgencySettingsOpsPanel',
    'disputes.sla',
    '/api/v1/final-ops/agency/settings'
  ),
  batch2Entry(
    'agency-disputes',
    5,
    'agency.disputes.splits',
    'Recovery Split Outcomes',
    'Splits',
    'Review finalized dispute resolution allocations.',
    'V4AgencySettingsOpsPanel',
    'disputes.splits',
    '/api/v1/final-ops/agency/settings'
  ),
  batch2Entry(
    'agency-disputes',
    6,
    'agency.disputes.history',
    'Closed Case Log',
    'Closed Log',
    'Historical rulings and lessons learned.',
    'V4AgencySettingsOpsPanel',
    'disputes.history',
    '/api/v1/final-ops/agency/settings'
  ),
] as const;

export const V4_FINAL_BATCH2_DESTINATION_IDS: readonly string[] =
  V4_FINAL_BATCH2_AGENCY_DESTINATIONS.map((d) => d.id);

export const V4_FINAL_BATCH2_BY_ID: ReadonlyMap<string, V4FinalBatch2DestinationEntry> = new Map(
  V4_FINAL_BATCH2_AGENCY_DESTINATIONS.map((d) => [d.id, d])
);

export function getV4FinalBatch2Destination(
  id: string
): V4FinalBatch2DestinationEntry | undefined {
  return V4_FINAL_BATCH2_BY_ID.get(id);
}

export function listV4FinalBatch2ByPanel(
  panelComponent: V4FinalBatch2PanelId
): readonly V4FinalBatch2DestinationEntry[] {
  return V4_FINAL_BATCH2_AGENCY_DESTINATIONS.filter((d) => d.panelComponent === panelComponent);
}
