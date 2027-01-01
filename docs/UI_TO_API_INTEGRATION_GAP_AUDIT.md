# AtithiOps V4 — UI-to-API Integration Gap Audit (Live Workspace Snapshot)

> **Scope & Honesty Rule:** Every file path, line number, count, endpoint, and schema mismatch below is verified directly against the current files in this workspace. Earlier engineering documents/baselines (such as `scripts/ui-rollout-baseline.json` stamped `wave: "V4-08F.1"`, `uiKitVersion: "3.4.2"`, or prior snapshot notes citing `22 INTEGRATION_PENDING` and `9` wired `PUBLIC` routes) have drifted from the live codebase and are explicitly called out below.

---

## 1. Executive Summary & Snapshot Drift

Across the **51 modules / 288 destinations** declared in `src/navigation/manifest.ts`:

- **Live UI Wiring:** Only **52 / 288 (18.1%)** destination slots are `WIRED` across `ADMIN`, `BUYER`, `AGENCY`, and `WORKER`; **236 / 288 (81.9%)** remain `NOT_AVAILABLE` and route to `PendingDestinationBlueprint.tsx` ("Coming Soon" / blueprint cards in `src/views/ProductShellView.tsx:3094-3104, 3180-3193`).
- **Verification Debt:** Of the **52** `WIRED` destinations, **16 (30.8%)** still carry `verificationStatus: 'UNVERIFIED'` (no `evidenceRef`).
- **Public Surface:** **0 / 33** `PUBLIC` manifest destinations are `WIRED` in `manifest.ts`; `src/App.tsx:64-71` only routes `/` to `src/views/LandingPage.tsx` and role portals (`/buyer`, `/agency`, `/worker`, `/admin`, `/login`) to `ProductShellView`.
- **Snapshot Drift Check:**
  - `src/navigation/manifest.ts` in THIS snapshot has **0 `INTEGRATION_PENDING`** and **0 wired `PUBLIC`** destinations (all unbuilt slots use `planned(...)` -> `capabilityStatus: 'PLANNED_BACKEND'`, `deliveryStatus: 'NOT_AVAILABLE'`). Any external checklist claiming `22 INTEGRATION_PENDING` or `9 PUBLIC wired` reflects an older repository snapshot.
  - `scripts/ui-rollout-baseline.json:1-33` still points to `wave: "V4-08F.1"` and `uiKitVersion: "3.4.2"`, predating later Wave S/U/X and Unified Approvals additions.

---

## 2. Manifest & Surface Coverage Matrix (`src/navigation/manifest.ts`)

| Surface | Modules | Total Dests | `WIRED` (`VERIFIED` / `UNVERIFIED`) | `INTEGRATION_PENDING` | `NOT_AVAILABLE` | Live Auth / Shell Entry |
|---|---:|---:|---:|---:|---:|---|
| `ADMIN` | 12 | 70 | **19** (`15` / `4`) | 0 | 51 | `/admin` (`ProductShellView.tsx`) |
| `BUYER` | 12 | 68 | **14** (`9` / `5`) | 0 | 54 | `/buyer` (`ProductShellView.tsx`) |
| `AGENCY` | 12 | 69 | **13** (`8` / `5`) | 0 | 56 | `/agency` (`ProductShellView.tsx`) |
| `WORKER` | 8 | 48 | **6** (`4` / `2`) | 0 | 42 | `/worker` (`ProductShellView.tsx`) |
| `PUBLIC` | 7 | 33 | **0** (`0` / `0`) | 0 | 33 | `/` (`LandingPage.tsx` only) |
| **Total** | **51** | **288** | **52** (`36` / `16`) | **0** | **236** | — |

### All 16 `WIRED` Destinations Missing `evidenceRef` (`verificationStatus: 'UNVERIFIED'`)

1. **ADMIN (4):**
   - `admin.bookings.shortfall-alerts` (`legacyTabId: 'live-muster'`, `src/navigation/manifest.ts:99`)
   - `admin.bookings.no-show-queue` (`legacyTabId: 'standby-replacements'`, `src/navigation/manifest.ts:100`)
   - `admin.bookings.bulk-calendar` (`legacyTabId: 'schedule-calendar'`, `src/navigation/manifest.ts:101`)
   - `admin.approvals.history` (`legacyTabId: 'unified-approvals'`, `src/navigation/manifest.ts:116`)
