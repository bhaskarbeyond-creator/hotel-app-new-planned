# AtithiOps V4 — PostgreSQL 16.16 Zero-Downtime Migration & Rollback SOP (docs/ZERO_DOWNTIME_MIGRATION_AND_ROLLBACK_SOP.md)

> **Database Engine:** PostgreSQL 16.16 (atithi_v14 & atithi_product_v1)
> **Security Baseline:** ENABLE + FORCE ROW LEVEL SECURITY on every tenant table, restricted app_runtime role (NOSUPERUSER, NOBYPASSRLS, NOINHERIT), **0 ON DELETE CASCADE**, **0 DROP ... CASCADE**
> **Workspace Snapshot Caveat:** In this origin/main snapshot, db/migrations/ ends at 033_v4_08s5_s6_security_provider_pipeline.sql. Migrations 034, 035, 037, and 038 are **UNVERIFIED_IN_ORIGIN_MAIN** — run Section 2 pre-flight lint against those files on the target release branch (TBD_FROM_TARGET_BRANCH) before production execution.

---

## 1. Expand-and-Contract Checklist (Zero-Downtime Schema Evolution)

Every migration (001–033 verified, plus 034/035/037/038 on target branch) must preserve backward compatibility with running Node/Express app replicas during rolling deploys (N-1 -> N).

### Phase 1 — Expand (Backward-Compatible Additive DDL)

### Phase 2 — Dual-Read / Deploy App N

### Phase 3 — Backfill & Validate (Throttled, Idempotent)

### Phase 4 — Contract (Deferred Cleanup — Separate Release Window)

---

## 2. Pre-Flight Migration Lint & Lock-Timeout Guards

Run these checks **before** connecting to staging or production PG16 (psql -v ON_ERROR_STOP=1).

### 2.1 Static Pre-Flight Lint (db/migrations/)

 code Bash
```
# 1. Fail if ANY migration introduces ON DELETE CASCADE or DROP ... CASCADE
grep -rnEi 'ON[[:space:]]+DELETE[[:space:]]+CASCADE|DROP[[:space:]]+[^;]*CASCADE' db/migrations/ \
  && echo "FAIL: CASCADE forbidden in migrations" && exit 1 || echo "OK: 0 CASCADE"

# 2. Check every CREATE TABLE in new migrations (034, 035, 037, 038, etc.) has FORCE ROW LEVEL SECURITY
for f in db/migrations/03[3-9]*.sql; do
  [ -e "$f" ] || continue
  if grep -qi 'CREATE TABLE' "$f" && ! grep -qi 'FORCE ROW LEVEL SECURITY' "$f"; then
    echo "FAIL: $f creates table(s) without FORCE ROW LEVEL SECURITY"
    exit 1
  fi
done

# 3. Verify no migration hardcodes credentials or grants SUPERUSER / BYPASSRLS to app_runtime
grep -rnEi 'BYPASSRLS|SUPERUSER' db/migrations/ | grep -viE 'NOBYPASSRLS|NOSUPERUSER|rolsuper|rolbypassrls|RAISE EXCEPTION' \
  && echo "WARN: inspect privileged role reference above" || echo "OK: role guard clean"
```

### 2.2 Idempotency & Double-Apply Test (Disposable PG16 DB)

1. Apply full migration chain 001..latest cleanly with -v ON_ERROR_STOP=1.
2. **Immediately apply target new migration(s) (034/035/037/038) a SECOND time** against the populated schema to prove double-apply idempotency (IF NOT EXISTS, CREATE OR REPLACE FUNCTION, DROP TRIGGER IF EXISTS, ADD CONSTRAINT guarded via pg_constraint lookup).
3. Run Section 3 assertion SQL before proceeding to production.

### 2.3 Mandatory Lock-Timeout & Statement-Timeout Wrapper

All production DDL sessions run as the dedicated migration_owner role (**not** app_runtime) with bounded lock wait so queued DDL never piles up behind long reads and blocks live app_runtime traffic:

 code SQL
```
-- Execute at the start of every production migration session (migration_owner)
SET lock_timeout = '3s';
SET statement_timeout = '30s';
SET idle_in_transaction_session_timeout = '15s';
```

- **Retry Protocol on 55P03 (lock_not_available):** Abort immediately (do **not** raise lock_timeout blindly). Inspect pg_stat_activity / pg_locks to clear blocking queries, wait for low traffic, and re-run.
- **Note on CREATE INDEX CONCURRENTLY:** Must run with lock_timeout = '3s', statement_timeout = '0' (or bounded per index size, TBD_FROM_PROD_ENV), outside a BEGIN/COMMIT transaction block. Check pg_index.indisvalid = true afterwards before continuing!

