> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Treat line numbers, file paths, and findings as blueprint/reference checklists to verify against `audit/v4-isolated-slices` before editing code. External sign-offs and runtime checks remain `PENDING_PROVISION` / `UNVERIFIED`.

# Data Migration Cutover, Pre-Launch Hygiene & Rollback Plan (PostgreSQL 16)

> **BRANCH & SNAPSHOT CAVEAT (MANDATORY):** This read-only audit inspects **`origin/main` (`5e29188`)**, **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). All file paths, line numbers, migration counts, SQL tables/columns, and infrastructure manifests below reflect `origin/main` (`5e29188`) only. No migrations, queries, backups, or restore drills were executed at runtime against a live database in this session.

---

## 0. Verified Migration & Infrastructure Baseline (`origin/main` `5e29188`)

| Dimension | Observed State on `origin/main` (`5e29188`) | Source Evidence | Cutover Impact |
| :--- | :--- | :--- | :--- |
| SQL migrations present | **30 files**: `001_atithi_v14.sql` .. `030_v4_08f1_unified_approvals.sql` | `db/migrations/` (30 `.sql` files) | Migrations `031..034c` are **`ABSENT_ON_ORIGIN_MAIN`** — must be audited on `audit/v4-isolated-slices` before prod cutover |
| Distinct tables (`001..030`) | **97 tables** total (`19` in `atithi_v14`, `78` in `atithi_product_v1`) | `db/migrations/001..030` | Staging compose & restore checks must cover all 97 tables |
| Staging compose runner drift | Loops only `001..018`; omits `019..030` SQL and `019..030` grants/revokes + `lookup_cookie_session_by_digest(TEXT)` | `deploy/staging/docker-compose.staging.yml:57-78,107-206` | **CUTOVER BLOCKER** if used directly; must update or run full `001..034c` manifest |
| CI runner drift | Applies `001..029` twice; omits `030_v4_08f1_unified_approvals.sql` | `.github/workflows/ci.yml:103-160,503-560` | `030` is unexercised in CI migration loop on `origin/main` |
| Schema tracking table | None in `001..030` (relies on raw re-runnable `IF NOT EXISTS` DDL) | `db/migrations/001..030` | Needs external version ledger (or `schema_migrations` pre-check) + SHA-256 verification before cutover |
| `db/rollback.sql` safety | Destructively runs `DROP TABLE ...; DROP SCHEMA atithi_v14;` and ignores `atithi_product_v1` | `db/rollback.sql:1-70` | **NEVER RUN IN PRODUCTION** (CI clean-remigration helper only at `.github/workflows/ci.yml:502`) |
| App runtime DB role | `app_runtime` (`NOSUPERUSER`, `NOBYPASSRLS`, `NOINHERIT`, `search_path = atithi_v14, pg_temp`) | `deploy/staging/docker-compose.staging.yml:84-104`, `.env.example:12` | DDL must run as schema-owner/admin role; app stays on `app_runtime` |
| Lock / statement timeouts | Zero `SET LOCAL lock_timeout` / `SET LOCAL statement_timeout` guards inside `001..030` | `db/migrations/001..030` | Any backfill or non-concurrent index can stall live `app_runtime` traffic indefinitely unless wrapped |
| Backup / WAL PITR / Replica | Single-node `pgdata_staging`; `pg_backup` (`age` + Cloudflare R2/S3, `21600s` = 6h) is commented out; no streaming replica / `archive_mode` | `deploy/staging/docker-compose.staging.yml:305-367` | **`PENDING_PROVISION`** — live PITR & restore drill prerequisites are not yet provisioned |

---

## 1. Zero-Downtime PG16 Cutover & Rollback Checklist (`001..034c`)

### 1.1 Migration Range Classification & Expand/Contract Matrix

