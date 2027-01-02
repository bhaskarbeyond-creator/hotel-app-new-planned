# AtithiOps V4 — Gate-A 8 Failures Triage Matrix (Remote CI `#617`)

> **WORKSPACE CAVEAT (`origin/main` `5e29188` vs. Remote `HEAD = fb0231a`):**  
> This document was authored against workspace snapshot `origin/main` (`5e29188`), **not** remote `HEAD = fb0231a`. The post-Batch-13 test suites, `/api/v1/final-ops/*` routes, `Batch 3` / `Batch 5` (`chunk-C`) proof suites, `[W64-01]`, `[V4-CORE-T15-R5]`, and the `6 missing-table destinations` readiness assertions do **not** exist in `5e29188` and are therefore **`UNVERIFIED` locally**. Zero file line numbers for `fb0231a` are guessed or fabricated below; verification commands include discovery patterns to locate the exact spec files on `fb0231a`.

## 1. CI Run Snapshot & Global Triage Rules

| Field | Value |
| --- | --- |
| **CI Run** | Remote CI `#617` — `GATE-A` |
| **Target Commit** | `HEAD = fb0231a` (Batches 1–13 applied) |
| **Suite / Test Totals** | `suites = 275`, `tests = 2414`, `pass = 2404`, `fail = 8`, `skipped = 2` |
| **Delivery Telemetry (`fb0231a`)** | `WIRED = 202/288 (70.14%)`, `VERIFIED = 0/288` |
| **Global Triage Status** | **`Status: OPEN_PENDING_PG16_FIX`** (8 / 8 failures open) |
| **Release Posture** | **BLOCKED / NO-GO** until all 8 failures return clean pass against live PostgreSQL 16 (`app_runtime`) with zero weakened assertions |

### Non-Negotiable Engineering Guardrails
1. **Zero Test Weakening:** Never delete, comment out, `.skip()`, `.todo()`, or relax expectations on any of the 8 failing tests.
2. **Zero Security Downgrades:** Never weaken PostgreSQL 16 `ENABLE` + `FORCE ROW LEVEL SECURITY`, never grant `SUPERUSER`, `BYPASSRLS`, `DELETE`, or `TRUNCATE` to `app_runtime`, never relax RBAC, cross-org `Maker != Checker`, CSRF/Origin validation, or `X-MFA-Step-Up`.
3. **Zero Fake `VERIFIED` Promotions:** Keep `VERIFIED = 0` until SHA-pinned runtime + human QA evidence satisfies manifest rules; never coerce weak non-SHA strings into passing `evidenceRef`.
4. **Zero Mocked PG16 Proofs:** `Batch 3` and `Batch 5` proofs must execute real HTTP calls backed by real PostgreSQL 16 under role `app_runtime` with `app.tenant_id` transaction scoping (`SET LOCAL`), never SQLite or in-memory stubs.

---

## 2. Executive Triage Summary Table

