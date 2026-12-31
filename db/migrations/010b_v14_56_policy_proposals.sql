-- AtithiOps V14.56 (PACK-W69) — Persisted policy proposal ledger (`atithi_product_v1.policy_proposals`)
-- Additive only: creates one new immutable table. Does NOT alter 010_ or any prior migration.
-- The maker of a policy decision is read ONLY from this ledger (never from policy_approvals).
-- Reuses canonical `atithi_product_v1.require_tenant_id()` and `atithi_product_v1.deny_row_mutation()`.
-- Safe to run repeatedly (fully idempotent, double-apply safe).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- Append-only: UPDATE / DELETE / TRUNCATE are denied by trigger and revoked from app_runtime.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. policy_proposals — immutable proposal ledger; one proposal per (tenant, policy_key, version)
CREATE TABLE IF NOT EXISTS atithi_product_v1.policy_proposals (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL,
  policy_key       TEXT NOT NULL CHECK (policy_key::text COLLATE "C" ~ '^[a-z0-9_.-]{3,64}$'),
  version          INT NOT NULL CHECK (version >= 1),
  policy_sha256    TEXT NOT NULL CHECK (policy_sha256::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  maker_user_id    UUID NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_policy_proposals_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_policy_proposals_key_version UNIQUE (tenant_id, policy_key, version),
  CONSTRAINT fk_policy_proposals_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fk_policy_proposals_maker_user_id
  ON atithi_product_v1.policy_proposals (tenant_id, maker_user_id);

CREATE INDEX IF NOT EXISTS idx_policy_proposals_tenant_created_id
  ON atithi_product_v1.policy_proposals (tenant_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_policy_proposals_immutable ON atithi_product_v1.policy_proposals;
CREATE TRIGGER trg_policy_proposals_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.policy_proposals
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_policy_proposals_no_truncate ON atithi_product_v1.policy_proposals;
CREATE TRIGGER trg_policy_proposals_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.policy_proposals
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY with tenant isolation
ALTER TABLE atithi_product_v1.policy_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.policy_proposals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.policy_proposals;
CREATE POLICY tenant_isolation ON atithi_product_v1.policy_proposals
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

-- Append-only least-privilege grants for `app_runtime` (guarded if role does not exist yet)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT ON atithi_product_v1.policy_proposals TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.policy_proposals FROM app_runtime;
  END IF;
END $$;

COMMIT;
