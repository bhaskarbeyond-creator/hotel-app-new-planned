/**
 * AtithiOps V14.1 — Evidence-Gated Pre-Production Audit Data
 * Removes all self-awarded 10/10 badges and false GO claims.
 * Records the REAL independent V14.0 audit failure (2.67/10 NO-GO) alongside
 * exact honest status per item and pending external runtime gates.
 */

export type VerificationStatus =
  | 'Verified'
  | 'Implemented, not runtime-verified'
  | 'Pending external gate';

export interface IterationScore {
  version: string;
  label: string;
  auditor1Systems: number | null;
  auditor2Finance: number | null;
  auditor3OpsMarket: number | null;
  composite: number | null;
  verdict: string;
  summary: string;
}

export const ITERATION_SCORECARD: IterationScore[] = [
  {
    version: 'V12.2',
    label: 'Original UI Export',
    auditor1Systems: 4.5,
    auditor2Finance: 4.0,
    auditor3OpsMarket: 5.0,
    composite: 4.5,
    verdict: 'NO-GO (Historical)',
    summary:
      'Cross-tenant RBAC bypass, unbalanced dead ledger seed code, broken float optimizer, hardcoded +14 report counter, hardcoded compliance flags.',
  },
  {
    version: 'V12.2.1',
    label: 'Imported GitHub Kit',
    auditor1Systems: 7.4,
    auditor2Finance: 6.8,
    auditor3OpsMarket: 6.5,
    composite: 6.9,
    verdict: 'HOLD (Historical)',
    summary:
      'Strong Python math parity, BUT check.py fails on 41 encoding/BOM diffs + missing .env.example, 001.sql allows unstaffed EARN, CAC=₹240 collapses under real sales cost.',
  },
  {
    version: 'V14.0',
    label: 'Independent Audit Baseline',
    auditor1Systems: 3.0,
    auditor2Finance: 3.0,
    auditor3OpsMarket: 2.0,
    composite: 2.67,
    verdict: 'NO-GO (Independent Audit)',
    summary:
      'FAILED independent audit: npm ERESOLVE conflict (esbuild 0.25 vs vite 8), PG16.14 SQLSTATE 42703 in journal trigger, caller-supplied fingerprint override, missing OpenAPI responses, pending v2 dropped v1 billable count (1→0), monthly-vs-annual pricing mismatch, hidden ₹8.25L deferred revenue liability, and misleading 10/10 badges.',
  },
  {
    version: 'V14.1',
    label: 'Pre-Prod Handover (Unscored)',
    auditor1Systems: null,
    auditor2Finance: null,
    auditor3OpsMarket: null,
    composite: null,
    verdict: 'PRE-PROD HOLD (Gates Pending)',
    summary:
      'All 10 independent-audit P0 code/schema/math/copy items remediated in repo. Intentionally NOT self-scored — requires live PG16.14 execution, backend API/auth runtime, live payment webhook endpoint, backup/restore drill, Phase 0 shadow pilot, CA/legal sign-off, and external VAPT before any GO decision.',
  },
];

export interface PreProdExternalGate {
  id: string;
  gate: string;
  area: 'Systems' | 'Security' | 'Payments' | 'Finance' | 'Legal' | 'GTM';
  status: VerificationStatus;
  blockerReason: string;
  requiredEvidenceToPass: string;
}

