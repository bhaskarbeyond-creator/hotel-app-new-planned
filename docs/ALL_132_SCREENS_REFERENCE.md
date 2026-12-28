# AtithiOps — Complete Product & Screen-by-Screen Reference (`100%` Coverage)

> **Certified Baseline:** `042b97e` (**`V3-03`**, **`CI #216` `3/3 GREEN`**) · Design system: **`ui-kit-v3.4.2-frozen @ f496821`** (`light-only`) · Token rollout: **`ui-token-rollout-v1.0-frozen @ 57dc727`**. Canonical screen inventory sourced from `src/data/screenRegistry.ts` (`132` total = `108` `API_READY` + `6` `SPEC_TAB_PREVIEW` + `18` `WIREFRAME_SPEC`, `0` missing).
> **RBAC Roles (Strict 4-Role Model):** Only `ADMIN`, `BUYER`, `AGENCY`, and `WORKER` exist in runtime auth/RBAC. There is **no** separate `FOUNDER` role — any historical `"Founder"` label maps directly to **`ADMIN`**.

## Executive Coverage Summary

| Metric | Count | Share | Notes |
|---|---:|---:|---|
| **Total Canonical Entries** | **`132`** | **100.0%** | **`0` missing screens** |
| **Design System Tokens / Patterns** | `24` | 18.2% | Pure UI tokens (no API required) |
| **Operational Screens** | `108` | 81.8% | Excluding Design System tokens |
| **`API_READY` (live PG16 + forced RLS)** | **`108`** | **81.8% of all (`100.0%` of operational)** | Certified live forced-RLS backend + CI tests |
| **`SPEC_TAB_PREVIEW`** | `6` | 4.5% | Pure Design System tokens (no API required) |
| **`WIREFRAME_SPEC`** | `18` | 13.6% | Pure Design System tokens (no API required) |
| **`MISSING`** | **`0`** | **0.0%** | **100% canonical screen coverage** |

---

## Product Catalog & Platform Matrix

| # | Product / Surface | Platform Type | Primary Users | Screens | `API_READY` | `SPEC_TAB_PREVIEW` | `WIREFRAME_SPEC` |
|---|---|---|---|---:|---:|---:|---:|
| 1 | **Core Platform Shell & Authentication** | Responsive Web + Mobile PWA (EN / తె / हि) | All roles (Admin, Buyer, Agency, Worker) | **8** | `8` | `0` | `0` |
| 2 | **Operator Command & Admin Console (AtithiOps HQ)** | Web (Desktop-first Operator Console; Responsive Tablet; `/admin` & `/hq` deep-link to `ADMIN` sign-in) | Platform Admin (`ADMIN`) / Ops Lead *(no `FOUNDER` role)* | **20** | `20` | `0` | `0` |
| 3 | **Hotel / Venue Buyer Product** | Responsive Web + Mobile PWA (Desktop planning + Mobile basement gate QR) | Hotel Banquet Manager / Procurement / Venue Supervisor | **19** | `19` | `0` | `0` |
| 4 | **Staffing Agency Product** | Responsive Web + Mobile PWA (Desktop roster + Mobile standby desk) | Hospitality Staffing Agency Owner / Supervisor | **14** | `14` | `0` | `0` |
| 5 | **Worker Product (₹0 Worker Fee Forever · Zero Wallet)** | Mobile PWA (Android-first, offline-capable queue, EN / తె / हि) | Banquet / Hospitality Shift Workers | **12** | `12` | `0` | `0` |
| 6 | **Finance, GST, Reconciliation & Settlement Ops** | Web (Desktop-first Finance & CA Console) | Admin / Finance / CA Reviewer | **20** | `20` | `0` | `0` |
| 7 | **Disputes, Recovery Split & Trust Engine** | Responsive Web + Mobile PWA | Admin / Buyer / Agency / Worker (appeals) | **5** | `5` | `0` | `0` |
| 8 | **Marketplace Gates, Compliance, DPDP & Notifications** | Web Console + Backend Worker / Queue | Admin / Legal / DPO / System | **8** | `8` | `0` | `0` |
| 9 | **External Integration Adapters** | Backend Adapter + Web Admin Config | System / Admin | **2** | `2` | `0` | `0` |
| 10 | **Design System Tokens & UX Patterns** | Shared Component Library (Web + Mobile PWA) | Product / Design / Engineering (No API required) | **24** | `0` | `6` | `18` |

---

## Screen-by-Screen Master Inventory (All `132` Entries)