2. **BUYER (5):**
   - `buyer.bookings.calendar` (`legacyTabId: 'schedule-calendar'`)
   - `buyer.gate.live-muster` (`legacyTabId: 'live-muster'`)
   - `buyer.gate.replacements` (`legacyTabId: 'standby-replacements'`)
   - `buyer.approvals.pending-reports` (`legacyTabId: 'unified-approvals'`)
   - `buyer.approvals.history` (`legacyTabId: 'approval-history'`)
3. **AGENCY (5):**
   - `agency.jobs.confirmed` (`legacyTabId: 'schedule-calendar'`)
   - `agency.jobs.quotes` (`legacyTabId: 'quote-builder'`)
   - `agency.jobs.amendments` (`legacyTabId: 'unified-approvals'`)
   - `agency.dispatch.replacements` (`legacyTabId: 'standby-replacements'`)
   - `agency.standby.pool` (`legacyTabId: 'standby-pool'`)
4. **WORKER (2):**
   - `worker.schedule.offers` (`legacyTabId: 'standby-replacements'`)
   - `worker.schedule.upcoming` (`legacyTabId: 'schedule-calendar'`)

> **Admin Catalog Visibility Guard:** `ProductShellView.tsx:3094` suppresses `selectedPendingDest` for `ADMIN` outside `roadmap-browser` (`ProductShellView.tsx:3180-3193`), whereas non-admin roles render `PendingDestinationBlueprint` directly on pending drawer selections.

---

## 3. Unmounted / Orphaned Backend APIs (Mounted in Server, Zero UI Callers)

1. **Entire Wave Safety & SOS API (`server/safetySosApi.ts`, mounted at `server/index.ts:815-824`) — ZERO callers anywhere in `src/`:**
   - `GET /api/v1/safety/summary` (`server/safetySosApi.ts:1033`)
   - `GET / POST /api/v1/safety/incidents` (`1203`)
   - `POST /api/v1/safety/incidents/:id/propose` (`1408`) & `POST /api/v1/safety/incidents/:id/decide` (`1518`)
   - `GET / POST /api/v1/safety/sos` (`1720`) & `POST /api/v1/safety/sos/:id/ack` (`1922`) — **critical UX/compliance gap:** frontend safety/DPDP panels (`WorkerTrustPanel.tsx`, `DisputesOpsPanel.tsx`, `FinalSixOpsPanel.tsx`, `DpdpConsentPanel.tsx`) still hit older `/api/v1/trust/*`, `/api/v1/disputes/*`, `/api/wave-s/dpdp/*`, and `/api/v1/pilot-ops/dpdp-consents` endpoints and never reach `safetySosApi.ts`.
   - `GET / POST /api/v1/safety/appeals` (`2050`), `POST /api/v1/safety/appeals/:id/propose` (`2203`), `POST /api/v1/safety/appeals/:id/decide` (`2312`)
   - `GET /api/v1/safety/dpdp` (`2524`), `GET / POST /api/v1/safety/dpdp/requests` (`2633`), `GET / POST /api/v1/safety/dpdp/consents` (`2704`)
2. **Feature-Flag Evaluation Read Endpoint (`server/waveUApi.ts:819`) — ZERO callers in `src/`:**
   - `GET /api/wave-u/admin/feature-flags/check` is implemented in `waveUApi.ts` but unused by `AdminControlsPanel.tsx` or shell boot.
3. **Team Lead No-Show Sweep Endpoint (`server/waveXApi.ts:1024`) — ZERO callers in `src/`:**
   - `POST /api/wave-x/team-leads/no-show-sweep` is unmounted inside `TeamLeadOpsPanel.tsx` (`180-430`), leaving automated captain no-show sweep inaccessible from UI.
4. **Legacy Integration / Stub Endpoints (`server/index.ts`):**
   - `POST /api/integrations/whatsapp/send`, `POST /api/integrations/razorpay/orders`, and `POST /api/invoices/draft-pdf` have no UI callers in `src/`.
   - `POST /api/qr/mint` only appears in `ArchitectureView.tsx:150`, `src/data/screenRegistry.ts:126,135`, and tests — live UI gate minting uses `/api/v1/assignments/:id/gate-token` instead.

---

## 4. UI Fallbacks, Local-Only Flows, Fake Views & Swallowed Catches

