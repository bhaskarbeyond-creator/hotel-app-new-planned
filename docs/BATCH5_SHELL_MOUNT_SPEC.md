# Batch 5 Shell Mount Spec: 11 chunk-C `reports-exports` destinations

Status: **backend proof PASS (11/11) on live PostgreSQL 16.16 as `app_runtime`**. The shell mount is **not executed in this batch**. This document is the mount plan and the retirement checklist. No `src/views/`, `src/navigation/manifest.ts`, or `pendingBlueprints.ts` edits were made.

Branch: `arena/833a0a00-hotel-app-new-planned` (built on `492b4af`, which contains `95fc8f1`).
Note: the user's stated base `f3892c2` is a different e2e commit and is not an ancestor of this branch. Recorded in the final report.

## 1. Destinations and canonical binding

Canonical binding is `src/navigation/v4WiredChunkC.ts` (sliceId `036_`, `OWNED_BY_036`, `activeInChunkC: true`). Each destination mounts with `initialSection = <destinationId>`, which is the `reportKey` the panel reads from its prop.

| Destination | Surface | Panel file | Export | Mount prop (`reportKey`) | Batch-1 competitor (retire) |
|---|---|---|---|---|---|
| `admin.reports.fill-rate` | ADMIN | `src/components/V4AdminReportsPanel.tsx` | `V4AdminReportsPanel` | `initialSection` | `V4AdminReportingPanel` |
| `admin.reports.attendance-sla` | ADMIN | same | same | same | `V4AdminReportingPanel` |
| `admin.reports.dispute-ratios` | ADMIN | same | same | same | `V4AdminReportingPanel` |
| `admin.reports.scheduled-exports` | ADMIN | same | same | same | `V4AdminReportingPanel` |
| `admin.reports.board-pack` | ADMIN | same | same | same | `V4AdminReportingPanel` |
| `buyer.analytics.spend` | BUYER | `src/components/V4BuyerReportsPanel.tsx` | `V4BuyerReportsPanel` | `initialSection` | `V4BuyerAnalyticsPanel` |
| `buyer.analytics.role-mix` | BUYER | same | same | same | `V4BuyerAnalyticsPanel` |
| `buyer.analytics.overtime` | BUYER | same | same | same | `V4BuyerAnalyticsPanel` |
| `buyer.analytics.fill-speed` | BUYER | same | same | same | `V4BuyerAnalyticsPanel` |
| `buyer.analytics.exports` | BUYER | same | same | same | `V4BuyerAnalyticsPanel` |
| `buyer.agencies.scorecards` | BUYER | same | same | same | `V4BuyerPartnerOpsPanel` |

The `admin.reports.*` destinations use `V4AdminReportsPanel`. The `buyer.analytics.*` destinations and `buyer.agencies.scorecards` use `V4BuyerReportsPanel` via chunk C. The batch-1 panels are retirement candidates for these 11.

## 2. API calls the mounted panels make (verified by the proof)

| Call | Admin panel | Buyer panel | Proof check |
|---|---|---|---|
| `GET /api/v1/reports-exports/analytics?reportKey=&windowDays=` | yes | yes | C1, C2, C4, C5, C6 |
| `GET /api/v1/reports-exports/revisions?surface=&reportKey=` | yes | yes | LIFECYCLE_REVISION_READBACK |
| `POST /api/v1/reports-exports/revisions` | yes | yes | LIFECYCLE_REVISION_CREATE, C3 |
| `GET /api/v1/reports-exports/schedules?surface=ADMIN` | yes | no | LIFECYCLE_SCHEDULE_CREATE_READBACK |
| `POST /api/v1/reports-exports/schedules` | yes (ADMIN only) | no | LIFECYCLE_SCHEDULE_WRONG_ROLE_403 |
| `GET /api/v1/reports-exports/jobs?surface=` | yes | yes | LIFECYCLE_JOB_READBACK |
| `POST /api/v1/reports-exports/jobs` | yes | yes | LIFECYCLE_JOB_CREATE_NONEMPTY, C3 |
| `GET /api/v1/reports-exports/download?jobId=` (CSV) | yes | yes | LIFECYCLE_DOWNLOAD_CSV_HAS_OWN_ROWS, C5 |

Every write sends `X-CSRF-Token` from `buildCookieRequestHeaders` (`src/domain/productApiClient.ts`). A POST without it returns 403.

## 3. Proof results (`engineering/blueprints/batch5-reports-proof.json`)

Run: PostgreSQL 16.16, `app_runtime` (NOBYPASSRLS, non-superuser), HTTP through `createAtithiOpsServer`. 15 tests, 15 pass, 0 skipped, 0 vacuous.

