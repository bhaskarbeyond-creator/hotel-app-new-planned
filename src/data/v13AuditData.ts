/**
 * AtithiOps V14.2 — Evidence-Gated Pre-Production Audit Data
 * D-14 FIX: Consolidates the two previously inconsistent P0 lists into ONE canonical P0 register
 * (`CANONICAL_P0_REGISTER`), adds the complete V14.1.1 -> V14.2 defect tracker (`V14_2_DEFECT_REGISTER`),
 * records the real executed V14.1.1 independent audit score (6.2/10 CONDITIONAL, 60/65 PG16.4 checks),
 * and adds explicit evidence-status tags to ALL 12 competitor SWOT entries.
 * Zero self-awarded 10/10 badges. Zero false GO claims.
 */

export type VerificationStatus =
  | 'Verified'
  | 'Implemented, not runtime-verified'
  | 'Pending external gate';

export type SwotEvidenceTag =
  | 'Verified fact'
  | 'Assumption — validate in Phase 0 pilot'
  | 'Unverified external claim';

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
      'Strong Python math parity, BUT check.py fails on 41 encoding/BOM diffs + missing .env.example, 001.sql allows unstaffed recognition, CAC=₹240 collapses under real sales cost.',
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
    version: 'V14.1.1',
    label: 'Executed 3-Auditor Audit (commit 5b24d16)',
    auditor1Systems: 6.0,
    auditor2Finance: 6.5,
    auditor3OpsMarket: 6.0,
    composite: 6.2,
    verdict: 'CONDITIONAL (60/65 PG16.4)',
    summary:
      '8/10 P0s verified, 2 partial. Real PG16.4 checks passed 60/65; flagged D-01 search_path 42P01, D-02 runtime role contract, D-03 tenants RLS gap, D-04 TS/SQL event_type mismatch, D-05 fingerprint metadata omission, D-06 deny_mutation search_path, D-07 OpenAPI operationIds, D-09 RBAC least-privilege, D-10 dead deps/capability, D-12..D-18 hygiene.',
  },
  {
    version: 'V14.2',
    label: 'Pre-Prod Handover (Unscored)',
    auditor1Systems: null,
    auditor2Finance: null,
    auditor3OpsMarket: null,
    composite: null,
    verdict: 'PRE-PROD HOLD (Gates Pending)',
    summary:
      'Remediates every repo defect D-01 through D-18 with automated regression tests. Intentionally NOT self-scored — requires re-run against live PostgreSQL 16.4+, backend auth/API runtime, live Razorpay webhooks, backup/restore drill, Phase 0 shadow pilot, CA/legal sign-off, and external VAPT.',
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
    gate: 'Live Backend Server & PostgreSQL 16.4+ Re-Verification',
    area: 'Systems',
    status: 'Pending external gate',
    blockerReason: 'This workspace is a frontend-only Vite sandbox with no connected PG16 instance.',
    requiredEvidenceToPass: 'Run V14.2 schema as owner, apply ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;, then confirm 65/65 checks pass (default search_path seat capacity + tenants RLS isolation + 9-event journal taxonomy).',
  },
  {
    id: 'GATE-02',
    gate: 'Live Auth / Session Runtime, Dual-Control & CSRF Check',
    area: 'Security',
    status: 'Pending external gate',
    blockerReason: 'Only pure RBAC logic and OpenAPI 3.1 contract exist; no live session store executes auth.',
    requiredEvidenceToPass: 'Verify opaque session issuance, expiry, revocation, Origin/CSRF check, SUPPORT_AUDITOR denial on org:suspend, and dual-control co-approval on FINANCE_OPS ledger:post.',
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
    requiredEvidenceToPass: 'Signed memo on GST SAC code, ₹59,990 ex-GST / ₹70,788.20 incl. GST invoicing, deferred revenue recognition, DPDP notice, cancellation terms, and agency SLA language.',
  },
  {
    id: 'GATE-07',
    gate: 'External Independent Security Assessment (VAPT)',
    area: 'Security',
    status: 'Pending external gate',
    blockerReason: 'No live backend staging URL exists to test yet.',
    requiredEvidenceToPass: 'Third-party penetration test report covering staging API, RLS isolation (including tenants), session handling, and CSV exports with zero open High/Critical findings.',
  },
];