### A. UI Panels Falling Back to Local State, Demo Fixtures, or Misleading Modes

1. **Agency CSV Roster Importer (`src/components/AgencyCsvImportPanel.tsx:1-508`) — 100% Client-Side Only:**
   - Header (`lines 4-8`) and code (`lines 31-37` `SAMPLE_CSV`, client-only preview + JSON/CSV blob download) contain **zero `/api/` calls**.
   - Meanwhile, the real server endpoint `POST /api/v1/core-ops/roster-imports` lives only inside `CoreOpsPanel.tsx`, not under the `csv-import` (`agency.crew.csv-import`) destination (`ProductShellView.tsx:3604-3605`).
2. **Unified Approval History Is Fake (`src/views/ProductShellView.tsx:3243-3259`, `src/components/UnifiedApprovalsPanel.tsx:628, 741-746, 1113`):**
   - Selecting `approval-history` (`admin.approvals.history` / `buyer.approvals.history`) passes `initialViewMode="history"` (`ProductShellView.tsx:3249`), yet `UnifiedApprovalsPanel.loadQueue` still queries `GET /api/v1/approvals/queue` (pending items only) and merely renders a different subtitle (`copy.historySubtitle` at `line 1113`). `server/unifiedApprovalsApi.ts` exposes no completed-decisions history endpoint on `unified_approval_decisions`.
   - Furthermore, `ADMIN` still retains a redundant legacy `approvals` tab (`ProductShellView.tsx:3328-3475`) whose own copy (`line 3344`) calls it partial while `unified-approvals` sits separately.
3. **Worker Default Demo Shift & Empty Initial Detail (`src/components/WorkerMyShiftPanel.tsx:58-85, 119-123`, `src/views/ProductShellView.tsx:1084-1120, 1276, 3617-3635, 3740-3789`):**
   - Standalone `WorkerMyShiftPanel` defaults props to synthetic demo values (`shiftCode = 'BK-2601'`, `roleTitle = 'Banquet Server'`, `venueName = 'Grand Palace Convention, Gate 2'`).
   - After `WORKER` login (`ProductShellView.tsx:1276`), `loadBookings()` fetches the booking list (`1084-1120`) without auto-loading `detail` (`loadBookingDetail`). Consequently `detail?.booking` and `detail?.assignments[0]` remain `undefined` on landing (`my-shift` renders `'UNASSIGNED'` + `hasActiveAssignment={false}` at `3621-3632`; `scan-qr` renders the empty `"No active shift assigned yet"` card at `3764-3789`) until the worker manually opens Bookings and selects a row.
4. **Buyer Muster Static Fallback & Error Suppression (`src/components/BuyerMusterPanel.tsx:88-121, 786, 862-903`):**
   - Unauthenticated renders seed `PREVIEW_MUSTER_ROWS` (`88-121`).
   - In the initial `useEffect` (`876-896`), `listShiftAlerts` and `listFinanceShiftCloses` set errors only when `res.mode === 'ERROR'`, silently dropping `'OFFLINE'` failures (unlike `listStandbyPool` at `885-888` which always surfaces `standbyError`).
5. **Non-Live Prototype Views & Payment Simulation:**
   - `src/views/EnterpriseHubView.tsx` (`INITIAL_APPROVALS`, local-only approval/reconciliation workbench), `src/views/WireframesView.tsx` (synthetic Vizag preview fixtures), and `src/domain/paymentProvider.ts` (`MockPaymentProvider`) remain static/sandboxed simulations separate from `ProductShellView`.

### B. Silent / Swallowed `catch` Handlers (Verified Live Sites)

- **Silent sentinel returns without error telemetry or UI surface:**
  - `src/components/OfflineQrTokenCard.tsx:87-88` — `copyBackupCodeSafely` catches and returns `false` with no diagnostic detail.
  - `src/domain/offlineActionQueue.ts:116-117` — `decodeBase64UrlUtf8` catches `TextDecoder` errors and returns `null`.
  - `src/domain/offlineActionQueue.ts:602` — `.catch(() => undefined)` while closing IndexedDB handle.
  - `src/domain/policyPack.ts:104-105` — `isValidHttpsUrl` catches URL parse errors and returns `false`.
  - `src/views/WireframesView.tsx:318-319` — catches `recommendBestTierForEvents` exception and returns `null`.
  - `src/views/ProductShellView.tsx:4964` — logout `keepalive` fetch uses `.catch(() => undefined)`.
  - `src/components/AgencyCsvImportPanel.tsx:118-120` — catches file read failures into a generic file-type string.
