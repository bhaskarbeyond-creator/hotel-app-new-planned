/**
 * AtithiOps V15.05 — Wave V4-09C/D Batch 1: Isolated Manifest Entries (49 Destinations)
 *
 * Strictly 15 ADMIN + 34 BUYER = 49 destinations mapped cleanly across the 12 isolated panels.
 * Zero React or DOM imports; light mode only; honest capability/delivery flags
 * (`INTEGRATION_PENDING` until wired into master `manifest.ts` and `ProductShellView.tsx`).
 */

import type { AppSurface, NavDestination } from './types';

export type V4Batch1PanelKey =
  | 'V4AdminCommandPanel'
  | 'V4AdminReportingPanel'
  | 'V4AdminDisputeDeskPanel'
  | 'V4AdminComplianceDeskPanel'
  | 'V4BuyerHomeOpsPanel'
  | 'V4BuyerBookingOpsPanel'
  | 'V4BuyerVenueOpsPanel'
  | 'V4BuyerBriefingPanel'
  | 'V4BuyerAnalyticsPanel'
  | 'V4BuyerPartnerOpsPanel'
  | 'V4BuyerComplianceDeskPanel'
  | 'V4BuyerSettingsOpsPanel';

export interface V4Batch1ManifestEntry extends NavDestination {
  readonly panelKey: V4Batch1PanelKey;
  readonly apiEndpoint: string;
}

function batch1Entry(
  surface: AppSurface,
  moduleId: string,
  order: number,
  id: string,
  label: string,
  description: string,
  panelKey: V4Batch1PanelKey,
  apiEndpoint: string,
  legacyTabId: string,
  shortLabel?: string
): V4Batch1ManifestEntry {
  return {
    id,
    surface,
    moduleId,
    label,
    ...(shortLabel ? { shortLabel } : {}),
    description,
    legacyTabId,
    capabilityStatus: 'API_READY',
    deliveryStatus: 'INTEGRATION_PENDING',
    verificationStatus: 'UNVERIFIED',
    mobilePrimary: false,
    showInCommandPalette: true,
    order,
    panelKey,
    apiEndpoint,
  };
}

