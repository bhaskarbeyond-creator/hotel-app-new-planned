# PostgreSQL 16 Backup, PITR Restore Drill, Migration & DR Runbook

> **IMPORTANT BRANCH CAVEAT**: This runbook inspects **`origin/main` (`5e29188`)**, **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). Every file path, line number, SQL check, compose topology, and threshold below reflects `origin/main` (`5e29188`) verbatim.

## Grounding Baseline & Known Staging Drift (`origin/main` `5e29188`)

| Component | Observed State on `origin/main` (`5e29188`) | Source Reference | Operational Impact |
|---|---|---|---|
| **Database Engine & Network** | PostgreSQL 16 (`postgres:16-alpine`) on internal Docker bridge (`internal: true`); port `5432` is never published to host or internet | `deploy/staging/docker-compose.staging.yml:305-325,361-363` | All backups, drills, and migrations run from internal `backend` network or bastion; `api` receives only `DATABASE_URL` (`app_runtime`) |
| **Runtime DB Pool & Isolation** | `createPgPool` (`max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 5000`, `query_timeout`/`statement_timeout: 3000`, `ssl` when `PGSSLMODE=require`); `withTenantTx` enforces strict UUID + `SET LOCAL ROLE app_runtime` + `set_config('app.tenant_id', ..., true)` | `server/db.ts:10,45-115` | Runtime connections fail closed on missing/invalid `tenantId` (`INVALID_TENANT_ID`) or superuser roles (`503 DB_ROLE_UNSAFE`, `server/v4DbSecurityGuards.ts:68-105`) |
| **Migration Coverage Drift** | `db/migrations/` and `.github/workflows/ci.yml` apply `001`–`033`, whereas `deploy/staging/docker-compose.staging.yml` `migrate` loop currently lists `001`–`018` only | `db/migrations/`, `.github/workflows/ci.yml:113-177`, `deploy/staging/docker-compose.staging.yml:57-78` | Ops must keep Compose `migrate` list aligned through `033_v4_08s5_s6_security_provider_pipeline.sql` before enabling `019`–`033` runtime code |
| **Backup Sidecar Blueprint** | `pg_backup` service (`age` + `rclone` -> R2/S3, 6h interval) is documented as a commented blueprint; must be enabled & image-digest-pinned before prod/staging cutover | `deploy/staging/docker-compose.staging.yml:13-18,327-356` | Enable `pg_backup` + WAL archiving with `AGE_RECIPIENT_PUBLIC_KEY` (public key only) prior to accepting live tenant traffic |
| **Health / Probe Wiring** | `server/index.ts` serves `GET /api/health` (`checkPgHealth` 3,000 ms timeout) + 10s `SIGTERM`/`SIGINT` graceful shutdown; `server/v4HealthReadinessGuard.ts` implements `/livez`, `/readyz`, `/startupz` (`1,500 ms` DB/migration timeout, `033` min migration) as a standalone guard | `server/index.ts:596-631,2724-2741`, `server/v4HealthReadinessGuard.ts:26-34,274-778` | Deploy probes target `/api/health` today and `/livez`, `/readyz`, `/startupz` once wired; `/readyz` requires `schema_migrations` >= `033` (`v4HealthReadinessGuard.ts:441`) |

---

## 1. Backup & WAL Archiving Schedule + `age` Encryption & Object Lock Checks

### 1.1 Targets & Schedule (RPO / RTO)

