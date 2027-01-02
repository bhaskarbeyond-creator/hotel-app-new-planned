# Deep Workflow Gap Specs: Promoting Destinations from Stub/Pending to `WIRED` + `VERIFIED`

> **IMPORTANT BRANCH CAVEAT: You inspect `origin/main` (`5e29188`), NOT `audit/v4-isolated-slices` (`1f3e5a9`).**

---

## 0. Current Manifest Inventory (`src/navigation/manifest.ts` on `origin/main`)

| Surface | Modules | Total Destinations | `WIRED` + `VERIFIED` | `WIRED` + `UNVERIFIED` | `NOT_AVAILABLE` (`PLANNED_BACKEND`) |
|---|---:|---:|---:|---:|---:|
| **ADMIN** | 12 | 70 | 15 | 7 | 48 |
| **BUYER** | 12 | 68 | 9 | 8 | 51 |
| **AGENCY** | 12 | 69 | 8 | 6 | 55 |
| **WORKER** | 8 | 48 | 4 | 6 | 38 |
| **PUBLIC** | 7 | 33 | 0 | 0 | 33 |
| **TOTAL** | **51** | **288** | **36** | **27** | **225** |

### Global Promotion Gate Invariants (Apply to ALL Specs Below)
- **Role & Auth Model:** Strictly 4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER` — **ZERO `SYSTEM` role**). Auth via HttpOnly session cookie + `X-CSRF-Token` (`buildCookieRequestHeaders`), fail closed on missing/invalid tenant session (`401`/`403`).
- **Database Security:** Every tenant-scoped PostgreSQL table MUST enforce `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, `app.tenant_id` (`SELECT set_config('app.tenant_id', $1, true)` inside `withTenantTx`), and least-privilege `app_runtime` role (zero `BYPASSRLS`/`SUPERUSER`, zero `DELETE`/`TRUNCATE` on immutable/ledger/audit tables).
- **Financial & Settlement Integrity:** Strict `BigInt` / decimal-integer `*_paise` strings (zero `Number()` on money); permanent `workerFeePaise === '0'` / `0n` (`₹0` worker fee forever); direct DBT only (`DIRECT_DBT_BANK` | `DIRECT_DBT_UPI`; `WALLET` strictly forbidden); UI displays `₹` (never `Rs.`). Until live credentials + webhook secrets pass reconciliation, settlements surface **`PENDING PROVIDER CONFIRMATION`** honestly.
- **UX & Accessibility Bar:** Light Mode `--ao-*` tokens only (`0 dark:*` classes); `375px` mobile layout with zero horizontal overflow and `>= 44px` (`min-h-11 min-w-11`) touch targets; `aria-busy="true"` loading skeleton (`LoadingSkeleton`); honest `EmptyState` / `PendingDestinationBlueprint` / `ErrorBanner` recovery (never fake rows or synthetic telemetry); `0` critical/serious `axe-core` violations.
- **5-Locale Parity Gap (`en` / `te` / `hi` / `ta` / `kn`):** Backend/domain dictionary `src/domain/gm25/gm25L10nKeys.ts` + DB constraint `db/migrations/033i_gm25_tables_and_rls.sql` already cover all 5 locales, whereas UI `src/i18n/index.tsx` (`SUPPORTED_LANGUAGES`) currently exposes only `en`, `te`, and `hi`. Promoting any destination to `VERIFIED` requires:
  1. Adding `ta` (`src/i18n/ta.ts`) and `kn` (`src/i18n/kn.ts`) or binding destination keys via `src/domain/gm25/gm25L10nKeys.ts` with zero missing keys (`validateGm25L10nParity()`).
  2. Attaching a concrete `evidenceRef` in `src/navigation/manifest.ts` pointing to passing automated tests (`src/navigation/manifest.test.ts` checks every `VERIFIED` destination).

---

## 1. Surface: `ADMIN` (`12` modules / `70` destinations)