| Range | Status on `origin/main` | Schema / Lock Risk Analysis | Zero-Downtime Expand / Verify / Contract Pattern | Rollback Strategy (Non-Destructive) |
| :--- | :--- | :--- | :--- | :--- |
| **`001..003`** (`atithi_v14` core, reversals) | Present (`001_atithi_v14.sql` .. `003_v14_26_reversals.sql`) | Creates 19 `atithi_v14` ledger/outbox/wallet tables + triggers (`verify_entry_complete_and_balanced()`, `guard_earn_requires_acceptance()`, `guard_sponsor_budget_wallet_update()`). | **Baseline / Expand:** On greenfield DB, apply inside single maintenance bootstrap. On existing DB, enforce `lock_timeout = 2000ms` and verify `atithi_v14` trigger parity + RLS before opening traffic. | Point-in-time recovery (PITR) or snapshot restore (`PENDING_PROVISION`); **never** execute `db/rollback.sql`. |
| **`004..010`** (`atithi_product_v1` waves A–F) | Present (`004`..`010`) | Establishes `users`, `sessions`, `workers`, `assignments`, `qr_grants`, `gst_invoices`, `dpdp_*`, append-only triggers (`deny_row_mutation()`). `CREATE INDEX IF NOT EXISTS` statements inside `BEGIN..COMMIT` lock writes if tables already exist. | **Expand:** Pre-create any new indexes on populated tables `CONCURRENTLY` outside `BEGIN..COMMIT` before running DDL; verify `ENABLE + FORCE ROW LEVEL SECURITY`. | Code rollback safe as long as additive columns are nullable/defaulted; keep new tables/columns read-tolerant. |
| **`011`** (`011_v14_57_wave_g_hardening.sql`) | Present | `ADD COLUMN gst_rate_bps` (`L9-10`) is metadata-only in PG16, **but** `ADD CONSTRAINT chk_gst_invoices_rate_bps` (`L20-22`) & `chk_city_launch_not_dark_enabled` (`L35-37`) lack `NOT VALID` -> full table scan under `ACCESS EXCLUSIVE`. | **Expand -> Validate:** Rewrite for live cutover as `ADD CONSTRAINT ... CHECK (...) NOT VALID;` (fast metadata lock) + separate non-blocking `ALTER TABLE ... VALIDATE CONSTRAINT ...;` (`SHARE UPDATE EXCLUSIVE`). | `ALTER TABLE ... DROP CONSTRAINT IF EXISTS ...;` (no data loss); app stops writing `gst_rate_bps`. |
| **`012..018`** (Waves H, I, O, P, Q, R, S) | Present (`012`..`018`) | Adds audit/compliance/OTP/payout-tracker tables and non-concurrent `CREATE INDEX IF NOT EXISTS` inside transactions (`016`–`018` index lists). On populated tables, standard `CREATE INDEX` acquires `SHARE` lock (blocks `INSERT`/`UPDATE`/`DELETE`). | **Split Index Phase:** Run `CREATE INDEX CONCURRENTLY IF NOT EXISTS ...` in standalone autocommit statements with `statement_timeout = 0` and `lock_timeout = 2000ms` prior to running table `CREATE`/`ALTER` blocks. | Drop newly added unused indexes `CONCURRENTLY`; rollback app tier before dropping additive columns. |
| **`019`** (`019_v14_71_wave_t_hardening.sql`) | Present | `CREATE UNIQUE INDEX uq_worker_payout_trackers_tenant_worker_close` (`L8-10`) & `idx_auth_otp_challenges_tenant_hmac_cooldown` (`L36-38`) are non-concurrent inside `BEGIN..COMMIT`; `ADD CONSTRAINT auth_otp_challenges_destination_hmac_check` (`L26-31`) lacks `NOT VALID`. | **Pre-check Duplicates -> Expand -> Validate:** Query for duplicate `(tenant_id, worker_id, shift_close_id)` first; build both indexes `CONCURRENTLY`; add `CHECK` as `NOT VALID` then `VALIDATE CONSTRAINT`. | `DROP INDEX CONCURRENTLY IF EXISTS ...`; revert OTP HMAC column reads in app. |
| **`020`** (`020_v14_71_wave_t4_financial_integrity.sql`) | Present | `ADD COLUMN booking_id` (`L7-8`) + unbatched full-table `UPDATE worker_payout_trackers` (`L10-15`) + non-concurrent `CREATE UNIQUE INDEX uq_worker_payout_trackers_tenant_worker_booking` (`L17-19`) in one tx. Holds row locks across all rows + `SHARE` lock. | **Expand / Chunked Backfill / Concurrent Index:** 1) Add nullable `booking_id`. 2) Dual-write `booking_id` in app deploy N. 3) Batch-backfill `UPDATE ... WHERE id IN (SELECT id ... LIMIT 1000)` with 100ms sleep. 4) Audit zero duplicate `(tenant_id, worker_id, booking_id)`. 5) `CREATE UNIQUE INDEX CONCURRENTLY`. | Dual-write tolerant; drop unique index `CONCURRENTLY` if duplicate cleanup blocks cutover. |
| **`021..025`** (Admin controls, team leads, cookie sessions, MFA step-up, compliance reviews) | Present (`021`..`025`) | Adds `cookie_sessions` (`lookup_cookie_session_by_digest` SECURITY DEFINER in `023`), MFA tables (`024`), compliance reviews (`025`), and non-concurrent `CREATE INDEX` inside `BEGIN..COMMIT`. Note `025:L29,41` constraint checks are inline in `CREATE TABLE`. | **Expand:** Pre-create indexes `CONCURRENTLY` on any existing tables; verify `GRANT EXECUTE ON FUNCTION atithi_product_v1.lookup_cookie_session_by_digest(TEXT) TO app_runtime` (`023` + `.github/workflows/ci.yml:169`, missing in `deploy/staging/docker-compose.staging.yml`). | Dual-session cookie/bearer fallback during canary; revoke/roll back app tier while retaining `cookie_sessions` audit rows. |
| **`026`** (`026_v4_08e1_scheduling.sql`) | Present | **HIGHEST LOCK RISK on populated DB:** Full-table `UPDATE assignments` (`L24-49`), four `SET NOT NULL` alterations (`L51-55`), and non-concurrent `ADD CONSTRAINT excl_assignment_worker_overlap EXCLUDE USING gist (...)` (`L76-82`) plus triggers (`L183, L208`) all inside `BEGIN..COMMIT` (plus `CREATE EXTENSION btree_gist` at `L13`). Fails entire tx if overlapping shifts exist! | **Strict 4-Step Expand/Contract:** 1) Pre-flight duplicate/overlap `SELECT` audit + remediate conflicting shifts. 2) `CREATE EXTENSION IF NOT EXISTS btree_gist` + add nullable columns & attach triggers (`026` trigger + dual-write). 3) Chunked backfill (`LIMIT 1000`) -> `CHECK (...) NOT VALID` instead of bare `SET NOT NULL` + `VALIDATE CONSTRAINT` before `SET NOT NULL`. 4) Build backing GiST index cleanly during low-traffic window (`01:00–05:00 IST`) with `lock_timeout = 2000ms` (GiST `EXCLUDE` cannot use `CREATE INDEX CONCURRENTLY` directly). | **Expand-only rollback:** Drop `excl_assignment_worker_overlap` if false-positive block occurs; revert triggers to prior version; keep nullable schedule columns until stable. |
| **`027`** (`027_v4_08e2_attendance_coverage.sql`) | Present | Adds `UNIQUE uq_assignment_booking_identity` (`L30-32`), composite `FK fk_attendance_assignment_booking` (`L41-44`), `fk_booking_venue_config` (`L74-77`), and 4 `CHECK` constraints on `finance_shift_closes` (`L99-153`) without `NOT VALID`, plus non-concurrent indexes (`L48-83`). | **Expand -> Validate:** Pre-build unique index for `uq_assignment_booking_identity` `CONCURRENTLY` and attach via `ADD CONSTRAINT ... UNIQUE USING INDEX`; add FKs & `CHECK`s with `NOT VALID` then `VALIDATE CONSTRAINT` separately. | `DROP CONSTRAINT` on failing FK/`CHECK` only after confirming zero cross-booking spoofing; do not disable `app_runtime` RLS. |
| **`028`** (`028_v4_08e3_standby_replacements.sql`) | Present | Adds `worker_id` + `FK` (`L18-34`) on `agency_standby_pool`, non-concurrent `uq_shift_quotes_active_booking_agency` (`L97-99`), creates `worker_swap_requests` (`L102-157`) with immutable triggers (`L176-184`). Fails if historical `shift_quotes` has >1 active (`DRAFT`/`SENT`/`ACCEPTED`) per `(tenant_id, booking_id, agency_user_id)`. | **Pre-flight Uniqueness Audit -> Expand:** Check historical `shift_quotes` duplicates first; build `uq_agency_standby_pool_tenant_worker` & `uq_shift_quotes_active_booking_agency` `CONCURRENTLY`; attach FKs `NOT VALID` -> `VALIDATE`. | Reject swap feature traffic via route/flag while preserving `worker_swap_requests` audit rows (never truncate/delete). |
| **`029`** (`029_v4_08e_hardening.sql`) | Present | Replaces `sync_assignment_schedule_fields()` (`L27-70`) to switch unlinked workers from `ROSTER:<worker_id>` to `PHONE:<phone_hash>`, adds `trg_workers_resync_assignment_schedules` (`L99-101`), and runs unbatched `UPDATE assignments` (`L104-112`) for `ROSTER:%`. **Cross-agency collision hazard:** if two agencies on the same tenant scheduled the same unlinked `phone_hash` simultaneously, `UPDATE` throws PG `23P01` (`excl_assignment_worker_overlap`). | **Pre-flight Collision Check -> Chunked Backfill:** Run collision `SELECT` across `ROSTER:%` assignments grouped by `(tenant_id, w.phone_hash)` before deploying `029`; resolve overlaps first; batch `UPDATE` in chunks; build `uq_active_venue_zone_tenant_default` `CONCURRENTLY`. | If `23P01` or regression occurs, roll back app + revert `sync_assignment_schedule_fields()` function definition (`CREATE OR REPLACE`) from `026`. |
| **`030`** (`030_v4_08f1_unified_approvals.sql`) | Present (**omitted from CI & staging compose**) | Adds 6 partial queue indexes (`L22-43`) inside `BEGIN..COMMIT` across hot tables (`booking_corrections`, `tenant_feature_flags`, `dispute_cases`, `worker_swap_requests`, `agency_compliance_docs`, `shift_quotes`) + new append-only `unified_approval_decisions` (`L46-77`). | **Split Indexes -> Apply Table DDL -> Grant Audit:** Create the 6 partial indexes `CONCURRENTLY` outside the tx, then apply `unified_approval_decisions` + triggers + RLS + `app_runtime` `SELECT, INSERT` grants. Update staging compose & CI runner to include `030`. | Disable unified-approvals write path in app; retain `unified_approval_decisions` (no `DELETE`/`TRUNCATE`). |
| **`031..034c`** | **`ABSENT_ON_ORIGIN_MAIN`** | Cannot inspect SQL/DDL content on `origin/main` (`5e29188`). | **BLOCKED UNTIL `audit/v4-isolated-slices` DIFF AUDIT:** For each file `031..034c`, verify: (a) no non-concurrent indexes on populated tables, (b) `NOT VALID` + `VALIDATE` on new constraints, (c) chunked backfills, (d) `ENABLE + FORCE ROW LEVEL SECURITY`, (e) `app_runtime` least-privilege grants, (f) CI + restore-drill inclusion. | Apply Expand/Contract gate per migration; snapshot before `031`; keep backward-compatible app N-1 reads during canary. |

