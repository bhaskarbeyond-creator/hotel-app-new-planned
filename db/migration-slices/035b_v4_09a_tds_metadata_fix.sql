-- AtithiOps V15.10 — Wave V4-09-HARDENING-ISOLATED (Follow-up to 035_)
-- Additive, double-apply idempotent TDS metadata fix on `atithi_product_v1.finance_control_proposals`.
--
-- Closes the hardcoded Q1 / 194C / AGENCY / XXTAX1234 / 200bps TDS_ENTRY_APPROVE gap by adding
-- explicit, strictly CHECK-constrained (nullable-until-backfilled) metadata columns:
--   0. deductee_user_id     UUID NULL (non-PII internal UUID FK reference)
--   1. tds_quarter          TEXT NULL CHECK ('Q1','Q2','Q3','Q4')
--   2. tds_section_code     TEXT NULL CHECK ('194C','194H','194I','194J','194O')
--   3. tds_deductee_type    TEXT NULL CHECK ('COMPANY','PARTNERSHIP','LLP','INDIVIDUAL_HUF','AGENCY','VENDOR')
--   4. tds_pan_masked_last4 TEXT NULL CHECK (char_length = 4 AND ^[A-Z0-9]{4}$ — zero full PAN)
--   5. tds_rate_bps         INTEGER NULL CHECK (BETWEEN 0 AND 3000)
--
-- Safety & Isolation Guarantees:
--   - If `finance_control_proposals` is missing:
--       * When `CURRENT_SETTING('app.strict_035b', true) = 'on'`, raises an exception (fail-closed).
--       * In standalone slice smoke (unset), emits explicit NOTICE skip without failing.
--   - Rejects NULL deductee_user_id or NULL TDS metadata on NEW `TDS_ENTRY_APPROVE` proposals via
--     CHECK (...) NOT VALID + BEFORE INSERT trigger while keeping pre-backfill legacy rows intact.
--   - Zero raw 10-character PAN column or unmasked prefix/suffix patterns stored.
--   - Preserves ENABLE + FORCE ROW LEVEL SECURITY and least-privilege `app_runtime` SELECT + INSERT only.
--   - Never drops, alters, or weakens any prior 001_..035_ constraint, trigger, or RLS policy.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