| # | Exact Failing Test (`CI #617`) | Likely Root-Cause Category | Primary Fix Surface (`fb0231a`) | Status |
| :-: | --- | --- | --- | --- |
| **1** | `[W64-01] Manifest evidence rejects weak non-SHA refs while live ADMIN manifest keeps 0/70 unbacked VERIFIED + exact registry split-brain` | **Stale count / pin drift + registry split-brain** after Batches 1–13 (`WIRED = 202/288`) | `src/navigation/manifest.ts` vs companion destination registry + evidence validator | `Status: OPEN_PENDING_PG16_FIX` |
| **2** | `/api/v1/final-ops/buyer/commercial-terms (via buyer.bookings.drafts)` | **Real code / routing / contract bug** (handler, manifest binding, or PG16 query mismatch) | `/api/v1/final-ops/buyer/commercial-terms` handler + `buyer.bookings.drafts` manifest/UI contract | `Status: OPEN_PENDING_PG16_FIX` |
| **3** | `write contracts: POST routes feeding the candidate endpoints` | **Real code / write-contract / validation bug** (Zod/HTTP status/CSRF/idempotency/CAS drift) | Candidate `POST` endpoints (`final-ops` / Batch 3–5 write routes) | `Status: OPEN_PENDING_PG16_FIX` |
| **4** | `Batch 3 backend proof: candidates against live PostgreSQL 16 (app_runtime, RLS, real HTTP)` | **Real backend / DB migration / PG16 `app_runtime` RLS bug** | Batch 3 migrations, `GRANT` to `app_runtime`, RLS policies, `withTenantTx` handlers | `Status: OPEN_PENDING_PG16_FIX` |
| **5** | `Batch 5 reports proof: 11 chunk-C destinations (PG16, app_runtime, HTTP, real seeded cohorts)` | **Real backend / DB grant / cohort seed / query bug** across 11 `chunk-C` destinations | `chunk-C` report SQL, `app_runtime` grants/RLS, seeded cohorts, k-anonymity / `BigInt` math | `Status: OPEN_PENDING_PG16_FIX` |
| **6** | `[V4-CORE-T15-R5] both guard CLIs are wired through package.json and exit 0 on the real tree` | **Stale baseline / `package.json` wiring drift** (or CLI guard failure on `fb0231a` tree) | `package.json` `scripts`, `scripts/check-ui-rollout-gates.mjs`, `scripts/check-pending-blueprints.mjs` | `Status: OPEN_PENDING_PG16_FIX` |
| **7** | `8. Real disk manifest + blueprints: default HOLD, live-proven attestation HOLD, no READY while 6 destinations lack live tables` | **Stale count / pin drift (`6` destinations) or real readiness gate regression** | Readiness/attestation CLI & disk manifest + blueprints table-existence mapping | `Status: OPEN_PENDING_PG16_FIX` |
| **8** | `8b. Fail-closed: attesting RLS for every destination on real files is refused for the 6 missing-table destinations` | **Stale count / pin drift (`6` missing-table IDs) or fail-closed attestation regression** | Fail-closed RLS attestation guard rejecting missing-table destinations | `Status: OPEN_PENDING_PG16_FIX` |

---

## 3. Detailed Failure-by-Failure Triage Matrix

### Failure 1
- **Exact Test:** `[W64-01] Manifest evidence rejects weak non-SHA refs while live ADMIN manifest keeps 0/70 unbacked VERIFIED + exact registry split-brain`
- **Status:** `Status: OPEN_PENDING_PG16_FIX`
- **Likely Root-Cause Category:** **Stale count / pin drift + registry split-brain after Batches 1–13** (with possible `evidenceRef` validator regression if a Batch 1–13 promotion wrote a non-SHA receipt).
  - *Observed `5e29188` baseline context:* `src/navigation/manifest.ts` pins `ADMIN` at `70` destinations (`bySurface.ADMIN.destinations = 70`), while `scripts/check-pending-blueprints.mjs` enforces manifest vs blueprint parity and `WIRED` exclusion rules.
  - *Why it fails on `fb0231a`:* Promoting destinations across Batches 1–13 to `WIRED = 202/288` likely introduced one of three drifts: (a) a newly promoted `ADMIN` or cross-surface destination exists in `NAVIGATION_MANIFEST` without matching the companion destination registry (causing split-brain), (b) a test pin expects an outdated `WIRED` / `ADMIN` breakdown count, or (c) an `evidenceRef` string was populated with a non-SHA tag/PR label instead of a 40-char Git commit SHA or `undefined` while `VERIFIED = 0`.
- **Safe, Non-Weakening Verification Command:**
  ```bash
  # Locate the W64-01 test file on fb0231a and run only that suite
  grep -rnF "W64-01" server/ src/ scripts/ engineering/
  npx tsx --test <matched-w64-test-file>
  ```
- **Forbidden Shortcuts:**
  - Do **not** loosen the regex/validator so weak refs (`"batch-13"`, `"ci-ok"`, `"pending"`, short strings) pass as valid SHA `evidenceRef`.
  - Do **not** delete the split-brain parity check between `NAVIGATION_MANIFEST` and the companion registry.
  - Do **not** mark any `ADMIN` destination `VERIFIED` to make a count check pass.
- **Acceptance Criterion:**
  - Synthetic negative fixture with weak non-SHA `evidenceRef` still fails/throws cleanly (`rejected`).
  - Live `ADMIN` manifest preserves `70/70` destination count and `0/70` unbacked `VERIFIED` entries.
  - Zero split-brain delta between `NAVIGATION_MANIFEST` and the companion destination registry at `202/288` `WIRED`, and `[W64-01]` passes under `npx tsx --test`.

---

