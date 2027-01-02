# BATCH14 — 12 code-blocked rows: anti-fabrication gate diff (read-only, NOT applied)

**Scope.** The 12 `INTEGRATION_PENDING` rows whose promotion `e01f664` attempted and abandoned. This
document maps (a) the exact 3 anti-fabrication gates that blocked it, (b) the 2 structural blockers
behind `GM25_CATALOG`, and (c) the minimal **non-weakening** design that promotes **only those 12
rows** once CI is `4/4 GREEN`. **Read-only — nothing here is applied**: no `src/`, `server/`,
`scripts/` edit. Base: `origin/audit/v4-isolated-slices` =
`60344540d42cf598ea8c5da93ad29358df65c956` (contains `b34f6df`; the tip moved past it).

## 1. The cohort — 12 rows and the truth about each

| # | id | API | PG16 evidence | what blocks promotion |
|---|---|---|---|---|
| 1 | `worker.earnings.statements` | `GET /api/v1/pending/worker/earnings/statements` | ✅ `server/v4PendingBuyerWorker.pg16.test.ts` | real API; no `legacyTabId`; no evidence ref |
| 2 | `worker.earnings.zero-fee` | `GET /api/v1/pending/worker/earnings/zero-fee` | ✅ same suite (₹0-fee invariant) | same |
| 3 | `public.access.support` | `POST /api/v1/public/support-tickets` | ✅ `server/publicIntakePg16.test.ts` P1-P10 | real API; no `legacyTabId`; no evidence ref |
| 4 | `public.hotels.demo` | `POST /api/v1/public/demo-requests` (+ `GET /api/v1/public/catalog/public.hotels.demo`) | ✅ same suite D1-D10 | real API; no `legacyTabId`; no evidence ref |
| 5 | `public.overview.home` | none — in-code allowlist catalog (`/platform`) | n/a by design | no API ⇒ `API_READY` would be false |
| 6 | `public.overview.cities` | none (`/cities`) | n/a | same |
| 7 | `public.overview.zero-fee` | none (`/zero-fee`) | n/a | same |
| 8 | `public.hotels.overview` | none (`/hotels`) | n/a | same |
| 9 | `public.agencies.overview` | none (`/agencies`) | n/a | same |
| 10 | `public.security.architecture` | none (`/security/architecture`) | n/a | same |
| 11 | `public.security.audit` | none (`/security/audit`) | n/a | same |
| 12 | `public.pricing.overview` | none (`/pricing`) | n/a | same |

**Correction to `e01f664` §6.** That section split the cohort "3 rows true / 7 remaining static-copy
rows" — a 10-row split that silently drops one `worker.earnings.*` row. The real split is **12 = 4
rows with a proven API (rows 1-4) + 8 static-copy rows with no API by design (rows 5-12)**. Both
`e01f664` and this document keep `verificationStatus = UNVERIFIED`; promotion is not verification.

## 2. The 3 anti-fabrication gates that blocked `e01f664`

| gate | exact site | what it pins today | why the trial failed |
|---|---|---|---|
| G1 | `scripts/check-wave-c-contracts.mjs:16` | census `{WIRED:202, INTEGRATION_PENDING:19, STATIC_LOCAL:24, NOT_AVAILABLE:43}` (also `:13` `manifest.length === 288`, `:59` per-destination `deliveryStatus`) | the trial moved the census to `{214,7,24,43}` → `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: actual: 214, expected: 202` |
| G2 | `server/v4PromotionReadiness.test.ts:36` + `:40-45` (`[V4-PROMO-01]`), `:130-152` (`[V4-PROMO-02]` CLI `--strict`) | `wiredCount === 202`; `statusCounts` deep-equal `{WIRED:202, NOT_AVAILABLE:43, INTEGRATION_PENDING:19, STATIC_LOCAL:24}`; `:141` `destinations.length === 43`; `:142` `zeroFakeWiredEnforced === true` | `Expected values to be strictly equal: 214 !== 202` |
| G3 | `server/v4IntegrationPendingMatrix.test.ts:1819` `promotedLegacy` (13 ids), `:1820` `size === 13`, `:1828` per-id label assert | every audited id must be **exactly** `WIRED` or `INTEGRATION_PENDING`; only the 13 legacy ids may be `WIRED` | promoted ids → `expected: 'INTEGRATION_PENDING'` / `actual: 'WIRED'` |