### Spec ADM-01 — Payout Batch Release & Dead-Letter Recovery (Money + MFA Dual-Control)
- **Target Destination IDs (`src/navigation/manifest.ts`):**
  - `admin.approvals.payout-releases` ("Payout Hold Releases", currently `NOT_AVAILABLE` / `PLANNED_BACKEND`)
  - `admin.finance.payout-batches` ("Payout Batch Monitor", currently `NOT_AVAILABLE` / `PLANNED_BACKEND`)
  - `admin.finance.dead-letter` ("Dead-Letter Review", currently `NOT_AVAILABLE` / `PLANNED_BACKEND`)
- **Current UI Paths:** Renders `src/components/PendingDestinationBlueprint.tsx` via `src/views/ProductShellView.tsx` (instead of `src/components/FinanceReportsPanel.tsx` / `src/components/CommercialOpsPanel.tsx` / `src/components/UnifiedApprovalsPanel.tsx`). Note: `admin.approvals.inbox` (`WIRED+VERIFIED`) and `admin.approvals.history` (`WIRED+UNVERIFIED`) use `src/components/UnifiedApprovalsPanel.tsx`.
- **Backend, Schema & Security Gaps:**
  - **Missing Mounted Endpoints in `server/index.ts`:**
    - `GET /api/v1/admin/payout-batches?cursor=&limit=` (HMAC keyset cursor via `server/v4PaginationCursorCodec.ts`)
    - `POST /api/v1/admin/payout-batches/:batchId/release` (requires `Idempotency-Key` + `X-MFA-Step-Up`)
    - `POST /api/v1/admin/payout-batches/:batchId/replay-dead-letter`
  - **DB Tables & Columns:**
    - Extend `db/migrations/020_v4_71_wave_t4_financial_integrity.sql` / `gm25_settlements` + `gm25_settlement_webhooks` (`server/gm25/gm25AtomicSettlementService.ts`) with a `payout_hold_releases` table (`tenant_id`, `batch_id`, `utr_reference`, `maker_user_id`, `checker_user_id`, `worker_fee_paise BIGINT CHECK (worker_fee_paise = 0)`, `net_payable_paise BIGINT`, `payout_mode TEXT CHECK (payout_mode IN ('DIRECT_DBT_BANK', 'DIRECT_DBT_UPI'))`, `reconciliation_status TEXT`, `created_at TIMESTAMPTZ`).
    - **RLS:** `ENABLE` + `FORCE ROW LEVEL SECURITY` using `tenant_id = current_setting('app.tenant_id', true)::uuid`; `REVOKE DELETE, TRUNCATE ON ... FROM app_runtime`.
  - **Maker != Checker + MFA Step-Up:** Finance initiator (`maker_user_id`) CANNOT approve/release (`checker_user_id <> maker_user_id` enforced in SQL `CHECK` + handler). Requires active 5-minute action-bound `admin_step_up_grants` (`db/migrations/024_v4_08a3_mfa_step_up.sql`, `ageSeconds <= 300`).
- **UX State Requirements:**
  - `aria-busy="true"` + `LoadingSkeleton` while fetching batches.
  - Honest empty state (`EmptyState`: `"No payout holds awaiting dual-control release"`) and explicit **`PENDING PROVIDER CONFIRMATION`** badge when `RAZORPAYX` webhook secret is unconfigured (`503 PROVIDER_UNCONFIGURED`).
  - Actionable recovery banner (`ErrorBanner` with retry + step-up MFA prompt on `403 MFA_STEP_UP_REQUIRED`, never silent swallow).
  - `375px` mobile stacked cards (`min-h-11` buttons), `0 dark:*`, `₹` formatted via `formatINR()` in `src/domain/commercial.ts`, zero `wallet` copy, `en`/`te`/`hi`/`ta`/`kn` keys (`payoutBatches.*`, `zeroWorkerFeePledge`).
- **Promotion Verification (`VERIFIED` Gate):**
  - Extend `npx tsx --test server/v4DomainIntegrationSmoke.test.ts` + new `server/v4AdminPayoutReleaseApi.test.ts` (asserting 403 same maker/checker, 403 expired step-up >300s, `worker_fee_paise === '0'`, RLS cross-tenant 0 rows) + Playwright assertion in `e2e/smoke.spec.ts` -> populate `evidenceRef` in `src/navigation/manifest.ts`.

