-- AtithiOps V14.99 — Wave V4-08E.1b + V4-08E.2b: Scheduling & Venue Zone Backend Hardening
-- Additive, idempotent migration in schema `atithi_product_v1`:
--   1. Adds non-unique `idx_workers_tenant_phone_hash` on `workers (tenant_id, phone_hash)` so
--      multiple agencies can maintain separate roster entries without weakening identity checks.
--   2. Updates `sync_assignment_schedule_fields()` to derive `PHONE:<phone_hash>` instead of
--      `ROSTER:<worker_id>` when `user_id IS NULL`, closing unlinked-roster double-booking gaps.
--   3. Adds `resync_worker_assignment_schedules()` + `trg_workers_resync_assignment_schedules`
--      (`AFTER UPDATE OF user_id, phone_hash ON workers`) to keep `assignments.schedule_worker_key`
--      synchronized when a roster worker links a user account or updates phone hash.
--   4. Backfills any legacy `ROSTER:%` `assignments.schedule_worker_key` rows cleanly.
--   5. Adds `uq_active_venue_zone_tenant_default` covering active tenant-default venue zones
--      where `property_id IS NULL` (closing 027 partial unique index gap).
--   6. Re-affirms ENABLE + FORCE ROW LEVEL SECURITY and least-privilege `app_runtime` grants.
--
-- Keeps all prior migrations (001..028) and `atithi_v14` 100% untouched.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Non-unique lookup index on workers (tenant_id, phone_hash)
CREATE INDEX IF NOT EXISTS idx_workers_tenant_phone_hash
  ON atithi_product_v1.workers (tenant_id, phone_hash);

-- 2. Update sync_assignment_schedule_fields() to key unlinked roster workers by PHONE:<phone_hash>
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
  v_phone_hash TEXT;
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

  SELECT w.user_id, w.phone_hash
    INTO v_user_id, v_phone_hash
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
    ELSE 'PHONE:' || v_phone_hash
  END;
  NEW.schedule_blocks := (NEW.status IN ('OFFERED', 'ACCEPTED') AND v_booking_status <> 'CANCELLED');
  RETURN NEW;
END;
$$;

-- 3. Trigger on workers (user_id, phone_hash) to resync assignments.schedule_worker_key
CREATE OR REPLACE FUNCTION atithi_product_v1.resync_worker_assignment_schedules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_next_key TEXT;
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.phone_hash IS DISTINCT FROM OLD.phone_hash THEN
    v_next_key := CASE
      WHEN NEW.user_id IS NOT NULL THEN 'USER:' || NEW.user_id::text
      ELSE 'PHONE:' || NEW.phone_hash
    END;

    UPDATE atithi_product_v1.assignments
       SET schedule_worker_key = v_next_key
     WHERE tenant_id = NEW.tenant_id
       AND worker_id = NEW.id
       AND schedule_worker_key IS DISTINCT FROM v_next_key;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_workers_resync_assignment_schedules ON atithi_product_v1.workers;
CREATE TRIGGER trg_workers_resync_assignment_schedules
  AFTER UPDATE OF user_id, phone_hash ON atithi_product_v1.workers
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.resync_worker_assignment_schedules();

-- 4. Backfill existing legacy ROSTER:% keys cleanly to USER:<uuid> or PHONE:<phone_hash>
UPDATE atithi_product_v1.assignments a
   SET schedule_worker_key = CASE
         WHEN w.user_id IS NOT NULL THEN 'USER:' || w.user_id::text
         ELSE 'PHONE:' || w.phone_hash
       END
  FROM atithi_product_v1.workers w
 WHERE w.tenant_id = a.tenant_id
   AND w.id = a.worker_id
   AND a.schedule_worker_key LIKE 'ROSTER:%';

-- 5. Close 027 partial unique index gap for tenant-default venue zones (property_id IS NULL)
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_venue_zone_tenant_default
  ON atithi_product_v1.venue_geofence_configs (tenant_id, zone_code)
  WHERE active AND property_id IS NULL;

-- 6. Re-affirm ENABLE + FORCE ROW LEVEL SECURITY and least-privilege app_runtime grants
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'bookings',
    'workers',
    'assignments',
    'venue_geofence_configs'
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
    GRANT EXECUTE ON FUNCTION atithi_product_v1.resync_worker_assignment_schedules() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.bookings,
      atithi_product_v1.workers,
      atithi_product_v1.assignments,
      atithi_product_v1.venue_geofence_configs
      TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.bookings,
      atithi_product_v1.workers,
      atithi_product_v1.assignments,
      atithi_product_v1.venue_geofence_configs
      FROM app_runtime;
  END IF;
END $$;

COMMIT;
