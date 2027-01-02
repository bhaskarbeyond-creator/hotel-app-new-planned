# `INTEGRATION_PENDING` — Exact 19-Row Triage (brutal split)

Branch: `arena/51ced354-hotel-app-new-planned`, rebased onto `origin/audit/v4-isolated-slices` @ `998bb7b`.
Method: every row was **measured** against the live manifest (`npx tsx` enumeration of
`NAVIGATION_MODULES_BY_SURFACE`), the panel registry, the `server/index.ts` dispatch chain, and the
`*.pg16.test.ts` corpus. No row was classified by reading its label.

## 0. The label is structural, not measured — this is the root cause

`src/navigation/manifest.ts:176` (inside `planned()`):

```ts
deliveryStatus: resolveGm25Entry(id) ? 'INTEGRATION_PENDING'
              : WAVE_C_STATIC_IDS.has(id) ? 'STATIC_LOCAL' : 'NOT_AVAILABLE',
```

`resolveGm25Entry` reads `src/navigation/gm25Catalog.ts` (35 ids). So a row reports
`INTEGRATION_PENDING` **iff it is a GM25 catalog id declared through `planned()`** — the status is a
by-product of *how the row was written*, carrying no information about routes, panels, or vendors.

Measured at `998bb7b` (288 destinations): `WIRED 202 · INTEGRATION_PENDING 19 · NOT_AVAILABLE 43 ·
STATIC_LOCAL 24 · VERIFIED 0`. Of the 35 GM25 catalog ids, **16 are declared `wired()` and 19 are
declared `planned()`** — the 19 are exactly this cohort. `server/v4ExternalMockContracts.test.ts`
test `T0-01` now fails the build if that set drifts by even one id.

## 1. What actually exists for all 19 (measured)

| Layer | Evidence | Result |
|---|---|---|
| Lazy panel per destination | `src/navigation/gm25Registry.ts` (`GM25_PANELS`, one dynamic import each) | 19 / 19 present |
| Mounted HTTP route | `server/v4PendingBuyerApi.ts`, `server/v4PendingWorkerApi.ts`, `server/v4PendingAgencyApi.ts`, `server/v4PendingPublicApi.ts`, `server/gm25/gm25PublicIntakeRoutes.ts` (dispatched from `server/index.ts:111-114`, `:925`) | 19 / 19 mounted |
| Real PG16 read model | `server/v4PendingAgencyApi.pg16.test.ts` (8 routes), `server/v4PendingBuyerWorker.pg16.test.ts` (14 routes) | 9 / 9 operational rows covered |
| Offline route-reachability matrix | `server/v4IntegrationPendingMatrix.test.ts` → `integrationPendingGaps: []`, `wiredRouteGaps: []` | green |
| Chromium mount specs | `e2e/v4PendingAuthFailClosed.spec.ts`, `e2e/v4PendingPublicCatalog.spec.ts` | present |

**Conclusion: nothing in this cohort is "unwired".** The rows are un-*promoted*: `capabilityStatus`
is `PLANNED_BACKEND` (stale), `verificationStatus` is `UNVERIFIED` (correct), and the label is derived
structurally. Promoting any row to `WIRED`/`VERIFIED` would require a manifest edit + evidence refs,
which is the CI-governed step (`server/v4ManifestPromotionDryRun.ts`), not this one.

## 2. Brutal split

### (a) VENDOR-BLOCKED — 7 rows. Cannot be closed locally; each needs a live external account.

| Destination | Local today (proven) | Live-only blocker | Vendor rail |
|---|---|---|---|
| `buyer.invoices.payment-status` | `GET /api/v1/pending/buyer/invoices/payment-status` over `atithi_product_v1.gst_invoices` (PG16-proven, tenant-scoped) | the *bank/PSP* answer to "has the money moved" | Razorpay / RazorpayX |
| `agency.settlements.summary` | `GET /api/v1/pending/agency/settlements/summary` (PG16-proven) | real settlement batch + bank statements, UTR timing | RazorpayX fund account |
| `worker.earnings.status` | `GET /api/v1/pending/worker/earnings/status` over `worker_payout_trackers` (PG16-proven) | live DBT confirmation + canonical UTR from the bank | RazorpayX DBT |
| `agency.vault.pf-esic` | `GET /api/v1/pending/agency/vault/pf-esic` (PG16-proven doc vault) | accepted ECR / TRRN from EPFO, ESIC challan acceptance | EPFO / ESIC portals |
| `agency.vault.licences` | `GET /api/v1/pending/agency/vault/licences` (PG16-proven) | state labour-compliance portal validation (or a signed human attestation) | State portals / CA |
| `agency.vault.insurance` | `GET /api/v1/pending/agency/vault/insurance` (PG16-proven) | insurer policy authenticity + cover confirmation | Insurer / broker API |
| `admin.compliance.vendor-docs` | `GET /api/v1/pending/admin/compliance/vendor-docs` (PG16-proven) | upstream validity of every agency statutory doc | EPFO/ESIC/state portals/insurer |

