/**
 * AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED: API & Migration Test Suite
 *
 * Offline unit + HTTP contract + static SQL tests:
 *   - 038_v4_09_ext_remaining.sql double-apply idempotency, FORCE RLS, require_tenant_id(),
 *     app_runtime SELECT+INSERT only, deny_row_mutation() incl. TRUNCATE, guarded
 *     EXT_038_GOVERNANCE pg_constraint extension, zero raw PII/secrets (underscore-aware).
 *   - Strict 4-role RBAC (ADMIN, BUYER, AGENCY, WORKER) — SYSTEM role rejected 403.
 *   - Own-scope isolation (BUYER/AGENCY/WORKER) + cross-tenant isolation.
 *   - 401 unauth, 403 CSRF/Origin, 503 DB_UNAVAILABLE, 503 DB_ROLE_UNSAFE, 405, 413 keep-alive.
 *   - Economic lock (422 ECONOMIC_POLICY_VIOLATION): Rs.0 worker fee, DIRECT_BANK_DBT only,
 *     zero wallet, zero C2B profit.
 *   - Maker != Checker checked BEFORE <=300s single-use MFA step-up consumption.
 *   - Keyset pagination (default 25, max 100, 400 INVALID_CURSOR), formula-safe CSV,
 *     %PDF- draft PDF, 503 PROVIDER_NOT_CONFIGURED / 501 PROVIDER_EXECUTION_DISABLED.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  AdminMfaService,
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  resolveAdminMfaKeyMaterial,
} from './adminMfa';
import { buildNewCookieSession, SESSION_COOKIE_NAME } from './cookieSession';
import type { QueryablePool } from './db';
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
import {
  EXT038_DESTINATION_IDS,
  EXT038_STEP_UP_ACTION,
  EXT038_STEP_UP_TTL_SEC,
  clearRemainingOps038DbRoleCache,
  generateFormulaSafeExt038Csv,
  generateWatermarkedDraftPdf038,
  handleRemainingOps038Route,
  validateSafeExt038Text,
  type RemainingOps038ApiContext,
} from './remainingOps038Api';

const TEST_SECRET = 'ext038-test-product-secret-0123456789abcdef';
const TEST_MFA_KEY = 'a1b2c3d4'.repeat(8);
const MIGRATION_038_PATH = path.resolve(
  process.cwd(),
  'db',
  'migration-slices',
  '038_v4_09_ext_remaining.sql'
);

const TENANT_A = 'f1000000-0000-4000-8000-0000000000a1';
const PROPERTY_A = 'f1000000-0000-4000-8000-0000000000b1';
const PROPERTY_B = 'f1000000-0000-4000-8000-0000000000b2';
const ADMIN_A1 = 'f1000000-0000-4000-8000-000000000001';
const ADMIN_A2 = 'f1000000-0000-4000-8000-000000000002';
const BUYER_A1 = 'f1000000-0000-4000-8000-000000000003';
const BUYER_A2 = 'f1000000-0000-4000-8000-000000000004';
const AGENCY_A1 = 'f1000000-0000-4000-8000-000000000005';
const AGENCY_A2 = 'f1000000-0000-4000-8000-000000000006';
const WORKER_A1 = 'f1000000-0000-4000-8000-000000000007';
const WORKER_A2 = 'f1000000-0000-4000-8000-000000000008';
const BUYER_B1 = 'f1000000-0000-4000-8000-000000000009';
const BUYER_UNASSIGNED = 'f1000000-0000-4000-8000-00000000000a';

function readMigration038Sql(): string {
  return fs.readFileSync(MIGRATION_038_PATH, 'utf8');
}

function extractCreateTableBlock(sql: string, tableName: string): string {
  const escaped = tableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+atithi_product_v1\\.${escaped}\\s*\\(([\\s\\S]*?)\\n\\);`,
    'i'
  );
  const m = sql.match(re);
  assert.ok(m, `Missing CREATE TABLE atithi_product_v1.${tableName}`);
  return m[1];
}

function base32Decode(b32: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = b32.toUpperCase().replace(/=+$/, '');
  let bits = '';
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function generateTotpCode(secret: Buffer, nowMs: number): string {
  const counter = Math.floor(nowMs / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', secret).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(bin % 1_000_000).padStart(6, '0');
}

// ============================================================================
// 1. Migration 038 Static Security, Idempotency & PII Checks
// ============================================================================

test('[EXT038-MIG-01] Migration 038_v4_09_ext_remaining.sql is double-apply idempotent with strict 4-role + economic locks', () => {
  const sql = readMigration038Sql();
  assert.match(sql, /^[\s\S]*BEGIN;/);
  assert.match(sql, /COMMIT;\s*$/);
  assert.match(sql, /CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1/i);

  for (const tbl of [
    'ext038_ops_records',
    'ext038_governance_proposals',
    'ext038_governance_decisions',
  ]) {
    assert.match(
      sql,
      new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+atithi_product_v1\\.${tbl}`, 'i')
    );
  }

  assert.match(sql, /surface_role\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*surface_role\s+IN\s*\('ADMIN',\s*'BUYER',\s*'AGENCY',\s*'WORKER'\)\s*\)/i);
  assert.match(sql, /CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i);
  assert.match(sql, /CHECK\s*\(\s*settlement_channel\s*=\s*'DIRECT_BANK_DBT'\s*\)/i);
  assert.match(sql, /CHECK\s*\(\s*wallet_allowed\s*=\s*false\s*\)/i);
  assert.match(sql, /CHECK\s*\(\s*c2b_profit_paise\s*=\s*0\s*\)/i);
  assert.match(sql, /CHECK\s*\(\s*maker_user_id\s*<>\s*checker_user_id\s*\)/i);
  assert.match(sql, /ON\s+DELETE\s+RESTRICT/i);
  assert.match(sql, /EXT_038_GOVERNANCE/);

  // P0-01: Strictly additive union CHECK preserving ALL prior kinds + EXT_038_GOVERNANCE
  for (const kind of [
    'BOOKING_CORRECTION',
    'TENANT_FEATURE_FLAG',
    'POLICY_APPROVAL',
    'AGENCY_COMPLIANCE_DOC',
    'DISPUTE_RESOLUTION',
    'WORKER_SWAP',
    'SHIFT_QUOTE',
    'GOVERNANCE_SETTING',
    'FINANCE_CONTROL',
    'EXT_038_GOVERNANCE',
  ]) {
    assert.ok(sql.includes(`'${kind}'`), `038_ SQL missing unified approval kind ${kind}`);
  }

  // P0-03 & P0-05: Composite 3-column FK, non-NULL MFA CHECK, BUYER property binding & user-role triggers
  assert.match(sql, /FOREIGN\s+KEY\s*\(\s*tenant_id,\s*proposal_id,\s*maker_user_id\s*\)\s*REFERENCES\s+atithi_product_v1\.ext038_governance_proposals\s*\(\s*tenant_id,\s*id,\s*maker_user_id\s*\)/i);
  assert.match(sql, /chk_ext038_governance_decisions_mfa_required/i);
  assert.match(sql, /ext038_guard_proposal_insert/i);
  assert.match(sql, /ext038_guard_decision_insert/i);
  assert.match(sql, /maker_property_id\s+UUID/i);
});

test('[EXT038-MIG-02] Migration 038 enforces FORCE RLS, require_tenant_id(), deny_row_mutation() incl. TRUNCATE, and app_runtime SELECT+INSERT only', () => {
  const sql = readMigration038Sql();

  assert.equal(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.deny_row_mutation/i.test(sql), false);
  assert.equal(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.require_tenant_id/i.test(sql), false);

  for (const tbl of [
    'ext038_ops_records',
    'ext038_governance_proposals',
    'ext038_governance_decisions',
  ]) {
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${tbl}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(`BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+atithi_product_v1\\.${tbl}[\\s\\S]*deny_row_mutation`, 'i')
    );
    assert.match(
      sql,
      new RegExp(`BEFORE\\s+TRUNCATE\\s+ON\\s+atithi_product_v1\\.${tbl}[\\s\\S]*deny_row_mutation`, 'i')
    );
  }

  assert.match(sql, /GRANT\s+SELECT,\s*INSERT\s+ON\s+TABLE[\s\S]*TO\s+app_runtime/i);
  assert.match(sql, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+TABLE[\s\S]*FROM\s+app_runtime/i);
  assert.equal(/\bGRANT\b[^\n;]{0,160}\b(?:UPDATE|DELETE|TRUNCATE)\b/i.test(sql), false);
});

test('[EXT038-MIG-03] Migration 038 underscore-aware PII & secret column scan has zero violations', () => {
  const sql = readMigration038Sql();
  const forbiddenColumnRe =
    /(?:^|_)(phone|mobile|aadhaar|aadhar|pan|gps|latitude|longitude|lat|lng|body|message|msg|email|notes|reason_text|address|whatsapp|secret|token|password|api_key|webhook_secret|bank_account|ifsc|upi|vpa|otp|raw_payload|raw_body)(?:$|_)/i;

  for (const tbl of [
    'ext038_ops_records',
    'ext038_governance_proposals',
    'ext038_governance_decisions',
  ]) {
    const block = extractCreateTableBlock(sql, tbl);
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^(CREATE|PRIMARY|CONSTRAINT|FOREIGN|UNIQUE|CHECK|\)|\/\*|--)/i.test(l));

    for (const line of lines) {
      const m = line.match(
        /^([a-z][a-z0-9_]*)\s+(?:UUID|TEXT|INT|INTEGER|BIGINT|SMALLINT|BOOLEAN|TIMESTAMPTZ|DATE|JSONB|BYTEA)\b/i
      );
      if (!m) continue;
      assert.equal(
        forbiddenColumnRe.test(m[1]),
        false,
        `Forbidden column '${m[1]}' in ${tbl}`
      );
    }
  }
});

// ============================================================================
// 2. Pure Sanitizer, Formula-Safe CSV & Draft PDF Unit Tests
// ============================================================================

test('[EXT038-UNIT-01] Sanitizer rejects Indic/Devanagari/Telugu phones, Aadhaar, PAN, GPS, secrets & control chars, and covers 37 deduplicated IDs', () => {
  assert.equal(EXT038_DESTINATION_IDS.length, 37);
  assert.equal(new Set(EXT038_DESTINATION_IDS).size, 37);
  assert.equal(EXT038_DESTINATION_IDS.includes('agency.standby.pool'), false);
  assert.equal(validateSafeExt038Text('Approved rate card ceiling review for banquet', 'summary', 3).ok, true);
  assert.equal(validateSafeExt038Text('Bad\nnewline', 'summary', 3).ok, false);
  assert.equal(validateSafeExt038Text('Geo 17.6868, 83.2185 loc', 'summary', 3).ok, false);
  assert.equal(validateSafeExt038Text('token=abc987654 leaked', 'summary', 3).ok, false);
  assert.equal(validateSafeExt038Text('Mail ops@hotel.example fast', 'summary', 3).ok, false);
  assert.equal(validateSafeExt038Text('PAN ABCDE1234F check', 'summary', 3).ok, false);
  assert.equal(validateSafeExt038Text('Telugu phone ౯౮౪౮౦౧౨౩౪౫ note', 'summary', 3).ok, false);
  assert.equal(validateSafeExt038Text('UID १२३४ ५६७८ ९०१२ check', 'summary', 3).ok, false);
});

test('[EXT038-UNIT-02] Export generators produce formula-neutralized CSV and watermarked %PDF- draft PDF', async () => {
  const csv = generateFormulaSafeExt038Csv([
    {
      destinationId: 'admin.approvals.rate-cards',
      targetRef: '=cmd|calc',
      summaryText: '+SUM(A1:A2)',
      workerFeePaise: 0,
    },
  ]);
  assert.ok(!/^=cmd/m.test(csv));
  assert.ok(csv.includes("'=cmd|calc"));
  assert.ok(csv.includes("'+SUM(A1:A2)"));

  const pdfBytes = await generateWatermarkedDraftPdf038({
    tenantId: TENANT_A,
    actorRole: 'ADMIN',
    domainLabel: 'ADMIN_APPROVALS',
    recordCount: 1,
    generatedAtIso: '2026-12-29T07:00:00.000Z',
    rows: [
      {
        destinationId: 'admin.approvals.rate-cards',
        targetRef: 'RC-BANQUET-01',
        statusCode: 'VERIFIED_ZERO_FEE',
      },
    ],
  });
  const magic = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
  assert.equal(magic, '%PDF-');
});

// ============================================================================
// 3. Offline Mock Pool & HTTP Test Harness
// ============================================================================

interface MockRecordRow {
  id: string;
  tenant_id: string;
  owner_user_id: string;
  actor_user_id: string;
  surface_role: string;
  domain_key: string;
  destination_id: string;
  target_ref: string;
  status_code: string;
  masked_tax_ref: string | null;
  summary_text: string;
  payload_sha256: string;
  worker_fee_paise: number;
  settlement_channel: string;
  wallet_allowed: boolean;
  c2b_profit_paise: number;
  idempotency_key: string;
  created_at_text: string;
}

interface MockProposalRow {
  id: string;
  tenant_id: string;
  maker_user_id: string;
  maker_role: string;
  maker_property_id: string | null;
  domain_key: string;
  destination_id: string;
  action_code: string;
  target_ref: string;
  amount_paise_text: string;
  worker_fee_paise: number;
  settlement_channel: string;
  reason: string;
  proposal_sha256: string;
  idempotency_key: string;
  created_at_text: string;
}

interface MockDecisionRow {
  id: string;
  tenant_id: string;
  proposal_id: string;
  maker_user_id: string;
  checker_user_id: string;
  checker_role: string;
  decision: string;
  mfa_grant_id: string | null;
  reason: string;
  decision_sha256: string;
  created_at_text: string;
}

function createMockExt038Pool() {
  const role = { rolsuper: false, rolbypassrls: false };
  let failQueries = false;
  let failRoleCheck = false;

  const records: MockRecordRow[] = [];
  const proposals: MockProposalRow[] = [];
  const decisions: MockDecisionRow[] = [];
  const unifiedDecisions: Array<Record<string, unknown>> = [];
  const txHistory: string[] = [];

  let seq = 0;
  function nextTs(): string {
    seq += 1;
    const ms = Date.parse('2026-12-29T07:00:00.000Z') + seq * 1000;
    return new Date(ms).toISOString().replace('Z', '000Z');
  }

  function applyTupleFilter<T extends { id: string }>(
    rows: T[],
    getKey: (r: T) => string,
    sql: string,
    params: unknown[],
    limit: number
  ): T[] {
    let sorted = [...rows].sort((a, b) => {
      const cmp = getKey(b).localeCompare(getKey(a));
      return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
    });
    const m = /\([^)]+\)\s*<\s*\(\$(\d+)::timestamptz,\s*\$(\d+)::uuid\)/.exec(sql);
    if (m) {
      const vVal = String(params[Number(m[1]) - 1]);
      const vId = String(params[Number(m[2]) - 1]).toLowerCase();
      sorted = sorted.filter((r) => {
        const k = getKey(r);
        const id = r.id.toLowerCase();
        return k < vVal || (k === vVal && id < vId);
      });
    }
    return sorted.slice(0, limit);
  }

  async function runQuery(sql: string, params: unknown[] = []) {
    const q = sql.trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)/i.test(q) || /^SELECT\s+set_config\s*\(/i.test(q)) {
      txHistory.push(q);
      return { rows: [], rowCount: 0 };
    }
    if (failQueries) throw new Error('MOCK_DB_UNAVAILABLE');
    if (/FROM pg_roles/i.test(q)) {
      txHistory.push(q);
      if (failRoleCheck) throw new Error('MOCK_ROLE_CHECK_FAIL');
      return { rows: [{ rolsuper: role.rolsuper, rolbypassrls: role.rolbypassrls }], rowCount: 1 };
    }
    if (/COUNT\(\*\)::int AS record_count/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const sRole = params[1] ? String(params[1]) : null;
      const ownerId = params[2] ? String(params[2]).toLowerCase() : null;
      const matching = records.filter(
        (r) =>
          r.tenant_id === tenantId &&
          (!sRole || r.surface_role === sRole) &&
          (!ownerId || r.owner_user_id === ownerId)
      );
      return {
        rows: [
          {
            record_count: matching.length,
            pending_count: matching.filter((r) => r.status_code === 'PENDING_REVIEW').length,
          },
        ],
        rowCount: 1,
      };
    }

    if (/FROM atithi_product_v1\.ext038_ops_records\s+WHERE tenant_id = \$1::uuid AND owner_user_id = \$2::uuid AND idempotency_key = \$3/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const ownerId = String(params[1]).toLowerCase();
      const idem = String(params[2]);
      const found = records.filter(
        (r) => r.tenant_id === tenantId && r.owner_user_id === ownerId && r.idempotency_key === idem
      );
      return { rows: found as unknown as Record<string, unknown>[], rowCount: found.length };
    }

    if (/INSERT INTO atithi_product_v1\.ext038_ops_records/i.test(q)) {
      const row: MockRecordRow = {
        tenant_id: String(params[0]).toLowerCase(),
        id: String(params[1]).toLowerCase(),
        owner_user_id: String(params[2]).toLowerCase(),
        actor_user_id: String(params[3]).toLowerCase(),
        surface_role: String(params[4]),
        domain_key: String(params[5]),
        destination_id: String(params[6]),
        target_ref: String(params[7]),
        status_code: String(params[8]),
        masked_tax_ref: params[9] ? String(params[9]) : null,
        summary_text: String(params[10]),
        payload_sha256: String(params[11]),
        worker_fee_paise: 0,
        settlement_channel: 'DIRECT_BANK_DBT',
        wallet_allowed: false,
        c2b_profit_paise: 0,
        idempotency_key: String(params[12]),
        created_at_text: nextTs(),
      };
      records.push(row);
      return { rows: [row as unknown as Record<string, unknown>], rowCount: 1 };
    }

    if (/FROM atithi_product_v1\.ext038_ops_records r/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      let idx = 1;
      let sRole: string | null = null;
      let ownerId: string | null = null;
      if (/r\.surface_role = \$/i.test(q)) {
        sRole = String(params[idx++]);
        ownerId = String(params[idx++]).toLowerCase();
      } else if (/r\.owner_user_id = \$/i.test(q)) {
        ownerId = String(params[idx++]).toLowerCase();
      }
      const domainFilter = /r\.domain_key = \$/i.test(q) ? String(params[idx++]) : null;
      const destFilter = /r\.destination_id = \$/i.test(q) ? String(params[idx++]) : null;
      const limit = Number(params[params.length - 1]);
      const scoped = records.filter(
        (r) =>
          r.tenant_id === tenantId &&
          (!sRole || r.surface_role === sRole) &&
          (!ownerId || r.owner_user_id === ownerId) &&
          (!domainFilter || r.domain_key === domainFilter) &&
          (!destFilter || r.destination_id === destFilter)
      );
      const sliced = applyTupleFilter(scoped, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }

    if (/SELECT destination_id, target_ref, status_code, summary_text/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      let idx = 1;
      let sRole: string | null = null;
      let ownerId: string | null = null;
      if (/surface_role = \$/i.test(q)) {
        sRole = String(params[idx++]);
        ownerId = String(params[idx++]).toLowerCase();
      }
      const domainFilter = /domain_key = \$/i.test(q) ? String(params[idx++]) : null;
      const scoped = records
        .filter(
          (r) =>
            r.tenant_id === tenantId &&
            (!sRole || r.surface_role === sRole) &&
            (!ownerId || r.owner_user_id === ownerId) &&
            (!domainFilter || r.domain_key === domainFilter)
        )
        .slice(0, 50);
      return { rows: scoped as unknown as Record<string, unknown>[], rowCount: scoped.length };
    }

    if (/FROM atithi_product_v1\.ext038_governance_proposals\s+WHERE tenant_id = \$1::uuid AND maker_user_id = \$2::uuid AND idempotency_key = \$3/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const makerId = String(params[1]).toLowerCase();
      const idem = String(params[2]);
      const found = proposals.filter(
        (p) => p.tenant_id === tenantId && p.maker_user_id === makerId && p.idempotency_key === idem
      );
      return { rows: found as unknown as Record<string, unknown>[], rowCount: found.length };
    }

    if (/INSERT INTO atithi_product_v1\.ext038_governance_proposals/i.test(q)) {
      const row: MockProposalRow = {
        tenant_id: String(params[0]).toLowerCase(),
        id: String(params[1]).toLowerCase(),
        maker_user_id: String(params[2]).toLowerCase(),
        maker_role: String(params[3]),
        maker_property_id: params[4] ? String(params[4]).toLowerCase() : null,
        domain_key: String(params[5]),
        destination_id: String(params[6]),
        action_code: String(params[7]),
        target_ref: String(params[8]),
        amount_paise_text: String(params[9]),
        worker_fee_paise: 0,
        settlement_channel: 'DIRECT_BANK_DBT',
        reason: String(params[10]),
        proposal_sha256: String(params[11]),
        idempotency_key: String(params[12]),
        created_at_text: nextTs(),
      };
      proposals.push(row);
      return { rows: [row as unknown as Record<string, unknown>], rowCount: 1 };
    }

    if (/FROM atithi_product_v1\.ext038_governance_proposals p\s+LEFT JOIN atithi_product_v1\.ext038_governance_decisions d/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const buyerOnly = /p\.maker_role = 'BUYER'/i.test(q);
      const propMatch = /p\.maker_property_id = \$(\d+)::uuid/i.exec(q);
      const propertyFilter = propMatch ? String(params[Number(propMatch[1]) - 1]).toLowerCase() : null;
      const domMatch = /p\.domain_key = \$(\d+)/i.exec(q);
      const domainFilter = domMatch ? String(params[Number(domMatch[1]) - 1]) : null;
      const limit = Number(params[params.length - 1]);
      const joined = proposals
        .filter(
          (p) =>
            p.tenant_id === tenantId &&
            (!buyerOnly || p.maker_role === 'BUYER') &&
            (!propertyFilter || p.maker_property_id === propertyFilter) &&
            (!domainFilter || p.domain_key === domainFilter)
        )
        .map((p) => {
          const dec = decisions.find((d) => d.tenant_id === p.tenant_id && d.proposal_id === p.id);
          return {
            ...p,
            decision: dec?.decision ?? null,
            checker_user_id: dec?.checker_user_id ?? null,
            mfa_grant_id: dec?.mfa_grant_id ?? null,
            decided_at_text: dec?.created_at_text ?? null,
          };
        });
      const sliced = applyTupleFilter(joined, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }

    if (/FROM atithi_product_v1\.ext038_governance_proposals\s+WHERE tenant_id = \$1::uuid AND id = \$2::uuid/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const propId = String(params[1]).toLowerCase();
      const found = proposals.filter((p) => p.tenant_id === tenantId && p.id === propId);
      return { rows: found as unknown as Record<string, unknown>[], rowCount: found.length };
    }

    if (/FROM atithi_product_v1\.ext038_governance_decisions\s+WHERE tenant_id = \$1::uuid AND proposal_id = \$2::uuid/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const propId = String(params[1]).toLowerCase();
      const found = decisions.filter((d) => d.tenant_id === tenantId && d.proposal_id === propId);
      return { rows: found as unknown as Record<string, unknown>[], rowCount: found.length };
    }

    if (/INSERT INTO atithi_product_v1\.ext038_governance_decisions/i.test(q)) {
      const row: MockDecisionRow = {
        tenant_id: String(params[0]).toLowerCase(),
        id: String(params[1]).toLowerCase(),
        proposal_id: String(params[2]).toLowerCase(),
        maker_user_id: String(params[3]).toLowerCase(),
        checker_user_id: String(params[4]).toLowerCase(),
        checker_role: String(params[5]),
        decision: String(params[6]),
        mfa_grant_id: params[7] ? String(params[7]) : null,
        reason: String(params[8]),
        decision_sha256: String(params[9]),
        created_at_text: nextTs(),
      };
      decisions.push(row);
      return { rows: [row as unknown as Record<string, unknown>], rowCount: 1 };
    }

    if (/INSERT INTO atithi_product_v1\.unified_approval_decisions/i.test(q)) {
      unifiedDecisions.push({ id: params[0], kind: 'EXT_038_GOVERNANCE', targetId: params[2] });
      return { rows: [], rowCount: 1 };
    }

    throw new Error(`Unhandled mock SQL in ext038 test: ${q}`);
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
    records,
    proposals,
    decisions,
    unifiedDecisions,
    txHistory,
    setRole(opts: { rolsuper?: boolean; rolbypassrls?: boolean }) {
      role.rolsuper = opts.rolsuper ?? false;
      role.rolbypassrls = opts.rolbypassrls ?? false;
    },
    setFailQueries(v: boolean) {
      failQueries = v;
    },
    setFailRoleCheck(v: boolean) {
      failRoleCheck = v;
    },
    seedManyRecords(ownerUserId: string, surfaceRole: string, domainKey: string, destinationId: string, count: number) {
      for (let i = 0; i < count; i += 1) {
        records.push({
          id: `bb000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
          tenant_id: TENANT_A,
          owner_user_id: ownerUserId,
          actor_user_id: ownerUserId,
          surface_role: surfaceRole,
          domain_key: domainKey,
          destination_id: destinationId,
          target_ref: `REF-${i + 1}`,
          status_code: 'LOGGED',
          masked_tax_ref: null,
          summary_text: `Seeded EXT038 row #${i + 1}`,
          payload_sha256: 'b'.repeat(64),
          worker_fee_paise: 0,
          settlement_channel: 'DIRECT_BANK_DBT',
          wallet_allowed: false,
          c2b_profit_paise: 0,
          idempotency_key: `seed-idem-${i + 1}`,
          created_at_text: nextTs(),
        });
      }
    },
  };
}

async function createTestServer(opts: {
  pool: QueryablePool | null;
  envMap?: Record<string, string | undefined>;
  txRole?: 'app_runtime';
}) {
  let nowMs = Date.parse('2026-12-29T07:30:00.000Z');
  const mfaKeyMaterial = resolveAdminMfaKeyMaterial({
    encKey: TEST_MFA_KEY,
    productSessionSecret: TEST_SECRET,
    nodeEnv: 'test',
  });
  const mfaService: AdminMfaService = createInMemoryAdminMfaService({
    keyMaterial: mfaKeyMaterial,
  });

  const users: Array<{
    id: string;
    tenantId: string;
    role: ProductRole;
    email: string;
    displayName: string;
    propertyId: string | null;
  }> = [
    { id: ADMIN_A1, tenantId: TENANT_A, role: 'ADMIN', email: 'admin1@tenant.test', displayName: 'Admin One', propertyId: null },
    { id: ADMIN_A2, tenantId: TENANT_A, role: 'ADMIN', email: 'admin2@tenant.test', displayName: 'Admin Two', propertyId: null },
    { id: BUYER_A1, tenantId: TENANT_A, role: 'BUYER', email: 'buyer1@tenant.test', displayName: 'Buyer One', propertyId: PROPERTY_A },
    { id: BUYER_A2, tenantId: TENANT_A, role: 'BUYER', email: 'buyer2@tenant.test', displayName: 'Buyer Two', propertyId: PROPERTY_A },
    { id: BUYER_B1, tenantId: TENANT_A, role: 'BUYER', email: 'buyerb1@tenant.test', displayName: 'Buyer OtherProp', propertyId: PROPERTY_B },
    { id: BUYER_UNASSIGNED, tenantId: TENANT_A, role: 'BUYER', email: 'buyer0@tenant.test', displayName: 'Buyer Unassigned', propertyId: null },
    { id: AGENCY_A1, tenantId: TENANT_A, role: 'AGENCY', email: 'agency1@tenant.test', displayName: 'Agency One', propertyId: null },
    { id: AGENCY_A2, tenantId: TENANT_A, role: 'AGENCY', email: 'agency2@tenant.test', displayName: 'Agency Two', propertyId: null },
    { id: WORKER_A1, tenantId: TENANT_A, role: 'WORKER', email: 'worker1@tenant.test', displayName: 'Worker One', propertyId: null },
    { id: WORKER_A2, tenantId: TENANT_A, role: 'WORKER', email: 'worker2@tenant.test', displayName: 'Worker Two', propertyId: null },
  ];

  const repo = createInMemoryProductRepository({
    seedUsers: users.map((u) => ({
      tenantId: u.tenantId,
      id: u.id,
      email: u.email,
      role: u.role,
      displayName: u.displayName,
      propertyId: u.propertyId,
      passwordHash: 'test-only-unused-hash',
    })),
  });

  const authByUser = new Map<string, { token: string; sessionDigest: string }>();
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
        iat: Math.floor(nowMs / 1000) - 60,
        exp: Math.floor(nowMs / 1000) + 7200,
      },
      TEST_SECRET
    );
    const tokenHash = hashToken(token);
    await repo.createSession({
      tenantId: u.tenantId,
      jti,
      userId: u.id,
      tokenHash,
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date(nowMs + 7200_000).toISOString(),
      revokedAt: null,
      createdAt: new Date(nowMs).toISOString(),
    });
    authByUser.set(u.id, { token, sessionDigest: tokenHash });
  }

  // Forge a SYSTEM-role raw HMAC token & session explicitly to prove SYSTEM is rejected fail-closed
  const systemUserId = 'f1000000-0000-4000-8000-000000000099';
  const sysJti = crypto.randomUUID();
  const sysPayloadB64 = Buffer.from(
    JSON.stringify({
      sub: systemUserId,
      tenantId: TENANT_A,
      role: 'SYSTEM',
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti: sysJti,
      iat: Math.floor(nowMs / 1000) - 60,
      exp: Math.floor(nowMs / 1000) + 7200,
    }),
    'utf8'
  ).toString('base64url');
  const sysSigB64 = crypto.createHmac('sha256', TEST_SECRET).update(sysPayloadB64, 'utf8').digest('base64url');
  const sysToken = `${sysPayloadB64}.${sysSigB64}`;
  await repo.createSession({
    tenantId: TENANT_A,
    jti: sysJti,
    userId: systemUserId,
    tokenHash: hashToken(sysToken),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date(nowMs + 7200_000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowMs).toISOString(),
  });

  // Cookie session for ADMIN_A1 to test CSRF + Origin enforcement
  const adminSession = buildNewCookieSession({
    tenantId: TENANT_A,
    userId: ADMIN_A1,
    role: 'ADMIN',
    secret: TEST_SECRET,
    nowMs,
  });
  await repo.createCookieSession(adminSession.record);

  const productApiCtx: ProductApiContext = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_SECRET,
    repository: repo,
    adminMfaService: mfaService,
    adminMfaEncKey: TEST_MFA_KEY,
    nowMs: () => nowMs,
  });

  const envData = opts.envMap ?? {};
  const ctx: RemainingOps038ApiContext = {
    productApiCtx,
    pool: opts.pool,
    txRole: opts.txRole,
    envLookup: (key) => envData[key],
  };

  const server = http.createServer(async (req, res) => {
    const handled = await handleRemainingOps038Route(req, res, ctx);
    if (!handled && !res.writableEnded) {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    authByUser,
    sysToken,
    mfaService,
    adminCookieHeader: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`,
    adminCsrfToken: adminSession.csrfToken,
    setNowMs: (ms: number) => {
      nowMs = ms;
    },
    getNowMs: () => nowMs,
    close: () => {
      server.closeAllConnections?.();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function reqJson(
  url: string,
  opts: {
    method?: string;
    token?: string;
    jsonBody?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
  } = {}
) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  let body: string | undefined = opts.rawBody;
  if (opts.jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.jsonBody);
  }
  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers,
    body,
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    parsed = { raw: text };
  }
  return { status: res.status, body: parsed };
}

// ============================================================================
// 4. HTTP Fail-Closed Auth, CSRF, 4-Role RBAC, Own-Scope & 503 Checks
// ============================================================================

test('[EXT038-HTTP-01] Fail-closed 401 unauth, 403 Origin/CSRF, strictly 4-role RBAC (SYSTEM rejected), own-scope & 503 DB_UNAVAILABLE/DB_ROLE_UNSAFE', async () => {
  const mock = createMockExt038Pool();
  const srv = await createTestServer({ pool: mock.pool });
  try {
    const adminTok = srv.authByUser.get(ADMIN_A1)!.token;
    const buyer1Tok = srv.authByUser.get(BUYER_A1)!.token;
    const agency1Tok = srv.authByUser.get(AGENCY_A1)!.token;
    const worker1Tok = srv.authByUser.get(WORKER_A1)!.token;

    // 1. Unauthenticated -> 401
    for (const p of ['/api/v1/ext-038/overview', '/api/v1/ext-038/records', '/api/v1/ext-038/proposals']) {
      const r = await reqJson(`${srv.baseUrl}${p}`);
      assert.equal(r.status, 401, `Expected 401 for unauth ${p}`);
    }

    // 2. Cookie CSRF / Origin guards -> 403
    const badOrigin = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records`, {
      method: 'POST',
      headers: {
        Cookie: srv.adminCookieHeader,
        Origin: 'https://evil.example',
        'X-CSRF-Token': srv.adminCsrfToken,
      },
      jsonBody: {},
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.body.code, 'ORIGIN_FORBIDDEN');

    const missingCsrf = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records`, {
      method: 'POST',
      headers: {
        Cookie: srv.adminCookieHeader,
        Origin: srv.baseUrl,
      },
      jsonBody: {},
    });
    assert.equal(missingCsrf.status, 403);
    assert.equal(missingCsrf.body.code, 'CSRF_INVALID');

    // 3. SYSTEM role rejected fail-closed (401/403; strictly 4 roles only)
    const sysRes = await reqJson(`${srv.baseUrl}/api/v1/ext-038/overview`, { token: srv.sysToken });
    assert.ok(sysRes.status === 401 || sysRes.status === 403, `Expected 401/403 for SYSTEM role, got ${sysRes.status}`);

    // 4. Cross-role destination & own-scope rejection
    const buyerReadsAdmin = await reqJson(
      `${srv.baseUrl}/api/v1/ext-038/records?domainKey=ADMIN_APPROVALS`,
      { token: buyer1Tok }
    );
    assert.equal(buyerReadsAdmin.status, 403);

    const workerReadsAgency = await reqJson(
      `${srv.baseUrl}/api/v1/ext-038/records?destinationId=agency.vault.gst`,
      { token: worker1Tok }
    );
    assert.equal(workerReadsAgency.status, 403);

    const agencyCrossScope = await reqJson(
      `${srv.baseUrl}/api/v1/ext-038/records?ownerUserId=${AGENCY_A2}`,
      { token: agency1Tok }
    );
    assert.equal(agencyCrossScope.status, 403);
    assert.equal(agencyCrossScope.body.code, 'CROSS_SCOPE_FORBIDDEN');

    const workerCrossScope = await reqJson(
      `${srv.baseUrl}/api/v1/ext-038/records`,
      {
        method: 'POST',
        token: worker1Tok,
        jsonBody: {
          destinationId: 'worker.trust.conduct',
          ownerUserId: WORKER_A2,
          targetRef: 'TRUST-1',
          summaryText: 'Cross-worker write must fail closed',
          idempotencyKey: 'cross-worker-1',
        },
      }
    );
    assert.equal(workerCrossScope.status, 403);
    assert.equal(workerCrossScope.body.code, 'CROSS_SCOPE_FORBIDDEN');

    // AGENCY & WORKER cannot access /proposals
    assert.equal(
      (await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals`, { token: agency1Tok })).status,
      403
    );
    assert.equal(
      (await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals`, { token: worker1Tok })).status,
      403
    );

    // 5. DB role unsafe & DB unavailable -> 503
    clearRemainingOps038DbRoleCache(mock.pool);
    mock.setRole({ rolsuper: true, rolbypassrls: false });
    const superRes = await reqJson(`${srv.baseUrl}/api/v1/ext-038/overview`, { token: adminTok });
    assert.equal(superRes.status, 503);
    assert.equal(superRes.body.code, 'DB_ROLE_UNSAFE');

    clearRemainingOps038DbRoleCache(mock.pool);
    mock.setRole({ rolsuper: false, rolbypassrls: false });
    mock.setFailQueries(true);
    const downRes = await reqJson(`${srv.baseUrl}/api/v1/ext-038/overview`, { token: adminTok });
    assert.equal(downRes.status, 503);
    assert.equal(downRes.body.code, 'DB_UNAVAILABLE');
  } finally {
    await srv.close();
  }

  // Null pool -> 503 DB_UNAVAILABLE
  const nullSrv = await createTestServer({ pool: null });
  try {
    const adminTok = nullSrv.authByUser.get(ADMIN_A1)!.token;
    const r = await reqJson(`${nullSrv.baseUrl}/api/v1/ext-038/overview`, { token: adminTok });
    assert.equal(r.status, 503);
    assert.equal(r.body.code, 'DB_UNAVAILABLE');
  } finally {
    await nullSrv.close();
  }
});

// ============================================================================
// 5. Maker != Checker BEFORE <=300s MFA Step-Up + Economic Policy Locks
// ============================================================================

test('[EXT038-HTTP-02] Dual-control proposals: Maker!=Checker enforced BEFORE single-use <=300s MFA step-up & BUYER proposal flow', async () => {
  const mock = createMockExt038Pool();
  const srv = await createTestServer({ pool: mock.pool });
  try {
    const adminMaker = srv.authByUser.get(ADMIN_A1)!;
    const adminChecker = srv.authByUser.get(ADMIN_A2)!;
    const buyer1 = srv.authByUser.get(BUYER_A1)!;
    const buyer2 = srv.authByUser.get(BUYER_A2)!;

    // Enroll ADMIN_A2 in MFA
    const enrolled = await srv.mfaService.beginEnrollment({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      issuer: 'AtithiOps',
      accountLabel: 'admin2@tenant.test',
      sessionDigest: adminChecker.sessionDigest,
      nowMs: srv.getNowMs(),
    });
    const seed = base32Decode(enrolled.secretBase32);
    await srv.mfaService.confirmEnrollment({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: adminChecker.sessionDigest,
      sessionExpiresAt: new Date(srv.getNowMs() + 3600_000).toISOString(),
      enrollmentToken: enrolled.enrollmentToken,
      code: generateTotpCode(seed, srv.getNowMs()),
      nowMs: srv.getNowMs(),
    });

    async function mintGrant(pathStr: string, targetId: string, body: Record<string, unknown>) {
      return srv.mfaService.issueActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        sessionDigest: adminChecker.sessionDigest,
        intentDigest: buildStepUpIntentDigest({
          tenantId: TENANT_A,
          userId: ADMIN_A2,
          action: EXT038_STEP_UP_ACTION,
          method: 'POST',
          path: pathStr,
          targetId: targetId.toLowerCase(),
          body,
        }),
        nowMs: srv.getNowMs(),
      });
    }

    // 1. Create ADMIN rate-card proposal
    const propRes = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals`, {
      method: 'POST',
      token: adminMaker.token,
      jsonBody: {
        destinationId: 'admin.approvals.rate-cards',
        actionCode: 'RATE_CARD_CHANGE',
        targetRef: 'RC-VSP-STEWARD-2027',
        amountPaise: '115000',
        reason: 'Approve Q1 banquet steward base ceiling revision',
        idempotencyKey: 'ext038-prop-1',
        workerFeePaise: 0,
      },
    });
    assert.equal(propRes.status, 201);
    const propId = String((propRes.body.proposal as Record<string, unknown>).id);
    const decidePath = `/api/v1/ext-038/proposals/${propId}/decide`;
    const decideBody = { decision: 'APPROVED', reason: 'Verified hotel rate sheet variance' };

    // Mint Checker grant BEFORE Maker self-approval test to confirm grant is not touched
    const grant = await mintGrant(decidePath, propId, decideBody);

    // 2. Maker self-approval blocked 403 SELF_APPROVAL_FORBIDDEN BEFORE MFA
    const selfRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: adminMaker.token,
      jsonBody: decideBody,
    });
    assert.equal(selfRes.status, 403);
    assert.equal(selfRes.body.code, 'SELF_APPROVAL_FORBIDDEN');

    // 3. Checker missing MFA header -> 403 MFA_STEP_UP_REQUIRED
    const noMfaRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: adminChecker.token,
      jsonBody: decideBody,
    });
    assert.equal(noMfaRes.status, 403);
    assert.equal(noMfaRes.body.code, 'MFA_STEP_UP_REQUIRED');

    // 4. Advance clock past 300s -> expired step-up fails closed (403)
    const issuedAt = srv.getNowMs();
    srv.setNowMs(issuedAt + (EXT038_STEP_UP_TTL_SEC + 5) * 1000);
    const expiredRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: adminChecker.token,
      headers: { 'X-MFA-Step-Up': grant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(expiredRes.status, 403);

    // Reset clock & mint fresh valid grant -> 200 APPROVED + unified_approval_decisions row
    srv.setNowMs(issuedAt + 10_000);
    const freshGrant = await mintGrant(decidePath, propId, decideBody);
    const approveRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: adminChecker.token,
      headers: { 'X-MFA-Step-Up': freshGrant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(approveRes.status, 200);
    assert.equal(mock.unifiedDecisions.length, 1);

    // 5. Re-deciding finalized proposal -> 409 ALREADY_DECIDED
    const alreadyRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: adminChecker.token,
      headers: { 'X-MFA-Step-Up': freshGrant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(alreadyRes.status, 409);
    assert.equal(alreadyRes.body.code, 'ALREADY_DECIDED');

    // 6. P0-03 & P0-05: BUYER Maker != Checker with property scope + MFA on APPROVED (optional on REJECTED)
    const buyerB1 = srv.authByUser.get(BUYER_B1)!;
    const buyerUnassigned = srv.authByUser.get(BUYER_UNASSIGNED)!;

    // Enroll BUYER_A2 in MFA for APPROVED step-up
    const buyerEnrolled = await srv.mfaService.beginEnrollment({
      tenantId: TENANT_A,
      userId: BUYER_A2,
      issuer: 'AtithiOps',
      accountLabel: 'buyer2@tenant.test',
      sessionDigest: buyer2.sessionDigest,
      nowMs: srv.getNowMs(),
    });
    const buyerSeed = base32Decode(buyerEnrolled.secretBase32);
    await srv.mfaService.confirmEnrollment({
      tenantId: TENANT_A,
      userId: BUYER_A2,
      sessionDigest: buyer2.sessionDigest,
      sessionExpiresAt: new Date(srv.getNowMs() + 3600_000).toISOString(),
      enrollmentToken: buyerEnrolled.enrollmentToken,
      code: generateTotpCode(buyerSeed, srv.getNowMs()),
      nowMs: srv.getNowMs(),
    });

    // Unassigned BUYER (propertyId: null) fails closed -> 403 BUYER_PROPERTY_REQUIRED
    const unassignedProp = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals`, {
      method: 'POST',
      token: buyerUnassigned.token,
      jsonBody: {
        destinationId: 'buyer.approvals.early-release',
        actionCode: 'BUYER_EARLY_RELEASE',
        targetRef: 'SHIFT-REL-09',
        amountPaise: '0',
        reason: 'Guest event wrapped early by unassigned account',
        idempotencyKey: 'buyer-unassigned-1',
      },
    });
    assert.equal(unassignedProp.status, 403);
    assert.equal(unassignedProp.body.code, 'BUYER_PROPERTY_REQUIRED');

    const bProp = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals`, {
      method: 'POST',
      token: buyer1.token,
      jsonBody: {
        destinationId: 'buyer.approvals.early-release',
        actionCode: 'BUYER_EARLY_RELEASE',
        targetRef: 'SHIFT-REL-09',
        amountPaise: '0',
        reason: 'Guest event wrapped 45 mins early per banquet captain',
        idempotencyKey: 'buyer-prop-1',
      },
    });
    assert.equal(bProp.status, 201);
    const bPropObj = bProp.body.proposal as Record<string, unknown>;
    assert.equal(bPropObj.makerPropertyId, PROPERTY_A);
    const bPropId = String(bPropObj.id);

    // Cross-property BUYER_B1 cannot see or decide PROPERTY_A proposal
    const buyerB1List = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals`, {
      token: buyerB1.token,
    });
    assert.equal(buyerB1List.status, 200);
    assert.equal((buyerB1List.body.items as unknown[]).length, 0);

    const buyerB1Decide = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals/${bPropId}/decide`, {
      method: 'POST',
      token: buyerB1.token,
      jsonBody: { decision: 'REJECTED', reason: 'Cross property attempt' },
    });
    assert.equal(buyerB1Decide.status, 403);

    // BUYER_A2 APPROVED without MFA step-up fails closed -> 403 MFA_STEP_UP_REQUIRED
    const buyerApproveNoMfa = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals/${bPropId}/decide`, {
      method: 'POST',
      token: buyer2.token,
      jsonBody: { decision: 'APPROVED', reason: 'Confirmed venue early wrap log' },
    });
    assert.equal(buyerApproveNoMfa.status, 403);
    assert.equal(buyerApproveNoMfa.body.code, 'MFA_STEP_UP_REQUIRED');

    // BUYER_A2 APPROVED with fresh <=300s step-up -> 200 with non-NULL mfaGrantId
    const buyerDecidePath = `/api/v1/ext-038/proposals/${bPropId}/decide`;
    const buyerApproveBody = { decision: 'APPROVED', reason: 'Confirmed venue early wrap log' };
    const buyerGrant = await srv.mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: BUYER_A2,
      sessionDigest: buyer2.sessionDigest,
      intentDigest: buildStepUpIntentDigest({
        tenantId: TENANT_A,
        userId: BUYER_A2,
        action: EXT038_STEP_UP_ACTION,
        method: 'POST',
        path: buyerDecidePath,
        targetId: bPropId.toLowerCase(),
        body: buyerApproveBody,
      }),
      nowMs: srv.getNowMs(),
    });
    const buyerDecide = await reqJson(`${srv.baseUrl}${buyerDecidePath}`, {
      method: 'POST',
      token: buyer2.token,
      headers: { 'X-MFA-Step-Up': buyerGrant.stepUpToken },
      jsonBody: buyerApproveBody,
    });
    assert.equal(buyerDecide.status, 200);
    assert.ok((buyerDecide.body.decision as Record<string, unknown>).mfaGrantId);

    // BUYER_A2 REJECTED without MFA succeeds (non-NULL mfa_grant_id only required for APPROVED or ADMIN)
    const bProp2 = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals`, {
      method: 'POST',
      token: buyer1.token,
      jsonBody: {
        destinationId: 'buyer.approvals.early-release',
        actionCode: 'BUYER_EARLY_RELEASE',
        targetRef: 'SHIFT-REL-10',
        amountPaise: '0',
        reason: 'Second early release proposal to test REJECTED flow',
        idempotencyKey: 'buyer-prop-2',
      },
    });
    assert.equal(bProp2.status, 201);
    const bProp2Id = String((bProp2.body.proposal as Record<string, unknown>).id);
    const buyerRejectNoMfa = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals/${bProp2Id}/decide`, {
      method: 'POST',
      token: buyer2.token,
      jsonBody: { decision: 'REJECTED', reason: 'Shift count still required through cleanup' },
    });
    assert.equal(buyerRejectNoMfa.status, 200);
    assert.equal((buyerRejectNoMfa.body.decision as Record<string, unknown>).mfaGrantId, null);
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 6. Economic Policy Locks, Pagination, Exports, Providers, 405 & 413
// ============================================================================

test('[EXT038-HTTP-03] Economic locks (422), keyset pagination, formula-safe CSV/PDF exports, provider 503/501, 405 & 413 keep-alive', async () => {
  const mock = createMockExt038Pool();
  mock.seedManyRecords(ADMIN_A1, 'ADMIN', 'ADMIN_FINANCE', 'admin.finance.payout-batches', 110);
  const srv = await createTestServer({ pool: mock.pool });
  try {
    const adminTok = srv.authByUser.get(ADMIN_A1)!.token;
    const workerTok = srv.authByUser.get(WORKER_A1)!.token;
    const agencyTok = srv.authByUser.get(AGENCY_A1)!.token;

    // 1. Economic policy locks -> 422 ECONOMIC_POLICY_VIOLATION
    for (const badFields of [
      { workerFeePaise: 500 },
      { walletAllowed: true },
      { c2bProfitPaise: 100 },
    ]) {
      const r = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records`, {
        method: 'POST',
        token: workerTok,
        jsonBody: {
          destinationId: 'worker.trust.conduct',
          targetRef: 'TRUST-FEE-01',
          summaryText: 'Zero fee policy lock check',
          idempotencyKey: `eco-${Object.keys(badFields)[0]}`,
          ...badFields,
        },
      });
      assert.equal(r.status, 422);
      assert.equal(r.body.code, 'ECONOMIC_POLICY_VIOLATION');
    }

    // 2. NFKC Indic-digit PII in POST -> 400 PII_OR_SECRET_FORBIDDEN
    const piiPost = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records`, {
      method: 'POST',
      token: workerTok,
      jsonBody: {
        destinationId: 'worker.appeals.evidence',
        targetRef: 'EVD-01',
        summaryText: 'Witness phone ౯౮౪౮౦౧౨౩౪౫ note',
        idempotencyKey: 'pii-post-1',
      },
    });
    assert.equal(piiPost.status, 400);
    assert.equal(piiPost.body.code, 'PII_OR_SECRET_FORBIDDEN');

    // 3. Keyset pagination default 25 / max 100 / invalid cursor 400
    const p1 = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records`, { token: adminTok });
    assert.equal(p1.status, 200);
    assert.equal((p1.body.items as unknown[]).length, 25);
    assert.ok(typeof p1.body.nextCursor === 'string');

    const p2 = await reqJson(
      `${srv.baseUrl}/api/v1/ext-038/records?cursor=${encodeURIComponent(String(p1.body.nextCursor))}`,
      { token: adminTok }
    );
    assert.equal(p2.status, 200);
    assert.equal((p2.body.items as unknown[]).length, 25);

    const pMax = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records?limit=999`, { token: adminTok });
    assert.equal(pMax.status, 200);
    assert.equal((pMax.body.items as unknown[]).length, 100);

    const badCursor = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records?cursor=broken!!`, {
      token: adminTok,
    });
    assert.equal(badCursor.status, 400);
    assert.equal(badCursor.body.code, 'INVALID_CURSOR');

    // 4. Exports (CSV + DRAFT_PDF)
    const csvRes = await reqJson(`${srv.baseUrl}/api/v1/ext-038/exports`, {
      method: 'POST',
      token: adminTok,
      jsonBody: { format: 'CSV', domainKey: 'ADMIN_FINANCE' },
    });
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.body.format, 'CSV');
    assert.equal(csvRes.body.workerFeePaise, 0);

    const pdfRes = await reqJson(`${srv.baseUrl}/api/v1/ext-038/exports`, {
      method: 'POST',
      token: adminTok,
      jsonBody: { format: 'DRAFT_PDF', domainKey: 'ADMIN_FINANCE' },
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.body.watermarked, true);
    const decodedPdf = Buffer.from(String(pdfRes.body.contentBase64), 'base64');
    assert.equal(decodedPdf.subarray(0, 5).toString('ascii'), '%PDF-');

    // 5. Provider execute fails closed 503 when unconfigured
    const provMissing = await reqJson(`${srv.baseUrl}/api/v1/ext-038/providers/execute`, {
      method: 'POST',
      token: agencyTok,
      jsonBody: { providerAction: 'KYB_VERIFY', targetRef: 'KYB-001' },
    });
    assert.equal(provMissing.status, 503);
    assert.equal(provMissing.body.code, 'PROVIDER_NOT_CONFIGURED');

    // 6. 405 & 413 keep-alive socket reuse
    const r405 = await reqJson(`${srv.baseUrl}/api/v1/ext-038/overview`, {
      method: 'POST',
      token: adminTok,
      jsonBody: {},
    });
    assert.equal(r405.status, 405);

    const r413 = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records`, {
      method: 'POST',
      token: adminTok,
      rawBody: JSON.stringify({ pad: 'z'.repeat(20 * 1024) }),
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(r413.status, 413);
    assert.equal(r413.body.code, 'PAYLOAD_TOO_LARGE');

    const reuseRes = await reqJson(`${srv.baseUrl}/api/v1/ext-038/overview`, { token: adminTok });
    assert.equal(reuseRes.status, 200);
  } finally {
    await srv.close();
  }

  // Provider 501 check when mock env vars ARE configured (never fakes settlement)
  const configuredSrv = await createTestServer({
    pool: mock.pool,
    envMap: {
      RAZORPAYX_KEY_ID: 'rzp_test_id',
      RAZORPAYX_KEY_SECRET: 'rzp_test_secret',
      RAZORPAYX_ACCOUNT_NUMBER: 'acc_test_1',
    },
  });
  try {
    const adminTok = configuredSrv.authByUser.get(ADMIN_A1)!.token;
    const provDisabled = await reqJson(`${configuredSrv.baseUrl}/api/v1/ext-038/providers/execute`, {
      method: 'POST',
      token: adminTok,
      jsonBody: { providerAction: 'PAYOUT_BATCH_EXECUTE', targetRef: 'BATCH-001' },
    });
    assert.equal(provDisabled.status, 501);
    assert.equal(provDisabled.body.code, 'PROVIDER_EXECUTION_DISABLED');
    assert.equal(provDisabled.body.liveExecutionEnabled, false);
  } finally {
    await configuredSrv.close();
  }
});

// ============================================================================
// 7. P0 Regression Tests: P0-02 PII Screens, P0-04 Tx Role, P0-08 & UI Gates
// ============================================================================

test('[EXT038-P0-FIX] P0-02 targetRef/idempotencyKey PII blocks & P0-04 BEGIN/SET LOCAL/COMMIT/ROLLBACK role check', async () => {
  const mock = createMockExt038Pool();
  const srv = await createTestServer({ pool: mock.pool, txRole: 'app_runtime' });
  try {
    const adminTok = srv.authByUser.get(ADMIN_A1)!.token;
    const workerTok = srv.authByUser.get(WORKER_A1)!.token;

    // P0-04: First request runs preflight role check strictly inside BEGIN ... SET LOCAL ROLE ... pg_roles ... COMMIT
    const ovRes = await reqJson(`${srv.baseUrl}/api/v1/ext-038/overview`, { token: adminTok });
    assert.equal(ovRes.status, 200);
    assert.equal(ovRes.body.totalExt038Destinations, 37);
    const beginIdx = mock.txHistory.indexOf('BEGIN');
    const setRoleIdx = mock.txHistory.findIndex((q) => /^SET LOCAL ROLE app_runtime$/i.test(q));
    const pgRolesIdx = mock.txHistory.findIndex((q) => /FROM pg_roles/i.test(q));
    const commitIdx = mock.txHistory.indexOf('COMMIT');
    assert.ok(beginIdx >= 0 && setRoleIdx > beginIdx && pgRolesIdx > setRoleIdx && commitIdx > pgRolesIdx);

    // P0-04 ROLLBACK when pg_roles query throws inside transaction
    clearRemainingOps038DbRoleCache(mock.pool);
    mock.txHistory.length = 0;
    mock.setFailRoleCheck(true);
    const errRoleRes = await reqJson(`${srv.baseUrl}/api/v1/ext-038/overview`, { token: adminTok });
    assert.equal(errRoleRes.status, 503);
    assert.ok(mock.txHistory.some((q) => q === 'ROLLBACK'));
    mock.setFailRoleCheck(false);
    clearRemainingOps038DbRoleCache(mock.pool);

    // P0-02: PII in targetRef & idempotencyKey blocked across /records, /proposals, /providers/execute
    const piiTargetRec = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records`, {
      method: 'POST',
      token: workerTok,
      jsonBody: {
        destinationId: 'worker.trust.conduct',
        targetRef: 'ABCDE1234F',
        summaryText: 'Safe summary text here',
        idempotencyKey: 'safe-idem-key-1',
      },
    });
    assert.equal(piiTargetRec.status, 400);
    assert.equal(piiTargetRec.body.code, 'PII_OR_SECRET_FORBIDDEN');

    const piiIdemRec = await reqJson(`${srv.baseUrl}/api/v1/ext-038/records`, {
      method: 'POST',
      token: workerTok,
      jsonBody: {
        destinationId: 'worker.trust.conduct',
        targetRef: 'TRUST-REF-1',
        summaryText: 'Safe summary text here',
        idempotencyKey: '9876543210',
      },
    });
    assert.equal(piiIdemRec.status, 400);
    assert.equal(piiIdemRec.body.code, 'PII_OR_SECRET_FORBIDDEN');

    const piiTargetProp = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals`, {
      method: 'POST',
      token: adminTok,
      jsonBody: {
        destinationId: 'admin.approvals.rate-cards',
        actionCode: 'RATE_CARD_CHANGE',
        targetRef: 'ops@hotel.test',
        amountPaise: '100',
        reason: 'Safe justification text here',
        idempotencyKey: 'safe-idem-prop-1',
      },
    });
    assert.equal(piiTargetProp.status, 400);

    const piiIdemProp = await reqJson(`${srv.baseUrl}/api/v1/ext-038/proposals`, {
      method: 'POST',
      token: adminTok,
      jsonBody: {
        destinationId: 'admin.approvals.rate-cards',
        actionCode: 'RATE_CARD_CHANGE',
        targetRef: 'RC-SAFE-01',
        amountPaise: '100',
        reason: 'Safe justification text here',
        idempotencyKey: 'ABCDE1234F',
      },
    });
    assert.equal(piiIdemProp.status, 400);

    const piiProv = await reqJson(`${srv.baseUrl}/api/v1/ext-038/providers/execute`, {
      method: 'POST',
      token: adminTok,
      jsonBody: {
        providerAction: 'PAYOUT_BATCH_EXECUTE',
        targetRef: 'ABCDE1234F',
      },
    });
    assert.equal(piiProv.status, 400);
  } finally {
    await srv.close();
  }
});

test('[EXT038-UI-STATIC] P0-08 PG16/E2E assertions & UI panel invariants (no type=password, loading=true, no prefilled defaults, no Standby Pool)', () => {
  const pg16Src = fs.readFileSync(path.resolve(process.cwd(), 'server/remainingOps038.pg16.test.ts'), 'utf8');
  assert.equal(/if\s*\(\s*privRes\.rows\.length\s*>\s*0\s*\)/i.test(pg16Src), false);

  const e2eSrc = fs.readFileSync(path.resolve(process.cwd(), 'e2e/remaining038.spec.ts'), 'utf8');
  assert.equal(/test\.skip\s*\(/i.test(e2eSrc), false);
  assert.equal(/404/.test(e2eSrc), false);

  const panelDir = path.resolve(process.cwd(), 'src/components');
  const panelFiles = fs.readdirSync(panelDir).filter((f) => /^V4Ext.*Panel\.tsx$/.test(f));
  assert.equal(panelFiles.length, 11);

  for (const file of panelFiles) {
    const src = fs.readFileSync(path.join(panelDir, file), 'utf8');
    assert.equal(/type=["']password["']/i.test(src), false, `${file} must not contain type="password"`);
    assert.match(src, /const \[loading, setLoading\] = useState\(true\)/, `${file} must init loading=true`);
    assert.equal(/useState\(['"](?:RELEASE-CHECK|BATCH-01|KYB-CHECK|RC-BANQUET-01|RATE-PROP-01|125000|DBT-BATCH-2026-12|LEAD-BRIEF-01|DPDP-RET-2027|TENANT-HOTEL-VSP|QUOTA-TENANT-01|GATE-BANQUET-B1|SHIFT-RPT-101|SHIFT-AMD-09|PARTNER-AGY-01|AGY-KYB-2027|STBY-POOL-01|APPEAL-WRK-01)['"]\)/.test(src), false, `${file} must not prefill fictional target/amount defaults`);
    assert.equal(/['"](?:RELEASE-CHECK|BATCH-01|KYB-CHECK)['"]/.test(src), false, `${file} must not fall back to canned provider targetRef`);
  }

  const relSrc = fs.readFileSync(path.join(panelDir, 'V4ExtAgencyReliabilityPanel.tsx'), 'utf8');
  assert.equal(/standby\.pool|Standby Pool/i.test(relSrc), false);
});
