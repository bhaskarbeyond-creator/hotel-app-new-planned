# Batch 5 Retirement, Mount & Budget Checklist (11 Chunk-C Reports / Analytics Destinations)

> **IMPORTANT BRANCH & SNAPSHOT CAVEAT:**  
> This audit was generated against the workspace snapshot at stale **`origin/main` (`5e29188`)**, **NOT** branch `audit/v4-isolated-slices` (`a566f9a`).  
> - Every path, export, symbol, and line number labeled **`VERIFIED (origin/main 5e29188)`** was directly inspected on disk in this snapshot.  
> - Every target panel, split registry file, batch test file, API router, or Batch 5 count (`159 -> 170 / 288 WIRED`) that does **not** exist in `origin/main` (`5e29188`) is explicitly marked **`UNVERIFIED (missing from origin/main 5e29188)`**.  
> - On `origin/main` (`5e29188`), live `node scripts/print-hub-truth.mjs` reports `288` total destinations: `55 WIRED`, `0 VERIFIED`, `233 stub` (`ADMIN 20/70`, `BUYER 14/68`, `AGENCY 12/69`, `WORKER 9/48`, `PUBLIC 0/33`). Do not apply `159 -> 170` diffs directly to `origin/main` without first porting Batches 1–4 (`v4FinalBatch1`, split `v4WiredChunkA/C`, and backend routers).

---

## 0. Scope: The 11 Batch 5 Target Destinations (`reports-exports/analytics`)

| # | Destination ID | Surface | Module ID | `origin/main` (`5e29188`) Manifest Status & Ref | `origin/main` `v4HubUnifiedRegistry.ts` State | Planned Blueprint & Public Copy |
|---|---|---|---|---|---|---|
| 1 | `admin.reports.fill-rate` | `ADMIN` | `admin-reports` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:252` | Unbound (`resolveHubUnifiedBinding` returns `null`) | `engineering/blueprints/pendingBlueprints.ts:70,636`; `src/navigation/pendingPublicCopy.ts:567` |
| 2 | `admin.reports.attendance-sla` | `ADMIN` | `admin-reports` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:253` | Unbound | `engineering/blueprints/pendingBlueprints.ts:71,637`; `src/navigation/pendingPublicCopy.ts:568` |
| 3 | `admin.reports.dispute-ratios` | `ADMIN` | `admin-reports` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:254` | Unbound | `engineering/blueprints/pendingBlueprints.ts:72,638`; `src/navigation/pendingPublicCopy.ts:569` |
| 4 | `admin.reports.scheduled-exports` | `ADMIN` | `admin-reports` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:255` | Unbound | `engineering/blueprints/pendingBlueprints.ts:73,639`; `src/navigation/pendingPublicCopy.ts:570` |
| 5 | `admin.reports.board-pack` | `ADMIN` | `admin-reports` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:256` | Unbound | `engineering/blueprints/pendingBlueprints.ts:74,640`; `src/navigation/pendingPublicCopy.ts:571` |
| 6 | `buyer.analytics.spend` | `BUYER` | `buyer-analytics` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:494` | **COLLISION:** bound in `v4Finance09aBindings` (`L200-204`) -> `PortalReadViewsPanel` (`legacyTabId: 'portal-read-views'`) | `engineering/blueprints/pendingBlueprints.ts:141,723`; `src/navigation/pendingPublicCopy.ts:639` |
| 7 | `buyer.analytics.role-mix` | `BUYER` | `buyer-analytics` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:495` | Unbound | `engineering/blueprints/pendingBlueprints.ts:142,724`; `src/navigation/pendingPublicCopy.ts:640` |
| 8 | `buyer.analytics.overtime` | `BUYER` | `buyer-analytics` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:496` | Unbound | `engineering/blueprints/pendingBlueprints.ts:143,725`; `src/navigation/pendingPublicCopy.ts:641` |
| 9 | `buyer.analytics.fill-speed` | `BUYER` | `buyer-analytics` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:497` | Unbound | `engineering/blueprints/pendingBlueprints.ts:144,726`; `src/navigation/pendingPublicCopy.ts:642` |
| 10 | `buyer.analytics.exports` | `BUYER` | `buyer-analytics` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:498` | **COLLISION:** bound in `v4Finance09aBindings` (`L206-210`) -> `FinanceReportsPanel` (`legacyTabId: 'finance-reports'`) | `engineering/blueprints/pendingBlueprints.ts:145,727`; `src/navigation/pendingPublicCopy.ts:643` |
| 11 | `buyer.agencies.scorecards` | `BUYER` | `buyer-agencies` | `planned()` (`NOT_AVAILABLE`, `UNVERIFIED`) — `src/navigation/manifest.ts:509` | **COLLISION:** bound in `remaining038Bindings` (`L269-273`) -> `ReadinessViewsPanel` (`legacyTabId: 'readiness-views'`) | `engineering/blueprints/pendingBlueprints.ts:147,730`; `src/navigation/pendingPublicCopy.ts:645` |

