-- 033f_v4_remaining_fk_indexes.sql
-- Additive, non-destructive, double-apply idempotent migration covering:
--   1. The remaining 10 child-side (tenant_id, fk_col) single-FK indexes across
--      024_-033_ (`033b_-033d_` era tables) where prior indexes were wider/composite.
--   2. Safe `to_regclass` + column-existence guarded blocks for `finance_period_events
--      (tenant_id, actor_user_id)` and remaining 034_-038_ governance/finance/export FKs.
--
-- Keeps all prior migrations (001..033e) untouched and uses disjoint `idx_fk033f_*` names.

BEGIN;

DO $$
BEGIN
  -- 1. Remaining 10 uncovered single-FK indexes across 024_-033_ (atithi_product_v1)
  IF to_regclass('atithi_product_v1.admin_mfa_recovery_codes') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_admin_mfa_recovery_codes_user_id ON atithi_product_v1.admin_mfa_recovery_codes (tenant_id, user_id)';
  END IF;

  IF to_regclass('atithi_product_v1.admin_mfa_sessions') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_admin_mfa_sessions_user_id ON atithi_product_v1.admin_mfa_sessions (tenant_id, user_id)';
  END IF;

  IF to_regclass('atithi_product_v1.agency_compliance_doc_reviews') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_agency_compliance_doc_reviews_doc_id ON atithi_product_v1.agency_compliance_doc_reviews (tenant_id, doc_id)';
  END IF;

  IF to_regclass('atithi_product_v1.worker_swap_requests') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_worker_swap_requests_booking_id ON atithi_product_v1.worker_swap_requests (tenant_id, booking_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_wrk_swap_req_repl_worker_id ON atithi_product_v1.worker_swap_requests (tenant_id, replacement_worker_id)';
  END IF;

  IF to_regclass('atithi_product_v1.standby_callout_batches') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_standby_callout_batches_booking_id ON atithi_product_v1.standby_callout_batches (tenant_id, booking_id)';
  END IF;

  IF to_regclass('atithi_product_v1.standby_callout_offers') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_standby_callout_offers_batch_id ON atithi_product_v1.standby_callout_offers (tenant_id, batch_id)';
  END IF;

  IF to_regclass('atithi_product_v1.standby_callout_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_standby_callout_events_batch_id ON atithi_product_v1.standby_callout_events (tenant_id, batch_id)';
  END IF;

  IF to_regclass('atithi_product_v1.reliability_signal_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_reliability_signal_events_worker_id ON atithi_product_v1.reliability_signal_events (tenant_id, worker_id)';
  END IF;

  IF to_regclass('atithi_product_v1.provider_webhook_attempts') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_provider_webhook_attempts_event_id ON atithi_product_v1.provider_webhook_attempts (tenant_id, event_id)';
  END IF;

  -- 2. Guarded 034_-038_ child-side FK indexes (created only when downstream tables & columns exist)
  IF to_regclass('atithi_product_v1.finance_period_events') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'finance_period_events' AND column_name = 'actor_user_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_finance_period_events_actor_user_id ON atithi_product_v1.finance_period_events (tenant_id, actor_user_id)';
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'finance_period_events' AND column_name = 'period_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_finance_period_events_period_id ON atithi_product_v1.finance_period_events (tenant_id, period_id)';
    END IF;
  END IF;

  IF to_regclass('atithi_product_v1.finance_control_proposals') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'finance_control_proposals' AND column_name = 'checker_user_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_finance_control_proposals_checker_user_id ON atithi_product_v1.finance_control_proposals (tenant_id, checker_user_id)';
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'finance_control_proposals' AND column_name = 'period_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_finance_control_proposals_period_id ON atithi_product_v1.finance_control_proposals (tenant_id, period_id)';
    END IF;
  END IF;

  IF to_regclass('atithi_product_v1.finance_tds_entries') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'finance_tds_entries' AND column_name = 'booking_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_finance_tds_entries_booking_id ON atithi_product_v1.finance_tds_entries (tenant_id, booking_id)';
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'finance_tds_entries' AND column_name = 'worker_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_finance_tds_entries_worker_id ON atithi_product_v1.finance_tds_entries (tenant_id, worker_id)';
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'finance_tds_entries' AND column_name = 'actor_user_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_finance_tds_entries_actor_user_id ON atithi_product_v1.finance_tds_entries (tenant_id, actor_user_id)';
    END IF;
  END IF;

  IF to_regclass('atithi_product_v1.report_export_jobs') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'report_export_jobs' AND column_name = 'booking_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_report_export_jobs_booking_id ON atithi_product_v1.report_export_jobs (tenant_id, booking_id)';
    END IF;
  END IF;

  IF to_regclass('atithi_product_v1.ext038_governance_proposals') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'ext038_governance_proposals' AND column_name = 'target_user_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_ext038_governance_proposals_target_user_id ON atithi_product_v1.ext038_governance_proposals (tenant_id, target_user_id)';
    END IF;
  END IF;

  IF to_regclass('atithi_product_v1.ext038_governance_decisions') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'ext038_governance_decisions' AND column_name = 'checker_user_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_ext038_governance_decisions_checker_user_id ON atithi_product_v1.ext038_governance_decisions (tenant_id, checker_user_id)';
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'atithi_product_v1' AND table_name = 'ext038_governance_decisions' AND column_name = 'actor_user_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_ext038_governance_decisions_actor_user_id ON atithi_product_v1.ext038_governance_decisions (tenant_id, actor_user_id)';
    END IF;
  END IF;

  -- 3. Remaining 10 composite & governance FK indexes (to_regclass + column-existence guarded)
  IF to_regclass('atithi_product_v1.standby_callout_offers') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 3
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'standby_callout_offers'
      AND column_name IN ('tenant_id', 'batch_id', 'booking_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_sco_batch_booking ON atithi_product_v1.standby_callout_offers (tenant_id, batch_id, booking_id)';
  END IF;

  IF to_regclass('atithi_product_v1.standby_callout_offers') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 3
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'standby_callout_offers'
      AND column_name IN ('tenant_id', 'standby_pool_id', 'worker_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_sco_pool_worker ON atithi_product_v1.standby_callout_offers (tenant_id, standby_pool_id, worker_id)';
  END IF;

  IF to_regclass('atithi_product_v1.standby_callout_offers') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 4
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'standby_callout_offers'
      AND column_name IN ('tenant_id', 'standby_claim_id', 'booking_id', 'standby_pool_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_sco_claim_booking_pool ON atithi_product_v1.standby_callout_offers (tenant_id, standby_claim_id, booking_id, standby_pool_id)';
  END IF;

  IF to_regclass('atithi_product_v1.standby_callout_events') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 3
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'standby_callout_events'
      AND column_name IN ('tenant_id', 'offer_id', 'batch_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_sce_offer_batch ON atithi_product_v1.standby_callout_events (tenant_id, offer_id, batch_id)';
  END IF;

  IF to_regclass('atithi_product_v1.reliability_signal_events') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 4
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'reliability_signal_events'
      AND column_name IN ('tenant_id', 'callout_offer_id', 'callout_batch_id', 'worker_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_rse_offer_batch_worker ON atithi_product_v1.reliability_signal_events (tenant_id, callout_offer_id, callout_batch_id, worker_id)';
  END IF;

  IF to_regclass('atithi_product_v1.reliability_signal_events') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 3
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'reliability_signal_events'
      AND column_name IN ('tenant_id', 'assignment_id', 'worker_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_rse_assignment_worker ON atithi_product_v1.reliability_signal_events (tenant_id, assignment_id, worker_id)';
  END IF;

  IF to_regclass('atithi_product_v1.governance_setting_proposals') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 2
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'governance_setting_proposals'
      AND column_name IN ('tenant_id', 'proposer_user_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_gov_set_prop_proposer_user_id ON atithi_product_v1.governance_setting_proposals (tenant_id, proposer_user_id)';
  END IF;

  IF to_regclass('atithi_product_v1.governance_evidence_events') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 2
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'governance_evidence_events'
      AND column_name IN ('tenant_id', 'proposal_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_gov_ev_proposal_id ON atithi_product_v1.governance_evidence_events (tenant_id, proposal_id)';
  END IF;

  IF to_regclass('atithi_product_v1.governance_evidence_events') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 2
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'governance_evidence_events'
      AND column_name IN ('tenant_id', 'proposer_user_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_gov_ev_proposer_user_id ON atithi_product_v1.governance_evidence_events (tenant_id, proposer_user_id)';
  END IF;

  IF to_regclass('atithi_product_v1.governance_evidence_events') IS NOT NULL AND (
    SELECT COUNT(DISTINCT column_name) = 2
    FROM information_schema.columns
    WHERE table_schema = 'atithi_product_v1'
      AND table_name = 'governance_evidence_events'
      AND column_name IN ('tenant_id', 'actor_user_id')
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk033f_gov_ev_actor_user_id ON atithi_product_v1.governance_evidence_events (tenant_id, actor_user_id)';
  END IF;
END
$$;

COMMIT;