### Spec ADM-02 — Vendor Compliance Doc Queue & DSAR Privacy Requests
- **Target Destination IDs (`src/navigation/manifest.ts`):**
  - `admin.compliance.vendor-docs` ("Agency Compliance Docs", currently `NOT_AVAILABLE` / `PLANNED_BACKEND`)
  - `admin.compliance.dsar-queue` ("Privacy Requests", currently `WIRED` + `UNVERIFIED`, `legacyTabId: 'dpdp-privacy'`)
- **Current UI Paths:**
  - `admin.compliance.vendor-docs` hits `src/components/PendingDestinationBlueprint.tsx`. Meanwhile `server/v4PendingAgencyApi.ts` already implements the HTTP handler `GET /api/v1/pending/admin/compliance/vendor-docs`, NOT yet mounted into `server/index.ts`.
  - `admin.compliance.dsar-queue` currently renders `src/components/SafetySosIncidentsPanel.tsx` (`initialSection="dpdp"`) in `src/views/ProductShellView.tsx:3286-3315` alongside standalone `src/components/DpdpConsentPanel.tsx`!
- **Backend, Schema & Security Gaps:**
  - Mount `server/v4PendingAgencyApi.ts` (`handlePendingAgencyRequest`) into `server/index.ts` and promote `POST /api/v1/admin/compliance/vendor-docs/:docId/decide` backed by `atithi_product_v1.agency_compliance_doc_reviews` (`db/migrations/025_v4_08s4_compliance_reviews.sql`).
  - Wire `admin.compliance.dsar-queue` cleanly to dedicated DSAR queue endpoints (`/api/v1/trust/dpdp/requests`, `/api/v1/trust/dpdp/requests/:id/decide`) enforcing 30-day statutory SLA countdown and masked-only export artifacts (`server/v4PiiLogScrubber.ts`).
  - **RLS + Maker != Checker + MFA:** `ENABLE` + `FORCE ROW LEVEL SECURITY`; `checker_user_id <> maker_user_id`; `ADMIN` MFA step-up grant (`<= 300s`) mandatory before transitioning agency PSARA/FSSAI/WC/GL/EPFO/ESIC verification status or closing a DSAR erasure request.
- **UX State Requirements:**
  - `aria-busy="true"` loading skeleton; honest `"No pending vendor statutory reviews"` empty state (zero mock licence numbers).
  - Masked identifiers only (`PSARA-XXXX-1001`, never raw Aadhaar/PAN); `375px` mobile responsive cards (`min-h-11` approve/reject controls), `0 dark:*`, localized `en`/`te`/`hi`/`ta`/`kn` expiry buckets (`VALID`, `EXPIRING_30D`, `EXPIRING_7D`, `EXPIRED` from `server/v4AgencyComplianceExpiryEngine.ts`).
- **Promotion Verification (`VERIFIED` Gate):**
  - `npx tsx --test server/v4PendingAgencyApi.test.ts` + `npx tsx --test server/v4AgencyComplianceExpiryEngine.test.ts` + Playwright `e2e/smoke.spec.ts` admin DSAR + vendor compliance check -> add `evidenceRef` on both IDs.

---

## 2. Surface: `BUYER` (`12` modules / `68` destinations)

### Spec BUY-01 — Banquet Duty-Manager Supervisor Sign-Off Pad & Live Muster Sheet Promotion
- **Target Destination IDs (`src/navigation/manifest.ts`):**
  - `buyer.gate.live-muster` ("Live Muster Sheet", currently `WIRED` + `UNVERIFIED`, `legacyTabId: 'live-muster'`)
  - `buyer.gate.supervisor-pad` ("Supervisor Sign-Off", currently `NOT_AVAILABLE` / `PLANNED_BACKEND`)
  - `buyer.compliance.muster-archive` ("Muster Register", currently `NOT_AVAILABLE` / `PLANNED_BACKEND`)
- **Current UI Paths:**
  - `buyer.gate.live-muster` renders via `src/views/ProductShellView.tsx:3559` + `src/components/BuyerMusterPanel.tsx`.
  - `buyer.gate.supervisor-pad` and `buyer.compliance.muster-archive` render `src/components/PendingDestinationBlueprint.tsx` (even though `src/components/SupervisorSignOffPad.tsx` already exists!).