### 1.2 Lock Timeout & Cutover Execution Guardrails (PG16)

Because `db/migrations/001..030` omit lock timeouts, execute every production cutover session with explicit fail-fast session parameters (never wait indefinitely behind long-running queries):

```sql
-- Execute in migration session as schema owner (NEVER as app_runtime)
SET application_name = 'atithiops_cutover_v4';
SET lock_timeout = '2000ms';        -- Fail fast if ACCESS EXCLUSIVE / SHARE lock blocked >2s
SET statement_timeout = '15000ms';  -- Cap metadata DDL; override ONLY for CONCURRENTLY / VALIDATE
SET idle_in_transaction_session_timeout = '10000ms';

-- For standalone CONCURRENTLY index builds & VALIDATE CONSTRAINT steps (outside transactions):
SET lock_timeout = '2000ms';
SET statement_timeout = '0';
```

Pre-lock & concurrency checklist:
1. **Verify `migration` vs `app_runtime` role split:** Confirm live API connects strictly as `app_runtime` (`rolsuper = false`, `rolbypassrls = false`, matching `deploy/staging/docker-compose.staging.yml:209-213`), never as `postgres`.
2. **Confirm zero long transactions before DDL:** Abort cutover start if any `pg_stat_activity` session in target DB has `xact_start < now() - interval '30 seconds'` (prevents `CREATE INDEX CONCURRENTLY` wait loops and DDL queue pileups).
3. **Verify invalid indexes after any interrupted `CONCURRENTLY` build:** Check `pg_index.indisvalid = false` (`DROP INDEX CONCURRENTLY IF EXISTS ...` before retrying).
4. **Expand -> Dual-Write -> Backfill -> Validate -> Contract cadence:** Never drop columns (`DROP COLUMN`), tighten `NOT NULL` directly, or rename columns in the same release as application code reading the old shape.

