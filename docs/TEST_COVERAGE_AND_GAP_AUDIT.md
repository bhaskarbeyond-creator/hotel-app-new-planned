# AtithiOps V4 — Test Coverage & Integration Gap Audit (Live Workspace Snapshot)

> **Scope & Evidence Standard:** Every file path, line number, HTTP status count, skip condition, E2E selector, and CI command below is verified directly against the live workspace snapshot (`package.json`, `.github/workflows/ci.yml`, `playwright.config.ts`, `server/*.ts`, `e2e/*.spec.ts`, `src/**/*`). Zero application or test files were modified during this audit.

---

## 1. Executive Summary & Test Runner Disconnect

Across **26** modular routers (`server/*Api.ts`), **17** top-level handlers in `server/index.ts`, **36** core server test suites (`server/*.test.ts` excluding `v4*`), **12** `server/v4*.test.ts` modules, **3** frontend unit suites (`src/**/*.test.ts`), and **24** Playwright E2E tests (`e2e/*.spec.ts`), the largest blind spot is **structural isolation between layers**:

1. **`npm test` Runs Only 9 Files (`package.json:12`):** Executes `src/domain/domain.test.ts` plus **8 of 36** core server suites (`server.test.ts`, `whatsapp.test.ts`, `razorpayPayments.test.ts`, `pilotModules.test.ts`, `integrations.test.ts`, `pilotOps.test.ts`, `waveB.test.ts`, `waveC.test.ts`). **28 core server suites (77.8%)**, all **12** `server/v4*.test.ts` files, `src/navigation/manifest.test.ts`, and `src/ui/v3Primitives.test.ts` never run under `npm test`.
2. **CI `verify` Skips Live SQL (`DATABASE_URL` Unset, `.github/workflows/ci.yml:10-65`):** All 36 core suites execute in `verify` without PostgreSQL, causing **29 suites** (`28` `{ skip: !process.env.DATABASE_URL }` / `{ skip: !liveDbUrl }` blocks + `server/waveS.test.ts:407` `t.skip(...)`) to silently skip every live PG16 transaction/RLS check in PR fast checks. Meanwhile, `src/ui/v3Primitives.test.ts` (7 unit tests for `ArrivalRadialRing`, `GstSplitDonut`, `SettlementWaterfall`, `VenueScheduleGantt`, `CommandPalette`) and all **12** `server/v4*.test.ts` files are **omitted from both `package.json` and `.github/workflows/ci.yml`**.
3. **CI `postgres16` Never Tests Cookie Sessions or Admin MFA Against Real PG16 (`.github/workflows/ci.yml:81-417`):** `postgres16` executes 29 core suites with `DATABASE_URL`, **excluding 7 core suites** (`adminMfa.test.ts`, `cookieSession.test.ts`, `integrations.test.ts`, `pilotModules.test.ts`, `razorpayPayments.test.ts`, `server.test.ts`, `whatsapp.test.ts`). Neither `server/adminMfa.test.ts` (`pgPool=false`, 15 tests) nor `server/cookieSession.test.ts` (`pgPool=false`, 32 tests) has any live PostgreSQL suite — `admin_mfa`, `admin_mfa_recovery_codes`, `admin_step_up_grants`, `cookie_sessions`, and `lookup_cookie_session_by_digest()` are exercised only against `createInMemoryAdminMfaService` / `createInMemoryProductRepository`.
4. **CI `e2e` Runs Static `vite preview` + 41 `route.fulfill` Mocks (`playwright.config.ts:24-26`, `.github/workflows/ci.yml:578-615`):** Playwright never boots `server/index.ts` or PostgreSQL 16. Instead, `e2e/smoke.spec.ts` (`39` `route.fulfill` calls across `9` `page.route` hooks), `e2e/mobile.spec.ts:203-250` (falls back to `route.fulfill` whenever `PLAYWRIGHT_API_BASE_URL` is unset), and `e2e/stress.spec.ts` (`2` `page.route` hooks) stub API responses in-browser. As a result, live UI-to-API schema/auth mismatches (e.g. `BUYER` compliance-doc `403`, fake `UnifiedApprovalsPanel` history mode, zero UI callers for `safetySosApi.ts`) pass CI green with zero friction.

---

## 2. Backend Router & Endpoint Test Matrix (`server/*Api.ts` + `server/index.ts`)

### A. Modular Wave & Domain Routers (`server/*Api.ts`) vs `server/*.test.ts`

