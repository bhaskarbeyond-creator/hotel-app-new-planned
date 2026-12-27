-- AtithiOps V14.58 — Wave H Option D Metadata-Driven CRUD Engine (`atithi_product_v1`)
-- Keeps all prior migrations (001..011) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` and `atithi_product_v1.deny_row_mutation()`.
-- Safe to run repeatedly (fully idempotent).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ZERO dynamic tables, ZERO raw Aadhaar/PAN/OTP/phone/email/wallet columns.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. ops_resource_records — tenant-isolated operational records for allowlisted CRUD_ONLY resources
CREATE TABLE IF NOT EXISTS atithi_product_v1.ops_resource_records (
  id             UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  resource_key   TEXT NOT NULL CHECK (resource_key::text COLLATE "C" ~ '^[a-z0-9_.-]{3,64}$'),
  screen_id      TEXT NOT NULL CHECK (screen_id::text COLLATE "C" ~ '^[A-Za-z0-9_-]{1,16}$'),
  owner_user_id  UUID NOT NULL,
  title          TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  record_status  TEXT NOT NULL CHECK (record_status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED')),
  priority       TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW', 'NORMAL', 'HIGH')),
  payload        JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 8192
  ),
  row_version    INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_ops_resource_records_owner
    FOREIGN KEY (tenant_id, owner_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_ops_resource_records_tenant_key_created
  ON atithi_product_v1.ops_resource_records (tenant_id, resource_key, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_ops_resource_records_tenant_owner_key_created
  ON atithi_product_v1.ops_resource_records (tenant_id, owner_user_id, resource_key, created_at DESC, id DESC);

-- 2. ops_resource_audit — strictly append-only audit trail for every create/update/archive
CREATE TABLE IF NOT EXISTS atithi_product_v1.ops_resource_audit (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  record_id      UUID NOT NULL,
  resource_key   TEXT NOT NULL CHECK (resource_key::text COLLATE "C" ~ '^[a-z0-9_.-]{3,64}$'),
  actor_user_id  UUID NOT NULL,
  action         TEXT NOT NULL CHECK (action IN ('CREATED', 'UPDATED', 'ARCHIVED')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_ops_resource_audit_record
    FOREIGN KEY (tenant_id, record_id)
    REFERENCES atithi_product_v1.ops_resource_records (tenant_id, id),
  CONSTRAINT fk_ops_resource_audit_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_ops_resource_audit_tenant_record_created
  ON atithi_product_v1.ops_resource_audit (tenant_id, record_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_ops_resource_audit_immutable ON atithi_product_v1.ops_resource_audit;
CREATE TRIGGER trg_ops_resource_audit_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.ops_resource_audit
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_ops_resource_audit_no_truncate ON atithi_product_v1.ops_resource_audit;
CREATE TRIGGER trg_ops_resource_audit_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.ops_resource_audit
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on both Wave H tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY['ops_resource_records', 'ops_resource_audit'];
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

-- Minimal least-privilege grants for `app_runtime` (guarded if role does not exist yet)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.ops_resource_records TO app_runtime;
    REVOKE DELETE, TRUNCATE ON atithi_product_v1.ops_resource_records FROM app_runtime;
    GRANT SELECT, INSERT ON atithi_product_v1.ops_resource_audit TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.ops_resource_audit FROM app_runtime;
  END IF;
END $$;

COMMIT;