These 7 stay `INTEGRATION_PENDING`. Their layer-2 (mock/contract) verification is now in
`server/v4ExternalMockContracts.test.ts`; layers 3-4 (staged live probe + CA/DPO sign-off) are
impossible without accounts this repo does not have — `.env.example` ships every vendor key empty and
`T0-02` asserts no non-mock credential exists in the test process.

### (b) CODE-BLOCKED — 12 rows. No vendor dependency; only promotion evidence.

| Destination | Route | PG16 | What is still missing for promotion |
|---|---|---|---|
| `worker.earnings.statements` | `/api/v1/pending/worker/earnings/statements` | ✅ `v4PendingBuyerWorker.pg16.test.ts` | manifest declared via `planned()`; `capabilityStatus` still `PLANNED_BACKEND`; no `VerificationEvidence` ref |
| `worker.earnings.zero-fee` | `/api/v1/pending/worker/earnings/zero-fee` | ✅ same suite (₹0-fee invariant asserted) | same |
| `public.overview.home` | `GET /api/v1/public/catalog` · `/catalog/public.overview.home` | n/a — static allowlist catalog, no DB by design | promotion evidence ref only |
| `public.overview.cities` | `/api/v1/public/catalog/public.overview.cities` | n/a (corridor data is in-code) | same |
| `public.overview.zero-fee` | `/api/v1/public/catalog/public.overview.zero-fee` | n/a | same |
| `public.hotels.overview` | `/api/v1/public/catalog/public.hotels.overview` | n/a | same |
| `public.hotels.demo` | `/api/v1/public/catalog/public.hotels.demo` + `POST /api/v1/public/demo-requests` | ✅ **closed in the follow-up commit** — `server/publicIntakePg16.test.ts` D1-D10 | was: durable-write proof for the demo writer (now proven) |
| `public.agencies.overview` | `/api/v1/public/catalog/public.agencies.overview` | n/a | promotion evidence ref only |
| `public.security.architecture` | `/api/v1/public/catalog/public.security.architecture` | n/a | same |
| `public.security.audit` | `/api/v1/public/catalog/public.security.audit` | n/a | same |
| `public.pricing.overview` | `/api/v1/public/catalog/public.pricing.overview` | n/a | same |
| `public.access.support` | `POST /api/v1/public/support-tickets` | ✅ `server/publicIntakePg16.test.ts` P1-P10 | promotion evidence ref only |

The 9 catalog rows need no PG16 at all: `server/v4PendingPublicApi.ts` serves an in-code allowlist
`Map` (zero SQL by design), proven offline by `server/v4PendingPublicApi.test.ts` and in Chromium by
`e2e/v4PendingPublicCatalog.spec.ts`. Claiming a PG16 proof for them would be a fake claim, so none is
asserted.

## 3. Work closed in this commit (real, not cosmetic)

1. **`server/publicIntakePg16.test.ts` (new, 20 tests: P1-P10 support + D1-D10 demo)** — the durable-persistence gap for
   `public.access.support`. Before this file, `grep -rn "public/support-tickets" server/*.pg16.test.ts`
   returned nothing: the intake had only in-memory-repository tests
   (`server/v4Gm25ExpressMount.test.ts`) and a browser spec; `grep -rn "demo-requests" server/*.pg16.test.ts`
   also returned nothing. It now proves against real PG16: two
   durable row; masked `reporter_email_masked` (and that the DDL `CHECK` actually rejects an unmasked
   value); hashed rate-limit bucket key with no raw IP/email; **write-once intake** — `app_runtime`
   cannot read the pre-tenant row back under any tenant context (`pretenant_intake` is INSERT-only);
   `503 DB_UNCONFIGURED` writes zero rows; CSRF/short/mismatched token → 403 writes zero rows; strict
   Zod rejection (unknown key, bad channel, raw mobile in free text, short subject) writes zero rows;
   honeypot rejection; `413 PAYLOAD_TOO_LARGE` at the 8 KiB cap; `429` + `Retry-After` with
   persisted-rows == accepted-attempts; and a clean audit sink. Wired into the `postgres16` job's
   owner-step loop in `.github/workflows/ci.yml` (named `publicIntakePg16.test.ts`, deliberately
   without the `v4` prefix, so `server/v4GateCiSplitGuard.test.ts`'s completeness rule stays honest —
   it needs both DSNs, so it runs where both exist).
