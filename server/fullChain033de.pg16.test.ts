import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { createPgPool, withTenantTx } from './db';

const ROOT = process.cwd();
const MIG_033_PATH = path.join(ROOT, 'db', 'migrations', '033_v4_08s5_s6_security_provider_pipeline.sql');
const MIG_033D_PATH = path.join(ROOT, 'db', 'migrations', '033d_v4_08h2_and_cookie_hardening.sql');
const MIG_033E_PATH = path.join(ROOT, 'db', 'migrations', '033e_v4_fk_indexes.sql');

const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const MIGRATION_DATABASE_URL = process.env.MIGRATION_DATABASE_URL?.trim() || DATABASE_URL;
const skipReason = DATABASE_URL
  ? false
  : 'DATABASE_URL not set (requires live PG16 + MIGRATION_DATABASE_URL || DATABASE_URL)';

// 033e_ index names bound to existing 001_-033d_ schema tables
const EXPECTED_033E_PRE034_INDEXES: ReadonlyArray<{
  schema: 'atithi_v14' | 'atithi_product_v1';
  table: string;
  index: string;
}> = [
  { schema: 'atithi_v14', table: 'property_delegations', index: 'idx_v14_property_delegations_property_id' },
  { schema: 'atithi_v14', table: 'commands', index: 'idx_v14_commands_actor_id' },
  { schema: 'atithi_v14', table: 'bookings', index: 'idx_v14_bookings_property_id' },
  { schema: 'atithi_v14', table: 'bookings', index: 'idx_v14_bookings_command_id' },
  { schema: 'atithi_v14', table: 'cancellations', index: 'idx_v14_cancellations_cancelled_by' },
  {
    schema: 'atithi_v14',
    table: 'assignments',
    index: 'idx_v14_assignments_booking_id_seats_starts_at_ends_at',
  },
  { schema: 'atithi_v14', table: 'assignments', index: 'idx_v14_assignments_replaces_id' },
  { schema: 'atithi_v14', table: 'attendance_events', index: 'idx_v14_attendance_events_actor_id' },
  { schema: 'atithi_v14', table: 'attendance_events', index: 'idx_v14_att_ev_assignment_id_prev_step_tm' },
  { schema: 'atithi_v14', table: 'banquet_reports', index: 'idx_v14_banquet_reports_supersedes_id' },
  { schema: 'atithi_v14', table: 'banquet_reports', index: 'idx_v14_banquet_reports_submitted_by' },
  { schema: 'atithi_v14', table: 'banquet_reports', index: 'idx_v14_banquet_reports_reviewed_by' },
  { schema: 'atithi_v14', table: 'journal_entries', index: 'idx_v14_journal_entries_booking_id' },
  { schema: 'atithi_v14', table: 'journal_entries', index: 'idx_v14_journal_entries_report_id' },
  { schema: 'atithi_v14', table: 'journal_entries', index: 'idx_v14_journal_entries_reverses_id' },
  { schema: 'atithi_v14', table: 'sponsor_budget_reservations', index: 'idx_v14_sponsor_budget_reservations_wallet_id' },
  { schema: 'atithi_v14', table: 'payout_reversals', index: 'idx_v14_payout_reversals_payout_id' },

  { schema: 'atithi_product_v1', table: 'sessions', index: 'idx_fk_sessions_user_id' },
  { schema: 'atithi_product_v1', table: 'bookings', index: 'idx_fk_bookings_buyer_user_id' },
  { schema: 'atithi_product_v1', table: 'bookings', index: 'idx_fk_bookings_venue_config_id' },
  { schema: 'atithi_product_v1', table: 'workers', index: 'idx_fk_workers_user_id' },
  { schema: 'atithi_product_v1', table: 'assignments', index: 'idx_fk_assignments_worker_id' },
  { schema: 'atithi_product_v1', table: 'assignments', index: 'idx_fk_assignments_replaces_id' },
  { schema: 'atithi_product_v1', table: 'qr_grants', index: 'idx_fk_qr_grants_assignment_id' },
  { schema: 'atithi_product_v1', table: 'qr_grants', index: 'idx_fk_qr_grants_created_by' },
  { schema: 'atithi_product_v1', table: 'attendance_events', index: 'idx_fk_attendance_events_actor_id' },
  {
    schema: 'atithi_product_v1',
    table: 'attendance_events',
    index: 'idx_fk_attendance_events_booking_id_assignment_id',
  },
  { schema: 'atithi_product_v1', table: 'report_revisions', index: 'idx_fk_report_revisions_submitted_by' },
  { schema: 'atithi_product_v1', table: 'report_revisions', index: 'idx_fk_report_revisions_approved_by' },
  { schema: 'atithi_product_v1', table: 'disputes', index: 'idx_fk_disputes_booking_id' },
  { schema: 'atithi_product_v1', table: 'disputes', index: 'idx_fk_disputes_opened_by' },
  { schema: 'atithi_product_v1', table: 'disputes', index: 'idx_fk_disputes_resolved_by' },
  { schema: 'atithi_product_v1', table: 'audit_events', index: 'idx_fk_audit_events_actor_id' },
  { schema: 'atithi_product_v1', table: 'finance_shift_closes', index: 'idx_fk_finance_shift_closes_closed_by_user_id' },
  { schema: 'atithi_product_v1', table: 'shift_quotes', index: 'idx_fk_shift_quotes_booking_id' },
  { schema: 'atithi_product_v1', table: 'shift_quotes', index: 'idx_fk_shift_quotes_agency_user_id' },
  { schema: 'atithi_product_v1', table: 'worker_shift_assignments', index: 'idx_fk_worker_shift_assignments_booking_id' },
  {
    schema: 'atithi_product_v1',
    table: 'worker_shift_assignments',
    index: 'idx_fk_worker_shift_assignments_agency_user_id',
  },
  {
    schema: 'atithi_product_v1',
    table: 'worker_shift_assignments',
    index: 'idx_fk_worker_shift_assignments_worker_user_id',
  },
  { schema: 'atithi_product_v1', table: 'standby_claims', index: 'idx_fk_standby_claims_standby_pool_id' },
  { schema: 'atithi_product_v1', table: 'standby_claims', index: 'idx_fk_standby_claims_booking_id' },
  { schema: 'atithi_product_v1', table: 'standby_claims', index: 'idx_fk_standby_claims_claimed_by_user_id' },
  { schema: 'atithi_product_v1', table: 'marketplace_audit_log', index: 'idx_fk_marketplace_audit_log_actor_user_id' },
  { schema: 'atithi_product_v1', table: 'grievance_events', index: 'idx_fk_grievance_events_actor_user_id' },
  { schema: 'atithi_product_v1', table: 'gst_invoices', index: 'idx_fk_gst_invoices_booking_id' },
  { schema: 'atithi_product_v1', table: 'approved_ad_slots', index: 'idx_fk_approved_ad_slots_sponsor_user_id' },
  { schema: 'atithi_product_v1', table: 'dpdp_request_outcomes', index: 'idx_fk_dpdp_request_outcomes_actor_user_id' },
  { schema: 'atithi_product_v1', table: 'notification_outbox', index: 'idx_fk_notification_outbox_recipient_user_id' },
  { schema: 'atithi_product_v1', table: 'city_launch_configs', index: 'idx_fk_city_launch_configs_updated_by_user_id' },
  { schema: 'atithi_product_v1', table: 'policy_approvals', index: 'idx_fk_policy_approvals_maker_user_id' },
  { schema: 'atithi_product_v1', table: 'policy_approvals', index: 'idx_fk_policy_approvals_checker_user_id' },
  { schema: 'atithi_product_v1', table: 'ops_resource_audit', index: 'idx_fk_ops_resource_audit_actor_user_id' },
  { schema: 'atithi_product_v1', table: 'dispute_cases', index: 'idx_fk_dispute_cases_booking_id' },
  { schema: 'atithi_product_v1', table: 'dispute_events', index: 'idx_fk_dispute_events_actor_user_id' },
  { schema: 'atithi_product_v1', table: 'worker_appeals', index: 'idx_fk_worker_appeals_booking_id' },
  { schema: 'atithi_product_v1', table: 'overtime_adjustments', index: 'idx_fk_overtime_adjustments_requested_by_user_id' },
  { schema: 'atithi_product_v1', table: 'overtime_adjustments', index: 'idx_fk_overtime_adjustments_approved_by_user_id' },
  { schema: 'atithi_product_v1', table: 'booking_corrections', index: 'idx_fk_booking_corrections_requested_by_user_id' },
  { schema: 'atithi_product_v1', table: 'booking_corrections', index: 'idx_fk_booking_corrections_decided_by_user_id' },
  { schema: 'atithi_product_v1', table: 'shift_swaps', index: 'idx_fk_shift_swaps_released_assignment_id' },
  { schema: 'atithi_product_v1', table: 'shift_swaps', index: 'idx_fk_shift_swaps_replacement_assignment_id' },
  { schema: 'atithi_product_v1', table: 'shift_swaps', index: 'idx_fk_shift_swaps_initiated_by_user_id' },
  { schema: 'atithi_product_v1', table: 'client_error_reports', index: 'idx_fk_client_error_reports_actor_user_id' },
  { schema: 'atithi_product_v1', table: 'roster_blasts', index: 'idx_fk_roster_blasts_created_by' },
  { schema: 'atithi_product_v1', table: 'roster_blasts', index: 'idx_fk_roster_blasts_shift_request_id' },
  { schema: 'atithi_product_v1', table: 'roster_blast_recipients', index: 'idx_fk_roster_blast_recipients_worker_id' },
  { schema: 'atithi_product_v1', table: 'tenant_lifecycle_records', index: 'idx_fk_tenant_lifecycle_records_created_by' },
  { schema: 'atithi_product_v1', table: 'tenant_lifecycle_records', index: 'idx_fk_tenant_lifecycle_records_updated_by' },
  { schema: 'atithi_product_v1', table: 'tenant_feature_flags', index: 'idx_fk_tenant_feature_flags_requested_by' },
  { schema: 'atithi_product_v1', table: 'tenant_feature_flags', index: 'idx_fk_tenant_feature_flags_approved_by' },
  { schema: 'atithi_product_v1', table: 'admin_control_audit_log', index: 'idx_fk_admin_control_audit_log_actor_user_id' },
  { schema: 'atithi_product_v1', table: 'booking_team_leads', index: 'idx_fk_booking_team_leads_worker_id' },
  { schema: 'atithi_product_v1', table: 'booking_team_leads', index: 'idx_fk_booking_team_leads_assigned_by_user_id' },
  { schema: 'atithi_product_v1', table: 'team_lead_attestations', index: 'idx_fk_team_lead_attestations_booking_id' },
  { schema: 'atithi_product_v1', table: 'cookie_sessions', index: 'idx_fk_cookie_sessions_user_id' },
  { schema: 'atithi_product_v1', table: 'admin_step_up_grants', index: 'idx_fk_admin_step_up_grants_user_id' },
  { schema: 'atithi_product_v1', table: 'admin_step_up_grants', index: 'idx_fk_admin_step_up_grants_session_digest' },
  {
    schema: 'atithi_product_v1',
    table: 'agency_compliance_doc_reviews',
    index: 'idx_fk_agency_compliance_doc_reviews_reviewer_user_id',
  },
  {
    schema: 'atithi_product_v1',
    table: 'agency_compliance_docs',
    index: 'idx_fk_agency_compliance_docs_submitted_by_user_id',
  },
  {
    schema: 'atithi_product_v1',
    table: 'worker_swap_requests',
    index: 'idx_fk_worker_swap_requests_original_assignment_id',
  },
  {
    schema: 'atithi_product_v1',
    table: 'worker_swap_requests',
    index: 'idx_fk_worker_swap_requests_booking_id_original_assignment_id',
  },
  { schema: 'atithi_product_v1', table: 'worker_swap_requests', index: 'idx_fk_worker_swap_requests_standby_claim_id' },
  {
    schema: 'atithi_product_v1',
    table: 'worker_swap_requests',
    index: 'idx_fk_worker_swap_requests_replacement_assignment_id',
  },
  { schema: 'atithi_product_v1', table: 'worker_swap_requests', index: 'idx_fk_wrk_swap_req_booking_id_repl_asg' },
  { schema: 'atithi_product_v1', table: 'worker_swap_requests', index: 'idx_fk_worker_swap_requests_requested_by_user_id' },
  { schema: 'atithi_product_v1', table: 'worker_swap_requests', index: 'idx_fk_worker_swap_requests_decided_by_user_id' },
  { schema: 'atithi_product_v1', table: 'agency_standby_pool', index: 'idx_fk_agency_standby_pool_worker_id' },
  {
    schema: 'atithi_product_v1',
    table: 'unified_approval_decisions',
    index: 'idx_fk_unified_approval_decisions_maker_user_id',
  },
  {
    schema: 'atithi_product_v1',
    table: 'unified_approval_decisions',
    index: 'idx_fk_unified_approval_decisions_checker_user_id',
  },
  { schema: 'atithi_product_v1', table: 'safety_case_events', index: 'idx_fk_safety_case_events_incident_id' },
  { schema: 'atithi_product_v1', table: 'safety_case_events', index: 'idx_fk_safety_case_events_sos_id' },
  { schema: 'atithi_product_v1', table: 'safety_case_events', index: 'idx_fk_safety_case_events_appeal_id' },
  { schema: 'atithi_product_v1', table: 'safety_case_events', index: 'idx_fk_safety_case_events_proposal_event_id' },
  { schema: 'atithi_product_v1', table: 'safety_case_events', index: 'idx_fk_safety_case_events_actor_user_id' },
  { schema: 'atithi_product_v1', table: 'safety_case_events', index: 'idx_fk_safety_case_events_proposer_user_id' },
  {
    schema: 'atithi_product_v1',
    table: 'standby_callout_batches',
    index: 'idx_fk_standby_callout_batches_original_assignment_id',
  },
  {
    schema: 'atithi_product_v1',
    table: 'standby_callout_batches',
    index: 'idx_fk_standby_callout_batches_initiated_by_user_id',
  },
  { schema: 'atithi_product_v1', table: 'standby_callout_offers', index: 'idx_fk_standby_callout_offers_booking_id' },
  {
    schema: 'atithi_product_v1',
    table: 'standby_callout_offers',
    index: 'idx_fk_standby_callout_offers_standby_pool_id',
  },
  { schema: 'atithi_product_v1', table: 'standby_callout_offers', index: 'idx_fk_standby_callout_offers_worker_id' },
  {
    schema: 'atithi_product_v1',
    table: 'standby_callout_offers',
    index: 'idx_fk_standby_callout_offers_standby_claim_id',
  },
  { schema: 'atithi_product_v1', table: 'standby_callout_events', index: 'idx_fk_standby_callout_events_offer_id' },
  { schema: 'atithi_product_v1', table: 'standby_callout_events', index: 'idx_fk_standby_callout_events_actor_user_id' },
  { schema: 'atithi_product_v1', table: 'reliability_signal_events', index: 'idx_fk_reliability_signal_events_booking_id' },
  {
    schema: 'atithi_product_v1',
    table: 'reliability_signal_events',
    index: 'idx_fk_reliability_signal_events_assignment_id',
  },
  {
    schema: 'atithi_product_v1',
    table: 'reliability_signal_events',
    index: 'idx_fk_reliability_signal_events_callout_batch_id',
  },
  {
    schema: 'atithi_product_v1',
    table: 'reliability_signal_events',
    index: 'idx_fk_reliability_signal_events_callout_offer_id',
  },
  {
    schema: 'atithi_product_v1',
    table: 'reliability_signal_events',
    index: 'idx_fk_reliability_signal_events_actor_user_id',
  },
];

