/**
 * AtithiOps Internal Pending Destination Blueprint Registry (Wave V4-08NAV.1)
 *
 * CRITICAL SECURITY & BUNDLE INVARIANT:
 *   - INTERNAL ENGINEERING ARTIFACT ONLY.
 *   - MUST NEVER be imported anywhere under `src/` or bundled into `dist/`.
 *   - Enforced statically by `scripts/check-pending-blueprints.mjs` (BP-01..BP-07).
 *   - Zero duplication of `role`, `deliveryStatus`, or `verificationStatus` (derive from `src/navigation/manifest.ts`).
 */

export type PendingBlueprintWaveId =
  | 'V4-08F.1'
  | 'V4-08F.2'
  | 'V4-08F.3'
  | 'V4-08G.1'
  | 'V4-08G.2'
  | 'V4-08H.1'
  | 'V4-08H.2'
  | 'V4-09A'
  | 'V4-09B'
  | 'V4-09C'
  | 'V4-09D'
  | 'EXTERNAL_GATED';

export type PendingBlueprintPriority = 'P0' | 'P1' | 'EXTERNAL_LEGAL_GATED';

export interface PendingBlueprint {
  readonly waveId: PendingBlueprintWaveId;
  readonly priority: PendingBlueprintPriority;
  readonly revision: string;
  readonly dependencies: readonly string[];
  readonly whatToBuild: {
    readonly ui: string;
    readonly api: string;
    readonly reuseTables: readonly string[];
    readonly additiveMigration?: string;
    readonly invariants: readonly string[];
  };
  readonly platformPlan: {
    readonly googleAIStudio: string;
    readonly chatGPT: string;
    readonly arenaAI: string;
  };
  readonly auditorExitCriteria: {
    readonly securityTaint: string;
    readonly runtimeQA: string;
    readonly architectureContract: string;
  };
  readonly acceptanceTestIds: readonly string[];
  readonly externalGates: readonly string[];
}

export type PendingDestinationId =
  // ADMIN (47 pending)
  | 'admin.command.city-board'
  | 'admin.command.sla-timers'
  | 'admin.command.broadcasts'
  | 'admin.command.handover'
  | 'admin.approvals.inbox'
  | 'admin.approvals.rate-cards'
  | 'admin.approvals.credit-limits'
  | 'admin.approvals.payout-releases'
  | 'admin.approvals.waivers'
  | 'admin.approvals.history'
  | 'admin.finance.payout-batches'
  | 'admin.finance.dead-letter'
  | 'admin.finance.credit-notes'
  | 'admin.finance.tds-register'
  | 'admin.finance.month-close'
  | 'admin.reports.fill-rate'
  | 'admin.reports.attendance-sla'
  | 'admin.reports.dispute-ratios'
  | 'admin.reports.scheduled-exports'
  | 'admin.reports.board-pack'
  | 'admin.team-leads.briefings'
  | 'admin.team-leads.escalations'
  | 'admin.disputes.arbitration'
  | 'admin.disputes.evidence-hashes'
  | 'admin.disputes.recovery-ledger'
  | 'admin.disputes.preventive-actions'
  | 'admin.compliance.retention'
  | 'admin.compliance.vendor-docs'
  | 'admin.compliance.grievance-log'
  | 'admin.compliance.certifications'
  | 'admin.governance.rbac-matrix'
  | 'admin.governance.rls-register'
  | 'admin.governance.change-log'
  | 'admin.governance.risk-register'
  | 'admin.governance.board-evidence'
  | 'admin.adapters.webhooks'
  | 'admin.adapters.messaging'
  | 'admin.adapters.payments'
  | 'admin.adapters.api-clients'
  | 'admin.tenants.provisioning'
  | 'admin.tenants.rollouts'
  | 'admin.tenants.quotas'
  | 'admin.tenants.maintenance'
  | 'admin.access.invitations'
  | 'admin.access.audit-stream'
  | 'admin.access.mfa-policy'
  | 'admin.access.ip-rules'
  // BUYER (51 pending)
  | 'buyer.home.today-shifts'
  | 'buyer.home.alerts'
  | 'buyer.home.quick-rebook'
  | 'buyer.home.shift-feed'
  | 'buyer.home.contacts'
  | 'buyer.bookings.templates'
  | 'buyer.bookings.drafts'
  | 'buyer.bookings.quotes'
  | 'buyer.gate.checkouts'
  | 'buyer.gate.supervisor-pad'
  | 'buyer.gate.uniform-check'
  | 'buyer.approvals.pending-reports'
  | 'buyer.approvals.early-release'
  | 'buyer.approvals.break-rules'
  | 'buyer.approvals.headcount-edits'
  | 'buyer.approvals.history'
  | 'buyer.venues.map'
  | 'buyer.venues.zones'
  | 'buyer.venues.check-in-rules'
  | 'buyer.venues.walkthrough'
  | 'buyer.venues.multi-property'
  | 'buyer.venues.assets'
  | 'buyer.leads.briefing-notes'
  | 'buyer.invoices.fy-schedule'
  | 'buyer.invoices.gst-downloads'
  | 'buyer.invoices.purchase-orders'
  | 'buyer.invoices.credit-notes'
  | 'buyer.invoices.payment-status'
  | 'buyer.disputes.new-case'
  | 'buyer.disputes.sla-status'
  | 'buyer.disputes.outcomes'
  | 'buyer.disputes.appeals'
  | 'buyer.disputes.patterns'
  | 'buyer.analytics.spend'
  | 'buyer.analytics.role-mix'
  | 'buyer.analytics.overtime'
  | 'buyer.analytics.fill-speed'
  | 'buyer.analytics.exports'
  | 'buyer.agencies.scorecards'
  | 'buyer.agencies.preferences'
  | 'buyer.agencies.agreements'
  | 'buyer.agencies.restrictions'
  | 'buyer.compliance.records'
  | 'buyer.compliance.safety'
  | 'buyer.compliance.muster-archive'
  | 'buyer.settings.profile'
  | 'buyer.settings.team'
  | 'buyer.settings.approvals'
  | 'buyer.settings.notifications'
  | 'buyer.settings.integrations'
  | 'buyer.settings.sessions'
  // AGENCY (46 pending)
  | 'agency.home.urgent-fill'
  | 'agency.home.check-in-live'
  | 'agency.home.notifications'
  | 'agency.home.handover'
  | 'agency.jobs.open-bids'
  | 'agency.jobs.history'
  | 'agency.dispatch.board'
  | 'agency.dispatch.transport'
  | 'agency.dispatch.reports'
  | 'agency.crew.csv-import'
  | 'agency.crew.directory'
  | 'agency.crew.skills'
  | 'agency.crew.availability'
  | 'agency.crew.attendance-log'
  | 'agency.crew.training'
  | 'agency.leads.checklists'
  | 'agency.leads.communications'
  | 'agency.vault.licences'
  | 'agency.vault.pf-esic'
  | 'agency.vault.gst'
  | 'agency.vault.insurance'
  | 'agency.vault.audits'
  | 'agency.onboarding.kyb'
  | 'agency.onboarding.bank'
  | 'agency.onboarding.agreements'
  | 'agency.onboarding.service-cities'
  | 'agency.onboarding.go-live'
  | 'agency.disputes.evidence'
  | 'agency.disputes.appeals'
  | 'agency.disputes.sla'
  | 'agency.disputes.splits'
  | 'agency.disputes.history'
  | 'agency.settlements.summary'
  | 'agency.settlements.invoices'
  | 'agency.settlements.holds'
  | 'agency.settlements.tds'
  | 'agency.settlements.exports'
  | 'agency.reliability.metrics'
  | 'agency.reliability.variance'
  | 'agency.reliability.actions'
  | 'agency.settings.profile'
  | 'agency.settings.team'
  | 'agency.settings.notifications'
  | 'agency.settings.templates'
  | 'agency.settings.privacy'
  | 'agency.settings.sessions'
  // WORKER (38 pending)
  | 'worker.shift.reporting'
  | 'worker.shift.captain'
  | 'worker.shift.checklist'
  | 'worker.shift.break-timer'
  | 'worker.shift.summary'
  | 'worker.scan.offline-queue'
  | 'worker.scan.receipts'
  | 'worker.scan.fallback'
  | 'worker.scan.history'
  | 'worker.scan.tips'
  | 'worker.earnings.statements'
  | 'worker.earnings.overtime'
  | 'worker.earnings.zero-fee'
  | 'worker.earnings.status'
  | 'worker.earnings.history'
  | 'worker.trust.badges'
  | 'worker.trust.conduct'
  | 'worker.trust.documents'
  | 'worker.trust.support'
  | 'worker.schedule.offers'
  | 'worker.schedule.availability'
  | 'worker.schedule.past'
  | 'worker.schedule.reminders'
  | 'worker.schedule.cancellation'
  | 'worker.appeals.resolved'
  | 'worker.appeals.evidence'
  | 'worker.appeals.sla'
  | 'worker.appeals.rights'
  | 'worker.safety.emergency'
  | 'worker.safety.guidelines'
  | 'worker.safety.respect'
  | 'worker.safety.check-in'
  | 'worker.safety.training'
  | 'worker.account.language'
  | 'worker.account.profile'
  | 'worker.account.notifications'
  | 'worker.account.data-copy'
  | 'worker.account.devices'
  | 'worker.account.help'
  // PUBLIC (33 pending — note total 52+56+57+42+33 = 240)
  | 'public.overview.home'
  | 'public.overview.how-it-works'
  | 'public.overview.cities'
  | 'public.overview.roles'
  | 'public.overview.zero-fee'
  | 'public.hotels.overview'
  | 'public.hotels.qr-gate'
  | 'public.hotels.reconciliation'
  | 'public.hotels.chains'
  | 'public.hotels.demo'
  | 'public.agencies.overview'
  | 'public.agencies.csv'
  | 'public.agencies.replacements'
  | 'public.agencies.settlements'
  | 'public.agencies.apply'
  | 'public.workers.overview'
  | 'public.workers.safety'
  | 'public.workers.appeals'
  | 'public.workers.privacy'
  | 'public.workers.guides'
  | 'public.security.architecture'
  | 'public.security.dpdp'
  | 'public.security.audit'
  | 'public.security.disclosures'
  | 'public.security.terms'
  | 'public.pricing.overview'
  | 'public.pricing.gst'
  | 'public.pricing.enterprise'
  | 'public.pricing.faq'
  | 'public.access.sign-in'
  | 'public.access.invite'
  | 'public.access.support'
  | 'public.access.status';