| Tier | Mechanism | Cadence | Retention (Object Lock WORM) | Target RPO / RTO | Reference |
|---|---|---|---|---|---|
| **Continuous WAL Stream** | PostgreSQL 16 `archive_mode = on`, `wal_level = replica`, `archive_timeout = 300s`, streamed compressed + `age`-encrypted to R2/S3 WORM prefix `/pg16/wal/` | Continuous (`<= 5 min` segment seal) | `35 days` `COMPLIANCE` / `GOVERNANCE` lock | **RPO `<= 5 min`** | `deploy/staging/docker-compose.staging.yml:344-349` |
| **Physical Base Backup** | `pg_basebackup --format=tar --gzip --wal-method=none --checkpoint=fast` encrypted with `age -r "$AGE_RECIPIENT_PUBLIC_KEY"` via `rclone rcat` to `/pg16/base/` | Daily `02:00 IST` (`20:30 UTC`) | `35 days` Object Lock | **RTO `<= 30 min`** (PITR replay) | `deploy/staging/docker-compose.staging.yml:344-348` |
| **Logical Custom Dump (ACL-Preserving)** | `pg_dump --format=custom --no-owner` (never `--no-acl`, preserving `app_runtime` grants) piped via `age -r "$AGE_RECIPIENT_PUBLIC_KEY"` -> `rclone rcat` (`BACKUP_INTERVAL_SECONDS=21600`) | Every **6 hours** (`00:00, 06:00, 12:00, 18:00 UTC`) | `35 days` online; `180 days` compliance cold tier (`dpdp_request_outcomes` / ledger audit) | Fast schema/table recovery & monthly `restore-drill.sh` input | `deploy/staging/docker-compose.staging.yml:346-348`, `deploy/staging/restore-drill.sh:4-5,72` |
| **Pre-Migration Snapshot** | Ad-hoc `pg_dump --format=custom --no-owner` + `sha256sum` prior to any DDL | Before every migration wave | `>= 35 days` Object Lock | Instant pre-DDL fallback | `deploy/staging/restore-drill.sh:69-76` |

### 1.2 Zero-Secret & Asymmetric `age` Key Discipline

1. **Public Key Only on DB/Backup Hosts**: `deploy/staging/staging.env.example:26-33` and `deploy/staging/docker-compose.staging.yml:339-349` permit **only** `AGE_RECIPIENT_PUBLIC_KEY` (`age1...`) and dedicated read-only `BACKUP_PG_USER` / `BACKUP_PG_PASSWORD` inside the backup runner (`api` container env allowlist excludes all `POSTGRES_*`, `BACKUP_PG_*`, `AGE_*`, and `RCLONE_*` variables per `docker-compose.staging.yml:8,225`).
2. **Offline Private Identity**: The `age` decryption private key (`AGE-SECRET-KEY-...`) MUST never reside on the primary DB or API host; inject it ephemerally only on an isolated drill/recovery host (`deploy/staging/restore-drill.sh:32-35`).
3. **Repository Gate**: Before any deploy or runbook automation commit, run `node scripts/check-secrets.mjs --require-dist` (`scripts/check-secrets.mjs:78-111,429-439`) to confirm zero embedded credentials or PEM blocks.

### 1.3 Executable Backup & Object Lock Verification Commands

```bash
# 1. Verify PostgreSQL 16 WAL archiving runtime parameters (from internal backend admin session)
psql -v ON_ERROR_STOP=1 -Atc "
  SELECT name, setting
  FROM pg_settings
  WHERE name IN ('wal_level','archive_mode','archive_timeout','archive_command','max_wal_senders')
  ORDER BY name;"
# Expect: archive_mode=on, wal_level=replica (or logical), archive_timeout<=300

# 2. Verify zero archive failures in pg_stat_archiver
psql -v ON_ERROR_STOP=1 -Atc "
  SELECT archived_count, last_archived_wal, last_archived_time,
         failed_count, last_failed_wal, last_failed_time,
         EXTRACT(EPOCH FROM (now() - last_archived_time))::int AS seconds_since_last_wal
  FROM pg_stat_archiver;"
# Alert if failed_count increases or seconds_since_last_wal > 600

# 3. Verify encrypted logical dump creation (public key only — zero private key on host)
test -n "${AGE_RECIPIENT_PUBLIC_KEY:?Missing AGE_RECIPIENT_PUBLIC_KEY}"
BACKUP_TS="$(date -u +%Y%m%dT%H%M%SZ)"
pg_dump --format=custom --no-owner \
  | tee >(sha256sum | awk -v ts="$BACKUP_TS" '{print $1 "  " ts ".dump.sha256"}' >&2) \
  | age -r "$AGE_RECIPIENT_PUBLIC_KEY" \
  | rclone rcat "r2:atithiops-backups/pg16/logical/${BACKUP_TS}.dump.age"

# 4. Verify S3/R2 bucket Object Lock & WORM retention (never exposes credentials in output)
aws s3api get-object-lock-configuration --bucket "${BACKUP_BUCKET:?Set BACKUP_BUCKET}" --endpoint-url "${S3_ENDPOINT:?Set S3_ENDPOINT}"
# Expect ObjectLockEnabled: Enabled with DefaultRetention >= 35 Days (COMPLIANCE or GOVERNANCE)

# 5. Verify latest off-host dump + WAL freshness and refuse empty/0-byte objects
rclone lsf --format "tsp" --files-only "r2:atithiops-backups/pg16/logical/" | sort | tail -n 5
rclone lsf --format "tsp" --files-only "r2:atithiops-backups/pg16/wal/" | sort | tail -n 5
```

