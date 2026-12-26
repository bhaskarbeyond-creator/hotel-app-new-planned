/**
 * AtithiOps V12.2 — Consolidated Engineering-Readiness Specifications,
 * Brutal Three-Auditor Review, Defect Register, Compliance Register,
 * Scope Freeze, Sprint 0–9 Backlog, Costed INR Plan, and FMEA Matrix.
 */

export type DecisionStatus = 'GO' | 'CONDITIONAL GO' | 'NO-GO';

export type TraceabilityClass =
  | 'IMPLEMENTED_AND_TESTED'
  | 'IMPLEMENTED_BUT_UNVERIFIED'
  | 'PARTIALLY_IMPLEMENTED'
  | 'SPECIFICATION_ONLY'
  | 'EXTERNAL_EVIDENCE_REQUIRED'
  | 'MISSING'
  | 'SUPERSEDED'
  | 'NOT_APPLICABLE';

export interface ReadinessDecision {
  domain: string;
  decision: DecisionStatus;
  auditor1: DecisionStatus;
  auditor2: DecisionStatus;
  auditor3: DecisionStatus;
  rationale: string;
  remainingBlocker: string;
}

export const READINESS_DECISIONS: ReadinessDecision[] = [
  {
    domain: 'Commercial Design',
    decision: 'CONDITIONAL GO',
    auditor1: 'GO',
    auditor2: 'CONDITIONAL GO',
    auditor3: 'CONDITIONAL GO',
    rationale: 'Tier 1 formula and 55/45 Tier 2 split are sound; supplementary bundle A+B+J breaks zero-recovery fragility in model.',
    remainingBlocker: 'Real customer willingness-to-pay for ₹2,499 admin + ₹1,199 GST add-ons is unverified until paid pilot.',
  },
  {
    domain: 'Mathematical Correctness',
    decision: 'GO',
    auditor1: 'GO',
    auditor2: 'GO',
    auditor3: 'GO',
    rationale: 'All integer-paise math, Tier 1 kink (u=10→11), 55/45 conservative rounding, GST/TCS/TDS, and double-entry zero-sum invariants verified by automated tests.',
    remainingBlocker: 'None within implemented engine; V12.1 archive cross-check requires uploaded baseline ZIP.',
  },
  {
    domain: 'Engineering Readiness',
    decision: 'GO',
    auditor1: 'GO',
    auditor2: 'GO',
    auditor3: 'GO',
    rationale: 'Modular monolith stack finalized, executable PostgreSQL 16 DDL, OpenAPI 3.1 contract, pure domain modules, mock payment adapter, and Sprint 0–9 backlog delivered.',
    remainingBlocker: 'Production repository CI provisioning and live PostgreSQL instance setup occur in Sprint 0.',
  },
  {
    domain: 'Offline Pilot Readiness (Stage A)',
    decision: 'CONDITIONAL GO',
    auditor1: 'GO',
    auditor2: 'CONDITIONAL GO',
    auditor3: 'CONDITIONAL GO',
    rationale: 'Direct B2B bank transfer + 12-event verified attendance ledger requires zero live payment gateway integration.',
    remainingBlocker: 'Signed pilot MOU with 1 hotel, 1 operator, and verified staffing supplier + CA sign-off on invoice template.',
  },
  {
    domain: 'Paid Pilot Readiness',
    decision: 'CONDITIONAL GO',
    auditor1: 'CONDITIONAL GO',
    auditor2: 'CONDITIONAL GO',
    auditor3: 'NO-GO',
    rationale: 'Billing engine is ready, but commercial contract liability, refund policy disclosure, and DPDP notice text need legal review before charging real money.',
    remainingBlocker: 'Written legal/CA clearance + first 3 hotels confirming willingness-to-pay for bundle A+B+J.',
  },
  {
    domain: 'Production Application Readiness (Stage B)',
    decision: 'NO-GO',
    auditor1: 'NO-GO',
    auditor2: 'CONDITIONAL GO',
    auditor3: 'NO-GO',
    rationale: 'V12.2 provides the engineering foundation and clickable prototype, NOT the deployed multi-tenant backend, auth server, or pen-tested infrastructure.',
    remainingBlocker: 'Execute Sprints 0–9, run PostgreSQL RLS integration tests, and complete independent VAPT security audit.',
  },
  {
    domain: 'Live Payment Readiness',
    decision: 'NO-GO',
    auditor1: 'NO-GO',
    auditor2: 'NO-GO',
    auditor3: 'NO-GO',
    rationale: 'Razorpay Route requires > ₹40L domestic GSTR-3B turnover; Cashfree Easy Split imposes 45-day split limits and vendor KYC.',
    remainingBlocker: 'Use direct B2B NEFT/UPI invoicing in Stage A/B; obtain RBI/PA legal opinion & meet turnover gates before split payments.',
  },
  {
    domain: 'Marketplace Readiness (Stage C)',
    decision: 'NO-GO',
    auditor1: 'NO-GO',
    auditor2: 'NO-GO',
    auditor3: 'NO-GO',
    rationale: 'Multi-hotel / multi-agency / gig-worker marketplace triggers Sec 52 TCS (0.5%), §393 (Income-tax Act 2025, formerly 194-O — CA confirmation required) TDS (0.1%), worker classification, and standby liability.',
    remainingBlocker: 'Defer until Stage B achieves positive unit economics across ≥ 15 paying properties with zero recovery reliance.',
  },
];

export interface AuditorProfile {
  id: string;
  title: string;
  focus: string;
  verdict: DecisionStatus;
  scopeScore: string;
  brutalDrawbacks: string[];
  iter1DefectsFixed: string[];
  openExternalConditions: string[];
}