### Failure 2
- **Exact Test:** `/api/v1/final-ops/buyer/commercial-terms (via buyer.bookings.drafts)`
- **Status:** `Status: OPEN_PENDING_PG16_FIX`
- **Likely Root-Cause Category:** **Real code / routing / HTTP-to-manifest contract bug** (with `buyer.bookings.drafts` still `planned()` on stale `5e29188` and `/api/v1/final-ops/*` added post-`5e29188` on `fb0231a`).
  - *Likely failure modes on `fb0231a`:*
    1. Router mount or path mismatch (`/api/v1/final-ops/buyer/commercial-terms` returns `404` or redirects/hits fallback instead of mounting in the Express router tree).
    2. RBAC/tenant/CSRF middleware or `buyer.bookings.drafts` binding returns unexpected `403`/`500` instead of `200`/`201` with expected commercial-terms payload shape.
    3. Underlying PG16 table/column mismatch (e.g., `app_runtime` missing `SELECT`/`INSERT`/`UPDATE` grant or RLS `WITH CHECK` violation when reading/writing buyer commercial terms via booking drafts).
- **Safe, Non-Weakening Verification Command:**
  ```bash
  # Discover test & route references on fb0231a and run with live PG16 app_runtime
  grep -rnE "commercial-terms|final-ops" server/ src/ db/
  DATABASE_URL="postgresql://app_runtime:<password>@127.0.0.1:5432/<db>" \
    npx tsx --test <matched-final-ops-test-file>
  ```
- **Forbidden Shortcuts:**
  - Do **not** mount `/api/v1/final-ops/buyer/commercial-terms` without `BUYER` role enforcement, `tenant_id` scoping, or CSRF protection on mutating methods.
  - Do **not** return hardcoded mock commercial terms JSON when PG16 tables/rows are queried.
  - Do **not** stub out `buyer.bookings.drafts` linkage or bypass `app_runtime`.
- **Acceptance Criterion:**
  - Authenticated `BUYER` session receives real PG16-backed `200` (and valid write `200`/`201` if applicable) on `/api/v1/final-ops/buyer/commercial-terms` bound to `buyer.bookings.drafts`, while `WORKER`/`AGENCY`/unauthenticated/cross-tenant probes return `401`/`403`/zero cross-tenant rows, and the test passes cleanly.

---

### Failure 3
- **Exact Test:** `write contracts: POST routes feeding the candidate endpoints`
- **Status:** `Status: OPEN_PENDING_PG16_FIX`
- **Likely Root-Cause Category:** **Real code / write-contract / validation bug**.
  - *Likely failure modes on `fb0231a`:*
    1. Candidate `POST` routes return wrong HTTP status (`200` vs `201`, or `500` unhandled DB constraint error instead of `400`/`409`/`422`) or response envelope mismatch against what candidate `GET` endpoints expect.
    2. Missing or failing fail-closed write guards: CSRF/Origin verification, `Idempotency-Key` replay semantics, `row_version` optimistic locking (`409 Conflict`), or Zod `BigInt` paise / `₹0` worker-fee validation.
    3. Write persists without `app.tenant_id` in `withTenantTx`, triggering PostgreSQL RLS `WITH CHECK` denial (`42501`) under `app_runtime`.
- **Safe, Non-Weakening Verification Command:**
  ```bash
  grep -rnF "write contracts: POST routes feeding the candidate endpoints" server/ src/
  DATABASE_URL="postgresql://app_runtime:<password>@127.0.0.1:5432/<db>" \
    npx tsx --test <matched-write-contracts-test-file>
  ```
- **Forbidden Shortcuts:**
  - Do **not** relax Zod input validation, drop `Idempotency-Key` checks, or allow `float` currency inputs instead of `BigInt`/integer paise.
  - Do **not** disable CSRF middleware or `X-MFA-Step-Up` / `Maker != Checker` guards in test mode (`NODE_ENV=test` bypasses are forbidden).
  - Do **not** change `201`/`400`/`403`/`409` assertions in the contract test to mask handler drift.
- **Acceptance Criterion:**
  - Every `POST` route feeding the candidate endpoints passes valid round-trip persistence in PG16 (`app_runtime`), returns documented status/DTO consumed by downstream `GET` endpoints, and enforces fail-closed `400`/`401`/`403`/`409` negative write invariants.

---

