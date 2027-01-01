import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, 'db', 'migrations');
const MIGRATION_033E_PATH = path.join(MIGRATIONS_DIR, '033e_v4_fk_indexes.sql');
const MIGRATION_033F_PATH = path.join(MIGRATIONS_DIR, '033f_v4_remaining_fk_indexes.sql');

interface ParsedIndexDef {
  table: string;
  cols: string[];
  name?: string;
  file: string;
}

interface ParsedFkDef {
  table: string;
  cols: string[];
  file: string;
}

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

function normalizeSchemaTable(rawName: string, file: string): string {
  const clean = rawName.trim().replace(/"/g, '').toLowerCase();
  if (clean.includes('.')) return clean;
  const num = Number.parseInt(file.slice(0, 3), 10);
  const schema = num <= 3 ? 'atithi_v14' : 'atithi_product_v1';
  return `${schema}.${clean}`;
}

function parseColumnList(rawCols: string): string[] {
  return rawCols
    .split(',')
    .map((c) =>
      c
        .trim()
        .replace(/"/g, '')
        .replace(/\s+(ASC|DESC|NULLS\s+FIRST|NULLS\s+LAST)/gi, '')
        .trim()
        .toLowerCase()
    )
    .filter(Boolean);
}

function parsePre033eCatalog(opts?: { include033f?: boolean }): {
  fks: ParsedFkDef[];
  fullIndexes: ParsedIndexDef[];
  existingIndexNames: Set<string>;
} {
  const include033f = opts?.include033f ?? true;
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter(
      (f) =>
        f.endsWith('.sql') &&
        !f.startsWith('033e') &&
        (include033f || !f.startsWith('033f'))
    )
    .sort();

  const fks: ParsedFkDef[] = [];
  const fullIndexes: ParsedIndexDef[] = [];
  const existingIndexNames = new Set<string>();

  for (const file of files) {
    const sql = stripSqlComments(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));

    const ctRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_."]+)\s*\(/gi;
    let m: RegExpExecArray | null;
    while ((m = ctRe.exec(sql)) !== null) {
      const tbl = normalizeSchemaTable(m[1], file);
      let depth = 1;
      let i = m.index + m[0].length;
      while (i < sql.length && depth > 0) {
        if (sql[i] === '(') depth += 1;
        else if (sql[i] === ')') depth -= 1;
        i += 1;
      }
      const body = sql.slice(m.index + m[0].length, i - 1);
      const parts: string[] = [];
      let d = 0;
      let start = 0;
      for (let j = 0; j < body.length; j += 1) {
        if (body[j] === '(') d += 1;
        else if (body[j] === ')') d -= 1;
        else if (body[j] === ',' && d === 0) {
          parts.push(body.slice(start, j).trim());
          start = j + 1;
        }
      }
      parts.push(body.slice(start).trim());

      for (const part of parts) {
        const fkMatch = part.match(
          /FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([a-zA-Z0-9_."]+)\s*\(([^)]+)\)/i
        );
        if (fkMatch) {
          fks.push({ file, table: tbl, cols: parseColumnList(fkMatch[1]) });
        } else {
          const inlineFkMatch = part.match(
            /^"?([a-zA-Z0-9_]+)"?\s+[^,]*?\bREFERENCES\s+([a-zA-Z0-9_."]+)\s*\(([^)]+)\)/i
          );
          if (inlineFkMatch && !/^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN)\b/i.test(part)) {
            fks.push({ file, table: tbl, cols: [inlineFkMatch[1].toLowerCase()] });
          }
        }

        const pkMatch = part.match(/(?:^|\s)PRIMARY\s+KEY\s*\(([^)]+)\)/i);
        if (pkMatch) {
          fullIndexes.push({ file, table: tbl, cols: parseColumnList(pkMatch[1]) });
        } else if (
          /^"?[a-zA-Z0-9_]+"?\s+[^,]*\bPRIMARY\s+KEY\b/i.test(part) &&
          !/^(CONSTRAINT|PRIMARY)\b/i.test(part)
        ) {
          const colMatch = part.match(/^"?([a-zA-Z0-9_]+)"?/);
          if (colMatch) fullIndexes.push({ file, table: tbl, cols: [colMatch[1].toLowerCase()] });
        }

        const uqMatch = part.match(/\bUNIQUE\s*\(([^)]+)\)/i);
        if (uqMatch) {
          fullIndexes.push({ file, table: tbl, cols: parseColumnList(uqMatch[1]) });
        } else if (
          /^"?[a-zA-Z0-9_]+"?\s+[^,]*\bUNIQUE\b/i.test(part) &&
          !/^(CONSTRAINT|UNIQUE)\b/i.test(part)
        ) {
          const colMatch = part.match(/^"?([a-zA-Z0-9_]+)"?/);
          if (colMatch) fullIndexes.push({ file, table: tbl, cols: [colMatch[1].toLowerCase()] });
        }
      }
    }

    const altRe = /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-zA-Z0-9_."]+)\s+([^;]+);/gi;
    while ((m = altRe.exec(sql)) !== null) {
      const tbl = normalizeSchemaTable(m[1], file);
      const stmt = m[2];
      let fm: RegExpExecArray | null;
      const fkRe2 =
        /FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([a-zA-Z0-9_."]+)\s*\(([^)]+)\)/gi;
      while ((fm = fkRe2.exec(stmt)) !== null) {
        fks.push({ file, table: tbl, cols: parseColumnList(fm[1]) });
      }
      let um: RegExpExecArray | null;
      const uqRe2 = /UNIQUE\s*\(([^)]+)\)/gi;
      while ((um = uqRe2.exec(stmt)) !== null) {
        fullIndexes.push({ file, table: tbl, cols: parseColumnList(um[1]) });
      }
    }

    const idxRe =
      /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_."]+)\s+ON\s+(?:ONLY\s+)?([a-zA-Z0-9_."]+)(?:\s+USING\s+[a-zA-Z0-9_]+)?\s*\(([^)]+)\)\s*([^;]*)/gi;
    while ((m = idxRe.exec(sql)) !== null) {
      const isPartial = /\bWHERE\b/i.test(m[4] ?? '');
      const idxName = m[1].replace(/"/g, '').toLowerCase();
      existingIndexNames.add(idxName);
      if (!isPartial) {
        fullIndexes.push({
          file,
          table: normalizeSchemaTable(m[2], file),
          cols: parseColumnList(m[3]),
          name: idxName,
        });
      }
    }
  }

  return { fks, fullIndexes, existingIndexNames };
}

function parse033eStatements(rawSql: string): Array<{
  guardTable: string;
  indexName: string;
  targetTable: string;
  cols: string[];
}> {
  const sql = stripSqlComments(rawSql);
  const blockRe =
    /IF\s+to_regclass\('([^']+)'\)\s+IS\s+NOT\s+NULL\s+THEN([\s\S]*?)END\s+IF;/gi;
  const results: Array<{
    guardTable: string;
    indexName: string;
    targetTable: string;
    cols: string[];
  }> = [];

  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = blockRe.exec(sql)) !== null) {
    const guardTable = blockMatch[1].trim().toLowerCase();
    const blockBody = blockMatch[2];
    const execRe =
      /EXECUTE\s+'CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z0-9_]+)\s+ON\s+([a-zA-Z0-9_.]+)\s*\(([^)]+)\)'\s*;/gi;
    let execMatch: RegExpExecArray | null;
    while ((execMatch = execRe.exec(blockBody)) !== null) {
      results.push({
        guardTable,
        indexName: execMatch[1].toLowerCase(),
        targetTable: execMatch[2].toLowerCase(),
        cols: parseColumnList(execMatch[3]),
      });
    }
  }
  return results;
}