interface BlueprintTemplateSpec {
  readonly waveId: PendingBlueprintWaveId;
  readonly priority: PendingBlueprintPriority;
  readonly dependencies: readonly string[];
  readonly ui: string;
  readonly api: string;
  readonly reuseTables: readonly string[];
  readonly additiveMigration?: string;
  readonly invariants: readonly string[];
  readonly googleAIStudio: string;
  readonly chatGPT: string;
  readonly arenaAI: string;
  readonly securityTaint: string;
  readonly runtimeQA: string;
  readonly architectureContract: string;
  readonly acceptanceTestPrefix: string;
  readonly externalGates: readonly string[];
}

/**
 * [PG16-RENAME] Turn-5 sanctioned rename, per `docs/PG16_MISSING_TABLE_QUERY_AUDIT.md`.
 *
 * `atithi_product_v1.compliance_reviews` is a single placeholder that 29 destinations share, but it names no
 * real table: the shipped schema stores review state per SUBJECT, in tables that already exist with
 * `relrowsecurity=true` and `relforcerowsecurity=true` and are already queried by production routes. So this
 * map replaces the placeholder **only** for the destinations whose subject table is individually evidenced, and
 * it is applied by `renameStaleComplianceReviews()` to that one citation — never to any other entry, so the
 * remaining tables of a blueprint cannot be rewritten as a side effect.
 *
 * Deliberately ABSENT (they keep `compliance_reviews` and stay honestly blocked, per the audit):
 *   - `admin.compliance.retention`     — no retention-schedule table exists (`policy_proposals` /
 *                                        `policy_approvals` are policy sign-offs, not record retention).
 *   - `admin.governance.risk-register` — no risk table exists.
 *   - `admin.access.ip-rules`          — `wave_c_webhook_host_allowlist` is egress control, not admin login ACL.
 *   - `agency.onboarding.go-live`      — no go-live checklist table; nearest rows are `wave_c_ceb_*`.
 *   - `admin.governance.rbac-matrix`   — `agency_staff_permissions` exists but is AGENCY-scoped; binding a
 *                                        platform RBAC matrix to it would overstate the destination.
 *   - `admin.governance.rls-register`  — the RLS register IS the catalog (`pg_class` / `pg_policies`), attested
 *                                        by `server/v4RlsPolicyVerifier.ts`; there is no table to cite.
 * Right schema, right name, and never a table that merely "sounds like" the concept.
 */
const COMPLIANCE_REVIEW_SUBJECT_TABLES: Readonly<Record<string, readonly string[]>> = {
  'admin.compliance.grievance-log': ['atithi_product_v1.grievance_events', 'atithi_product_v1.worker_grievances'],
  'admin.compliance.certifications': ['atithi_product_v1.wave_c_ceb_certification_reviews'],
  'admin.governance.change-log': ['atithi_product_v1.governance_setting_proposals'],
  'admin.governance.board-evidence': ['atithi_product_v1.governance_evidence_events'],
  'admin.access.audit-stream': ['atithi_product_v1.audit_events'],
  'admin.access.mfa-policy': [
    'atithi_product_v1.admin_mfa',
    'atithi_product_v1.admin_mfa_recovery_codes',
    'atithi_product_v1.admin_mfa_sessions',
  ],
  'agency.vault.audits': ['atithi_product_v1.agency_compliance_doc_reviews'],
  'agency.onboarding.kyb': ['atithi_product_v1.wave_c_kyb_requests'],
  'agency.onboarding.agreements': ['atithi_product_v1.wave_c_ceb_signed_agreements'],
  'agency.settings.privacy': ['atithi_product_v1.dpdp_consents'],
  'worker.trust.documents': ['atithi_product_v1.worker_kyc_docs', 'atithi_product_v1.specialist_licences'],
  'worker.account.data-copy': ['atithi_product_v1.report_export_jobs'],
};

const STALE_COMPLIANCE_REVIEWS = 'atithi_product_v1.compliance_reviews';

/**
 * Substitutes ONLY `atithi_product_v1.compliance_reviews` with the destination's evidenced subject tables.
 * Unmapped slugs keep the stale name, so they remain blocked instead of silently passing.
 */
