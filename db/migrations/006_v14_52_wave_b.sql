-- AtithiOps V14.52 — Wave B Additive Pilot Ops Schema (`atithi_product_v1`)
-- Keeps all prior migrations (001..005) and `atithi_v14` 100% untouched.
-- Safe to run repeatedly (fully idempotent).
-- Enforces ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- Helpers reused from 004_v14_29_product_v1.sql (created idempotently if missing)
CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id() RETURNS UUID
LANGUAGE plpgsql STABLE
SET search_path = atithi_product_v1, pg_temp AS $$
DECLARE
  v_raw TEXT;
BEGIN
  v_raw := current_setting('app.tenant_id', true);
  IF v_raw IS NULL OR btrim(v_raw) = '' THEN
    RAISE EXCEPTION 'Missing app.tenant_id session setting for tenant isolation'
      USING ERRCODE = '42501';
  END IF;
  RETURN v_raw::uuid;
END; $$;

CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (do not mutate, delete, or truncate records).', TG_TABLE_NAME;
END; $$;

-- Append-only finance shift close log (Wave B)
CREATE TABLE IF NOT EXISTS atithi_product_v1.finance_shift_closes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL,
  booking_id          UUID NOT NULL,
  closed_by_user_id   UUID NOT NULL,
  actor_role          TEXT NOT NULL CHECK (actor_role IN ('BUYER', 'AGENCY', 'ADMIN')),
  approved_headcount  INT NOT NULL CHECK (approved_headcount >= 0 AND approved_headcount <= 10000),
  status              TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'FINANCE_APPROVED', 'DISPUTED')),
  notes               TEXT CHECK (notes IS NULL OR char_length(notes) <= 300),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_finance_shift_closes_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_finance_shift_closes_actor
    FOREIGN KEY (tenant_id, closed_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_finance_shift_closes_tenant_booking_created
  ON atithi_product_v1.finance_shift_closes (tenant_id, booking_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_finance_shift_closes_tenant_status_created
  ON atithi_product_v1.finance_shift_closes (tenant_id, status, created_at DESC);

DROP TRIGGER IF EXISTS trg_finance_shift_closes_immutable ON atithi_product_v1.finance_shift_closes;
CREATE TRIGGER trg_finance_shift_closes_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.finance_shift_closes
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_finance_shift_closes_no_truncate ON atithi_product_v1.finance_shift_closes;
CREATE TRIGGER trg_finance_shift_closes_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.finance_shift_closes
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.finance_shift_closes ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.finance_shift_closes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.finance_shift_closes;
CREATE POLICY tenant_isolation ON atithi_product_v1.finance_shift_closes
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

-- Minimal least-privilege grants for `app_runtime` (guarded if role does not exist yet)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT ON atithi_product_v1.finance_shift_closes TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.finance_shift_closes FROM app_runtime;
  END IF;
END $$;

COMMIT;