> Legend: **Tests** = `test()` count; **HTTP** = real `node:http` request roundtrip; **PG16** = conditional/live `Pool` tests (`DATABASE_URL`/`liveDbUrl`); **Mock** = uses `createMockPool` / `createInMemory*`; **401/403/405/422** = explicit assertions/mentions of negative HTTP codes in suite.

| Router / Module | Test Suite (`server/`) | In `npm test`? | In CI `postgres16`? | Tests | HTTP | PG16 Skip Guard | Mock Fallback | `401` | `403` | `405` | `422` | Specific Endpoint / Assertion Gaps |
|---|---|---|---|---:|:---:|---|:---:|---:|---:|---:|---:|---|
| `productApi.ts` (`/api/v1/auth/*`, `/me`, `/bookings`, `/assignments`, `/reports`, `/disputes`) | `server.test.ts`, `pg.integration.test.ts`, `waveB.test.ts`, `pilotGoldenPath.test.ts` | Partial (`server`, `waveB`) | Partial (`pg.integration`, `pilotGoldenPath`, `waveB`) | 45 | Yes | `pg.integration` (no skip), `waveB:408`, `pilotGoldenPath:391` | Yes (`server`, `waveB`) | 50 | 47 | 2 | 33 | `server.test.ts` has `405=0` and runs mock-only; `pg.integration.test.ts` has `405=0, 422=0`. |
| `productApi.ts` (Cookie sessions `/api/v1/auth/session*`, CSRF) | `cookieSession.test.ts` | **No** | **No** | 32 | Yes | **None (no PG16 tests)** | **Mock only** | 20 | 37 | **0** | **0** | Zero live PG16 tests for `cookie_sessions` / `lookup_cookie_session_by_digest()`; `405=0`, `422=0`. |
| `productApi.ts` + `adminMfa.ts` (`/api/v1/auth/mfa/*`) | `adminMfa.test.ts` | **No** | **No** | 15 | Yes | **None (no PG16 tests)** | **Mock only** | 5 | 25 | **0** | **0** | Zero live PG16 tests for `admin_mfa`, `admin_mfa_recovery_codes`, `admin_step_up_grants`; `405=0`, `422=0`. |
| `attendanceCoverageApi.ts` (`/api/v1/venues/coverage`, `/attendance-summary`) | `attendanceCoverageApi.test.ts` | **No** | Yes | 6 | Yes | `:1346` `!liveDbUrl` | Yes | 3 | 12 | 5 | **0** | `422=0`. |
| `opsEngineApi.ts` (`/api/v1/ops-engine/*`) | `opsEngine.test.ts` | **No** | Yes | 5 | Yes | `:604` `!DATABASE_URL` | Yes | 4 | 8 | **0** | **0** | `405=0`, `422=0`; `:566` weak `>= 0` index check. |
| `pilotOpsApi.ts` (`/api/v1/pilot-ops/*`) | `pilotOps.test.ts` | Yes | Yes | 2 | Yes | `:452` `!DATABASE_URL` | Yes | 5 | 11 | **0** | **0** | Only 2 tests total (1 mock, 1 PG16); `405=0`, `422=0`. |
| `safetySosApi.ts` (`/api/v1/safety/*`) | `safetySosApi.test.ts` | **No** | Yes | 41 | Yes | `:1691` `!DATABASE_URL` | Yes | 2 | 17 | **0** | **0** | `405=0`, `422=0`; only `2` `401` checks across 41 tests; zero UI callers in `src/`. |
| `schedulingApi.ts` (`/api/v1/schedule/*`, `/schedule-changes`) | `schedulingApi.test.ts` | **No** | Yes | 6 | Yes | `:1128` `!liveDbUrl` | Yes | 2 | 11 | 2 | **0** | `422=0`. |
| `standbyReplacementApi.ts` (`/api/v1/swap-requests*`, `/quotes`) | `standbyReplacementApi.test.ts` | **No** | Yes | 6 | Yes | `:1729` `!liveDbUrl` | Yes | 2 | 9 | **0** | **0** | `405=0`, `422=0`. |
| `unifiedApprovalsApi.ts` (`/api/v1/approvals/*`) | `unifiedApprovalsApi.test.ts` | **No** | Yes | 48 | Yes | `:2328` `!liveDbUrl` | Yes | 2 | 21 | **0** | **0** | `405=0`, `422=0`; missing completed-decisions history endpoint not caught. |
| `waveCApi.ts` (`/api/v1/marketplace/*`) | `waveC.test.ts` | Yes | Yes | 8 | Yes | `:461` `!DATABASE_URL` | Yes | 7 | 14 | **0** | **0** | `405=0`, `422=0`. |
| `waveDApi.ts` (`/api/v1/trust/*`) | `waveD.test.ts` | **No** | Yes | 3 | Yes | `:472` `!DATABASE_URL` | Yes | 5 | 7 | **0** | **0** | `405=0`, `422=0`. |
| `waveEApi.ts` (`/api/v1/commercial/*`) | `waveE.test.ts` | **No** | Yes | 3 | Yes | `:725` `!DATABASE_URL` | Yes | 5 | 9 | **0** | **0** | `405=0`, `422=0`. |
| `waveFApi.ts` (`/api/v1/governance/*`) | `waveF.test.ts` | **No** | Yes | 3 | Yes | `:568` `!DATABASE_URL` | Yes | 5 | 8 | **0** | **0** | **`GET /api/v1/governance/outbox/dead-letter` (`waveFApi.ts:919`) has 0 tests**; `405=0`, `422=0`. |
| `waveIApi.ts` (`/api/v1/disputes/*`) | `waveI.test.ts` | **No** | Yes | 5 | Yes | `:545` `!DATABASE_URL` | Yes | 3 | 11 | **0** | **0** | `405=0`, `422=0`. |
| `waveJApi.ts` (`/api/v1/finance-reports/*`) | `waveJ.test.ts` | **No** | Yes | 4 | Yes | `:282` `!DATABASE_URL` | Yes | 4 | 7 | 4 | **0** | `422=0`. |
| `waveKApi.ts` (`/api/v1/portals/*`) | `waveK.test.ts` | **No** | Yes | 3 | Yes | `:277` `!DATABASE_URL` | Yes | 4 | 8 | 4 | **0** | `422=0`. |
| `waveLApi.ts` (`/api/v1/ops-views/*`) | `waveL.test.ts` | **No** | Yes | 3 | Yes | `:253` `!DATABASE_URL` | Yes | 4 | 9 | 4 | **0** | `422=0`. |
| `waveMApi.ts` (`/api/v1/readiness-views/*`) | `waveM.test.ts` | **No** | Yes | 3 | Yes | `:298` `!DATABASE_URL` | Yes | 4 | 7 | 4 | **0** | `422=0`. |
| `waveNApi.ts` (`/api/v1/final-views/*`) | `waveN.test.ts` | **No** | Yes | 3 | Yes | `:295` `!DATABASE_URL` | Yes | 4 | 7 | 4 | **0** | `422=0`. |
| `waveOApi.ts` (`/api/v1/onboarding/*`) | `waveO.test.ts` | **No** | Yes | 3 | Yes | `:362` `!DATABASE_URL` | Yes | 6 | 14 | 7 | **0** | `422=0`. |
| `wavePApi.ts` (`/api/v1/core-ops/*`) | `waveP.test.ts` | **No** | Yes | 3 | Yes | `:324` `!DATABASE_URL` | Yes | 6 | 21 | 4 | **0** | `422=0`. |
| `waveQApi.ts` (`/api/v1/day-one/*`) | `waveQ.test.ts` | **No** | Yes | 2 | Yes | `:326` `!DATABASE_URL` | Yes | 5 | 12 | 7 | **0** | `422=0`. |
| `waveRApi.ts` (`/api/wave-r/*`) | `waveR.test.ts` | **No** | Yes | 2 | Yes | `:353` `!DATABASE_URL` | Yes | 4 | 7 | 3 | **0** | `422=0`. |
| `waveRApi.ts` + `wavePApi.ts` + `waveSApi.ts` + `waveQApi.ts` (Hardening) | `waveT.test.ts` | **No** | Yes | 2 | Yes | `:170` `!DATABASE_URL` | No | **0** | 3 | **0** | **0** | `401=0, 405=0, 422=0`. |
| `waveSApi.ts` (`/api/wave-s/*`) | `waveS.test.ts` | **No** | Yes | 3 | Yes | `:407` inline `t.skip(...)` | Yes | 3 | 7 | 4 | **0** | Uses imperative `t.skip()` instead of declarative option; `422=0`. |
| `waveUApi.ts` (`/api/wave-u/*`) | `waveU.test.ts` | **No** | Yes | 2 | Yes | `:334` `!DATABASE_URL` | Yes | 4 | 14 | 7 | **0** | `422=0`. |
| `waveXApi.ts` (`/api/wave-x/*`) | `waveX.test.ts`, `waveY.test.ts` | **No** | Yes | 5 | Yes | `waveX:282`, `waveY:386` | Yes | 7 | 31 | 9 | **0** | `no-show-sweep` (`waveXApi.ts:1024`) IS tested in `waveY.test.ts:5-23,124`, not in `waveX.test.ts`; `422=0`. |

