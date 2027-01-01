# AtithiOps V4 — Remote CI Failure Playbook (`verify` / `postgres16` / `e2e`)

Triage matrix and local reproduction commands for the 3-job GitHub Actions pipeline classified by `server/v4RemoteCiTriageRules.ts`.

---

## 1. 3-Job CI Triage Matrix

| Job | Bucket Code | Severity | Primary Fix File | Local Repro Command |
| :--- | :--- | :--- | :--- | :--- |
| `verify` | `SECRET_SCAN_HIT` | `P0` | `scripts/check-secrets.mjs` | `node scripts/check-secrets.mjs` |
| `verify` | `ENV_MISSING_KEY` | `P0` | `server/v4EnvAndSecretLeakVerifier.ts` | `node --import tsx --test server/v4EnvAndSecretLeakVerifier.test.ts` |
| `verify` | `NODE_HEAP_OOM` | `P0` | `.github/workflows/ci.yml` | `NODE_OPTIONS=--max-old-space-size=4096 npm run build` |
| `verify` | `TSC_ERROR` | `P1` | `tsconfig.json` | `npx tsc --noEmit` |
| `verify` | `OPENAPI_DRIFT` | `P1` | `docs/OPENAPI_SPEC.yaml` | `npm run verify:openapi-parity` |
| `verify`/`e2e` | `WINDOWS_ESM_PATH` | `P1` | `scripts/run-tests.mjs` | `node --import tsx --test server/*.test.ts` |
| `postgres16` | `PG16_MIGRATION_ORDER` | `P0` | `db/migrations` | `npm run db:migrate:verify` |
| `postgres16` | `PG16_RLS_POLICY` | `P0` | `server/v4DbConnectionPoolPolicy.ts` | `node --import tsx --test server/v4DbConnectionPoolPolicy.test.ts` |
| `e2e` | `PLAYWRIGHT_A11Y_VIOLATION` | `P1` | `server/v4WcagStaticSourceAudit.ts` | `node --import tsx --test server/v4WcagStaticSourceAudit.test.ts` |
| `e2e` | `PLAYWRIGHT_TIMEOUT` | `P1` | `playwright.config.ts` | `npx playwright test --reporter=list` |
| Any | `UNKNOWN` | `P1` | `.github/workflows/ci.yml` | `gh run view --job=<job> --log-failed` |

---

## 2. Quick Triage Protocol

1. **P0 First**: Resolve `SECRET_SCAN_HIT`, `PG16_RLS_POLICY`, `PG16_MIGRATION_ORDER`, `ENV_MISSING_KEY`, or `NODE_HEAP_OOM` before rerunning `e2e`.
2. **Zero Secret Echo**: Never paste unredacted CI runner logs containing DSNs or Bearer tokens into PR comments; use `redactCiLogSecrets()` excerpts.
3. **3/3 Green Gate**: Production release cutover remains blocked until all three matrix jobs (`verify`, `postgres16`, `e2e`) return `CLEAN` with zero skipped tests (`scripts/check-silent-skips.mjs`).
