# PUBLIC SURFACE — 0 → 10 WIRED: plan for the 10 PUBLIC `INTEGRATION_PENDING` destinations

**Scope.** The 10 `PUBLIC` destinations still labelled `INTEGRATION_PENDING`. For each one this document verifies four things — **zero vendor blockers**, a **mounted `/api/v1/public/*` route**, a **lazy panel**, and **PG16 / static test coverage** — and then gives the exact flip sequence to run **once CI is `4/4 GREEN`**. **Read-only: nothing here is applied**; no `src/`, `server/` or `scripts/` edit, and no manifest row is flipped. Base: `origin/audit/v4-isolated-slices` = `60344540d42cf598ea8c5da93ad29358df65c956` (branch already rebased onto it; upstream tip unchanged).
## 1. The cohort, and the surface census it sits in
Measured from `NAVIGATION_MANIFEST`: the `PUBLIC` surface has **33** destinations — **10 `INTEGRATION_PENDING`, 20 `STATIC_LOCAL`, 3 `NOT_AVAILABLE`** (0 `WIRED` today; see §3-B3). All 10 rows are `planned('PUBLIC', …)`, so each carries `capabilityStatus = 'PLANNED_BACKEND'` and **no `legacyTabId`** (measured, not assumed).

| id | manifest row | module / order | catalog slug (server/v4PendingPublicApi.ts) | public path (src/navigation/gm25Catalog.ts) | lazy panel binding |
|---|---|---|---|---|---|
| `public.overview.home` | `src/navigation/manifest.ts:870` | `public-overview` / 1 | `:149` | `/platform` | `V4PublicLandingPage`, slug `/` (`src/navigation/v4WiredChunkC.ts:277`, `:288`) |
| `public.overview.cities` | `:872` | `public-overview` / 3 | `:170` | `/cities` | `publicTopicBinding` (`v4WiredChunkC.ts:294`) |
| `public.overview.zero-fee` | `:874` | `public-overview` / 5 | `:189` | `/zero-fee` | `publicTopicBinding` |
| `public.hotels.overview` | `:884` | `public-hotels` / 1 | `:210` | `/hotels` | `publicTopicBinding` |
| `public.hotels.demo` | `:888` | `public-hotels` / 5 | `:229` | `/hotels/demo` | `publicTopicBinding` (+ `POST /api/v1/public/demo-requests`) |
| `public.agencies.overview` | `:898` | `public-agencies` / 1 | `:250` | `/agencies` | `publicTopicBinding` |
| `public.security.architecture` | `:926` | `public-security` / 1 | `:269` | `/security/architecture` | `publicTopicBinding` |
| `public.security.audit` | `:928` | `public-security` / 3 | `:293` | `/security/audit` | `publicTopicBinding` |
| `public.pricing.overview` | `:940` | `public-pricing` / 1 | `:317` | `/pricing` | `publicTopicBinding` (`v4WiredChunkC.ts:485`, slug `/pricing`) |
| `public.access.support` | `:955` | `public-access` / 3 | n/a — writer, not a catalog slug | `/support` | `publicTopicBinding` (`v4WiredChunkC.ts:492`, slug `/support`) |
## 2. The four verifications, per destination
**(a) Zero vendor blockers — all 10.** The repo's 7 vendor-blocked rows are enumerated in `docs/INTEGRATION_PENDING_19_TRIAGE.md:43-53` (Razorpay / RazorpayX DBT / EPFO / ESIC / state portals / insurer). **None of the 10 PUBLIC ids appears there**; all 10 sit in §2(b) of that triage (`:60-75`), *"CODE-BLOCKED — no vendor dependency; only promotion evidence"*. The 9 catalog rows are served from an in-code allowlist `Map` — zero SQL by design (triage `:77-80`); the two writers use our own PG tables. No credential, sandbox account or vendor rail is involved.

**(b) Mounted `/api/v1/public/*` route — all 10.**
* Catalog GET: `server/index.ts:1388` → `handlePendingPublicRequest` (imported `:114`), unauthenticated
  read-only, prefix `/api/v1/public/catalog`; per-id route `/api/v1/public/catalog/<id>`.
* CSRF token: `server/index.ts:915` `GET /api/v1/public/csrf`.
* Writers: `/api/v1/public/demo-requests` and `/api/v1/public/support-tickets` (identified `:925`,
  same-origin enforced `:928`); payload validator `server/v4PublicSupportTicketGuard.ts:512`.