- **Unchecked `.json().catch(() => null)` parsing in panel fetchers (masks HTML 502/504 gateway error bodies behind generic `HTTP_<status>` instead of `NON_JSON_RESPONSE` as done in `ProductShellView.tsx:964-989`):**
  - `src/components/AdminMfaPanel.tsx:155, 204`
  - `src/components/ScheduleCalendarPanel.tsx:232, 436, 504`
  - `src/components/StandbyReplacementsPanel.tsx:1258, 1343, 1417, 1476, 1546, 1641, 1751`
  - `src/components/UnifiedApprovalsPanel.tsx:758, 856, 976, 1013`
  - `src/domain/productApiClient.ts:1744, 1799`

> **Note on CSRF Headers:** Verified in `src/views/ProductShellView.tsx:934-940` and `src/domain/productApiClient.ts` — `buildCookieRequestHeaders` automatically attaches `X-CSRF-Token` for state-changing HTTP methods (`includeCsrf` defaults to `true`), so CSRF headers are **not** missing on panels using `buildCookieRequestHeaders` or `pilotOpsFetch`.

---

## 5. Client-vs-Server Contract, Security & i18n Mismatches

1. **`P0` Breaking Schema Mismatch — `BUYER` Marketplace Compliance Docs Fail Closed:**
   - **Server (`server/waveCApi.ts:489-497, 947-953`):** When `principal.role === 'BUYER'`, `GET /api/v1/marketplace/compliance-docs` projects and maps **only** `{ id, docType, expiryDate, status, effectiveStatus }`, deliberately stripping `tenantId`, `agencyUserId`, `refMasked`, and `createdAt`.
   - **Client (`src/domain/waveCClient.ts:53-63`):** `complianceDocRecordSchema` requires `tenantId`, `agencyUserId`, `refMasked` (`MASKED_COMPLIANCE_REF_REGEX`), and `createdAt` unconditionally (`ComplianceOps` table in `MarketplaceOpsPanel.tsx:337-345` also reads `row.original.refMasked` and `row.original.createdAt`).
   - **Impact:** Any authenticated `BUYER` opening Compliance Docs fails `zod/mini` schema validation on 200 OK.
2. **`P0` 4-Role Contract Drift (`OPERATOR` / `OPERATOR_ADMIN` / `SYSTEM`):**
   - `src/domain/waveRClient.ts:23` and `server/waveRApi.ts:79` both define `CONTEXT_ROLE_CODES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'OPERATOR']`, contradicting the strict 4-role (`ADMIN | BUYER | AGENCY | WORKER`) contract in `src/domain/productApiClient.ts:12` and `src/navigation/manifest.ts:9`.
   - Legacy domain modules (`src/domain/rbac.ts`, `src/domain/wireframes.ts`, `src/views/WireframesView.tsx`) still reference `'OPERATOR_ADMIN'`, and `server/index.ts` (`/api/integrations/whatsapp/send`) checks `'SYSTEM'`.
3. **`P1` Server Returns `nextCursor`, Frontend Ignores / Drops Pagination:**
   - `src/components/AdminControlsPanel.tsx:198-209`: Requests `/api/wave-u/admin/tenants`, `/api/wave-u/admin/feature-flags`, and `/api/wave-u/admin/control-audit` typed as `{ items: ... }`, discarding `nextCursor` returned by `server/waveUApi.ts:498, 812, 1087` (no cursor state or "Load More" button).
   - `src/components/FinalSixOpsPanel.tsx:130, 142`: Calls `fetchWorkerPayoutTracker(t, { limit: 20 })` (`W-06`) and `fetchRosterBlasts(t, { limit: 15 })` (`C10`) with no `cursor` state or pagination controls, despite `src/domain/waveSClient.ts:42, 76` validating `nextCursor`.
   - `src/components/BuyerMusterPanel.tsx:757-761, 935`: Calls `fetchVenuesCoverage({ from, to, limit: 50 })` without storing or advancing `nextCursor`.
   - `src/components/ActiveSessionsPanel.tsx:117-158`: Calls `GET /api/v1/auth/sessions` without pagination params/cursor UI.
   - *(Note: `TeamLeadOpsPanel.tsx:202, 221` aligns with `server/waveXApi.ts`, which omits `nextCursor` entirely on `team-leads` and `attestations` — a server+client unbounded-list gap.)*