### B. Legacy / Top-Level `server/index.ts` Endpoints & Non-HTTP Unit Suites

| Endpoint / Module (`server/`) | Test File(s) | Live HTTP? | Live PG16? | `401` | `403` | `405` | `422` | Specific Coverage Gaps |
|---|---|---|---|---:|---:|---:|---:|---|
| `GET /api/health` (`index.ts:528`) | `server.test.ts`, `integrations.test.ts` | Yes | No (`server.test` uses mock; `pg.integration` skips `/api/health`) | — | — | 0 | — | Never verified on `/api/health` with live `pgPool` + `POST` `405` rejection. |
| `GET/POST /api/integrations/whatsapp/webhook` (`index.ts:831,862`) | `integrations.test.ts` | Yes | **No** | 9 (file) | 4 (file) | **0** | **0** | Excluded from `ci.yml` `postgres16` job; `405` never tested. |
| `POST /api/integrations/whatsapp/send` (`index.ts:933`) | `integrations.test.ts` | Yes | **No** | covered | covered | **0** | **0** | Not tested with live PG16 server; `405` never tested. |
| `POST /api/integrations/razorpay/payments/webhook` (`index.ts:1089`) | `integrations.test.ts` | Yes | **No** | covered | — | **0** | **0** | Excluded from `postgres16` job; `405` never tested. |
| `POST /api/integrations/razorpay/orders` (`index.ts:1156`) | `integrations.test.ts` | Yes | **No** | covered | covered | **0** | **0** | Only fail-closed `503 PAYABLE_VERIFICATION_REQUIRED` & validation checked offline; `405=0`. |
| `POST /api/invoices/draft-pdf` (`index.ts:1241`) | `integrations.test.ts` | Yes | **No** | covered | covered | **0** | **0** | Never verified against live PG16 server; `405=0`. |
| `POST /api/webhooks/razorpay` (`index.ts:1313`) | `server.test.ts`, `pg.integration.test.ts` | Yes | Yes (`pg.integration`) | Yes | Yes | **0** | — | `405` method check never asserted. |
| `POST /api/qr/mint`, `POST /api/qr/verify` (`index.ts:1475,1542`) | `server.test.ts`, `waveC.test.ts`, `pg.integration.test.ts` | Yes | Yes (`/api/qr/verify`) | Yes | Yes | **0** | — | `/api/qr/mint` has no live PG16 check; `405=0` on both. |
| `POST /api/overrides/sign`, `POST /api/settlements/evaluate`, `POST /api/chat/sanitize` (`index.ts:1646,1733,1939`) | `server.test.ts`, `waveC.test.ts` | Yes | **No** | Yes | Yes | **0** | Yes (`evaluate`) | Only executed with mock/in-memory pool; `405=0`. |
| `POST /api/qr/redeem`, `GET /api/payouts/reconcile`, `POST /api/payouts/claim`, `POST /api/chat/messages`, `POST /api/sponsor/reservations` (`index.ts:2020..2419`) | `pg.integration.test.ts`, `server.test.ts` | Yes | Yes | Yes | Yes | **0** | **0** | `pg.integration.test.ts` never checks `405` or `422` on any of these legacy SQL endpoints. |
| `pilotModules.ts` (`auditHashChain`, PII masking, KYC) | `pilotModules.test.ts` | **No** | **No** | **0** | **0** | **0** | **0** | Pure library test (22 unit tests); no HTTP or SQL verification. |
| `razorpayPayments.ts`, `whatsapp.ts` | `razorpayPayments.test.ts`, `whatsapp.test.ts` | **No** | **No** | 2 (unit) | 2 (unit) | **0** | **0** | Pure library tests (23 + 20 unit tests); HTTP integration isolated to `integrations.test.ts`. |
| `server/v4*.ts` (**12 new V4 guardrail modules**) | `server/v4*.test.ts` (12 files) | No | No | — | — | — | — | **100% excluded from `npm test` and `.github/workflows/ci.yml`**; standalone pure modules not wired into routers yet. |

