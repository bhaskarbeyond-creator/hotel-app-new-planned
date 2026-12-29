-- AtithiOps V14.96 — Wave V4-08E.1 (1/2): Authoritative Scheduling & GiST Overlap Exclusion
-- Additive, idempotent migration in schema `atithi_product_v1`:
--   1. Reuses `atithi_product_v1.assignments` with schedule window + worker identity key + GiST exclusion constraint
--   2. Reuses `atithi_product_v1.booking_corrections` with proposed shift window, expected booking version & pending uniqueness
--   3. Keeps `assignments` schedule columns synchronized with `bookings` and `workers` via triggers
--   4. Preserves ENABLE + FORCE ROW LEVEL SECURITY and least-privilege `app_runtime` grants
--
-- Keeps all prior migrations (001..025) and `atithi_v14` 100% untouched.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Extend atithi_product_v1.assignments with authoritative schedule columns
ALTER TABLE atithi_product_v1.assignments
  ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS scheduled_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS schedule_worker_key TEXT,
  ADD COLUMN IF NOT EXISTS schedule_blocks BOOLEAN;

-- Backfill existing rows cleanly from bookings and workers
UPDATE atithi_product_v1.assignments a
   SET scheduled_start_at = COALESCE(a.scheduled_start_at, b.starts_at),
       scheduled_end_at = COALESCE(a.scheduled_end_at, b.ends_at),
       schedule_worker_key = COALESCE(
         a.schedule_worker_key,
         CASE
           WHEN w.user_id IS NOT NULL THEN 'USER:' || w.user_id::text
           ELSE 'ROSTER:' || a.worker_id::text
         END
       ),
       schedule_blocks = COALESCE(
         a.schedule_blocks,
         (a.status IN ('OFFERED', 'ACCEPTED') AND b.status <> 'CANCELLED')
       )
  FROM atithi_product_v1.bookings b,
       atithi_product_v1.workers w
 WHERE b.tenant_id = a.tenant_id
   AND b.id = a.booking_id
   AND w.tenant_id = a.tenant_id
   AND w.id = a.worker_id
   AND (
     a.scheduled_start_at IS NULL
     OR a.scheduled_end_at IS NULL
     OR a.schedule_worker_key IS NULL
     OR a.schedule_blocks IS NULL
   );

ALTER TABLE atithi_product_v1.assignments
  ALTER COLUMN scheduled_start_at SET NOT NULL,
  ALTER COLUMN scheduled_end_at SET NOT NULL,
  ALTER COLUMN schedule_worker_key SET NOT NULL,
  ALTER COLUMN schedule_blocks SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_assignments_schedule_range'
      AND conrelid = 'atithi_product_v1.assignments'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.assignments
      ADD CONSTRAINT chk_assignments_schedule_range
      CHECK (scheduled_end_at > scheduled_start_at);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'excl_assignment_worker_overlap'
      AND conrelid = 'atithi_product_v1.assignments'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.assignments
      ADD CONSTRAINT excl_assignment_worker_overlap
      EXCLUDE USING gist (
        tenant_id WITH =,
        schedule_worker_key WITH =,
        tstzrange(scheduled_start_at, scheduled_end_at, '[)') WITH &&
      ) WHERE (schedule_blocks);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_assignments_tenant_booking_status
  ON atithi_product_v1.assignments (tenant_id, booking_id, status);

CREATE INDEX IF NOT EXISTS idx_assignments_tenant_schedule_window
  ON atithi_product_v1.assignments (tenant_id, scheduled_start_at, scheduled_end_at)
  WHERE schedule_blocks;

CREATE INDEX IF NOT EXISTS idx_bookings_tenant_window_id
  ON atithi_product_v1.bookings (tenant_id, starts_at ASC, id ASC);