2. **`server/v4ExternalMockContracts.test.ts` (new, 33 tests)** — the 5-tier offline vendor mock /
   contract suite (see §4). Closes every "gap to add next" item in
   `docs/LAYERED_INTEGRATION_VERIFICATION_MATRIX.md`.
3. **This triage document** + `T0-01`, which pins the 19-id set against drift.

## 4. Layer-2 contract findings (measured, not assumed)

`server/v4ExternalMockContracts.test.ts` asserted real behaviour and, in doing so, located three
gaps. Items 1 and 2 were **fixed in the follow-up commit** (`95a669e..`); item 3 remains a documented
boundary. Neither fix weakens an assertion: with the production patch reverted, exactly 4 tests fail
(`T2-04`, `T5-04`, `T2-06`, `T5-07`), and with it applied 33/33 pass — fail-before / pass-after.

1. **`redactSensitiveAdapterFields` key denylist missed common aliases — FIXED (`V4-REDACT-ALIAS`).**
   `aadhaar`, `uid`, `pan`, `pannumber` were dropped, but **`uidNumber` and `mobile` were not**, so
   the only thing protecting a DLT/eKYC payload was the value-level Aadhaar pattern (there is no
   standalone-10-digit-mobile pattern in the adapter scrubber). `SENSITIVE_FIELD_NAMES` now also
   carries `uidnumber`, `uidno`, `mobile`, `mobilenumber`, `mobno`, `msisdn`; because key
   normalisation lowercases and strips non-alphanumerics, that single list also covers `uid_number`,
   `UID Number`, `MobileNumber`, `MSISDN`. Proven by **`T2-06`**, which asserts both directions: the
   alias keys are gone *and* non-secret display fields (`name`, `maskedAttestation`, `maskedMobile`)
   survive — including inside nested objects and arrays — so the fix cannot be an over-broad wipe.
   `T2-04` was flipped from "gap confirmed" to "alias denylisted".
2. **URL-embedded tokens were not scrubbed — FIXED (`V4-REDACT-URL`).** A token inside
   `?token=…&mode=web` never reached the key denylist, so one logged invite/OAuth link leaked a live
   credential. `redactSensitiveAdapterFields` now applies `URL_SECRET_PARAM_PATTERN` to
   `token`, `access_token`, `refresh_token`, `id_token`, `client_secret`, `secret`, `api_key`,
   `otp`, `password`, `signature`, `auth` parameter values, replacing only the value with
   `[REDACTED]`. Proven by **`T5-07`**, which pins five transport shapes (invite link, OAuth
   callback, DLT query string, JSON-quoted `href`, refresh URL) and two guard rails: a benign query
   string (`?page=2&id=42&key=status&sort=asc`) is returned byte-identical, and the pre-existing
   `Bearer` scrubbing is unregressed. `T5-04`'s trap assertion became a positive guarantee.
3. **No EPFO/ESIC transport exists in the adapter registry**: `EPFO_ESIC_TRRN` is not one of the 9
   `EXTERNAL_ADAPTER_KEYS`; `T4-03` proves `invoke()` throws rather than minting a synthetic
   success/TRRN. The formatter independently refuses to fabricate a TRRN (`MISSING_REQUIRED_FIELD`,
   "never fabricate a placeholder TRRN").
4. **Cancellation-window boundary is vendor-side**: `server/v4GstInvoiceNumberingGuard.ts` enforces
   maker≠checker, MFA step-up freshness (`MFA_STEP_UP_MAX_AGE_SECONDS = 900`), a linked reversal credit
   note, and immutability after cancellation. The IRP's **24-hour** window is a NIC rule and stays in
   the live-only layer; `T3-03` proves a vendor rejection can never mutate our ledger and a cancelled
   invoice cannot be credited again.

## 5. Explicit non-claims

- **Zero rows promoted.** `INTEGRATION_PENDING` remains 19, `VERIFIED` remains `0 / 288`, and
  `src/navigation/manifest.ts` was not edited.
- **No live vendor was contacted.** Every mock is `127.0.0.1`; the suite asserts no non-mock
  credential exists in the process (`T0-02`) and that unconfigured rails make zero outbound calls
  (`T0-03`, `T3-05`, `T5-05`).
- **No assertion was weakened** to reach green; four initial failures were my *own* wrong expectations
  about shipped behaviour (formula cells are prefixed with `'`, not deleted; the guard `throw`s instead
  of returning a 409 body; `uidNumber` is not denylisted; a second credit note must continue the
  sequence) and each was corrected **toward** the real behaviour, with the gap recorded in §4.
