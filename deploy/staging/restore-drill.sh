#!/usr/bin/env bash
# AtithiOps V14.46.2 — Non-Destructive Monthly PostgreSQL 16 Restore Drill
#
# Restores an encrypted `age` backup (.dump.age) OR plain custom dump (.dump)
# WITH ACLs preserved (`--no-owner`, NOT `--no-acl`) into a brand-new TEMPORARY
# database, verifies:
#   1. Both `atithi_v14` and `atithi_product_v1` schemas exist
#   2. All required core tables exist and table counts meet minimums
#   3. EVERY tenant table enforces BOTH RLS (`relrowsecurity`) AND FORCED RLS (`relforcerowsecurity`)
#   4. `app_runtime` role exists, is non-superuser + non-bypassrls, and has expected grants/ACL privileges
#   5. Temporary database DROP DATABASE exit status is checked explicitly (never swallowed)
#
# Usage:
#   PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=... \
#     ./deploy/staging/restore-drill.sh /path/to/backup.dump.age [age_identity_file]

set -euo pipefail

BACKUP_FILE="${1:-}"
AGE_IDENTITY_FILE="${2:-}"

if [[ -z "$BACKUP_FILE" ]]; then
  echo "Usage: $0 <backup.dump.age|backup.dump> [age_identity_file]" >&2
  exit 2
fi

if [[ ! -f "$BACKUP_FILE" ]]; then
  echo "ERROR: Backup file not found: $BACKUP_FILE" >&2
  exit 2
fi

if [[ "$BACKUP_FILE" == *.age && -z "$AGE_IDENTITY_FILE" ]]; then
  echo "ERROR: Encrypted .age backup requires an age identity file path as arg 2." >&2
  exit 2
fi

TIMESTAMP="$(date -u +%Y%m%d_%H%M%S)"
TEMP_DB="atithi_restore_drill_${TIMESTAMP}_$$"

# Strict safety check: never allow dropping anything except our drill DB name
if [[ "$TEMP_DB" != atithi_restore_drill_* ]]; then
  echo "SAFETY ABORT: Unexpected temporary database name: $TEMP_DB" >&2
  exit 1
fi

echo "[restore-drill] Creating temporary database: ${TEMP_DB}"
createdb "$TEMP_DB"

# Register cleanup trap ONLY after creating our unique timestamped temp DB (A-18)
VERIFIED_OK=0
cleanup() {
  local main_rc=$?
  echo "[restore-drill] Cleaning up temporary database: ${TEMP_DB}"
  if ! psql -v ON_ERROR_STOP=1 -d postgres -c \
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEMP_DB}' AND pid <> pg_backend_pid();" >/dev/null; then
    echo "WARNING: Failed to terminate lingering sessions on ${TEMP_DB}" >&2
  fi
  if ! dropdb --if-exists "$TEMP_DB"; then
    echo "ERROR: DROP DATABASE failed for temporary database ${TEMP_DB}!" >&2
    exit 1
  fi
  if [[ "$main_rc" -eq 0 && "$VERIFIED_OK" -eq 1 ]]; then
    echo "[restore-drill] PASSED: Temporary database ${TEMP_DB} restored, verified, and dropped cleanly."
  fi
}
trap cleanup EXIT

# Restore WITH ACLs intact so app_runtime grants/privileges can be audited (B-03)
if [[ "$BACKUP_FILE" == *.age ]]; then
  echo "[restore-drill] Decrypting and restoring via age + pg_restore (preserving ACLs)..."
  age --decrypt -i "$AGE_IDENTITY_FILE" "$BACKUP_FILE" \
    | pg_restore --dbname="$TEMP_DB" --no-owner --exit-on-error
else
  echo "[restore-drill] Restoring plain custom-format dump via pg_restore (preserving ACLs)..."
  pg_restore --dbname="$TEMP_DB" --no-owner --exit-on-error "$BACKUP_FILE"
fi

echo "[restore-drill] Verifying schemas, core tables, forced RLS, app_runtime role & ACL grants..."
psql -v ON_ERROR_STOP=1 -d "$TEMP_DB" <<'SQL'
DO $$
DECLARE
  v_schema_count INTEGER;
  v_v14_tables INTEGER;
  v_prod_tables INTEGER;
  v_missing_core TEXT[];
  v_rls_disabled INTEGER;
  v_force_rls_disabled INTEGER;
  v_role RECORD;
  v_has_v14_usage BOOLEAN;
  v_has_prod_usage BOOLEAN;
  v_has_login_exec BOOLEAN;