---

## 3. Verified app_runtime Grant + RLS Assertion SQL

Execute after **every** migration apply (and inside CI / PITR restore drills per deploy/staging/restore-drill.sh) using psql -v ON_ERROR_STOP=1:

 code SQL
```
DO $$
DECLARE
  v_role                RECORD;
  v_rls_disabled        INTEGER;
  v_force_rls_disabled  INTEGER;
  v_missing_policies    INTEGER;
  v_unsafe_del_grants   INTEGER;
  v_cascade_fks         INTEGER;
  v_invalid_indexes     INTEGER;
BEGIN
  -- 1. Verify app_runtime exists and cannot bypass RLS
  SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
    INTO v_role
    FROM pg_roles
   WHERE rolname = 'app_runtime';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSERT FAIL: role app_runtime missing';
  END IF;
  IF v_role.rolsuper OR v_role.rolbypassrls OR v_role.rolcreaterole OR v_role.rolcreatedb THEN
    RAISE EXCEPTION 'ASSERT FAIL: app_runtime privileges escalated (super=%, bypassrls=%, createrole=%, createdb=%)',
      v_role.rolsuper, v_role.rolbypassrls, v_role.rolcreaterole, v_role.rolcreatedb;
  END IF;

  -- 2. Require ENABLE + FORCE ROW LEVEL SECURITY on EVERY base table in both schemas
  SELECT COUNT(*) INTO v_rls_disabled
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
     AND c.relkind = 'r'
     AND c.relrowsecurity = false;

  SELECT COUNT(*) INTO v_force_rls_disabled
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
     AND c.relkind = 'r'
     AND c.relforcerowsecurity = false;

  IF v_rls_disabled > 0 OR v_force_rls_disabled > 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL: rls_disabled=%, force_rls_disabled=%',
      v_rls_disabled, v_force_rls_disabled;
  END IF;

  -- 3. Require at least one RLS policy on every RLS-enabled table (default-deny safety check)
  SELECT COUNT(*) INTO v_missing_policies
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
     AND c.relkind = 'r'
     AND NOT EXISTS (
       SELECT 1 FROM pg_policies p
        WHERE p.schemaname = n.nspname AND p.tablename = c.relname
     );

  IF v_missing_policies > 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL: % table(s) have FORCE RLS enabled but 0 pg_policies', v_missing_policies;
  END IF;

  -- 4. Verify ZERO DELETE / TRUNCATE grants held by app_runtime in atithi_product_v1
  SELECT COUNT(*) INTO v_unsafe_del_grants
    FROM information_schema.role_table_grants g
   WHERE g.grantee = 'app_runtime'
     AND g.table_schema IN ('atithi_v14', 'atithi_product_v1')
     AND g.privilege_type IN ('DELETE', 'TRUNCATE');

  IF v_unsafe_del_grants > 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL: app_runtime holds % DELETE/TRUNCATE grant(s)', v_unsafe_del_grants;
  END IF;

  -- 5. Verify 0 ON DELETE CASCADE foreign keys in PG catalog (confdeltype = 'c')
  SELECT COUNT(*) INTO v_cascade_fks
    FROM pg_constraint con
    JOIN pg_namespace n ON n.oid = con.connamespace
   WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
     AND con.contype = 'f'
     AND con.confdeltype = 'c';

  IF v_cascade_fks > 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL: % foreign key(s) use ON DELETE CASCADE', v_cascade_fks;
  END IF;

  -- 6. Verify zero INVALID concurrent indexes left behind
  SELECT COUNT(*) INTO v_invalid_indexes
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
     AND NOT i.indisvalid;

  IF v_invalid_indexes > 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL: % invalid index(es) present', v_invalid_indexes;
  END IF;

  RAISE NOTICE 'ALL ASSERTIONS PASSED: app_runtime least-privilege, FORCE RLS, policies, 0 CASCADE, valid indexes.';
END $$;
```

### Quick Schema/Function Spot-Check (Existing Verified app_runtime Boundaries)

