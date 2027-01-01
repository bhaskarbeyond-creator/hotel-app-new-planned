# Wave C UI Contract, Error Handling, Executive Polish & Navigation Path Audit

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 3 (`/u/6`) inspected stale `origin/main` (pre-Wave-C). On `audit/v4-isolated-slices`, `src/components/waveC/`, `src/domain/waveCBindingsClient.ts`, and `server/waveCE2eApi.ts` DO exist.

**Repository Snapshot Date:** Audited directly against current workspace source files.  
**Scope:** Wave C marketplace UI (`src/components/MarketplaceOpsPanel.tsx`, `src/domain/waveCClient.ts`, `src/domain/pilotOpsClient.ts`, `server/waveCApi.ts`), `src/views/ProductShellView.tsx`, HTTP status coverage (`403`/`409`/`422`/`429`/`503`), executive UI polish, `ADMIN`/`BUYER` navigation path gaps, and cross-org `Maker != Checker` enforcement for `agency.onboarding.agreements` and `agency.disputes.appeals`.

---

## 1. Honest Workspace File Existence Matrix

Before detailing contract and UI gaps, the table below records **exactly which requested paths exist vs. do not exist** in this workspace snapshot, along with the real modules present in the codebase.

| Requested / Audit Target Path | Exists in Workspace? | Actual Path(s) & Size in Snapshot | Notes |
| --- | --- | --- | --- |
| `src/views/ProductShellView.tsx` | **YES** | `src/views/ProductShellView.tsx` (4,837 lines) | Primary role-scoped shell (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`). |
| `src/components/waveC/` | **NO (Does Not Exist)** | Flat under `src/components/MarketplaceOpsPanel.tsx` (591 lines) + `src/components/DataTableShell.tsx` (227 lines) | All 51 panel components sit directly in `src/components/`; no `waveC/` subdirectory exists. |
| `src/domain/waveCBindingsClient.ts` | **NO (Does Not Exist)** | Closest equivalent: `src/domain/waveCClient.ts` (220 lines) + `src/domain/pilotOpsClient.ts` (470 lines) | `waveCClient.ts` provides the typed Wave C Marketplace client used by `MarketplaceOpsPanel.tsx`. |
| `server/waveCE2eApi.ts` | **NO (Does Not Exist)** | Closest equivalent: `server/waveCApi.ts` (1,755 lines) | Mounted for `/api/v1/marketplace/*`; sibling Maker!=Checker / appeals routers live in `server/unifiedApprovalsApi.ts`, `server/waveIApi.ts`, `server/safetySosApi.ts`, and `server/waveOApi.ts`. |

---

## 2. Wave C Client ↔ Backend Contract Gaps (`waveCClient.ts` + `MarketplaceOpsPanel.tsx` vs `server/waveCApi.ts`)

`server/waveCApi.ts` exposes **9 endpoints** across `/api/v1/marketplace/*`, whereas `src/domain/waveCClient.ts` binds **8 functions** (5 `GET` queries and 3 `POST` transitions) and omits all **creation and compliance-review write paths**:

| Backend Route (`server/waveCApi.ts`) | Role Allowlist & Server Guard | `src/domain/waveCClient.ts` Binding | `src/components/MarketplaceOpsPanel.tsx` UI Binding |
| --- | --- | --- | --- |
| `GET /api/v1/marketplace/quotes` (`L616-688`) | `ADMIN`, `BUYER` (own/property bookings), `AGENCY` (own quotes); `WORKER -> 403` (`L611-614`) | Bound (`fetchShiftQuotes`) | Wired (`L485-513`), keyset pagination + status filter |
| `POST /api/v1/marketplace/quotes` (`L690-762`) | `AGENCY`, `ADMIN`; PII guard (`400 NOTES_CONTAIN_PII`) | **MISSING** | **MISSING** (`ADMIN` has no quote-create form in Wave C UI; `AGENCY` uses separate `StandbyReplacementsPanel` `quote-builder` tab) |
| `POST /api/v1/marketplace/quotes/:id/accept` (`L768-879`) | `BUYER`, `ADMIN`; enforces `409 QUOTE_EXPIRED` (`L865`) & `409 COMPLIANCE_EXPIRED` (`L872`) | Bound (`acceptShiftQuote`) | Partially wired (`L188-204`, `L269-282`), **but `MarketplaceOpsPanel` is never mounted for `BUYER`** in `ProductShellView.tsx` (`L3351, L3433`) |
| `GET /api/v1/marketplace/compliance-docs` (`L890-993`) | `ADMIN`, `AGENCY` (own docs), `BUYER` (active-relation masked projection); `WORKER -> 403` | Bound (`fetchComplianceDocs`) | Wired read-only (`L337-346`, `L533-549`) |
| `POST /api/v1/marketplace/compliance-docs` (`L995-1068`) | `AGENCY`, `ADMIN`; always inserts as `PENDING` (`L1029`) + masked ref check (`L1006`) | **MISSING** | **MISSING** — Agencies cannot submit new compliance docs in `MarketplaceOpsPanel` |
| `POST /api/v1/marketplace/compliance-docs/:id/review` (`L1075-1188`) | `ADMIN` only; strict `Maker != Checker` (`403 MAKER_CHECKER_REQUIRED`, `L1165-1173`) | **MISSING** | **MISSING** — `complianceColumns` (`L337-346`) has zero Verify/Reject review actions or Maker!=Checker badge |
| `GET /api/v1/marketplace/assignments` (`L1193-1263`) | All 4 authenticated roles scoped (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) | Bound (`fetchWorkerAssignments`) | Wired (`L515-531`) |
| `POST /api/v1/marketplace/assignments` (`L1265-1399`) | `AGENCY`, `ADMIN`; compliance gate (`409 COMPLIANCE_EXPIRED`), accepted-quote gate (`403 QUOTE_NOT_ACCEPTED`), GiST overlap (`409 WORKER_SHIFT_CONFLICT`) | **MISSING** | **MISSING** — no assignment creation workflow in Wave C UI |
| `POST /api/v1/marketplace/assignments/:id/release` (`L1405-1473`) | `AGENCY`, `ADMIN`; `409 INVALID_TRANSITION` if already released | Bound (`releaseWorkerAssignment`) | Wired (`L206-222`, `L313-332`) |
| `GET /api/v1/marketplace/standby-claims` (`L1478-1545`) | `ADMIN`, `BUYER`, `AGENCY`; `WORKER -> 403` | Bound (`fetchStandbyClaims`) | Wired (`L551-567`) |
| `POST /api/v1/marketplace/standby-claims` (`L1547-1610`) | `AGENCY`, `ADMIN`; rival pool ID returns `404`; partial unique index conflict -> `409 STANDBY_ALREADY_CLAIMED` | **MISSING** | **MISSING** — cannot claim standby pool workers from `MarketplaceOpsPanel` |
| `POST /api/v1/marketplace/standby-claims/:id/release` (`L1616-1683`) | `ADMIN`, owning claimer (`403 FORBIDDEN` otherwise) | Bound (`releaseStandbyClaim`) | Wired (`L224-240`, `L355-372`) |
| `GET /api/v1/marketplace/audit-log` (`L1688-1741`) | `ADMIN` only (`403 FORBIDDEN` otherwise) | Bound (`fetchMarketplaceAuditLog`) | Wired (`L569-585`) |

### Additional Wave C Client & Mutation Handler Defects
1. **Uncaught mutation rejections (`src/components/MarketplaceOpsPanel.tsx:188-240`)**: `handleAcceptQuote` (`L188-204`), `handleReleaseAssignment` (`L206-222`), and `handleReleaseClaim` (`L224-240`) wrap `await` calls inside `try { ... } finally { setActionBusyId(null); }` with **no `catch` block**, leaving UI `actionErr` blank if an unexpected network/runtime error escapes.
2. **Backend rate limiting, idempotency keys & `422` parity missing in `server/waveCApi.ts`**: Grep of `server/waveCApi.ts` confirms zero `rateLimit` checks, zero `Idempotency-Key` handling on `POST` mutations, and zero `422` responses (validation errors all return `400`).

---

## 3. Unhandled & Degraded HTTP Status Codes (`403`, `409`, `422`, `429`, `503`)

### 3.1 `src/views/ProductShellView.tsx`
- **`422` Completely Unhandled (`ProductShellView.tsx:1875-2003`)**: While `server/index.ts` emits HTTP `422` across dry-run / bulk assignment / validation paths (`server/index.ts:1806, 1823, 1842, 1861, 1878, 1894, 1913, 1931, 1965, 2011, 2031, 2440`), `renderApiError()` checks `401`/`CSRF_INVALID` (`L1878`), `402` (`L1900`), `409` (`L1955`), `429` (`L1969`), `503` (`L1983`), and `403` (`L1986`), then falls through to:
  - `L1989-2001`: `<ErrorBanner title={`${t('state.error-500.title')} (${apiError.status || 'Network'})`} ... />`
  - Result: Every HTTP `422` validation failure renders under the **HTTP 500 Internal Error title** instead of an actionable field/validation banner.
- **`403` Suppressed During `loadBookings` (`ProductShellView.tsx:1283`)**: `if (!res.ok && !res.aborted && res.error.status !== 401 && res.error.status !== 403)` silently drops non-CSRF `403` responses without surfacing `ForbiddenCard`.
- **`429` Hardcoded Cooldown on OTP Request (`ProductShellView.tsx:760-763`)**: `handleRequestOtp` hardcodes `setOtpCooldownSec(30)` and `retryAfterSec: 30` instead of reading the server `Retry-After` header or response payload (`apiRequest` at `L1005-1018` parses `Retry-After`, whereas OTP calls bypass that propagation).
- **`409` & `503` Status**: Handled at shell level via `TENANT_SELECTION_REQUIRED` (`L1932-1953`), `ConflictBanner` (`L1955-1968`), and `MaintenanceBanner` (`L1983-1985`).

### 3.2 `src/domain/pilotOpsClient.ts` & Feature Panels (`MarketplaceOpsPanel`, `OnboardingOpsPanel`, `DisputesOpsPanel`, `UnifiedApprovalsPanel`, `DataTableShell`)
- **Status-Lossy Transport (`src/domain/pilotOpsClient.ts:320-355`)**: `pilotOpsFetch` discards numeric HTTP status codes and `Retry-After` headers for downstream panels:
  - `401` and `503` are collapsed into `mode: 'OFFLINE'`.
  - `403`, `409`, `422`, and `429` are all collapsed into `mode: 'ERROR'` with only `{ ok: false, error, code, mode }`.
- **Consequences Across Panels**:
  - **`MarketplaceOpsPanel.tsx:195-235, 479-483, 492-576`**: Renders only flat `${res.error} (${res.code})` text for `403 MAKER_CHECKER_REQUIRED` / `QUOTE_NOT_ACCEPTED`, `409 COMPLIANCE_EXPIRED` / `QUOTE_EXPIRED` / `WORKER_SHIFT_CONFLICT` / `STANDBY_ALREADY_CLAIMED`, `422`, `429` (zero `Retry-After` cooldown), and `503 DB_UNAVAILABLE`. `DataTableShell.tsx:117-124` receives only `error?: string | null` with no status-specific retry/refresh/sign-in recovery action.
  - **`OnboardingOpsPanel.tsx:194-257, 381-388`**: Mutation failures (`403`, `409 VERSION_CONFLICT`, `422`, `429`, `503`) all render a generic danger string `${res.code}: ${res.error}` with no stale-version refresh button on `409` and no `429` backoff.
  - **`DisputesOpsPanel.tsx:235-350, 640-647`**: Same flat `${res.code}: ${res.error}` output; `409 CASE_CLOSED` / `409 VERSION_CONFLICT` / `403 MAKER_CHECKER_REQUIRED` / `422` / `429` / `503` have no dedicated recovery UI or conflict reload trigger.
  - **`UnifiedApprovalsPanel.tsx:594-623`**: Properly translates `403 SELF_APPROVAL_FORBIDDEN`, `409 VERSION_CONFLICT`, `409 ALREADY_DECIDED`, `409 QUOTE_EXPIRED`, and MFA step-up codes, **but has no dedicated handling for `422`, `429` (cooldown / `Retry-After`), or `503` (`DB_UNAVAILABLE` / `DB_ROLE_UNSAFE`)**.
  - **Repository-wide panel check (`src/components/*.tsx`)**: Grep confirms **0 feature panels** handle HTTP `422`; only `ScreenCatalogWorkbench.tsx:294` + `AppStates.tsx:143` consume `429`/`retryAfterSec`; only `ScheduleCalendarPanel.tsx:448,517` adds an explicit `409` branch; and only `V4WorkerShiftOpsPanel.tsx:340,399`, `V4AdminReportsPanel.tsx:289`, and `V4BuyerReportsPanel.tsx:182` explicitly check `503`.

---

## 4. UI Shells Still Missing Executive Polish

1. **Majority of Navigation Destinations Render `PendingDestinationBlueprint` (`NOT_AVAILABLE`)**:
   Across `src/navigation/manifest.ts`:
   - **`ADMIN`**: **50 / 70 (`71.4%`)** destinations are `planned` (`manifest.ts:73-252`; only 20 wired).
   - **`BUYER`**: **54 / 68 (`79.4%`)** destinations are `planned` (`manifest.ts:257-434`; only 14 wired).
   - **`AGENCY`**: **57 / 69 (`82.6%`)** destinations are `planned` (`manifest.ts:439-617`; only 12 wired).
   - **`WORKER`**: **39 / 48 (`81.3%`)** destinations are `planned` (`manifest.ts:622-743`; only 9 wired).
   - **`PUBLIC`**: **33 / 33 (`100%`)** destinations are `planned` (`manifest.ts:748-845`).
   `ProductShellView.tsx:2859-2872, 3090-3101, 3176-3189` routes every planned destination to `PendingDestinationBlueprint.tsx` ("Coming Soon" / "Approval Required" card) rather than an active operational view.
2. **Raw Truncated 8-Char UUID Hex Leakage in Operator Tables & Toasts**:
   - `MarketplaceOpsPanel.tsx:199, 217, 235, 244-245, 291-292, 350-352, 382` renders `.slice(0, 8)` raw UUID prefixes (`Quote`, `Booking`, `Assignment`, `Worker`, `Claim`, `Standby Row`, `Entity ID`) instead of booking titles, masked role/worker names, or `MaskedIdentifierChip`.
   - Same `.slice(0, 8)` pattern appears in `ProductShellView.tsx:1516, 1603, 1710, 3450` and `DisputesOpsPanel.tsx:929`.
3. **Internal Wave / Infra Jargon Exposed in Customer-Facing Copy**:
   - `"Marketplace Ops (Wave C)"` (`MarketplaceOpsPanel.tsx:412`) and `"Onboarding, Venue Config & Preferences (Wave O)"` (`OnboardingOpsPanel.tsx:327`) expose internal sprint/wave nomenclature to hotel buyers, agencies, and workers.
   - `"LIVE PG16"` / `"Forced-RLS PG16"` badges and subtitles (`OnboardingOpsPanel.tsx:5, 330, 336`; `DisputesOpsPanel.tsx:7, 628`; `MarketplaceOpsPanel.tsx:415, 493, 523`) expose database engine internals in UI copy.
   - Naming inconsistency between `"Worker Appeals"` (`DisputesOpsPanel.tsx:594`) and `"Worker Fairness Appeals"` (`manifest.ts:174`).
4. **Read-Only Wave C Compliance Surface (`MarketplaceOpsPanel.tsx:337-346, 533-549`)**:
   - `Compliance Docs` renders a static 5-column table with no upload/submit CTA for `AGENCY`, no `Verify` / `Reject` review drawer for `ADMIN`, and no expiry countdown alert or Maker!=Checker warning chip.
5. **Swallowed Promise Rejection (`ProductShellView.tsx:4820`)**:
   - Idle-timeout modal "Sign In Again" fires `fetch('/api/v1/auth/logout', ...).catch(() => undefined)`, silently swallowing logout network/server failures.
6. **Mixed Interactive Controls Instead of Unified `Button` Primitive**:
   - Raw `<button>` filter/tab pills with custom border/bg classes persist in `ProductShellView.tsx:3069-3082`, `PendingDestinationBlueprint.tsx:174-200`, `OnboardingOpsPanel.tsx:348-362`, and `DisputesOpsPanel.tsx:480-487, 554-596` rather than a shared executive tab/segmented primitive.

---

## 5. `ADMIN` & `BUYER` Navigation Path Gaps & Cross-Org `Maker != Checker` Audit

### 5.1 Critical Shell Wiring Gap: `UnifiedApprovalsPanel` Unreachable for `ADMIN` and `BUYER`
Even though `src/components/UnifiedApprovalsPanel.tsx` and `server/unifiedApprovalsApi.ts` explicitly implement multi-category approval queues and Maker != Checker enforcement for **`ADMIN`** (including 5-minute `X-MFA-Step-Up` for `TENANT_FEATURE_FLAG`, `AGENCY_COMPLIANCE_DOC`, `DISPUTE_RESOLUTION` at `UnifiedApprovalsPanel.tsx:57-61, 286, 991-1061`) and **`BUYER`** (`BOOKING_CORRECTION`, `WORKER_SWAP`, `SHIFT_QUOTE` at `UnifiedApprovalsPanel.tsx:287, 298-300`), **`ProductShellView.tsx` never mounts it for either role**:
- **`ProductShellView.tsx:3231-3233`**:
  ```tsx
  {standalone &&
    effectiveNavId === 'unified-approvals' &&
    user.role === 'AGENCY' && ... <LazyUnifiedApprovalsPanel ... />}
  ```
  It is hardcoded exclusively to `user.role === 'AGENCY'`.
- **`ADMIN` rail & manifest (`ProductShellView.tsx:2021-2044`; `src/navigation/manifest.ts:105-118`)**:
  - `ADMIN`'s sidebar `railItems` contains **no `unified-approvals` destination**.
  - All 6 destinations in module `admin-approvals` (`admin.approvals.inbox`, `rate-cards`, `credit-limits`, `payout-releases`, `waivers`, `history` at `manifest.ts:110-117`) are marked `planned` (`NOT_AVAILABLE`).
- **`BUYER` rail & manifest (`ProductShellView.tsx:2045-2084`; `src/navigation/manifest.ts:284, 304-317, 3372-3419`)**:
  - `BUYER`'s sidebar `railItems` has `ot-corrections` (which mounts `CoreOpsPanel`), but **no `unified-approvals` route**, leaving `buyer.approvals.pending-reports` (`manifest.ts:311`) and `buyer.approvals.history` (`manifest.ts:315`) `planned` (`NOT_AVAILABLE`).
  - Furthermore, `buyer.bookings.quotes` (`manifest.ts:284`) is `planned` (`NOT_AVAILABLE`) and `LazyMarketplaceOpsPanel` is **never mounted for `BUYER`** in `ProductShellView.tsx` (`L3351` ADMIN only; `L3433` AGENCY only), stranding `MarketplaceOpsPanel.tsx:270` (`authUser?.role === 'BUYER'` quote acceptance) without any reachable `BUYER` navigation path!

### 5.2 Specific Audit: `agency.onboarding.agreements` (`Platform Terms`) & Cross-Org `Maker != Checker`

| Layer | Current State | Exact File & Line Citation | Cross-Org `Maker != Checker` & Path Gap |
| --- | --- | --- | --- |
| **Agency Nav** | `planned` (`NOT_AVAILABLE`) | `src/navigation/manifest.ts:540`; `src/navigation/pendingPublicCopy.ts:688` (`APPROVAL_REQUIRED`) | Clicking `agency.onboarding.agreements` opens `PendingDestinationBlueprint`, not a terms/agreements flow. |
| **Agency Onboarding UI** | Mounted only for `AGENCY` | `ProductShellView.tsx:3438-3439`; `OnboardingOpsPanel.tsx:60-61` | `OnboardingOpsPanel` exposes only `A-00` (Agency Eligibility) and `A-03` (Specialist Licences) for `AGENCY`; **zero agreements/terms tab exists**, and **zero backend `agreements` route exists** (`grep` across `server/*.ts`). |
| **Buyer Nav** | `planned` (`NOT_AVAILABLE`) | `src/navigation/manifest.ts:401` (`buyer.agencies.agreements`, `'Rate Agreements'`); `src/navigation/manifest.ts:412-414` (`buyer.compliance.*`) | `BUYER` has **no wired path** to view or co-sign agency agreements or compliance packs (`LazyOnboardingOpsPanel` is never mounted for `BUYER` despite `buyer-profile`, `buyer-venues`, `buyer-billing` tabs at `OnboardingOpsPanel.tsx:57-59`). |
| **Admin Nav & Compliance Review UI** | Read-only in Wave C UI; `admin.compliance.vendor-docs` is `planned` | `src/navigation/manifest.ts:189`; `ProductShellView.tsx:3348-3354`; `MarketplaceOpsPanel.tsx:337-346` | `ADMIN` `compliance-dpdp` mounts `MarketplaceOpsPanel`, where Compliance Docs is **read-only** (`zero` review buttons). Meanwhile `admin.approvals.inbox` (`manifest.ts:111`) is `planned`, hiding `UnifiedApprovalsPanel`'s `AGENCY_COMPLIANCE_DOC` workflow from `ADMIN`. |
| **Backend Cross-Org `Maker != Checker`** | **Enforced on server for compliance docs, unreachable from UI** | `server/waveCApi.ts:1027-1030, 1080-1132, 1165-1173`; `server/unifiedApprovalsApi.ts:1323-1395`; `server/waveOApi.ts:1103` | `POST /api/v1/marketplace/compliance-docs` always stores `PENDING`. `POST .../compliance-docs/:id/review` & `AGENCY_COMPLIANCE_DOC` require `ADMIN` **and** `reviewerId !== agencyUserId && reviewerId !== submittedByUserId` (`403 MAKER_CHECKER_REQUIRED` / `SELF_APPROVAL_FORBIDDEN`). Because `BUYER`/`AGENCY` cannot review (`403`) and `ADMIN` cannot reach `UnifiedApprovalsPanel` or click review in `MarketplaceOpsPanel`, **the cross-org compliance approval loop is broken in the UI**. |

### 5.3 Specific Audit: `agency.disputes.appeals` (`Worker Appeal Responses`) & Cross-Org `Maker != Checker`

| Layer | Current State | Exact File & Line Citation | Cross-Org `Maker != Checker` & Path Gap |
| --- | --- | --- | --- |
| **Agency Nav** | Intentionally `planned` (`NOT_AVAILABLE`) | `src/navigation/manifest.ts:554`; `src/navigation/pendingPublicCopy.ts:692` (`APPROVAL_REQUIRED`); `src/navigation/manifest.test.ts:726-728` | By policy/test invariant, `AGENCY` and `BUYER` are blocked from worker appeals (`403 FORBIDDEN` at `server/waveIApi.ts:931-934`, `server/safetySosApi.ts:1835-1838`; tab hidden in `DisputesOpsPanel.tsx:88-98`). Yet `agency.disputes.appeals` still appears in the `AGENCY` manifest catalog as `APPROVAL_REQUIRED` instead of an agency dispute-evidence/response view (`agency.disputes.evidence`, `L553`, also `planned`). |
| **Buyer Disputes & Appeals Nav** | Mostly `planned` (`NOT_AVAILABLE`) | `src/navigation/manifest.ts:369-375`; `ProductShellView.tsx:2055, 3345-3346` | Only `buyer.disputes.overview` (`disputes`) is wired to `DisputesOpsPanel`. Sub-paths `buyer.disputes.new-case`, `sla-status`, `outcomes`, `appeals` (`'Review Requests'`), and `patterns` (`L370-374`) are all `planned` (`NOT_AVAILABLE`). `BUYER` can only set status to `OPEN` or `UNDER_REVIEW` (`DisputesOpsPanel.tsx:508-510`; `server/waveIApi.ts:711-724`). |
| **Admin Disputes & Appeals Split-Brain Bug** | **Wired via 2 incompatible routes!** | `manifest.ts:171, 174`; `ProductShellView.tsx:3252-3277, 3345-3346`; `DisputesOpsPanel.tsx:332-356, 480-496`; `server/waveIApi.ts:1049-1095`; `server/safetySosApi.ts:1973-2185` | **Path 1 (`worker-appeals` -> `SafetySosIncidentsPanel`)**: Uses two-step `POST /api/v1/safety/appeals/:id/propose` + `:id/decide` with `ADMIN`-distinct `Maker != Checker` (`403 SELF_APPROVAL_FORBIDDEN` at `server/safetySosApi.ts:2152-2160`) + 5-min MFA step-up (`L2168-2179`).<br>**Path 2 (`disputes-trust` -> `DisputesOpsPanel` Worker Appeals tab)**: `ADMIN` buttons `Uphold` / `Dismiss` (`L480-496`) still call `patchWorkerAppeal` (`PATCH /api/v1/disputes/appeals/:id`), which **`server/waveIApi.ts:1091-1095` unconditionally rejects with HTTP `409`** for terminal statuses (`UPHELD`/`DISMISSED`)! Additionally, `UnifiedApprovalsPanel` (`DISPUTE_RESOLUTION` with `Maker != Checker` + 5-min MFA) is hidden from `ADMIN` (`ProductShellView.tsx:3233`), and `DisputesOpsPanel.tsx` renders no client-side `Maker != Checker` lock before an `ADMIN` who opened a `dispute_case` attempts `CLOSED` or `disqualifiedZeroFee` (`server/waveIApi.ts:752-758` -> `403 MAKER_CHECKER_REQUIRED`). |

---

## 6. Prioritized Remediation Checklist (Exact Engineering Targets)

1. **Unblock `ADMIN` & `BUYER` Approval Routing (`ProductShellView.tsx:2021-2084, 3231-3246`, `manifest.ts:110-117, 284, 311-315`)**:
   - Wire `unified-approvals` into `ADMIN` and `BUYER` `railItems` and allow `user.role === 'ADMIN' || user.role === 'BUYER' || user.role === 'AGENCY'` on `LazyUnifiedApprovalsPanel`.
   - Wire a `BUYER` quote-comparison / acceptance surface (or mount the `quotes` tab of `MarketplaceOpsPanel` for `BUYER`) so `acceptShiftQuote` (`MarketplaceOpsPanel.tsx:270`) is reachable.
2. **Complete Wave C Bindings & Compliance Maker!=Checker UI (`waveCClient.ts`, `MarketplaceOpsPanel.tsx`)**:
   - Add client functions + UI controls for `POST /compliance-docs` (`AGENCY`/`ADMIN` submit) and `POST /compliance-docs/:id/review` (`ADMIN` distinct `Maker != Checker` verify/reject), plus `POST /quotes`, `POST /assignments`, and `POST /standby-claims`.
   - Wrap all mutation handlers (`L188-240`) with explicit `catch` blocks.
3. **Fix Status-Aware Error Handling (`pilotOpsClient.ts`, `ProductShellView.tsx`, `DataTableShell.tsx`)**:
   - Preserve HTTP `status` and `retryAfterSec` in `pilotOpsFetch` instead of collapsing `401`/`503` into `OFFLINE` and `403`/`409`/`422`/`429` into generic `ERROR`.
   - Add a dedicated `status === 422` validation branch in `ProductShellView.tsx:renderApiError()` (`L1875-2003`) so `422` never displays `"500 error"`, propagate `Retry-After` into `handleRequestOtp` (`L760-763`), and surface `403`/`409`/`422`/`429`/`503` recovery CTAs inside `DataTableShell` and Wave C/I/O panels.
4. **Fix `DisputesOpsPanel` Terminal Appeal 409 Bug & Cross-Org Alignment (`DisputesOpsPanel.tsx`, `manifest.ts`)**:
   - Route `ADMIN` `Uphold`/`Dismiss` in `DisputesOpsPanel` through `POST /api/v1/safety/appeals/:id/propose` + `:id/decide` (with Maker!=Checker lock & 5-min MFA step-up) or direct users cleanly to `worker-appeals`, and add a client-side `openedByUserId === authUser.sub` Maker!=Checker lock on dispute case close / zero-fee toggle.
   - Clarify `agency.onboarding.agreements` (either implement masked SLA/zero-fee acknowledgment acceptance backend + UI tab in `OnboardingOpsPanel`, or mark `agency.disputes.appeals` honestly as read-only dispute evidence rather than implying agencies adjudicate worker appeals).
5. **Executive Polish Pass**:
   - Replace raw `.slice(0, 8)` UUID cells with masked human labels / `MaskedIdentifierChip`, remove internal `"Wave C"` / `"Wave O"` / `"LIVE PG16"` strings from user-facing headers, and eliminate the swallowed `.catch(() => undefined)` at `ProductShellView.tsx:4820`.
