# STATIC_LOCAL 24 — Component & Staticness Audit (read-only)

**Scope:** every `deliveryStatus === 'STATIC_LOCAL'` destination in `src/navigation/manifest.ts`.
**Census:** **24** = WORKER 4 + PUBLIC 20. Machine-enumerated, not hand-listed:

```bash
npx tsx -e "import {NAVIGATION_MANIFEST} from './src/navigation/manifest';
for (const m of NAVIGATION_MANIFEST) for (const d of m.destinations)
  if (d.deliveryStatus==='STATIC_LOCAL') console.log(m.surface, d.id);"
# -> 24 rows; WORKER 4 | PUBLIC 20
```

All 24 carry `capabilityStatus: 'PLANNED_BACKEND'`, `verificationStatus: 'UNVERIFIED'`, and are
marked `COMING_SOON` in `src/navigation/pendingPublicCopy.ts`. **Nothing is promoted here.**

## 1. What "STATIC_LOCAL" means in this repo

`STATIC_LOCAL` is assigned in `src/navigation/manifest.ts` (`planned()`) when the id is in
`WAVE_C_STATIC_IDS` and is not a GM25 `INTEGRATION_PENDING` entry. All **24/24** ids have a signed
**Wave C content contract** in `src/navigation/waveC/registry.ts` (181 entries) of the shape:

```json
{"id":"public.pricing.gst","surface":"PUBLIC","shell":"content","phase":"C0","fields":[],
 "approvalRef":"PENDING_LEGAL_COPY_REVIEW","contentHash":"303e6881…","signature":"id+Ti0Rv…"}
```

`fields: []` is the machine-readable statement that the contract carries **no data payload** — only
copy (5 locales: `src/i18n/waveC.{en,te,hi,ta,kn}.ts`, plus the inline 5-locale catalogue in
`src/i18n/v4PublicCopy.ts`) bound by `contentHash` + `signature`.
**`approvalRef: PENDING_LEGAL_COPY_REVIEW` on all 24 — none is legal-approved yet.**

## 2. Verdicts

| Verdict | Count | Meaning |
|---|---:|---|
| `STATIC-BY-DESIGN` | 14 | Editorial/marketing/legal copy rendered with **zero** network access. Backend wiring is *not* wanted. |
| `HYBRID` | 4 | The destination is a static guide section, but its **host panel is live-backed** (`fetch` to `/api/v1/final-ops/worker/*`). Not static in the data sense. |
| `NEEDS-WIRING` | 6 | Copy-only today, but the subject is live data (pricing, directories, settlement figures) that the existing `/api/v1/public/catalog` surface already serves for other ids. |

| Hardcoded-literal scan (all 24 + their 3 host panels + copy files) | Result |
|---|---|
| UTR-shaped literals (`UTR[A-Z0-9_]{3,}`) | **0** |
| Non-zero currency amounts (`₹` + digits) | **0** — only the `₹0` worker-fee guarantee |
| Percentage metrics (`\d%`) | **0** |

The `₹0` strings are **not** placeholders: `src/i18n/v4PublicCopy.ts` (`proofNote`) states
*"Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this
sandbox."* — a product invariant plus an honest sandbox disclosure.

## 3. WORKER — 4

| id | Component file | Network / fetch / API | Hardcoded currency / UTR / metric | Verdict |
|---|---|---|---|---|
| `worker.shift.reporting` | `src/components/V4WorkerShiftOpsPanel.tsx` (declared `src/navigation/v4FinalBatch3.ts:67`, section `reporting`) | **YES** — 2 `fetch` → `/api/v1/final-ops/worker/shift-ops`, `…shift-ops?limit=25` | none (no UTR, no non-zero ₹, no %) | `HYBRID` — live-backed panel, static guide section; **no shell route for this id** |
| `worker.scan.tips` | `src/components/V4WorkerScanOpsPanel.tsx` (`v4FinalBatch3.ts:168`, section `tips`) | **YES** — 3 `fetch` → `shift-ops`, `shift-ops?limit=25`, `/api/v1/final-ops/worker/support-tickets` | none | `HYBRID` — same panel is live-backed; **no shell route for this id** |
| `worker.safety.guidelines` | `src/components/V4WorkerSafetyGuidePanel.tsx` (`v4FinalBatch3.ts:284`, section `guidelines`) | **YES** — 3 `fetch` → `/api/v1/final-ops/worker/availability`, `…/qualifications`, `…/support-tickets` | none; static copy only ("Dial 112 Emergency (India)", ₹0 pledge) | `HYBRID` — **no shell route for this id** |
| `worker.safety.respect` | `src/components/V4WorkerSafetyGuidePanel.tsx` (`v4FinalBatch3.ts:295`, section `respect`) | **YES** — same 3 endpoints as above | none | `HYBRID` — **no shell route for this id** |

**Finding (manifest accuracy).** All four WORKER ids have **0 references** in
`src/views/ProductShellView.tsx`, whose route table mounts the *same* three panels under different
ids (`worker.scan.offline-queue|receipts|fallback|history`, `worker.shift.summary`, …) with an
`initialSection=` slug. So these four are **declared and panel-backed but not routed**: the missing
piece is one route entry each, not backend code. `STATIC_LOCAL` is honest about the *surface*
(marketing/guide copy) but understates that the host panel is live.