function renameStaleComplianceReviews(slug: string, tables: readonly string[]): string[] {
  const out: string[] = [];
  for (const table of tables) {
    if (table === STALE_COMPLIANCE_REVIEWS) {
      const subjects = COMPLIANCE_REVIEW_SUBJECT_TABLES[slug];
      if (!subjects) {
        if (!out.includes(table)) out.push(table);
        continue;
      }
      for (const subject of subjects) {
        if (!out.includes(subject)) out.push(subject);
      }
      continue;
    }
    if (!out.includes(table)) out.push(table);
  }
  return out;
}

function bp(spec: BlueprintTemplateSpec, slug: string): PendingBlueprint {
  const testSlug = slug.replace(/[^a-z0-9]+/gi, '-').toUpperCase();
  return {
    waveId: spec.waveId,
    priority: spec.priority,
    revision: '1.0.0',
    dependencies: spec.dependencies,
    whatToBuild: {
      ui: `${spec.ui} (${slug})`,
      api: `${spec.api} [${slug}]`,
      reuseTables: renameStaleComplianceReviews(slug, spec.reuseTables),
      ...(spec.additiveMigration ? { additiveMigration: spec.additiveMigration } : {}),
      invariants: spec.invariants,
    },
    platformPlan: {
      googleAIStudio: spec.googleAIStudio,
      chatGPT: spec.chatGPT,
      arenaAI: spec.arenaAI,
    },
    auditorExitCriteria: {
      securityTaint: spec.securityTaint,
      runtimeQA: spec.runtimeQA,
      architectureContract: spec.architectureContract,
    },
    acceptanceTestIds: [`${spec.acceptanceTestPrefix}-${testSlug}`],
    externalGates: spec.externalGates,
  };
}

const OPS_COMMAND_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-08F.1',
  priority: 'P0',
  dependencies: ['V4-08E.2b', 'V4-08E.4'],
  ui: 'Lazy command board panel using Light Mode --ao-* tokens, keyset pagination, and AbortController fetches',
  api: 'GET/POST tenant-scoped operational endpoints behind cookie session + CSRF + role RBAC',
  reuseTables: ['atithi_product_v1.bookings', 'atithi_product_v1.assignments', 'atithi_product_v1.attendance_events'],
  additiveMigration: 'db/migrations/004_v14_29_product_v1.sql',
  invariants: [
    'M3 k>=5 suppression for small headcount cells',
    'Server computes status transitions; strict tenant isolation via SET LOCAL app.tenant_id',
    'Zero raw PII leakage across logs, errors, or broadcasts',
  ],
  googleAIStudio: 'Build modular lazy panel + Zod response validators + en/te/hi dictionary entries',
  chatGPT: 'Enforce Maker!=Checker auditability, abort/generation guards, and 44px+ mobile touch ergonomics',
  arenaAI: 'Verify app_runtime RLS policies, keyset cursor stability, and append-only audit triggers',
  securityTaint: 'Zero SQL injection, zero raw phone/Aadhaar/PAN echoes, strict RBAC fail-closed',
  runtimeQA: 'Desktop 1440x900 + mobile 390x844 Playwright smoke with zero console errors',
  architectureContract: 'Manifest + selectors + check-ui-rollout-gates ratchet remain green',
  acceptanceTestPrefix: 'T-V408F1',
  externalGates: [],
};

const SHIFT_GATE_DISPATCH_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-08F.2',
  priority: 'P0',
  dependencies: ['V4-08E.1', 'V4-08E.4', 'V4-08F.1'],
  ui: 'Lazy shift dispatch & gate verification surface with optimistic rowVersion CAS and offline queue awareness',
  api: 'POST/GET booking-scoped dispatch, gate sign-off, and checklist endpoints under single-tx advisory locks',
  reuseTables: ['atithi_product_v1.bookings', 'atithi_product_v1.assignments', 'atithi_product_v1.qr_grants', 'atithi_product_v1.finance_shift_closes'],
  additiveMigration: 'db/migrations/031_v4_08f2_dispatch_gate.sql',
  invariants: [
    'Single-use QR jti consumption locked BEFORE clock mutation',
    'Worker fee strictly Rs. 0 forever; no wallet balance permitted',
    'Schedule overlap GiST constraint 23P01 preserved across dispatch updates',
  ],
  googleAIStudio: 'Implement accessible dispatch & gate sub-views with honest stale/offline banners',
  chatGPT: 'Audit concurrency CAS locks, idempotent form submissions, and dirty-draft protection',
  arenaAI: 'PG16 concurrent race test under app_runtime with FOR UPDATE lock order validation',
  securityTaint: 'CSRF header + cookie session validation on all mutations; zero unmasked PII in crew views',
  runtimeQA: 'Verify QR fallback, late-arrival queue, and gate sign-off flow across BUYER/AGENCY/WORKER',
  architectureContract: 'Lazy chunk excluded from critical entry JS budget',
  acceptanceTestPrefix: 'T-V408F2',
  externalGates: [],
};

const CREW_SCHEDULE_REPORTING_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-08F.3',
  priority: 'P1',
  dependencies: ['V4-08E.1', 'V4-08F.2'],
  ui: 'Role-scoped crew availability, shift summary, and offline retry queue panel in en/te/hi',
  api: 'GET/PATCH worker schedule & masked crew skill endpoints with keyset cursors',
  reuseTables: ['atithi_product_v1.workers', 'atithi_product_v1.assignments', 'atithi_product_v1.worker_availability_events'],
  additiveMigration: 'db/migrations/032_v4_08f3_crew_schedules.sql',
  invariants: [
    'Worker phone remains hashed (phone_hash); masked label only',
    'Offline retry queue clears deterministically on session revocation',
    'IST (Asia/Kolkata) boundary formatting enforced server & client',
  ],
  googleAIStudio: 'Add lazy crew/schedule panel + schema validators + localized status chips',
  chatGPT: 'Review zero-width/Indic PII rejection and low-literacy worker readability',
  arenaAI: 'PG16 index-backed schedule range queries and tenant RLS proof',
  securityTaint: 'Zero PII leak across crew skill/availability exports; session-scoped offline queue only',
  runtimeQA: 'Offline toggle + reconnection flush verification on 390x844 viewport',
  architectureContract: 'Worker bottom dock stays strictly 4 wired tabs with zero unavailable items',
  acceptanceTestPrefix: 'T-V408F3',
  externalGates: [],
};

const COMMERCIAL_FINANCE_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-08G.1',
  priority: 'P0',
  dependencies: ['V4-08E.3', 'V4-08F.2'],
  ui: 'Read-only GST/TDS commercial ledger, quote comparison, and shift statement views using compact INR paise formatters',
  api: 'GET/POST commercial finance, quote comparison, and adjustment note endpoints with mandatory Idempotency-Key',
  reuseTables: [
    'atithi_v14.journal_entries',
    'atithi_v14.journal_lines',
    'atithi_product_v1.shift_quotes',
    'atithi_product_v1.finance_shift_closes',
    'atithi_v14.payout_outbox',
  ],
  additiveMigration: 'db/migrations/033_v4_08g1_commercial_ledgers.sql',
  invariants: [
    'All monetary amounts stored & validated as integer paise >= 0 (or workerFeePaise === 0)',
    'Maker != Checker mandatory on approvals, waivers, and credit/debit notes',
    'Append-only ledger & outbox tables enforce BEFORE UPDATE/DELETE/TRUNCATE guards',
  ],
  googleAIStudio: 'Deliver Finance & Invoice sub-panels with formula-safe CSV downloads',
  chatGPT: 'Verify idempotency replay parity, zero float rounding drift, and honest CA-confirmation notices',
  arenaAI: 'PG16 ledger conservation, RLS isolation across buyers/agencies, and replay fingerprint tests',
  securityTaint: 'CSV formula neutralization (=,+,-,@ prefix guard); zero full bank account/IFSC in client DTOs',
  runtimeQA: 'Check paise formatting across en-IN/te-IN/hi-IN locales with zero layout overflow',
  architectureContract: 'SAC/TDS copy avoids predetermined banned 998434 SaaS SAC',
  acceptanceTestPrefix: 'T-V408G1',
  externalGates: ['CA_SAC_TDS_SIGN_OFF'],
};

