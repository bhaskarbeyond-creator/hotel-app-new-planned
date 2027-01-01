# AtithiOps Remote CI 3/3 GREEN Runbook (`origin/audit/v4-isolated-slices`)

Exact operator checklist to drive all three GitHub Actions jobs (`verify`, `postgres16`, `e2e`) in `.github/workflows/ci.yml` to **3/3 GREEN** before merging `origin/audit/v4-isolated-slices` into `main`.

---

## 0. Branch & Trigger Topology
- `.github/workflows/ci.yml` triggers on `push` and `pull_request` targeting `main`.
- Ensure `audit/v4-isolated-slices` is rebased/merged cleanly with `origin/main` and pushed to `origin/audit/v4-isolated-slices` with an open PR targeting `main` so GitHub Actions evaluates all 3 jobs on the exact merge commit.
- Never commit build outputs (`dist/`, `dev-dist/`), secrets, edits to committed migrations `db/migrations/001..033`, or artificially raised thresholds in `scripts/ui-rollout-baseline.json`.

---

## 1. Local Pre-Flight (Reproduce All 3 CI Gates Before Push)

### Job 1 — `verify` (Node 22 + Build + Security/Ratchet Gates)
Run in exact CI order:
```bash
npm ci
npm audit --omit=dev --audit-level=moderate
npx tsc --noEmit
node ui-kit/scripts/generate-tokens.mjs --check
for t in \
  src/domain/domain.test.ts \
  server/server.test.ts server/whatsapp.test.ts server/razorpayPayments.test.ts \
  server/pilotModules.test.ts server/integrations.test.ts server/pilotOps.test.ts \
  server/waveB.test.ts server/waveC.test.ts server/waveD.test.ts server/waveE.test.ts \
  server/waveF.test.ts server/pilotGoldenPath.test.ts server/opsEngine.test.ts \
  server/waveI.test.ts server/waveJ.test.ts server/waveK.test.ts server/waveL.test.ts \
  server/waveM.test.ts server/waveN.test.ts server/waveO.test.ts server/waveP.test.ts \
  server/waveQ.test.ts server/waveR.test.ts server/waveS.test.ts server/waveT.test.ts \
  server/waveU.test.ts server/waveX.test.ts server/waveY.test.ts \
  server/cookieSession.test.ts server/adminMfa.test.ts \
  server/schedulingApi.test.ts server/attendanceCoverageApi.test.ts \
  server/standbyReplacementApi.test.ts server/unifiedApprovalsApi.test.ts \
  server/safetySosApi.test.ts server/standbyCalloutsMigration.test.ts \
  server/securityProviderPipelineMigration.test.ts
do
  npx tsx --test "$t"
done
npm run build
node scripts/check-ui-rollout-gates.mjs
npx tsx --test src/navigation/manifest.test.ts
node scripts/check-pending-blueprints.mjs
node scripts/check-secrets.mjs --require-dist
grep -rnE "(pg-pool|pg-protocol|pg-connection-string|from ['\"]pg['\"]|node_modules/pg|@cantoo/pdf-lib|libphonenumber-js|pino-http|node_modules/pino|from ['\"]pino['\"]|invoicePdf|phoneValidation|server/logger)" dist/ dist/assets/*.js && exit 1 || true
```
- **Also verify new V4 packs & zero silent skips**:
  ```bash
  node --import tsx --test server/v4OpenApiContractVerifier.test.ts | node scripts/check-silent-skips.mjs
  ```

### Job 2 — `postgres16` (Migrations 001..033 + Restricted `app_runtime` + 29 Suites)
Requires PostgreSQL 16 (`atithi_ci` DB, superuser `postgres` for DDL, restricted `app_runtime` `NOINHERIT NOBYPASSRLS` with `search_path = atithi_v14, pg_temp`):
1. Run `001_atithi_v14.sql` once, then run every migration `002_..033_` **twice** (`-v ON_ERROR_STOP=1`) to prove idempotency, followed by `db/seed.sql`.
2. Verify least-privilege grants & triggers (`D-19` sealed journal `P0001`, `D-17` webhook replay `23505`, `R-10` append-only `shift_messages`/`payout_outbox`/`qr_token_redemptions`, `L-18`/`L-25` `42501` permission denied on `sponsor_budget_wallets`).
3. Run all 29 PostgreSQL suites against:
   `DATABASE_URL="postgresql://app_runtime:ci_runtime_password@127.0.0.1:5432/atithi_ci"`
4. Run legacy upgrade smoke check (`002_v14_25_upgrade.sql` on `atithi_legacy_ci`) and full `db/rollback.sql` + clean remigration `001..033` + `db/seed.sql`.
5. Keep any new tables synced in both `REVOKE DELETE, TRUNCATE` and `GRANT SELECT, INSERT[, UPDATE] ... TO app_runtime` in `ci.yml`.

### Job 3 — `e2e` (Playwright Desktop + Mobile on Built `dist/`)
```bash
npm run build
npx playwright install --with-deps chromium
npm run test:e2e
npx playwright test e2e/mobile.spec.ts --project=mobile
```
- `playwright.config.ts` serves built `dist/` on `http://127.0.0.1:4173` (`strictPort`) with projects `desktop` (`1440x900`) and `mobile` (`Pixel 5`).
- Zero `test.only` allowed (`forbidOnly: !!process.env.CI`); zero un-allowlisted silent skips (`# skipped` / `# TODO`).
- Ensure every newly added UI component respects Light Mode tokens (`ui-kit/tokens/web.css`), zero `dark:` classes, and `min-h-11` (`>= 44px`) touch targets.

---

## 2. Remote CI Verification & Failure Triage
```bash
git status -sb
git diff --stat origin/main...HEAD
git push origin audit/v4-isolated-slices
gh pr checks --watch
```

| Symptom in GitHub Actions | Root Cause | Fix |
|---|---|---|
| `check-ui-rollout-gates` fails `EXPECTED_LOCKFILE_SHA256` or baseline raised | `package-lock.json` modified or `scripts/ui-rollout-baseline.json` edited upward | Restore lockfile / revert baseline threshold bump; keep CSS/JS gzip sizes <= base |
| `check-pending-blueprints` fails `VERIFIED=0` or `BP-01..BP-07` | Destination marked `VERIFIED` prematurely or `PENDING_BLUEPRINTS` parity mismatch | Keep new UI status `WIRED_UNVERIFIED` / `INTEGRATION_PENDING`; re-run parity check |
| `check-secrets` fails `SECRET` / `DOM-SINK` / `BLUEPRINT-LEAK` | Synthetic secret literal, unsafe HTML sink, or blueprint key imported into `src/` | Build synthetic test patterns dynamically; keep `engineering/blueprints` out of `src/` |
| `postgres16` fails `42501` or `does not exist` on remigration | New migration not idempotent twice, or `app_runtime` missing grant in `ci.yml` | Wrap DDL in `IF NOT EXISTS` / `CREATE OR REPLACE`; add explicit table grants before running `app_runtime` suites |
| `e2e` fails timeout / overflow at 390px or axe violation | `vite preview` crash, missing landmark/label, or horizontal overflow | Run `npm run test:e2e` locally against `dist/`, inspect `playwright-report/` artifact |

**Exit Criteria**: All 3 checks (`verify`, `postgres16`, `e2e`) report green on the latest PR commit SHA for `origin/audit/v4-isolated-slices`, verified via `gh pr checks`.
