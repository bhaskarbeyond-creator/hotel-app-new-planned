-- AtithiOps V14.97 — Wave V4-08E.2 (1/2): Live Attendance Aggregates & Venue Coverage
-- Additive, idempotent migration in schema `atithi_product_v1`:
--   1. Adds composite identity `uq_assignment_booking_identity` on `assignments` and composite FK
--      `fk_attendance_assignment_booking` on `attendance_events` to block cross-booking attendance spoofing.
--   2. Adds `idx_attendance_booking_event` on `attendance_events` for fast live booking rollups.
--   3. Extends `venue_geofence_configs` with optional `property_id` + partial unique active zone index
--      `uq_active_venue_zone`, and links `bookings.venue_config_id` via `fk_booking_venue_config`.
--   4. Extends `finance_shift_closes` with optional reconciliation evidence columns
--      (`verified_completed_count`, `attendance_as_of`, `attendance_evidence_fingerprint`),
--      requiring all-or-nothing evidence completeness and `approved_headcount <= verified_completed_count`
--      on `FINANCE_APPROVED` rows whenever attendance evidence is recorded.
--   5. Re-affirms ENABLE + FORCE ROW LEVEL SECURITY and least-privilege `app_runtime` grants.
--
-- Keeps all prior migrations (001..026) and `atithi_v14` 100% untouched.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Enforce booking consistency between assignments and attendance_events
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_assignment_booking_identity'
      AND conrelid = 'atithi_product_v1.assignments'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.assignments
      ADD CONSTRAINT uq_assignment_booking_identity
      UNIQUE (tenant_id, booking_id, id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_attendance_assignment_booking'
      AND conrelid = 'atithi_product_v1.attendance_events'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.attendance_events
      ADD CONSTRAINT fk_attendance_assignment_booking
      FOREIGN KEY (tenant_id, booking_id, assignment_id)
      REFERENCES atithi_product_v1.assignments (tenant_id, booking_id, id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_attendance_booking_event
  ON atithi_product_v1.attendance_events (tenant_id, booking_id, event_type, recorded_at);

-- 2. Link venue_geofence_configs to properties and bookings (coarse zone + radius only)
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS property_id UUID NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_venue_zone
  ON atithi_product_v1.venue_geofence_configs (tenant_id, property_id, zone_code)
  WHERE active AND property_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_venue_geofence_configs_tenant_property_active
  ON atithi_product_v1.venue_geofence_configs (tenant_id, property_id)
  WHERE active;

ALTER TABLE atithi_product_v1.bookings
  ADD COLUMN IF NOT EXISTS venue_config_id UUID NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_booking_venue_config'
      AND conrelid = 'atithi_product_v1.bookings'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.bookings
      ADD CONSTRAINT fk_booking_venue_config
      FOREIGN KEY (tenant_id, venue_config_id)
      REFERENCES atithi_product_v1.venue_geofence_configs (tenant_id, id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bookings_tenant_venue_config
  ON atithi_product_v1.bookings (tenant_id, venue_config_id)
  WHERE venue_config_id IS NOT NULL;

-- 3. Extend finance_shift_closes with attendance reconciliation evidence
ALTER TABLE atithi_product_v1.finance_shift_closes
  ADD COLUMN IF NOT EXISTS verified_completed_count INTEGER NULL,
  ADD COLUMN IF NOT EXISTS attendance_as_of TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS attendance_evidence_fingerprint TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_finance_shift_closes_verified_completed_count'
      AND conrelid = 'atithi_product_v1.finance_shift_closes'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.finance_shift_closes
      ADD CONSTRAINT chk_finance_shift_closes_verified_completed_count
      CHECK (verified_completed_count IS NULL OR verified_completed_count >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_finance_shift_closes_evidence_fingerprint'
      AND conrelid = 'atithi_product_v1.finance_shift_closes'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.finance_shift_closes
      ADD CONSTRAINT chk_finance_shift_closes_evidence_fingerprint
      CHECK (
        attendance_evidence_fingerprint IS NULL
        OR attendance_evidence_fingerprint ~ '^[0-9a-f]{64}$'
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_finance_shift_closes_evidence_bundle'
      AND conrelid = 'atithi_product_v1.finance_shift_closes'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.finance_shift_closes
      ADD CONSTRAINT chk_finance_shift_closes_evidence_bundle
      CHECK (
        (
          verified_completed_count IS NULL
          AND attendance_as_of IS NULL
          AND attendance_evidence_fingerprint IS NULL
        )
        OR (
          verified_completed_count IS NOT NULL
          AND attendance_as_of IS NOT NULL
          AND attendance_evidence_fingerprint IS NOT NULL
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_finance_shift_closes_approved_le_verified'
      AND conrelid = 'atithi_product_v1.finance_shift_closes'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.finance_shift_closes
      ADD CONSTRAINT chk_finance_shift_closes_approved_le_verified
      CHECK (
        status <> 'FINANCE_APPROVED'
        OR verified_completed_count IS NULL
        OR approved_headcount <= verified_completed_count
      );
  END IF;
END $$;

-- 4. Re-affirm ENABLE + FORCE ROW LEVEL SECURITY and least-privilege grants
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'bookings',
    'assignments',
    'attendance_events',
    'venue_geofence_configs',
    'finance_shift_closes'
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
      atithi_product_v1.bookings,
      atithi_product_v1.assignments,
      atithi_product_v1.venue_geofence_configs
      TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.bookings,
      atithi_product_v1.assignments,
      atithi_product_v1.venue_geofence_configs
      FROM app_runtime;

    GRANT SELECT, INSERT ON
      atithi_product_v1.attendance_events,
      atithi_product_v1.finance_shift_closes
      TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.attendance_events,
      atithi_product_v1.finance_shift_closes
      FROM app_runtime;
  END IF;
END $$;

COMMIT;