### 1. Core Platform Shell & Authentication
- **Platform Type:** Responsive Web + Mobile PWA (EN / తె / हि)
- **Target Users:** All roles (Admin, Buyer, Agency, Worker)
- **Screen Count:** `8`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`X-01`** | App Shell & Top Navigation | Responsive Web + Mobile PWA | `W0` | `P0` | **`API_READY`** | Live caller role, tenant, unread notifications & health snapshot | `GET /api/wave-r/shell-context` |
| **`X-02`** | Global Error Boundary & 500 Recovery | Responsive Web + Mobile PWA | `W0` | `P0` | **`API_READY`** | Scrubbed client error logging (safe errorRef; ADMIN list) | `POST /api/wave-r/client-errors`, `GET /api/wave-r/client-errors` |
| **`X-03`** | System Maintenance & 503 Gate | Responsive Web + Mobile PWA | `W0` | `P1` | **`API_READY`** | Live DB readiness & maintenance 503 gate (zero secrets) | `GET /api/health`, `GET /api/wave-r/health-gate` |
| **`X-04`** | Offline Banner & Sync Queue Status | Responsive Web + Mobile PWA | `W0` | `P1` | **`API_READY`** | Live IndexedDB CLOCK_QR queue status + server sync policy | `GET /api/wave-r/offline-queue-status` |
| **`A1`** | Sign-In (Phone OTP / Email — Sandbox) | Responsive Web + Mobile PWA | `W0` | `P0` | **`API_READY`** | Masked OTP request with 60s cooldown & SHA-256 hash (sandbox notice) | `POST /api/wave-r/auth/otp-request` |
| **`A2`** | OTP Verification & Cooldown Screen | Responsive Web + Mobile PWA | `W0` | `P0` | **`API_READY`** | Constant-time OTP verify with expiry (410) & lockout (423) | `POST /api/wave-r/auth/otp-verify` |
| **`A3`** | Role & Tenant Context Switcher | Responsive Web + Mobile PWA | `W0` | `P0` | **`API_READY`** | Verified tenant & role context switcher (403 unassigned) | `GET /api/wave-r/auth/contexts`, `POST /api/wave-r/auth/switch-context` |
| **`A4`** | Session Expiry Re-Auth Modal (Draft Safe) | Responsive Web + Mobile PWA | `W0` | `P1` | **`API_READY`** | Token-free session metadata & draft-safe re-auth ping (bound to token exp) | `GET /api/wave-r/auth/session-status`, `POST /api/wave-r/auth/reauth-ping` |

### 2. Operator Command & Admin Console (AtithiOps HQ)
- **Platform Type:** Web (Desktop-first Operator Console; Responsive Tablet; `/admin` and `/hq` deep-link to `ADMIN` sign-in)
- **Target Users:** Platform Admin (`ADMIN`) / Ops Lead *(historical `"Founder"` references map to `ADMIN`; no separate `FOUNDER` role exists)*
- **Screen Count:** `20`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`O-00`** | Operator Console Home & KPIs | Web (Desktop-first) | `W1` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/pilot-ops/command-centre/summary` |
| **`O-01`** | Tenant Summary (read-only PG16 — provisioning pending) | Web (Desktop-first) | `W1` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/readiness-views/admin/tenant-summary` |
| **`O-02`** | Active Shift Roster & Open Alert Counts (read-only PG16) | Web (Desktop-first) | `W1` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/ops-views/admin/live-roster` |
| **`O-03`** | Owner Red-Flag Playbook (RF-01..RF-06) | Web (Desktop-first) | `W1` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/owner-red-flag-playbook`, `POST /api/v1/ops-engine/owner-red-flag-playbook`, `PATCH /api/v1/ops-engine/owner-red-flag-playbook/:id` |
| **`O-04`** | Operational Risk Counts & DB Invariants (read-only PG16) | Web (Desktop-first) | `W1` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/ops-views/admin/fraud-monitor` |
| **`O-05`** | Safety & SOS Incident Queue | Web (Desktop-first) | `W1` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Submit acknowledgement hash / trigger idempotent SOS event | `GET /api/v1/trust/incidents`, `POST /api/v1/trust/incidents`, `GET /api/v1/trust/sos` |
| **`O-06`** | Pricing Floor Override Sign-Off | Web (Desktop-first) | `W1` | `P1` | **`API_READY`** | Create/Submit record | `POST /api/overrides/sign` |
| **`O-07`** | Audit Evidence & Defect Register | Web (Desktop-first) | `W1` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/audit-evidence-register`, `POST /api/v1/ops-engine/audit-evidence-register`, `PATCH /api/v1/ops-engine/audit-evidence-register/:id` |
| **`O-08`** | Pilot Readiness & Stage A Checklist | Web (Desktop-first) | `W1` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/pilot-readiness-checklist`, `POST /api/v1/ops-engine/pilot-readiness-checklist`, `PATCH /api/v1/ops-engine/pilot-readiness-checklist/:id` |
| **`O-09`** | Handover Manifest Counts (read-only — ZIP & runbook export pending) | Web (Desktop-first) | `W1` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/final-views/admin/handover-manifest` |
| **`O1`** | API & Database Health Readiness | Web (Desktop-first) | `W1` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/health` |
| **`O2`** | Webhook Ingestion & Replay Inspector | Web (Desktop-first) | `W1` | `P0` | **`API_READY`** | Create/Submit record | `POST /api/webhooks/razorpay` |
| **`O3`** | Payout Reconciliation Console | Web (Desktop-first) | `W1` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record | `GET /api/payouts/reconcile`, `POST /api/payouts/claim` |
| **`G1`** | RBAC Matrix Reference Register (manual register) | Web (Desktop-first) | `W6` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/rbac-matrix-register`, `POST /api/v1/ops-engine/rbac-matrix-register`, `PATCH /api/v1/ops-engine/rbac-matrix-register/:id` |
| **`G2`** | RLS Policy Audit Register (manual register — automated checks run in CI) | Web (Desktop-first) | `W6` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/rls-audit-register`, `POST /api/v1/ops-engine/rls-audit-register`, `PATCH /api/v1/ops-engine/rls-audit-register/:id` |
| **`G3`** | Immutable Audit Log Explorer | Web (Desktop-first) | `W6` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/marketplace/audit-log` |
| **`G4`** | Key Rotation & Secrets Readiness Checklist | Web (Desktop-first) | `W6` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/key-rotation-checklist`, `POST /api/v1/ops-engine/key-rotation-checklist`, `PATCH /api/v1/ops-engine/key-rotation-checklist/:id` |
| **`G5`** | Board Evidence Register (manual entries — not a live ledger) | Web (Desktop-first) | `W6` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/board-evidence-snapshots`, `POST /api/v1/ops-engine/board-evidence-snapshots`, `PATCH /api/v1/ops-engine/board-evidence-snapshots/:id` |
| **`J1`** | Backup & Restore Drill Verification Log | Web (Desktop-first) | `W6` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/backup-restore-drill-log`, `POST /api/v1/ops-engine/backup-restore-drill-log`, `PATCH /api/v1/ops-engine/backup-restore-drill-log/:id` |
| **`J2`** | Pre-Prod Gate Summary (read-only PG16 — external sign-offs pending) | Web (Desktop-first) | `W6` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/ops-views/admin/preprod-gates` |

