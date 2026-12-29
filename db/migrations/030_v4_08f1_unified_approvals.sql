-- AtithiOps V15.03 — Wave V4-08F.1 (1/2): Unified Approval Queue, Maker!=Checker & 5-Min MFA Step-Up
-- Additive, idempotent migration in schema `atithi_product_v1`:
--   1. Supporting keyset-pagination indexes on existing approval source tables
--      (`booking_corrections`, `tenant_feature_flags`, `policy_approvals`,
--       `agency_compliance_docs`, `dispute_cases`, `worker_swap_requests`, `shift_quotes`)
--   2. Append-only audit ledger `atithi_product_v1.unified_approval_decisions`
--      with Maker!=Checker CHECK constraint, composite tenant FKs, immutability triggers,
--      ENABLE + FORCE ROW LEVEL SECURITY, and least-privilege `app_runtime` grants.
--
-- Keeps all prior migrations (001..029) and `atithi_v14` 100% untouched.
-- Safe to run repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Supporting keyset-pagination indexes on existing approval source tables
CREATE INDEX IF NOT EXISTS idx_booking_corrections_tenant_status_created_id
  ON atithi_product_v1.booking_corrections (tenant_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_tenant_feature_flags_tenant_status_updated_id
  ON atithi_product_v1.tenant_feature_flags (tenant_id, change_status, updated_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_policy_approvals_tenant_decision_created_id
  ON atithi_product_v1.policy_approvals (tenant_id, decision, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_agency_compliance_docs_tenant_status_created_id
  ON atithi_product_v1.agency_compliance_docs (tenant_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_dispute_cases_tenant_status_created_id
  ON atithi_product_v1.dispute_cases (tenant_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_tenant_status_created_id
  ON atithi_product_v1.worker_swap_requests (tenant_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_shift_quotes_tenant_status_created
  ON atithi_product_v1.shift_quotes (tenant_id, status, created_at DESC, id DESC);

-- 2. Append-only audit ledger for all unified approval decisions (Maker != Checker enforced at DB layer)
CREATE TABLE IF NOT EXISTS atithi_product_v1.unified_approval_decisions (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  kind            TEXT NOT NULL CHECK (
    kind IN (
      'BOOKING_CORRECTION',
      'TENANT_FEATURE_FLAG',
      'POLICY_APPROVAL',
      'AGENCY_COMPLIANCE_DOC',
      'DISPUTE_RESOLUTION',
      'WORKER_SWAP',
      'SHIFT_QUOTE'
    )
  ),
  target_id       UUID NOT NULL,
  target_version  INTEGER NOT NULL CHECK (target_version >= 1),
  maker_user_id   UUID NOT NULL,
  checker_user_id UUID NOT NULL,
  decision        TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  reason          TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 300),
  mfa_grant_id    TEXT NULL CHECK (
    mfa_grant_id IS NULL
    OR (
      char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
      AND mfa_grant_id !~ E'[\\r\\n\\t]'
    )
  ),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_unified_approval_decisions_no_self
    CHECK (checker_user_id <> maker_user_id),
  CONSTRAINT fk_unified_approval_decisions_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_unified_approval_decisions_checker
    FOREIGN KEY (tenant_id, checker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_unified_approval_decisions_tenant_created_id
  ON atithi_product_v1.unified_approval_decisions (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_unified_approval_decisions_tenant_kind_target
  ON atithi_product_v1.unified_approval_decisions (tenant_id, kind, target_id, created_at DESC, id DESC);

-- Strictly append-only triggers (UPDATE, DELETE, TRUNCATE denied)
DROP TRIGGER IF EXISTS trg_unified_approval_decisions_immutable
  ON atithi_product_v1.unified_approval_decisions;
CREATE TRIGGER trg_unified_approval_decisions_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.unified_approval_decisions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_unified_approval_decisions_no_truncate
  ON atithi_product_v1.unified_approval_decisions;
CREATE TRIGGER trg_unified_approval_decisions_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.unified_approval_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`
ALTER TABLE atithi_product_v1.unified_approval_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.unified_approval_decisions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.unified_approval_decisions;
CREATE POLICY tenant_isolation ON atithi_product_v1.unified_approval_decisions
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

-- Least-privilege grants for `app_runtime`: SELECT, INSERT ONLY (NO UPDATE/DELETE/TRUNCATE)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT ON atithi_product_v1.unified_approval_decisions TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.unified_approval_decisions FROM app_runtime;
  END IF;
END $$;

COMMIT;
