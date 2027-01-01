# AtithiOps V4 — Remote GitHub CI Trigger & 3/3 Certification Checklist

Use this runbook when pushing isolated verification slices to `origin/audit/v4-isolated-slices` and certifying `.github/workflows/ci.yml` (`verify`, `postgres16`, `e2e`) before generating a release receipt via `server/v4AuditBundleExporter.ts`.

---

## 1. Pre-Push Hygiene Gate

1. Confirm working tree parity and zero unrequested changes to frozen assets:
   - `package-lock.json`
   - `ui-kit/tokens/web.css`
   - `scripts/ui-rollout-baseline.json`
   - `src/domain/waveCClient.ts`
2. Run static and domain checks locally:
   - `npx tsc --noEmit`
   - `npm run build`
   - `node scripts/check-secrets.mjs --require-dist`
   - `node --import tsx --test server/v4GithubActionsMatrixCheck.test.ts server/v4PrePushGateCheck.test.ts server/v4AuditBundleExporter.test.ts`
3. Confirm `.github/workflows/ci.yml` has zero failure-suppression bypasses (`continue-on-error: true` or build/test `|| true`).

---

## 2. Push & GitHub Actions Trigger Inspection

1. Push the release candidate commit:
   - `git push origin audit/v4-isolated-slices`
2. Inspect the live workflow run triggered for `[COMMIT_SHA]`:
   - `gh run list --branch audit/v4-isolated-slices --limit 5`
   - `gh run watch <RUN_ID> --exit-status`
3. Verify all **3 jobs** report explicit `success` (`3/3 GREEN`, zero `skipped` or muted step failures):
   - **`verify`**: `npm ci`, `npm audit --omit=dev --audit-level=moderate`, `tsc --noEmit`, token parity, unit suite, `npm run build`, `check-ui-rollout-gates.mjs`, `check-secrets.mjs --require-dist`, zero PG/PDF leak in `dist/`.
   - **`postgres16`**: `postgres:16` healthy, migrations `001..033c` applied cleanly + idempotent double-apply + `db/rollback.sql` + clean re-migrate + restricted `app_runtime` RLS/D-17/D-19 SQL checks + all PG16 integration suites (`42/42`).
   - **`e2e`**: production `dist/` Playwright E2E + `axe-core` critical a11y + `375px` mobile viewport specs green.

---

## 3. Release Certification Decision (`buildCertificationReceipt`)

Feed the verified CI run outputs and human sign-off flags into `buildCertificationReceipt()` (`server/v4AuditBundleExporter.ts`):

- `tsc`, `build`, `staticSecurityP0P1` -> PASS from `verify` job (`P0=0 / P1=0`)
- `pg16App42`, `pg16Owner12` -> PASS from `postgres16` job (zero unverified rollbacks)
- `openApi31`, `envVerifier`, `wcagStatic` -> PASS from route/env/UI gate suites
- `remoteCi3of3` -> PASS only after `<RUN_ID>` completes `3/3 GREEN`
- `externalVendors` -> PASS only after human/external credential sign-off in `docs/STAGING_READINESS_CHECKLIST.md` (`RazorpayX`, `EPFO/ESIC`, `WhatsApp/SMS DLT`, `eKYC`, `GST/Tally`, DPDP legal, native `TE/HI/TA/KN`)

> **Zero Fake Promotions Rule:** If any single gate above is `false`, `FAIL`, `PENDING`, or `SKIPPED`, `buildCertificationReceipt()` enforces **`HOLD_NOT_READY`** and blocks live promotion.