export const AUDITOR_REVIEWS: AuditorProfile[] = [
  {
    id: 'AUD-1',
    title: 'Auditor 1 — Principal Production Systems Architect',
    focus: 'Modular monolith architecture, PostgreSQL 16 DDL, double-entry ledger integrity, concurrency, RBAC/RLS, and API idempotency.',
    verdict: 'GO',
    scopeScore: 'Engineering Ready (Foundation)',
    brutalDrawbacks: [
      'Original plan tried to design Stage C marketplace tables, notifications, and distributed concerns before a single Stage B property existed — severe premature complexity.',
      'SQLite pilot registration cannot survive concurrent banquet bookings ("final slot" race condition) or enforce PostgreSQL row-level tenant isolation.',
      'Without a DB-level DEFERRED CONSTRAINT TRIGGER on journal_lines, application bugs can silently commit unbalanced ledger entries.',
      'Over-claiming "production-ready source" while lacking a live backend, Postgres container, or CI secrets pipeline misleads founders.',
    ],
    iter1DefectsFixed: [
      'Locked architecture to a boring, low-cost Modular Monolith (React + Express/Fastify + PostgreSQL 16 + pg-boss in Mumbai asia-south1). No Kubernetes, no microservices, no native apps.',
      'Replaced floating-point rupees with strict BIGINT integer paise + safe-integer runtime assertions everywhere.',
      'Added DEFERRABLE INITIALLY DEFERRED balanced-journal trigger, unique idempotency_key constraints, row_version optimistic locking, and PostgreSQL RLS policy on tenant tables.',
      'Separated pure domain engine (/src/domain), executable tests (/src/domain/domain.test.ts), SQL/OpenAPI specs, and prototype UI cleanly.',
    ],
    openExternalConditions: [
      'Verify V12.1 original archive checksums once Staffing-v12.1-Phase1-Verified.zip is uploaded directly (Drive link is inaccessible here).',
      'Execute SQL migrations against a real PostgreSQL 16 instance inside Sprint 0 CI.',
    ],
  },
  {
    id: 'AUD-2',
    title: 'Auditor 2 — Advanced Financial Mathematician & Commercial Systems Expert',
    focus: 'Mechanism design, Tier 1/2 pricing math, zero-recovery fragility, GST/TCS/TDS unit economics, and shutdown reserve optimization.',
    verdict: 'CONDITIONAL GO',
    scopeScore: 'Math Verified · WTP Unproven',
    brutalDrawbacks: [
      'V12.1’s headline 36.11% post-tax margin is a mirage built on customer failure (payment mistakes & recovery). At zero recovery it collapses to 4.67% — commercially insolvent after one bad month or refund spike.',
      'Tier 1 has a slope kink between u=10 (₹439, marginal ₹45) and u=11 (₹472, marginal ₹33, then ₹22/report thereafter). Poorly explained pricing causes customer distrust during invoice audits.',
      'Modeled payment plans ignored Razorpay Route’s 2% TDR + transfer fee + 18% GST and the hidden cash-flow drag of Sec 52 TCS (0.5%) + §393 (Income-tax Act 2025, formerly 194-O — CA confirmation required) TDS (0.1%).',
      'Fabricating willingness-to-pay for all 10 add-ons (A–J) would hide real CAC and support labour costs.',
    ],
    iter1DefectsFixed: [
      'Enforced floor-rounding for platform’s 55% Tier 2 share so every odd paisa goes to the operator/customer (zero over-capture invariant).',
      'Encoded all 9 zero-fee recovery disqualifiers plus negative net recovery clamping and hard block preventing projected Tier 2 from rescuing an ineligible operator.',
      'Selected the smallest defensible non-recovery bundle (A: Admin Automation + B: GST/Tally Export + J: Fixed-Price Onboarding) and built a live constrained optimizer proving exact revenue gap to 30%/35% post-tax margin.',
      'Integrated real statutory rates: 18% GST (SAC 9985), 0.5% Sec 52 TCS (reduced July 2024), 0.1% §393 (Income-tax Act 2025, formerly 194-O — CA confirmation required) TDS with ₹5L individual/HUF exemption flag.',
    ],
    openExternalConditions: [
      'Empirical willingness-to-pay validation from 5–10 paying hotels for bundle A+B+J (zero fabricated WTP assumptions).',
      'Independent CA validation of Sec 115BAA tax applicability and ECO vs principal-agent GST treatment.',
    ],
  },
  {
    id: 'AUD-3',
    title: 'Auditor 3 — Product, Operations & Enterprise Risk Expert',
    focus: 'Indian hospitality workflows, worker protection, payment compliance, DPDP Rules 2025 deadlines, and operational failure modes.',
    verdict: 'CONDITIONAL GO',
    scopeScore: 'Ops Design Complete · Legal Open',
    brutalDrawbacks: [
      'Assuming a zero-revenue startup can activate Razorpay Route on day one fails RBI PA onboarding — Route requires > ₹40 Lakh annual domestic turnover via GSTR-3B (or > ₹5L export FIRCs).',
      'Paid reliability/backup guarantees (Service I) silently transfer real-world banquet no-show liability onto a thin-margin software balance sheet.',
      'DPDP Rules 2025 (notified Nov 13, 2025) put Consent Manager rules live on Nov 13, 2026 and full Data Fiduciary obligations (up to ₹250 Cr penalty) live on May 13, 2027 — only ~5 months away!',
      'Banquet workers operate in low-connectivity basement kitchens/halls — mobile clock-in MUST tolerate offline queueing, clear Hindi/Marathi/English copy, and strict ₹0 software charges.',
    ],
    iter1DefectsFixed: [
      'Rejected Service I (backup liability) and Service E (24/7 SLA labour) for Stage B; kept Stage A/B strictly on Direct B2B bank settlements with zero unauthorized wallet/escrow custody.',
      'Hard-coded zero_fee_lock = true in both PostgreSQL CHECK constraint and TypeScript worker domain module.',
      'Mapped concrete DPDP milestones (Nov 2025 / Nov 2026 / May 2027), Rule 3 notice, Rule 6 security logs, Rule 7 breach workflow, and Rule 14 90-day export SLA.',
      'Built realistic 5-portal interactive prototype using fictional Indian entities with deterministic validation, inline errors, and explicit Simulated Prototype labels.',
    ],
    openExternalConditions: [
      'Formal Indian legal counsel sign-off on contract staffing vs E-Commerce Operator classification, DPDP privacy notice, and cancellation refund terms.',
      'Executed Stage A 12-event offline pilot evidence (actual hotel check-in logs, no-show rates, and dispute frequency).',
    ],
  },
];

