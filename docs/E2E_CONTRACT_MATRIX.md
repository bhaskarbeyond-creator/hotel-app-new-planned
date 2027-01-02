# E2E Contract Matrix

Unified Playwright verification matrix across all `12` specs in `e2e/` (`3` baseline suites + `9` V4 contract suites), executed via `scripts/run-e2e-contract-suite.mjs`.

## 1. V4 Contract & Journey Suites (`e2e/v4*.spec.ts`)

| Spec File | Coverage Domains | Target Runtime / Auth | Key Assertions |
| --- | --- | --- | --- |
| `e2e/v4Wcag21AaLightMode.spec.ts` | WCAG 2.1 AA, Light Mode `--ao-*`, Public & 4-Role Portals | Vite preview / API routes (`1440x900` & `375x812`) | `<main>` presence, unique `<nav aria-label>`, `Tab` focus visibility, `0` `dark:` tokens, `>=44x44px` targets, `0` critical/serious Axe issues |
| `e2e/v4FiveLocaleParity.spec.ts` | 5 Locales (`en/te/hi/ta/kn`), Pan-India Neutrality | Vite preview / `/dev` & `/` (`1440x900` & `375x812`) | `<html lang>`, non-empty localized copy, `0` raw keys (`waveC.*`/`common.*`), `0` `{count}`/`\uFFFD`, multi-city `INR · Asia/Kolkata` |
| `e2e/v4MobileViewportTouchTargets.spec.ts` | Mobile `375x812` & `390x844`, Public & Portal Shells | `E2E_BASE_URL` (`http://127.0.0.1:4000`) | `0` horizontal overflow, visible mobile nav, `>=44x44px` buttons/links, `0` console/page errors |
| `e2e/v4ErrorHandlingAndOfflineState.spec.ts` | Error Envelopes, `Cache-Control`, Offline Recovery | `E2E_BASE_URL` (`http://127.0.0.1:4000`) | `401`/`404`/`405` JSON envelopes (no HTML stack), `Cache-Control: no-store`, `context.setOffline(true -> false)` recovery |
| `e2e/v4InjectionAndPathTraversal.spec.ts` | Security Regression (SQLi, Prototype Pollution, Traversal) | `E2E_BASE_URL` (`http://127.0.0.1:4000`) | SQLi, `__proto__`, `../`, `%00`, `\u202E`, malformed `%` fail closed (`400`/`401`/`404`), `0` `500` or SQL/stack leaks |
| `e2e/v4PiiZeroLeakE2e.spec.ts` | Privacy, Secret & Header Zero-Leak | `E2E_BASE_URL` (`http://127.0.0.1:4000`) | `0` raw Aadhaar/PAN/OTP/JWT/keys/GPS, no `X-Powered-By`, no `Set-Cookie` on unauth/auth errors |
| `e2e/v4JourneyBuyerShiftLifecycle.spec.ts` | `BUYER` 8-Step Shift Lifecycle & Cross-Role RBAC | Always-on `401` + `E2E_BUYER_COOKIE` | `today-shifts` -> `shift-feed` -> `bookings` -> `attendance-summary` -> `approvals/queue` -> `gate/checkouts` -> `invoices/payment-status` -> `compliance/muster-archive` |
| `e2e/v4JourneyAgencyComplianceDispatch.spec.ts` | `AGENCY` 6-Step Compliance/Dispatch & Maker!=Checker | Always-on `401` + `E2E_AGENCY_COOKIE` | `dispatch/board` -> `dispatch/transport` -> `vault/pf-esic` -> `vault/licences` -> `vault/insurance` -> `settlements/summary`; `AGENCY` `403` on appeal decision |
| `e2e/v4JourneyWorkerScanAndZeroFee.spec.ts` | `WORKER` 6-Step Callouts/Scan & Rs. 0 Direct DBT | Always-on `401` + `E2E_WORKER_COOKIE` | `standby-callouts/offers/mine` -> `scan/offline-queue` -> `scan/receipts` -> `scan/history` -> `earnings/statements` -> `earnings/zero-fee` (`worker_fee_paise === '0'`, DBT only) |

## 2. Baseline E2E Suites (`e2e/*.spec.ts`)

| Spec File | Coverage Domains |
| --- | --- |
| `e2e/smoke.spec.ts` | Core UI smoke, `EN/తె/हि` header switch, cookie CSRF session lifecycle, Buyer/Worker portals |
| `e2e/mobile.spec.ts` | `375x812` offline IndexedDB queue recovery, Indic typography line-height, role route targets |
| `e2e/stress.spec.ts` | Rapid tab/locale switching stress, CSV formula escaping, multi-city policy packs, Pixel 5 Axe scan |

## 3. Runner Commands

```bash
# Dry-run discovery & JSON summary (no live server required)
node scripts/run-e2e-contract-suite.mjs --dry-run --base-url http://127.0.0.1:4000

# Live execution against running API/UI server
node scripts/run-e2e-contract-suite.mjs --base-url http://127.0.0.1:4000

# Manifest & guard contract unit tests
node --import tsx --test server/v4E2eSuiteManifest.test.ts
```

## 5. Live-API execution (`playwright.live.config.ts` + `live-api-e2e` job)

The `Target Runtime / API` column above was aspirational for 17 specs until this section existed: `ci.yml`
carried a step named *"Report deferred Playwright E2E specs honestly"* that `echo`-ed their names because no
job started `server/index.ts` on `127.0.0.1:4000`. They had never executed anywhere.

They now run in the `live-api-e2e` job:

| Piece | Path | Role |
| --- | --- | --- |
| Config | `playwright.live.config.ts` | `LIVE_API_SPECS` (17) is the single inventory source; one browserless `api` project; `webServer` array starts the API on 4000 (health-checked at `/api/health`) and `npm run preview` on 4173 for the five `page.goto` specs |
| Provisioning | `scripts/ci-apply-database.sh` | canonical replay of the `postgres16` job's migration + seed + `app_runtime` grant sequence (inlining a second copy would let the two schemas drift) |
| Credentials | `scripts/e2e-live-auth-fixture.mts` | seeds 2 tenants via the repo's own `e2e/fixtures/core15.pg16.ts`, logs in one user per pending role over HTTP, emits `E2E_{ROLE}_{COOKIE,TOKEN,CSRF}` plus cross-tenant/draft probe rows |
| Setup hook | `e2e/fixtures/liveAuth.globalSetup.ts` | calls the fixture after Playwright's webServers start, so credentials are a property of the config rather than a CI step that can be forgotten |
| Guard | `server/v4LiveApiE2eWiring.test.ts` | 8 static tests; mutation-proven — dropping a spec from ci.yml, setting `E2E_REQUIRE_ROLE_COOKIES: '0'`, pointing `DATABASE_URL` at a superuser, diverging a migration, or reintroducing module-scope `parseArgs` each fail the suite |

### Four defects found by executing these specs for the first time

All four were defects in the *tests*, not the product, and every fix cites the source it was aligned to:

1. **`v4PendingPublicCatalog`** asserted a hyphenated slug vocabulary (`home`, `hotels-overview`, …) that the
   API has never served; the index declares `data.slugs = ["public.overview.home", …]`. Also asserted "404 for
   every invalid slug", but the router answers `400 PROTOTYPE_POLLUTION_REJECTED` for `__proto__`/`constructor`/
   `prototype` and `401` for raw `../etc/passwd`. Now asserts set-equality against the declared slugs.
2. **`v4PendingAuthFailClosed` 3a** asserted "non-owner -> 403"; ADMIN is a documented cross-surface support
   read (`server/v4PendingBuyerApi.ts:17`, `:411`, pinned by `[PB-02]`). The matrix is now encoded per
   surface, and the ADMIN override is additionally required to return a masked envelope. **3b** asserted
   `400/422` for over-max limits: the BUYER/AGENCY/ADMIN routers *clamp* to 100 (`INVALID_LIMIT`,
   `Math.min(parsed, MAX_LIMIT)` at `:215`) while the WORKER router *rejects* (`INVALID_PAGINATION`). Both
   policies were pinned at the time, with the invariant that actually matters — no uncapped page. That
   tolerance was removed once the divergence was resolved in the product; see §7.
3. **`v4Journey{AgencyComplianceDispatch,BuyerShiftLifecycle,WorkerScanAndZeroFee}`** addressed
   `/api/v1/{buyer,agency,worker}/...`, which is not routed at all — every path answered `404`. The auth gate
   runs before routing, so their `401` halves passed anyway: a wrong URL cannot fail a 401 assertion. The
   implemented surface is `/api/v1/pending/{role}/...`, which each path maps onto 1:1. The agency journey also
   used a non-existent approval kind (`COMPLIANCE_DOC`) and decision (`APPROVE`), so its maker!=checker `403`
   was never reached (`AGENCY_COMPLIANCE_DOC`, `APPROVED`; `canRoleDecideApprovalKind` allows AGENCY only
   `WORKER_SWAP`).
4. **`v4AdminSurfaceContract`** claimed `/api/v1/governance/templates` and `/api/v1/governance/cities` were
   admin-only. Both are deliberately readable by any authenticated principal, scoped by `approvedOnly`
   (`server/waveFApi.ts:763`) and by RLS (`:1176`). The spec's SQL-leak regex also flagged the *contracted*
   `persistenceMode: "postgres"` field (`server/productApi.ts:367`, asserted by
   `server/pg.integration.test.ts:2346`); that key alone is redacted before scanning, so any other occurrence
   of the word still fails.

### Measured result

`49 passed / 0 failed / 0 skipped` for the 12 browserless specs, against PostgreSQL 16.16 as the
least-privilege `app_runtime` role, with Playwright starting its own API process. Before this work the same
run measured `27 passed / 11 failed / 11 skipped` — and before the fixture existed, those 11 skips had *no
possible producer anywhere in the repository*, so the RBAC matrices they stand for had never been asserted.

Two of the new assertions are mutation-proven rather than merely green: disabling RLS on
`city_launch_configs` fails the tenant-isolation check with both tenant ids, and flipping the seeded draft
template's `approved` flag fails the approved-only check.

### Defect 5: one variable, two origins (`E2E_BASE_URL`)

The `live-api-e2e` job set `E2E_BASE_URL: http://127.0.0.1:4000` **and** `E2E_API_BASE_URL: http://127.0.0.1:4000`,
while the specs use those names for different servers:

| Group | Count | Reads `E2E_BASE_URL` as | Default in-file |
| --- | --- | --- | --- |
| API-only specs | 10 | the **API** | `http://127.0.0.1:4000` |
| Browser-backed specs | 5 | the **SPA** (vite preview) | `http://127.0.0.1:4173` |

No single job-level value can satisfy both, and the conflict was invisible until the config was split into
projects. Two concrete consequences, both measured:

1. `server/index.ts` serves no SPA — `server/productApi.ts` has only a `__staticHandlerPlaceholder` — so
   `page.goto('/')` against `:4000` returns `404 {"error":"NOT_FOUND"}`. All five browser-backed specs were
   navigating to a server that has no pages.
2. `v4PendingAuthFailClosed.spec.ts`'s `resolveTargetBaseUrl()` ranked `E2E_BASE_URL` above the project
   fixture. Pointing that variable at the preview (the correct UI origin) sent all 22 unauthenticated probes
   to a static server, which answered **404** — and the spec asserts `.toBe(401)`, so a fail-closed
   authorization contract was on the verge of being graded by a missing route. Reproduced: 4 failed / 45
   passed before the resolver reorder, **49 passed / 0 failed / 0 skipped** after.

Fix, and what now pins it:

- `playwright.live.config.ts` declares two projects (`api`, `chromium`) whose `testMatch` is derived from the
  spec text via `specNeedsBrowser()` — measured split 12 + 5 of 17.
- The job sets `E2E_BASE_URL=http://127.0.0.1:4173`, `E2E_API_BASE_URL=http://127.0.0.1:4000`, and each step
  pins `--project=api` / `--project=chromium`.
- The 10 API-only specs resolve `E2E_API_BASE_URL ?? E2E_BASE_URL ?? :4000`, so a hand-exported single URL
  still works (verified: 49/49 with `E2E_BASE_URL=:4000` **and** with `E2E_BASE_URL=:4173`).
- Two stale `http://127.0.0.1:3000` fallbacks are gone; nothing in this repository listens on 3000.
- Guards `[V4-LIVE-E2E-09..12]` in `server/v4LiveApiE2eWiring.test.ts` (12/12; each mutation — collapsed
  origins, deleted chromium project, resolver reorder, removed spec step — fails exactly one guard).

### Defect 6: migration 034 "unwired" was a false negative

`scripts/check-ci-workflow-integrity.mjs` matched literal `db/migrations/<file>.sql` strings, so it reported
`034_v4_08h3_settings_governance.sql` as applied by nothing. CI actually applies it through a prefix glob —
`for prefix in 034 035 036 037 038; do files=(db/migrations/${prefix}*.sql ...)` at `ci.yml:293`, `:486`,
`:965`, and the same loop in `scripts/ci-apply-database.sh`. Verified empirically: a **fresh** database built
solely by `scripts/ci-apply-database.sh` contains `governance_setting_proposals` and
`governance_evidence_events`, both `relrowsecurity=true` and `relforcerowsecurity=true`, and 034 applies
twice against itself with `ON_ERROR_STOP=1` and no error. The checker now expands prefix globs
(`globCoveredOnDisk`, `globPrefixes`) and `v4CiWorkflowIntegrity` test 05 asserts the opposite of what it
used to: listing 034 as unwired is now a failure.

### Two formerly deferred specs are now executed

`v4FiveLocaleParity.spec.ts` (248 lines / 6 tests) and `v4-market-ready-19cat.spec.ts` (646 lines / 8 tests,
mocked through one `page.route('**/api/**')` harness) now run as a browser-only step in the `e2e` job. The
recorded blocker was stale: `src/i18n/ta.ts` and `src/i18n/kn.ts` exist with exactly **371** leaf keys each,
zero missing and zero extra against `en.ts`, and `SUPPORTED_LANGUAGES` publishes both codes with native
labels. (The earlier note in this file said "1890 lines / 137 tests" for 19cat; that is wrong — 646 lines,
8 tests.) Neither spec hits a database in its default mode, so the frontend-only job is their correct home;
the `LIVE_E2E_PG16=1` / `PLAYWRIGHT_API_BASE_URL` branches inside `v4-market-ready-19cat` still have no
executor, and that is stated rather than hidden.