4. **`P1` Missing Receipt `receiptSha256` & Live MFA Step-Up Expiry Timers:**
   - `server/unifiedApprovalsApi.ts:682-702` & `src/components/UnifiedApprovalsPanel.tsx:95-107, 1187-1207`: Decision persistence/response returns `{ id, mfaGrantId, nextStatus }` with **no cryptographic `receiptSha256` digest** shown to approvers or persisted in decision receipts.
   - `src/components/UnifiedApprovalsPanel.tsx:920-1044`: Prompts fresh MFA step-up per click without caching/displaying active grant `expiresAt`; `src/components/AdminMfaPanel.tsx:793-816` formats `stepUpResult.expiresAt` once statically without a countdown or stale-token invalidation (unlike `ProductShellView.tsx:700`, which ticks `sessionSecondsRemaining`).
5. **`P1` / `P2` Locale Coverage (3/5 Locales) & 23 Unlocalized Panels (`src/i18n/`):**
   - `src/i18n/index.tsx:9-21` supports **only 3 locales** (`'en' | 'te' | 'hi'`), missing **Tamil (`ta`)** and **Kannada (`kn`)**. The same 3-locale restriction is hardcoded in `BuyerMusterPanel.tsx:132`, `DpdpConsentPanel.tsx:57`, `WorkerTrustPanel.tsx:82`, `UnifiedApprovalsPanel.tsx:412`, and `waveDClient.ts:103`.
   - **23 of 32 (`71.9%`) `*Panel.tsx` modules do not import `useI18n()` at all** (`ActiveSessionsPanel`, `AdminControlsPanel`, `AdminMfaPanel`, `CommercialOpsPanel`, `CoreOpsPanel`, `DayOneOpsPanel`, `DisputesOpsPanel`, `FinalSixOpsPanel`, `FinalViewsPanel`, `FinanceReportsPanel`, `GovernanceOpsPanel`, `MarketplaceOpsPanel`, `OnboardingOpsPanel`, `OpsEnginePanel`, `OpsViewsPanel`, `OwnerCommandCentrePanel`, `PortalReadViewsPanel`, `ReadinessViewsPanel`, `ScheduleCalendarPanel`, `ShellAuthOpsPanel`, `TeamLeadOpsPanel`, `UserDirectoryPanel`, `WorkerTrustPanel`) and remain English-only under language switch.
   - `src/i18n/index.tsx:28-39` reads/writes `window.localStorage['atithiops.lang']` (acceptable for UI preference only, should be guarded consistently). Form drafts do **not** wipe on locale change (panels are not keyed by `lang`), though untranslated panels fail Telugu/Hindi/Tamil/Kannada +35% expansion checks.

---

## 6. Collision-Free Priority Remediation Plan (Arena 1 / Arena 2 / ChatGPT #1)

File ownership is strictly partitioned below so all three streams can execute in parallel with zero merge conflicts.

