-- AtithiOps V14.57 — Wave G Additive Schema Hardening (`atithi_product_v1`)
-- Keeps all prior migrations (001..010) and `atithi_v14` 100% untouched.
-- Safe to run repeatedly (fully idempotent).
-- Zero UPDATE/backfill on immutable `gst_invoices` (respects `deny_row_mutation` trigger).

BEGIN;

-- 1. gst_invoices.gst_rate_bps — persist the effective allowlisted Indian GST rate slab (nullable for pre-V14.57 rows)
ALTER TABLE atithi_product_v1.gst_invoices
  ADD COLUMN IF NOT EXISTS gst_rate_bps INT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_gst_invoices_rate_bps'
      AND conrelid = 'atithi_product_v1.gst_invoices'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.gst_invoices
      ADD CONSTRAINT chk_gst_invoices_rate_bps
      CHECK (gst_rate_bps IS NULL OR gst_rate_bps IN (0, 500, 1200, 1800, 2800));
  END IF;
END $$;

-- 2. city_launch_configs — prohibit enabling launch on DARK tier cities
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_city_launch_not_dark_enabled'
      AND conrelid = 'atithi_product_v1.city_launch_configs'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.city_launch_configs
      ADD CONSTRAINT chk_city_launch_not_dark_enabled
      CHECK (NOT (pilot_tier = 'DARK' AND launch_enabled = true));
  END IF;
END $$;

COMMIT;