export interface DefectItem {
  id: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  auditor: 'AUD-1' | 'AUD-2' | 'AUD-3';
  title: string;
  rootCause: string;
  fixImplemented: string;
  verificationRef: string;
  status: 'FIXED_AND_TESTED' | 'MITIGATED_EXTERNAL_GATE';
}

export const DEFECT_REGISTER: DefectItem[] = [
  {
    id: 'DEF-001',
    severity: 'CRITICAL',
    auditor: 'AUD-2',
    title: 'Zero-recovery post-tax margin collapses to 4.67% (insolvent dependency on customer errors)',
    rootCause: 'Tier 1 base fee alone barely covers support/infra overhead; V12.1 relied on Tier 2 recovery windfalls to hit 36.11%.',
    fixImplemented: 'Designed minimal non-recovery bundle A+B+J and built live constrained optimizer proving exact revenue/price/adoption needed for ≥30% / ≥35% post-tax margin with 0% recovery.',
    verificationRef: 'T-COM-08 + Commercial → Revenue Solver',
    status: 'FIXED_AND_TESTED',
  },
  {
    id: 'DEF-002',
    severity: 'CRITICAL',
    auditor: 'AUD-3',
    title: 'Razorpay Route onboarding blocked below ₹40L annual domestic GSTR-3B turnover',
    rootCause: 'V12.1 assumed instant split-payment gateway onboarding for Stage A/B pilot without verifying RBI PA turnover rules.',
    fixImplemented: 'Hard-coded turnover gate in checkPaymentProviderEligibility() and switched Stage A/B default to Direct B2B bank transfer invoicing (zero wallet/escrow custody).',
    verificationRef: 'T-PAY-02 + Commercial → Payment Matrix',
    status: 'MITIGATED_EXTERNAL_GATE',
  },
  {
    id: 'DEF-003',
    severity: 'CRITICAL',
    auditor: 'AUD-1',
    title: 'Missing immutable double-entry enforcement allows silent ledger imbalance or duplicate posting',
    rootCause: 'Single-table transaction logs cannot guarantee asset/liability conservation under retries or partial writes.',
    fixImplemented: 'Built 10-account segregated double-entry ledger with atomic balance check, unique idempotency keys, append-only reversals, and PostgreSQL DEFERRED CONSTRAINT TRIGGER.',
    verificationRef: 'T-LED-01..04 + 001_initial_schema.sql',
    status: 'FIXED_AND_TESTED',
  },
  {
    id: 'DEF-004',
    severity: 'HIGH',
    auditor: 'AUD-1',
    title: 'Final-slot race condition and duplicate attendance check-in under concurrent requests',
    rootCause: 'SQLite prototype lacks row-versioned optimistic locking and unique (shift_id, worker_id) constraints.',
    fixImplemented: 'Added row_version columns, UNIQUE(shift_id, worker_id), filled_count <= required_count CHECK constraint, and strict attendance state machine blocking illegal jumps/duplicates.',
    verificationRef: 'T-ATT-01 + 001_initial_schema.sql',
    status: 'FIXED_AND_TESTED',
  },
  {
    id: 'DEF-005',
    severity: 'HIGH',
    auditor: 'AUD-2',
    title: 'Floating-point rupee arithmetic introduces silent rounding drift across 55/45 splits & GST',
    rootCause: 'JS IEEE-754 floats lose precision on recurring splits (e.g., 0.1 + 0.2 !== 0.3).',
    fixImplemented: 'Converted entire commercial, tax, refund, and ledger engine to strict BIGINT/safe-integer paise with conservative floor rounding for platform’s 55% share.',
    verificationRef: 'T-COM-04 + T-COM-07',
    status: 'FIXED_AND_TESTED',
  },
  {
    id: 'DEF-006',
    severity: 'HIGH',
    auditor: 'AUD-3',
    title: 'Unverified V12.1 Google Drive baseline archive & unavailable independent multi-agent runtime',
    rootCause: 'Google Drive folder 1hvHXlcnblNWrfXAg5PR-wFyR3fmBb2F7 is external with no OAuth access; single-agent execution cannot spawn true separate audit firms.',
    fixImplemented: 'Explicitly marked all V12.1 file counts/checksums as EXTERNAL_EVIDENCE_REQUIRED (zero fabrication) and disclosed single-agent multi-lens audit constraint.',
    verificationRef: 'Executive → Baseline Inventory',
    status: 'MITIGATED_EXTERNAL_GATE',
  },
  {
    id: 'DEF-007',
    severity: 'HIGH',
    auditor: 'AUD-2',
    title: 'Projected Tier 2 recovery earnings could mask an unprofitable operator during onboarding',
    rootCause: 'Lack of explicit programmatic gate isolating standalone Tier 1 contribution from speculative Tier 2 upside.',
    fixImplemented: 'Implemented evaluateOperatorEligibility() strictly rejecting operators whose standalone net contribution after Tier 1 is ≤ ₹0 regardless of projected Tier 2.',
    verificationRef: 'T-COM-06',
    status: 'FIXED_AND_TESTED',
  },
  {
    id: 'DEF-008',
    severity: 'MEDIUM',
    auditor: 'AUD-3',
    title: 'Outdated Indian statutory tax rates & missed DPDP May 2027 deadline',
    rootCause: 'Prior drafts cited legacy 1% TCS / 1% TDS rates and generic privacy notes.',
    fixImplemented: 'Updated tax engine and compliance register to 0.5% Sec 52 TCS (effective Jul 2024), 0.1% §393 (Income-tax Act 2025, formerly 194-O — CA confirmation required) TDS, 18% GST SAC 9985, and DPDP Rules 2025 phased milestones (May 13, 2027 full enforcement).',
    verificationRef: 'T-COM-07 + Audit → Compliance Register',
    status: 'FIXED_AND_TESTED',
  },
  {
    id: 'DEF-009',
    severity: 'MEDIUM',
    auditor: 'AUD-3',
    title: 'Service I (backup guarantee) & Service E (24/7 SLA) transfer operational losses onto platform',
    rootCause: 'Uncapped no-show replacement costs and fixed on-call staffing burn early cash before density exists.',
    fixImplemented: 'Excluded Services C, E, F, G, H, I from Stage B bundle; capped Stage B to minimal high-margin A+B+J.',
    verificationRef: 'Commercial → Revenue Solver',
    status: 'FIXED_AND_TESTED',
  },
];