const PAYOUT_RAILS_GATED_SPEC: BlueprintTemplateSpec = {
  waveId: 'EXTERNAL_GATED',
  priority: 'EXTERNAL_LEGAL_GATED',
  dependencies: ['V4-08G.1'],
  ui: 'Read-only external settlement & bank rail status tracker clearly labeled sandbox until live rail certification',
  api: 'Adapter orchestration over signed webhook verification & payout outbox state machine',
  reuseTables: ['atithi_v14.payout_outbox', 'atithi_v14.webhook_events'],
  additiveMigration: 'db/migrations/001_atithi_v14.sql',
  invariants: [
    'Zero direct client payment secrets; HMAC-SHA256 webhook verification server-only',
    'DBT direct bank settlement with Rs. 0 worker fee & zero wallet balance',
    'Strict idempotency on settlement release and dead-letter retry',
  ],
  googleAIStudio: 'Build read-only rail status UI with honest sandbox/external gate banner',
  chatGPT: 'Confirm Maker!=Checker hold release and zero fabricated live bank statuses',
  arenaAI: 'PG16 append-only webhook deduplication and payout outbox concurrency guard',
  securityTaint: 'Constant-time HMAC compare; masked beneficiary account suffix only',
  runtimeQA: 'Verify dead-letter retry state transition & cross-tenant 404 isolation',
  architectureContract: 'Blocked behind external Razorpay/NPCI & legal entity KYC sign-off',
  acceptanceTestPrefix: 'T-EXT-PAY',
  externalGates: ['RAZORPAY_NPCI_DBT_GATE', 'CA_ESCROW_RECONCILIATION_SIGN_OFF'],
};

const DISPUTES_SAFETY_TRUST_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-08H.1',
  priority: 'P0',
  dependencies: ['V4-08F.2'],
  ui: 'Accessible dispute evidence, zero-fee worker fairness appeal, and venue safety escalation views',
  api: 'GET/POST/PATCH disputes, SHA-256 evidence metadata, and confidential worker safety reports',
  reuseTables: ['atithi_product_v1.disputes', 'atithi_product_v1.audit_events', 'atithi_v14.shift_messages'],
  // additiveMigration removed: 'db/migrations/035_v4_08h1_disputes_safety.sql' does not exist in db/migrations or db/migration-slices.
  // Live-proven bound tables are verified on PostgreSQL 16.16 with FORCE RLS; see pg16-not-available-binding-evidence.json.
  invariants: [
    '55/45 recovery split invariants verified server-side only',
    'Zero-fee worker appeals never blocked by balance or fee gates',
    'Contact-leak DLP & Indic/zero-width PII scrubber enforced on all freetext notes',
  ],
  googleAIStudio: 'Implement appeal timeline, safety report drawer, and SLA badge indicators',
  chatGPT: 'Verify non-destructive escalation state & strict Maker!=Checker arbitration',
  arenaAI: 'PG16 append-only evidence hash immutability & forced-RLS role isolation',
  securityTaint: 'Strict commGuard/DLP scrubbing before DB insert; confidential safety routes hidden from peer roles',
  runtimeQA: 'Test screen-reader announcements (`role="alert"`) and 44px touch targets for field crew',
  architectureContract: 'Worker safety & appeals remain optional off-dock destinations until verified',
  acceptanceTestPrefix: 'T-V408H1',
  externalGates: [],
};

const TEAM_STANDBY_EXPERIENCE_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-08H.2',
  priority: 'P1',
  dependencies: ['V4-08E.3', 'V4-08H.1'],
  ui: 'Captain scorecard, agency SLA reliability, and zone standby callout panels',
  api: 'GET/POST standby callout wave & reliability aggregation queries with keyset pagination',
  reuseTables: ['atithi_product_v1.agency_standby_pool', 'atithi_product_v1.standby_claims', 'atithi_product_v1.worker_swap_requests'],
  // additiveMigration removed: 'db/migrations/036_v4_08h2_standby_callouts.sql' does not exist in db/migrations or db/migration-slices.
  // Tables are live-verified on PostgreSQL 16.16 with FORCE RLS; see pg16-not-available-binding-evidence.json.
  invariants: [
    'Strict monotonic 9-step lock order on standby replacement promotion',
    'Minimum k>=5 threshold on buyer-facing agency scorecard breakdowns',
    'No raw worker contact info exposed in rapid callouts',
  ],
  googleAIStudio: 'Add captain & agency reliability sub-views reusing existing StatusPill tokens',
  chatGPT: 'Audit two-party consent enforcement on rapid callout confirmations',
  arenaAI: 'PG16 benchmark standby pool zone queries and standby claim uniqueness',
  securityTaint: 'Prevent cross-agency pool enumeration; validate agency_id ownership in tx',
  runtimeQA: 'Verify rapid callout state transitions & stale response cancellation',
  architectureContract: 'No heavy charting libraries added to shared workspace shell',
  acceptanceTestPrefix: 'T-V408H2',
  externalGates: [],
};

const ANALYTICS_INSIGHTS_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-09A',
  priority: 'P1',
  dependencies: ['V4-08F.2', 'V4-08G.1'],
  ui: 'Lazy analytics & trend dashboards reusing isolated Recharts chunk excluded from SW precache',
  api: 'GET aggregated fill-rate, overtime, and variance endpoints bounded by date window',
  reuseTables: ['atithi_product_v1.bookings', 'atithi_product_v1.attendance_events', 'atithi_product_v1.finance_shift_closes'],
  invariants: [
    'Max 90-day query window & strict k>=5 anonymity suppression',
    'IST day bucketing via AT TIME ZONE Asia/Kolkata',
    'Heavy chart code split out of main entry bundle and SW precache',
  ],
  googleAIStudio: 'Compose responsive data tables & optional lazy charts with clean empty states',
  chatGPT: 'Ensure unknown/suppressed bands never render numeric 0',
  arenaAI: 'PG16 query plan verification with composite (tenant_id, starts_at) indexes',
  securityTaint: 'Prevent cross-tenant or cross-buyer venue leakage in aggregate rollups',
  runtimeQA: 'Verify 390x844 mobile horizontal scroll safety on analytics tables',
  architectureContract: 'Keep SW globIgnores excluding recharts & analytics lazy chunks',
  acceptanceTestPrefix: 'T-V409A',
  externalGates: [],
};

