# Batch 6 pre-flight audit — the 10 `INTEGRATION_PENDING` destinations

Status: **audit only**. Nothing in this file promotes, mounts or verifies anything. Every number below was
measured in this workspace against `origin/audit/v4-isolated-slices@a566f9a` (merged as `a566f9a` into
`arena/a038cbc4-hotel-app-new-planned`), by importing the real `src/navigation/manifest.ts`, the real
`src/navigation/v4WiredChunkC.ts`, the real panel sources, upstream's own regenerated candidate audit
(`engineering/blueprints/batch3-candidates.json`), and live PG16.16 catalogue queries. Where a claim could not be
measured it is labelled *unmeasured*.

Baseline at audit time (all measured, not copied from commit messages): 288 destinations,
`WIRED 153 / INTEGRATION_PENDING 27 / NOT_AVAILABLE 82 / STATIC_LOCAL 26`, **VERIFIED 0**, and
**81** rows satisfying the promotion signature `legacyTabId === dest.id` (Batch 1 32 + Batch 2 14 + Batch 3 35).

## 1. Destination-by-destination facts

| Destination | Surface / group | Rail label | `deliveryStatus` | `capabilityStatus` | `verificationStatus` | `legacyTabId` |
| --- | --- | --- | --- | --- | --- | --- |
| `admin.compliance.vendor-docs` | ADMIN / Trust & Compliance | Agency Statutory Docs | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |
| `agency.vault.pf-esic` | AGENCY / Compliance & Payouts | PF & ESIC Proof | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |
| `agency.vault.licences` | AGENCY / Compliance & Payouts | Labour Licences | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |
| `agency.vault.insurance` | AGENCY / Compliance & Payouts | Liability Cover | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |
| `buyer.compliance.records` | BUYER / Finance & Issues | Compliance Pack | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |
| `buyer.compliance.muster-archive` | BUYER / Finance & Issues | Muster Archive | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |
| `worker.scan.offline-queue` | WORKER / Work | Offline Retry Queue | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |
| `worker.scan.receipts` | WORKER / Work | Scan Receipts | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |
| `worker.scan.fallback` | WORKER / Work | Manual Help Desk | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |
| `worker.scan.history` | WORKER / Work | Recent Scans | INTEGRATION_PENDING | PLANNED_BACKEND | UNVERIFIED | **absent** |

Role split for the batch: **ADMIN 1 / AGENCY 3 / BUYER 2 / WORKER 4** (this is the first batch since Batch 1 to
touch WORKER, so the WORKER rail goes 3 → 7 and the promoted cohort 81 → 91 if it ships).

Label safety: each of the 10 labels is **globally unique across all 288 manifest rows** (verified by exact-string
search, not just against the 81 promoted ones), so name-based rail lookups stay unambiguous and the 91-wide
label-uniqueness guard the batch specs depend on can pass.

## 2. Panel-by-panel facts