### 3. Hotel / Venue Buyer Product
- **Platform Type:** Responsive Web + Mobile PWA (Desktop planning + Mobile basement gate QR)
- **Target Users:** Hotel Banquet Manager / Procurement / Venue Supervisor
- **Screen Count:** `19`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`B-00`** | Hotel/Venue Onboarding Profile & Plan Tier (PG16) | Responsive Web + Mobile PWA | `W2` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Update/Transition (optimistic lock) | `GET /api/v1/onboarding/profile`, `PUT /api/v1/onboarding/profile` |
| **`B-01`** | Venue Coarse Zone & Radius Config (raw GPS not stored) | Responsive Web + Mobile PWA | `W2` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/onboarding/venues`, `POST /api/v1/onboarding/venues`, `PATCH /api/v1/onboarding/venues/:id` |
| **`B-02`** | Basement Gate QR Binding Setup | Mobile PWA + Web | `W2` | `P1` | **`API_READY`** | Create/Submit record; Mint / rotate / scan gate QR token | `POST /api/qr/mint` |
| **`B-03`** | Manager Delegation & RBAC Invite (PG16) | Responsive Web + Mobile PWA | `W2` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/core-ops/buyer-delegations`, `POST /api/v1/core-ops/buyer-delegations`, `PATCH /api/v1/core-ops/buyer-delegations/:id` |
| **`B-04`** | Billing Profile Metadata (live GSTIN verification pending) | Responsive Web + Mobile PWA | `W2` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Update/Transition (optimistic lock) | `GET /api/v1/onboarding/profile`, `PUT /api/v1/onboarding/profile` |
| **`B-05`** | Buyer Walkthrough Checklist (manual checklist records) | Responsive Web + Mobile PWA | `W2` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/buyer-walkthrough-checklist`, `POST /api/v1/ops-engine/buyer-walkthrough-checklist`, `PATCH /api/v1/ops-engine/buyer-walkthrough-checklist/:id` |
| **`B1`** | Buyer Dashboard & Upcoming Banquets (read-only PG16) | Responsive Web + Mobile PWA | `W2` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/portals/buyer/banquets` |
| **`B2`** | Create Event & Staffing Requirement (PG16) | Responsive Web + Mobile PWA | `W2` | `P0` | **`API_READY`** | Create/Submit record | `POST /api/v1/core-ops/bookings` |
| **`B3`** | Hospitality Role Catalog (reference — live selector pending) | Responsive Web + Mobile PWA | `W2` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/hospitality-role-catalog`, `POST /api/v1/ops-engine/hospitality-role-catalog`, `PATCH /api/v1/ops-engine/hospitality-role-catalog/:id` |
| **`B4`** | Booking Roster Fill Status (read-only PG16 aggregate) | Responsive Web + Mobile PWA | `W2` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/portals/buyer/fill-status` |
| **`B5`** | Gate QR Mint & Rotation Panel | Mobile PWA + Web | `W2` | `P0` | **`API_READY`** | Create/Submit record; Mint / rotate / scan gate QR token | `POST /api/qr/mint` |
| **`B6`** | Append-only Shift Close Record (headcount lock pending live attendance feed) | Responsive Web + Mobile PWA | `W2` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record | `GET /api/v1/pilot-ops/shift-closes`, `POST /api/v1/pilot-ops/shift-closes` |
| **`B7`** | Overtime / Break Adjustment Approval (PG16) | Responsive Web + Mobile PWA | `W2` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock); Submit & approve/reject overtime (row_version lock) | `GET /api/v1/core-ops/overtime`, `POST /api/v1/core-ops/overtime`, `PATCH /api/v1/core-ops/overtime/:id` |
| **`B8`** | Pending v2 Correction Flow (Maker-Checker PG16) | Responsive Web + Mobile PWA | `W2` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock); Maker-checker correction flow (ADMIN / owning BUYER) | `GET /api/v1/core-ops/corrections`, `POST /api/v1/core-ops/corrections`, `PATCH /api/v1/core-ops/corrections/:id` |
| **`B9`** | Event Quote Cost Summary (read-only PG16) | Responsive Web + Mobile PWA | `W2` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/ops-views/buyer/event-quotes` |
| **`B10`** | GST Invoice Archive (Tally export pending) | Responsive Web + Mobile PWA | `W2` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Formula-safe CSV export via papaparse; View Rule 46 FY invoice / issue capped Credit or Debit note | `GET /api/v1/commercial/invoices`, `POST /api/v1/commercial/invoices`, `GET /api/v1/commercial/adjustment-notes` |
| **`B11`** | Agency Operational Metrics (read-only quote/assignment/dispute metrics) | Responsive Web + Mobile PWA | `W2` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Open case, attach SHA-256 hash, view 55/45 split, escalate/resolve | `GET /api/v1/portals/buyer/agency-reliability` |
| **`B12`** | Repeat-Event Template Library | Responsive Web + Mobile PWA | `W2` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock); Enqueue with consent check, claim SKIP LOCKED, review dead-letter / mark read | `GET /api/v1/ops-engine/repeat-event-templates`, `POST /api/v1/ops-engine/repeat-event-templates`, `PATCH /api/v1/ops-engine/repeat-event-templates/:id` |
| **`B13`** | Supervisor Muster Mode (Committed vs Arrived vs Shortfall) | Mobile PWA + Web | `W2` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Update/Transition (optimistic lock) | `GET /api/v1/pilot-ops/shift-alerts`, `PATCH /api/v1/pilot-ops/shift-alerts/:id`, `GET /api/v1/pilot-ops/standby-pool` |

### 4. Staffing Agency Product
- **Platform Type:** Responsive Web + Mobile PWA (Desktop roster + Mobile standby desk)
- **Target Users:** Hospitality Staffing Agency Owner / Supervisor
- **Screen Count:** `14`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`A-00`** | Agency Onboarding Profile & Eligibility Metadata (PG16) | Responsive Web + Mobile PWA | `W4` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Update/Transition (optimistic lock) | `GET /api/v1/onboarding/profile`, `PUT /api/v1/onboarding/profile` |
| **`A-01`** | Compliance Docs Vault (read-only — PAN/binary KYC pending) | Responsive Web + Mobile PWA | `W4` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Submit masked metadata, check IST expiry status | `GET /api/v1/marketplace/compliance-docs`, `POST /api/v1/marketplace/compliance-docs`, `GET /api/v1/readiness-views/agency/compliance-vault` |
| **`A-02`** | Worker Roster Bulk Import (Masked CSV PG16) | Responsive Web + Mobile PWA | `W4` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Formula-safe CSV export via papaparse | `GET /api/v1/core-ops/roster-imports`, `POST /api/v1/core-ops/roster-imports` |
| **`A-03`** | Specialist Licence Metadata Vault (masked refs — binary docs pending) | Responsive Web + Mobile PWA | `W4` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Submit masked metadata, check IST expiry status | `GET /api/v1/onboarding/specialist-licences`, `POST /api/v1/onboarding/specialist-licences` |
| **`C1`** | Agency Active Bookings (read-only PG16) | Responsive Web + Mobile PWA | `W4` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/portals/agency/bookings` |
| **`C2`** | Accept Event & Assign Roster Seats | Responsive Web + Mobile PWA | `W4` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record | `GET /api/v1/marketplace/quotes`, `POST /api/v1/marketplace/quotes`, `POST /api/v1/marketplace/quotes/:id/accept`, `GET /api/v1/marketplace/assignments`, `POST /api/v1/marketplace/assignments`, `POST /api/v1/marketplace/assignments/:id/release` |
| **`C3`** | Gate QR Verification & Redeem Console | Responsive Web + Mobile PWA | `W4` | `P0` | **`API_READY`** | Create/Submit record; Mint / rotate / scan gate QR token | `POST /api/qr/redeem`, `POST /api/qr/verify` |
| **`C4`** | Standby Bench & Active Claims (read-only PG16) | Responsive Web + Mobile PWA | `W4` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Atomic swap / standby claim under GiST exclusion constraint | `GET /api/v1/marketplace/standby-claims`, `POST /api/v1/marketplace/standby-claims`, `POST /api/v1/marketplace/standby-claims/:id/release`, `GET /api/v1/readiness-views/agency/standby-bench` |
| **`C5`** | Agency Attendance Alerts Queue (read-only PG16) | Responsive Web + Mobile PWA | `W4` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/ops-views/agency/attendance-alerts` |
| **`C6`** | Pre-Settlement Fraud Gate Review | Responsive Web + Mobile PWA | `W4` | `P1` | **`API_READY`** | Create/Submit record | `POST /api/settlements/evaluate` |
| **`C7`** | Agency Payout Ledger (read-only — UTR statements pending RazorpayX) | Responsive Web + Mobile PWA | `W4` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/final-views/agency/payout-ledger` |
| **`C8`** | Repeat Property Quote Metrics (read-only PG16) | Responsive Web + Mobile PWA | `W4` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/portals/agency/repeat-metrics` |
| **`C9`** | Agency Staff & Supervisor Permissions (PG16) | Responsive Web + Mobile PWA | `W4` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/core-ops/agency-permissions`, `POST /api/v1/core-ops/agency-permissions`, `PATCH /api/v1/core-ops/agency-permissions/:id` |
| **`C10`** | Agency WhatsApp Roster Blast & Shift Confirmation Tracker (sandbox queued) | Responsive Web + Mobile PWA | `W4` | `P1` | **`API_READY`** | Sandbox-queued roster blast & atomic confirm/decline tracker (zero raw phone) | `GET /api/wave-s/agency/roster-blasts`, `POST /api/wave-s/agency/roster-blasts`, `POST /api/wave-s/agency/roster-blasts/:id/respond` |

