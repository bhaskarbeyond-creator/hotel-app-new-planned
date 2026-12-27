-- V14.71.4 Wave T4 Financial Integrity Migration (idempotent, additive only)
-- Obligation-level idempotency: prevent double-queuing worker_payout_trackers across
-- repeated FINANCE_APPROVED shift closes for the same (tenant_id, worker_id, booking_id).

BEGIN;

ALTER TABLE atithi_product_v1.worker_payout_trackers
  ADD COLUMN IF NOT EXISTS booking_id UUID;

UPDATE atithi_product_v1.worker_payout_trackers wpt
SET booking_id = fsc.booking_id
FROM atithi_product_v1.finance_shift_closes fsc
WHERE wpt.tenant_id = fsc.tenant_id
  AND wpt.shift_close_id = fsc.id
  AND wpt.booking_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_worker_payout_trackers_tenant_worker_booking
  ON atithi_product_v1.worker_payout_trackers (tenant_id, worker_id, booking_id)
  WHERE booking_id IS NOT NULL;

COMMIT;