-- 2. Extend atithi_product_v1.booking_corrections for structured schedule changes
ALTER TABLE atithi_product_v1.booking_corrections
  ADD COLUMN IF NOT EXISTS proposed_start_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS proposed_end_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS expected_booking_version INTEGER NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_booking_corrections_proposed_window'
      AND conrelid = 'atithi_product_v1.booking_corrections'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.booking_corrections
      ADD CONSTRAINT chk_booking_corrections_proposed_window
      CHECK (
        proposed_end_at IS NULL
        OR proposed_start_at IS NULL
        OR proposed_end_at > proposed_start_at
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_booking_corrections_expected_version'
      AND conrelid = 'atithi_product_v1.booking_corrections'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.booking_corrections
      ADD CONSTRAINT chk_booking_corrections_expected_version
      CHECK (expected_booking_version IS NULL OR expected_booking_version >= 1);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pending_schedule_change
  ON atithi_product_v1.booking_corrections (tenant_id, booking_id)
  WHERE field_name = 'SHIFT_TIME'
    AND status = 'SUBMITTED'
    AND expected_booking_version IS NOT NULL;

-- 3. Trigger synchronization for assignments <-> bookings schedule state
CREATE OR REPLACE FUNCTION atithi_product_v1.sync_assignment_schedule_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_starts_at TIMESTAMPTZ;
  v_ends_at TIMESTAMPTZ;
  v_booking_status TEXT;
  v_user_id UUID;
BEGIN
  SELECT b.starts_at, b.ends_at, b.status
    INTO v_starts_at, v_ends_at, v_booking_status
    FROM atithi_product_v1.bookings b
   WHERE b.tenant_id = NEW.tenant_id
     AND b.id = NEW.booking_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced booking % does not exist in tenant %', NEW.booking_id, NEW.tenant_id
      USING ERRCODE = '23503';
  END IF;

  SELECT w.user_id
    INTO v_user_id
    FROM atithi_product_v1.workers w
   WHERE w.tenant_id = NEW.tenant_id
     AND w.id = NEW.worker_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced worker % does not exist in tenant %', NEW.worker_id, NEW.tenant_id
      USING ERRCODE = '23503';
  END IF;

  NEW.scheduled_start_at := v_starts_at;
  NEW.scheduled_end_at := v_ends_at;
  NEW.schedule_worker_key := CASE
    WHEN v_user_id IS NOT NULL THEN 'USER:' || v_user_id::text
    ELSE 'ROSTER:' || NEW.worker_id::text
  END;
  NEW.schedule_blocks := (NEW.status IN ('OFFERED', 'ACCEPTED') AND v_booking_status <> 'CANCELLED');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assignments_sync_schedule ON atithi_product_v1.assignments;
CREATE TRIGGER trg_assignments_sync_schedule
  BEFORE INSERT OR UPDATE ON atithi_product_v1.assignments
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.sync_assignment_schedule_fields();

CREATE OR REPLACE FUNCTION atithi_product_v1.resync_booking_assignment_schedules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
BEGIN
  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE atithi_product_v1.assignments
       SET scheduled_start_at = NEW.starts_at,
           scheduled_end_at = NEW.ends_at,
           schedule_blocks = (status IN ('OFFERED', 'ACCEPTED') AND NEW.status <> 'CANCELLED')
     WHERE tenant_id = NEW.tenant_id
       AND booking_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_bookings_resync_assignment_schedules ON atithi_product_v1.bookings;
CREATE TRIGGER trg_bookings_resync_assignment_schedules
  AFTER UPDATE OF starts_at, ends_at, status ON atithi_product_v1.bookings
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.resync_booking_assignment_schedules();

-- 4. Re-affirm ENABLE + FORCE ROW LEVEL SECURITY and least-privilege grants
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'bookings',
    'workers',
    'assignments',
    'booking_corrections'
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
    GRANT EXECUTE ON FUNCTION atithi_product_v1.sync_assignment_schedule_fields() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.resync_booking_assignment_schedules() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.bookings,
      atithi_product_v1.workers,
      atithi_product_v1.assignments,
      atithi_product_v1.booking_corrections
      TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.bookings,
      atithi_product_v1.workers,
      atithi_product_v1.assignments,
      atithi_product_v1.booking_corrections
      FROM app_runtime;
  END IF;
END $$;

COMMIT;
