-- Canonical quota guards: every booking writer shares a single tenant serialization point.
BEGIN;
CREATE OR REPLACE FUNCTION atithi_product_v1.lock_booking_quota_version()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,atithi_product_v1 AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('wave-c-batch3-quota:' || NEW.tenant_id::text, 0));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_booking_quota_policy_lock ON atithi_product_v1.wave_c_quota_versions;
CREATE TRIGGER trg_booking_quota_policy_lock BEFORE INSERT ON atithi_product_v1.wave_c_quota_versions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.lock_booking_quota_version();

CREATE OR REPLACE FUNCTION atithi_product_v1.guard_canonical_booking_quota()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,atithi_product_v1 AS $$
DECLARE cap record; new_active boolean; adds_active boolean; increases_count boolean;
BEGIN
  new_active := NEW.status NOT IN ('CLOSED','CANCELLED');
  IF NOT new_active THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    adds_active := true; increases_count := true;
  ELSE
    adds_active := OLD.status IN ('CLOSED','CANCELLED');
    increases_count := adds_active OR NEW.headcount>OLD.headcount;
  END IF;
  IF NOT adds_active AND NOT increases_count THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('wave-c-batch3-quota:' || NEW.tenant_id::text, 0));
  SELECT active_booking_cap,headcount_cap INTO cap
    FROM atithi_product_v1.wave_c_quota_versions WHERE tenant_id=NEW.tenant_id ORDER BY version DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF (increases_count AND NEW.headcount>cap.headcount_cap)
    OR (adds_active AND (SELECT count(*) FROM atithi_product_v1.bookings
       WHERE tenant_id=NEW.tenant_id AND status NOT IN ('CLOSED','CANCELLED'))>=cap.active_booking_cap) THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED' USING ERRCODE='23514', CONSTRAINT='wave_c_booking_quota';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_canonical_booking_quota ON atithi_product_v1.bookings;
CREATE TRIGGER trg_canonical_booking_quota BEFORE INSERT OR UPDATE OF status,headcount ON atithi_product_v1.bookings
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_canonical_booking_quota();

-- Old malformed values must not be surfaced by the application; reject future writes.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_payout_masked_upi_strict'
    AND conrelid='atithi_product_v1.worker_payout_trackers'::regclass) THEN
    ALTER TABLE atithi_product_v1.worker_payout_trackers ADD CONSTRAINT chk_payout_masked_upi_strict
      CHECK (upi_handle_masked IS NULL OR upi_handle_masked COLLATE "C" ~ '^\*{4}[A-Za-z0-9]{4}$') NOT VALID;
  END IF;
END $$;
COMMIT;