BEGIN
  SELECT COUNT(*) INTO v_schema_count
  FROM information_schema.schemata
  WHERE schema_name IN ('atithi_v14', 'atithi_product_v1');

  IF v_schema_count <> 2 THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: Expected BOTH atithi_v14 and atithi_product_v1 schemas, found %!', v_schema_count;
  END IF;

  SELECT COUNT(*) INTO v_v14_tables
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'atithi_v14' AND c.relkind = 'r';

  SELECT COUNT(*) INTO v_prod_tables
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'atithi_product_v1' AND c.relkind = 'r';

  IF v_v14_tables < 19 THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: Expected >= 19 tables in atithi_v14, found %!', v_v14_tables;
  END IF;
  IF v_prod_tables < 12 THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: Expected >= 12 tables in atithi_product_v1, found %!', v_prod_tables;
  END IF;

  -- Verify required core tables exist in both schemas
  SELECT ARRAY_AGG(f.fqn ORDER BY f.fqn) INTO v_missing_core
  FROM (VALUES
    ('atithi_v14', 'tenants'),
    ('atithi_v14', 'bookings'),
    ('atithi_v14', 'assignments'),
    ('atithi_v14', 'journal_entries'),
    ('atithi_v14', 'journal_lines'),
    ('atithi_v14', 'webhook_events'),
    ('atithi_v14', 'payout_outbox'),
    ('atithi_v14', 'payout_reversals'),
    ('atithi_v14', 'sponsor_budget_wallets'),
    ('atithi_v14', 'shift_messages'),
    ('atithi_product_v1', 'users'),
    ('atithi_product_v1', 'sessions'),
    ('atithi_product_v1', 'bookings'),
    ('atithi_product_v1', 'workers'),
    ('atithi_product_v1', 'assignments'),
    ('atithi_product_v1', 'qr_grants'),
    ('atithi_product_v1', 'attendance_events'),
    ('atithi_product_v1', 'idempotency_keys'),
    ('atithi_product_v1', 'report_revisions'),
    ('atithi_product_v1', 'disputes'),
    ('atithi_product_v1', 'audit_events'),
    ('atithi_product_v1', 'invitations')
  ) AS req(schema_name, table_name)
  CROSS JOIN LATERAL (SELECT req.schema_name || '.' || req.table_name AS fqn) f
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = req.schema_name AND c.relname = req.table_name AND c.relkind = 'r'
  );

  IF v_missing_core IS NOT NULL THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: Missing required core table(s): %', array_to_string(v_missing_core, ', ');
  END IF;

  -- Require BOTH ENABLE ROW LEVEL SECURITY AND FORCE ROW LEVEL SECURITY on every tenant table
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

  IF v_rls_disabled > 0 THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: % table(s) have RLS disabled (relrowsecurity=false)!', v_rls_disabled;
  END IF;
  IF v_force_rls_disabled > 0 THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: % table(s) do not enforce FORCED RLS (relforcerowsecurity=false)!', v_force_rls_disabled;
  END IF;

  -- Verify restricted app_runtime role exists and cannot bypass RLS
  SELECT rolname, rolsuper, rolbypassrls INTO v_role
  FROM pg_roles
  WHERE rolname = 'app_runtime';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: Required least-privilege role "app_runtime" does not exist!';
  END IF;
  IF v_role.rolsuper OR v_role.rolbypassrls THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: app_runtime must have rolsuper=false and rolbypassrls=false (got rolsuper=%, rolbypassrls=%)!',
      v_role.rolsuper, v_role.rolbypassrls;
  END IF;

  -- Verify restored ACL grants for app_runtime
  SELECT has_schema_privilege('app_runtime', 'atithi_v14', 'USAGE') INTO v_has_v14_usage;
  SELECT has_schema_privilege('app_runtime', 'atithi_product_v1', 'USAGE') INTO v_has_prod_usage;
  SELECT has_function_privilege('app_runtime', 'atithi_product_v1.lookup_user_for_login(text)', 'EXECUTE') INTO v_has_login_exec;

  IF NOT (v_has_v14_usage AND v_has_prod_usage AND v_has_login_exec) THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: app_runtime missing expected restored ACL grants (v14_usage=%, prod_usage=%, lookup_exec=%)!',
      v_has_v14_usage, v_has_prod_usage, v_has_login_exec;
  END IF;

  RAISE NOTICE 'Verified schemas=%, atithi_v14 tables=%, atithi_product_v1 tables=%, rls_disabled=0, force_rls_disabled=0, app_runtime grants OK',
    v_schema_count, v_v14_tables, v_prod_tables;
END $$;

SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls,
  (xpath(
    '/row/cnt/text()',
    query_to_xml(format('SELECT COUNT(*) AS cnt FROM %I.%I', n.nspname, c.relname), false, true, '')
  ))[1]::text::bigint AS exact_rows
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
  AND c.relkind = 'r'
ORDER BY n.nspname, c.relname;
SQL

VERIFIED_OK=1
