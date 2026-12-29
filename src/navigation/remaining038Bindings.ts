/**
 * AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED: Final 38 Destination Bindings (288/288 Reconciled)
 *
 * Pure TypeScript navigation metadata module (zero React/DOM imports).
 * Covers the exact 38 remaining manifest destinations NOT covered by Base(55) + H.2(17) +
 * 034_(20) + 035_(14) + 036_(47) + 037_(B1/B2/B3 deduped 97):
 *   - ADMIN  (15 across 5 domains): approvals(4), finance(2), workforce(2), compliance(4), platform(3)
 *   - BUYER  (12 across 3 domains): gate(3), approvals(5), relations(4)
 *   - AGENCY  (6 across 2 domains): compliance(3), reliability(3)
 *   - WORKER  (5 across 1 domain):  rights(5)
 *
 * Honest rollout status:
 *   - `capabilityStatus: 'API_READY'` (backed by `/api/v1/ext-038/*`)
 *   - `deliveryStatus: 'INTEGRATION_PENDING'` (isolated; not wired into manifest.ts/ProductShellView.tsx)
 *   - `verificationStatus: 'UNVERIFIED'` (pending live PG16 + browser verification)
 */

import type { NavDestination, RoleSurface } from './types';

export type Ext038DomainKey =
  | 'ADMIN_APPROVALS'
  | 'ADMIN_FINANCE'
  | 'ADMIN_WORKFORCE'
  | 'ADMIN_COMPLIANCE'
  | 'ADMIN_PLATFORM'
  | 'BUYER_GATE'
  | 'BUYER_APPROVALS'
  | 'BUYER_RELATIONS'
  | 'AGENCY_COMPLIANCE'
  | 'AGENCY_RELIABILITY'
  | 'WORKER_RIGHTS';

export type Ext038PanelId =
  | 'V4ExtAdminApprovalsPanel'
  | 'V4ExtAdminFinancePanel'
  | 'V4ExtAdminWorkforcePanel'
  | 'V4ExtAdminCompliancePanel'
  | 'V4ExtAdminPlatformPanel'
  | 'V4ExtBuyerGatePanel'
  | 'V4ExtBuyerApprovalsPanel'
  | 'V4ExtBuyerRelationsPanel'
  | 'V4ExtAgencyCompliancePanel'
  | 'V4ExtAgencyReliabilityPanel'
  | 'V4ExtWorkerRightsPanel';

export interface Ext038DestinationEntry extends NavDestination {
  readonly domainKey: Ext038DomainKey;
  readonly panelComponent: Ext038PanelId;
  readonly panelTab: string;
  readonly apiEndpoint: string;
  readonly supportsProposals: boolean;
  readonly supportsProviderCheck: boolean;
  readonly supportsExports: boolean;
}

function ext038Entry(opts: {
  surface: RoleSurface;
  moduleId: string;
  order: number;
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  domainKey: Ext038DomainKey;
  panelComponent: Ext038PanelId;
  panelTab: string;
  supportsProposals?: boolean;
  supportsProviderCheck?: boolean;
  supportsExports?: boolean;
}): Ext038DestinationEntry {
  return {
    id: opts.id,
    surface: opts.surface,
    moduleId: opts.moduleId,
    label: opts.label,
    shortLabel: opts.shortLabel,
    description: opts.description,
    legacyTabId: `v4-ext038-${opts.id.replace(/\./g, '-')}`,
    capabilityStatus: 'API_READY',
    deliveryStatus: 'INTEGRATION_PENDING',
    verificationStatus: 'UNVERIFIED',
    mobilePrimary: false,
    showInCommandPalette: false,
    order: opts.order,
    domainKey: opts.domainKey,
    panelComponent: opts.panelComponent,
    panelTab: opts.panelTab,
    apiEndpoint: '/api/v1/ext-038/records',
    supportsProposals: opts.supportsProposals ?? false,
    supportsProviderCheck: opts.supportsProviderCheck ?? false,
    supportsExports: opts.supportsExports ?? true,
  };
}