export const EXTERNAL_PREPROD_GATES: PreProdExternalGate[] = [
  {
    id: 'GATE-01',
    gate: 'Live Backend Server & PostgreSQL 16.14 Runtime',
    area: 'Systems',
    status: 'Pending external gate',
    blockerReason: 'This workspace is a frontend-only Vite sandbox with no connected PG16 instance.',
    requiredEvidenceToPass: 'Run v14_up.sql + seed.sql + balanced ₹1/₹1 journal + over-capacity seat + missing app.tenant_id tests against live PG16.14.',
  },
  {
    id: 'GATE-02',
    gate: 'Live Auth / Session Runtime & CSRF Check',
    area: 'Security',
    status: 'Pending external gate',
    blockerReason: 'Only pure RBAC logic and OpenAPI 3.1 contract exist; no live session store or Express route executes auth.',
    requiredEvidenceToPass: 'Verify opaque session issuance, expiry, immediate revocation, Origin/CSRF check, and tenant-header spoofing rejection end-to-end.',
  },
  {
    id: 'GATE-03',
    gate: 'Live Razorpay API & Webhook Endpoint',
    area: 'Payments',
    status: 'Pending external gate',
    blockerReason: 'MOCK_SANDBOX is simulated only. verifyRazorpayWebhookSignature() is implemented as a standalone helper.',
    requiredEvidenceToPass: 'Wire backend raw-body webhook route with RAZORPAY_WEBHOOK_SECRET, replay test against Razorpay test mode, and verify GSTR-3B >₹40L rule before Route activation.',
  },
  {
    id: 'GATE-04',
    gate: 'Automated Backup & Point-in-Time Restore Drill',
    area: 'Systems',
    status: 'Pending external gate',
    blockerReason: 'No production DB or object storage provisioned in this sandbox.',
    requiredEvidenceToPass: 'Restore encrypted PG16 dump to a clean instance, verify trial balance Δ = 0, and record observed RTO/RPO.',
  },
  {
    id: 'GATE-05',
    gate: 'Phase 0 Shadow Pilot (5 Live Banquets)',
    area: 'GTM',
    status: 'Pending external gate',
    blockerReason: 'Zero paying hotels or shadowed events observed yet; WTP and agency DSO claim remain hypotheses.',
    requiredEvidenceToPass: 'Shadow 5 live events with Owner/CFO sponsor, measure actual WhatsApp/Excel hours, ghost headcount delta, and paper-backup sync rate.',
  },
  {
    id: 'GATE-06',
    gate: 'Written CA / GST / Advocate Sign-Off',
    area: 'Legal',
    status: 'Pending external gate',
    blockerReason: 'Statutory tax formulas are modeled only; no written professional opinion exists.',
    requiredEvidenceToPass: 'Signed memo on GST SAC code, deferred revenue recognition, DPDP privacy notice, cancellation terms, and agency SLA language.',
  },
  {
    id: 'GATE-07',
    gate: 'External Independent Security Assessment (VAPT)',
    area: 'Security',
    status: 'Pending external gate',
    blockerReason: 'No live backend staging URL exists to test yet.',
    requiredEvidenceToPass: 'Third-party penetration test report covering staging API, RLS isolation, session handling, and CSV exports with zero open High/Critical findings.',
  },
];

export interface RemediationItemStatus {
  id: string;
  p0Item: string;
  fileRef: string;
  status: VerificationStatus;
  notes: string;
}

export const V14_1_REMEDIATION_STATUS: RemediationItemStatus[] = [
  { id: 'P0-01', p0Item: 'Fix package.json dependency conflict (esbuild 0.25 vs vite 8)', fileRef: 'package.json', status: 'Verified', notes: 'Bumped esbuild to ^0.28.0; clean npm install/dry-run resolves with zero ERESOLVE conflicts.' },
  { id: 'P0-02', p0Item: 'Fix PG16 SQLSTATE 42703 + harden RLS, seat capacity & report INSERT guards', fileRef: 'src/data/sqlSchema.ts', status: 'Implemented, not runtime-verified', notes: 'Uses IF TG_TABLE_NAME branch, require_tenant_id() (42501), FOR UPDATE seat capacity trigger, and strict INSERT/UPDATE/DELETE report checks. Awaiting live PG16.14 test.' },
  { id: 'P0-03', p0Item: 'Reject caller-supplied payloadFingerprint mismatch in ledger', fileRef: 'src/domain/ledger.ts', status: 'Verified', notes: 'Always recomputes canonical SHA-256 server-side and returns CONFLICT_PAYLOAD_MISMATCH on tamper or malformed hex.' },
  { id: 'P0-04', p0Item: 'Separate MOCK_SANDBOX + add fail-closed HMAC-SHA256 webhook verifier', fileRef: 'src/domain/paymentProvider.ts', status: 'Verified', notes: 'MOCK_SANDBOX explicitly marked simulated; verifyRazorpayWebhookSignature() uses constant-time compare and fails closed without secret. Live Razorpay endpoint remains Pending external gate.' },
  { id: 'P0-05', p0Item: 'Add typed responses & securitySchemes to all 22 OpenAPI 3.1 operations', fileRef: 'src/data/sqlSchema.ts', status: 'Verified', notes: 'All 22 path operations declare 200/201 + 400/401/403/404/409/422/500 responses plus bearerSession and cookieSession schemes.' },
  { id: 'P0-06', p0Item: 'Fix pending v2 correction dropping v1 billable count (1 → 0)', fileRef: 'src/domain/v13Engine.ts · PrototypeView.tsx', status: 'Verified', notes: 'Pure helpers keep v1 ACCEPTED active (count=1) while v2 is SUBMITTED, allow signing other bookings (count=2), and atomically supersede v1 only when v2 is signed (count stays 2).' },
  { id: 'P0-07', p0Item: 'Relabel browser ZIP honestly as Documentation/Handover Pack + runnable SQL/OpenAPI', fileRef: 'src/utils/zipPackager.ts', status: 'Verified', notes: 'Includes schema SQL, rollback, seed SQL, OpenAPI 3.1 YAML, .env.example, RUNBOOK.md, manifest JSON, financial/gates CSVs, and SHA-256 manifest. Executable app source resides in Git repo.' },
  { id: 'P0-08', p0Item: 'Reconcile 4 annual-vs-monthly pricing tracks + expose ₹8.25L deferred revenue', fileRef: 'src/domain/v13Engine.ts · CommercialView.tsx', status: 'Verified', notes: 'Monthly vs Annual P&L strictly separated; 165 remaining service months = ₹8,24,862.50 deferred liability; 1-mo delay (−₹1,05,900), 2-mo delay (−₹2,13,700), ₹1L draw (−₹19,903.04) exposed.' },
  { id: 'P0-09', p0Item: 'Remove all self-awarded 10/10 badges & fake GO claims', fileRef: 'ExecutiveView.tsx · AuditView.tsx · v13AuditData.ts', status: 'Verified', notes: 'Replaced with Evidence-Gated Pre-Production Scorecard showing V14.0 independent audit 2.67/10 NO-GO baseline and 7 pending external gates.' },
  { id: 'P0-10', p0Item: 'Add regression tests for every P0 defect above', fileRef: 'src/domain/testSuite.ts · domain.test.ts', status: 'Verified', notes: 'Executed directly in Node.js (npx tsx --test) and live in browser Audit Console.' },
];