### Failure 4
- **Exact Test:** `Batch 3 backend proof: candidates against live PostgreSQL 16 (app_runtime, RLS, real HTTP)`
- **Status:** `Status: OPEN_PENDING_PG16_FIX`
- **Likely Root-Cause Category:** **Real backend / DB migration / PG16 `app_runtime` RLS bug** (must be proven against live PostgreSQL 16 — `OPEN_PENDING_PG16_FIX`).
  - *Likely failure modes on `fb0231a`:*
    1. New Batch 3 migration tables lack `GRANT SELECT, INSERT, UPDATE ON ... TO app_runtime;` (or sequence `USAGE` grants), or miss `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` + `tenant_isolation` policy using `current_setting('app.tenant_id', true)`.
    2. Handler queries PG16 outside `withTenantTx`, leaving `app.tenant_id` unset under `app_runtime` so RLS fails closed (empty reads / `42501` writes).
    3. Migration ordering / unapplied SQL in CI PG16 bootstrap or schema column drift vs Batch 3 repository SQL (`search_path = atithi_v14, pg_temp`).
- **Safe, Non-Weakening Verification Command:**
  ```bash
  # 1. Verify migrations, RLS, and app_runtime grants in live PG16
  psql "$DATABASE_URL_ADMIN" -c "\
    SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity \
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
    WHERE n.nspname = 'atithi_v14' AND c.relkind = 'r' \
    ORDER BY 1;"

  # 2. Run the Batch 3 proof strictly as non-superuser app_runtime
  grep -rnF "Batch 3 backend proof" server/
  DATABASE_URL="postgresql://app_runtime:<password>@127.0.0.1:5432/<db>" \
    npx tsx --test <matched-batch3-proof-test-file>
  ```
- **Forbidden Shortcuts:**
  - Do **not** run the test suite as `postgres` or any role with `SUPERUSER` or `BYPASSRLS`.
  - Do **not** grant `DELETE` or `TRUNCATE` to `app_runtime` or weaken `FORCE ROW LEVEL SECURITY`.
  - Do **not** swap live HTTP (`fetch`/Supertest against Express) or live PG16 for mock repositories.
- **Acceptance Criterion:**
  - All Batch 3 candidate migrations apply cleanly on PG16; every Batch 3 table enforces `ENABLE` + `FORCE ROW LEVEL SECURITY` with least-privilege `app_runtime` grants (`SELECT, INSERT, UPDATE` only); and live HTTP round-trips pass with verified cross-tenant zero-leak isolation.

---

### Failure 5
- **Exact Test:** `Batch 5 reports proof: 11 chunk-C destinations (PG16, app_runtime, HTTP, real seeded cohorts)`
- **Status:** `Status: OPEN_PENDING_PG16_FIX`
- **Likely Root-Cause Category:** **Real backend / DB grant / seeded cohort / aggregation bug** across the 11 `chunk-C` reporting destinations.
  - *Likely failure modes on `fb0231a`:*
    1. Missing `app_runtime` `SELECT` grants or RLS policies on underlying `chunk-C` report tables/views (`SECURITY INVOKER` missing on PostgreSQL views causes view owner permission issues or RLS bypass failures).
    2. Seeded cohort fixture mismatch (e.g., cohort size `< k` triggering M3 `k >= 5` suppression on every bucket when the test expects non-suppressed metrics, or unseeded date-window filter returning empty cohorts).
    3. SQL bug in one or more of the 11 `chunk-C` queries: `BigInt` paise serialization (`TypeError: Do not know how to serialize a BigInt`), division-by-zero on empty edge cases, or wrong column alias under `search_path = atithi_v14, pg_temp`.
- **Safe, Non-Weakening Verification Command:**
  ```bash
  grep -rnE "Batch 5 reports proof|chunk-C" server/
  DATABASE_URL="postgresql://app_runtime:<password>@127.0.0.1:5432/<db>" \
    npx tsx --test <matched-batch5-reports-test-file>
  ```
- **Forbidden Shortcuts:**
  - Do **not** disable M3 `k >= 5` cohort suppression thresholds just to force rows to appear; fix the seeded test cohorts instead (`>= 5` distinct subjects).
  - Do **not** convert `BigInt` paise sums to IEEE-754 `Number` floating point inside SQL or JSON aggregation if precision is lost.
  - Do **not** bypass `app_runtime` or create `SECURITY DEFINER` report functions that ignore `app.tenant_id`.