export const EXT038_BINDINGS: readonly Ext038DestinationEntry[] = [
  // ── 1. V4ExtAdminApprovalsPanel (ADMIN — 4) ────────────────────────────────
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-approvals',
    order: 2,
    id: 'admin.approvals.rate-cards',
    label: 'Rate Card Approvals',
    shortLabel: 'Rate Cards',
    description: 'Dual-approval workflow for hospitality role rate changes.',
    domainKey: 'ADMIN_APPROVALS',
    panelComponent: 'V4ExtAdminApprovalsPanel',
    panelTab: 'rate-cards',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-approvals',
    order: 3,
    id: 'admin.approvals.credit-limits',
    label: 'Credit Limit Reviews',
    shortLabel: 'Credit Limits',
    description: 'Hotel credit ceiling increases and payment term approvals.',
    domainKey: 'ADMIN_APPROVALS',
    panelComponent: 'V4ExtAdminApprovalsPanel',
    panelTab: 'credit-limits',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-approvals',
    order: 4,
    id: 'admin.approvals.payout-releases',
    label: 'Payout Hold Releases',
    shortLabel: 'Releases',
    description: 'Exception release sign-off for held settlement batches.',
    domainKey: 'ADMIN_APPROVALS',
    panelComponent: 'V4ExtAdminApprovalsPanel',
    panelTab: 'payout-releases',
    supportsProposals: true,
    supportsProviderCheck: true,
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-approvals',
    order: 5,
    id: 'admin.approvals.waivers',
    label: 'Fee Waiver Queue',
    shortLabel: 'Waivers',
    description: 'Documented commercial waiver review trail.',
    domainKey: 'ADMIN_APPROVALS',
    panelComponent: 'V4ExtAdminApprovalsPanel',
    panelTab: 'waivers',
    supportsProposals: true,
  }),

  // ── 2. V4ExtAdminFinancePanel (ADMIN — 2) ──────────────────────────────────
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-finance',
    order: 2,
    id: 'admin.finance.payout-batches',
    label: 'Payout Batch Monitor',
    shortLabel: 'Batches',
    description: 'Live batch settlement pipeline and retry controls.',
    domainKey: 'ADMIN_FINANCE',
    panelComponent: 'V4ExtAdminFinancePanel',
    panelTab: 'payout-batches',
    supportsProposals: true,
    supportsProviderCheck: true,
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-finance',
    order: 3,
    id: 'admin.finance.dead-letter',
    label: 'Dead-Letter Review',
    shortLabel: 'Dead Letter',
    description: 'Masked payment exception queue for reconciliation.',
    domainKey: 'ADMIN_FINANCE',
    panelComponent: 'V4ExtAdminFinancePanel',
    panelTab: 'dead-letter',
    supportsProposals: true,
    supportsProviderCheck: true,
  }),

  // ── 3. V4ExtAdminWorkforcePanel (ADMIN — 2) ────────────────────────────────
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-workforce',
    order: 3,
    id: 'admin.team-leads.briefings',
    label: 'Briefing Checklists',
    shortLabel: 'Briefings',
    description: 'Pre-shift uniform, grooming, and safety acknowledgments.',
    domainKey: 'ADMIN_WORKFORCE',
    panelComponent: 'V4ExtAdminWorkforcePanel',
    panelTab: 'briefings',
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-workforce',
    order: 4,
    id: 'admin.team-leads.escalations',
    label: 'Field Escalations',
    shortLabel: 'Escalations',
    description: 'On-site escalation tickets raised by captains.',
    domainKey: 'ADMIN_WORKFORCE',
    panelComponent: 'V4ExtAdminWorkforcePanel',
    panelTab: 'escalations',
    supportsProposals: true,
  }),

  // ── 4. V4ExtAdminCompliancePanel (ADMIN — 4) ───────────────────────────────
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-compliance',
    order: 3,
    id: 'admin.compliance.retention',
    label: 'Retention Policies',
    shortLabel: 'Retention',
    description: 'Automated expiry and purge schedule rules.',
    domainKey: 'ADMIN_COMPLIANCE',
    panelComponent: 'V4ExtAdminCompliancePanel',
    panelTab: 'retention',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-compliance',
    order: 4,
    id: 'admin.compliance.vendor-docs',
    label: 'Agency Statutory Docs',
    shortLabel: 'Vendor Docs',
    description: 'PF/ESIC/licence validity tracking and reminders.',
    domainKey: 'ADMIN_COMPLIANCE',
    panelComponent: 'V4ExtAdminCompliancePanel',
    panelTab: 'vendor-docs',
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-compliance',
    order: 5,
    id: 'admin.compliance.grievance-log',
    label: 'Grievance Officer Log',
    shortLabel: 'Grievance',
    description: 'Statutory response SLA register.',
    domainKey: 'ADMIN_COMPLIANCE',
    panelComponent: 'V4ExtAdminCompliancePanel',
    panelTab: 'grievance-log',
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-compliance',
    order: 6,
    id: 'admin.compliance.certifications',
    label: 'Readiness Checklist',
    shortLabel: 'Checklist',
    description: 'Periodic security and legal audit readiness pack.',
    domainKey: 'ADMIN_COMPLIANCE',
    panelComponent: 'V4ExtAdminCompliancePanel',
    panelTab: 'certifications',
  }),

  // ── 5. V4ExtAdminPlatformPanel (ADMIN — 3) ─────────────────────────────────
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-tenants',
    order: 2,
    id: 'admin.tenants.provisioning',
    label: 'Tenant Onboarding',
    shortLabel: 'Provisioning',
    description: 'Create and verify new hospitality tenant workspaces.',
    domainKey: 'ADMIN_PLATFORM',
    panelComponent: 'V4ExtAdminPlatformPanel',
    panelTab: 'provisioning',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-tenants',
    order: 3,
    id: 'admin.tenants.rollouts',
    label: 'Staged Rollout Rules',
    shortLabel: 'Rollouts',
    description: 'Percentage and tenant-allowlist feature rollouts.',
    domainKey: 'ADMIN_PLATFORM',
    panelComponent: 'V4ExtAdminPlatformPanel',
    panelTab: 'rollouts',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'ADMIN',
    moduleId: 'admin-tenants',
    order: 4,
    id: 'admin.tenants.quotas',
    label: 'Rate & Usage Quotas',
    shortLabel: 'Quotas',
    description: 'Per-tenant API, import, and export safeguards.',
    domainKey: 'ADMIN_PLATFORM',
    panelComponent: 'V4ExtAdminPlatformPanel',
    panelTab: 'quotas',
    supportsProposals: true,
  }),

  // ── 6. V4ExtBuyerGatePanel (BUYER — 3) ─────────────────────────────────────
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-gate',
    order: 3,
    id: 'buyer.gate.checkouts',
    label: 'Checkout Queue',
    shortLabel: 'Checkouts',
    description: 'Verify end-of-shift sign-outs and overtime flags.',
    domainKey: 'BUYER_GATE',
    panelComponent: 'V4ExtBuyerGatePanel',
    panelTab: 'checkouts',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-gate',
    order: 4,
    id: 'buyer.gate.supervisor-pad',
    label: 'Supervisor Sign-Off',
    shortLabel: 'Sign-Off',
    description: 'Digital end-of-event muster sign-off capture.',
    domainKey: 'BUYER_GATE',
    panelComponent: 'V4ExtBuyerGatePanel',
    panelTab: 'supervisor-pad',
  }),
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-gate',
    order: 6,
    id: 'buyer.gate.uniform-check',
    label: 'Grooming Check',
    shortLabel: 'Uniforms',
    description: 'Pre-event uniform and hygiene readiness checklist.',
    domainKey: 'BUYER_GATE',
    panelComponent: 'V4ExtBuyerGatePanel',
    panelTab: 'uniform-check',
  }),

  // ── 7. V4ExtBuyerApprovalsPanel (BUYER — 5) ────────────────────────────────
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-approvals',
    order: 2,
    id: 'buyer.approvals.pending-reports',
    label: 'Shift Report Review',
    shortLabel: 'Reports',
    description: 'Review and decide pending property corrections, swaps, and quotes.',
    domainKey: 'BUYER_APPROVALS',
    panelComponent: 'V4ExtBuyerApprovalsPanel',
    panelTab: 'pending-reports',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-approvals',
    order: 3,
    id: 'buyer.approvals.early-release',
    label: 'Early Release Approvals',
    shortLabel: 'Early Release',
    description: 'Authorize early checkout adjustments transparently.',
    domainKey: 'BUYER_APPROVALS',
    panelComponent: 'V4ExtBuyerApprovalsPanel',
    panelTab: 'early-release',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-approvals',
    order: 4,
    id: 'buyer.approvals.break-rules',
    label: 'Meal Break Exceptions',
    shortLabel: 'Break Rules',
    description: 'Verify break deductions and shift compliance.',
    domainKey: 'BUYER_APPROVALS',
    panelComponent: 'V4ExtBuyerApprovalsPanel',
    panelTab: 'break-rules',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-approvals',
    order: 5,
    id: 'buyer.approvals.headcount-edits',
    label: 'Headcount Amendments',
    shortLabel: 'Headcount',
    description: 'Log last-minute guest-count staffing changes.',
    domainKey: 'BUYER_APPROVALS',
    panelComponent: 'V4ExtBuyerApprovalsPanel',
    panelTab: 'headcount-edits',
    supportsProposals: true,
  }),
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-approvals',
    order: 6,
    id: 'buyer.approvals.history',
    label: 'Decision History',
    shortLabel: 'History',
    description: 'Audit log of property approvals and maker-checker decisions.',
    domainKey: 'BUYER_APPROVALS',
    panelComponent: 'V4ExtBuyerApprovalsPanel',
    panelTab: 'history',
    supportsProposals: true,
  }),

  // ── 8. V4ExtBuyerRelationsPanel (BUYER — 4) ────────────────────────────────
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-leads',
    order: 3,
    id: 'buyer.leads.briefing-notes',
    label: 'Event Briefing Notes',
    shortLabel: 'Briefings',
    description: 'VIP seating, dietary, and service pace instructions.',
    domainKey: 'BUYER_RELATIONS',
    panelComponent: 'V4ExtBuyerRelationsPanel',
    panelTab: 'briefing-notes',
  }),
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-agencies',
    order: 3,
    id: 'buyer.agencies.preferences',
    label: 'Routing Preferences',
    shortLabel: 'Preferences',
    description: 'Rank preferred partners by event category.',
    domainKey: 'BUYER_RELATIONS',
    panelComponent: 'V4ExtBuyerRelationsPanel',
    panelTab: 'preferences',
  }),
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-agencies',
    order: 4,
    id: 'buyer.agencies.agreements',
    label: 'Rate Agreements',
    shortLabel: 'Agreements',
    description: 'Active rate sheets and validity windows.',
    domainKey: 'BUYER_RELATIONS',
    panelComponent: 'V4ExtBuyerRelationsPanel',
    panelTab: 'agreements',
  }),
  ext038Entry({
    surface: 'BUYER',
    moduleId: 'buyer-agencies',
    order: 5,
    id: 'buyer.agencies.restrictions',
    label: 'Blocklist & Holds',
    shortLabel: 'Holds',
    description: 'Documented partner quality pauses.',
    domainKey: 'BUYER_RELATIONS',
    panelComponent: 'V4ExtBuyerRelationsPanel',
    panelTab: 'restrictions',
    supportsProposals: true,
  }),

  // ── 9. V4ExtAgencyCompliancePanel (AGENCY — 3) ─────────────────────────────
  ext038Entry({
    surface: 'AGENCY',
    moduleId: 'agency-vault',
    order: 4,
    id: 'agency.vault.gst',
    label: 'GST Compliance',
    shortLabel: 'GST',
    description: 'Return status and invoice alignment checks.',
    domainKey: 'AGENCY_COMPLIANCE',
    panelComponent: 'V4ExtAgencyCompliancePanel',
    panelTab: 'gst',
    supportsProviderCheck: true,
  }),
  ext038Entry({
    surface: 'AGENCY',
    moduleId: 'agency-onboarding',
    order: 2,
    id: 'agency.onboarding.kyb',
    label: 'Business Verification',
    shortLabel: 'KYB',
    description: 'Entity registration and signatory verification status.',
    domainKey: 'AGENCY_COMPLIANCE',
    panelComponent: 'V4ExtAgencyCompliancePanel',
    panelTab: 'kyb',
    supportsProviderCheck: true,
  }),
  ext038Entry({
    surface: 'AGENCY',
    moduleId: 'agency-onboarding',
    order: 3,
    id: 'agency.onboarding.bank',
    label: 'Settlement Account',
    shortLabel: 'Bank Account',
    description: 'Verified bank account change request workflow.',
    domainKey: 'AGENCY_COMPLIANCE',
    panelComponent: 'V4ExtAgencyCompliancePanel',
    panelTab: 'bank',
    supportsProviderCheck: true,
  }),

  // ── 10. V4ExtAgencyReliabilityPanel (AGENCY — 3) ───────────────────────────
  ext038Entry({
    surface: 'AGENCY',
    moduleId: 'agency-disputes',
    order: 3,
    id: 'agency.disputes.appeals',
    label: 'Worker Appeal Responses',
    shortLabel: 'Appeals',
    description: 'Respond promptly to zero-fee worker fairness appeals.',
    domainKey: 'AGENCY_RELIABILITY',
    panelComponent: 'V4ExtAgencyReliabilityPanel',
    panelTab: 'appeals',
  }),
  ext038Entry({
    surface: 'AGENCY',
    moduleId: 'agency-settlements',
    order: 1,
    id: 'agency.settlements.summary',
    label: 'Settlement Tracker',
    shortLabel: 'Settlements',
    description: 'View cleared and pending shift settlement batches.',
    domainKey: 'AGENCY_RELIABILITY',
    panelComponent: 'V4ExtAgencyReliabilityPanel',
    panelTab: 'summary',
  }),
  ext038Entry({
    surface: 'AGENCY',
    moduleId: 'agency-standby',
    order: 1,
    id: 'agency.standby.pool',
    label: 'Standby Pool',
    shortLabel: 'Standby Pool',
    description: 'On-call backup workers ready for urgent dispatch.',
    domainKey: 'AGENCY_RELIABILITY',
    panelComponent: 'V4ExtAgencyReliabilityPanel',
    panelTab: 'pool',
  }),

  // ── 11. V4ExtWorkerRightsPanel (WORKER — 5) ────────────────────────────────
  ext038Entry({
    surface: 'WORKER',
    moduleId: 'worker-appeals',
    order: 3,
    id: 'worker.appeals.resolved',
    label: 'Past Outcomes',
    shortLabel: 'Outcomes',
    description: 'Written outcome summary for closed appeals.',
    domainKey: 'WORKER_RIGHTS',
    panelComponent: 'V4ExtWorkerRightsPanel',
    panelTab: 'resolved',
  }),
  ext038Entry({
    surface: 'WORKER',
    moduleId: 'worker-appeals',
    order: 4,
    id: 'worker.appeals.evidence',
    label: 'Add Evidence Note',
    shortLabel: 'Evidence',
    description: 'Submit shift timing or witness context safely.',
    domainKey: 'WORKER_RIGHTS',
    panelComponent: 'V4ExtWorkerRightsPanel',
    panelTab: 'evidence',
  }),
  ext038Entry({
    surface: 'WORKER',
    moduleId: 'worker-appeals',
    order: 5,
    id: 'worker.appeals.sla',
    label: 'Appeal Timeline',
    shortLabel: 'Timeline',
    description: 'Clear SLA milestones from intake to decision.',
    domainKey: 'WORKER_RIGHTS',
    panelComponent: 'V4ExtWorkerRightsPanel',
    panelTab: 'sla',
  }),
  ext038Entry({
    surface: 'WORKER',
    moduleId: 'worker-appeals',
    order: 6,
    id: 'worker.appeals.rights',
    label: 'Fairness Policy',
    shortLabel: 'Rights',
    description: 'Plain-language guide to worker protection rules.',
    domainKey: 'WORKER_RIGHTS',
    panelComponent: 'V4ExtWorkerRightsPanel',
    panelTab: 'rights',
  }),
  ext038Entry({
    surface: 'WORKER',
    moduleId: 'worker-trust',
    order: 3,
    id: 'worker.trust.conduct',
    label: 'Rights & Conduct',
    shortLabel: 'Conduct',
    description: 'Worker protections, fair pay, and safe-work rules.',
    domainKey: 'WORKER_RIGHTS',
    panelComponent: 'V4ExtWorkerRightsPanel',
    panelTab: 'conduct',
  }),
];

export const EXT038_DESTINATION_IDS: readonly string[] = EXT038_BINDINGS.map((d) => d.id);

export function listExt038ByPanel(panelId: Ext038PanelId): readonly Ext038DestinationEntry[] {
  return EXT038_BINDINGS.filter((d) => d.panelComponent === panelId);
}

export function listExt038BySurface(surface: RoleSurface): readonly Ext038DestinationEntry[] {
  return EXT038_BINDINGS.filter((d) => d.surface === surface);
}

export function getExt038Binding(id: string): Ext038DestinationEntry | undefined {
  return EXT038_BINDINGS.find((d) => d.id === id);
}