/**
 * SINGLE CANONICAL P0 REGISTER (D-14 FIX):
 * Replaces the two previously divergent lists so every view & CSV references the exact same P0-01..P0-10 IDs.
 */
export interface CanonicalP0Entry {
  id: string;
  auditor: 'AUD-1 Systems' | 'AUD-2 Finance' | 'AUD-3 Ops/GTM';
  p0Item: string;
  originalDefect: string;
  currentFix: string;
  fileRef: string;
  status: VerificationStatus;
  notes: string;
}

export const CANONICAL_P0_REGISTER: CanonicalP0Entry[] = [
  {
    id: 'P0-01',
    auditor: 'AUD-1 Systems',
    p0Item: 'Fix package.json dependency conflict & remove dead server/AI deps',
    originalDefect: 'esbuild ^0.25.0 conflicted with vite@8 peerOptional; unused express/@google/genai remained.',
    currentFix: 'Aligned esbuild to ^0.28.0; removed express, @google/genai, @types/express; cleared fake server-AI capability from metadata.json.',
    fileRef: 'package.json · metadata.json',
    status: 'Verified',
    notes: 'Clean npm install, tsc --noEmit, and Vite production build succeed with zero overrides.',
  },
  {
    id: 'P0-02',
    auditor: 'AUD-1 Systems',
    p0Item: 'Hardened PG16 triggers, search_path pinning, role contract & 12-table RLS',
    originalDefect: 'SQLSTATE 42703 CASE bug, 42P01 on default search_path, missing app_runtime role contract, tenants table missing RLS, TS/SQL event_type mismatch.',
    currentFix: 'IF TG_TABLE_NAME branch, SET search_path = atithi_v14, pg_temp on ALL 7 functions, schema-qualified refs, ALTER ROLE app_runtime contract, tenants RLS (id = require_tenant_id()), unified 9-event taxonomy.',
    fileRef: 'src/data/sqlSchema.ts',
    status: 'Implemented, not runtime-verified',
    notes: 'Structural SQL parity tests pass in Node.js; requires live PG16.4+ re-execution to confirm 65/65.',
  },
  {
    id: 'P0-03',
    auditor: 'AUD-1 Systems',
    p0Item: 'Server-recomputed canonical SHA-256 fingerprint binding metadata & memos',
    originalDefect: 'Caller-supplied payloadFingerprint bypassed server hash; timestampIso, description, and line memos excluded.',
    currentFix: 'Always recomputes canonical SHA-256 over eventType, referenceId, timestampIso, description, reversalOfEntryId, and sorted lines including memo.',
    fileRef: 'src/domain/ledger.ts',
    status: 'Verified',
    notes: 'Verified by T-LED-08 & T-LED-09 (mutated GST date, description, and memo return 409 CONFLICT_PAYLOAD_MISMATCH).',
  },
  {
    id: 'P0-04',
    auditor: 'AUD-1 Systems',
    p0Item: 'Separate MOCK_SANDBOX, fail-closed HMAC verifier & refund input bounds',
    originalDefect: 'Sandbox blurred with live Razorpay; negative/NaN hoursBeforeEvent accepted silently.',
    currentFix: 'MOCK_SANDBOX labeled simulated; constant-time HMAC-SHA256 helper fails closed; RangeError thrown for negative/NaN/non-finite hoursBeforeEvent.',
    fileRef: 'src/domain/paymentProvider.ts',
    status: 'Verified',
    notes: 'Cross-checked against Node crypto createHmac (4/4). Live Razorpay endpoint remains Pending external gate.',
  },
  {
    id: 'P0-05',
    auditor: 'AUD-1 Systems',
    p0Item: 'Complete OpenAPI 3.1 contract with 22 unique operationIds & tailored codes',
    originalDefect: 'Missing responses, missing operationIds, uniform status claims, generic eventType string.',
    currentFix: '22/22 unique operationId values, tailored 200/201/400/401/403/404/409/422/429/500/503 responses, 0 dangling $refs, exact 9-event enum.',
    fileRef: 'src/data/sqlSchema.ts',
    status: 'Verified',
    notes: 'Structural OpenAPI check passes in T-SQL-01 & T-API-01.',
  },
  {
    id: 'P0-06',
    auditor: 'AUD-1 Systems',
    p0Item: 'Fix pending v2 correction dropping active v1 billable count (1 → 0)',
    originalDefect: 'Pending SUBMITTED v2 collided with ACCEPTED v1, dropping count to 0 and breaking other approvals.',
    currentFix: 'Pure helpers preserve v1 ACCEPTED active while v2 is SUBMITTED and atomically supersede v1 only on explicit approval.',
    fileRef: 'src/domain/v13Engine.ts · PrototypeView.tsx',
    status: 'Verified',
    notes: 'Verified by T-RPT-01 (1 → 1 pending → 2 approve other → 2 approve v2).',
  },
  {
    id: 'P0-07',
    auditor: 'AUD-3 Ops/GTM',
    p0Item: 'Honest Handover Documentation Pack ZIP + runtime role runbook',
    originalDefect: 'Browser ZIP implied full source bundle and omitted app_runtime search_path contract.',
    currentFix: 'Relabeled AtithiOps-V14.2-Handover-Documentation-Pack.zip with manifest (includesExecutableAppSource: false), RUNBOOK.md with ALTER ROLE app_runtime setup, SQL, OpenAPI, CSVs, and SWOT evidence tags.',
    fileRef: 'src/utils/zipPackager.ts · .env.example',
    status: 'Verified',
    notes: 'Executable app source resides in the Git repository root.',
  },
  {
    id: 'P0-08',
    auditor: 'AUD-2 Finance',
    p0Item: 'Reconcile 4 pricing tracks, deferred revenue, geometric CAC & ex-GST labels',
    originalDefect: 'Blended monthly P&L with annual prepay cash; hid ₹8.25L deferred revenue; omitted geometric CAC (~16.36 mo) & ex-GST disclosures.',
    currentFix: 'Separated 4 tracks; exposed 165 mo = ₹8,24,862.50 deferred liability + delay/₹1L troughs; explicitly labeled ~16.36 effective mo CAC and ₹59,990 ex-GST (₹70,788.20 incl. 18% GST).',
    fileRef: 'src/domain/v13Engine.ts · CommercialView.tsx',
    status: 'Verified',
    notes: 'Exact integer-paise verified by T-FIN-01 & T-FIN-02.',
  },
  {
    id: 'P0-09',
    auditor: 'AUD-3 Ops/GTM',
    p0Item: 'Remove all self-awarded 10/10 badges, fake GO claims & localStorage myth',
    originalDefect: 'Hardcoded 10/10 badges, false GO verdicts, inconsistent P0 lists, false localStorage claim on BL-12.',
    currentFix: 'Single canonical P0 register, evidence-gated scorecard with V14.0 (2.67) + V14.1.1 (6.2) audit history, honest SWOT evidence tags, BL-12 marked in-memory only.',
    fileRef: 'ExecutiveView.tsx · AuditView.tsx · v13AuditData.ts · v122Specs.ts',
    status: 'Verified',
    notes: 'Guarded by automated source-scan regression test T-HYG-01.',
  },
  {
    id: 'P0-10',
    auditor: 'AUD-1 Systems',
    p0Item: 'Automated regression tests covering every V14.0, V14.1 & V14.2 defect',
    originalDefect: 'Missing contract tests for SQL search_path, tenants RLS, event_type parity, metadata fingerprint, OpenAPI operationIds, RBAC least-privilege, and refund bounds.',
    currentFix: 'Expanded pure-domain suite executed identically in Node.js (npx tsx --test) and browser Audit Console.',
    fileRef: 'src/domain/testSuite.ts · domain.test.ts',
    status: 'Verified',
    notes: 'All assertions execute live on load inside the Audit Console and via CLI.',
  },
];

