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
   policies are pinned, with the invariant that actually matters — no uncapped page.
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
- Unify the pagination error code (`INVALID_LIMIT` vs `INVALID_PAGINATION`) and the above-max policy across
  the three pending routers (item 4).