| Panel | File | Export | Props (verbatim shape) | Destination discriminator | Tab/section vocabulary | `dark:*` | `h-11` / `min-h-11` | sub-44px heights |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `V4AdminComplianceDeskPanel` | `src/components/V4AdminComplianceDeskPanel.tsx` (511 lines) | `export function V4AdminComplianceDeskPanel` (`:162`) | `{ user, onSessionExpired, activeDestinationId }` | **`activeDestinationId`** | `DESTINATIONS` const (`:21`) includes `admin.compliance.vendor-docs` ✓ (fallback default `admin.compliance.retention`) | 0 | 6 / 6 | none |
| `V4AgencyOnboardingOpsPanel` | `src/components/V4AgencyOnboardingOpsPanel.tsx` (590 lines) | `export function V4AgencyOnboardingOpsPanel` (`:201`) | `{ authToken, authUser, initialTab = 'agreements', allowedTabs, onCurrentSessionRevoked }` | **`initialTab`** + `allowedTabs` | `V4AgencyOnboardingTab` (`:63`) = `agreements｜service-cities｜go-live｜licences｜pf-esic｜insurance｜audits` → all three vault tabs exist ✓ | 0 | 7 / 7 | none |
| `V4BuyerComplianceDeskPanel` | `src/components/V4BuyerComplianceDeskPanel.tsx` (346 lines) | `export function V4BuyerComplianceDeskPanel` (`:110`) | `{ user, onSessionExpired, activeDestinationId, propertyId }` | **`activeDestinationId`** | `DESTINATIONS` (`:19`) = `['buyer.compliance.records','buyer.compliance.muster-archive']` — exactly the two candidates ✓ | 0 | 3 / 3 | none |
| `V4WorkerScanOpsPanel` | `src/components/V4WorkerScanOpsPanel.tsx` (494 lines) | `export function V4WorkerScanOpsPanel` (`:181`) | `{ authToken?, authUser?, initialSection?, pendingOfflineCount? }` (`:30-35`) | **`initialSection`** (NOT `initialTab`, NOT `activeDestinationId`) | `WorkerScanOpsSection` (`:23`) = `offline-queue｜receipts｜fallback｜history｜tips` → all four candidates exist ✓ | 0 | 6 / 6 | none |

Endpoints the panels actually call (grep of the panel sources, i.e. what a mount would exercise):