### 1.3 Row-Count, Schema Parity & Ledger-Sum Checksums (Read-Only SQL)

Run **before** cutover (baseline snapshot), **immediately after** DDL cutover (canary verify), and **30 minutes post-cutover** (parity check). Based strictly on verified tables in `001..030`:

```sql
-- A. Schema, Table Count, RLS & Forced-RLS Checksum (grounded in deploy/staging/restore-drill.sh:93-216)
SELECT
  n.nspname AS schema_name,
  COUNT(*) AS table_count,
  COUNT(*) FILTER (WHERE c.relrowsecurity) AS rls_enabled_count,
  COUNT(*) FILTER (WHERE c.relforcerowsecurity) AS force_rls_count,
  COUNT(*) FILTER (WHERE NOT c.relrowsecurity OR NOT c.relforcerowsecurity) AS unprotected_tables
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
  AND c.relkind = 'r'
GROUP BY n.nspname
ORDER BY n.nspname;
-- Expected on origin/main (001..030): atithi_v14 = 19 tables, atithi_product_v1 = 78 tables (97 total), unprotected_tables = 0.

-- B. Invalid Index Check (must return 0 rows after any CONCURRENTLY step)
SELECT n.nspname, c.relname AS index_name, i.indisvalid, i.indisready
FROM pg_index i
JOIN pg_class c ON c.oid = i.indexrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
  AND (NOT i.indisvalid OR NOT i.indisready);

-- C. Exact Row-Count Snapshot Across Core & Migrated Tables
SELECT 'atithi_v14.tenants' AS tbl, COUNT(*) AS rows FROM atithi_v14.tenants
UNION ALL SELECT 'atithi_v14.bookings', COUNT(*) FROM atithi_v14.bookings
UNION ALL SELECT 'atithi_v14.assignments', COUNT(*) FROM atithi_v14.assignments
UNION ALL SELECT 'atithi_v14.journal_entries', COUNT(*) FROM atithi_v14.journal_entries
UNION ALL SELECT 'atithi_v14.journal_lines', COUNT(*) FROM atithi_v14.journal_lines
UNION ALL SELECT 'atithi_v14.payout_outbox', COUNT(*) FROM atithi_v14.payout_outbox
UNION ALL SELECT 'atithi_v14.payout_reversals', COUNT(*) FROM atithi_v14.payout_reversals
UNION ALL SELECT 'atithi_v14.sponsor_budget_wallets', COUNT(*) FROM atithi_v14.sponsor_budget_wallets
UNION ALL SELECT 'atithi_product_v1.users', COUNT(*) FROM atithi_product_v1.users
UNION ALL SELECT 'atithi_product_v1.bookings', COUNT(*) FROM atithi_product_v1.bookings
UNION ALL SELECT 'atithi_product_v1.workers', COUNT(*) FROM atithi_product_v1.workers
UNION ALL SELECT 'atithi_product_v1.assignments', COUNT(*) FROM atithi_product_v1.assignments
UNION ALL SELECT 'atithi_product_v1.attendance_events', COUNT(*) FROM atithi_product_v1.attendance_events
UNION ALL SELECT 'atithi_product_v1.finance_shift_closes', COUNT(*) FROM atithi_product_v1.finance_shift_closes
UNION ALL SELECT 'atithi_product_v1.worker_payout_trackers', COUNT(*) FROM atithi_product_v1.worker_payout_trackers
UNION ALL SELECT 'atithi_product_v1.gst_invoices', COUNT(*) FROM atithi_product_v1.gst_invoices
UNION ALL SELECT 'atithi_product_v1.worker_swap_requests', COUNT(*) FROM atithi_product_v1.worker_swap_requests
UNION ALL SELECT 'atithi_product_v1.unified_approval_decisions', COUNT(*) FROM atithi_product_v1.unified_approval_decisions;

-- D. Financial & Double-Entry Ledger-Sum Checksums (Paise-Exact BIGINT)
-- D1. atithi_v14 double-entry zero-delta check (mirrors 001_atithi_v14.sql:468-490)
SELECT
  COUNT(*) AS total_entries,
  COUNT(*) FILTER (WHERE entry_delta <> 0 OR line_count < 2) AS unbalanced_or_incomplete_entries,
  COALESCE(SUM(debit_paise), 0) AS global_debit_paise,
  COALESCE(SUM(credit_paise), 0) AS global_credit_paise
FROM (
  SELECT
    jl.tenant_id,
    jl.entry_id,
    COUNT(*) AS line_count,
    SUM(CASE WHEN jl.direction = 'DEBIT' THEN jl.amount_paise ELSE 0 END) AS debit_paise,
    SUM(CASE WHEN jl.direction = 'CREDIT' THEN jl.amount_paise ELSE 0 END) AS credit_paise,
    SUM(CASE WHEN jl.direction = 'DEBIT' THEN jl.amount_paise ELSE -jl.amount_paise END) AS entry_delta
  FROM atithi_v14.journal_lines jl
  GROUP BY jl.tenant_id, jl.entry_id
) s;
-- Expected: unbalanced_or_incomplete_entries = 0 AND global_debit_paise = global_credit_paise.

-- D2. Worker fee = 0 invariant, payout totals, GST totals & sponsor wallet totals
SELECT
  (SELECT COUNT(*) FROM atithi_v14.assignments WHERE worker_fee_paise <> 0) AS v14_nonzero_worker_fee_rows,
  (SELECT COUNT(*) FROM atithi_product_v1.worker_payout_trackers WHERE worker_fee_paise <> 0) AS prod_nonzero_worker_fee_rows,
  (SELECT COALESCE(SUM(amount_paise), 0) FROM atithi_v14.payout_outbox WHERE status = 'SUCCEEDED') AS v14_settled_payout_paise,
  (SELECT COALESCE(SUM(gross_amount_paise), 0) FROM atithi_product_v1.worker_payout_trackers) AS prod_tracker_gross_paise,
  (SELECT COALESCE(SUM(total_paise), 0) FROM atithi_product_v1.gst_invoices) AS gst_invoices_total_paise,
  (SELECT COALESCE(SUM(total_funded_paise), 0) FROM atithi_v14.sponsor_budget_wallets) AS sponsor_funded_paise,
  (SELECT COALESCE(SUM(reserved_paise), 0) FROM atithi_v14.sponsor_budget_wallets) AS sponsor_reserved_paise;
-- Expected: v14_nonzero_worker_fee_rows = 0 AND prod_nonzero_worker_fee_rows = 0.
```