const VENUES_SETTINGS_TENANTS_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-09B',
  priority: 'P1',
  dependencies: ['V4-08E.2', 'V4-08F.1'],
  ui: 'Property profile, zone geofence setup, roster template, and notification settings views',
  api: 'GET/PUT tenant configuration & geofence zone CRUD endpoints with audited change logs',
  reuseTables: ['atithi_product_v1.venue_geofence_configs', 'atithi_product_v1.users', 'atithi_product_v1.audit_events'],
  // additiveMigration removed: 'db/migrations/037_v4_09b_settings_zones.sql' does not exist in db/migrations or db/migration-slices.
  // Tables are live-verified on PostgreSQL 16.16 with FORCE RLS; see pg16-not-available-binding-evidence.json.
  invariants: [
    'Geofence coordinates validated inside strict Indian bounds and never echoed as worker home location',
    'Settings mutations require active cookie session + X-CSRF-Token',
    'Active browser session management revokes sessions durably server-side',
  ],
  googleAIStudio: 'Wire settings forms with dirty-draft protection and accessible labels',
  chatGPT: 'Check CSRF enforcement, RBAC boundary checks, and honest empty states',
  arenaAI: 'PG16 unique constraint & RLS checks on multi-property configurations',
  securityTaint: 'Reject SSRF/arbitrary webhook URLs; mask ERP external references',
  runtimeQA: 'Verify validation feedback and session revocation across open tabs',
  architectureContract: 'Reuse LazyActiveSessionsPanel & VenueGeofenceCard where already wired',
  acceptanceTestPrefix: 'T-V409B',
  externalGates: [],
};

const COMPLIANCE_GOVERNANCE_LEGAL_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-09C',
  priority: 'EXTERNAL_LEGAL_GATED',
  dependencies: ['V4-08A.3', 'V4-08S.4'],
  ui: 'DPDP privacy requests, consent management, statutory vault, and governance evidence packs',
  api: 'GET/POST DSAR lifecycle, retention rules, and governance audit registers',
  reuseTables: ['atithi_product_v1.dpdp_consents', 'atithi_product_v1.audit_events', 'atithi_product_v1.compliance_reviews'],
  additiveMigration: 'db/migrations/038_v4_09c_dpdp_governance.sql',
  invariants: [
    'DPDP Act 2023 purpose-bound consent withdrawal & data summary export with zero raw third-party PII',
    'Append-only audit trail preserves erasure accountability hashes',
    'PF/ESIC/labour licence verification gated on statutory document review',
  ],
  googleAIStudio: 'Render readable DPDP consent controls and governance audit registers',
  chatGPT: 'Ensure DSAR exports scrub peer worker data and include Grievance SLA notice',
  arenaAI: 'PG16 append-only trigger coverage on DSAR and governance change logs',
  securityTaint: 'Admin MFA step-up required for security policy / IP allowlist / DSAR approval',
  runtimeQA: 'Verify step-up modal handling and accessible table navigation',
  architectureContract: 'Grievance officer contact & legal terms gated on pilot incorporation sign-off',
  acceptanceTestPrefix: 'T-V409C',
  externalGates: ['DPDP_LEGAL_SIGN_OFF', 'PILOT_ENTITY_INCORPORATION_GATE'],
};

const ADAPTER_MESSAGING_EXTERNAL_SPEC: BlueprintTemplateSpec = {
  waveId: 'EXTERNAL_GATED',
  priority: 'EXTERNAL_LEGAL_GATED',
  dependencies: ['V4-09B'],
  ui: 'Read-only adapter registry and template status viewer',
  api: 'Outbound webhook signing, DLT messaging template dispatch, and scoped API client rotation',
  reuseTables: ['atithi_v14.webhook_events', 'atithi_product_v1.audit_events'],
  // additiveMigration removed: 'db/migrations/039_external_adapters.sql' does not exist in db/migrations or db/migration-slices.
  // Tables are live-verified on PostgreSQL 16.16 with FORCE RLS; see pg16-not-available-binding-evidence.json.
  invariants: [
    'Zero external SMS/WhatsApp templates dispatched without TRAI DLT approval ID',
    'SSRF allowlist & TLS enforcement on all outbound webhook destinations',
    'API client secrets hashed at rest and never returned after creation',
  ],
  googleAIStudio: 'Display masked client prefixes and read-only delivery counters',
  chatGPT: 'Audit SSRF allowlist, secret rotation revocation, and zero credential echo',
  arenaAI: 'PG16 indexed webhook delivery log with exponential backoff state',
  securityTaint: 'Block private IP ranges (RFC1918/link-local) on webhook endpoints',
  runtimeQA: 'Verify SSRF validation errors and clean rotation confirmation',
  architectureContract: 'Gated on external messaging aggregator & security penetration sign-off',
  acceptanceTestPrefix: 'T-EXT-ADP',
  externalGates: ['DLT_TEMPLATE_APPROVAL', 'EXTERNAL_PEN_TEST_SIGN_OFF'],
};

const PUBLIC_WEB_SPEC: BlueprintTemplateSpec = {
  waveId: 'V4-09D',
  priority: 'P1',
  dependencies: ['V4-08C.6', 'V4-09C'],
  ui: 'Lightweight public marketing, onboarding intake, and legal disclosure pages using AtithiOps editorial tokens',
  api: 'Public rate-limited demo/partner application & invite redemption endpoints with anti-abuse protection',
  reuseTables: ['atithi_v14.tenants', 'atithi_product_v1.audit_events'],
  // additiveMigration removed: 'db/migrations/040_v4_09d_public_intake.sql' does not exist in db/migrations or db/migration-slices.
  // Live-proven bound tables are verified on PostgreSQL 16.16 with FORCE RLS; see pg16-not-available-binding-evidence.json.
  invariants: [
    'Zero /dev or /admin links exposed on any public route',
    'Zero worker fees pledged across public pricing & role pages',
    'Strict rate limiting & CAPTCHA/CSRF protection on lead intake forms',
  ],
  googleAIStudio: 'Build responsive static/lazy public routes without inflating /login shell',
  chatGPT: 'Audit zero PII storage in URL params and honest sandbox disclosures',
  arenaAI: 'Verify invite token hashing, single-use expiry, and brute-force rate limiters',
  securityTaint: 'Rate-limit IP + email hash; never enumerate existing tenant accounts on invite endpoints',
  runtimeQA: 'Check SEO meta tags, 390x844 mobile navigation, and zero console errors',
  architectureContract: 'Legal pages (Terms/Privacy/Grievance) require legal sign-off before production launch',
  acceptanceTestPrefix: 'T-V409D',
  externalGates: ['LEGAL_DPDP_PRIVACY_SIGN_OFF'],
};