export interface BrutalAuditorFinding {
  id: string;
  auditor: 'Systems & Security Architect' | 'Financial & Unit-Economics Mathematician' | 'Operations & GTM Strategist';
  scoreBefore: string;
  scoreAfter: string;
  brutalDrawbacksInImportedRepo: Array<{ title: string; evidence: string; severity: 'FATAL' | 'HIGH' | 'MEDIUM' }>;
  v13ArchitecturalFixes: string[];
  verificationProof: string;
}

export const THREE_AUDITOR_V13_REVIEWS: BrutalAuditorFinding[] = [
  {
    id: 'AUD-1',
    auditor: 'Systems & Security Architect',
    scoreBefore: 'V14.0 Independent Audit: 3.0 / 10 (NO-GO)',
    scoreAfter: 'V14.1: Unscored (Live PG16 & Auth Gates Pending)',
    brutalDrawbacksInImportedRepo: [
      {
        title: 'npm install ERESOLVE conflict (esbuild 0.25 vs vite 8)',
        evidence: 'package.json pinned esbuild ^0.25.0 while vite@8.4.6 declared peerOptional esbuild ^0.27.0 || ^0.28.0.',
        severity: 'FATAL',
      },
      {
        title: 'PG16.14 rejected balanced ₹1/₹1 journal transaction (SQLSTATE 42703)',
        evidence: 'verify_entry_complete_and_balanced() used CASE WHEN TG_TABLE_NAME=... THEN NEW.id ELSE NEW.entry_id END, forcing PG16 to resolve missing field entry_id on journal_entries.',
        severity: 'FATAL',
      },
      {
        title: 'Caller-supplied payloadFingerprint bypassed server SHA-256 recomputation',
        evidence: 'ledger.ts used candidate.payloadFingerprint ?? computePayloadFingerprint(...), trusting untrusted caller hashes.',
        severity: 'FATAL',
      },
      {
        title: 'OpenAPI spec had 0 response definitions across 22 operations',
        evidence: 'sqlSchema.ts listed summaries only with no 200/201/4xx/5xx schemas.',
        severity: 'FATAL',
      },
      {
        title: 'Pending v2 report dropped active v1 billable count (1 → 0)',
        evidence: 'v13CountBillableReports() threw Duplicate Active Report when SUBMITTED v2 shared bookingId with ACCEPTED v1; PrototypeView swallowed the error as 0.',
        severity: 'FATAL',
      },
    ],
    v13ArchitecturalFixes: [
      'Aligned esbuild to ^0.28.0 so clean npm install resolves with zero overrides.',
      'Rewrote trigger to IF TG_TABLE_NAME = \'journal_entries\' THEN v_entry := NEW.id; ELSE v_entry := NEW.entry_id; END IF;.',
      'Added fail-closed require_tenant_id() (SQLSTATE 42501), FOR UPDATE seat capacity trigger, and hardened banquet_reports INSERT/UPDATE/DELETE guards.',
      'Ledger unconditionally recomputes canonical SHA-256 and rejects caller-supplied mismatches or malformed hex.',
      'Added fail-closed constant-time HMAC-SHA256 webhook verifier (verifyRazorpayWebhookSignature) separated cleanly from simulated MOCK_SANDBOX.',
      'Added typed responses + Bearer/Cookie securitySchemes to all 22 OpenAPI 3.1 operations.',
    ],
    verificationProof: 'Unit tests pass for ledger, HMAC, OpenAPI 22-op check, and pending-v2 supersede flow. Live PG16.14 & backend auth remain Pending external gate.',
  },
  {
    id: 'AUD-2',
    auditor: 'Financial & Unit-Economics Mathematician',
    scoreBefore: 'V14.0 Independent Audit: 3.0 / 10 (NO-GO)',
    scoreAfter: 'V14.1: Reconciled Math (Market WTP Unverified)',
    brutalDrawbacksInImportedRepo: [
      {
        title: 'Annual-vs-Monthly Pricing Mismatch (₹6,999/mo P&L paired with ₹59,990/yr Cash)',
        evidence: 'V14.0 touted 30.59% margin (+₹80,889.87/mo at 35 hotels) using monthly ₹6,999/mo while pitching annual ₹59,990/yr (₹4,999.17/mo eff.), whose true 35-hotel margin is 16.47% with setup or 12.04% recurring-only!',
        severity: 'FATAL',
      },
      {
        title: 'Hidden ₹8,24,862.50 Deferred Revenue Liability Inside ₹5,60,227 Bank Cash',
        evidence: 'Across 30 annual-prepay hotels ramped over 12 months, 165 undelivered service months remain at M12 — meaning ₹8,24,862.50 is unearned liability, NOT unrestricted cash profit!',
        severity: 'FATAL',
      },
      {
        title: 'Zero collection-delay stress & optimistic ₹0 trough claim',
        evidence: 'Even 1-month collection delay creates a −₹1,05,900 trough; 2-month delay hits −₹2,13,700; ₹1L/mo draw hits −₹19,903.04 trough.',
        severity: 'HIGH',
      },
    ],
    v13ArchitecturalFixes: [
      'Separated all 4 exact pricing tracks explicitly in code and UI: Monthly ₹6,999+setup (BEP 16 / 30% @ 35), Annual ₹59,990+setup (BEP 24 / 30% @ 61 / 35% @ 82), Annual ₹59,990 recurring-only (BEP 27 / 30% @ 70 / 35% @ 97), and Minimum Annual Price @ 35 hotels (₹86,070/yr for 30%, ₹97,920/yr for 35% recurring-only).',
      'Decomposed Month-12 balance into Bank Cash, Earned Subscription Revenue, Deferred Revenue Liability (165 mo = ₹8,24,862.50), GST Collected (18% pass-through), 2.5% Refund Reserve, and Unrestricted Operating Cash.',
      'Added interactive 1-month delay, 2-month delay, and ₹1L/mo founder-draw stress table.',
    ],
    verificationProof: 'Exact integer-paise unit tests verify all 4 tracks, minimum annual prices, ₹8,24,862.50 deferred liability, and delay troughs down to the paisa.',
  },
  {
    id: 'AUD-3',
    auditor: 'Operations & GTM Strategist',
    scoreBefore: 'V14.0 Independent Audit: 2.0 / 10 (NO-GO)',
    scoreAfter: 'V14.1: Honest Handover (7 External Gates Pending)',
    brutalDrawbacksInImportedRepo: [
      {
        title: 'False "10/10 UNANIMOUS GO" badges despite zero runtime evidence',
        evidence: 'AuditView & ExecutiveView claimed 10.0/10 while zero hotels were shadowed, zero backend APIs ran, zero live PG16 migrations executed, and zero CA/VAPT sign-offs existed.',
        severity: 'FATAL',
      },
      {
        title: 'Release ZIP labeled as production bundle while omitting source code',
        evidence: 'zipPackager.ts generated docs/schema/CSVs only inside browser JS without warning that executable app source lives in Git.',
        severity: 'HIGH',
      },
    ],
    v13ArchitecturalFixes: [
      'Removed all self-awarded 10/10 badges and GO claims across ExecutiveView, AuditView, and Handover ZIP.',
      'Added Evidence-Gated Pre-Production Scorecard showing 7 explicit PENDING external gates.',
      'Relabeled browser download as AtithiOps-V14.1-Handover-Documentation-Pack.zip with clear scope note, RUNBOOK.md, HANDOVER-MANIFEST.json, SQL, OpenAPI 3.1, and financial/SWOT CSVs.',
    ],
    verificationProof: 'All UI claims and downloadable docs now match actual verified evidence with zero fabricated sign-offs.',
  },
];

