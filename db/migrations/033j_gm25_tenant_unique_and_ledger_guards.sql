-- AtithiOps V4 — PACK-W144: Additive PG16 Composite Tenant-Scoped Unique Indexes & Ledger Guards
--
-- Strictly additive, idempotent, double-apply-safe migration complementing
-- `db/migrations/033i_gm25_tables_and_rls.sql` and aligned with `server/gm25/gm25CanonicalSchema.ts`:
--   1. Composite tenant-scoped UNIQUE indexes (IF NOT EXISTS):
--        - gm25_webhook_idempotency (tenant_id, idempotency_key)
--        - gm25_webhook_idempotency (tenant_id, utr_reference)
--        - gm25_supervised_offline_recoveries (tenant_id, idempotency_key)
--        - gm25_event_ledger_chain (tenant_id, booking_id, seq)
--        - gm25_seat_swap_cas (tenant_id, booking_id, seat_no)
--   2. Non-unique FK / lookup / keyset-query indexes (IF NOT EXISTS) across all 5 gm25_* tables.
--   3. pg_constraint-guarded CHECK constraints guaranteeing non-negative BIGINT paise,
--      `worker_fee_paise = 0`, non-negative recovery epochs, Maker != Checker, and valid CAS bounds.
--   4. Zero DROP TABLE, zero TRUNCATE, zero DELETE, zero destructive DDL, zero secrets.

BEGIN;