- **Backend, Schema & Security Gaps:**
  - Mount dedicated routes in `server/index.ts` (bridging `server/waveBApi.ts` + `server/gm25/gm25SqlBuilders.ts` + `server/attendanceCoverageApi.ts`):
    - `POST /api/v1/bookings/:id/muster/supervisor-signoff` (Buyer Duty Manager dual-control sign-off on `gm25_event_ledger_chain` & `gm25_supervised_offline_recoveries` in `db/migrations/033i_gm25_tables_and_rls.sql`)
    - `GET /api/v1/buyer/compliance/muster-archive?cursor=&limit=&city=` (keyset-paginated via `server/v4PaginationCursorCodec.ts`)
  - **Enforce Conservation & Maker != Checker:** Handler + DB `CHECK` must require `verified_worked + approved_no_show_unfilled + swapped_out_replaced === scheduled_headcount` and `supervisor_user_id <> agency_submitter_id` + `supervisor_user_id <> worker_user_id`. PG16 `FORCE RLS` bound to `app.tenant_id`.
- **UX State Requirements:**
  - `aria-busy="true"` during sign-off commit; offline >15m outage surfaces supervised recovery notice (`gm25L10nKeys.ts` key `supervisedRecoveryNotice`) cleanly instead of allowing silent QR expiry bypass.
  - Honest empty state when venue zones are unmapped (`venueConfigId === null` displays `"Zone unmapped"` — never `"0"`).
  - M3 `k >= 5` distinct-worker cohort privacy enforcement on archive counts (`<5`, `5-9`, `10-14`, `15+`, `SUPPRESSED` via `server/v4WorkerReliabilityScorer.ts`).
  - `375px` single-column cards (`min-h-11` canvas/confirm buttons), `0 dark:*`, `₹` amounts, zero `wallet`, 5-locale copy (`en`/`te`/`hi`/`ta`/`kn`).
- **Promotion Verification (`VERIFIED` Gate):**
  - `npx tsx --test server/attendanceCoverageApi.test.ts` + `npx tsx --test server/gm25/` + Playwright E2E verifying Buyer `live-muster` -> `supervisor-pad` dual-control transition without 403 or `dark:` classes.

### Spec BUY-02 — Shift Report Review Queue & Quick Rebook Multi-Hall Clone
- **Target Destination IDs (`src/navigation/manifest.ts`):**
  - `buyer.approvals.pending-reports` ("Shift Report Review", currently `WIRED` + `UNVERIFIED`, `legacyTabId: 'unified-approvals'`)
  - `buyer.home.today-shifts` ("Today’s Shifts", currently `NOT_AVAILABLE` / `PLANNED_BACKEND`)
  - `buyer.home.quick-rebook` ("Quick Rebook", currently `NOT_AVAILABLE` / `PLANNED_BACKEND`)
- **Current UI Paths:** `src/components/UnifiedApprovalsPanel.tsx`, `src/components/PendingDestinationBlueprint.tsx`, `src/components/ScheduleCalendarPanel.tsx`, `src/components/CoreOpsPanel.tsx`.
- **Backend, Schema & Security Gaps:**
  - Mount `GET /api/v1/portals/buyer/today-shifts` and `POST /api/v1/bookings/:id/quick-rebook` in `server/index.ts` wired to `server/v4BanquetEventRosterEngine.ts` (enforcing `>= 10%` standby buffer and `workerFeePaise === '0'`), `src/domain/v4BuyerRebookContract.ts`, and `server/unifiedApprovalsApi.ts`.
  - Add typed Zod schema in `src/domain/waveKClient.ts` / `src/domain/productApiClient.ts` for `/api/v1/approvals/queue` (closing the `MISSING_DTO` gap flagged in `server/v4IntegrationPendingAdapterMap.ts`).
  - **Maker != Checker:** Buyer cannot self-approve a shift report submitted by the same user ID; concurrent report actions use optimistic `version` CAS (`409 VERSION_CONFLICT` mapped to `ConflictBanner`).
