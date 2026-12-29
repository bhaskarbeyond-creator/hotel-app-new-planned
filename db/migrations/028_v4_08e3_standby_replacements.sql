-- AtithiOps V14.98 — Wave V4-08E.3 (1/2): Standby Pool, Atomic Swap Replacements & Quote Uniqueness
-- Additive, idempotent migration in schema `atithi_product_v1`:
--   1. Extends `agency_standby_pool` with nullable `worker_id` + composite tenant FK + active partial unique index
--   2. Extends `standby_claims` with `row_version` + `UNIQUE (tenant_id, id)` identity constraint
--   3. Extends `shift_quotes` with `row_version` + partial unique active quote index per (tenant, booking, agency)
--   4. Creates FORCE RLS append-only-history table `worker_swap_requests` with composite tenant FKs,
--      Maker != Checker constraint, and NO DELETE/TRUNCATE triggers or privileges
--   5. Re-affirms ENABLE + FORCE ROW LEVEL SECURITY and least-privilege `app_runtime` grants
--
-- Keeps all prior migrations (001..027) and `atithi_v14` 100% untouched.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Extend atithi_product_v1.agency_standby_pool with nullable worker_id link
ALTER TABLE atithi_product_v1.agency_standby_pool
  ADD COLUMN IF NOT EXISTS worker_id UUID NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_agency_standby_pool_worker'
      AND conrelid = 'atithi_product_v1.agency_standby_pool'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.agency_standby_pool
      ADD CONSTRAINT fk_agency_standby_pool_worker
      FOREIGN KEY (tenant_id, worker_id)
      REFERENCES atithi_product_v1.workers (tenant_id, id);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_agency_standby_pool_tenant_worker
  ON atithi_product_v1.agency_standby_pool (tenant_id, worker_id)
  WHERE worker_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_agency_standby_pool_tenant_worker_status
  ON atithi_product_v1.agency_standby_pool (tenant_id, worker_id, availability_status)
  WHERE worker_id IS NOT NULL;

-- 2. Extend atithi_product_v1.standby_claims with row_version + composite (tenant_id, id) unique identity
ALTER TABLE atithi_product_v1.standby_claims
  ADD COLUMN IF NOT EXISTS row_version INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_standby_claims_row_version'
      AND conrelid = 'atithi_product_v1.standby_claims'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.standby_claims
      ADD CONSTRAINT chk_standby_claims_row_version
      CHECK (row_version >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'atithi_product_v1.standby_claims'::regclass
      AND (
        conname = 'uq_standby_claims_tenant_id'
        OR (
          contype IN ('p', 'u')
          AND pg_get_constraintdef(oid) = 'UNIQUE (tenant_id, id)'
        )
      )
  ) THEN
    ALTER TABLE atithi_product_v1.standby_claims
      ADD CONSTRAINT uq_standby_claims_tenant_id
      UNIQUE (tenant_id, id);
  END IF;
END $$;

-- 3. Extend atithi_product_v1.shift_quotes with row_version + active quote uniqueness guard
ALTER TABLE atithi_product_v1.shift_quotes
  ADD COLUMN IF NOT EXISTS row_version INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_shift_quotes_row_version'
      AND conrelid = 'atithi_product_v1.shift_quotes'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.shift_quotes
      ADD CONSTRAINT chk_shift_quotes_row_version
      CHECK (row_version >= 1);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_shift_quotes_active_booking_agency
  ON atithi_product_v1.shift_quotes (tenant_id, booking_id, agency_user_id)
  WHERE status IN ('DRAFT', 'SENT', 'ACCEPTED');