---

## 3. Playwright E2E Coverage & Frontend Matrix (`e2e/*.spec.ts`)

### A. Suite Inventory, Viewports & Locale Gaps

| E2E Spec | Tests | Tested Viewports | Missing Viewports | Tested Locales | Missing Locales | Backend Mode |
|---|---:|---|---|---|---|---|
| `e2e/smoke.spec.ts` | 14 | `1440x900` (`playwright.config.ts:17` & `:280,339,787,1084`), `375x812` (`:996,1079`) | **`1280px` (`1280x720`/`1280x800`)** | `en`, `te`, `hi` (`:33-59`) | **`ta` (Tamil), `kn` (Kannada)** | **100% mocked/static** (`9` `page.route` calls, `39` `route.fulfill` mocks) |
| `e2e/mobile.spec.ts` | 5 | `375x812` (`:3`), Pixel 5 project (`393x851`) | **`1280px`** | `en`, `te`, `hi` (`:390-415`) | **`ta`, `kn`** (also Indic line-height check only visits `/dev`, not portals) | Dual-mode (`:203-250`); falls back to `route.fulfill` mock in CI (`PLAYWRIGHT_API_BASE_URL` unset) |
| `e2e/stress.spec.ts` | 5 | `1440x900` (project default), `393x851` Pixel 5 (`:181`) | **`1280px`**, `375x812` | `en`, `te`, `hi` (`:89-91,166`) | **`ta`, `kn`** | Mock/offline abort (`2` `page.route`, `1` `route.fulfill`) |