- **UX State Requirements:**
  - `aria-busy="true"` while cloning prior banquet shifts; zero auto-submission (pre-fills multi-hall counts & `₹` BigInt quote for explicit buyer confirmation).
  - `409 Conflict` surfaces `ConflictBanner` with reload button; `375px` viewport wraps hall breakdown badges cleanly (`min-h-11` targets), `0 dark:*`, `en`/`te`/`hi`/`ta`/`kn`.
- **Promotion Verification (`VERIFIED` Gate):**
  - `npx tsx --test server/unifiedApprovalsApi.test.ts server/v4BanquetEventRosterEngine.test.ts` + Zod DTO contract check in `src/domain/domain.test.ts` + Playwright mobile `375px` flow.

---

## 3. Surface: `AGENCY` (`12` modules / `69` destinations)

### Spec AGY-01 — 7-Route Agency Dispatch, Statutory Vault & Direct-DBT Settlement Bridge
- **Target Destination IDs (`src/navigation/manifest.ts`):**
  - `agency.dispatch.board` ("Dispatch Board"), `agency.dispatch.transport` ("Reporting Logistics"), `agency.dispatch.reports` ("Submit Shift Report")
  - `agency.vault.pf-esic` ("PF / ESIC Compliance"), `agency.vault.licences` ("Labour & Trade Licences"), `agency.vault.insurance` ("Liability & Accident Cover")
  - `agency.settlements.summary` ("Settlement Summary")
  - *(All 7 currently `NOT_AVAILABLE` / `PLANNED_BACKEND` in `src/navigation/manifest.ts`, even though `server/v4PendingAgencyApi.ts` already implements `GET /api/v1/pending/agency/*`!)*
- **Current UI Paths:** Renders `src/components/PendingDestinationBlueprint.tsx`; existing agency panels live in `src/components/PortalReadViewsPanel.tsx`, `src/components/StandbyReplacementsPanel.tsx`, and `src/components/AgencyCsvImportPanel.tsx`.
- **Backend, Schema & Security Gaps:**
  - **Mount Existing Handler:** Wire `handlePendingAgencyRequest` (`server/v4PendingAgencyApi.ts`) into `server/index.ts` under session-cookie + CSRF + PG16 `withTenantTx` (`app.tenant_id`, `app_runtime`).
  - **Back By Live PG16 Tables (replacing memory/store injection):**
    - Vault routes query `agency_statutory_documents` + `atithi_product_v1.agency_compliance_doc_reviews` (`db/migrations/025_v4_08s4_compliance_reviews.sql`), validated via `server/v4AgencyComplianceExpiryEngine.ts` + `server/gm25/gm25EpfoEsicAdapter.ts`.
    - Dispatch routes query `bookings` + `worker_assignments` + `worker_swap_requests` (`db/migrations/028_v4_08e3_standby_replacements.sql`) + `gm25_seat_swap_cas` (`db/migrations/033i_gm25_tables_and_rls.sql`).
    - Settlements summary queries `gm25_settlements` + `033k_gm25_historical_utrs` returning stringified `BigInt` paise & `workerFeePaise: "0"`.
  - **Maker != Checker & Gate Lock:** Dispatch board auto-blocks worker assignment (`422 EXPIRED_MANDATORY_STATUTORY_DOC`) if any of the 7 statutory docs (`PSARA`, `FSSAI`, `SHOPS_ESTABLISHMENT`, `EPFO`, `ESIC`, `WC_INSURANCE`, `GL_INSURANCE`) is expired/unverified. Submitting shift report sets `DRAFT -> SUBMITTED`; only Buyer/Admin (`checkerUserId !== makerUserId`) can approve.
- **UX State Requirements:**
  - Dedicated lazy UI tabs/panels for Dispatch Board, Reporting Logistics, Statutory Vault (PF/ESIC/Licences/Insurance cards showing masked `TRRN` / `ESIC` / `PSARA-XXXX` and IST expiry bucket pills), and Settlements Summary (`PENDING PROVIDER CONFIRMATION` badge until bank webhook UTR verified).
  - `aria-busy="true"` loading; `"No expired or pending statutory documents"` honest empty state; retryable `503` banner if EPFO/ESIC portal is unconfigured.
  - `375px` mobile card layout (`min-h-11` action triggers), `0 dark:*`, `₹` formatted paise, zero `wallet`, `en`/`te`/`hi`/`ta`/`kn`.