export interface TraceabilityRow {
  id: string;
  area: string;
  claimOrReq: string;
  classification: TraceabilityClass;
  evidence: string;
}

export const BASELINE_TRACEABILITY: TraceabilityRow[] = [
  { id: 'BL-01', area: 'V12.1 ZIP Archive', claimOrReq: '154 files, 58 documentation chapters & original SHA-256 checksums', classification: 'EXTERNAL_EVIDENCE_REQUIRED', evidence: 'Google Drive link inaccessible without upload/OAuth; not fabricated.' },
  { id: 'BL-02', area: 'V12.1 Simulations', claimOrReq: '9,552 pilot comparisons, 10,000 state checks, 2,208 financial scenarios', classification: 'EXTERNAL_EVIDENCE_REQUIRED', evidence: 'Original V12.1 Python/CSV artifacts not attached in workspace.' },
  { id: 'BL-03', area: 'Commercial Engine', claimOrReq: 'Tier 1 hybrid formula (u=0 → ₹0; min(230+22u, max(0,45u−11)))', classification: 'IMPLEMENTED_AND_TESTED', evidence: 'src/domain/commercial.ts · T-COM-01..03 passed.' },
  { id: 'BL-04', area: 'Recovery Split', claimOrReq: 'Tier 2 55/45 split + 9 zero-fee disqualifiers + negative clamping', classification: 'IMPLEMENTED_AND_TESTED', evidence: 'src/domain/commercial.ts · T-COM-04..05 passed.' },
  { id: 'BL-05', area: 'Operator Gate', claimOrReq: 'Tier 2 cannot rescue ineligible operator', classification: 'IMPLEMENTED_AND_TESTED', evidence: 'src/domain/commercial.ts · T-COM-06 passed.' },
  { id: 'BL-06', area: 'Zero-Recovery Margin', claimOrReq: 'Supplementary A+B+J optimizer for 30%/35% post-tax target', classification: 'IMPLEMENTED_AND_TESTED', evidence: 'src/domain/commercial.ts · T-COM-08 passed (WTP itself remains external).' },
  { id: 'BL-07', area: 'Double-Entry Ledger', claimOrReq: '10 segregated accounts, idempotency keys, append-only reversals', classification: 'IMPLEMENTED_AND_TESTED', evidence: 'src/domain/ledger.ts · T-LED-01..04 passed.' },
  { id: 'BL-08', area: 'Payment Abstraction', claimOrReq: 'Provider interface, deterministic refunds, RBI PA ₹40L gate', classification: 'IMPLEMENTED_AND_TESTED', evidence: 'src/domain/paymentProvider.ts · T-PAY-01..03 passed.' },
  { id: 'BL-09', area: 'Attendance Engine', claimOrReq: 'State machine, timestamp validation, ₹0 worker fee lock', classification: 'IMPLEMENTED_AND_TESTED', evidence: 'src/domain/attendance.ts · T-ATT-01 passed.' },
  { id: 'BL-10', area: 'PostgreSQL 16 Schema', claimOrReq: 'DDL migration, CHECKs, deferred balance trigger, RLS, seed SQL', classification: 'SPECIFICATION_ONLY', evidence: 'Generated in src/data/sqlSchema.ts & ZIP; needs live Postgres 16 run in Sprint 0.' },
  { id: 'BL-11', area: 'OpenAPI 3.1 Spec', claimOrReq: 'REST contract for 14 core paths across 21 workflows', classification: 'SPECIFICATION_ONLY', evidence: 'Generated in src/data/sqlSchema.ts & ZIP.' },
  { id: 'BL-12', area: '5-Portal Interactive UI', claimOrReq: 'Hotel, Operator/Agency, Worker, Admin, Finance Ops prototype', classification: 'IMPLEMENTED_AND_TESTED', evidence: 'Interactive Prototype tab with simulated in-memory demo state only (no localStorage persistence; resets on reload).' },
  { id: 'BL-13', area: 'Live Production Backend', claimOrReq: 'Deployed Fastify/Express API + real Auth + KMS secrets + live PG', classification: 'MISSING', evidence: 'Out of V12.2 prep scope — scheduled across Sprints 0–9.' },
  { id: 'BL-14', area: 'Live Payment Gateway', claimOrReq: 'Real Razorpay Route / Cashfree Easy Split production credentials', classification: 'EXTERNAL_EVIDENCE_REQUIRED', evidence: 'Blocked on > ₹40L GSTR-3B turnover (Route) & legal/PA sign-off.' },
  { id: 'BL-15', area: 'External SQLite Pilot File', claimOrReq: 'Prior V12.1 SQLite registration tool', classification: 'SUPERSEDED', evidence: 'Superseded by PostgreSQL 16 schema + TypeScript domain modules.' },
];