---

## 2. Non-Destructive PITR Restore Drill Steps

> **Safety Rule**: Never run a restore drill against `pgdata_staging` or production `PGDATA`. Logical drills MUST use `deploy/staging/restore-drill.sh` (which creates a uniquely named `atithi_restore_drill_YYYYMMDD_HHMMSS_<PID>` DB and drops only that prefix in an `EXIT` trap, `deploy/staging/restore-drill.sh:37-66`); physical PITR drills MUST target an isolated `PGDATA_DRILL` directory/volume.

### 2.1 Monthly Non-Destructive Logical + ACL Drill (`deploy/staging/restore-drill.sh`)

```bash
# Decrypt and restore .dump.age with ACLs preserved (--no-owner, NOT --no-acl) into temp DB
PGHOST="${PGHOST:-127.0.0.1}" PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}" \
  ./deploy/staging/restore-drill.sh /secure-drill/latest.dump.age /run/secrets/age_identity.key
```

What `deploy/staging/restore-drill.sh:80-218` enforces automatically (and fails non-zero if violated):
1. **Both schemas exist**: `atithi_v14` and `atithi_product_v1` (`v_schema_count = 2`, lines `93-99`).
2. **Minimum table counts & 22 core tables exist**: `>= 19` tables in `atithi_v14`, `>= 12` tables in `atithi_product_v1` (lines `101-151`).
3. **RLS + FORCED RLS (`100%` coverage)**: `relrowsecurity = true` AND `relforcerowsecurity = true` on **every** base table (`relkind = 'r'`) in `atithi_v14` and `atithi_product_v1` (`v_rls_disabled = 0` AND `v_force_rls_disabled = 0`, lines `153-173`).
4. **`app_runtime` role hardening (`f|f`) & ACLs**: `rolsuper = false` AND `rolbypassrls = false`, `USAGE` on both schemas, and `EXECUTE` on `atithi_product_v1.lookup_user_for_login(text)` (lines `175-196`).
5. **Exact per-table row counts**: Prints `schema_name, table_name, rls_enabled, force_rls, exact_rows` via `query_to_xml` (`lines 202-215`) and checks `dropdb` exit code explicitly (`lines 58-61`).

### 2.2 Quarterly Isolated Physical PostgreSQL 16 PITR Drill (Base Backup + WAL Replay)

```bash
# Execute ONLY on an isolated drill host / container with zero connection to live `backend` volume
export DRILL_TARGET_UTC="2027-01-01T14:30:00Z"   # Target recovery point in UTC
export PGDATA_DRILL="/var/lib/postgresql/pitr_drill_data"
rm -rf "$PGDATA_DRILL" && mkdir -p "$PGDATA_DRILL" && chmod 700 "$PGDATA_DRILL"
mkdir -p /var/lib/postgresql/wal_cache && chmod 700 /var/lib/postgresql/wal_cache

# 1. Fetch & decrypt chosen physical basebackup predating DRILL_TARGET_UTC
rclone cat "r2:atithiops-backups/pg16/base/${BASE_TAR_AGE}" \
  | age --decrypt -i /run/secrets/age_identity.key \
  | tar -xzf - -C "$PGDATA_DRILL"

# 2. Configure PostgreSQL 16 PITR parameters (fail closed with recovery.signal)
cat >> "$PGDATA_DRILL/postgresql.auto.conf" <<EOF
restore_command = 'rclone cat r2:atithiops-backups/pg16/wal/%f.age | age --decrypt -i /run/secrets/age_identity.key > %p'
recovery_target_time = '${DRILL_TARGET_UTC}'
recovery_target_timeline = 'latest'
recovery_target_action = 'promote'
EOF
touch "$PGDATA_DRILL/recovery.signal"

# 3. Start isolated PG16 container on loopback-only drill port 55432 and wait for promotion
docker run -d --name pg16-pitr-drill --network none \
  -v "$PGDATA_DRILL:/var/lib/postgresql/data" \
  postgres:16-alpine # pin @sha256:<PIN_CURRENT_VERIFIED_DIGEST>

until [ "$(docker exec pg16-pitr-drill psql -U postgres -d atithi_staging -Atc 'SELECT pg_is_in_recovery();')" = "f" ]; do
  sleep 2
done
```

