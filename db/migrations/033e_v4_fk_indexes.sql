-- 033e_v4_fk_indexes.sql
-- Additive, non-destructive, double-apply idempotent child-side FK index audit
-- Covers all (tenant_id, ...) foreign keys across 001_-033d_ (atithi_v14 + atithi_product_v1)
-- plus to_regclass-guarded blocks for 034_-038_ governance/finance/export tables.

BEGIN;

DO $$
BEGIN
  -- 001_-003_ atithi_v14 schema child-side FK indexes
  IF to_regclass('atithi_v14.property_delegations') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_property_delegations_property_id ON atithi_v14.property_delegations (tenant_id, property_id)';
  END IF;
  IF to_regclass('atithi_v14.commands') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_commands_actor_id ON atithi_v14.commands (tenant_id, actor_id)';
  END IF;
  IF to_regclass('atithi_v14.bookings') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_bookings_property_id ON atithi_v14.bookings (tenant_id, property_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_bookings_command_id ON atithi_v14.bookings (tenant_id, command_id)';
  END IF;
  IF to_regclass('atithi_v14.cancellations') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_cancellations_cancelled_by ON atithi_v14.cancellations (tenant_id, cancelled_by)';
  END IF;
  IF to_regclass('atithi_v14.assignments') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_assignments_booking_id_seats_starts_at_ends_at ON atithi_v14.assignments (tenant_id, booking_id, seats, starts_at, ends_at)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_assignments_replaces_id ON atithi_v14.assignments (tenant_id, replaces_id)';
  END IF;
  IF to_regclass('atithi_v14.attendance_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_attendance_events_actor_id ON atithi_v14.attendance_events (tenant_id, actor_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_att_ev_assignment_id_prev_step_tm ON atithi_v14.attendance_events (tenant_id, assignment_id, previous_step, previous_time)';
  END IF;
  IF to_regclass('atithi_v14.banquet_reports') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_banquet_reports_supersedes_id ON atithi_v14.banquet_reports (tenant_id, supersedes_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_banquet_reports_submitted_by ON atithi_v14.banquet_reports (tenant_id, submitted_by)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_banquet_reports_reviewed_by ON atithi_v14.banquet_reports (tenant_id, reviewed_by)';
  END IF;
  IF to_regclass('atithi_v14.journal_entries') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_journal_entries_booking_id ON atithi_v14.journal_entries (tenant_id, booking_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_journal_entries_report_id ON atithi_v14.journal_entries (tenant_id, report_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_journal_entries_reverses_id ON atithi_v14.journal_entries (tenant_id, reverses_id)';
  END IF;
  IF to_regclass('atithi_v14.sponsor_budget_reservations') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_sponsor_budget_reservations_wallet_id ON atithi_v14.sponsor_budget_reservations (tenant_id, wallet_id)';
  END IF;
  IF to_regclass('atithi_v14.payout_reversals') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_v14_payout_reversals_payout_id ON atithi_v14.payout_reversals (tenant_id, payout_id)';
  END IF;

  -- 004_-033d_ atithi_product_v1 schema child-side FK indexes
  IF to_regclass('atithi_product_v1.sessions') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_sessions_user_id ON atithi_product_v1.sessions (tenant_id, user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.bookings') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_bookings_buyer_user_id ON atithi_product_v1.bookings (tenant_id, buyer_user_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_bookings_venue_config_id ON atithi_product_v1.bookings (tenant_id, venue_config_id)';
  END IF;
  IF to_regclass('atithi_product_v1.workers') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_workers_user_id ON atithi_product_v1.workers (tenant_id, user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.assignments') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_assignments_worker_id ON atithi_product_v1.assignments (tenant_id, worker_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_assignments_replaces_id ON atithi_product_v1.assignments (tenant_id, replaces_id)';
  END IF;
  IF to_regclass('atithi_product_v1.qr_grants') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_qr_grants_assignment_id ON atithi_product_v1.qr_grants (tenant_id, assignment_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_qr_grants_created_by ON atithi_product_v1.qr_grants (tenant_id, created_by)';
  END IF;
  IF to_regclass('atithi_product_v1.attendance_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_attendance_events_actor_id ON atithi_product_v1.attendance_events (tenant_id, actor_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_attendance_events_booking_id_assignment_id ON atithi_product_v1.attendance_events (tenant_id, booking_id, assignment_id)';
  END IF;
  IF to_regclass('atithi_product_v1.report_revisions') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_report_revisions_submitted_by ON atithi_product_v1.report_revisions (tenant_id, submitted_by)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_report_revisions_approved_by ON atithi_product_v1.report_revisions (tenant_id, approved_by)';
  END IF;
  IF to_regclass('atithi_product_v1.disputes') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_disputes_booking_id ON atithi_product_v1.disputes (tenant_id, booking_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_disputes_opened_by ON atithi_product_v1.disputes (tenant_id, opened_by)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_disputes_resolved_by ON atithi_product_v1.disputes (tenant_id, resolved_by)';
  END IF;
  IF to_regclass('atithi_product_v1.audit_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_audit_events_actor_id ON atithi_product_v1.audit_events (tenant_id, actor_id)';
  END IF;
  IF to_regclass('atithi_product_v1.finance_shift_closes') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_finance_shift_closes_closed_by_user_id ON atithi_product_v1.finance_shift_closes (tenant_id, closed_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.shift_quotes') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_shift_quotes_booking_id ON atithi_product_v1.shift_quotes (tenant_id, booking_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_shift_quotes_agency_user_id ON atithi_product_v1.shift_quotes (tenant_id, agency_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.worker_shift_assignments') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_shift_assignments_booking_id ON atithi_product_v1.worker_shift_assignments (tenant_id, booking_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_shift_assignments_agency_user_id ON atithi_product_v1.worker_shift_assignments (tenant_id, agency_user_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_shift_assignments_worker_user_id ON atithi_product_v1.worker_shift_assignments (tenant_id, worker_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.standby_claims') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_claims_standby_pool_id ON atithi_product_v1.standby_claims (tenant_id, standby_pool_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_claims_booking_id ON atithi_product_v1.standby_claims (tenant_id, booking_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_claims_claimed_by_user_id ON atithi_product_v1.standby_claims (tenant_id, claimed_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.marketplace_audit_log') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_marketplace_audit_log_actor_user_id ON atithi_product_v1.marketplace_audit_log (tenant_id, actor_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.grievance_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_grievance_events_actor_user_id ON atithi_product_v1.grievance_events (tenant_id, actor_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.gst_invoices') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_gst_invoices_booking_id ON atithi_product_v1.gst_invoices (tenant_id, booking_id)';
  END IF;
  IF to_regclass('atithi_product_v1.approved_ad_slots') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_approved_ad_slots_sponsor_user_id ON atithi_product_v1.approved_ad_slots (tenant_id, sponsor_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.dpdp_request_outcomes') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_dpdp_request_outcomes_actor_user_id ON atithi_product_v1.dpdp_request_outcomes (tenant_id, actor_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.notification_outbox') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_notification_outbox_recipient_user_id ON atithi_product_v1.notification_outbox (tenant_id, recipient_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.city_launch_configs') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_city_launch_configs_updated_by_user_id ON atithi_product_v1.city_launch_configs (tenant_id, updated_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.policy_approvals') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_policy_approvals_maker_user_id ON atithi_product_v1.policy_approvals (tenant_id, maker_user_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_policy_approvals_checker_user_id ON atithi_product_v1.policy_approvals (tenant_id, checker_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.ops_resource_audit') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_ops_resource_audit_actor_user_id ON atithi_product_v1.ops_resource_audit (tenant_id, actor_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.dispute_cases') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_dispute_cases_booking_id ON atithi_product_v1.dispute_cases (tenant_id, booking_id)';
  END IF;
  IF to_regclass('atithi_product_v1.dispute_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_dispute_events_actor_user_id ON atithi_product_v1.dispute_events (tenant_id, actor_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.worker_appeals') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_appeals_booking_id ON atithi_product_v1.worker_appeals (tenant_id, booking_id)';
  END IF;
  IF to_regclass('atithi_product_v1.overtime_adjustments') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_overtime_adjustments_requested_by_user_id ON atithi_product_v1.overtime_adjustments (tenant_id, requested_by_user_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_overtime_adjustments_approved_by_user_id ON atithi_product_v1.overtime_adjustments (tenant_id, approved_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.booking_corrections') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_booking_corrections_requested_by_user_id ON atithi_product_v1.booking_corrections (tenant_id, requested_by_user_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_booking_corrections_decided_by_user_id ON atithi_product_v1.booking_corrections (tenant_id, decided_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.shift_swaps') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_shift_swaps_released_assignment_id ON atithi_product_v1.shift_swaps (tenant_id, released_assignment_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_shift_swaps_replacement_assignment_id ON atithi_product_v1.shift_swaps (tenant_id, replacement_assignment_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_shift_swaps_initiated_by_user_id ON atithi_product_v1.shift_swaps (tenant_id, initiated_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.client_error_reports') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_client_error_reports_actor_user_id ON atithi_product_v1.client_error_reports (tenant_id, actor_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.roster_blasts') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_roster_blasts_created_by ON atithi_product_v1.roster_blasts (tenant_id, created_by)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_roster_blasts_shift_request_id ON atithi_product_v1.roster_blasts (tenant_id, shift_request_id)';
  END IF;
  IF to_regclass('atithi_product_v1.roster_blast_recipients') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_roster_blast_recipients_worker_id ON atithi_product_v1.roster_blast_recipients (tenant_id, worker_id)';
  END IF;
  IF to_regclass('atithi_product_v1.tenant_lifecycle_records') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_tenant_lifecycle_records_created_by ON atithi_product_v1.tenant_lifecycle_records (tenant_id, created_by)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_tenant_lifecycle_records_updated_by ON atithi_product_v1.tenant_lifecycle_records (tenant_id, updated_by)';
  END IF;
  IF to_regclass('atithi_product_v1.tenant_feature_flags') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_tenant_feature_flags_requested_by ON atithi_product_v1.tenant_feature_flags (tenant_id, requested_by)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_tenant_feature_flags_approved_by ON atithi_product_v1.tenant_feature_flags (tenant_id, approved_by)';
  END IF;
  IF to_regclass('atithi_product_v1.admin_control_audit_log') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_admin_control_audit_log_actor_user_id ON atithi_product_v1.admin_control_audit_log (tenant_id, actor_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.booking_team_leads') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_booking_team_leads_worker_id ON atithi_product_v1.booking_team_leads (tenant_id, worker_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_booking_team_leads_assigned_by_user_id ON atithi_product_v1.booking_team_leads (tenant_id, assigned_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.team_lead_attestations') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_team_lead_attestations_booking_id ON atithi_product_v1.team_lead_attestations (tenant_id, booking_id)';
  END IF;
  IF to_regclass('atithi_product_v1.cookie_sessions') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_cookie_sessions_user_id ON atithi_product_v1.cookie_sessions (tenant_id, user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.admin_step_up_grants') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_admin_step_up_grants_user_id ON atithi_product_v1.admin_step_up_grants (tenant_id, user_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_admin_step_up_grants_session_digest ON atithi_product_v1.admin_step_up_grants (tenant_id, session_digest)';
  END IF;
  IF to_regclass('atithi_product_v1.agency_compliance_doc_reviews') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_agency_compliance_doc_reviews_reviewer_user_id ON atithi_product_v1.agency_compliance_doc_reviews (tenant_id, reviewer_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.agency_compliance_docs') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_agency_compliance_docs_submitted_by_user_id ON atithi_product_v1.agency_compliance_docs (tenant_id, submitted_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.worker_swap_requests') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_swap_requests_original_assignment_id ON atithi_product_v1.worker_swap_requests (tenant_id, original_assignment_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_swap_requests_booking_id_original_assignment_id ON atithi_product_v1.worker_swap_requests (tenant_id, booking_id, original_assignment_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_swap_requests_standby_claim_id ON atithi_product_v1.worker_swap_requests (tenant_id, standby_claim_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_swap_requests_replacement_assignment_id ON atithi_product_v1.worker_swap_requests (tenant_id, replacement_assignment_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_wrk_swap_req_booking_id_repl_asg ON atithi_product_v1.worker_swap_requests (tenant_id, booking_id, replacement_assignment_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_swap_requests_requested_by_user_id ON atithi_product_v1.worker_swap_requests (tenant_id, requested_by_user_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_worker_swap_requests_decided_by_user_id ON atithi_product_v1.worker_swap_requests (tenant_id, decided_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.agency_standby_pool') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_agency_standby_pool_worker_id ON atithi_product_v1.agency_standby_pool (tenant_id, worker_id)';
  END IF;
  IF to_regclass('atithi_product_v1.unified_approval_decisions') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_unified_approval_decisions_maker_user_id ON atithi_product_v1.unified_approval_decisions (tenant_id, maker_user_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_unified_approval_decisions_checker_user_id ON atithi_product_v1.unified_approval_decisions (tenant_id, checker_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.safety_case_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_safety_case_events_incident_id ON atithi_product_v1.safety_case_events (tenant_id, incident_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_safety_case_events_sos_id ON atithi_product_v1.safety_case_events (tenant_id, sos_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_safety_case_events_appeal_id ON atithi_product_v1.safety_case_events (tenant_id, appeal_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_safety_case_events_proposal_event_id ON atithi_product_v1.safety_case_events (tenant_id, proposal_event_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_safety_case_events_actor_user_id ON atithi_product_v1.safety_case_events (tenant_id, actor_user_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_safety_case_events_proposer_user_id ON atithi_product_v1.safety_case_events (tenant_id, proposer_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.standby_callout_batches') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_callout_batches_original_assignment_id ON atithi_product_v1.standby_callout_batches (tenant_id, original_assignment_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_callout_batches_initiated_by_user_id ON atithi_product_v1.standby_callout_batches (tenant_id, initiated_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.standby_callout_offers') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_callout_offers_booking_id ON atithi_product_v1.standby_callout_offers (tenant_id, booking_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_callout_offers_standby_pool_id ON atithi_product_v1.standby_callout_offers (tenant_id, standby_pool_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_callout_offers_worker_id ON atithi_product_v1.standby_callout_offers (tenant_id, worker_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_callout_offers_standby_claim_id ON atithi_product_v1.standby_callout_offers (tenant_id, standby_claim_id)';
  END IF;
  IF to_regclass('atithi_product_v1.standby_callout_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_callout_events_offer_id ON atithi_product_v1.standby_callout_events (tenant_id, offer_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_standby_callout_events_actor_user_id ON atithi_product_v1.standby_callout_events (tenant_id, actor_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.reliability_signal_events') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_reliability_signal_events_booking_id ON atithi_product_v1.reliability_signal_events (tenant_id, booking_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_reliability_signal_events_assignment_id ON atithi_product_v1.reliability_signal_events (tenant_id, assignment_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_reliability_signal_events_callout_batch_id ON atithi_product_v1.reliability_signal_events (tenant_id, callout_batch_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_reliability_signal_events_callout_offer_id ON atithi_product_v1.reliability_signal_events (tenant_id, callout_offer_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_reliability_signal_events_actor_user_id ON atithi_product_v1.reliability_signal_events (tenant_id, actor_user_id)';
  END IF;

  -- 034_-038_ guarded child-side FK indexes (created only when downstream tables exist)
  IF to_regclass('atithi_product_v1.finance_control_proposals') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_finance_control_proposals_maker_user_id ON atithi_product_v1.finance_control_proposals (tenant_id, maker_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.finance_tds_entries') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_finance_tds_entries_proposal_id ON atithi_product_v1.finance_tds_entries (tenant_id, proposal_id)';
  END IF;
  IF to_regclass('atithi_product_v1.report_export_jobs') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_report_export_jobs_requested_by_user_id ON atithi_product_v1.report_export_jobs (tenant_id, requested_by_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.ext038_governance_proposals') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_ext038_governance_proposals_maker_user_id ON atithi_product_v1.ext038_governance_proposals (tenant_id, maker_user_id)';
  END IF;
  IF to_regclass('atithi_product_v1.ext038_governance_decisions') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_fk_ext038_governance_decisions_proposal_id ON atithi_product_v1.ext038_governance_decisions (tenant_id, proposal_id)';
  END IF;
  -- 033w creates wave_c_canonical_effects AFTER this file in the single-pass chain, so this guard is
  -- false on the first pass. Its FK (tenant_id, audit_seq) is covered when 033e is re-applied after 033w
  -- (ci.yml post-role and rollback re-apply steps). 033w itself is not edited.
  IF to_regclass('atithi_product_v1.wave_c_canonical_effects') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_wave_c_canonical_effects_tenant_audit_seq ON atithi_product_v1.wave_c_canonical_effects (tenant_id, audit_seq)';
  END IF;
END
$$;

COMMIT;
