-- AtithiOps V14.53 — Wave C Additive Marketplace Ops Schema (`atithi_product_v1`)
-- Keeps all prior migrations (001..006) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` and `atithi_product_v1.deny_row_mutation()`
-- defined in `004_v14_29_product_v1.sql` / `005_v14_51_pilot_ops.sql`.
-- Safe to run repeatedly (fully idempotent).
-- Enforces ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. shift_quotes — agency rate quotes per booking
CREATE TABLE IF NOT EXISTS atithi_product_v1.shift_quotes (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL,
  booking_id        UUID NOT NULL,
  agency_user_id    UUID NOT NULL,
  quoted_rate_paise BIGINT NOT NULL CHECK (quoted_rate_paise > 0),
  headcount         INT NOT NULL CHECK (headcount BETWEEN 1 AND 10000),
  status            TEXT NOT NULL CHECK (status IN ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED')),
  valid_until       TIMESTAMPTZ,
  notes             TEXT CHECK (notes IS NULL OR char_length(notes) <= 300),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_shift_quotes_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_shift_quotes_agency
    FOREIGN KEY (tenant_id, agency_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_shift_quotes_tenant_created_id
  ON atithi_product_v1.shift_quotes (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_shift_quotes_tenant_rate_id
  ON atithi_product_v1.shift_quotes (tenant_id, quoted_rate_paise DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_shift_quotes_tenant_status_created
  ON atithi_product_v1.shift_quotes (tenant_id, status, created_at DESC, id DESC);

-- 2. agency_compliance_docs — masked references ONLY (zero raw statutory IDs)
CREATE TABLE IF NOT EXISTS atithi_product_v1.agency_compliance_docs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL,
  agency_user_id  UUID NOT NULL,
  doc_type        TEXT NOT NULL CHECK (
    doc_type IN ('FSSAI', 'LABOUR_LICENSE', 'GST_REG', 'POLICE_VERIFICATION', 'INSURANCE')
  ),
  ref_masked      TEXT NOT NULL CHECK (
    char_length(ref_masked) BETWEEN 7 AND 13
    AND ref_masked::text COLLATE "C" ~ '^[A-Z]{2,4}-[0-9A-F]{4,8}$'
  ),
  expiry_date     DATE NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_agency_compliance_docs_agency
    FOREIGN KEY (tenant_id, agency_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_agency_compliance_docs_tenant_agency_expiry
  ON atithi_product_v1.agency_compliance_docs (tenant_id, agency_user_id, expiry_date ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_agency_compliance_docs_tenant_created_id
  ON atithi_product_v1.agency_compliance_docs (tenant_id, created_at DESC, id DESC);

-- 3. worker_shift_assignments — PG16 GiST exclusion constraint prevents cross-agency overlaps
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_shift_assignments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL,
  booking_id      UUID NOT NULL,
  agency_user_id  UUID NOT NULL,
  worker_user_id  UUID NOT NULL,
  shift_start     TIMESTAMPTZ NOT NULL,
  shift_end       TIMESTAMPTZ NOT NULL CHECK (shift_end > shift_start),
  status          TEXT NOT NULL CHECK (status IN ('ACTIVE', 'CONFIRMED', 'RELEASED', 'CANCELLED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_worker_shift_assignments_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_worker_shift_assignments_agency
    FOREIGN KEY (tenant_id, agency_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_worker_shift_assignments_worker
    FOREIGN KEY (tenant_id, worker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT excl_worker_no_overlapping_shift
    EXCLUDE USING gist (
      tenant_id WITH =,
      worker_user_id WITH =,
      tstzrange(shift_start, shift_end, '[)') WITH &&
    ) WHERE (status IN ('ACTIVE', 'CONFIRMED'))
);

CREATE INDEX IF NOT EXISTS idx_worker_shift_assignments_tenant_created_id
  ON atithi_product_v1.worker_shift_assignments (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_worker_shift_assignments_tenant_start_id
  ON atithi_product_v1.worker_shift_assignments (tenant_id, shift_start ASC, id ASC);

-- 4. standby_claims — partial unique index prevents concurrent double-booking of standby pool rows
CREATE TABLE IF NOT EXISTS atithi_product_v1.standby_claims (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL,
  standby_pool_id     UUID NOT NULL,
  booking_id          UUID NOT NULL,
  claimed_by_user_id  UUID NOT NULL,
  status              TEXT NOT NULL CHECK (status IN ('CLAIMED', 'RELEASED')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_standby_claims_pool
    FOREIGN KEY (tenant_id, standby_pool_id)
    REFERENCES atithi_product_v1.agency_standby_pool (tenant_id, id),
  CONSTRAINT fk_standby_claims_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_standby_claims_actor
    FOREIGN KEY (tenant_id, claimed_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_standby_claims_active
  ON atithi_product_v1.standby_claims (tenant_id, standby_pool_id)
  WHERE (status = 'CLAIMED');

CREATE INDEX IF NOT EXISTS idx_standby_claims_tenant_created_id
  ON atithi_product_v1.standby_claims (tenant_id, created_at DESC, id DESC);

-- 5. marketplace_audit_log — strictly append-only audit trail
CREATE TABLE IF NOT EXISTS atithi_product_v1.marketplace_audit_log (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  actor_user_id  UUID NOT NULL,
  entity_type    TEXT NOT NULL CHECK (char_length(btrim(entity_type)) BETWEEN 1 AND 64),
  entity_id      UUID NOT NULL,
  action         TEXT NOT NULL CHECK (char_length(btrim(action)) BETWEEN 1 AND 64),
  metadata       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_marketplace_audit_log_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_audit_log_tenant_created_id
  ON atithi_product_v1.marketplace_audit_log (tenant_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_marketplace_audit_log_immutable ON atithi_product_v1.marketplace_audit_log;
CREATE TRIGGER trg_marketplace_audit_log_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.marketplace_audit_log
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_marketplace_audit_log_no_truncate ON atithi_product_v1.marketplace_audit_log;
CREATE TRIGGER trg_marketplace_audit_log_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.marketplace_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on ALL 5 Wave C tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'shift_quotes',
    'agency_compliance_docs',
    'worker_shift_assignments',
    'standby_claims',
    'marketplace_audit_log'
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

-- Minimal least-privilege grants for `app_runtime` (guarded if role does not exist yet)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.shift_quotes,
      atithi_product_v1.worker_shift_assignments,
      atithi_product_v1.standby_claims
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.shift_quotes,
      atithi_product_v1.worker_shift_assignments,
      atithi_product_v1.standby_claims
    FROM app_runtime;
    GRANT SELECT, INSERT ON
      atithi_product_v1.agency_compliance_docs,
      atithi_product_v1.marketplace_audit_log
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.agency_compliance_docs,
      atithi_product_v1.marketplace_audit_log
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