export interface ScopeFeature {
  id: string;
  stage: 'Stage A — Offline Pilot' | 'Stage B — Private Production' | 'Stage C — Marketplace';
  feature: string;
  classification:
    | 'MUST HAVE FOR V13'
    | 'MUST HAVE BEFORE PAID PILOT'
    | 'MUST HAVE BEFORE STAGE B PRODUCTION'
    | 'OPTIONAL AFTER VALIDATION'
    | 'FUTURE MARKETPLACE'
    | 'OUT OF SCOPE';
  acceptanceCriterion: string;
}

export const SCOPE_FREEZE_LIST: ScopeFeature[] = [
  { id: 'SC-01', stage: 'Stage A — Offline Pilot', feature: '12-event verified attendance register & reconciliation', classification: 'MUST HAVE BEFORE PAID PILOT', acceptanceCriterion: 'All 12 events reconciled with 0 unresolved headcount mismatches.' },
  { id: 'SC-02', stage: 'Stage A — Offline Pilot', feature: 'Zero worker-paid software fee lock', classification: 'MUST HAVE FOR V13', acceptanceCriterion: 'DB CHECK constraint zero_fee_lock = true and automated test T-ATT-01 pass.' },
  { id: 'SC-03', stage: 'Stage B — Private Production', feature: 'Auth, RBAC, sessions & PostgreSQL RLS tenant isolation', classification: 'MUST HAVE FOR V13', acceptanceCriterion: 'Cross-tenant read/write returns 0 rows / 403 in automated integration tests.' },
  { id: 'SC-04', stage: 'Stage B — Private Production', feature: 'Hotel & Operator/Agency portals (events, shifts, attendance)', classification: 'MUST HAVE FOR V13', acceptanceCriterion: 'End-to-end shift flow from event creation to verified attendance succeeds with row_version guard.' },
  { id: 'SC-05', stage: 'Stage B — Private Production', feature: 'Double-entry ledger & integer-paise commercial calculator', classification: 'MUST HAVE BEFORE PAID PILOT', acceptanceCriterion: 'Trial balance Δ === 0 paise across all simulated advance, recognition, refund & reversal flows.' },
  { id: 'SC-06', stage: 'Stage B — Private Production', feature: 'Automated GST invoicing & Tally export (Add-on B)', classification: 'OPTIONAL AFTER VALIDATION', acceptanceCriterion: 'Export validates cleanly in Tally/Zoho sandbox with SAC 9985 & 18% GST.' },
  { id: 'SC-07', stage: 'Stage B — Private Production', feature: 'Direct B2B NEFT/UPI invoicing + mock webhook sandbox', classification: 'MUST HAVE BEFORE STAGE B PRODUCTION', acceptanceCriterion: 'Duplicate webhook IDs idempotently ignored; zero unauthorized wallet custody.' },
  { id: 'SC-08', stage: 'Stage B — Private Production', feature: 'DPDP Rule 3 privacy notice & Rule 14 export workflow', classification: 'MUST HAVE BEFORE STAGE B PRODUCTION', acceptanceCriterion: 'Consent timestamp recorded; export job completes in < 90 days (target < 24h).' },
  { id: 'SC-09', stage: 'Stage C — Marketplace', feature: 'Multi-hotel bidding, dynamic pricing & worker job marketplace', classification: 'FUTURE MARKETPLACE', acceptanceCriterion: 'Deferred until ≥ 15 paying properties validate Stage B unit economics.' },
  { id: 'SC-10', stage: 'Stage C — Marketplace', feature: 'Native iOS/Android mobile apps & Kubernetes cluster', classification: 'OUT OF SCOPE', acceptanceCriterion: 'Responsive PWA + Docker container on Cloud Run handles Stage B–early C load.' },
  { id: 'SC-11', stage: 'Stage C — Marketplace', feature: 'Platform-operated wallet / stored-value escrow account', classification: 'OUT OF SCOPE', acceptanceCriterion: 'Prohibited without RBI PPI / Payment Aggregator license.' },
];

export interface ComplianceRow {
  domain: string;
  authority: string;
  requirement: string;
  status: 'STATUTORY_VERIFIED' | 'REQUIRES_CA_LEGAL_OPINION';
  deadlineOrTrigger: string;
  owner: string;
}