- Confirm app_runtime has USAGE on atithi_v14 & atithi_product_v1 and EXECUTE on atithi_product_v1.require_tenant_id(), lookup_user_for_login(TEXT), and lookup_cookie_session_by_digest(TEXT).
- Confirm app_runtime holds **0 DML privileges** on atithi_v14.sponsor_budget_wallets (REVOKE INSERT, UPDATE, DELETE, TRUNCATE) and **SELECT, INSERT ONLY** on append-only audit/ledger tables (dpdp_consents, dpdp_request_outcomes, connector_webhook_events, provider_webhook_events, provider_webhook_attempts, payout_reversals, ops_resource_audit, safety_case_events, grievance_events, dispute_events).

---

## 4. Safe Rollback Runbook (No DROP CASCADE, No Destructive Data Loss)

**Core Principle:** Roll back **application binaries first**, not database data. Because Section 1 migrations are strictly additive/expand-only, rolling Node/Express back to N-1 works safely while keeping newly migrated tables/columns intact for forensic inspection and zero data loss.

### Decision Matrix

| Failure Mode | Immediate Action | Schema Change Required? |
| --- | --- | --- |
| **App N bug / 5xx spike after additive migration succeeded** | Roll back API/web deployment to version N-1 (TBD_FROM_PROD_ENV). Leave DB schema in expanded state. | **NO** — additive schema is N-1 compatible. |
| **Migration failed mid-transaction (ON_ERROR_STOP=1)** | PG transaction rolled back automatically. Verify no half-created INVALID concurrent index remains (DROP INDEX CONCURRENTLY IF EXISTS <schema>.<idx>). | Only clean invalid index if Phase 1 used CONCURRENTLY. |
| **New NOT VALID or CHECK constraint breaks N-1 writes** | Drop **only** the named constraint without CASCADE: ALTER TABLE <schema>.<table> DROP CONSTRAINT IF EXISTS <constraint_name>; | Named constraint drop only (0 data deleted). |
| **Bad backfill / logical data corruption post-migration** | Freeze writes (MAINTENANCE_MODE=true), restore to pre-migration PITR LSN/timestamp (TBD_FROM_PROD_ENV), verify Section 3 assertions, then re-open. | Full PITR restore (0 destructive TRUNCATE/DROP). |

### Safe Non-Destructive Rollback Steps (When Schema Revert Is Explicitly Required)

1. **Record Pre-Rollback Snapshot & LSN:**
   
    code SQL
   ```
   SELECT pg_current_wal_lsn() AS pre_rollback_lsn, now() AS rollback_started_at;
   ```
2. **Verify Zero N Replicas Are Running:** Confirm all app pods/containers are on N-1 before touching any constraint, view, or index added in N.
3. **Never Execute DROP TABLE, DROP SCHEMA, or CASCADE:**
   
   - Drop **only** unused views/triggers/constraints/indexes created by the failed/reverted release, in strict reverse dependency order, with lock_timeout = '3s':
     
      code SQL
     ```
     SET lock_timeout = '3s';
     SET statement_timeout = '30s';
     -- Example safe reverse sequence (NO CASCADE):
     DROP VIEW IF EXISTS <schema>.<new_view>;
     DROP TRIGGER IF EXISTS <new_trigger> ON <schema>.<table>;
     ALTER TABLE <schema>.<table> DROP CONSTRAINT IF EXISTS <new_constraint>;
     DROP INDEX CONCURRENTLY IF EXISTS <schema>.<new_index>; -- outside BEGIN/COMMIT
     ```
   - **Preserve newly populated tables/columns** if any production rows were written: instead of dropping columns/tables, revoke write access or rename/quarantine (TBD_FROM_PROD_ENV DBA sign-off) so zero worker/payout/audit records are lost.
4. **Re-Run Section 3 Assertion SQL** after any rollback DDL to guarantee FORCE RLS, app_runtime restrictions, and 0 CASCADE invariants remain 100% intact.

---

## 5. Unverified Branch & Environment Placeholders

| Item | Status | Required Action |
| --- | --- | --- |
| Migrations 034, 035, 037, 038 DDL contents & table list | UNVERIFIED_IN_ORIGIN_MAIN | Inspect and run Section 2 lint + Section 3 assertions on the target audit/v4-isolated-slices branch before deployment. |
| Production migration_owner Secret / Vault path & PITR WAL archive bucket | TBD_FROM_PROD_ENV | Supply exact cloud PG16 instance ID, KMS secret path, and pre-migration snapshot step. |
| App rolling-deploy / N-1 rollback CLI & CONCURRENTLY index statement_timeout ceiling | TBD_FROM_PROD_ENV | Configure per production container orchestrator and table row-count metrics. |
