/**
 * AtithiOps — Canonical Wave 0–6 Screen Registry & Universal 17-State Matrix
 *
 * Single source of truth for screen coverage across canonical waves W0–W6.
 * Status reflects actual repository implementation — zero inflated claims:
 *   - API_READY:        Backed by a verified route in server/index.ts
 *   - SPEC_TAB_PREVIEW: Previewed inside an existing React tab or the lazy Screens Workbench (in-memory preview only)
 *   - WIREFRAME_SPEC:   Specified in domain/wireframe documentation without a live routed page
 *   - MISSING:          Not yet built in routed UI or live API (derive live via getScreenRegistrySummary())
 */

export type ScreenWave = 'W0' | 'W1' | 'W2' | 'W3' | 'W4' | 'W5' | 'W6';
export type ScreenPriority = 'P0' | 'P1' | 'P2';
export type ScreenStatus = 'WIREFRAME_SPEC' | 'SPEC_TAB_PREVIEW' | 'API_READY' | 'MISSING';

export interface ScreenRegistryEntry {
  id: string;
  wave: ScreenWave;
  module: string;
  priority: ScreenPriority;
  title: string;
  status: ScreenStatus;
  apiRefs?: string[];
}

export interface UniversalStateSpec {
  id:
    | 'empty'
    | 'loading'
    | 'error-500'
    | 'offline'
    | '401-unauth'
    | '403-forbidden'
    | '409-conflict'
    | '429-rate-limited'
    | '503-maintenance'
    | 'stale-data'
    | 'partial-success'
    | 'session-expiry-with-draft'
    | 'prepaid-exhausted-mid-flow'
    | 'document-expired-block'
    | 'success-toast'
    | 'zero-results-search'
    | 'otp-cooldown';
  label: string;
  trigger: string;
  requiredBehavior: string;
}

export const UNIVERSAL_17_STATES: readonly UniversalStateSpec[] = [
  { id: 'empty', label: 'Empty State', trigger: 'No records exist yet for tenant/view', requiredBehavior: 'Explain next action with primary CTA; never render blank canvas or fake sample totals.' },
  { id: 'loading', label: 'Loading', trigger: 'Async request or transition in flight', requiredBehavior: 'Accessible skeleton/spinner preserving layout stability; disable duplicate mutation submits.' },
  { id: 'error-500', label: 'Server Error (500)', trigger: 'Unhandled server error or safe-integer overflow', requiredBehavior: 'Show safe reference ID and retry button; never leak SQL, stack traces, or secrets.' },
  { id: 'offline', label: 'Offline', trigger: 'navigator.onLine === false or network failure', requiredBehavior: 'Queue read-only/QR draft safely where permitted; block financial commits fail-closed.' },
  { id: '401-unauth', label: 'Unauthenticated (401)', trigger: 'Missing, expired, or invalid session/signature', requiredBehavior: 'Prompt re-authentication without discarding unsaved local form draft.' },
  { id: '403-forbidden', label: 'Forbidden (403)', trigger: 'RBAC role mismatch or cross-tenant access attempt', requiredBehavior: 'Show clear permission boundary message; hide privileged controls and log audit event.' },
  { id: '409-conflict', label: 'Conflict (409)', trigger: 'Duplicate QR jti, idempotency conflict, or row_version mismatch', requiredBehavior: 'Explain concurrent update/replay cleanly and offer state refresh.' },
  { id: '429-rate-limited', label: 'Rate Limited (429)', trigger: 'Burst requests or repeated OTP/scan retries', requiredBehavior: 'Respect Retry-After countdown and prevent rapid double-taps.' },
  { id: '503-maintenance', label: 'Service Unavailable (503)', trigger: 'Fail-closed missing secret, DB unreachable, or maintenance', requiredBehavior: 'Fail closed clearly; pause payouts/webhooks without returning fake 200 success.' },
  { id: 'stale-data', label: 'Stale Data', trigger: 'Snapshot older than TTL or superseded by newer event', requiredBehavior: 'Display last-synced timestamp badge and inline Refresh control.' },
  { id: 'partial-success', label: 'Partial Success', trigger: 'Batch operation succeeds for some rows and fails for others', requiredBehavior: 'Itemize succeeded vs failed/quarantined IDs with safe per-row retry guidance.' },
  { id: 'session-expiry-with-draft', label: 'Session Expiry With Draft', trigger: 'JWT/session expires mid-form before submit', requiredBehavior: 'Keep non-sensitive draft state in memory while prompting sign-in to resume.' },
  { id: 'prepaid-exhausted-mid-flow', label: 'Prepaid Exhausted Mid-Flow', trigger: 'Buyer booking credit is insufficient to confirm a reservation', requiredBehavior: 'Block reservation atomically at DB boundary and direct the buyer to Operations for booking credit.' },
  { id: 'document-expired-block', label: 'Document Expired Block', trigger: 'Mandatory KYC/licence/FSSAI/excise document expired', requiredBehavior: 'Hard-block shift dispatch/settlement until renewed document is server-verified.' },
  { id: 'success-toast', label: 'Success Confirmation', trigger: 'Server-confirmed write committed', requiredBehavior: 'Show non-blocking role=status toast with exact server-confirmed reference.' },
  { id: 'zero-results-search', label: 'Zero Results Search', trigger: 'Active filter/search returns 0 rows', requiredBehavior: 'Differentiate from empty dataset and provide one-click Reset Filters.' },
  { id: 'otp-cooldown', label: 'OTP Cooldown', trigger: 'OTP requested within resend cooldown window', requiredBehavior: 'Show remaining countdown timer and disable resend until timer reaches 0.' },
] as const;