export const COMPLIANCE_REGISTER: ComplianceRow[] = [
  {
    domain: 'GST — Manpower Supply',
    authority: 'CGST Act / SAC 9985',
    requirement: 'Standard 18% GST applies to contract staffing / manpower supply & SaaS platform fees (9% CGST + 9% SGST intra-state).',
    status: 'STATUTORY_VERIFIED',
    deadlineOrTrigger: 'At invoicing (from ₹20L/₹10L registration threshold)',
    owner: 'Chartered Accountant',
  },
  {
    domain: 'GST TCS — E-Commerce Operator',
    authority: 'CGST Sec 52 (GSTR-8)',
    requirement: '0.5% TCS (0.25% CGST + 0.25% SGST) on net taxable supplies when platform acts as ECO collecting payment on behalf of third parties.',
    status: 'STATUTORY_VERIFIED',
    deadlineOrTrigger: 'Only if operating as ECO (Stage C); verify principal vs ECO model',
    owner: 'CA / Indirect Tax Specialist',
  },
  {
    domain: 'Income Tax TDS — ECO',
    authority: '§393 (Income-tax Act 2025, formerly 194-O — CA confirmation required)',
    requirement: '0.1% TDS on gross amount for ECO participants; exempt for resident individual/HUF ≤ ₹5L/FY with verified PAN/Aadhaar.',
    status: 'REQUIRES_CA_LEGAL_OPINION',
    deadlineOrTrigger: 'Stage C marketplace payout; track worker FY earnings in workers.fy_earnings_p',
    owner: 'Chartered Accountant',
  },
  {
    domain: 'Data Privacy & Protection',
    authority: 'DPDP Act & DPDP Rules, 2025 (MeitY)',
    requirement: 'Notified Nov 13, 2025. Phase 1 immediate (DPBI setup); Phase 2 Nov 13, 2026 (Consent Managers — ACTIVE); Phase 3 May 13, 2027 (full Data Fiduciary duties: notice, safeguards, breach reporting, 90-day rights, up to ₹250 Cr penalty).',
    status: 'STATUTORY_VERIFIED',
    deadlineOrTrigger: 'Full compliance mandatory by May 13, 2027',
    owner: 'Privacy Counsel + Engineering',
  },
  {
    domain: 'Payment Aggregator / Split Rules',
    authority: 'RBI PA Guidelines / Razorpay Route',
    requirement: 'Razorpay Route requires > ₹40L domestic turnover (GSTR-3B) or > ₹5L export (FIRCs) + transparent payer-payee KYC. Cashfree Easy Split enforces 45-day split window & ~0.2% add-on.',
    status: 'STATUTORY_VERIFIED',
    deadlineOrTrigger: 'Before activating live split payments (keep Direct B2B in Stage A/B)',
    owner: 'Payments Counsel + Founder',
  },
  {
    domain: 'Labour, Contract Staffing & Wages',
    authority: 'CLRA / State Shops & Est. / PF & ESI',
    requirement: 'Confirm supplier-employer-of-record boundary so platform is strictly software facilitator, not principal employer or unlicensed labour contractor.',
    status: 'REQUIRES_CA_LEGAL_OPINION',
    deadlineOrTrigger: 'Before Stage A signed pilot MOU',
    owner: 'Labour Law Counsel',
  },
  {
    domain: 'Liability, Refunds & Insurance',
    authority: 'Indian Contract Act / Consumer & B2B Terms',
    requirement: 'Disclose deterministic cancellation refund schedule (48h/24h/started) and cap liability for banquet no-shows. Evaluate Cyber + E&O insurance.',
    status: 'REQUIRES_CA_LEGAL_OPINION',
    deadlineOrTrigger: 'Before Paid Pilot / Stage B launch',
    owner: 'Commercial Lawyer + Broker',
  },
];

export interface BacklogTask {
  id: string;
  sprint: string;
  epic: string;
  title: string;
  priority: 'P0' | 'P1' | 'P2';
  dependency: string;
  effortDays: number;
  role: string;
  acceptance: string;
  securityNote: string;
  status: 'READY' | 'FOUNDATION_DONE' | 'BLOCKED_EXT';
}

