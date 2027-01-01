# AtithiOps V4 — `NOT_AVAILABLE → INTEGRATION_PENDING` Manifest Promotion Runbook

> **Scope & Honesty Principle:** Never flip any destination directly to `WIRED` or `VERIFIED`. Every entry promoted in this batch transitions strictly `NOT_AVAILABLE → INTEGRATION_PENDING` while staying `verificationStatus: 'UNVERIFIED'`, hidden from live production navigation rails (`API_READY + WIRED` only) until end-to-end PG16 + Playwright verification evidence is attached.

---

## 1. Mandatory Pre-Conditions (Zero Exceptions)

All **four** gate signals below must be verified green simultaneously before executing the batch flip:

| Gate Signal | Required Value | Source of Truth |
| :--- | :--- | :--- |
| `remoteCi3of3` | `true` (`3/3 GREEN`) | GitHub Actions `verify`, `postgres16`, and `e2e` jobs on `origin/audit/v4-isolated-slices` |
| `staticP0` | `0` | Static taint & secrets check (`prod P0 = 0`) |
| `staticP1` | `0` | Static security audit (`prod P1 = 0`) |
| `pg16Suites54` | `true` (`54/54` / `155/155` PG16 bindings) | Live PostgreSQL 16 integration run with `FORCE RLS` verified on every `tenant_id` table |

In addition, **ChatGPT #1 Wave C polishing** must have narrowed the pre-Wave-C `216` `NOT_AVAILABLE` set down to the exact **`155`** bound `NOT_AVAILABLE` cohort (zero duplicate IDs, zero `legacyTabId`/`evidenceRef` leaks).

---

## 2. Step-by-Step Dry-Run & Promotion Execution

### Step 1 — Run Fail-Closed Dry-Run Verifier
Invoke `runManifestPromotionDryRun(...)` in `server/v4ManifestPromotionDryRun.ts` against `src/navigation/manifest.ts` and the verified PG16 binding registry:

1. Confirm `report.verdict === 'READY_TO_PROMOTE'` and `report.eligible === true`.
2. Confirm `report.counts.notAvailableCount === 155`, `report.counts.boundNotAvailableCount === 155`, and `report.counts.rlsVerifiedBindingCount === 155`.
3. Inspect `renderPromotionDiffJson(report)` and record `diffPreview.diffDigestSha256` and `reportDigestSha256`.
4. **If `report.verdict === 'HOLD'`:** Stop immediately. Fix every listed `report.blockers` item (`REMOTE_CI_NOT_GREEN`, `STATIC_P0_BLOCKER`, `NOT_AVAILABLE_COUNT_MISMATCH`, `MISSING_PG16_BINDING`, `UNVERIFIED_PG16_RLS_BINDING`, etc.).

### Step 2 — Apply Exact Diff to `src/navigation/manifest.ts`
Using the `155` entries inside `report.diffPreview.transitions`:
- Update `deliveryStatus` from `'NOT_AVAILABLE'` to `'INTEGRATION_PENDING'`.
- Leave `verificationStatus: 'UNVERIFIED'`, `legacyTabId: undefined`, and `evidenceRef: undefined` untouched.
- Leave all `72+` live `WIRED` destinations and `engineering/blueprints/pendingBlueprints.ts` invariants compliant with `BP-01..BP-07`.

### Step 3 — Re-Verify Build, Blueprints, and Tests
Run the full local gate sequence immediately after editing `src/navigation/manifest.ts`:

```bash
npx tsc --noEmit
npm run build
node scripts/check-pending-blueprints.mjs
node --import tsx --test src/navigation/manifest.test.ts server/v4ManifestPromotionDryRun.test.ts
```

Verify:
1. `NAVIGATION_MANIFEST` total destination count stays `288`.
2. `getVisibleRailModules(...)` continues returning **zero** `INTEGRATION_PENDING` or `NOT_AVAILABLE` entries.
3. `dist/index.html` and `dist/sw.js` remain clean of blueprint metadata (`BP-04`, `BP-06`, `BP-07`).

### Step 4 — Commit & Re-Certify Remote CI
Commit only the verified manifest update, push to `origin/audit/v4-isolated-slices`, confirm GitHub Actions returns `3/3 GREEN`, and update `v4AuditBundleExporter.ts` certification receipt.
