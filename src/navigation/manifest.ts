/**
 * Shared 51-module / 288-destination master navigation manifest across all 5 surfaces:
 *   - ADMIN:  12 modules / 70 destinations
 *   - BUYER:  12 modules / 68 destinations
 *   - AGENCY: 12 modules / 69 destinations
 *   - WORKER:  8 modules / 48 destinations
 *   - PUBLIC:  7 modules / 33 destinations
 *
 * Strictly 4 authenticated roles (ADMIN, BUYER, AGENCY, WORKER).
 * Zero React/DOM imports; light mode only; honest capability/delivery/verification flags.
 */
import { resolveGm25Entry } from './gm25Catalog';
import type { AppSurface, NavDestination, NavModule } from './types';

export type VerificationEvidenceStatus = 'PASS' | 'FAIL' | 'PENDING';

export interface VerificationEvidence {
  readonly ref?: string;
  readonly commitSha?: string;
  readonly status: VerificationEvidenceStatus;
  readonly verifiedAt?: string;
  readonly testRef?: string;
  readonly runRef?: string;
}

export type ValidatedVerificationEvidence = {
  readonly ref: string;
  readonly commitSha: string;
  readonly status: 'PASS';
  readonly verifiedAt: string;
  readonly testRef?: string;
  readonly runRef?: string;
};

const CI_REF_REGEX = /^ci:([1-9][0-9]*):([1-9][0-9]*):([0-9a-f]{40}):([0-9a-f]{64}):([a-z0-9]+(?:[.-][a-z0-9]+)*)$/;
const COMMIT_SHA_REGEX = /^[0-9a-f]{40}$/;
const ISO_UTC_TIMESTAMP_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

export function isValidCommitSha(value: unknown): value is string {
  return typeof value === 'string' && COMMIT_SHA_REGEX.test(value);
}

export function isValidIsoUtcTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value;
  const match = ISO_UTC_TIMESTAMP_REGEX.exec(trimmed);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (year < 1970 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return false;

  const d = new Date(parsedMs);
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day &&
    d.getUTCHours() === hour &&
    d.getUTCMinutes() === minute &&
    d.getUTCSeconds() === second
  );
}

export function extractVerificationEvidenceRef(evidence: unknown): string | undefined {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return undefined;
  }
  const candidate = evidence as { ref?: unknown };
  if (typeof candidate.ref !== 'string') {
    return undefined;
  }
  const trimmed = candidate.ref;
  const match = CI_REF_REGEX.exec(trimmed);
  if (!match) {
    return undefined;
  }
  return trimmed.toLowerCase();
}

export function isPassingVerificationEvidence(
  evidence: unknown,
  destinationId?: string
): evidence is ValidatedVerificationEvidence {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return false;
  }
  const candidate = evidence as Partial<Record<keyof VerificationEvidence, unknown>>;
  if (candidate.status !== 'PASS') {
    return false;
  }
  const ref = extractVerificationEvidenceRef(evidence);
  const match = ref ? CI_REF_REGEX.exec(ref) : null;
  if (!match || match[3] !== candidate.commitSha || (destinationId !== undefined && match[5] !== destinationId)) return false;
  if (!isValidCommitSha(candidate.commitSha)) {
    return false;
  }
  if (!isValidIsoUtcTimestamp(candidate.verifiedAt)) {
    return false;
  }
  return true;
}

export type ManifestDestination = NavDestination & {
  readonly evidenceRef?: string;
  readonly evidence?: VerificationEvidence;
};

export function createWiredDestination(
  surface: AppSurface,
  moduleId: string,
  order: number,
  id: string,
  label: string,
  description: string,
  legacyTabId: string,
  options?: {
    shortLabel?: string;
    mobilePrimary?: boolean;
    evidenceRef?: string | VerificationEvidence;
    evidence?: VerificationEvidence;
  }
): ManifestDestination {
  const rawCandidate: unknown =
    options?.evidence ??
    (options?.evidenceRef && typeof options.evidenceRef === 'object' ? options.evidenceRef : undefined);
  const passingEvidence = isPassingVerificationEvidence(rawCandidate, id) ? rawCandidate : undefined;
  const verifiedRef = passingEvidence ? extractVerificationEvidenceRef(passingEvidence) : undefined;
  const isVerified = Boolean(passingEvidence && verifiedRef);
  return {
    id,
    surface,
    moduleId,
    label,
    ...(options?.shortLabel ? { shortLabel: options.shortLabel } : {}),
    description,
    legacyTabId,
    capabilityStatus: 'API_READY',
    deliveryStatus: 'WIRED',
    verificationStatus: isVerified ? 'VERIFIED' : 'UNVERIFIED',
    ...(isVerified ? { evidence: passingEvidence, evidenceRef: verifiedRef } : {}),
    mobilePrimary: options?.mobilePrimary ?? false,
    showInCommandPalette: true,
    order,
  };
}

const wired = createWiredDestination;

const WAVE_C_STATIC_IDS = new Set(["worker.shift.reporting", "worker.scan.tips", "worker.safety.guidelines", "worker.safety.respect", "public.overview.how-it-works", "public.overview.roles", "public.hotels.qr-gate", "public.hotels.reconciliation", "public.hotels.chains", "public.agencies.csv", "public.agencies.replacements", "public.agencies.settlements", "public.workers.overview", "public.workers.safety", "public.workers.appeals", "public.workers.privacy", "public.workers.guides", "public.security.dpdp", "public.security.disclosures", "public.security.terms", "public.pricing.gst", "public.pricing.enterprise", "public.pricing.faq", "public.access.sign-in"]);

// GM25_CATALOG public entries whose payload is the in-repo static copy served by
// server/v4PendingPublicApi.ts (PUBLIC_CATALOG_SLUGS -> typed constants, catalogVersion 'v4-public-1',
// zero SQL). Catalog membership is NOT an integration signal: these rows are delivered today from static
// copy, so they are classified STATIC_LOCAL exactly like the other marketing destinations, and they must
// never be promoted to WIRED + API_READY unless and until their content is served from Postgres. Rows that
// ARE backed by a live query keep INTEGRATION_PENDING through resolveGm25Entry().
const GM25_STATIC_COPY_IDS = new Set([
  'public.overview.home',
  'public.overview.cities',
  'public.overview.zero-fee',
  'public.hotels.overview',
  'public.hotels.demo',
  'public.agencies.overview',
  'public.security.architecture',
  'public.security.audit',
  'public.pricing.overview',
]);

function planned(
  surface: AppSurface,
  moduleId: string,
  order: number,
  id: string,
  label: string,
  description: string
): NavDestination {
  return {
    id,
    surface,
    moduleId,
    label,
    description,
    capabilityStatus: 'PLANNED_BACKEND',
    deliveryStatus: GM25_STATIC_COPY_IDS.has(id)
      ? 'STATIC_LOCAL'
      : resolveGm25Entry(id)
        ? 'INTEGRATION_PENDING'
        : WAVE_C_STATIC_IDS.has(id)
          ? 'STATIC_LOCAL'
          : 'NOT_AVAILABLE',
    verificationStatus: 'UNVERIFIED',
    mobilePrimary: false,
    showInCommandPalette: false,
    order,
  };
}

