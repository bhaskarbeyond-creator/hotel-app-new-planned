/**
 * AtithiOps V14.96 — Wave V4-08E.1 (1/2): Scheduling Calendar & Change-Control Tests (`server/schedulingApi.test.ts`)
 *
 * Offline unit + HTTP contract tests (always run in `verify`):
 *   - Cookie session (`__Host-ao_session` + `Origin` + `X-CSRF-Token`) & Bearer-compat auth
 *   - 401 unauthenticated, 403 CSRF/Origin, 405 method guards, 503 DB_UNAVAILABLE / DB_ROLE_UNSAFE
 *   - Calendar query validation (32-day range > 31d, to <= from, invalid propertyId, keyset pagination)
 *   - Strictly 4-role scoped calendar visibility (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) + cross-tenant isolation
 *   - Schedule-change submission: PII/homoglyph/Devanagari reason rejection, RBAC, version lock, duplicate pending 409
 *   - Schedule-change decision: Maker != Checker 403 SELF_APPROVAL_FORBIDDEN, version lock, PG 23P01 -> 409 SCHEDULE_OVERLAP
 *
 * Live PG16 tests (run in `postgres16` CI job when `DATABASE_URL` is set):
 *   - Migration 026 trigger sync + GiST overlap exclusion (`excl_assignment_worker_overlap`) as `app_runtime`
 *   - Real cookie + CSRF end-to-end 4-role isolation, PII rejection, pending uniqueness, Maker != Checker & overlap rollback
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import {
  SESSION_COOKIE_NAME,
  buildNewCookieSession,
  deriveCsrfToken,
} from './cookieSession';
import type pg from 'pg';
import type { PoolClient } from 'pg';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  createProductApiContext,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type DevSeedUserSpec,
  type ProductRepository,
  type ProductRole,
} from './productApi';
import { createPgProductRepository } from './productPgRepository';
import {
  clearSchedulingRestrictedDbRoleCacheForPool,
  handleSchedulingRequest,
} from './schedulingApi';

const HEX_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TEST_SESSION_SECRET = 'sched-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'sched-test-product-secret-fedcba9876543210';

const TENANT_A = 'f1000000-0000-4000-8000-0000000000a1';
const TENANT_B = 'f1000000-0000-4000-8000-0000000000b2';
const ADMIN_A = 'f1000000-0000-4000-8000-000000000001';
const ADMIN_A2 = 'f1000000-0000-4000-8000-000000000002';
const BUYER_A1 = 'f1000000-0000-4000-8000-000000000003';
const BUYER_A2 = 'f1000000-0000-4000-8000-000000000004';
const AGENCY_A1 = 'f1000000-0000-4000-8000-000000000005';
const AGENCY_A2 = 'f1000000-0000-4000-8000-000000000006';
const WORKER_A1 = 'f1000000-0000-4000-8000-000000000007';
const WORKER_A2 = 'f1000000-0000-4000-8000-000000000008';
const BUYER_B = 'f1000000-0000-4000-8000-000000000009';

const PROP_A1 = 'f2000000-0000-4000-8000-000000000001';
const PROP_A2 = 'f2000000-0000-4000-8000-000000000002';
const PROP_B1 = 'f2000000-0000-4000-8000-000000000003';

const BOOKING_A1 = 'f3000000-0000-4000-8000-000000000001';
const BOOKING_A2 = 'f3000000-0000-4000-8000-000000000002';
const BOOKING_A3 = 'f3000000-0000-4000-8000-000000000003';
const BOOKING_B1 = 'f3000000-0000-4000-8000-000000000004';
const ROSTER_W1 = 'f4000000-0000-4000-8000-000000000001';
const ROSTER_W2 = 'f4000000-0000-4000-8000-000000000002';
const ASG_1 = 'f5000000-0000-4000-8000-000000000001';
const ASG_2 = 'f5000000-0000-4000-8000-000000000002';

test('static UUID fixtures conform strictly to RFC-4122', () => {
  for (const id of [
    TENANT_A,
    TENANT_B,
    ADMIN_A,
    ADMIN_A2,
    BUYER_A1,
    BUYER_A2,
    AGENCY_A1,
    AGENCY_A2,
    WORKER_A1,
    WORKER_A2,
    BUYER_B,
    PROP_A1,
    PROP_A2,
    PROP_B1,
    BOOKING_A1,
    BOOKING_A2,
    BOOKING_A3,
    BOOKING_B1,
    ROSTER_W1,
    ROSTER_W2,
    ASG_1,
    ASG_2,
  ]) {
    assert.match(id, HEX_UUID_RE);
  }
});

interface MockBookingRow {
  tenant_id: string;
  id: string;
  buyer_user_id: string;
  property_id: string;
  title: string;
  role_code: string;
  headcount: number;
  starts_at: string;
  ends_at: string;
  status: string;
  row_version: number;
}

interface MockAssignmentRow {
  tenant_id: string;
  id: string;
  booking_id: string;
  worker_user_id: string;
  agency_id: string;
  status: 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'REPLACED';
}

interface MockCorrectionRow {
  id: string;
  tenant_id: string;
  booking_id: string;
  requested_by_user_id: string;
  field_name: 'SHIFT_TIME';
  proposed_value: string;
  proposed_start_at: string;
  proposed_end_at: string;
  expected_booking_version: number | null;
  reason: string;
  status: 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  decided_by_user_id: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
}

function createMockSchedulingPool(options?: {
  unsafeDbRole?: boolean;
  simulateOverlapOnApprove?: boolean;
}): QueryablePool {
  const usersById = new Map<string, { tenantId: string; propertyId: string | null; active: boolean }>([
    [ADMIN_A, { tenantId: TENANT_A, propertyId: null, active: true }],
    [ADMIN_A2, { tenantId: TENANT_A, propertyId: null, active: true }],
    [BUYER_A1, { tenantId: TENANT_A, propertyId: PROP_A1, active: true }],
    [BUYER_A2, { tenantId: TENANT_A, propertyId: PROP_A2, active: true }],
    [AGENCY_A1, { tenantId: TENANT_A, propertyId: null, active: true }],
    [AGENCY_A2, { tenantId: TENANT_A, propertyId: null, active: true }],
    [WORKER_A1, { tenantId: TENANT_A, propertyId: null, active: true }],
    [WORKER_A2, { tenantId: TENANT_A, propertyId: null, active: true }],
    [BUYER_B, { tenantId: TENANT_B, propertyId: PROP_B1, active: true }],
  ]);

  const bookings: MockBookingRow[] = [
    {
      tenant_id: TENANT_A,
      id: BOOKING_A1,
      buyer_user_id: BUYER_A1,
      property_id: PROP_A1,
      title: 'Grand Ballroom Reception',
      role_code: 'BANQUET_SERVER',
      headcount: 4,
      starts_at: '2026-12-30T08:00:00.000Z',
      ends_at: '2026-12-30T14:00:00.000Z',
      status: 'ALLOCATED',
      row_version: 1,
    },
    {
      tenant_id: TENANT_A,
      id: BOOKING_A2,
      buyer_user_id: BUYER_A2,
      property_id: PROP_A2,
      title: 'Courtyard Gala Dinner',
      role_code: 'STEWARD',
      headcount: 2,
      starts_at: '2026-12-31T10:00:00.000Z',
      ends_at: '2026-12-31T16:00:00.000Z',
      status: 'ALLOCATED',
      row_version: 1,
    },
    {
      tenant_id: TENANT_A,
      id: BOOKING_A3,
      buyer_user_id: BUYER_A1,
      property_id: PROP_A1,
      title: 'Unassigned Lobby Lounge',
      role_code: 'HOSTESS',
      headcount: 1,
      starts_at: '2027-01-02T09:00:00.000Z',
      ends_at: '2027-01-02T12:00:00.000Z',
      status: 'OPEN',
      row_version: 1,
    },
    {
      tenant_id: TENANT_B,
      id: BOOKING_B1,
      buyer_user_id: BUYER_B,
      property_id: PROP_B1,
      title: 'Royal Court Tenant B Banquet',
      role_code: 'BANQUET_SERVER',
      headcount: 3,
      starts_at: '2026-12-30T09:00:00.000Z',
      ends_at: '2026-12-30T15:00:00.000Z',
      status: 'ALLOCATED',
      row_version: 1,
    },
  ];

  const assignments: MockAssignmentRow[] = [
    {
      tenant_id: TENANT_A,
      id: ASG_1,
      booking_id: BOOKING_A1,
      worker_user_id: WORKER_A1,
      agency_id: AGENCY_A1,
      status: 'ACCEPTED',
    },
    {
      tenant_id: TENANT_A,
      id: ASG_2,
      booking_id: BOOKING_A2,
      worker_user_id: WORKER_A2,
      agency_id: AGENCY_A2,
      status: 'OFFERED',
    },
  ];

  const corrections: MockCorrectionRow[] = [];

  const runQuery = async (sql: string, values: unknown[] = [], activeTenantId?: string) => {
    if (sql.includes('FROM pg_roles WHERE rolname = current_user')) {
      return {
        rows: [{ rolsuper: Boolean(options?.unsafeDbRole), rolbypassrls: false }],
        rowCount: 1,
      };
    }

    if (sql.includes('SELECT property_id, active') && sql.includes('FROM atithi_product_v1.users')) {
      const uid = String(values[1]).toLowerCase();
      const u = usersById.get(uid);
      if (!u || u.tenantId !== activeTenantId) return { rows: [], rowCount: 0 };
      return { rows: [{ property_id: u.propertyId, active: u.active }], rowCount: 1 };
    }

    if (sql.includes('FROM atithi_product_v1.bookings b') && sql.includes('assigned_count')) {
      const tId = String(values[0]).toLowerCase();
      const fromMs = Date.parse(String(values[1]));
      const toMs = Date.parse(String(values[2]));
      let idx = 3;
      const propMatch = /b\.property_id = \$(\d+)::uuid/.exec(sql);
      const propertyFilter = propMatch ? String(values[Number(propMatch[1]) - 1]).toLowerCase() : null;

      let filtered = bookings.filter(
        (b) =>
          b.tenant_id === tId &&
          Date.parse(b.ends_at) > fromMs &&
          Date.parse(b.starts_at) < toMs &&
          (!propertyFilter || b.property_id === propertyFilter)
      );

      let scopedWorkerId: string | null = null;
      let scopedAgencyId: string | null = null;
      if (sql.includes('b.buyer_user_id = $')) {
        const buyerMatch = /b\.buyer_user_id = \$(\d+)::uuid/.exec(sql);
        const buyerId = buyerMatch ? String(values[Number(buyerMatch[1]) - 1]).toLowerCase() : '';
        const bUser = usersById.get(buyerId);
        filtered = filtered.filter(
          (b) => b.buyer_user_id === buyerId || (bUser?.propertyId !== null && b.property_id === bUser?.propertyId)
        );
      } else if (sql.includes('w.agency_id = $')) {
        const agMatch = /w\.agency_id = \$(\d+)::uuid/.exec(sql);
        scopedAgencyId = agMatch ? String(values[Number(agMatch[1]) - 1]).toLowerCase() : '';
        filtered = filtered.filter((b) =>
          assignments.some(
            (a) =>
              a.tenant_id === b.tenant_id &&
              a.booking_id === b.id &&
              (a.status === 'OFFERED' || a.status === 'ACCEPTED') &&
              a.agency_id === scopedAgencyId
          )
        );
      } else if (sql.includes('w.user_id = $')) {
        const wMatch = /w\.user_id = \$(\d+)::uuid/.exec(sql);
        scopedWorkerId = wMatch ? String(values[Number(wMatch[1]) - 1]).toLowerCase() : '';
        filtered = filtered.filter((b) =>
          assignments.some(
            (a) =>
              a.tenant_id === b.tenant_id &&
              a.booking_id === b.id &&
              (a.status === 'OFFERED' || a.status === 'ACCEPTED') &&
              a.worker_user_id === scopedWorkerId
          )
        );
      }

      filtered.sort((a, b) => {
        const diff = Date.parse(a.starts_at) - Date.parse(b.starts_at);
        if (diff !== 0) return diff;
        return a.id.localeCompare(b.id);
      });

      const keysetMatch = /\(b\.starts_at, b\.id\) > \(\$(\d+)::timestamptz, \$(\d+)::uuid\)/.exec(sql);
      if (keysetMatch) {
        const cursorStartMs = Date.parse(String(values[Number(keysetMatch[1]) - 1]));
        const cursorId = String(values[Number(keysetMatch[2]) - 1]).toLowerCase();
        filtered = filtered.filter((b) => {
          const s = Date.parse(b.starts_at);
          return s > cursorStartMs || (s === cursorStartMs && b.id > cursorId);
        });
      }

      const limitMatch = /LIMIT \$(\d+)/.exec(sql);
      const limitVal = limitMatch ? Number(values[Number(limitMatch[1]) - 1]) : filtered.length;
      const sliced = filtered.slice(0, limitVal);
      void idx;

      const rows = sliced.map((b) => {
        const matchingAsg = assignments.filter(
          (a) =>
            a.tenant_id === b.tenant_id &&
            a.booking_id === b.id &&
            (a.status === 'OFFERED' || a.status === 'ACCEPTED') &&
            (!scopedWorkerId || a.worker_user_id === scopedWorkerId) &&
            (!scopedAgencyId || a.agency_id === scopedAgencyId)
        );
        const pending =
          scopedWorkerId !== null
            ? null
            : corrections.find(
                (c) =>
                  c.tenant_id === b.tenant_id &&
                  c.booking_id === b.id &&
                  c.field_name === 'SHIFT_TIME' &&
                  c.status === 'SUBMITTED' &&
                  c.expected_booking_version !== null
              ) ?? null;
        return {
          id: b.id,
          tenant_id: b.tenant_id,
          property_id: b.property_id,
          title: b.title,
          role_code: b.role_code,
          headcount: b.headcount,
          status: b.status,
          row_version: b.row_version,
          starts_at_text: b.starts_at,
          ends_at_text: b.ends_at,
          assigned_count: matchingAsg.length,
          my_assignment_id: scopedWorkerId && matchingAsg[0] ? matchingAsg[0].id : null,
          my_assignment_status: scopedWorkerId && matchingAsg[0] ? matchingAsg[0].status : null,
          pending_change_id: pending?.id ?? null,
          pending_start_at_text: pending?.proposed_start_at ?? null,
          pending_end_at_text: pending?.proposed_end_at ?? null,
          pending_expected_booking_version: pending?.expected_booking_version ?? null,
          pending_reason: pending?.reason ?? null,
          pending_requested_by_user_id: pending?.requested_by_user_id ?? null,
          pending_row_version: pending?.row_version ?? null,
          pending_created_at_text: pending?.created_at ?? null,
        };
      });
      return { rows, rowCount: rows.length };
    }

    if (sql.includes('SELECT id, buyer_user_id, property_id, status, row_version') && sql.includes('FOR UPDATE')) {
      const b = bookings.find(
        (row) => row.tenant_id === String(values[0]).toLowerCase() && row.id === String(values[1]).toLowerCase()
      );
      return { rows: b ? [b] : [], rowCount: b ? 1 : 0 };
    }

    if (sql.includes('FROM atithi_product_v1.bookings b') && sql.includes('worker_shift_assignments wsa')) {
      const tId = String(values[0]).toLowerCase();
      const bId = String(values[1]).toLowerCase();
      const agId = String(values[2]).toLowerCase();
      const ok = assignments.some(
        (a) =>
          a.tenant_id === tId &&
          a.booking_id === bId &&
          a.agency_id === agId &&
          (a.status === 'OFFERED' || a.status === 'ACCEPTED')
      );
      return { rows: ok ? [{ '?column?': 1 }] : [], rowCount: ok ? 1 : 0 };
    }

    if (sql.includes('INSERT INTO atithi_product_v1.booking_corrections')) {
      const [tId, bId, reqBy, propVal, propStart, propEnd, expVer, reason] = values as [
        string,
        string,
        string,
        string,
        string,
        string,
        number,
        string,
      ];
      const dup = corrections.find(
        (c) =>
          c.tenant_id === tId &&
          c.booking_id === bId &&
          c.field_name === 'SHIFT_TIME' &&
          c.status === 'SUBMITTED' &&
          c.expected_booking_version !== null
      );
      if (dup) {
        const err = new Error('duplicate pending schedule change') as Error & {
          code: string;
          constraint: string;
        };
        err.code = '23505';
        err.constraint = 'uq_pending_schedule_change';
        throw err;
      }
      const nowIso = new Date().toISOString();
      const rec: MockCorrectionRow = {
        id: crypto.randomUUID(),
        tenant_id: tId,
        booking_id: bId,
        requested_by_user_id: reqBy,
        field_name: 'SHIFT_TIME',
        proposed_value: propVal,
        proposed_start_at: propStart,
        proposed_end_at: propEnd,
        expected_booking_version: expVer,
        reason,
        status: 'SUBMITTED',
        decided_by_user_id: null,
        row_version: 1,
        created_at: nowIso,
        updated_at: nowIso,
      };
      corrections.push(rec);
      return {
        rows: [
          {
            ...rec,
            proposed_start_at_text: rec.proposed_start_at,
            proposed_end_at_text: rec.proposed_end_at,
            created_at_text: rec.created_at,
            updated_at_text: rec.updated_at,
          },
        ],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM atithi_product_v1.booking_corrections bc') && sql.includes('FOR UPDATE OF bc, b')) {
      const tId = String(values[0]).toLowerCase();
      const cId = String(values[1]).toLowerCase();
      const c = corrections.find((row) => row.tenant_id === tId && row.id === cId);
      if (!c) return { rows: [], rowCount: 0 };
      const b = bookings.find((row) => row.tenant_id === tId && row.id === c.booking_id);
      if (!b) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            ...c,
            proposed_start_at_text: c.proposed_start_at,
            proposed_end_at_text: c.proposed_end_at,
            created_at_text: c.created_at,
            updated_at_text: c.updated_at,
            buyer_user_id: b.buyer_user_id,
            property_id: b.property_id,
            booking_status: b.status,
            booking_row_version: b.row_version,
          },
        ],
        rowCount: 1,
      };
    }

    if (sql.includes('UPDATE atithi_product_v1.bookings')) {
      if (options?.simulateOverlapOnApprove) {
        const err = new Error('conflicting key value violates exclusion constraint "excl_assignment_worker_overlap"') as Error & {
          code: string;
          constraint: string;
        };
        err.code = '23P01';
        err.constraint = 'excl_assignment_worker_overlap';
        throw err;
      }
      const [tId, bId, sAt, eAt] = values as [string, string, string, string];
      const b = bookings.find((row) => row.tenant_id === tId && row.id === bId);
      assert.ok(b);
      b.starts_at = sAt;
      b.ends_at = eAt;
      b.row_version += 1;
      return {
        rows: [{ id: b.id, starts_at_text: b.starts_at, ends_at_text: b.ends_at, row_version: b.row_version }],
        rowCount: 1,
      };
    }

    if (sql.includes('UPDATE atithi_product_v1.booking_corrections')) {
      const [tId, cId, nextStatus, decidedBy] = values as [
        string,
        string,
        'APPROVED' | 'REJECTED',
        string,
      ];
      const c = corrections.find((row) => row.tenant_id === tId && row.id === cId);
      assert.ok(c);
      c.status = nextStatus;
      c.decided_by_user_id = decidedBy;
      c.row_version += 1;
      c.updated_at = new Date().toISOString();
      return {
        rows: [
          {
            ...c,
            proposed_start_at_text: c.proposed_start_at,
            proposed_end_at_text: c.proposed_end_at,
            created_at_text: c.created_at,
            updated_at_text: c.updated_at,
          },
        ],
        rowCount: 1,
      };
    }

    // Global admin-request guards in server/index.ts: no IP rule and no maintenance window configured.
    if (/atithi_product_v1\.wave_c_ip_versions/.test(sql) || /atithi_product_v1\.wave_c_maintenance_versions/.test(sql)) {
      return { rows: [], rowCount: 0 };
    }

    throw new Error(`Unhandled mock SQL query: ${sql}`);
  };

  const asPgResult = <R extends pg.QueryResultRow = pg.QueryResultRow>(
    rows: unknown[],
    command = 'SELECT'
  ): pg.QueryResult<R> => ({
    rows: rows as R[],
    rowCount: rows.length,
    command,
    oid: 0,
    fields: [],
  });

  return {
    async query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]) {
      const res = await runQuery(text, values);
      return asPgResult<R>(res.rows);
    },
    async connect(): Promise<PoolClient> {
      let tenantCtx: string | undefined;
      const client = {
        async query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]) {
          if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
            return asPgResult<R>([], text);
          }
          if (text.startsWith('SET LOCAL ROLE')) return asPgResult<R>([], 'SET');
          if (text.includes("set_config('app.tenant_id'")) {
            tenantCtx = String(values?.[0] ?? '').toLowerCase();
            return asPgResult<R>([], 'SELECT');
          }
          const res = await runQuery(text, values, tenantCtx);
          return asPgResult<R>(res.rows);
        },
        release() {
          // noop
        },
      };
      return client as unknown as PoolClient;
    },
    async end() {
      // noop
    },
  };
}

function createSeededRepo(): ProductRepository {
  const pwHash = hashPassword('sched-test-pass-1234');
  const users: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@sched.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash: pwHash },
    { tenantId: TENANT_A, id: ADMIN_A2, email: 'admin-a2@sched.test', role: 'ADMIN', displayName: 'Admin A2', propertyId: null, passwordHash: pwHash },
    { tenantId: TENANT_A, id: BUYER_A1, email: 'buyer-a1@sched.test', role: 'BUYER', displayName: 'Buyer A1', propertyId: PROP_A1, passwordHash: pwHash },
    { tenantId: TENANT_A, id: BUYER_A2, email: 'buyer-a2@sched.test', role: 'BUYER', displayName: 'Buyer A2', propertyId: PROP_A2, passwordHash: pwHash },
    { tenantId: TENANT_A, id: AGENCY_A1, email: 'agency-a1@sched.test', role: 'AGENCY', displayName: 'Agency A1', propertyId: null, passwordHash: pwHash },
    { tenantId: TENANT_A, id: AGENCY_A2, email: 'agency-a2@sched.test', role: 'AGENCY', displayName: 'Agency A2', propertyId: null, passwordHash: pwHash },
    { tenantId: TENANT_A, id: WORKER_A1, email: 'worker-a1@sched.test', role: 'WORKER', displayName: 'Worker A1', propertyId: null, passwordHash: pwHash },
    { tenantId: TENANT_A, id: WORKER_A2, email: 'worker-a2@sched.test', role: 'WORKER', displayName: 'Worker A2', propertyId: null, passwordHash: pwHash },
    { tenantId: TENANT_B, id: BUYER_B, email: 'buyer-b@sched.test', role: 'BUYER', displayName: 'Buyer B', propertyId: PROP_B1, passwordHash: pwHash },
  ];
  return createInMemoryProductRepository({ seedUsers: users });
}

async function issueBearer(repo: ProductRepository, sub: string, tenantId: string, role: ProductRole) {
  // [V4-CI-FLAKE] created_at must land inside the +/-1s window enforced by
  // atithi_product_v1.guard_bearer_session_insert (db/migrations/033c_v4_08s5_s6_hardening.sql:202), which is
  // measured against the DATABASE clock at INSERT execution time. Truncating to whole seconds silently spends
  // up to 999ms of that 1000ms budget before the pool checkout even begins, so the insert races CI latency and
  // intermittently dies with 42501 BEARER_SESSION_CREATED_AT_OUT_OF_WINDOW (postgres16 run #575, waveQ:388).
  // Integer seconds stay correct for the JWT claims (RFC 7519 requires NumericDate); only the stamped creation
  // instant changes, matching the product login path (server/productApi.ts uses new Date(nowMs)).
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    { sub, tenantId, role, aud: PRODUCT_TOKEN_AUDIENCE, typ: PRODUCT_TOKEN_TYPE, jti, iat: now, exp: now + 3600 },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId,
    jti,
    userId: sub,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((now + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowMs).toISOString(),
  });
  return token;
}

async function issueCookieAuth(
  repo: ProductRepository,
  userId: string,
  tenantId: string,
  role: ProductRole,
  nowMs = Date.now()
) {
  const built = buildNewCookieSession({ userId, tenantId, role, secret: TEST_PRODUCT_SECRET, nowMs });
  await repo.createCookieSession(built.record);
  return {
    cookie: `${SESSION_COOKIE_NAME}=${built.rawToken}`,
    csrf: deriveCsrfToken(built.record.sessionDigest, TEST_PRODUCT_SECRET),
  };
}

async function httpJson(
  baseUrl: string,
  pathName: string,
  opts: {
    method?: string;
    token?: string;
    cookie?: string;
    csrf?: string;
    origin?: string;
    body?: unknown;
  } = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.csrf) headers['X-CSRF-Token'] = opts.csrf;
  if (opts.origin) headers.Origin = opts.origin;
  let bodyStr: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(opts.body);
  }
  const r = await fetch(`${baseUrl}${pathName}`, {
    method: opts.method ?? 'GET',
    headers,
    body: bodyStr,
  });
  const text = await r.text();
  return { status: r.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

async function withMockServer(
  opts: { pool: QueryablePool | null; repo?: ProductRepository },
  fn: (ctx: { baseUrl: string; repo: ProductRepository }) => Promise<void>
) {
  const repo = opts.repo ?? createSeededRepo();
  const productApiCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    qrSigningSecret: 'sched-qr-secret-0123456789abcdef',
    repository: repo,
    nodeEnv: 'test',
    allowedOrigins: new Set(['http://127.0.0.1:3000']),
  });
  const server = http.createServer(async (req, res) => {
    const handled = await handleSchedulingRequest(req, res, { pool: opts.pool, productApiCtx });
    if (!handled) {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  try {
    await fn({ baseUrl: `http://127.0.0.1:${addr.port}`, repo });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('scheduling routes enforce auth, CSRF/Origin, method guards, and restricted DB role checks', async () => {
  const repo = createSeededRepo();
  const adminTok = await issueBearer(repo, ADMIN_A, TENANT_A, 'ADMIN');
  const buyerCookie = await issueCookieAuth(repo, BUYER_A1, TENANT_A, 'BUYER');

  // 1. Unauthenticated + DB unavailable
  await withMockServer({ pool: null, repo }, async ({ baseUrl }) => {
    const unauth = await httpJson(
      baseUrl,
      '/api/v1/schedule/calendar?from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z'
    );
    assert.equal(unauth.status, 401);

    const badMethod = await httpJson(baseUrl, '/api/v1/schedule/calendar', {
      method: 'POST',
      token: adminTok,
      body: {},
    });
    assert.equal(badMethod.status, 405);

    const dbDown = await httpJson(
      baseUrl,
      '/api/v1/schedule/calendar?from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z',
      { token: adminTok }
    );
    assert.equal(dbDown.status, 503);
    assert.equal(dbDown.json.code, 'DB_UNAVAILABLE');
  });

  // 2. Cookie session requires Origin + X-CSRF-Token on POST, and unsafe DB role returns 503
  const unsafePool = createMockSchedulingPool({ unsafeDbRole: true });
  clearSchedulingRestrictedDbRoleCacheForPool(unsafePool);
  await withMockServer({ pool: unsafePool, repo }, async ({ baseUrl }) => {
    const missingCsrf = await httpJson(
      baseUrl,
      `/api/v1/bookings/${BOOKING_A1}/schedule-changes`,
      {
        method: 'POST',
        cookie: buyerCookie.cookie,
        origin: 'http://127.0.0.1:3000',
        body: {
          startsAt: '2026-12-30T10:00:00Z',
          endsAt: '2026-12-30T16:00:00Z',
          reason: 'Delay banquet opening by two hours',
          expectedBookingVersion: 1,
        },
      }
    );
    assert.equal(missingCsrf.status, 403);
    assert.equal(missingCsrf.json.code, 'CSRF_INVALID');

    const badOrigin = await httpJson(
      baseUrl,
      `/api/v1/bookings/${BOOKING_A1}/schedule-changes`,
      {
        method: 'POST',
        cookie: buyerCookie.cookie,
        csrf: buyerCookie.csrf,
        origin: 'https://evil.example',
        body: {
          startsAt: '2026-12-30T10:00:00Z',
          endsAt: '2026-12-30T16:00:00Z',
          reason: 'Delay banquet opening by two hours',
          expectedBookingVersion: 1,
        },
      }
    );
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.json.code, 'ORIGIN_FORBIDDEN');

    const unsafeRoleRes = await httpJson(
      baseUrl,
      '/api/v1/schedule/calendar?from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z',
      { cookie: buyerCookie.cookie }
    );
    assert.equal(unsafeRoleRes.status, 503);
    assert.equal(unsafeRoleRes.json.code, 'DB_ROLE_UNSAFE');
  });
});

test('createAtithiOpsServer mounts scheduling routes before catch-all handleProductApiRequest', async () => {
  const repo = createSeededRepo();
  const pool = createMockSchedulingPool();
  const server = createAtithiOpsServer({
    pgPool: pool,
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  try {
    const adminTok = await issueBearer(repo, ADMIN_A, TENANT_A, 'ADMIN');
    const cal = await httpJson(
      `http://127.0.0.1:${addr.port}`,
      '/api/v1/schedule/calendar?from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z',
      { token: adminTok }
    );
    assert.equal(cal.status, 200);
    assert.equal(cal.json.ok, true);
    assert.equal(cal.json.source, 'PG16_LIVE');
    assert.equal(Array.isArray(cal.json.items), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('GET /api/v1/schedule/calendar validates range/params, keyset paginates, and isolates all 4 roles + tenants', async () => {
  const pool = createMockSchedulingPool();
  const repo = createSeededRepo();
  const [adminTok, buyer1Tok, buyer2Tok, agency1Tok, worker1Tok, tenantBTok] = await Promise.all([
    issueBearer(repo, ADMIN_A, TENANT_A, 'ADMIN'),
    issueBearer(repo, BUYER_A1, TENANT_A, 'BUYER'),
    issueBearer(repo, BUYER_A2, TENANT_A, 'BUYER'),
    issueBearer(repo, AGENCY_A1, TENANT_A, 'AGENCY'),
    issueBearer(repo, WORKER_A1, TENANT_A, 'WORKER'),
    issueBearer(repo, BUYER_B, TENANT_B, 'BUYER'),
  ]);

  await withMockServer({ pool, repo }, async ({ baseUrl }) => {
    const badRange = await httpJson(
      baseUrl,
      '/api/v1/schedule/calendar?from=2026-12-30T10:00:00Z&to=2026-12-30T10:00:00Z',
      { token: adminTok }
    );
    assert.equal(badRange.status, 400);
    assert.equal(badRange.json.code, 'INVALID_DATE_RANGE');

    // 32-day range rejected (> 31 days)
    const tooLong = await httpJson(
      baseUrl,
      '/api/v1/schedule/calendar?from=2026-12-01T00:00:00Z&to=2027-01-02T00:00:01Z',
      { token: adminTok }
    );
    assert.equal(tooLong.status, 400);
    assert.equal(tooLong.json.code, 'DATE_RANGE_TOO_LARGE');

    const badProp = await httpJson(
      baseUrl,
      '/api/v1/schedule/calendar?from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z&propertyId=not-uuid',
      { token: adminTok }
    );
    assert.equal(badProp.status, 400);
    assert.equal(badProp.json.code, 'INVALID_PROPERTY_ID');

    const windowQ = 'from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z';

    // ADMIN: all 3 Tenant A bookings, never Tenant B
    const adminRes = await httpJson(baseUrl, `/api/v1/schedule/calendar?${windowQ}`, { token: adminTok });
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.json.source, 'PG16_LIVE');
    assert.equal(typeof adminRes.json.asOf, 'string');
    const adminItems = adminRes.json.items as Array<{ bookingId: string }>;
    assert.deepEqual(
      adminItems.map((i) => i.bookingId),
      [BOOKING_A1, BOOKING_A2, BOOKING_A3]
    );

    // Keyset pagination check
    const page1 = await httpJson(baseUrl, `/api/v1/schedule/calendar?${windowQ}&limit=1`, { token: adminTok });
    assert.equal(page1.status, 200);
    assert.equal((page1.json.items as Array<{ bookingId: string }>).length, 1);
    assert.ok(typeof page1.json.nextCursor === 'string');
    const page2 = await httpJson(
      baseUrl,
      `/api/v1/schedule/calendar?${windowQ}&limit=1&cursor=${encodeURIComponent(String(page1.json.nextCursor))}`,
      { token: adminTok }
    );
    assert.equal(page2.status, 200);
    assert.equal((page2.json.items as Array<{ bookingId: string }>)[0]?.bookingId, BOOKING_A2);

    // BUYER 1: owns PROP_A1 (A1, A3), never A2 (PROP_A2) or Tenant B
    const buyer1Res = await httpJson(baseUrl, `/api/v1/schedule/calendar?${windowQ}`, { token: buyer1Tok });
    assert.deepEqual(
      (buyer1Res.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
      [BOOKING_A1, BOOKING_A3]
    );

    // BUYER 2: owns PROP_A2 (A2 only)
    const buyer2Res = await httpJson(baseUrl, `/api/v1/schedule/calendar?${windowQ}`, { token: buyer2Tok });
    assert.deepEqual(
      (buyer2Res.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
      [BOOKING_A2]
    );

    // AGENCY 1: ONLY A1 (own allocation), never A2 (Agency 2) or A3 (OPEN unallocated)
    const agency1Res = await httpJson(baseUrl, `/api/v1/schedule/calendar?${windowQ}`, { token: agency1Tok });
    assert.deepEqual(
      (agency1Res.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
      [BOOKING_A1]
    );

    // WORKER 1: ONLY A1 with myAssignmentId & pendingScheduleChange = null
    const worker1Res = await httpJson(baseUrl, `/api/v1/schedule/calendar?${windowQ}`, { token: worker1Tok });
    const worker1Items = worker1Res.json.items as Array<{
      bookingId: string;
      myAssignmentId: string | null;
      myAssignmentStatus: string | null;
      pendingScheduleChange: unknown;
    }>;
    assert.equal(worker1Items.length, 1);
    assert.equal(worker1Items[0].bookingId, BOOKING_A1);
    assert.equal(worker1Items[0].myAssignmentId, ASG_1);
    assert.equal(worker1Items[0].myAssignmentStatus, 'ACCEPTED');
    assert.equal(worker1Items[0].pendingScheduleChange, null);

    // TENANT B: sees ONLY Tenant B booking
    const tenantBRes = await httpJson(baseUrl, `/api/v1/schedule/calendar?${windowQ}`, { token: tenantBTok });
    assert.deepEqual(
      (tenantBRes.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
      [BOOKING_B1]
    );
  });
});

test('POST /schedule-changes & PATCH /schedule/changes/:id enforce PII guard, Maker!=Checker, and 23P01 -> 409 SCHEDULE_OVERLAP', async () => {
  const repo = createSeededRepo();
  const [adminTok, buyer1Cookie, buyer2Tok, agency1Tok, agency2Tok, worker1Tok] = await Promise.all([
    issueBearer(repo, ADMIN_A, TENANT_A, 'ADMIN'),
    issueCookieAuth(repo, BUYER_A1, TENANT_A, 'BUYER'),
    issueBearer(repo, BUYER_A2, TENANT_A, 'BUYER'),
    issueBearer(repo, AGENCY_A1, TENANT_A, 'AGENCY'),
    issueBearer(repo, AGENCY_A2, TENANT_A, 'AGENCY'),
    issueBearer(repo, WORKER_A1, TENANT_A, 'WORKER'),
  ]);

  // Normal path: PII rejection -> valid create (cookie+CSRF) -> duplicate 409 -> self-approval 403 -> peer approval 200
  const pool = createMockSchedulingPool();
  await withMockServer({ pool, repo }, async ({ baseUrl }) => {
    const workerDeny = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_A1}/schedule-changes`, {
      method: 'POST',
      token: worker1Tok,
      body: {
        startsAt: '2026-12-30T10:00:00Z',
        endsAt: '2026-12-30T16:00:00Z',
        reason: 'Worker cannot submit schedule changes',
        expectedBookingVersion: 1,
      },
    });
    assert.equal(workerDeny.status, 403);

    const unassignedAgencyDeny = await httpJson(
      baseUrl,
      `/api/v1/bookings/${BOOKING_A1}/schedule-changes`,
      {
        method: 'POST',
        token: agency2Tok,
        body: {
          startsAt: '2026-12-30T10:00:00Z',
          endsAt: '2026-12-30T16:00:00Z',
          reason: 'Rival agency not assigned here',
          expectedBookingVersion: 1,
        },
      }
    );
    assert.equal(unassignedAgencyDeny.status, 403);
    assert.equal(unassignedAgencyDeny.json.code, 'AGENCY_NOT_ASSIGNED');

    // PII & homoglyph check via assertSafeAuditReason + extended GPS/UPI/link/control guards
    for (const badReason of [
      'Call captain at +91 98765 43210 before setup',
      'Worker Aadhaar १२३४ ५६७८ ९०१२ required',
      'Use pаssword: gatepass123 at gate', // Cyrillic 'а' + separator
      'Venue GPS 17.6868, 83.2185 main gate',
      'Venue Unicode GPS १७.६८६८, ८३.२१८५ main gate',
      'Send payment to captain@ybl before reporting',
      'Message crew at https://wa.me/919876543210 for shift update',
      'Control\u0085char inside schedule reason',
    ]) {
      const piiRes = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_A1}/schedule-changes`, {
        method: 'POST',
        cookie: buyer1Cookie.cookie,
        csrf: buyer1Cookie.csrf,
        origin: 'http://127.0.0.1:3000',
        body: {
          startsAt: '2026-12-30T10:00:00Z',
          endsAt: '2026-12-30T16:00:00Z',
          reason: badReason,
          expectedBookingVersion: 1,
        },
      });
      assert.equal(piiRes.status, 400, `Expected PII/unsafe reason rejection for: ${badReason}`);
    }

    // Wrong booking version
    const staleVer = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_A1}/schedule-changes`, {
      method: 'POST',
      cookie: buyer1Cookie.cookie,
      csrf: buyer1Cookie.csrf,
      origin: 'http://127.0.0.1:3000',
      body: {
        startsAt: '2026-12-30T10:00:00Z',
        endsAt: '2026-12-30T16:00:00Z',
        reason: 'Hotel delayed banquet hall handover by two hours',
        expectedBookingVersion: 99,
      },
    });
    assert.equal(staleVer.status, 409);
    assert.equal(staleVer.json.code, 'VERSION_CONFLICT');

    // Valid submit by BUYER A1 via cookie + Origin + X-CSRF-Token
    const created = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_A1}/schedule-changes`, {
      method: 'POST',
      cookie: buyer1Cookie.cookie,
      csrf: buyer1Cookie.csrf,
      origin: 'http://127.0.0.1:3000',
      body: {
        startsAt: '2026-12-30T10:00:00Z',
        endsAt: '2026-12-30T16:00:00Z',
        reason: 'Hotel delayed banquet hall handover by two hours',
        expectedBookingVersion: 1,
      },
    });
    assert.equal(created.status, 201);
    const changeItem = created.json.item as { id: string; status: string; rowVersion: number };
    assert.equal(changeItem.status, 'SUBMITTED');

    // Second concurrent pending request for same booking blocked (23505 uq_pending_schedule_change)
    const dupPending = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_A1}/schedule-changes`, {
      method: 'POST',
      token: agency1Tok,
      body: {
        startsAt: '2026-12-30T11:00:00Z',
        endsAt: '2026-12-30T17:00:00Z',
        reason: 'Duplicate pending schedule adjustment request',
        expectedBookingVersion: 1,
      },
    });
    assert.equal(dupPending.status, 409);
    assert.equal(dupPending.json.code, 'PENDING_SCHEDULE_CHANGE_EXISTS');

    // Pending schedule change metadata visibility: ADMIN/BUYER see requester & reason; AGENCY gets redacted requester & reason
    const adminCalPending = await httpJson(
      baseUrl,
      '/api/v1/schedule/calendar?from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z',
      { token: adminTok }
    );
    assert.equal(adminCalPending.status, 200);
    const adminPendingChange = (
      (adminCalPending.json.items as Array<{ bookingId: string; pendingScheduleChange: Record<string, unknown> | null }>).find(
        (it) => it.bookingId === BOOKING_A1
      )?.pendingScheduleChange
    )!;
    assert.equal(adminPendingChange.requestedByUserId, BUYER_A1);
    assert.equal(adminPendingChange.reason, 'Hotel delayed banquet hall handover by two hours');

    const agencyCalPending = await httpJson(
      baseUrl,
      '/api/v1/schedule/calendar?from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z',
      { token: agency1Tok }
    );
    assert.equal(agencyCalPending.status, 200);
    const agencyPendingChange = (
      (agencyCalPending.json.items as Array<{ bookingId: string; pendingScheduleChange: Record<string, unknown> | null }>).find(
        (it) => it.bookingId === BOOKING_A1
      )?.pendingScheduleChange
    )!;
    assert.equal(agencyPendingChange.requestedByUserId, 'REDACTED');
    assert.equal(agencyPendingChange.reason, 'Redacted pending review');

    // AGENCY cannot approve/reject
    const agencyDecide = await httpJson(baseUrl, `/api/v1/schedule/changes/${changeItem.id}`, {
      method: 'PATCH',
      token: agency1Tok,
      body: { status: 'APPROVED', expectedRowVersion: changeItem.rowVersion },
    });
    assert.equal(agencyDecide.status, 403);

    // Other property BUYER cannot decide
    const otherBuyerDecide = await httpJson(baseUrl, `/api/v1/schedule/changes/${changeItem.id}`, {
      method: 'PATCH',
      token: buyer2Tok,
      body: { status: 'APPROVED', expectedRowVersion: changeItem.rowVersion },
    });
    assert.equal(otherBuyerDecide.status, 403);

    // Maker != Checker self-approval denied
    const selfApprove = await httpJson(baseUrl, `/api/v1/schedule/changes/${changeItem.id}`, {
      method: 'PATCH',
      cookie: buyer1Cookie.cookie,
      csrf: buyer1Cookie.csrf,
      origin: 'http://127.0.0.1:3000',
      body: { status: 'APPROVED', expectedRowVersion: changeItem.rowVersion },
    });
    assert.equal(selfApprove.status, 403);
    assert.equal(selfApprove.json.code, 'SELF_APPROVAL_FORBIDDEN');

    // Stale expectedRowVersion denied
    const staleRow = await httpJson(baseUrl, `/api/v1/schedule/changes/${changeItem.id}`, {
      method: 'PATCH',
      token: adminTok,
      body: { status: 'APPROVED', expectedRowVersion: 99 },
    });
    assert.equal(staleRow.status, 409);
    assert.equal(staleRow.json.code, 'VERSION_CONFLICT');

    // Peer ADMIN approves cleanly
    const approved = await httpJson(baseUrl, `/api/v1/schedule/changes/${changeItem.id}`, {
      method: 'PATCH',
      token: adminTok,
      body: { status: 'APPROVED', expectedRowVersion: changeItem.rowVersion },
    });
    assert.equal(approved.status, 200);
    assert.equal((approved.json.item as { status: string }).status, 'APPROVED');
    assert.equal((approved.json.booking as { rowVersion: number }).rowVersion, 2);
  });

  // PG SQLSTATE 23P01 -> 409 SCHEDULE_OVERLAP test
  const overlapPool = createMockSchedulingPool({ simulateOverlapOnApprove: true });
  await withMockServer({ pool: overlapPool, repo }, async ({ baseUrl }) => {
    const created = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_A1}/schedule-changes`, {
      method: 'POST',
      token: agency1Tok,
      body: {
        startsAt: '2026-12-30T10:00:00Z',
        endsAt: '2026-12-30T16:00:00Z',
        reason: 'Overlap test schedule shift request',
        expectedBookingVersion: 1,
      },
    });
    assert.equal(created.status, 201);
    const changeItem = created.json.item as { id: string; rowVersion: number };

    const overlapRes = await httpJson(baseUrl, `/api/v1/schedule/changes/${changeItem.id}`, {
      method: 'PATCH',
      token: adminTok,
      body: { status: 'APPROVED', expectedRowVersion: changeItem.rowVersion },
    });
    assert.equal(overlapRes.status, 409);
    assert.equal(overlapRes.json.code, 'SCHEDULE_OVERLAP');
  });
});

// ---------------------------------------------------------------------------
// Live PG16 Integration Test (runs in CI postgres16 job when DATABASE_URL is set)
// ---------------------------------------------------------------------------
const liveDbUrl = process.env.DATABASE_URL;

test(
  'Live PG16: migration 026 GiST exclusion, 4-role calendar isolation, cookie+CSRF flow, and 23P01 -> 409 SCHEDULE_OVERLAP',
  { skip: !liveDbUrl },
  async () => {
    const pool = createPgPool({ connectionString: liveDbUrl! });
    const runTag = crypto.randomUUID().slice(0, 8);
    const tA = crypto.randomUUID();
    const tB = crypto.randomUUID();
    const propA1 = crypto.randomUUID();
    const propA2 = crypto.randomUUID();
    const propB1 = crypto.randomUUID();
    const adminId = crypto.randomUUID();
    const admin2Id = crypto.randomUUID();
    const buyer1Id = crypto.randomUUID();
    const buyer2Id = crypto.randomUUID();
    const buyerBId = crypto.randomUUID();
    const agency1Id = crypto.randomUUID();
    const agency2Id = crypto.randomUUID();
    const worker1Id = crypto.randomUUID();
    const worker2Id = crypto.randomUUID();
    const rosterW1Id = crypto.randomUUID();
    const rosterW1Agency2Id = crypto.randomUUID();
    const rosterW2Id = crypto.randomUUID();
    const booking1Id = crypto.randomUUID();
    const booking2Id = crypto.randomUUID();
    const booking3Id = crypto.randomUUID();
    const bookingBId = crypto.randomUUID();
    const pw = `SchedPg!${runTag}`;
    const pwHash = hashPassword(pw);

    const t1Start = '2027-02-10T08:00:00.000Z';
    const t1End = '2027-02-10T12:00:00.000Z';
    const t2Start = '2027-02-10T14:00:00.000Z';
    const t2End = '2027-02-10T18:00:00.000Z';
    const t3Start = '2027-02-11T08:00:00.000Z';
    const t3End = '2027-02-11T12:00:00.000Z';

    await withTenantTx(pool, { tenantId: tA, role: 'app_runtime' }, async (client) => {
      const users = [
        [adminId, `sched-admin-${runTag}@t.local`, 'ADMIN', 'Sched Admin', null],
        [admin2Id, `sched-admin2-${runTag}@t.local`, 'ADMIN', 'Sched Admin2', null],
        [buyer1Id, `sched-buyer1-${runTag}@t.local`, 'BUYER', 'Sched Buyer1', propA1],
        [buyer2Id, `sched-buyer2-${runTag}@t.local`, 'BUYER', 'Sched Buyer2', propA2],
        [agency1Id, `sched-agency1-${runTag}@t.local`, 'AGENCY', 'Sched Agency1', null],
        [agency2Id, `sched-agency2-${runTag}@t.local`, 'AGENCY', 'Sched Agency2', null],
        [worker1Id, `sched-worker1-${runTag}@t.local`, 'WORKER', 'Sched Worker1', null],
        [worker2Id, `sched-worker2-${runTag}@t.local`, 'WORKER', 'Sched Worker2', null],
      ] as const;
      for (const [id, email, role, name, prop] of users) {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [tA, id, email, role, name, prop, pwHash]
        );
      }

      for (const [bId, buyerId, propId, title, sAt, eAt, status] of [
        [booking1Id, buyer1Id, propA1, 'PG Booking 1 (W1+Ag1)', t1Start, t1End, 'ALLOCATED'],
        [booking2Id, buyer2Id, propA2, 'PG Booking 2 (W1+Ag2)', t2Start, t2End, 'ALLOCATED'],
        [booking3Id, buyer1Id, propA1, 'PG Booking 3 (Unassigned)', t3Start, t3End, 'OPEN'],
      ] as const) {
        await client.query(
          `INSERT INTO atithi_product_v1.bookings
             (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
           VALUES ($1, $2, $3, $1, $4, $5, 'BANQUET_SERVER', 2, $6::timestamptz, $7::timestamptz, $8, 1)`,
          [tA, bId, buyerId, propId, title, sAt, eAt, status]
        );
      }

      const ph1 = crypto.createHash('sha256').update(`ph1-${runTag}`).digest('hex');
      const ph2 = crypto.createHash('sha256').update(`ph2-${runTag}`).digest('hex');
      const ph3 = crypto.createHash('sha256').update(`ph3-${runTag}`).digest('hex');
      await client.query(
        `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
         VALUES ($1, $2, $3, $4, 'Worker 1 Ag1', $5, true, true),
                ($1, $6, $3, $7, 'Worker 1 Ag2', $8, true, true),
                ($1, $9, $10, $7, 'Worker 2 Ag2', $11, true, true)`,
        [tA, rosterW1Id, worker1Id, agency1Id, ph1, rosterW1Agency2Id, agency2Id, ph2, rosterW2Id, worker2Id, ph3]
      );

      // Assign worker1 to booking1 (Ag1) and ALSO to non-overlapping booking2 (Ag2)
      await client.query(
        `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
         VALUES ($1, $2, $3, 1, $4, 'ACCEPTED', 1),
                ($1, $5, $6, 1, $7, 'OFFERED', 1)`,
        [tA, crypto.randomUUID(), booking1Id, rosterW1Id, crypto.randomUUID(), booking2Id, rosterW1Agency2Id]
      );

      // Verify GiST exclusion constraint blocks cross-agency overlapping assignment on booking1 window!
      await client.query('SAVEPOINT sp_overlap');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
             VALUES ($1, $2, $3, 2, $4, 'OFFERED', 1)`,
            [tA, crypto.randomUUID(), booking1Id, rosterW1Agency2Id]
          ),
        (err: unknown) => {
          const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
          return code === '23P01';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_overlap');
      await client.query('RELEASE SAVEPOINT sp_overlap');
    });

    await withTenantTx(pool, { tenantId: tB, role: 'app_runtime' }, async (client) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'BUYER', 'Sched BuyerB', $4, $5)`,
        [tB, buyerBId, `sched-buyerb-${runTag}@t.local`, propB1, pwHash]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES ($1, $2, $3, $1, $4, 'Tenant B Isolated Shift', 'STEWARD', 1, $5::timestamptz, $6::timestamptz, 'ALLOCATED', 1)`,
        [tB, bookingBId, buyerBId, propB1, t1Start, t1End]
      );
    });

    const repo = createPgProductRepository(pool, { role: 'app_runtime' });
    const prevAllowedOrigins = process.env.ALLOWED_ORIGINS;
    process.env.ALLOWED_ORIGINS = 'https://app.atithiops.demo';
    let server: ReturnType<typeof createAtithiOpsServer> | undefined;
    try {
      server = createAtithiOpsServer({
        pgPool: pool,
        productRepository: repo,
        productSessionSecret: TEST_PRODUCT_SECRET,
        sessionSecret: TEST_SESSION_SECRET,
        nodeEnv: 'production',
        logLevel: 'silent',
      });
      await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
      const addr = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      const loginBearer = async (email: string) => {
        const r = await httpJson(baseUrl, '/api/v1/auth/login', {
          method: 'POST',
          origin: 'https://app.atithiops.demo',
          body: { email, password: pw },
        });
        assert.equal(r.status, 200);
        return String(r.json.token);
      };
      const [adminTok, admin2Tok, buyer1Tok, buyer2Tok, agency1Tok, worker1Tok, worker2Tok, buyerBTok] =
        await Promise.all([
          loginBearer(`sched-admin-${runTag}@t.local`),
          loginBearer(`sched-admin2-${runTag}@t.local`),
          loginBearer(`sched-buyer1-${runTag}@t.local`),
          loginBearer(`sched-buyer2-${runTag}@t.local`),
          loginBearer(`sched-agency1-${runTag}@t.local`),
          loginBearer(`sched-worker1-${runTag}@t.local`),
          loginBearer(`sched-worker2-${runTag}@t.local`),
          loginBearer(`sched-buyerb-${runTag}@t.local`),
        ]);

      const winQ = 'from=2027-02-09T00:00:00Z&to=2027-02-15T00:00:00Z';

      // Verify 4-role isolation on live PG16
      const adminCal = await httpJson(baseUrl, `/api/v1/schedule/calendar?${winQ}`, { token: adminTok });
      assert.equal(adminCal.status, 200);
      assert.deepEqual(
        (adminCal.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
        [booking1Id, booking2Id, booking3Id]
      );

      const buyer1Cal = await httpJson(baseUrl, `/api/v1/schedule/calendar?${winQ}`, { token: buyer1Tok });
      assert.deepEqual(
        (buyer1Cal.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
        [booking1Id, booking3Id]
      );

      const buyer2Cal = await httpJson(baseUrl, `/api/v1/schedule/calendar?${winQ}`, { token: buyer2Tok });
      assert.deepEqual(
        (buyer2Cal.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
        [booking2Id]
      );

      const agency1Cal = await httpJson(baseUrl, `/api/v1/schedule/calendar?${winQ}`, { token: agency1Tok });
      assert.deepEqual(
        (agency1Cal.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
        [booking1Id]
      );

      const worker1Cal = await httpJson(baseUrl, `/api/v1/schedule/calendar?${winQ}`, { token: worker1Tok });
      assert.deepEqual(
        (worker1Cal.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
        [booking1Id, booking2Id]
      );

      const worker2Cal = await httpJson(baseUrl, `/api/v1/schedule/calendar?${winQ}`, { token: worker2Tok });
      assert.deepEqual((worker2Cal.json.items as Array<{ bookingId: string }>).length, 0);

      const buyerBCal = await httpJson(baseUrl, `/api/v1/schedule/calendar?${winQ}`, { token: buyerBTok });
      assert.deepEqual(
        (buyerBCal.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
        [bookingBId]
      );

      // Overlap schedule change test on booking1: move [08:00..12:00] -> [13:00..16:00] overlaps booking2 [14:00..18:00]!
      const propOverlap = await httpJson(baseUrl, `/api/v1/bookings/${booking1Id}/schedule-changes`, {
        method: 'POST',
        token: buyer1Tok,
        body: {
          startsAt: '2027-02-10T13:00:00Z',
          endsAt: '2027-02-10T16:00:00Z',
          reason: 'Attempt move into worker existing shift',
          expectedBookingVersion: 1,
        },
      });
      assert.equal(propOverlap.status, 201);
      const overlapId = (propOverlap.json.item as { id: string }).id;

      // Self-approval blocked
      const selfApprove = await httpJson(baseUrl, `/api/v1/schedule/changes/${overlapId}`, {
        method: 'PATCH',
        token: buyer1Tok,
        body: { status: 'APPROVED', expectedRowVersion: 1 },
      });
      assert.equal(selfApprove.status, 403);
      assert.equal(selfApprove.json.code, 'SELF_APPROVAL_FORBIDDEN');

      // Peer ADMIN approval hits real PG16 GiST excl_assignment_worker_overlap -> 409 SCHEDULE_OVERLAP
      const approveOverlap = await httpJson(baseUrl, `/api/v1/schedule/changes/${overlapId}`, {
        method: 'PATCH',
        token: admin2Tok,
        body: { status: 'APPROVED', expectedRowVersion: 1 },
      });
      assert.equal(approveOverlap.status, 409);
      assert.equal(approveOverlap.json.code, 'SCHEDULE_OVERLAP');

      // Reject stale overlapping request so booking1 can accept a clean disjoint window
      const rejectOverlap = await httpJson(baseUrl, `/api/v1/schedule/changes/${overlapId}`, {
        method: 'PATCH',
        token: adminTok,
        body: { status: 'REJECTED', expectedRowVersion: 1 },
      });
      assert.equal(rejectOverlap.status, 200);

      // Disjoint schedule change: move booking1 -> [19:00..22:00], approve -> 200 & synced to assignments
      const propOk = await httpJson(baseUrl, `/api/v1/bookings/${booking1Id}/schedule-changes`, {
        method: 'POST',
        token: agency1Tok,
        body: {
          startsAt: '2027-02-10T19:00:00Z',
          endsAt: '2027-02-10T22:00:00Z',
          reason: 'Adjusted evening slot after venue confirmation',
          expectedBookingVersion: 1,
        },
      });
      assert.equal(propOk.status, 201);
      const okId = (propOk.json.item as { id: string }).id;

      const approveOk = await httpJson(baseUrl, `/api/v1/schedule/changes/${okId}`, {
        method: 'PATCH',
        token: admin2Tok,
        body: { status: 'APPROVED', expectedRowVersion: 1 },
      });
      assert.equal(approveOk.status, 200);
      assert.equal((approveOk.json.booking as { rowVersion: number }).rowVersion, 2);

      // Verify assignments trigger synced scheduled_start_at / scheduled_end_at on PG16
      await withTenantTx(pool, { tenantId: tA, role: 'app_runtime' }, async (client) => {
        const asgRes = await client.query<{ s: string; e: string; sb: boolean }>(
          `SELECT scheduled_start_at::text AS s, scheduled_end_at::text AS e, schedule_blocks AS sb
             FROM atithi_product_v1.assignments
            WHERE tenant_id = $1 AND booking_id = $2`,
          [tA, booking1Id]
        );
        assert.equal(asgRes.rows.length, 1);
        assert.equal(Date.parse(asgRes.rows[0].s), Date.parse('2027-02-10T19:00:00Z'));
        assert.equal(Date.parse(asgRes.rows[0].e), Date.parse('2027-02-10T22:00:00Z'));
        assert.equal(asgRes.rows[0].sb, true);
      });
    } finally {
      if (prevAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = prevAllowedOrigins;
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
      await pool.end();
    }
  }
);