// Keep backwards-compatible exports aliased to the single canonical register (D-14)
export const V14_1_REMEDIATION_STATUS = CANONICAL_P0_REGISTER;

export interface V142DefectClosure {
  id: string;
  severity: 'P0' | 'P1' | 'P2';
  fileRef: string;
  defectSummary: string;
  v142Fix: string;
  status: VerificationStatus;
}

export const V14_2_DEFECT_REGISTER: V142DefectClosure[] = [
  { id: 'D-01', severity: 'P0', fileRef: 'src/data/sqlSchema.ts', defectSummary: 'enforce_assignment_seat_capacity() raised 42P01 on default search_path.', v142Fix: 'Pinned SET search_path = atithi_v14, pg_temp and schema-qualified atithi_v14.bookings/assignments.', status: 'Implemented, not runtime-verified' },
  { id: 'D-02', severity: 'P0', fileRef: 'sqlSchema.ts · .env.example · zipPackager.ts', defectSummary: 'Missing explicit app_runtime search_path role contract.', v142Fix: 'Added ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp; setup block in SQL, .env.example & RUNBOOK.md.', status: 'Verified' },
  { id: 'D-03', severity: 'P0', fileRef: 'src/data/sqlSchema.ts', defectSummary: 'tenants table omitted from RLS (tenant A could enumerate tenant B).', v142Fix: 'Enabled & FORCED RLS on atithi_v14.tenants using id = atithi_v14.require_tenant_id() (12/12 tables).', status: 'Implemented, not runtime-verified' },
  { id: 'D-04', severity: 'P0', fileRef: 'ledger.ts · sqlSchema.ts', defectSummary: 'TS vs SQL journal event_type enums diverged.', v142Fix: 'Unified exact 9-event LEDGER_EVENT_TYPES enum 1:1 across TS, SQL CHECK, triggers, and OpenAPI enum.', status: 'Verified' },
  { id: 'D-05', severity: 'P1', fileRef: 'src/domain/ledger.ts', defectSummary: 'Fingerprint omitted timestampIso, description, and line memos.', v142Fix: 'Bound all three fields canonically inside SHA-256; mutated replays return 409 CONFLICT_PAYLOAD_MISMATCH.', status: 'Verified' },
  { id: 'D-06', severity: 'P1', fileRef: 'src/data/sqlSchema.ts', defectSummary: 'deny_mutation() did not pin search_path.', v142Fix: 'Pinned SET search_path = atithi_v14, pg_temp on deny_mutation() and all 7 SQL functions.', status: 'Implemented, not runtime-verified' },
  { id: 'D-07', severity: 'P1', fileRef: 'src/data/sqlSchema.ts', defectSummary: 'OpenAPI lacked unique operationIds & tailored 429/503 responses.', v142Fix: 'Added 22/22 unique operationIds, tailored 429/503 responses, and verified 0 dangling $refs.', status: 'Verified' },
  { id: 'D-09', severity: 'P1', fileRef: 'src/domain/rbac.ts', defectSummary: 'SUPPORT_AUDITOR held org:suspend; FINANCE_OPS ledger:post lacked dual-control check.', v142Fix: 'Removed org:suspend from SUPPORT_AUDITOR; added DUAL_CONTROL_PERMISSIONS & canPostLedgerWithDualControl().', status: 'Verified' },
  { id: 'D-10', severity: 'P1', fileRef: 'package.json · metadata.json', defectSummary: 'Unused express/@google/genai deps and false server-Gemini capability tag.', v142Fix: 'Removed express, @google/genai, @types/express; set majorCapabilities: [].', status: 'Verified' },
  { id: 'D-12', severity: 'P2', fileRef: 'v13Engine.ts · CommercialView.tsx', defectSummary: 'Geometric CAC amortization (~16.36 eff. mo vs 18 straight-line) unlabeled.', v142Fix: 'Explicitly documented ~16.36 eff. months (~1.4% conservative) in engine & Commercial UI.', status: 'Verified' },
  { id: 'D-13', severity: 'P2', fileRef: 'v13Engine.ts · CommercialView.tsx', defectSummary: '₹59,990/yr headline did not state ex-GST basis.', v142Fix: 'Marked ₹59,990/yr ex-GST (₹70,788.20/yr incl. 18% GST) in tracks & UI.', status: 'Verified' },
  { id: 'D-14', severity: 'P2', fileRef: 'v13AuditData.ts · AuditView.tsx', defectSummary: 'Two divergent P0 lists & untagged SWOT assumptions.', v142Fix: 'Consolidated into ONE CANONICAL_P0_REGISTER + added evidenceTag to all 12 SWOT rows.', status: 'Verified' },
  { id: 'D-15', severity: 'P2', fileRef: 'src/data/v122Specs.ts', defectSummary: 'BL-12 falsely claimed localStorage persistence.', v142Fix: 'Updated honestly to simulated in-memory demo state only.', status: 'Verified' },
  { id: 'D-16', severity: 'P2', fileRef: 'src/domain/paymentProvider.ts', defectSummary: 'calculateDeterministicRefund() accepted negative/NaN hoursBeforeEvent.', v142Fix: 'Throws RangeError for negative, NaN, or non-finite hoursBeforeEvent.', status: 'Verified' },
  { id: 'D-18', severity: 'P2', fileRef: 'vite.config.ts', defectSummary: 'Used __dirname triggering Vite 8 native loader warning.', v142Fix: 'Replaced all __dirname occurrences with import.meta.dirname.', status: 'Verified' },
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
    scoreBefore: 'V14.0: 3.0/10 · V14.1.1: 6.0/10 (CONDITIONAL)',
    scoreAfter: 'V14.2: Unscored (Live PG16.4+ Re-Run Pending)',
    brutalDrawbacksInImportedRepo: [
      {
        title: '[D-01/D-06] Unpinned trigger search_path caused SQLSTATE 42P01',
        evidence: 'enforce_assignment_seat_capacity() failed with relation "bookings" does not exist under default search_path.',
        severity: 'FATAL',
      },
      {
        title: '[D-03] tenants table omitted from FORCE RLS',
        evidence: 'NOBYPASSRLS app_runtime role scoped to tenant A could enumerate both tenant-a and tenant-b rows.',
        severity: 'FATAL',
      },
      {
        title: '[D-04] TypeScript vs PostgreSQL event_type taxonomy mismatch',
        evidence: 'TS emitted 9 event types while SQL CHECK only accepted 7 different names (EARN/REFUND/REVERSAL).',
        severity: 'FATAL',
      },
      {
        title: '[D-05/D-09] Fingerprint metadata gap & over-privileged auditor role',
        evidence: 'Mutated GST dates/memos replayed as DUPLICATE_IGNORED; SUPPORT_AUDITOR held org:suspend.',
        severity: 'HIGH',
      },
    ],
    v13ArchitecturalFixes: [
      'Pinned SET search_path = atithi_v14, pg_temp and schema-qualified refs across ALL 7 SQL functions.',
      'Added explicit ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp; contract in SQL, .env.example & RUNBOOK.md.',
      'Enabled & FORCED RLS on atithi_v14.tenants via id = atithi_v14.require_tenant_id() (12/12 isolated tables).',
      'Unified exact 9-event LEDGER_EVENT_TYPES taxonomy across TS, SQL CHECK, triggers, and OpenAPI 3.1.',
      'Bound timestampIso, description, and line memo into canonical SHA-256 fingerprint.',
      'Added 22/22 unique OpenAPI operationIds, tailored 429/503 responses, and removed dead deps (express, @google/genai).',
      'Removed org:suspend from SUPPORT_AUDITOR and added dual-control guard on FINANCE_OPS ledger:post.',
    ],
    verificationProof: 'Pure-domain & structural SQL/OpenAPI regression tests pass in Node.js. Live PG16.4+ execution remains Pending external gate.',
  },
  {
    id: 'AUD-2',
    auditor: 'Financial & Unit-Economics Mathematician',
    scoreBefore: 'V14.0: 3.0/10 · V14.1.1: 6.5/10 (CONDITIONAL)',
    scoreAfter: 'V14.2: Reconciled Math (WTP Unverified)',
    brutalDrawbacksInImportedRepo: [
      {
        title: 'Annual-vs-Monthly Pricing Mismatch & Hidden ₹8.25L Deferred Revenue',
        evidence: 'V14.0 blended monthly ₹6,999/mo margin (30.59%) with ₹59,990/yr prepay cash and hid 165 remaining service months (₹8,24,862.50 liability).',
        severity: 'FATAL',
      },
      {
        title: '[D-12/D-13] Unlabeled geometric CAC weighting & ex-GST headline',
        evidence: '18-month geometric CAC factor sums to ~16.36 effective months (~1.4% conservative vs straight-line); ₹59,990/yr headline omitted ₹70,788.20/yr incl. 18% GST.',
        severity: 'MEDIUM',
      },
    ],
    v13ArchitecturalFixes: [
      'Separated all 4 pricing tracks explicitly and decomposed Month-12 cash into Bank Cash, Earned Revenue, Deferred Revenue Liability (₹8,24,862.50), GST, Refund Reserve & Unrestricted Cash.',
      'Explicitly labeled geometric CAC weighting (~16.36 eff. mo vs 18 straight-line) and ex-GST vs incl. 18% GST invoice totals.',
      'Added negative/NaN/non-finite validation on hoursBeforeEvent in calculateDeterministicRefund().',
    ],
    verificationProof: 'Exact integer-paise unit tests verify all 4 tracks, minimum annual prices, ₹8,24,862.50 deferred liability, and delay troughs.',
  },
  {
    id: 'AUD-3',
    auditor: 'Operations & GTM Strategist',
    scoreBefore: 'V14.0: 2.0/10 · V14.1.1: 6.0/10 (CONDITIONAL)',
    scoreAfter: 'V14.2: Honest Handover (7 External Gates Pending)',
    brutalDrawbacksInImportedRepo: [
      {
        title: '[D-14] Two divergent P0 lists & untagged SWOT assumptions',
        evidence: 'V14_1_REMEDIATION_STATUS and V14_BRUTAL_AUDIT_ROUND_2 drifted on P0-08/09/10; competitor SWOT mixed facts with pilot assumptions.',
        severity: 'MEDIUM',
      },
      {
        title: '[D-15] False localStorage persistence claim on BL-12',
        evidence: 'Prototype state lives strictly in React memory and resets on reload.',
        severity: 'MEDIUM',
      },
    ],
    v13ArchitecturalFixes: [
      'Consolidated into ONE CANONICAL_P0_REGISTER plus complete V14_2_DEFECT_REGISTER (D-01..D-18).',
      'Tagged every single competitor SWOT entry with Verified fact, Assumption — validate in Phase 0 pilot, or Unverified external claim.',
      'Corrected BL-12 to state simulated in-memory demo state only.',
    ],
    verificationProof: 'Automated hygiene test T-HYG-01 verifies zero false 10/10 or GO FOR PRODUCTION badges in UI views.',
  },
];