export interface Round2AuditFix {
  id: string;
  auditor: 'AUD-1 Systems' | 'AUD-2 Finance' | 'AUD-3 Ops/GTM';
  v13Defect: string;
  v14Fix: string;
  fileRef: string;
}

export const V14_BRUTAL_AUDIT_ROUND_2: Round2AuditFix[] = [
  { id: 'P0-01', auditor: 'AUD-1 Systems', v13Defect: 'package.json pinned esbuild ^0.25.0 conflicting with vite@8 peerOptional ^0.27 || ^0.28.', v14Fix: 'Aligned esbuild to ^0.28.0; clean npm install resolves with zero overrides.', fileRef: 'package.json' },
  { id: 'P0-02', auditor: 'AUD-1 Systems', v13Defect: 'PG16.14 SQLSTATE 42703 in verify_entry_complete_and_balanced() CASE expression; nullable RLS; missing seat capacity trigger; weak report INSERT guard.', v14Fix: 'IF TG_TABLE_NAME branch, require_tenant_id() (42501), FOR UPDATE seat capacity trigger, strict INSERT/UPDATE/DELETE report checks.', fileRef: 'src/data/sqlSchema.ts' },
  { id: 'P0-03', auditor: 'AUD-1 Systems', v13Defect: 'postJournalEntry() trusted caller-supplied payloadFingerprint.', v14Fix: 'Always recomputes canonical SHA-256 and returns CONFLICT_PAYLOAD_MISMATCH on tamper/malformed hex.', fileRef: 'src/domain/ledger.ts' },
  { id: 'P0-04', auditor: 'AUD-1 Systems', v13Defect: 'MockPaymentProvider lacked clear simulation boundary and had no HMAC-SHA256 webhook verifier.', v14Fix: 'Labeled MOCK_SANDBOX as simulated only; added fail-closed constant-time verifyRazorpayWebhookSignature().', fileRef: 'src/domain/paymentProvider.ts' },
  { id: 'P0-05', auditor: 'AUD-1 Systems', v13Defect: 'All 22 OpenAPI 3.1 operations lacked response schemas.', v14Fix: 'Added typed 200/201 + 400/401/403/404/409/422/500 responses & bearerSession/cookieSession schemes.', fileRef: 'src/data/sqlSchema.ts' },
  { id: 'P0-06', auditor: 'AUD-1 Systems', v13Defect: 'Pending v2 report dropped v1 billable count (1→0) and caused Duplicate Active Report error on other approvals.', v14Fix: 'Pure helpers keep v1 ACCEPTED active while v2 is SUBMITTED; atomic supersede occurs only on explicit approval.', fileRef: 'v13Engine.ts · PrototypeView.tsx' },
  { id: 'P0-07', auditor: 'AUD-3 Ops/GTM', v13Defect: 'ZIP lacked honest scope labeling and operational handover runbook.', v14Fix: 'Renamed to Handover Documentation Pack with RUNBOOK.md, manifest JSON, SQL, OpenAPI, .env.example & CSVs.', fileRef: 'src/utils/zipPackager.ts' },
  { id: 'P0-08', auditor: 'AUD-2 Finance', v13Defect: 'Conflated ₹6,999/mo margin (30.59%) with ₹59,990/yr prepay cash (16.47% w/ setup, 12.04% recurring-only).', v14Fix: 'Exposed all 4 exact pricing tracks + minimum annual prices (₹86,070/yr @ 30%, ₹97,920/yr @ 35% recurring-only).', fileRef: 'v13Engine.ts · CommercialView.tsx' },
  { id: 'P0-09', auditor: 'AUD-2 Finance', v13Defect: 'Treated ₹5.60L bank cash as free surplus while hiding ₹8.25L deferred revenue liability & collection delays.', v14Fix: 'Separated Bank Cash, Earned Revenue, Deferred Revenue (165 mo = ₹8,24,862.50), GST, Refund Reserve & Unrestricted Cash + delay stress.', fileRef: 'v13Engine.ts · CommercialView.tsx' },
  { id: 'P0-10', auditor: 'AUD-3 Ops/GTM', v13Defect: 'Hardcoded 10/10 badges and GO claims despite unverified external runtime gates.', v14Fix: 'Replaced with Evidence-Gated Pre-Production Scorecard showing 7 explicit PENDING external gates.', fileRef: 'ExecutiveView.tsx · AuditView.tsx' },
];

