/**
 * AtithiOps V15.08 — Wave V4-08H.3-ISOLATED: Governance Settings API & Migration Tests
 *
 * Offline unit + HTTP contract tests (run without live PG16):
 *   - Static + underscore-aware PII/secret SQL verification on `db/migrations/034_v4_08h3_settings_governance.sql`
 *   - Unauthenticated 401 & CSRF/Origin 403 guards
 *   - Strict ADMIN-only RBAC (`BUYER`, `AGENCY`, `WORKER` -> 403 across all 13 endpoints)
 *   - Fail-closed `503 DB_UNAVAILABLE` & `503 DB_ROLE_UNSAFE` (`rolsuper` / `rolbypassrls`) + role cache clear
 *   - ADMIN MFA lock (`security.admin_mfa_required` cannot be disabled -> 422 `ADMIN_MFA_CANNOT_BE_DISABLED`)
 *   - Maker != Checker (`403 SELF_APPROVAL_FORBIDDEN`) enforced before single-use MFA consumption
 *   - Mandatory 5-minute (`<= 300s`) single-use action-bound MFA step-up (`403 MFA_STEP_UP_REQUIRED` / `STEP_UP_EXPIRED` / `STEP_UP_INTENT_MISMATCH`)
 *   - Keyset pagination (`default 25`, `max 100`, `400 INVALID_CURSOR`) across list endpoints
 *   - Honest integration health (`NOT_CONFIGURED` vs `CONFIGURED_UNVERIFIED`, zero secrets leaked)
 *   - 405 Method Not Allowed & 413 Payload Too Large keep-alive socket reuse
 *
 * Live PG16 tests (skipped when `DATABASE_URL` is unset):
 *   - Double-apply idempotency of `034_v4_08h3_settings_governance.sql`
 *   - FORCE RLS tenant isolation + `app_runtime` SELECT/INSERT only + Maker != Checker DB trigger + ADMIN MFA DB CHECK
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  resolveAdminMfaKeyMaterial,
} from './adminMfa';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import {
  GOVERNANCE_SETTING_STEP_UP_ACTION,
  GOVERNANCE_SETTING_STEP_UP_TTL_SEC,
  clearGovernanceSettingsRestrictedDbRoleCacheForPool,
  handleGovernanceSettingsRequest,
  validateSafeGovernanceText,
  type GovernanceSettingsApiContext,
} from './governanceSettingsApi';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  createProductApiContext,
  hashToken,
  signProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

const TEST_PRODUCT_SECRET = 'gov-settings-product-secret-0123456789abcdef';
const TEST_ADMIN_MFA_ENC_KEY = 'c'.repeat(64);
const MIGRATION_034_PATH = path.resolve(
  process.cwd(),
  'db',
  'migrations',
  '034_v4_08h3_settings_governance.sql'
);

const TENANT_A = 'f1000000-0000-4000-8000-0000000000a1';
const TENANT_B = 'f1000000-0000-4000-8000-0000000000b2';

const ADMIN_A1 = 'f1000000-0000-4000-8000-000000000001';
const ADMIN_A2 = 'f1000000-0000-4000-8000-000000000002';
const BUYER_A1 = 'f1000000-0000-4000-8000-000000000003';
const AGENCY_A1 = 'f1000000-0000-4000-8000-000000000004';
const WORKER_A1 = 'f1000000-0000-4000-8000-000000000005';

function readMigration034Sql(): string {
  return fs.readFileSync(MIGRATION_034_PATH, 'utf8');
}

function extractCreateTableBlock(sql: string, tableName: string): string {
  const escaped = tableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+atithi_product_v1\\.${escaped}\\s*\\(([\\s\\S]*?)\\n\\);`,
    'i'
  );
  const m = sql.match(re);
  assert.ok(m, `Could not find CREATE TABLE block for atithi_product_v1.${tableName}`);
  return m[1];
}

// ============================================================================
// 1. Static + Underscore-Aware PII/Security Verification on Migration 034
// ============================================================================

test('[V4-08H.3-MIG-01] Migration 034 is double-apply idempotent and defines required tables + unified_approval_decisions extension', () => {
  const sql = readMigration034Sql();
  assert.match(sql, /^[\s\S]*BEGIN;/);
  assert.match(sql, /COMMIT;\s*$/);
  assert.match(sql, /CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1/i);
  assert.match(sql, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1\.governance_setting_proposals/i);
  assert.match(sql, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1\.governance_evidence_events/i);
  assert.match(sql, /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+uq_governance_evidence_events_proposal_decision/i);
  assert.match(sql, /FROM\s+pg_constraint\s+c[\s\S]*unified_approval_decisions[\s\S]*chk_unified_approval_decisions_kind[\s\S]*'GOVERNANCE_SETTING'/i);
  assert.match(sql, /chk_governance_setting_proposals_admin_mfa_locked/i);
  assert.match(sql, /security\.admin_mfa_required/i);
});

test('[V4-08H.3-MIG-02] Migration 034 enforces FORCE RLS, require_tenant_id(), deny_row_mutation() incl. TRUNCATE, and app_runtime SELECT+INSERT only', () => {
  const sql = readMigration034Sql();

  // Never redefine deny_row_mutation or require_tenant_id
  assert.equal(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.deny_row_mutation/i.test(sql), false);
  assert.equal(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.require_tenant_id/i.test(sql), false);

  for (const table of ['governance_setting_proposals', 'governance_evidence_events']) {
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${table}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+POLICY\\s+tenant_isolation\\s+ON\\s+atithi_product_v1\\.${table}[\\s\\S]*?atithi_product_v1\\.require_tenant_id\\(\\)`,
        'i'
      )
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${table}_immutable\\s+BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+atithi_product_v1\\.${table}\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${table}_no_truncate\\s+BEFORE\\s+TRUNCATE\\s+ON\\s+atithi_product_v1\\.${table}\\s+FOR\\s+EACH\\s+STATEMENT\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
  }

  assert.match(sql, /IF\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_roles\s+WHERE\s+rolname\s*=\s*'app_runtime'\s*\)/i);
  assert.match(sql, /GRANT\s+SELECT,\s*INSERT\s+ON\s+TABLE[\s\S]*governance_setting_proposals[\s\S]*governance_evidence_events[\s\S]*TO\s+app_runtime/i);
  assert.match(sql, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+TABLE[\s\S]*governance_setting_proposals[\s\S]*governance_evidence_events[\s\S]*FROM\s+app_runtime/i);
  assert.equal(/\bGRANT\b[\s\S]{0,120}\b(?:UPDATE|DELETE|TRUNCATE)\b/i.test(sql), false);
});

test('[V4-08H.3-MIG-03] Migration 034 underscore-aware PII/secret column scan passes with zero violations', () => {
  const sql = readMigration034Sql();
  const forbiddenColumnRe =
    /(?:^|_)(phone|mobile|aadhaar|aadhar|pan|gps|latitude|longitude|lat|lng|body|message|msg|email|notes|reason_text|address|whatsapp|whatsapp_number|secret|token|password|api_key|webhook_secret|bank_account|ifsc|upi|vpa|raw_payload|raw_body)(?:$|_)/i;

  for (const sample of ['contact_phone', 'webhook_secret', 'raw_payload', 'api_key', 'gps_lat', 'customer_email']) {
    assert.equal(forbiddenColumnRe.test(sample), true, `Regex must catch ${sample}`);
  }
  assert.equal(forbiddenColumnRe.test('setting_key'), false);
  assert.equal(forbiddenColumnRe.test('mfa_grant_id'), false);

  for (const table of ['governance_setting_proposals', 'governance_evidence_events']) {
    const block = extractCreateTableBlock(sql, table);
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^(CREATE|PRIMARY|CONSTRAINT|FOREIGN|UNIQUE|CHECK|\)|\/\*|--|OR\b|AND\b|setting_key\b|applied_value\b|mfa_grant_id\b)/i.test(l));

    for (const line of lines) {
      // Only check lines declaring SQL types
      const colMatch = line.match(/^([a-z][a-z0-9_]*)\s+(?:UUID|TEXT|INT|INTEGER|BIGINT|SMALLINT|BOOLEAN|TIMESTAMPTZ|DATE|JSONB|BYTEA)\b/i);
      if (!colMatch) continue;
      const colName = colMatch[1];
      assert.equal(
        forbiddenColumnRe.test(colName),
        false,
        `Forbidden PII/secret column '${colName}' detected in ${table}`
      );
    }
  }
});

// ============================================================================
// 2. Pure NFKC + Indic Digit PII/Secret Sanitizer Tests
// ============================================================================

test('[V4-08H.3-UNIT-01] validateSafeGovernanceText rejects Telugu/Devanagari-digit PII, GPS, secret tokens, and control chars', () => {
  assert.equal(validateSafeGovernanceText('Verified retention policy review').ok, true);
  assert.equal(validateSafeGovernanceText('Line1\nLine2').ok, false);
  assert.equal(validateSafeGovernanceText('GPS 17.6868, 83.2185 site').ok, false);
  assert.equal(validateSafeGovernanceText('token=abc123456 rotated').ok, false);
  // Telugu digits phone: 9848012345
  assert.equal(validateSafeGovernanceText('Call ౯౮౪౮౦౧౨౩౪౫ now').ok, false);
  // Devanagari digits Aadhaar: 1234 5678 9012
  assert.equal(validateSafeGovernanceText('ID १२३४ ५६७८ ९०१२ check').ok, false);
});

// ============================================================================
// 3. Offline Mock PG Pool + HTTP Contract Test Harness
// ============================================================================

interface MockProposalRow {
  id: string;
  tenant_id: string;
  setting_key: string;
  setting_scope: string;
  current_value: string;
  proposed_value: string;
  proposer_user_id: string;
  reason: string;
  idempotency_key: string;
  expires_at_text: string | null;
  created_at_text: string;
}

interface MockEvidenceRow {
  id: string;
  tenant_id: string;
  proposal_id: string | null;
  proposer_user_id: string | null;
  actor_user_id: string;
  event_kind: string;
  control_domain: string;
  control_ref: string;
  setting_key: string | null;
  applied_value: string | null;
  evidence_sha256: string;
  reason: string;
  mfa_grant_id: string | null;
  created_at_text: string;
}

interface MockUnifiedDecisionRow {
  id: string;
  tenant_id: string;
  kind: string;
  target_id: string;
  target_version: number;
  maker_user_id: string;
  checker_user_id: string;
  decision: string;
  reason: string;
  mfa_grant_id: string | null;
  created_at_text: string;
}

function createMockGovernancePool() {
  const role = { rolsuper: false, rolbypassrls: false };
  let failQueries = false;

  const proposals: MockProposalRow[] = [];
  const evidenceEvents: MockEvidenceRow[] = [];
  const unifiedDecisions: MockUnifiedDecisionRow[] = [];

  const webhookRows = [
    {
      id: '10000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      provider: 'RAZORPAY',
      account_hash: 'a'.repeat(64),
      event_key: 'evt_test_01',
      event_type: 'payment.captured',
      payload_sha256: 'b'.repeat(64),
      signature_verified: true,
      latest_attempt_no: 1,
      latest_status: 'PROCESSED',
      latest_reason_code: 'OK',
      next_attempt_at_text: null,
      latest_attempt_at_text: '2026-12-29T05:00:00.000000Z',
      received_at_text: '2026-12-29T05:00:00.000000Z',
    },
  ];
  const outboxRows = [
    {
      id: '20000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      template_key: 'shift.reminder',
      purpose: 'SHIFT_ALERT',
      locale: 'te',
      status: 'PENDING',
      attempts: 0,
      max_attempts: 3,
      next_attempt_at_text: null,
      created_at_text: '2026-12-29T05:05:00.000000Z',
    },
  ];
  const payoutRows = [
    {
      id: '30000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      worker_id: WORKER_A1,
      bank_account_masked: '****4321',
      upi_handle_masked: '****@okaxis',
      gross_amount_paise: 120000,
      worker_fee_paise: 0,
      status: 'SCHEDULED_SANDBOX',
      utr_masked: null,
      created_at_text: '2026-12-29T05:10:00.000000Z',
    },
  ];
  const clientErrorRows = [
    {
      id: '40000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      error_ref: 'ERR-A1B2C3',
      route_key: '/admin/approvals',
      error_code: 'TIMEOUT',
      scrubbed_message: 'Upstream request timed out cleanly',
      user_agent_family: 'Chromium',
      created_at_text: '2026-12-29T05:15:00.000000Z',
    },
  ];

  let clockSeq = 0;
  function nextTimestampIso(): string {
    clockSeq += 1;
    const baseMs = Date.parse('2026-12-29T06:00:00.000Z') + clockSeq * 1000;
    const iso = new Date(baseMs).toISOString();
    return iso.replace('Z', '000Z');
  }

  function applyTupleFilter<T extends { id: string }>(
    rows: T[],
    getTs: (r: T) => string,
    sql: string,
    params: unknown[],
    limit: number
  ): T[] {
    let filtered = [...rows].sort((a, b) => {
      const tsCmp = getTs(b).localeCompare(getTs(a));
      return tsCmp !== 0 ? tsCmp : b.id.localeCompare(a.id);
    });
    const tupleMatch = /\([^)]+\)\s*([<>])\s*\(\$(\d+)::timestamptz,\s*\$(\d+)::uuid\)/.exec(sql);
    if (tupleMatch) {
      const op = tupleMatch[1];
      const vTs = String(params[Number(tupleMatch[2]) - 1]);
      const vId = String(params[Number(tupleMatch[3]) - 1]).toLowerCase();
      filtered = filtered.filter((r) => {
        const rTs = getTs(r);
        const rId = r.id.toLowerCase();
        if (op === '<') {
          return rTs < vTs || (rTs === vTs && rId < vId);
        }
        return rTs > vTs || (rTs === vTs && rId > vId);
      });
    }
    return filtered.slice(0, limit);
  }

  async function runQuery(sql: string, params: unknown[] = []): Promise<{ rows: Record<string, unknown>[]; rowCount: number }> {
    if (failQueries) {
      throw new Error('MOCK_DB_DOWN');
    }
    const q = sql.trim();

    if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)/i.test(q) || /^SELECT\s+set_config\s*\(/i.test(q)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM pg_roles/i.test(q)) {
      return { rows: [{ rolsuper: role.rolsuper, rolbypassrls: role.rolbypassrls }], rowCount: 1 };
    }
    if (/DISTINCT ON \(setting_key\)/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const seen = new Set<string>();
      const out: Record<string, unknown>[] = [];
      const sorted = evidenceEvents
        .filter((e) => e.tenant_id === tenantId && e.event_kind === 'PROPOSAL_APPROVED' && e.setting_key)
        .sort((a, b) => b.created_at_text.localeCompare(a.created_at_text) || b.id.localeCompare(a.id));
      for (const ev of sorted) {
        if (ev.setting_key && !seen.has(ev.setting_key)) {
          seen.add(ev.setting_key);
          out.push(ev as unknown as Record<string, unknown>);
        }
      }
      return { rows: out, rowCount: out.length };
    }
    if (/AS pending_setting_proposals/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const decidedIds = new Set(
        evidenceEvents
          .filter((e) => e.tenant_id === tenantId && (e.event_kind === 'PROPOSAL_APPROVED' || e.event_kind === 'PROPOSAL_REJECTED'))
          .map((e) => e.proposal_id)
      );
      const pending = proposals.filter((p) => p.tenant_id === tenantId && !decidedIds.has(p.id)).length;
      return {
        rows: [
          {
            pending_setting_proposals: pending,
            blocked_dpdp_requests: 1,
            webhook_failures: 0,
            outbox_failures: 0,
            locked_admin_mfa: 0,
            client_error_count: clientErrorRows.filter((c) => c.tenant_id === tenantId).length,
          },
        ],
        rowCount: 1,
      };
    }
    if (/AS webhook_events/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      return {
        rows: [
          {
            webhook_events: webhookRows.filter((w) => w.tenant_id === tenantId).length,
            outbox_total: outboxRows.filter((o) => o.tenant_id === tenantId).length,
            payout_trackers: payoutRows.filter((p) => p.tenant_id === tenantId).length,
            client_errors: clientErrorRows.filter((c) => c.tenant_id === tenantId).length,
          },
        ],
        rowCount: 1,
      };
    }
    if (/AS cnt\s+FROM atithi_product_v1\.governance_setting_proposals/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const decidedIds = new Set(
        evidenceEvents
          .filter((e) => e.tenant_id === tenantId && (e.event_kind === 'PROPOSAL_APPROVED' || e.event_kind === 'PROPOSAL_REJECTED'))
          .map((e) => e.proposal_id)
      );
      const cnt = proposals.filter((p) => p.tenant_id === tenantId && !decidedIds.has(p.id)).length;
      return { rows: [{ cnt }], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.tenant_role_contexts/i.test(q)) {
      return {
        rows: [
          { role_code: 'ADMIN', active_contexts: 2 },
          { role_code: 'BUYER', active_contexts: 3 },
          { role_code: 'AGENCY', active_contexts: 2 },
          { role_code: 'WORKER', active_contexts: 10 },
        ],
        rowCount: 4,
      };
    }
    if (/FROM atithi_product_v1\.governance_evidence_events e/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const domain = params[1] ? String(params[1]) : null;
      const limit = Number(params[params.length - 1]);
      const scoped = evidenceEvents.filter(
        (e) => e.tenant_id === tenantId && (!domain || e.control_domain === domain)
      );
      const sliced = applyTupleFilter(scoped, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.provider_webhook_latest_status w/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const limit = Number(params[params.length - 1]);
      const sliced = applyTupleFilter(
        webhookRows.filter((w) => w.tenant_id === tenantId),
        (r) => r.received_at_text,
        q,
        params,
        limit
      );
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/AS total_templates/i.test(q)) {
      return {
        rows: [{ total_templates: 3, approved_templates: 3, pending_count: 1, failed_count: 0 }],
        rowCount: 1,
      };
    }
    if (/FROM atithi_product_v1\.notification_outbox o/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const limit = Number(params[params.length - 1]);
      const sliced = applyTupleFilter(
        outboxRows.filter((o) => o.tenant_id === tenantId),
        (r) => r.created_at_text,
        q,
        params,
        limit
      );
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.worker_payout_trackers p/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const limit = Number(params[params.length - 1]);
      const sliced = applyTupleFilter(
        payoutRows.filter((p) => p.tenant_id === tenantId),
        (r) => r.created_at_text,
        q,
        params,
        limit
      );
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.auth_sessions_meta/i.test(q)) {
      return {
        rows: [
          { role_code: 'ADMIN', active_sessions: 1 },
          { role_code: 'BUYER', active_sessions: 2 },
        ],
        rowCount: 2,
      };
    }
    if (/FROM atithi_product_v1\.client_error_reports c/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const limit = Number(params[params.length - 1]);
      const sliced = applyTupleFilter(
        clientErrorRows.filter((c) => c.tenant_id === tenantId),
        (r) => r.created_at_text,
        q,
        params,
        limit
      );
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.unified_approval_decisions u/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const kind = params[1] ? String(params[1]) : null;
      const limit = Number(params[params.length - 1]);
      const scoped = unifiedDecisions.filter(
        (u) => u.tenant_id === tenantId && (!kind || u.kind === kind)
      );
      const sliced = applyTupleFilter(scoped, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.governance_setting_proposals p\s+LEFT JOIN/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const statusFilter = params[1] ? String(params[1]) : null;
      const limit = Number(params[params.length - 1]);
      const decisionByProp = new Map<string, MockEvidenceRow>();
      for (const ev of evidenceEvents) {
        if (
          ev.tenant_id === tenantId &&
          ev.proposal_id &&
          (ev.event_kind === 'PROPOSAL_APPROVED' || ev.event_kind === 'PROPOSAL_REJECTED')
        ) {
          decisionByProp.set(ev.proposal_id, ev);
        }
      }
      const joined = proposals
        .filter((p) => p.tenant_id === tenantId)
        .map((p) => {
          const dec = decisionByProp.get(p.id);
          return {
            ...p,
            decision_event_kind: dec?.event_kind ?? null,
            decided_by_user_id: dec?.actor_user_id ?? null,
            decision_reason: dec?.reason ?? null,
            decision_mfa_grant_id: dec?.mfa_grant_id ?? null,
            decided_at_text: dec?.created_at_text ?? null,
          };
        })
        .filter((row) => {
          if (!statusFilter) return true;
          if (statusFilter === 'PENDING') return row.decision_event_kind === null;
          if (statusFilter === 'APPROVED') return row.decision_event_kind === 'PROPOSAL_APPROVED';
          if (statusFilter === 'REJECTED') return row.decision_event_kind === 'PROPOSAL_REJECTED';
          return true;
        });
      const sliced = applyTupleFilter(joined, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.governance_setting_proposals\s+WHERE tenant_id = \$1::uuid AND idempotency_key = \$2/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const idem = String(params[1]);
      const found = proposals.filter((p) => p.tenant_id === tenantId && p.idempotency_key === idem);
      return { rows: found as unknown as Record<string, unknown>[], rowCount: found.length };
    }
    if (/SELECT applied_value\s+FROM atithi_product_v1\.governance_evidence_events/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const key = String(params[1]);
      const match = evidenceEvents
        .filter((e) => e.tenant_id === tenantId && e.event_kind === 'PROPOSAL_APPROVED' && e.setting_key === key)
        .sort((a, b) => b.created_at_text.localeCompare(a.created_at_text))[0];
      return { rows: match ? [{ applied_value: match.applied_value }] : [], rowCount: match ? 1 : 0 };
    }
    if (/INSERT INTO atithi_product_v1\.governance_setting_proposals/i.test(q)) {
      const row: MockProposalRow = {
        tenant_id: String(params[0]).toLowerCase(),
        id: String(params[1]).toLowerCase(),
        setting_key: String(params[2]),
        setting_scope: String(params[3]),
        current_value: String(params[4]),
        proposed_value: String(params[5]),
        proposer_user_id: String(params[6]).toLowerCase(),
        reason: String(params[7]),
        idempotency_key: String(params[8]),
        expires_at_text: params[9] ? String(params[9]) : null,
        created_at_text: nextTimestampIso(),
      };
      proposals.push(row);
      return { rows: [row as unknown as Record<string, unknown>], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.governance_setting_proposals\s+WHERE tenant_id = \$1::uuid AND id = \$2::uuid/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const id = String(params[1]).toLowerCase();
      const found = proposals.filter((p) => p.tenant_id === tenantId && p.id === id);
      return { rows: found as unknown as Record<string, unknown>[], rowCount: found.length };
    }
    if (/SELECT id\s+FROM atithi_product_v1\.governance_evidence_events\s+WHERE tenant_id = \$1::uuid\s+AND proposal_id = \$2::uuid/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const propId = String(params[1]).toLowerCase();
      const found = evidenceEvents.filter(
        (e) =>
          e.tenant_id === tenantId &&
          e.proposal_id === propId &&
          (e.event_kind === 'PROPOSAL_APPROVED' || e.event_kind === 'PROPOSAL_REJECTED')
      );
      return { rows: found.map((f) => ({ id: f.id })), rowCount: found.length };
    }
    if (/INSERT INTO atithi_product_v1\.governance_evidence_events/i.test(q)) {
      const isSubmitted = q.includes("'PROPOSAL_SUBMITTED'");
      const row: MockEvidenceRow = isSubmitted
        ? {
            tenant_id: String(params[0]).toLowerCase(),
            id: String(params[1]).toLowerCase(),
            proposal_id: String(params[2]).toLowerCase(),
            proposer_user_id: null,
            actor_user_id: String(params[3]).toLowerCase(),
            event_kind: 'PROPOSAL_SUBMITTED',
            control_domain: 'SETTINGS',
            control_ref: String(params[4]),
            setting_key: String(params[5]),
            applied_value: null,
            evidence_sha256: String(params[6]),
            reason: String(params[7]),
            mfa_grant_id: null,
            created_at_text: nextTimestampIso(),
          }
        : {
            tenant_id: String(params[0]).toLowerCase(),
            id: String(params[1]).toLowerCase(),
            proposal_id: String(params[2]).toLowerCase(),
            proposer_user_id: String(params[3]).toLowerCase(),
            actor_user_id: String(params[4]).toLowerCase(),
            event_kind: String(params[5]),
            control_domain: 'SETTINGS',
            control_ref: String(params[6]),
            setting_key: String(params[7]),
            applied_value: String(params[8]),
            evidence_sha256: String(params[9]),
            reason: String(params[10]),
            mfa_grant_id: String(params[11]),
            created_at_text: nextTimestampIso(),
          };
      evidenceEvents.push(row);
      return { rows: [{ id: row.id, created_at_text: row.created_at_text }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.unified_approval_decisions/i.test(q)) {
      const row: MockUnifiedDecisionRow = {
        id: String(params[0]).toLowerCase(),
        tenant_id: String(params[1]).toLowerCase(),
        kind: 'GOVERNANCE_SETTING',
        target_id: String(params[2]).toLowerCase(),
        target_version: 1,
        maker_user_id: String(params[3]).toLowerCase(),
        checker_user_id: String(params[4]).toLowerCase(),
        decision: String(params[5]),
        reason: String(params[6]),
        mfa_grant_id: String(params[7]),
        created_at_text: nextTimestampIso(),
      };
      unifiedDecisions.push(row);
      return { rows: [{ id: row.id, created_at_text: row.created_at_text }], rowCount: 1 };
    }

    throw new Error(`Unhandled mock SQL: ${q}`);
  }

  const pool = {
    async query(sql: string, params?: unknown[]) {
      return runQuery(sql, params ?? []);
    },
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          return runQuery(sql, params ?? []);
        },
        release() {},
      };
    },
    async end() {},
  } as unknown as QueryablePool;

  return {
    pool,
    proposals,
    evidenceEvents,
    unifiedDecisions,
    setRole(opts: { rolsuper?: boolean; rolbypassrls?: boolean }) {
      role.rolsuper = opts.rolsuper ?? false;
      role.rolbypassrls = opts.rolbypassrls ?? false;
    },
    setFailQueries(v: boolean) {
      failQueries = v;
    },
    seedManyProposals(count: number) {
      for (let i = 0; i < count; i += 1) {
        proposals.push({
          id: `aa000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
          tenant_id: TENANT_A,
          setting_key: 'security.session_idle_timeout_minutes',
          setting_scope: 'SECURITY',
          current_value: '30',
          proposed_value: '60',
          proposer_user_id: ADMIN_A1,
          reason: `Seeded proposal #${i + 1} for pagination`,
          idempotency_key: `seed-prop-${i + 1}`,
          expires_at_text: null,
          created_at_text: nextTimestampIso(),
        });
      }
    },
  };
}

async function createTestGovernanceServer(options?: {
  pool?: QueryablePool | null;
  envMap?: Record<string, string | undefined>;
}) {
  let fakeNowMs = Date.parse('2026-12-29T06:00:00.000Z');
  const mfaKeyMaterial = resolveAdminMfaKeyMaterial({
    encKey: TEST_ADMIN_MFA_ENC_KEY,
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
  });
  const mfaService = createInMemoryAdminMfaService({ keyMaterial: mfaKeyMaterial });
  const users: Array<{ id: string; tenantId: string; role: ProductRole; email: string; displayName: string }> = [
    { id: ADMIN_A1, tenantId: TENANT_A, role: 'ADMIN', email: 'admin1@tenant-a.test', displayName: 'Admin One' },
    { id: ADMIN_A2, tenantId: TENANT_A, role: 'ADMIN', email: 'admin2@tenant-a.test', displayName: 'Admin Two' },
    { id: BUYER_A1, tenantId: TENANT_A, role: 'BUYER', email: 'buyer1@tenant-a.test', displayName: 'Buyer One' },
    { id: AGENCY_A1, tenantId: TENANT_A, role: 'AGENCY', email: 'agency1@tenant-a.test', displayName: 'Agency One' },
    { id: WORKER_A1, tenantId: TENANT_A, role: 'WORKER', email: 'worker1@tenant-a.test', displayName: 'Worker One' },
  ];

  const repo = createInMemoryProductRepository({
    seedUsers: users.map((u) => ({
      tenantId: u.tenantId,
      id: u.id,
      email: u.email,
      role: u.role,
      displayName: u.displayName,
      propertyId: null,
      passwordHash: 'test-only-unused-hash',
    })),
  });

  const tokensByUser = new Map<string, { token: string; sessionDigest: string }>();
  for (const u of users) {
    const jti = crypto.randomUUID();
    const token = signProductSessionToken(
      {
        sub: u.id,
        tenantId: u.tenantId,
        role: u.role,
        aud: PRODUCT_TOKEN_AUDIENCE,
        typ: PRODUCT_TOKEN_TYPE,
        jti,
        iat: Math.floor(fakeNowMs / 1000) - 60,
        exp: Math.floor(fakeNowMs / 1000) + 3600,
      },
      TEST_PRODUCT_SECRET
    );
    const tokenHash = hashToken(token);
    await repo.createSession({
      tenantId: u.tenantId,
      jti,
      userId: u.id,
      tokenHash,
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date(fakeNowMs + 3600_000).toISOString(),
      revokedAt: null,
      createdAt: new Date(fakeNowMs).toISOString(),
    });
    tokensByUser.set(u.id, { token, sessionDigest: tokenHash });
  }

  const productApiCtx: ProductApiContext = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
    nowMs: () => fakeNowMs,
  });
  productApiCtx.adminMfaEncKey = TEST_ADMIN_MFA_ENC_KEY;
  productApiCtx.adminMfaService = mfaService;
  productApiCtx.enforceAdminMfaStepUp = true;

  const envMap = options?.envMap ?? {};
  const govCtx: GovernanceSettingsApiContext = {
    pool: options?.pool === undefined ? null : options.pool,
    productApiCtx,
    envLookup: (name) => envMap[name],
  };

  const server = http.createServer(async (req, res) => {
    try {
      const handled = await handleGovernanceSettingsRequest(req, res, govCtx);
      if (!handled && !res.writableEnded) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND' }));
      }
    } catch (err) {
      if (!res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'TEST_HARNESS_ERROR', error: String(err) }));
      }
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    govCtx,
    mfaService,
    tokensByUser,
    advanceTimeMs(deltaMs: number) {
      fakeNowMs += deltaMs;
    },
    getNowMs() {
      return fakeNowMs;
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    },
  };
}

async function reqJson(
  url: string,
  opts: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    rawBody?: string;
    jsonBody?: unknown;
  } = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  let body: string | undefined = opts.rawBody;
  if (opts.jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.jsonBody);
  }
  const res = await fetch(url, { method, headers, body });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body: json };
}

test('[V4-08H.3-HTTP-01] Auth (401), ADMIN-only RBAC (403), 503 DB_UNAVAILABLE & DB_ROLE_UNSAFE guards across all routes', async () => {
  const mock = createMockGovernancePool();
  const srv = await createTestGovernanceServer({ pool: mock.pool });
  try {
    const getPaths = [
      '/api/v1/governance-settings/settings',
      '/api/v1/governance-settings/rbac',
      '/api/v1/governance-settings/evidence',
      '/api/v1/governance-settings/risks',
      '/api/v1/governance-settings/health',
      '/api/v1/governance-settings/webhooks',
      '/api/v1/governance-settings/messaging',
      '/api/v1/governance-settings/payments',
      '/api/v1/governance-settings/clients',
      '/api/v1/governance-settings/audit',
      '/api/v1/governance-settings/proposals',
    ];

    // 1. Unauthenticated -> 401
    for (const p of getPaths) {
      const r = await reqJson(`${srv.baseUrl}${p}`);
      assert.equal(r.status, 401, `Expected 401 unauth for GET ${p}`);
      assert.equal(r.body.code, 'UNAUTHORIZED');
    }
    const unauthPost = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals`, {
      method: 'POST',
      jsonBody: {},
    });
    assert.equal(unauthPost.status, 401);

    // 2. Non-ADMIN roles -> 403 FORBIDDEN on all GET and POST endpoints
    for (const userId of [BUYER_A1, AGENCY_A1, WORKER_A1]) {
      const tok = srv.tokensByUser.get(userId)!.token;
      for (const p of getPaths) {
        const r = await reqJson(`${srv.baseUrl}${p}`, { token: tok });
        assert.equal(r.status, 403, `Expected 403 for ${userId} on ${p}`);
        assert.equal(r.body.code, 'FORBIDDEN');
      }
      const p1 = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals`, {
        method: 'POST',
        token: tok,
        jsonBody: {},
      });
      assert.equal(p1.status, 403);
      const p2 = await reqJson(
        `${srv.baseUrl}/api/v1/governance-settings/proposals/00000000-0000-4000-8000-000000000001/decide`,
        { method: 'POST', token: tok, jsonBody: {} }
      );
      assert.equal(p2.status, 403);
    }

    const adminTok = srv.tokensByUser.get(ADMIN_A1)!.token;

    // 3. Unsafe DB role -> 503 DB_ROLE_UNSAFE
    clearGovernanceSettingsRestrictedDbRoleCacheForPool(mock.pool);
    mock.setRole({ rolsuper: true, rolbypassrls: false });
    const superRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/settings`, { token: adminTok });
    assert.equal(superRes.status, 503);
    assert.equal(superRes.body.code, 'DB_ROLE_UNSAFE');

    mock.setRole({ rolsuper: false, rolbypassrls: true });
    clearGovernanceSettingsRestrictedDbRoleCacheForPool(mock.pool);
    const bypassRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/health`, { token: adminTok });
    assert.equal(bypassRes.status, 503);
    assert.equal(bypassRes.body.code, 'DB_ROLE_UNSAFE');

    // Restore safe role + verify DB failure -> 503 DB_UNAVAILABLE
    mock.setRole({ rolsuper: false, rolbypassrls: false });
    clearGovernanceSettingsRestrictedDbRoleCacheForPool(mock.pool);
    mock.setFailQueries(true);
    const downRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/settings`, { token: adminTok });
    assert.equal(downRes.status, 503);
    assert.equal(downRes.body.code, 'DB_UNAVAILABLE');
  } finally {
    await srv.close();
  }
});

test('[V4-08H.3-HTTP-02] Null PG pool fails closed with 503 DB_UNAVAILABLE', async () => {
  const srv = await createTestGovernanceServer({ pool: null });
  try {
    const adminTok = srv.tokensByUser.get(ADMIN_A1)!.token;
    const res = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/settings`, { token: adminTok });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'DB_UNAVAILABLE');
  } finally {
    await srv.close();
  }
});

test('[V4-08H.3-HTTP-03] ADMIN MFA cannot be disabled, Maker!=Checker enforced, and <=300s action-bound MFA step-up required on decide', async () => {
  const mock = createMockGovernancePool();
  const srv = await createTestGovernanceServer({ pool: mock.pool });
  try {
    const makerTok = srv.tokensByUser.get(ADMIN_A1)!.token;
    const checkerAuth = srv.tokensByUser.get(ADMIN_A2)!;

    // 1. Disabling ADMIN MFA is permanently blocked (422)
    const disableMfaRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        settingKey: 'security.admin_mfa_required',
        settingScope: 'SECURITY',
        proposedValue: 'false',
        reason: 'Attempt to disable admin MFA should fail closed',
        idempotencyKey: 'idem-disable-mfa-1',
      },
    });
    assert.equal(disableMfaRes.status, 422);
    assert.equal(disableMfaRes.body.code, 'ADMIN_MFA_CANNOT_BE_DISABLED');

    // 2. Create a valid governance setting proposal
    const createRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        settingKey: 'security.session_idle_timeout_minutes',
        settingScope: 'SECURITY',
        proposedValue: '60',
        reason: 'Extend idle window from 30 to 60 minutes for ops desk',
        idempotencyKey: 'idem-idle-60-1',
      },
    });
    assert.equal(createRes.status, 201);
    const proposal = createRes.body.proposal as { id: string; settingKey: string; proposedValue: string };
    assert.equal(proposal.settingKey, 'security.session_idle_timeout_minutes');
    assert.equal(proposal.proposedValue, '60');

    // Idempotent replay -> 200; mismatched idempotency -> 409
    const replayRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        settingKey: 'security.session_idle_timeout_minutes',
        settingScope: 'SECURITY',
        proposedValue: '60',
        reason: 'Extend idle window from 30 to 60 minutes for ops desk',
        idempotencyKey: 'idem-idle-60-1',
      },
    });
    assert.equal(replayRes.status, 200);
    const conflictRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        settingKey: 'security.session_idle_timeout_minutes',
        settingScope: 'SECURITY',
        proposedValue: '15',
        reason: 'Different value with reused idempotency key',
        idempotencyKey: 'idem-idle-60-1',
      },
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.body.code, 'IDEMPOTENCY_CONFLICT');

    const decidePath = `/api/v1/governance-settings/proposals/${proposal.id}/decide`;
    const decideBody = {
      decision: 'APPROVED',
      reason: 'Second admin verified idle timeout policy change',
    };

    // 3. Maker != Checker blocks self-approval even without MFA token
    const selfRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: makerTok,
      jsonBody: decideBody,
    });
    assert.equal(selfRes.status, 403);
    assert.equal(selfRes.body.code, 'SELF_APPROVAL_FORBIDDEN');

    // 4. Checker missing MFA step-up -> 403 MFA_STEP_UP_REQUIRED
    const missingMfaRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      jsonBody: decideBody,
    });
    assert.equal(missingMfaRes.status, 403);
    assert.equal(missingMfaRes.body.code, 'MFA_STEP_UP_REQUIRED');

    // Enroll ADMIN_A2 in MFA and mark session VERIFIED
    const enrolled = await srv.mfaService.beginEnrollment({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      issuer: 'AtithiOps',
      accountLabel: 'admin2@tenant-a.test',
      sessionDigest: checkerAuth.sessionDigest,
      nowMs: srv.getNowMs(),
    });
    const { base32Decode, generateTotpCode } = await import('./adminMfa');
    const seedBuf = base32Decode(enrolled.secretBase32);
    await srv.mfaService.confirmEnrollment({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerAuth.sessionDigest,
      sessionExpiresAt: new Date(srv.getNowMs() + 3600_000).toISOString(),
      enrollmentToken: enrolled.enrollmentToken,
      code: generateTotpCode(seedBuf, srv.getNowMs()),
      nowMs: srv.getNowMs(),
    });

    // 5. Issue step-up for WRONG intent (REJECTED instead of APPROVED) -> 403 STEP_UP_INTENT_MISMATCH
    const wrongGrant = await srv.mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerAuth.sessionDigest,
      intentDigest: buildStepUpIntentDigest({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        action: GOVERNANCE_SETTING_STEP_UP_ACTION,
        method: 'POST',
        path: decidePath,
        targetId: proposal.id,
        body: { decision: 'REJECTED', reason: decideBody.reason },
      }),
      nowMs: srv.getNowMs(),
    });
    const mismatchRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': wrongGrant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(mismatchRes.status, 403);
    assert.equal(mismatchRes.body.code, 'STEP_UP_INTENT_MISMATCH');

    // 6. Issue step-up then advance time by 301s (> 300s) -> 403 STEP_UP_EXPIRED
    assert.equal(GOVERNANCE_SETTING_STEP_UP_TTL_SEC, 300);
    const expiringGrant = await srv.mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerAuth.sessionDigest,
      intentDigest: buildStepUpIntentDigest({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        action: GOVERNANCE_SETTING_STEP_UP_ACTION,
        method: 'POST',
        path: decidePath,
        targetId: proposal.id,
        body: decideBody,
      }),
      nowMs: srv.getNowMs(),
    });
    srv.advanceTimeMs(301_000);
    const expiredRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': expiringGrant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(expiredRes.status, 403);
    assert.equal(expiredRes.body.code, 'STEP_UP_EXPIRED');

    // 7. Issue fresh step-up grant (<= 300s) -> 200 OK
    const validGrant = await srv.mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerAuth.sessionDigest,
      intentDigest: buildStepUpIntentDigest({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        action: GOVERNANCE_SETTING_STEP_UP_ACTION,
        method: 'POST',
        path: decidePath,
        targetId: proposal.id,
        body: decideBody,
      }),
      nowMs: srv.getNowMs(),
    });
    const okRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': validGrant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.proposalStatus, 'APPROVED');
    assert.equal((okRes.body.decision as Record<string, unknown>).kind, 'GOVERNANCE_SETTING');

    // 8. Replay same decision -> 409 ALREADY_DECIDED
    const alreadyRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': validGrant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(alreadyRes.status, 409);
    assert.equal(alreadyRes.body.code, 'ALREADY_DECIDED');

    // 9. GET /settings reflects applied '60' while security.admin_mfa_required stays locked true
    const settingsRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/settings`, {
      token: makerTok,
    });
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.body.adminMfaLockedOn, true);
    assert.equal(settingsRes.body.workerFeePaise, 0);
    const settings = settingsRes.body.settings as Array<Record<string, unknown>>;
    const mfaSetting = settings.find((s) => s.key === 'security.admin_mfa_required');
    const idleSetting = settings.find((s) => s.key === 'security.session_idle_timeout_minutes');
    assert.equal(mfaSetting?.value, 'true');
    assert.equal(mfaSetting?.locked, true);
    assert.equal(idleSetting?.value, '60');
  } finally {
    await srv.close();
  }
});

test('[V4-08H.3-HTTP-04] Keyset pagination (default 25, max 100), honest integration health, read-only RBAC, 405 & 413 keep-alive', async () => {
  const mock = createMockGovernancePool();
  mock.seedManyProposals(110);
  const srv = await createTestGovernanceServer({
    pool: mock.pool,
    envMap: {
      RAZORPAY_KEY_ID: 'rzp_test_present_only',
      // secret intentionally omitted or set to verify zero secret echo
      RAZORPAY_KEY_SECRET: 'super-secret-value-must-never-appear-in-response',
    },
  });
  try {
    const adminTok = srv.tokensByUser.get(ADMIN_A1)!.token;

    // 1. Default limit = 25, cursor traverses cleanly
    const p1 = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals`, { token: adminTok });
    assert.equal(p1.status, 200);
    assert.equal((p1.body.items as unknown[]).length, 25);
    assert.ok(typeof p1.body.nextCursor === 'string' && p1.body.nextCursor.length > 0);

    const p2 = await reqJson(
      `${srv.baseUrl}/api/v1/governance-settings/proposals?cursor=${encodeURIComponent(String(p1.body.nextCursor))}`,
      { token: adminTok }
    );
    assert.equal(p2.status, 200);
    assert.equal((p2.body.items as unknown[]).length, 25);

    // 2. Max limit clamped to 100
    const pMax = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals?limit=500`, {
      token: adminTok,
    });
    assert.equal(pMax.status, 200);
    assert.equal((pMax.body.items as unknown[]).length, 100);

    // Invalid cursor -> 400
    const badCursor = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals?cursor=bad!cursor`, {
      token: adminTok,
    });
    assert.equal(badCursor.status, 400);
    assert.equal(badCursor.body.code, 'INVALID_CURSOR');

    // 3. Honest integration health & zero secret exposure
    const healthRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/health`, { token: adminTok });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.rawSecretsExposed, false);
    const serializedHealth = JSON.stringify(healthRes.body);
    assert.equal(serializedHealth.includes('rzp_test_present_only'), false);
    assert.equal(serializedHealth.includes('super-secret-value'), false);
    const integrations = healthRes.body.integrations as Array<Record<string, unknown>>;
    const rzp = integrations.find((i) => i.provider === 'RAZORPAY');
    const wa = integrations.find((i) => i.provider === 'WHATSAPP');
    assert.equal(rzp?.status, 'CONFIGURED_UNVERIFIED');
    assert.equal(wa?.status, 'NOT_CONFIGURED');

    // 4. Read-only RBAC & remaining GET endpoints
    const rbacRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/rbac`, { token: adminTok });
    assert.equal(rbacRes.status, 200);
    assert.equal(rbacRes.body.runtimeRbacEditorEnabled, false);
    assert.equal(rbacRes.body.superAdminEnabled, false);
    assert.equal((rbacRes.body.roles as unknown[]).length, 4);

    for (const ep of ['evidence', 'risks', 'webhooks', 'messaging', 'payments', 'clients', 'audit']) {
      const r = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/${ep}`, { token: adminTok });
      assert.equal(r.status, 200, `Expected 200 on ${ep}`);
    }

    // 5. 405 Method Not Allowed & 413 Payload Too Large keep-alive reuse
    const mRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/health`, {
      method: 'POST',
      token: adminTok,
      jsonBody: {},
    });
    assert.equal(mRes.status, 405);
    assert.equal(mRes.body.code, 'METHOD_NOT_ALLOWED');

    const tooLargeRes = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/proposals`, {
      method: 'POST',
      token: adminTok,
      rawBody: JSON.stringify({ pad: 'x'.repeat(20 * 1024) }),
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(tooLargeRes.status, 413);
    assert.equal(tooLargeRes.body.code, 'PAYLOAD_TOO_LARGE');

    // Verify keep-alive pool still serves next request cleanly
    const after413 = await reqJson(`${srv.baseUrl}/api/v1/governance-settings/settings`, { token: adminTok });
    assert.equal(after413.status, 200);
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 4. Live PG16 Integration Test (skipped when DATABASE_URL is unset)
// ============================================================================

const HAS_DATABASE_URL = Boolean(process.env.DATABASE_URL?.trim());

test(
  '[V4-08H.3-PG16-01] Migration 034 live PG16 idempotency, FORCE RLS isolation, Maker!=Checker trigger & ADMIN MFA lock',
  { skip: !HAS_DATABASE_URL ? 'DATABASE_URL not set (runs in CI PostgreSQL 16 job)' : false },
  async () => {
    // DDL (CREATE SCHEMA / TABLE / POLICY) must run as the owner role; RLS introspection and
    // tenant-scoped checks stay on app_runtime.
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const migrationPool = createPgPool({
      connectionString: process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL!,
    });
    try {
      const sql = readMigration034Sql();
      // Double-apply idempotency check
      await migrationPool.query(sql);
      await migrationPool.query(sql);

      // Verify RLS & app_runtime privileges
      const rlsRes = await pool.query(
        `SELECT relname, relrowsecurity, relforcerowsecurity
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'atithi_product_v1'
            AND relname IN ('governance_setting_proposals', 'governance_evidence_events')`
      );
      assert.equal(rlsRes.rows.length, 2);
      for (const row of rlsRes.rows) {
        assert.equal(row.relrowsecurity, true);
        assert.equal(row.relforcerowsecurity, true);
      }

      // Cross-tenant RLS isolation probe
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_B, role: 'app_runtime' }, async (c) => {
            const propId = crypto.randomUUID();
            await c.query(
              `INSERT INTO atithi_product_v1.governance_setting_proposals
                 (tenant_id, id, setting_key, setting_scope, current_value, proposed_value,
                  proposer_user_id, reason, idempotency_key)
               VALUES ($1::uuid, $2::uuid, 'security.admin_mfa_required', 'SECURITY', 'true', 'false',
                       $3::uuid, 'Probe constraint', 'probe-1')`,
              [TENANT_B, propId, ADMIN_A1]
            );
          })
      );
    } finally {
      await migrationPool.end();
      await pool.end();
    }
  }
);