export interface CompetitorSwotEntry {
  competitor: string;
  category:
    | 'Incumbent Software (MISSED in V12.2.1!)'
    | 'Hospitality / AP Suite (ADDED in V14.0!)'
    | 'Gig Staffing App'
    | 'Local/Enterprise Agency'
    | 'Global Benchmark';
  evidenceTag: SwotEvidenceTag;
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
    evidenceTag: 'Assumption — validate in Phase 0 pilot',
    strengths: 'Zero setup cost, universal adoption among hotel captains & agency supervisors, instant voice notes in local language.',
    weaknesses: 'Zero tamper-evidence, ghost headcount billing disputes, no version history, 6–14 hrs/month manual re-typing into Tally/ERP (pilot hypothesis).',
    opportunities: 'Formalized WhatsApp Business templates and simple attendance polls.',
    threats: 'Hotel CFO audits rejecting unverified chat screenshots for casual labour payouts.',
    v13WinningCounterplay: 'Do NOT fight WhatsApp! Send zero-login WhatsApp magic links + mirror alerts, outputting a tamper-evident, formula-safe Tally-ready reconciliation sheet.',
    threatLevel: 'HIGH',
  },
  {
    competitor: 'Tally Prime / Zoho Books / Manual ERP',
    category: 'Incumbent Software (MISSED in V12.2.1!)',
    evidenceTag: 'Verified fact',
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
    evidenceTag: 'Verified fact',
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
    evidenceTag: 'Verified fact',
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
    evidenceTag: 'Unverified external claim',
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
    evidenceTag: 'Verified fact',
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
    evidenceTag: 'Assumption — validate in Phase 0 pilot',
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
    evidenceTag: 'Assumption — validate in Phase 0 pilot',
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
    evidenceTag: 'Unverified external claim',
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
    evidenceTag: 'Unverified external claim',
    strengths: 'Transparent headline fee claim (confirm live pricing page before quoting externally).',
    weaknesses: 'Commodity margin compression; doesn’t solve multi-vendor reconciliation or overtime disputes.',
    opportunities: 'Volume play with standalone caterers.',
    threats: 'Race to bottom on % commissions.',
    v13WinningCounterplay: 'Flat annual/monthly SaaS — zero take-rate tax (validate WTP in Phase 0 shadow pilot before locking ₹59,990 ex-GST vs ₹86,070+ ex-GST pricing).',
    threatLevel: 'LOW',
  },
  {
    competitor: 'Local Banquet Agencies (R Cube / Creative Group / Manpower)',
    category: 'Local/Enterprise Agency',
    evidenceTag: 'Assumption — validate in Phase 0 pilot',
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
    evidenceTag: 'Verified fact',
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
    targetMetric: '3 paying hotels testing ₹59,990/yr vs ₹86,070+/yr ex-GST (+ ₹9,999 setup)',
    gateCriteria:
      'Validate real WTP against the ₹86,070/yr ex-GST (₹1,01,562.60 incl. 18% GST) recurring-only 30% margin floor. Track collected cash separately from deferred subscription revenue liability.',
    oldV1221Comparison: 'Note: ₹59,990/yr ex-GST hits only 12.04% recurring-only @ 35 hotels — test higher price!',
  },
  {
    phase: 'Phase 2 · Live Backend & Single-Metro Density (PENDING)',
    duration: 'Months 3–6',
    costBudget: '₹84k/mo loaded (₹60k draw + ₹12k infra + ₹12k CA/VAPT)',
    targetMetric: 'Live PG16.4+ + auth + VAPT + 24–35 hotels (track-dependent)',
    gateCriteria:
      'Monthly ₹6,999+setup breaks even at 16 (30% @ 35); Annual ₹59,990 ex-GST + setup breaks even at 24 (30% @ 61); Recurring-only breaks even at 27 (30% @ 70). Complete CA/legal & external VAPT before scaling.',
    oldV1221Comparison: 'Replaces conflated V14.0 claims with separated pricing tracks.',
  },
  {
    phase: 'Phase 3 · Multi-Property & ERP Sync (FUTURE)',
    duration: 'Months 7–12',
    costBudget: 'Reinvest earned cash only (NOT unearned deferred liability)',
    targetMetric: '40–70+ properties (Chain CFO MIS @ ₹9,999/mo ex-GST)',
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
    path: 'V14.0 Independent Audit (commit 7a52bf7)',
    issue: 'FAILED 2.67 / 10 NO-GO (Systems 3, CFO 3, Ops 2)',
    detail: 'Identified ERESOLVE conflict, PG16.14 SQLSTATE 42703, fingerprint override, missing OpenAPI responses, pending v2 bug, pricing mismatch, hidden ₹8.25L deferred revenue, and false 10/10 badges.',
  },
  {
    path: 'V14.1.1 Executed Audit (commit 5b24d16)',
    issue: 'CONDITIONAL 6.2 / 10 (Systems 6.0, CFO 6.5, Ops 6.0 · 60/65 PG16.4)',
    detail: 'Verified 8/10 P0s, 2 partial. Flagged D-01 search_path 42P01, D-02 role contract, D-03 tenants RLS, D-04 event_type mismatch, D-05 fingerprint metadata, D-06 deny_mutation, D-07 operationIds, D-09 RBAC, D-10 dead deps, and D-12..D-18 hygiene.',
  },
  {
    path: 'V14.2 Remediation Status',
    issue: 'All repo defects D-01..D-18 addressed — NOT self-scored',
    detail: '7 external runtime/business gates remain PENDING (live PG16.4+ re-run, auth/session runtime, live Razorpay webhook, backup/restore drill, Phase 0 shadow pilot, CA/legal sign-off, external VAPT).',
  },
];