### 2.3 Post-PITR Verification Suite (RLS, `app_runtime` `f|f`, Sealed Triggers & Financial Invariants)

Run immediately on the promoted PITR database (mirrors `.github/workflows/ci.yml:181-319` & `db/migrations/001_atithi_v14.sql` / `033_v4_08s5_s6_security_provider_pipeline.sql`):

```sql
-- 1. Verify app_runtime identity & non-superuser/non-bypassrls flags (must return app_runtime|f|f)
SELECT rolname, rolsuper, rolbypassrls
FROM pg_roles
WHERE rolname = 'app_runtime';
-- Expected exact tuple: app_runtime|f|f (matches deploy/staging/docker-compose.staging.yml:209-213)

-- 2. Verify EVERY table in both schemas enforces ENABLE + FORCE RLS (expect 0 rows)
SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
  AND c.relkind = 'r'
  AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);

-- 3. Verify critical sealed/append-only triggers are intact (expect all present & enabled 'O')
SELECT n.nspname || '.' || c.relname AS table_fqn, t.tgname, t.tgenabled
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal
  AND n.nspname IN ('atithi_v14', 'atithi_product_v1')
  AND t.tgname IN (
    'trg_entry_balanced', 'trg_entry_min_lines', 'trg_journal_line_same_tx', 'trg_guard_earn',
    'immutable_journal_entries', 'immutable_journal_lines', 'immutable_commands', 'immutable_attendance_events',
    'trg_webhook_events_no_delete', 'trg_webhook_events_no_truncate',
    'trg_payout_outbox_immutable', 'trg_payout_outbox_no_delete_terminal', 'trg_payout_outbox_no_truncate',
    'trg_payout_reversals_immutable', 'trg_payout_reversals_no_truncate',
    'trg_provider_webhook_events_immutable', 'trg_provider_webhook_attempts_immutable',
    'trg_dpdp_request_outcomes_immutable', 'trg_dpdp_consents_immutable'
  )
ORDER BY table_fqn, t.tgname;

-- 4. Verify double-entry accounting balance & zero-worker-fee invariant across all tenants
-- (Run as postgres/auditor in drill DB only; never expose row PII)
SELECT COUNT(*) AS unbalanced_entries
FROM (
  SELECT tenant_id, entry_id,
         SUM(CASE WHEN direction = 'DEBIT' THEN amount_paise ELSE -amount_paise END) AS net_paise
  FROM atithi_v14.journal_lines
  GROUP BY tenant_id, entry_id
  HAVING SUM(CASE WHEN direction = 'DEBIT' THEN amount_paise ELSE -amount_paise END) <> 0
) bad;
-- Expect: 0

SELECT COUNT(*) AS illegal_worker_fee_rows
FROM atithi_v14.assignments
WHERE worker_fee_paise <> 0;
-- Expect: 0

-- 5. Verify row counts per table match pre-disaster/pre-cutover metrics
SELECT n.nspname AS schema_name, c.relname AS table_name,
  (xpath('/row/cnt/text()', query_to_xml(format('SELECT COUNT(*) AS cnt FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint AS exact_rows
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1') AND c.relkind = 'r'
ORDER BY n.nspname, c.relname;
```

---