- **Acceptance Criterion:**
  - All 11 `chunk-C` destinations resolve over real HTTP against live PG16 under `app_runtime` using real seeded cohorts, pass tenant RLS isolation + `k >= 5` privacy invariants + exact `BigInt` paise totals, and exit `0`.

---

### Failure 6
- **Exact Test:** `[V4-CORE-T15-R5] both guard CLIs are wired through package.json and exit 0 on the real tree`
- **Status:** `Status: OPEN_PENDING_PG16_FIX`
- **Likely Root-Cause Category:** **Stale baseline / `package.json` wiring drift** (or one of the two guard CLIs exiting non-zero on the `fb0231a` tree).
  - *Observed `5e29188` baseline context:* On stale `origin/main` (`5e29188`), `.github/workflows/ci.yml` invokes `node scripts/check-ui-rollout-gates.mjs` and `node scripts/check-pending-blueprints.mjs` directly, while `package.json` `"scripts"` does **not** expose npm script aliases for them, and `scripts/check-pending-blueprints.mjs` hardcodes `63` `WIRED` / `225` non-`WIRED` counts (`288` total).
  - *Why it fails on `fb0231a`:* Either (a) `package.json` `"scripts"` lacks one/both wired guard CLI commands (or mismatched script key names expected by `V4-CORE-T15-R5`), or (b) one/both guard CLIs run via `npm run ...` and exit non-zero on `fb0231a` because Batches 1–13 updated `WIRED` to `202/288` without updating the guard's non-`WIRED` parity/ratchet rules, `scripts/ui-rollout-baseline.json`, or frozen-path allowlist (`V4_08A1_ALLOWED_PATHS` + `package-lock.json` SHA-256).
- **Safe, Non-Weakening Verification Command:**
  ```bash
  # Check package.json scripts + run both guard CLIs directly after a clean build
  grep -rnF "V4-CORE-T15-R5" server/ src/ scripts/
  npm run build
  node scripts/check-ui-rollout-gates.mjs
  node scripts/check-pending-blueprints.mjs
  npx tsx --test <matched-t15-r5-test-file>
  ```
- **Forbidden Shortcuts:**
  - Do **not** weaken `FROZEN_PATHS`, remove the dark-mode/font/hex/localStorage purity checks, or skip `dist/` + `sw.js` leak inspection in `scripts/check-pending-blueprints.mjs`.
  - Do **not** fake `package-lock.json` hashes or disable ratchet non-regression checks unless a genuine bundle/baseline recalculation after build passes review.
  - Do **not** short-circuit guard CLIs with `|| true` or early `process.exit(0)`.
- **Acceptance Criterion:**
  - Both guard CLIs are explicitly wired in `package.json` `"scripts"`, both exit `0` when executed against a real clean `fb0231a` working tree + `dist/` build, and `[V4-CORE-T15-R5]` passes without skips or relaxed checks.

---

### Failure 7
- **Exact Test:** `8. Real disk manifest + blueprints: default HOLD, live-proven attestation HOLD, no READY while 6 destinations lack live tables`
- **Status:** `Status: OPEN_PENDING_PG16_FIX`
- **Likely Root-Cause Category:** **Stale count / pin drift (`6 destinations`) or readiness gate regression after Batches 1–13**.
  - *Why it fails on `fb0231a`:* Across Batches 1–13 (`WIRED = 202/288`), the mapping between disk `src/navigation/manifest.ts`, `engineering/blueprints/pendingBlueprints.ts` (and/or `WIRED` destination blueprints), and live PostgreSQL 16 tables shifted. Either:
    1. **Count drift:** The actual number of `WIRED` (or candidate) destinations lacking live PG16 tables on `fb0231a` is no longer `6` (due to added migrations or newly wired destinations), causing the test's pinned `6` count or `HOLD` summary assertion to mismatch; **or**
    2. **Real readiness bug:** The readiness evaluator (`HOLD` vs `READY`) wrongly promotes status to `READY` (or clears `HOLD`) despite missing live PG16 tables on disk/DB.
- **Safe, Non-Weakening Verification Command:**
  ```bash
  grep -rnE "no READY while 6 destinations lack live tables|Real disk manifest \+ blueprints" server/ src/ scripts/ engineering/
  npx tsx --test <matched-readiness-test-file>
  ```