### B. Portal & View E2E Coverage Matrix (`src/App.tsx`, `src/views/*.tsx`)

| Route / View (`src/views/`) | Authenticated Flow Tested? | Unauthenticated / Layout Tested? | Desktop `1280px` | Mobile `375px` | Locales (`en/te/hi/ta/kn`) | Critical Blind Spots |
|---|---|---|:---:|:---:|---|---|
| `/` (`LandingPage.tsx`) | N/A (`PUBLIC`) | Yes (`smoke.spec.ts`, `mobile.spec.ts:420`) | **No** (`1440` only) | Yes | `en` only | Public 5-locale copy & 33 `PUBLIC` manifest destinations untested. |
| `/admin` (`ProductShellView.tsx`) | **NO (0 tests)** | Login form only (`smoke:339`, `mobile:445`) | **No** | Login only | `en` only | Zero Playwright checks for Admin MFA (`AdminMfaPanel`), `AdminControlsPanel`, `GovernanceOpsPanel`, `UserDirectoryPanel`, or `UnifiedApprovalsPanel`. |
| `/buyer` (`ProductShellView.tsx`) | Yes (`smoke.spec.ts:369+`, mock API) | Login form (`smoke:347`, `mobile:451`) | **No** (`1440` only) | Login only | `en` only | Mocked responses hide live `403` on compliance docs; `ScheduleCalendarPanel`, `StandbyReplacementsPanel`, `SupervisorSignOffPad`, `FinanceReportsPanel`, and `UnifiedApprovalsPanel` never exercised. |
| `/agency` (`ProductShellView.tsx`) | **NO (0 tests)** | Login form only (`smoke:353`, `mobile:454`) | **No** | Login only | `en` only | Zero authenticated E2E coverage for `TeamLeadOpsPanel`, `OnboardingOpsPanel`, `CoreOpsPanel`, `DayOneOpsPanel`, `StandbyReplacementsPanel`, or `AgencyCsvImportPanel` inside logged-in shell. |
| `/worker` (`ProductShellView.tsx`) | Pre-authed mock (`smoke:990-1079`) | Login form (`mobile:457`) | **No** | Yes (`375x812`) | `en` only | Never tests real OTP/login flow (`waveRApi`), live `QrCameraScannerPanel`, `OfflineQrTokenCard`, `WorkerTrustPanel`, or `ta/kn/te/hi` worker screens. |
| `/dev` (`App.tsx` dev hub) | Simulated | Yes (`smoke.spec.ts:28-277`) | **No** (`1440` only) | Yes | `en, te, hi` | `ExecutiveView`, `CommercialView` only checked with `not.toBeEmpty()`; `ArchitectureView`, `AuditView`, `PrototypeView`, `WireframesView`, `EnterpriseHubView` have **0 dedicated E2E tests**. |

### C. Component Coverage Gap (`src/components/*.tsx` — 41 Files)

- **Partially Tested in E2E (10 / 41 components have `>=1` `data-testid` exercised in Playwright):**
  `ActiveSessionsPanel`, `AgencyCsvImportPanel` (on `/dev` hub only), `BuyerMusterPanel` (2 of 23 testids), `CityReadinessPanel` (1 testid), `CommercialOpsPanel` (1 of 4 testids), `DpdpConsentPanel` (1 of 3 testids), `GovernanceOpsPanel` (2 of 6 testids), `ScreenCatalogWorkbench` (5 of 7 testids), `WorkerKycPanel` (2 of 6 testids), `WorkerMyShiftPanel` (10 of 14 testids).