## 3. Migration Forward / Rollback Checklist (`0 CASCADE`, Idempotency & Schema Drift)

### 3.1 Non-Negotiable Migration Rules (`origin/main` `5e29188`)

| Rule | Verification Method | Evidence on `origin/main` |
|---|---|---|
| **Zero `CASCADE`** | Reject any PR/SQL containing `DROP ... CASCADE` or `TRUNCATE ... CASCADE`; all drops use explicit dependency order | `db/rollback.sql:1-69` (`-- Safe Explicit Rollback (No CASCADE — protects unrelated schemas)`) |
| **Double-Apply Idempotency** | Every migration `002`–`033` MUST execute twice back-to-back under `psql -v ON_ERROR_STOP=1` on both empty and populated DBs | `.github/workflows/ci.yml:113-177,450-522,526-590` |
| **Additive Expand-First DDL** | Use `ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `DO $$ IF NOT EXISTS (...)` constraint checks, and `NOT VALID` CHECKs where legacy rows exist | `db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql:25-128` |
| **Locked Execution Identity** | Run DDL **only** as migration owner (`POSTGRES_USER`); **never** grant DDL or superuser/`BYPASSRLS` to `app_runtime` | `deploy/staging/docker-compose.staging.yml:34-55,80-213`, `server/v4DbSecurityGuards.ts:68-105` |
| **Wait-Safe Lock Bounds** | Wrap production DDL sessions with `SET lock_timeout = '5s'; SET statement_timeout = '30s';` to avoid queuing behind long reads | `server/db.ts:58-59` (`3,000 ms` app query timeout) |

### 3.2 Forward Apply Checklist

1. **Pre-Flight CI Parity**: Confirm green `.github/workflows/ci.yml` `verify`, `postgres16` (all `001`–`033` applied x2 + populated legacy upgrade + `db/rollback.sql` remigration test), and `e2e` jobs.
2. **Static `CASCADE` & Secret Check**:
   ```bash
   ! grep -rnE '\bCASCADE\b' db/migrations/ db/rollback.sql
   node scripts/check-secrets.mjs --require-dist
   ```
3. **Pre-Migration Backup**: Take an `age`-encrypted `pg_dump --format=custom --no-owner` snapshot and record row counts.
4. **Apply Pending Migrations in Order (`001` -> `033`) & Re-Apply Second Pass**:
   - Ensure staging/prod runner applies **all** migrations through `033_v4_08s5_s6_security_provider_pipeline.sql` (do not stop at `018` as `deploy/staging/docker-compose.staging.yml:57-78` currently does).
   - Re-apply the target migration(s) a second time immediately with `psql -v ON_ERROR_STOP=1` to confirm live idempotency.
5. **Re-Assert Least-Privilege `app_runtime` Grants & Identity**:
   - Verify `REVOKE UPDATE ON atithi_product_v1.users`, `REVOKE UPDATE, DELETE, TRUNCATE` on all append-only tables (`ci.yml:195`), `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON atithi_v14.sponsor_budget_wallets`, and `REVOKE EXECUTE ON FUNCTION atithi_v14.reserve_sponsor_budget_atomic()`.
   - Assert `psql "$DATABASE_URL" -Atc "SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;"` equals `app_runtime|f|f` (`docker-compose.staging.yml:209-213`).
6. **Record Applied Version**: Update ops migration ledger / `schema_migrations` so `v4HealthReadinessGuard.ts:441` (`SELECT MAX(version) FROM schema_migrations >= '033'`) succeeds when `/readyz` & `/startupz` are mounted.

### 3.3 Rollback Decision Matrix

- **Case A — App-Only Regression with Additive Schema (`019`–`033`)**: Do **NOT** drop columns or run `db/rollback.sql`. Keep the additive schema forward and roll back only the `api` / `web` container image digest (Section 4.2).
- **Case B — Bad Migration Before Traffic Cutover**:
  1. If caught mid-migration inside `BEGIN; ... COMMIT;`, PostgreSQL rolls back the transaction automatically (`ON_ERROR_STOP=1`).
  2. If committed and corrupting/blocking writes, **freeze `api` (`docker compose stop api`)** and execute **PITR restore** to `recovery_target_time` just prior to the migration timestamp (Section 2.2), OR apply a reviewed forward-fix DDL migration.
- **Case C — Staging/CI Clean Reset Only (`db/rollback.sql`)**:
  - `db/rollback.sql` (`DROP TRIGGER ... -> DROP TABLE ... -> DROP FUNCTION ... -> DROP SCHEMA atithi_v14` with **0 `CASCADE`**) **DESTROYS ALL `atithi_v14` DATA**. Run ONLY on disposable CI/staging environments (`.github/workflows/ci.yml:525`), **never** on production.

### 3.4 Schema Drift Detection Check

Run nightly and pre-deploy; alert as **SEV-2** on any mismatch:

```sql
-- Compare live schema inventory (tables + columns + constraints + triggers + RLS) against golden CI snapshot
SELECT table_schema, table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema IN ('atithi_v14', 'atithi_product_v1')
ORDER BY table_schema, table_name, ordinal_position;