**(c) Lazy panel — all 10.** Every id already has a Chunk C binding with a lazy loader: `src/navigation/v4WiredChunkC.ts:106-129` (`panelName: 'V4PublicLandingPage' | 'V4PublicDestinationPage'`, `modulePath: '../views/…'`, `loadComponent: ChunkCLazyComponentLoader<…>`); `public.overview.home` bound inline at `:277`/`:288`, the other nine through `publicTopicBinding(id, slug)` at `:294` (e.g. `:485` `/pricing`, `:492` `/support`). The public site itself renders all 33 guides from `src/i18n/v4PublicCopy.ts:385` (`V4_PUBLIC_DESTINATIONS`) via `src/views/V4PublicDestinationPage.tsx`, which does **not** read the manifest. The shell's pending panel is lazy too — `src/views/ProductShellView.tsx:145` → `src/components/PendingDestinationBlueprint.tsx` → `src/navigation/pendingPublicCopy.ts:9` — enforced by `src/navigation/manifest.test.ts:735-743` and `vite.config.ts:60`.

**(d) Test coverage.**
| layer | suite | scope | CI wiring |
|---|---|---|---|
| PG16 | `server/publicIntakePg16.test.ts` — 20 tests, P1-P10 support (`:237-434`) + D1-D10 demo (`:510-728`) | durable row, zero PII at rest, write-once, 503/403/413/429 fail-closed, honeypot, audit sink | **yes** — `.github/workflows/ci.yml:674` (postgres16 owner-step loop) |
| static / offline | `server/v4PendingPublicApi.test.ts` — 9 tests PP-01…PP-09 | all 9 catalog routes 200 + security headers, 404 fail-closed, 405, zero PII/secrets, ₹0 fee | **gap** — not referenced by name in `.github/` or `package.json` (grep = 0 hits) |
| Chromium | `e2e/v4PendingPublicCatalog.spec.ts` | index + per-slug 200, unknown/traversal slug fail-closed, 405 | **yes** — `ci.yml:1310` (e2e job) |
The static suite is the one gap: it is proven locally but **its CI wiring is not asserted here** —
either add `server/v4PendingPublicApi.test.ts` to a CI suite list or record the gap explicitly.
## 3. What the flip would actually change (the honest blockers)
* **B1 — `legacyTabId`.** All 10 rows have `legacyTabId = undefined`; `createWiredDestination` takes
it as a **required positional** (`src/navigation/manifest.ts:118-125`, emitted `:146`) and hardcodes `capabilityStatus: 'API_READY'` (`:147`) and `deliveryStatus: 'WIRED'` (`:148`). The legitimate source is the **existing Chunk C binding** (§1c) — never the destination id used as a placeholder (that is the fabrication `e01f664` reverted).
* **B2 — `API_READY` honesty.** `e01f664` classified 8 of the 10 as "no API by design". On the
PUBLIC surface that classification needs an owner decision, because those 8 **do** have a mounted, proven read API — `GET /api/v1/public/catalog/<id>` returns 200 with security headers (PP-02, e2e spec). What they do **not** have is per-row *data*; the payload is curated copy. Only `public.access.support` and `public.hotels.demo` have writer APIs. So either (i) keep `API_READY` and state in the diff that the catalog route is a real API serving curated content, or (ii) add an explicit `options.capabilityStatus` to `createWiredDestination` (defaulting to `API_READY`, so no existing row changes) and give those rows a truthful non-API value. Either way the diff must say which claim is being made.
* **B3 — the PUBLIC rail flips (the biggest consequence, and it is a UI change).**
`isLiveWired` = `API_READY && WIRED` (`src/navigation/selectors.ts:18-23`) and `getVisibleRailModules` keeps any module with ≥1 live destination (`:29-42`). Today `PUBLIC` has **0** visible rail modules (`src/navigation/manifest.test.ts:104-105`). Flipping the 10 rows makes the 6 PUBLIC modules (`public-overview`, `public-hotels`, `public-agencies`, `public-security`, `public-pricing`, `public-access`) eligible, so that assertion must move to the truthful count — **and the owner must decide whether the shell should show a PUBLIC rail at all** (the public site already owns that surface). This is a decision, not a census edit.
## 4. Exact flip sequence (run only when CI is `4/4 GREEN`)
Precondition: remote CI on the promotion commit is **4/4 GREEN** — the 4 jobs in `.github/workflows/ci.yml`: `verify` (`:13`), `postgres16` (`:176`), `e2e` (`:1030`), `live-api-e2e` (`:1234`).

* **F1 — bind the 10 `legacyTabId`s** from the existing Chunk C bindings (§1c), one per id; no
  invented values, no id-as-placeholder.
