-- AtithiOps V14.72.0 — Wave U Granular ADMIN Controls
-- Tables in schema `atithi_product_v1`:
--   1. `tenant_lifecycle_records` (O-01 — tenant provisioning & lifecycle; DELETE denied via trigger)
--   2. `tenant_feature_flags`     (maker-checker feature flags; no direct self-flip)
--   3. `admin_control_audit_log`  (append-only SELECT, INSERT audit journal; UPDATE/DELETE/TRUNCATE denied)
--
-- Strict invariants:
--   - Keeps migrations 001..020 and `atithi_v14` 100% untouched.
--   - Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
--   - Fully idempotent (safe to apply repeatedly).
--   - ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
--   - NO runtime RBAC editor, NO SUPER_ADMIN break-glass, ₹0 worker fee forever.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. tenant_lifecycle_records (O-01)
CREATE TABLE IF NOT EXISTS atithi_product_v1.tenant_lifecycle_records (
  id             UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  tenant_code    TEXT NOT NULL CHECK (tenant_code::text COLLATE "C" ~ '^[A-Z0-9_-]{3,32}$'),
  display_name   TEXT NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 120),
  business_type  TEXT NOT NULL CHECK (
    business_type IN ('HOTEL', 'BANQUET', 'CATERER', 'EVENT_COMPANY', 'AGENCY')
  ),
  status         TEXT NOT NULL DEFAULT 'PROVISIONED' CHECK (
    status IN ('PROVISIONED', 'ACTIVE', 'SUSPENDED', 'ARCHIVED')
  ),
  reason         TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 240),
  row_version    INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_by     UUID NOT NULL,
  updated_by     UUID NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_tenant_lifecycle_tenant_code UNIQUE (tenant_id, tenant_code),
  CONSTRAINT fk_tenant_lifecycle_created_by
    FOREIGN KEY (tenant_id, created_by)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_tenant_lifecycle_updated_by
    FOREIGN KEY (tenant_id, updated_by)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_lifecycle_tenant_created
  ON atithi_product_v1.tenant_lifecycle_records (tenant_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_tenant_lifecycle_no_delete ON atithi_product_v1.tenant_lifecycle_records;
CREATE TRIGGER trg_tenant_lifecycle_no_delete
  BEFORE DELETE ON atithi_product_v1.tenant_lifecycle_records
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_tenant_lifecycle_no_truncate ON atithi_product_v1.tenant_lifecycle_records;
CREATE TRIGGER trg_tenant_lifecycle_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.tenant_lifecycle_records
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 2. tenant_feature_flags (maker-checker)
CREATE TABLE IF NOT EXISTS atithi_product_v1.tenant_feature_flags (
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL,
  flag_key         TEXT NOT NULL CHECK (flag_key::text COLLATE "C" ~ '^[a-z][a-z0-9_]{2,48}$'),
  enabled          BOOLEAN NOT NULL DEFAULT false,
  pending_enabled  BOOLEAN NULL,
  change_status    TEXT NOT NULL DEFAULT 'STABLE' CHECK (
    change_status IN ('STABLE', 'PENDING_APPROVAL')
  ),
  requested_by     UUID NULL,
  approved_by      UUID NULL,
  reason           TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 240),
  row_version      INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_tenant_feature_flags_tenant_key UNIQUE (tenant_id, flag_key),
  CONSTRAINT chk_tenant_feature_flags_pending_consistency
    CHECK (
      (change_status = 'STABLE' AND pending_enabled IS NULL)
      OR (change_status = 'PENDING_APPROVAL' AND pending_enabled IS NOT NULL AND requested_by IS NOT NULL)
    ),
  CONSTRAINT fk_tenant_feature_flags_requested_by
    FOREIGN KEY (tenant_id, requested_by)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_tenant_feature_flags_approved_by
    FOREIGN KEY (tenant_id, approved_by)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_feature_flags_tenant_updated
  ON atithi_product_v1.tenant_feature_flags (tenant_id, updated_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_tenant_feature_flags_no_delete ON atithi_product_v1.tenant_feature_flags;
CREATE TRIGGER trg_tenant_feature_flags_no_delete
  BEFORE DELETE ON atithi_product_v1.tenant_feature_flags
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_tenant_feature_flags_no_truncate ON atithi_product_v1.tenant_feature_flags;
CREATE TRIGGER trg_tenant_feature_flags_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.tenant_feature_flags
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 3. admin_control_audit_log (strictly append-only)
CREATE TABLE IF NOT EXISTS atithi_product_v1.admin_control_audit_log (
  id             UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  entity_type    TEXT NOT NULL CHECK (entity_type IN ('TENANT_LIFECYCLE', 'FEATURE_FLAG')),
  entity_id      UUID NOT NULL,
  action         TEXT NOT NULL CHECK (char_length(btrim(action)) BETWEEN 2 AND 64),
  actor_user_id  UUID NOT NULL,
  before_json    JSONB NULL,
  after_json     JSONB NOT NULL,
  reason         TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 240),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_admin_control_audit_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_admin_control_audit_tenant_created
  ON atithi_product_v1.admin_control_audit_log (tenant_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_admin_control_audit_no_row_mut ON atithi_product_v1.admin_control_audit_log;
CREATE TRIGGER trg_admin_control_audit_no_row_mut
  BEFORE UPDATE OR DELETE ON atithi_product_v1.admin_control_audit_log
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_admin_control_audit_no_truncate ON atithi_product_v1.admin_control_audit_log;
CREATE TRIGGER trg_admin_control_audit_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.admin_control_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on all three Wave U tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'tenant_lifecycle_records',
    'tenant_feature_flags',
    'admin_control_audit_log'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', v_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())',
      v_table
    );
  END LOOP;
END $$;

-- Least-privilege grants for `app_runtime`
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    -- admin_control_audit_log is strictly append-only (SELECT, INSERT only)
    GRANT SELECT, INSERT ON atithi_product_v1.admin_control_audit_log TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.admin_control_audit_log FROM app_runtime;

    -- tenant_lifecycle_records & tenant_feature_flags: SELECT, INSERT, UPDATE only
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.tenant_lifecycle_records,
      atithi_product_v1.tenant_feature_flags
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.tenant_lifecycle_records,
      atithi_product_v1.tenant_feature_flags
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