### 5. Worker Product (₹0 Worker Fee Forever · Zero Wallet)
- **Platform Type:** Mobile PWA (Android-first, offline-capable queue, EN / తె / हि)
- **Target Users:** Banquet / Hospitality Shift Workers
- **Screen Count:** `12`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`W-00`** | Worker Language Preference (EN / తె / हि — PG16) | Mobile PWA (Android-first) | `W3` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Update/Transition (optimistic lock); Persist EN / తె / हि preference | `GET /api/v1/onboarding/locale`, `PUT /api/v1/onboarding/locale` |
| **`W-01`** | Worker Shift Feed & Zero-Fee Lock (read-only PG16) | Mobile PWA (Android-first) | `W3` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/portals/worker/shifts` |
| **`W-02`** | Shift Detail (read-only PG16, coarse venue ref — no raw GPS) | Mobile PWA (Android-first) | `W3` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/portals/worker/shifts/:assignmentId` |
| **`W-03`** | Worker Passport & Verified History | Mobile PWA (Android-first) | `W3` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/trust/passport` |
| **`W-04`** | QR Check-In / Check-Out Scanner | Mobile PWA (Android-first) | `W3` | `P0` | **`API_READY`** | Create/Submit record; Mint / rotate / scan gate QR token | `POST /api/qr/redeem`, `POST /api/qr/verify` |
| **`W-05`** | KYC Document Upload & Expiry Status | Mobile PWA (Android-first) | `W3` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Submit masked metadata, check IST expiry status | `GET /api/v1/pilot-ops/worker-kyc`, `POST /api/v1/pilot-ops/worker-kyc` |
| **`W-06`** | Bank / UPI DBT Payout Tracker (sandbox — live settlement pending) | Mobile PWA (Android-first) | `W3` | `P1` | **`API_READY`** | Read-only DBT payout tracker with V3 `ZeroFeeTrustShield` & direct-bank zero-wallet summary cards (masked last-4, DB ₹0 worker fee, zero wallet) | `GET /api/wave-s/worker/payout-tracker` |
| **`W-07`** | Emergency SOS & Safety Check-In | Mobile PWA (Android-first) | `W3` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Submit acknowledgement hash / trigger idempotent SOS event | `GET /api/v1/trust/sos`, `POST /api/v1/trust/sos`, `GET /api/v1/trust/incidents`, `POST /api/v1/trust/incidents` |
| **`W-08`** | Shift Count & Zero-Fee Summary (disbursement/FY TDS pending live RazorpayX/CA) | Mobile PWA (Android-first) | `W3` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/portals/worker/earnings-summary` |
| **`W-09`** | Worker Rating / Punctuality Appeal & Fairness Review | Mobile PWA (Android-first) | `W3` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock); Open case, attach SHA-256 hash, view 55/45 split, escalate/resolve | `GET /api/v1/disputes/appeals`, `POST /api/v1/disputes/appeals`, `PATCH /api/v1/disputes/appeals/:id` |
| **`W-10`** | My Shift & 1-Tap Running Late / SOS Swap (EN / తె / हि) | Mobile PWA (Android-first) | `W3` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Submit acknowledgement hash / trigger idempotent SOS event; Atomic swap / standby claim under GiST exclusion constraint | `GET /api/v1/pilot-ops/shift-alerts`, `POST /api/v1/pilot-ops/shift-alerts` |
| **`C-01`** | Masked In-Shift Chat (Contact-Leak DLP) | Mobile PWA + WhatsApp (pending) | `W3` | `P0` | **`API_READY`** | Create/Submit record | `POST /api/chat/sanitize`, `POST /api/chat/messages` |