// ---------------------------------------------------------------------------
// ADMIN — 12 modules / 70 destinations
// ---------------------------------------------------------------------------
const ADMIN_MODULES: readonly NavModule[] = [
  {
    id: 'admin-command',
    surface: 'ADMIN',
    label: 'Command',
    group: 'Command',
    order: 1,
    destinations: [
      wired('ADMIN', 'admin-command', 1, 'admin.command.overview', 'Command Centre', 'Live operational overview, shift health, and exception-to-record links.', 'command-centre', { shortLabel: 'Command', mobilePrimary: true }),
      wired('ADMIN', 'admin-command', 2, 'admin.command.city-board', 'City Pulse Board', 'City-by-city staffing fill summary across active venues.', 'admin.command.city-board'),
      wired('ADMIN', 'admin-command', 3, 'admin.command.sla-timers', 'SLA Watchlist', 'Open shifts approaching dispatch or check-in SLA cutoffs.', 'admin.command.sla-timers'),
      wired('ADMIN', 'admin-command', 4, 'admin.command.incidents', 'Incident Command', 'Active venue incidents, urgent worker SOS triage, and escalation timeline.', 'safety-incidents', { shortLabel: 'Incidents' }),
      wired('ADMIN', 'admin-command', 5, 'admin.command.broadcasts', 'Operational Broadcasts', 'Targeted status notices for hotel and agency leads.', 'admin.command.broadcasts'),
      wired('ADMIN', 'admin-command', 6, 'admin.command.handover', 'Shift Handover Log', 'End-of-day operator desk handover notes.', 'admin.command.handover'),
    ],
  },
  {
    id: 'admin-alerts',
    surface: 'ADMIN',
    label: 'Bookings & Alerts',
    group: 'Command',
    order: 2,
    destinations: [
      wired('ADMIN', 'admin-alerts', 1, 'admin.bookings.list', 'Bookings', 'Tenant-scoped shift bookings, status lifecycle, and alerts.', 'bookings', { shortLabel: 'Alerts', mobilePrimary: true }),
      wired('ADMIN', 'admin-alerts', 2, 'admin.bookings.create', 'New Booking', 'Create a verified banquet or hospitality shift booking.', 'create', { shortLabel: 'New' }),
      wired('ADMIN', 'admin-alerts', 3, 'admin.bookings.detail', 'Shift & QR Gate', 'Seat roster, single-use gate QR checks, and shift closeout.', 'detail', { shortLabel: 'QR Gate', mobilePrimary: true }),
      wired('ADMIN', 'admin-alerts', 4, 'admin.bookings.shortfall-alerts', 'Shortfall Alerts', 'Headcount gap alerts and live muster coverage by venue zone.', 'live-muster', { shortLabel: 'Muster' }),
      wired('ADMIN', 'admin-alerts', 5, 'admin.bookings.no-show-queue', 'No-Show Recovery', 'Rapid replacement tracking for unverified arrivals.', 'standby-replacements', { shortLabel: 'Recovery' }),
      wired('ADMIN', 'admin-alerts', 6, 'admin.bookings.bulk-calendar', 'Peak Season Calendar', 'Multi-property calendar and schedule-change approval desk.', 'schedule-calendar', { shortLabel: 'Calendar' }),
    ],
  },
  {
    id: 'admin-approvals',
    surface: 'ADMIN',
    label: 'Approvals',
    group: 'Operations & Finance',
    order: 3,
    destinations: [
      wired('ADMIN', 'admin-approvals', 1, 'admin.approvals.inbox', 'Approvals', 'Unified maker-checker inbox for reports, flags, OT, and disputes.', 'admin.approvals.inbox'),
      wired('ADMIN', 'admin-approvals', 2, 'admin.approvals.rate-cards', 'Rate Card Approvals', 'Dual-approval workflow for hospitality role rate changes.', 'admin.approvals.rate-cards'),
      wired('ADMIN', 'admin-approvals', 3, 'admin.approvals.credit-limits', 'Credit Limit Reviews', 'Hotel credit ceiling increases and payment term approvals.', 'admin.approvals.credit-limits'),
      planned('ADMIN', 'admin-approvals', 4, 'admin.approvals.payout-releases', 'Payout Hold Releases', 'Exception release sign-off for held settlement batches.'),
      wired('ADMIN', 'admin-approvals', 5, 'admin.approvals.waivers', 'Fee Waiver Queue', 'Documented commercial waiver review trail.', 'admin.approvals.waivers'),
      wired('ADMIN', 'admin-approvals', 6, 'admin.approvals.history', 'Approval History', 'Unified tenant-wide approval queue and maker-checker audit trail.', 'admin.approvals.history'),
    ],
  },
  {
    id: 'admin-finance',
    surface: 'ADMIN',
    label: 'Finance & GST',
    group: 'Operations & Finance',
    order: 4,
    destinations: [
      wired('ADMIN', 'admin-finance', 1, 'admin.finance.overview', 'Finance & GST', 'Read-only GST invoice totals, schedules, and reconciliation views.', 'finance-gst', { shortLabel: 'Finance', mobilePrimary: true }),
      planned('ADMIN', 'admin-finance', 2, 'admin.finance.payout-batches', 'Payout Batch Monitor', 'Live batch settlement pipeline and retry controls.'),
      planned('ADMIN', 'admin-finance', 3, 'admin.finance.dead-letter', 'Dead-Letter Review', 'Masked payment exception queue for reconciliation.'),
      planned('ADMIN', 'admin-finance', 4, 'admin.finance.credit-notes', 'Credit & Debit Notes', 'GST-compliant invoice adjustment register.'),
      wired('ADMIN', 'admin-finance', 5, 'admin.finance.tds-register', 'TDS Summary Register', 'Period withholding summaries for statutory filing.', 'admin.finance.tds-register'),
      wired('ADMIN', 'admin-finance', 6, 'admin.finance.month-close', 'Monthly Close Pack', 'Reconciliation sign-off checklist per financial month.', 'admin.finance.month-close'),
    ],
  },
  {
    id: 'admin-reports',
    surface: 'ADMIN',
    label: 'Reports',
    group: 'Operations & Finance',
    order: 5,
    destinations: [
      wired('ADMIN', 'admin-reports', 1, 'admin.reports.overview', 'Reports', 'Operational, muster, and commercial summary reports.', 'reports', { shortLabel: 'Reports' }),
      wired('ADMIN', 'admin-reports', 2, 'admin.reports.fill-rate', 'Fill-Rate Trends', 'Agency and city fill-rate performance over time.', 'admin.reports.fill-rate'),
      wired('ADMIN', 'admin-reports', 3, 'admin.reports.attendance-sla', 'Attendance Punctuality', 'Check-in adherence and verified hours breakdown.', 'admin.reports.attendance-sla'),
      wired('ADMIN', 'admin-reports', 4, 'admin.reports.dispute-ratios', 'Dispute Ratio Report', 'Root-cause dispute volume across venues and agencies.', 'admin.reports.dispute-ratios'),
      wired('ADMIN', 'admin-reports', 5, 'admin.reports.scheduled-exports', 'Scheduled Exports', 'Automated safe CSV/PDF reporting cadence.', 'admin.reports.scheduled-exports'),
      wired('ADMIN', 'admin-reports', 6, 'admin.reports.board-pack', 'Executive Summary Pack', 'Monthly leadership metrics snapshot.', 'admin.reports.board-pack'),
    ],
  },
  {
    id: 'admin-workforce',
    surface: 'ADMIN',
    label: 'Team Leads',
    group: 'Operations & Finance',
    order: 6,
    destinations: [
      wired('ADMIN', 'admin-workforce', 1, 'admin.team-leads.overview', 'Team Leads', 'Field lead assignment, check-in verification, and attendance ops.', 'team-leads', { shortLabel: 'Leads' }),
      wired('ADMIN', 'admin-workforce', 2, 'admin.team-leads.roster', 'Captain Directory', 'Verified shift captains and coverage zones.', 'captain-roster', { shortLabel: 'Captains' }),
      wired('ADMIN', 'admin-workforce', 3, 'admin.team-leads.briefings', 'Briefing Checklists', 'Pre-shift uniform, grooming, and safety acknowledgments.', 'admin.team-leads.briefings'),
      wired('ADMIN', 'admin-workforce', 4, 'admin.team-leads.escalations', 'Field Escalations', 'On-site escalation tickets raised by captains.', 'admin.team-leads.escalations'),
      wired('ADMIN', 'admin-workforce', 5, 'admin.team-leads.ratings', 'Reliability Scores', 'Evidence-backed team lead performance scores.', 'captain-reliability', { shortLabel: 'Ratings' }),
      wired('ADMIN', 'admin-workforce', 6, 'admin.team-leads.coverage', 'Zone Coverage Map', 'Venue cluster assignment balance.', 'zone-coverage', { shortLabel: 'Zones' }),
    ],
  },
  {
    id: 'admin-disputes',
    surface: 'ADMIN',
    label: 'Disputes & Trust',
    group: 'Trust & Compliance',
    order: 7,
    destinations: [
      wired('ADMIN', 'admin-disputes', 1, 'admin.disputes.overview', 'Disputes & Trust', 'Dispute intake, recovery splits, SLA tracking, and appeals.', 'disputes-trust', { shortLabel: 'Disputes' }),
      wired('ADMIN', 'admin-disputes', 2, 'admin.disputes.arbitration', 'Arbitration Queue', 'Escalated cases awaiting neutral operator ruling.', 'admin.disputes.arbitration'),
      wired('ADMIN', 'admin-disputes', 3, 'admin.disputes.evidence-hashes', 'Evidence Hash Log', 'SHA-256 evidence digest verification records.', 'admin.disputes.evidence-hashes'),
      wired('ADMIN', 'admin-disputes', 4, 'admin.disputes.worker-appeals', 'Worker Fairness Appeals', 'Zero-fee worker appeal queue, maker-checker review, and MFA outcome tracking.', 'worker-appeals', { shortLabel: 'Appeals' }),
      wired('ADMIN', 'admin-disputes', 5, 'admin.disputes.recovery-ledger', 'Recovery Split Ledger', 'Track approved 55/45 recovery allocations.', 'admin.disputes.recovery-ledger'),
      planned('ADMIN', 'admin-disputes', 6, 'admin.disputes.preventive-actions', 'Corrective Actions', 'Post-dispute venue or agency remediation plans.'),
    ],
  },
  {
    id: 'admin-compliance',
    surface: 'ADMIN',
    label: 'DPDP & Vault',
    group: 'Trust & Compliance',
    order: 8,
    destinations: [
      wired('ADMIN', 'admin-compliance', 1, 'admin.compliance.overview', 'DPDP & Vault', 'Consent logs, marketplace readiness, and compliance vault views.', 'compliance-dpdp', { shortLabel: 'Vault' }),
      wired('ADMIN', 'admin-compliance', 2, 'admin.compliance.dsar-queue', 'Privacy Requests', 'DPDP consent logs, export/erasure queue, legal hold & retention workflow.', 'dpdp-privacy', { shortLabel: 'Privacy' }),
      planned('ADMIN', 'admin-compliance', 3, 'admin.compliance.retention', 'Retention Policies', 'Automated expiry and purge schedule rules.'),
      planned('ADMIN', 'admin-compliance', 4, 'admin.compliance.vendor-docs', 'Agency Statutory Docs', 'PF/ESIC/licence validity tracking and reminders.'),
      wired('ADMIN', 'admin-compliance', 5, 'admin.compliance.grievance-log', 'Grievance Officer Log', 'Statutory response SLA register.', 'admin.compliance.grievance-log'),
      wired('ADMIN', 'admin-compliance', 6, 'admin.compliance.certifications', 'Readiness Checklist', 'Periodic security and legal audit readiness pack.', 'admin.compliance.certifications'),
    ],
  },
  {
    id: 'admin-governance',
    surface: 'ADMIN',
    label: 'Governance',
    group: 'Trust & Compliance',
    order: 9,
    destinations: [
      wired('ADMIN', 'admin-governance', 1, 'admin.governance.overview', 'Governance', 'Governance registers, metadata engine, and policy controls.', 'governance-ops', { shortLabel: 'Govern' }),
      planned('ADMIN', 'admin-governance', 2, 'admin.governance.rbac-matrix', 'RBAC Policy Matrix', 'Role permission matrix and least-privilege reviews.'),
      planned('ADMIN', 'admin-governance', 3, 'admin.governance.rls-register', 'Tenant Isolation Audit', 'Periodic forced-RLS isolation verification register.'),
      wired('ADMIN', 'admin-governance', 4, 'admin.governance.change-log', 'Config Change Log', 'Signed record of policy and threshold changes.', 'admin.governance.change-log'),
      planned('ADMIN', 'admin-governance', 5, 'admin.governance.risk-register', 'Risk Register', 'Active operational, compliance, and fraud risks.'),
      wired('ADMIN', 'admin-governance', 6, 'admin.governance.board-evidence', 'Board Evidence Index', 'Curated governance artifacts for board review.', 'admin.governance.board-evidence'),
    ],
  },
  {
    id: 'admin-adapters',
    surface: 'ADMIN',
    label: 'Adapters & Final',
    group: 'Trust & Compliance',
    order: 10,
    destinations: [
      wired('ADMIN', 'admin-adapters', 1, 'admin.adapters.overview', 'Adapters & Final', 'External adapter configs, webhooks, and operational endpoints.', 'adapters-final', { shortLabel: 'Adapters' }),
      planned('ADMIN', 'admin-adapters', 2, 'admin.adapters.webhooks', 'Webhook Delivery Log', 'Signed outbound delivery retries and status counts.'),
      planned('ADMIN', 'admin-adapters', 3, 'admin.adapters.messaging', 'Messaging Templates', 'Approved SMS/WhatsApp shift notification templates.'),
      planned('ADMIN', 'admin-adapters', 4, 'admin.adapters.payments', 'Payment Rail Health', 'Bank and gateway adapter reconciliation health.'),
      planned('ADMIN', 'admin-adapters', 5, 'admin.adapters.api-clients', 'API Client Registry', 'Scoped integration client rotation ledger.'),
    ],
  },
  {
    id: 'admin-tenants',
    surface: 'ADMIN',
    label: 'Tenants & Flags',
    group: 'Platform & Access',
    order: 11,
    destinations: [
      wired('ADMIN', 'admin-tenants', 1, 'admin.tenants.overview', 'Tenants & Flags', 'Tenant configuration and controlled feature flag toggles.', 'tenants-flags', { shortLabel: 'Tenants' }),
      wired('ADMIN', 'admin-tenants', 2, 'admin.tenants.provisioning', 'Tenant Onboarding', 'Create and verify new hospitality tenant workspaces.', 'admin.tenants.provisioning'),
      wired('ADMIN', 'admin-tenants', 3, 'admin.tenants.rollouts', 'Staged Rollout Rules', 'Percentage and tenant-allowlist feature rollouts.', 'admin.tenants.rollouts'),
      wired('ADMIN', 'admin-tenants', 4, 'admin.tenants.quotas', 'Rate & Usage Quotas', 'Per-tenant API, import, and export safeguards.', 'admin.tenants.quotas'),
      wired('ADMIN', 'admin-tenants', 5, 'admin.tenants.maintenance', 'Maintenance Windows', 'Planned maintenance announcements and read-only gates.', 'admin.tenants.maintenance'),
    ],
  },
  {
    id: 'admin-access',
    surface: 'ADMIN',
    label: 'People & Access',
    group: 'Platform & Access',
    order: 12,
    destinations: [
      wired('ADMIN', 'admin-access', 1, 'admin.access.users', 'User Directory', 'Masked tenant user directory with inspector drawer and audited status/role controls.', 'user-directory', { shortLabel: 'Users' }),
      wired('ADMIN', 'admin-access', 2, 'admin.access.sessions', 'Active Sessions', 'Inspect and selectively revoke active cookie sessions.', 'active-sessions', { shortLabel: 'Sessions' }),
      planned('ADMIN', 'admin-access', 3, 'admin.access.invitations', 'Pending Invitations', 'Invite-only onboarding link issuance and expiry.'),
      planned('ADMIN', 'admin-access', 4, 'admin.access.audit-stream', 'Access Audit Trail', 'Immutable log of user suspensions and role changes.'),
      planned('ADMIN', 'admin-access', 5, 'admin.access.mfa-policy', 'MFA Enforcement', 'Role-scoped multi-factor policy and recovery logs.'),
      planned('ADMIN', 'admin-access', 6, 'admin.access.ip-rules', 'Network Access Rules', 'Optional allowlist policies for admin consoles.'),
    ],
  },
];