-- Drift check: any table without FORCE RLS or any unexpected privilege granted to PUBLIC / app_runtime
SELECT table_schema, table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema IN ('atithi_v14', 'atithi_product_v1')
  AND grantee IN ('PUBLIC', 'app_runtime')
  AND privilege_type IN ('DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
ORDER BY 1, 2, 3;
-- Expect: 0 rows!
```

---

## 4. Zero-Downtime Deploy & Instant Rollback Sequence

### 4.1 Zero-Downtime Deploy Sequence (Expand-and-Contract)

1. **Build & Pin Immutable Artifact Digests**:
   - Run `npm ci && npx tsc --noEmit && npm run build` (`deploy/staging/Dockerfile:16-28`).
   - Verify `node scripts/verify-release-readiness.mjs`, `node scripts/check-secrets.mjs --require-dist`, and bundle isolation grep (`Dockerfile:31`).
   - Pin exact `@sha256:...` digests for `node:22-alpine`, `nginx:1.27-alpine`, `postgres:16-alpine`, and built `atithiops-api` / `atithiops-web` images (`deploy/staging/Dockerfile:7-9`, `docker-compose.staging.yml:13-18`).
2. **Phase 1 — Expand Database Schema Ahead of Code**:
   - Execute additive SQL migrations (`001`–`033`) while **N-1** `api` containers continue serving live traffic.
   - Re-verify `app_runtime|f|f` and `0` disabled RLS tables.
3. **Phase 2 — Bring Up Standby Green `api` + `web` Pair**:
   - Launch Green `api` (`PORT=4000`, `127.0.0.1`, `NODE_ENV=production`, `REQUIRE_DURABLE_WEBHOOK_STORE=true`, `read_only: true`, `cap_drop: ALL`, `deploy/staging/docker-compose.staging.yml:226-275`) + `web` (`PORT=8080`, `nginx.conf`).
   - Wait for `GET http://127.0.0.1:4000/api/health` -> HTTP `200` with `{"status":"ok","databaseConnected":true,"dbHealth":{"ok":true}}` (`server/index.ts:621-630`, `Dockerfile:54-55`). When `v4HealthReadinessGuard.ts` routes are mounted, verify `/startupz` -> `200` and `/readyz` -> `200` (`checks.secrets='ok'`, `checks.memory='ok'`, `checks.db='ok'`, `checks.migrations='ok'`).
4. **Phase 3 — Shift Ingress & Drain Blue Cleanly**:
   - Switch host TLS terminator / Cloudflare Tunnel upstream from Blue `127.0.0.1:<blue_port>` to Green `127.0.0.1:<green_port>`.
   - Send `SIGTERM` to Blue `api`: `server/index.ts:2724-2739` closes listener acceptance, completes active HTTP handlers, calls `pgPool.end()`, and exits cleanly within `stop_grace_period: 15s` (`10_000 ms` force-exit safety timer in `server/index.ts:2738`). Once `v4HealthReadinessGuard.ts:317,481` is wired, `beginDrain('SIGTERM')` immediately flips `/readyz` to `503` (`reason: 'DRAINING'`) while `/livez` stays `200` during drain.
   - Keep Blue image + container stopped (not deleted) for `>= 24 hours` for instant pin-back.

### 4.2 Instant Rollback Sequence (`RTO <= 2 min` for App / `<= 30 min` for DB PITR)

| Scenario | Action Sequence | Verification |
|---|---|---|
| **App / UI / Route Regression (Schema Backward-Compatible)** | 1. Point ingress back to Blue upstream OR re-deploy previous pinned `@sha256` digest of `atithiops-api` & `atithiops-web`.<br>2. Confirm `api` boots cleanly (`SESSION_SECRET`, `PRODUCT_SESSION_SECRET`, `DATABASE_URL` unchanged).<br>3. Send `SIGTERM` to faulty Green container. | `GET /api/health` returns `200` (`databaseConnected: true`); smoke test login, `/api/v1/*`, and `/api/webhooks/razorpay` health. |
| **Active Financial / Webhook / Data Corruption** | 1. **Freeze Writers Immediately**: Stop `api` containers (`docker compose stop api`) and block webhook ingress (`503`) at `nginx` / Cloudflare.<br>2. Take forensic `pg_dump --format=custom` of damaged state for RCA.<br>3. Execute **Physical PITR Restore** (Section 2.2) to `recovery_target_time` just prior to bad release/tx.<br>4. Run Section 2.3 verification SQL (`app_runtime|f|f`, RLS, sealed triggers, balanced ledger, `worker_fee_paise=0`).<br>5. Cut over DB volume/endpoint and boot previous pinned Blue `api`+`web` digests. | Section 2.3 queries return `0` violations; `GET /api/health` returns `200`; monitor `payout_outbox` & `provider_webhook_attempts` for `0` unverified spikes. |

---

## 5. Incident Severity Matrix (SEV-0/1/2/3), Exact Alert Thresholds & Escalation Checklist

### 5.1 Severity Matrix & Grounded Alert Thresholds

| Severity | Exact Trigger / Threshold (Grounded in `origin/main` `5e29188`) | Ack / Mitigate SLA | Immediate Automated / Operator Action |
|---|---|---|---|
| **SEV-0**<br>*(Critical Security, Tenant Isolation, or Financial Integrity Breach)* | • Any table in `atithi_v14`/`atithi_product_v1` with `relrowsecurity=false` or `relforcerowsecurity=false` (`> 0`)<br>• Runtime DB identity `!= app_runtime|f|f` (`503 DB_ROLE_UNSAFE`, `server/v4DbSecurityGuards.ts:68-105`)<br>• Any `journal_lines` entry imbalanced (`DEBIT - CREDIT != 0`) or `assignments.worker_fee_paise != 0`<br>• Secrets/PII detected by `check-secrets.mjs` or unredacted log leak (`server/logger.ts`)<br>• Verified webhook HMAC bypass or unauthorized cross-tenant read/write | **Ack `<= 5 min`**<br>**Contain `<= 15 min`** | Freeze API writers (`stop api`), revoke compromised sessions (`UPDATE atithi_product_v1.sessions SET revoked_at = now()`), rotate leaked secrets via vault, engage Security + DPDP Officer, initiate PITR if ledger tampered. |
| **SEV-1**<br>*(Production Outage, Payment/DB Unavailability, or Quarantine Spike)* | • `GET /api/health` returns `503` (`databaseConnected: false` / `checkPgHealth` timeout `> 3,000 ms`, `server/db.ts:10`, `server/index.ts:609-619`) for `>= 2` consecutive checks (`30–60s`)<br>• `/readyz` or `/startupz` returns `503` (`DB_TIMEOUT > 1,500 ms`, `DB_UNAVAILABLE`, `SECRET_MISSING`, `MIGRATION_BEHIND < 033`, or `MEMORY_PRESSURE`: heapUsed `> 1,073,741,824 B` / RSS `> 1,610,612,736 B` / heap ratio `> 0.92`, `v4HealthReadinessGuard.ts:26-34`)<br>• HTTP `5xx` error rate `>= 5%` over `2 min`<br>• `payout_outbox` `DEAD_LETTER` count `>= 1` (`[SUBMISSION_UNKNOWN_QUARANTINED]`, `server/payoutWorker.ts`) or `503 DURABLE_STORE_REQUIRED` on live webhooks (`server/index.ts:988,1237`) | **Ack `<= 10 min`**<br>**Mitigate `<= 30 min`** | Roll back `api`/`web` digest if post-deploy; check PG16 lock/connection saturation (`max: 10` pool); hold payout dispatch (`RAZORPAYX` stays fail-closed) until `DEAD_LETTER` reconciled manually. |
| **SEV-2**<br>*(Degraded Dependencies, Retry Pressure, Backup Lag, or Schema Drift)* | • `checkPgHealth.latencyMs > 500 ms` sustained `5 min`<br>• Any of 5 rails returning `503 PROVIDER_UNAVAILABLE` (`server/v4ExternalProviderGate.ts`)<br>• Webhook retries reaching `attempt_no >= 3/6` (`RETRY_WAIT`, `5s–300s` backoff, `v4WebhookRetryPolicy.ts:27-30`) or timestamp replay rejections `401` (`> 300s` skew, `v4WebhookCryptoGuard.ts:15`)<br>• Rate limit `429` spikes (`nginx` `> 10 r/s burst 20`, `nginx.conf:10,88`; app sliding-window `> 60 req/60s` per key or `> 2,000` global, `v4SecurityMiddlewareBundle.ts:31-33`)<br>• Logical backup age `> 7 h` (missed 6h window), WAL lag `> 10 min`, `pg_stat_archiver.failed_count > 0`, or schema drift detected | **Ack `<= 30 min`**<br>**Resolve `<= 4 h`** | Inspect external provider status & `staging.env` format gates; diagnose slow PG queries / lock waits; re-trigger encrypted `pg_dump` or fix WAL `archive_command` before local disk WAL fills. |
| **SEV-3**<br>*(Low / Preventative Hygiene & Capacity Warning)* | • Container memory `> 75%` of cap (`1024m` `api` / `1536m` `postgres`, `docker-compose.staging.yml:273,324`)<br>• Monthly `restore-drill.sh` non-blocking warning or unpinned image digest on non-prod<br>• Migration `019`–`033` staging Compose parity backlog | **Ack next business day** | Schedule capacity tune, digest pin PR, or Compose migration alignment before next release cut. |

### 5.2 Escalation Owner Checklist

| Role / Owner | Primary Responsibilities During Incident | Verification / Handoff Artifact |
|---|---|---|
| **1. Incident Commander (IC)** | Declares SEV-0..3, opens incident timeline channel, enforces 15-min/30-min status cadence, authorizes freeze or PITR | Written incident log (UTC timestamps, affected tenant IDs hashed/redacted — **zero raw PII**) |
| **2. Primary Backend & PG16 On-Call** | Executes `/api/health` / `pg_stat_activity` / `pg_stat_archiver` triage, runs Blue digest rollback or physical PITR drill/restore, runs Section 2.3 verification SQL | Passing output of `app_runtime|f|f`, `rls_disabled=0`, `force_rls_disabled=0`, `unbalanced_entries=0` |
| **3. Security & DPDP Compliance Officer** | Leads SEV-0 containment, audits `dpdp_request_outcomes` / `audit_events` / `marketplace_audit_log`, verifies zero secret/PII leakage (`logger.ts` / `check-secrets.mjs`), manages 72h regulatory notice if DPDP personal data impacted | Secret rotation confirmation + session revocation SQL count + DPDP impact assessment |
| **4. Finance & Payout Rail Owner** | Freezes/audits RazorpayX payout outbox (`DEAD_LETTER` / `[SUBMISSION_UNKNOWN_QUARANTINED]`), reconciles UTRs against `atithi_v14.payout_outbox` & `payout_reversals`, confirms `worker_fee_paise = 0` | Reconciled outbox report + zero unverified auto-retries on ambiguous payouts |
| **5. Release & Infrastructure Owner** | Verifies immutable `@sha256` image pins, Cloudflare R2/S3 Object Lock state, `age` public/offline-private key split, and schedules post-incident CI regression test PR | Updated `.github/workflows/ci.yml` / test regression preventing recurrence |