async function expectSavepointRejects(
  client: PoolClient,
  spName: string,
  fn: () => Promise<unknown>,
  matcher: RegExp
) {
  await client.query(`SAVEPOINT ${spName}`);
  let rejected: unknown = null;
  try {
    await fn();
  } catch (err) {
    rejected = err;
  } finally {
    await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
    await client.query(`RELEASE SAVEPOINT ${spName}`);
  }
  assert.ok(rejected, `Expected SQL rejection matching ${matcher} at ${spName}`);
  const msg = rejected instanceof Error ? `${rejected.message} ${(rejected as { detail?: string }).detail ?? ''}` : String(rejected);
  assert.match(msg, matcher, `Unexpected error message at ${spName}: ${msg}`);
}

test('[FULLCHAIN-00] Migration chain files 033_, 033d_, and 033e_ exist and are non-empty SQL', () => {
  assert.equal(fs.existsSync(MIG_033_PATH), true, 'Missing db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql');
  assert.equal(fs.existsSync(MIG_033D_PATH), true, 'Missing db/migrations/033d_v4_08h2_and_cookie_hardening.sql');
  assert.equal(fs.existsSync(MIG_033E_PATH), true, 'Missing db/migrations/033e_v4_fk_indexes.sql');
  assert.ok(fs.readFileSync(MIG_033_PATH, 'utf8').length > 100);
  assert.ok(fs.readFileSync(MIG_033D_PATH, 'utf8').length > 100);
  assert.ok(fs.readFileSync(MIG_033E_PATH, 'utf8').length > 100);
});