// ---------------------------------------------------------------------------
// BUYER — 12 modules / 68 destinations
// ---------------------------------------------------------------------------
const BUYER_MODULES: readonly NavModule[] = [
  {
    id: 'buyer-home',
    surface: 'BUYER',
    label: 'Hotel Home',
    group: 'Operations',
    order: 1,
    destinations: [
      wired('BUYER', 'buyer-home', 1, 'buyer.home.overview', 'Hotel Home', 'Property dashboard with today’s events, headcount, and pending actions.', 'hotel-command', { shortLabel: 'Home', mobilePrimary: true }),
      wired('BUYER', 'buyer-home', 2, 'buyer.home.today-shifts', 'Today’s Shifts', 'Live shift roster across ballrooms and F&B outlets.', 'buyer.home.today-shifts'),
      wired('BUYER', 'buyer-home', 3, 'buyer.home.alerts', 'Property Alerts', 'Shortfall, late check-in, and sign-off reminders.', 'buyer.home.alerts'),
      wired('BUYER', 'buyer-home', 4, 'buyer.home.quick-rebook', 'Quick Rebook', 'Clone recurring banquet staffing requests in seconds.', 'buyer.home.quick-rebook'),
      wired('BUYER', 'buyer-home', 5, 'buyer.home.shift-feed', 'Activity Timeline', 'Chronological shift confirmation and gate events.', 'buyer.home.shift-feed'),
      wired('BUYER', 'buyer-home', 6, 'buyer.home.contacts', 'Duty Manager Contacts', 'On-duty escalation roster for active events.', 'buyer.home.contacts'),
    ],
  },
  {
    id: 'buyer-bookings',
    surface: 'BUYER',
    label: 'Bookings',
    group: 'Operations',
    order: 2,
    destinations: [
      wired('BUYER', 'buyer-bookings', 1, 'buyer.bookings.list', 'Bookings', 'View and track all hospitality staffing requests for your property.', 'bookings', { shortLabel: 'Bookings', mobilePrimary: true }),
      wired('BUYER', 'buyer-bookings', 2, 'buyer.bookings.create', 'New Booking', 'Request banquet, steward, kitchen, or housekeeping crew.', 'create', { shortLabel: 'New' }),
      wired('BUYER', 'buyer-bookings', 3, 'buyer.bookings.templates', 'Event Templates', 'Reusable staffing mixes for weddings, galas, and conferences.', 'buyer.bookings.templates'),
      wired('BUYER', 'buyer-bookings', 4, 'buyer.bookings.drafts', 'Saved Drafts', 'Finish and submit pending event staffing drafts.', 'buyer.bookings.drafts'),
      wired('BUYER', 'buyer-bookings', 5, 'buyer.bookings.quotes', 'Quote Comparison', 'Compare agency fill guarantees and transparent pricing.', 'buyer.bookings.quotes'),
      wired('BUYER', 'buyer-bookings', 6, 'buyer.bookings.calendar', 'Event Calendar', 'Weekly and agenda view of booked and upcoming property shifts.', 'schedule-calendar', { shortLabel: 'Calendar' }),
    ],
  },
  {
    id: 'buyer-gate',
    surface: 'BUYER',
    label: 'QR & Sign-Off',
    group: 'Operations',
    order: 3,
    destinations: [
      wired('BUYER', 'buyer-gate', 1, 'buyer.gate.detail', 'QR & Sign-Off', 'Issue single-use gate QR codes and review verified attendance.', 'detail', { shortLabel: 'Gate', mobilePrimary: true }),
      wired('BUYER', 'buyer-gate', 2, 'buyer.gate.live-muster', 'Live Muster Sheet', 'Real-time headcount against booked seats per venue zone.', 'live-muster', { shortLabel: 'Live Muster' }),
      wired('BUYER', 'buyer-gate', 3, 'buyer.gate.checkouts', 'Checkout Queue', 'Verify end-of-shift sign-outs and overtime flags.', 'buyer.gate.checkouts'),
      wired('BUYER', 'buyer-gate', 4, 'buyer.gate.supervisor-pad', 'Supervisor Sign-Off', 'Digital end-of-event muster sign-off capture.', 'buyer.gate.supervisor-pad'),
      wired('BUYER', 'buyer-gate', 5, 'buyer.gate.replacements', 'Replacement Log', 'Track mid-shift crew replacements with audit trail.', 'standby-replacements', { shortLabel: 'Replacements' }),
      wired('BUYER', 'buyer-gate', 6, 'buyer.gate.uniform-check', 'Grooming Check', 'Pre-event uniform and hygiene readiness checklist.', 'buyer.gate.uniform-check'),
    ],
  },
  {
    id: 'buyer-approvals',
    surface: 'BUYER',
    label: 'OT & Edits',
    group: 'Operations',
    order: 4,
    destinations: [
      wired('BUYER', 'buyer-approvals', 1, 'buyer.approvals.ot', 'OT & Edits', 'Review overtime requests, time corrections, and shift close edits.', 'ot-corrections', { shortLabel: 'OT & Edits', mobilePrimary: true }),
      wired('BUYER', 'buyer-approvals', 2, 'buyer.approvals.pending-reports', 'Shift Report Review', 'Review and decide pending property corrections, swaps, and quotes.', 'buyer.approvals.pending-reports'),
      wired('BUYER', 'buyer-approvals', 3, 'buyer.approvals.early-release', 'Early Release Approvals', 'Authorize early checkout adjustments transparently.', 'buyer.approvals.early-release'),
      wired('BUYER', 'buyer-approvals', 4, 'buyer.approvals.break-rules', 'Meal Break Exceptions', 'Verify break deductions and shift compliance.', 'buyer.approvals.break-rules'),
      wired('BUYER', 'buyer-approvals', 5, 'buyer.approvals.headcount-edits', 'Headcount Amendments', 'Log last-minute guest-count staffing changes.', 'buyer.approvals.headcount-edits'),
      wired('BUYER', 'buyer-approvals', 6, 'buyer.approvals.history', 'Decision History', 'Audit log of property approvals and maker-checker decisions.', 'buyer.approvals.history'),
    ],
  },
  {
    id: 'buyer-venues',
    surface: 'BUYER',
    label: 'Venue Map',
    group: 'Venues & Partners',
    order: 5,
    destinations: [
      wired('BUYER', 'buyer-venues', 1, 'buyer.venues.map', 'Venue Map', 'Property geofence configuration, gates, and check-in zones.', 'buyer.venues.map'),
      wired('BUYER', 'buyer-venues', 2, 'buyer.venues.zones', 'Hall & Gate Zones', 'Configure ballroom, lawn, and service gate coordinates.', 'buyer.venues.zones'),
      wired('BUYER', 'buyer-venues', 3, 'buyer.venues.check-in-rules', 'Arrival Instructions', 'Reporting gate notes, parking, and dress code guides.', 'buyer.venues.check-in-rules'),
      wired('BUYER', 'buyer-venues', 4, 'buyer.venues.walkthrough', 'Walkthrough Checklist', 'Manual venue readiness and safety walkthrough records.', 'buyer.venues.walkthrough'),
      wired('BUYER', 'buyer-venues', 5, 'buyer.venues.multi-property', 'Property Switcher', 'Manage multiple sister properties under one group.', 'buyer.venues.multi-property'),
      wired('BUYER', 'buyer-venues', 6, 'buyer.venues.assets', 'Access Badge Rules', 'Temporary staff entry pass protocols.', 'buyer.venues.assets'),
    ],
  },
  {
    id: 'buyer-leads',
    surface: 'BUYER',
    label: 'Team Leads',
    group: 'Venues & Partners',
    order: 6,
    destinations: [
      wired('BUYER', 'buyer-leads', 1, 'buyer.leads.overview', 'Team Leads', 'Coordinate with assigned shift captains and attendance ops.', 'team-leads', { shortLabel: 'Leads' }),
      wired('BUYER', 'buyer-leads', 2, 'buyer.leads.preferred', 'Preferred Captains', 'Track top-rated shift captains across events.', 'preferred-captains', { shortLabel: 'Captains' }),
      wired('BUYER', 'buyer-leads', 3, 'buyer.leads.briefing-notes', 'Event Briefing Notes', 'VIP seating, dietary, and service pace instructions.', 'buyer.leads.briefing-notes'),
      wired('BUYER', 'buyer-leads', 4, 'buyer.leads.feedback', 'Post-Shift Feedback', 'Structured service quality ratings per shift.', 'captain-feedback', { shortLabel: 'Feedback' }),
      wired('BUYER', 'buyer-leads', 5, 'buyer.leads.incidents', 'Floor Incident Notes', 'Log safety or guest-impact incident notes with masked references.', 'safety-incidents', { shortLabel: 'Incidents' }),
    ],
  },
  {
    id: 'buyer-invoices',
    surface: 'BUYER',
    label: 'Invoices & GST',
    group: 'Finance & Issues',
    order: 7,
    destinations: [
      wired('BUYER', 'buyer-invoices', 1, 'buyer.invoices.overview', 'Invoices & GST', 'Read-only GST invoices, schedules, and payment references.', 'invoices-gst', { shortLabel: 'Invoices' }),
      planned('BUYER', 'buyer-invoices', 2, 'buyer.invoices.fy-schedule', 'Monthly Billing Summary', 'FY month-by-month hospitality staffing spend.'),
      planned('BUYER', 'buyer-invoices', 3, 'buyer.invoices.gst-downloads', 'GST Tax Downloads', 'Export GST-compliant tax invoice PDFs.'),
      planned('BUYER', 'buyer-invoices', 4, 'buyer.invoices.purchase-orders', 'PO & Cost Centres', 'Map shift bookings to banquet cost centres.'),
      planned('BUYER', 'buyer-invoices', 5, 'buyer.invoices.credit-notes', 'Adjustment Notes', 'Review applied credit and recovery notes.'),
      planned('BUYER', 'buyer-invoices', 6, 'buyer.invoices.payment-status', 'Settlement Status', 'Track invoice verification and cleared dates.'),
    ],
  },
  {
    id: 'buyer-disputes',
    surface: 'BUYER',
    label: 'Disputes',
    group: 'Finance & Issues',
    order: 8,
    destinations: [
      wired('BUYER', 'buyer-disputes', 1, 'buyer.disputes.overview', 'Disputes', 'Raise and track attendance, billing, or service disputes.', 'disputes', { shortLabel: 'Disputes' }),
      planned('BUYER', 'buyer-disputes', 2, 'buyer.disputes.new-case', 'Open Dispute Case', 'Submit structured dispute with evidence hash metadata.'),
      planned('BUYER', 'buyer-disputes', 3, 'buyer.disputes.sla-status', 'SLA Resolution Tracker', 'Live turnaround timers for open property disputes.'),
      planned('BUYER', 'buyer-disputes', 4, 'buyer.disputes.outcomes', 'Resolved Outcomes', 'Historical rulings and approved adjustment splits.'),
      planned('BUYER', 'buyer-disputes', 5, 'buyer.disputes.appeals', 'Review Requests', 'Submit additional evidence on under-review cases.'),
      wired('BUYER', 'buyer-disputes', 6, 'buyer.disputes.patterns', 'Recurring Issues', 'Spot repeat causes across roles or venues.', 'buyer.disputes.patterns'),
    ],
  },
  {
    id: 'buyer-analytics',
    surface: 'BUYER',
    label: 'Spend & Analytics',
    group: 'Finance & Issues',
    order: 9,
    destinations: [
      wired('BUYER', 'buyer-analytics', 1, 'buyer.analytics.spend', 'Spend Dashboard', 'Budget vs actual hospitality staffing outlay.', 'buyer.analytics.spend'),
      wired('BUYER', 'buyer-analytics', 2, 'buyer.analytics.role-mix', 'Role Demand Mix', 'Hours distribution across stewards, chefs, and hosts.', 'buyer.analytics.role-mix'),
      wired('BUYER', 'buyer-analytics', 3, 'buyer.analytics.overtime', 'Overtime Analysis', 'Identify events driving avoidable overtime hours.', 'buyer.analytics.overtime'),
      wired('BUYER', 'buyer-analytics', 4, 'buyer.analytics.fill-speed', 'Fill Reliability', 'Time-to-fill trends by shift lead time.', 'buyer.analytics.fill-speed'),
      wired('BUYER', 'buyer-analytics', 5, 'buyer.analytics.exports', 'Finance Exports', 'Export masked reconciliation summaries.', 'buyer.analytics.exports'),
    ],
  },
  {
    id: 'buyer-agencies',
    surface: 'BUYER',
    label: 'Agency Partners',
    group: 'Venues & Partners',
    order: 10,
    destinations: [
      wired('BUYER', 'buyer-agencies', 1, 'buyer.agencies.directory', 'Approved Agencies', 'Verified staffing partners active at your property.', 'approved-agencies', { shortLabel: 'Agencies' }),
      wired('BUYER', 'buyer-agencies', 2, 'buyer.agencies.scorecards', 'Partner Scorecards', 'Punctuality, fill rate, and dispute benchmarks.', 'buyer.agencies.scorecards'),
      wired('BUYER', 'buyer-agencies', 3, 'buyer.agencies.preferences', 'Routing Preferences', 'Rank preferred partners by event category.', 'buyer.agencies.preferences'),
      wired('BUYER', 'buyer-agencies', 4, 'buyer.agencies.agreements', 'Rate Agreements', 'Active rate sheets and validity windows.', 'buyer.agencies.agreements'),
      wired('BUYER', 'buyer-agencies', 5, 'buyer.agencies.restrictions', 'Blocklist & Holds', 'Documented partner quality pauses.', 'buyer.agencies.restrictions'),
    ],
  },
  {
    id: 'buyer-compliance',
    surface: 'BUYER',
    label: 'Safety & Compliance',
    group: 'Finance & Issues',
    order: 11,
    destinations: [
      wired('BUYER', 'buyer-compliance', 1, 'buyer.compliance.records', 'Compliance Pack', 'Verified statutory readiness for deployed agency shifts.', 'buyer.compliance.records'),
      planned('BUYER', 'buyer-compliance', 2, 'buyer.compliance.safety', 'Safety Briefings', 'Track completion of venue safety protocols.'),
      wired('BUYER', 'buyer-compliance', 3, 'buyer.compliance.muster-archive', 'Muster Archive', 'Immutable historical attendance logs for audits.', 'buyer.compliance.muster-archive'),
      wired('BUYER', 'buyer-compliance', 4, 'buyer.compliance.dpdp', 'Data Privacy Controls', 'Role-scoped DPDP privacy consent and export/erasure summary.', 'dpdp-privacy', { shortLabel: 'Privacy' }),
      wired('BUYER', 'buyer-compliance', 5, 'buyer.compliance.incidents', 'HSE Incident Register', 'Immediate venue SOS acknowledgement and workplace incident register.', 'safety-sos', { shortLabel: 'HSE & SOS' }),
    ],
  },
  {
    id: 'buyer-settings',
    surface: 'BUYER',
    label: 'Property Settings',
    group: 'Venues & Partners',
    order: 12,
    destinations: [
      wired('BUYER', 'buyer-settings', 1, 'buyer.settings.profile', 'Property Profile', 'Billing legal entity, GSTIN, and venue metadata.', 'buyer.settings.profile'),
      wired('BUYER', 'buyer-settings', 2, 'buyer.settings.team', 'Hotel Team Access', 'Duty managers, banquet heads, and finance reviewers.', 'buyer.settings.team'),
      wired('BUYER', 'buyer-settings', 3, 'buyer.settings.approvals', 'Approval Thresholds', 'OT and booking approval sign-off limits.', 'buyer.settings.approvals'),
      wired('BUYER', 'buyer-settings', 4, 'buyer.settings.notifications', 'Alert Preferences', 'Configure shift reminder and shortfall channels.', 'buyer.settings.notifications'),
      wired('BUYER', 'buyer-settings', 5, 'buyer.settings.integrations', 'ERP References', 'Map booking IDs to internal hotel systems.', 'buyer.settings.integrations'),
      wired('BUYER', 'buyer-settings', 6, 'buyer.settings.sessions', 'My Browser Sessions', 'Review and sign out active browser sessions.', 'buyer.settings.sessions'),
    ],
  },
];