### 6. Finance, GST, Reconciliation & Settlement Ops
- **Platform Type:** Web (Desktop-first Finance & CA Console)
- **Target Users:** Admin / Finance / CA Reviewer
- **Screen Count:** `20`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`E-01`** | GST Invoice Totals Summary (read-only PG16 aggregate) | Web (Desktop-first) | `W5` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; View Rule 46 FY invoice / issue capped Credit or Debit note | `GET /api/v1/finance-reports/trial-balance` |
| **`E-02`** | Invoice Schedule by FY Month (read-only PG16) | Web (Desktop-first) | `W5` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; View Rule 46 FY invoice / issue capped Credit or Debit note | `GET /api/v1/finance-reports/deferred-schedule` |
| **`E-03`** | GST / SAC Tax Breakdown (TDS/TCS rates pending signed CA confirmation) | Web (Desktop-first) | `W5` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/finance-reports/tax-breakdown` |
| **`E-04`** | Payout Outbox & Lease Queue | Web (Desktop-first) | `W5` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Enqueue with consent check, claim SKIP LOCKED, review dead-letter / mark read | `POST /api/payouts/claim`, `GET /api/payouts/reconcile` |
| **`E-05`** | Reversals & Quarantine Resolution | Web (Desktop-first) | `W5` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record | `POST /api/webhooks/razorpay`, `GET /api/payouts/reconcile` |
| **`E-06`** | Dead-Letter Outbox Review (read-only; live RazorpayX pending) | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Enqueue with consent check, claim SKIP LOCKED, review dead-letter / mark read | `GET /api/v1/finance-reports/dead-letter-review` |
| **`E-07`** | Commercial Solver Totals (read-only PG16 — ₹0 worker fee) | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/final-views/admin/commercial-solver` |
| **`E-08`** | UTR Reconciliation Counts (read-only — bank feed pending RazorpayX) | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/final-views/admin/utr-reconciliation` |
| **`E-09`** | Credit & Debit Note Issuance (refunds pending live PG) | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; View Rule 46 FY invoice / issue capped Credit or Debit note | `GET /api/v1/commercial/adjustment-notes`, `POST /api/v1/commercial/adjustment-notes` |
| **`E-10`** | Monthly Close Summary (read-only — CA export pending) | Web (Desktop-first) | `W5` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/readiness-views/admin/monthly-close` |
| **`E-11`** | Commercial Position & Dispute Exposure View (no live bank feed) | Web (Desktop-first) | `W5` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Open case, attach SHA-256 hash, view 55/45 split, escalate/resolve | `GET /api/v1/finance-reports/cashflow-reserve` |
| **`E1`** | Pre-Settlement Fraud Gate Evaluator | Web (Desktop-first) | `W5` | `P0` | **`API_READY`** | Create/Submit record | `POST /api/settlements/evaluate` |
| **`E2`** | Server-Side KYC Hash Verification View | Web (Desktop-first) | `W5` | `P0` | **`API_READY`** | Create/Submit record; Submit masked metadata, check IST expiry status | `POST /api/settlements/evaluate` |
| **`E3`** | Three-Way Match Exception Viewer (read-only PG16) | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/final-views/admin/three-way-match` |
| **`E4`** | Signed Floor Override Audit Trail | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | Create/Submit record | `POST /api/overrides/sign` |
| **`E5`** | DBT Batch Readiness Counts (read-only — RazorpayX release pending) | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/final-views/admin/batch-readiness` |
| **`E6`** | Webhook Signature Failure Log | Web (Desktop-first) | `W5` | `P2` | **`API_READY`** | Create/Submit record | `POST /api/webhooks/razorpay` |
| **`E12`** | Event Revenue & Dispute Recovery Split (read-only PG16) | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Open case, attach SHA-256 hash, view 55/45 split, escalate/resolve | `GET /api/v1/finance-reports/event-profitability` |
| **`F3`** | Sponsor Wallet Balance & Reservation | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | Create/Submit record | `POST /api/sponsor/reservations` |
| **`F4`** | Prepaid Trial / Pack-10 / Pack-25 Redemption | Web (Desktop-first) | `W5` | `P1` | **`API_READY`** | Create/Submit record | `POST /api/sponsor/reservations` |

