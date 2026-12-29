-- AtithiOps V15.07 — Wave V4-08H.2: Standby Callouts Composite FK, Fairness & State Hardening
-- Additive, double-apply idempotent migration in schema `atithi_product_v1`:
--   1. Supporting UNIQUE indexes + UNIQUE USING INDEX constraints:
--        - `uq_h2_batch_booking`      on `standby_callout_batches (tenant_id, id, booking_id)`
--        - `uq_h2_offer_batch`        on `standby_callout_offers (tenant_id, id, batch_id)`
--        - `uq_h2_offer_worker`       on `standby_callout_offers (tenant_id, id, batch_id, worker_id)`
--        - `uq_h2_pool_worker`        on `agency_standby_pool (tenant_id, id, worker_id)`
--        - `uq_h2_claim_booking_pool` on `standby_claims (tenant_id, id, booking_id, standby_pool_id)`
--        - `uq_h2_assignment_worker`  on `assignments (tenant_id, id, worker_id)`
--   2. Composite foreign keys tying offer->batch(booking_id), event->offer(batch_id),
--      reliability_signal_events->offer(batch_id, worker_id), offer->pool(worker_id),
--      offer->claim(booking_id, pool_id), and reliability_signal_events->assignment(worker_id).
--   3. Fairness CHECK `ck_h2_fairness` enforcing `weight_bps = 0` for `STANDBY_DECLINED` and `STANDBY_TIMEOUT`.
--   4. Partial UNIQUE indexes preventing terminal & decision races:
--        - `uq_h2_batch_terminal`
--        - `uq_h2_offer_decision`
--        - `uq_h2_offer_terminal`
--   5. `ALTER TABLE atithi_product_v1.agency_standby_pool ADD COLUMN IF NOT EXISTS zone_code TEXT`
--      with guarded CHECK `ck_h2_zone` (`^[A-Z0-9_-]{2,24}$`).
--
-- Keeps all prior migrations (001..033) and `atithi_v14` 100% untouched.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Supporting UNIQUE indexes + constraints for composite foreign keys
CREATE UNIQUE INDEX IF NOT EXISTS uq_h2_batch_booking
  ON atithi_product_v1.standby_callout_batches (tenant_id, id, booking_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_h2_offer_batch
  ON atithi_product_v1.standby_callout_offers (tenant_id, id, batch_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_h2_offer_worker
  ON atithi_product_v1.standby_callout_offers (tenant_id, id, batch_id, worker_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_h2_pool_worker
  ON atithi_product_v1.agency_standby_pool (tenant_id, id, worker_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_h2_claim_booking_pool
  ON atithi_product_v1.standby_claims (tenant_id, id, booking_id, standby_pool_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_h2_assignment_worker
  ON atithi_product_v1.assignments (tenant_id, id, worker_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'standby_callout_batches'
       AND c.conname = 'uq_h2_batch_booking'
  ) THEN
    ALTER TABLE atithi_product_v1.standby_callout_batches
      ADD CONSTRAINT uq_h2_batch_booking
      UNIQUE USING INDEX uq_h2_batch_booking;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'standby_callout_offers'
       AND c.conname = 'uq_h2_offer_batch'
  ) THEN
    ALTER TABLE atithi_product_v1.standby_callout_offers
      ADD CONSTRAINT uq_h2_offer_batch
      UNIQUE USING INDEX uq_h2_offer_batch;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'standby_callout_offers'
       AND c.conname = 'uq_h2_offer_worker'
  ) THEN
    ALTER TABLE atithi_product_v1.standby_callout_offers
      ADD CONSTRAINT uq_h2_offer_worker
      UNIQUE USING INDEX uq_h2_offer_worker;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'agency_standby_pool'
       AND c.conname = 'uq_h2_pool_worker'
  ) THEN
    ALTER TABLE atithi_product_v1.agency_standby_pool
      ADD CONSTRAINT uq_h2_pool_worker
      UNIQUE USING INDEX uq_h2_pool_worker;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'standby_claims'
       AND c.conname = 'uq_h2_claim_booking_pool'
  ) THEN
    ALTER TABLE atithi_product_v1.standby_claims
      ADD CONSTRAINT uq_h2_claim_booking_pool
      UNIQUE USING INDEX uq_h2_claim_booking_pool;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'assignments'
       AND c.conname = 'uq_h2_assignment_worker'
  ) THEN
    ALTER TABLE atithi_product_v1.assignments
      ADD CONSTRAINT uq_h2_assignment_worker
      UNIQUE USING INDEX uq_h2_assignment_worker;
  END IF;
END $$;