export interface CompetitorSwotEntry {
  competitor: string;
  category:
    | 'Incumbent Software (MISSED in V12.2.1!)'
    | 'Hospitality / AP Suite (ADDED in V14.0!)'
    | 'Gig Staffing App'
    | 'Local/Enterprise Agency'
    | 'Global Benchmark';
  strengths: string;
  weaknesses: string;
  opportunities: string;
  threats: string;
  v13WinningCounterplay: string;
  threatLevel: 'HIGH' | 'MEDIUM' | 'LOW';
}

export const UNANIMOUS_COMPETITOR_SWOT: CompetitorSwotEntry[] = [
  {
    competitor: 'WhatsApp Groups + Excel + Phone Calls',
    category: 'Incumbent Software (MISSED in V12.2.1!)',
    strengths: 'Zero setup cost, universal adoption among hotel captains & agency supervisors, instant voice notes in local language.',
    weaknesses: 'Zero tamper-evidence, ghost headcount billing disputes, no version history, 6–14 hrs/month manual re-typing into Tally/ERP.',
    opportunities: 'Formalized WhatsApp Business templates and simple attendance polls.',
    threats: 'Hotel CFO audits rejecting unverified chat screenshots for casual labour payouts.',
    v13WinningCounterplay: 'Do NOT fight WhatsApp! Send zero-login WhatsApp magic links + mirror alerts, outputting a tamper-evident, formula-safe Tally-ready reconciliation sheet.',
    threatLevel: 'HIGH',
  },
  {
    competitor: 'Tally Prime / Zoho Books / Manual ERP',
    category: 'Incumbent Software (MISSED in V12.2.1!)',
    strengths: 'Owns the hotel accountant’s desk, GST/TDS/SAC 9985 compliance built-in, high CA trust.',
    weaknesses: 'Cannot verify who actually arrived at the banquet door, no multi-vendor dual sign-off, zero shortage alerts.',
    opportunities: 'Lightweight attendance plugins or third-party marketplace apps.',
    threats: 'Vertical front-ends feeding pre-reconciled vouchers.',
    v13WinningCounterplay: 'Become Tally/Zoho’s upstream banquet verification layer — 1-click GST-tagged CSV/XML purchase vouchers matching signed headcount.',
    threatLevel: 'MEDIUM',
  },
  {
    competitor: 'PagarBook / StaffBook / Keka / greytHR',
    category: 'Incumbent Software (MISSED in V12.2.1!)',
    strengths: 'Strong SMB payroll/biometric brands, cheap per-seat pricing, India vernacular UX.',
    weaknesses: 'Built for SINGLE-employer permanent staff — breaks on multi-agency 6-hour banquet shifts, spot replacements & cross-org dual sign-off.',
    opportunities: 'Expand into contractor/contingent shift modules.',
    threats: 'Hotels resisting separate biometric hardware for temporary vendors.',
    v13WinningCounterplay: 'Win on cross-organization dual-signature workflow (Hotel Manager signs off Agency Supervisor’s event sheet with zero hardware or worker app install).',
    threatLevel: 'MEDIUM',
  },
  {
    competitor: 'Opera / IDS Next / eZee Hotel PMS',
    category: 'Incumbent Software (MISSED in V12.2.1!)',
    strengths: 'System of record for room bookings, banquet hall calendars, and guest billing.',
    weaknesses: 'Absent casual labour vendor tracking, slow enterprise release cycles, costly add-on modules.',
    opportunities: 'Partner with niche workforce reconciliation tools via API.',
    threats: 'Point solutions capturing banquet cost-per-cover visibility.',
    v13WinningCounterplay: 'Zero PMS integration needed for Phases 0–2! Simple CSV banquet calendar import; complementary F&B labour-cost audit layer.',
    threatLevel: 'LOW',
  },
  {
    competitor: 'Banquet CRMs & BEO Suites (VenueLook / WedMeGood / Tripleseat)',
    category: 'Hospitality / AP Suite (ADDED in V14.0!)',
    strengths: 'Already own banquet event leads, event calendars, menus, and Banquet Event Orders (BEOs) at wedding venues.',
    weaknesses: 'Built for sales & event booking — zero post-event multi-vendor staffing reconciliation, zero attendance SoD, zero Tally voucher output.',
    opportunities: 'Bundle basic vendor checklist add-ons for banquet sales managers.',
    threats: 'Owning the venue manager relationship before AtithiOps arrives.',
    v13WinningCounterplay: 'Import BEO headcount target in 10 seconds — partner with venue CRMs instead of competing on lead generation; own the CFO payout truth.',
    threatLevel: 'MEDIUM',
  },
  {
    competitor: 'Hotel AP & Procurement Suites (BirchStreet / Zoho Expense / RazorpayX)',
    category: 'Hospitality / AP Suite (ADDED in V14.0!)',
    strengths: 'Own hotel CFO invoice approval, PO matching, and automated vendor NEFT payouts.',
    weaknesses: 'Perform 3-way match against paper/PDF attachments — blind to whether 14 or 19 stewards actually worked inside the banquet hall!',
    opportunities: 'Add AI invoice OCR (reads fake headcount just as cleanly as real headcount!).',
    threats: 'Budget overlap with Finance Controller software spend.',
    v13WinningCounterplay: 'Pitch as the missing "Door-Truth Sensor" feeding verified headcount GRNs into AP & RazorpayX/Tally.',
    threatLevel: 'MEDIUM',
  },
  {
    competitor: 'QR / Guard & Facility Shift Apps (MyGate Ent. / Jibble / TrackTik)',
    category: 'Hospitality / AP Suite (ADDED in V14.0!)',
    strengths: 'Mature QR/geofence check-ins and supervisor shift apps already deployed for security guards & housekeeping.',
    weaknesses: 'Designed for recurring daily posts, NOT bursty 40-person peak wedding crews across 3 competing staffing agencies with spot replacements & variable overtime.',
    opportunities: 'Repurpose QR checkpoints for temporary banquet entry doors.',
    threats: 'GMs asking "why not use our guard app for waiters?"',
    v13WinningCounterplay: 'Beat them on banquet-specific economics: offline basement QR paper sheets, linked partial-shift replacements, GST SAC 9985 export, and faster-pay agency clearing.',
    threatLevel: 'MEDIUM',
  },
  {
    competitor: 'In-House Direct Hotel Payroll / On-Roll Casuals',
    category: 'Hospitality / AP Suite (ADDED in V14.0!)',
    strengths: 'Zero agency markup, tighter service consistency, lower ghost-worker risk on steady weekday occupancy.',
    weaknesses: 'Brutal fixed payroll burn during Jul–Sep monsoon & slow weekdays — chains still need external agencies for 200–1,000 guest weekend weddings.',
    opportunities: 'Hybrid core + flex casual model.',
    threats: 'Shrinking addressable agency headcount at luxury chains.',
    v13WinningCounterplay: 'Target high-variance wedding & corporate banquet hubs (Pune, Jaipur, Goa, Udaipur, NCR, Mumbai suburbs) where peak surges exceed 3× core payroll.',
    threatLevel: 'LOW',
  },
  {
    competitor: 'GigsNearMe / ServeXR / Just Gigs / Needio / Orgigs',
    category: 'Gig Staffing App',
    strengths: 'Pre-built worker pools, shift matching, local city focus, digital attendance.',
    weaknesses: 'Marketplace cold-start & supply risk, single-vendor lock-in (hotel can’t reconcile rival agencies in one place).',
    opportunities: 'Managed corporate event crews.',
    threats: 'Off-platform disintermediation after the first shift.',
    v13WinningCounterplay: 'Stay neutral — invite all gig platforms & local agencies into the hotel’s free Vendor Portal.',
    threatLevel: 'MEDIUM',
  },
  {
    competitor: 'GigHour (4% std / 7% bulk published)',
    category: 'Gig Staffing App',
    strengths: 'Transparent headline fee (₹63/worker at ₹900 wage), self-serve posting.',
    weaknesses: 'Commodity margin compression; doesn’t solve multi-vendor reconciliation or overtime disputes.',
    opportunities: 'Volume play with standalone caterers.',
    threats: 'Race to bottom on % commissions.',
    v13WinningCounterplay: 'Flat annual/monthly SaaS — zero take-rate tax (validate WTP in Phase 0 shadow pilot before locking ₹59,990 vs ₹86,070+ pricing).',
    threatLevel: 'LOW',
  },
  {
    competitor: 'Local Banquet Agencies (R Cube / Creative Group / Manpower)',
    category: 'Local/Enterprise Agency',
    strengths: 'Deep GM relationships, 30–45 day credit terms, on-site captains, absorb PF/ESI compliance.',
    weaknesses: 'Opaque billing sheets delay payouts 30–60 days; exposed to CFO ghost-worker audits.',
    opportunities: 'Win 5-star RFPs via transparent audit-ready billing.',
    threats: 'Working-capital squeeze from delayed hotel approvals.',
    v13WinningCounterplay: 'Turn agencies into allies: faster verified sign-off targets reducing agency DSO from 45 days down to 7–15 days (hypothesis to test in Phase 1).',
    threatLevel: 'LOW',
  },
  {
    competitor: 'Instawork / Indeed Flex (Global Benchmarks)',
    category: 'Global Benchmark',
    strengths: 'Polished VMS ergonomics, instant ratings, enterprise multi-agency scale.',
    weaknesses: 'US/UK cost base; not localized for Indian GST/SAC 9985, Tally Prime, monsoon seasonality, or WhatsApp workflows.',
    opportunities: 'Future entry into Tier-1 Indian chains.',
    threats: 'Vertical SaaS capturing independent 3–5 star & heritage venues first.',
    v13WinningCounterplay: 'Borrow Instawork’s VMS UX, drop payroll/custody, localize deeply for Indian hospitality finance & offline basement banquet halls.',
    threatLevel: 'LOW',
  },
];