## 4. PUBLIC — 20

All 20 render through **`src/views/V4PublicDestinationPage.tsx`**, which resolves strictly by
`destinationId`/`slug` against `V4_PUBLIC_DESTINATIONS` (`src/i18n/v4PublicCopy.ts`, 33 entries;
**20/20 of these ids are present, 0 catalog gaps**). That page has **0 `fetch`, 0 `/api/`**
references — as does `src/views/V4PublicLandingPage.tsx`. (`src/components/gm25/Gm25PublicRoute.tsx`
*does* call the network, but only for `public.hotels.demo`, `public.access.support` and
`/api/v1/public/csrf` — **none** of which is in this set.)

| id | Component file | Network / fetch / API | Hardcoded currency / UTR / metric | Verdict |
|---|---|---|---|---|
| `public.overview.how-it-works` | `src/views/V4PublicDestinationPage.tsx` (via `v4PublicCopy.ts`, slug `/how-it-works`, cta `/buyer`) | none | none (₹0 fee copy only) | `STATIC-BY-DESIGN` |
| `public.overview.roles` | same page (`/roles`, cta `/login`) | none | none | `STATIC-BY-DESIGN` |
| `public.hotels.qr-gate` | same page (`/hotels/qr-gate`, cta `/buyer`) | none | none | `STATIC-BY-DESIGN` |
| `public.hotels.reconciliation` | same page (`/hotels/reconciliation`, cta `/buyer`) | none | none | `STATIC-BY-DESIGN` |
| `public.hotels.chains` | same page (`/hotels/chains`, cta `/buyer`) | none | none | `NEEDS-WIRING` — hotel/chain directory data |
| `public.agencies.csv` | same page (`/agencies/csv`, cta `/agency`) | none | none | `NEEDS-WIRING` — agency directory export |
| `public.agencies.replacements` | same page (`/agencies/replacements`, cta `/agency`) | none | none | `NEEDS-WIRING` — replacement figures |
| `public.agencies.settlements` | same page (`/agencies/settlements`, cta `/agency`) | none | none | `NEEDS-WIRING` — settlement figures |
| `public.workers.overview` | same page (`/workers`, cta `/worker`) **+** `src/views/V4PublicLandingPage.tsx` | none | none | `STATIC-BY-DESIGN` |
| `public.workers.safety` | same page (`/workers/safety`, cta `/worker`) | none | none | `STATIC-BY-DESIGN` |
| `public.workers.appeals` | same page (`/workers/appeals`, cta `/worker`) | none | none | `STATIC-BY-DESIGN` |
| `public.workers.privacy` | same page (`/workers/privacy`, cta `/worker`) | none | none | `STATIC-BY-DESIGN` |
| `public.workers.guides` | same page (`/workers/guides`, cta `/worker`) | none | none | `STATIC-BY-DESIGN` |
| `public.security.dpdp` | same page (`/security/dpdp`, cta `/worker`) | none | none | `STATIC-BY-DESIGN` (legal copy; sign-off pending) |
| `public.security.disclosures` | same page (`/security/disclosures`, cta `/login`) | none | none | `STATIC-BY-DESIGN` (legal copy; sign-off pending) |
| `public.security.terms` | same page (`/security/terms`, cta `/login`) | none | none | `STATIC-BY-DESIGN` (legal copy; sign-off pending) |
| `public.pricing.gst` | same page (`/pricing/gst`, cta `/buyer`) | none | none | `NEEDS-WIRING` — tax/pricing data |
| `public.pricing.enterprise` | same page (`/pricing/enterprise`, cta `/buyer`) | none | none | `NEEDS-WIRING` — pricing tiers |
| `public.pricing.faq` | same page (`/pricing/faq`, cta `/buyer`) | none | none | `STATIC-BY-DESIGN` |
| `public.access.sign-in` | same page (`/login`, cta `/login`) | none | none | `STATIC-BY-DESIGN` (auth entry is live elsewhere) |

## 5. Notes

- **Existing backend that could back the 6 `NEEDS-WIRING` ids:** the server already exposes
  `/api/v1/public/catalog[/<id>]` for **9** ids (`public.overview.home`, `public.overview.cities`,
  `public.overview.zero-fee`, `public.hotels.overview`, `public.hotels.demo`,
  `public.agencies.overview`, `public.security.architecture`, `public.security.audit`,
  `public.pricing.overview`) — the **intersection with these 24 is empty**, so wiring the 6 would
  extend the existing catalog surface, not invent a new one.
- **Legal gate:** all 24 contracts carry `approvalRef: PENDING_LEGAL_COPY_REVIEW`. Even the
  14 static-by-design pages are not legal-approved; publishing copy is a legal decision, not a
  code change.
- **No fake data anywhere:** 0 UTR literals, 0 non-zero amounts, 0 percentage metrics — the audit
  found no placeholder payload masquerading as a live figure.
- **Read-only:** `src/navigation/manifest.ts`, `scripts/check-ui-rollout-gates.mjs` and every
  protected blob are untouched; no destination was promoted and the 288-destination metric is
  unchanged (`VERIFIED = 0/288`).