> **RLS Note for Read-Only Audits:** Because all 97 tables enforce `FORCE ROW LEVEL SECURITY` scoped by `atithi_*.require_tenant_id()`, global cross-tenant checksums and hygiene queries must be executed in a read-only DBA/auditor session with a `BYPASSRLS` role (never `app_runtime`), **or** per-tenant inside `SELECT set_config('app.tenant_id', '<tenant_uuid>', true)`.

---

## 2. Pre-Launch Seed & Tenant Hygiene Verification SQL (Strictly Read-Only)

Every query below is a non-mutating `SELECT` grounded directly in seed/fixture identifiers present on `origin/main` (`db/seed.sql:3-15`, `.github/workflows/ci.yml:305-347`, `server/productApi.ts:938-1044`) and pre-migration uniqueness hazards (`026..029`). Run all checks against staging and before declaring production open (`PASS` requires **0 rows / 0 count** on every hygiene defect check).

### 2.1 Synthetic / Demo Tenant & Account Residual Checks

```sql
-- 1. Detect synthetic/CI tenant UUIDs or dev slugs present in atithi_v14.tenants
SELECT id, slug, created_at
FROM atithi_v14.tenants
WHERE id IN (
  '11111111-1111-4111-8111-111111111111', -- db/seed.sql & DEV_TENANT_A
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', -- DEV_TENANT_B / ci.yml:311
  '11111111-aaaa-4bbb-8ccc-000000000001', -- ci.yml:316
  '12121212-aaaa-4bbb-8ccc-000000000001', -- wave CI tenant
  'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'  -- ci.yml:345
)
   OR slug ~* '(synth|demo|ci-synth|-ci$)';
-- Expected in Production: 0 rows.

-- 2. Detect synthetic properties, actors, or wallets from db/seed.sql & .github/workflows/ci.yml
SELECT 'properties' AS src, tenant_id, id::text AS obj_id, name AS label
FROM atithi_v14.properties
WHERE id IN (
  '22222222-2222-4222-8222-222222222222', -- db/seed.sql:7
  '22222222-aaaa-4bbb-8ccc-0000000000a1'  -- ci.yml:320
)
   OR name ILIKE '%Synthetic%'
UNION ALL
SELECT 'sponsor_budget_wallets', tenant_id, id::text, label
FROM atithi_v14.sponsor_budget_wallets
WHERE id::text LIKE '55555555-%' OR label ILIKE '%CI Sponsor%';
-- Expected in Production: 0 rows.

-- 3. Detect demo/dev/test user accounts or synthetic UUIDs in atithi_product_v1.users
SELECT tenant_id, id, email, role, active, created_at
FROM atithi_product_v1.users
WHERE id IN (
  '11111111-0001-4111-8111-111111111101', -- DEV_USER_IDS.buyerA
  '11111111-0001-4111-8111-111111111102', -- DEV_USER_IDS.agencyA
  '11111111-0001-4111-8111-111111111103', -- DEV_USER_IDS.workerA1
  '11111111-0001-4111-8111-111111111104', -- DEV_USER_IDS.adminA
  '11111111-0001-4111-8111-111111111105', -- DEV_USER_IDS.workerA2
  'aaaaaaaa-0001-4aaa-8aaa-aaaaaaaaaa01', -- DEV_USER_IDS.buyerB
  'aaaaaaaa-0001-4aaa-8aaa-aaaaaaaaaa02'  -- DEV_USER_IDS.adminB
)
   OR email ~* '(\.demo$|\.test$|\.invalid$|@example\.(com|org|net)$)'
   OR tenant_id IN (
     '11111111-1111-4111-8111-111111111111',
     'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
   );
-- Expected in Production: 0 rows.

-- 4. Detect sandbox / non-production tracker rows & dark-tier enabled cities
SELECT 'sandbox_payout_trackers' AS issue, COUNT(*) AS bad_rows
FROM atithi_product_v1.worker_payout_trackers
WHERE status = 'SCHEDULED_SANDBOX'
UNION ALL
SELECT 'dark_tier_launch_enabled', COUNT(*)
FROM atithi_product_v1.city_launch_configs
WHERE pilot_tier = 'DARK' AND launch_enabled = true;
-- Note: SCHEDULED_SANDBOX rows must be 0 on clean production launch.
```