* **F2 — settle `capabilityStatus`** per B2: either keep `API_READY` with the reason written in the
  diff, or add `options.capabilityStatus` (default `API_READY`) and pass a truthful value.
* **F3 — opt out of the structural rule**: give `planned()` an explicit opt-out at
  `src/navigation/manifest.ts:176` so `INTEGRATION_PENDING` stops being derived from
  `resolveGm25Entry(id)` alone.
* **F4 — flip exactly 10 rows**: `planned(...)` → `wired(...)` at `manifest.ts:870, 872, 874, 884,
  888, 898, 926, 928, 940, 955`; labels, orders, descriptions unchanged.
* **F5 — refresh the three censuses in the SAME commit** (census refresh riding an evidenced
promotion, not gate weakening): `scripts/check-wave-c-contracts.mjs:16` → `{WIRED:212, INTEGRATION_PENDING:9, STATIC_LOCAL:24, NOT_AVAILABLE:43}`; `server/v4PromotionReadiness.test.ts:36` → `212` and `:40-45` → `{WIRED:212, NOT_AVAILABLE:43, INTEGRATION_PENDING:9, STATIC_LOCAL:24}`; `server/v4IntegrationPendingMatrix.test.ts:1819` → add the 10 ids to `promotedLegacy`, `:1820` → `23`.
* **F6 — resolve B3 explicitly**: update `src/navigation/manifest.test.ts:105` to the truthful
  PUBLIC module count and verify the rendered shell (live, not by inspection). Do not edit it silently.
* **F7 — leave untouched**: `surfaceTotals` (`v4PromotionReadiness.test.ts:50-56`,
  `PUBLIC: 33` — rows change status, not surface), the per-id label assert (`v4IntegrationPendingMatrix.test.ts:1828`),
  `zeroFakeWiredEnforced` (`:142`), `[V4-PROMO-04]` (`:266`), `src/navigation/manifest.test.ts:50-51`.
* **F8 — re-pin** every changed protected blob in `scripts/audit-inherited-exact-blobs.json`.

Expected deltas: `WIRED 202 → 212`, `INTEGRATION_PENDING 19 → 9`, `STATIC_LOCAL 24` and
`NOT_AVAILABLE 43` unchanged, `VERIFIED 0 / 288` unchanged, total `288` unchanged.
## 5. Acceptance assertions (A1-A8)
| id | assertion |
|---|---|
| A1 | census is exactly `{WIRED:212, INTEGRATION_PENDING:9, STATIC_LOCAL:24, NOT_AVAILABLE:43}` and sums to 288 |
| A2 | `PUBLIC` still holds 33 destinations with mix `{WIRED:10, STATIC_LOCAL:20, NOT_AVAILABLE:3}`; `src/navigation/manifest.test.ts:50-51` unchanged |
| A3 | all 10 `legacyTabId`s trace to an existing Chunk C binding; none is an invented placeholder |
| A4 | `verificationStatus` stays `UNVERIFIED` for all 10 (`VERIFIED 0 / 288`); no fabricated evidence ref |
| A5 | route proofs hold on the promotion commit: PP-01…PP-09 green, e2e catalog spec green, PG16 P1-P10 + D1-D10 green |
| A6 | the PUBLIC-rail decision is explicit: `manifest.test.ts:105` updated to the truthful count **and** the rendered shell verified live |
| A7 | `v4IntegrationPendingMatrix.test.ts:1828`, `zeroFakeWiredEnforced` (`:142`) and `[V4-PROMO-04]` (`:266`) are byte-identical |
| A8 | CI is 4/4 GREEN on the promotion commit (`verify`, `postgres16`, `e2e`, `live-api-e2e`) |
## 6. Reproduce (read-only)
`grep -nE "public\.(overview\.(home|cities|zero-fee)|hotels\.(overview|demo)|agencies\.overview|security\.(architecture|audit)|pricing\.overview|access\.support)" src/navigation/manifest.ts` · `grep -n "api/v1/public" server/index.ts` · `grep -n "publicTopicBinding\|V4PublicLandingPage" src/navigation/v4WiredChunkC.ts` · `grep -n "^test(" server/v4PendingPublicApi.test.ts server/publicIntakePg16.test.ts e2e/v4PendingPublicCatalog.spec.ts` · `grep -n "v4PendingPublicApi\|publicIntakePg16\|v4PendingPublicCatalog" .github/workflows/ci.yml`
## 7. Status
`SPEC / NOT APPLIED`. `src/` edits: 0. Protected blobs changed: 0 — only this document is added and one line appended to `scripts/audit-inherited-exact-blobs.json`. No manifest row, gate, census, route or panel is modified by this document.
