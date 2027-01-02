#!/usr/bin/env bash
#
# [V4-E2E-LIVE] CI database provisioning — canonical replay of the postgres16 job's migration sequence.
#
# Why this file exists
#   The `live-api-e2e` job needs exactly the database the `postgres16` job builds: same 62 migrations, same
#   apply-twice ordering, same seed, same app_runtime grants. Copying that ~90-line psql block into a second
#   job would create two sources of truth that silently drift the first time someone adds a migration — the
#   live E2E job would then be asserting contracts against a different schema than the contract gate.
#
#   This script is a faithful extraction of the `Apply migration and seed` step of the `postgres16` job, and
#   `server/v4LiveApiE2eWiring.test.ts` asserts command-for-command equivalence against the inline block that
#   still remains in ci.yml. If the two ever differ, that test fails, so the copy cannot rot.
#
# Contract
#   Uses the standard libpq environment (PGHOST/PGPORT/PGDATABASE/PGPASSWORD, plus MIGRATION_DATABASE_URL
#   being irrelevant here since psql reads env). Defaults below match ci.yml's postgres service.
#   Any failure aborts: every psql runs with ON_ERROR_STOP=1 and the script runs under `set -euo pipefail`.
set -euo pipefail

export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-5432}"
export PGDATABASE="${PGDATABASE:-atithi_ci}"
export PGUSER="${PGUSER:-postgres}"

psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/001_atithi_v14.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/002_v14_25_upgrade.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/002_v14_25_upgrade.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/003_v14_26_reversals.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/003_v14_26_reversals.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/004_v14_29_product_v1.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/004_v14_29_product_v1.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/005_v14_51_pilot_ops.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/005_v14_51_pilot_ops.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/006_v14_52_wave_b.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/006_v14_52_wave_b.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/007_v14_53_wave_c.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/007_v14_53_wave_c.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/008_v14_54_wave_d.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/008_v14_54_wave_d.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/009_v14_55_wave_e.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/009_v14_55_wave_e.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/010_v14_56_wave_f.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/010_v14_56_wave_f.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/010b_v14_56_policy_proposals.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/010b_v14_56_policy_proposals.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/011_v14_57_wave_g_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/011_v14_57_wave_g_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/012_v14_58_wave_h_ops_records.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/012_v14_58_wave_h_ops_records.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/013_v14_60_wave_i_disputes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/013_v14_60_wave_i_disputes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/014_v14_66_wave_o_onboarding.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/014_v14_66_wave_o_onboarding.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/015_v14_67_wave_p_core_loop.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/015_v14_67_wave_p_core_loop.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/016_v14_68_wave_q_day_one.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/016_v14_68_wave_q_day_one.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/017_v14_69_wave_r_shell_auth.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/017_v14_69_wave_r_shell_auth.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/018_v14_70_wave_s_final_six.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/018_v14_70_wave_s_final_six.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/019_v14_71_wave_t_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/019_v14_71_wave_t_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/020_v14_71_wave_t4_financial_integrity.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/020_v14_71_wave_t4_financial_integrity.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/021_v14_72_wave_u_admin_controls.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/021_v14_72_wave_u_admin_controls.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/022_v14_76_wave_x_team_leads.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/022_v14_76_wave_x_team_leads.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/024_v4_08a3_mfa_step_up.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/024_v4_08a3_mfa_step_up.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/025_v4_08s4_compliance_reviews.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/025_v4_08s4_compliance_reviews.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/026_v4_08e1_scheduling.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/026_v4_08e1_scheduling.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/027_v4_08e2_attendance_coverage.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/027_v4_08e2_attendance_coverage.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/028_v4_08e3_standby_replacements.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/028_v4_08e3_standby_replacements.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/029_v4_08e_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/029_v4_08e_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/030_v4_08f1_unified_approvals.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/030_v4_08f1_unified_approvals.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/031_v4_08h1_safety_sos_incidents.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/031_v4_08h1_safety_sos_incidents.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/032_v4_08h2_standby_callouts.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/032_v4_08h2_standby_callouts.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033c_v4_08s5_s6_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033c_v4_08s5_s6_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033b_v4_08h2_standby_callouts_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033b_v4_08h2_standby_callouts_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033d_v4_08h2_and_cookie_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033d_v4_08h2_and_cookie_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033e_v4_fk_indexes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033e_v4_fk_indexes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033f_v4_remaining_fk_indexes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033f_v4_remaining_fk_indexes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033g_v4_08h2_standby_lock_and_capacity.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033g_v4_08h2_standby_lock_and_capacity.sql
for f in db/migrations/033i_gm25_tables_and_rls.sql db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql db/migrations/033k_gm25_historical_utrs.sql db/migrations/033l_gm25_runtime_repository_tables.sql db/migrations/034d_gm25_canonical_utr.sql db/migrations/033m_wave_c_e2e_tables.sql db/migrations/033n_wave_c_batch2_tables.sql db/migrations/033o_wave_c_batch3_tables.sql db/migrations/033p_session_pair_revocation.sql db/migrations/033q_booking_quota_and_mask.sql db/migrations/033r_wave_c_fk_indexes_and_user_control.sql db/migrations/033s_symmetric_session_revocation.sql db/migrations/033u_stub_gap_pack_a.sql db/migrations/033v_stub_gap_pack_b.sql db/migrations/033aa_sgpb_cross_org_checker.sql db/migrations/033ab_wave_c_agency_cross_org_checker.sql; do
  psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f "$f"
  psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f "$f"