---

## 1. Panel & Registry Retirement / Coexistence Checklist

### 1.1 Verification Status of Target Components & Registry Files

| Symbol / Path Requested | Status on `origin/main` (`5e29188`) | Verified Nearest Equivalent / Actual State on `origin/main` |
|---|---|---|
| `V4AdminReportingPanel` | **`UNVERIFIED (missing from origin/main 5e29188)`** | 0 matches in `src/`. Closest legacy admin reporting renderers in `src/views/ProductShellView.tsx`: `LazyFinanceReportsPanel` (`L170-171`, `L3362`, `L3417`) & `LazyDayOneOpsPanel` (`L3418`). |
| `V4BuyerAnalyticsPanel` | **`UNVERIFIED (missing from origin/main 5e29188)`** | 0 matches in `src/`. Existing `buyer.analytics.*` bindings point to `PortalReadViewsPanel` (`v4HubUnifiedRegistry.ts:200-204`) and `FinanceReportsPanel` (`L206-210`). |
| `V4BuyerPartnerOpsPanel` | **`UNVERIFIED (missing from origin/main 5e29188)`** | 0 matches in `src/`. Existing `buyer.agencies.scorecards` points to `ReadinessViewsPanel` (`v4HubUnifiedRegistry.ts:269-273`). |
| `src/navigation/v4FinalBatch1.ts` | **`UNVERIFIED (missing from origin/main 5e29188)`** | File does not exist in `src/navigation/`. |
| `src/navigation/v4WiredChunkA.ts` (standalone file) | **`UNVERIFIED (missing from origin/main 5e29188)`** | Does not exist as a standalone module; instead exported inline as `export const v4WiredChunkA` at `src/navigation/v4HubUnifiedRegistry.ts:66-109` (7 `BUYER` entries). |
| `src/navigation/v4WiredChunkC.ts` (standalone file) | **`UNVERIFIED (missing from origin/main 5e29188)`** | Does not exist as a standalone module; instead exported inline as `export const v4WiredChunkC` at `src/navigation/v4HubUnifiedRegistry.ts:111-154` (7 `WORKER` entries; 2 excluded at `L51-54`). |
| `server/v4ReportsExportsApi.ts` | **`MISSING_IN_SNAPSHOT`** (`scripts/print-hub-truth.mjs`) | Needed backend router for Batch 5 reporting endpoints does not exist on `origin/main` (`5e29188`). |
| `src/views/ProductShellView.tsx` | **`VERIFIED (origin/main 5e29188)`** | `4,914` lines; contains `selectedPendingDest && user.role !== 'ADMIN'` gate (`L3153`), `getLazyHubComponent` (`L3154`), `LazyDestinationErrorBoundary` (`L3161`), and static `lazy(...)` panel blocks (`L160-206`, `L3360-3516`). |

### 1.2 Concrete Coexistence & Precedence Traps (Verified on `origin/main 5e29188`)