- **26 Feature / Portal Components with ZERO Playwright E2E Coverage:**
  - **Security & Auth (`2`):** `AdminMfaPanel.tsx` (`19` testids, `11` API refs — completely untested in browser!), `ShellAuthOpsPanel.tsx` (`1` testid).
  - **Admin / Governance / Directory (`6`):** `AdminControlsPanel.tsx` (`7` API refs), `UserDirectoryPanel.tsx` (`15` testids), `OwnerCommandCentrePanel.tsx` (`4` testids), `UnifiedApprovalsPanel.tsx` (`10` testids, `6` API refs), `DisputesOpsPanel.tsx` (`2` testids), `MarketplaceOpsPanel.tsx` (`2` testids).
  - **Booking, Schedule & Replacements (`5`):** `ScheduleCalendarPanel.tsx` (`27` testids, `3` API refs), `StandbyReplacementsPanel.tsx` (`14` testids, `14` API refs), `TeamLeadOpsPanel.tsx` (`9` API refs), `SupervisorSignOffPad.tsx`, `VenueGeofenceCard.tsx` (`2` testids).
  - **Worker / Field Check-In & Trust (`3`):** `QrCameraScannerPanel.tsx` (`1` API ref), `OfflineQrTokenCard.tsx` (`1` testid), `WorkerTrustPanel.tsx` (`4` testids).
  - **Wave Finance / Ops / Readiness Panels (`10`):** `CoreOpsPanel.tsx`, `DayOneOpsPanel.tsx`, `FinalSixOpsPanel.tsx` (`1` API ref), `FinalViewsPanel.tsx` (`2` testids), `FinanceReportsPanel.tsx` (`2` testids), `OnboardingOpsPanel.tsx` (`2` testids), `OpsEnginePanel.tsx` (`5` testids, `1` API ref), `OpsViewsPanel.tsx` (`2` testids), `PortalReadViewsPanel.tsx` (`2` testids), `ReadinessViewsPanel.tsx` (`3` testids).
- *(Remaining **5** files in `src/components/` are shared UI primitives/shells: `AppStates.tsx`, `DataTableShell.tsx`, `PWAInstallButton.tsx`, `PendingDestinationBlueprint.tsx`, `ui.tsx` — also have `0` dedicated component or Playwright tests, while `src/ui/v3Primitives.test.ts` covers pure math helpers but is excluded from CI.)*

---

## 4. Silent Skips, Weak Assertions & Masked Failures

1. **Silent CI PG16 Skips Across 29 Core Server Suites (`ci.yml:24-59` vs `ci.yml:360-417`):**
   - **28 files** gate their live SQL integration suites with `{ skip: !process.env.DATABASE_URL }` or `{ skip: !liveDbUrl }`, and **`server/waveS.test.ts:407`** uses an imperative inline `t.skip('DATABASE_URL not set; live PG16 Wave S tests run in CI postgres16 job')`.
   - Because `verify` runs with no `DATABASE_URL` and `npm test` omits 28 suites altogether, local developers running `npm test` or reading `verify` pass status get false confidence while **zero PG16 RLS, migration, or `pg` constraint assertions run**.
2. **In-Memory-Only Coverage of Auth Session & MFA SQL (`adminMfa.test.ts`, `cookieSession.test.ts`):**
   - Both suites report passing HTTP tests while `pgPool=false` (`createInMemoryAdminMfaService`, `createInMemoryProductRepository`). Real SQL queries against `cookie_sessions`, `lookup_cookie_session_by_digest()`, `admin_mfa`, `admin_mfa_recovery_codes`, and `admin_step_up_grants` are never executed in those suites even when `DATABASE_URL` is present, and neither file appears in `.github/workflows/ci.yml` `postgres16` job.
3. **Pure-Module Suites Masquerading as Integration Coverage:**
   - `server/pilotModules.test.ts` (22 tests), `server/razorpayPayments.test.ts` (23 tests), and `server/whatsapp.test.ts` (20 tests) run in `npm test` and test pure helper functions (`httpBind=false, pgPool=false`), with `pilotModules.test.ts` having `401=0, 403=0, 405=0, 422=0`.
   - Meanwhile, all **12** `server/v4*.test.ts` files pass standalone node unit checks but test code **unwired** to `server/index.ts` or any router, and are never run by `npm test` or CI.