export const LEAN_GTM_PHASES = [
  {
    phase: 'Phase 0 · CFO-First Shadow Pilot (PENDING)',
    duration: 'Weeks 1–2',
    costBudget: '₹0–₹5,000',
    targetMetric: '5 live banquets shadowed (sold to Owner/CFO)',
    gateCriteria:
      'Measure real baseline Excel/WhatsApp hours & ghost-headcount variance. Test Printable QR-Header Paper Backup + 48h next-morning photo sign-off.',
    oldV1221Comparison: 'External gate — not yet executed.',
  },
  {
    phase: 'Phase 1 · Annual-Prepay Pricing Validation (PENDING)',
    duration: 'Weeks 3–8',
    costBudget: '₹12k infra + ₹12k compliance',
    targetMetric: '3 paying hotels testing ₹59,990/yr vs ₹86,070+/yr (+ ₹9,999 setup)',
    gateCriteria:
      'Validate real WTP against the ₹86,070/yr recurring-only 30% margin floor. Track collected cash separately from deferred subscription revenue liability.',
    oldV1221Comparison: 'Note: ₹59,990/yr hits only 12.04% recurring-only @ 35 hotels — test higher price!',
  },
  {
    phase: 'Phase 2 · Live Backend & Single-Metro Density (PENDING)',
    duration: 'Months 3–6',
    costBudget: '₹84k/mo loaded (₹60k draw + ₹12k infra + ₹12k CA/VAPT)',
    targetMetric: 'Live PG16.14 + auth + VAPT + 24–35 hotels (track-dependent)',
    gateCriteria:
      'Monthly ₹6,999+setup breaks even at 16 (30% @ 35); Annual ₹59,990+setup breaks even at 24 (30% @ 61); Recurring-only breaks even at 27 (30% @ 70). Complete CA/legal & external VAPT before scaling.',
    oldV1221Comparison: 'Replaces conflated V14.0 claims with separated pricing tracks.',
  },
  {
    phase: 'Phase 3 · Multi-Property & ERP Sync (FUTURE)',
    duration: 'Months 7–12',
    costBudget: 'Reinvest earned cash only (NOT unearned deferred liability)',
    targetMetric: '40–70+ properties (Chain CFO MIS @ ₹9,999/mo)',
    gateCriteria:
      'Automated Tally Prime XML / Zoho Books API sync, optional Razorpay Route ONLY after strictly >₹40L GSTR-3B turnover + written legal/provider sign-off.',
    oldV1221Comparison: 'Do not spend unearned deferred subscription revenue!',
  },
];