- The 10 `INTEGRATION_PENDING`-adjacent rows already counted as `WIRED` (`worker.schedule.offers`,
  `buyer.approvals.pending-reports`, `admin.approvals.inbox`, etc.) were left untouched.


## 6. Promotion attempt: the 12 code-blocked rows are blocked by the repo's own anti-fabrication gates

A trial promotion was executed **in the working tree** (all 12 rows switched from `planned(...)` to
`wired(...)`, `verificationStatus` left `UNVERIFIED`, `VERIFIED` still `0 / 288`) and the full
contract/inventory battery was run against a **live PostgreSQL 16.16** server. Three independent
gates failed, and all three exist precisely to catch an unauthorized or fabricated `WIRED`:

| Gate | Verbatim failure |
|---|---|
| `scripts/check-wave-c-contracts.mjs:16` | `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: actual: 214, expected: 202` (hardcoded census `{WIRED: 202, INTEGRATION_PENDING: 19, STATIC_LOCAL: 24, NOT_AVAILABLE: 43}`) |
| `server/v4PromotionReadiness.test.ts` [V4-PROMO-01] *"...with zero fake WIRED promotions on live workspace"* (+ [V4-PROMO-02] CLI strict) | `Expected values to be strictly equal: 214 !== 202` |
| `server/v4IntegrationPendingMatrix.test.ts` (both tests) | `expected: 'INTEGRATION_PENDING'` / `actual: 'WIRED'` — the matrix enumerates the cohort and pins each id's label |

`scripts/print-hub-truth.mjs` moved as expected (`wired 202 -> 214`, `integrationPending 19 -> 7`,
`verified 0`, `stub 86 -> 74`), which confirms the change itself was mechanically consistent.

**Why I did not promote.** Making those three gates green would require editing their hardcoded
censuses (`202`/`19`) and their per-id label expectations. That is exactly the "weaken the gate to
fit the claim" move this audit exists to prevent, and the instruction was explicit: stop before
weakening and report the blocker. A legitimate promotion additionally needs two things this repo
does not yet have for these rows:

1. **`legacyTabId`**: `createWiredDestination` requires it (`src/navigation/manifest.ts:118-121`) and
   `GM25_CATALOG` supplies only `path` (`gm25Catalog.ts:28-37`), so every value would have to be
   invented — the trial used the destination id, which is fabrication, not evidence.
2. **Honest `capabilityStatus`**: `createWiredDestination` hardcodes `capabilityStatus: 'API_READY'`.
   That is true for 3 rows (`public.access.support`, `public.hotels.demo`, `worker.earnings.*` have
   mounted routes) and **false for the 7 remaining static-copy catalog rows**, which have no API by
   design. Declaring them `API_READY` to reach `WIRED` would be a fake claim.

Recommended (not performed) path: the owner refreshes the three censuses *in the same commit* as an
evidenced promotion, and `planned()` gains an explicit opt-out of the structural rule at
`manifest.ts:176` so `INTEGRATION_PENDING` stops being derived from catalog membership.

## 7. Measured corrections to this document (live PG16, `7e93817`)

Running `server/publicIntakePg16.test.ts` for the first time produced three measurements that
contradicted the assumptions written into it earlier — recorded here rather than quietly fixed:

- The rate-limit bucket key is **not** salt-prefixed. `buildPublicIntakeRateLimitKey`
  (`src/domain/gm25/gm25PublicIntakeContract.ts:224-242`) stores
  `rl:gm25:<destination>:<window>:<24-hex>` where the tail is
  `HMAC-SHA256(key=bucketSalt, "destination|window|ip|email")` and the window is
  `floor(nowMs / 900000)` (15 min). Observed row:
  `rl:gm25:public.contact.support:1998783:5e6c24e28c27574b62fd7a95`, `created_at_ms=1798904900171`.
  The per-run filter is therefore computed-HMAC matching, which is stronger than a prefix guess and
  also pins the salted-hash contract at rest (asserted in `D2`).
- Demo reference ids are prefixed **`demo_`**, not `dem_`.
- Email masking is **two-sided**: `banquet.bookings@marriott.example` -> `b***@m***.example`
  (local part *and* domain masked), not just the local part.
- Scope note: `publicHotelsDemoIntakeSchema` has **no phone field**, so the demo route's "masked
  phone" invariant is proven negatively — a raw Indian mobile in `venueName`/`shiftFocus` is refused
  before any write (`D6`) and cannot appear at rest (`D2`). No phone column was invented to make a
  prettier assertion.