### 2.2 Pre-Cutover Data Integrity & Migration-Hazard Readiness (Read-Only)

```sql
-- 5. Pre-020 duplicate check: duplicate (tenant_id, worker_id, booking_id) across trackers/closes
SELECT fsc.tenant_id, wpt.worker_id, fsc.booking_id, COUNT(*) AS dup_count
FROM atithi_product_v1.worker_payout_trackers wpt
JOIN atithi_product_v1.finance_shift_closes fsc
  ON fsc.tenant_id = wpt.tenant_id AND fsc.id = wpt.shift_close_id
GROUP BY fsc.tenant_id, wpt.worker_id, fsc.booking_id
HAVING COUNT(*) > 1;
-- Must return 0 rows before creating uq_worker_payout_trackers_tenant_worker_booking (020:L17).

-- 6. Pre-026 / Pre-029 overlap collision check: overlapping shifts by user_id or phone_hash
-- Detects overlaps BEFORE excl_assignment_worker_overlap (026:L77) or ROSTER:->PHONE: backfill (029:L104) fails.
WITH effective_assignments AS (
  SELECT
    a.tenant_id,
    a.id AS assignment_id,
    a.booking_id,
    CASE
      WHEN w.user_id IS NOT NULL THEN 'USER:' || w.user_id::text
      ELSE 'PHONE:' || w.phone_hash
    END AS effective_worker_key,
    b.starts_at,
    b.ends_at
  FROM atithi_product_v1.assignments a
  JOIN atithi_product_v1.bookings b ON b.tenant_id = a.tenant_id AND b.id = a.booking_id
  JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
  WHERE a.status IN ('OFFERED', 'ACCEPTED') AND b.status <> 'CANCELLED'
)
SELECT e1.tenant_id, e1.effective_worker_key,
       e1.assignment_id AS assignment_1, e2.assignment_id AS assignment_2,
       e1.starts_at, e1.ends_at, e2.starts_at AS starts_at_2, e2.ends_at AS ends_at_2
FROM effective_assignments e1
JOIN effective_assignments e2
  ON e1.tenant_id = e2.tenant_id
 AND e1.effective_worker_key = e2.effective_worker_key
 AND e1.assignment_id < e2.assignment_id
 AND tstzrange(e1.starts_at, e1.ends_at, '[)') && tstzrange(e2.starts_at, e2.ends_at, '[)');
-- Must return 0 rows before applying 026 or 029.

-- 7. Pre-027 orphan/cross-booking attendance_events check (blocks fk_attendance_assignment_booking)
SELECT ae.tenant_id, ae.id AS attendance_event_id, ae.booking_id AS event_booking_id,
       ae.assignment_id, a.booking_id AS assignment_booking_id
FROM atithi_product_v1.attendance_events ae
LEFT JOIN atithi_product_v1.assignments a
  ON a.tenant_id = ae.tenant_id AND a.id = ae.assignment_id
WHERE a.id IS NULL OR a.booking_id <> ae.booking_id;
-- Must return 0 rows before 027_v4_08e2_attendance_coverage.sql:L41.

-- 8. Pre-028 duplicate active shift_quotes check (blocks uq_shift_quotes_active_booking_agency)
SELECT tenant_id, booking_id, agency_user_id, COUNT(*) AS active_quotes
FROM atithi_product_v1.shift_quotes
WHERE status IN ('DRAFT', 'SENT', 'ACCEPTED')
GROUP BY tenant_id, booking_id, agency_user_id
HAVING COUNT(*) > 1;
-- Must return 0 rows before 028_v4_08e3_standby_replacements.sql:L97.

-- 9. Role & privilege hygiene check (matches deploy/staging/docker-compose.staging.yml:209 & restore-drill.sh:176)
SELECT rolname, rolsuper, rolinherit, rolbypassrls, rolcreaterole, rolcreatedb
FROM pg_roles
WHERE rolname = 'app_runtime';
-- Expected: exactly 1 row with rolsuper=f, rolinherit=f, rolbypassrls=f, rolcreaterole=f, rolcreatedb=f.

-- Verify app_runtime has ZERO DELETE/TRUNCATE on both schemas and ZERO UPDATE on append-only tables
SELECT table_schema, table_name, privilege_type
FROM information_schema.table_privileges
WHERE grantee = 'app_runtime'
  AND table_schema IN ('atithi_v14', 'atithi_product_v1')
  AND privilege_type IN ('DELETE', 'TRUNCATE')
UNION ALL
SELECT table_schema, table_name, privilege_type
FROM information_schema.table_privileges
WHERE grantee = 'app_runtime'
  AND table_schema = 'atithi_product_v1'
  AND table_name IN ('users', 'dpdp_consents', 'gst_invoices', 'finance_shift_closes', 'audit_events', 'marketplace_audit_log', 'unified_approval_decisions')
  AND privilege_type = 'UPDATE';
-- Expected: 0 rows.
```