| Priority | Gap Summary | Arena 1 (Backend & Shared Zod Contracts) | Arena 2 (Frontend Shell, Panels & i18n) | ChatGPT #1 (Verification, Tests & Governance) |
|---|---|---|---|---|
| **P0-1** | `BUYER` fails closed on `/api/v1/marketplace/compliance-docs` | Add role-aware `buyerComplianceDocSchema` + union page schema in `src/domain/waveCClient.ts`, OR project safe masked `refMasked` + `createdAt` in `server/waveCApi.ts` | Update `MarketplaceOpsPanel.tsx:337-345` column renderers to tolerate `BUYER` redacted projection cleanly | Add `BUYER` + `AGENCY` + `ADMIN` contract tests asserting 200 payload passes client Zod parser |
| **P0-2** | Role enum drift (`OPERATOR`, `OPERATOR_ADMIN`, `SYSTEM`) | Remove `'OPERATOR'` from `server/waveRApi.ts:79` & `src/domain/waveRClient.ts:23`; purge `OPERATOR_ADMIN` / `SYSTEM` outside documented exemptions | Update `ShellAuthOpsPanel.tsx` / role badge maps for strict 4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) | Add static repo guard failing on any 5th role outside allowlisted legacy archival docs |
| **P0-3** | Worker lands with `detail === null` on `my-shift` & `scan-qr` | *(Optional)* Return primary `activeAssignmentSummary` on `GET /api/v1/bookings` or `/api/v1/me` | Auto-select first active shift & call `loadBookingDetail` on `WORKER` bootstrap in `ProductShellView.tsx` | Playwright E2E: `WORKER` login -> immediate `my-shift` live card & `scan-qr` readiness |
| **P0-4** | `server/safetySosApi.ts` (12+ endpoints) has 0 UI callers | Verify/freeze `/api/v1/safety/*` response schemas & add client wrapper `src/domain/safetySosClient.ts` | Wire `/api/v1/safety/*` into `WorkerTrustPanel.tsx`, `DisputesOpsPanel.tsx`, and `DpdpConsentPanel.tsx` (retire legacy fragmented calls) | Integration tests covering SOS trigger -> ack (`safetySosApi.ts`) & incident/appeal propose -> decide |
| **P1-1** | Fake `approval-history` mode + duplicate `approvals` tab | Add `GET /api/v1/approvals/history` keyset endpoint on `unified_approval_decisions` + `receiptSha256` field in `server/unifiedApprovalsApi.ts` | Wire `UnifiedApprovalsPanel.tsx` `viewMode="history"` to `/history`, show `receiptSha256`, retire duplicate `approvals` block in `ProductShellView.tsx:3328-3475` | Unit + API tests verifying decision `receiptSha256` determinism and history keyset pagination |
| **P1-2** | Agency `csv-import` destination never uploads to PG16 | Ensure `POST /api/v1/core-ops/roster-imports` returns full validation summary + SHA-256 batch digest | Connect `AgencyCsvImportPanel.tsx` `"Submit Verified Roster"` CTA to `/api/v1/core-ops/roster-imports` while preserving local preflight | Contract test verifying formula-injection rejection and end-to-end agency CSV submit |
| **P1-3** | Dropped `nextCursor` across `AdminControlsPanel`, `FinalSixOpsPanel`, `BuyerMusterPanel`, `ActiveSessionsPanel`, `TeamLeadOpsPanel` | Add keyset `nextCursor` to `server/waveXApi.ts` (`team-leads`, `attestations`) and `GET /api/v1/auth/sessions` | Wire `"Load More"` / `DataTableShell` `nextCursor` handlers in `AdminControlsPanel.tsx`, `FinalSixOpsPanel.tsx`, `BuyerMusterPanel.tsx`, `ActiveSessionsPanel.tsx`, `TeamLeadOpsPanel.tsx` | Regression tests asserting `nextCursor !== null` triggers page 2 fetch without duplicates |
| **P1-4** | `GET /api/wave-u/admin/feature-flags/check` & `POST /api/wave-x/team-leads/no-show-sweep` orphaned | Verify RBAC & idempotency on `waveUApi.ts:819` and `waveXApi.ts:1024` | Expose flag evaluator probe in `AdminControlsPanel.tsx` and admin/buyer No-Show Sweep CTA in `TeamLeadOpsPanel.tsx`; add live `expiresAt` countdown to `AdminMfaPanel.tsx` | Role-matrix tests for sweep & flag evaluation + MFA expiry timer unit test |
| **P2-1** | Missing `ta`/`kn` locales + 23 unlocalized `*Panel.tsx` modules + silent `.json().catch(() => null)` | Export canonical typed i18n keys (`en`, `te`, `hi`, `ta`, `kn`) and standardize shared HTTP `readJsonOrError` helper | Add `useI18n()` across remaining 23 panels, replace silent `.json().catch(() => null)` with `Content-Type`/status diagnostics, surface `BuyerMusterPanel` `OFFLINE` banner | Run 5-locale parity & Tamil/Kannada `+35%` mobile (`375px`) overflow visual checks via Playwright |
| **P2-2** | 16 `UNVERIFIED` manifest entries & stale `scripts/ui-rollout-baseline.json` | *(No server changes)* | Add honest `PUBLIC` footer/route links for high-value Trust/Pricing destinations or keep `NOT_AVAILABLE` explicitly documented | Generate Playwright evidence refs (`evidenceRef`) for all 16 `UNVERIFIED` wired destinations & refresh `scripts/ui-rollout-baseline.json` |
