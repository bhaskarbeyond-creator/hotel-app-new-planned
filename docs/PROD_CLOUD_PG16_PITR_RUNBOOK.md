# Production Cloud PostgreSQL 16.16, PITR & Release Runbook (docs/PROD_CLOUD_PG16_PITR_RUNBOOK.md)

**Target Service Profile:** AtithiOps V4 (Node / Express / TS + PostgreSQL 16.16 + FORCE RLS + least-privilege app_runtime)
**Release Snapshot Baseline (Stated Target):** WIRED = 200/288 (69.44%), VERIFIED = 0/288, 9/9 router slices MOUNTED_V1
**Audit Grounding Note:** Repository file and line citations below are verified directly from the workspace codebase (db/, deploy/staging/, server/, scripts/, .env.example), where migrations 001 through 033 exist on disk and server/index.ts is implemented on node:http. Any Express wrapper, 9-slice router filenames beyond 033 / server/index.ts, cloud account identifiers, and live host/bucket coordinates absent from this snapshot are explicitly marked **TBD_FROM_PROD_ENV**.

---

## 1. Database Role Separation, FORCE RLS & Zero-Downtime Migration Rollout

### 1.1 Role Separation Matrix (migration_owner vs app_runtime)

| Role | Purpose | Privileges & Attributes | Enforcement Reference |
| --- | --- | --- | --- |
| migration_owner (DDL Admin / Postgres Superuser or Scoped Owner) | Executes db/migrations/*.sql and GRANT/REVOKE DDL in CI/CD one-shot migrate job **only** | Schema DDL owner; **NEVER** exposed in API/web container env (deploy/staging/docker-compose.staging.yml:8,225) | deploy/staging/docker-compose.staging.yml:22-78,225 |
| app_runtime | Sole role used by runtime API DATABASE_URL and withTenantTx(..., { role: 'app_runtime' }) | NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS LOGIN; search_path = atithi_v14, pg_temp; DELETE, TRUNCATE revoked on all tables in atithi_v14 & atithi_product_v1; UPDATE revoked on users and all append-only ledger/audit/KYC/DPDP/webhook tables; INSERT, UPDATE, DELETE, TRUNCATE revoked on atithi_v14.sponsor_budget_wallets | deploy/staging/docker-compose.staging.yml:45-55,84-213; server/db.ts:84-101; db/migrations/031, 032, 033 |
| pg_backup_ro | Logical backup sidecar (pg_dump / read-only PITR export) | Read-only dump role (pg_read_all_data or explicit SELECT grants); encrypted off-host via age public key only | deploy/staging/docker-compose.staging.yml:342-350 |

**Fail-Closed Runtime Identity Guard (Pre-Traffic & Migration Gate):**

 code Bash
```
# Reject any DATABASE_URL with ?user= override or non-app_runtime identity (mirrors docker-compose.staging.yml:45-55,209-213)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc \
  "SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;"
# MUST output exact string:
# app_runtime|f|f
```

- Prod PG instance minor version check (target 16.16):

 code Bash
```
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "SHOW server_version;"
# Expected: 16.16 (...) — verify exact cloud patch string: TBD_FROM_PROD_ENV
```

- Prod DB endpoint / VPC / Cloud SQL or RDS instance ID / CA cert path: **TBD_FROM_PROD_ENV**.

---

### 1.2 FORCE RLS & Least-Privilege Verification SQL

Run as migration_owner after every migration or restore drill (adapted directly from deploy/staging/restore-drill.sh:80-216):

 code SQL
```
-- 1. Verify ZERO tables in application schemas lack ENABLE RLS or FORCE RLS
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
   AND c.relkind = 'r'
   AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
 ORDER BY 1, 2;
-- MUST return 0 rows.

-- 2. Verify every RLS table has an active tenant isolation policy referencing require_tenant_id()
SELECT c.relnamespace::regnamespace AS schema_name,
       c.relname AS table_name,
       p.policyname,
       pg_get_expr(p.polqual, p.polrelid) AS using_expr,
       pg_get_expr(p.polwithcheck, p.polrelid) AS with_check_expr
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_policies p
    ON p.schemaname = n.nspname
   AND p.tablename = c.relname
 WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
   AND c.relkind = 'r'
   AND p.policyname IS NULL;
-- MUST return 0 rows (no RLS-enabled table left policy-less).

-- 3. Verify app_runtime role attributes, search_path, and absence of DELETE/TRUNCATE grants
SELECT rolname, rolsuper, rolbypassrls, rolinherit, rolcreatedb, rolcreaterole, rolconfig
  FROM pg_roles
 WHERE rolname = 'app_runtime';
-- Required: rolsuper=false, rolbypassrls=false, rolinherit=false, search_path=atithi_v14, pg_temp

SELECT table_schema, table_name, privilege_type
  FROM information_schema.role_table_grants
 WHERE grantee = 'app_runtime'
   AND table_schema IN ('atithi_v14', 'atithi_product_v1')
   AND privilege_type IN ('DELETE', 'TRUNCATE');
-- MUST return 0 rows.

-- 4. Verify fail-closed tenant transaction semantics under app_runtime
BEGIN;
SET LOCAL ROLE app_runtime;
SELECT count(*) FROM atithi_product_v1.sessions;
-- MUST fail with SQLSTATE referencing missing/unset app.tenant_id via require_tenant_id()!
ROLLBACK;
```

---

### 1.3 Zero-Downtime Migration Rollout & 0 CASCADE Enforcement

1. **Mandatory Pre-Apply Static Checks (Before touching Prod DB):**
   
   - **Zero CASCADE Check:** Reject any DROP ... CASCADE or destructive TRUNCATE in pending SQL migrations (verified clean across db/migrations/*.sql and db/rollback.sql:1):
     
      code Bash
     ```
     grep -rnE '\bCASCADE\b|\bTRUNCATE\b' db/migrations/ && echo "FAIL: forbidden DDL" && exit 1 || echo "PASS: 0 CASCADE/TRUNCATE"
     ```
   - **Expand-Contract / Additive Rules** (as modeled in db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql:1-112):
     
     - CREATE TABLE IF NOT EXISTS, ADD COLUMN IF NOT EXISTS ... NULL (never add un-defaulted NOT NULL or table-rewriting locks inline with live traffic).
     - Add new constraints with NOT VALID, followed by separate VALIDATE CONSTRAINT under bounded lock_timeout.
     - Add indexes with CREATE INDEX CONCURRENTLY IF NOT EXISTS outside BEGIN ... COMMIT blocks if table size exceeds threshold (**TBD_FROM_PROD_ENV** for row-count threshold).
     - Every new tenant table **MUST** include tenant_id UUID NOT NULL, ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY, tenant_isolation policy, and explicit app_runtime GRANT/REVOKE inside IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime').
   - **Double-Apply Idempotency Test:** Apply candidate migrations **twice** sequentially against an ephemeral clone of Prod/Staging schema (via deploy/staging/restore-drill.sh target DB) and assert zero errors and identical schema/policy state.
2. **Live Rollout Sequence (Under Maintenance Lock Timeout):**
   
    code SQL
   ```
   SET lock_timeout = '3000ms';
   SET statement_timeout = '15000ms';
   ```
   
   1. Confirm fresh pre-migration PITR checkpoint / snapshot + WAL LSN recorded (SELECT pg_current_wal_lsn();).
   2. Ensure backwards-compatible N-1 code compatibility (old app pods must still run while additive migration lands).
   3. Run one-shot migrate job (migration_owner credentials only; ensure exact ordered list includes all migrations up to **033**+ or current Prod manifest version **TBD_FROM_PROD_ENV** — note deploy/staging/docker-compose.staging.yml:57-75 currently lists 001–018 and must be kept synced with db/migrations/* in prod runner).
   4. Record applied version in schema_migrations (required by server/v4HealthReadinessGuard.ts:441: SELECT MAX(version) AS version FROM schema_migrations).
   5. Re-run 1.2 FORCE RLS & app_runtime verification SQL.
   6. Only then promote Canary N+1 API pods (2.3 / 4.1).

---

## 2. PITR Backup & Restore Drill (PG 16.16)

### 2.1 Cloud Storage, archive_mode & Backup Cadence

| Parameter | Configuration / Command | Source / Status |
| --- | --- | --- |
| PostgreSQL Engine Version | 16.16 | Prompt target (TBD_FROM_PROD_ENV verify via SHOW server_version;) |
| wal_level | replica (minimum) or logical | **TBD_FROM_PROD_ENV** |
| archive_mode | on | **TBD_FROM_PROD_ENV** |
| archive_command | Streams compressed + age-encrypted WAL segments to immutable object bucket (test ! -f or provider atomic upload, non-zero exit on failure) | **TBD_FROM_PROD_ENV** |
| archive_timeout | 60s–300s (caps WAL exposure window during low-traffic night hours) | **TBD_FROM_PROD_ENV** |
| Base Backup (pg_basebackup) | Daily physical base backup (pg_basebackup -D - -Ft -z -Xs -P -> age -r "$AGE_RECIPIENT_PUBLIC_KEY" -> Object Storage with Object Lock WORM) | **TBD_FROM_PROD_ENV** |
| Logical Dump Sidecar (pg_dump) | Every 6 hours (21600s): pg_dump --format=custom --no-owner \| age -r "$AGE_RECIPIENT_PUBLIC_KEY" \| rclone rcat ... | deploy/staging/docker-compose.staging.yml:346-349 (Bucket/Endpoint: **TBD_FROM_PROD_ENV**) |
| Encryption Key Custody | Public age1... recipient key ONLY on DB/backup host; offline private AGE_SECRET_KEY in KMS/offline HSM vault | deploy/staging/docker-compose.staging.yml:344,349 |
| Bucket / WAL Prefix / Retention / Object Lock | WORM retention days + cross-region replication bucket | **TBD_FROM_PROD_ENV** |
| RPO Target | Continuous WAL archive bound (e.g., <= 5 minutes WAL window) | **TBD_SIGN_OFF** (Finance & CTO sign-off required) |
| RTO Target | Restore + verify + DNS/LB cutover (e.g., <= 30–60 minutes) | **TBD_SIGN_OFF** (Ops & Business sign-off required) |

**Daily Backup & WAL Health Check SQL (run on primary):**

 code SQL
```
SELECT archived_count,
       last_archived_wal,
       last_archived_time,
       failed_count,
       last_failed_wal,
       last_failed_time,
       now() - last_archived_time AS wal_archive_lag
  FROM pg_stat_archiver;
-- Alert if failed_count > 0 or wal_archive_lag > interval '10 minutes' (exact threshold: TBD_FROM_PROD_ENV)
```

---

### 2.2 Non-Destructive PITR Restore Drill Procedure

Run **monthly** (and prior to any major schema cutover) into an **isolated recovery instance or temporary database** — **NEVER** overwrite live Prod during a drill.

#### Option A: Physical PITR Recovery (pg_basebackup + WAL replay to target ISO-8601 UTC timestamp)

1. Provision isolated recovery PG 16.16 data dir (RESTORE_DATA_DIR, **TBD_FROM_PROD_ENV**), empty & chmod 0700.
2. Decrypt and unpack latest verified pg_basebackup preceding target RECOVERY_TARGET_TIME using off-host/vault age identity ($AGE_IDENTITY_FILE, KMS-decrypted in ephemeral RAM/tmpfs only):
   
    code Bash
   ```
   age --decrypt -i "$AGE_IDENTITY_FILE" "$BASEBACKUP_FILE" | tar -xvf - -C "$RESTORE_DATA_DIR"
   ```
3. Configure postgresql.auto.conf + recovery.signal in $RESTORE_DATA_DIR (bound to loopback/isolated subnet only, **no external network**, **no outbound webhooks**):
   
    code Ini
   ```
   restore_command = 'age --decrypt -i /run/secrets/age_identity.txt /mnt/wal_cache/%f.age > %p'  # Exact provider fetch command: TBD_FROM_PROD_ENV
   recovery_target_time = 'YYYY-MM-DD HH:MM:SS+00'
   recovery_target_action = 'promote'
   ```
   
    code Bash
   ```
   touch "$RESTORE_DATA_DIR/recovery.signal"
   ```
4. Start isolated PG 16.16 instance and wait until recovery completes (pg_is_in_recovery() becomes false):
   
    code Bash
   ```
   psql "$DRILL_ADMIN_URL" -Atc "SELECT pg_is_in_recovery(), pg_last_xact_replay_timestamp();"
   ```

#### Option B: Logical Custom-Dump Verification (deploy/staging/restore-drill.sh)

 code Bash
```
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD="$DRILL_PG_PASSWORD" \
  ./deploy/staging/restore-drill.sh /path/to/backup.dump.age /run/secrets/age_identity.txt
```

Notice deploy/staging/restore-drill.sh:71-75 passes **--no-owner WITHOUT --no-acl**, explicitly preserving app_runtime table/schema/function ACL grants for verification.

#### Exact Restore Verification Commands (Mandatory Pass Criteria for Both A & B)

 code Bash
```
# 1. Version & recovery completion check
psql "$DRILL_ADMIN_URL" -v ON_ERROR_STOP=1 -Atc "SELECT version(), pg_is_in_recovery();"

# 2. Schema, table count, FORCE RLS, and app_runtime privilege checks (from deploy/staging/restore-drill.sh:80-216)
psql "$DRILL_ADMIN_URL" -v ON_ERROR_STOP=1 -f - <<'SQL'
SELECT COUNT(*) AS missing_or_unforced_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
   AND c.relkind = 'r'
   AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);
-- Expected: 0

SELECT rolname || '|' || rolsuper || '|' || rolbypassrls AS runtime_role
  FROM pg_roles WHERE rolname = 'app_runtime';
-- Expected: app_runtime|f|f

SELECT MAX(version) AS latest_migration FROM schema_migrations;
-- Expected >= 033 (exact prod migration ceiling: TBD_FROM_PROD_ENV)

-- 3. Ledger double-entry balance invariant check (zero unbalanced journal entries)
SELECT COUNT(*) AS unbalanced_entries
  FROM (
    SELECT entry_id, SUM(CASE WHEN side = 'DEBIT' THEN amount_paise ELSE -amount_paise END) AS net
      FROM atithi_v14.journal_lines
     GROUP BY entry_id
    HAVING SUM(CASE WHEN side = 'DEBIT' THEN amount_paise ELSE -amount_paise END) <> 0
  ) bad;
-- Expected: 0 (verify exact column names against 001_atithi_v14.sql on live snapshot)
SQL

# 4. Exact per-table row counts vs pre-incident monitoring baseline
psql "$DRILL_ADMIN_URL" -v ON_ERROR_STOP=1 -c "
SELECT n.nspname, c.relname,
       (xpath('/row/cnt/text()', query_to_xml(format('SELECT COUNT(*) AS cnt FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint AS exact_rows
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1') AND c.relkind = 'r'
 ORDER BY 1, 2;"
```

1. Tear down drill database/instance cleanly (dropdb exit code checked explicitly per deploy/staging/restore-drill.sh:58-61), scrub decrypted /run/secrets/age_identity.txt from tmpfs, and archive signed verification output (without any row PII).

---

## 3. Fail-Closed Environment & Secret Matrix

**Non-Negotiable Rules:**

- Every secret MUST be injected from Cloud KMS / HashiCorp Vault / Secret Manager at runtime (TBD_FROM_PROD_ENV secret path/ARN). **Zero hardcoded defaults, zero .env committed secrets, zero plaintext tokens in logs or probes.**
- server/v4ExternalAdapters.ts:152-200, server/v4ExternalProviderGate.ts, and server/v4HealthReadinessGuard.ts:344-356 reject blanks and placeholder strings (changeme, placeholder, tbd, test_key, mock, dummy, etc.) and fail closed with HTTP 503.

| Variable | Owner / Secret Store | Required in Prod? | Fail-Closed Behavior When Missing / Weak | Repo Reference |
| --- | --- | --- | --- | --- |
| NODE_ENV | Runtime config | **YES (production)** | Disables dev seed/fallbacks; enforces DB & secret length invariants | server/index.ts:392,396; server/auth.ts:73 |
| PORT | Runtime config | **YES** | Port bound by API server (4000 in staging container; cloud ingress port TBD_FROM_PROD_ENV) | .env.example:17; deploy/staging/Dockerfile:38 |
| DATABASE_URL | KMS / Vault Secret | **YES** | Throws DATABASE_URL_REQUIRED_IN_PRODUCTION on boot; must use app_runtime role, no ?user= override | server/index.ts:394-398; server/db.ts:46-49; docker-compose.staging.yml:45-55 |
| PGSSLMODE | Runtime config | **YES (require or verify-full)** | When require, server/db.ts:60 enforces ssl: { rejectUnauthorized: true } | server/db.ts:51,60; .env.example:15 |
| SESSION_SECRET | KMS / Vault Secret (>= 32 chars) | **YES** | Throws SESSION_SECRET_REQUIRED_IN_PRODUCTION or SESSION_SECRET_TOO_WEAK_IN_PRODUCTION | server/auth.ts:70-82; v4HealthReadinessGuard.ts:35-38 |
| PRODUCT_SESSION_SECRET | KMS / Vault Secret (>= 32 chars, distinct from SESSION_SECRET) | **YES** | Fails /readyz & /startupz with 503 SECRET_MISSING; rejects cross-audience tokens | server/index.ts:265,405; v4HealthReadinessGuard.ts:36-38,344-356,524-542 |
| ADMIN_MFA_ENC_KEY | KMS / Vault Secret (32-byte hex/base64) | **YES** | Fails closed outside development/test (never falls back to PRODUCT_SESSION_SECRET) | server/adminMfa.ts:152-195; adminMfa.test.ts:60 |
| ENFORCE_ADMIN_MFA_STEP_UP | Runtime config | **YES (true)** | Enforces cryptographic TOTP step-up digest binding on sensitive ADMIN mutations | .env.example:5; server/productApi.ts:2502 |
| INTERNAL_API_TOKEN | KMS / Vault Secret (>= 32 bytes) | **YES** | Internal engine endpoints reject via timing-safe bearer comparison (401) | server/index.ts:121-127,369 |
| QR_SIGNING_SECRET | KMS / Vault Secret (>= 32 bytes) | **YES** | Fails closed on QR mint/verify/redeem | server/index.ts:248,370 |
| SERVER_KYC_PEPPER | KMS / Vault Secret (>= 32 bytes) | **YES** | Required for Aadhaar/PAN tokenized digest & fraud gate settlement eval | server/index.ts:250,371; v4ExternalAdapters.ts:106,114 |
| OVERRIDE_SIGNING_SECRET | KMS / Vault Secret (>= 32 bytes) | **YES** | Required for signed floor-override approvals | server/index.ts:252,372 |
| REQUIRE_DURABLE_WEBHOOK_STORE | Runtime config | **YES (true)** | Always enforced when NODE_ENV=production (503 DURABLE_STORE_REQUIRED if PG unavailable — cannot be bypassed by 'false') | server/index.ts:469-470; integrations.test.ts:872 |
| ALLOWED_ORIGINS | Runtime config | **YES** | Exact CORS/Origin CSRF enforcement on state-changing cookie requests | .env.example:2 |
| APP_TIMEZONE | Runtime config | **YES (Asia/Kolkata)** | Canonical IST (UTC+05:30) compliance expiry & daily muster boundary | .env.example:3 |
| MAINTENANCE_MODE | Runtime flag | Operational (false normal) | Enables graceful read-only/maintenance posture during planned cutovers (TBD_FROM_PROD_ENV exact handler scope) | .env.example:8 |
| PAYMENT_PROVIDER | Runtime config | **YES** | UNCONFIGURED fails closed on payment execution rails | server/index.ts:367; .env.example:11 |
| RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_PAYMENTS_WEBHOOK_SECRET | KMS / Vault Secret | When Payments enabled | Explicit webhook secret required (L450 forbids fallback to RAZORPAY_WEBHOOK_SECRET); 503 when unset | server/index.ts:450-461 |
| RAZORPAY_WEBHOOK_SECRET, RAZORPAY_WEBHOOK_TENANT_ID, RAZORPAY_WEBHOOK_TENANT_MAP | KMS / Vault Secret | When legacy/DBT webhooks enabled | 503 fail-closed when missing; resolves tenant server-side | server/index.ts:368,373-391 |
| RAZORPAYX_KEY_ID (^rzp_live_...), RAZORPAYX_KEY_SECRET, RAZORPAYX_ACCOUNT_NUMBER (8-20 digits) | KMS / Vault Secret (CA/Legal gated) | Legal-gated | 503 PROVIDER_UNAVAILABLE (RAZORPAYX_DBT); scripts/verify-release-readiness.mjs bans fake live claims without keys | server/v4ExternalProviderGate.ts:110-131 |
| WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_WABA_ID, WHATSAPP_APP_SECRET, WHATSAPP_WEBHOOK_VERIFY_TOKEN, WHATSAPP_API_VERSION, WHATSAPP_PRODUCTION_ENABLED, WHATSAPP_SANDBOX_MODE, WHATSAPP_SANDBOX_ALLOWLIST | KMS / Vault Secret + config | When WA live | Fails closed 503; nginx access_log off on /api/integrations/whatsapp/webhook prevents verify token logging | server/index.ts:433-449; nginx.conf:63-65; v4ExternalAdapters.ts:94-101 |
| SMS_PROVIDER_API_KEY, SMS_SENDER_ID, OTP_HMAC_SECRET | KMS / Vault Secret | Legal-gated (SMS_WHATSAPP_OTP) | 503 PROVIDER_UNAVAILABLE when missing/placeholder | server/v4ExternalProviderGate.ts:154-190 |
| EPFO_TRRN_API_KEY, EPFO_ESTABLISHMENT_CODE, ESIC_EMPLOYER_CODE | KMS / Vault Secret | Legal-gated (EPFO_ESIC_TRRN) | 503 PROVIDER_UNAVAILABLE when missing/placeholder | server/v4ExternalProviderGate.ts:132-153 |
| EKYC_PROVIDER_API_KEY, EKYC_PROVIDER_SECRET, PAN_VERIFICATION_API_KEY, PAN_VERIFICATION_SECRET | KMS / Vault Secret | Legal-gated (EKYC / PAN_VERIFICATION) | 503 PROVIDER_UNAVAILABLE when missing/placeholder | server/v4ExternalAdapters.ts:102-117; v4ExternalProviderGate.ts:191+ |
| GST_FILING_API_KEY, GST_FILING_CLIENT_ID, GST_FILING_CLIENT_SECRET, DPDP_DPO_EMAIL, DPDP_EXPORT_SIGNING_SECRET | KMS / Vault Secret | Legal-gated (GST_TALLY_FILING, DPDP_LEGAL_EXPORT) | 503 PROVIDER_UNAVAILABLE / PROVIDER_NOT_CONFIGURED | server/v4ExternalAdapters.ts:118-133 |
| FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY, SMTP_HOST, SMTP_USER, SMTP_PASS | KMS / Vault Secret | Optional (PUSH_FCM, EMAIL_SMTP) | 503 PROVIDER_NOT_CONFIGURED if unconfigured | server/v4ExternalAdapters.ts:134-149 |
| PRODUCT_DEMO_PASSWORD_MAP | Dev/Test ONLY | **FORBIDDEN in Prod (must be UNSET)** | Ignored when NODE_ENV === 'production' (server/productApi.ts:2446) | server/productApi.ts:2446 |
| BACKUP_PG_USER, BACKUP_PG_PASSWORD, AGE_RECIPIENT_PUBLIC_KEY, RCLONE_* | Backup sidecar secret scope **only** | **FORBIDDEN in API container** | Must never exist inside api or web runtime environment | deploy/staging/docker-compose.staging.yml:8,225,340-350 |

---

## 4. Deploy Canary, Readiness Checks, Rollback Triggers & Incident Escalation

### 4.1 Pre-Deploy Artifact & Integrity Gates (CI)

Run against release candidate commit SHA before container push:

1. npm ci (lockfile SHA check) -> npm run build -> npm run lint (tsc --noEmit).
2. node scripts/verify-release-readiness.mjs (validates package-lock.json, 0 dark:* classes, 0 legacy city pilot strings, honest non-live DBT disclosure).
3. node scripts/check-secrets.mjs (validates zero hardcoded keys, dangerous DOM sinks, dev-dist/, or blueprint leaks in dist/ and dist/sw.js).
4. node scripts/check-ui-rollout-gates.mjs (verifies initialCssGzBytes <= 9,724 B, 0 legacy Tailwind classes, 0 touch-target violations).
5. Verify no backend/server packages leaked into frontend dist/ (deploy/staging/Dockerfile:31).
6. Container image digests pinned via @sha256:... (deploy/staging/Dockerfile:8-9, docker-compose.staging.yml:14-18). Exact Cloud Registry & Cluster names: **TBD_FROM_PROD_ENV**.

### 4.2 Health & Readiness Probes (/api/health, /livez, /readyz, /startupz)

| Probe Endpoint | Repo Implementation | Expected HTTP 200 Payload | Fail-Closed 503 Behavior |
| --- | --- | --- | --- |
| GET /api/health | server/index.ts:596-631 (container healthcheck at Dockerfile:54-55) | { "status": "ok", "service": "atithiops-api", "paymentMode": "...", "webhookSecretConfigured": <bool>, "dbMode": "postgres", "databaseConnected": true, "dbHealth": { "ok": true, "latencyMs": <n> } } | Returns 503 { "status": "degraded", "databaseConnected": false } when checkPgHealth fails or times out (3,000 ms, server/db.ts:10,125-166). **Note:** If activePgPool were null, /api/health returns 200 with databaseConnected: false, except server/index.ts:396-398 throws on boot in NODE_ENV=production without DATABASE_URL. |
| GET /livez | server/v4HealthReadinessGuard.ts:460-475 | 200 { "ok": true, "status": "ok", "probe": "livez" } (stays 200 during SIGTERM drain so active requests finish cleanly) | Process dead / unresponsive only |
| GET /readyz | server/v4HealthReadinessGuard.ts:477-671 | 200 confirming draining=false, startup='ok', secrets='ok', memory='ok', db='ok', migrations='ok' (>= 033 / Prod target) | Immediate 503 (Cache-Control: no-store, zero stack/DB leaks) on DRAINING, STARTUP_PENDING, SECRET_MISSING, MEMORY_PRESSURE (heap > 1GiB or rss > 1.5GiB or ratio > 0.92), DB_TIMEOUT/DB_UNAVAILABLE (1.5s), or MIGRATION_BEHIND/MIGRATION_TIMEOUT |
| GET /startupz | server/v4HealthReadinessGuard.ts:477-674 | Same strict boot gate; blocks LB traffic attachment until boot, secrets, PG16 ping, and schema_migrations version pass | 503 with reason code; prevents cold-start 500s |

**Note on Prod Mount Verification:** Confirm in runtime startup wiring whether /livez, /readyz, and /startupz (v4HealthReadinessGuard) are mounted alongside /api/health (server/index.ts:596) in the 9/9 MOUNTED_V1 Express/Node entrypoint (**TBD_FROM_PROD_ENV**).

### 4.3 Canary Rollout Steps (Zero-Downtime Sequence)

1. **Stage 0 (Baseline):** Confirm 0 active SEV-1/SEV-2 incidents, pg_stat_archiver.failed_count = 0, and Prod /api/health green (databaseConnected: true, dbHealth.latencyMs < 50ms).
2. **Stage 1 (Schema):** Apply additive 0 CASCADE migration (1.3) + run 1.2 FORCE RLS & app_runtime|f|f verification SQL.
3. **Stage 2 (Canary Deploy — TBD_FROM_PROD_ENV traffic %, e.g. 5–10% or 1 replica):**
   
   - Deploy new immutable image digest (node:22-alpine non-root UID 1000, read_only FS, no-new-privileges, cap_drop: ALL).
   - Verify /startupz -> 200, /readyz -> 200, /api/health -> 200 (databaseConnected: true).
   - Observe **15 minutes** minimum (TBD_FROM_PROD_ENV exact soak duration):
     
     - HTTP 5xx rate, /api/health failures, 403 ACCESS_DENIED (42501 RLS errors), 409/400 spikes, and PG pool idle error codes ([pg-pool] idle client error code=... in server/db.ts:74).
     - Confirm webhook endpoints (razorpay/payments/webhook, webhooks/razorpay, integrations/whatsapp/webhook) verify HMACs without 503 SECRET_MISSING or DURABLE_STORE_REQUIRED.
     - Confirm **zero** raw PII/tokens/secrets in structured pino logs.
4. **Stage 3 (Progressive Promotion -> 50% -> 100%):**
   
   - Graceful SIGTERM on N-1 instances triggers immediate /readyz -> 503 DRAINING (server/v4HealthReadinessGuard.ts:480-499) and stops traffic before stop_grace_period: 15s (deploy/staging/docker-compose.staging.yml:275).
   - After 100% cutover, verify Manifest count telemetry matches expected 200/288 WIRED, 0/288 VERIFIED (honest unverified telemetry preserved until CTL-09 SHA-bound evidence lands), 9/9 MOUNTED_V1.

---

### 4.4 Hard Rollback Triggers & Exact Sequence

**Immediate Automatic / On-Call Rollback Triggers:**

- Any FORCE RLS (relforcerowsecurity = false) or app_runtime privilege check failure (runtime_identity != 'app_runtime|f|f').
- Any cross-tenant data visibility report or unexplained 42501 spike (SEV-1).
- Canary 5xx rate > TBD_FROM_PROD_ENV (recommended fail trigger: >= 1% over 3 consecutive minutes) or /readyz//api/health returning 503.
- P95 API latency > TBD_FROM_PROD_ENV or DB connection pool exhaustion (PG_HEALTH_TIMEOUT > 3,000 ms).
- Ledger imbalance (SUM(debit - credit) != 0), duplicate DBT payout outbox claims, or webhook HMAC failures on valid provider traffic.

**Rollback Execution Sequence (App First, DB Only When Necessary):**

1. **App Traffic Shift (Target < 2 min):** Repoint load balancer / scale N-1 pinned image digest back to 100% and scale down N+1 canary (STOPSIGNAL SIGTERM drains cleanly via /readyz -> 503 DRAINING). Because migrations (1.3) are **strictly additive / expand-only**, N-1 application code continues operating safely against the updated schema without touching DB data!
2. **Feature / External Rail Isolation (If localized):** Set affected flag/circuit breaker (e.g., MAINTENANCE_MODE=true or pause payout worker / RAZORPAYX_* rail if external provider defect) — exact runtime flag paths: **TBD_FROM_PROD_ENV**.
3. **Database Rollback (Last Resort — ONLY if corrupt writes occurred):**
   
   - Put API into maintenance mode / stop write pods so no split-brain writes occur.
   - **DO NOT** run destructive db/rollback.sql against populated Prod! db/rollback.sql:1-69 drops the entire atithi_v14 schema (0 CASCADE, for disposable local/CI reset only).
   - Instead, recover via **Section 2.2 Option A PITR** to the exact pre-incident UTC timestamp/LSN onto a fresh PG 16.16 instance, execute all verification SQL in 2.2 (relforcerowsecurity, app_runtime|f|f, ledger balance 0, row counts), and swap DATABASE_URL endpoint in Vault/KMS + restart API pods.

---

### 4.5 Incident Escalation & Ownership Matrix

| Severity | Scope & Trigger Examples | Initial Ack SLA | Primary Owner | Escalation Chain |
| --- | --- | --- | --- | --- |
| **SEV-1 (Critical)** | Tenant RLS isolation breach; double-credit / ledger imbalance; full Prod outage (/api/health 503 > 2m); app_runtime escalation; unrecoverable DB corruption requiring PITR | **TBD_SIGN_OFF** (recommended <= 5 min) | On-Call SRE / Platform Lead (**TBD_FROM_PROD_ENV**) | Engineering Lead -> CTO / Founder -> Legal/DPO (if DPDP breach) (**TBD_FROM_PROD_ENV**) |
| **SEV-2 (High)** | Sustained webhook pipeline 5xx/backlog; MFA/cookie auth lockout; Canary rollback triggered; WAL archive_command failing > 15m | **TBD_SIGN_OFF** (recommended <= 15 min) | Backend / Payments On-Call (**TBD_FROM_PROD_ENV**) | Platform Lead -> Ops / Merchant Support Lead (**TBD_FROM_PROD_ENV**) |
| **SEV-3 (Medium)** | Single non-critical external provider 503 (e.g., WhatsApp/SMTP degraded while core DB/attendance healthy); elevated latency within SLA | **TBD_SIGN_OFF** (recommended <= 1 hour) | Service Area Owner (**TBD_FROM_PROD_ENV**) | Next-business-day Engineering Triage (**TBD_FROM_PROD_ENV**) |
| **SEV-4 (Low)** | Monthly restore drill minor variance; non-blocking UI/copy defect; staging-only drift | **TBD_SIGN_OFF** (next business day) | QA / Release Manager (**TBD_FROM_PROD_ENV**) | Weekly Engineering Review (**TBD_FROM_PROD_ENV**) |

**Cloud / Infrastructure Emergency Contacts:**

- Primary Cloud Hosting / Managed PG Support Portal & Account ID: **TBD_FROM_PROD_ENV**
- KMS / Secrets Vault Admin & Break-Glass age Custodian Pair (2-person rule): **TBD_FROM_PROD_ENV**
- Payment Gateway / RazorpayX / Meta Support Escalation IDs: **TBD_FROM_PROD_ENV**
- Statutory DPDP Data Protection Officer (DPDP_DPO_EMAIL): **TBD_FROM_PROD_ENV**