1. **Unified Registry Precedence Collision (`src/navigation/v4HubUnifiedRegistry.ts:56-61, 319-346`)**:
   - `CHUNK_PRECEDENCE` evaluates in strict order: `remaining038Bindings` > `v4Finance09aBindings` > `v4WiredChunkA` > `v4WiredChunkC` (`L56-61`).
   - `unifyHubChunkRegistries()` enforces **first-wins deduplication** (`if (byId.has(id)) continue;` at `L334-336`).
   - **Trap:** Three of the 11 Batch 5 destinations are *already* claimed in higher-precedence arrays:
     - `buyer.agencies.scorecards` in `remaining038Bindings` (`L269-273` -> `ReadinessViewsPanel`)
     - `buyer.analytics.spend` in `v4Finance09aBindings` (`L200-204` -> `PortalReadViewsPanel`)
     - `buyer.analytics.exports` in `v4Finance09aBindings` (`L206-210` -> `FinanceReportsPanel`)
   - **Action Checklist:**
     - [ ] Before adding Batch 5 bindings for `buyer.analytics.spend`, `buyer.analytics.exports`, and `buyer.agencies.scorecards` (into `v4WiredChunkC` or `v4FinalBatch1` — **`UNVERIFIED` target on `audit/v4-isolated-slices`**), **retire** their legacy entries at `v4HubUnifiedRegistry.ts:200-210` and `L269-273` OR place the new Batch 5 chunk above `remaining038Bindings`/`v4Finance09aBindings` in `CHUNK_PRECEDENCE` (`L56-61`) and add explicit overlap tests like `OVERLAPPING_CHUNK_A_038_IDS` (`L45-49`, `L330-333`). Otherwise first-wins silently mounts the old generic panels.

2. **`ProductShellView.tsx:3153` `ADMIN` Bypass Trap**:
   - `ProductShellView.tsx:3153` currently branches on `{standalone && selectedPendingDest && user.role !== 'ADMIN' ? ...}`.
   - Any `ADMIN` destination left in `selectedPendingDest` bypasses `getLazyHubComponent(selectedPendingDest.id)` (`L3154`) and `LazyDestinationErrorBoundary` (`L3161`) and falls through to `effectiveNavId` switch blocks (`L3180-3447`).
   - Conversely, when `admin.reports.{fill-rate, attendance-sla, dispute-ratios, scheduled-exports, board-pack}` are promoted to `WIRED` in `src/navigation/manifest.ts:252-256`, verify whether `ProductShellView` routes clicked `WIRED` destinations via `effectiveNavId === 'reports'` (`L3367`, where **all 5** would collapse to `LazyFinanceReportsPanel` / `LazyDayOneOpsPanel` unless keyed by `destinationId`!) OR via `resolveHubUnifiedBinding(dest.id)` / a dedicated `V4AdminReportingPanel` (**`UNVERIFIED`**) mount.
   - **Action Checklist:**
     - [ ] **Coexist `admin.reports.overview`** (`src/navigation/manifest.ts:251`, `legacyTabId: 'reports'`): Do **NOT** delete `LazyFinanceReportsPanel` (`ProductShellView.tsx:170-171`, `L3362`, `L3417`) or `LazyDayOneOpsPanel` (`L3418`) until `admin.reports.overview`, `admin.finance.*` (`L3360-3365`), `buyer.invoices.*`, and `agency.settlements.*` (`v4HubUnifiedRegistry.ts:157-228`) are also migrated or confirmed intact.
     - [ ] **Coexist `PortalReadViewsPanel` & `ReadinessViewsPanel`:** Even after retiring `buyer.analytics.spend` (`v4HubUnifiedRegistry.ts:200-204`) and `buyer.agencies.scorecards` (`L269-273`), **keep** `LazyPortalReadViewsPanel` (`ProductShellView.tsx:191-192`) because it remains mounted on `hotel-command` (`L3482`), `agency-command` (`L3501`), and `buyer.leads.briefing-notes` (`v4HubUnifiedRegistry.ts:233-237`); **keep** `LazyReadinessViewsPanel` (`ProductShellView.tsx:194-195`) because it remains mounted on `compliance-dpdp` (`L3429`), `compliance-vault` (`L3511`), and `buyer.home.alerts` (`v4HubUnifiedRegistry.ts:74-78`).
     - [ ] **Scoped Retirement Candidate Check (`audit/v4-isolated-slices` only — `UNVERIFIED` on `origin/main`):** For `V4AdminReportingPanel`, `V4BuyerAnalyticsPanel`, and `V4BuyerPartnerOpsPanel`, verify across `src/navigation/v4FinalBatch1.ts` (`UNVERIFIED`), `src/navigation/v4WiredChunkA.ts` (`UNVERIFIED`), `src/navigation/v4WiredChunkC.ts` (`UNVERIFIED`), and `src/views/ProductShellView.tsx` that each panel is (a) `lazy(() => import(...))` only (zero eager top-level `import` per `server/v4ProductShellLazy.test.ts:17-19`), (b) mapped to an active mounted router (`server/v4ReportsExportsApi.ts` — currently `MISSING_IN_SNAPSHOT`), and (c) only retires an older binding after parity of sub-tabs/filters is confirmed.
     - [ ] **Keep `ProductShellView.tsx:3412-3414` honest:** Once `admin.reports.{fill-rate, attendance-sla, dispute-ratios, scheduled-exports, board-pack}` wire up, update or remove the stale footer note at `ProductShellView.tsx:3413` (*"Extended analytics (Growth trends, Historical BI warehousing, and Scheduled report delivery) are Planned — requires backend API."*) so wired UI copy does not contradict `manifest.ts`.

