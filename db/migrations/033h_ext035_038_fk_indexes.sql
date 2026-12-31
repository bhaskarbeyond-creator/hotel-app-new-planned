-- AtithiOps V4 PACK-W136 — 033h: covering indexes for unindexed foreign-key columns
-- Scope: FK-holder tables created by migrations 023..033 in schema `atithi_product_v1`, plus
-- FK constraints those migrations add to older tables. Every column list below was verified
-- against a full replay of migrations 001..033 on PostgreSQL 16 (pg_constraint vs pg_index).
--
-- Requirement note: migrations 035..038 are NOT present in this repository (only 001..033 exist),
-- so no index here references those files or their tables.
--
-- Guarantees:
--   * Only CREATE INDEX IF NOT EXISTS statements; no table, column, constraint, role, or data changes.
--   * Single transaction: all-or-nothing. Re-running is a no-op.
--   * Plain (non-CONCURRENTLY) builds take a SHARE lock per table for the build duration; run in a
--     maintenance window on populated databases.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_admin_step_up_grants_cookie_session
  ON atithi_product_v1.admin_step_up_grants (tenant_id, session_digest);
CREATE INDEX IF NOT EXISTS idx_admin_step_up_grants_user
  ON atithi_product_v1.admin_step_up_grants (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_agency_compliance_doc_reviews_reviewer
  ON atithi_product_v1.agency_compliance_doc_reviews (tenant_id, reviewer_user_id);
CREATE INDEX IF NOT EXISTS idx_agency_compliance_docs_submitter
  ON atithi_product_v1.agency_compliance_docs (tenant_id, submitted_by_user_id);
CREATE INDEX IF NOT EXISTS idx_agency_standby_pool_worker
  ON atithi_product_v1.agency_standby_pool (tenant_id, worker_id);
CREATE INDEX IF NOT EXISTS idx_attendance_assignment_booking
  ON atithi_product_v1.attendance_events (tenant_id, booking_id, assignment_id);
CREATE INDEX IF NOT EXISTS idx_booking_venue_config
  ON atithi_product_v1.bookings (tenant_id, venue_config_id);
CREATE INDEX IF NOT EXISTS idx_cookie_sessions_user
  ON atithi_product_v1.cookie_sessions (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_reliability_signal_events_actor
  ON atithi_product_v1.reliability_signal_events (tenant_id, actor_user_id);
CREATE INDEX IF NOT EXISTS idx_reliability_signal_events_assignment
  ON atithi_product_v1.reliability_signal_events (tenant_id, assignment_id);
CREATE INDEX IF NOT EXISTS idx_reliability_signal_events_booking
  ON atithi_product_v1.reliability_signal_events (tenant_id, booking_id);
CREATE INDEX IF NOT EXISTS idx_reliability_signal_events_batch
  ON atithi_product_v1.reliability_signal_events (tenant_id, callout_batch_id);
CREATE INDEX IF NOT EXISTS idx_reliability_signal_events_offer
  ON atithi_product_v1.reliability_signal_events (tenant_id, callout_offer_id);
CREATE INDEX IF NOT EXISTS idx_safety_case_events_actor
  ON atithi_product_v1.safety_case_events (tenant_id, actor_user_id);
CREATE INDEX IF NOT EXISTS idx_safety_case_events_appeal
  ON atithi_product_v1.safety_case_events (tenant_id, appeal_id);
CREATE INDEX IF NOT EXISTS idx_safety_case_events_incident
  ON atithi_product_v1.safety_case_events (tenant_id, incident_id);
CREATE INDEX IF NOT EXISTS idx_safety_case_events_proposal
  ON atithi_product_v1.safety_case_events (tenant_id, proposal_event_id);
CREATE INDEX IF NOT EXISTS idx_safety_case_events_proposer
  ON atithi_product_v1.safety_case_events (tenant_id, proposer_user_id);
CREATE INDEX IF NOT EXISTS idx_safety_case_events_sos
  ON atithi_product_v1.safety_case_events (tenant_id, sos_id);
CREATE INDEX IF NOT EXISTS idx_standby_callout_batches_initiator
  ON atithi_product_v1.standby_callout_batches (tenant_id, initiated_by_user_id);
CREATE INDEX IF NOT EXISTS idx_standby_callout_batches_original_assignment
  ON atithi_product_v1.standby_callout_batches (tenant_id, original_assignment_id);
CREATE INDEX IF NOT EXISTS idx_standby_callout_events_actor
  ON atithi_product_v1.standby_callout_events (tenant_id, actor_user_id);
CREATE INDEX IF NOT EXISTS idx_standby_callout_events_offer
  ON atithi_product_v1.standby_callout_events (tenant_id, offer_id);
CREATE INDEX IF NOT EXISTS idx_standby_callout_offers_booking
  ON atithi_product_v1.standby_callout_offers (tenant_id, booking_id);
CREATE INDEX IF NOT EXISTS idx_standby_callout_offers_claim
  ON atithi_product_v1.standby_callout_offers (tenant_id, standby_claim_id);
CREATE INDEX IF NOT EXISTS idx_standby_callout_offers_pool
  ON atithi_product_v1.standby_callout_offers (tenant_id, standby_pool_id);
CREATE INDEX IF NOT EXISTS idx_standby_callout_offers_worker
  ON atithi_product_v1.standby_callout_offers (tenant_id, worker_id);
CREATE INDEX IF NOT EXISTS idx_unified_approval_decisions_checker
  ON atithi_product_v1.unified_approval_decisions (tenant_id, checker_user_id);
CREATE INDEX IF NOT EXISTS idx_unified_approval_decisions_maker
  ON atithi_product_v1.unified_approval_decisions (tenant_id, maker_user_id);
CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_original_assignment_booking
  ON atithi_product_v1.worker_swap_requests (tenant_id, booking_id, original_assignment_id);
CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_replacement_assignment_booking
  ON atithi_product_v1.worker_swap_requests (tenant_id, booking_id, replacement_assignment_id);
CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_decided_by
  ON atithi_product_v1.worker_swap_requests (tenant_id, decided_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_original_assignment
  ON atithi_product_v1.worker_swap_requests (tenant_id, original_assignment_id);
CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_replacement_assignment
  ON atithi_product_v1.worker_swap_requests (tenant_id, replacement_assignment_id);
CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_requested_by
  ON atithi_product_v1.worker_swap_requests (tenant_id, requested_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_standby_claim
  ON atithi_product_v1.worker_swap_requests (tenant_id, standby_claim_id);

COMMIT;