export const SCREEN_REGISTRY: readonly ScreenRegistryEntry[] = [
  // W0 — System Shells, Auth & Design System (X-01..X-04, A1–A4, DS-X01..X24)
  { id: 'X-01', wave: 'W0', module: 'shell', priority: 'P0', title: 'App Shell & Top Navigation', status: 'API_READY', apiRefs: ['GET /api/wave-r/shell-context'] },
  { id: 'X-02', wave: 'W0', module: 'shell', priority: 'P0', title: 'Global Error Boundary & 500 Recovery', status: 'API_READY', apiRefs: ['POST /api/wave-r/client-errors', 'GET /api/wave-r/client-errors'] },
  { id: 'X-03', wave: 'W0', module: 'shell', priority: 'P1', title: 'System Maintenance & 503 Gate', status: 'API_READY', apiRefs: ['GET /api/health', 'GET /api/wave-r/health-gate'] },
  { id: 'X-04', wave: 'W0', module: 'shell', priority: 'P1', title: 'Offline Banner & Sync Queue Status', status: 'API_READY', apiRefs: ['GET /api/wave-r/offline-queue-status'] },

  { id: 'A1', wave: 'W0', module: 'auth', priority: 'P0', title: 'Sign-In (Phone OTP / Email — Sandbox)', status: 'API_READY', apiRefs: ['POST /api/wave-r/auth/otp-request'] },
  { id: 'A2', wave: 'W0', module: 'auth', priority: 'P0', title: 'OTP Verification & Cooldown Screen', status: 'API_READY', apiRefs: ['POST /api/wave-r/auth/otp-verify'] },
  { id: 'A3', wave: 'W0', module: 'auth', priority: 'P0', title: 'Role & Tenant Context Switcher', status: 'API_READY', apiRefs: ['GET /api/wave-r/auth/contexts', 'POST /api/wave-r/auth/switch-context'] },
  { id: 'A4', wave: 'W0', module: 'auth', priority: 'P1', title: 'Session Expiry Re-Auth Modal (Draft Safe)', status: 'API_READY', apiRefs: ['GET /api/wave-r/auth/session-status', 'POST /api/wave-r/auth/reauth-ping'] },

  { id: 'DS-X01', wave: 'W0', module: 'design-system', priority: 'P0', title: 'Color & Contrast Token Spec', status: 'SPEC_TAB_PREVIEW' },
  { id: 'DS-X02', wave: 'W0', module: 'design-system', priority: 'P0', title: 'Typography Scale & Tabular Numerals', status: 'SPEC_TAB_PREVIEW' },
  { id: 'DS-X03', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Spacing, Grid & Responsive Breakpoints', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X04', wave: 'W0', module: 'design-system', priority: 'P0', title: 'Button & Touch-Target (44px) Matrix', status: 'SPEC_TAB_PREVIEW' },
  { id: 'DS-X05', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Form Controls & Inline Validation', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X06', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Table & Mobile Card Fallback Pattern', status: 'SPEC_TAB_PREVIEW' },
  { id: 'DS-X07', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Status Badges & Severity Palette', status: 'SPEC_TAB_PREVIEW' },
  { id: 'DS-X08', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Universal Empty State Pattern', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X09', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Universal Loading Skeleton Pattern', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X10', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Error 500 Safe-ID Callout', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X11', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Offline Mode Banner', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X12', wave: 'W0', module: 'design-system', priority: 'P1', title: '401 Unauthenticated Gate', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X13', wave: 'W0', module: 'design-system', priority: 'P1', title: '403 Forbidden Boundary Card', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X14', wave: 'W0', module: 'design-system', priority: 'P1', title: '409 Conflict / Replay Resolver', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X15', wave: 'W0', module: 'design-system', priority: 'P2', title: '429 Rate-Limit Countdown Banner', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X16', wave: 'W0', module: 'design-system', priority: 'P1', title: '503 Maintenance / Fail-Closed Card', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X17', wave: 'W0', module: 'design-system', priority: 'P2', title: 'Stale-Data Timestamp Indicator', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X18', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Partial-Success Batch Report Panel', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X19', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Session-Expiry Draft Preservation Bar', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X20', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Prepaid Exhausted Mid-Flow Blocker', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X21', wave: 'W0', module: 'design-system', priority: 'P1', title: 'Document Expired Hard-Block Card', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X22', wave: 'W0', module: 'design-system', priority: 'P2', title: 'Success Toast (role=status)', status: 'SPEC_TAB_PREVIEW' },
  { id: 'DS-X23', wave: 'W0', module: 'design-system', priority: 'P2', title: 'Zero-Results Search Reset Card', status: 'WIREFRAME_SPEC' },
  { id: 'DS-X24', wave: 'W0', module: 'design-system', priority: 'P1', title: 'OTP Cooldown Timer Primitive', status: 'WIREFRAME_SPEC' },

  // W1 — Operator / Admin Core & System Ops (O-00..O-09, O1–O3)
  { id: 'O-00', wave: 'W1', module: 'operator-admin', priority: 'P0', title: 'Operator Console Home & KPIs', status: 'API_READY', apiRefs: ['GET /api/v1/pilot-ops/command-centre/summary'] },
  { id: 'O-01', wave: 'W1', module: 'operator-admin', priority: 'P0', title: 'Tenant Summary (read-only PG16 — provisioning pending)', status: 'API_READY', apiRefs: ['GET /api/v1/readiness-views/admin/tenant-summary'] },
  { id: 'O-02', wave: 'W1', module: 'operator-admin', priority: 'P0', title: 'Active Shift Roster & Open Alert Counts (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-views/admin/live-roster'] },
  { id: 'O-03', wave: 'W1', module: 'operator-admin', priority: 'P0', title: 'Owner Red-Flag Playbook (RF-01..RF-06)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/owner-red-flag-playbook', 'POST /api/v1/ops-engine/owner-red-flag-playbook', 'PATCH /api/v1/ops-engine/owner-red-flag-playbook/:id'] },
  { id: 'O-04', wave: 'W1', module: 'operator-admin', priority: 'P1', title: 'Operational Risk Counts & DB Invariants (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-views/admin/fraud-monitor'] },
  { id: 'O-05', wave: 'W1', module: 'operator-admin', priority: 'P1', title: 'Safety & SOS Incident Queue', status: 'API_READY', apiRefs: ['GET /api/v1/trust/incidents', 'POST /api/v1/trust/incidents', 'GET /api/v1/trust/sos'] },
  { id: 'O-06', wave: 'W1', module: 'operator-admin', priority: 'P1', title: 'Pricing Floor Override Sign-Off', status: 'API_READY', apiRefs: ['POST /api/overrides/sign'] },
  { id: 'O-07', wave: 'W1', module: 'operator-admin', priority: 'P1', title: 'Audit Evidence & Defect Register', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/audit-evidence-register', 'POST /api/v1/ops-engine/audit-evidence-register', 'PATCH /api/v1/ops-engine/audit-evidence-register/:id'] },
  { id: 'O-08', wave: 'W1', module: 'operator-admin', priority: 'P2', title: 'Pilot Readiness & Stage A Checklist', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/pilot-readiness-checklist', 'POST /api/v1/ops-engine/pilot-readiness-checklist', 'PATCH /api/v1/ops-engine/pilot-readiness-checklist/:id'] },
  { id: 'O-09', wave: 'W1', module: 'operator-admin', priority: 'P2', title: 'Handover Manifest Counts (read-only — ZIP & runbook export pending)', status: 'API_READY', apiRefs: ['GET /api/v1/final-views/admin/handover-manifest'] },

  { id: 'O1', wave: 'W1', module: 'ops-runtime', priority: 'P0', title: 'API & Database Health Readiness', status: 'API_READY', apiRefs: ['GET /api/health'] },
  { id: 'O2', wave: 'W1', module: 'ops-runtime', priority: 'P0', title: 'Webhook Ingestion & Replay Inspector', status: 'API_READY', apiRefs: ['POST /api/webhooks/razorpay'] },
  { id: 'O3', wave: 'W1', module: 'ops-runtime', priority: 'P0', title: 'Payout Reconciliation Console', status: 'API_READY', apiRefs: ['GET /api/payouts/reconcile', 'POST /api/payouts/claim'] },

  // W2 — Buyer / Hotel Portal & Event Booking (B-00..B-05, B1–B12)
  { id: 'B-00', wave: 'W2', module: 'buyer-onboarding', priority: 'P0', title: 'Hotel/Venue Onboarding Profile & Plan Tier (PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/onboarding/profile', 'PUT /api/v1/onboarding/profile'] },
  { id: 'B-01', wave: 'W2', module: 'buyer-onboarding', priority: 'P0', title: 'Venue Coarse Zone & Radius Config (raw GPS not stored)', status: 'API_READY', apiRefs: ['GET /api/v1/onboarding/venues', 'POST /api/v1/onboarding/venues', 'PATCH /api/v1/onboarding/venues/:id'] },
  { id: 'B-02', wave: 'W2', module: 'buyer-onboarding', priority: 'P1', title: 'Basement Gate QR Binding Setup', status: 'API_READY', apiRefs: ['POST /api/qr/mint'] },
  { id: 'B-03', wave: 'W2', module: 'buyer-onboarding', priority: 'P1', title: 'Manager Delegation & RBAC Invite (PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/core-ops/buyer-delegations', 'POST /api/v1/core-ops/buyer-delegations', 'PATCH /api/v1/core-ops/buyer-delegations/:id'] },
  { id: 'B-04', wave: 'W2', module: 'buyer-onboarding', priority: 'P1', title: 'Billing Profile Metadata (live GSTIN verification pending)', status: 'API_READY', apiRefs: ['GET /api/v1/onboarding/profile', 'PUT /api/v1/onboarding/profile'] },
  { id: 'B-05', wave: 'W2', module: 'buyer-onboarding', priority: 'P2', title: 'Buyer Walkthrough Checklist (manual checklist records)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/buyer-walkthrough-checklist', 'POST /api/v1/ops-engine/buyer-walkthrough-checklist', 'PATCH /api/v1/ops-engine/buyer-walkthrough-checklist/:id'] },

  { id: 'B1', wave: 'W2', module: 'buyer-portal', priority: 'P0', title: 'Buyer Dashboard & Upcoming Banquets (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/portals/buyer/banquets'] },
  { id: 'B2', wave: 'W2', module: 'buyer-portal', priority: 'P0', title: 'Create Event & Staffing Requirement (PG16)', status: 'API_READY', apiRefs: ['POST /api/v1/core-ops/bookings'] },
  { id: 'B3', wave: 'W2', module: 'buyer-portal', priority: 'P0', title: 'Hospitality Role Catalog (reference — live selector pending)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/hospitality-role-catalog', 'POST /api/v1/ops-engine/hospitality-role-catalog', 'PATCH /api/v1/ops-engine/hospitality-role-catalog/:id'] },
  { id: 'B4', wave: 'W2', module: 'buyer-portal', priority: 'P0', title: 'Booking Roster Fill Status (read-only PG16 aggregate)', status: 'API_READY', apiRefs: ['GET /api/v1/portals/buyer/fill-status'] },
  { id: 'B5', wave: 'W2', module: 'buyer-portal', priority: 'P0', title: 'Gate QR Mint & Rotation Panel', status: 'API_READY', apiRefs: ['POST /api/qr/mint'] },
  { id: 'B6', wave: 'W2', module: 'buyer-portal', priority: 'P0', title: 'Append-only Shift Close Record (headcount lock pending live attendance feed)', status: 'API_READY', apiRefs: ['GET /api/v1/pilot-ops/shift-closes', 'POST /api/v1/pilot-ops/shift-closes'] },
  { id: 'B7', wave: 'W2', module: 'buyer-portal', priority: 'P1', title: 'Overtime / Break Adjustment Approval (PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/core-ops/overtime', 'POST /api/v1/core-ops/overtime', 'PATCH /api/v1/core-ops/overtime/:id'] },
  { id: 'B8', wave: 'W2', module: 'buyer-portal', priority: 'P1', title: 'Pending v2 Correction Flow (Maker-Checker PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/core-ops/corrections', 'POST /api/v1/core-ops/corrections', 'PATCH /api/v1/core-ops/corrections/:id'] },
  { id: 'B9', wave: 'W2', module: 'buyer-portal', priority: 'P1', title: 'Event Quote Cost Summary (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-views/buyer/event-quotes'] },
  { id: 'B10', wave: 'W2', module: 'buyer-portal', priority: 'P1', title: 'GST Invoice Archive (Tally export pending)', status: 'API_READY', apiRefs: ['GET /api/v1/commercial/invoices', 'POST /api/v1/commercial/invoices', 'GET /api/v1/commercial/adjustment-notes'] },
  { id: 'B11', wave: 'W2', module: 'buyer-portal', priority: 'P2', title: 'Agency Operational Metrics (read-only quote/assignment/dispute metrics)', status: 'API_READY', apiRefs: ['GET /api/v1/portals/buyer/agency-reliability'] },
  { id: 'B12', wave: 'W2', module: 'buyer-portal', priority: 'P2', title: 'Repeat-Event Template Library', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/repeat-event-templates', 'POST /api/v1/ops-engine/repeat-event-templates', 'PATCH /api/v1/ops-engine/repeat-event-templates/:id'] },
  { id: 'B13', wave: 'W2', module: 'buyer-portal', priority: 'P0', title: 'Supervisor Muster Mode (Committed vs Arrived vs Shortfall)', status: 'API_READY', apiRefs: ['GET /api/v1/pilot-ops/shift-alerts', 'PATCH /api/v1/pilot-ops/shift-alerts/:id', 'GET /api/v1/pilot-ops/standby-pool'] },

  // W3 — Worker Portal & Masked Shift Chat (W-00..W-08, C-01)
  { id: 'W-00', wave: 'W3', module: 'worker-portal', priority: 'P0', title: 'Worker Language Preference (EN / తె / हि — PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/onboarding/locale', 'PUT /api/v1/onboarding/locale'] },
  { id: 'W-01', wave: 'W3', module: 'worker-portal', priority: 'P0', title: 'Worker Shift Feed & Zero-Fee Lock (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/portals/worker/shifts'] },
  { id: 'W-02', wave: 'W3', module: 'worker-portal', priority: 'P0', title: 'Shift Detail (read-only PG16, coarse venue ref — no raw GPS)', status: 'API_READY', apiRefs: ['GET /api/v1/portals/worker/shifts/:assignmentId'] },
  { id: 'W-03', wave: 'W3', module: 'worker-portal', priority: 'P0', title: 'Worker Passport & Verified History', status: 'API_READY', apiRefs: ['GET /api/v1/trust/passport'] },
  { id: 'W-04', wave: 'W3', module: 'worker-portal', priority: 'P0', title: 'QR Check-In / Check-Out Scanner', status: 'API_READY', apiRefs: ['POST /api/qr/redeem', 'POST /api/qr/verify'] },
  { id: 'W-05', wave: 'W3', module: 'worker-portal', priority: 'P0', title: 'KYC Document Upload & Expiry Status', status: 'API_READY', apiRefs: ['GET /api/v1/pilot-ops/worker-kyc', 'POST /api/v1/pilot-ops/worker-kyc'] },
  { id: 'W-06', wave: 'W3', module: 'worker-portal', priority: 'P1', title: 'Bank / UPI DBT Payout Tracker (sandbox — live settlement pending)', status: 'API_READY', apiRefs: ['GET /api/wave-s/worker/payout-tracker'] },
  { id: 'W-07', wave: 'W3', module: 'worker-portal', priority: 'P1', title: 'Emergency SOS & Safety Check-In', status: 'API_READY', apiRefs: ['GET /api/v1/trust/sos', 'POST /api/v1/trust/sos', 'GET /api/v1/trust/incidents', 'POST /api/v1/trust/incidents'] },
  { id: 'W-08', wave: 'W3', module: 'worker-portal', priority: 'P2', title: 'Shift Count & Zero-Fee Summary (disbursement/FY TDS pending live RazorpayX/CA)', status: 'API_READY', apiRefs: ['GET /api/v1/portals/worker/earnings-summary'] },
  { id: 'W-09', wave: 'W3', module: 'worker-portal', priority: 'P1', title: 'Worker Rating / Punctuality Appeal & Fairness Review', status: 'API_READY', apiRefs: ['GET /api/v1/disputes/appeals', 'POST /api/v1/disputes/appeals', 'PATCH /api/v1/disputes/appeals/:id'] },
  { id: 'W-10', wave: 'W3', module: 'worker-portal', priority: 'P0', title: 'My Shift & 1-Tap Running Late / SOS Swap (EN / తె / हि)', status: 'API_READY', apiRefs: ['GET /api/v1/pilot-ops/shift-alerts', 'POST /api/v1/pilot-ops/shift-alerts'] },

  { id: 'C-01', wave: 'W3', module: 'shift-comms', priority: 'P0', title: 'Masked In-Shift Chat (Contact-Leak DLP)', status: 'API_READY', apiRefs: ['POST /api/chat/sanitize', 'POST /api/chat/messages'] },

  // W4 — Agency Portal & Field Operations (A-00..A-03, C1–C9)
  { id: 'A-00', wave: 'W4', module: 'agency-onboarding', priority: 'P0', title: 'Agency Onboarding Profile & Eligibility Metadata (PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/onboarding/profile', 'PUT /api/v1/onboarding/profile'] },
  { id: 'A-01', wave: 'W4', module: 'agency-onboarding', priority: 'P0', title: 'Compliance Docs Vault (read-only — PAN/binary KYC pending)', status: 'API_READY', apiRefs: ['GET /api/v1/marketplace/compliance-docs', 'POST /api/v1/marketplace/compliance-docs', 'GET /api/v1/readiness-views/agency/compliance-vault'] },
  { id: 'A-02', wave: 'W4', module: 'agency-onboarding', priority: 'P1', title: 'Worker Roster Bulk Import (Masked CSV PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/core-ops/roster-imports', 'POST /api/v1/core-ops/roster-imports'] },
  { id: 'A-03', wave: 'W4', module: 'agency-onboarding', priority: 'P1', title: 'Specialist Licence Metadata Vault (masked refs — binary docs pending)', status: 'API_READY', apiRefs: ['GET /api/v1/onboarding/specialist-licences', 'POST /api/v1/onboarding/specialist-licences'] },

  { id: 'C1', wave: 'W4', module: 'agency-portal', priority: 'P0', title: 'Agency Active Bookings (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/portals/agency/bookings'] },
  { id: 'C2', wave: 'W4', module: 'agency-portal', priority: 'P0', title: 'Accept Event & Assign Roster Seats', status: 'API_READY', apiRefs: ['GET /api/v1/marketplace/quotes', 'POST /api/v1/marketplace/quotes', 'POST /api/v1/marketplace/quotes/:id/accept', 'GET /api/v1/marketplace/assignments', 'POST /api/v1/marketplace/assignments', 'POST /api/v1/marketplace/assignments/:id/release'] },
  { id: 'C3', wave: 'W4', module: 'agency-portal', priority: 'P0', title: 'Gate QR Verification & Redeem Console', status: 'API_READY', apiRefs: ['POST /api/qr/redeem', 'POST /api/qr/verify'] },
  { id: 'C4', wave: 'W4', module: 'agency-portal', priority: 'P1', title: 'Standby Bench & Active Claims (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/marketplace/standby-claims', 'POST /api/v1/marketplace/standby-claims', 'POST /api/v1/marketplace/standby-claims/:id/release', 'GET /api/v1/readiness-views/agency/standby-bench'] },
  { id: 'C5', wave: 'W4', module: 'agency-portal', priority: 'P1', title: 'Agency Attendance Alerts Queue (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-views/agency/attendance-alerts'] },
  { id: 'C6', wave: 'W4', module: 'agency-portal', priority: 'P1', title: 'Pre-Settlement Fraud Gate Review', status: 'API_READY', apiRefs: ['POST /api/settlements/evaluate'] },
  { id: 'C7', wave: 'W4', module: 'agency-portal', priority: 'P1', title: 'Agency Payout Ledger (read-only — UTR statements pending RazorpayX)', status: 'API_READY', apiRefs: ['GET /api/v1/final-views/agency/payout-ledger'] },
  { id: 'C8', wave: 'W4', module: 'agency-portal', priority: 'P2', title: 'Repeat Property Quote Metrics (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/portals/agency/repeat-metrics'] },
  { id: 'C9', wave: 'W4', module: 'agency-portal', priority: 'P2', title: 'Agency Staff & Supervisor Permissions (PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/core-ops/agency-permissions', 'POST /api/v1/core-ops/agency-permissions', 'PATCH /api/v1/core-ops/agency-permissions/:id'] },
  { id: 'C10', wave: 'W4', module: 'agency-portal', priority: 'P1', title: 'Agency WhatsApp Roster Blast & Shift Confirmation Tracker (sandbox queued)', status: 'API_READY', apiRefs: ['GET /api/wave-s/agency/roster-blasts', 'POST /api/wave-s/agency/roster-blasts', 'POST /api/wave-s/agency/roster-blasts/:id/respond'] },

  // W5 — Finance, Settlements, Disputes & Sponsor Wallets (E-01..E-11, E1–E6, D1–D5, F3–F4)
  { id: 'E-01', wave: 'W5', module: 'finance-core', priority: 'P0', title: 'GST Invoice Totals Summary (read-only PG16 aggregate)', status: 'API_READY', apiRefs: ['GET /api/v1/finance-reports/trial-balance'] },
  { id: 'E-02', wave: 'W5', module: 'finance-core', priority: 'P0', title: 'Invoice Schedule by FY Month (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/finance-reports/deferred-schedule'] },
  { id: 'E-03', wave: 'W5', module: 'finance-core', priority: 'P0', title: 'GST / SAC Tax Breakdown (TDS/TCS rates pending signed CA confirmation)', status: 'API_READY', apiRefs: ['GET /api/v1/finance-reports/tax-breakdown'] },
  { id: 'E-04', wave: 'W5', module: 'finance-core', priority: 'P0', title: 'Payout Outbox & Lease Queue', status: 'API_READY', apiRefs: ['POST /api/payouts/claim', 'GET /api/payouts/reconcile'] },
  { id: 'E-05', wave: 'W5', module: 'finance-core', priority: 'P0', title: 'Reversals & Quarantine Resolution', status: 'API_READY', apiRefs: ['POST /api/webhooks/razorpay', 'GET /api/payouts/reconcile'] },
  { id: 'E-06', wave: 'W5', module: 'finance-core', priority: 'P1', title: 'Dead-Letter Outbox Review (read-only; live RazorpayX pending)', status: 'API_READY', apiRefs: ['GET /api/v1/finance-reports/dead-letter-review'] },
  { id: 'E-07', wave: 'W5', module: 'finance-core', priority: 'P1', title: 'Commercial Solver Totals (read-only PG16 — ₹0 worker fee)', status: 'API_READY', apiRefs: ['GET /api/v1/final-views/admin/commercial-solver'] },
  { id: 'E-08', wave: 'W5', module: 'finance-core', priority: 'P1', title: 'UTR Reconciliation Counts (read-only — bank feed pending RazorpayX)', status: 'API_READY', apiRefs: ['GET /api/v1/final-views/admin/utr-reconciliation'] },
  { id: 'E-09', wave: 'W5', module: 'finance-core', priority: 'P1', title: 'Credit & Debit Note Issuance (refunds pending live PG)', status: 'API_READY', apiRefs: ['GET /api/v1/commercial/adjustment-notes', 'POST /api/v1/commercial/adjustment-notes'] },
  { id: 'E-10', wave: 'W5', module: 'finance-core', priority: 'P2', title: 'Monthly Close Summary (read-only — CA export pending)', status: 'API_READY', apiRefs: ['GET /api/v1/readiness-views/admin/monthly-close'] },
  { id: 'E-11', wave: 'W5', module: 'finance-core', priority: 'P2', title: 'Commercial Position & Dispute Exposure View (no live bank feed)', status: 'API_READY', apiRefs: ['GET /api/v1/finance-reports/cashflow-reserve'] },

  { id: 'E1', wave: 'W5', module: 'settlement-ops', priority: 'P0', title: 'Pre-Settlement Fraud Gate Evaluator', status: 'API_READY', apiRefs: ['POST /api/settlements/evaluate'] },
  { id: 'E2', wave: 'W5', module: 'settlement-ops', priority: 'P0', title: 'Server-Side KYC Hash Verification View', status: 'API_READY', apiRefs: ['POST /api/settlements/evaluate'] },
  { id: 'E3', wave: 'W5', module: 'settlement-ops', priority: 'P1', title: 'Three-Way Match Exception Viewer (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/final-views/admin/three-way-match'] },
  { id: 'E4', wave: 'W5', module: 'settlement-ops', priority: 'P1', title: 'Signed Floor Override Audit Trail', status: 'API_READY', apiRefs: ['POST /api/overrides/sign'] },
  { id: 'E5', wave: 'W5', module: 'settlement-ops', priority: 'P1', title: 'DBT Batch Readiness Counts (read-only — RazorpayX release pending)', status: 'API_READY', apiRefs: ['GET /api/v1/final-views/admin/batch-readiness'] },
  { id: 'E6', wave: 'W5', module: 'settlement-ops', priority: 'P2', title: 'Webhook Signature Failure Log', status: 'API_READY', apiRefs: ['POST /api/webhooks/razorpay'] },
  { id: 'E12', wave: 'W5', module: 'settlement-ops', priority: 'P1', title: 'Event Revenue & Dispute Recovery Split (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/finance-reports/event-profitability'] },

  { id: 'D1', wave: 'W5', module: 'disputes', priority: 'P1', title: 'Dispute Intake & Evidence Hash Log (self-asserted SHA-256 metadata)', status: 'API_READY', apiRefs: ['GET /api/v1/disputes/cases', 'POST /api/v1/disputes/cases', 'PATCH /api/v1/disputes/cases/:id', 'GET /api/v1/disputes/cases/:id/events'] },
  { id: 'D2', wave: 'W5', module: 'disputes', priority: 'P1', title: 'Zero-Fee Recovery Disqualifier Check', status: 'API_READY', apiRefs: ['GET /api/v1/disputes/cases/:id/split', 'PATCH /api/v1/disputes/cases/:id'] },
  { id: 'D3', wave: 'W5', module: 'disputes', priority: 'P1', title: '55/45 Recovery Split Calculator', status: 'API_READY', apiRefs: ['GET /api/v1/disputes/cases/:id/split'] },
  { id: 'D4', wave: 'W5', module: 'disputes', priority: 'P2', title: 'Arbitration & SLA Escalation Queue', status: 'API_READY', apiRefs: ['GET /api/v1/disputes/cases', 'PATCH /api/v1/disputes/cases/:id'] },
  { id: 'D5', wave: 'W5', module: 'disputes', priority: 'P2', title: 'Closed Dispute History (filtered view of closed cases)', status: 'API_READY', apiRefs: ['GET /api/v1/disputes/cases', 'GET /api/v1/disputes/cases/:id/events'] },

  { id: 'F3', wave: 'W5', module: 'sponsor-wallets', priority: 'P1', title: 'Sponsor Wallet Balance & Reservation', status: 'API_READY', apiRefs: ['POST /api/sponsor/reservations'] },
  { id: 'F4', wave: 'W5', module: 'sponsor-wallets', priority: 'P1', title: 'Prepaid Trial / Pack-10 / Pack-25 Redemption', status: 'API_READY', apiRefs: ['POST /api/sponsor/reservations'] },

  // W6 — Governance, Legal/DPDP, Alerts, Integrations, Jobs & Marketplace Gate (M1–M4, G1–G5, N2, L1–L3, I2–I3, J1–J2)
  { id: 'M1', wave: 'W6', module: 'marketplace-gate', priority: 'P2', title: 'Marketplace Readiness Gate Counts (read-only PG16)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/stage-c-gate-tracker', 'POST /api/v1/ops-engine/stage-c-gate-tracker', 'PATCH /api/v1/ops-engine/stage-c-gate-tracker/:id', 'GET /api/v1/readiness-views/admin/marketplace-gates'] },
  { id: 'M2', wave: 'W6', module: 'marketplace-gate', priority: 'P2', title: 'Multi-Hotel Bidding Discovery (city-launch gated)', status: 'API_READY', apiRefs: ['GET /api/wave-s/marketplace/bidding-discovery'] },
  { id: 'M3', wave: 'W6', module: 'marketplace-gate', priority: 'P2', title: 'Dynamic Supply Density Heatmap (k-anonymized coarse zones)', status: 'API_READY', apiRefs: ['GET /api/wave-s/marketplace/supply-density'] },
  { id: 'M4', wave: 'W6', module: 'marketplace-gate', priority: 'P2', title: 'ECO Principal-vs-Agent Gate Summary (CA opinion pending)', status: 'API_READY', apiRefs: ['GET /api/v1/readiness-views/admin/eco-compliance'] },

  { id: 'G1', wave: 'W6', module: 'governance', priority: 'P0', title: 'RBAC Matrix Reference Register (manual register)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/rbac-matrix-register', 'POST /api/v1/ops-engine/rbac-matrix-register', 'PATCH /api/v1/ops-engine/rbac-matrix-register/:id'] },
  { id: 'G2', wave: 'W6', module: 'governance', priority: 'P0', title: 'RLS Policy Audit Register (manual register — automated checks run in CI)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/rls-audit-register', 'POST /api/v1/ops-engine/rls-audit-register', 'PATCH /api/v1/ops-engine/rls-audit-register/:id'] },
  { id: 'G3', wave: 'W6', module: 'governance', priority: 'P1', title: 'Immutable Audit Log Explorer', status: 'API_READY', apiRefs: ['GET /api/v1/marketplace/audit-log'] },
  { id: 'G4', wave: 'W6', module: 'governance', priority: 'P1', title: 'Key Rotation & Secrets Readiness Checklist', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/key-rotation-checklist', 'POST /api/v1/ops-engine/key-rotation-checklist', 'PATCH /api/v1/ops-engine/key-rotation-checklist/:id'] },
  { id: 'G5', wave: 'W6', module: 'governance', priority: 'P2', title: 'Board Evidence Register (manual entries — not a live ledger)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/board-evidence-snapshots', 'POST /api/v1/ops-engine/board-evidence-snapshots', 'PATCH /api/v1/ops-engine/board-evidence-snapshots/:id'] },

  { id: 'N2', wave: 'W6', module: 'notifications', priority: 'P1', title: 'Notification Templates & Outbox Queue (live WhatsApp dispatch pending)', status: 'API_READY', apiRefs: ['GET /api/v1/governance/templates', 'POST /api/v1/governance/templates', 'GET /api/v1/governance/outbox', 'POST /api/v1/governance/outbox', 'POST /api/v1/governance/outbox/claim'] },

  { id: 'L1', wave: 'W6', module: 'legal-dpdp', priority: 'P0', title: 'DPDP Rule 3 Privacy Notice & Consent', status: 'API_READY', apiRefs: ['GET /api/v1/pilot-ops/dpdp-consents', 'POST /api/v1/pilot-ops/dpdp-consents'] },
  { id: 'L2', wave: 'W6', module: 'legal-dpdp', priority: 'P1', title: 'DPDP Rule 14 Request & Hold Queue (export manifest & dry-run — automated erasure pending)', status: 'API_READY', apiRefs: ['GET /api/wave-s/dpdp/requests/:id/export-bundle', 'POST /api/wave-s/dpdp/requests/:id/erasure-dry-run'] },
  { id: 'L3', wave: 'W6', module: 'legal-dpdp', priority: 'P1', title: 'Statutory Compliance Summary (read-only PG16 — external CA/legal review pending)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-views/admin/statutory-register'] },

  { id: 'I2', wave: 'W6', module: 'integrations', priority: 'P1', title: 'Razorpay / RazorpayX Sandbox Connector (read-only status)', status: 'API_READY', apiRefs: ['GET /api/wave-s/integrations/razorpay-sandbox', 'GET /api/wave-s/integrations/webhook-events'] },
  { id: 'I3', wave: 'W6', module: 'integrations', priority: 'P2', title: 'Tally-Compatible CSV Export (live API sync pending)', status: 'API_READY', apiRefs: ['GET /api/v1/day-one/accounting-export/invoices'] },

  { id: 'J1', wave: 'W6', module: 'jobs-handover', priority: 'P1', title: 'Backup & Restore Drill Verification Log', status: 'API_READY', apiRefs: ['GET /api/v1/ops-engine/backup-restore-drill-log', 'POST /api/v1/ops-engine/backup-restore-drill-log', 'PATCH /api/v1/ops-engine/backup-restore-drill-log/:id'] },
  { id: 'J2', wave: 'W6', module: 'jobs-handover', priority: 'P1', title: 'Pre-Prod Gate Summary (read-only PG16 — external sign-offs pending)', status: 'API_READY', apiRefs: ['GET /api/v1/ops-views/admin/preprod-gates'] },
] as const;