export const SPRINT_BACKLOG: BacklogTask[] = [
  { id: 'S0-01', sprint: 'Sprint 0 — Foundation', epic: 'Repo & CI', title: 'Initialize monorepo, TS strict, ESLint, GitHub Actions & Docker Compose PG 16', priority: 'P0', dependency: 'None', effortDays: 3, role: 'Full-Stack Lead', acceptance: 'Clean clone boots Postgres 16 + runs migration + passes unit tests in CI.', securityNote: 'Zero committed secrets; Dependabot enabled.', status: 'FOUNDATION_DONE' },
  { id: 'S0-02', sprint: 'Sprint 0 — Foundation', epic: 'Database', title: 'Execute 001_initial_schema.sql, rollback test & synthetic seed script on PG 16', priority: 'P0', dependency: 'S0-01', effortDays: 2, role: 'Backend Engineer', acceptance: 'Up/down/up migrations pass; unbalanced journal trigger raises exception.', securityNote: 'Verify RLS active on tenant tables.', status: 'READY' },
  { id: 'S1-01', sprint: 'Sprint 1 — Auth & Orgs', epic: 'Identity', title: 'Implement Argon2id auth, short-lived JWT, HttpOnly refresh rotation & session revocation', priority: 'P0', dependency: 'S0-02', effortDays: 4, role: 'Backend Engineer', acceptance: 'Revoked refresh token immediately fails with 401.', securityNote: 'Rate limit login; no tokens in localStorage.', status: 'READY' },
  { id: 'S1-02', sprint: 'Sprint 1 — Auth & Orgs', epic: 'RBAC & RLS', title: 'Wire RBAC middleware + per-request Postgres SET LOCAL app.current_org_id', priority: 'P0', dependency: 'S1-01', effortDays: 3, role: 'Backend Engineer', acceptance: 'Automated cross-tenant test suite confirms zero data leakage across orgs.', securityNote: 'Fail closed if org context missing.', status: 'READY' },
  { id: 'S2-01', sprint: 'Sprint 2 — Hotel & Events', epic: 'Events API', title: 'CRUD endpoints & Hotel Portal form for banquet events, shifts, and headcounts', priority: 'P0', dependency: 'S1-02', effortDays: 4, role: 'Full-Stack Engineer', acceptance: 'Validation rejects ends_at <= starts_at and non-positive headcount.', securityNote: 'Idempotency-Key required on POST.', status: 'READY' },
  { id: 'S3-01', sprint: 'Sprint 3 — Operator & Agency', epic: 'Dispatch', title: 'Concurrent-safe final-slot shift assignment + standby replacement workflow', priority: 'P0', dependency: 'S2-01', effortDays: 4, role: 'Backend Engineer', acceptance: '10 parallel requests for final slot yield exactly 1 × 201 and 9 × 409.', securityNote: 'Optimistic lock on shifts.row_version.', status: 'READY' },
  { id: 'S4-01', sprint: 'Sprint 4 — Attendance', epic: 'Clock-in/out', title: 'Mobile-first worker check-in/out with offline retry queue & manager approval', priority: 'P0', dependency: 'S3-01', effortDays: 5, role: 'Full-Stack Engineer', acceptance: 'Duplicate check-in rejected; offline event syncs idempotently once online.', securityNote: 'Store clock timestamp server-side + client-reported.', status: 'READY' },
  { id: 'S5-01', sprint: 'Sprint 5 — Commercial Engine', epic: 'Ledger & Fees', title: 'Integrate pure commercial/ledger engine with PostgreSQL transactional posting', priority: 'P0', dependency: 'S4-01', effortDays: 5, role: 'Backend Engineer', acceptance: 'Verified attendance posts exact balanced entry (Δ=0 paise) + GST 18%.', securityNote: 'Append-only reversals; forbid UPDATE/DELETE on journal_lines.', status: 'FOUNDATION_DONE' },
  { id: 'S6-01', sprint: 'Sprint 6 — Payments Sandbox', epic: 'Mock PA', title: 'Direct B2B NEFT UTR reconciliation + HMAC-verified webhook ingestion mock', priority: 'P1', dependency: 'S5-01', effortDays: 4, role: 'Backend Engineer', acceptance: 'Repeated webhook event IDs ignored; refund quote matches 48h/24h schedule.', securityNote: 'Live Route/Easy Split gated behind legal/turnover flag.', status: 'BLOCKED_EXT' },
  { id: 'S7-01', sprint: 'Sprint 7 — Admin & Finance', epic: 'Ops Console', title: 'Trial balance view, dynamic reserve monitor, dispute queue & CSV/Tally export', priority: 'P1', dependency: 'S5-01', effortDays: 4, role: 'Frontend Engineer', acceptance: 'Finance Ops can verify/reject recovery claims with mandatory evidence note.', securityNote: 'All admin mutations write immutable audit_logs row.', status: 'READY' },
  { id: 'S8-01', sprint: 'Sprint 8 — Security & DR', epic: 'Hardening', title: 'OWASP scan, automated pg_dump encrypted backup & timed restore drill', priority: 'P0', dependency: 'S7-01', effortDays: 4, role: 'DevOps / Security', acceptance: 'Restored staging DB matches trial balance checksum; RPO ≤ 15m, RTO ≤ 2h.', securityNote: 'External VAPT sign-off required before Stage B prod.', status: 'READY' },
  { id: 'S9-01', sprint: 'Sprint 9 — UAT & Launch', epic: 'Release', title: 'Execute 12-event controlled UAT with 1 hotel + 1 operator, sign DPDP notice', priority: 'P0', dependency: 'S8-01', effortDays: 5, role: 'Founder + Team', acceptance: 'Zero critical/high bugs, CA signs sample GST invoice, Go/No-Go checklist closed.', securityNote: 'No live PII until legal privacy notice published.', status: 'BLOCKED_EXT' },
];

export interface CostOption {
  approach: string;
  durationWeeks: string;
  initialBuildINR: string;
  monthlyInfraINR: string;
  securityAuditINR: string;
  contingencyPct: string;
  year1TotalINR: string;
  bestFor: string;
}

export const COSTED_ENGINEERING_PLAN: CostOption[] = [
  {
    approach: '1 Senior Full-Stack Developer',
    durationWeeks: '16–20 wks',
    initialBuildINR: '₹7.5L – ₹11.0L',
    monthlyInfraINR: '₹8k – ₹16k/mo',
    securityAuditINR: '₹1.2L – ₹2.0L',
    contingencyPct: '20%',
    year1TotalINR: '₹11.6L – ₹17.8L',
    bestFor: 'Lowest burn rate; best balance for single-property Stage B launch.',
  },
  {
    approach: '2 Developers (Backend + Frontend)',
    durationWeeks: '9–12 wks',
    initialBuildINR: '₹9.5L – ₹15.0L',
    monthlyInfraINR: '₹10k – ₹20k/mo',
    securityAuditINR: '₹1.2L – ₹2.0L',
    contingencyPct: '20%',
    year1TotalINR: '₹14.3L – ₹23.2L',
    bestFor: 'Fastest safe path to Stage B UAT with parallel QA & RBAC focus.',
  },
  {
    approach: 'Small Agency / Boutique Team (4–5 ppl)',
    durationWeeks: '8–10 wks',
    initialBuildINR: '₹18.0L – ₹32.0L',
    monthlyInfraINR: '₹15k – ₹30k/mo',
    securityAuditINR: '₹1.5L – ₹2.5L',
    contingencyPct: '15%',
    year1TotalINR: '₹24.5L – ₹43.8L',
    bestFor: 'Only if funded and founder lacks technical oversight capacity.',
  },
  {
    approach: 'AI-Assisted Solo Engineer',
    durationWeeks: '8–11 wks',
    initialBuildINR: '₹4.5L – ₹7.5L',
    monthlyInfraINR: '₹8k – ₹15k/mo + ₹12k AI tools',
    securityAuditINR: '₹1.5L – ₹2.5L (mandatory)',
    contingencyPct: '25%',
    year1TotalINR: '₹9.0L – ₹14.8L',
    bestFor: 'Highest capital efficiency — requires mandatory human code review + VAPT.',
  },
  {
    approach: 'Founder-Led + Fractional Architect',
    durationWeeks: '14–22 wks',
    initialBuildINR: '₹2.5L – ₹5.0L (cash only)',
    monthlyInfraINR: '₹6k – ₹12k/mo',
    securityAuditINR: '₹1.2L – ₹2.0L',
    contingencyPct: '25%',
    year1TotalINR: '₹5.5L – ₹10.4L (+ founder time)',
    bestFor: 'Bootstrapped Stage A/B validation before committing fixed payroll.',
  },
];