---

## 2. Test, Registry & Blueprint Files Needing Count / Assertion Updates (`159 -> 170 / 288 WIRED`, `59.03%`)

> **Snapshot Note:** On `origin/main` (`5e29188`), the baseline is **`55 WIRED / 233 NOT_AVAILABLE / 288 total` (`19.10%`)**. The Batch 5 transition **`159 -> 170 / 288 WIRED (59.03%)`** assumes Batches 1–4 (`+104 WIRED` destinations) are already landed on `audit/v4-isolated-slices` (`a566f9a`).

### 2.1 Files Verified Present on `origin/main` (`5e29188`)

| File | Exact Lines / Symbols (`origin/main 5e29188`) | Required Update When Batch 5 Lands (`+11 WIRED`) |
|---|---|---|
| `src/navigation/manifest.ts` | `L252-256` (`admin.reports.*`), `L494-498` (`buyer.analytics.*`), `L509` (`buyer.agencies.scorecards`) | Convert all 11 from `planned(...)` to `wired(...)` with real `legacyTabId` (or Hub binding) matching mounted routes; preserve `verificationStatus: 'UNVERIFIED'` unless SHA-bound `VerificationEvidence` (`CTL-09`) is present (`server/v4HubCoverageAudit.test.ts:68-135`). |
| `src/navigation/manifest.test.ts` | **`L716-720`** (`wiredDestinations === 55`, `pendingDestinations === 233`), **`L751-756`** (`toBe(233)`), **`L877`** (`toBe(55)`), AND **`L774` (`buyer.analytics.spend` negative test!)** | **CRITICAL:** (1) Update hardcoded total assertions (`55 -> 170` wired, `233 -> 118` non-wired on `audit/v4-isolated-slices`); (2) **Line `774` (`validateMobileDockItems('BUYER', ['buyer.home.overview', 'buyer.analytics.spend', ...])`) asserts rejection because `buyer.analytics.spend` is `NOT_AVAILABLE`!** Once Batch 5 wires `buyer.analytics.spend`, swap `L774` to a destination that remains `NOT_AVAILABLE`! |
| `src/navigation/pendingPublicCopy.ts` | `L567-571` (`admin.reports.*`), `L639-643` (`buyer.analytics.*`), `L645` (`buyer.agencies.scorecards`) | Verify `scripts/check-pending-blueprints.mjs` parity rules: keep entries only if tests/copy expect historical lookup, OR remove the 11 promoted IDs in lockstep with `PENDING_BLUEPRINTS` (`scripts/check-pending-blueprints.mjs:88-102`). |
| `engineering/blueprints/pendingBlueprints.ts` | `L70-74, 636-640` (`admin.reports.*`), `L141-145, 723-727` (`buyer.analytics.*`), `L147, 730` (`buyer.agencies.scorecards`) | Remove promoted IDs if blueprint registry only tracks non-`WIRED` items, or update `scripts/check-pending-blueprints.mjs` count invariant accordingly. |
| `scripts/check-pending-blueprints.mjs` | `L88-102`, `L325` (`EXPECTED_NON_WIRED_COUNT`) | Update expected non-WIRED count (from `233` on `origin/main` / `129` pre-Batch 5 -> `118` post-Batch 5 on `audit/v4-isolated-slices`). Check `PENDING_PUBLIC_BY_ID` parity (`no stale WIRED IDs` if enforced). |
| `server/v4HubRegistryManifestIndex.ts` & `server/v4HubRegistryManifestIndex.test.ts` | Index summary & dynamic `sum === 288` assertion (`L1-120`) | Counts are mostly computed dynamically (`getHubIndexSummary()`), **except** verify no orphan unified IDs or unexpected `NOT_AVAILABLE` expectations remain after migrating the 3 colliding IDs (`buyer.analytics.spend`, `buyer.analytics.exports`, `buyer.agencies.scorecards`). |
| `server/v4HubUnifiedRegistry.test.ts` | `L1-243` | Update deduplication / precedence tests if `CHUNK_PRECEDENCE` changes or if the 3 colliding entries are removed from `v4Finance09aBindings` / `remaining038Bindings`; confirm `0` eager component imports (`L17-19` pattern). |
| `server/v4PromotionReadiness.test.ts` | `L282-296` (uses synthetic temp fixture `133 wired / 155 notAvailable`) | Uses a synthetic fixture (`buildSyntheticManifest`), so it does not read live `manifest.ts`; still update `scripts/check-not-available-promotion-ready.mjs` if live promotion thresholds expect `<= 118` non-wired. |
| `server/v4AdminManifestDeepAudit.test.ts` | `L271-275` (`ADMIN` `70` total, `20 wiredDestinations`, `50 plannedDestinations`) | Adding `admin.reports.*` (5 `ADMIN` destinations) increases `ADMIN` `wiredDestinations` by `+5` (`20 -> 25` relative to `origin/main`; update from current Batch 4 ADMIN count -> `+5` on `audit/v4-isolated-slices`) and decreases `plannedDestinations` by `-5`. |
| `server/v4HubCoverageAudit.test.ts` | `L22-66` (dynamic parity `wired + stub + externalGated === total`) | Dynamic against `manifest.ts` — verify `verified` remains `0` unless `CTL-09` SHA-bound `VerificationEvidence` (`status: 'PASS'`, `sha256:...`, `commitSha`, UTC `verifiedAt`) is attached. |
| `scripts/print-hub-truth.mjs` | `L1-294` | Re-run read-only after Batch 5 edits to verify `wired === 170 / 288 (59.03%)`, `stub + externalGated === 118`, and `routerStatus` shows the Batch 5 reports/analytics router mounted in `server/index.ts`. |