### Still open

- The five browser-backed specs and the two re-enabled browser specs are wired and guarded but were **not
  executed** in the authoring sandbox: `~/.cache/ms-playwright` is empty and Playwright's browser CDN is
  outside the allowed egress list. Their first run — green or red — is the real measurement, and the
  browser-backed origin split above is why that first run is worth having.
- `v4-market-ready-19cat`'s `LIVE_E2E_PG16=1` / `PLAYWRIGHT_API_BASE_URL` branch: it runs browser-only in the
  `e2e` job, so its two live-backend probes (`/api/health`, unauthenticated `/api/v1/bookings` -> 401) still
  have no executor. Adding one means giving a browser job a PostgreSQL service, which is a wiring decision
  worth making deliberately rather than as a side effect.

---

## 7. Pending-router pagination unified (`server/v4PendingPagination.ts`)

The divergence §5 defect 2 recorded as tolerated is now closed, on both axes.

| Surface | before | after |
| --- | --- | --- |
| BUYER | clamp 100, `INVALID_LIMIT` | unchanged |
| AGENCY | clamp 100, `INVALID_LIMIT` | unchanged (message wording unified; no assertion depended on it) |
| WORKER | **reject >100, `INVALID_PAGINATION`** | clamp 100, `INVALID_LIMIT` |

Why the product was the wrong side of the conflict, rather than the spec: three of the four places that bound
a query-string limit already agreed — `server/keyset.ts:163-169` (`limit = Math.min(n, MAX_KEYSET_LIMIT)` with
`INVALID_LIMIT`), `server/v4PaginationCursorCodec.ts`, and the BUYER/AGENCY routers. WORKER's
`parseKeysetQuery` was the lone outlier, and `server/v4PendingWorkerApi.test.ts:773`
(`['0','-1','101','abc','2.5'] -> INVALID_PAGINATION`) was pinning that local code path rather than an
external contract: no docs, UI surface, or other suite depended on rejecting an over-max limit. (Every
`limit: 250` / `limit: 500` literal in the repository lives in `src/domain/domain.test.ts`, exercising a
query-string builder — there is no production caller above the ceiling.)

Clamping is also the direction that cannot widen anything: it can only ever return **fewer** rows than
requested, the ceiling itself stays 100, and `?limit=101` no longer fails a client that meant "give me a page".

Genuine behaviour change, recorded rather than hidden: WORKER previously tested the raw query value against
`/^[1-9]\d*$/` with no trim, so `?limit=%205` was a 400 and is now honoured as `5`. That matches
`server/keyset.ts` and the other two routers. `server/v4PendingWorkerApi.test.ts` asserts the new behaviour
explicitly instead of letting it ride along unnoticed.

Measured live (one minted session per role, all four surfaces):

| surface | `?limit=101` | `?limit=100000` | `?limit=0` | `?limit=-5` | `?limit=abc` | `?limit=%205` |
| --- | --- | --- | --- | --- | --- | --- |
| BUYER (7 endpoints) | `200 limit=100` | `200 limit=100` | `400 INVALID_LIMIT` | `400 INVALID_LIMIT` | `400 INVALID_LIMIT` | `200 limit=5` |
| AGENCY (7) + ADMIN (1) | `200`, no echoed limit | `200`, no echoed limit | `400 INVALID_LIMIT` | `400 INVALID_LIMIT` | `400 INVALID_LIMIT` | `200`, no echoed limit |
| WORKER (7, **was 400 INVALID_PAGINATION**) | `200 limit=100` | `200 limit=100` | `400 INVALID_LIMIT` | `400 INVALID_LIMIT` | `400 INVALID_LIMIT` | `200 limit=5` |