export const PENDING_BLUEPRINTS = {
  // ── ADMIN (50 pending) ──
  'admin.command.city-board': bp(OPS_COMMAND_SPEC, 'admin.command.city-board'),
  'admin.command.sla-timers': bp(OPS_COMMAND_SPEC, 'admin.command.sla-timers'),
  'admin.command.broadcasts': bp(OPS_COMMAND_SPEC, 'admin.command.broadcasts'),
  'admin.command.handover': bp(OPS_COMMAND_SPEC, 'admin.command.handover'),

  'admin.approvals.inbox': bp(OPS_COMMAND_SPEC, 'admin.approvals.inbox'),
  'admin.approvals.rate-cards': bp(COMMERCIAL_FINANCE_SPEC, 'admin.approvals.rate-cards'),
  'admin.approvals.credit-limits': bp(COMMERCIAL_FINANCE_SPEC, 'admin.approvals.credit-limits'),
  'admin.approvals.payout-releases': bp(PAYOUT_RAILS_GATED_SPEC, 'admin.approvals.payout-releases'),
  'admin.approvals.waivers': bp(COMMERCIAL_FINANCE_SPEC, 'admin.approvals.waivers'),
  'admin.approvals.history': bp(OPS_COMMAND_SPEC, 'admin.approvals.history'),

  'admin.finance.payout-batches': bp(PAYOUT_RAILS_GATED_SPEC, 'admin.finance.payout-batches'),
  'admin.finance.dead-letter': bp(PAYOUT_RAILS_GATED_SPEC, 'admin.finance.dead-letter'),
  'admin.finance.credit-notes': bp(COMMERCIAL_FINANCE_SPEC, 'admin.finance.credit-notes'),
  'admin.finance.tds-register': bp(COMMERCIAL_FINANCE_SPEC, 'admin.finance.tds-register'),
  'admin.finance.month-close': bp(COMMERCIAL_FINANCE_SPEC, 'admin.finance.month-close'),

  'admin.reports.fill-rate': bp(ANALYTICS_INSIGHTS_SPEC, 'admin.reports.fill-rate'),
  'admin.reports.attendance-sla': bp(ANALYTICS_INSIGHTS_SPEC, 'admin.reports.attendance-sla'),
  'admin.reports.dispute-ratios': bp(ANALYTICS_INSIGHTS_SPEC, 'admin.reports.dispute-ratios'),
  'admin.reports.scheduled-exports': bp(ANALYTICS_INSIGHTS_SPEC, 'admin.reports.scheduled-exports'),
  'admin.reports.board-pack': bp(ANALYTICS_INSIGHTS_SPEC, 'admin.reports.board-pack'),

  'admin.team-leads.briefings': bp(SHIFT_GATE_DISPATCH_SPEC, 'admin.team-leads.briefings'),
  'admin.team-leads.escalations': bp(DISPUTES_SAFETY_TRUST_SPEC, 'admin.team-leads.escalations'),

  'admin.disputes.arbitration': bp(DISPUTES_SAFETY_TRUST_SPEC, 'admin.disputes.arbitration'),
  'admin.disputes.evidence-hashes': bp(DISPUTES_SAFETY_TRUST_SPEC, 'admin.disputes.evidence-hashes'),
  'admin.disputes.recovery-ledger': bp(DISPUTES_SAFETY_TRUST_SPEC, 'admin.disputes.recovery-ledger'),
  'admin.disputes.preventive-actions': bp(DISPUTES_SAFETY_TRUST_SPEC, 'admin.disputes.preventive-actions'),

  'admin.compliance.retention': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.compliance.retention'),
  'admin.compliance.vendor-docs': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.compliance.vendor-docs'),
  'admin.compliance.grievance-log': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.compliance.grievance-log'),
  'admin.compliance.certifications': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.compliance.certifications'),

  'admin.governance.rbac-matrix': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.governance.rbac-matrix'),
  'admin.governance.rls-register': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.governance.rls-register'),
  'admin.governance.change-log': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.governance.change-log'),
  'admin.governance.risk-register': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.governance.risk-register'),
  'admin.governance.board-evidence': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.governance.board-evidence'),

  'admin.adapters.webhooks': bp(ADAPTER_MESSAGING_EXTERNAL_SPEC, 'admin.adapters.webhooks'),
  'admin.adapters.messaging': bp(ADAPTER_MESSAGING_EXTERNAL_SPEC, 'admin.adapters.messaging'),
  'admin.adapters.payments': bp(PAYOUT_RAILS_GATED_SPEC, 'admin.adapters.payments'),
  'admin.adapters.api-clients': bp(ADAPTER_MESSAGING_EXTERNAL_SPEC, 'admin.adapters.api-clients'),

  'admin.tenants.provisioning': bp(VENUES_SETTINGS_TENANTS_SPEC, 'admin.tenants.provisioning'),
  'admin.tenants.rollouts': bp(VENUES_SETTINGS_TENANTS_SPEC, 'admin.tenants.rollouts'),
  'admin.tenants.quotas': bp(VENUES_SETTINGS_TENANTS_SPEC, 'admin.tenants.quotas'),
  'admin.tenants.maintenance': bp(VENUES_SETTINGS_TENANTS_SPEC, 'admin.tenants.maintenance'),

  'admin.access.invitations': bp(VENUES_SETTINGS_TENANTS_SPEC, 'admin.access.invitations'),
  'admin.access.audit-stream': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.access.audit-stream'),
  'admin.access.mfa-policy': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.access.mfa-policy'),
  'admin.access.ip-rules': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'admin.access.ip-rules'),

  // ── BUYER (51 pending) ──
  'buyer.home.today-shifts': bp(OPS_COMMAND_SPEC, 'buyer.home.today-shifts'),
  'buyer.home.alerts': bp(OPS_COMMAND_SPEC, 'buyer.home.alerts'),
  'buyer.home.quick-rebook': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.home.quick-rebook'),
  'buyer.home.shift-feed': bp(OPS_COMMAND_SPEC, 'buyer.home.shift-feed'),
  'buyer.home.contacts': bp(OPS_COMMAND_SPEC, 'buyer.home.contacts'),

  'buyer.bookings.templates': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.bookings.templates'),
  'buyer.bookings.drafts': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.bookings.drafts'),
  'buyer.bookings.quotes': bp(COMMERCIAL_FINANCE_SPEC, 'buyer.bookings.quotes'),

  'buyer.gate.checkouts': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.gate.checkouts'),
  'buyer.gate.supervisor-pad': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.gate.supervisor-pad'),
  'buyer.gate.uniform-check': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.gate.uniform-check'),

  'buyer.approvals.pending-reports': bp(OPS_COMMAND_SPEC, 'buyer.approvals.pending-reports'),
  'buyer.approvals.early-release': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.approvals.early-release'),
  'buyer.approvals.break-rules': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.approvals.break-rules'),
  'buyer.approvals.headcount-edits': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.approvals.headcount-edits'),
  'buyer.approvals.history': bp(OPS_COMMAND_SPEC, 'buyer.approvals.history'),

  'buyer.venues.map': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.venues.map'),
  'buyer.venues.zones': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.venues.zones'),
  'buyer.venues.check-in-rules': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.venues.check-in-rules'),
  'buyer.venues.walkthrough': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.venues.walkthrough'),
  'buyer.venues.multi-property': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.venues.multi-property'),
  'buyer.venues.assets': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.venues.assets'),

  'buyer.leads.briefing-notes': bp(SHIFT_GATE_DISPATCH_SPEC, 'buyer.leads.briefing-notes'),

  'buyer.invoices.fy-schedule': bp(COMMERCIAL_FINANCE_SPEC, 'buyer.invoices.fy-schedule'),
  'buyer.invoices.gst-downloads': bp(COMMERCIAL_FINANCE_SPEC, 'buyer.invoices.gst-downloads'),
  'buyer.invoices.purchase-orders': bp(COMMERCIAL_FINANCE_SPEC, 'buyer.invoices.purchase-orders'),
  'buyer.invoices.credit-notes': bp(COMMERCIAL_FINANCE_SPEC, 'buyer.invoices.credit-notes'),
  'buyer.invoices.payment-status': bp(PAYOUT_RAILS_GATED_SPEC, 'buyer.invoices.payment-status'),

  'buyer.disputes.new-case': bp(DISPUTES_SAFETY_TRUST_SPEC, 'buyer.disputes.new-case'),
  'buyer.disputes.sla-status': bp(DISPUTES_SAFETY_TRUST_SPEC, 'buyer.disputes.sla-status'),
  'buyer.disputes.outcomes': bp(DISPUTES_SAFETY_TRUST_SPEC, 'buyer.disputes.outcomes'),
  'buyer.disputes.appeals': bp(DISPUTES_SAFETY_TRUST_SPEC, 'buyer.disputes.appeals'),
  'buyer.disputes.patterns': bp(ANALYTICS_INSIGHTS_SPEC, 'buyer.disputes.patterns'),

  'buyer.analytics.spend': bp(ANALYTICS_INSIGHTS_SPEC, 'buyer.analytics.spend'),
  'buyer.analytics.role-mix': bp(ANALYTICS_INSIGHTS_SPEC, 'buyer.analytics.role-mix'),
  'buyer.analytics.overtime': bp(ANALYTICS_INSIGHTS_SPEC, 'buyer.analytics.overtime'),
  'buyer.analytics.fill-speed': bp(ANALYTICS_INSIGHTS_SPEC, 'buyer.analytics.fill-speed'),
  'buyer.analytics.exports': bp(ANALYTICS_INSIGHTS_SPEC, 'buyer.analytics.exports'),

  'buyer.agencies.scorecards': bp(ANALYTICS_INSIGHTS_SPEC, 'buyer.agencies.scorecards'),
  'buyer.agencies.preferences': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.agencies.preferences'),
  'buyer.agencies.agreements': bp(COMMERCIAL_FINANCE_SPEC, 'buyer.agencies.agreements'),
  'buyer.agencies.restrictions': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.agencies.restrictions'),

  'buyer.compliance.records': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'buyer.compliance.records'),
  'buyer.compliance.safety': bp(DISPUTES_SAFETY_TRUST_SPEC, 'buyer.compliance.safety'),
  'buyer.compliance.muster-archive': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'buyer.compliance.muster-archive'),

  'buyer.settings.profile': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.settings.profile'),
  'buyer.settings.team': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.settings.team'),
  'buyer.settings.approvals': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.settings.approvals'),
  'buyer.settings.notifications': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.settings.notifications'),
  'buyer.settings.integrations': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.settings.integrations'),
  'buyer.settings.sessions': bp(VENUES_SETTINGS_TENANTS_SPEC, 'buyer.settings.sessions'),

  // ── AGENCY (46 pending) ──
  'agency.home.urgent-fill': bp(OPS_COMMAND_SPEC, 'agency.home.urgent-fill'),
  'agency.home.check-in-live': bp(OPS_COMMAND_SPEC, 'agency.home.check-in-live'),
  'agency.home.notifications': bp(OPS_COMMAND_SPEC, 'agency.home.notifications'),
  'agency.home.handover': bp(OPS_COMMAND_SPEC, 'agency.home.handover'),

  'agency.jobs.open-bids': bp(SHIFT_GATE_DISPATCH_SPEC, 'agency.jobs.open-bids'),
  'agency.jobs.history': bp(CREW_SCHEDULE_REPORTING_SPEC, 'agency.jobs.history'),

  'agency.dispatch.board': bp(SHIFT_GATE_DISPATCH_SPEC, 'agency.dispatch.board'),
  'agency.dispatch.transport': bp(SHIFT_GATE_DISPATCH_SPEC, 'agency.dispatch.transport'),
  'agency.dispatch.reports': bp(SHIFT_GATE_DISPATCH_SPEC, 'agency.dispatch.reports'),

  'agency.crew.csv-import': bp(CREW_SCHEDULE_REPORTING_SPEC, 'agency.crew.csv-import'),
  'agency.crew.directory': bp(CREW_SCHEDULE_REPORTING_SPEC, 'agency.crew.directory'),
  'agency.crew.skills': bp(CREW_SCHEDULE_REPORTING_SPEC, 'agency.crew.skills'),
  'agency.crew.availability': bp(CREW_SCHEDULE_REPORTING_SPEC, 'agency.crew.availability'),
  'agency.crew.attendance-log': bp(CREW_SCHEDULE_REPORTING_SPEC, 'agency.crew.attendance-log'),
  'agency.crew.training': bp(CREW_SCHEDULE_REPORTING_SPEC, 'agency.crew.training'),

  'agency.leads.checklists': bp(SHIFT_GATE_DISPATCH_SPEC, 'agency.leads.checklists'),
  'agency.leads.communications': bp(SHIFT_GATE_DISPATCH_SPEC, 'agency.leads.communications'),

  'agency.vault.licences': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'agency.vault.licences'),
  'agency.vault.pf-esic': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'agency.vault.pf-esic'),
  'agency.vault.gst': bp(COMMERCIAL_FINANCE_SPEC, 'agency.vault.gst'),
  'agency.vault.insurance': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'agency.vault.insurance'),
  'agency.vault.audits': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'agency.vault.audits'),

  'agency.onboarding.kyb': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'agency.onboarding.kyb'),
  'agency.onboarding.bank': bp(PAYOUT_RAILS_GATED_SPEC, 'agency.onboarding.bank'),
  'agency.onboarding.agreements': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'agency.onboarding.agreements'),
  'agency.onboarding.service-cities': bp(VENUES_SETTINGS_TENANTS_SPEC, 'agency.onboarding.service-cities'),
  'agency.onboarding.go-live': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'agency.onboarding.go-live'),

  'agency.disputes.evidence': bp(DISPUTES_SAFETY_TRUST_SPEC, 'agency.disputes.evidence'),
  'agency.disputes.appeals': bp(DISPUTES_SAFETY_TRUST_SPEC, 'agency.disputes.appeals'),
  'agency.disputes.sla': bp(DISPUTES_SAFETY_TRUST_SPEC, 'agency.disputes.sla'),
  'agency.disputes.splits': bp(DISPUTES_SAFETY_TRUST_SPEC, 'agency.disputes.splits'),
  'agency.disputes.history': bp(DISPUTES_SAFETY_TRUST_SPEC, 'agency.disputes.history'),

  'agency.settlements.summary': bp(PAYOUT_RAILS_GATED_SPEC, 'agency.settlements.summary'),
  'agency.settlements.invoices': bp(COMMERCIAL_FINANCE_SPEC, 'agency.settlements.invoices'),
  'agency.settlements.holds': bp(PAYOUT_RAILS_GATED_SPEC, 'agency.settlements.holds'),
  'agency.settlements.tds': bp(COMMERCIAL_FINANCE_SPEC, 'agency.settlements.tds'),
  'agency.settlements.exports': bp(COMMERCIAL_FINANCE_SPEC, 'agency.settlements.exports'),

  'agency.reliability.metrics': bp(ANALYTICS_INSIGHTS_SPEC, 'agency.reliability.metrics'),
  'agency.reliability.variance': bp(ANALYTICS_INSIGHTS_SPEC, 'agency.reliability.variance'),
  'agency.reliability.actions': bp(TEAM_STANDBY_EXPERIENCE_SPEC, 'agency.reliability.actions'),

  'agency.settings.profile': bp(VENUES_SETTINGS_TENANTS_SPEC, 'agency.settings.profile'),
  'agency.settings.team': bp(VENUES_SETTINGS_TENANTS_SPEC, 'agency.settings.team'),
  'agency.settings.notifications': bp(VENUES_SETTINGS_TENANTS_SPEC, 'agency.settings.notifications'),
  'agency.settings.templates': bp(VENUES_SETTINGS_TENANTS_SPEC, 'agency.settings.templates'),
  'agency.settings.privacy': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'agency.settings.privacy'),
  'agency.settings.sessions': bp(VENUES_SETTINGS_TENANTS_SPEC, 'agency.settings.sessions'),

  // ── WORKER (38 pending) ──
  'worker.shift.reporting': bp(SHIFT_GATE_DISPATCH_SPEC, 'worker.shift.reporting'),
  'worker.shift.captain': bp(SHIFT_GATE_DISPATCH_SPEC, 'worker.shift.captain'),
  'worker.shift.checklist': bp(SHIFT_GATE_DISPATCH_SPEC, 'worker.shift.checklist'),
  'worker.shift.break-timer': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.shift.break-timer'),
  'worker.shift.summary': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.shift.summary'),

  'worker.scan.offline-queue': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.scan.offline-queue'),
  'worker.scan.receipts': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.scan.receipts'),
  'worker.scan.fallback': bp(SHIFT_GATE_DISPATCH_SPEC, 'worker.scan.fallback'),
  'worker.scan.history': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.scan.history'),
  'worker.scan.tips': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.scan.tips'),

  'worker.earnings.statements': bp(COMMERCIAL_FINANCE_SPEC, 'worker.earnings.statements'),
  'worker.earnings.overtime': bp(COMMERCIAL_FINANCE_SPEC, 'worker.earnings.overtime'),
  'worker.earnings.zero-fee': bp(COMMERCIAL_FINANCE_SPEC, 'worker.earnings.zero-fee'),
  'worker.earnings.status': bp(PAYOUT_RAILS_GATED_SPEC, 'worker.earnings.status'),
  'worker.earnings.history': bp(COMMERCIAL_FINANCE_SPEC, 'worker.earnings.history'),

  'worker.trust.badges': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.trust.badges'),
  'worker.trust.conduct': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.trust.conduct'),
  'worker.trust.documents': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'worker.trust.documents'),
  'worker.trust.support': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.trust.support'),

  'worker.schedule.offers': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.schedule.offers'),
  'worker.schedule.availability': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.schedule.availability'),
  'worker.schedule.past': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.schedule.past'),
  'worker.schedule.reminders': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.schedule.reminders'),
  'worker.schedule.cancellation': bp(CREW_SCHEDULE_REPORTING_SPEC, 'worker.schedule.cancellation'),

  'worker.appeals.resolved': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.appeals.resolved'),
  'worker.appeals.evidence': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.appeals.evidence'),
  'worker.appeals.sla': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.appeals.sla'),
  'worker.appeals.rights': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.appeals.rights'),

  'worker.safety.emergency': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.safety.emergency'),
  'worker.safety.guidelines': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.safety.guidelines'),
  'worker.safety.respect': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.safety.respect'),
  'worker.safety.check-in': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.safety.check-in'),
  'worker.safety.training': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.safety.training'),

  'worker.account.language': bp(VENUES_SETTINGS_TENANTS_SPEC, 'worker.account.language'),
  'worker.account.profile': bp(VENUES_SETTINGS_TENANTS_SPEC, 'worker.account.profile'),
  'worker.account.notifications': bp(VENUES_SETTINGS_TENANTS_SPEC, 'worker.account.notifications'),
  'worker.account.data-copy': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'worker.account.data-copy'),
  'worker.account.devices': bp(VENUES_SETTINGS_TENANTS_SPEC, 'worker.account.devices'),
  'worker.account.help': bp(DISPUTES_SAFETY_TRUST_SPEC, 'worker.account.help'),

  // ── PUBLIC (33 pending) ──
  'public.overview.home': bp(PUBLIC_WEB_SPEC, 'public.overview.home'),
  'public.overview.how-it-works': bp(PUBLIC_WEB_SPEC, 'public.overview.how-it-works'),
  'public.overview.cities': bp(PUBLIC_WEB_SPEC, 'public.overview.cities'),
  'public.overview.roles': bp(PUBLIC_WEB_SPEC, 'public.overview.roles'),
  'public.overview.zero-fee': bp(PUBLIC_WEB_SPEC, 'public.overview.zero-fee'),

  'public.hotels.overview': bp(PUBLIC_WEB_SPEC, 'public.hotels.overview'),
  'public.hotels.qr-gate': bp(PUBLIC_WEB_SPEC, 'public.hotels.qr-gate'),
  'public.hotels.reconciliation': bp(PUBLIC_WEB_SPEC, 'public.hotels.reconciliation'),
  'public.hotels.chains': bp(PUBLIC_WEB_SPEC, 'public.hotels.chains'),
  'public.hotels.demo': bp(PUBLIC_WEB_SPEC, 'public.hotels.demo'),

  'public.agencies.overview': bp(PUBLIC_WEB_SPEC, 'public.agencies.overview'),
  'public.agencies.csv': bp(PUBLIC_WEB_SPEC, 'public.agencies.csv'),
  'public.agencies.replacements': bp(PUBLIC_WEB_SPEC, 'public.agencies.replacements'),
  'public.agencies.settlements': bp(PUBLIC_WEB_SPEC, 'public.agencies.settlements'),
  'public.agencies.apply': bp(PUBLIC_WEB_SPEC, 'public.agencies.apply'),

  'public.workers.overview': bp(PUBLIC_WEB_SPEC, 'public.workers.overview'),
  'public.workers.safety': bp(PUBLIC_WEB_SPEC, 'public.workers.safety'),
  'public.workers.appeals': bp(PUBLIC_WEB_SPEC, 'public.workers.appeals'),
  'public.workers.privacy': bp(PUBLIC_WEB_SPEC, 'public.workers.privacy'),
  'public.workers.guides': bp(PUBLIC_WEB_SPEC, 'public.workers.guides'),

  'public.security.architecture': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'public.security.architecture'),
  'public.security.dpdp': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'public.security.dpdp'),
  'public.security.audit': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'public.security.audit'),
  'public.security.disclosures': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'public.security.disclosures'),
  'public.security.terms': bp(COMPLIANCE_GOVERNANCE_LEGAL_SPEC, 'public.security.terms'),

  'public.pricing.overview': bp(PUBLIC_WEB_SPEC, 'public.pricing.overview'),
  'public.pricing.gst': bp(COMMERCIAL_FINANCE_SPEC, 'public.pricing.gst'),
  'public.pricing.enterprise': bp(PUBLIC_WEB_SPEC, 'public.pricing.enterprise'),
  'public.pricing.faq': bp(PUBLIC_WEB_SPEC, 'public.pricing.faq'),

  'public.access.sign-in': bp(PUBLIC_WEB_SPEC, 'public.access.sign-in'),
  'public.access.invite': bp(PUBLIC_WEB_SPEC, 'public.access.invite'),
  'public.access.support': bp(PUBLIC_WEB_SPEC, 'public.access.support'),
  'public.access.status': bp(PUBLIC_WEB_SPEC, 'public.access.status'),
} satisfies Record<PendingDestinationId, PendingBlueprint>;