- **Promotion Verification (`VERIFIED` Gate):**
  - `npx tsx --test server/v4PendingAgencyApi.test.ts` + live PG16 RLS test in CI `postgres16` job + Playwright Agency smoke navigating all 7 routes cleanly (`0` console 403/500).

### Spec AGY-02 — Non-Destructive Swap & Standby Pool Concurrency Promotion
- **Target Destination IDs (`src/navigation/manifest.ts`):**
  - `agency.dispatch.replacements` ("Swap & Replace", `WIRED` + `UNVERIFIED`, `legacyTabId: 'standby-replacements'`)
  - `agency.standby.pool` ("Standby Pool", `WIRED` + `UNVERIFIED`, `legacyTabId: 'standby-pool'`)
  - `agency.jobs.quotes` ("Quote Builder", `WIRED` + `UNVERIFIED`, `legacyTabId: 'quote-builder'`)
- **Current UI Paths:** `src/components/StandbyReplacementsPanel.tsx` rendered from `src/views/ProductShellView.tsx:3237-3263`.
- **Backend, Schema & Security Gaps:**
  - Connect CAS seat swap SQL (`gm25_seat_swap_cas`, `version = version + 1`) + standby pool endpoint (`/api/v1/standby-pool`) with mandatory `workerConsentRecorded = true` and `worker_fee_paise = 0` check before swap commits.
  - Note: Quote Builder (`server/standbyReplacementApi.ts` `/api/v1/quotes`) must share exact `BigInt` paise schema & `workerFeePaise === '0'` assertions from `server/v4BanquetEventRosterEngine.ts`.
- **UX State Requirements:**
  - Look at line 10 of `src/components/StandbyReplacementsPanel.tsx` comment (`Rs. 0`) — audit rendered UI strings to guarantee **100% `₹0`** (never `Rs.`) and zero `wallet`.
  - Surface `409 VERSION_MISMATCH` via `ConflictBanner` cleanly on simultaneous supervisor swaps; `aria-busy` on submit; `375px` touch targets `>= 44px`, `0 dark:*`, 5-locale labels.
- **Promotion Verification (`VERIFIED` Gate):**
  - `npx tsx --test server/standbyReplacementApi.test.ts` + Playwright 2-tab CAS race or mocked `409` conflict test -> assign `evidenceRef` in `src/navigation/manifest.ts`.

---

## 4. Surface: `WORKER` (`8` modules / `48` destinations)

### Spec WRK-01 — Direct-DBT Earnings Status & Permanent `₹0` Worker Fee Ledger
- **Target Destination IDs (`src/navigation/manifest.ts`):**
  - `worker.earnings.zero-fee` ("₹0 Fee Guarantee", `NOT_AVAILABLE` / `PLANNED_BACKEND`)
  - `worker.earnings.status` ("Payment Tracker", `NOT_AVAILABLE` / `PLANNED_BACKEND`)
  - `worker.earnings.statements` ("Shift Statements", `NOT_AVAILABLE` / `PLANNED_BACKEND`)
- **Current UI Paths:** Renders `src/components/PendingDestinationBlueprint.tsx` instead of `src/components/WorkerMyShiftPanel.tsx` / `src/components/WorkerKycPanel.tsx` / `src/components/WorkerTrustPanel.tsx`.
- **Backend, Schema & Security Gaps:**
  - Mount `GET /api/v1/worker/earnings/payouts?cursor=&limit=` & `POST /api/v1/worker/payout-profile` (using `server/v4BankUpiValidationGuard.ts` + `server/v4PaginationCursorCodec.ts`) scoped strictly to `worker_user_id = current_user_id` AND `tenant_id = app.tenant_id` (`FORCE RLS`).
  - Reject any `WALLET` payout mode (`400 INVALID_PAYOUT_MODE`); store & return ONLY masked bank/UPI handles (`****7890`, `a***@okaxis`); persist `worker_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0)`.