function parse033fStatements(rawSql: string): Array<{
  guardTable: string;
  indexName: string;
  targetTable: string;
  cols: string[];
}> {
  const sql = stripSqlComments(rawSql);
  const results: Array<{
    guardTable: string;
    indexName: string;
    targetTable: string;
    cols: string[];
  }> = [];

  const guardRe = /IF\s+to_regclass\('([^']+)'\)\s+IS\s+NOT\s+NULL/gi;
  const guardMatches: Array<{ guardTable: string; start: number }> = [];
  let gm: RegExpExecArray | null;
  while ((gm = guardRe.exec(sql)) !== null) {
    guardMatches.push({ guardTable: gm[1].trim().toLowerCase(), start: gm.index });
  }

  for (let i = 0; i < guardMatches.length; i += 1) {
    const start = guardMatches[i].start;
    const end = i + 1 < guardMatches.length ? guardMatches[i + 1].start : sql.length;
    const segment = sql.slice(start, end);
    const execRe =
      /EXECUTE\s+'CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z0-9_]+)\s+ON\s+([a-zA-Z0-9_.]+)\s*\(([^)]+)\)'\s*;/gi;
    let execMatch: RegExpExecArray | null;
    while ((execMatch = execRe.exec(segment)) !== null) {
      results.push({
        guardTable: guardMatches[i].guardTable,
        indexName: execMatch[1].toLowerCase(),
        targetTable: execMatch[2].toLowerCase(),
        cols: parseColumnList(execMatch[3]),
      });
    }
  }
  return results;
}