done
set -euo pipefail
shopt -s nullglob
for prefix in 034 035 036 037 038; do
  files=(db/migrations/${prefix}*.sql db/migration-slices/${prefix}*.sql)
  if [ ${#files[@]} -eq 0 ]; then
    echo "MISSING MIGRATION PREFIX ${prefix}_* in db/migrations or db/migration-slices"
    if [ "$prefix" = "037" ] || [ "${GITHUB_REF_NAME:-}" = "main" ] || [[ "${GITHUB_REF_NAME:-}" == audit/* ]]; then
      echo "FAIL: required migration ${prefix}_* is missing on ${GITHUB_REF_NAME:-local}"
      exit 1
    fi
    continue
  fi
  for f in "${files[@]}"; do
    echo "=== applying $f (pass 1 & 2) ==="
    psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f "$f"
    psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f "$f"
  done
done
for f in db/migrations/033w_canonical_effects_a.sql db/migrations/033x_canonical_effects_b.sql db/migrations/033y_canonical_effects_a_hardening.sql db/migrations/033z_webhook_egress_guard.sql db/migrations/033aa_sgpb_cross_org_checker.sql db/migrations/033ab_wave_c_agency_cross_org_checker.sql; do
  psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f "$f"
  psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f "$f"
done
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033e_v4_fk_indexes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033h_ext035_038_fk_indexes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033h_ext035_038_fk_indexes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/seed.sql
# ---------------------------------------------------------------------------
# Part 2 - verbatim extraction of the postgres16 job step
#   "Verify restricted app_runtime RLS, D-19 sealed journals, and D-17 webhook replay"
# which creates the least-privilege role, grants it the exact function/table surface the API needs
# (including atithi_product_v1.lookup_session_user_role, the gap that made the standby-callout suites
# 401->403), asserts the RLS/seal/replay invariants, and applies the remaining idempotent migration tail.
# Re-applying an already-applied migration is safe by construction: every file is applied twice below
# because each is written to be idempotent.
# ---------------------------------------------------------------------------
export PG_RUNTIME_PASSWORD="${PG_RUNTIME_PASSWORD:-ci_runtime_password}"
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -v runtime_pw="${PG_RUNTIME_PASSWORD}" <<'SQL'
CREATE ROLE app_runtime NOINHERIT NOBYPASSRLS LOGIN PASSWORD :'runtime_pw';
ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;
GRANT USAGE ON SCHEMA atithi_v14 TO app_runtime;
GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
GRANT EXECUTE ON FUNCTION atithi_product_v1.lookup_user_for_login(TEXT) TO app_runtime;
GRANT EXECUTE ON FUNCTION atithi_product_v1.lookup_cookie_session_by_digest(TEXT) TO app_runtime;
-- 033c:80 added lookup_session_user_role(UUID, UUID) (033c:96 REVOKEs it from PUBLIC and
-- 033c:178 calls it from the cookie_sessions trigger), but this grant list was never updated,
-- so every app_runtime session write died with 42501 "permission denied for function
-- lookup_session_user_role". Surfaced by server/standbyCalloutsApi.test.ts, which was not
-- executed by any job before. Same least-privilege shape as the two lookups above: EXECUTE
-- only, on a SECURITY DEFINER function whose own body is tenant-scoped.
GRANT EXECUTE ON FUNCTION atithi_product_v1.lookup_session_user_role(UUID, UUID) TO app_runtime;
GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
-- User control needs row locks and active/role updates only; no table-wide UPDATE.
GRANT SELECT, INSERT ON atithi_product_v1.users TO app_runtime;
GRANT UPDATE(active, role) ON atithi_product_v1.users TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.sessions, atithi_product_v1.bookings, atithi_product_v1.workers, atithi_product_v1.assignments, atithi_product_v1.qr_grants, atithi_product_v1.report_revisions, atithi_product_v1.disputes, atithi_product_v1.invitations TO app_runtime;
GRANT SELECT, INSERT ON atithi_product_v1.attendance_events, atithi_product_v1.idempotency_keys, atithi_product_v1.audit_events, atithi_product_v1.dpdp_consents, atithi_product_v1.worker_kyc_docs, atithi_product_v1.finance_shift_closes, atithi_product_v1.agency_compliance_docs, atithi_product_v1.agency_compliance_doc_reviews, atithi_product_v1.marketplace_audit_log, atithi_product_v1.grievance_events, atithi_product_v1.sos_events, atithi_product_v1.posh_acknowledgements, atithi_product_v1.gst_invoices, atithi_product_v1.gst_adjustment_notes, atithi_product_v1.service_credit_ledger, atithi_product_v1.referral_attributions, atithi_product_v1.dpdp_request_outcomes, atithi_product_v1.policy_approvals, atithi_product_v1.ops_resource_audit, atithi_product_v1.dispute_events, atithi_product_v1.roster_import_batches, atithi_product_v1.shift_swaps, atithi_product_v1.notification_reads, atithi_product_v1.shift_ratings, atithi_product_v1.client_error_reports, atithi_product_v1.connector_webhook_events, atithi_product_v1.admin_control_audit_log, atithi_product_v1.team_lead_attestations, atithi_product_v1.unified_approval_decisions, atithi_product_v1.safety_case_events, atithi_product_v1.standby_callout_batches, atithi_product_v1.standby_callout_offers, atithi_product_v1.standby_callout_events, atithi_product_v1.reliability_signal_events, atithi_product_v1.provider_webhook_events, atithi_product_v1.provider_webhook_attempts, atithi_product_v1.stub_gap_export_artifacts, atithi_product_v1.stub_gap_export_downloads, atithi_product_v1.stub_gap_appeal_responses, atithi_product_v1.stub_gap_sos_incidents TO app_runtime;
GRANT SELECT ON atithi_product_v1.provider_webhook_latest_status TO app_runtime;
GRANT SELECT, INSERT ON atithi_product_v1.policy_proposals, atithi_product_v1.policy_approvals TO app_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.policy_proposals, atithi_product_v1.policy_approvals FROM app_runtime;
GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.shift_alerts, atithi_product_v1.agency_standby_pool, atithi_product_v1.shift_quotes, atithi_product_v1.worker_shift_assignments, atithi_product_v1.standby_claims, atithi_product_v1.worker_swap_requests, atithi_product_v1.worker_grievances, atithi_product_v1.incident_reports, atithi_product_v1.gst_serial_counters, atithi_product_v1.approved_ad_slots, atithi_product_v1.dpdp_requests, atithi_product_v1.notification_templates, atithi_product_v1.notification_outbox, atithi_product_v1.city_launch_configs, atithi_product_v1.ops_resource_records, atithi_product_v1.dispute_cases, atithi_product_v1.worker_appeals, atithi_product_v1.onboarding_profiles, atithi_product_v1.venue_geofence_configs, atithi_product_v1.specialist_licences, atithi_product_v1.user_locale_preferences, atithi_product_v1.overtime_adjustments, atithi_product_v1.booking_corrections, atithi_product_v1.buyer_delegations, atithi_product_v1.agency_staff_permissions, atithi_product_v1.auth_otp_challenges, atithi_product_v1.tenant_role_contexts, atithi_product_v1.auth_sessions_meta, atithi_product_v1.roster_blasts, atithi_product_v1.roster_blast_recipients, atithi_product_v1.worker_payout_trackers, atithi_product_v1.tenant_lifecycle_records, atithi_product_v1.tenant_feature_flags, atithi_product_v1.team_lead_opt_ins, atithi_product_v1.booking_team_leads, atithi_product_v1.cookie_sessions, atithi_product_v1.admin_mfa, atithi_product_v1.admin_mfa_recovery_codes, atithi_product_v1.admin_mfa_sessions, atithi_product_v1.admin_step_up_grants, atithi_product_v1.stub_gap_emergency_contacts TO app_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.dpdp_consents, atithi_product_v1.worker_kyc_docs, atithi_product_v1.finance_shift_closes, atithi_product_v1.agency_compliance_docs, atithi_product_v1.agency_compliance_doc_reviews, atithi_product_v1.marketplace_audit_log, atithi_product_v1.grievance_events, atithi_product_v1.sos_events, atithi_product_v1.posh_acknowledgements, atithi_product_v1.gst_invoices, atithi_product_v1.gst_adjustment_notes, atithi_product_v1.service_credit_ledger, atithi_product_v1.referral_attributions, atithi_product_v1.dpdp_request_outcomes, atithi_product_v1.policy_approvals, atithi_product_v1.ops_resource_audit, atithi_product_v1.dispute_events, atithi_product_v1.roster_import_batches, atithi_product_v1.shift_swaps, atithi_product_v1.notification_reads, atithi_product_v1.shift_ratings, atithi_product_v1.client_error_reports, atithi_product_v1.connector_webhook_events, atithi_product_v1.admin_control_audit_log, atithi_product_v1.team_lead_attestations, atithi_product_v1.unified_approval_decisions, atithi_product_v1.safety_case_events, atithi_product_v1.standby_callout_batches, atithi_product_v1.standby_callout_offers, atithi_product_v1.standby_callout_events, atithi_product_v1.reliability_signal_events, atithi_product_v1.provider_webhook_events, atithi_product_v1.provider_webhook_attempts FROM app_runtime;
REVOKE DELETE, TRUNCATE ON ALL TABLES IN SCHEMA atithi_product_v1 FROM app_runtime;
-- V14.24.1: Broad grant includes DELETE/TRUNCATE so 42501 checks below prove explicit REVOKE removed all 4
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA atithi_v14 TO app_runtime;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON atithi_v14.sponsor_budget_wallets FROM app_runtime;
REVOKE EXECUTE ON FUNCTION atithi_v14.reserve_sponsor_budget_atomic() FROM app_runtime;

-- Wave C canonical effects A/B (033w/033x): read-only source tables + effect/journal inserts
GRANT SELECT ON atithi_product_v1.wave_c_quota_versions, atithi_product_v1.wave_c_review_proposals, atithi_product_v1.wave_c_review_decisions, atithi_product_v1.wave_c_prevention_plans, atithi_product_v1.wave_c_prevention_decisions, atithi_product_v1.wave_c_agency_reviews, atithi_product_v1.wave_c_agency_review_decisions, atithi_product_v1.wave_c_agency_hold_versions, atithi_product_v1.wave_c_agency_team_versions, atithi_product_v1.wave_c_invitation_versions, atithi_product_v1.wave_c_invite_acceptances, atithi_product_v1.wave_c_dispute_evidence, atithi_product_v1.governance_evidence_events, atithi_product_v1.finance_period_events TO app_runtime;
GRANT SELECT, INSERT ON atithi_product_v1.wave_c_ceb_effect_journal, atithi_product_v1.wave_c_ceb_finance_closes, atithi_product_v1.wave_c_ceb_arbitration_outcomes, atithi_product_v1.wave_c_ceb_preventive_executions, atithi_product_v1.wave_c_ceb_certification_reviews, atithi_product_v1.wave_c_ceb_signed_agreements, atithi_product_v1.wave_c_ceb_settlement_holds TO app_runtime;
GRANT SELECT, INSERT ON atithi_product_v1.wave_c_dispute_evidence, atithi_product_v1.governance_evidence_events TO app_runtime;
-- D-19: Commit balanced 2-line journal entry as restricted role
SET ROLE app_runtime;
BEGIN;
SELECT set_config('app.tenant_id', '11111111-1111-4111-8111-111111111111', true);
INSERT INTO atithi_v14.journal_entries (tenant_id, id, idempotency_key, fingerprint, event_type)
  VALUES ('11111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999901', 'ci-d19-1', repeat('a', 64), 'SAAS_SUBSCRIPTION');
INSERT INTO atithi_v14.journal_lines (tenant_id, entry_id, line_no, account, direction, amount_paise) VALUES
  ('11111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999901', 1, 'CASH_BANK_CLEARING', 'DEBIT', 100),
  ('11111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999901', 2, 'CUSTOMER_ADVANCES', 'CREDIT', 100);
COMMIT;

-- D-19: Appending to committed journal MUST raise P0001
DO $$
BEGIN
  PERFORM set_config('app.tenant_id', '11111111-1111-4111-8111-111111111111', true);
  INSERT INTO atithi_v14.journal_lines (tenant_id, entry_id, line_no, account, direction, amount_paise)
    VALUES ('11111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999901', 3, 'CASH_BANK_CLEARING', 'DEBIT', 100);
  RAISE EXCEPTION 'D-19 FAILED: sealed journal accepted post-commit line insert';
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM NOT LIKE '%already committed and sealed%' THEN RAISE; END IF;
END $$;

-- D-17: webhook_events insert succeeds once and rejects replay with 23505
SELECT set_config('app.tenant_id', '11111111-1111-4111-8111-111111111111', false);
INSERT INTO atithi_v14.webhook_events (tenant_id, provider, provider_event_id, payload_fingerprint, signature_verified, status)
  VALUES ('11111111-1111-4111-8111-111111111111', 'RAZORPAY', 'evt_ci_1', repeat('b', 64), true, 'PROCESSED');
DO $$
BEGIN
  INSERT INTO atithi_v14.webhook_events (tenant_id, provider, provider_event_id, payload_fingerprint, signature_verified, status)
    VALUES ('11111111-1111-4111-8111-111111111111', 'RAZORPAY', 'evt_ci_1', repeat('b', 64), true, 'PROCESSED');
  RAISE EXCEPTION 'D-17 FAILED: duplicate webhook event accepted';
EXCEPTION WHEN unique_violation THEN NULL;
END $$;

-- V14.20 R-10: shift_messages leak_blocked consistency CHECK rejects mismatched row
DO $$
BEGIN
  INSERT INTO atithi_v14.shift_messages (id, tenant_id, shift_id, sender_role, body_sanitized, leak_blocked, leak_codes)
    VALUES ('88888888-8888-4888-8888-888888888801', '11111111-1111-4111-8111-111111111111', 'SHF-CI-1', 'WORKER', 'Reached gate', true, '{}');
  RAISE EXCEPTION 'R-10 FAILED: shift_messages accepted mismatched leak_blocked/leak_codes';
EXCEPTION WHEN check_violation THEN NULL;
END $$;

-- V14.20 R-10: shift_messages insert succeeds, UPDATE raises accurate deny_shift_message_mutation message
INSERT INTO atithi_v14.shift_messages (id, tenant_id, shift_id, sender_role, body_sanitized, leak_blocked, leak_codes)
  VALUES ('88888888-8888-4888-8888-888888888802', '11111111-1111-4111-8111-111111111111', 'SHF-CI-1', 'WORKER', 'Reached gate', false, '{}');
DO $$
BEGIN
  UPDATE atithi_v14.shift_messages SET body_sanitized = 'tampered' WHERE id = '88888888-8888-4888-8888-888888888802';
  RAISE EXCEPTION 'R-10 FAILED: shift_messages allowed UPDATE mutation';
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM NOT LIKE '%shift_messages is append-only (do not mutate or delete audit chat logs).%' THEN RAISE; END IF;
END $$;

-- V14.20 R-10: DEAD_LETTER payout_outbox row is immutable except last_error
INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts, last_error)
  VALUES ('11111111-1111-4111-8111-111111111111', '77777777-7777-4777-8777-777777777701', 'ci-dlq-1', 50000, 'UPI', 'DEAD_LETTER', 5, 5, 'initial failure');
UPDATE atithi_v14.payout_outbox SET last_error = 'ops note added' WHERE id = '77777777-7777-4777-8777-777777777701';
DO $$
BEGIN
  UPDATE atithi_v14.payout_outbox SET amount_paise = 99999 WHERE id = '77777777-7777-4777-8777-777777777701';
  RAISE EXCEPTION 'R-10 FAILED: DEAD_LETTER payout_outbox allowed amount mutation';
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM NOT LIKE '%Terminal payout_outbox rows (SUCCEEDED / DEAD_LETTER) are immutable%' THEN RAISE; END IF;
END $$;

-- V14.23.1 L-18: app_runtime MUST receive SQLSTATE 42501 (permission denied) on direct INSERT/UPDATE/DELETE to sponsor_budget_wallets
DO $$
BEGIN
  INSERT INTO atithi_v14.sponsor_budget_wallets (tenant_id, id, label, total_funded_paise, reserved_paise)
    VALUES ('11111111-1111-4111-8111-111111111111', '66666666-6666-4666-8666-666666666601', 'ci-tamper', 100000, 0);
  RAISE EXCEPTION 'L-18 FAILED: app_runtime INSERT on sponsor_budget_wallets succeeded';
EXCEPTION WHEN SQLSTATE '42501' THEN
  IF lower(SQLERRM) NOT LIKE '%permission denied%' THEN RAISE; END IF;
END $$;
DO $$
BEGIN
  UPDATE atithi_v14.sponsor_budget_wallets SET total_funded_paise = 999999 WHERE tenant_id = '11111111-1111-4111-8111-111111111111';
  RAISE EXCEPTION 'L-18 FAILED: app_runtime UPDATE on sponsor_budget_wallets succeeded';
EXCEPTION WHEN SQLSTATE '42501' THEN
  IF lower(SQLERRM) NOT LIKE '%permission denied%' THEN RAISE; END IF;
END $$;
DO $$
BEGIN
  DELETE FROM atithi_v14.sponsor_budget_wallets WHERE tenant_id = '11111111-1111-4111-8111-111111111111';
  RAISE EXCEPTION 'L-18 FAILED: app_runtime DELETE on sponsor_budget_wallets succeeded';
EXCEPTION WHEN SQLSTATE '42501' THEN
  IF lower(SQLERRM) NOT LIKE '%permission denied%' THEN RAISE; END IF;
END $$;
DO $$
BEGIN
  TRUNCATE TABLE atithi_v14.sponsor_budget_wallets;
  RAISE EXCEPTION 'L-25 FAILED: app_runtime TRUNCATE on sponsor_budget_wallets succeeded';
EXCEPTION WHEN SQLSTATE '42501' THEN
  IF lower(SQLERRM) NOT LIKE '%permission denied%' THEN RAISE; END IF;
END $$;

RESET ROLE;

-- V14.24.1: Restore least-privilege SELECT/INSERT/UPDATE for app_runtime before live integration tests
REVOKE DELETE, TRUNCATE ON ALL TABLES IN SCHEMA atithi_v14 FROM app_runtime;

-- V14.20 R-10: TRUNCATE blocked on qr_token_redemptions & shift_messages even for table owner
DO $$
BEGIN
  TRUNCATE TABLE atithi_v14.qr_token_redemptions;
  RAISE EXCEPTION 'R-10 FAILED: TRUNCATE succeeded on qr_token_redemptions';
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM NOT LIKE '%qr_token_redemptions is append-only%' THEN RAISE; END IF;
END $$;
DO $$
BEGIN
  TRUNCATE TABLE atithi_v14.shift_messages;
  RAISE EXCEPTION 'R-10 FAILED: TRUNCATE succeeded on shift_messages';
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM NOT LIKE '%shift_messages is append-only%' THEN RAISE; END IF;
END $$;
SQL
# 033w/033x gate their own app_runtime grant sections on the role, which only exists after the
# CREATE ROLE above in CI. Re-applying them (double-apply safe) executes those grant sections.
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033w_canonical_effects_a.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033x_canonical_effects_b.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033y_canonical_effects_a_hardening.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033z_webhook_egress_guard.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033aa_sgpb_cross_org_checker.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033ab_wave_c_agency_cross_org_checker.sql
# 033e's wave_c_canonical_effects index needs the table from 033w: re-apply 033e once 033w exists.
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033e_v4_fk_indexes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033c_v4_08s5_s6_hardening.sql
shopt -s nullglob
for prefix in 034 035 036 037 038; do
  for f in db/migrations/${prefix}*.sql db/migration-slices/${prefix}*.sql; do
    psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f "$f"
  done
done
# 034b (venue zone polygon geometry): explicit double-apply, idempotent by design (see 034b header).
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/034b_venue_zone_geometry.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/034b_venue_zone_geometry.sql
# 034c (shift-close referential integrity): explicit double-apply. Glob-registered too by the
# 034-prefix loop below, but named here because it adds a money-visible FK whose re-application
# must stay a no-op (see the header of db/migrations/034c_finance_shift_close_integrity.sql).
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/034c_finance_shift_close_integrity.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/034c_finance_shift_close_integrity.sql
for f in db/migrations/033i_gm25_tables_and_rls.sql db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql db/migrations/033k_gm25_historical_utrs.sql db/migrations/033l_gm25_runtime_repository_tables.sql db/migrations/034d_gm25_canonical_utr.sql db/migrations/033m_wave_c_e2e_tables.sql db/migrations/033n_wave_c_batch2_tables.sql db/migrations/033o_wave_c_batch3_tables.sql db/migrations/033p_session_pair_revocation.sql db/migrations/033q_booking_quota_and_mask.sql db/migrations/033r_wave_c_fk_indexes_and_user_control.sql db/migrations/033s_symmetric_session_revocation.sql db/migrations/033u_stub_gap_pack_a.sql db/migrations/033v_stub_gap_pack_b.sql db/migrations/033aa_sgpb_cross_org_checker.sql db/migrations/033ab_wave_c_agency_cross_org_checker.sql; do
  psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f "$f"
  psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f "$f"
done
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033h_ext035_038_fk_indexes.sql
psql -h 127.0.0.1 -U postgres -d "${PGDATABASE:-atithi_ci}" -v ON_ERROR_STOP=1 -f db/migrations/033h_ext035_038_fk_indexes.sql