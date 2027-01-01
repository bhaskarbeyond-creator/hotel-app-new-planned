# AtithiOps V4 — Wave C Alignment Brief (`15:01 IST` Sync Template)

> **Handoff Notice:** Replace `[COMMIT_SHA]` and verify CI run links against `origin/audit/v4-isolated-slices` before posting. Any check marked **[PENDING CI / SNAPSHOT]** reflects deltas observed in the local build environment where live PostgreSQL 16 and Git history are not attached.

---

## 1. Branch & Release Posture Header

| Field | Status / Value |
| :--- | :--- |
| **Target Branch** | `origin/audit/v4-isolated-slices` @ `[COMMIT_SHA]` |
| **Security Findings (Prod Path)** | Target `P0 = 0 / P1 = 0` *(verify `v4StaticSecurityAudit` / `check-secrets` green on `[COMMIT_SHA]`)* |
| **Monetary & Fee Invariants** | Strict `BigInt` paise (`> Number.MAX_SAFE_INTEGER` verified); permanent `₹0` worker fee; no worker wallet; direct bank DBT |
| **UI Theme & Language Status** | Light Mode only (zero `dark:` utility classes), WCAG 2.1 AA landmarks, `en/te/hi` live (`ta/kn` tracked for pre-prod authoring) |

---

## 2. Completed Wave C & V4 Integration Packs Ready for Branch Merge

1. **Pending & Public Route Matrix (`31/31` target / zero broken destinations)**
   - **Public catalog (`9` destinations):** `GET /api/v1/public/catalog` and `/api/v1/public/catalog/:slug` (`server/v4PendingPublicApi.ts`) exposing Pan-India corridors (`NORTH`, `WEST`, `SOUTH`, `EAST`, `MULTI_REGION`), `₹0` worker fee guarantee, strict `GET`-only `405` + `nosniff`.
   - **Role pending handlers (`22->0` `WIRED` gaps when mounted into `server/index.ts`):** `BUYER` (`server/v4PendingBuyerApi.ts`, 7 routes), plus sibling `AGENCY` / `WORKER` / `ADMIN` surface contracts verified in `e2e/v4BuyerSurfaceContract.spec.ts` and `e2e/v4AgencyWorkerSurfaceContract.spec.ts`.
   - **Runtime safety adapter:** `server/v4RuntimeGuardMiddleware.ts` (`12/12` HTTP tests) ready for 1-line attach in `server/index.ts` (`docs/GUARD_WIRING_INTEGRATION_GUIDE.md`).

2. **Financial, Statutory & Anti-Spoofing Domain Engines (Zero External Deps)**
   - **Tenant Quota & Atomic Burst Guard:** `server/v4TenantQuotaEnforcer.ts` (`reserve -> commit | rollback`, fail-closed `429 QUOTA_EXCEEDED` + `retryAfterSec >= 1`).
   - **GST & TDS Invoice Engine:** `server/v4GstInvoiceCalculator.ts` (SAC `998519`, 15-char GSTIN `01..38`, CGST+SGST / IGST, Section `194C`, `BigInt` paise).
   - **EPFO & ESIC Payroll Engine:** `server/v4EpfoEsicStatutoryCalc.ts` (EPFO 12%+12% with ₹15k EPS cap, ESIC 0.75%+3.25% <= ₹21k gross, `workerPlatformFeePaise === 0n`).
   - **Venue Check-in Geofence Guard:** `server/v4ShiftCheckinGeofenceGuard.ts` (Haversine `50..5000m`, null-island/accuracy/teleport checks, DPDP coordinate-free audit summaries).
   - **Offline E2E Chain:** `server/v4DomainIntegrationSmoke.test.ts` (`7/7` pass) chaining geofence → GST/TDS → EPFO/ESIC → 3-way settlement reconciler → HMAC receipt/UTR lock → PII scrubber → HMAC audit chain.

3. **PostgreSQL 16 & Playwright E2E Coverage (`42/42` PG16 CI target · `18+` E2E specs target)**
   - **CI matrix gate:** `.github/workflows/ci.yml` defines `verify`, `postgres16` (`postgres:16`, idempotent double-apply, `db/rollback.sql`, clean re-migrate), and `e2e`.
   - **New E2E & CI verifiers ready:** `e2e/v4WaveCRbacAndSecurityHeaders.spec.ts`, `e2e/v4AdminSurfaceContract.spec.ts`, `e2e/v4BuyerSurfaceContract.spec.ts`, `e2e/v4AgencyWorkerSurfaceContract.spec.ts`, `e2e/v4PanIndiaComplianceAndZeroFee.spec.ts`, `e2e/v4CoreRenderBudgets.spec.ts`, `e2e/v4SessionAndCsrfFlow.spec.ts`, and `server/v4GithubActionsMatrixCheck.ts`.
   - **[PENDING CI / SNAPSHOT]:** Ensure `package.json` `db:migrate` alias and `server/v4StaticSecurityAudit.test.ts` are wired directly into `.github/workflows/ci.yml` if enforcing strict parity, and run full `postgres16` + Playwright live-server workflow on `origin/audit/v4-isolated-slices`.

---

## 3. Operator Sync Checklist (`15:01 IST` Wake)

- [ ] Run `git fetch origin && git status` and verify `[COMMIT_SHA]` matches latest CI run on `origin/audit/v4-isolated-slices`.
- [ ] Confirm GitHub Actions `verify`, `postgres16` (`42/42` PG16 suites + double-apply/rollback/re-migrate), and `e2e` jobs all report green without `continue-on-error: true`.
- [ ] Review external-credential blockers in `docs/STAGING_READINESS_CHECKLIST.md` (`RazorpayX`, `EPFO/ESIC`, `WhatsApp/SMS DLT`, `eKYC`, `GST/Tally`, DPDP legal, native `TE/HI` QA + `TA/KN` authoring).
