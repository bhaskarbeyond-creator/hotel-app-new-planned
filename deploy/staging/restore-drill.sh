#!/usr/bin/env bash
# AtithiOps V14.46.1 — Non-Destructive Monthly PostgreSQL 16 Restore Drill
#
# Restores an encrypted `age` backup (.dump.age) OR plain custom dump (.dump)
# into a brand-new TEMPORARY database, requires BOTH `atithi_v14` and
# `atithi_product_v1` schemas, FAILS if ANY table has RLS disabled, verifies
# `app_runtime` role exists, and drops ONLY the temporary database on exit.
# NEVER modifies or connects destructively to production/staging databases.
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
cleanup() {
  echo "[restore-drill] Cleaning up temporary database: ${TEMP_DB}"
  psql -v ON_ERROR_STOP=0 -d postgres -c \
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEMP_DB}' AND pid <> pg_backend_pid();" >/dev/null 2>&1 || true
  dropdb --if-exists "$TEMP_DB" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if [[ "$BACKUP_FILE" == *.age ]]; then
  echo "[restore-drill] Decrypting and restoring via age + pg_restore..."
  age --decrypt -i "$AGE_IDENTITY_FILE" "$BACKUP_FILE" \
    | pg_restore --dbname="$TEMP_DB" --no-owner --no-acl --exit-on-error
else
  echo "[restore-drill] Restoring plain custom-format dump via pg_restore..."
  pg_restore --dbname="$TEMP_DB" --no-owner --no-acl --exit-on-error "$BACKUP_FILE"
fi

echo "[restore-drill] Verifying BOTH schemas, RLS on every table, and app_runtime role..."
psql -v ON_ERROR_STOP=1 -d "$TEMP_DB" <<'SQL'
DO $$
DECLARE
  v_schema_count INTEGER;
  v_rls_disabled INTEGER;
  v_has_app_runtime BOOLEAN;
BEGIN
  SELECT COUNT(*) INTO v_schema_count
  FROM information_schema.schemata
  WHERE schema_name IN ('atithi_v14', 'atithi_product_v1');

  IF v_schema_count <> 2 THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: Expected BOTH atithi_v14 and atithi_product_v1 schemas, found %!', v_schema_count;
  END IF;

  SELECT COUNT(*) INTO v_rls_disabled
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
    AND c.relkind = 'r'
    AND c.relrowsecurity = false;

  IF v_rls_disabled > 0 THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: % table(s) in atithi_v14/atithi_product_v1 have RLS disabled!', v_rls_disabled;
  END IF;

  SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') INTO v_has_app_runtime;
  IF NOT v_has_app_runtime THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: Required least-privilege role "app_runtime" does not exist!';
  END IF;

  RAISE NOTICE 'Schemas verified: %, tables without RLS: %, app_runtime role present: %',
    v_schema_count, v_rls_disabled, v_has_app_runtime;
END $$;

SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls,
  COALESCE(s.n_live_tup, 0) AS est_rows
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
  AND c.relkind = 'r'
ORDER BY n.nspname, c.relname;
SQL

echo "[restore-drill] PASSED: Temporary database ${TEMP_DB} restored and verified cleanly."