const EXPECTED_NAMED_INDEXES: ReadonlyArray<{
  name: string;
  table: string;
  cols: string;
}> = [
  // 001_-003_ atithi_v14 schema
  { name: 'idx_v14_property_delegations_property_id', table: 'atithi_v14.property_delegations', cols: 'tenant_id, property_id' },
  { name: 'idx_v14_commands_actor_id', table: 'atithi_v14.commands', cols: 'tenant_id, actor_id' },
  { name: 'idx_v14_bookings_property_id', table: 'atithi_v14.bookings', cols: 'tenant_id, property_id' },
  { name: 'idx_v14_bookings_command_id', table: 'atithi_v14.bookings', cols: 'tenant_id, command_id' },
  { name: 'idx_v14_cancellations_cancelled_by', table: 'atithi_v14.cancellations', cols: 'tenant_id, cancelled_by' },
  { name: 'idx_v14_assignments_booking_id_seats_starts_at_ends_at', table: 'atithi_v14.assignments', cols: 'tenant_id, booking_id, seats, starts_at, ends_at' },
  { name: 'idx_v14_assignments_replaces_id', table: 'atithi_v14.assignments', cols: 'tenant_id, replaces_id' },
  { name: 'idx_v14_attendance_events_actor_id', table: 'atithi_v14.attendance_events', cols: 'tenant_id, actor_id' },
  { name: 'idx_v14_att_ev_assignment_id_prev_step_tm', table: 'atithi_v14.attendance_events', cols: 'tenant_id, assignment_id, previous_step, previous_time' },
  { name: 'idx_v14_banquet_reports_supersedes_id', table: 'atithi_v14.banquet_reports', cols: 'tenant_id, supersedes_id' },
  { name: 'idx_v14_banquet_reports_submitted_by', table: 'atithi_v14.banquet_reports', cols: 'tenant_id, submitted_by' },
  { name: 'idx_v14_banquet_reports_reviewed_by', table: 'atithi_v14.banquet_reports', cols: 'tenant_id, reviewed_by' },
  { name: 'idx_v14_journal_entries_booking_id', table: 'atithi_v14.journal_entries', cols: 'tenant_id, booking_id' },
  { name: 'idx_v14_journal_entries_report_id', table: 'atithi_v14.journal_entries', cols: 'tenant_id, report_id' },
  { name: 'idx_v14_journal_entries_reverses_id', table: 'atithi_v14.journal_entries', cols: 'tenant_id, reverses_id' },
  { name: 'idx_v14_sponsor_budget_reservations_wallet_id', table: 'atithi_v14.sponsor_budget_reservations', cols: 'tenant_id, wallet_id' },
  { name: 'idx_v14_payout_reversals_payout_id', table: 'atithi_v14.payout_reversals', cols: 'tenant_id, payout_id' },

  // 004_-033d_ atithi_product_v1 schema
  { name: 'idx_fk_sessions_user_id', table: 'atithi_product_v1.sessions', cols: 'tenant_id, user_id' },
  { name: 'idx_fk_bookings_buyer_user_id', table: 'atithi_product_v1.bookings', cols: 'tenant_id, buyer_user_id' },
  { name: 'idx_fk_bookings_venue_config_id', table: 'atithi_product_v1.bookings', cols: 'tenant_id, venue_config_id' },
  { name: 'idx_fk_workers_user_id', table: 'atithi_product_v1.workers', cols: 'tenant_id, user_id' },
  { name: 'idx_fk_assignments_worker_id', table: 'atithi_product_v1.assignments', cols: 'tenant_id, worker_id' },
  { name: 'idx_fk_assignments_replaces_id', table: 'atithi_product_v1.assignments', cols: 'tenant_id, replaces_id' },
  { name: 'idx_fk_qr_grants_assignment_id', table: 'atithi_product_v1.qr_grants', cols: 'tenant_id, assignment_id' },
  { name: 'idx_fk_qr_grants_created_by', table: 'atithi_product_v1.qr_grants', cols: 'tenant_id, created_by' },
  { name: 'idx_fk_attendance_events_actor_id', table: 'atithi_product_v1.attendance_events', cols: 'tenant_id, actor_id' },
  { name: 'idx_fk_attendance_events_booking_id_assignment_id', table: 'atithi_product_v1.attendance_events', cols: 'tenant_id, booking_id, assignment_id' },
  { name: 'idx_fk_report_revisions_submitted_by', table: 'atithi_product_v1.report_revisions', cols: 'tenant_id, submitted_by' },
  { name: 'idx_fk_report_revisions_approved_by', table: 'atithi_product_v1.report_revisions', cols: 'tenant_id, approved_by' },
  { name: 'idx_fk_disputes_booking_id', table: 'atithi_product_v1.disputes', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_disputes_opened_by', table: 'atithi_product_v1.disputes', cols: 'tenant_id, opened_by' },
  { name: 'idx_fk_disputes_resolved_by', table: 'atithi_product_v1.disputes', cols: 'tenant_id, resolved_by' },
  { name: 'idx_fk_audit_events_actor_id', table: 'atithi_product_v1.audit_events', cols: 'tenant_id, actor_id' },
  { name: 'idx_fk_finance_shift_closes_closed_by_user_id', table: 'atithi_product_v1.finance_shift_closes', cols: 'tenant_id, closed_by_user_id' },
  { name: 'idx_fk_shift_quotes_booking_id', table: 'atithi_product_v1.shift_quotes', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_shift_quotes_agency_user_id', table: 'atithi_product_v1.shift_quotes', cols: 'tenant_id, agency_user_id' },
  { name: 'idx_fk_worker_shift_assignments_booking_id', table: 'atithi_product_v1.worker_shift_assignments', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_worker_shift_assignments_agency_user_id', table: 'atithi_product_v1.worker_shift_assignments', cols: 'tenant_id, agency_user_id' },
  { name: 'idx_fk_worker_shift_assignments_worker_user_id', table: 'atithi_product_v1.worker_shift_assignments', cols: 'tenant_id, worker_user_id' },
  { name: 'idx_fk_standby_claims_standby_pool_id', table: 'atithi_product_v1.standby_claims', cols: 'tenant_id, standby_pool_id' },
  { name: 'idx_fk_standby_claims_booking_id', table: 'atithi_product_v1.standby_claims', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_standby_claims_claimed_by_user_id', table: 'atithi_product_v1.standby_claims', cols: 'tenant_id, claimed_by_user_id' },
  { name: 'idx_fk_marketplace_audit_log_actor_user_id', table: 'atithi_product_v1.marketplace_audit_log', cols: 'tenant_id, actor_user_id' },
  { name: 'idx_fk_grievance_events_actor_user_id', table: 'atithi_product_v1.grievance_events', cols: 'tenant_id, actor_user_id' },
  { name: 'idx_fk_gst_invoices_booking_id', table: 'atithi_product_v1.gst_invoices', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_approved_ad_slots_sponsor_user_id', table: 'atithi_product_v1.approved_ad_slots', cols: 'tenant_id, sponsor_user_id' },
  { name: 'idx_fk_dpdp_request_outcomes_actor_user_id', table: 'atithi_product_v1.dpdp_request_outcomes', cols: 'tenant_id, actor_user_id' },
  { name: 'idx_fk_notification_outbox_recipient_user_id', table: 'atithi_product_v1.notification_outbox', cols: 'tenant_id, recipient_user_id' },
  { name: 'idx_fk_city_launch_configs_updated_by_user_id', table: 'atithi_product_v1.city_launch_configs', cols: 'tenant_id, updated_by_user_id' },
  { name: 'idx_fk_policy_approvals_maker_user_id', table: 'atithi_product_v1.policy_approvals', cols: 'tenant_id, maker_user_id' },
  { name: 'idx_fk_policy_approvals_checker_user_id', table: 'atithi_product_v1.policy_approvals', cols: 'tenant_id, checker_user_id' },
  { name: 'idx_fk_ops_resource_audit_actor_user_id', table: 'atithi_product_v1.ops_resource_audit', cols: 'tenant_id, actor_user_id' },
  { name: 'idx_fk_dispute_cases_booking_id', table: 'atithi_product_v1.dispute_cases', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_dispute_events_actor_user_id', table: 'atithi_product_v1.dispute_events', cols: 'tenant_id, actor_user_id' },
  { name: 'idx_fk_worker_appeals_booking_id', table: 'atithi_product_v1.worker_appeals', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_overtime_adjustments_requested_by_user_id', table: 'atithi_product_v1.overtime_adjustments', cols: 'tenant_id, requested_by_user_id' },
  { name: 'idx_fk_overtime_adjustments_approved_by_user_id', table: 'atithi_product_v1.overtime_adjustments', cols: 'tenant_id, approved_by_user_id' },
  { name: 'idx_fk_booking_corrections_requested_by_user_id', table: 'atithi_product_v1.booking_corrections', cols: 'tenant_id, requested_by_user_id' },
  { name: 'idx_fk_booking_corrections_decided_by_user_id', table: 'atithi_product_v1.booking_corrections', cols: 'tenant_id, decided_by_user_id' },
  { name: 'idx_fk_shift_swaps_released_assignment_id', table: 'atithi_product_v1.shift_swaps', cols: 'tenant_id, released_assignment_id' },
  { name: 'idx_fk_shift_swaps_replacement_assignment_id', table: 'atithi_product_v1.shift_swaps', cols: 'tenant_id, replacement_assignment_id' },
  { name: 'idx_fk_shift_swaps_initiated_by_user_id', table: 'atithi_product_v1.shift_swaps', cols: 'tenant_id, initiated_by_user_id' },
  { name: 'idx_fk_client_error_reports_actor_user_id', table: 'atithi_product_v1.client_error_reports', cols: 'tenant_id, actor_user_id' },
  { name: 'idx_fk_roster_blasts_created_by', table: 'atithi_product_v1.roster_blasts', cols: 'tenant_id, created_by' },
  { name: 'idx_fk_roster_blasts_shift_request_id', table: 'atithi_product_v1.roster_blasts', cols: 'tenant_id, shift_request_id' },
  { name: 'idx_fk_roster_blast_recipients_worker_id', table: 'atithi_product_v1.roster_blast_recipients', cols: 'tenant_id, worker_id' },
  { name: 'idx_fk_tenant_lifecycle_records_created_by', table: 'atithi_product_v1.tenant_lifecycle_records', cols: 'tenant_id, created_by' },
  { name: 'idx_fk_tenant_lifecycle_records_updated_by', table: 'atithi_product_v1.tenant_lifecycle_records', cols: 'tenant_id, updated_by' },
  { name: 'idx_fk_tenant_feature_flags_requested_by', table: 'atithi_product_v1.tenant_feature_flags', cols: 'tenant_id, requested_by' },
  { name: 'idx_fk_tenant_feature_flags_approved_by', table: 'atithi_product_v1.tenant_feature_flags', cols: 'tenant_id, approved_by' },
  { name: 'idx_fk_admin_control_audit_log_actor_user_id', table: 'atithi_product_v1.admin_control_audit_log', cols: 'tenant_id, actor_user_id' },
  { name: 'idx_fk_booking_team_leads_worker_id', table: 'atithi_product_v1.booking_team_leads', cols: 'tenant_id, worker_id' },
  { name: 'idx_fk_booking_team_leads_assigned_by_user_id', table: 'atithi_product_v1.booking_team_leads', cols: 'tenant_id, assigned_by_user_id' },
  { name: 'idx_fk_team_lead_attestations_booking_id', table: 'atithi_product_v1.team_lead_attestations', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_cookie_sessions_user_id', table: 'atithi_product_v1.cookie_sessions', cols: 'tenant_id, user_id' },
  { name: 'idx_fk_admin_step_up_grants_user_id', table: 'atithi_product_v1.admin_step_up_grants', cols: 'tenant_id, user_id' },
  { name: 'idx_fk_admin_step_up_grants_session_digest', table: 'atithi_product_v1.admin_step_up_grants', cols: 'tenant_id, session_digest' },
  { name: 'idx_fk_agency_compliance_doc_reviews_reviewer_user_id', table: 'atithi_product_v1.agency_compliance_doc_reviews', cols: 'tenant_id, reviewer_user_id' },
  { name: 'idx_fk_agency_compliance_docs_submitted_by_user_id', table: 'atithi_product_v1.agency_compliance_docs', cols: 'tenant_id, submitted_by_user_id' },
  { name: 'idx_fk_worker_swap_requests_original_assignment_id', table: 'atithi_product_v1.worker_swap_requests', cols: 'tenant_id, original_assignment_id' },
  { name: 'idx_fk_worker_swap_requests_booking_id_original_assignment_id', table: 'atithi_product_v1.worker_swap_requests', cols: 'tenant_id, booking_id, original_assignment_id' },
  { name: 'idx_fk_worker_swap_requests_standby_claim_id', table: 'atithi_product_v1.worker_swap_requests', cols: 'tenant_id, standby_claim_id' },
  { name: 'idx_fk_worker_swap_requests_replacement_assignment_id', table: 'atithi_product_v1.worker_swap_requests', cols: 'tenant_id, replacement_assignment_id' },
  { name: 'idx_fk_wrk_swap_req_booking_id_repl_asg', table: 'atithi_product_v1.worker_swap_requests', cols: 'tenant_id, booking_id, replacement_assignment_id' },
  { name: 'idx_fk_worker_swap_requests_requested_by_user_id', table: 'atithi_product_v1.worker_swap_requests', cols: 'tenant_id, requested_by_user_id' },
  { name: 'idx_fk_worker_swap_requests_decided_by_user_id', table: 'atithi_product_v1.worker_swap_requests', cols: 'tenant_id, decided_by_user_id' },
  { name: 'idx_fk_agency_standby_pool_worker_id', table: 'atithi_product_v1.agency_standby_pool', cols: 'tenant_id, worker_id' },
  { name: 'idx_fk_unified_approval_decisions_maker_user_id', table: 'atithi_product_v1.unified_approval_decisions', cols: 'tenant_id, maker_user_id' },
  { name: 'idx_fk_unified_approval_decisions_checker_user_id', table: 'atithi_product_v1.unified_approval_decisions', cols: 'tenant_id, checker_user_id' },
  { name: 'idx_fk_safety_case_events_incident_id', table: 'atithi_product_v1.safety_case_events', cols: 'tenant_id, incident_id' },
  { name: 'idx_fk_safety_case_events_sos_id', table: 'atithi_product_v1.safety_case_events', cols: 'tenant_id, sos_id' },
  { name: 'idx_fk_safety_case_events_appeal_id', table: 'atithi_product_v1.safety_case_events', cols: 'tenant_id, appeal_id' },
  { name: 'idx_fk_safety_case_events_proposal_event_id', table: 'atithi_product_v1.safety_case_events', cols: 'tenant_id, proposal_event_id' },
  { name: 'idx_fk_safety_case_events_actor_user_id', table: 'atithi_product_v1.safety_case_events', cols: 'tenant_id, actor_user_id' },
  { name: 'idx_fk_safety_case_events_proposer_user_id', table: 'atithi_product_v1.safety_case_events', cols: 'tenant_id, proposer_user_id' },
  { name: 'idx_fk_standby_callout_batches_original_assignment_id', table: 'atithi_product_v1.standby_callout_batches', cols: 'tenant_id, original_assignment_id' },
  { name: 'idx_fk_standby_callout_batches_initiated_by_user_id', table: 'atithi_product_v1.standby_callout_batches', cols: 'tenant_id, initiated_by_user_id' },
  { name: 'idx_fk_standby_callout_offers_booking_id', table: 'atithi_product_v1.standby_callout_offers', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_standby_callout_offers_standby_pool_id', table: 'atithi_product_v1.standby_callout_offers', cols: 'tenant_id, standby_pool_id' },
  { name: 'idx_fk_standby_callout_offers_worker_id', table: 'atithi_product_v1.standby_callout_offers', cols: 'tenant_id, worker_id' },
  { name: 'idx_fk_standby_callout_offers_standby_claim_id', table: 'atithi_product_v1.standby_callout_offers', cols: 'tenant_id, standby_claim_id' },
  { name: 'idx_fk_standby_callout_events_offer_id', table: 'atithi_product_v1.standby_callout_events', cols: 'tenant_id, offer_id' },
  { name: 'idx_fk_standby_callout_events_actor_user_id', table: 'atithi_product_v1.standby_callout_events', cols: 'tenant_id, actor_user_id' },
  { name: 'idx_fk_reliability_signal_events_booking_id', table: 'atithi_product_v1.reliability_signal_events', cols: 'tenant_id, booking_id' },
  { name: 'idx_fk_reliability_signal_events_assignment_id', table: 'atithi_product_v1.reliability_signal_events', cols: 'tenant_id, assignment_id' },
  { name: 'idx_fk_reliability_signal_events_callout_batch_id', table: 'atithi_product_v1.reliability_signal_events', cols: 'tenant_id, callout_batch_id' },
  { name: 'idx_fk_reliability_signal_events_callout_offer_id', table: 'atithi_product_v1.reliability_signal_events', cols: 'tenant_id, callout_offer_id' },
  { name: 'idx_fk_reliability_signal_events_actor_user_id', table: 'atithi_product_v1.reliability_signal_events', cols: 'tenant_id, actor_user_id' },

  // 034_-038_ guarded downstream governance/finance/export tables
  { name: 'idx_fk_finance_control_proposals_maker_user_id', table: 'atithi_product_v1.finance_control_proposals', cols: 'tenant_id, maker_user_id' },
  { name: 'idx_fk_finance_tds_entries_proposal_id', table: 'atithi_product_v1.finance_tds_entries', cols: 'tenant_id, proposal_id' },
  { name: 'idx_fk_report_export_jobs_requested_by_user_id', table: 'atithi_product_v1.report_export_jobs', cols: 'tenant_id, requested_by_user_id' },
  { name: 'idx_fk_ext038_governance_proposals_maker_user_id', table: 'atithi_product_v1.ext038_governance_proposals', cols: 'tenant_id, maker_user_id' },
  { name: 'idx_fk_ext038_governance_decisions_proposal_id', table: 'atithi_product_v1.ext038_governance_decisions', cols: 'tenant_id, proposal_id' },
  // 033w canonical effects (created after the first 033e pass; covered by the post-033w 033e re-apply)
  { name: 'idx_wave_c_canonical_effects_tenant_audit_seq', table: 'atithi_product_v1.wave_c_canonical_effects', cols: 'tenant_id, audit_seq' },
];

test('[PACK-B4-01] Migration 033e is idempotent, double-apply safe (to_regclass + CREATE INDEX IF NOT EXISTS), and zero destructive DDL/PII', () => {
  assert.equal(fs.existsSync(MIGRATION_033E_PATH), true, 'Missing db/migrations/033e_v4_fk_indexes.sql');
  const rawSql = fs.readFileSync(MIGRATION_033E_PATH, 'utf8');
  const sql = stripSqlComments(rawSql);

  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*DO\s+\$\$/m);
  assert.match(sql, /\$\$\s*;\s*COMMIT;\s*$/m);

  // Zero destructive SQL statements anywhere in file
  assert.equal(/\bDROP\b/i.test(rawSql), false, '033e must contain zero DROP tokens');
  assert.equal(/\bTRUNCATE\b/i.test(rawSql), false, '033e must contain zero TRUNCATE tokens');
  assert.equal(/\bDELETE\b/i.test(rawSql), false, '033e must contain zero DELETE tokens');
  assert.equal(/\bALTER\s+TABLE\b/i.test(sql), false, '033e must not alter table definitions');
  assert.equal(/\bREVOKE\b/i.test(sql), false, '033e must not revoke privileges');

  // Zero raw PII indicators
  assert.equal(
    /@[a-z0-9.-]+\.[a-z]{2,}|\+91[0-9]{8,}|aadhaar|pan_number|password_hash/i.test(rawSql),
    false,
    '033e must contain zero raw PII'
  );

  // Every EXECUTE / CREATE INDEX must be IF NOT EXISTS inside matching to_regclass guard
  const allCreateIndexCalls = rawSql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX/gi) ?? [];
  const parsedStatements = parse033eStatements(rawSql);
  assert.equal(
    parsedStatements.length,
    allCreateIndexCalls.length,
    `Every CREATE INDEX (${allCreateIndexCalls.length}) must use EXECUTE 'CREATE INDEX IF NOT EXISTS ...' inside a to_regclass(...) guard (${parsedStatements.length})`
  );

  for (const stmt of parsedStatements) {
    assert.equal(
      stmt.guardTable,
      stmt.targetTable,
      `to_regclass('${stmt.guardTable}') must match target table '${stmt.targetTable}'`
    );
  }
});

test('[PACK-B4-02] Every named FK index is present, schema-qualified, <= 63 chars, globally unique, and covers 034_-038_ guards', () => {
  const rawSql = fs.readFileSync(MIGRATION_033E_PATH, 'utf8');
  const parsedStatements = parse033eStatements(rawSql);
  const { existingIndexNames } = parsePre033eCatalog();

  assert.equal(
    parsedStatements.length,
    EXPECTED_NAMED_INDEXES.length,
    `Expected ${EXPECTED_NAMED_INDEXES.length} guarded FK index statements, got ${parsedStatements.length}`
  );

  const byName = new Map(parsedStatements.map((s) => [s.indexName, s]));
  const seenTargetKeys = new Set<string>();

  for (const expected of EXPECTED_NAMED_INDEXES) {
    assert.ok(
      expected.name.length <= 63,
      `Index name ${expected.name} exceeds PG 63-byte NAMEDATALEN limit (${expected.name.length})`
    );
    assert.equal(
      existingIndexNames.has(expected.name),
      false,
      `Index name ${expected.name} collides with existing pre-033e index`
    );

    const found = byName.get(expected.name);
    assert.ok(found, `Missing expected guarded index: ${expected.name}`);
    assert.equal(found.targetTable, expected.table, `Table mismatch for ${expected.name}`);
    assert.equal(
      found.cols.join(', '),
      expected.cols,
      `Column list mismatch for ${expected.name}`
    );

    const targetKey = `${found.targetTable}|${found.cols.join(',')}`;
    assert.equal(seenTargetKeys.has(targetKey), false, `Duplicate FK index target ${targetKey}`);
    seenTargetKeys.add(targetKey);
  }
});

test('[PACK-B4-03] Dynamic audit across 001_-033d_ proves 100% of child-side FKs have full leading-column index coverage after 033e + 033f', () => {
  const raw033eSql = fs.readFileSync(MIGRATION_033E_PATH, 'utf8');
  const raw033fSql = fs.readFileSync(MIGRATION_033F_PATH, 'utf8');
  const added033eIndexes = parse033eStatements(raw033eSql);
  const added033fIndexes = parse033fStatements(raw033fSql);
  const { fks, fullIndexes } = parsePre033eCatalog({ include033f: false });

  const combinedIndexes: ParsedIndexDef[] = [
    ...fullIndexes,
    ...added033eIndexes.map((a) => ({
      file: '033e_v4_fk_indexes.sql',
      table: a.targetTable,
      cols: a.cols,
      name: a.indexName,
    })),
    ...added033fIndexes.map((a) => ({
      file: '033f_v4_remaining_fk_indexes.sql',
      table: a.targetTable,
      cols: a.cols,
      name: a.indexName,
    })),
  ];

  const uncovered: ParsedFkDef[] = [];
  for (const fk of fks) {
    const covered = combinedIndexes.some(
      (ix) =>
        ix.table === fk.table &&
        ix.cols.length >= fk.cols.length &&
        fk.cols.every((col, idx) => ix.cols[idx] === col)
    );
    if (!covered) uncovered.push(fk);
  }

  assert.equal(
    uncovered.length,
    0,
    `Uncovered child-side FKs remain after 033e + 033f: ${uncovered
      .map((u) => `${u.file}:${u.table}(${u.cols.join(', ')})`)
      .join('; ')}`
  );
  assert.ok(fks.length > 0, 'Audit must scan actual FKs across db/migrations/001_-033d_');
  assert.ok(
    added033fIndexes.length >= 21,
    `Expected 033f guarded indexes to be included in audit, got ${added033fIndexes.length}`
  );
});

test('[PACK-B7-01] Migration 033f adds all 10 composite & governance FK indexes with to_regclass + column-existence guards, <= 63 chars, and double-apply idempotency', () => {
  assert.equal(
    fs.existsSync(MIGRATION_033F_PATH),
    true,
    'Missing db/migrations/033f_v4_remaining_fk_indexes.sql'
  );
  const rawSql = fs.readFileSync(MIGRATION_033F_PATH, 'utf8');
  const sql = stripSqlComments(rawSql);
  const parsed = parse033fStatements(rawSql);

  // Zero destructive statements anywhere in 033f
  assert.equal(/\bDROP\b/i.test(rawSql), false, '033f must contain zero DROP tokens');
  assert.equal(/\bTRUNCATE\b/i.test(rawSql), false, '033f must contain zero TRUNCATE tokens');
  assert.equal(/\bDELETE\b/i.test(rawSql), false, '033f must contain zero DELETE tokens');
  assert.equal(/\bALTER\s+TABLE\b/i.test(sql), false, '033f must not alter table definitions');

  const expectedPackB7CompositeAndGovFks: ReadonlyArray<{
    table: string;
    cols: string;
  }> = [
    { table: 'atithi_product_v1.standby_callout_offers', cols: 'tenant_id, batch_id, booking_id' },
    { table: 'atithi_product_v1.standby_callout_offers', cols: 'tenant_id, standby_pool_id, worker_id' },
    { table: 'atithi_product_v1.standby_callout_offers', cols: 'tenant_id, standby_claim_id, booking_id, standby_pool_id' },
    { table: 'atithi_product_v1.standby_callout_events', cols: 'tenant_id, offer_id, batch_id' },
    { table: 'atithi_product_v1.reliability_signal_events', cols: 'tenant_id, callout_offer_id, callout_batch_id, worker_id' },
    { table: 'atithi_product_v1.reliability_signal_events', cols: 'tenant_id, assignment_id, worker_id' },
    { table: 'atithi_product_v1.governance_setting_proposals', cols: 'tenant_id, proposer_user_id' },
    { table: 'atithi_product_v1.governance_evidence_events', cols: 'tenant_id, proposal_id' },
    { table: 'atithi_product_v1.governance_evidence_events', cols: 'tenant_id, proposer_user_id' },
    { table: 'atithi_product_v1.governance_evidence_events', cols: 'tenant_id, actor_user_id' },
  ];

  for (const stmt of parsed) {
    assert.ok(stmt.indexName.startsWith('idx_fk033f_'), `Unexpected prefix: ${stmt.indexName}`);
    assert.ok(
      stmt.indexName.length <= 63,
      `${stmt.indexName} exceeds PG 63-byte NAMEDATALEN limit (${stmt.indexName.length})`
    );
    assert.equal(
      stmt.guardTable,
      stmt.targetTable,
      `to_regclass('${stmt.guardTable}') must match '${stmt.targetTable}'`
    );
  }

  for (const exp of expectedPackB7CompositeAndGovFks) {
    const match = parsed.find(
      (p) => p.targetTable === exp.table && p.cols.join(', ') === exp.cols
    );
    assert.ok(match, `Missing guarded 033f FK index on ${exp.table} (${exp.cols})`);
    assert.ok(
      sql.includes(`to_regclass('${exp.table}') IS NOT NULL`),
      `Missing to_regclass guard for ${exp.table}`
    );
    assert.ok(
      sql.includes(`table_name = '${exp.table.split('.')[1]}'`),
      `Missing information_schema.columns check for ${exp.table}`
    );
  }
});