// ---------------------------------------------------------------------------
// AGENCY — 12 modules / 69 destinations
// ---------------------------------------------------------------------------
const AGENCY_MODULES: readonly NavModule[] = [
  {
    id: 'agency-home',
    surface: 'AGENCY',
    label: 'Agency Home',
    group: 'Dispatch',
    order: 1,
    destinations: [
      wired('AGENCY', 'agency-home', 1, 'agency.home.overview', 'Agency Home', 'Dispatch command view of open demands, crew fill, and alerts.', 'agency-command', { shortLabel: 'Home', mobilePrimary: true }),
      wired('AGENCY', 'agency-home', 2, 'agency.home.urgent-fill', 'Urgent Gaps', 'Shifts starting within 24 hours needing confirmed crew.', 'agency.home.urgent-fill'),
      wired('AGENCY', 'agency-home', 3, 'agency.home.check-in-live', 'Live Arrival Pulse', 'Real-time check-in tracking across active venues.', 'agency.home.check-in-live'),
      wired('AGENCY', 'agency-home', 4, 'agency.home.sla-health', 'SLA Scorecard', 'Current punctuality and replacement speed standing.', 'agency-sla', { shortLabel: 'SLA' }),
      wired('AGENCY', 'agency-home', 5, 'agency.home.notifications', 'Dispatch Feed', 'Hotel booking updates, edits, and approvals.', 'agency.home.notifications'),
      wired('AGENCY', 'agency-home', 6, 'agency.home.handover', 'Desk Handover', 'Night/day dispatcher shift notes.', 'agency.home.handover'),
    ],
  },
  {
    id: 'agency-jobs',
    surface: 'AGENCY',
    label: 'Bookings',
    group: 'Dispatch',
    order: 2,
    destinations: [
      wired('AGENCY', 'agency-jobs', 1, 'agency.jobs.list', 'Bookings', 'Available and assigned hospitality shift bookings.', 'bookings', { shortLabel: 'Jobs', mobilePrimary: true }),
      wired('AGENCY', 'agency-jobs', 2, 'agency.jobs.open-bids', 'Open Shift Bids', 'Respond to incoming hotel staffing demands.', 'agency.jobs.open-bids'),
      wired('AGENCY', 'agency-jobs', 3, 'agency.jobs.confirmed', 'Confirmed Calendar', 'Weekly and agenda view of confirmed agency shifts and schedule requests.', 'schedule-calendar', { shortLabel: 'Calendar' }),
      wired('AGENCY', 'agency-jobs', 4, 'agency.jobs.quotes', 'Quote Builder', 'Transparent rate cards and headcount commitments.', 'quote-builder', { shortLabel: 'Quotes' }),
      wired('AGENCY', 'agency-jobs', 5, 'agency.jobs.amendments', 'Client Changes', 'Review incoming swap requests and client shift quotes.', 'unified-approvals', { shortLabel: 'Changes' }),
      wired('AGENCY', 'agency-jobs', 6, 'agency.jobs.history', 'Completed Shifts', 'Closed bookings with verified muster counts.', 'agency.jobs.history'),
    ],
  },
  {
    id: 'agency-dispatch',
    surface: 'AGENCY',
    label: 'Roster & QR Gate',
    group: 'Dispatch',
    order: 3,
    destinations: [
      wired('AGENCY', 'agency-dispatch', 1, 'agency.dispatch.detail', 'Roster & QR Gate', 'Assign crew seats, manage replacements, and verify QR scans.', 'detail', { shortLabel: 'QR Gate', mobilePrimary: true }),
      wired('AGENCY', 'agency-dispatch', 2, 'agency.dispatch.board', 'Dispatch Board', 'Seat-by-seat fill progress with confirmation tags.', 'agency.dispatch.board'),
      wired('AGENCY', 'agency-dispatch', 3, 'agency.dispatch.replacements', 'Swap & Replace', 'Non-destructive worker seat substitution log.', 'standby-replacements', { shortLabel: 'Swaps' }),
      wired('AGENCY', 'agency-dispatch', 4, 'agency.dispatch.no-show', 'Late & No-Show Desk', 'Flag missing arrivals and assign standby staff.', 'no-show-desk', { shortLabel: 'No-Show' }),
      wired('AGENCY', 'agency-dispatch', 5, 'agency.dispatch.transport', 'Reporting Logistics', 'Reporting times, gate notes, and uniform checks.', 'agency.dispatch.transport'),
      wired('AGENCY', 'agency-dispatch', 6, 'agency.dispatch.reports', 'Submit Shift Report', 'Send verified muster revisions for hotel approval.', 'agency.dispatch.reports'),
    ],
  },
  {
    id: 'agency-crew',
    surface: 'AGENCY',
    label: 'CSV Import',
    group: 'Crew & Supply',
    order: 4,
    destinations: [
      wired('AGENCY', 'agency-crew', 1, 'agency.crew.csv-import', 'CSV Import', 'Bulk roster validation and masked worker CSV onboarding.', 'agency.crew.csv-import'),
      wired('AGENCY', 'agency-crew', 2, 'agency.crew.directory', 'Crew Directory', 'Verified staff profiles filtered by hospitality skill.', 'agency.crew.directory'),
      wired('AGENCY', 'agency-crew', 3, 'agency.crew.skills', 'Role Skill Tags', 'Banquet, steward, kitchen helper, and housekeeping tags.', 'agency.crew.skills'),
      wired('AGENCY', 'agency-crew', 4, 'agency.crew.availability', 'Availability Grid', 'Track weekly crew availability and rest windows.', 'agency.crew.availability'),
      wired('AGENCY', 'agency-crew', 5, 'agency.crew.attendance-log', 'Attendance History', 'Verified shift completion counts per worker.', 'agency.crew.attendance-log'),
      wired('AGENCY', 'agency-crew', 6, 'agency.crew.training', 'Grooming & Safety', 'Orientation and service standard completion logs.', 'agency.crew.training'),
    ],
  },
  {
    id: 'agency-leads',
    surface: 'AGENCY',
    label: 'Team Leads',
    group: 'Crew & Supply',
    order: 5,
    destinations: [
      wired('AGENCY', 'agency-leads', 1, 'agency.leads.overview', 'Team Leads', 'Manage field supervisors, attendance ops, and briefings.', 'team-leads', { shortLabel: 'Leads', mobilePrimary: true }),
      wired('AGENCY', 'agency-leads', 2, 'agency.leads.assignments', 'Captain Assignments', 'Allocate verified captains to multi-shift venues.', 'captain-assignments', { shortLabel: 'Captains' }),
      wired('AGENCY', 'agency-leads', 3, 'agency.leads.checklists', 'Pre-Shift Checklists', 'Confirm reporting, uniform, and gate briefing status.', 'agency.leads.checklists'),
      wired('AGENCY', 'agency-leads', 4, 'agency.leads.escalations', 'On-Site Escalations', 'Respond to supervisor safety incidents and urgent worker SOS alerts.', 'safety-incidents', { shortLabel: 'Safety' }),
      wired('AGENCY', 'agency-leads', 5, 'agency.leads.performance', 'Captain Scorecard', 'Track punctuality and muster accuracy by lead.', 'captain-performance', { shortLabel: 'Scores' }),
      wired('AGENCY', 'agency-leads', 6, 'agency.leads.communications', 'Briefing Notices', 'Push gate and timing updates to shift leads.', 'agency.leads.communications'),
    ],
  },
  {
    id: 'agency-vault',
    surface: 'AGENCY',
    label: 'Vault & Ready',
    group: 'Compliance & Payouts',
    order: 6,
    destinations: [
      wired('AGENCY', 'agency-vault', 1, 'agency.vault.overview', 'Vault & Ready', 'Compliance vault status, document validity, and readiness gates.', 'compliance-vault', { shortLabel: 'Vault' }),
      planned('AGENCY', 'agency-vault', 2, 'agency.vault.licences', 'Labour Licences', 'Track statutory registration expiry reminders.'),
      planned('AGENCY', 'agency-vault', 3, 'agency.vault.pf-esic', 'PF & ESIC Proof', 'Monthly statutory deposit verification pack.'),
      wired('AGENCY', 'agency-vault', 4, 'agency.vault.gst', 'GST Compliance', 'Return status and invoice alignment checks.', 'agency.vault.gst'),
      planned('AGENCY', 'agency-vault', 5, 'agency.vault.insurance', 'Liability Cover', 'Active group accident and venue cover certificates.'),
      wired('AGENCY', 'agency-vault', 6, 'agency.vault.audits', 'Audit Findings', 'Track remediation items from periodic compliance checks.', 'agency.vault.audits'),
    ],
  },
  {
    id: 'agency-onboarding',
    surface: 'AGENCY',
    label: 'Onboarding',
    group: 'Compliance & Payouts',
    order: 7,
    destinations: [
      wired('AGENCY', 'agency-onboarding', 1, 'agency.onboarding.overview', 'Onboarding', 'Agency verification workflow, legal profile, and readiness steps.', 'onboarding', { shortLabel: 'Onboard' }),
      wired('AGENCY', 'agency-onboarding', 2, 'agency.onboarding.kyb', 'Business Verification', 'Entity registration and signatory verification status.', 'agency.onboarding.kyb'),
      planned('AGENCY', 'agency-onboarding', 3, 'agency.onboarding.bank', 'Settlement Account', 'Verified bank account change request workflow.'),
      wired('AGENCY', 'agency-onboarding', 4, 'agency.onboarding.agreements', 'Platform Terms', 'Signed SLA, zero-worker-fee, and conduct terms.', 'agency.onboarding.agreements'),
      wired('AGENCY', 'agency-onboarding', 5, 'agency.onboarding.service-cities', 'Operating Cities', 'Configure zones and banquet hubs you serve.', 'agency.onboarding.service-cities'),
      planned('AGENCY', 'agency-onboarding', 6, 'agency.onboarding.go-live', 'Go-Live Checklist', 'Final gate check before bidding on live hotel shifts.'),
    ],
  },
  {
    id: 'agency-disputes',
    surface: 'AGENCY',
    label: 'Disputes',
    group: 'Compliance & Payouts',
    order: 8,
    destinations: [
      wired('AGENCY', 'agency-disputes', 1, 'agency.disputes.overview', 'Disputes', 'Respond to shift, muster, or billing disputes with evidence.', 'disputes', { shortLabel: 'Disputes' }),
      wired('AGENCY', 'agency-disputes', 2, 'agency.disputes.evidence', 'Evidence Submissions', 'Upload SHA-256 digest metadata for contested shifts.', 'agency.disputes.evidence'),
      wired('AGENCY', 'agency-disputes', 3, 'agency.disputes.appeals', 'Worker Appeal Responses', 'Respond promptly to zero-fee worker fairness appeals.', 'agency.disputes.appeals'),
      wired('AGENCY', 'agency-disputes', 4, 'agency.disputes.sla', 'Response Timers', 'Track dispute SLA deadlines to avoid default rulings.', 'agency.disputes.sla'),
      wired('AGENCY', 'agency-disputes', 5, 'agency.disputes.splits', 'Recovery Split Outcomes', 'Review finalized dispute resolution allocations.', 'agency.disputes.splits'),
      wired('AGENCY', 'agency-disputes', 6, 'agency.disputes.history', 'Closed Case Log', 'Historical rulings and lessons learned.', 'agency.disputes.history'),
    ],
  },
  {
    id: 'agency-settlements',
    surface: 'AGENCY',
    label: 'Settlements',
    group: 'Compliance & Payouts',
    order: 9,
    destinations: [
      planned('AGENCY', 'agency-settlements', 1, 'agency.settlements.summary', 'Settlement Tracker', 'View cleared and pending shift settlement batches.'),
      planned('AGENCY', 'agency-settlements', 2, 'agency.settlements.invoices', 'Agency Invoices', 'Monthly billing statements and GST breakdowns.'),
      planned('AGENCY', 'agency-settlements', 3, 'agency.settlements.holds', 'Held Adjustments', 'Inspect items awaiting dispute or muster clearance.'),
      wired('AGENCY', 'agency-settlements', 4, 'agency.settlements.tds', 'TDS Statements', 'Withholding summary certificates by quarter.', 'agency.settlements.tds'),
      wired('AGENCY', 'agency-settlements', 5, 'agency.settlements.exports', 'Ledger Exports', 'Download reconciliation-ready CSV summaries.', 'agency.settlements.exports'),
    ],
  },
  {
    id: 'agency-reliability',
    surface: 'AGENCY',
    label: 'Fill Rate & SLA',
    group: 'Crew & Supply',
    order: 10,
    destinations: [
      wired('AGENCY', 'agency-reliability', 1, 'agency.reliability.metrics', 'SLA Dashboard', 'Fill rate, punctuality, and verified shift completion KPIs.', 'agency.reliability.metrics'),
      wired('AGENCY', 'agency-reliability', 2, 'agency.reliability.variance', 'Variance Analysis', 'Booked vs verified headcount variance breakdown.', 'agency.reliability.variance'),
      wired('AGENCY', 'agency-reliability', 3, 'agency.reliability.hotels', 'Hotel Feedback', 'Aggregated property service quality scores.', 'hotel-feedback', { shortLabel: 'Hotels' }),
      wired('AGENCY', 'agency-reliability', 4, 'agency.reliability.tier', 'Standing & Tiers', 'Compliance and SLA tier qualification status.', 'standing-tier', { shortLabel: 'Standing' }),
      planned('AGENCY', 'agency-reliability', 5, 'agency.reliability.actions', 'Improvement Plan', 'Tracked targets to raise dispatch reliability.'),
    ],
  },
  {
    id: 'agency-standby',
    surface: 'AGENCY',
    label: 'Standby Bench',
    group: 'Crew & Supply',
    order: 11,
    destinations: [
      wired('AGENCY', 'agency-standby', 1, 'agency.standby.pool', 'Standby Pool', 'On-call backup workers ready for urgent dispatch.', 'standby-pool', { shortLabel: 'Pool' }),
      wired('AGENCY', 'agency-standby', 2, 'agency.standby.callouts', 'Rapid Callouts', 'Dispatch urgent replacement invites by zone.', 'rapid-callouts', { shortLabel: 'Callouts' }),
      wired('AGENCY', 'agency-standby', 3, 'agency.standby.confirmations', 'Confirmation Queue', 'Live acceptance status of backup offers.', 'confirmation-queue', { shortLabel: 'Queue' }),
      wired('AGENCY', 'agency-standby', 4, 'agency.standby.zones', 'Hub Readiness', 'Standby depth per city cluster and shift window.', 'standby-zones', { shortLabel: 'Zones' }),
      wired('AGENCY', 'agency-standby', 5, 'agency.standby.history', 'Replacement Log', 'Historical standby fill times and outcomes.', 'standby-history', { shortLabel: 'History' }),
    ],
  },
  {
    id: 'agency-settings',
    surface: 'AGENCY',
    label: 'Agency Settings',
    group: 'Compliance & Payouts',
    order: 12,
    destinations: [
      wired('AGENCY', 'agency-settings', 1, 'agency.settings.profile', 'Agency Profile', 'Legal name, GSTIN, and primary operations contacts.', 'agency.settings.profile'),
      wired('AGENCY', 'agency-settings', 2, 'agency.settings.team', 'Dispatcher Access', 'Manage dispatcher and compliance staff roles.', 'agency.settings.team'),
      wired('AGENCY', 'agency-settings', 3, 'agency.settings.notifications', 'Alert Rules', 'Configure urgent gap and dispute notifications.', 'agency.settings.notifications'),
      wired('AGENCY', 'agency-settings', 4, 'agency.settings.templates', 'Roster Templates', 'Save recurring crew mixes for fast assignment.', 'agency.settings.templates'),
      wired('AGENCY', 'agency-settings', 5, 'agency.settings.privacy', 'Data Handling', 'Zero raw-PII export rules and consent summary.', 'agency.settings.privacy'),
      wired('AGENCY', 'agency-settings', 6, 'agency.settings.sessions', 'My Agency Sessions', 'Inspect and sign out active browser sessions.', 'agency.settings.sessions'),
    ],
  },
];