- **UX State Requirements:**
  - Display `₹0` fee breakdown + `Direct bank DBT · No worker wallet` shield (`ZeroFeeTrustShield`).
  - Show honest UTR status (`PENDING PROVIDER CONFIRMATION` vs verified UTR) — never fabricate "Paid" before bank webhook receipt!
  - `375px` budget-Android friendly layout (`>= 44px` tap targets, `0 dark:*`), `aria-busy` skeleton, empty state `"No completed shift payouts recorded yet"`, full 5-locale (`en`/`te`/`hi`/`ta`/`kn`) native script labels via `gm25L10nKeys.ts` + `src/i18n/`.
- **Promotion Verification (`VERIFIED` Gate):**
  - `npx tsx --test server/v4BankUpiValidationGuard.test.ts` + `npx tsx --test server/v4DomainIntegrationSmoke.test.ts` + Playwright mobile `375px` check across all 5 language strings.

### Spec WRK-02 — Decoupled DPDP Privacy Consent, Worker Fairness Appeals & Basement Offline Queue
- **Target Destination IDs (`src/navigation/manifest.ts`):**
  - `worker.trust.consent` ("Privacy Consent", `WIRED` + `UNVERIFIED`, `legacyTabId: 'dpdp-privacy'`)
  - `worker.appeals.submit` ("Raise Appeal", `WIRED` + `UNVERIFIED`, `legacyTabId: 'worker-appeals'`)
  - `worker.appeals.open` ("Active Appeals", `WIRED` + `UNVERIFIED`, `legacyTabId: 'worker-appeals-open'`)
  - `worker.scan.offline-queue` ("Offline Retry Queue", `NOT_AVAILABLE` / `PLANNED_BACKEND`)
- **Current UI Paths:**
  - Look at `src/views/ProductShellView.tsx:3286-3315`: `dpdp-privacy`, `worker-appeals`, and `worker-appeals-open` ALL fall into `src/components/SafetySosIncidentsPanel.tsx` instead of `src/components/DpdpConsentPanel.tsx` or `src/components/DisputesOpsPanel.tsx`!
  - `worker.scan.offline-queue` renders `src/components/PendingDestinationBlueprint.tsx` while `src/domain/offlineActionQueue.ts` and `src/components/OfflineQrTokenCard.tsx` already exist!
- **Backend, Schema & Security Gaps:**
  - Wire appeal submission + evidence upload to `server/v4DisputeEvidencePackVerifier.ts` (`Maker`: `WORKER` | `AGENCY`, `Checker`: `ADMIN` | `BUYER` with `checkerUserId !== makerUserId`, `mfaStepUpAgeSeconds <= 300`, raw PII blocked).
  - Expose durable offline scan queue inspection & supervised >15m recovery escalation route (`POST /api/v1/gate/offline-recoveries` backed by `gm25_supervised_offline_recoveries`, keeping QR expiry locked strictly to `15m`).
- **UX State Requirements:**
  - Dedicated DPDP view (`DpdpConsentPanel.tsx`) letting workers inspect/withdraw consent (`dpdp-2026.1`) cleanly without wading through SOS incident controls.
  - Offline Queue view shows queued scan age, `>15m` supervised sign-off warning (`supervisedRecoveryNotice`), and `Retry sync` (`min-h-11`), with zero storage of raw secrets (`OfflineQrTokenCard.tsx`).
  - Zero PII echo in appeal rejection banners (`v4DisputeEvidencePackVerifier.ts`); `0 dark:*`; `₹0` worker fee badge.
- **Promotion Verification (`VERIFIED` Gate):**
  - `npx tsx --test server/v4DisputeEvidencePackVerifier.test.ts` + Playwright worker E2E (`e2e/smoke.spec.ts` + `e2e/mobile.spec.ts`) verifying `/worker` DPDP, Appeal, and Offline Queue flows.

---

## 5. Surface: `PUBLIC` (`7` modules / `33` destinations)