export const V4_FINAL_BATCH1_ADMIN_DESTINATIONS: readonly V4Batch1ManifestEntry[] = [
  // V4AdminCommandPanel (4)
  batch1Entry('ADMIN', 'admin-command', 2, 'admin.command.city-board', 'City Pulse Board', 'City-by-city staffing fill summary across active venues.', 'V4AdminCommandPanel', '/api/v1/final-ops/admin/command', 'v4-admin-command', 'City Board'),
  batch1Entry('ADMIN', 'admin-command', 3, 'admin.command.sla-timers', 'SLA Watchlist', 'Open shifts approaching dispatch or check-in SLA cutoffs.', 'V4AdminCommandPanel', '/api/v1/final-ops/admin/command', 'v4-admin-command', 'SLA Timers'),
  batch1Entry('ADMIN', 'admin-command', 5, 'admin.command.broadcasts', 'Operational Broadcasts', 'Targeted status notices for hotel and agency leads.', 'V4AdminCommandPanel', '/api/v1/final-ops/admin/command', 'v4-admin-command', 'Broadcasts'),
  batch1Entry('ADMIN', 'admin-command', 6, 'admin.command.handover', 'Shift Handover Log', 'End-of-day operator desk handover notes.', 'V4AdminCommandPanel', '/api/v1/final-ops/admin/command', 'v4-admin-command', 'Handover'),

  // V4AdminReportingPanel (5)
  batch1Entry('ADMIN', 'admin-reports', 2, 'admin.reports.fill-rate', 'Fill-Rate Trends', 'Agency and city fill-rate performance over time.', 'V4AdminReportingPanel', '/api/v1/final-ops/admin/reports', 'v4-admin-reports', 'Fill Rate'),
  batch1Entry('ADMIN', 'admin-reports', 3, 'admin.reports.attendance-sla', 'Attendance Punctuality', 'Check-in adherence and verified hours breakdown.', 'V4AdminReportingPanel', '/api/v1/final-ops/admin/reports', 'v4-admin-reports', 'Attendance SLA'),
  batch1Entry('ADMIN', 'admin-reports', 4, 'admin.reports.dispute-ratios', 'Dispute Ratio Report', 'Root-cause dispute volume across venues and agencies.', 'V4AdminReportingPanel', '/api/v1/final-ops/admin/reports', 'v4-admin-reports', 'Dispute Ratios'),
  batch1Entry('ADMIN', 'admin-reports', 5, 'admin.reports.scheduled-exports', 'Scheduled Exports', 'Automated safe CSV/PDF reporting cadence.', 'V4AdminReportingPanel', '/api/v1/final-ops/admin/reports', 'v4-admin-reports', 'Exports'),
  batch1Entry('ADMIN', 'admin-reports', 6, 'admin.reports.board-pack', 'Executive Summary Pack', 'Monthly leadership metrics snapshot.', 'V4AdminReportingPanel', '/api/v1/final-ops/admin/reports', 'v4-admin-reports', 'Board Pack'),

  // V4AdminDisputeDeskPanel (3)
  batch1Entry('ADMIN', 'admin-disputes', 2, 'admin.disputes.arbitration', 'Arbitration Queue', 'Escalated cases awaiting neutral operator ruling.', 'V4AdminDisputeDeskPanel', '/api/v1/final-ops/admin/disputes', 'v4-admin-disputes', 'Arbitration'),
  batch1Entry('ADMIN', 'admin-disputes', 3, 'admin.disputes.evidence-hashes', 'Evidence Hash Log', 'SHA-256 evidence digest verification records.', 'V4AdminDisputeDeskPanel', '/api/v1/final-ops/admin/disputes', 'v4-admin-disputes', 'Evidence Hashes'),
  batch1Entry('ADMIN', 'admin-disputes', 5, 'admin.disputes.recovery-ledger', 'Recovery Split Ledger', 'Track approved 55/45 recovery allocations.', 'V4AdminDisputeDeskPanel', '/api/v1/final-ops/admin/disputes', 'v4-admin-disputes', 'Recovery Split'),

  // V4AdminComplianceDeskPanel (3)
  batch1Entry('ADMIN', 'admin-compliance', 3, 'admin.compliance.retention', 'Retention Policies', 'Automated expiry and purge schedule rules.', 'V4AdminComplianceDeskPanel', '/api/v1/final-ops/admin/compliance', 'v4-admin-compliance', 'Retention'),
  batch1Entry('ADMIN', 'admin-compliance', 4, 'admin.compliance.vendor-docs', 'Agency Statutory Docs', 'PF/ESIC/licence validity tracking and reminders.', 'V4AdminComplianceDeskPanel', '/api/v1/final-ops/admin/compliance', 'v4-admin-compliance', 'Vendor Docs'),
  batch1Entry('ADMIN', 'admin-compliance', 5, 'admin.compliance.grievance-log', 'Grievance Officer Log', 'Statutory response SLA register.', 'V4AdminComplianceDeskPanel', '/api/v1/final-ops/admin/compliance', 'v4-admin-compliance', 'Grievance Log'),
];