export const REPO_INTEGRITY_FINDINGS = [
  {
    path: 'Staffing-V12.2.1-Final/check.py',
    issue: 'Crashes on line 7: AssertionError: actions.csv',
    detail: '41 files fail SHA-256 verification (UTF-8 BOM / line-ending diffs on CSVs). Archive preserved untouched for traceability.',
  },
  {
    path: 'Staffing-V12.2.1-Final/reference/v122/14-PRODUCTION-SOURCE/.env.example',
    issue: 'Missing from SHA256SUMS manifest',
    detail: 'Moved to repo root during GitHub import; breaks clean-clone verification script.',
  },
  {
    path: 'V14.0 Independent Audit (commit 7a52bf7)',
    issue: 'FAILED 2.67 / 10 NO-GO (Systems 3, CFO 3, Ops 2)',
    detail: 'Identified real defects: npm ERESOLVE conflict, PG16.14 SQLSTATE 42703, caller-supplied fingerprint override, missing OpenAPI responses, pending v2 dropped v1 billable count, monthly-vs-annual pricing mismatch, hidden ₹8.25L deferred revenue, and false 10/10 badges.',
  },
  {
    path: 'V14.1 Remediation Status',
    issue: 'All 10 code/schema/math/copy items addressed — NOT self-scored',
    detail: '7 external runtime/business gates remain PENDING (live PG16.14, auth/session runtime, live Razorpay webhook, backup/restore drill, Phase 0 shadow pilot, CA/legal sign-off, external VAPT).',
  },
];