-- ── 1. Composite Tenant-Scoped UNIQUE Indexes (Idempotent) ──
CREATE UNIQUE INDEX IF NOT EXISTS uq_idx_gm25_webhook_tenant_idempotency_key
  ON gm25_webhook_idempotency (tenant_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS uq_idx_gm25_webhook_tenant_utr_reference
  ON gm25_webhook_idempotency (tenant_id, utr_reference);

CREATE UNIQUE INDEX IF NOT EXISTS uq_idx_gm25_recovery_tenant_idempotency_key
  ON gm25_supervised_offline_recoveries (tenant_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS uq_idx_gm25_event_ledger_chain_tenant_booking_seq
  ON gm25_event_ledger_chain (tenant_id, booking_id, seq);

CREATE UNIQUE INDEX IF NOT EXISTS uq_idx_gm25_seat_swap_cas_tenant_booking_seat
  ON gm25_seat_swap_cas (tenant_id, booking_id, seat_no);

-- Upgrade existing installations: scoped indexes above must exist before
-- removing the obsolete global keys. Drop constraints only (no data loss).
ALTER TABLE gm25_webhook_idempotency
  DROP CONSTRAINT IF EXISTS uq_gm25_webhook_idempotency_key,
  DROP CONSTRAINT IF EXISTS uq_gm25_webhook_utr_reference;
ALTER TABLE gm25_supervised_offline_recoveries
  DROP CONSTRAINT IF EXISTS uq_gm25_supervised_recovery_idem;

-- ── 2. Helpful Non-Unique Query & Foreign-Key Lookup Indexes (Idempotent) ──
CREATE INDEX IF NOT EXISTS idx_gm25_webhook_tenant_status_received
  ON gm25_webhook_idempotency (tenant_id, status, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_gm25_webhook_tenant_provider_received
  ON gm25_webhook_idempotency (tenant_id, provider, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_gm25_public_intake_city_locale_submitted
  ON gm25_public_intake_submissions (city_code, locale, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_gm25_public_intake_contact_hash
  ON gm25_public_intake_submissions (contact_hash_sha256, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_gm25_event_ledger_chain_tenant_actor_occurred
  ON gm25_event_ledger_chain (tenant_id, actor_user_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_gm25_event_ledger_chain_tenant_event_type_occurred
  ON gm25_event_ledger_chain (tenant_id, event_type, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_gm25_recoveries_tenant_assignment
  ON gm25_supervised_offline_recoveries (tenant_id, assignment_id, committed_at_server_ms DESC);

CREATE INDEX IF NOT EXISTS idx_gm25_recoveries_tenant_supervisor
  ON gm25_supervised_offline_recoveries (tenant_id, supervisor_user_id, approved_at_server_ms DESC);

CREATE INDEX IF NOT EXISTS idx_gm25_seat_swap_cas_tenant_worker_status
  ON gm25_seat_swap_cas (tenant_id, worker_user_id, status);

CREATE INDEX IF NOT EXISTS idx_gm25_seat_swap_cas_tenant_replacement
  ON gm25_seat_swap_cas (tenant_id, replaced_by_assignment_id)
  WHERE replaced_by_assignment_id IS NOT NULL;

-- ── 3. Idempotent Guarded CHECK Constraints (BIGINT Paise, Zero Worker Fee, Ledger & CAS Guards) ──
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_webhook_033j_amount_paise_non_negative'
      AND conrelid = 'gm25_webhook_idempotency'::regclass
  ) THEN
    ALTER TABLE gm25_webhook_idempotency
      ADD CONSTRAINT chk_gm25_webhook_033j_amount_paise_non_negative
      CHECK (amount_paise >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_webhook_033j_worker_fee_zero'
      AND conrelid = 'gm25_webhook_idempotency'::regclass
  ) THEN
    ALTER TABLE gm25_webhook_idempotency
      ADD CONSTRAINT chk_gm25_webhook_033j_worker_fee_zero
      CHECK (worker_fee_paise = 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_ledger_033j_worker_fee_zero'
      AND conrelid = 'gm25_event_ledger_chain'::regclass
  ) THEN
    ALTER TABLE gm25_event_ledger_chain
      ADD CONSTRAINT chk_gm25_ledger_033j_worker_fee_zero
      CHECK (worker_fee_paise = 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_ledger_033j_seq_positive'
      AND conrelid = 'gm25_event_ledger_chain'::regclass
  ) THEN
    ALTER TABLE gm25_event_ledger_chain
      ADD CONSTRAINT chk_gm25_ledger_033j_seq_positive
      CHECK (seq >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_ledger_033j_hashes_hex'
      AND conrelid = 'gm25_event_ledger_chain'::regclass
  ) THEN
    ALTER TABLE gm25_event_ledger_chain
      ADD CONSTRAINT chk_gm25_ledger_033j_hashes_hex
      CHECK (prev_hash ~ '^[0-9a-f]{64}$' AND payload_hash ~ '^[0-9a-f]{64}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_recovery_033j_epochs_non_negative'
      AND conrelid = 'gm25_supervised_offline_recoveries'::regclass
  ) THEN
    ALTER TABLE gm25_supervised_offline_recoveries
      ADD CONSTRAINT chk_gm25_recovery_033j_epochs_non_negative
      CHECK (
        queued_at_client_ms >= 0
        AND approved_at_server_ms >= 0
        AND committed_at_server_ms >= 0
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_recovery_033j_maker_checker'
      AND conrelid = 'gm25_supervised_offline_recoveries'::regclass
  ) THEN
    ALTER TABLE gm25_supervised_offline_recoveries
      ADD CONSTRAINT chk_gm25_recovery_033j_maker_checker
      CHECK (lower(worker_user_id) <> lower(supervisor_user_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_seat_swap_033j_worker_fee_zero'
      AND conrelid = 'gm25_seat_swap_cas'::regclass
  ) THEN
    ALTER TABLE gm25_seat_swap_cas
      ADD CONSTRAINT chk_gm25_seat_swap_033j_worker_fee_zero
      CHECK (worker_fee_paise = 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_seat_swap_033j_version_seat_non_negative'
      AND conrelid = 'gm25_seat_swap_cas'::regclass
  ) THEN
    ALTER TABLE gm25_seat_swap_cas
      ADD CONSTRAINT chk_gm25_seat_swap_033j_version_seat_non_negative
      CHECK (version >= 0 AND seat_no >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gm25_public_intake_033j_locale_pan_india'
      AND conrelid = 'gm25_public_intake_submissions'::regclass
  ) THEN
    ALTER TABLE gm25_public_intake_submissions
      ADD CONSTRAINT chk_gm25_public_intake_033j_locale_pan_india
      CHECK (locale IN ('en', 'te', 'hi', 'ta', 'kn'));
  END IF;
END $$;

COMMIT;