test('[FULLCHAIN-PG16-01] Apply 033_ + double-apply idempotency for 033d_ and 033e_ via MIGRATION_DATABASE_URL || DATABASE_URL', { skip: skipReason }, async () => {
  const migPool = createPgPool({
    connectionString: MIGRATION_DATABASE_URL,
    queryTimeoutMillis: 15_000,
  });
  try {
    const sql033 = fs.readFileSync(MIG_033_PATH, 'utf8');
    const sql033d = fs.readFileSync(MIG_033D_PATH, 'utf8');
    const sql033e = fs.readFileSync(MIG_033E_PATH, 'utf8');

    // Apply full 033_ + double-apply 033d_ and 033e_
    await migPool.query(sql033);
    await migPool.query(sql033d);
    await migPool.query(sql033d);
    await migPool.query(sql033e);
    await migPool.query(sql033e);
  } finally {
    await migPool.end();
  }
});

test('[FULLCHAIN-PG16-02] Verify all 033e_ FK indexes exist in pg_indexes and FORCE RLS holds across 033d_ tables', { skip: skipReason }, async () => {
  const runtimePool = createPgPool({ connectionString: DATABASE_URL });
  const tenantId = '11111111-1111-4111-8111-111111111111';
  try {
    await withTenantTx(runtimePool, { tenantId, role: 'app_runtime' }, async (client) => {
      const idxRes = await client.query<{ schemaname: string; tablename: string; indexname: string }>(
        `SELECT schemaname, tablename, indexname
           FROM pg_indexes
          WHERE schemaname IN ('atithi_v14', 'atithi_product_v1')`
      );
      const present = new Set(idxRes.rows.map((r) => `${r.schemaname}.${r.tablename}.${r.indexname}`));

      const tblRes = await client.query<{ fqname: string }>(
        `SELECT n.nspname || '.' || c.relname AS fqname
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
            AND c.relkind = 'r'`
      );
      const existingTables = new Set(tblRes.rows.map((r) => r.fqname));

      for (const spec of EXPECTED_033E_PRE034_INDEXES) {
        const fqTable = `${spec.schema}.${spec.table}`;
        assert.equal(existingTables.has(fqTable), true, `Expected table ${fqTable} to exist in PG16`);
        assert.equal(
          present.has(`${spec.schema}.${spec.table}.${spec.index}`),
          true,
          `Missing 033e_ index ${spec.index} on ${fqTable} in pg_indexes`
        );
      }

      // Check 034_-038_ tables conditionally if present in database
      const conditional034_038: ReadonlyArray<[string, string]> = [
        ['finance_control_proposals', 'idx_fk_finance_control_proposals_maker_user_id'],
        ['finance_tds_entries', 'idx_fk_finance_tds_entries_proposal_id'],
        ['report_export_jobs', 'idx_fk_report_export_jobs_requested_by_user_id'],
        ['ext038_governance_proposals', 'idx_fk_ext038_governance_proposals_maker_user_id'],
        ['ext038_governance_decisions', 'idx_fk_ext038_governance_decisions_proposal_id'],
      ];
      for (const [tbl, idx] of conditional034_038) {
        if (existingTables.has(`atithi_product_v1.${tbl}`)) {
          assert.equal(
            present.has(`atithi_product_v1.${tbl}.${idx}`),
            true,
            `Missing guarded 033e_ index ${idx} on present table atithi_product_v1.${tbl}`
          );
        }
      }

      // Verify ENABLE + FORCE RLS on 033d_ hardened tables
      const rlsRes = await client.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'atithi_product_v1'
            AND c.relname IN (
              'cookie_sessions',
              'standby_callout_batches',
              'standby_callout_offers',
              'standby_callout_events',
              'reliability_signal_events'
            )`
      );
      assert.equal(rlsRes.rows.length, 5);
      for (const row of rlsRes.rows) {
        assert.equal(row.relrowsecurity, true, `${row.relname} must have RLS enabled`);
        assert.equal(row.relforcerowsecurity, true, `${row.relname} must have FORCE RLS enabled`);
      }
    });
  } finally {
    await runtimePool.end();
  }
});

test('[FULLCHAIN-PG16-03] Enforces COOKIE_SESSION_ROLE_MISMATCH, STANDBY_ACCEPTED negative-weight check, and OFFER_ACCEPTED after CLAIM_PROMOTED block under app_runtime', { skip: skipReason }, async () => {
  const runtimePool = createPgPool({ connectionString: DATABASE_URL });
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const buyerId = crypto.randomUUID();
  const workerUserId = crypto.randomUUID();
  const workerId = crypto.randomUUID();
  const bookingId = crypto.randomUUID();
  const assignmentId = crypto.randomUUID();
  const batchId = crypto.randomUUID();
  const offerId = crypto.randomUUID();

  const client = await runtimePool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE app_runtime');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);

    // Seed isolated tenant fixtures rolled back at end of transaction (zero persistent clutter)
    await client.query(
      `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, password_hash, active)
       VALUES ($1, $2, $3, 'BUYER', 'FullChain Buyer', 'scrypt$salt$hash', true),
              ($1, $4, $5, 'WORKER', 'FullChain Worker', 'scrypt$salt$hash', true)`,
      [
        tenantId,
        buyerId,
        `fc-buyer-${buyerId.slice(0, 8)}@example.com`,
        workerUserId,
        `fc-worker-${workerUserId.slice(0, 8)}@example.com`,
      ]
    );
    await client.query(
      `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, display_name, phone_hash, verified, active)
       VALUES ($1, $2, $3, 'FullChain Crew', $4, true, true)`,
      [tenantId, workerId, workerUserId, 'a'.repeat(64)]
    );
    await client.query(
      `INSERT INTO atithi_product_v1.bookings
         (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
       VALUES ($1, $2, $3, $4, 'FullChain Banquet', 'STEWARD', 1, now() + interval '1 hour', now() + interval '6 hours', 'ALLOCATED', 1)`,
      [tenantId, bookingId, buyerId, crypto.randomUUID()]
    );
    await client.query(
      `INSERT INTO atithi_product_v1.assignments
         (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
       VALUES ($1, $2, $3, 1, $4, 'ACCEPTED', 1)`,
      [tenantId, assignmentId, bookingId, workerId]
    );

    // 1. COOKIE_SESSION_ROLE_MISMATCH rejected when inserting ADMIN session for a BUYER user
    const mismatchedDigest = crypto.createHash('sha256').update(`mismatch-${buyerId}`).digest('hex');
    await expectSavepointRejects(
      client,
      'sp_cookie_mismatch',
      () =>
        client.query(
          `INSERT INTO atithi_product_v1.cookie_sessions
             (session_digest, tenant_id, user_id, role, created_at, last_seen_at, idle_expires_at, absolute_expires_at)
           VALUES ($1, $2, $3, 'ADMIN', now(), now(), now() + interval '15 minutes', now() + interval '8 hours')`,
          [mismatchedDigest, tenantId, buyerId]
        ),
      /COOKIE_SESSION_ROLE_MISMATCH/
    );

    // Valid matching role succeeds
    const validDigest = crypto.createHash('sha256').update(`valid-${buyerId}`).digest('hex');
    await client.query(
      `INSERT INTO atithi_product_v1.cookie_sessions
         (session_digest, tenant_id, user_id, role, created_at, last_seen_at, idle_expires_at, absolute_expires_at)
       VALUES ($1, $2, $3, 'BUYER', now(), now(), now() + interval '30 minutes', now() + interval '8 hours')`,
      [validDigest, tenantId, buyerId]
    );

    // Seed batch + offer for standby checks
    await client.query(
      `INSERT INTO atithi_product_v1.standby_callout_batches
         (tenant_id, id, booking_id, original_assignment_id, initiated_by_user_id, trigger_code, initial_status_code, requested_headcount, candidate_count, idempotency_digest, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'NO_SHOW_SHORTFALL', 'DISPATCHED', 1, 1, $6, now() + interval '2 hours')`,
      [tenantId, batchId, bookingId, assignmentId, buyerId, 'b'.repeat(64)]
    );
    await client.query(
      `INSERT INTO atithi_product_v1.standby_callout_offers
         (tenant_id, id, batch_id, booking_id, worker_id, priority_rank, channel_code, offer_status_code, contact_hmac_digest, token_sha256_digest, expires_at)
       VALUES ($1, $2, $3, $4, $5, 1, 'IN_APP', 'SENT', $6, $7, now() + interval '2 hours')`,
      [tenantId, offerId, batchId, bookingId, workerId, 'c'.repeat(64), 'd'.repeat(64)]
    );

    // 2. Negative weight on STANDBY_ACCEPTED rejected by 033d_ CHECK constraint
    await expectSavepointRejects(
      client,
      'sp_neg_weight',
      () =>
        client.query(
          `INSERT INTO atithi_product_v1.reliability_signal_events
             (tenant_id, id, worker_id, booking_id, assignment_id, callout_batch_id, callout_offer_id, actor_user_id, signal_code, source_code, evidence_sha256_digest, weight_bps)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'STANDBY_ACCEPTED', 'STANDBY_CALLOUT', $9, -150)`,
          [tenantId, crypto.randomUUID(), workerId, bookingId, assignmentId, batchId, offerId, buyerId, 'e'.repeat(64)]
        ),
      /chk_reliability_signal_events_standby_accepted_nonnegative|violates check constraint/i
    );

    // Positive weight on STANDBY_ACCEPTED succeeds
    await client.query(
      `INSERT INTO atithi_product_v1.reliability_signal_events
         (tenant_id, id, worker_id, booking_id, assignment_id, callout_batch_id, callout_offer_id, actor_user_id, signal_code, source_code, evidence_sha256_digest, weight_bps)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'STANDBY_ACCEPTED', 'STANDBY_CALLOUT', $9, 150)`,
      [tenantId, crypto.randomUUID(), workerId, bookingId, assignmentId, batchId, offerId, buyerId, 'e'.repeat(64)]
    );

    // 3. Record CLAIM_PROMOTED, then assert OFFER_ACCEPTED after CLAIM_PROMOTED is blocked
    await client.query(
      `INSERT INTO atithi_product_v1.standby_callout_events
         (tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code)
       VALUES ($1, $2, $3, $4, $5, 'CLAIM_PROMOTED', 'QUORUM_MET')`,
      [tenantId, crypto.randomUUID(), batchId, offerId, buyerId]
    );
    await expectSavepointRejects(
      client,
      'sp_offer_after_claim',
      () =>
        client.query(
          `INSERT INTO atithi_product_v1.standby_callout_events
             (tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code)
           VALUES ($1, $2, $3, $4, $5, 'OFFER_ACCEPTED', 'WORKER_ACCEPTED')`,
          [tenantId, crypto.randomUUID(), batchId, offerId, workerUserId]
        ),
      /STANDBY_OFFER_ACCEPTED_AFTER_CLAIM_PROMOTED/
    );

    // 4. Verify append-only immutability on standby_callout_events blocks UPDATE
    await expectSavepointRejects(
      client,
      'sp_append_only',
      () =>
        client.query(
          `UPDATE atithi_product_v1.standby_callout_events SET reason_code = 'ADMIN_CANCELLED' WHERE batch_id = $1`,
          [batchId]
        ),
      /append-only|permission denied/i
    );
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    await runtimePool.end();
  }
});