export const V4_FINAL_BATCH1_BUYER_DESTINATIONS: readonly V4Batch1ManifestEntry[] = [
  // V4BuyerHomeOpsPanel (5)
  batch1Entry('BUYER', 'buyer-home', 2, 'buyer.home.today-shifts', 'Today’s Shifts', 'Live shift roster across ballrooms and F&B outlets.', 'V4BuyerHomeOpsPanel', '/api/v1/final-ops/buyer/home', 'v4-buyer-home', 'Today'),
  batch1Entry('BUYER', 'buyer-home', 3, 'buyer.home.alerts', 'Property Alerts', 'Shortfall, late check-in, and sign-off reminders.', 'V4BuyerHomeOpsPanel', '/api/v1/final-ops/buyer/home', 'v4-buyer-home', 'Alerts'),
  batch1Entry('BUYER', 'buyer-home', 4, 'buyer.home.quick-rebook', 'Quick Rebook', 'Clone recurring banquet staffing requests in seconds.', 'V4BuyerHomeOpsPanel', '/api/v1/final-ops/buyer/home', 'v4-buyer-home', 'Rebook'),
  batch1Entry('BUYER', 'buyer-home', 5, 'buyer.home.shift-feed', 'Activity Timeline', 'Chronological shift confirmation and gate events.', 'V4BuyerHomeOpsPanel', '/api/v1/final-ops/buyer/home', 'v4-buyer-home', 'Timeline'),
  batch1Entry('BUYER', 'buyer-home', 6, 'buyer.home.contacts', 'Duty Manager Contacts', 'On-duty escalation roster for active events.', 'V4BuyerHomeOpsPanel', '/api/v1/final-ops/buyer/home', 'v4-buyer-home', 'Contacts'),

  // V4BuyerBookingOpsPanel (3)
  batch1Entry('BUYER', 'buyer-bookings', 3, 'buyer.bookings.templates', 'Event Templates', 'Reusable staffing mixes for weddings, galas, and conferences.', 'V4BuyerBookingOpsPanel', '/api/v1/final-ops/buyer/bookings', 'v4-buyer-bookings', 'Templates'),
  batch1Entry('BUYER', 'buyer-bookings', 4, 'buyer.bookings.drafts', 'Saved Drafts', 'Finish and submit pending event staffing drafts.', 'V4BuyerBookingOpsPanel', '/api/v1/final-ops/buyer/bookings', 'v4-buyer-bookings', 'Drafts'),
  batch1Entry('BUYER', 'buyer-bookings', 5, 'buyer.bookings.quotes', 'Quote Comparison', 'Compare agency fill guarantees and transparent pricing.', 'V4BuyerBookingOpsPanel', '/api/v1/final-ops/buyer/bookings', 'v4-buyer-bookings', 'Quotes'),

  // V4BuyerVenueOpsPanel (6)
  batch1Entry('BUYER', 'buyer-venues', 1, 'buyer.venues.map', 'Venue Map', 'Property geofence configuration, gates, and check-in zones.', 'V4BuyerVenueOpsPanel', '/api/v1/final-ops/buyer/venues', 'v4-buyer-venues', 'Map'),
  batch1Entry('BUYER', 'buyer-venues', 2, 'buyer.venues.zones', 'Hall & Gate Zones', 'Configure ballroom, lawn, and service gate coordinates.', 'V4BuyerVenueOpsPanel', '/api/v1/final-ops/buyer/venues', 'v4-buyer-venues', 'Zones'),
  batch1Entry('BUYER', 'buyer-venues', 3, 'buyer.venues.check-in-rules', 'Arrival Instructions', 'Reporting gate notes, parking, and dress code guides.', 'V4BuyerVenueOpsPanel', '/api/v1/final-ops/buyer/venues', 'v4-buyer-venues', 'Arrival'),
  batch1Entry('BUYER', 'buyer-venues', 4, 'buyer.venues.walkthrough', 'Walkthrough Checklist', 'Manual venue readiness and safety walkthrough records.', 'V4BuyerVenueOpsPanel', '/api/v1/final-ops/buyer/venues', 'v4-buyer-venues', 'Walkthrough'),
  batch1Entry('BUYER', 'buyer-venues', 5, 'buyer.venues.multi-property', 'Property Switcher', 'Manage multiple sister properties under one group.', 'V4BuyerVenueOpsPanel', '/api/v1/final-ops/buyer/venues', 'v4-buyer-venues', 'Properties'),
  batch1Entry('BUYER', 'buyer-venues', 6, 'buyer.venues.assets', 'Access Badge Rules', 'Temporary staff entry pass protocols.', 'V4BuyerVenueOpsPanel', '/api/v1/final-ops/buyer/venues', 'v4-buyer-venues', 'Badges'),

  // V4BuyerBriefingPanel (3)
  batch1Entry('BUYER', 'buyer-leads', 2, 'buyer.leads.preferred', 'Preferred Captains', 'Track top-rated shift captains across events.', 'V4BuyerBriefingPanel', '/api/v1/final-ops/buyer/briefings', 'v4-buyer-briefings', 'Captains'),
  batch1Entry('BUYER', 'buyer-leads', 3, 'buyer.leads.briefing-notes', 'Event Briefing Notes', 'VIP seating, dietary, and service pace instructions.', 'V4BuyerBriefingPanel', '/api/v1/final-ops/buyer/briefings', 'v4-buyer-briefings', 'Briefings'),
  batch1Entry('BUYER', 'buyer-leads', 4, 'buyer.leads.feedback', 'Post-Shift Feedback', 'Structured service quality ratings per shift.', 'V4BuyerBriefingPanel', '/api/v1/final-ops/buyer/briefings', 'v4-buyer-briefings', 'Feedback'),

  // V4BuyerAnalyticsPanel (5)
  batch1Entry('BUYER', 'buyer-analytics', 1, 'buyer.analytics.spend', 'Spend Dashboard', 'Budget vs actual hospitality staffing outlay.', 'V4BuyerAnalyticsPanel', '/api/v1/final-ops/buyer/analytics', 'v4-buyer-analytics', 'Spend'),
  batch1Entry('BUYER', 'buyer-analytics', 2, 'buyer.analytics.role-mix', 'Role Demand Mix', 'Hours distribution across stewards, chefs, and hosts.', 'V4BuyerAnalyticsPanel', '/api/v1/final-ops/buyer/analytics', 'v4-buyer-analytics', 'Role Mix'),
  batch1Entry('BUYER', 'buyer-analytics', 3, 'buyer.analytics.overtime', 'Overtime Analysis', 'Identify events driving avoidable overtime hours.', 'V4BuyerAnalyticsPanel', '/api/v1/final-ops/buyer/analytics', 'v4-buyer-analytics', 'Overtime'),
  batch1Entry('BUYER', 'buyer-analytics', 4, 'buyer.analytics.fill-speed', 'Fill Reliability', 'Time-to-fill trends by shift lead time.', 'V4BuyerAnalyticsPanel', '/api/v1/final-ops/buyer/analytics', 'v4-buyer-analytics', 'Fill Speed'),
  batch1Entry('BUYER', 'buyer-analytics', 5, 'buyer.analytics.exports', 'Finance Exports', 'Export masked reconciliation summaries.', 'V4BuyerAnalyticsPanel', '/api/v1/final-ops/buyer/analytics', 'v4-buyer-analytics', 'Exports'),

  // V4BuyerPartnerOpsPanel (5)
  batch1Entry('BUYER', 'buyer-agencies', 1, 'buyer.agencies.directory', 'Approved Agencies', 'Verified staffing partners active at your property.', 'V4BuyerPartnerOpsPanel', '/api/v1/final-ops/buyer/partners', 'v4-buyer-partners', 'Directory'),
  batch1Entry('BUYER', 'buyer-agencies', 2, 'buyer.agencies.scorecards', 'Partner Scorecards', 'Punctuality, fill rate, and dispute benchmarks.', 'V4BuyerPartnerOpsPanel', '/api/v1/final-ops/buyer/partners', 'v4-buyer-partners', 'Scorecards'),
  batch1Entry('BUYER', 'buyer-agencies', 3, 'buyer.agencies.preferences', 'Routing Preferences', 'Rank preferred partners by event category.', 'V4BuyerPartnerOpsPanel', '/api/v1/final-ops/buyer/partners', 'v4-buyer-partners', 'Routing'),
  batch1Entry('BUYER', 'buyer-agencies', 4, 'buyer.agencies.agreements', 'Rate Agreements', 'Active rate sheets and validity windows.', 'V4BuyerPartnerOpsPanel', '/api/v1/final-ops/buyer/partners', 'v4-buyer-partners', 'Agreements'),
  batch1Entry('BUYER', 'buyer-agencies', 5, 'buyer.agencies.restrictions', 'Blocklist & Holds', 'Documented partner quality pauses.', 'V4BuyerPartnerOpsPanel', '/api/v1/final-ops/buyer/partners', 'v4-buyer-partners', 'Holds'),

  // V4BuyerComplianceDeskPanel (2)
  batch1Entry('BUYER', 'buyer-compliance', 1, 'buyer.compliance.records', 'Compliance Pack', 'Verified statutory readiness for deployed agency shifts.', 'V4BuyerComplianceDeskPanel', '/api/v1/final-ops/buyer/compliance', 'v4-buyer-compliance', 'Compliance'),
  batch1Entry('BUYER', 'buyer-compliance', 3, 'buyer.compliance.muster-archive', 'Muster Archive', 'Immutable historical attendance logs for audits.', 'V4BuyerComplianceDeskPanel', '/api/v1/final-ops/buyer/compliance', 'v4-buyer-compliance', 'Muster Archive'),

  // V4BuyerSettingsOpsPanel (5)
  batch1Entry('BUYER', 'buyer-settings', 1, 'buyer.settings.profile', 'Property Profile', 'Billing legal entity, GSTIN, and venue metadata.', 'V4BuyerSettingsOpsPanel', '/api/v1/final-ops/buyer/settings', 'v4-buyer-settings', 'Profile'),
  batch1Entry('BUYER', 'buyer-settings', 2, 'buyer.settings.team', 'Hotel Team Access', 'Duty managers, banquet heads, and finance reviewers.', 'V4BuyerSettingsOpsPanel', '/api/v1/final-ops/buyer/settings', 'v4-buyer-settings', 'Team'),
  batch1Entry('BUYER', 'buyer-settings', 3, 'buyer.settings.approvals', 'Approval Thresholds', 'OT and booking approval sign-off limits.', 'V4BuyerSettingsOpsPanel', '/api/v1/final-ops/buyer/settings', 'v4-buyer-settings', 'Approvals'),
  batch1Entry('BUYER', 'buyer-settings', 4, 'buyer.settings.notifications', 'Alert Preferences', 'Configure shift reminder and shortfall channels.', 'V4BuyerSettingsOpsPanel', '/api/v1/final-ops/buyer/settings', 'v4-buyer-settings', 'Alerts'),
  batch1Entry('BUYER', 'buyer-settings', 5, 'buyer.settings.integrations', 'ERP References', 'Map booking IDs to internal hotel systems.', 'V4BuyerSettingsOpsPanel', '/api/v1/final-ops/buyer/settings', 'v4-buyer-settings', 'ERP'),
];

export const V4_FINAL_BATCH1_DESTINATIONS: readonly V4Batch1ManifestEntry[] = [
  ...V4_FINAL_BATCH1_ADMIN_DESTINATIONS,
  ...V4_FINAL_BATCH1_BUYER_DESTINATIONS,
];

export const V4_FINAL_BATCH1_COUNTS = {
  admin: V4_FINAL_BATCH1_ADMIN_DESTINATIONS.length, // 15
  buyer: V4_FINAL_BATCH1_BUYER_DESTINATIONS.length, // 34
  total: V4_FINAL_BATCH1_DESTINATIONS.length, // 49
} as const;

export function getV4Batch1DestinationById(id: string): V4Batch1ManifestEntry | undefined {
  return V4_FINAL_BATCH1_DESTINATIONS.find((entry) => entry.id === id);
}

export function getV4Batch1DestinationsForPanel(
  panelKey: V4Batch1PanelKey
): readonly V4Batch1ManifestEntry[] {
  return V4_FINAL_BATCH1_DESTINATIONS.filter((entry) => entry.panelKey === panelKey);
}