4. **Weak / Placeholder Assertions Observed:**
   - `e2e/smoke.spec.ts:212-221`: `Executive` and `Commercial` tab checks on `/dev` only assert `await expect(page.locator('main')).not.toBeEmpty()` — zero domain heading, chart, metric, or error-free content validation.
   - `e2e/smoke.spec.ts:203`: Console error listener ignores all console messages matching `/status of (404|502|503)/i` or `/api/` anywhere in location URL because static `vite preview` has no backend — this silently swallows genuine frontend calls to missing/404 API endpoints during Playwright runs!
   - `e2e/mobile.spec.ts:233-236`: Live API `PLAYWRIGHT_API_BASE_URL` branch (`< 500`, `secondRes.status === firstRes.status`) treats `401 Unauthorized` on both calls as "consistent replay recovery" without verifying an actual `200`/`409` idempotent `CHECK_IN` when running without `PLAYWRIGHT_API_AUTH_TOKEN`.
   - `server/opsEngine.test.ts:566` and `server/waveF.test.ts:558`: String-index mock-SQL assertions (`assert.ok(listIdx >= 0)` / `assert.ok(sweepIdx >= 0)`) verify query substring presence in a mock log rather than live result rows.
5. **Manifest / Rollout Baseline Drift Untested (`scripts/check-ui-rollout-gates.mjs`, `scripts/ui-rollout-baseline.json`):**
   - `scripts/ui-rollout-baseline.json` is pinned to stale `wave: "V4-08F.1"` (`uiKitVersion: "3.4.2"`), while `src/navigation/manifest.test.ts` validates structural counts (51 modules / 288 destinations, 52 `WIRED`) without verifying that `WIRED` destinations actually mount working UI-to-API panels (leaving fake `approval-history` and client-only `csv-import` green).

---

## 5. Priority-Ordered Closure Queue (Arena 1 / Arena 2 / Arena 3)

Partitioned cleanly so all three arenas can execute in parallel with **zero file ownership collisions**:

### P0 — Critical Blockers (Security, Auth Persistence & Real Full-Stack Contract Verification)

| Arena | Ownership Scope | Concrete Closure Tasks | Target Files |
|---|---|---|---|
| **Arena 1** (Backend SQL & Router Negatives) | `server/*Api.ts`, `server/*.test.ts` | 1. Add **live PG16 integration blocks** to `adminMfa.test.ts` & `cookieSession.test.ts` exercising real `cookie_sessions`, `lookup_cookie_session_by_digest()`, `admin_mfa`, `admin_mfa_recovery_codes`, and `admin_step_up_grants` RLS/persistence.<br>2. Add missing route coverage for `GET /api/v1/governance/outbox/dead-letter` (`waveFApi.ts:919`) in `waveF.test.ts` (`200`, cursor, `403` non-ADMIN, `405`).<br>3. Add `405 Method Not Allowed` + `422` payload validation assertions across `cookieSession`, `adminMfa`, `unifiedApprovalsApi`, `safetySosApi`, `standbyReplacementApi`, `waveB..waveI`, `waveT`, and `server.test.ts`. | `server/adminMfa.test.ts`, `server/cookieSession.test.ts`, `server/waveF.test.ts`, `server/unifiedApprovalsApi.test.ts`, `server/safetySosApi.test.ts`, `server/waveT.test.ts` |
| **Arena 2** (Playwright Portal & Live API E2E) | `e2e/*.spec.ts`, `playwright.config.ts` | 1. Add a **real full-stack Playwright mode** (booting `server/index.ts` + PG16 instead of static `vite preview` + `route.fulfill`, removing the `/status of (404\|502\|503)/` console ignore once live backend runs) to catch UI-to-API `403`/schema mismatches immediately.<br>2. Add **authenticated `/admin` E2E journey**: login, `AdminMfaPanel` enroll/verify/step-up (`19` testids), `UnifiedApprovalsPanel`, `UserDirectoryPanel`, `GovernanceOpsPanel`.<br>3. Add **authenticated `/agency` E2E journey**: login, `ScheduleCalendarPanel`, `StandbyReplacementsPanel`, `TeamLeadOpsPanel`, `CoreOpsPanel` CSV import.<br>4. Add **desktop `1280x720` Playwright project** and run core portal smoke across `1280px` + `375px`. | `playwright.config.ts`, `e2e/smoke.spec.ts`, new `e2e/admin-agency.spec.ts`, new `e2e/fullstack.spec.ts` |
| **Arena 3** (CI / Script Wiring & Manifest Integrity) | `.github/workflows/ci.yml`, `package.json`, `scripts/*` | 1. Add `adminMfa.test.ts` and `cookieSession.test.ts` (plus `integrations.test.ts`, `server.test.ts` PG cases) to `ci.yml` `postgres16` job.<br>2. Wire `src/ui/v3Primitives.test.ts` and all **12** `server/v4*.test.ts` modules into `ci.yml` `verify` and update `package.json` `"test"` (or split `"test:unit"` + `"test:all"`) so local `npm test` does not silently omit 77.8% of server suites.<br>3. Replace `t.skip(...)` in `waveS.test.ts:407` with strict CI env guard (`FAIL_ON_DB_SKIP=1` in `postgres16`) so accidental missing `DATABASE_URL` fails loud instead of passing green. | `package.json`, `.github/workflows/ci.yml`, `scripts/ui-rollout-baseline.json` |

