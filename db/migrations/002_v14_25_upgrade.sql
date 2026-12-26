-- AtithiOps V14.25.3 — Non-Destructive Idempotent Upgrade Migration (from pre-V14.25.2 schemas)
-- Safe to run repeatedly on live PostgreSQL 16 databases without dropping tables or data.
BEGIN;

-- Payout outbox claim fencing & lease tracking (P1-02 / P2-04)
ALTER TABLE atithi_v14.payout_outbox
  ADD COLUMN IF NOT EXISTS claim_owner TEXT,
  ADD COLUMN IF NOT EXISTS claim_generation INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'atithi_v14.payout_outbox'::regclass
      AND conname = 'chk_payout_outbox_claim_generation_nonneg'
  ) THEN
    ALTER TABLE atithi_v14.payout_outbox
      ADD CONSTRAINT chk_payout_outbox_claim_generation_nonneg CHECK (claim_generation >= 0);
  END IF;
END $$;

-- Authoritative sponsor wallet ownership binding (P1-01)
ALTER TABLE atithi_v14.sponsor_budget_wallets
  ADD COLUMN IF NOT EXISTS owner_user_id TEXT;

-- Dedicated shift message actor subject column (P2-02)
ALTER TABLE atithi_v14.shift_messages
  ADD COLUMN IF NOT EXISTS sender_id TEXT;

COMMIT;