// ---------------------------------------------------------------------------
// WORKER — 8 modules / 48 destinations
// ---------------------------------------------------------------------------
const WORKER_MODULES: readonly NavModule[] = [
  {
    id: 'worker-shift',
    surface: 'WORKER',
    label: 'My Shift',
    group: 'Work',
    order: 1,
    destinations: [
      wired('WORKER', 'worker-shift', 1, 'worker.shift.current', 'My Shift', 'Assigned shift hero with honest offline sync status and thumb-zone Running Late/SOS drawers.', 'my-shift', { shortLabel: 'My Shift', mobilePrimary: true }),
      planned('WORKER', 'worker-shift', 2, 'worker.shift.reporting', 'Reporting Guide', 'Gate location, timing, and uniform checklist.'),
      wired('WORKER', 'worker-shift', 3, 'worker.shift.captain', 'Team Lead Contact', 'Masked shift captain escalation instructions.', 'worker.shift.captain'),
      wired('WORKER', 'worker-shift', 4, 'worker.shift.checklist', 'Shift Checklist', 'Pre-shift safety and arrival confirmation steps.', 'worker.shift.checklist'),
      wired('WORKER', 'worker-shift', 5, 'worker.shift.break-timer', 'Break Log', 'Simple shift start, break, and finish timestamps.', 'worker.shift.break-timer'),
      wired('WORKER', 'worker-shift', 6, 'worker.shift.summary', 'Shift Summary', 'Post-shift verified attendance confirmation.', 'worker.shift.summary'),
    ],
  },
  {
    id: 'worker-scan',
    surface: 'WORKER',
    label: 'Scan QR',
    group: 'Work',
    order: 2,
    destinations: [
      wired('WORKER', 'worker-scan', 1, 'worker.scan.gate', 'Scan QR', 'Single-use gate QR scanner with honest no-assignment fallback.', 'scan-qr', { shortLabel: 'Scan QR', mobilePrimary: true }),
      wired('WORKER', 'worker-scan', 2, 'worker.scan.offline-queue', 'Offline Retry Queue', 'Pending gate scans synced safely when back online.', 'worker.scan.offline-queue'),
      wired('WORKER', 'worker-scan', 3, 'worker.scan.receipts', 'Scan Receipts', 'Timestamped confirmation proofs for check-in/out.', 'worker.scan.receipts'),
      wired('WORKER', 'worker-scan', 4, 'worker.scan.fallback', 'Manual Help Desk', 'Request captain verification when camera fails.', 'worker.scan.fallback'),
      wired('WORKER', 'worker-scan', 5, 'worker.scan.history', 'Recent Scans', 'Past verified check-in and check-out timestamps.', 'worker.scan.history'),
      planned('WORKER', 'worker-scan', 6, 'worker.scan.tips', 'Scanner Guide', 'Quick tips for low-light banquet service gates.'),
    ],
  },
  {
    id: 'worker-earnings',
    surface: 'WORKER',
    label: 'Earnings',
    group: 'Pay',
    order: 3,
    destinations: [
      wired('WORKER', 'worker-earnings', 1, 'worker.earnings.overview', 'Earnings', 'Read-only shift pay mirror — ₹0 worker fee forever · No worker wallet · Direct bank DBT.', 'earnings', { shortLabel: 'Earnings', mobilePrimary: true }),
      wired('WORKER', 'worker-earnings', 2, 'worker.earnings.statements', 'Shift Statements', 'Itemized pay summary for each completed event.', 'worker.earnings.statements'),
      planned('WORKER', 'worker-earnings', 3, 'worker.earnings.overtime', 'Approved Overtime', 'Track approved extra hours clearly per shift.'),
      wired('WORKER', 'worker-earnings', 4, 'worker.earnings.zero-fee', '₹0 Fee Guarantee', 'Clear breakdown showing zero platform fee deductions.', 'worker.earnings.zero-fee'),
      planned('WORKER', 'worker-earnings', 5, 'worker.earnings.status', 'Payment Tracker', 'Status confirmation from verified shift to bank transfer.'),
      planned('WORKER', 'worker-earnings', 6, 'worker.earnings.history', 'Monthly Summary', 'Simple calendar summary of completed shifts.'),
    ],
  },
  {
    id: 'worker-trust',
    surface: 'WORKER',
    label: 'Trust & KYC',
    group: 'Trust',
    order: 4,
    destinations: [
      wired('WORKER', 'worker-trust', 1, 'worker.trust.overview', 'Trust & KYC', 'Verification readiness, consent status, and work profile.', 'trust-kyc', { shortLabel: 'Trust & KYC', mobilePrimary: true }),
      wired('WORKER', 'worker-trust', 2, 'worker.trust.badges', 'Verified Badges', 'Role skill tags and completed shift milestones.', 'worker.trust.badges'),
      wired('WORKER', 'worker-trust', 3, 'worker.trust.conduct', 'Rights & Conduct', 'Worker protections, fair pay, and safe-work rules.', 'worker.trust.conduct'),
      wired('WORKER', 'worker-trust', 4, 'worker.trust.consent', 'Privacy Consent', 'View, grant, or withdraw DPDP consent and submit privacy requests.', 'dpdp-privacy', { shortLabel: 'Privacy' }),
      planned('WORKER', 'worker-trust', 5, 'worker.trust.documents', 'Verification Status', 'Masked pass/fail verification status with zero raw IDs.'),
      planned('WORKER', 'worker-trust', 6, 'worker.trust.support', 'Help & Escalation', 'Direct worker support desk contact pathways.'),
    ],
  },
  {
    id: 'worker-schedule',
    surface: 'WORKER',
    label: 'Schedule & Offers',
    group: 'Work',
    order: 5,
    destinations: [
      wired('WORKER', 'worker-schedule', 1, 'worker.schedule.offers', 'Shift Offers', 'Accept or decline incoming hospitality shift invitations.', 'worker.schedule.offers'),
      wired('WORKER', 'worker-schedule', 2, 'worker.schedule.upcoming', 'Upcoming Shifts', 'Accepted events sorted chronologically.', 'schedule-calendar', { shortLabel: 'Schedule' }),
      wired('WORKER', 'worker-schedule', 3, 'worker.schedule.availability', 'My Availability', 'Set preferred days, shift windows, and zones.', 'worker.schedule.availability'),
      wired('WORKER', 'worker-schedule', 4, 'worker.schedule.past', 'Past Shifts', 'Completed assignments and verified hours.', 'worker.schedule.past'),
      wired('WORKER', 'worker-schedule', 5, 'worker.schedule.reminders', 'Arrival Reminders', 'Manage pre-shift reporting reminders.', 'worker.schedule.reminders'),
      wired('WORKER', 'worker-schedule', 6, 'worker.schedule.cancellation', 'Cancellation Notice', 'Transparent notice rules if plans change.', 'worker.schedule.cancellation'),
    ],
  },
  {
    id: 'worker-appeals',
    surface: 'WORKER',
    label: 'Fairness Appeals',
    group: 'Trust',
    order: 6,
    destinations: [
      wired('WORKER', 'worker-appeals', 1, 'worker.appeals.submit', 'Raise Appeal', 'Zero-fee fairness appeal for attendance or rating disputes.', 'worker-appeals', { shortLabel: 'Appeals' }),
      wired('WORKER', 'worker-appeals', 2, 'worker.appeals.open', 'Active Appeals', 'Live status and expected turnaround date for open worker appeals.', 'worker-appeals-open', { shortLabel: 'Open' }),
      wired('WORKER', 'worker-appeals', 3, 'worker.appeals.resolved', 'Past Outcomes', 'Written outcome summary for closed appeals.', 'worker.appeals.resolved'),
      wired('WORKER', 'worker-appeals', 4, 'worker.appeals.evidence', 'Add Evidence Note', 'Submit shift timing or witness context safely.', 'worker.appeals.evidence'),
      wired('WORKER', 'worker-appeals', 5, 'worker.appeals.sla', 'Appeal Timeline', 'Clear SLA milestones from intake to decision.', 'worker.appeals.sla'),
      wired('WORKER', 'worker-appeals', 6, 'worker.appeals.rights', 'Fairness Policy', 'Plain-language guide to worker protection rules.', 'worker.appeals.rights'),
    ],
  },
  {
    id: 'worker-safety',
    surface: 'WORKER',
    label: 'Safety & Conduct',
    group: 'Trust',
    order: 7,
    destinations: [
      wired('WORKER', 'worker-safety', 1, 'worker.safety.report', 'Safety Report', 'Trigger urgent worker SOS alerts and flag unsafe venue conditions.', 'safety-incidents', { shortLabel: 'Safety & SOS' }),
      planned('WORKER', 'worker-safety', 2, 'worker.safety.emergency', 'Emergency Contacts', 'Venue security and rapid escalation numbers.'),
      planned('WORKER', 'worker-safety', 3, 'worker.safety.guidelines', 'Venue Safety Rules', 'Kitchen, banquet floor, and late-night transport tips.'),
      planned('WORKER', 'worker-safety', 4, 'worker.safety.respect', 'Dignity Charter', 'Zero-tolerance harassment policy and reporting path.'),
      planned('WORKER', 'worker-safety', 5, 'worker.safety.check-in', 'Safe Arrival Note', 'Confirm safe return after late banquet shifts.'),
      planned('WORKER', 'worker-safety', 6, 'worker.safety.training', 'Quick Refresher', 'Short mobile-friendly hospitality safety guides.'),
    ],
  },
  {
    id: 'worker-account',
    surface: 'WORKER',
    label: 'Language & Privacy',
    group: 'Trust',
    order: 8,
    destinations: [
      wired('WORKER', 'worker-account', 1, 'worker.account.language', 'Language Choice', 'Switch between English and supported Indian languages.', 'worker.account.language'),
      wired('WORKER', 'worker-account', 2, 'worker.account.profile', 'Work Profile', 'Display name, preferred roles, and operating city.', 'worker.account.profile'),
      wired('WORKER', 'worker-account', 3, 'worker.account.notifications', 'Alert Settings', 'Control shift offer and payout notification preferences.', 'worker.account.notifications'),
      planned('WORKER', 'worker-account', 4, 'worker.account.data-copy', 'My Data Summary', 'Request a readable summary of stored work records.'),
      wired('WORKER', 'worker-account', 5, 'worker.account.devices', 'Signed-In Devices', 'View and sign out active mobile sessions.', 'worker.account.devices'),
      planned('WORKER', 'worker-account', 6, 'worker.account.help', 'FAQ & Help', 'Answers to common check-in, QR, and shift questions.'),
    ],
  },
];