The AGENCY/ADMIN envelope has no `data.limit`, so 3b's exact ceiling check can only run on 14 of the 22
endpoints. The spec now counts both groups and publishes a `clamp-coverage` annotation ("exact ceiling check ran
on 14 endpoint(s); 8 endpoint(s) omit data.limit ...") instead of letting the weaker `items.length <= 100` path
pass unnoticed: with 0 seeded rows for those endpoints, that assertion is vacuous on its own. Those 8 surfaces
are instead covered at the database boundary by `server/v4PendingAgencyApi.test.ts:575`, which asserts the bound
reaches SQL as `params[2] === 101` (i.e. `limit + 1`).

Scope of the unification is exactly the pending surface, which is three files rather than four:
`/api/v1/pending/admin/compliance/vendor-docs` is dispatched to `handlePendingAgencyRequest`
(`server/index.ts:1407`), so ADMIN inherits the AGENCY parser. Other query-string limit parsers in the repo
(`server/keyset.ts`, `server/attendanceCoverageApi.ts`, `server/schedulingApi.ts`, `server/waveQApi.ts`,
`server/productApi.ts`) are separate surfaces with their own ceilings and are deliberately untouched — this
change unified a divergence inside one API family, not every number named `limit`.

Pinned by:

- `server/v4PendingPaginationGuard.test.ts` (6 tests, static + a direct unit exercise):
  01 parser semantics — clamp, ceiling 100, default 25, digits-only, non-ASCII digit glyphs rejected,
     too-large-to-be-a-safe-integer fails closed with the truthful message;
  02 all three routers import **and call** the shared parser;
  03 no router retains a private policy (`INVALID_PAGINATION`, a local `Math.min(...MAX...)`, or a local
     digit regex on the `limit` param) — scanned after stripping comments, so the prose that explains the old
     divergence does not trip the guard that prevents it;
  04 each router still declares its own 25/100 constants and passes them explicitly, so unifying the policy
     cannot quietly move a ceiling;
  05 the e2e spec keeps one code, one status, an exact `data.limit === 100`, and a non-vacuity counter;
  06 what is deliberately **not** shared: per-surface cursor payloads, and the JSON-body validator
     (`validatePaginationParams`, which legitimately rejects above max and keeps `INVALID_PAGINATION`).
- `e2e/v4PendingAuthFailClosed.spec.ts` 3b narrowed from "either code, 200-or-400" to one contract:
  `0|-5|abc -> 400 INVALID_LIMIT`, `101|100000 -> 200` with `data.limit === 100`, plus
  `clampProofCount > 0` so a product change that stops echoing `limit` cannot turn the strongest assertion
  into a silent no-op.

Measured: `server/v4PendingWorkerApi.test.ts` 11/11, `v4PendingBuyer/Agency/Public/PaginationCursorCodec/
PerfBudget/Gm25ExpressMount` 55+ pass, `v4PendingAgencyApi.pg16` + `v4PendingBuyerWorker.pg16` 27/27 against
PostgreSQL 16, live API-only Playwright suite **49 passed / 0 failed / 0 skipped**, guard 6/6,
`npx tsc --noEmit` clean, 258 suites discovered by `discoverV4ContractTests` (the guard is auto-discovered, so
CI executes it rather than the reverse).

Mutation-proved, each failing exactly one guard and nothing else, then restored byte-identical
(`sha256sum -c`): WORKER regrows a private reject policy -> 03; AGENCY inlines `maxLimit: 100` -> 04; the
shared module grows cursor logic -> 06; the e2e two-code tolerance returns -> 05. At the behaviour level:
clamping switched to rejecting made 3b fail (`1 failed / 4 passed`); the WORKER ceiling raised to 500 made 3b
fail with `must echo the ceiling, got data.limit=101` and 3 worker unit tests fail; renaming the code caught
by the worker unit test.

---

## 8. Turn-4 merge onto `origin/audit/v4-isolated-slices` (`9635185`)

Merged upstream (which carries `6727a74` / CI #582 and `381965e`, the Step 12 browser-backed fixes) and
re-applied only the non-conflicting parts of my `94f178a`.

**What was taken from upstream, untouched:**

- All five browser-backed specs (`v4CoreRenderBudgets`, `v4ErrorHandlingAndOfflineState`,
  `v4MobileViewportTouchTargets`, `v4PanIndiaComplianceAndZeroFee`, `v4SessionAndCsrfFlow`) are **byte-identical
  to `9635185`** (`git diff 9635185 -- <file>` empty for each). Upstream had independently converged on the same
  fix I made in `94f178a` — `UI_BASE_URL = E2E_BASE_URL ?? :4173` plus `browser.newContext({ baseURL: UI_BASE_URL })`
  — and theirs is the version that passed CI #582, so theirs wins.
- The `live-api-e2e` browser-backed step's step-level `E2E_BASE_URL` / `E2E_API_BASE_URL` pins, and the whole
  GATE-A / GATE-B printer block (`grep -c GATE-A` = 6, `GATE-B` = 4, identical to upstream).
- `docs/V4_MODULE_WIRING_STATUS.md` from upstream, then regenerated: **145 = WIRED_CORE_ROUTER 49 + GUARD_CLI 14
  + STANDALONE_LIBRARY 82** ("unchanged" on regeneration, so the census and the classifier agree).

**What was re-applied from `94f178a`:** the `chromium` project, `--project=api` / `--project=chromium` step
flags, API-first origin resolution in the 10 API-only specs, the `v4PendingAuthFailClosed` resolver reorder, the
`:3000` fallback removal, and the two formerly-deferred specs now running in the `e2e` job.

**One deliberate change from my original `94f178a`:** the chromium project now sets **only** `baseURL`, no
`...devices['Desktop Chrome']`. Those five specs are green under Playwright's default Chromium options, and this
sandbox cannot download a browser to re-measure a viewport/touch change
(`npx playwright install chromium` → `Error: Download failure, code=1`; `cdn.playwright.dev` is outside the
allowed egress). Guard `[V4-LIVE-E2E-09]` now asserts the *absence* of a device preset, so the reason cannot be
forgotten or silently undone.

**Contradiction found in upstream while merging** (fixed here, not caused here): upstream's
`docs/E2E_CONTRACT_MATRIX.md:142` was headed "Two formerly deferred specs are now executed", while upstream's
`.github/workflows/ci.yml:1053-1054` still printed `echo "Pending internal dist-vs-dev test split:
v4-market-ready-19cat."` and `echo "Pending ta/kn main-shell i18n wire: v4FiveLocaleParity."` and invoked
neither file in any step. The docs described work that had not landed in CI. This merge supplies the step, so the
heading is now true.

**Second contradiction found while merging (fixed here):** the `e2e` job's honest-report step printed
`PG16 (*.pg16.spec.ts): run in postgres16 job (gm25, verify-core15, waveC, waveCE2e)`, which is not true.
`ci.yml:890` invokes `--config=playwright.gm25.config.ts` **with two explicit file args**, and explicit args
filter Playwright's collection — so `e2e/gm25.pg16.spec.ts`, although matched by that config's
`testMatch: /(?:gm25|waveC|waveCE2e)\.pg16\.spec\.ts/`, is never collected. `playwright.core15.config.ts`
(`testMatch: /verify-core15\.pg16\.spec\.ts/`) is referenced **nowhere** in the workflow. The real uncovered set
is those two pg16 browser specs. Wiring them needs a chromium + live-DB step whose outcome cannot be measured in
this sandbox (no browser binary is downloadable), so the step now names the gap in four lines instead of
claiming it away, and guard `[V4-LIVE-E2E-13]` computes the inventory from `ci.yml` itself: every v4 contract
spec plus `remaining038` must be invoked, the uncovered set must equal exactly those two, a blanket
"`*.pg16.spec.ts` runs" echo fails the test, and a **new spec file that nobody runs fails the run** (proved by
adding `e2e/zzDriftProbe.spec.ts`, restoring the false echo, and un-hooking `v4FiveLocaleParity` — each mutation
caught, ci.yml restored byte-identical). It also distinguishes config-`testMatch` coverage from filtered
invocations, which is the exact distinction the old echo got wrong.

**19/19 target inventory: 0 deferred**, plus 2 named pg16 browser specs that remain genuinely unexecuted.

**Counting method.** Verified mechanically, not by reading echoes: parsing every
`- name:`/`run:` block in `ci.yml` yields 25 `e2e/v4*.spec.ts` + `e2e/remaining038.spec.ts` paths, including all
17 config specs (12 browserless + 5 browser-backed) plus `v4FiveLocaleParity` and `v4-market-ready-19cat`; and
every spec in `playwright.live.config.ts`'s `LIVE_API_SPECS` appears in some step ("live-config specs not
executed in ci.yml: NONE").

Post-merge measurements: live API-only Playwright suite **49 passed / 0 failed / 0 skipped** against the merged
server code; `v4LiveApiE2eWiring` 12/12; `v4GateCiSplitGuard` + `v4CiWorkflowIntegrity` in the same run (24/24);
`v4BlueprintReuseMappingGuard` 5/5 with 0 skips; `check-ci-hardening` 1/1;
`check-ci-workflow-integrity.mjs` PASS; `npx tsc --noEmit` clean.

---

## 9. Turn 5: PG16 blueprint rename + the last two pg16 browser specs (32/32)

### 9.1 `reuseTables` rename (sanctioned by §7 of `docs/PG16_MISSING_TABLE_QUERY_AUDIT.md`)

`engineering/blueprints/pendingBlueprints.ts` no longer cites any table that the live PG16 catalog lacks, except
for the 6 destinations that genuinely have no right-scope table. The mechanism is deliberate:

- Template renames: `shift_closes` → `finance_shift_closes`, `worker_availability` → `worker_availability_events`,
  `atithi_v14.ledger_entries` → `atithi_v14.journal_entries` + `journal_lines`.
- `compliance_reviews` is **not** renamed wholesale. It sat on one shared template object (`COMPLIANCE_GOVERNANCE_LEGAL_SPEC`)
  that fans out to 29 destinations, so replacing it at the template would have bound the same table to 11
  destinations whose subject is unrelated. Instead `renameStaleComplianceReviews(slug, tables)` substitutes it only
  for the 12 slugs in `COMPLIANCE_REVIEW_SUBJECT_TABLES`, each with the per-subject table the audit verified live
  with FORCE RLS; `bp()` applies it to that one citation only, so no other table of a blueprint can be rewritten
  as a side effect.
- `engineering/blueprints/pg16-not-available-binding-evidence.json` was regenerated from the live catalog by
  `regen-pg16-evidence.ts`: `155 / 149 provenLive / 6 blocked` (was `155 / 77 / 78`).
- Gates: `check-pending-blueprints.mjs` **216/216**, `v4BlueprintReuseMappingGuard.test.ts` **5/5 live, 0 skips**
  (R1 forbids creating the canonical names in a migration, R5 asserts they stay absent — renaming, not migrating,
  is the only path that satisfies both), `v4ManifestPromotionDryRun.test.ts` **14/14**.

### 9.2 Whole-repo Playwright inventory: 32 of 32 specs executed

`e2e/gm25.pg16.spec.ts` and `e2e/verify-core15.pg16.spec.ts` now execute in the `postgres16` job, which closes the
gap that §8 recorded as "2 named pg16 specs unexecuted".

- The step is renamed `GM25 + Wave C + Core-15 PG16 browser acceptance` and invokes both configs **with no file
  args**: `npx playwright test --config=playwright.gm25.config.ts` then `--config=playwright.core15.config.ts`.
  The previous `… e2e/waveC.pg16.spec.ts e2e/waveCE2e.pg16.spec.ts` form is what made the gap invisible — Playwright
  treats explicit file args as a filter over `testMatch`, so `gm25.pg16.spec.ts` was silently collected out
  (`--list`: 54 tests in 2 files → **57 tests in 3 files**). `verify-core15.pg16.spec.ts` collects as
  **6 tests in 1 file**.
- No spec needed editing: both configs already cold-start their own API (`:4000`) and vite preview (`:4173`)
  `webServer`, and the job-level `DATABASE_URL` is the least-privilege `app_runtime` DSN that
  `e2e/fixtures/core15.pg16.ts` asserts (`current_user = app_runtime`, no skip fallback).
- `postgres16` keeps `timeout-minutes: 30` — `scripts/check-ci-hardening.test.mjs` `[CI-HARDEN-01]` requires every
  job to declare exactly 30, so the wiring fits the existing budget (9 extra tests, 54 → 63, sharing one
  `npm run build` and one chromium install) rather than the guard being relaxed to accommodate it.
- `[V4-LIVE-E2E-13]` no longer tolerates a named gap: it computes coverage from ci.yml (literal file arg, or a
  `--config=` invoked with no file args expanded through that config's `testMatch`), asserts `uncovered = []` over
  all 32 on-disk specs, rejects any file-arg invocation of the two pg16 configs, and fails if the stale
  `PG16 KNOWN GAP` text returns. Mutation-proved: re-adding file args → `not ok 13` naming `gm25.pg16.spec.ts`;
  deleting the core15 line → `not ok 13` naming `verify-core15.pg16.spec.ts`; restoring the gap echo → `not ok 13`.

**Honest limit.** Chromium cannot be downloaded in the authoring sandbox, so these two specs have never been
*executed* here — only their collection is proven (`--list`). Wiring makes the `postgres16` job their first real
executor; if they fail there, that failure stays red and §9 must be corrected, not the assertion relaxed.

---

## 10. Batch 1 shell mount: 32 promoted destinations verified (turn 6)

Batch 1 (`226b3e6`) promoted 32 destinations `planned → wired` (`WIRED 72 → 104/288`, `NOT_AVAILABLE 155 → 123`,
`VERIFIED=0`). A promotion is a three-way join — manifest row × `BATCH1_MOUNTS` entry × lazy component — and
counting WIRED rows proves none of it, so both halves are now pinned.

### 10.1 Static half — `server/v4Batch1MountContract.test.ts` (10 tests, 0 skips)

| Check | Result |
| --- | --- |
| `BATCH1_MOUNTS` entries | **32**, unique, and identical to the manifest rows where `legacyTabId === id` |
| Each row | `deliveryStatus=WIRED`, `capabilityStatus=API_READY`, `verificationStatus=UNVERIFIED` |
| Role distribution | **ADMIN 7 / BUYER 12 / AGENCY 10 / WORKER 3**; mount role === manifest surface for all 32 |
| Wrong role | all **128** role × destination combinations evaluated through the real `getVisibleRailModules()`: exactly **32** render, `PUBLIC` renders **0** |
| Mount target | **10** distinct `lazy(() => import('../components/V4*Panel'))` components, all files exist; props carry `activeDestinationId="<id>"` (exact) or a destination-specific `initialTab`; **zero** `Fallback/Pending/Unified/Placeholder/Generic/Stub` |
| `dark:*` | 0 occurrences in the 10 panels and in the mount block |
| Touch targets | every panel declares ≥44px (`h-11` / `min-h-[44px]` / `min-w-[44px]`), 0 sub-44 (`h-6..h-10`) |
| Rail plumbing | `batch1RailItems` gated on `standalone && user`; `railItems = [...legacy, ...batch1]`; mount re-gated on `batch1RailItems.some(id === effectiveNavId)`; mobile dock filtered through `railItemById` |
| Label uniqueness | all 32 rail labels pairwise distinct (the browser scoping assertions match buttons by accessible name) |
| Census | `288 = WIRED 104 + NOT_AVAILABLE 123 + INTEGRATION_PENDING 35 + STATIC_LOCAL 26` |

Executed with **no** `DATABASE_URL`/`MIGRATION_DATABASE_URL` (53 tests across the six static V4 files, 0 skips) and
again under the owner DSN — it is environment-free, and `scripts/run-all-v4-contract-tests.mjs` discovers every
`server/v4*.test.ts` by directory listing, so GATE-A (app_runtime) and GATE-B (owner) both execute it with the
undocumented-skip rule attached. It did **not** need to be added to `ci.yml` by name.

### 10.2 Browser half — `e2e/v4Batch1WiredMount.spec.ts` (18 tests in 1 file = 9 × {desktop, mobile})

Wired as a new step in the `e2e` job, **against the built `dist/` preview** (`npx playwright test
e2e/v4Batch1WiredMount.spec.ts`, no `PW_SERVER_MODE=dev`): the claim is that each destination's lazy **chunk**
resolves, and the dev workbench never code-splits, so `/dev` could not falsify a mount failure.

Per role it asserts, in Chromium: exactly its promoted tabs visible by manifest label; every foreign-role
promoted label absent (`32 − n` per role); then click-through of each tab requiring
`[data-testid="batch1-live-destination"][data-destination-id="<id>"]` to appear, no *other* batch1 region
mounted, no `Back to overview` / `Failed to load view.` (the `LazyDestinationErrorBoundary` never fired), a
visible heading plus destination UI (`[role=tablist]` / `section[aria-label]` / `[data-testid^="v4-"]`), no
rendered `dark:` class, rail button ≥44px **measured by bounding box**, and `documentElement.scrollWidth`
≤ viewport at 1280 and at 375 (including a 1280 → 375 reflow of the mounted panel). Zero `pageerror`, zero
console `error`. `serviceWorkers: 'block'` keeps the SW from intercepting fixtures.

**Session model, stated plainly:** `vite.config.ts` defines no preview proxy and the client fetches `/api/...`
relatively, so this spec installs the session with `page.route('**/api/**')` — `GET /api/v1/auth/session`
answers the real `authenticatedSessionProbeSchema` shape for the role under test, everything else returns an
empty schema-shaped body. That proves **shell** behaviour (role scoping, exact legacyTabId resolution, lazy
mount, layout, console cleanliness) and makes **no** claim about panel data endpoints; those stay with the
`playwright.live.config.ts` live-API specs. Intercepting all `/api` traffic also means no request 404s, so the
zero-console-error assertions filter nothing.

### 10.3 Inventory and two CI bugs fixed on the way

* `e2e/*.spec.ts` on disk is now **33**, and `[V4-LIVE-E2E-13]` pins that count with `uncovered = []`.
* **Coverage was derivable from prose.** Both `[V4-LIVE-E2E-13]` and my own `[V4-B1M-09]` matched spec paths
  anywhere in `ci.yml` — including `echo` text and YAML comments. Deleting the Batch 1 `run:` step while leaving
  the honest-report echo kept the old guard satisfied. `ci.yml` is now filtered through `CI_EXECUTABLE` (comment
  and `echo` lines removed) before any coverage arithmetic, and `[V4-B1M-09]` requires the literal invocation
  line. Mutation-proved: deleting the step now fails **both** guards naming the spec; moving it into a
  `PW_SERVER_MODE: dev` step fails the built-dist assertion.
* **The merge left 7 type errors** in `server/v4ManifestPromotionDryRun.test.ts`: upstream narrowed
  `buildSyntheticCohort`'s default to the literal cohort (`123`) while tests 2/3/5/6/9b still pass 155/140
  deliberately to exercise deviation. Fixed by typing both parameters `number` (behaviour unchanged);
  `npx tsc --noEmit` is clean again.

### 10.4 Not claimed

Chromium still cannot be installed in this sandbox, so `e2e/v4Batch1WiredMount.spec.ts` has **never executed**
here — its structure is proven (`--list`: 18 tests in 1 file, both projects) and its fixtures follow the
documented schemas, but the rail/mount/layout verdicts are the `e2e` job's to deliver. A failure there stays
red; §10 gets corrected, the assertions do not get relaxed. `v4Batch1WiredProof.pg16.test.ts` (Arena #4) also
passes **41/41, 0 skips** here — after correcting my own exported `DATABASE_URL`, which named a role
(`atithi_app`) that exists in neither local cluster; the local least-privilege role is `app_runtime`.

---

## 11. Batch 2 merge (`4cdb409`) and mount coverage for all 46 promoted destinations

`arena/a038cbc4-hotel-app-new-planned` was merged onto `origin/audit/v4-isolated-slices@4cdb409`. One conflict
was produced by the merge — `server/v4ManifestPromotionDryRun.test.ts`, where HEAD's explanatory comment for the
`buildSyntheticCohort(notAvailableCount: number, wiredCount: number)` widening collided with `a185527`, which had
independently reached the same signature. The signatures are identical, so only the comment was merged; nothing
behavioural was dropped. `.github/workflows/ci.yml` auto-merged, and upstream's `?wave-c=` deep-link fix
(`4cdb409`, CI #590 `waveCE2e 10/57`) survives intact in `src/views/ProductShellView.tsx:1482` — the dynamic
`getWaveCContract` fallback is untouched.

### 11.1 Census, measured from the merged manifest (not copied from the commit message)

| Population | Value |
| --- | --- |
| Manifest destinations | **288** |
| `WIRED` | **118** (was 104; Batch 1 32 + Batch 2 14 = 46 promoted) |
| `INTEGRATION_PENDING` | **32** (was 35) |
| `NOT_AVAILABLE` | **112** (was 123) |
| `STATIC_LOCAL` | 26 |
| `VERIFIED` | **0** — no destination claims a data proof it does not hold |
| Rows with `legacyTabId === dest.id` (the promotion signature) | **46** |
| …all of them `WIRED` + `API_READY` + `UNVERIFIED` | **46 / 46 / 46** |
| Rail-visible promoted tabs per role | ADMIN **11**, BUYER **18**, AGENCY **14**, WORKER **3**, PUBLIC **0** |
| Unique rail labels across the 46 | **46** (no duplicates) |
| Frozen blob inventory | 914 (`49b777b`) |

### 11.2 The two mount maps are a partition, and that is now enforced

`BATCH1_MOUNTS` (32, ADMIN 7 / BUYER 12 / AGENCY 10 / WORKER 3) and `BATCH2_MOUNTS` (14, ADMIN 4 / BUYER 6 /
AGENCY 4 / WORKER 0) are disjoint, and their union is exactly the 46 promoted rows — asserted in both directions
in `[V4-B1M-01]`/`[V4-B2M-02]`, because the rail is `[...legacyRailItems, ...batch1RailItems, ...batch2RailItems]`
and a shared id would render one tab whose mounted panel is chosen by lookup order. Batch 2 resolves to **4**
distinct lazy panels (`V4AdminCommandPanel`, `V4AgencyHomeOpsPanel`, `V4ExtBuyerApprovalsPanel`,
`V4BuyerHomeOpsPanel` — all in `src/components/`), each with **0** `dark:*` lines, `h-11` counts 5/7/16/4 and no
sub-44px `h-6..h-10` control heights. The two `allowedTabs` constants (`BATCH2_BUYER_HOME_TABS` 4,
`BATCH2_BUYER_APPROVAL_TABS` 2) are parsed and must list only promoted Batch 2 destinations, so a panel cannot
expose a tab that was never proven. Batch 2's wrapper publishes `data-testid="batch2-live-destination"` +
`data-destination-id`, and it is a sibling branch to Batch 1's, so at most one region can exist per render.

### 11.3 New tests, and what each one actually proves

* `server/v4Batch2MountContract.test.ts` — `[V4-B2M-01..10]`: the 14-map shape, the 32/14/46 partition, the
  WIRED+API_READY+UNVERIFIED status of every Batch 2 row, role scoping executed through the real
  `getVisibleRailModules()` (a wrong role yields zero tabs; PUBLIC yields zero), lazy-panel resolution with
  `activeDestinationId`/`initialTab` destination-specificity and `allowedTabs` closure, panel dark-mode/44px
  hygiene, the Batch 2 wrapper contract, 46-wide label uniqueness, and that
  `e2e/v4Batch2WiredMount.spec.ts` enumerates all 14 ids **and** is invoked by an executable ci.yml `run:` step.
* `e2e/v4Batch2WiredMount.spec.ts` — 15 tests × 2 projects = **30 collected**: role scoping per surface, every
  Batch 2 destination mounting its exact panel (`data-destination-id` equality plus a per-destination marker),
  WORKER seeing none of the 14, no blueprint fallback, zero horizontal overflow at 1280 **and** 375 measured from
  `scrollWidth`, `>=44px` measured from `boundingBox()`, zero `pageerror`/console-error during a full walk, proof
  that the intercepted API was really called (so an "empty state" read is not stub-silent), and unknown ids
  producing no region.
* `server/v4Batch1MountContract.test.ts` was **not** relaxed: it now asserts Batch 1's 32 as a strict subset of a
  46-row population, cross-checks Batch 2's ids out of its own rail predicate, and re-pins the census to
  WIRED 118 / NOT_AVAILABLE 112 / INTEGRATION_PENDING 32.
* `server/v4LiveApiE2eWiring.test.ts` `[V4-LIVE-E2E-13]` re-pinned to **34/34 with `uncovered = []`**. Two real
  gaps were closed while doing it: dev-mode detection used a single-line regex, which silently misses specs listed
  inside a folded `run: >-` scalar (exactly the form upstream now uses for the `/dev` 5-locale + 19-cat step), so
  steps are parsed as blocks; and `devModeSteps` is pinned to the three known `/dev` steps with a per-step ban on
  both mount specs.

### 11.4 Verification actually run in this sandbox

| Gate | Result |
| --- | --- |
| `tsc --noEmit` (whole repo, post-merge) | rc **0** |
| 9-file V4 cluster, `--test-concurrency=1`, with DB env | **68 tests / 68 pass / 0 fail / 0 skipped** |
| Same cluster with no DB env | 68 / 67 pass / 0 fail / **1 skipped** (`[V4-BPM-T10-R5]`, needs live PG16) |
| `check-pending-blueprints.mjs` | **170/170** pending parity, 118 wired excluded, VERIFIED=0 |
| `check-ci-hardening.test.mjs` | 1 test / 1 pass / 0 fail |
| `check-ci-workflow-integrity.mjs` | `Status: PASS` |
| `v4Batch2WiredProof.pg16.test.ts` (upstream's, real PG16) | **23/23, 0 skips** |
| `v4Batch1WiredProof.pg16.test.ts` (real PG16) | **41/41, 0 skips** |
| `playwright --list e2e/v4Batch1WiredMount.spec.ts` | **18 tests** |
| `playwright --list e2e/v4Batch2WiredMount.spec.ts` | **30 tests** |
| `run-e2e-contract-suite.mjs --dry-run` | lists both batch mount specs (auto-globbed) |

### 11.5 Guards proven by mutation, then reverted (checksum-verified)

| Mutation | Verdict |
| --- | --- |
| Delete the Batch 2 `run:` step | `[V4-B2M-10]` **and** `[V4-LIVE-E2E-13]` fail |
| Move Batch 2 into the folded `/dev` step | both fail: "must be invoked against built dist/, not merely mentioned" |
| `/dev` step with a single-line Batch 2 invocation | both fail via the step-block dev check |
| Drop one id from the spec's 14 | `[V4-B2M-10]` fails ("found 13") |
| Double-mount a Batch 1 id inside `BATCH2_MOUNTS` | `[V4-B1M-01]`, `[V4-B2M-01]`, `[V4-B2M-02]`, `[V4-B2M-03]` all fail |

`ci.yml` and `ProductShellView.tsx` were restored from post-patch backups and verified with `sha256sum -c`, and
`engineering/blueprints/` was reset to the merged state after the PG16 proofs rewrote their run-id markers.

### 11.6 What is still not proven, stated plainly

Chromium still cannot be installed in this sandbox (`Download failure, code=1`), so **neither** mount spec has
**ever executed** here; both are collection-verified only, and the rendered verdicts belong to the `e2e` job. A
failure there stays red and this section gets corrected rather than the assertions relaxed. Both specs also prove
the **shell** only: `vite.config.ts` declares no preview proxy for `/api`, so the session and every panel fetch are
installed with `page.route()` — role scoping, code-split mounting, layout and crash-freedom are browser-proven by
CI, endpoint correctness is not. The Batch 2 data claims come from `server/v4Batch2WiredProof.pg16.test.ts`, which
runs in the `postgres16` job's GATE-A `app_runtime` pass (`ci.yml:748`) and is excluded from the GATE-B owner pass
at `ci.yml:779` to avoid double-execution. Batch 3 stays outside this coverage: `engineering/blueprints/batch3-candidates.json` lists **35**
candidates and `ProductShellView.tsx` declares **no** `BATCH3_MOUNTS` map at all, so no Batch 3 destination is
claimed as wired-in-shell anywhere in this workstream — `server/v4Batch3WiredProof.pg16.test.ts` proves data,
not mounting, and nothing here pretends otherwise.

---

## 12. Batch 3 merge (`492b4af`) and mount coverage for all 81 promoted destinations

`arena/a038cbc4-hotel-app-new-planned@742873` was merged onto `origin/audit/v4-isolated-slices@492b4af` as
merge commit `8b0efc1` (parents `a742873` + `492b4af`, **zero conflicts** — both sides edited
`.github/workflows/ci.yml` and `server/v4ManifestPromotionDryRun.test.ts`, in disjoint regions). Turn 7's
coverage survived the merge intact: both Batch 1/Batch 2 contract tests and browser specs, both `built dist/`
RUN steps, the block-parsed `/dev` attribution (`stepBlocks`), and upstream's requirements are all present —
`?wave-c=` deep-link routing plus `f7f1f42`'s non-silent catch in `src/views/ProductShellView.tsx` (`:1538`),
`server/v4Batch4FinanceGovProof.pg16.test.ts` in the GATE-B exclude list (`ci.yml:781`), and `f3892c2`'s
`verify-core15.pg16.spec.ts` `fill()` fix.

### 12.1 Census, measured from the merged manifest

| Population | Value |
| --- | --- |
| Manifest destinations | **288** |
| `WIRED` | **153** = 53.13% (Batch 1 32 + Batch 2 14 + Batch 3 35) |
| `INTEGRATION_PENDING` | **27** |
| `NOT_AVAILABLE` | **82** |
| `STATIC_LOCAL` | 26 (untouched) |
| `VERIFIED` | **0** |
| Rows with `legacyTabId === dest.id` | **81**, all `WIRED` + `API_READY` + `UNVERIFIED` |
| Promoted tabs per role on the rail | ADMIN **17**, BUYER **30**, AGENCY **31**, WORKER **3**, PUBLIC **0** |
| Total visible rail per role | ADMIN **40**, BUYER **47**, AGENCY **54**, WORKER 12, PUBLIC 0 |
| Unique rail labels across the 81 | **81** (no duplicates) |
| Frozen blob inventory | **916** (`scripts/audit-inherited-exact-blobs.json`, upstream `492b4af`; untouched here) |

### 12.2 What Batch 3 changed structurally, and why new guards were needed

`BATCH3_MOUNTS` declares **35** single-line mounts (ADMIN 6, BUYER 12, AGENCY 17, WORKER 0) resolving to **15**
distinct lazy panels — and **6 of them are components Batch 1 or Batch 2 already mounts**
(`LazyV4ExtAdminWorkforcePanel`, `LazyV4AgencyOnboardingOpsPanel`, `LazyV4AgencySettingsOpsPanel`,
`LazyV4ExtBuyerRelationsPanel`, `LazyV4ExtBuyerApprovalsPanel`, `LazyV4BuyerHomeOpsPanel`). Two consequences
that earlier batches never had to face:

1. **Cross-batch `allowedTabs` widening is legitimate, blanket batch-scoped closure is not.** Upstream extended
   `BATCH2_BUYER_APPROVAL_TABS` with Batch 3's `break-rules` / `early-release` / `headcount-edits` (and
   `BATCH3_BUYER_HOME_TABS` with `buyer.home.quick-rebook`) because one panel now serves tabs promoted by two
   batches. `[V4-B2M-06]` therefore no longer demands "tabs belong to Batch 2"; it demands the stronger, correct
   invariant — **every allowed tab is a promoted, mounted destination somewhere**, so no panel can expose an
   unproven tab. `[V4-B3M-06]` enforces it in both directions for Batch 3's 13 allowlisted mounts.
2. **Three allowlists keyed identically.** The rail is
   `[...legacyRailItems, ...batch1RailItems, ...batch2RailItems, ...batch3RailItems]`, so `[V4-B1M-01]`,
   `[V4-B2M-01/02]` and `[V4-B3M-01/02]` all pin that 32 + 14 + 35 = 81 is a *disjoint union* equal to the
   promoted population. A duplicated id is caught by 8 tests at once (proved by mutation below).

Batch 3's own wrapper publishes `data-testid="batch3-live-destination"` + `data-destination-id`, sits in a
sibling branch beside Batch 1/2's, and repeats the overflow/44px class contract (`[V4-B3M-08]`); `[V4-B3M-07]`
and the spec's `expectRegion` both refuse any sibling region coexisting with a Batch 3 mount.

### 12.3 New tests

* `server/v4Batch3MountContract.test.ts` — `[V4-B3M-01..10]`: the 35-map shape and 81-partition, per-row
  WIRED/API_READY/UNVERIFIED and the 153/27/82/26/0 census, role split 6/12/17/0 with `mount.role === row.surface`,
  role scoping executed through the real `getVisibleRailModules()` (each id visible to exactly one role, PUBLIC 0,
  combined 17/30/31/3 = 81), lazy-panel resolution with the two legal session styles (`token` +
  `onCurrentSessionRevoked`, or `user` + `onSessionExpired`) and destination-specific `activeDestinationId` /
  `initialTab`, allowlist closure, 15-panel count with 6 cross-batch shares, zero `dark:*` + `h-11` per panel,
  the wrapper contract, 81-wide label uniqueness, and the executable ci.yml requirement.
* `e2e/v4Batch3WiredMount.spec.ts` — 15 tests × 2 projects = **30 collected**: exact `data-destination-id`
  mounts for all 35, per-role scoping with real manifest labels, WORKER seeing none of the 35, zero sibling or
  blueprint fallbacks, zero horizontal overflow at **1280 and 375** (`scrollWidth`), `>=44px` via
  `boundingBox()`, zero `pageerror`/console error across the full walk, an intercepted-call check so empty
  states cannot be stub-silent, and unknown ids producing no region.
* `ci.yml`: `Run Batch 3 shell mount click-through (built dist/)` as an executable RUN step, and the deferred-spec
  echo corrected to the 81-destination reality.
* `[V4-LIVE-E2E-13]`: re-pinned **35/35 with `uncovered = []`**, the three `/dev` steps still pinned per block,
  all three mount specs banned from them, and the mount-step count pinned to 3 with each step required to invoke
  its own spec.
* Batch 1 and Batch 2 tests were **not** relaxed; they were re-derived for the 81-row world (32-subset, 14-subset,
  census 153/82/27, rail concat with the fourth list, `BATCH3_MOUNTS` parsed in both files).

### 12.4 Verification actually run in this sandbox

| Gate | Result |
| --- | --- |
| `tsc --noEmit` (whole repo, post-merge) | **0 errors** |
| 12-file V4 cluster, `--test-concurrency=1`, with DB env | **86 tests / 86 pass / 0 fail / 0 skipped** |
| `v4Batch3WiredProof` + `v4Batch4FinanceGovProof` (real PG16) | **62/62, 0 skips** |
| `check-pending-blueprints.mjs` | **135/135** pending parity, 153 wired excluded, VERIFIED=0 |
| `check-ci-hardening.test.mjs` | 1 / 1 pass / 0 fail |
| `check-ci-workflow-integrity.mjs` | `Status: PASS` |
| `check-all-slices-reconciliation`, `check-not-available-promotion-ready`, `check-wave-c-contracts` | rc **0 / 0**, Wave C `PASS` |
| `playwright --list` | Batch 1 **18**, Batch 2 **30**, Batch 3 **30** tests |
| `run-e2e-contract-suite.mjs --dry-run` | lists the Batch 3 spec (auto-globbed) |

### 12.5 Guards proven by mutation, then reverted (sha256-verified)

| Mutation | Verdict |
| --- | --- |
| Delete the Batch 3 `run:` step | `[V4-B3M-10]` **and** `[V4-LIVE-E2E-13]` fail |
| Fold Batch 3 into the `/dev` 5-locale + 19-cat step | both fail (block parsing sees the folded line) |
| Drop one id from the spec's 35 | `[V4-B3M-10]` fails ("found 34") |
| Mount `agency.crew.directory` in `BATCH2_MOUNTS` as well | **8 tests** fail across `[V4-B1M-01]`, `[V4-B2M-01/02/04/05]`, `[V4-B3M-01/02/05]` |

`ci.yml`, `ProductShellView.tsx` and the spec were restored from post-patch backups and verified with
`sha256sum -c`; `engineering/blueprints/batch{3,4}-*-proof-results.json` run-id churn from running the PG16
proofs was reverted, so no forbidden path is in this commit.

### 12.6 What is still not proven

Chromium cannot be installed here (`Download failure, code=1`), so **no** mount spec has ever executed — all
three are collection-verified only and the `e2e` job holds their first real verdict. All three prove the
**shell** only, because `vite.config.ts` declares no `/api` preview proxy: the session and every panel fetch come
from `page.route()`. Data correctness for the 81 stays with `server/v4Batch{1,2,3}WiredProof.pg16.test.ts`, which
run in the `postgres16` job's GATE-A `app_runtime` pass (`ci.yml:748`) and are excluded from the GATE-B owner
pass (`ci.yml:778-781`, including `v4Batch4FinanceGovProof`). Batch 4's 6 finance/governance destinations are
proven at the data layer by `95fc8f1`/`b4b488b` but declare **no** `BATCH4_MOUNTS` map in
`src/views/ProductShellView.tsx`, so they are deliberately absent from this shell coverage — claiming them would
be exactly the kind of unearned green this matrix exists to prevent.

---

## 13. CI #596 root cause: the rail badge leaked into the accessible name

### 13.1 What failed and what was ruled out first

`postgres16` Step 17: `e2e/verify-core15.pg16.spec.ts:204` timed out after 60s waiting for

```
aside[aria-label="Live workspace navigation"] >> role=button[name="Bookings"] [exact]
```

immediately after `signInViaUi(page, '/agency', …)`. `waveCE2e.pg16.spec.ts` was already 57/57 green, so this was
the last failure in the job. Measured before touching anything, from the real `getVisibleRailModules('AGENCY')`:
54 visible AGENCY destinations, of which exactly **one** has `legacyTabId === 'bookings'`
(`agency.jobs.list`, label `Bookings`, group `Dispatch`) — so the item was **not** missing, **not** renamed, **not**
duplicated (a duplicate would have been a strict-mode violation, not a wait), and **not** hidden: `collapsedGroups`
initialises to `{}` and the group toggle only collapses on click. The aside/nav selector was fine —
`src/ui/AppShellRail.tsx:122` renders `<aside aria-label={ariaLabel}>` and `:160` a nested `<nav>` with the same
label, which is why `expect(rail).toBeVisible()` passed and the `click()` is what hung.

### 13.2 The actual defect

`renderItem()` put the count badge **inside the button as a plain descendant**:

```tsx
{!railCollapsed && showBadge && (<span className="…">{badgeText}</span>)}
```

A button's accessible name comes from its contents, so once `badgeCount > 0` the name became **"Bookings 5"** and
`exact: true` matched nothing. `ProductShellView.tsx` passes `badgeCount: bookingsTotal` at four sites
(`:2312` ADMIN rail, `:2364` AGENCY rail, `:2414` BUYER rail, `:2446` dock). The frontend-only `e2e` job has no
`/api`, so `bookingsTotal` stays 0, no badge renders, and the bug is invisible there — only the pg16 job, which
seeds bookings and creates one before this step, could ever catch it. `src/ui/MobileBottomDock.tsx` already got
this right (its badge sits under an `aria-hidden` icon wrapper), which is why the mobile path never failed.

### 13.3 Fix — no assertion weakened anywhere

`src/ui/AppShellRail.tsx` (only file changed):

- `aria-label={item.label}` is now **always** set, not only when the rail is collapsed, so the name is
  author-supplied and data-independent.
- the badge `<span>` is `aria-hidden="true"`, so the digits never reach the name.
- the count is still announced: `aria-describedby` points at an `sr-only` **sibling after the button** (a
  descendant would be folded back into the name), rendered only when a badge exists, so no item dangles a
  reference.
- each item is wrapped in a `React.Fragment` for that sibling; `key` moved onto the fragment, and
  `min-h-11` / one-button-per-item are asserted so the wrapper cannot duplicate or shrink anything.

`e2e/verify-core15.pg16.spec.ts` was **not** modified: `exact: true` stays, because a name that changes with the
data is the product bug. Verified: `npx tsc --noEmit` 0 errors; `npm run build` emits the fix into
`dist/assets/gm25Catalog-*.js` (`aria-describedby` and `Badge: ` both present, 1 occurrence each) and `sr-only` is
in the built CSS (`dist/assets/index-7jUy_bOh.css`) so nothing becomes visible; `check-ui-rollout-gates.mjs`
reports `touchTargetViolations = 0` and `RATCHET GATE: PASS`; `server/masterP0Closure.test.ts` 5/5.

### 13.4 New permanent guard: `server/v4RailAccessibleNameGuard.test.ts` `[V4-RAN-01..08]`

These render the **real components** with `react-dom/server` and compute the accessible name the way accname and
Playwright do (`aria-label` wins; otherwise contents minus `aria-hidden` subtrees; HTML entities unescaped, since
`renderToStaticMarkup` escapes `&`). They cover: badged name is exactly `Bookings`; name identical with and without
data; count announced via a sibling `sr-only` description and no dangling reference for unbadged items; collapsed
64px rail keeps names with a decorative dot instead of digits; `badgeLabel` variants; rail/dock structure and
`min-h-11` intact; the mobile dock regression lock; and `[V4-RAN-08]` pins the four `badgeCount: bookingsTotal`
call sites so nobody "fixes" the a11y test by deleting the feature.

| Gate (measured) | Value |
| --- | --- |
| 13-file V4 + P0 cluster, `--test-concurrency=1` | **96 tests / 96 pass / 0 fail / 0 skipped** |
| `[V4-RAN-*]` alone | 8 / 8 pass |
| Mutation: restore the old `aria-label`/badge markup | **5 tests fail** (`RAN-01/02/03/05/06`), file then restored and `sha256sum -c` verified |
| `tsc --noEmit` / `check-ci-hardening` / `check-ci-workflow-integrity` | 0 errors · 1/1 · `Status: PASS` |
| `check-pending-blueprints` / `check-ui-rollout-gates` | 135/135 · RATCHET PASS (all metrics non-increasing) |
| Aggregate runner discovery | `run-all-v4-contract-tests.mjs --list` includes the new file, so no ci.yml entry is needed |

### 13.5 Batch 6 pre-flight (§ new document) and honest leftovers

`docs/BATCH6_INTEGRATION_PENDING_MOUNT_SPEC.md` records the measured audit of the 10 candidates: all four panels
exist with the tab/section vocabularies the destinations need, all 10 labels are globally unique, and all four
panels are `dark:*`-free with 44px targets — but **none of the 10 can be promoted today**: all still lack
`legacyTabId`, all are `PLANNED_BACKEND` (the selector is fail-closed), `V4WorkerScanOpsPanel` takes
`initialSection` and has **no** `onCurrentSessionRevoked` prop, and upstream's own regenerated candidate audit
rejects all 10 (`NOT_LIVE_FORCE_RLS:atithi_product_v1.compliance_reviews` × 6,
`NO_DECLARED_ENDPOINT` + `NO_REAL_SEED_WRITE_ROUTE` × 4) — `compliance_reviews` exists in neither local PG16
cluster and in no migration, by design per `[V4-BPM-T10]`. Batch 4 (+6) and Batch 5 (+11) are likewise
data-proven but **not shell-mounted** (`BATCH4_MOUNTS` / `BATCH5_MOUNTS` appear 0 times), so the 180/288 = 62.50%
figure needs mount maps for those batches too, not only promotions.

Unrelated pre-existing local observation, deliberately left alone: `scripts/check-remaining038.mjs` fails
`EXT038-01: Expected 38 binding IDs, got 37` **with my changes stashed** (identical at clean HEAD), and that
script is not referenced anywhere in `ci.yml`. Fixing it would mean editing `src/navigation/manifest.ts` or
`engineering/blueprints/`, both read-only for this workstream.

Still unrunnable here, stated plainly: Chromium cannot be installed in this sandbox, so
`verify-core15.pg16.spec.ts` has **never been executed** in this session. The root cause is proven by rendered
markup rather than by a passing browser run, and CI's `postgres16` job holds the actual verdict for Step 17.

## 14. Batch 4 merge (`b3812a1`), and why the `[mobile]` project can no longer assert the sidebar

CI #597 was the first run where the mount-contract approach met a real browser. `[desktop]` passed Batch 1 at
100%; all 8 `[mobile]` failures had one cause, and it was not a product bug. The desktop sidebar is wrapped in
`hidden lg:flex` (`src/views/ProductShellView.tsx:3229-3230`), so below the Tailwind `lg` breakpoint (1024px) the
`nav[aria-label="Live workspace navigation"]` element exists but is never visible, and `toBeVisible()` can only
fail. Below 1024px the product ships a different affordance: `nav[aria-label="Mobile live workspace navigation"]`
(`MobileBottomDock`, `:4976`) holding four primaries plus a `More` button that opens
`div[role="dialog"][aria-label="More workspace sections"]` (`:4904-4970`).

`e2e/fixtures/v4ShellNav.ts` now encodes that contract once, and all four mount specs use it. It resolves the dock
through the real selector — `await import('../../src/navigation/selectors.ts')` → `getMobileDockItems(role)` —
rather than restating dock vocabulary, because the dock labels are *not* the manifest labels (ADMIN renders
`Command / Bookings / QR Gate / Finance`, AGENCY renders `Home / Jobs / Leads / QR Gate` for the same destinations).
The fixture asserts, rather than assumes: the sidebar must be present-and-hidden on mobile, the drawer must render
the `shell.more.title` caption (`More Sections`, a span at `:4911`, so it cannot be asserted by role), the close
control `Close more menu` must itself measure ≥43.5px, and the drawer must actually collapse after a tap.

Two deliberate limits, stated instead of papered over:

* `getMobileDockItems('WORKER')` returns four primaries and **no** `isMore` entry, so `hasOverflowDockItems` is
  false and no drawer renders. Asserting a drawer for WORKER would assert a feature the product removes, so
  `hasMoreDrawer(role)` gates the walk and the specs assert absence (`toHaveCount(0)`) instead.
* `clickTabAndMount` measures the tab **before** the click and hands the box back. On mobile the drawer unmounts on
  tap, so measuring afterwards either throws on a detached node or silently skips the 44px rule; and the helper
  returns `{ tab, tabBox, region }` rather than just the region, because a region-sized box passes regardless of
  how small the control is. That was a real weakening in the first draft of this change and is pinned against
  regression by `[V4-B4M-10]`.

Batch 4 (`669b677`) adds the finance/governance cohort: 6 destinations (4 ADMIN, 2 AGENCY), `WIRED` 153 → **159 of
288 = 55.21%**, promoted `87 = 32 + 14 + 35 + 6`. It differs structurally from Batches 1-3: `admin.governance.change-log`
mounts `LazyGovernanceEvidencePanel` with `initialTab="audit"` and `admin.governance.board-evidence` with
`initialTab="evidence"` (`ProductShellView.tsx:360-366`), so the tab strings are panel state, not the last id
segment. Destination-specificity is therefore enforced as *tab ∈ the panel's declared union* plus a unique
`(panel, tab)` pair, and `B4-06` asserts the two destinations render different text — the only way to notice a
mis-set `initialTab` without reading panel source. Batch 4's lazies are also the named-export form
(`import('..').then((m) => ({ default: m.X }))`), which `[V4-B4M-06]` resolves statically to catch an export rename
that would only throw when the chunk loads.

Gates after this change, all measured locally (Chromium still cannot be installed in this sandbox, so the browser
specs are collection-verified here and executed in CI):

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| mount contracts `[V4-B1M/B2M/B3M/B4M]` + wiring + CI integrity + security cluster, `--test-concurrency=1` | **106 pass, 0 fail, 1 skipped** (`[V4-BPM-T10-R5]`, needs a live PG16; runs in CI's `postgres16` job) |
| `playwright --list` on the 4 mount specs | **108 tests** (20 + 32 + 32 + 24) across `[desktop]` + `[mobile]` |
| `scripts/check-pending-blueprints.mjs` | **129/129** pending parity, 159 wired excluded, VERIFIED=0 |
| `scripts/check-ui-rollout-gates.mjs` | PASS, `touchTargetViolations = 0` |
| `scripts/check-ci-workflow-integrity.mjs` / `check-ci-hardening.test.mjs` | PASS / 1/1 |
| `[V4-LIVE-E2E-13]` | **36/36, `uncovered = []`**, 4 Batch mount steps, each actually invoking its spec |

One pre-existing red found and fixed on the way: `server/v4E2eSuiteManifest.test.ts` pinned `suiteCount` to 24
while `discoverV4Specs()` matches every `e2e/v4*.spec.ts` and had been returning 27 since the Batch 1-3 mount specs
landed (28 with Batch 4). GATE-A auto-discovers `server/v4*.test.ts`, so that list is now derived from the sorted
directory listing instead of a stale hand-count.

## 15. Batch 5 (`5c88af4`), and the false deep link that made Batches 2-4 unverified

`42a77c1` is the first run whose Playwright job reported a *complete* picture for the mount steps, and the picture
was worse than it looked:

| Step | Conclusion |
| --- | --- |
| Run Batch 1 shell mount click-through (built dist/) | **failure** |
| Run Batch 2 / Batch 3 / Batch 4 shell mount click-through | **skipped** |

GitHub stops a job at the first failing step, so the three "skipped" verdicts were not passes — they were never
attempted. Two independent defects were hiding there.

**1. `?destination=<id>` mounts nothing.** Batches 2-4 reached destinations with
`page.goto('/admin?destination=<id>')` and then asserted `[data-testid="batchN-live-destination"]` mounted. But
`src/views/ProductShellView.tsx` reads exactly one query parameter — `?wave-c=` (`:681-705`, `:1570`) — and that
path sets `selectedPendingDest`, i.e. the *pending blueprint* view, not a batch panel. `activeNavId` changes only
through `handleShellNavSelect`, so a panel can only be mounted by clicking a control. Every deep-link assertion in
those specs was therefore asserting a feature that does not exist.

**2. WORKER below 1024px genuinely cannot reach its promoted destinations.**
`getMobileDockItems('WORKER')` returns four primaries (`my-shift|scan-qr|earnings|trust-kyc`) and **no** `isMore`
entry, so `hasOverflowDockItems` (`:2590-2593`) is false and the drawer never renders. Three promoted Batch 1
WORKER destinations are neither dock primary nor drawer item — they are unreachable by tap at mobile width. That is
the shipped contract, not a test bug, and Batch 1's mobile click-through failed on it because the old code assumed
the deep link would cover it.

The fix is affordance-first navigation, in one place:

* `e2e/fixtures/v4ShellNav.ts` adds `selectDestination` (taps a real control and returns its pre-click box, or
  reports `unreachable`), `trySelectDestination` (boolean form, used where absence is the claim),
  `expectNoAffordance` (rail + dock + drawer must all lack the label) and `hasDestinationAffordance`.
* Batch 2-4 `enterShell()` now navigates by control for a role's own destinations and asserts *absence* for
  foreign-role, other-batch and unknown ids; Batch 1's loop counts `tapped` vs `unreachable` and pins WORKER's
  unreachable set to exactly 3 on mobile, 0 on desktop — an anti-vacuity rule, so a helper that silently stopped
  clicking cannot pass.
* `[V4-B5M-10]` forbids `goto(...?destination=` in all five mount specs, so the dead parameter cannot come back.
* Each mount step now carries `if: ${{ !cancelled() }}`, so a Batch 1 failure no longer hides the other verdicts.

Batch 5's own proof (`server/v4Batch5MountContract.test.ts` `[V4-B5M-01..10]`, `e2e/v4Batch5WiredMount.spec.ts`)
starts from that corrected contract, and Batch 5 is the easiest batch to hold precisely: its `initialSection` strings
**are** the destination ids, and both panels render a real `role="tablist"` with `role="tab"`, `aria-selected` and
`min-h-11` (`V4AdminReportsPanel.tsx:469-490`, `V4BuyerReportsPanel.tsx:300-315`), so `B5-06` proves which section
opened from `aria-selected` rather than inferring it from rendered text.

| Measured at `42a77c1` | Value |
| --- | --- |
| Census | 288 rows: **WIRED 170 (59.03%)**, INTEGRATION_PENDING 27, NOT_AVAILABLE 65, STATIC_LOCAL 26, **VERIFIED 0** |
| Promoted partition | 98 = Batch1 32 + Batch2 14 + Batch3 35 + Batch4 6 + **Batch5 11**, disjoint |
| Combined rail | ADMIN 26 / BUYER 36 / AGENCY 33 / WORKER 3 / PUBLIC 0 |
| Batch 5 ids | 5 ADMIN `admin.reports.*`, 6 BUYER (`buyer.analytics.*` ×5 + `buyer.agencies.scorecards`) — the exact 11 PASS rows of `engineering/blueprints/batch5-reports-proof.json` |
| Product finding | Batch 5's panels do not accept `onCurrentSessionRevoked`, and the mount closures destructure only `{ user, token }`, so the shell's revocation callback is dropped — pinned by `[V4-B5M-04]` on both sides |
| Declared-but-unmounted | `buyer.disputes.patterns` is in `BuyerReportDestinationId` (7 members) but not mounted, because the PG16 proof covered 11 destinations, not 12 |

## 16. Batch 6 (`c963af1`), a YAML self-inflicted CI blackout, and WORKER's mobile reachability gap

### The CI blackout my own turn-11 change caused

Turn 11 annotated the Batch mount steps with `if: ${{ !cancelled() }}` by inserting

```yaml
      - if: ${{ !cancelled() }}
      - name: Run Batch 1 shell mount click-through (built dist/)
        run: npx playwright test e2e/v4Batch1WiredMount.spec.ts
```

That is **not** an annotation: YAML parses `- if: …` as its own sequence item, i.e. a job step containing only
`if:` and no `run:`/`uses:`, which GitHub rejects. The workflow file therefore failed validation and the last two
runs on `audit/v4-isolated-slices` — `53275649304` (`7417efe`) and `53275701704` (`ac727fa`) — completed as
`failure` with **0 jobs and 0s duration**. Nothing in the pipeline ran for those pushes.

Why my gates missed it: `server/v4LiveApiE2eWiring.test.ts` derives `stepBlocks` by splitting on `- name:`, so the
orphan `if:` item was absorbed into the previous block and every existing assertion still matched. `check-ci-workflow-integrity.mjs`
checks coverage/secret literals, not step shape.

Two fixes, both now in the tree:

* `ci.yml` carries the annotation *inside* each step (`name` → `if` → `run`), for all six Batch mount steps.
* **`[V4-LIVE-E2E-14]`** parses every 6-space sequence item in `ci.yml` and fails if any item lacks a step-level
  `run:`/`uses:`, and also requires `if: ${{ !cancelled() }}` to appear *within* the six mount steps. A workflow
  that GitHub refuses gives no signal at all (0 jobs), so this guard exists to be run **locally before pushing** —
  `npx tsx --test server/v4LiveApiE2eWiring.test.ts` is now part of the standard cluster for that reason.

### Batch 6: 6 destinations, two mount idioms in one map

`BATCH6_MOUNTS` (`src/views/ProductShellView.tsx:400-407`) promotes 6 rows, moving WIRED 170 → **176/288 = 61.11%**
and INTEGRATION_PENDING 27 → **21**; the promoted cohort is **104 = 32 + 14 + 35 + 6 + 11 + 6**, and the combined
visible rail is **ADMIN 26 / BUYER 38 / AGENCY 33 / WORKER 7 / PUBLIC 0**. The two idioms cannot share one
destination-specificity rule, and `[V4-B6M-04]` pins them separately:

| Mount | Panel | Props | Specificity proof |
| --- | --- | --- | --- |
| `buyer.compliance.{records,muster-archive}` | `V4BuyerComplianceDeskPanel` (cookie-style) | `user={user}`, `onSessionExpired`, `activeDestinationId="<full id>"`, **no token** | full-id equality + `role="tab"`/`aria-selected` whose label equals the manifest string (`copy.tabs`, `V4BuyerComplianceDeskPanel.tsx:66-69`) |
| `worker.scan.{offline-queue,receipts,fallback,history}` | `V4WorkerScanOpsPanel` (token-style) | `authToken`, `authUser`, `initialSection="offline-queue"`… — panel-internal short names | section ∈ `WorkerScanOpsSection` union + unique `(panel, section)` pair, read in the browser via `[data-testid="scan-ops-tab-<section>"]` |

`WorkerScanOpsSection` declares 5 sections but only 4 are mounted: `tips` maps to `worker.scan.tips`, which is
`STATIC_LOCAL / PLANNED_BACKEND` with **no `legacyTabId`**, so the fail-closed selector keeps it out of the rail —
pinned by `[V4-B6M-06]` so a panel section can never be promoted just because the panel can render it. Both panels
also still lack `onCurrentSessionRevoked`, which `[V4-B6M-04]` pins on both sides (props interface + mount block),
the same gap recorded for Batch 5 and in the Batch 6 pre-flight audit.

### The measured mobile gap: WORKER can reach none of its own promoted destinations

| | value |
| --- | --- |
| `getMobileDockItems('WORKER')` | exactly `my-shift`, `scan-qr`, `earnings`, `trust-kyc`; **no `isMore`** (`src/navigation/selectors.ts:66-70`) |
| Guard | the selector *throws* on a WORKER overflow entry (`:81-90`); `scripts/check-pending-blueprints.mjs` BP-03 fails the build on one (`:145-155`) |
| Consequence | `hasOverflowDockItems` is false (`ProductShellView.tsx:2590-2600`), so no drawer renders and `__signout__` occupies the 5th slot (`:2607-2615`) |
| **Unreachable at <1024px** | **7 of 7** promoted WORKER destinations: `worker.scan.offline-queue`, `worker.scan.receipts`, `worker.scan.fallback`, `worker.scan.history` (Batch 6) + `worker.appeals.resolved`, `worker.appeals.evidence`, `worker.appeals.sla` (Batch 1) |

Every other role reaches 100% of its promoted destinations on mobile through the drawer (ADMIN 26, BUYER 38,
AGENCY 33). WORKER reaches 0%. `B6-04` asserts this as the shipped contract and `[V4-B6M-07]` enumerates the set,
so the gap is a number that moves when someone fixes it.

**Recommended fix (smallest, byte-safe).** Keep BP-03's *intent* — no pending/unavailable shortcuts in front of a
scanner — and restore reachability:

1. `src/navigation/selectors.ts`: relax `:81-90` from "WORKER never overflows" to "WORKER overflow may contain only
   `WIRED` + `API_READY` destinations", and add a fifth `WORKER_DOCK_SPEC` entry with `isMore: true`.
2. `scripts/check-pending-blueprints.mjs` BP-03: assert the narrower rule (zero `NOT_AVAILABLE`/`STATIC_LOCAL`
   items in WORKER's dock **and** drawer) instead of "zero More".
3. `src/views/ProductShellView.tsx`: because `hasOverflowDockItems` becomes true, move the `__signout__` item into
   the existing drawer list rather than losing it.
4. Re-pin: `[V4-B6M-07]` (unreachable set → empty), `B6-04` (replace with a 375px drawer walk over all 7 ids).

**Why this costs zero CSS.** The drawer markup and every utility class it uses already ship for ADMIN/BUYER/AGENCY
(`ProductShellView.tsx:4904-4970`), so enabling it for WORKER introduces no new class strings. `initialCssGzBytes`
is **9532 B against a frozen baseline of 9724 B — 192 B of headroom, and the baseline must not be raised**, so the
change must reuse existing tokens (adding e.g. a new `grid-cols-1` or a bespoke wrapper class risks tripping the
ratchet). `check-ui-rollout-gates.mjs` holds that line: run it after step 1-3 and expect `PASS` with
`initialCssGzBytes` non-increasing.

### Post-script: the same bug was fixed twice, in two different key orders

Independent of this branch, `9873968` on `audit/v4-isolated-slices` repaired the identical orphan-`if:` defect and
its CI runs #608/#609. It places `if: ${{ !cancelled() }}` **after** `run:`; this branch places it **before**. Both
orders parse and behave the same, so `[V4-B5M-10]`/`[V4-B6M-10]` now accept either (verified against a spliced
copy of upstream's file: 6/6 annotated steps, 0 orphan `- if:` items), and `[V4-LIVE-E2E-14]` counts by step block
rather than by adjacency. The merge will still conflict textually in `ci.yml` — resolve by keeping one Batch 6 step
in whichever order the surrounding steps use.

Also incoming from `bc52225` (Batch 7): WIRED **176 -> 181/288 = 62.85%**, NOT_AVAILABLE 65 -> 60, promoted cohort
**104 -> 109**. Every pinned census/partition figure in section 16 and in `[V4-B6M-01]`,
`[V4-LIVE-E2E-13]` (38 -> 39 specs) and `v4E2eSuiteManifest` (30 -> 31 discovered) must be re-derived at that
merge; Batch 6's own 6 destinations and the WORKER mobile gap are unaffected by it.

## 17. Batch 7 (`6a8750a`), a two-headed `if:` merge, and the mobile gap widening 7 -> 9

### Merge arithmetic (re-derived, not copied)

| figure | Batch 6 | Batch 7 (`bc52225`) |
| --- | --- | --- |
| WIRED | 176/288 = 61.11% | **181/288 = 62.85%** |
| INTEGRATION_PENDING | 21 | 21 |
| NOT_AVAILABLE | 65 | **60** |
| STATIC_LOCAL | 26 | 26 |
| VERIFIED | 0 | 0 |
| promoted (`legacyTabId === id`) | 104 | **109 = 32 + 14 + 35 + 6 + 11 + 6 + 5** |
| visible rail per role | 26 / 38 / 33 / 7 / 0 | **26 / 39 / 35 / 9 / 0** |
| blueprint gate | 112/112 (176 excluded) | **107/107 (181 excluded)** |
| mount specs | 6 (158 tests) | **7 (186 tests)** |
| e2e inventory `[V4-LIVE-E2E-13]` | 38/38 | **39/39, `uncovered = []`, 7 mount steps** |

### The `if:` annotation was fixed twice, in two different key orders — and the merge made both

`9873968` (audit) and my Turn-12 commit (this branch) repaired the same orphan-`- if:` defect, one putting
`if:` **after** `run:`, the other **before**. A textual merge therefore produced a step with **two** `if:` keys:

```yaml
      - name: Run Batch 1 shell mount click-through (built dist/)
        if: ${{ !cancelled() }}        # mine
        run: npx playwright test e2e/v4Batch1WiredMount.spec.ts
        if: ${{ !cancelled() }}        # theirs
```

Duplicate mapping keys are a second, independent way to make GitHub reject the whole workflow (0 jobs again).
Resolved by normalising all seven mount steps to upstream's order (`name` -> `run` -> `if`), verified with a real
YAML parser (`jobs: 4`, 7 mount steps, each `{name, run, if}`) rather than by grep. Two defences remain:

* `[V4-LIVE-E2E-14]` now also rejects **any repeated mapping key inside a step item**. Mutation-proved: injecting a
  duplicate `if:` into the Batch 3 step turns the test red, restoring it turns it green.
* `[V4-B5M-10]` / `[V4-B6M-10]` / `[V4-B7M-10]` accept `if:` before *or* after `run:`, so whichever order the audit
  branch keeps, the contract still holds. `[V4-B6M-10]`'s step count was loosened to "every mount step is
  annotated" and the exact count (7) moved to `[V4-B7M-10]` — one file per number, so merges stop breaking both.

### Batch 7's mount shape: three roles, four panels, two vocabularies, zero callbacks

`BATCH7_MOUNTS` (`src/views/ProductShellView.tsx:421-427`), region `batch7-live-destination` (`:3721-3734`):

| destination | role | panel | `initialSection` | tab testid |
| --- | --- | --- | --- | --- |
| `buyer.disputes.patterns` (Recurring Issues) | BUYER | `V4BuyerReportsPanel` | full id | `buyer-report-tab-<id>` |
| `agency.reliability.metrics` (SLA Dashboard) | AGENCY | `V4AgencyReportsPanel` | full id | `agency-report-tab-<id>` |
| `agency.reliability.variance` (Variance Analysis) | AGENCY | `V4AgencyReportsPanel` | full id | `agency-report-tab-<id>` |
| `worker.shift.summary` (Shift Summary) | WORKER | `V4WorkerShiftOpsPanel` | **`summary`** (bare token) | `shift-ops-tab-summary` |
| `worker.schedule.reminders` (Arrival Reminders) | WORKER | `V4WorkerScheduleOpsPanel` | **`reminders`** (bare token) | `schedule-ops-tab-reminders` |

* All five are token-style (`authToken={token} authUser={user}`); unlike Batch 6's BUYER rows none passes `user`.
* **All five closures destructure exactly `{ user, token }`**, so `onSessionExpired` *and*
  `onCurrentSessionRevoked` — both of which the shell does supply at `:3733` — are dropped, and no
  `*PanelProps` interface declares either. `[V4-B7M-04]` pins the closure text verbatim, so a panel that starts
  accepting a callback fails here until the map passes it. That is now the shell-wide pattern: Batches 5, 6 and 7
  all leak the same way (Batch 1-3 panels take `onCurrentSessionRevoked` and do wire it).
* `V4BuyerReportsPanel` is **shared with Batch 5**, which mounted the other 6 members of
  `BuyerReportDestinationId`; Batch 7 completes the 7-member union. So `(panel, section)` uniqueness is asserted
  across all seven maps (`[V4-B7M-06]`), and `B7-06` proves it in the browser: clicking Batch 7's id mounts the
  batch7 region on `buyer.disputes.patterns`, clicking Batch 5's "Spend Dashboard" mounts the **batch5** region on
  `buyer.analytics.spend`, and the two innerTexts must differ. A build that keyed both to one destination would
  pass every other assertion.
* Declared-but-unmounted sections stay unmounted: `WorkerShiftOpsSection` keeps 4 of 5 (`reporting`, `captain`,
  `checklist`, `break-timer`), `WorkerScheduleOpsSection` keeps 3 of 4 (`availability`, `past`, `cancellation`) —
  none of those rows is WIRED+promoted, which is exactly why they are absent.
* Proof inputs are two files, not one: `batch7-reports-proof.json` (run 2653D3, 3 PASS, 16 checks each,
  `proven: {pass: 3, fail: 0, vacuousIsolation: 0}`) and `batch7-worker-proof.json` (run 66EE74, 2 PASS, 7 checks
  each). `[V4-B7M-02]` unions them, so Batch 7 may mount nothing that PG16 did not prove.

### The mobile gap is now 9 of 9

`getMobileDockItems('WORKER')` is unchanged (`my-shift`, `scan-qr`, `earnings`, `trust-kyc`; no `More`), so every
promoted WORKER destination remains unreachable below 1024px and Batch 7 added two:

`worker.scan.{offline-queue,receipts,fallback,history}` (Batch 6) · `worker.appeals.{resolved,evidence,sla}`
(Batch 1) · **`worker.shift.summary`, `worker.schedule.reminders` (Batch 7)**.

BUYER (1) and AGENCY (2) gained drawer-only destinations and stay at 100% mobile reachability, walked by `B7-03`.
The section-16 recommendation is unchanged in shape and now covers 9 ids instead of 7: allow only
`WIRED + API_READY` rows in WORKER overflow, add a fifth `isMore` dock spec, narrow BP-03 to "zero
`NOT_AVAILABLE`/`STATIC_LOCAL` in the WORKER dock **and** drawer", move `__signout__` into the drawer. Still
**zero new CSS** — `B7-04`/`[V4-B7M-07]`/`[V4-B6M-07]` are the pins that must change when it lands, and
`initialCssGzBytes` must stay <= the frozen 9,724 B baseline (measured 9,532 B, 192 B headroom; do not raise it).

### A Batch 6 bug this merge exposed: the session stub was the wrong shape

`e2e/v4Batch6WiredMount.spec.ts` (Turn 12) answered `/api/v1/auth/session` with `{ ok: true, data: { sub, role:
'buyer', ... } }`. The shell validates that response with `validateSessionProbeResponse` and requires
`authenticated`, `csrfToken`, `audience`, `persistenceMode` and a `user` object with an **uppercase** role; only
then does it call `setToken(COOKIE_SESSION_MARKER)` (`src/views/ProductShellView.tsx:1457-1490`), which is what
makes the token-style panels fetch instead of rendering their `*-unauth` cards. My stub therefore produced **no
session and no rail at all** — the Batch 6 spec would have gone red in its first real CI run. Fixed here by
adopting the shape CI #610 proved green on Batch 1, plus `test.use({ serviceWorkers: 'block' })` and a
`/api/v1/auth/logout` route, and `expectPanelLoaded` now rejects the unauthenticated placeholder text rather than
accepting any visible heading. `B7-12` additionally asserts the walk hits `/api/v1/reports-exports/` and
`/api/v1/final-ops/worker/`, so an unauthenticated render cannot pass silently.

### Batch 7 left one upstream test stale (NOT caused by this branch, left for its owner)

`server/v4ManifestPromotionDryRun.test.ts` still pins the pre-Batch-7 evidence arithmetic and fails 2/14:

| assertion | pinned | actual | why |
| --- | --- | --- | --- |
| `counts.notAvailableCount` / `boundNotAvailableCount` | 65 | **60** | Batch 7 promoted 5 `NOT_AVAILABLE` rows to WIRED |
| `counts.rlsVerifiedBindingCount` | 37 | **34** | 3 of those 5 rows were live-proven, attested bindings (`pg16-not-available-binding-evidence.json` has all 5 with `provenLive: true`) |
| `provenRemainingIds.size - 37` (INVALID_PG16_BINDING gap) | 22 | recomputes with 37 | the file's own comment ties 37 = 59 − 22 of 70 |

Verified independently: `git worktree` at `bc52225` (without this branch) fails the same two tests with the same
`60 !== 65` / `34 !== 37`. It was last touched by `5c88af4` (Batch 5), not by `6a8750a`. I did not re-pin it: those
three numbers are interlocked with `provenRemainingIds` and the "22 of the 70" prose, and guessing them in a
fail-closed attestation test would risk weakening exactly the check that keeps `READY` unreachable without live
tables. The `6 destinations lack live tables` prose is still correct (155 evidence rows, 149 `provenLive`).

Also recorded from Batch 7's own proof file: **B7-F1** — `containsCohortKeyPii` (`server/v4ReportPrivacy.ts`)
rejects valid buyer property-tagged cohort keys because its digit-run rule fires on the hyphens inside a random v4
property UUID (`prop:<uuid>`), measured ~38% rejection per UUID. Not weakened upstream; needs a structured
product fix.

## 18. Batch 8 (`a48667f` / `fb7dc65`), the session stubs that broke CI #610-#611, and a scanner flake with real evidence

### Merge arithmetic (re-derived from the merged tree, not copied from the commit message)

| figure | Batch 7 (`bc52225`) | Batch 8 (`1fc5f16`) |
| --- | --- | --- |
| WIRED | 181/288 = 62.85% | **190/288 = 65.97%** |
| INTEGRATION_PENDING | 21 | 21 |
| NOT_AVAILABLE | 60 | **51** |
| STATIC_LOCAL | 26 | 26 |
| VERIFIED | 0 | 0 |
| promoted (`legacyTabId === id`) | 109 | **118 = 32 + 14 + 35 + 6 + 11 + 6 + 5 + 9** |
| visible rail per role | 26 / 39 / 35 / 9 / 0 | **26 / 39 / 35 / 18 / 0** |
| drawer-free WORKER destinations | 9 of 9 | **18 of 18 (= 100% of WORKER's cohort)** |
| blueprint gate | 107/107 (181 excluded) | **98/98 pending parity (190 excluded)** |
| mount specs | 7 (186 tests) | **8 (204 tests)** |
| e2e inventory `[V4-LIVE-E2E-13]` | 39/39, 7 mount steps | **40/40, `uncovered = []`, 8 mount steps** |
| inherited blob manifest | 945 | **946 entries, SHAs refreshed for every path this turn touched** |

`INTEGRATION_PENDING`, `STATIC_LOCAL` and `VERIFIED` are untouched: Batch 8 promoted **only** `NOT_AVAILABLE` rows, and
all nine of them are WORKER. The pending count moving 107 -> 98 is Batch 9's audit (`c9b8fb7`), not Batch 8's wiring.

### Batch 8's mount shape: one role, four panels, two of them brand new

`BATCH8_MOUNTS` (`src/views/ProductShellView.tsx:438-448`), region `batch8-live-destination` (`:3770-3785`):

| destination | panel | `initialSection` | rail label | group |
| --- | --- | --- | --- | --- |
| `worker.shift.captain` | `V4WorkerShiftOpsPanel` (re-used from Batch 7) | `captain` | Team Lead Contact | Work |
| `worker.shift.checklist` | `V4WorkerShiftOpsPanel` | `checklist` | Shift Checklist | Work |
| `worker.shift.break-timer` | `V4WorkerShiftOpsPanel` | `break-timer` | Break Log | Work |
| `worker.schedule.availability` | `V4WorkerScheduleOpsPanel` (re-used) | `availability` | My Availability | Work |
| `worker.schedule.cancellation` | `V4WorkerScheduleOpsPanel` | `cancellation` | Cancellation Notice | Work |
| `worker.trust.badges` | `V4WorkerTrustOpsPanel` (**new**) | `badges` | Verified Badges | Trust |
| `worker.account.language` | `V4WorkerAccountOpsPanel` (**new**) | `language` | Language Choice | Trust |
| `worker.account.profile` | `V4WorkerAccountOpsPanel` | `profile` | Work Profile | Trust |
| `worker.account.notifications` | `V4WorkerAccountOpsPanel` | `notifications` | Alert Settings | Trust |

Every `initialSection` is a bare panel-internal token — Batch 8 is the first batch with **no** full-destination-id
vocabulary at all. Re-using Batch 7's two panels is what makes `(panel, section)` uniqueness load-bearing across
**eight** maps rather than seven: ids are unique by construction, but a repeated section would silently double-render
one tab. `[V4-B8M-06]` pins it, and mutation-proves it — retargeting `captain` to Batch 7's `summary` turns
`[V4-B8M-02]` **and** `[V4-B8M-06]` red, restoring them turns both green.

Batch 8 repeats the Batch 5/6/7 habit exactly: all nine closures destructure `{ user, token }`, so the shell offers
`onCurrentSessionRevoked` + `onSessionExpired` at `:3783` and every one of them drops both. Neither new `*PanelProps`
declares either callback. `[V4-B8M-04]` pins both halves (closures drop them **and** the panels cannot accept them),
so the day a panel grows the prop this file has to change with it.

### CI #610/#611: the `Batch 2/3/4/5` Chromium reds were the specs' session stubs, not the shell

`Run Batch 1 shell mount click-through` was 100% green while Batches 2, 3, 4 and 5 all died identically:

```
Error: expect(locator).toBeVisible() failed
Locator:  nav[aria-label="Live workspace navigation"]
Expected: visible  -  Error: element(s) not found
Call log: desktop sidebar nav must be visible above 1024px
```

The assertion is the *symptom*. `ProductShellView.tsx:1468-1478` GETs `/api/v1/auth/session` and only calls
`setToken(COOKIE_SESSION_MARKER)` when `validateSessionProbeResponse` (`authenticatedSessionProbeSchema` in
`src/domain/productApiClient.ts`) accepts the body; with no token the shell renders **no rail at all**, so a nav
visibility check cannot pass however correct the shell is. Each of the four specs carried its own copy-pasted
`page.route` stub, and three independent defects made all four invalid:

1. body `{ ok: true, data: {…} }` — that envelope is `apiFetch`'s **result wrapper**, not the HTTP body;
2. Batches 2/3 intercepted `/api/auth/session`, which the shell never calls (`/api/v1/auth/session` does);
3. `user.role` lowercase (`userRoleSchema` wants `BUYER|AGENCY|WORKER|ADMIN`) and `propertyId: 4242` as a number
   (`nullable(string())` wants a string).

Fixed by **one** implementation rather than four patched copies: `installShellSession(page, profile, { csrfTag })` in
`e2e/fixtures/v4ShellNav.ts`, which emits `authenticated` / `authMethod: 'cookie'` / `csrfToken` / `audience:
'product-v1'` / `persistenceMode: 'memory'` / `expiresAt` / `user{ sub, tenantId, role, displayName, propertyId }`
and answers both `/api/v1/auth/session` and the legacy path. Batches 2-5 now delegate to it; Batch 1 keeps its
CI-proven inline probe. `tsc --noEmit` reports 0 errors and `playwright --list` still collects the same tests per
file, so the repair changed stub content, not suite shape. Batch 6/7 were audited for the same bug and are clean.

The regression guard is `[V4-LIVE-E2E-15]` (`server/v4LiveApiE2eWiring.test.ts`): every mount spec must either route
`/api/v1/auth/session` or delegate to the fixture, a hand-rolled probe must carry all five schema keys and reject the
`{ ok, data }` envelope, no lowercase role, and every spec must call `expectNavSurface`. Mutation-proved by
re-injecting the old Batch 2 stub (red) and restoring from a backup (green).

### `rejected constructor leaked raw Aadhaar` was a false positive, and it was proven that way

`e2e/v4PendingPublicCatalog.spec.ts` test 12 asserts that the body of a rejected `GET /api/v1/public/catalog/<slug>`
contains no raw Aadhaar, and CI #611 failed it. Rather than relax anything, the endpoint was executed: a real
`tsx server/index.ts` on `:4000`, all three prototype-pollution slugs returned

```
HTTP/1.1 400 Bad Request
{"ok":false,"error":"PROTOTYPE_POLLUTION_REJECTED","requestId":"79b16122-675a-45e1-a461-28e956646530"}
```

and the scan rule is `RAW_AADHAAR_RE = /\b[2-9][0-9]{3}[\s-]?[0-9]{4}[\s-]?[0-9]{4}\b/`. A UUID's last three groups
are exactly 12 hex characters, and whenever all twelve come out decimal the regex fires. Measured over **200,000**
random UUIDv4s in node: **0.90%** match rate — one flake per ~111 runs, which is precisely how a suite that runs this
assertion a handful of times per job started failing at random while Batch 1 stayed green.

The fix keeps the assertion's teeth and narrows only the false-positive channel, inside `piiScanText()`: a 12-digit
run is masked **only** when it sits in a correlation field (`requestId` / `traceId` / `correlationId` / `x-request-id`)
**and** the whole value matches `SERVER_ISSUED_UUID_RE` (a v4 UUID, version nibble `4` and variant nibble `8|9|a|b`
required). A real Aadhaar arrives under `aadhaar` / `aadhaarNumber` / `passwordHash`, so it is still caught; digits are
substituted rather than deleted, so byte-length and layout assertions stay meaningful. Global UUID masking or dropping
matches were both rejected for exactly that reason.

Because a mask can hide a leak, a positive control ships with it — the 13th test, *PII scanner self-check*: the
exact CI-shape body (a UUID with a digit-only tail, which `RAW_AADHAAR_RE` really does match) must **pass**, and ten
planted leaks (Aadhaar, Aadhaar beside a `requestId`, spaced Aadhaar, PAN, `+91` mobile, postgres DSN, bearer token,
3-segment JWT, PEM block, `passwordHash`) must all still **throw**. Both controls were caught being wrong before they
were right: the mobile needed `+91` (the scanner's group is not optional), and the PEM/JWT controls could not be
written as literals — see below. The spec was then **executed**: 26/26 (`13` tests × `desktop` + `mobile`) against the
live server, including `Rejects unknown, path-traversal, and prototype-pollution slugs fail-closed`.

### Two reds this branch created and its own gates caught

* **`b7probe.tmp.mts`** was committed by accident in `90d2dcd` and tracked at `5752a90`. Deleted with `git rm`; it was
  absent from the blob manifest, so no SHA needed re-pinning for it. (`.tmp.*` must never be committed.)
* **`scripts/check-secrets.mjs` rejected the new JWT control**: its "Hardcoded 3-segment JWT" rule bans a literal
  `eyJ….eyJ….…` anywhere in tracked files, and the control had written one. Fixed the way the repo already fixes this
  class of problem — assemble from fragments (`JWT_HEADER` / `JWT_CLAIMS` / `JWT_SIGNATURE` joined at runtime, the
  same idiom as `PEM_HEADER`), so the string the runtime scanner must catch still exists but no literal does. Gate
  result: `SECRETS & SINKS GATE: PASS (tracked=1588, distFiles=170, sw.js=SCANNED, 0 secrets, 0 first-party sinks,
  0 blueprint leaks)`. `server/v4E2eSuiteManifest.test.ts` test 04 now also carries a quoted-anchored version of the
  JWT rule, so this is caught by `npx tsx --test` in seconds instead of by the secret gate: mutation-proved with a
  planted literal (red) and its removal (green).

### What Batch 8 added, and what is still unproven locally

`server/v4Batch8MountContract.test.ts` `[V4-B8M-01..10]` (10/10) and `e2e/v4Batch8WiredMount.spec.ts`
(`B8-01..B8-09`, which delegates to `installShellSession()` like Batches 2-5), plus the
`Run Batch 8 shell mount click-through (built dist/)` step in ci.yml. `[V4-B7M-10]` gave up its hard-coded step count
to the newest contract — one file per number — and `[V4-LIVE-E2E-13]` / `-14` / `-15` and
`server/v4E2eSuiteManifest.test.ts` (31 -> 32 specs) were re-pinned by re-derivation. The whole mount cluster is
**102/102** green (`v4Batch1-8MountContract` + wiring + suite manifest).

Still not executed in this sandbox, and recorded as such rather than claimed: the Batch 8 spec's browser half (no
Chromium — the gate is `playwright --list` collecting 204 tests in 8 files, plus `npm run build` succeeding);
`server/v4Batch8Proof.pg16.test.ts` and every other `*.pg16.test.ts` (no PG16); and
`server/v4ManifestPromotionDryRun.test.ts`, which `bc52225` left red on its own tree and whose interlocked
`65 / 37 / 22-of-70` figures belong to its owner, not to a merge bystander.

---

## 19. Batch 9 (`84b8caa`): one panel for three roles, and a zero-PII projection the client contract disagreed with

### Merge arithmetic (re-derived from the merged tree)

`d8bca34` (Batch 9 `84b8caa` + Batch 10 `199f92f`, 27 files, +859/−121 over `c9b8fb7`) merged with `--no-ff` into
`db62a11` with **exactly one conflict**: `scripts/audit-inherited-exact-blobs.json`, which is a generated pin
manifest, so the resolution is a rebuild rather than a text merge. 950 pins were re-derived from the merged tree with
`git hash-object` (6 ours-only, 2 theirs-only, 0 dropped, self-check 0 mismatches). ci.yml reached `d8bca34` with only
**two added lines** — the two PG16 excludes — because upstream's own fix for the step-level `if:` bug landed in the
same key order this branch had already chosen (`name`, `if`, `run`); pyyaml confirms 106 steps, 0 malformed, and
**10** `Run Batch N shell mount click-through (built dist/)` steps after this branch added Batch 9 and Batch 10.

### Batch 9's mount shape: three rows, one component, and the first forwarded revocation callback

`BATCH9_MOUNTS` (`src/views/ProductShellView.tsx:452-454`) mounts `LazyActiveSessionsPanel` for
`buyer.settings.sessions` (BUYER), `agency.settings.sessions` (AGENCY) and `worker.account.devices` (WORKER), each as
`<LazyActiveSessionsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked} />`.

Two claims had to be corrected against the tree before `[V4-B9M-04]` could be trusted:

* Batch 9 is **not** the first map to destructure `onCurrentSessionRevoked`. Measured forwarding coverage
  (`onCurrentSessionRevoked={` per map) is `B1 19/32, B2 6/14, B3 31/35, B4 6/6, B5 0/11, B6 0/6, B7 0/5, B8 0/9,
  B9 3/3, B10 0/1`. What is unique to Batch 9 is that its panel is the one that can *cause* the revocation, and it
  wires the callback on every row. The test therefore pins the whole table as a frozen measurement instead of a
  superlative.
* There is no `isStandaloneBatch9Destination` (nor `…Batch8…`) helper anywhere in `src/`, and
  `HUB_OVERLAP_WINNER_RULES` lives in `scripts/check-all-slices-reconciliation.mjs`, not
  `scripts/check-wave-c-contracts.mjs`. Both were believed from earlier notes and both are false; grep is cheaper
  than a wrong invariant, so the file cites what exists.

One panel serving three roles is only safe because the scope is clamped twice, and `[V4-B9M-09]` pins both halves:
`server/productApi.ts` computes `effectiveScope = claims.role === 'ADMIN' && rawScope !== 'self' ? 'tenant' : 'self'`
and 400s anything else (`INVALID_SCOPE`), while the panel's `isAdminWithTenantView` requires
`authUser?.role === 'ADMIN' && allowTenantScope` and no Batch 9 mount passes `allowTenantScope`. Mutation-proved:
adding `allowTenantScope` to a mount turns `[V4-B9M-04]` red.

### The bug the realistic stub found

`84b8caa` removed `displayName` from `ActiveCookieSessionItem`, from the in-memory projection and from the PG16
`SELECT` (`u.display_name`), and the panel now labels rows `…${sessionRef.slice(-6)}`. What it did not touch was
`src/domain/productApiClient.ts`, where `activeSessionItemSchema` still listed `displayName` as
`nonEmptyStringSchema`. Verified by running the validator against the server's own response shape:

```
Batch 9 server shape (no displayName) -> ok: false | reason: Active sessions response invalid at "sessions.0.displayName": Invalid input
legacy shape (with displayName)       -> ok: true
```

so `validateActiveSessionsResponse` rejected **every** non-empty payload and all three destinations rendered
`Data unavailable (…)` even though `GET /api/v1/auth/sessions` answered 200. An empty list validated fine, which is
exactly why `[V4-B9M-08]` forbids `sessions: []`-style fixtures and why `B9-01` seeds two rows. The client interface
and the schema were repaired to agree with the projection (both are now proven to still reject a bad `sessionRef`, so
the strictness that mattered was kept). Mutation-proved: re-adding `displayName` to the schema makes only
`[V4-B9M-08]` red.

### Mobile: the drawer-free WORKER gap is 19 after Batch 9

`worker.account.devices` is a WORKER row and `getMobileDockItems('WORKER')` is still
`my-shift | scan-qr | earnings | trust-kyc` with **no** `More` entry, so 19 of 19 promoted WORKER destinations had no
affordance below 1024px. `[V4-B9M-07]` enumerates all 19, and pins that the guard in `src/navigation/selectors.ts`
is unconditional — `if (false && surface === 'WORKER' && item.isMore)` keeps the error message and quietly allows the
entry, which is how this gap gets "fixed" in a spec instead of in the shell. Planting that `false &&` makes
`[V4-B9M-07]` red.

Proof input `engineering/blueprints/batch9-sessions-proof.json`: 3 rows × 7 checks,
`summary { pass: 21, fail: 0, skips: 0, vacuous: 0 }`. Its shape differs from Batches 7/8 (no `run`, `database` or
`proven` members; rows key on `role`, not `panel`/`section`), which `[V4-B9M-02]` pins rather than assumes.

## 20. Batch 10 (`199f92f`): a batch that adds nothing new, and the plateau that makes it the last one

### What one row can prove

`worker.schedule.past` (WORKER, group `Work`, label `Past Shifts`) is the 122nd promoted destination and reuses
`LazyV4WorkerScheduleOpsPanel` with `initialSection="past"` — no new panel, no new section, no new testid. So the
load-bearing invariant is that Batch 10 **closes a union**: `WorkerScheduleOpsSection` is
`availability | past | reminders | cancellation` and all four are now mounted exactly once
(`reminders` by Batch 7, `availability` + `cancellation` by Batch 8, `past` by Batch 10). Earlier batches left a
non-empty unmounted list; `[V4-B10M-04]` asserts `[]`, and pins the full mount set
`{worker.schedule.reminders=reminders, …availability=availability, …cancellation=cancellation,
worker.schedule.past=past}` — while shift-ops still legitimately leaves `reporting` unmounted.

The route family is also different from Batch 7's: the panel fetches
`/api/v1/final-ops/worker/past-shifts?limit=25` (`src/components/V4WorkerScheduleOpsPanel.tsx:211`), handled by
`server/v4FinalWorkerOpsApi.ts:1475`, not the `/api/v1/w/worker-ops/schedule-ops/*` family. `[V4-B10M-09]` pins the
GET-only branch, the `FORBIDDEN` role gate, `CROSS_WORKER_FORBIDDEN`, the `PAST_SHIFT_SORT_ALLOWLIST` keyset parse,
`tenantId: principal.tenantId`, and the hardcoded `workerFeePaise: 0` that *is* the destination's promise.

### Why the proof has an `na` counter, and why its C2 is not Batch 8's C3

`engineering/blueprints/batch10-past-proof.json` is the only proof in the programme whose
`summary` is `{ pass: 6, fail: 0, na: 1, skips: 0, vacuous: 0 }` for 7 checks: `C3-csrf-na` carries `pass: null`
because a read-only route has nothing for CSRF middleware to protect. So `summary.pass` is not `rows × checks` and
any invariant copied from Batches 7/8 would have failed here; `[V4-B10M-02]` pins
`pass + fail + na === checks.length` instead, forbids an `na` row from carrying a status code, and requires the
detail to explain itself. Its `C2` is a **role** 403 (`BUYER GET past-shifts returns 403`) rather than Batch 8's
CSRF 403, and `C4/C5` must show real row counts with `A->B leak=false, B->A leak=false` in both directions — a
`{ items: [] }` fixture would prove nothing about isolation.

### The plateau is structural, not a shortfall

122/288 = 42.36% promoted, 194/288 = 67.36% WIRED, `VERIFIED` still 0. `[V4-B10M-05]` is the interesting one for a
final batch: it proves no eleventh batch can raise the number by editing maps, because **every one of the 166
non-promoted rows has a `legacyTabId` that is not the id of any destination** — they are sub-views of a hub tab
(`admin.command.overview -> command-centre`, `admin.bookings.list -> bookings`), so mounting one adds a second rail
button inside a single tab. The 166 break down `WIRED 72 / INTEGRATION_PENDING 21 / NOT_AVAILABLE 47 /
STATIC_LOCAL 26`, and the 94 non-WIRED ones are exactly the manifest-wide pending set
(`getPendingDestinations()` = 94 = 21 + 11 + 10 + 19 + 33 by role, which `src/navigation/manifest.test.ts` pins
independently). Cross-file: `HUB_OVERLAP_WINNER_RULES` in `scripts/check-all-slices-reconciliation.mjs` holds
**50** rules whose group tally must stay
`{Base/H.2: 4, Base/034_: 2, Base/035_: 4, 036_: 11, 038_: 9, Batch6/037_: 6, Batch7/036_: 2, Batch7/037_: 2,
Batch8/037_: 9, Batch10/037_: 1}` — Batch 9 added none, Batch 10 added exactly one, for `worker.schedule.past` owned
by `037_batch3`.

### Batch 10's mobile leg finishes the gap at 20 of 20

All 20 promoted WORKER destinations remain unreachable below 1024px, so unlike Batches 2, 6 and 9 — where the mobile
leg walks the More drawer and asserts a mount — `B10-04` asserts **absence**: no dock entry, no drawer, no region, and
`expect(requests).toEqual([])` so an unreachable panel provably never fetched. This is also why the spec does not
import `tapThroughDrawer` at all, and why `[V4-B10M-10]` asserts its absence: importing a drawer walk for a role that
ships no drawer is dead code that reads like coverage.

### Local gate state for Batch 9/10

`server/v4Batch9MountContract.test.ts` and `server/v4Batch10MountContract.test.ts` are 10/10 each, mutation-proved:
dropping a forwarded callback → `B9M-04`; re-adding `displayName` → `B9M-08`; deleting a mount → six Batch 9 tests;
`initialSection="past" → "availability"` → `B10M-01/04`; a POST branch on `past-shifts` → `B10M-09`; deleting the
Batch 10 row → five Batch 10 tests; `false &&` on the WORKER dock guard → `B9M-07` and `B10M-07`.
`v4Batch1-10MountContract` + `v4LiveApiE2eWiring` + `v4E2eSuiteManifest` = **122/122**, `tsc --noEmit` 0 errors,
`npm run build` clean, and `playwright --list` collects 478 tests in 38 files including both new specs (26 of them,
13 × `desktop`/`mobile`). The two no-browser legs of each new spec were actually executed and pass; the browser legs
remain unproven in this sandbox, as always, because Chromium is not installed here and
`/root/.cache/ms-playwright` is not readable.