export const V13_COST_PLAN = [
  {
    model: 'Track 1: Monthly ₹6,999 + ₹9,999 setup',
    duration: 'Subject to monsoon pause risk',
    monthlyInfra: '₹12k infra + ₹12k CA/VAPT + ₹60k draw',
    cacAssumption: '₹10,000 / hotel (18-mo amort.)',
    bepProps: 'BEP 16 · 30% @ 35 · 35% @ 43',
    year1Estimate: '₹80,889.87/mo @ 35 (30.59%)',
  },
  {
    model: 'Track 2: Annual ₹59,990/yr + ₹9,999 setup',
    duration: 'Bank cash +₹5.60L (₹8.25L deferred!)',
    monthlyInfra: '₹12k infra + ₹12k CA/VAPT + ₹60k draw',
    cacAssumption: '₹10,000 / hotel (18-mo amort.)',
    bepProps: 'BEP 24 · 30% @ 61 · 35% @ 82',
    year1Estimate: '₹32,022.46/mo @ 35 (16.47%)',
  },
  {
    model: 'Track 3: Annual ₹59,990/yr (recurring only)',
    duration: 'No setup fee, no bad debt',
    monthlyInfra: '₹12k infra + ₹12k CA/VAPT + ₹60k draw',
    cacAssumption: '₹10,000 / hotel (18-mo amort.)',
    bepProps: 'BEP 27 · 30% @ 70 · 35% @ 97',
    year1Estimate: '₹21,067.03/mo @ 35 (12.04%)',
  },
  {
    model: 'Track 4: Min Annual Price Floor @ 35 hotels',
    duration: 'Target margin floor (recurring only)',
    monthlyInfra: '₹12k infra + ₹12k CA/VAPT + ₹60k draw',
    cacAssumption: '₹10,000 / hotel (18-mo amort.)',
    bepProps: '30% = ₹86,070/yr · 35% = ₹97,920/yr',
    year1Estimate: 'With setup: ₹82,640 / ₹95,470',
  },
];
