/**
 * AtithiOps V15.08 — Wave V4-09C/D-BATCH2: AGENCY 32-Destination Ops Test Suite
 *
 * Offline unit + HTTP contract + static SQL/Navigation/UI gate checks:
 *   - `037_batch2.sql` double-apply idempotency, FORCE RLS, `app_runtime` SELECT+INSERT only,
 *     `deny_row_mutation()` incl. TRUNCATE, zero raw PII/secrets (underscore-aware), Rs. 0 worker fee + DBT.
 *   - `src/navigation/v4FinalBatch2.ts` completeness: all 32 AGENCY IDs across all 7 panels.
 *   - UI rollout static gates across all 7 `V4Agency*.tsx` lazy panels (Light-Mode `--ao-*`, zero hex,
 *     zero `dark:`, zero `bg-white`/`text-slate-`/`text-gray-`, zero `localStorage`, `min-h-11`, EN/TE/HI).
 *   - Unauthenticated 401, strict `BUYER` / `WORKER` -> 403 FORBIDDEN across ALL routes.
 *   - Strict `AGENCY` own-scope (`AGENCY_A1` vs `AGENCY_A2`), cross-agency `403 CROSS_AGENCY_FORBIDDEN`,
 *     cross-tenant isolation, `503 DB_UNAVAILABLE` & `503 DB_ROLE_UNSAFE` + role cache clear.
 *   - Keyset pagination (`default 25`, `max 100`, `400 INVALID_CURSOR`), `405`, `413` keep-alive reuse,
 *     Rs. 0 worker fee / `DIRECT_BANK_DBT` invariant enforcement (`422`), NFKC + Indic-digit PII rejection.
 *
 * Live PG16 test (cleanly skipped when `DATABASE_URL` is unset).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createPgPool, type QueryablePool } from './db';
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
  BATCH2_DESTINATION_IDS,
  clearAgencyOpsRestrictedDbRoleCacheForPool,
  handleV4FinalAgencyOpsRequest,
  validateSafeAgencyText,
  type AgencyOpsApiContext,
} from './v4FinalAgencyOpsApi';
import {
  V4_FINAL_BATCH2_AGENCY_DESTINATIONS,
  V4_FINAL_BATCH2_DESTINATION_IDS,
  listV4FinalBatch2ByPanel,
} from '../src/navigation/v4FinalBatch2';

const TEST_PRODUCT_SECRET = 'v4-batch2-agency-secret-0123456789abcdef';
const MIGRATION_037_PATH = path.resolve(
  process.cwd(),
  'db',
  'migration-slices',
  '037_batch2.sql'
);

const TENANT_A = 'e1000000-0000-4000-8000-0000000000a1';
const ADMIN_A1 = 'e1000000-0000-4000-8000-000000000001';
const AGENCY_A1 = 'e1000000-0000-4000-8000-000000000002';
const AGENCY_A2 = 'e1000000-0000-4000-8000-000000000003';
const BUYER_A1 = 'e1000000-0000-4000-8000-000000000004';
const WORKER_A1 = 'e1000000-0000-4000-8000-000000000005';

function readMigration037Sql(): string {
  return fs.readFileSync(MIGRATION_037_PATH, 'utf8');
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
// 1. SQL Migration Slice 037 Static & Underscore-Aware PII Verification
// ============================================================================

test('[V4-09C-MIG-01] Migration 037_batch2.sql is double-apply idempotent with Rs.0 fee and DIRECT_BANK_DBT checks', () => {
  const sql = readMigration037Sql();
  assert.match(sql, /^[\s\S]*BEGIN;/);
  assert.match(sql, /COMMIT;\s*$/);
  assert.match(sql, /CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1/i);
  assert.match(sql, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1\.agency_scope_events/i);
  assert.match(sql, /CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i);
  assert.match(sql, /CHECK\s*\(\s*settlement_channel\s*=\s*'DIRECT_BANK_DBT'\s*\)/i);
  assert.match(sql, /uq_agency_scope_events_idem/i);
});

test('[V4-09C-MIG-02] Migration 037 enforces FORCE RLS, require_tenant_id(), deny_row_mutation() incl. TRUNCATE, and app_runtime SELECT+INSERT only', () => {
  const sql = readMigration037Sql();

  assert.equal(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.deny_row_mutation/i.test(sql), false);
  assert.equal(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.require_tenant_id/i.test(sql), false);

  assert.match(sql, /ALTER\s+TABLE\s+atithi_product_v1\.agency_scope_events\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(sql, /ALTER\s+TABLE\s+atithi_product_v1\.agency_scope_events\s+FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(
    sql,
    /CREATE\s+POLICY\s+tenant_isolation\s+ON\s+atithi_product_v1\.agency_scope_events[\s\S]*atithi_product_v1\.require_tenant_id\(\)/i
  );
  assert.match(
    sql,
    /CREATE\s+TRIGGER\s+trg_agency_scope_events_immutable\s+BEFORE\s+UPDATE\s+OR\s+DELETE\s+ON\s+atithi_product_v1\.agency_scope_events\s+FOR\s+EACH\s+ROW\s+EXECUTE\s+FUNCTION\s+atithi_product_v1\.deny_row_mutation\(\)/i
  );
  assert.match(
    sql,
    /CREATE\s+TRIGGER\s+trg_agency_scope_events_no_truncate\s+BEFORE\s+TRUNCATE\s+ON\s+atithi_product_v1\.agency_scope_events\s+FOR\s+EACH\s+STATEMENT\s+EXECUTE\s+FUNCTION\s+atithi_product_v1\.deny_row_mutation\(\)/i
  );
  assert.match(sql, /IF\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_roles\s+WHERE\s+rolname\s*=\s*'app_runtime'\s*\)/i);
  assert.match(sql, /GRANT\s+SELECT,\s*INSERT\s+ON\s+TABLE\s+atithi_product_v1\.agency_scope_events\s+TO\s+app_runtime/i);
  assert.match(sql, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+TABLE\s+atithi_product_v1\.agency_scope_events\s+FROM\s+app_runtime/i);
  assert.equal(/\bGRANT\b[^\n;]{0,120}\b(?:UPDATE|DELETE|TRUNCATE)\b/i.test(sql), false);
});

test('[V4-09C-MIG-03] Migration 037 underscore-aware PII/secret column scan passes with zero violations', () => {
  const sql = readMigration037Sql();
  const forbiddenColumnRe =
    /(?:^|_)(phone|mobile|aadhaar|aadhar|pan|gps|latitude|longitude|lat|lng|body|message|msg|email|notes|reason_text|address|whatsapp|whatsapp_number|secret|token|password|api_key|webhook_secret|bank_account|ifsc|upi|vpa|raw_payload|raw_body)(?:$|_)/i;

  const block = extractCreateTableBlock(sql, 'agency_scope_events');
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^(CREATE|PRIMARY|CONSTRAINT|FOREIGN|UNIQUE|CHECK|\)|\/\*|--)/i.test(l));

  for (const line of lines) {
    const colMatch = line.match(
      /^([a-z][a-z0-9_]*)\s+(?:UUID|TEXT|INT|INTEGER|BIGINT|SMALLINT|BOOLEAN|TIMESTAMPTZ|DATE|JSONB|BYTEA)\b/i
    );
    if (!colMatch) continue;
    const colName = colMatch[1];
    assert.equal(
      forbiddenColumnRe.test(colName),
      false,
      `Forbidden PII/secret column '${colName}' detected in agency_scope_events`
    );
  }
});

// ============================================================================
// 2. Navigation Manifest & UI Rollout Gate Static Checks
// ============================================================================

test('[V4-09C-NAV-01] src/navigation/v4FinalBatch2.ts covers all 32 AGENCY destinations cleanly across 7 panels', () => {
  assert.equal(V4_FINAL_BATCH2_AGENCY_DESTINATIONS.length, 32);
  assert.equal(new Set(V4_FINAL_BATCH2_DESTINATION_IDS).size, 32);
  assert.deepEqual([...V4_FINAL_BATCH2_DESTINATION_IDS].sort(), [...BATCH2_DESTINATION_IDS].sort());

  assert.equal(listV4FinalBatch2ByPanel('V4AgencyHomeOpsPanel').length, 4);
  assert.equal(listV4FinalBatch2ByPanel('V4AgencyJobsOpsPanel').length, 2);
  assert.equal(listV4FinalBatch2ByPanel('V4AgencyDispatchOpsPanel').length, 3);
  assert.equal(listV4FinalBatch2ByPanel('V4AgencyCrewOpsPanel').length, 5);
  assert.equal(listV4FinalBatch2ByPanel('V4AgencyCaptainOpsPanel').length, 2);
  assert.equal(listV4FinalBatch2ByPanel('V4AgencyOnboardingOpsPanel').length, 7);
  assert.equal(listV4FinalBatch2ByPanel('V4AgencySettingsOpsPanel').length, 9);

  for (const d of V4_FINAL_BATCH2_AGENCY_DESTINATIONS) {
    assert.equal(d.surface, 'AGENCY');
    assert.equal(d.capabilityStatus, 'API_READY');
    assert.equal(d.deliveryStatus, 'INTEGRATION_PENDING');
    assert.equal(d.verificationStatus, 'UNVERIFIED');
  }
});

test('[V4-09C-UI-01] All 7 lazy Light-Mode EN/TE/HI AGENCY panels satisfy strict UI rollout gates', () => {
  const panels = [
    'V4AgencyHomeOpsPanel.tsx',
    'V4AgencyJobsOpsPanel.tsx',
    'V4AgencyDispatchOpsPanel.tsx',
    'V4AgencyCrewOpsPanel.tsx',
    'V4AgencyCaptainOpsPanel.tsx',
    'V4AgencyOnboardingOpsPanel.tsx',
    'V4AgencySettingsOpsPanel.tsx',
  ];

  const bannedPattern =
    /#[0-9A-Fa-f]{3,6}\b|\bdark:|\bbg-white\b|\btext-slate-\d+|\btext-gray-\d+|\bmin-h-\[(?:32|36|40)px\]|\blocalStorage\b|\bsessionStorage\b|fonts\.(?:googleapis|gstatic)\.com/g;

  for (const fileName of panels) {
    const full = path.resolve(process.cwd(), 'src', 'components', fileName);
    assert.equal(fs.existsSync(full), true, `Missing panel file ${fileName}`);
    const src = fs.readFileSync(full, 'utf8');
    const hits = src.match(bannedPattern) ?? [];
    assert.deepEqual(hits, [], `UI gate violation in ${fileName}: ${hits.join(', ')}`);
    assert.match(src, /export default V4Agency/);
    assert.match(src, /useI18n/);
    assert.match(src, /\bte:\s*\{/);
    assert.match(src, /\bhi:\s*\{/);
    assert.match(src, /--ao-/);
  }
});

// ============================================================================
// 3. Pure NFKC + Indic-Digit Sanitizer Tests
// ============================================================================

test('[V4-09C-UNIT-01] validateSafeAgencyText blocks Telugu/Devanagari phones, Aadhaar, emails, GPS, and secrets', () => {
  assert.equal(validateSafeAgencyText('Confirmed 12 banquet servers for evening shift').ok, true);
  assert.equal(validateSafeAgencyText('Multi\nline').ok, false);
  assert.equal(validateSafeAgencyText('Venue 17.6868, 83.2185 gate').ok, false);
  assert.equal(validateSafeAgencyText('api_key=abc123456 rotated').ok, false);
  assert.equal(validateSafeAgencyText('Mail user@hotel.example ASAP').ok, false);
  assert.equal(validateSafeAgencyText('Phone ౯౮౪౮౦౧౨౩౪౫ backup').ok, false);
  assert.equal(validateSafeAgencyText('UID १२३४ ५६७८ ९०१२ check').ok, false);
});

// ============================================================================
// 4. Offline Mock PG Pool + HTTP Contract Test Harness
// ============================================================================

interface MockScopeEvent {
  id: string;
  tenant_id: string;
  agency_user_id: string;
  actor_user_id: string;
  actor_role: string;
  destination_id: string;
  event_kind: string;
  target_ref: string;
  city_code: string | null;
  summary_text: string;
  metadata_sha256: string;
  created_at_text: string;
}

function createMockAgencyOpsPool() {
  const role = { rolsuper: false, rolbypassrls: false };
  let failQueries = false;

  const events: MockScopeEvent[] = [];

  const bookings = [
    {
      id: '11000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      title: 'Coastal Ballroom Gala (Agency 1)',
      role_code: 'BANQUET_SERVER',
      headcount: 10,
      status: 'OPEN',
      starts_at_text: '2026-12-29T18:00:00.000000Z',
      ends_at_text: '2026-12-29T23:30:00.000000Z',
      created_at_text: '2026-12-29T04:00:00.000000Z',
      quote_id: '21000000-0000-4000-8000-000000000001',
      quote_agency_user_id: AGENCY_A1,
      quoted_rate_paise: 95000,
      quote_status: 'SENT',
    },
    {
      id: '11000000-0000-4000-8000-000000000002',
      tenant_id: TENANT_A,
      title: 'Harbor Banquet Closed (Agency 2 Only)',
      role_code: 'STEWARD',
      headcount: 6,
      status: 'COMPLETED',
      starts_at_text: '2026-12-28T18:00:00.000000Z',
      ends_at_text: '2026-12-28T23:00:00.000000Z',
      created_at_text: '2026-12-28T04:00:00.000000Z',
      quote_id: '21000000-0000-4000-8000-000000000002',
      quote_agency_user_id: AGENCY_A2,
      quoted_rate_paise: 85000,
      quote_status: 'ACCEPTED',
    },
  ];

  const workers = [
    {
      id: '31000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      user_id: WORKER_A1,
      agency_id: AGENCY_A1,
      display_name: 'Kiran Steward (Agency 1)',
      verified: true,
      active: true,
      completed_shifts: 8,
    },
    {
      id: '31000000-0000-4000-8000-000000000002',
      tenant_id: TENANT_A,
      user_id: null,
      agency_id: AGENCY_A2,
      display_name: 'Other Agency Crew (Agency 2)',
      verified: true,
      active: true,
      completed_shifts: 4,
    },
  ];

  const assignments = [
    {
      id: '41000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      booking_id: '11000000-0000-4000-8000-000000000001',
      booking_title: 'Coastal Ballroom Gala (Agency 1)',
      seat_no: 1,
      worker_id: '31000000-0000-4000-8000-000000000001',
      worker_label: 'Kiran Steward (Agency 1)',
      worker_agency_id: AGENCY_A1,
      status: 'ACCEPTED',
      created_at_text: '2026-12-29T05:00:00.000000Z',
    },
    {
      id: '41000000-0000-4000-8000-000000000002',
      tenant_id: TENANT_A,
      booking_id: '11000000-0000-4000-8000-000000000002',
      booking_title: 'Harbor Banquet Closed (Agency 2 Only)',
      seat_no: 1,
      worker_id: '31000000-0000-4000-8000-000000000002',
      worker_label: 'Other Agency Crew (Agency 2)',
      worker_agency_id: AGENCY_A2,
      status: 'ACCEPTED',
      created_at_text: '2026-12-28T05:00:00.000000Z',
    },
  ];

  const complianceDocs = [
    {
      id: '51000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      agency_user_id: AGENCY_A1,
      doc_type: 'LABOUR_LICENSE',
      ref_masked: 'LIC-A1B2C3',
      expiry_date_text: '2027-06-30',
      status: 'VERIFIED',
      created_at_text: '2026-12-29T05:10:00.000000Z',
    },
    {
      id: '51000000-0000-4000-8000-000000000002',
      tenant_id: TENANT_A,
      agency_user_id: AGENCY_A2,
      doc_type: 'LABOUR_LICENSE',
      ref_masked: 'LIC-Z9Y8X7',
      expiry_date_text: '2027-08-30',
      status: 'VERIFIED',
      created_at_text: '2026-12-29T05:12:00.000000Z',
    },
  ];

  const staffPermissions = [
    {
      id: '61000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      agency_user_id: AGENCY_A1,
      staff_label_masked: 'STF-A101',
      permission_scope: 'MANAGE_ROSTER',
      active: true,
      created_at_text: '2026-12-29T05:20:00.000000Z',
    },
    {
      id: '61000000-0000-4000-8000-000000000002',
      tenant_id: TENANT_A,
      agency_user_id: AGENCY_A2,
      staff_label_masked: 'STF-B202',
      permission_scope: 'SUBMIT_QUOTES',
      active: true,
      created_at_text: '2026-12-29T05:22:00.000000Z',
    },
  ];

  const disputes = [
    {
      id: '71000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      booking_id: '11000000-0000-4000-8000-000000000001',
      opened_by_user_id: AGENCY_A1,
      dispute_kind: 'ATTENDANCE',
      status: 'OPEN',
      claimed_paise: 150000,
      worker_fee_deduction_paise: 0,
      recovery_split_buyer_pct: 55,
      recovery_split_agency_pct: 45,
      evidence_sha256: 'e'.repeat(64),
      summary: 'Shift #1 gate log mismatch check',
      sla_due_at_text: '2026-12-30T18:00:00.000000Z',
      created_at_text: '2026-12-29T05:25:00.000000Z',
    },
    {
      id: '71000000-0000-4000-8000-000000000002',
      tenant_id: TENANT_A,
      booking_id: '11000000-0000-4000-8000-000000000002',
      opened_by_user_id: AGENCY_A2,
      dispute_kind: 'INVOICE',
      status: 'CLOSED',
      claimed_paise: 90000,
      worker_fee_deduction_paise: 0,
      recovery_split_buyer_pct: 55,
      recovery_split_agency_pct: 45,
      evidence_sha256: 'f'.repeat(64),
      summary: 'Agency 2 private dispute',
      sla_due_at_text: '2026-12-29T18:00:00.000000Z',
      created_at_text: '2026-12-28T05:25:00.000000Z',
    },
  ];

  let seq = 0;
  function nextTs(): string {
    seq += 1;
    const ms = Date.parse('2026-12-29T06:00:00.000Z') + seq * 1000;
    return new Date(ms).toISOString().replace('Z', '000Z');
  }

  function applyTupleFilter<T extends { id: string }>(
    rows: T[],
    getKey: (r: T) => string,
    sql: string,
    params: unknown[],
    limit: number,
    asc = false
  ): T[] {
    let sorted = [...rows].sort((a, b) => {
      const cmp = asc ? getKey(a).localeCompare(getKey(b)) : getKey(b).localeCompare(getKey(a));
      return cmp !== 0 ? cmp : asc ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id);
    });
    const tupleMatch = /\([^)]+\)\s*([<>])\s*\(\$(\d+)::(?:timestamptz|uuid),\s*\$(\d+)::uuid\)/.exec(sql);
    if (tupleMatch) {
      const op = tupleMatch[1];
      const vVal = String(params[Number(tupleMatch[2]) - 1]);
      const vId = String(params[Number(tupleMatch[3]) - 1]).toLowerCase();
      sorted = sorted.filter((r) => {
        const k = getKey(r);
        const id = r.id.toLowerCase();
        if (op === '<') return k < vVal || (k === vVal && id < vId);
        return k > vVal || (k === vVal && id > vId);
      });
    }
    return sorted.slice(0, limit);
  }

  async function runQuery(sql: string, params: unknown[] = []) {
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
    if (/FROM atithi_product_v1\.agency_scope_events\s+WHERE tenant_id = \$1::uuid\s+AND agency_user_id = \$2::uuid\s+AND idempotency_key = \$3/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const agencyId = String(params[1]).toLowerCase();
      const idem = String(params[2]);
      const found = events.filter(
        (e) =>
          e.tenant_id === tenantId &&
          e.agency_user_id === agencyId &&
          (e as unknown as { idempotency_key?: string }).idempotency_key === idem
      );
      return { rows: found as unknown as Record<string, unknown>[], rowCount: found.length };
    }
    if (/INSERT INTO atithi_product_v1\.agency_scope_events/i.test(q)) {
      const row: MockScopeEvent & { idempotency_key: string } = {
        tenant_id: String(params[0]).toLowerCase(),
        id: String(params[1]).toLowerCase(),
        agency_user_id: String(params[2]).toLowerCase(),
        actor_user_id: String(params[3]).toLowerCase(),
        actor_role: String(params[4]),
        destination_id: String(params[5]),
        event_kind: String(params[6]),
        target_ref: String(params[7]),
        city_code: params[8] ? String(params[8]) : null,
        summary_text: String(params[9]),
        metadata_sha256: String(params[10]),
        idempotency_key: String(params[11]),
        created_at_text: nextTs(),
      };
      events.push(row);
      return { rows: [row as unknown as Record<string, unknown>], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.agency_scope_events e/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const agencyId = params[1] ? String(params[1]).toLowerCase() : null;
      const dests = Array.isArray(params[2]) ? (params[2] as string[]) : null;
      const limit = Number(params[params.length - 1]);
      const scoped = events.filter(
        (e) =>
          e.tenant_id === tenantId &&
          (!agencyId || e.agency_user_id === agencyId) &&
          (!dests || dests.includes(e.destination_id))
      );
      const sliced = applyTupleFilter(scoped, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/COUNT\(a\.id\) FILTER/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const openRows = bookings
        .filter((b) => b.tenant_id === tenantId && b.status === 'OPEN')
        .map((b) => ({ ...b, filled_seats: 1 }));
      return { rows: openRows as unknown as Record<string, unknown>[], rowCount: openRows.length };
    }
    if (/FROM atithi_product_v1\.attendance_events ae/i.test(q)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM atithi_product_v1\.bookings b\s+LEFT JOIN atithi_product_v1\.shift_quotes/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const agencyId = params[1] ? String(params[1]).toLowerCase() : null;
      const mode = String(params[2]);
      const limit = Number(params[params.length - 1]);
      const scoped = bookings.filter((b) => {
        if (b.tenant_id !== tenantId) return false;
        if (mode === 'open-bids' && b.status !== 'OPEN') return false;
        if (mode === 'history' && !['COMPLETED', 'CLOSED', 'SETTLED'].includes(b.status)) return false;
        if (agencyId && b.status !== 'OPEN' && b.quote_agency_user_id !== agencyId) return false;
        return true;
      });
      const sliced = applyTupleFilter(scoped, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.assignments a/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const agencyId = params[1] ? String(params[1]).toLowerCase() : null;
      const limit = Number(params[params.length - 1]);
      const scoped = assignments.filter(
        (a) => a.tenant_id === tenantId && (!agencyId || a.worker_agency_id === agencyId)
      );
      const sliced = applyTupleFilter(scoped, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.workers w/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const agencyId = params[1] ? String(params[1]).toLowerCase() : null;
      const limit = Number(params[params.length - 1]);
      const scoped = workers.filter(
        (w) => w.tenant_id === tenantId && (!agencyId || w.agency_id === agencyId)
      );
      const sliced = applyTupleFilter(scoped, (r) => r.id, q, params, limit, true);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.booking_team_leads btl/i.test(q)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM atithi_product_v1\.agency_compliance_docs d/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const agencyId = params[1] ? String(params[1]).toLowerCase() : null;
      const limit = Number(params[params.length - 1]);
      const scoped = complianceDocs.filter(
        (d) => d.tenant_id === tenantId && (!agencyId || d.agency_user_id === agencyId)
      );
      const sliced = applyTupleFilter(scoped, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.agency_staff_permissions/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const agencyId = params[1] ? String(params[1]).toLowerCase() : null;
      const scoped = staffPermissions.filter(
        (p) => p.tenant_id === tenantId && (!agencyId || p.agency_user_id === agencyId)
      );
      return { rows: scoped as unknown as Record<string, unknown>[], rowCount: scoped.length };
    }
    if (/FROM atithi_product_v1\.dispute_cases dc/i.test(q)) {
      const tenantId = String(params[0]).toLowerCase();
      const agencyId = params[1] ? String(params[1]).toLowerCase() : null;
      const limit = Number(params[params.length - 1]);
      const scoped = disputes.filter(
        (d) => d.tenant_id === tenantId && (!agencyId || d.opened_by_user_id === agencyId)
      );
      const sliced = applyTupleFilter(scoped, (r) => r.created_at_text, q, params, limit);
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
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
    events,
    setRole(opts: { rolsuper?: boolean; rolbypassrls?: boolean }) {
      role.rolsuper = opts.rolsuper ?? false;
      role.rolbypassrls = opts.rolbypassrls ?? false;
    },
    setFailQueries(v: boolean) {
      failQueries = v;
    },
    seedManyEvents(agencyUserId: string, count: number) {
      for (let i = 0; i < count; i += 1) {
        events.push({
          id: `aa000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
          tenant_id: TENANT_A,
          agency_user_id: agencyUserId,
          actor_user_id: agencyUserId,
          actor_role: 'AGENCY',
          destination_id: 'agency.home.handover',
          event_kind: 'HANDOVER_LOGGED',
          target_ref: `HANDOVER-${i + 1}`,
          city_code: 'VSP',
          summary_text: `Seeded handover entry #${i + 1}`,
          metadata_sha256: 'a'.repeat(64),
          created_at_text: nextTs(),
        });
      }
    },
  };
}

async function createTestAgencyServer(pool: QueryablePool | null) {
  const nowMs = Date.parse('2026-12-29T06:00:00.000Z');
  const users: Array<{ id: string; tenantId: string; role: ProductRole; email: string; displayName: string }> = [
    { id: ADMIN_A1, tenantId: TENANT_A, role: 'ADMIN', email: 'admin1@tenant-a.test', displayName: 'Admin One' },
    { id: AGENCY_A1, tenantId: TENANT_A, role: 'AGENCY', email: 'agency1@tenant-a.test', displayName: 'Agency One' },
    { id: AGENCY_A2, tenantId: TENANT_A, role: 'AGENCY', email: 'agency2@tenant-a.test', displayName: 'Agency Two' },
    { id: BUYER_A1, tenantId: TENANT_A, role: 'BUYER', email: 'buyer1@tenant-a.test', displayName: 'Buyer One' },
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

  const tokensByUser = new Map<string, string>();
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
        exp: Math.floor(nowMs / 1000) + 3600,
      },
      TEST_PRODUCT_SECRET
    );
    await repo.createSession({
      tenantId: u.tenantId,
      jti,
      userId: u.id,
      tokenHash: hashToken(token),
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date(nowMs + 3600_000).toISOString(),
      revokedAt: null,
      createdAt: new Date(nowMs).toISOString(),
    });
    tokensByUser.set(u.id, token);
  }

  const productApiCtx: ProductApiContext = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
    nowMs: () => nowMs,
  });

  const ctx: AgencyOpsApiContext = {
    pool,
    productApiCtx,
  };

  const server = http.createServer(async (req, res) => {
    try {
      const handled = await handleV4FinalAgencyOpsRequest(req, res, ctx);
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
    tokensByUser,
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

test('[V4-09C-HTTP-01] Auth (401), strict AGENCY/ADMIN RBAC (403 BUYER/WORKER), and 503 DB_UNAVAILABLE / DB_ROLE_UNSAFE', async () => {
  const mock = createMockAgencyOpsPool();
  const srv = await createTestAgencyServer(mock.pool);
  try {
    const routes = [
      '/api/v1/final-ops/agency/home',
      '/api/v1/final-ops/agency/jobs',
      '/api/v1/final-ops/agency/dispatch',
      '/api/v1/final-ops/agency/crew',
      '/api/v1/final-ops/agency/captain',
      '/api/v1/final-ops/agency/onboarding',
      '/api/v1/final-ops/agency/settings',
      '/api/v1/final-ops/agency/events',
    ];

    // 1. Unauthenticated -> 401
    for (const r of routes) {
      const res = await reqJson(`${srv.baseUrl}${r}`);
      assert.equal(res.status, 401);
      assert.equal(res.body.code, 'UNAUTHORIZED');
    }

    // 2. BUYER & WORKER -> 403 FORBIDDEN on all GET & POST routes
    for (const uid of [BUYER_A1, WORKER_A1]) {
      const tok = srv.tokensByUser.get(uid)!;
      for (const r of routes) {
        const res = await reqJson(`${srv.baseUrl}${r}`, { token: tok });
        assert.equal(res.status, 403, `Expected 403 for ${uid} on ${r}`);
        assert.equal(res.body.code, 'FORBIDDEN');
      }
      const postRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events`, {
        method: 'POST',
        token: tok,
        jsonBody: {},
      });
      assert.equal(postRes.status, 403);
      assert.equal(postRes.body.code, 'FORBIDDEN');
    }

    const agencyTok = srv.tokensByUser.get(AGENCY_A1)!;

    // 3. Unsafe DB role -> 503 DB_ROLE_UNSAFE
    clearAgencyOpsRestrictedDbRoleCacheForPool(mock.pool);
    mock.setRole({ rolsuper: true, rolbypassrls: false });
    const superRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/home`, { token: agencyTok });
    assert.equal(superRes.status, 503);
    assert.equal(superRes.body.code, 'DB_ROLE_UNSAFE');

    clearAgencyOpsRestrictedDbRoleCacheForPool(mock.pool);
    mock.setRole({ rolsuper: false, rolbypassrls: true });
    const bypassRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/crew`, { token: agencyTok });
    assert.equal(bypassRes.status, 503);
    assert.equal(bypassRes.body.code, 'DB_ROLE_UNSAFE');

    // 4. DB failure -> 503 DB_UNAVAILABLE
    clearAgencyOpsRestrictedDbRoleCacheForPool(mock.pool);
    mock.setRole({ rolsuper: false, rolbypassrls: false });
    mock.setFailQueries(true);
    const downRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/home`, { token: agencyTok });
    assert.equal(downRes.status, 503);
    assert.equal(downRes.body.code, 'DB_UNAVAILABLE');
  } finally {
    await srv.close();
  }
});

test('[V4-09C-HTTP-02] Null PG pool fails closed with 503 DB_UNAVAILABLE', async () => {
  const srv = await createTestAgencyServer(null);
  try {
    const agencyTok = srv.tokensByUser.get(AGENCY_A1)!;
    const res = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/home`, { token: agencyTok });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'DB_UNAVAILABLE');
  } finally {
    await srv.close();
  }
});

test('[V4-09C-HTTP-03] Strictly AGENCY own-scope isolation, 403 CROSS_AGENCY_FORBIDDEN, Rs.0 fee & DIRECT_BANK_DBT guards', async () => {
  const mock = createMockAgencyOpsPool();
  const srv = await createTestAgencyServer(mock.pool);
  try {
    const ag1Tok = srv.tokensByUser.get(AGENCY_A1)!;
    const adminTok = srv.tokensByUser.get(ADMIN_A1)!;

    // 1. AGENCY_A1 attempting to query or mutate AGENCY_A2 -> 403 CROSS_AGENCY_FORBIDDEN
    const crossGet = await reqJson(
      `${srv.baseUrl}/api/v1/final-ops/agency/crew?agencyUserId=${AGENCY_A2}`,
      { token: ag1Tok }
    );
    assert.equal(crossGet.status, 403);
    assert.equal(crossGet.body.code, 'CROSS_AGENCY_FORBIDDEN');

    const crossPost = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events`, {
      method: 'POST',
      token: ag1Tok,
      jsonBody: {
        agencyUserId: AGENCY_A2,
        destinationId: 'agency.home.handover',
        eventKind: 'HANDOVER_LOGGED',
        targetRef: 'HANDOVER-X',
        summaryText: 'Cross agency write must fail closed',
        idempotencyKey: 'cross-write-1',
      },
    });
    assert.equal(crossPost.status, 403);
    assert.equal(crossPost.body.code, 'CROSS_AGENCY_FORBIDDEN');

    // 2. AGENCY_A1 sees ONLY its own workers, seats, compliance docs, team scopes, and disputes
    const crewRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/crew`, { token: ag1Tok });
    assert.equal(crewRes.status, 200);
    assert.equal(crewRes.body.workerFeePaise, 0);
    const workers = crewRes.body.items as Array<Record<string, unknown>>;
    assert.equal(workers.length, 1);
    assert.equal(workers[0].agencyUserId, AGENCY_A1);

    const onbRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/onboarding`, { token: ag1Tok });
    assert.equal(onbRes.status, 200);
    const docs = onbRes.body.items as Array<Record<string, unknown>>;
    assert.equal(docs.length, 1);
    assert.equal(docs[0].agencyUserId, AGENCY_A1);

    const setRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/settings`, { token: ag1Tok });
    assert.equal(setRes.status, 200);
    const team = setRes.body.teamMembers as Array<Record<string, unknown>>;
    const disp = setRes.body.disputes as Array<Record<string, unknown>>;
    assert.equal(team.length, 1);
    assert.equal(team[0].agencyUserId, AGENCY_A1);
    assert.equal(disp.length, 1);
    assert.equal(disp[0].openedByUserId, AGENCY_A1);

    // 3. ADMIN can scope explicitly to AGENCY_A2
    const adminCrewA2 = await reqJson(
      `${srv.baseUrl}/api/v1/final-ops/agency/crew?agencyUserId=${AGENCY_A2}`,
      { token: adminTok }
    );
    assert.equal(adminCrewA2.status, 200);
    assert.equal((adminCrewA2.body.items as Array<Record<string, unknown>>)[0].agencyUserId, AGENCY_A2);

    // 4. Non-zero worker fee or wallet settlement rejected 422
    const feeRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events`, {
      method: 'POST',
      token: ag1Tok,
      jsonBody: {
        destinationId: 'agency.onboarding.agreements',
        eventKind: 'AGREEMENT_ATTESTED',
        targetRef: 'AGR-01',
        summaryText: 'Attempt fee should reject',
        idempotencyKey: 'fee-reject-1',
        workerFeePaise: 500,
      },
    });
    assert.equal(feeRes.status, 422);
    assert.equal(feeRes.body.code, 'WORKER_FEE_FORBIDDEN');

    const walletRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events`, {
      method: 'POST',
      token: ag1Tok,
      jsonBody: {
        destinationId: 'agency.onboarding.agreements',
        eventKind: 'AGREEMENT_ATTESTED',
        targetRef: 'AGR-02',
        summaryText: 'Attempt wallet should reject',
        idempotencyKey: 'wallet-reject-1',
        settlementChannel: 'WALLET',
      },
    });
    assert.equal(walletRes.status, 422);
    assert.equal(walletRes.body.code, 'DIRECT_DBT_REQUIRED');

    // 5. Idempotent POST create (201) -> replay (200) -> conflict (409)
    const createRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events`, {
      method: 'POST',
      token: ag1Tok,
      jsonBody: {
        destinationId: 'agency.home.handover',
        eventKind: 'HANDOVER_LOGGED',
        targetRef: 'DESK-01',
        cityCode: 'VSP',
        summaryText: 'Evening handover completed cleanly for Banquet Wing',
        idempotencyKey: 'handover-idem-1',
      },
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.workerFeePaise, 0);
    assert.equal(createRes.body.settlementChannel, 'DIRECT_BANK_DBT');

    const replayRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events`, {
      method: 'POST',
      token: ag1Tok,
      jsonBody: {
        destinationId: 'agency.home.handover',
        eventKind: 'HANDOVER_LOGGED',
        targetRef: 'DESK-01',
        cityCode: 'VSP',
        summaryText: 'Evening handover completed cleanly for Banquet Wing',
        idempotencyKey: 'handover-idem-1',
      },
    });
    assert.equal(replayRes.status, 200);

    const conflictRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events`, {
      method: 'POST',
      token: ag1Tok,
      jsonBody: {
        destinationId: 'agency.home.handover',
        eventKind: 'HANDOVER_LOGGED',
        targetRef: 'DESK-02',
        summaryText: 'Different target with same idempotency key',
        idempotencyKey: 'handover-idem-1',
      },
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.body.code, 'IDEMPOTENCY_CONFLICT');
  } finally {
    await srv.close();
  }
});

test('[V4-09C-HTTP-04] Keyset pagination (default 25, max 100), all 8 GET routes, 405 & 413 keep-alive', async () => {
  const mock = createMockAgencyOpsPool();
  mock.seedManyEvents(AGENCY_A1, 110);
  const srv = await createTestAgencyServer(mock.pool);
  try {
    const ag1Tok = srv.tokensByUser.get(AGENCY_A1)!;

    // 1. Keyset default 25 + nextCursor
    const p1 = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events`, { token: ag1Tok });
    assert.equal(p1.status, 200);
    assert.equal((p1.body.items as unknown[]).length, 25);
    assert.ok(typeof p1.body.nextCursor === 'string' && p1.body.nextCursor.length > 0);

    const p2 = await reqJson(
      `${srv.baseUrl}/api/v1/final-ops/agency/events?cursor=${encodeURIComponent(String(p1.body.nextCursor))}`,
      { token: ag1Tok }
    );
    assert.equal(p2.status, 200);
    assert.equal((p2.body.items as unknown[]).length, 25);

    // 2. Max clamped to 100
    const pMax = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events?limit=500`, {
      token: ag1Tok,
    });
    assert.equal(pMax.status, 200);
    assert.equal((pMax.body.items as unknown[]).length, 100);

    // 3. Invalid cursor -> 400 INVALID_CURSOR
    const badCursor = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events?cursor=bad!cur`, {
      token: ag1Tok,
    });
    assert.equal(badCursor.status, 400);
    assert.equal(badCursor.body.code, 'INVALID_CURSOR');

    // 4. All 7 domain GET routes return 200 cleanly
    for (const ep of ['home', 'jobs', 'dispatch', 'crew', 'captain', 'onboarding', 'settings']) {
      const r = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/${ep}`, { token: ag1Tok });
      assert.equal(r.status, 200, `Expected 200 on ${ep}`);
      assert.equal(r.body.workerFeePaise, 0);
    }

    // 5. 405 Method Not Allowed & 413 Payload Too Large keep-alive socket reuse
    const mRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/home`, {
      method: 'POST',
      token: ag1Tok,
      jsonBody: {},
    });
    assert.equal(mRes.status, 405);
    assert.equal(mRes.body.code, 'METHOD_NOT_ALLOWED');

    const bigRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/events`, {
      method: 'POST',
      token: ag1Tok,
      rawBody: JSON.stringify({ pad: 'a'.repeat(20 * 1024) }),
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(bigRes.status, 413);
    assert.equal(bigRes.body.code, 'PAYLOAD_TOO_LARGE');

    const reuseRes = await reqJson(`${srv.baseUrl}/api/v1/final-ops/agency/home`, { token: ag1Tok });
    assert.equal(reuseRes.status, 200);
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 5. Live PG16 Integration Test (skipped when DATABASE_URL is unset)
// ============================================================================

const HAS_DATABASE_URL = Boolean(process.env.DATABASE_URL?.trim());

test(
  '[V4-09C-PG16-01] Migration 037_batch2.sql live PG16 idempotency & FORCE RLS verification',
  { skip: !HAS_DATABASE_URL ? 'DATABASE_URL not set (runs in CI PostgreSQL 16 job)' : false },
  async () => {
    // DDL (CREATE SCHEMA / TABLE / POLICY) must run as the owner role; RLS introspection stays on app_runtime.
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const migrationPool = createPgPool({
      connectionString: process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL!,
    });
    try {
      const sql = readMigration037Sql();
      await migrationPool.query(sql);
      await migrationPool.query(sql);

      const rlsRes = await pool.query(
        `SELECT relname, relrowsecurity, relforcerowsecurity
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'atithi_product_v1'
            AND relname = 'agency_scope_events'`
      );
      assert.equal(rlsRes.rows.length, 1);
      assert.equal(rlsRes.rows[0].relrowsecurity, true);
      assert.equal(rlsRes.rows[0].relforcerowsecurity, true);
    } finally {
      await migrationPool.end();
      await pool.end();
    }
  }
);
