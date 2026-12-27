-- AtithiOps V14.68 — Wave Q Day-One Operations
-- Atomic Shift-Swap (`shift_swaps`), In-App Notifications Read State (`notification_reads`),
-- and Mutual Ratings (`shift_ratings`) in schema `atithi_product_v1`.
-- Keeps all prior migrations (001..015) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
-- Fully idempotent (safe to apply repeatedly).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ₹0 worker fee forever. ZERO worker wallet/balance columns.
-- ZERO raw Aadhaar/PAN/OTP/phone/email/exact GPS columns.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- Ensure composite FK target `(tenant_id, id)` exists on `worker_shift_assignments` without editing `007`.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_wsa_tenant_id'
      AND conrelid = 'atithi_product_v1.worker_shift_assignments'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.worker_shift_assignments
      ADD CONSTRAINT uq_wsa_tenant_id UNIQUE (tenant_id, id);
  END IF;
END $$;

-- 1. shift_swaps (append-only atomic swap audit log)
CREATE TABLE IF NOT EXISTS atithi_product_v1.shift_swaps (
  id                         UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id                  UUID NOT NULL,
  booking_id                 UUID NOT NULL,
  released_assignment_id     UUID NOT NULL,
  replacement_assignment_id  UUID NOT NULL,
  initiated_by_user_id       UUID NOT NULL,
  reason                     TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 250),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_shift_swaps_distinct_assignments
    CHECK (released_assignment_id <> replacement_assignment_id),
  CONSTRAINT fk_shift_swaps_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_shift_swaps_released_assignment
    FOREIGN KEY (tenant_id, released_assignment_id)
    REFERENCES atithi_product_v1.worker_shift_assignments (tenant_id, id),
  CONSTRAINT fk_shift_swaps_replacement_assignment
    FOREIGN KEY (tenant_id, replacement_assignment_id)
    REFERENCES atithi_product_v1.worker_shift_assignments (tenant_id, id),
  CONSTRAINT fk_shift_swaps_initiated_by
    FOREIGN KEY (tenant_id, initiated_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_shift_swaps_tenant_created
  ON atithi_product_v1.shift_swaps (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_shift_swaps_tenant_booking
  ON atithi_product_v1.shift_swaps (tenant_id, booking_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_shift_swaps_no_row_mut ON atithi_product_v1.shift_swaps;
CREATE TRIGGER trg_shift_swaps_no_row_mut
  BEFORE UPDATE OR DELETE ON atithi_product_v1.shift_swaps
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_shift_swaps_no_truncate ON atithi_product_v1.shift_swaps;
CREATE TRIGGER trg_shift_swaps_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.shift_swaps
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 2. notification_reads (per-user read receipt rows — SELECT, INSERT only)
CREATE TABLE IF NOT EXISTS atithi_product_v1.notification_reads (
  tenant_id  UUID NOT NULL,
  user_id    UUID NOT NULL,
  item_kind  TEXT NOT NULL CHECK (item_kind IN ('SHIFT_ALERT', 'OUTBOX', 'DPDP_REQUEST')),
  item_id    UUID NOT NULL,
  read_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, item_kind, item_id),
  CONSTRAINT fk_notification_reads_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_notification_reads_tenant_user_read
  ON atithi_product_v1.notification_reads (tenant_id, user_id, read_at DESC);

-- 3. shift_ratings (append-only mutual shift ratings — no self-rating, unique per booking/rater/ratee)
CREATE TABLE IF NOT EXISTS atithi_product_v1.shift_ratings (
  id             UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  booking_id     UUID NOT NULL,
  rater_user_id  UUID NOT NULL,
  ratee_user_id  UUID NOT NULL,
  score          INT NOT NULL CHECK (score BETWEEN 1 AND 5),
  note           TEXT NULL CHECK (note IS NULL OR char_length(note) <= 200),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_shift_ratings_no_self_rating
    CHECK (rater_user_id <> ratee_user_id),
  CONSTRAINT uq_shift_ratings_booking_rater_ratee
    UNIQUE (tenant_id, booking_id, rater_user_id, ratee_user_id),
  CONSTRAINT fk_shift_ratings_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_shift_ratings_rater
    FOREIGN KEY (tenant_id, rater_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_shift_ratings_ratee
    FOREIGN KEY (tenant_id, ratee_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_shift_ratings_tenant_created
  ON atithi_product_v1.shift_ratings (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_shift_ratings_tenant_rater
  ON atithi_product_v1.shift_ratings (tenant_id, rater_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_shift_ratings_tenant_ratee
  ON atithi_product_v1.shift_ratings (tenant_id, ratee_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_shift_ratings_no_row_mut ON atithi_product_v1.shift_ratings;
CREATE TRIGGER trg_shift_ratings_no_row_mut
  BEFORE UPDATE OR DELETE ON atithi_product_v1.shift_ratings
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_shift_ratings_no_truncate ON atithi_product_v1.shift_ratings;
CREATE TRIGGER trg_shift_ratings_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.shift_ratings
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on all three Wave Q tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'shift_swaps',
    'notification_reads',
    'shift_ratings'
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

-- Minimal least-privilege grants for `app_runtime` (SELECT, INSERT ONLY; NO UPDATE / DELETE / TRUNCATE)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT ON
      atithi_product_v1.shift_swaps,
      atithi_product_v1.notification_reads,
      atithi_product_v1.shift_ratings
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.shift_swaps,
      atithi_product_v1.notification_reads,
      atithi_product_v1.shift_ratings
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
