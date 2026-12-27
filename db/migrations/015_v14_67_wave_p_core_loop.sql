-- AtithiOps V14.67 — Wave P Core Operating Loop
-- (`B2`, `B7`, `B8`, `A-02`, `B-03`, `C9`) in schema `atithi_product_v1`.
-- Keeps all prior migrations (001..014) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
-- Fully idempotent (safe to apply repeatedly).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ₹0 worker fee forever. ZERO worker wallet/balance columns.
-- ZERO raw Aadhaar/PAN/OTP/phone/email/exact GPS columns (masked refs/aliases only).

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. overtime_adjustments (`B7`)
CREATE TABLE IF NOT EXISTS atithi_product_v1.overtime_adjustments (
  id                    UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL,
  booking_id            UUID NOT NULL,
  requested_by_user_id  UUID NOT NULL,
  extra_minutes         INT NOT NULL CHECK (extra_minutes BETWEEN 1 AND 480),
  break_minutes         INT NOT NULL DEFAULT 0 CHECK (break_minutes BETWEEN 0 AND 120),
  reason                TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 250),
  status                TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
  approved_by_user_id   UUID NULL,
  row_version           INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_overtime_no_self_approval
    CHECK (approved_by_user_id IS NULL OR approved_by_user_id <> requested_by_user_id),
  CONSTRAINT fk_overtime_adjustments_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_overtime_adjustments_requested_by
    FOREIGN KEY (tenant_id, requested_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_overtime_adjustments_approved_by
    FOREIGN KEY (tenant_id, approved_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_overtime_adjustments_tenant_created
  ON atithi_product_v1.overtime_adjustments (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_overtime_adjustments_tenant_booking
  ON atithi_product_v1.overtime_adjustments (tenant_id, booking_id, created_at DESC, id DESC);

-- 2. booking_corrections (`B8` — pending v2 correction flow w/ DB-enforced maker-checker)
CREATE TABLE IF NOT EXISTS atithi_product_v1.booking_corrections (
  id                    UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL,
  booking_id            UUID NOT NULL,
  requested_by_user_id  UUID NOT NULL,
  field_name            TEXT NOT NULL CHECK (field_name IN ('HEADCOUNT', 'SHIFT_TIME', 'ROLE_CODE', 'TITLE')),
  proposed_value        TEXT NOT NULL CHECK (char_length(proposed_value) BETWEEN 1 AND 120),
  reason                TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 250),
  status                TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
  decided_by_user_id    UUID NULL,
  row_version           INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_booking_corrections_maker_checker
    CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> requested_by_user_id),
  CONSTRAINT fk_booking_corrections_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_booking_corrections_requested_by
    FOREIGN KEY (tenant_id, requested_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_booking_corrections_decided_by
    FOREIGN KEY (tenant_id, decided_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_booking_corrections_tenant_created
  ON atithi_product_v1.booking_corrections (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_booking_corrections_tenant_booking
  ON atithi_product_v1.booking_corrections (tenant_id, booking_id, created_at DESC, id DESC);

-- 3. roster_import_batches (`A-02` — append-only batch audit storing masked aliases only)
CREATE TABLE IF NOT EXISTS atithi_product_v1.roster_import_batches (
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL,
  agency_user_id    UUID NOT NULL,
  total_rows        INT NOT NULL CHECK (total_rows BETWEEN 1 AND 500),
  accepted_rows     INT NOT NULL CHECK (accepted_rows >= 0 AND accepted_rows <= total_rows),
  rejected_rows     INT NOT NULL CHECK (rejected_rows >= 0 AND rejected_rows <= total_rows),
  accepted_aliases  JSONB NOT NULL DEFAULT '[]'::jsonb,
  status            TEXT NOT NULL CHECK (status IN ('COMPLETED', 'PARTIAL')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_roster_import_row_sum
    CHECK (accepted_rows + rejected_rows = total_rows),
  CONSTRAINT chk_roster_import_aliases_array
    CHECK (jsonb_typeof(accepted_aliases) = 'array'),
  CONSTRAINT fk_roster_import_batches_agency
    FOREIGN KEY (tenant_id, agency_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_roster_import_batches_tenant_created
  ON atithi_product_v1.roster_import_batches (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_roster_import_batches_tenant_agency
  ON atithi_product_v1.roster_import_batches (tenant_id, agency_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_roster_import_batches_no_row_mut ON atithi_product_v1.roster_import_batches;
CREATE TRIGGER trg_roster_import_batches_no_row_mut
  BEFORE UPDATE OR DELETE ON atithi_product_v1.roster_import_batches
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_roster_import_batches_no_truncate ON atithi_product_v1.roster_import_batches;
CREATE TRIGGER trg_roster_import_batches_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.roster_import_batches
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 4. buyer_delegations (`B-03` — manager delegation scoped to buyer's property)
CREATE TABLE IF NOT EXISTS atithi_product_v1.buyer_delegations (
  id                     UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id              UUID NOT NULL,
  owner_buyer_user_id    UUID NOT NULL,
  delegate_label_masked  TEXT NOT NULL CHECK (delegate_label_masked::text COLLATE "C" ~ '^[A-Z]{2,4}-[0-9A-F]{4,6}$'),
  permission_scope       TEXT NOT NULL CHECK (permission_scope IN ('CREATE_EVENT', 'VIEW_QUOTES', 'APPROVE_OVERTIME', 'GATE_QR')),
  active                 BOOLEAN NOT NULL DEFAULT true,
  row_version            INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_buyer_delegations_owner
    FOREIGN KEY (tenant_id, owner_buyer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_buyer_delegations_tenant_created
  ON atithi_product_v1.buyer_delegations (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_buyer_delegations_tenant_owner
  ON atithi_product_v1.buyer_delegations (tenant_id, owner_buyer_user_id, created_at DESC, id DESC);

-- 5. agency_staff_permissions (`C9` — agency supervisor permissions)
CREATE TABLE IF NOT EXISTS atithi_product_v1.agency_staff_permissions (
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL,
  agency_user_id      UUID NOT NULL,
  staff_label_masked  TEXT NOT NULL CHECK (staff_label_masked::text COLLATE "C" ~ '^[A-Z]{2,4}-[0-9A-F]{4,6}$'),
  permission_scope    TEXT NOT NULL CHECK (permission_scope IN ('MANAGE_ROSTER', 'SUBMIT_QUOTES', 'STANDBY_DESK', 'COMPLIANCE_READ')),
  active              BOOLEAN NOT NULL DEFAULT true,
  row_version         INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_agency_staff_permissions_agency
    FOREIGN KEY (tenant_id, agency_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_agency_staff_permissions_tenant_created
  ON atithi_product_v1.agency_staff_permissions (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_agency_staff_permissions_tenant_agency
  ON atithi_product_v1.agency_staff_permissions (tenant_id, agency_user_id, created_at DESC, id DESC);

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on all five Wave P tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'overtime_adjustments',
    'booking_corrections',
    'roster_import_batches',
    'buyer_delegations',
    'agency_staff_permissions'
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

-- Minimal least-privilege grants for `app_runtime` (NO DELETE / TRUNCATE; roster_import_batches append-only)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.overtime_adjustments,
      atithi_product_v1.booking_corrections,
      atithi_product_v1.buyer_delegations,
      atithi_product_v1.agency_staff_permissions
    TO app_runtime;
    GRANT SELECT, INSERT ON
      atithi_product_v1.roster_import_batches
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.roster_import_batches
    FROM app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.overtime_adjustments,
      atithi_product_v1.booking_corrections,
      atithi_product_v1.buyer_delegations,
      atithi_product_v1.agency_staff_permissions
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