// ---------------------------------------------------------------------------
// PUBLIC — 7 modules / 33 destinations
// ---------------------------------------------------------------------------
const PUBLIC_MODULES: readonly NavModule[] = [
  {
    id: 'public-overview',
    surface: 'PUBLIC',
    label: 'Overview',
    group: 'Platform',
    order: 1,
    destinations: [
      planned('PUBLIC', 'public-overview', 1, 'public.overview.home', 'Platform Home', 'Hospitality staffing operations built for verified shifts.'),
      planned('PUBLIC', 'public-overview', 2, 'public.overview.how-it-works', 'How It Works', 'From event request to single-use QR attendance and GST close.'),
      planned('PUBLIC', 'public-overview', 3, 'public.overview.cities', 'Operating Cities', 'Current metropolitan hospitality coverage.'),
      planned('PUBLIC', 'public-overview', 4, 'public.overview.roles', 'Role Catalog', 'Hospitality banquet, kitchen, steward, and housekeeping roles.'),
      planned('PUBLIC', 'public-overview', 5, 'public.overview.zero-fee', '₹0 Worker Fee Pledge', 'Permanent zero-fee commitment for every worker.'),
    ],
  },
  {
    id: 'public-hotels',
    surface: 'PUBLIC',
    label: 'For Hotels',
    group: 'Solutions',
    order: 2,
    destinations: [
      planned('PUBLIC', 'public-hotels', 1, 'public.hotels.overview', 'Hotel Operations', 'Eliminate unverified muster sheets and billing surprises.'),
      planned('PUBLIC', 'public-hotels', 2, 'public.hotels.qr-gate', 'QR Gate Verification', 'Single-use check-in/out tokens anchored to venue gates.'),
      planned('PUBLIC', 'public-hotels', 3, 'public.hotels.reconciliation', 'Shift Reconciliation', 'Server-verified headcount before invoice close.'),
      planned('PUBLIC', 'public-hotels', 4, 'public.hotels.chains', 'Multi-Property Groups', 'Tenant-isolated controls across sister hotels.'),
      planned('PUBLIC', 'public-hotels', 5, 'public.hotels.demo', 'Request Walkthrough', 'Schedule a guided operations demo for your hotel team.'),
    ],
  },
  {
    id: 'public-agencies',
    surface: 'PUBLIC',
    label: 'For Agencies',
    group: 'Solutions',
    order: 3,
    destinations: [
      planned('PUBLIC', 'public-agencies', 1, 'public.agencies.overview', 'Agency Dispatch', 'Fill hotel banquet shifts faster with clear SLAs.'),
      planned('PUBLIC', 'public-agencies', 2, 'public.agencies.csv', 'Bulk Roster Onboarding', 'Validate crew rosters quickly without manual rework.'),
      planned('PUBLIC', 'public-agencies', 3, 'public.agencies.replacements', 'Non-Destructive Swaps', 'Replace late seats cleanly with complete audit history.'),
      planned('PUBLIC', 'public-agencies', 4, 'public.agencies.settlements', 'Clear Settlements', 'Reconciled shift totals with transparent schedules.'),
      planned('PUBLIC', 'public-agencies', 5, 'public.agencies.apply', 'Partner Application', 'Submit agency onboarding details for verification.'),
    ],
  },
  {
    id: 'public-workers',
    surface: 'PUBLIC',
    label: 'For Workers',
    group: 'Solutions',
    order: 4,
    destinations: [
      planned('PUBLIC', 'public-workers', 1, 'public.workers.overview', 'Worker First', 'Clear shift timings, gate instructions, and ₹0 worker fee.'),
      planned('PUBLIC', 'public-workers', 2, 'public.workers.safety', 'Safe Work Charter', 'Dignity, reporting safety, and escalation protections.'),
      planned('PUBLIC', 'public-workers', 3, 'public.workers.appeals', 'Fairness Appeals', 'Zero-fee appeals for attendance or shift disputes.'),
      planned('PUBLIC', 'public-workers', 4, 'public.workers.privacy', 'Privacy Promise', 'Minimal data handling with zero raw public ID exposure.'),
      planned('PUBLIC', 'public-workers', 5, 'public.workers.guides', 'Mobile Shift Guide', 'Simple check-in and QR scanning walkthrough.'),
    ],
  },
  {
    id: 'public-security',
    surface: 'PUBLIC',
    label: 'Trust & Security',
    group: 'Trust',
    order: 5,
    destinations: [
      planned('PUBLIC', 'public-security', 1, 'public.security.architecture', 'Security Architecture', 'Tenant isolation, HttpOnly sessions, and CSRF controls.'),
      planned('PUBLIC', 'public-security', 2, 'public.security.dpdp', 'DPDP Privacy Notice', 'Purpose limitation, consent records, and retention.'),
      planned('PUBLIC', 'public-security', 3, 'public.security.audit', 'Auditability', 'Append-only action trails for access and shift approvals.'),
      planned('PUBLIC', 'public-security', 4, 'public.security.disclosures', 'Vulnerability Disclosure', 'Responsible security reporting channel.'),
      planned('PUBLIC', 'public-security', 5, 'public.security.terms', 'Terms of Service', 'Platform usage terms and SLA commitments.'),
    ],
  },
  {
    id: 'public-pricing',
    surface: 'PUBLIC',
    label: 'Pricing Model',
    group: 'Trust',
    order: 6,
    destinations: [
      planned('PUBLIC', 'public-pricing', 1, 'public.pricing.overview', 'Fee Transparency', 'Simple B2B hospitality fee model with zero worker charges.'),
      planned('PUBLIC', 'public-pricing', 2, 'public.pricing.gst', 'GST Invoicing', 'Clear tax breakdowns on every reconciled shift.'),
      planned('PUBLIC', 'public-pricing', 3, 'public.pricing.enterprise', 'Enterprise Volumes', 'Custom SLA options for multi-property groups.'),
      planned('PUBLIC', 'public-pricing', 4, 'public.pricing.faq', 'Billing FAQ', 'Answers on settlement timelines and adjustment notes.'),
    ],
  },
  {
    id: 'public-access',
    surface: 'PUBLIC',
    label: 'Sign In & Support',
    group: 'Access',
    order: 7,
    destinations: [
      planned('PUBLIC', 'public-access', 1, 'public.access.sign-in', 'Sign In', 'Hotel / Caterer, Staffing Agency, and Hospitality Crew sign-in paths; no public /dev or /admin entry links.'),
      planned('PUBLIC', 'public-access', 2, 'public.access.invite', 'Accept Invitation', 'Onboard with a verified invite-only workspace token.'),
      planned('PUBLIC', 'public-access', 3, 'public.access.support', 'Support Desk', 'Reach operations support for active shift assistance.'),
      planned('PUBLIC', 'public-access', 4, 'public.access.status', 'Service Availability', 'Operational health notices and maintenance windows.'),
    ],
  },
];

export const NAVIGATION_MANIFEST: readonly NavModule[] = [
  ...ADMIN_MODULES,
  ...BUYER_MODULES,
  ...AGENCY_MODULES,
  ...WORKER_MODULES,
  ...PUBLIC_MODULES,
];

export const NAVIGATION_MODULES_BY_SURFACE: Readonly<Record<AppSurface, readonly NavModule[]>> = {
  ADMIN: ADMIN_MODULES,
  BUYER: BUYER_MODULES,
  AGENCY: AGENCY_MODULES,
  WORKER: WORKER_MODULES,
  PUBLIC: PUBLIC_MODULES,
};