-- 4. Create append-only-history table atithi_product_v1.worker_swap_requests
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_swap_requests (
  tenant_id                    UUID NOT NULL,
  id                           UUID NOT NULL DEFAULT gen_random_uuid(),
  booking_id                   UUID NOT NULL,
  original_assignment_id       UUID NOT NULL,
  standby_claim_id             UUID NULL,
  replacement_worker_id        UUID NOT NULL,
  replacement_assignment_id    UUID NULL,
  requested_by_user_id         UUID NOT NULL,
  decided_by_user_id           UUID NULL,
  consented_at                 TIMESTAMPTZ NULL,
  reason                       TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 250),
  status                       TEXT NOT NULL CHECK (
    status IN ('REQUESTED', 'OFFERED', 'CONSENTED', 'APPLIED', 'REJECTED', 'CANCELLED', 'EXPIRED')
  ),
  expected_booking_version     INTEGER NOT NULL CHECK (expected_booking_version >= 1),
  expected_assignment_version  INTEGER NOT NULL CHECK (expected_assignment_version >= 1),
  row_version                  INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  expires_at                   TIMESTAMPTZ NOT NULL,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_worker_swap_requests_maker_checker
    CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> requested_by_user_id),
  CONSTRAINT chk_worker_swap_requests_consent_ts
    CHECK (status NOT IN ('CONSENTED', 'APPLIED') OR consented_at IS NOT NULL),
  CONSTRAINT chk_worker_swap_requests_applied_assignment
    CHECK (status <> 'APPLIED' OR replacement_assignment_id IS NOT NULL),
  CONSTRAINT fk_worker_swap_requests_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_worker_swap_requests_original_assignment
    FOREIGN KEY (tenant_id, original_assignment_id)
    REFERENCES atithi_product_v1.assignments (tenant_id, id),
  CONSTRAINT fk_worker_swap_requests_original_assignment_booking
    FOREIGN KEY (tenant_id, booking_id, original_assignment_id)
    REFERENCES atithi_product_v1.assignments (tenant_id, booking_id, id),
  CONSTRAINT fk_worker_swap_requests_standby_claim
    FOREIGN KEY (tenant_id, standby_claim_id)
    REFERENCES atithi_product_v1.standby_claims (tenant_id, id),
  CONSTRAINT fk_worker_swap_requests_replacement_worker
    FOREIGN KEY (tenant_id, replacement_worker_id)
    REFERENCES atithi_product_v1.workers (tenant_id, id),
  CONSTRAINT fk_worker_swap_requests_replacement_assignment
    FOREIGN KEY (tenant_id, replacement_assignment_id)
    REFERENCES atithi_product_v1.assignments (tenant_id, id),
  CONSTRAINT fk_worker_swap_requests_replacement_assignment_booking
    FOREIGN KEY (tenant_id, booking_id, replacement_assignment_id)
    REFERENCES atithi_product_v1.assignments (tenant_id, booking_id, id),
  CONSTRAINT fk_worker_swap_requests_requested_by
    FOREIGN KEY (tenant_id, requested_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_worker_swap_requests_decided_by
    FOREIGN KEY (tenant_id, decided_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_worker_swap_requests_active_original
  ON atithi_product_v1.worker_swap_requests (tenant_id, original_assignment_id)
  WHERE status IN ('REQUESTED', 'OFFERED', 'CONSENTED');

CREATE UNIQUE INDEX IF NOT EXISTS uq_worker_swap_requests_active_claim
  ON atithi_product_v1.worker_swap_requests (tenant_id, standby_claim_id)
  WHERE standby_claim_id IS NOT NULL AND status IN ('REQUESTED', 'OFFERED', 'CONSENTED');

CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_tenant_created_id
  ON atithi_product_v1.worker_swap_requests (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_tenant_booking_status
  ON atithi_product_v1.worker_swap_requests (tenant_id, booking_id, status);

CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_tenant_rep_worker_status
  ON atithi_product_v1.worker_swap_requests (tenant_id, replacement_worker_id, status);

DROP TRIGGER IF EXISTS trg_worker_swap_requests_no_delete ON atithi_product_v1.worker_swap_requests;
CREATE TRIGGER trg_worker_swap_requests_no_delete
  BEFORE DELETE ON atithi_product_v1.worker_swap_requests
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_worker_swap_requests_no_truncate ON atithi_product_v1.worker_swap_requests;
CREATE TRIGGER trg_worker_swap_requests_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.worker_swap_requests
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 5. Enforce ENABLE + FORCE ROW LEVEL SECURITY and least-privilege app_runtime grants
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'agency_standby_pool',
    'standby_claims',
    'shift_quotes',
    'worker_swap_requests',
    'bookings',
    'assignments',
    'workers',
    'qr_grants'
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

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.agency_standby_pool,
      atithi_product_v1.standby_claims,
      atithi_product_v1.shift_quotes,
      atithi_product_v1.worker_swap_requests,
      atithi_product_v1.bookings,
      atithi_product_v1.assignments,
      atithi_product_v1.workers,
      atithi_product_v1.qr_grants
      TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.agency_standby_pool,
      atithi_product_v1.standby_claims,
      atithi_product_v1.shift_quotes,
      atithi_product_v1.worker_swap_requests,
      atithi_product_v1.bookings,
      atithi_product_v1.assignments,
      atithi_product_v1.workers,
      atithi_product_v1.qr_grants
      FROM app_runtime;
  END IF;
END $$;

COMMIT;