### 7. Disputes, Recovery Split & Trust Engine
- **Platform Type:** Responsive Web + Mobile PWA
- **Target Users:** Admin / Buyer / Agency / Worker (appeals)
- **Screen Count:** `5`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`D1`** | Dispute Intake & Evidence Hash Log (self-asserted SHA-256 metadata) | Responsive Web + Mobile PWA | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock); Open case, attach SHA-256 hash, view 55/45 split, escalate/resolve | `GET /api/v1/disputes/cases`, `POST /api/v1/disputes/cases`, `PATCH /api/v1/disputes/cases/:id`, `GET /api/v1/disputes/cases/:id/events` |
| **`D2`** | Zero-Fee Recovery Disqualifier Check | Responsive Web + Mobile PWA | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Update/Transition (optimistic lock) | `GET /api/v1/disputes/cases/:id/split`, `PATCH /api/v1/disputes/cases/:id` |
| **`D3`** | 55/45 Recovery Split Calculator | Responsive Web + Mobile PWA | `W5` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/disputes/cases/:id/split` |
| **`D4`** | Arbitration & SLA Escalation Queue | Responsive Web + Mobile PWA | `W5` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Update/Transition (optimistic lock) | `GET /api/v1/disputes/cases`, `PATCH /api/v1/disputes/cases/:id` |
| **`D5`** | Closed Dispute History (filtered view of closed cases) | Responsive Web + Mobile PWA | `W5` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Open case, attach SHA-256 hash, view 55/45 split, escalate/resolve | `GET /api/v1/disputes/cases`, `GET /api/v1/disputes/cases/:id/events` |

### 8. Marketplace Gates, Compliance, DPDP & Notifications
- **Platform Type:** Web Console + Backend Worker / Queue
- **Target Users:** Admin / Legal / DPO / System
- **Screen Count:** `8`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`M1`** | Marketplace Readiness Gate Counts (read-only PG16) | Responsive Web + Mobile PWA | `W6` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Update/Transition (optimistic lock) | `GET /api/v1/ops-engine/stage-c-gate-tracker`, `POST /api/v1/ops-engine/stage-c-gate-tracker`, `PATCH /api/v1/ops-engine/stage-c-gate-tracker/:id`, `GET /api/v1/readiness-views/admin/marketplace-gates` |
| **`M2`** | Multi-Hotel Bidding Discovery (city-launch gated) | Responsive Web + Mobile PWA | `W6` | `P2` | **`API_READY`** | City-launch-gated multi-hotel bidding discovery (fail-closed CITY_NOT_LIVE) | `GET /api/wave-s/marketplace/bidding-discovery` |
| **`M3`** | Dynamic Supply Density Heatmap (k-anonymized band-only coarse zones) | Responsive Web + Mobile PWA | `W6` | `P2` | **`API_READY`** | Coarse-zone band-only k-anonymity (`<5` suppressed, `5-9`, `10-14`, `15+`; zero exact worker counts or `workerCount`/`kSuppressed` keys, zero exact GPS) | `GET /api/wave-s/marketplace/supply-density` |
| **`M4`** | ECO Principal-vs-Agent Gate Summary (CA opinion pending) | Responsive Web + Mobile PWA | `W6` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records | `GET /api/v1/readiness-views/admin/eco-compliance` |
| **`N2`** | Notification Templates & Outbox Queue (live WhatsApp dispatch pending) | Responsive Web + Mobile PWA | `W6` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Enqueue with consent check, claim SKIP LOCKED, review dead-letter / mark read | `GET /api/v1/governance/templates`, `POST /api/v1/governance/templates`, `GET /api/v1/governance/outbox`, `POST /api/v1/governance/outbox`, `POST /api/v1/governance/outbox/claim` |
| **`L1`** | DPDP Rule 3 Privacy Notice & Consent | Responsive Web + Mobile PWA | `W6` | `P0` | **`API_READY`** | View/Filter/Search live PG16 records; Create/Submit record; Grant / withdraw consent or track Rule 14 hold queue | `GET /api/v1/pilot-ops/dpdp-consents`, `POST /api/v1/pilot-ops/dpdp-consents` |
| **`L2`** | DPDP Rule 14 Request & Hold Queue (export manifest & dry-run — automated erasure pending) | Responsive Web + Mobile PWA | `W6` | `P1` | **`API_READY`** | Scrubbed DPDP export manifest & read-only legal-hold erasure dry-run | `GET /api/wave-s/dpdp/requests/:id/export-bundle`, `POST /api/wave-s/dpdp/requests/:id/erasure-dry-run` |
| **`L3`** | Statutory Compliance Summary (read-only PG16 — external CA/legal review pending) | Responsive Web + Mobile PWA | `W6` | `P1` | **`API_READY`** | View/Filter/Search live PG16 records; Submit masked metadata, check IST expiry status | `GET /api/v1/ops-views/admin/statutory-register` |

### 9. External Integration Adapters
- **Platform Type:** Backend Adapter + Web Admin Config
- **Target Users:** System / Admin
- **Screen Count:** `2`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`I2`** | Razorpay / RazorpayX Sandbox Connector (read-only status) | Backend Adapter + Web | `W6` | `P1` | **`API_READY`** | ADMIN-only boolean connector health & append-only sanitized webhook log | `GET /api/wave-s/integrations/razorpay-sandbox`, `GET /api/wave-s/integrations/webhook-events` |
| **`I3`** | Tally-Compatible CSV Export (live API sync pending) | Backend Adapter + Web | `W6` | `P2` | **`API_READY`** | View/Filter/Search live PG16 records; Formula-safe CSV export via papaparse | `GET /api/v1/day-one/accounting-export/invoices` |

### 10. Design System Tokens & UX Patterns
- **Platform Type:** Shared Component Library (Web + Mobile PWA)
- **Target Users:** Product / Design / Engineering (No API required)
- **Screen Count:** `24`

| ID | Screen Title | Platform | Wave | Priority | Status | Options & Actions on Screen | API Reference(s) |
|---|---|---|---|---|---|---|---|
| **`DS-X01`** | Color & Contrast Token Spec | Design System (Web + Mobile) | `W0` | `P0` | **`SPEC_TAB_PREVIEW`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X02`** | Typography Scale & Tabular Numerals | Design System (Web + Mobile) | `W0` | `P0` | **`SPEC_TAB_PREVIEW`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X03`** | Spacing, Grid & Responsive Breakpoints | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X04`** | Button & Touch-Target (44px) Matrix | Design System (Web + Mobile) | `W0` | `P0` | **`SPEC_TAB_PREVIEW`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X05`** | Form Controls & Inline Validation | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X06`** | Table & Mobile Card Fallback Pattern | Design System (Web + Mobile) | `W0` | `P1` | **`SPEC_TAB_PREVIEW`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X07`** | Status Badges & Severity Palette | Design System (Web + Mobile) | `W0` | `P1` | **`SPEC_TAB_PREVIEW`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X08`** | Universal Empty State Pattern | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X09`** | Universal Loading Skeleton Pattern | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X10`** | Error 500 Safe-ID Callout | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X11`** | Offline Mode Banner | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X12`** | 401 Unauthenticated Gate | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X13`** | 403 Forbidden Boundary Card | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X14`** | 409 Conflict / Replay Resolver | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X15`** | 429 Rate-Limit Countdown Banner | Design System (Web + Mobile) | `W0` | `P2` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X16`** | 503 Maintenance / Fail-Closed Card | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X17`** | Stale-Data Timestamp Indicator | Design System (Web + Mobile) | `W0` | `P2` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X18`** | Partial-Success Batch Report Panel | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X19`** | Session-Expiry Draft Preservation Bar | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X20`** | Prepaid Exhausted Mid-Flow Blocker | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X21`** | Document Expired Hard-Block Card | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X22`** | Success Toast (role=status) | Design System (Web + Mobile) | `W0` | `P2` | **`SPEC_TAB_PREVIEW`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X23`** | Zero-Results Search Reset Card | Design System (Web + Mobile) | `W0` | `P2` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |
| **`DS-X24`** | OTP Cooldown Timer Primitive | Design System (Web + Mobile) | `W0` | `P1` | **`WIREFRAME_SPEC`** | Inspect token/pattern spec, light-mode-only contrast (`ui-kit v3.4.2`) & WCAG 2.1 AA state preview (no API required) | — |

---

**Verified Integrity Check:** `coveredCount = 132 / 132` (`108` `API_READY` + `6` `SPEC_TAB_PREVIEW` + `18` `WIREFRAME_SPEC`, `0` missing; `src/data/screenRegistry.ts` frozen census `lastWave = V14.68`, `0` skipped).


---

## Certified Freeze Progression Through Wave `V3-04`
- **Waves T–Y (`v14.71.5` → `v14.77.3`):** Keyed `HMAC-SHA256` OTP + full-destination cooldown, `AGENCY` assignment guard on corrections, mandatory attendance + cumulative headcount cap + `pg_advisory_xact_lock` payout reconciliation, `O-01` tenant lifecycle + fail-closed default feature flags + `tenant_role_contexts` bootstrap, `M2` live kill-switch, Dynamic Event Team Lead (`Model 4` rotation, fail-safe `autoPromote` sweep, zero-gaming booster, read+write `assertBookingActorAccess`), `W-06` `bonusPaise`, `375×812` mobile `44×44` + offline `CLOCK_QR` E2E, unbroken 12-step `[T-WAVE-Y-FULL-E2E-01]`, and `actions/checkout@v5` / `setup-node@v5` (`0` CI warnings).
- **Wave Z (`V14.78`, `506e7b2`):** Refreshed `index.html` / `ExecutiveView.tsx` landing copy, Windows `pathToFileURL` `isMain` fix, strict tenant-membership check on `O-01` `bootstrapAdminUserId`, optional `autoPromote` on no-show sweep, and required `workerId` on `POST /api/wave-x/payout-bonus`.
- **UI Kit & Token Rollout (`ui-kit-v3.4.2-frozen @ f496821`, `ui-token-rollout-v1.0-frozen @ 57dc727`):** Frozen light-mode-only design system (`15/15` WCAG 2.1 AA contrast matrix, zero dark mode, zero external fonts, `18` pure `src/ui/` primitives, `bg-white = 0`, `text-slate-* = 0`, `touchTargetViolations = 0`, `legacyHexOccurrences <= 8`) rolled out across all 9 product surfaces (`UI-02`–`UI-09`).
- **Wave `V3-01`–`V3-02` (Hospitality Intelligence Shell & Live Data-Viz):** Added shared left-rail/bottom-dock shell and SVG charts (`AppShellRail`, `MobileBottomDock`, `TopAppBar`, `LanguageSelectorPill`, `ArrivalRadialRing`, `VenueScheduleGantt`, `StepDropFunnel`, `SettlementWaterfall`, `GstSplitDonut`, `MakerCheckerDiffCard`) wired into live Buyer, Agency, Worker (`W-06`/`W-10`), Finance/GST, and Operator HQ (`O-00` + `/admin`/`/hq` deep-links) views with honest empty states offline.
- **Wave `V3-03` (`042b97e`, `CI #216` `3/3 GREEN`):** Closed both P1 audit items — converted `M3` (`GET /api/wave-s/marketplace/supply-density`) to strict rounded **band-only privacy** (`<5` suppressed, `5-9`, `10-14`, `15+`; zero exact worker counts or `workerCount`/`kSuppressed` keys) with `[T-WAVE-S-M3-BAND-01]`, strengthened `e2e/mobile.spec.ts` offline IndexedDB checks (zero tokens, JWTs, passwords, secrets, phone numbers, PAN, emails, or GPS; optional live `PLAYWRIGHT_API_BASE_URL` replay), and upgraded Playwright desktop CI viewport to `1440×900` with key-tab health checks (`0` pageerrors, `0` severe console errors, `0` broken images, `0` dead primary buttons, `0` horizontal overflow).
- **Wave `V3-04` (Docs Only):** Audited `docs/` and root for redundant standalone wireframe `.md` files (none found; `FREEZE_NOTES_V14_48_4.md` and checksum-sealed `Staffing-V12.2.1-Final/` preserved untouched), created `docs/archive/README.md`, and refreshed this reference to `042b97e` (`V3-03`, `CI #216` `3/3 GREEN`).