- **Forbidden Shortcuts:**
  - Do **not** allow readiness status to become `READY` when any destination table does not exist in `db/migrations/*.sql` / live PG16.
  - Do **not** delete missing-table checks from the readiness report or mark attestation `live-proven` with stubbed table lists.
- **Acceptance Criterion:**
  - Readiness evaluation on real disk manifest + blueprints strictly returns `HOLD` by default and `HOLD` under live-proven attestation whenever required tables are absent in PG16 (zero `READY` false positives), and any Batch 1–13 table-count delta is reconciled truthfully with actual schema/migrations.

---

### Failure 8
- **Exact Test:** `8b. Fail-closed: attesting RLS for every destination on real files is refused for the 6 missing-table destinations`
- **Status:** `Status: OPEN_PENDING_PG16_FIX`
- **Likely Root-Cause Category:** **Stale count / pin drift (`6 missing-table destinations`) or fail-closed RLS attestation bug** (coupled directly to Failure `#7`).
  - *Why it fails on `fb0231a`:* Either:
    1. The attestation helper stopped throwing/refusing when asked to attest RLS for a destination whose SQL table does not exist in real migration files / live PG16 (critical fail-closed security failure); **or**
    2. Batches 1–13 altered which/how many destinations lack live tables so the expected refusal set (`6` destinations) drifted out of sync with the real files on disk.
- **Safe, Non-Weakening Verification Command:**
  ```bash
  grep -rnE "8b\. Fail-closed|refused for the 6 missing-table destinations" server/ src/ scripts/ engineering/
  npx tsx --test <matched-rls-attestation-test-file>
  ```
- **Forbidden Shortcuts:**
  - Do **not** allow RLS attestation to succeed or emit a warning when a destination's backing table is missing — missing tables **must** fail closed (`refused` / non-zero exit / thrown error).
  - Do **not** whitelist unmigrated tables as "RLS attested" without real `CREATE TABLE` + `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` DDL.
- **Acceptance Criterion:**
  - Attempting to attest RLS for the full real-file destination set fails closed and explicitly refuses every missing-table destination, matching the verified list of unmigrated destinations with zero false RLS approvals.

---

## 4. Recommended Remediation & Verification Order on `fb0231a`

1. **PostgreSQL 16 Schema, `app_runtime` Grants & RLS First (`#4`, `#5`, `#2`, `#3`):**
   - Inspect live PG16 `pg_tables` / `pg_policies` / `information_schema.role_table_grants` under `atithi_v14` on `fb0231a` for Batch 3, Batch 5 (`chunk-C`), and `/api/v1/final-ops/buyer/commercial-terms` + candidate `POST` tables.
   - Fix missing `GRANT SELECT, INSERT, UPDATE` to `app_runtime`, missing `ENABLE`/`FORCE ROW LEVEL SECURITY` policies, `withTenantTx` transaction context gaps, and `chunk-C` cohort / `BigInt` query errors.
   - Re-run `#4`, `#5`, `#2`, and `#3` strictly as `app_runtime` against live PG16.
2. **Manifest, Registry Split-Brain & Readiness/RLS Attestation Parity (`#1`, `#7`, `#8`):**
   - Audit `src/navigation/manifest.ts` (`WIRED = 202/288`, `ADMIN = 70`, `VERIFIED = 0`) against the companion destination registry and real disk `db/migrations/*.sql` + `engineering/blueprints/`.
   - Eliminate split-brain mismatches, verify weak non-SHA `evidenceRef` rejection stays strict, and reconcile missing-table destinations so `#7` (`HOLD`) and `#8` (`fail-closed refusal`) stay truthful without relaxing `READY` or RLS rules.
3. **`package.json` Guard CLI Wiring & Tree Build (`#6`):**
   - Wire both guard CLIs cleanly in `package.json`, run `npm run build`, verify both CLIs exit `0` on `fb0231a` with intact ratchet/purity gates, and re-run `[V4-CORE-T15-R5]`.
4. **Full `GATE-A` Re-Verification (`fb0231a`):**
   - Execute full CI `GATE-A` (`suites = 275`, `tests = 2414`) against live PostgreSQL 16 (`app_runtime`) and confirm `fail = 0` while preserving `VERIFIED = 0` until runtime + human QA sign-offs complete.