### 2.2 Test / Split Registry Files Referenced for `audit/v4-isolated-slices` (`UNVERIFIED` on `origin/main`)

The following files **do not exist** in `origin/main` (`5e29188`) and could not be line-inspected here; when executing Batch 5 on `audit/v4-isolated-slices` (`a566f9a`), inspect and update:

- **`UNVERIFIED (missing from origin/main 5e29188)`** `server/v4Batch1MountContract.test.ts` .. `server/v4Batch4MountContract.test.ts` — update any frozen per-batch/total `WIRED` counts (`159 -> 170`) or shared surface totals, and add Batch 5 mount coverage.
- **`UNVERIFIED (missing from origin/main 5e29188)`** `server/v4IntegrationPendingMatrix.test.ts` — remove or transition the 11 IDs moved out of `INTEGRATION_PENDING` -> `WIRED` (`ADMIN +5`, `BUYER +6`).
- **`UNVERIFIED (missing from origin/main 5e29188)`** `server/v4ManifestPromotionDryRun.test.ts` — update baseline/target counts from `159 -> 170 / 288 (59.03%)` and remaining non-wired count (`129 -> 118`).

---

## 3. CSS & Bundle-Budget Risk Analysis (`initialCssGzBytes <= 9,724 B` Ratchet)

### 3.1 Exact Enforced Thresholds (`origin/main 5e29188`)

