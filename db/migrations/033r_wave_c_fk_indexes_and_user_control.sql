-- Close all 46 baseline Wave C child-side FK index gaps and the new pair FK.
-- Ordered after 033m..033q; full leading-column indexes, additive and double-apply safe.
BEGIN;
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_handover_notes_71eee44fd4 ON atithi_product_v1.wave_c_handover_notes (tenant_id, author_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_prevention_plans_159a5c3ac1 ON atithi_product_v1.wave_c_prevention_plans (tenant_id, dispute_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_prevention_plans_d7afa505db ON atithi_product_v1.wave_c_prevention_plans (tenant_id, maker_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_prevention_decisions_cf49a3ed00 ON atithi_product_v1.wave_c_prevention_decisions (tenant_id, plan_id, maker_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_prevention_decisions_314b9fecfe ON atithi_product_v1.wave_c_prevention_decisions (tenant_id, checker_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_kyb_requests_3784e36739 ON atithi_product_v1.wave_c_kyb_requests (tenant_id, agency_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_kyb_requests_ad86204276 ON atithi_product_v1.wave_c_kyb_requests (tenant_id, document_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_audit_log_f59e24d29e ON atithi_product_v1.wave_c_audit_log (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_review_proposals_33b04c414c ON atithi_product_v1.wave_c_review_proposals (tenant_id, maker_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_review_decisions_ea2401cf5b ON atithi_product_v1.wave_c_review_decisions (tenant_id, proposal_id, maker_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_review_decisions_5f101ae625 ON atithi_product_v1.wave_c_review_decisions (tenant_id, checker_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_booking_checks_11e2cfdce5 ON atithi_product_v1.wave_c_booking_checks (tenant_id, booking_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_booking_checks_7298aa382b ON atithi_product_v1.wave_c_booking_checks (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_dispute_evidence_b1e410adec ON atithi_product_v1.wave_c_dispute_evidence (tenant_id, dispute_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_dispute_evidence_d98aa22431 ON atithi_product_v1.wave_c_dispute_evidence (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_bank_change_requests_00b99c281a ON atithi_product_v1.wave_c_bank_change_requests (tenant_id, agency_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_bank_change_requests_5a451cab37 ON atithi_product_v1.wave_c_bank_change_requests (tenant_id, profile_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_venue_protocol_versions_eb703aeb69 ON atithi_product_v1.wave_c_venue_protocol_versions (tenant_id, buyer_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_broadcasts_94e1f6caf1 ON atithi_product_v1.wave_c_broadcasts (tenant_id, author_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_settlement_exports_ca035b6bde ON atithi_product_v1.wave_c_settlement_exports (tenant_id, agency_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_booking_templates_0393e2fe66 ON atithi_product_v1.wave_c_booking_templates (tenant_id, buyer_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_booking_draft_versions_fb2b373cac ON atithi_product_v1.wave_c_booking_draft_versions (tenant_id, buyer_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_booking_draft_versions_43db35e13c ON atithi_product_v1.wave_c_booking_draft_versions (tenant_id, template_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_booking_draft_submissions_6fcbbc49c6 ON atithi_product_v1.wave_c_booking_draft_submissions (tenant_id, draft_id, version);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_booking_draft_submissions_0ee4fa7dc3 ON atithi_product_v1.wave_c_booking_draft_submissions (tenant_id, buyer_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_purchase_orders_07fb3029fc ON atithi_product_v1.wave_c_purchase_orders (tenant_id, booking_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_partner_rank_versions_d96390812e ON atithi_product_v1.wave_c_partner_rank_versions (tenant_id, agency_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_booking_link_versions_dd8a5d7fc2 ON atithi_product_v1.wave_c_booking_link_versions (tenant_id, booking_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_dispute_evidence_6b912df91f ON atithi_product_v1.wave_c_dispute_evidence (tenant_id, appeal_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_payout_batches_b0d3f7bef7 ON atithi_product_v1.wave_c_payout_batches (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_message_templates_3dadeab7e2 ON atithi_product_v1.wave_c_message_templates (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_api_clients_33a10a6a0f ON atithi_product_v1.wave_c_api_clients (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_quota_versions_b615cab981 ON atithi_product_v1.wave_c_quota_versions (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_maintenance_versions_7c5bc15383 ON atithi_product_v1.wave_c_maintenance_versions (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_ip_versions_a607cfa9fc ON atithi_product_v1.wave_c_ip_versions (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_invitation_versions_d908a414e8 ON atithi_product_v1.wave_c_invitation_versions (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_invitation_versions_84f10ed8fa ON atithi_product_v1.wave_c_invitation_versions (tenant_id, target_user_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_buyer_team_versions_23bacea48a ON atithi_product_v1.wave_c_buyer_team_versions (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_buyer_team_versions_c4f35671a5 ON atithi_product_v1.wave_c_buyer_team_versions (tenant_id, member_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_buyer_approval_versions_ffa0552c18 ON atithi_product_v1.wave_c_buyer_approval_versions (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_agency_team_versions_a34411b548 ON atithi_product_v1.wave_c_agency_team_versions (tenant_id, member_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_agency_reviews_1419b33a3b ON atithi_product_v1.wave_c_agency_reviews (tenant_id, agency_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_agency_reviews_dff4acc941 ON atithi_product_v1.wave_c_agency_reviews (tenant_id, maker_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_agency_review_decisions_26d0d49364 ON atithi_product_v1.wave_c_agency_review_decisions (tenant_id, proposal_id, maker_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_agency_review_decisions_aac34cfe22 ON atithi_product_v1.wave_c_agency_review_decisions (tenant_id, checker_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_wc_agency_hold_versions_d336ca14ca ON atithi_product_v1.wave_c_agency_hold_versions (tenant_id, agency_id);
CREATE INDEX IF NOT EXISTS idx_r1_fk_cookie_sessions_02ad8f9d00 ON atithi_product_v1.cookie_sessions (tenant_id, user_id, bearer_jti);
-- Grant only the two columns the canonical admin user-control repository updates.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='app_runtime') THEN
    GRANT UPDATE(active, role) ON atithi_product_v1.users TO app_runtime;
  END IF;
END $$;
COMMIT;