- `V4AdminComplianceDeskPanel` → `/api/v1/final-ops/admin/compliance/propose`, `/api/v1/final-ops/admin/compliance/commit`
- `V4AgencyOnboardingOpsPanel` → `/api/v1/final-ops/agency/events` (already used by Batch 2's `agency.home.*` mounts)
- `V4BuyerComplianceDeskPanel` → `/api/v1/final-ops/buyer/venue-rules`
- `V4WorkerScanOpsPanel` → `/api/v1/final-ops/worker/shift-ops`, `/api/v1/final-ops/worker/support-tickets`

## 3. Four gaps that currently block Batch 6 — all measured, none speculative

1. **`legacyTabId` is absent on all 10 rows.** The promotion signature the shell, the manifest and every
   `[V4-B*M]` guard use is `dest.legacyTabId === dest.id`. Today none of the 10 has *any* `legacyTabId`, so none
   can enter `BATCH6_MOUNTS` without a `src/navigation/manifest.ts` change that adds `legacyTabId: <own id>`.
2. **`capabilityStatus` is `PLANNED_BACKEND`, not `API_READY`.** `getVisibleRailModules()`
   (`src/navigation/selectors.ts:29`) is fail-closed on `capabilityStatus === 'API_READY' && deliveryStatus ===
   'WIRED'`, so even a perfect mount map would render zero tabs. Promotion must flip both fields, exactly as
   Batches 1-3 did; flipping `capabilityStatus` without the endpoint being live would be a false claim.
3. **`V4WorkerScanOpsPanel` has no `onCurrentSessionRevoked` prop and uses `initialSection`.** The existing mount
   idiom for token-style panels is
   `render: ({ user, token, onCurrentSessionRevoked }) => <Lazy…Panel authToken={token} authUser={user} onCurrentSessionRevoked={…} initialTab="…" />`
   (e.g. `ProductShellView.tsx:282`). Passing `onCurrentSessionRevoked` to `V4WorkerScanOpsPanel` is a TypeScript
   excess-property error, and the current contract rules (`[V4-B1M-06]`, `[V4-B2M-06]`, `[V4-B3M-06]`) accept only
   `activeDestinationId` or `initialTab` as the discriminator. So Batch 6 needs *either* the panel to gain the
   revoke callback, *or* the guards extended to accept `initialSection` as a destination-specific discriminator —
   the latter is the honest option only if the mount passes a value equal to the destination's last segment.
4. **All 10 are already REJECTED by upstream's own candidate auditor.** From
   `engineering/blueprints/batch3-candidates.json` (`counts.rejected = 109`), measured by id:

   - 6 × `NOT_LIVE_FORCE_RLS:atithi_product_v1.compliance_reviews`
     (`admin.compliance.vendor-docs`, `agency.vault.{pf-esic,licences,insurance}`,
     `buyer.compliance.{records,muster-archive}`); the two `buyer.compliance.*` rows additionally carry
     `NO_REAL_SEED_WRITE_ROUTE:/api/v1/final-ops/buyer/compliance`.
   - 4 × `NO_DECLARED_ENDPOINT` + `NO_REAL_SEED_WRITE_ROUTE:no-endpoint` (all `worker.scan.*`).

   `compliance_reviews` is one of the four canonical blueprint names **deliberately not created** — recorded in
   `server/v4BlueprintReuseMappingGuard.test.ts:10-16` and enforced by `[V4-BPM-T10]`, which fails if the name
   appears in any migration or exists in the live catalogue. Verified live: `atithi_product_v1.compliance_reviews`
   exists in **neither** local PG16 cluster (`atithi_ci`, `atithi_live_ci`; 0 rows in `information_schema.tables`
   for any schema), and no `db/migrations/*.sql` creates it — while `db/migrations/025_v4_08s4_compliance_reviews.sql`
   creates the real carrier `atithi_product_v1.agency_compliance_doc_reviews` (exists, live). So the six
   `reuseTables` entries naming `atithi_product_v1.compliance_reviews` point at a remapped name and cannot produce
   a non-vacuous RLS proof until they are rewritten to the per-subject tables
   (`agency_compliance_doc_reviews`, `worker_kyc_docs`, `specialist_licences`) or a reviewed migration adds the
   canonical table. The `NO_DECLARED_ENDPOINT` rejections come from
   `engineering/blueprints/regen-batch3-candidates.ts:111`, which reads declared bindings from
   `engineering/blueprints/batch1-route-panel-map.ts` — that file contains only **3** `endpoint:` declarations and
   **zero** entries for any of these 10 ids.

## 4. What a shippable Batch 6 mount table looks like

The shell-side change is mechanical and small; the blockers in §3 are all outside `src/views/`. Given the panel
signatures in §2, `BATCH6_MOUNTS` entries would take this form (illustrative, **not applied** — `src/views/` is
read-only for this workstream):

```tsx
const BATCH6_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['admin.compliance.vendor-docs', { role: 'ADMIN', render: ({ user, onSessionExpired }) =>
    <LazyV4AdminComplianceDeskPanel user={user} onSessionExpired={onSessionExpired} activeDestinationId="admin.compliance.vendor-docs" /> }],
  ['agency.vault.pf-esic', { role: 'AGENCY', render: ({ user, token, onCurrentSessionRevoked }) =>
    <LazyV4AgencyOnboardingOpsPanel authToken={token} authUser={user} onCurrentSessionRevoked={onCurrentSessionRevoked}
      allowedTabs={BATCH6_AGENCY_VAULT_TABS} initialTab="pf-esic" /> }],
  // …agency.vault.licences, agency.vault.insurance (same panel, same allowlist)
  ['buyer.compliance.records', { role: 'BUYER', render: ({ user, onSessionExpired }) =>
    <LazyV4BuyerComplianceDeskPanel user={user} onSessionExpired={onSessionExpired}
      activeDestinationId="buyer.compliance.records" propertyId={user.propertyId ?? null} /> }],
  // …buyer.compliance.muster-archive (same panel)
  ['worker.scan.offline-queue', { role: 'WORKER', render: ({ user, token }) =>
    <LazyV4WorkerScanOpsPanel authToken={token} authUser={user} initialSection="offline-queue" /> }],
  // …worker.scan.receipts / .fallback / .history (same panel; NO onCurrentSessionRevoked — see §3.3)
]);
```

Plus, mirroring Batches 1-3 exactly: `batch6RailItems` gated on `standalone && user` with the
`dest.legacyTabId === dest.id && BATCH6_MOUNTS.get(dest.id)?.role === user.role` predicate, a fifth list in
`const railItems = [...]`, a `batch6Mount` lookup, and a `<div data-testid="batch6-live-destination"
data-destination-id={effectiveNavId} …>` wrapper carrying the same overflow/44px class contract as Batch 3's.

`BATCH6_AGENCY_VAULT_TABS` must be `['pf-esic','licences','insurance']`; if it is reused from
`V4AgencyOnboardingTab`, the allowlist-closure rule (`[V4-B*M-06]`'s "every allowed tab is a promoted destination")
requires `agency.onboarding.agreements`-style rows in the same promoted set, which they already are from Batch 3.

## 5. CI plan so Batch 6 can ship without re-deriving the harness rules

1. `server/v4Batch6MountContract.test.ts` `[V4-B6M-01..10]` — copy Batch 3's structure and re-pin:
   32 + 14 + 35 + 10 = **91** disjoint promoted rows; census `WIRED 163/288 = 56.60%` (Batch 6 alone),
   `INTEGRATION_PENDING 17`, `NOT_AVAILABLE 82`, `VERIFIED 0`; rail `ADMIN 18 / BUYER 32 / AGENCY 34 / WORKER 7`;
   zero `dark:*`, `>=44px` on the 4 panels; 91-wide label uniqueness; and the discriminator rule **extended** to
   accept `initialSection` (see §3.3) without dropping the "must be destination-specific" requirement.
2. `e2e/v4Batch6WiredMount.spec.ts` — same 15-test shape as the Batch 3 spec (exact `data-destination-id`, no
   sibling region, 1280 + 375 overflow, `boundingBox` touch targets, zero `pageerror`/console error,
   intercepted-call honesty, unknown-id negative), and the same honest disclosure that it proves the shell only.
3. `.github/workflows/ci.yml`: a fourth `- name: Run Batch 6 shell mount click-through (built dist/)` step with a
   literal `run: npx playwright test e2e/v4Batch6WiredMount.spec.ts` line. `[V4-LIVE-E2E-13]` then re-pins
   `onDisk.length === 36`, `uncovered = []`, `devSteps.length === 3` and the mount-step count to **4**; those
   three pins are what turn "added a file nobody runs" into a red build.
4. Keep `server/v4Batch6*.pg16.test.ts` in the GATE-A `app_runtime` pass (`ci.yml:748`) and out of the GATE-B
   owner pass (`ci.yml:778-782`) exactly as Batches 1-5 are, so proofs are not double-run.
5. If Batch 4 (+6) and Batch 5 (+11) ship their own mount maps first, the same partition math becomes
   32 + 14 + 35 + 6 + 11 + 10 = **108** and `WIRED 180/288 = 62.50%`. Note the arithmetic caveat: Batch 4's 6 and
   Batch 5's 11 are currently **data-proven only** — `grep -c "BATCH4_MOUNTS\|BATCH5_MOUNTS"
   src/views/ProductShellView.tsx` is **0**, so they contribute 0 to the shell-promoted count today. Reaching 180
   requires mount maps for those two batches as well, not just the promotions.

## 6. What this audit does NOT claim

- It does not promote anything: `WIRED` stays 153, `INTEGRATION_PENDING` stays 27, and `VERIFIED` stays **0**.
- It does not certify the 6 `reuseTables → compliance_reviews` mappings as provable; §3.4 states the measured
  reason upstream's own auditor rejects them today.
- It does not run a browser: Chromium cannot be installed in this sandbox, so the mount behaviour of these 10
  destinations is unverified here and will remain so until CI runs the Batch 6 spec.
- Two local gate observations, recorded rather than fixed, because both are outside this workstream's write
  scope: `scripts/check-remaining038.mjs` reports `EXT038-01: Expected 38 binding IDs, got 37` **already at HEAD
  with my changes stashed** (pre-existing, and that script is not referenced anywhere in `ci.yml`), and
  `src/navigation/manifest.ts` / `engineering/blueprints/` / `scripts/check-ui-rollout-gates.mjs` are
  read-only here by standing instruction.