CREATE OR REPLACE FUNCTION atithi_product_v1.enforce_tds_entry_approve_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.proposal_type = 'TDS_ENTRY_APPROVE' THEN
    IF NEW.deductee_user_id IS NULL
       OR NEW.tds_quarter IS NULL
       OR NEW.tds_section_code IS NULL
       OR NEW.tds_deductee_type IS NULL
       OR NEW.tds_pan_masked_last4 IS NULL
       OR NEW.tds_rate_bps IS NULL THEN
      RAISE EXCEPTION 'TDS_ENTRY_APPROVE proposal requires non-null deductee_user_id and all 5 TDS metadata columns';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('atithi_product_v1.finance_control_proposals') IS NULL THEN
    IF lower(coalesce(current_setting('app.strict_035b', true), '')) = 'on' THEN
      RAISE EXCEPTION '035b_v4_09a_tds_metadata_fix failed: atithi_product_v1.finance_control_proposals is missing (app.strict_035b=on)';
    END IF;
    RAISE NOTICE '035b_v4_09a_tds_metadata_fix SKIPPED: atithi_product_v1.finance_control_proposals missing in standalone slice smoke';
  ELSE
    -- 1. Additive nullable-until-backfilled TDS metadata & deductee_user_id columns
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD COLUMN IF NOT EXISTS deductee_user_id     UUID NULL,
      ADD COLUMN IF NOT EXISTS tds_quarter          TEXT NULL,
      ADD COLUMN IF NOT EXISTS tds_section_code     TEXT NULL,
      ADD COLUMN IF NOT EXISTS tds_deductee_type    TEXT NULL,
      ADD COLUMN IF NOT EXISTS tds_pan_masked_last4 TEXT NULL,
      ADD COLUMN IF NOT EXISTS tds_rate_bps         INTEGER NULL;

    -- 2. Strict allowlist / domain CHECK constraints (idempotent via pg_constraint lookup)
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'chk_finance_control_proposals_tds_quarter'
        AND conrelid = 'atithi_product_v1.finance_control_proposals'::regclass
    ) THEN
      ALTER TABLE atithi_product_v1.finance_control_proposals
        ADD CONSTRAINT chk_finance_control_proposals_tds_quarter
        CHECK (tds_quarter IS NULL OR tds_quarter IN ('Q1', 'Q2', 'Q3', 'Q4'));
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'chk_finance_control_proposals_tds_section_code'
        AND conrelid = 'atithi_product_v1.finance_control_proposals'::regclass
    ) THEN
      ALTER TABLE atithi_product_v1.finance_control_proposals
        ADD CONSTRAINT chk_finance_control_proposals_tds_section_code
        CHECK (
          tds_section_code IS NULL
          OR tds_section_code IN ('194C', '194H', '194I', '194J', '194O')
        );
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'chk_finance_control_proposals_tds_deductee_type'
        AND conrelid = 'atithi_product_v1.finance_control_proposals'::regclass
    ) THEN
      ALTER TABLE atithi_product_v1.finance_control_proposals
        ADD CONSTRAINT chk_finance_control_proposals_tds_deductee_type
        CHECK (
          tds_deductee_type IS NULL
          OR tds_deductee_type IN ('COMPANY', 'PARTNERSHIP', 'LLP', 'INDIVIDUAL_HUF', 'AGENCY', 'VENDOR')
        );
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'chk_finance_control_proposals_tds_pan_masked_last4'
        AND conrelid = 'atithi_product_v1.finance_control_proposals'::regclass
    ) THEN
      ALTER TABLE atithi_product_v1.finance_control_proposals
        ADD CONSTRAINT chk_finance_control_proposals_tds_pan_masked_last4
        CHECK (
          tds_pan_masked_last4 IS NULL
          OR (
            char_length(tds_pan_masked_last4) = 4
            AND tds_pan_masked_last4::text COLLATE "C" ~ '^[A-Z0-9]{4}$'
          )
        );
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'chk_finance_control_proposals_tds_rate_bps'
        AND conrelid = 'atithi_product_v1.finance_control_proposals'::regclass
    ) THEN
      ALTER TABLE atithi_product_v1.finance_control_proposals
        ADD CONSTRAINT chk_finance_control_proposals_tds_rate_bps
        CHECK (tds_rate_bps IS NULL OR (tds_rate_bps BETWEEN 0 AND 3000));
    END IF;

    -- Require either all 5 TDS metadata columns NULL (legacy / non-TDS proposal awaiting backfill)
    -- or all 5 populated atomically so partial TDS metadata rows cannot slip in.
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'chk_finance_control_proposals_tds_metadata_bundle'
        AND conrelid = 'atithi_product_v1.finance_control_proposals'::regclass
    ) THEN
      ALTER TABLE atithi_product_v1.finance_control_proposals
        ADD CONSTRAINT chk_finance_control_proposals_tds_metadata_bundle
        CHECK (
          (
            tds_quarter IS NULL
            AND tds_section_code IS NULL
            AND tds_deductee_type IS NULL
            AND tds_pan_masked_last4 IS NULL
            AND tds_rate_bps IS NULL
          )
          OR (
            tds_quarter IS NOT NULL
            AND tds_section_code IS NOT NULL
            AND tds_deductee_type IS NOT NULL
            AND tds_pan_masked_last4 IS NOT NULL
            AND tds_rate_bps IS NOT NULL
          )
        );
    END IF;

    -- Tighten CHECK so NEW TDS_ENTRY_APPROVE proposals CANNOT leave deductee_user_id
    -- or any of the 5 TDS metadata columns NULL (NOT VALID preserves pre-backfill rows).
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'chk_finance_control_proposals_tds_approve_required'
        AND conrelid = 'atithi_product_v1.finance_control_proposals'::regclass
    ) THEN
      ALTER TABLE atithi_product_v1.finance_control_proposals
        ADD CONSTRAINT chk_finance_control_proposals_tds_approve_required
        CHECK (
          proposal_type <> 'TDS_ENTRY_APPROVE'
          OR (
            deductee_user_id IS NOT NULL
            AND tds_quarter IS NOT NULL
            AND tds_section_code IS NOT NULL
            AND tds_deductee_type IS NOT NULL
            AND tds_pan_masked_last4 IS NOT NULL
            AND tds_rate_bps IS NOT NULL
          )
        ) NOT VALID;
    END IF;

    -- Defense-in-depth BEFORE INSERT trigger rejecting NULL TDS fields on TDS_ENTRY_APPROVE
    DROP TRIGGER IF EXISTS trg_finance_control_proposals_tds_required
      ON atithi_product_v1.finance_control_proposals;
    CREATE TRIGGER trg_finance_control_proposals_tds_required
      BEFORE INSERT ON atithi_product_v1.finance_control_proposals
      FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.enforce_tds_entry_approve_metadata();

    -- 3. Preserve FORCE ROW LEVEL SECURITY & least-privilege `app_runtime` SELECT + INSERT bounds
    ALTER TABLE atithi_product_v1.finance_control_proposals ENABLE ROW LEVEL SECURITY;
    ALTER TABLE atithi_product_v1.finance_control_proposals FORCE ROW LEVEL SECURITY;

    REVOKE ALL ON TABLE atithi_product_v1.finance_control_proposals FROM PUBLIC;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
      REVOKE UPDATE, DELETE, TRUNCATE ON TABLE atithi_product_v1.finance_control_proposals FROM app_runtime;
      GRANT SELECT, INSERT ON TABLE atithi_product_v1.finance_control_proposals TO app_runtime;
    END IF;
  END IF;
END $$;

COMMIT;