-- 2. Composite foreign keys preventing cross-batch, cross-booking, cross-pool, and cross-worker mismatches
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'standby_callout_offers'
       AND c.conname = 'fk_h2_offer_batch_booking'
  ) THEN
    ALTER TABLE atithi_product_v1.standby_callout_offers
      ADD CONSTRAINT fk_h2_offer_batch_booking
      FOREIGN KEY (tenant_id, batch_id, booking_id)
      REFERENCES atithi_product_v1.standby_callout_batches (tenant_id, id, booking_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'standby_callout_offers'
       AND c.conname = 'fk_h2_offer_pool_worker'
  ) THEN
    ALTER TABLE atithi_product_v1.standby_callout_offers
      ADD CONSTRAINT fk_h2_offer_pool_worker
      FOREIGN KEY (tenant_id, standby_pool_id, worker_id)
      REFERENCES atithi_product_v1.agency_standby_pool (tenant_id, id, worker_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'standby_callout_offers'
       AND c.conname = 'fk_h2_offer_claim_booking_pool'
  ) THEN
    ALTER TABLE atithi_product_v1.standby_callout_offers
      ADD CONSTRAINT fk_h2_offer_claim_booking_pool
      FOREIGN KEY (tenant_id, standby_claim_id, booking_id, standby_pool_id)
      REFERENCES atithi_product_v1.standby_claims (tenant_id, id, booking_id, standby_pool_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'standby_callout_events'
       AND c.conname = 'fk_h2_event_offer_batch'
  ) THEN
    ALTER TABLE atithi_product_v1.standby_callout_events
      ADD CONSTRAINT fk_h2_event_offer_batch
      FOREIGN KEY (tenant_id, offer_id, batch_id)
      REFERENCES atithi_product_v1.standby_callout_offers (tenant_id, id, batch_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'reliability_signal_events'
       AND c.conname = 'fk_h2_signal_offer_batch_worker'
  ) THEN
    ALTER TABLE atithi_product_v1.reliability_signal_events
      ADD CONSTRAINT fk_h2_signal_offer_batch_worker
      FOREIGN KEY (tenant_id, callout_offer_id, callout_batch_id, worker_id)
      REFERENCES atithi_product_v1.standby_callout_offers (tenant_id, id, batch_id, worker_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'reliability_signal_events'
       AND c.conname = 'fk_h2_signal_assignment_worker'
  ) THEN
    ALTER TABLE atithi_product_v1.reliability_signal_events
      ADD CONSTRAINT fk_h2_signal_assignment_worker
      FOREIGN KEY (tenant_id, assignment_id, worker_id)
      REFERENCES atithi_product_v1.assignments (tenant_id, id, worker_id);
  END IF;
END $$;

-- 3. Fairness CHECK constraint: zero reliability penalty for STANDBY_DECLINED or STANDBY_TIMEOUT
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'reliability_signal_events'
       AND c.conname = 'ck_h2_fairness'
  ) THEN
    ALTER TABLE atithi_product_v1.reliability_signal_events
      ADD CONSTRAINT ck_h2_fairness
      CHECK (signal_code NOT IN ('STANDBY_DECLINED', 'STANDBY_TIMEOUT') OR weight_bps = 0);
  END IF;
END $$;

-- 4. Partial UNIQUE indexes enforcing single terminal batch outcome and single offer decision/promotion
CREATE UNIQUE INDEX IF NOT EXISTS uq_h2_batch_terminal
  ON atithi_product_v1.standby_callout_events (tenant_id, batch_id)
  WHERE event_code IN ('BATCH_FILLED', 'BATCH_CANCELLED', 'BATCH_TIMED_OUT');

CREATE UNIQUE INDEX IF NOT EXISTS uq_h2_offer_decision
  ON atithi_product_v1.standby_callout_events (tenant_id, offer_id)
  WHERE offer_id IS NOT NULL
    AND event_code IN ('OFFER_ACCEPTED', 'OFFER_DECLINED', 'OFFER_EXPIRED', 'OFFER_SUPERSEDED');

CREATE UNIQUE INDEX IF NOT EXISTS uq_h2_offer_terminal
  ON atithi_product_v1.standby_callout_events (tenant_id, offer_id)
  WHERE offer_id IS NOT NULL
    AND event_code IN ('CLAIM_PROMOTED', 'OFFER_DECLINED', 'OFFER_EXPIRED', 'OFFER_SUPERSEDED');

-- 5. Optional zone_code on agency_standby_pool with coarse zone allowlist CHECK
ALTER TABLE atithi_product_v1.agency_standby_pool
  ADD COLUMN IF NOT EXISTS zone_code TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'agency_standby_pool'
       AND c.conname = 'ck_h2_zone'
  ) THEN
    ALTER TABLE atithi_product_v1.agency_standby_pool
      ADD CONSTRAINT ck_h2_zone
      CHECK (zone_code IS NULL OR zone_code::text COLLATE "C" ~ '^[A-Z0-9_-]{2,24}$');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_agency_standby_pool_tenant_zone_rank
  ON atithi_product_v1.agency_standby_pool (tenant_id, zone_code, availability_status, priority_rank ASC)
  WHERE zone_code IS NOT NULL;

COMMIT;