export interface ScreenCoverageSummary {
  total: number;
  byPriority: Record<ScreenPriority, number>;
  byStatus: Record<ScreenStatus, number>;
}

/**
 * Returns exact honest counts derived directly from `SCREEN_REGISTRY`.
 */
export function getScreenCoverageSummary(): ScreenCoverageSummary {
  const byPriority: Record<ScreenPriority, number> = { P0: 0, P1: 0, P2: 0 };
  const byStatus: Record<ScreenStatus, number> = {
    WIREFRAME_SPEC: 0,
    SPEC_TAB_PREVIEW: 0,
    API_READY: 0,
    MISSING: 0,
  };
  for (const entry of SCREEN_REGISTRY) {
    byPriority[entry.priority] += 1;
    byStatus[entry.status] += 1;
  }
  return {
    total: SCREEN_REGISTRY.length,
    byPriority,
    byStatus,
  };
}

export interface ScreenRegistrySummary {
  total: number;
  apiReady: number;
  specTabPreview: number;
  wireframeSpec: number;
  missing: number;
  designSystemCount: number;
  operationalTotal: number;
  apiReadyOperationalPct: number;
  lastWave: string;
}

/**
 * Single source of truth for registry totals & operational API readiness.
 * All numeric fields are computed dynamically from `SCREEN_REGISTRY`.
 */
export function getScreenRegistrySummary(): ScreenRegistrySummary {
  const coverage = getScreenCoverageSummary();
  const designSystemCount = SCREEN_REGISTRY.filter((e) => e.module === 'design-system').length;
  const operationalTotal = coverage.total - designSystemCount;
  const apiReady = coverage.byStatus.API_READY;
  const apiReadyOperationalPct =
    operationalTotal === 0 ? 0 : Math.round((apiReady / operationalTotal) * 1000) / 10;
  return {
    total: coverage.total,
    apiReady,
    specTabPreview: coverage.byStatus.SPEC_TAB_PREVIEW,
    wireframeSpec: coverage.byStatus.WIREFRAME_SPEC,
    missing: coverage.byStatus.MISSING,
    designSystemCount,
    operationalTotal,
    apiReadyOperationalPct,
    lastWave: 'V14.70',
  };
}