---

## 3. Go / No-Go Gates, Rollback Triggers & RTO / RPO Targets

### 3.1 Pre-Cutover Go / No-Go Gates

| Gate | Owner | Pass Criteria | Status on `origin/main` (`5e29188`) |
| :--- | :--- | :--- | :--- |
| G-01 Branch parity & `031..034c` audit | Release Eng | Cutover runs from target release branch with `031..034c` inspected and verified in staging & CI | **NO-GO (`031..034c` `ABSENT_ON_ORIGIN_MAIN`)** |
| G-02 Staging compose & CI runner parity | Platform / DevOps | Staging & CI migration loops include `001..030` (+ `031..034c`) and all `app_runtime` grants (`lookup_cookie_session_by_digest` + `019..030` tables) | **NO-GO (compose stops at `018`, CI stops at `029`)** |
| G-03 Encrypted off-host backup + restore drill | SRE / DBA | `pg_backup` (`age` + Cloudflare R2/S3) live and `deploy/staging/restore-drill.sh` passed on clean temp DB with `forced RLS` + `app_runtime` checks | **`PENDING_PROVISION`** (`pg_backup` commented out in `docker-compose.staging.yml:330-356`) |
| G-04 Pre-launch hygiene SQL clean | DBA / Release Eng | Queries #1–#9 in Section 2 return 0 defects/synthetic rows and `0` invalid indexes | Requires live DB execution |
| G-05 Zero-delta financial checksums | Finance / DBA | Queries D1 & D2 show `unbalanced_or_incomplete_entries = 0` and `worker_fee_paise = 0` invariants intact | Requires live DB execution |