### Spec PUB-01 — 9-Slug Public Catalog & Pilot / Partner Intake Portal (`0 -> 9+ VERIFIED`)
- **Target Destination IDs (`src/navigation/manifest.ts`):**
  - `public.overview.home` ("Platform Home"), `public.overview.cities` ("Operating Cities"), `public.overview.zero-fee` ("₹0 Worker Fee Pledge")
  - `public.hotels.overview` ("Hotel Operations"), `public.hotels.demo` ("Request Walkthrough")
  - `public.agencies.overview` ("Agency Dispatch")
  - `public.security.dpdp` ("DPDP & Privacy Controls"), `public.security.audit` ("Security & Isolation"), `public.pricing.overview` ("Transparent Pricing")
  - *(All `33` PUBLIC destinations in `src/navigation/manifest.ts` currently sit at `NOT_AVAILABLE` / `PLANNED_BACKEND`.)*
- **Current UI Paths:**
  - `src/views/LandingPage.tsx` handles `/` (`home` + role CTAs for `/buyer`, `/agency`, `/worker`, `/login`), while sub-routes render `src/components/PendingDestinationBlueprint.tsx` inside the workspace catalog.
- **Backend, Schema & Security Gaps:**
  - **Mount Public Read Catalog in `server/index.ts`:** Serve `GET /api/v1/public/catalog` and `GET /api/v1/public/catalog/:slug` for all 9 slugs (`home`, `cities`, `zero-fee`, `hotels-overview`, `hotels-demo`, `agencies-overview`, `security-architecture`, `security-audit`, `pricing-overview`) with `X-Content-Type-Options: nosniff`, explicit `Cache-Control`, prototype-key allowlist (`Object.hasOwn` returning `404` on `__proto__`/`constructor`/`../etc/passwd`), `405` on `POST`/`PUT`/`DELETE`, and zero PII/secret leakage (contracted in `e2e/v4PendingPublicCatalog.spec.ts`).
  - **Intake Submission Endpoint (`hotels-demo` / `agencies-apply`):** Mount `POST /api/v1/public/intake` writing to `gm25_public_intake_submissions` (`db/migrations/033i_gm25_tables_and_rls.sql`), validating `locale IN ('en', 'te', 'hi', 'ta', 'kn')`, rejecting raw PII in notes (`server/v4PiiLogScrubber.ts`), enforcing `v4SlidingWindowRateLimiter.ts` + CSRF/honeypot abuse guard. No `SYSTEM` role.
- **UX State Requirements:**
  - Promote public catalog sub-pages in `src/views/LandingPage.tsx` (or lazy `src/views/PublicCatalogView.tsx`) so unauthenticated visitors can switch routes cleanly without requiring login or hitting "Not yet available".
  - `aria-busy="true"` while fetching catalog/submitting walkthrough form; clear `429 RateLimitBanner` / validation `ErrorBanner`; honest sandbox disclaimer (`Interactive Sandbox · synthetic pilot data only`); `375px` mobile layout with `<nav aria-label>`, `<main>`, contrast `>= 4.5:1`, `0 dark:*`, `₹0` worker fee pledge (never `Rs.`), and all 5 locales (`en`/`te`/`hi`/`ta`/`kn`).
- **Promotion Verification (`VERIFIED` Gate):**
  - `npx playwright test e2e/v4PendingPublicCatalog.spec.ts` (all 12 API contract tests) + `npx playwright test e2e/v4PanIndiaComplianceAndZeroFee.spec.ts` (Light Mode + WCAG AA + 5-locale + `₹0` fee) -> attach `evidenceRef` in `src/navigation/manifest.ts` to promote the 9 catalog destinations to `WIRED` + `VERIFIED`.

---

## 6. Manifest Promotion Audit Commands (Mandatory Before Merging `VERIFIED`)

```bash
npx tsc --noEmit
npx tsx --test src/navigation/manifest.test.ts
node scripts/check-pending-blueprints.mjs
node scripts/check-ui-rollout-gates.mjs
npx tsx --test server/v4DomainIntegrationSmoke.test.ts
npx playwright test e2e/v4PendingPublicCatalog.spec.ts e2e/v4PanIndiaComplianceAndZeroFee.spec.ts
```
