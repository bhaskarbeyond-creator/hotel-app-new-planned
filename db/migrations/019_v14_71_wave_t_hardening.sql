-- V14.71.0 Wave T Hardening Migration (idempotent, additive only)
-- 1. Unique partial index so finance-close -> worker_payout_trackers creation is strictly idempotent.
-- 2. Nullable destination_hmac (64-hex HMAC-SHA256 of normalized full destination) for collision-free OTP cooldowns
--    without storing raw phone numbers or email addresses.

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS uq_worker_payout_trackers_tenant_worker_close
  ON atithi_product_v1.worker_payout_trackers (tenant_id, worker_id, shift_close_id)
  WHERE shift_close_id IS NOT NULL;

ALTER TABLE atithi_product_v1.auth_otp_challenges
  ADD COLUMN IF NOT EXISTS destination_hmac TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1'
      AND t.relname = 'auth_otp_challenges'
      AND c.conname = 'auth_otp_challenges_destination_hmac_check'
  ) THEN
    ALTER TABLE atithi_product_v1.auth_otp_challenges
      ADD CONSTRAINT auth_otp_challenges_destination_hmac_check
      CHECK (
        destination_hmac IS NULL
        OR (char_length(destination_hmac) = 64 AND destination_hmac ~ '^[0-9a-f]{64}$')
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_auth_otp_challenges_tenant_hmac_cooldown
  ON atithi_product_v1.auth_otp_challenges (tenant_id, channel, destination_hmac, cooldown_until DESC)
  WHERE destination_hmac IS NOT NULL;

COMMIT;