### P1 — High-Priority Workflow, Locale & Panel Coverage

| Arena | Concrete Closure Tasks | Target Files |
|---|---|---|
| **Arena 1** | 1. Add live PG16 HTTP verification for `integrations.test.ts` (`/api/integrations/whatsapp/*`, `/api/integrations/razorpay/*`, `/api/invoices/draft-pdf`) and `/api/qr/mint`, `/api/overrides/sign`, `/api/settlements/evaluate`.<br>2. Expand `422 Unprocessable Entity` / schema boundary tests in `attendanceCoverageApi.test.ts`, `schedulingApi.test.ts`, `waveC..waveY`. | `server/integrations.test.ts`, `server/waveC.test.ts`..`waveY.test.ts` |
| **Arena 2** | 1. Add **Tamil (`ta`) and Kannada (`kn`)** Playwright locale sweeps across landing + authenticated `/buyer`, `/agency`, `/worker`, `/admin` views (verifying `html[lang]`, +35% text-expansion overflow at `375px`, and Indic line-height on portal cards, not just `/dev`).<br>2. Cover high-risk worker/venue components in Playwright: `OfflineQrTokenCard`, `QrCameraScannerPanel` (camera permission denied / fallback), `VenueGeofenceCard`, `WorkerTrustPanel`, `SupervisorSignOffPad`.<br>3. Replace `e2e/smoke.spec.ts:212-221` `not.toBeEmpty()` assertions with semantic heading, KPI, and API/error checks across `ExecutiveView`, `CommercialView`, `AuditView`, `ArchitectureView`. | `e2e/mobile.spec.ts`, `e2e/smoke.spec.ts`, `e2e/stress.spec.ts` |
| **Arena 3** | 1. Extend `src/navigation/manifest.test.ts` (or a CI gate script) to verify that every `WIRED` destination maps to an active component with live backend route binding (catching client-only CSV or fake history tabs).<br>2. Add CI job running full-stack Playwright against Docker PG16 on PR/main merge. | `.github/workflows/ci.yml`, `src/navigation/manifest.test.ts` |

### P2 — Parity, Exhaustiveness & Polish Regression Guardrails

| Arena | Concrete Closure Tasks | Target Files |
|---|---|---|
| **Arena 1** | 1. Add `405` checks across remaining `pg.integration.test.ts`, `opsEngine.test.ts`, `pilotOps.test.ts`, `waveB..waveI`, and `waveT.test.ts` endpoints.<br>2. Replace weak `>= 0` mock SQL index checks (`opsEngine.test.ts:566`, `waveF.test.ts:558`) with live PG16 result assertions. | `server/pg.integration.test.ts`, `server/opsEngine.test.ts`, `server/waveF.test.ts` |
| **Arena 2** | 1. Cover remaining Wave UI panels (`DayOneOpsPanel`, `FinalSixOpsPanel`, `FinalViewsPanel`, `MarketplaceOpsPanel`, `OpsEnginePanel`, `OpsViewsPanel`, `PortalReadViewsPanel`, `ReadinessViewsPanel`, `ShellAuthOpsPanel`, `DisputesOpsPanel`, `OwnerCommandCentrePanel`, `PendingDestinationBlueprint`) across `1280px` + `375px`.<br>2. Upgrade `e2e/mobile.spec.ts:233-236` `PLAYWRIGHT_API_BASE_URL` replay test to authenticate with a test worker token and assert exact `200`/`409` idempotent `CLOCK_QR` persistence instead of `< 500`. | `e2e/mobile.spec.ts`, `e2e/wave-panels.spec.ts` |
| **Arena 3** | 1. Refresh `scripts/ui-rollout-baseline.json` after V4 portal wave stabilization and fail CI if `npx tsx --test server/v4*.test.ts` regresses. | `scripts/ui-rollout-baseline.json`, `.github/workflows/ci.yml` |