export const V13_COST_PLAN = [
  {
    model: 'Track 1: Monthly ₹6,999 ex-GST + ₹9,999 setup',
    duration: 'Subject to monsoon pause risk',
    monthlyInfra: '₹12k infra + ₹12k CA/VAPT + ₹60k draw',
    cacAssumption: '₹10k / hotel (geometric ~16.36 eff. mo vs 18)',
    bepProps: 'BEP 16 · 30% @ 35 · 35% @ 43',
    year1Estimate: '₹80,889.87/mo @ 35 (30.59%)',
  },
  {
    model: 'Track 2: Annual ₹59,990/yr ex-GST + ₹9,999 setup',
    duration: '₹70,788.20/yr incl. 18% GST · ₹8.25L deferred!',
    monthlyInfra: '₹12k infra + ₹12k CA/VAPT + ₹60k draw',
    cacAssumption: '₹10k / hotel (geometric ~16.36 eff. mo vs 18)',
    bepProps: 'BEP 24 · 30% @ 61 · 35% @ 82',
    year1Estimate: '₹32,022.46/mo @ 35 (16.47%)',
  },
  {
    model: 'Track 3: Annual ₹59,990/yr ex-GST (recurring only)',
    duration: '₹70,788.20/yr incl. 18% GST · ₹0 setup',
    monthlyInfra: '₹12k infra + ₹12k CA/VAPT + ₹60k draw',
    cacAssumption: '₹10k / hotel (geometric ~16.36 eff. mo vs 18)',
    bepProps: 'BEP 27 · 30% @ 70 · 35% @ 97',
    year1Estimate: '₹21,067.03/mo @ 35 (12.04%)',
  },
  {
    model: 'Track 4: Min Annual Price Floor @ 35 hotels',
    duration: 'Target margin floor (recurring only, ex-GST)',
    monthlyInfra: '₹12k infra + ₹12k CA/VAPT + ₹60k draw',
    cacAssumption: '₹10k / hotel (geometric ~16.36 eff. mo vs 18)',
    bepProps: '30% = ₹86,070/yr · 35% = ₹97,920/yr ex-GST',
    year1Estimate: 'With setup: ₹82,640 / ₹95,470 ex-GST',
  },
];