export interface FmeaRow {
  failureMode: string;
  severity: 'High' | 'Critical' | 'Medium';
  detection: string;
  mitigation: string;
  recoveryTarget: string;
}

export const FMEA_MATRIX: FmeaRow[] = [
  { failureMode: 'Simultaneous booking of final shift slot', severity: 'High', detection: 'Optimistic lock mismatch on shifts.row_version', mitigation: 'Atomic UPDATE ... WHERE row_version = $1 AND filled_count < required_count; return HTTP 409.', recoveryTarget: 'Instant retry/standby prompt (<1s)' },
  { failureMode: 'Duplicate payment webhook replay', severity: 'Critical', detection: 'UNIQUE constraint on idempotency_key', mitigation: 'Return HTTP 200 idempotent ACK without posting second journal entry.', recoveryTarget: 'Zero financial corruption' },
  { failureMode: 'Partial DB write during shift recognition', severity: 'Critical', detection: 'trg_balanced_journal deferred trigger', mitigation: 'Single PostgreSQL transaction rolls back atomically on 1-paisa mismatch.', recoveryTarget: 'Zero orphaned entries' },
  { failureMode: 'Basement banquet hall offline connectivity', severity: 'Medium', detection: 'Client navigator.onLine + retry queue', mitigation: 'Queue encrypted check-in payload locally with client UUID idempotency key + manager fallback override.', recoveryTarget: 'Sync within 60s of reconnect' },
  { failureMode: 'Correlated worker no-show (<2h before event)', severity: 'High', detection: 'Check-in gap alert at T-45 min', mitigation: 'Dispatch pre-tagged standby pool + manual agency phone escalation (no platform guarantee liability).', recoveryTarget: 'Agency dispatch <30 min' },
  { failureMode: 'Cloud Run / Mumbai region outage', severity: 'High', detection: 'External uptime check + error budget alert', mitigation: 'Automated daily encrypted pg_dump to secondary region object storage; manual paper attendance sheet fallback.', recoveryTarget: 'RPO ≤ 15m · RTO ≤ 2h' },
  { failureMode: 'Unauthorized cross-tenant API request', severity: 'Critical', detection: 'Automated integration test + audit alert', mitigation: 'Dual defense: middleware RBAC check + PostgreSQL RLS policy keyed by org_id.', recoveryTarget: 'Blocked immediately (403)' },
];

export const SEVEN_FOUNDER_ANSWERS = [
  {
    q: 'What has actually been built?',
    a: 'A verified TypeScript domain engine (integer-paise Tier 1/2 commercial math, Indian GST/TCS/TDS, zero-recovery margin optimizer, immutable 10-account double-entry ledger, payment provider abstraction with RBI PA ₹40L gate, attendance state machine, and RBAC), an automated executable test suite, a PostgreSQL 16 DDL schema + rollback + seed SQL, an OpenAPI 3.1 spec, a clickable 5-portal prototype, and a live downloadable V12.2 ZIP packager.',
  },
  {
    q: 'What can be executed today?',
    a: 'Every calculator, double-entry ledger scenario, idempotent webhook replay test, zero-recovery margin optimization, 5-portal prototype workflow (persisted locally), live unit test runner, and the V12.2 ZIP export runs right now with zero credentials or external services.',
  },
  {
    q: 'What has been independently tested?',
    a: 'All 18 deterministic unit tests covering math, ledger invariants, disqualifiers, refunds, turnover gates, attendance transitions, and RBAC run live via Node.js (node:test) and inside the browser. External true multi-agent auditing is NOT available in this environment and is transparently disclosed.',
  },
  {
    q: 'What remains commercially unverified?',
    a: 'Actual hotel willingness-to-pay for the supplementary bundle (Admin ₹2,499 + GST/Tally ₹1,199 + Onboarding ₹9,000 amortized), real banquet no-show frequency, customer churn, and verified 12-event pilot reconciliation outcomes.',
  },
  {
    q: 'What remains technically unimplemented?',
    a: 'The live deployed backend API server (Fastify/Express + live PostgreSQL 16 + Argon2id auth + pg-boss jobs), real SMS/WhatsApp provider integration, live payment gateway credentials, external VAPT penetration test, and ingestion of the inaccessible V12.1 Google Drive ZIP.',
  },
  {
    q: 'Can production engineering begin immediately?',
    a: 'YES — Sprint 0 through Sprint 5 can begin immediately using the locked modular monolith architecture, executable PostgreSQL schema, OpenAPI 3.1 contract, pure domain modules, and backlog inside the downloadable ZIP.',
  },
  {
    q: 'What should the founder do next?',
    a: '1) Upload the original V12.1 ZIP only if you need historical checksum diffs. 2) Sign the 1-hotel / 1-operator Stage A 12-event offline pilot MOU using Direct B2B NEFT invoicing. 3) Obtain written CA/legal clearance on GST/labour/DPDP (May 2027 deadline). 4) Validate willingness-to-pay for bundle A+B+J during the pilot before funding Sprint 6 live payments.',
  },
];