### 3.2 Automatic Abort / Rollback Triggers During Cutover & Canary

Trigger immediate stop (`ROLLBACK` of cutover phase or API traffic drain) if **any** of the following occur:

| Trigger ID | Condition / Threshold | Action | Data-Safe Mechanism |
| :--- | :--- | :--- | :--- |
| **RB-01** Lock contention | Any DDL statement hits `lock_timeout` (`2000ms`) twice or blocks > 10 waiting `app_runtime` queries in `pg_stat_activity` | **ABORT migration step** immediately | `SET lock_timeout = '2000ms'` auto-rolls back offending DDL transaction cleanly with zero schema drift |
| **RB-02** Financial / Ledger invariant breach | Any `unbalanced_or_incomplete_entries > 0`, `worker_fee_paise <> 0`, or mismatch between pre/post `SUM(amount_paise)` on `journal_lines` / `payout_outbox` / `gst_invoices` | **HALT payouts & DRAIN writes** (`MAINTENANCE_MODE=true` per `.env.example:8`), freeze API tier, invoke PITR/backup audit | Read-only ledger checksums before/after; never run `db/rollback.sql` |
| **RB-03** Auth / RLS isolation failure | Any `pg_class` table with `relrowsecurity = false` or `relforcerowsecurity = false`, missing `lookup_cookie_session_by_digest` grant, or HTTP `500` on `/api/v1/auth/login` / session restore > 1% over 2 min | **ROLL BACK app container** to `N-1` (additive-safe schema keeps `N-1` compatible) and re-verify grants | Expand-only schema guarantees `N-1` app reads/writes still function while grant/function fix is applied |
| **RB-04** Backfill / Overlap constraint spike | `23P01` (`excl_assignment_worker_overlap`) or `23505` error rate > 0.5% on scheduling endpoints after `026`/`029` | **Revert trigger function** or disable new swap/schedule write endpoint (`N-1` rollback) while resolving data collisions | Additive constraints dropped cleanly without losing assignment rows |
| **RB-05** DB saturation / latency regression | PG active connections > 80% of pool/max_connections, p99 query latency > 500ms sustained for 3 min, or replication/disk saturation > 80% | **Drain canary / revert API N-1**; terminate non-essential background jobs | Restore replica/connection headroom without destructive DDL |

### 3.3 Recovery Objectives (RTO / RPO) & Live Infrastructure Status

Live production PostgreSQL 16 HA, WAL archiving, and encrypted off-host backups are **not yet provisioned** in this repository snapshot (`deploy/staging/docker-compose.staging.yml:305-367` defines only single-container local volume `pgdata_staging` with a commented-out 6-hour `pg_dump` + `age` + R2 blueprint).

| Metric / Capability | Target / Blueprint Status | Live Environment Status | Activation Prerequisite |
| :--- | :--- | :--- | :--- |
| **RPO (WAL Continuous Archiving / PITR)** | **`PENDING_PROVISION`** (target <= 5 min via PG16 `archive_mode=on` / pgBackRest or WAL-G to encrypted R2/S3 in India region) | Not provisioned (`docker-compose.staging.yml` uses local volume only) | Provision managed/HA PG16 + WAL archive bucket + IAM/R2 credentials |
| **RPO (Current Staging Blueprint Only)** | **`PENDING_PROVISION`** (6h worst-case if only commented `BACKUP_INTERVAL_SECONDS=21600` sidecar at `L346` is enabled) | Commented out at `docker-compose.staging.yml:330-356` | Uncomment sidecar, pin `@sha256` digest, set `AGE_RECIPIENT_PUBLIC_KEY` (private key strictly offline) |
| **RTO (App + DB Failover / Restore)** | **`PENDING_PROVISION`** (target: <= 15 min app-only `N-1` rollback; <= 30–60 min PITR DB restore depending on volume size) | Untimed (no live prod cluster or timed restore run) | Record timed baseline from `deploy/staging/restore-drill.sh` on staging dataset + run PITR drill |
| **Monthly Encrypted Restore Verification** | Script exists: `deploy/staging/restore-drill.sh:1-219` (verifies schemas, >=19 `atithi_v14` & >=12 `atithi_product_v1` tables, `FORCE RLS`, `app_runtime`) | **`PENDING_PROVISION`** (update table minimums in `restore-drill.sh:109-114` to match `001..034c` once live) | Provision `.dump.age` off-host backups + offline `age` identity drill |
