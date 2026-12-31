-- AtithiOps V15.08 — Wave V4-09A-ISOLATED CLOSING GUARDS (035c)
-- Additive, double-apply-idempotent closing patch on top of 035_v4_09a_finance_gst_tally.sql.
-- Blocks the 3 audit defects that 035 alone still ALLOWED:
--   1. Duplicate proposal_id rows in finance_tds_entries
--      -> uq_finance_tds_entries_proposal UNIQUE (tenant_id, proposal_id)         [SQLSTATE 23505]
--   2. Reused mfa_grant_id across different targets on unified_approval_decisions (kind='FINANCE_CONTROL')
--      -> uq_unified_approval_decisions_finance_mfa_once partial UNIQUE index     [SQLSTATE 23505]
--   3. Direct INSERT into finance_tds_entries with no decision OR REJECTED decision
--      -> guard_finance_tds_posting() BEFORE INSERT trigger                       [SQLSTATE 42501]
-- Depends on: db/migrations/030_v4_08f1_unified_approvals.sql
--             db/migration-slices/035_v4_09a_finance_gst_tally.sql
-- Apply as table owner AFTER the full 001..038 chain (closing patch on live).

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- 1. One finance_tds_entries row per (tenant_id, proposal_id) — duplicate
--    proposal_id now fails with SQLSTATE 23505 on uq_finance_tds_entries_proposal.
--    Live columns: tenant_id UUID NOT NULL, proposal_id UUID NOT NULL (035 L568/L587).
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_tds_entries'
      AND c.conname = 'uq_finance_tds_entries_proposal'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_tds_entries
      ADD CONSTRAINT uq_finance_tds_entries_proposal
      UNIQUE (tenant_id, proposal_id);
  END IF;
END $$;

-- ============================================================================
-- 2. One FINANCE_CONTROL unified_approval_decisions row per (tenant_id,
--    mfa_grant_id) — a step-up grant reused across different targets now fails
--    with SQLSTATE 23505 on uq_unified_approval_decisions_finance_mfa_once.
--    Live columns: tenant_id UUID NOT NULL, kind TEXT NOT NULL,
--    mfa_grant_id TEXT NULL (030 L41/L43/L60).
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('atithi_product_v1.uq_unified_approval_decisions_finance_mfa_once') IS NULL THEN
    CREATE UNIQUE INDEX uq_unified_approval_decisions_finance_mfa_once
      ON atithi_product_v1.unified_approval_decisions (tenant_id, mfa_grant_id)
      WHERE kind = 'FINANCE_CONTROL' AND mfa_grant_id IS NOT NULL;
  END IF;
END $$;

-- ============================================================================
-- 3. finance_tds_entries rows may only be posted when a bound APPROVED
--    FINANCE_CONTROL decision exists for (tenant_id, proposal_id) with the
--    exact maker_user_id / checker_user_id / mfa_grant_id of the posting row.
--    Direct INSERT with no decision or a REJECTED decision now fails with
--    SQLSTATE 42501 TDS_POSTING_FORBIDDEN. SECURITY DEFINER + pinned
--    search_path mirrors atithi_product_v1.guard_finance_period_transition().
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_finance_tds_posting()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_decision TEXT;
BEGIN
  SELECT d.decision INTO v_decision
    FROM atithi_product_v1.unified_approval_decisions d
   WHERE d.tenant_id = NEW.tenant_id
     AND d.kind = 'FINANCE_CONTROL'
     AND d.target_id = NEW.proposal_id
     AND d.decision = 'APPROVED'
     AND d.maker_user_id = NEW.maker_user_id
     AND d.checker_user_id = NEW.checker_user_id
     AND d.mfa_grant_id = NEW.mfa_grant_id
   LIMIT 1;
  IF v_decision IS NULL THEN
    RAISE EXCEPTION 'TDS_POSTING_FORBIDDEN: finance_tds_entries requires a bound APPROVED FINANCE_CONTROL decision for proposal %', NEW.proposal_id
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_finance_tds_entries_posting_guard
  ON atithi_product_v1.finance_tds_entries;
CREATE TRIGGER trg_finance_tds_entries_posting_guard
  BEFORE INSERT ON atithi_product_v1.finance_tds_entries
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_finance_tds_posting();

COMMIT;