1. **CI Ratchet Baseline (`scripts/ui-rollout-baseline.json:22-31` & `scripts/check-ui-rollout-gates.mjs:521-585`):**
   - `bundle.initialCssGzBytes`: **`9,724 B`** (non-increasing ratchet at `check-ui-rollout-gates.mjs:554-576` fails if `current > baseline`; baseline protection gate at `L484, 498-502` **forbids raising** `ui-rollout-baseline.json` in CI).
   - `bundle.entryJsGzBytes`: **`28,015 B`** on `origin/main` (`L24`; `server/v4ProductShellLazy.test.ts:93-107` notes `25,500 B` ceiling on `audit/v4-isolated-slices` and caps at `baselineEntry <= 25_500 ? 25_500 : baselineEntry + 128`).
   - `bundle.largestLazyChunkGzBytes`: **`124,732 B`** (`assets/recharts-DUV5jK5I.js`, `L25-26`).
   - Global CSS test ceiling (`server/v4ProductShellLazy.test.ts:84-91`): `initialCssGzBytes <= 9,750 B` (allows ~24 B Node/Python zlib variance) and `rawCssBytes <= 50,000 B`.
   - Design hygiene ratchets (`scripts/ui-rollout-baseline.json:5-21`, `scripts/check-ui-rollout-gates.mjs:92-114`): `legacyTailwind` (`bg-white`, `text-slate-*`, `text-gray-*`) = `0`; `touchTargetViolations` (`min-h-[32|36|40px]`) = `0`; `0 dark:*` classes (`server/v4ProductShellLazy.test.ts:34-39`).

2. **Headroom Context (`192 B` on `audit/v4-isolated-slices` vs `0 B` on `origin/main`):**
   - Prompt context notes **`192 B`** headroom remains below `9,724 B` on `audit/v4-isolated-slices` (`a566f9a`), whereas `origin/main` (`5e29188`) sits right at `9,724 B` (`0 B` headroom).
   - Because Tailwind v4 (`@import "tailwindcss";` in `src/index.css:1`) generates global CSS rules into the single initial stylesheet (`assets/index-*.css`) whenever **any** lazy or eager `.tsx` file introduces a **previously unused** Tailwind utility class (including arbitrary bracket values like `min-w-[148px]`, `gap-[13px]`, `grid-cols-[...]`, new responsive modifiers `xl:*`/`2xl:*`, or new CSS in `src/index.css` / `ui-kit/tokens/web.css`), **mounting 3 new Batch 5 panels (`V4AdminReportingPanel`, `V4BuyerAnalyticsPanel`, `V4BuyerPartnerOpsPanel`) can silently blow the `192 B` gzipped CSS budget even though the JS chunks are lazy-loaded!**

### 3.2 Concrete Mitigations Before Merging Batch 5

- [ ] **Zero Novel Tailwind Utilities:** Restrict Batch 5 JSX exclusively to utility classes, tokens (`var(--ao-*)`), and layout primitives (`SurfaceCard`, `Button`, `StatusPill`, `DataTable`, existing `min-h-11`, `p-4`, `gap-3`, `space-y-4`) already compiled into `assets/index-*.css`. Ban arbitrary `[...]` pixel values and unused breakpoint prefixes.
- [ ] **Zero Edits to `src/index.css` / `ui-kit/tokens/web.css`:** Do not add custom CSS classes or theme variables (`@theme inline` in `src/index.css:4-24` always lands in initial CSS).
- [ ] **Dynamic `import()` Only (`0` Eager Imports):** All Batch 5 panels in `v4HubUnifiedRegistry.ts` / `v4FinalBatch1.ts` / `v4WiredChunkC.ts` must remain pure `() => import(...)` thunks so `entryJsGzBytes` (`<= 25,500 B` on `audit/v4-isolated-slices`) does not regress and `server/v4ProductShellLazy.test.ts:17-19` passes.
- [ ] **Isolate Charting Dependencies (`recharts`):** Keep `largestLazyChunkGzBytes <= 124,732 B` (`recharts` chunk). Avoid importing new chart modules or extra `recharts` primitives that swell the shared `recharts` chunk above `124,732 B`, or prefer lightweight semantic SVG/table sparklines & `BigInt` paise KPI cards over heavy chart wrappers.
- [ ] **Pre-Commit Gate Sequence:** Run `npm run build` followed by `node scripts/check-ui-rollout-gates.mjs` and `node --test server/v4ProductShellLazy.test.ts` to verify exact post-Batch-5 `initialCssGzBytes <= 9,724 B`, `entryJsGzBytes`, and `largestLazyChunkGzBytes` before pushing.