`[V4-PROMO-04]` (`server/v4PromotionReadiness.test.ts:266`, *"Fails closed on fake WIRED or fake
VERIFIED promotions without real evidence"*) is the gate that stays **untouched** by this design —
it is the reason a census refresh is only legitimate when it rides an evidenced promotion.

## 3. The 2 structural blockers behind `GM25_CATALOG`

**B1 — missing `legacyTabId`.** `createWiredDestination` takes `legacyTabId` as a **required
positional** (`src/navigation/manifest.ts:118-125`; param `:125`, emitted `:146`).
`src/navigation/gm25Catalog.ts:2-38` supplies only `path`, and only for the 10 PUBLIC rows
(`:28-37` → `/platform`, `/hotels/demo`, `/hotels`, `/agencies`, `/zero-fee`, `/security/audit`,
`/security/architecture`, `/cities`, `/support`, `/pricing`); the two `worker.earnings.*` rows
(`:20-21`) carry neither path nor tab id. The `e01f664` trial used the **destination id** as
`legacyTabId` — invention, not evidence; that is why the manifest was reverted.

**B2 — hardcoded `API_READY`.** `createWiredDestination` hardcodes `capabilityStatus: 'API_READY'`
(`src/navigation/manifest.ts:147`) and `deliveryStatus: 'WIRED'` (`:148`). For the 8 static-copy rows
that is a **false claim** (no API exists by design). Compounding it, `planned()`
(`src/navigation/manifest.ts:161-182`) sets `capabilityStatus: 'PLANNED_BACKEND'` (`:175`) and
derives `deliveryStatus` **structurally** from catalog membership (`:176`
`resolveGm25Entry(id) ? 'INTEGRATION_PENDING' : …`), so `INTEGRATION_PENDING` has no opt-out today.

## 4. Minimal, non-weakening design (spec only — do not apply from here)

* **S1 — evidence first, zero gate edits.** Bind the real refs that already exist: rows 3-4 →
  `server/publicIntakePg16.test.ts` (P1-P10, D1-D10); rows 1-2 →
  `server/v4PendingBuyerWorker.pg16.test.ts`. Keep `verificationStatus: 'UNVERIFIED'` unless the
  evidence validator (`manifest.ts:136-138`, `:149-150`) genuinely passes — never fabricate `VERIFIED`.
* **S2 — truthful `capabilityStatus`.** Add an explicit `options.capabilityStatus` to
  `createWiredDestination`, **defaulting to `'API_READY'`** so all 202 existing rows stay
  byte-identical, and pass a non-API value for rows 5-12. The rail / quick-jump gates
  (`src/navigation/manifest.test.ts:266`, `:293`, `:319`) filter on `API_READY && WIRED`, so those
  8 rows stay out of the rails and **those gates remain green and unweakened**. (The new enum
  member belongs in `src/navigation/types.ts`; its exact spelling is not asserted here.)
* **S3 — real `legacyTabId`, never a placeholder.** Source each of the 12 `legacyTabId` values from
  the **existing** PUBLIC / WORKER rail tab ids. A row with no existing tab stays
  `INTEGRATION_PENDING`. `legacyTabId = id` is forbidden.
* **S4 — opt-out of the structural rule.** Give `planned()` an explicit opt-out at
  `src/navigation/manifest.ts:176` so `INTEGRATION_PENDING` is no longer derived from
  `resolveGm25Entry(id)` alone.
* **S5 — promote exactly 12 rows.** `planned(...)` → `wired(...)` for the 12 ids in `manifest.ts`,
  with `order`, `label` and `description` copied unchanged; nothing else in the manifest moves.
* **S6 — refresh the 3 censuses in the SAME commit** (census refresh riding an evidenced promotion,
  **not** gate weakening — the only edits allowed):
  * `scripts/check-wave-c-contracts.mjs:16` → `{WIRED:214, INTEGRATION_PENDING:7, STATIC_LOCAL:24, NOT_AVAILABLE:43}`
  * `server/v4PromotionReadiness.test.ts:36` → `214`; `:40-45` → `{WIRED:214, NOT_AVAILABLE:43, INTEGRATION_PENDING:7, STATIC_LOCAL:24}`
  * `server/v4IntegrationPendingMatrix.test.ts:1819` → add the promoted ids to `promotedLegacy`; `:1820` → `25` (13 + 12)
  * **NOT touched:** the per-id label assert `:1828`, `[V4-PROMO-04]` (`:266`), `zeroFakeWiredEnforced` (`:142`), and every assertion that is not a census number.
* **S7 — expected deltas.** `WIRED 202 → 214`, `INTEGRATION_PENDING 19 → 7`, `STATIC_LOCAL 24` and
  `NOT_AVAILABLE 43` unchanged, `VERIFIED 0 / 288` unchanged, total `288` unchanged
  (`check-wave-c-contracts.mjs:13`). This matches the `e01f664` trial exactly: `print-hub-truth.mjs`
  moved `wired 202 → 214`, `integrationPending 19 → 7`, `verified 0`, `stub 86 → 74`.

## 5. Acceptance assertions (A1-A8) and the `4/4 GREEN` precondition

The 4 CI jobs in `.github/workflows/ci.yml` — `verify` (`:13`), `postgres16` (`:176`), `e2e`
(`:1030`), `live-api-e2e` (`:1234`) — must be **GREEN on the promotion commit** (`4/4`). (The
release docs name the same 4 as `verify` / `Live-API` / `GATE-A` / `GATE-B` + Playwright E2E; the
workflow file's 4 job names above are the ground truth.)

| id | assertion |
|---|---|
| A1 | census is exactly `{WIRED:214, INTEGRATION_PENDING:7, STATIC_LOCAL:24, NOT_AVAILABLE:43}` and sums to 288 |
| A2 | the diff touches **only** the 12 promoted manifest rows (+ the S2/S4 factory changes) — all 202 pre-existing `WIRED` rows keep their `capabilityStatus`, `deliveryStatus` and `legacyTabId` byte-for-byte |
| A3 | `VERIFIED` is still `0 / 288`; no promoted row carries a fabricated evidence ref |
| A4 | every promoted row's `legacyTabId` resolves to an existing rail tab — no placeholder equals its own id |
| A5 | the 8 static-copy rows carry a truthful non-`API_READY` `capabilityStatus` and appear in no rail / quick-jump set |
| A6 | G3's per-id assert (`:1828`) is unchanged and still exact — the diff to that file is the `promotedLegacy` set + its size, nothing else |
| A7 | G2's `zeroFakeWiredEnforced` (`:142`) and `[V4-PROMO-04]` (`:266`) are untouched |
| A8 | G1 + G2 + G3 all pass **in the same commit** as the manifest change — never in a later commit |

## 6. Status

`SPEC / NOT APPLIED`. `src/` edits: 0. Protected blobs changed: 0 — only this document is added and
one line appended to `scripts/audit-inherited-exact-blobs.json`. No manifest row, gate, census or
runtime path is modified by this document.