| Destination | Verdict | C1 401 | C2 wrong-role 403 | C3 CSRF / method | C4 computed + reportKey | C5 tenant isolation + write 404 | C6 no secret/PII | C7 |
|---|---|---|---|---|---|---|---|---|
| `admin.reports.fill-rate` | ADMIN | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `admin.reports.attendance-sla` | ADMIN | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `admin.reports.dispute-ratios` | ADMIN | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `admin.reports.scheduled-exports` | ADMIN | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `admin.reports.board-pack` | ADMIN | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `buyer.analytics.spend` | BUYER | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `buyer.analytics.role-mix` | BUYER | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `buyer.analytics.overtime` | BUYER | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `buyer.analytics.fill-speed` | BUYER | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `buyer.analytics.exports` | BUYER | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |
| `buyer.agencies.scorecards` | BUYER | PASS | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | N/A |

C7 is N/A for every destination. The worker-fee rule applies only to WORKER surfaces.

Vacuity guard: a PASS requires tenant-A and tenant-B rows to be visible to their own tenants (`markerFoundA` and `markerFoundB`). All 11 have both.

Mutation checks:
- Leak detector: a real clean tenant-B body passes. The same body with an injected tenant-A `roleTag` is flagged. This shows the detector is sensitive.
- RLS on `report_source_events`: RLS is enabled and forced. As `app_runtime` from a tenant-B session, a query with no tenant predicate returns 0 tenant-A rows. A query that explicitly targets tenant-A's `tenant_id` also returns 0, and so does a `tenant_id`-only query. Tenant-A's own session still sees its rows (control). This shows RLS holds even when the app predicate is removed or wrong.

Seed method: real cohort rows written through `POST /api/v1/reports-exports/source-events` (ADMIN, CSRF, k≥5). Each row carries both a metric (numerator and denominator) and `amountPaise`, because `VISIBLE` requires both to be known.

## 4. Product finding B5-F1 (blocks reliable BUYER scoping)

`containsCohortKeyPii` (`server/v4ReportPrivacy.ts`) rejects cohort keys that embed a random v4 property UUID as `prop:<uuid>`. The digit-run rule fires on the hyphens inside the UUID. Measured on 2000 random UUIDs: **755 rejected** (about 38%) with `NOTES_CONTAIN_PII`. The buyer ownership tag must carry the full hyphenated UUID, so a rejected property cannot ingest buyer-scoped cohort rows.

The proof does **not** weaken the screener. It re-draws the isolated tenant fixture until both tenants' property UUIDs are accepted. The rejected draws are recorded in the JSON (`productFinding.screenerRejectedDraws`). A product fix is needed: screen the structured `prop:`/`agency:` tag separately from free text. That fix is out of scope for this batch.

## 5. Open decisions (unchanged)

- F1 governance rebinding: owner decision, carried from Turn 14.
- The 11 batch-1 vs chunk-C mismatches: chunk C recommended (this spec assumes it).
- B5-F1 screener fix: needs a product decision before buyer property scoping is relied on in production.

## 6. Mount steps (to execute in a later batch, after owner approval)

1. In `src/navigation/v4WiredChunkC.ts`: keep the 11 `adminReportBinding` / `buyerReportBinding` entries as canonical. No change needed.
2. In the shell: mount `V4AdminReportsPanel` for the 5 `admin.reports.*` destinations and `V4BuyerReportsPanel` for the 6 buyer destinations, passing `initialSection = destinationId` so the panel requests the right `reportKey`.
3. Remove the 11 ids from `src/navigation/v4FinalBatch1.ts`:
   - `V4_FINAL_BATCH1_ADMIN_DESTINATIONS`: the 5 `admin.reports.*` entries.
   - `V4_FINAL_BATCH1_BUYER_DESTINATIONS`: the 5 `buyer.analytics.*` entries and `buyer.agencies.scorecards`.
   - Update `V4_FINAL_BATCH1_COUNTS`, `V4_FINAL_BATCH1_DESTINATIONS`, and the batch-1 route/panel map in `engineering/blueprints/batch1-route-panel-map.ts`.
   - Keep `server/v4FinalAdminOpsApi.ts` and `server/v4FinalBuyerOpsApi.ts` in place until their other destinations are retired.
4. `src/navigation/v4WiredChunkA.ts`: the 11 ids are already in `V4_CHUNK_A_EXCLUDED_036_IDS` as a guard list. Keep that list as the exclusion. Do not add bindings for these 11.
5. Re-run `server/v4Batch5ReportsProof.pg16.test.ts` and the gates after the shell mount.

Not changed in this batch: `src/views/`, `src/navigation/manifest.ts`, `pendingBlueprints.ts`, `ci.yml`, `e2e/`, `src/i18n/`, `ui-kit/`, `package-lock.json`, `metadata.json`, `db/migrations/`.
