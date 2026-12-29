/**
 * AtithiOps V14.98 — Wave V4-08E.3 (1/2): Standby Pool, Atomic Replacements & Quote-Submit Tests
 *
 * Offline unit + HTTP contract tests (always run in `verify`):
 *   - Strict monotonic 9-step lock order & allowed swap transition matrix
 *   - Worker-identity advisory lock key sorting (`USER:` vs `PHONE:`) & quote fingerprint canonicalization
 *   - Auth/CSRF/restricted-DB-role fail-closed guards (401/403/503)
 *   - E3-01 two-party replacement flow (`POST /swap-requests` -> `/consent` -> `/apply`), same seat,
 *     `replacesId`, Rs. 0 worker fee (`workerFeePaise: 0`), QR grant expiry, standby pool `ASSIGNED`, & concurrent `/apply` race
 *   - E3-02 foreign agency 403, expired consent 409, attended assignment 409, stale version 409,
 *     unconsented apply 409, schedule overlap 409, cancel Maker!=Checker safety, 4-role read isolation
 *   - E3-03 `POST /api/v1/quotes` & `POST /api/v1/bookings/:id/quotes`: mandatory `Idempotency-Key`
 *     (200 replay / 409 conflict), `403` agency spoof, `409 BOOKING_OVERSUBSCRIBED`, `409 DUPLICATE_ACTIVE_QUOTE`
 *
 * Live PG16 tests (run in `postgres16` CI job when `DATABASE_URL` is set):
 *   - Migration 028 constraints, partial unique indexes, Maker!=Checker, & no-DELETE/TRUNCATE under `app_runtime`
 *   - End-to-end two-party swap + concurrent `/apply` race + PG16 `23P01` GiST overlap + hardened quotes with FORCE RLS
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import type { PoolClient } from 'pg';
import { createAtithiOpsServer } from './index';
import { SESSION_COOKIE_NAME, buildNewCookieSession } from './cookieSession';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import {
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  type DevSeedUserSpec,
  type ProductRole,
} from './productApi';
import { createPgProductRepository } from './productPgRepository';
import {
  ALLOWED_SWAP_TRANSITIONS,
  SWAP_LOCK_ORDER,
  buildSortedWorkerIdentityLockKeys,
  clearStandbyReplacementRestrictedDbRoleCacheForPool,
  computeQuoteRequestFingerprint,
} from './standbyReplacementApi';

const TEST_SESSION_SECRET = 'standby-rep-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'standby-rep-product-secret-fedcba9876543210';

const TENANT_A = 'f1000000-0000-4000-8000-0000000000a1';
const TENANT_B = 'f1000000-0000-4000-8000-0000000000b2';
const ADMIN_A = 'f1000000-0000-4000-8000-000000000001';
const BUYER_A = 'f1000000-0000-4000-8000-000000000002';
const AGENCY_A1 = 'f1000000-0000-4000-8000-000000000003';
const AGENCY_A2 = 'f1000000-0000-4000-8000-000000000004';
const WORKER_A1_USER = 'f1000000-0000-4000-8000-000000000005';
const WORKER_A2_USER = 'f1000000-0000-4000-8000-000000000006';
const WORKER_A3_USER = 'f1000000-0000-4000-8000-000000000007';
const WORKER_A4_USER = 'f1000000-0000-4000-8000-000000000009';
const BUYER_B = 'f1000000-0000-4000-8000-000000000008';

const PROP_A = 'f2000000-0000-4000-8000-000000000001';
const PROP_B = 'f2000000-0000-4000-8000-000000000002';

const WKR_A1 = 'f3000000-0000-4000-8000-000000000001';
const WKR_A2 = 'f3000000-0000-4000-8000-000000000002';
const WKR_A3 = 'f3000000-0000-4000-8000-000000000003';
const WKR_A4 = 'f3000000-0000-4000-8000-000000000004';

const BOOKING_A1 = 'f4000000-0000-4000-8000-000000000001';
const BOOKING_A2 = 'f4000000-0000-4000-8000-000000000002';
const BOOKING_CLOSED = 'f4000000-0000-4000-8000-000000000003';
const BOOKING_B1 = 'f4000000-0000-4000-8000-000000000004';

const ASG_A1 = 'f5000000-0000-4000-8000-000000000001';
const ASG_ATTENDED = 'f5000000-0000-4000-8000-000000000002';
const ASG_OVERLAP = 'f5000000-0000-4000-8000-000000000003';

const POOL_A2 = 'f6000000-0000-4000-8000-000000000001';
const CLAIM_A2 = 'f6100000-0000-4000-8000-000000000001';
const QR_ORIG_JTI = 'f7000000-0000-4000-8000-000000000001';

function extractLockTargetFromSql(sql: string): string | null {
  if (/pg_advisory_xact_lock\s*\(/i.test(sql)) {
    return 'worker_identity_advisory_locks';
  }
  const ofAlias = sql.match(/FOR\s+UPDATE\s+OF\s+([a-z_][a-z0-9_]*)/i);
  if (ofAlias) {
    const alias = ofAlias[1].toLowerCase();
    const aliasRe = new RegExp(`FROM\\s+atithi_product_v1\\.([a-z_]+)\\s+${alias}\\b`, 'i');
    const am = sql.match(aliasRe);
    if (am) return am[1].toLowerCase();
  }
  if (!/FOR\s+UPDATE/i.test(sql)) {
    return null;
  }
  const matches = [...sql.matchAll(/FROM\s+atithi_product_v1\.([a-z_]+)/gi)];
  return matches.length > 0 ? matches[matches.length - 1][1].toLowerCase() : null;
}

interface MockBooking {
  id: string;
  tenant_id: string;
  buyer_user_id: string;
  property_id: string;
  title?: string;
  role_code?: string;
  headcount: number;
  starts_at: string;
  ends_at: string;
  status: string;
  row_version: number;
}

interface MockWorker {
  id: string;
  tenant_id: string;
  user_id: string | null;
  phone_hash: string;
  agency_id: string | null;
  display_name: string;
  verified: boolean;
  active: boolean;
}

interface MockAssignment {
  id: string;
  tenant_id: string;
  booking_id: string;
  seat_no: number;
  worker_id: string;
  status: 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'REPLACED';
  replaces_id: string | null;
  row_version: number;
  scheduled_start_at: string;
  scheduled_end_at: string;
  schedule_worker_key: string;
  schedule_blocks: boolean;
  created_at: string;
}

interface MockSwap {
  id: string;
  tenant_id: string;
  booking_id: string;
  original_assignment_id: string;
  standby_claim_id: string | null;
  replacement_worker_id: string;
  replacement_assignment_id: string | null;
  requested_by_user_id: string;
  decided_by_user_id: string | null;
  consented_at: string | null;
  reason: string;
  status: string;
  expected_booking_version: number;
  expected_assignment_version: number;
  row_version: number;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

interface MockQuote {
  id: string;
  tenant_id: string;
  booking_id: string;
  agency_user_id: string;
  quoted_rate_paise: number;
  headcount: number;
  status: string;
  valid_until: string | null;
  notes: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
}

function createMockStandbyPool(options?: {
  unsafeDbRole?: boolean;
  simulateDbDown?: boolean;
  forceStaleSwapCasOnApply?: boolean;
}) {
  const lockTraces: string[][] = [];
  const advisoryLockTraces: string[][] = [];

  const users = new Map<
    string,
    { tenant_id: string; id: string; role: ProductRole; property_id: string | null; active: boolean }
  >([
    [ADMIN_A, { tenant_id: TENANT_A, id: ADMIN_A, role: 'ADMIN', property_id: null, active: true }],
    [BUYER_A, { tenant_id: TENANT_A, id: BUYER_A, role: 'BUYER', property_id: PROP_A, active: true }],
    [AGENCY_A1, { tenant_id: TENANT_A, id: AGENCY_A1, role: 'AGENCY', property_id: null, active: true }],
    [AGENCY_A2, { tenant_id: TENANT_A, id: AGENCY_A2, role: 'AGENCY', property_id: null, active: true }],
    [WORKER_A1_USER, { tenant_id: TENANT_A, id: WORKER_A1_USER, role: 'WORKER', property_id: null, active: true }],
    [WORKER_A2_USER, { tenant_id: TENANT_A, id: WORKER_A2_USER, role: 'WORKER', property_id: null, active: true }],
    [WORKER_A3_USER, { tenant_id: TENANT_A, id: WORKER_A3_USER, role: 'WORKER', property_id: null, active: true }],
    [WORKER_A4_USER, { tenant_id: TENANT_A, id: WORKER_A4_USER, role: 'WORKER', property_id: null, active: true }],
    [BUYER_B, { tenant_id: TENANT_B, id: BUYER_B, role: 'BUYER', property_id: PROP_B, active: true }],
  ]);

  const bookings = new Map<string, MockBooking>([
    [
      BOOKING_A1,
      {
        id: BOOKING_A1,
        tenant_id: TENANT_A,
        buyer_user_id: BUYER_A,
        property_id: PROP_A,
        title: 'Banquet Hospitality Shift',
        role_code: 'BANQUET_STEWARD',
        headcount: 4,
        starts_at: '2027-03-01T10:00:00.000Z',
        ends_at: '2027-03-01T18:00:00.000Z',
        status: 'ALLOCATED',
        row_version: 2,
      },
    ],
    [
      BOOKING_A2,
      {
        id: BOOKING_A2,
        tenant_id: TENANT_A,
        buyer_user_id: BUYER_A,
        property_id: PROP_A,
        title: 'Banquet Evening Shift',
        role_code: 'BANQUET_STEWARD',
        headcount: 4,
        starts_at: '2027-03-01T12:00:00.000Z',
        ends_at: '2027-03-01T20:00:00.000Z',
        status: 'OPEN',
        row_version: 1,
      },
    ],
    [
      BOOKING_CLOSED,
      {
        id: BOOKING_CLOSED,
        tenant_id: TENANT_A,
        buyer_user_id: BUYER_A,
        property_id: PROP_A,
        headcount: 2,
        starts_at: '2027-03-02T10:00:00.000Z',
        ends_at: '2027-03-02T18:00:00.000Z',
        status: 'CLOSED',
        row_version: 3,
      },
    ],
    [
      BOOKING_B1,
      {
        id: BOOKING_B1,
        tenant_id: TENANT_B,
        buyer_user_id: BUYER_B,
        property_id: PROP_B,
        headcount: 5,
        starts_at: '2027-03-01T10:00:00.000Z',
        ends_at: '2027-03-01T18:00:00.000Z',
        status: 'OPEN',
        row_version: 1,
      },
    ],
  ]);

  const workers = new Map<string, MockWorker>([
    [
      WKR_A1,
      {
        id: WKR_A1,
        tenant_id: TENANT_A,
        user_id: WORKER_A1_USER,
        phone_hash: '1'.repeat(64),
        agency_id: AGENCY_A1,
        display_name: 'Rohan S',
        verified: true,
        active: true,
      },
    ],
    [
      WKR_A2,
      {
        id: WKR_A2,
        tenant_id: TENANT_A,
        user_id: WORKER_A2_USER,
        phone_hash: '2'.repeat(64),
        agency_id: AGENCY_A1,
        display_name: 'Kiran P',
        verified: true,
        active: true,
      },
    ],
    [
      WKR_A3,
      {
        id: WKR_A3,
        tenant_id: TENANT_A,
        user_id: WORKER_A3_USER,
        phone_hash: '3'.repeat(64),
        agency_id: AGENCY_A1,
        display_name: 'Vikram D',
        verified: true,
        active: true,
      },
    ],
    [
      WKR_A4,
      {
        id: WKR_A4,
        tenant_id: TENANT_A,
        user_id: WORKER_A4_USER,
        phone_hash: '4'.repeat(64),
        agency_id: AGENCY_A1,
        display_name: 'Suresh M',
        verified: true,
        active: true,
      },
    ],
  ]);

  const assignments = new Map<string, MockAssignment>([
    [
      ASG_A1,
      {
        id: ASG_A1,
        tenant_id: TENANT_A,
        booking_id: BOOKING_A1,
        seat_no: 1,
        worker_id: WKR_A1,
        status: 'ACCEPTED',
        replaces_id: null,
        row_version: 1,
        scheduled_start_at: '2027-03-01T10:00:00.000Z',
        scheduled_end_at: '2027-03-01T18:00:00.000Z',
        schedule_worker_key: `USER:${WORKER_A1_USER}`,
        schedule_blocks: true,
        created_at: '2027-02-20T10:00:00.000Z',
      },
    ],
    [
      ASG_ATTENDED,
      {
        id: ASG_ATTENDED,
        tenant_id: TENANT_A,
        booking_id: BOOKING_A1,
        seat_no: 2,
        worker_id: WKR_A1,
        status: 'ACCEPTED',
        replaces_id: null,
        row_version: 1,
        scheduled_start_at: '2027-03-01T10:00:00.000Z',
        scheduled_end_at: '2027-03-01T18:00:00.000Z',
        schedule_worker_key: `USER:${WORKER_A1_USER}`,
        schedule_blocks: true,
        created_at: '2027-02-20T10:01:00.000Z',
      },
    ],
    [
      ASG_OVERLAP,
      {
        id: ASG_OVERLAP,
        tenant_id: TENANT_A,
        booking_id: BOOKING_A2,
        seat_no: 1,
        worker_id: WKR_A3,
        status: 'ACCEPTED',
        replaces_id: null,
        row_version: 1,
        scheduled_start_at: '2027-03-01T12:00:00.000Z',
        scheduled_end_at: '2027-03-01T20:00:00.000Z',
        schedule_worker_key: `USER:${WORKER_A3_USER}`,
        schedule_blocks: true,
        created_at: '2027-02-20T10:02:00.000Z',
      },
    ],
  ]);

  const attendedAssignmentIds = new Set<string>([ASG_ATTENDED]);

  const standbyPool = new Map<
    string,
    {
      id: string;
      tenant_id: string;
      owner_agency_id: string | null;
      worker_id: string | null;
      worker_label_masked: string;
      availability_status: string;
      swap_reason: string | null;
    }
  >([
    [
      POOL_A2,
      {
        id: POOL_A2,
        tenant_id: TENANT_A,
        owner_agency_id: AGENCY_A1,
        worker_id: WKR_A2,
        worker_label_masked: 'WKR-A201',
        availability_status: 'READY',
        swap_reason: null,
      },
    ],
  ]);

  const standbyClaims = new Map<
    string,
    {
      id: string;
      tenant_id: string;
      standby_pool_id: string;
      booking_id: string;
      claimed_by_user_id: string;
      status: string;
      row_version: number;
    }
  >([
    [
      CLAIM_A2,
      {
        id: CLAIM_A2,
        tenant_id: TENANT_A,
        standby_pool_id: POOL_A2,
        booking_id: BOOKING_A1,
        claimed_by_user_id: AGENCY_A1,
        status: 'CLAIMED',
        row_version: 1,
      },
    ],
  ]);

  const qrGrants = new Map<
    string,
    { tenant_id: string; jti: string; assignment_id: string; consumed_at: string | null; expires_at: string }
  >([
    [
      QR_ORIG_JTI,
      {
        tenant_id: TENANT_A,
        jti: QR_ORIG_JTI,
        assignment_id: ASG_A1,
        consumed_at: null,
        expires_at: '2027-03-01T19:00:00.000Z',
      },
    ],
  ]);

  const swaps = new Map<string, MockSwap>();
  const quotes = new Map<string, MockQuote>();
  const idempotencyKeys = new Map<
    string,
    { request_fingerprint: string; response_status: number; response_body: Record<string, unknown> }
  >();
  const auditEvents: Array<{ tenant_id: string; action: string; target_type: string; target_id: string; metadata_json: Record<string, unknown> }> = [];

  // Serialize transaction execution cleanly in memory like PG row locks for deterministic concurrency tests
  let txChain = Promise.resolve();

  const pool = {
    async query(sql: string, params: unknown[] = []) {
      if (options?.simulateDbDown) {
        const err = new Error('connect ECONNREFUSED') as Error & { code?: string };
        err.code = '08006';
        throw err;
      }
      if (sql.includes('FROM pg_roles')) {
        return {
          rows: [
            options?.unsafeDbRole
              ? { rolsuper: true, rolbypassrls: true }
              : { rolsuper: false, rolbypassrls: false },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      if (options?.simulateDbDown) {
        const err = new Error('connect ECONNREFUSED') as Error & { code?: string };
        err.code = '08006';
        throw err;
      }
      let currentTenantId = '';
      let currentTrace: string[] = [];
      let currentAdvTrace: string[] = [];
      let inTx = false;
      let releaseMutex: (() => void) | null = null;

      let txSnapshot: {
        bookings: Array<[string, MockBooking]>;
        assignments: Array<[string, MockAssignment]>;
        qrGrants: Array<[string, { tenant_id: string; jti: string; assignment_id: string; consumed_at: string | null; expires_at: string }]>;
        standbyPool: Array<[string, { id: string; tenant_id: string; owner_agency_id: string | null; worker_id: string | null; worker_label_masked: string; availability_status: string; swap_reason: string | null }]>;
        standbyClaims: Array<[string, { id: string; tenant_id: string; standby_pool_id: string; booking_id: string; claimed_by_user_id: string; status: string; row_version: number }]>;
        swaps: Array<[string, MockSwap]>;
      } | null = null;

      const cloneEntries = <K, V extends object>(m: Map<K, V>): Array<[K, V]> =>
        Array.from(m.entries()).map(([k, v]) => [k, { ...v }]);

      const clientObj = {
        async query(sql: string, params: unknown[] = []) {
          const trimmed = sql.trim();
          if (trimmed === 'BEGIN') {
            inTx = true;
            currentTrace = [];
            currentAdvTrace = [];
            await new Promise<void>((resolve) => {
              const prev = txChain;
              let released = false;
              txChain = prev.then(
                () =>
                  new Promise<void>((done) => {
                    releaseMutex = () => {
                      if (!released) {
                        released = true;
                        done();
                      }
                    };
                    resolve();
                  })
              );
            });
            txSnapshot = {
              bookings: cloneEntries(bookings),
              assignments: cloneEntries(assignments),
              qrGrants: cloneEntries(qrGrants),
              standbyPool: cloneEntries(standbyPool),
              standbyClaims: cloneEntries(standbyClaims),
              swaps: cloneEntries(swaps),
            };
            return { rows: [], rowCount: 0 };
          }
          if (trimmed.startsWith('SET LOCAL ROLE')) {
            return { rows: [], rowCount: 0 };
          }
          if (trimmed.includes('set_config') && trimmed.includes('app.tenant_id')) {
            currentTenantId = String(params[0] ?? '').toLowerCase();
            return { rows: [], rowCount: 0 };
          }
          if (trimmed === 'COMMIT' || trimmed === 'ROLLBACK') {
            if (trimmed === 'ROLLBACK' && txSnapshot) {
              bookings.clear();
              for (const [k, v] of txSnapshot.bookings) bookings.set(k, v);
              assignments.clear();
              for (const [k, v] of txSnapshot.assignments) assignments.set(k, v);
              qrGrants.clear();
              for (const [k, v] of txSnapshot.qrGrants) qrGrants.set(k, v);
              standbyPool.clear();
              for (const [k, v] of txSnapshot.standbyPool) standbyPool.set(k, v);
              standbyClaims.clear();
              for (const [k, v] of txSnapshot.standbyClaims) standbyClaims.set(k, v);
              swaps.clear();
              for (const [k, v] of txSnapshot.swaps) swaps.set(k, v);
            }
            txSnapshot = null;
            if (inTx && currentTrace.length > 0) {
              lockTraces.push(currentTrace);
            }
            if (inTx && currentAdvTrace.length > 0) {
              advisoryLockTraces.push(currentAdvTrace);
            }
            inTx = false;
            releaseMutex?.();
            releaseMutex = null;
            return { rows: [], rowCount: 0 };
          }
          if (trimmed.includes('FROM pg_roles')) {
            return {
              rows: [
                options?.unsafeDbRole
                  ? { rolsuper: true, rolbypassrls: true }
                  : { rolsuper: false, rolbypassrls: false },
              ],
              rowCount: 1,
            };
          }

          // Track lock acquisition order
          const lockTarget = extractLockTargetFromSql(trimmed);
          if (lockTarget) {
            currentTrace.push(lockTarget);
            // Enforce rule: NEVER FOR UPDATE on SELECT/INSERT-only tables
            if (
              ['users', 'attendance_events', 'idempotency_keys', 'audit_events'].includes(lockTarget)
            ) {
              throw new Error(`FOR UPDATE forbidden on ${lockTarget}`);
            }
          }
          if (trimmed.includes('pg_advisory_xact_lock')) {
            const advKey = String(params[0] ?? '');
            currentAdvTrace.push(advKey);
            return { rows: [{ pg_advisory_xact_lock: '' }], rowCount: 1 };
          }

          // Mock SQL execution by statement pattern
          if (trimmed.includes('FROM atithi_product_v1.users')) {
            const uid = String(params[1] ?? '').toLowerCase();
            const u = users.get(uid);
            const rows = u && u.tenant_id === currentTenantId ? [u] : [];
            return { rows, rowCount: rows.length };
          }

          if (trimmed.includes('FROM atithi_product_v1.idempotency_keys')) {
            const key = `${currentTenantId}|${String(params[1])}|${String(params[2])}|${String(params[3])}`;
            const rec = idempotencyKeys.get(key);
            return { rows: rec ? [rec] : [], rowCount: rec ? 1 : 0 };
          }

          if (trimmed.startsWith('INSERT INTO atithi_product_v1.idempotency_keys')) {
            const key = `${currentTenantId}|${String(params[1])}|${String(params[2])}|${String(params[3])}`;
            idempotencyKeys.set(key, {
              request_fingerprint: String(params[4]),
              response_status: 201,
              response_body: JSON.parse(String(params[5])),
            });
            return { rows: [], rowCount: 1 };
          }

          if (trimmed.includes('FROM atithi_product_v1.bookings') && !trimmed.includes('JOIN')) {
            const bid = String(params[1] ?? '').toLowerCase();
            const b = bookings.get(bid);
            const rows = b && b.tenant_id === currentTenantId
              ? [
                  {
                    ...b,
                    starts_at_text: b.starts_at,
                    ends_at_text: b.ends_at,
                  },
                ]
              : [];
            return { rows, rowCount: rows.length };
          }

          if (trimmed.startsWith('UPDATE atithi_product_v1.bookings')) {
            const bid = String(params[1] ?? '').toLowerCase();
            const b = bookings.get(bid);
            if (!b || b.tenant_id !== currentTenantId) return { rows: [], rowCount: 0 };
            b.row_version += 1;
            return { rows: [{ row_version: b.row_version }], rowCount: 1 };
          }

          if (trimmed.includes('FROM atithi_product_v1.shift_quotes')) {
            const bid = String(params[1] ?? '').toLowerCase();
            const rows = Array.from(quotes.values()).filter(
              (q) => q.tenant_id === currentTenantId && q.booking_id === bid
            );
            return { rows, rowCount: rows.length };
          }

          if (trimmed.startsWith('INSERT INTO atithi_product_v1.shift_quotes')) {
            const row: MockQuote = {
              id: String(params[0]).toLowerCase(),
              tenant_id: currentTenantId,
              booking_id: String(params[2]).toLowerCase(),
              agency_user_id: String(params[3]).toLowerCase(),
              quoted_rate_paise: Number(params[4]),
              headcount: Number(params[5]),
              status: 'SENT',
              valid_until: params[6] ? String(params[6]) : null,
              notes: params[7] ? String(params[7]) : null,
              row_version: 1,
              created_at: String(params[8]),
              updated_at: String(params[8]),
            };
            quotes.set(row.id, row);
            return {
              rows: [
                {
                  ...row,
                  valid_until_text: row.valid_until,
                  created_at_text: row.created_at,
                  updated_at_text: row.updated_at,
                },
              ],
              rowCount: 1,
            };
          }

          if (trimmed.includes('FROM atithi_product_v1.assignments a')) {
            if (trimmed.includes('a.schedule_worker_key =')) {
              const excludeBookingId = String(params[1] ?? '').toLowerCase();
              const workerKey = String(params[2] ?? '');
              const startMs = Date.parse(String(params[3]));
              const endMs = Date.parse(String(params[4]));
              const hit = Array.from(assignments.values()).some(
                (a) =>
                  a.tenant_id === currentTenantId &&
                  a.booking_id !== excludeBookingId &&
                  a.schedule_worker_key === workerKey &&
                  a.schedule_blocks &&
                  (a.status === 'OFFERED' || a.status === 'ACCEPTED') &&
                  Date.parse(a.scheduled_end_at) > startMs &&
                  Date.parse(a.scheduled_start_at) < endMs
              );
              return { rows: hit ? [{ '?column?': 1 }] : [], rowCount: hit ? 1 : 0 };
            }
            const bid = String(params[1] ?? '').toLowerCase();
            const rows = Array.from(assignments.values())
              .filter((a) => a.tenant_id === currentTenantId && a.booking_id === bid)
              .map((a) => ({
                ...a,
                scheduled_start_at_text: a.scheduled_start_at,
                scheduled_end_at_text: a.scheduled_end_at,
                has_attendance: attendedAssignmentIds.has(a.id),
              }));
            return { rows, rowCount: rows.length };
          }

          if (trimmed.includes('FROM atithi_product_v1.assignments') && trimmed.includes('WHERE tenant_id = $1 AND id =')) {
            const aid = String(params[1] ?? '').toLowerCase();
            const a = assignments.get(aid);
            const rows = a && a.tenant_id === currentTenantId ? [{ worker_id: a.worker_id }] : [];
            return { rows, rowCount: rows.length };
          }

          if (trimmed.startsWith('UPDATE atithi_product_v1.assignments')) {
            const aid = String(params[1] ?? '').toLowerCase();
            const expVer = Number(params[2]);
            const a = assignments.get(aid);
            if (!a || a.tenant_id !== currentTenantId || a.row_version !== expVer) {
              return { rows: [], rowCount: 0 };
            }
            a.status = 'REPLACED';
            a.schedule_blocks = false;
            a.row_version += 1;
            return { rows: [{ id: a.id }], rowCount: 1 };
          }

          if (trimmed.startsWith('INSERT INTO atithi_product_v1.assignments')) {
            const id = String(params[1]).toLowerCase();
            const bookingId = String(params[2]).toLowerCase();
            const seatNo = Number(params[3]);
            const workerId = String(params[4]).toLowerCase();
            const replacesId = String(params[5]).toLowerCase();
            const b = bookings.get(bookingId)!;
            const w = workers.get(workerId)!;
            const row: MockAssignment = {
              id,
              tenant_id: currentTenantId,
              booking_id: bookingId,
              seat_no: seatNo,
              worker_id: workerId,
              status: 'ACCEPTED',
              replaces_id: replacesId,
              row_version: 1,
              scheduled_start_at: b.starts_at,
              scheduled_end_at: b.ends_at,
              schedule_worker_key: w.user_id ? `USER:${w.user_id}` : `PHONE:${w.phone_hash}`,
              schedule_blocks: true,
              created_at: new Date().toISOString(),
            };
            assignments.set(id, row);
            return {
              rows: [
                {
                  ...row,
                  scheduled_start_at_text: row.scheduled_start_at,
                  scheduled_end_at_text: row.scheduled_end_at,
                  created_at_text: row.created_at,
                },
              ],
              rowCount: 1,
            };
          }

          if (
            trimmed.includes('FROM atithi_product_v1.workers') &&
            !trimmed.includes('FROM atithi_product_v1.worker_swap_requests')
          ) {
            const ids = (params[1] as string[]).map((s) => s.toLowerCase());
            const rows = ids
              .map((id) => workers.get(id))
              .filter((w): w is MockWorker => Boolean(w && w.tenant_id === currentTenantId));
            return { rows, rowCount: rows.length };
          }

          if (trimmed.includes('FROM atithi_product_v1.agency_standby_pool')) {
            if (trimmed.includes('WHERE tenant_id = $1 AND id =')) {
              const pid = String(params[1] ?? '').toLowerCase();
              const p = standbyPool.get(pid);
              const rows = p && p.tenant_id === currentTenantId ? [p] : [];
              return { rows, rowCount: rows.length };
            }
            const hintPoolId = params[1] ? String(params[1]).toLowerCase() : null;
            const wids = new Set(((params[2] as string[] | undefined) ?? []).map((s) => s.toLowerCase()));
            const rows = Array.from(standbyPool.values()).filter(
              (p) =>
                p.tenant_id === currentTenantId &&
                ((hintPoolId && p.id === hintPoolId) || (p.worker_id && wids.has(p.worker_id)))
            );
            return { rows, rowCount: rows.length };
          }

          if (trimmed.startsWith('UPDATE atithi_product_v1.agency_standby_pool')) {
            const targetId = String(params[1] ?? '').toLowerCase();
            let count = 0;
            for (const p of standbyPool.values()) {
              if (p.tenant_id !== currentTenantId) continue;
              if (p.id === targetId || p.worker_id === targetId) {
                p.availability_status = 'ASSIGNED';
                p.swap_reason = String(params[2]);
                count += 1;
              }
            }
            return { rows: [], rowCount: count };
          }

          if (trimmed.includes('FROM atithi_product_v1.standby_claims')) {
            if (trimmed.includes('WHERE tenant_id = $1 AND id =')) {
              const cid = String(params[1] ?? '').toLowerCase();
              const cl = standbyClaims.get(cid);
              return {
                rows: cl && cl.tenant_id === currentTenantId ? [{ standby_pool_id: cl.standby_pool_id }] : [],
                rowCount: cl && cl.tenant_id === currentTenantId ? 1 : 0,
              };
            }
            const hintClaimId = params[1] ? String(params[1]).toLowerCase() : null;
            const poolIds = new Set((params[2] as string[]).map((s) => s.toLowerCase()));
            const rows = Array.from(standbyClaims.values()).filter(
              (c) =>
                c.tenant_id === currentTenantId &&
                ((hintClaimId && c.id === hintClaimId) || poolIds.has(c.standby_pool_id))
            );
            return { rows, rowCount: rows.length };
          }

          if (trimmed.startsWith('UPDATE atithi_product_v1.standby_claims')) {
            const cid = String(params[1] ?? '').toLowerCase();
            const cl = standbyClaims.get(cid);
            if (cl && cl.tenant_id === currentTenantId) {
              cl.row_version += 1;
              return { rows: [], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }

          if (trimmed.includes('FROM atithi_product_v1.qr_grants')) {
            const aid = String(params[1] ?? '').toLowerCase();
            const rows = Array.from(qrGrants.values()).filter(
              (q) => q.tenant_id === currentTenantId && q.assignment_id === aid
            );
            return { rows, rowCount: rows.length };
          }

          if (trimmed.startsWith('UPDATE atithi_product_v1.qr_grants')) {
            const aid = String(params[1] ?? '').toLowerCase();
            const nowIso = String(params[2]);
            let count = 0;
            for (const q of qrGrants.values()) {
              if (
                q.tenant_id === currentTenantId &&
                q.assignment_id === aid &&
                q.consumed_at === null &&
                Date.parse(q.expires_at) > Date.parse(nowIso)
              ) {
                q.expires_at = nowIso;
                count += 1;
              }
            }
            return { rows: [], rowCount: count };
          }

          if (trimmed.includes('FROM atithi_product_v1.worker_swap_requests wsr')) {
            const enrichSwap = (s: MockSwap) => {
              const b = bookings.get(s.booking_id);
              const oa = assignments.get(s.original_assignment_id);
              const ow = oa ? workers.get(oa.worker_id) : undefined;
              const rw = workers.get(s.replacement_worker_id);
              return {
                ...s,
                consented_at_text: s.consented_at,
                expires_at_text: s.expires_at,
                created_at_text: s.created_at,
                updated_at_text: s.updated_at,
                buyer_user_id: b?.buyer_user_id ?? null,
                property_id: b?.property_id ?? null,
                booking_title: b?.title ?? 'Banquet Hospitality Shift',
                role_code: b?.role_code ?? 'BANQUET_STEWARD',
                booking_starts_at_text: b?.starts_at ?? null,
                booking_ends_at_text: b?.ends_at ?? null,
                original_seat_no: oa?.seat_no ?? null,
                original_agency_id: ow?.agency_id ?? null,
                original_worker_user_id: ow?.user_id ?? null,
                replacement_agency_id: rw?.agency_id ?? null,
                replacement_worker_user_id: rw?.user_id ?? null,
                replacement_worker_name: rw?.display_name ?? null,
                venue_label: 'Jubilee Convention Hall',
                zone_code: 'ZONE_A',
              };
            };
            // GET detail or GET list
            if (trimmed.includes('wsr.id = $2')) {
              const sid = String(params[1] ?? '').toLowerCase();
              const s = swaps.get(sid);
              if (!s || s.tenant_id !== currentTenantId) return { rows: [], rowCount: 0 };
              return {
                rows: [enrichSwap(s)],
                rowCount: 1,
              };
            }
            const bookingFilter = params[1] ? String(params[1]).toLowerCase() : null;
            const statusFilter = params[2] ? String(params[2]) : null;
            const isWorkerScoped = trimmed.includes('rw.user_id = $4');
            const isAgencyScoped = trimmed.includes('ow.agency_id = $4');
            const scopedActorId = params[3] ? String(params[3]).toLowerCase() : null;
            const items = Array.from(swaps.values())
              .map(enrichSwap)
              .filter((s) => {
                if (s.tenant_id !== currentTenantId) return false;
                if (bookingFilter && s.booking_id !== bookingFilter) return false;
                if (statusFilter && s.status !== statusFilter) return false;
                if (isWorkerScoped && scopedActorId) {
                  return (
                    s.replacement_worker_user_id?.toLowerCase() === scopedActorId ||
                    s.original_worker_user_id?.toLowerCase() === scopedActorId
                  );
                }
                if (isAgencyScoped && scopedActorId) {
                  return (
                    s.requested_by_user_id.toLowerCase() === scopedActorId ||
                    s.original_agency_id?.toLowerCase() === scopedActorId ||
                    s.replacement_agency_id?.toLowerCase() === scopedActorId
                  );
                }
                return true;
              });
            return { rows: items, rowCount: items.length };
          }

          if (trimmed.includes('FROM atithi_product_v1.worker_swap_requests')) {
            if (trimmed.includes('WHERE tenant_id = $1 AND id =')) {
              const sid = String(params[1] ?? '').toLowerCase();
              const s = swaps.get(sid);
              return { rows: s && s.tenant_id === currentTenantId ? [s] : [], rowCount: s ? 1 : 0 };
            }
            const bid = String(params[1] ?? '').toLowerCase();
            const aid = String(params[2] ?? '').toLowerCase();
            const rows = Array.from(swaps.values())
              .filter(
                (s) =>
                  s.tenant_id === currentTenantId &&
                  (s.booking_id === bid || s.original_assignment_id === aid)
              )
              .map((s) => ({
                ...s,
                consented_at_text: s.consented_at,
                expires_at_text: s.expires_at,
                created_at_text: s.created_at,
                updated_at_text: s.updated_at,
              }));
            return { rows, rowCount: rows.length };
          }

          if (trimmed.startsWith('INSERT INTO atithi_product_v1.worker_swap_requests')) {
            const row: MockSwap = {
              id: String(params[1]).toLowerCase(),
              tenant_id: currentTenantId,
              booking_id: String(params[2]).toLowerCase(),
              original_assignment_id: String(params[3]).toLowerCase(),
              standby_claim_id: params[4] ? String(params[4]).toLowerCase() : null,
              replacement_worker_id: String(params[5]).toLowerCase(),
              replacement_assignment_id: null,
              requested_by_user_id: String(params[6]).toLowerCase(),
              decided_by_user_id: null,
              consented_at: null,
              reason: String(params[7]),
              status: 'OFFERED',
              expected_booking_version: Number(params[8]),
              expected_assignment_version: Number(params[9]),
              row_version: 1,
              expires_at: String(params[10]),
              created_at: String(params[11]),
              updated_at: String(params[11]),
            };
            swaps.set(row.id, row);
            return {
              rows: [
                {
                  ...row,
                  consented_at_text: row.consented_at,
                  expires_at_text: row.expires_at,
                  created_at_text: row.created_at,
                  updated_at_text: row.updated_at,
                },
              ],
              rowCount: 1,
            };
          }

          if (trimmed.startsWith('UPDATE atithi_product_v1.worker_swap_requests')) {
            if (trimmed.includes("SET status = 'EXPIRED'")) {
              const ids = new Set(((params[1] as string[] | undefined) ?? []).map((x) => x.toLowerCase()));
              const nowIso = String(params[2]);
              let count = 0;
              for (const s of swaps.values()) {
                if (
                  s.tenant_id === currentTenantId &&
                  ids.has(s.id) &&
                  (s.status === 'REQUESTED' || s.status === 'OFFERED' || s.status === 'CONSENTED')
                ) {
                  s.status = 'EXPIRED';
                  s.row_version += 1;
                  s.updated_at = nowIso;
                  count += 1;
                }
              }
              return { rows: [], rowCount: count };
            }
            const sid = String(params[1] ?? '').toLowerCase();
            const s = swaps.get(sid);
            if (!s || s.tenant_id !== currentTenantId) return { rows: [], rowCount: 0 };
            if (trimmed.includes("SET status = 'APPLIED'")) {
              if (options?.forceStaleSwapCasOnApply || s.status !== 'CONSENTED' || s.row_version !== Number(params[4])) {
                return { rows: [], rowCount: 0 };
              }
              s.status = 'APPLIED';
              s.replacement_assignment_id = String(params[2]).toLowerCase();
              s.updated_at = String(params[3]);
              s.row_version += 1;
            } else if (trimmed.includes("SET status = 'CANCELLED'")) {
              if (s.row_version !== Number(params[4])) {
                return { rows: [], rowCount: 0 };
              }
              s.status = 'CANCELLED';
              s.decided_by_user_id = params[2] ? String(params[2]).toLowerCase() : null;
              s.updated_at = String(params[3]);
              s.row_version += 1;
            } else {
              // consent / reject
              if (s.row_version !== Number(params[5])) {
                return { rows: [], rowCount: 0 };
              }
              s.status = String(params[2]);
              s.decided_by_user_id = String(params[3]).toLowerCase();
              s.consented_at = s.status === 'CONSENTED' ? String(params[4]) : null;
              s.updated_at = String(params[4]);
              s.row_version += 1;
            }
            return {
              rows: [
                {
                  ...s,
                  consented_at_text: s.consented_at,
                  expires_at_text: s.expires_at,
                  created_at_text: s.created_at,
                  updated_at_text: s.updated_at,
                },
              ],
              rowCount: 1,
            };
          }

          if (trimmed.startsWith('INSERT INTO atithi_product_v1.audit_events')) {
            auditEvents.push({
              tenant_id: currentTenantId,
              action: trimmed.includes("'SWAP_REQUESTED'")
                ? 'SWAP_REQUESTED'
                : trimmed.includes("'SWAP_CONSENTED'")
                  ? 'SWAP_CONSENTED'
                  : trimmed.includes("'SWAP_REJECTED'")
                    ? 'SWAP_REJECTED'
                    : trimmed.includes("'SWAP_APPLIED'")
                      ? 'SWAP_APPLIED'
                      : trimmed.includes("'SWAP_CANCELLED'")
                        ? 'SWAP_CANCELLED'
                        : 'QUOTE_SUBMITTED',
              target_type: 'worker_swap_request',
              target_id: String(params[3] ?? ''),
              metadata_json: JSON.parse(String(params[params.length - 1] ?? '{}')),
            });
            return { rows: [], rowCount: 1 };
          }

          return { rows: [], rowCount: 0 };
        },
        release() {
          releaseMutex?.();
          releaseMutex = null;
        },
      };
      return clientObj;
    },
  } as unknown as QueryablePool;

  return {
    pool,
    swaps,
    assignments,
    qrGrants,
    standbyPool,
    auditEvents,
    lockTraces,
    advisoryLockTraces,
    bookings,
  };
}

async function makeToken(
  repo: ReturnType<typeof createInMemoryProductRepository>,
  userId: string,
  tenantId: string,
  role: ProductRole
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      typ: PRODUCT_TOKEN_TYPE,
      aud: PRODUCT_TOKEN_AUDIENCE,
      sub: userId,
      tenantId,
      role,
      jti,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId,
    jti,
    userId,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowSec * 1000).toISOString(),
  });
  return token;
}

async function httpJson(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    cookie?: string;
    csrf?: string;
    origin?: string;
    idempotencyKey?: string;
    body?: unknown;
  } = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const method = options.method ?? 'GET';
  const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.csrf) headers['x-csrf-token'] = options.csrf;
  if (options.origin) headers.Origin = options.origin;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(payload));
  }

  return await new Promise((resolve, reject) => {
    const req = http.request(`${baseUrl}${path}`, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed: Record<string, unknown> = {};
        try {
          parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          parsed = { raw };
        }
        resolve({ status: res.statusCode ?? 0, json: parsed });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function assertMonotonicLockOrder(trace: readonly string[]): void {
  const orderIdx = new Map<string, number>(SWAP_LOCK_ORDER.map((name, i) => [name, i]));
  let lastIdx = -1;
  for (const name of trace) {
    const idx = orderIdx.get(name);
    assert.ok(idx !== undefined, `Unexpected lock table: ${name}`);
    assert.ok(idx >= lastIdx, `Lock order violation: ${trace.join(' -> ')}`);
    lastIdx = idx;
  }
}

test('unit: SWAP_LOCK_ORDER, worker-identity key sorting & quote fingerprint canonicalization', () => {
  assert.deepEqual(SWAP_LOCK_ORDER, [
    'bookings',
    'shift_quotes',
    'assignments',
    'worker_identity_advisory_locks',
    'workers',
    'agency_standby_pool',
    'standby_claims',
    'worker_swap_requests',
    'qr_grants',
  ]);
  assert.equal(ALLOWED_SWAP_TRANSITIONS.OFFERED.has('CONSENTED'), true);
  assert.equal(ALLOWED_SWAP_TRANSITIONS.CONSENTED.has('APPLIED'), true);
  assert.equal(ALLOWED_SWAP_TRANSITIONS.APPLIED.size, 0);

  const sharedPhoneHash = 'a'.repeat(64);
  const keys = buildSortedWorkerIdentityLockKeys([
    { tenantId: TENANT_A.toUpperCase(), workerId: 'bbbb', userId: 'zzzz', phoneHash: 'b'.repeat(64) },
    { tenantId: TENANT_A, workerId: 'aaaa', userId: null, phoneHash: sharedPhoneHash },
    { tenantId: TENANT_A, workerId: 'dddd', userId: null, phoneHash: sharedPhoneHash }, // deduplicated by PHONE:<sharedPhoneHash>
    { tenantId: TENANT_A, workerId: 'cccc', userId: 'zzzz', phoneHash: 'c'.repeat(64) }, // deduplicated by USER:zzzz
  ]);
  assert.deepEqual(keys, [`${TENANT_A}|PHONE:${sharedPhoneHash}`, `${TENANT_A}|USER:zzzz`]);

  const fp1 = computeQuoteRequestFingerprint({
    bookingId: BOOKING_A1.toUpperCase(),
    agencyUserId: AGENCY_A1.toUpperCase(),
    quotedRatePaise: 95000,
    headcount: 4,
    validUntil: null,
    notes: 'Standby coverage ready',
  });
  const fp2 = computeQuoteRequestFingerprint({
    bookingId: BOOKING_A1,
    agencyUserId: AGENCY_A1,
    quotedRatePaise: 95000,
    headcount: 4,
    validUntil: null,
    notes: 'Standby coverage ready',
  });
  const fp3 = computeQuoteRequestFingerprint({
    bookingId: BOOKING_A1,
    agencyUserId: AGENCY_A1,
    quotedRatePaise: 96000,
    headcount: 4,
    validUntil: null,
    notes: 'Standby coverage ready',
  });
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);
});

test('offline E3-01/E3-02/E3-03 HTTP contracts, fail-closed guards, 9-step lock order & concurrency race', async () => {
  const mock = createMockStandbyPool();
  const pwHash = hashPassword('StandbyTest#2027!');
  const usersSpec: DevSeedUserSpec[] = [
    { id: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN', email: 'admin@t.local', displayName: 'Admin', propertyId: null, passwordHash: pwHash },
    { id: BUYER_A, tenantId: TENANT_A, role: 'BUYER', email: 'buyer@t.local', displayName: 'Buyer', propertyId: PROP_A, passwordHash: pwHash },
    { id: AGENCY_A1, tenantId: TENANT_A, role: 'AGENCY', email: 'agency1@t.local', displayName: 'Agency1', propertyId: null, passwordHash: pwHash },
    { id: AGENCY_A2, tenantId: TENANT_A, role: 'AGENCY', email: 'agency2@t.local', displayName: 'Agency2', propertyId: null, passwordHash: pwHash },
    { id: WORKER_A1_USER, tenantId: TENANT_A, role: 'WORKER', email: 'w1@t.local', displayName: 'Worker1', propertyId: null, passwordHash: pwHash },
    { id: WORKER_A2_USER, tenantId: TENANT_A, role: 'WORKER', email: 'w2@t.local', displayName: 'Worker2', propertyId: null, passwordHash: pwHash },
    { id: WORKER_A3_USER, tenantId: TENANT_A, role: 'WORKER', email: 'w3@t.local', displayName: 'Worker3', propertyId: null, passwordHash: pwHash },
    { id: BUYER_B, tenantId: TENANT_B, role: 'BUYER', email: 'buyerb@t.local', displayName: 'BuyerB', propertyId: PROP_B, passwordHash: pwHash },
  ];
  const repo = createInMemoryProductRepository({ seedUsers: usersSpec });
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://app.atithiops.demo';

  const server = createAtithiOpsServer({
    pgPool: mock.pool,
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const [adminTok, buyerTok, agency1Tok, agency2Tok, w1Tok, w2Tok, buyerBTok] =
      await Promise.all([
        makeToken(repo, ADMIN_A, TENANT_A, 'ADMIN'),
        makeToken(repo, BUYER_A, TENANT_A, 'BUYER'),
        makeToken(repo, AGENCY_A1, TENANT_A, 'AGENCY'),
        makeToken(repo, AGENCY_A2, TENANT_A, 'AGENCY'),
        makeToken(repo, WORKER_A1_USER, TENANT_A, 'WORKER'),
        makeToken(repo, WORKER_A2_USER, TENANT_A, 'WORKER'),
        makeToken(repo, BUYER_B, TENANT_B, 'BUYER'),
      ]);

    // Cookie session for AGENCY_A1 with CSRF protection check
    const cookieBuilt = buildNewCookieSession({
      tenantId: TENANT_A,
      userId: AGENCY_A1,
      role: 'AGENCY',
      secret: TEST_PRODUCT_SECRET,
    });
    await repo.createCookieSession(cookieBuilt.record);
    const cookieHeader = `${SESSION_COOKIE_NAME}=${cookieBuilt.rawToken}`;

    // Unauthenticated & CSRF fail-closed checks
    const unauth = await httpJson(baseUrl, '/api/v1/swap-requests');
    assert.equal(unauth.status, 401);

    const badCsrf = await httpJson(baseUrl, '/api/v1/swap-requests', {
      method: 'POST',
      cookie: cookieHeader,
      origin: 'https://app.atithiops.demo',
      csrf: 'wrong-csrf',
      body: {},
    });
    assert.equal(badCsrf.status, 403);

    // Unsafe / unavailable DB role fail-closed checks
    clearStandbyReplacementRestrictedDbRoleCacheForPool(mock.pool);
    const unsafePool = createMockStandbyPool({ unsafeDbRole: true });
    const unsafeSrv = createAtithiOpsServer({
      pgPool: unsafePool.pool,
      productRepository: repo,
      productSessionSecret: TEST_PRODUCT_SECRET,
      sessionSecret: TEST_SESSION_SECRET,
      nodeEnv: 'test',
      logLevel: 'silent',
    });
    await new Promise<void>((resolve) => unsafeSrv.listen(0, '127.0.0.1', resolve));
    const unsafeAddr = unsafeSrv.address() as AddressInfo;
    try {
      const rUnsafe = await httpJson(`http://127.0.0.1:${unsafeAddr.port}`, '/api/v1/swap-requests', {
        token: adminTok,
      });
      assert.equal(rUnsafe.status, 503);
      assert.equal(rUnsafe.json.code, 'DB_ROLE_UNSAFE');
    } finally {
      await new Promise<void>((resolve) => unsafeSrv.close(() => resolve()));
    }

    // E3-02: Foreign agency cannot initiate replacement
    const foreignCreate = await httpJson(baseUrl, '/api/v1/swap-requests', {
      method: 'POST',
      token: agency2Tok,
      body: {
        bookingId: BOOKING_A1,
        originalAssignmentId: ASG_A1,
        replacementWorkerId: WKR_A2,
        reason: 'Worker requested shift handoff',
        expectedBookingVersion: 2,
        expectedAssignmentVersion: 1,
      },
    });
    assert.equal(foreignCreate.status, 403);

    // E3-02: Attended assignment is locked
    const attendedRes = await httpJson(baseUrl, '/api/v1/swap-requests', {
      method: 'POST',
      token: agency1Tok,
      body: {
        bookingId: BOOKING_A1,
        originalAssignmentId: ASG_ATTENDED,
        replacementWorkerId: WKR_A2,
        reason: 'Worker unwell before briefing',
        expectedBookingVersion: 2,
        expectedAssignmentVersion: 1,
      },
    });
    assert.equal(attendedRes.status, 409);
    assert.equal(attendedRes.json.code, 'ATTENDANCE_RECORDED_LOCKED');

    // E3-02: Overlapping assignment blocked with 409 SCHEDULE_OVERLAP
    const overlapRes = await httpJson(baseUrl, '/api/v1/swap-requests', {
      method: 'POST',
      token: agency1Tok,
      body: {
        bookingId: BOOKING_A1,
        originalAssignmentId: ASG_A1,
        replacementWorkerId: WKR_A3,
        reason: 'Standby coverage requested',
        expectedBookingVersion: 2,
        expectedAssignmentVersion: 1,
      },
    });
    assert.equal(overlapRes.status, 409);
    assert.equal(overlapRes.json.code, 'SCHEDULE_OVERLAP');

    // EXPIRED sweep: expired OFFERED swap row on ASG_A1 + CLAIM_A2 transitions to EXPIRED and allows new offer
    const staleExpiredSwapId = 'f8000000-0000-4000-8000-000000000099';
    mock.swaps.set(staleExpiredSwapId, {
      id: staleExpiredSwapId,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A1,
      original_assignment_id: ASG_A1,
      standby_claim_id: CLAIM_A2,
      replacement_worker_id: WKR_A2,
      replacement_assignment_id: null,
      requested_by_user_id: AGENCY_A1,
      decided_by_user_id: null,
      consented_at: null,
      reason: 'Previous expired swap offer',
      status: 'OFFERED',
      expected_booking_version: 2,
      expected_assignment_version: 1,
      row_version: 1,
      expires_at: '2026-01-01T00:00:00.000Z',
      created_at: '2025-12-31T00:00:00.000Z',
      updated_at: '2025-12-31T00:00:00.000Z',
    });

    // E3-01: Create swap via cookie + CSRF + standbyClaimId -> sweeps stale expired swap & returns 201 OFFERED
    const created = await httpJson(baseUrl, '/api/v1/swap-requests', {
      method: 'POST',
      cookie: cookieHeader,
      origin: 'https://app.atithiops.demo',
      csrf: cookieBuilt.csrfToken,
      body: {
        bookingId: BOOKING_A1,
        originalAssignmentId: ASG_A1,
        standbyClaimId: CLAIM_A2,
        reason: 'Original worker emergency leave',
        expectedBookingVersion: 2,
        expectedAssignmentVersion: 1,
        expiresInMinutes: 60,
      },
    });
    assert.equal(created.status, 201);
    assert.equal(mock.swaps.get(staleExpiredSwapId)?.status, 'EXPIRED');
    const swapItem = created.json.item as Record<string, unknown>;
    const swapId = String(swapItem.id);
    assert.equal(swapItem.status, 'OFFERED');
    assert.equal(swapItem.replacementWorkerId, WKR_A2);
    assert.equal(swapItem.replacementWorkerUserId, WORKER_A2_USER);
    assert.equal(swapItem.workerFeePaise, 0);
    assert.equal(swapItem.canConsent, false, 'Creator AGENCY cannot consent');
    assert.equal(swapItem.roleCode, 'BANQUET_STEWARD');
    assert.equal(swapItem.seatNo, 1);

    // P1-01/P1-07: Incoming worker gets canConsent === true & shift context; outgoing worker gets canConsent === false
    const w2PreConsentList = await httpJson(baseUrl, '/api/v1/swap-requests?status=OFFERED', {
      token: w2Tok,
    });
    assert.equal(w2PreConsentList.status, 200);
    const w2ActiveOffer = (w2PreConsentList.json.items as Array<Record<string, unknown>>).find(
      (it) => it.id === swapId
    );
    assert.ok(w2ActiveOffer, 'Incoming worker must see active OFFERED swap');
    assert.equal(w2ActiveOffer.canConsent, true);
    assert.equal(w2ActiveOffer.seatNo, 1);
    assert.equal(w2ActiveOffer.venueLabel, 'Jubilee Convention Hall');

    const w1PreConsentDetail = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}`, {
      token: w1Tok,
    });
    assert.equal(w1PreConsentDetail.status, 200);
    assert.equal((w1PreConsentDetail.json.item as Record<string, unknown>).canConsent, false);

    // E3-02: Apply before incoming worker consent fails with 409 WORKER_CONSENT_REQUIRED
    const earlyApply = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/apply`, {
      method: 'POST',
      token: agency1Tok,
      body: { expectedRowVersion: 1 },
    });
    assert.equal(earlyApply.status, 409);
    assert.equal(earlyApply.json.code, 'WORKER_CONSENT_REQUIRED');

    // E3-02: Wrong worker / agency cannot consent
    const wrongWorkerConsent = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/consent`, {
      method: 'POST',
      token: w1Tok,
      body: { decision: 'CONSENT', expectedRowVersion: 1 },
    });
    assert.equal(wrongWorkerConsent.status, 403);

    // E3-02: Expired consent returns 409 CONSENT_EXPIRED
    const origExpiresAt = mock.swaps.get(swapId)!.expires_at;
    mock.swaps.get(swapId)!.expires_at = '2026-01-01T00:00:00.000Z';
    const expiredConsent = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/consent`, {
      method: 'POST',
      token: w2Tok,
      body: { decision: 'CONSENT', expectedRowVersion: 1 },
    });
    assert.equal(expiredConsent.status, 409);
    assert.equal(expiredConsent.json.code, 'CONSENT_EXPIRED');
    const w2ExpiredDetail = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}`, {
      token: w2Tok,
    });
    assert.equal(w2ExpiredDetail.status, 200);
    assert.equal((w2ExpiredDetail.json.item as Record<string, unknown>).canConsent, false);
    mock.swaps.get(swapId)!.expires_at = origExpiresAt;

    // E3-01: Incoming worker consents
    const consented = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/consent`, {
      method: 'POST',
      token: w2Tok,
      body: { decision: 'CONSENT', expectedRowVersion: 1 },
    });
    assert.equal(consented.status, 200);
    assert.equal((consented.json.item as Record<string, unknown>).status, 'CONSENTED');
    assert.equal((consented.json.item as Record<string, unknown>).decidedByUserId, WORKER_A2_USER);

    // E3-01 Concurrent `/apply` race: exactly ONE 200 and ONE 409
    const [race1, race2] = await Promise.all([
      httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/apply`, {
        method: 'POST',
        token: agency1Tok,
        body: { expectedRowVersion: 2 },
      }),
      httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/apply`, {
        method: 'POST',
        token: agency1Tok,
        body: { expectedRowVersion: 2 },
      }),
    ]);
    const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [200, 409]);
    const winner = race1.status === 200 ? race1 : race2;
    assert.equal((winner.json.item as Record<string, unknown>).status, 'APPLIED');
    assert.equal(winner.json.expiredQrGrantsCount, 1);
    const repAsg = winner.json.replacementAssignment as Record<string, unknown>;
    assert.equal(repAsg.seatNo, 1);
    assert.equal(repAsg.replacesId, ASG_A1);
    assert.equal(repAsg.workerFeePaise, 0);
    assert.equal(mock.assignments.get(ASG_A1)?.status, 'REPLACED');
    assert.equal(mock.standbyPool.get(POOL_A2)?.availability_status, 'ASSIGNED');

    // Assert every lock trace obeyed strict monotonic 9-step lock order & sorted worker keys
    assert.ok(mock.lockTraces.length >= 4);
    for (const trace of mock.lockTraces) {
      assertMonotonicLockOrder(trace);
    }
    const swapAdvTraces = mock.advisoryLockTraces.filter((tr) =>
      tr.some((k) => k.includes('|USER:') || k.includes('|PHONE:'))
    );
    assert.ok(swapAdvTraces.length >= 1);
    for (const adv of swapAdvTraces) {
      assert.deepEqual(
        adv,
        [...adv].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      );
    }

    // 4-role visibility checks on GET /swap-requests & cross-tenant 404
    const buyerList = await httpJson(baseUrl, '/api/v1/swap-requests', { token: buyerTok });
    assert.equal(buyerList.status, 200);
    assert.equal((buyerList.json.items as unknown[]).length, 2);
    const buyerAppliedList = await httpJson(baseUrl, '/api/v1/swap-requests?status=APPLIED', {
      token: buyerTok,
    });
    assert.equal(buyerAppliedList.status, 200);
    assert.equal((buyerAppliedList.json.items as unknown[]).length, 1);

    const w2Detail = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}`, { token: w2Tok });
    assert.equal(w2Detail.status, 200);

    const crossTenantDetail = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}`, {
      token: buyerBTok,
    });
    assert.equal(crossTenantDetail.status, 404);

    // Cancel flow respects Maker != Checker when requestedBy === AGENCY_A1
    mock.standbyPool.get(POOL_A2)!.availability_status = 'READY';
    const asgAppliedId = String(repAsg.id);
    const created2 = await httpJson(baseUrl, '/api/v1/swap-requests', {
      method: 'POST',
      token: agency1Tok,
      body: {
        bookingId: BOOKING_A1,
        originalAssignmentId: asgAppliedId,
        replacementWorkerId: WKR_A4,
        reason: 'Second shift replacement offer',
        expectedBookingVersion: 3,
        expectedAssignmentVersion: 1,
      },
    });
    assert.equal(created2.status, 201);
    const swap2Id = String((created2.json.item as Record<string, unknown>).id);
    const cancelled = await httpJson(baseUrl, `/api/v1/swap-requests/${swap2Id}/cancel`, {
      method: 'POST',
      token: agency1Tok,
      body: { expectedRowVersion: 1, reason: 'Original worker confirmed availability' },
    });
    assert.equal(cancelled.status, 200);
    assert.equal((cancelled.json.item as Record<string, unknown>).status, 'CANCELLED');

    // E3-03: Hardened Quote Submit API
    const noIdem = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_A2}/quotes`, {
      method: 'POST',
      token: agency1Tok,
      body: { quotedRatePaise: 90000, headcount: 2 },
    });
    assert.equal(noIdem.status, 400);
    assert.equal(noIdem.json.code, 'IDEMPOTENCY_KEY_REQUIRED');

    const spoofAgency = await httpJson(baseUrl, '/api/v1/quotes', {
      method: 'POST',
      token: agency1Tok,
      idempotencyKey: 'q-spoof-1',
      body: { bookingId: BOOKING_A2, agencyUserId: AGENCY_A2, quotedRatePaise: 90000, headcount: 2 },
    });
    assert.equal(spoofAgency.status, 403);

    const oversub = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_A2}/quotes`, {
      method: 'POST',
      token: agency1Tok,
      idempotencyKey: 'q-oversub-1',
      body: { quotedRatePaise: 90000, headcount: 9 },
    });
    assert.equal(oversub.status, 409);
    assert.equal(oversub.json.code, 'BOOKING_OVERSUBSCRIBED');

    const closedQuote = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_CLOSED}/quotes`, {
      method: 'POST',
      token: agency1Tok,
      idempotencyKey: 'q-closed-1',
      body: { quotedRatePaise: 90000, headcount: 1 },
    });
    assert.equal(closedQuote.status, 409);
    assert.equal(closedQuote.json.code, 'BOOKING_TERMINAL');

    const qCreated = await httpJson(baseUrl, `/api/v1/bookings/${BOOKING_A2}/quotes`, {
      method: 'POST',
      token: agency1Tok,
      idempotencyKey: 'q-ok-1',
      body: { quotedRatePaise: 90000, headcount: 2, notes: 'Uniformed banquet stewards ready' },
    });
    assert.equal(qCreated.status, 201);
    const qId = String((qCreated.json.item as Record<string, unknown>).id);

    // Exact replay returns 200 with same ID
    const qReplay = await httpJson(baseUrl, '/api/v1/quotes', {
      method: 'POST',
      token: agency1Tok,
      idempotencyKey: 'q-ok-1',
      body: { bookingId: BOOKING_A2, quotedRatePaise: 90000, headcount: 2, notes: 'Uniformed banquet stewards ready' },
    });
    assert.equal(qReplay.status, 200);
    assert.equal(qReplay.json.idempotentReplay, true);
    assert.equal((qReplay.json.item as Record<string, unknown>).id, qId);

    // Payload mismatch with same Idempotency-Key returns 409 IDEMPOTENCY_CONFLICT
    const qMismatch = await httpJson(baseUrl, '/api/v1/quotes', {
      method: 'POST',
      token: agency1Tok,
      idempotencyKey: 'q-ok-1',
      body: { bookingId: BOOKING_A2, quotedRatePaise: 92000, headcount: 2 },
    });
    assert.equal(qMismatch.status, 409);
    assert.equal(qMismatch.json.code, 'IDEMPOTENCY_CONFLICT');

    // Second active quote for same agency+booking returns 409 DUPLICATE_ACTIVE_QUOTE
    const qDup = await httpJson(baseUrl, '/api/v1/quotes', {
      method: 'POST',
      token: agency1Tok,
      idempotencyKey: 'q-ok-2',
      body: { bookingId: BOOKING_A2, quotedRatePaise: 91000, headcount: 2 },
    });
    assert.equal(qDup.status, 409);
    assert.equal(qDup.json.code, 'DUPLICATE_ACTIVE_QUOTE');
  } finally {
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevAllowed;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('offline: /apply rolls back QR expiry & REPLACED assignment CAS on non-OK outcome', async () => {
  const mock = createMockStandbyPool({ forceStaleSwapCasOnApply: true });
  const pwHash = hashPassword('StandbyTest#2027!');
  const repo = createInMemoryProductRepository({
    seedUsers: [
      { id: AGENCY_A1, tenantId: TENANT_A, role: 'AGENCY', email: 'agency1-rb@t.local', displayName: 'Agency1', propertyId: null, passwordHash: pwHash },
      { id: WORKER_A2_USER, tenantId: TENANT_A, role: 'WORKER', email: 'w2-rb@t.local', displayName: 'Worker2', propertyId: null, passwordHash: pwHash },
    ],
  });
  const consentedSwapId = 'f8000000-0000-4000-8000-000000000077';
  mock.swaps.set(consentedSwapId, {
    id: consentedSwapId,
    tenant_id: TENANT_A,
    booking_id: BOOKING_A1,
    original_assignment_id: ASG_A1,
    standby_claim_id: CLAIM_A2,
    replacement_worker_id: WKR_A2,
    replacement_assignment_id: null,
    requested_by_user_id: AGENCY_A1,
    decided_by_user_id: WORKER_A2_USER,
    consented_at: '2026-12-30T10:00:00.000Z',
    reason: 'Rollback safety test',
    status: 'CONSENTED',
    expected_booking_version: 2,
    expected_assignment_version: 1,
    row_version: 2,
    expires_at: '2099-01-01T00:00:00.000Z',
    created_at: '2026-12-30T09:00:00.000Z',
    updated_at: '2026-12-30T10:00:00.000Z',
  });

  const server = createAtithiOpsServer({
    pgPool: mock.pool,
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const agTok = await makeToken(repo, AGENCY_A1, TENANT_A, 'AGENCY');
    const origQrExp = mock.qrGrants.get(QR_ORIG_JTI)!.expires_at;
    const applyRes = await httpJson(baseUrl, `/api/v1/swap-requests/${consentedSwapId}/apply`, {
      method: 'POST',
      token: agTok,
      body: { expectedRowVersion: 2 },
    });
    assert.equal(applyRes.status, 409);
    assert.equal(applyRes.json.code, 'STALE_VERSION');
    // Verify entire transaction rolled back (neither qr_grants nor original assignment nor standby pool remained modified)
    assert.equal(mock.qrGrants.get(QR_ORIG_JTI)?.expires_at, origQrExp);
    assert.equal(mock.assignments.get(ASG_A1)?.status, 'ACCEPTED');
    assert.equal(mock.assignments.get(ASG_A1)?.schedule_blocks, true);
    assert.equal(mock.assignments.size, 3);
    assert.equal(mock.standbyPool.get(POOL_A2)?.availability_status, 'READY');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ---------------------------------------------------------------------------
// Live PG16 Integration Suite (migration 028 + FORCE RLS + app_runtime + race)
// ---------------------------------------------------------------------------
const liveDbUrl = process.env.DATABASE_URL;

test(
  'live PG16: migration 028 constraints, two-party swap race, 23P01 GiST overlap & hardened quotes under app_runtime',
  { skip: !liveDbUrl },
  async () => {
    const pool = createPgPool({ connectionString: liveDbUrl! });
    const runTag = crypto.randomUUID().slice(0, 8);
    const tA = crypto.randomUUID();
    const tB = crypto.randomUUID();

    const adminAId = crypto.randomUUID();
    const buyerAId = crypto.randomUUID();
    const agency1Id = crypto.randomUUID();
    const agency2Id = crypto.randomUUID();
    const w1UserId = crypto.randomUUID();
    const w2UserId = crypto.randomUUID();
    const w3UserId = crypto.randomUUID();
    const buyerBId = crypto.randomUUID();

    const propA = crypto.randomUUID();
    const propB = crypto.randomUUID();
    const w1RosterId = crypto.randomUUID();
    const w2RosterId = crypto.randomUUID();
    const w3RosterId = crypto.randomUUID();

    const booking1Id = crypto.randomUUID();
    const booking2Id = crypto.randomUUID();
    const asg1Id = crypto.randomUUID();
    const poolW2Id = crypto.randomUUID();
    const claimW2Id = crypto.randomUUID();
    const qrOrigJti = crypto.randomUUID();

    const pw = 'StandbyPass#2027!';
    const pwHash = hashPassword(pw);

    await withTenantTx(pool, { tenantId: tA, role: 'app_runtime' }, async (client: PoolClient) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash) VALUES
           ($1, $2, $3, 'ADMIN', 'E3 Admin', NULL, $10),
           ($1, $4, $5, 'BUYER', 'E3 Buyer', $11, $10),
           ($1, $6, $7, 'AGENCY', 'E3 Agency1', NULL, $10),
           ($1, $8, $9, 'AGENCY', 'E3 Agency2', NULL, $10)`,
        [
          tA,
          adminAId,
          `e3-admin-${runTag}@t.local`,
          buyerAId,
          `e3-buyer-${runTag}@t.local`,
          agency1Id,
          `e3-ag1-${runTag}@t.local`,
          agency2Id,
          `e3-ag2-${runTag}@t.local`,
          pwHash,
          propA,
        ]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash) VALUES
           ($1, $2, $3, 'WORKER', 'E3 Worker1', NULL, $8),
           ($1, $4, $5, 'WORKER', 'E3 Worker2', NULL, $8),
           ($1, $6, $7, 'WORKER', 'E3 Worker3', NULL, $8)`,
        [
          tA,
          w1UserId,
          `e3-w1-${runTag}@t.local`,
          w2UserId,
          `e3-w2-${runTag}@t.local`,
          w3UserId,
          `e3-w3-${runTag}@t.local`,
          pwHash,
        ]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active) VALUES
           ($1, $2, $3, $4, 'Worker One', repeat('1', 64), true, true),
           ($1, $5, $6, $4, 'Worker Two', repeat('2', 64), true, true),
           ($1, $7, $8, $4, 'Worker Three', repeat('3', 64), true, true)`,
        [tA, w1RosterId, w1UserId, agency1Id, w2RosterId, w2UserId, w3RosterId, w3UserId]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES
           ($1, $2, $3, $1, $4, 'Main Gala Shift', 'STEWARD', 4, '2027-04-10T10:00:00Z'::timestamptz, '2027-04-10T18:00:00Z'::timestamptz, 'ALLOCATED', 1),
           ($1, $5, $3, $1, $4, 'Concurrent Hall Shift', 'STEWARD', 4, '2027-04-10T12:00:00Z'::timestamptz, '2027-04-10T20:00:00Z'::timestamptz, 'OPEN', 1)`,
        [tA, booking1Id, buyerAId, propA, booking2Id]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
         VALUES
           ($1, $2, $3, 1, $4, 'ACCEPTED', 1),
           ($1, $5, $6, 1, $7, 'ACCEPTED', 1)`,
        [tA, asg1Id, booking1Id, w1RosterId, crypto.randomUUID(), booking2Id, w3RosterId]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.qr_grants (tenant_id, jti, assignment_id, purpose, expires_at, created_by)
         VALUES ($1, $2, $3, 'CHECK_IN', '2027-04-10T19:00:00Z'::timestamptz, $4)`,
        [tA, qrOrigJti, asg1Id, buyerAId]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.agency_standby_pool
           (tenant_id, id, owner_agency_id, worker_id, worker_label_masked, role_name, priority_rank, availability_status)
         VALUES ($1, $2, $3, $4, 'WKR-E302', 'STEWARD', 1, 'READY')`,
        [tA, poolW2Id, agency1Id, w2RosterId]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.standby_claims
           (id, tenant_id, standby_pool_id, booking_id, claimed_by_user_id, status)
         VALUES ($1, $2, $3, $4, $5, 'CLAIMED')`,
        [claimW2Id, tA, poolW2Id, booking1Id, agency1Id]
      );

      // Verify Migration 028 Maker != Checker CHECK constraint under app_runtime
      await client.query('SAVEPOINT sp_mc');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.worker_swap_requests (
               tenant_id, id, booking_id, original_assignment_id, replacement_worker_id,
               requested_by_user_id, decided_by_user_id, reason, status,
               expected_booking_version, expected_assignment_version, expires_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $6, 'Self decision block', 'REJECTED', 1, 1, '2027-04-10T12:00:00Z'::timestamptz)`,
            [tA, crypto.randomUUID(), booking1Id, asg1Id, w2RosterId, agency1Id]
          ),
        (err: unknown) => (err as { code?: string }).code === '23514'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_mc');
      await client.query('RELEASE SAVEPOINT sp_mc');

      // Verify app_runtime DELETE blocked with 42501 on worker_swap_requests
      await client.query('SAVEPOINT sp_del');
      await assert.rejects(
        () => client.query(`DELETE FROM atithi_product_v1.worker_swap_requests WHERE tenant_id = $1`, [tA]),
        (err: unknown) => (err as { code?: string }).code === '42501'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_del');
      await client.query('RELEASE SAVEPOINT sp_del');
    });

    await withTenantTx(pool, { tenantId: tB, role: 'app_runtime' }, async (client: PoolClient) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'BUYER', 'E3 BuyerB', $4, $5)`,
        [tB, buyerBId, `e3-buyerb-${runTag}@t.local`, propB, pwHash]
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

      const [adminTok, ag1Tok, ag2Tok, w2Tok, buyerBTok] = await Promise.all([
        loginBearer(`e3-admin-${runTag}@t.local`),
        loginBearer(`e3-ag1-${runTag}@t.local`),
        loginBearer(`e3-ag2-${runTag}@t.local`),
        loginBearer(`e3-w2-${runTag}@t.local`),
        loginBearer(`e3-buyerb-${runTag}@t.local`),
      ]);

      // E3-02: Overlapping replacement w3RosterId blocked with 409 SCHEDULE_OVERLAP on PG16
      const pgOverlap = await httpJson(baseUrl, '/api/v1/swap-requests', {
        method: 'POST',
        token: ag1Tok,
        body: {
          bookingId: booking1Id,
          originalAssignmentId: asg1Id,
          replacementWorkerId: w3RosterId,
          reason: 'Schedule overlap verification test',
          expectedBookingVersion: 1,
          expectedAssignmentVersion: 1,
        },
      });
      assert.equal(pgOverlap.status, 409);
      assert.equal(pgOverlap.json.code, 'SCHEDULE_OVERLAP');

      // Migration 029: unlinked-roster workers sharing phone_hash across agencies allowed in workers,
      // blocked from double-booking by excl_assignment_worker_overlap (23P01), & resynced on user link
      await withTenantTx(pool, { tenantId: tA, role: 'app_runtime' }, async (client: PoolClient) => {
        const sharedHash = crypto.createHash('sha256').update(`unlinked-shared-${runTag}`).digest('hex');
        const unlinkedW1 = crypto.randomUUID();
        const unlinkedW2 = crypto.randomUUID();
        const unlinkedUser = crypto.randomUUID();
        const resyncAsgId = crypto.randomUUID();

        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, 'WORKER', 'Late Linked Worker', NULL, $4)`,
          [tA, unlinkedUser, `e3-late-${runTag}@t.local`, pwHash]
        );
        // Distinct workers (different agency_id) sharing phone_hash MUST both insert cleanly (no UNIQUE constraint)
        await client.query(
          `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
           VALUES
             ($1, $2, NULL, $4, 'Unlinked Roster A', $6, true, true),
             ($1, $3, NULL, $5, 'Unlinked Roster B', $6, true, true)`,
          [tA, unlinkedW1, unlinkedW2, agency1Id, agency2Id, sharedHash]
        );
        const insUnlinked = await client.query<{ schedule_worker_key: string }>(
          `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
           VALUES ($1, $2, $3, 2, $4, 'ACCEPTED', 1)
           RETURNING schedule_worker_key`,
          [tA, resyncAsgId, booking1Id, unlinkedW1]
        );
        assert.equal(insUnlinked.rows[0]?.schedule_worker_key, `PHONE:${sharedHash}`);

        // Overlapping shift on booking2Id with unlinkedW2 (same phone_hash) MUST reject 23P01
        await client.query('SAVEPOINT sp_unlinked_overlap');
        await assert.rejects(
          () =>
            client.query(
              `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
               VALUES ($1, $2, $3, 2, $4, 'OFFERED', 1)`,
              [tA, crypto.randomUUID(), booking2Id, unlinkedW2]
            ),
          (err: unknown) => (err as { code?: string }).code === '23P01'
        );
        await client.query('ROLLBACK TO SAVEPOINT sp_unlinked_overlap');
        await client.query('RELEASE SAVEPOINT sp_unlinked_overlap');

        // Linking user_id on unlinkedW1 triggers trg_workers_resync_assignment_schedules -> USER:<user_id>
        await client.query(
          `UPDATE atithi_product_v1.workers SET user_id = $3 WHERE tenant_id = $1 AND id = $2`,
          [tA, unlinkedW1, unlinkedUser]
        );
        const resynced = await client.query<{ schedule_worker_key: string }>(
          `SELECT schedule_worker_key FROM atithi_product_v1.assignments WHERE tenant_id = $1 AND id = $2`,
          [tA, resyncAsgId]
        );
        assert.equal(resynced.rows[0]?.schedule_worker_key, `USER:${unlinkedUser}`);

        // Rollback unlinked test fixtures inside SAVEPOINT-free cleanup by setting terminal status so seat stays free,
        // or actually leave booking1 seat 2 / booking2 unchanged for downstream swap tests -> mark REPLACED:
        await client.query(
          `UPDATE atithi_product_v1.assignments SET status = 'REPLACED', schedule_blocks = false WHERE tenant_id = $1 AND id = $2`,
          [tA, resyncAsgId]
        );

        // Seed an expired OFFERED swap row for (asg1Id, claimW2Id) so EXPIRED sweep proves unblock on POST /swap-requests
        await client.query(
          `INSERT INTO atithi_product_v1.worker_swap_requests (
             tenant_id, id, booking_id, original_assignment_id, standby_claim_id,
             replacement_worker_id, requested_by_user_id, reason, status,
             expected_booking_version, expected_assignment_version, expires_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'Expired prior offer sweep check', 'OFFERED', 1, 1, '2026-01-01T00:00:00Z'::timestamptz)`,
          [tA, crypto.randomUUID(), booking1Id, asg1Id, claimW2Id, w2RosterId, agency1Id]
        );
      });

      // E3-01: Create offered swap linked to standbyClaimId (sweeps expired offer first -> 201)
      const created = await httpJson(baseUrl, '/api/v1/swap-requests', {
        method: 'POST',
        token: ag1Tok,
        body: {
          bookingId: booking1Id,
          originalAssignmentId: asg1Id,
          standbyClaimId: claimW2Id,
          reason: 'Standby pool worker called up',
          expectedBookingVersion: 1,
          expectedAssignmentVersion: 1,
        },
      });
      assert.equal(created.status, 201);
      const swapId = String((created.json.item as Record<string, unknown>).id);

      // Worker 2 consents
      const consented = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/consent`, {
        method: 'POST',
        token: w2Tok,
        body: { decision: 'CONSENT', expectedRowVersion: 1 },
      });
      assert.equal(consented.status, 200);
      assert.equal((consented.json.item as Record<string, unknown>).status, 'CONSENTED');

      // Foreign agency rejected 403
      const foreignApply = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/apply`, {
        method: 'POST',
        token: ag2Tok,
        body: { expectedRowVersion: 2 },
      });
      assert.equal(foreignApply.status, 403);

      // Concurrent `/apply` race on live PG16 -> exactly ONE 200 & ONE 409
      const [app1, app2] = await Promise.all([
        httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/apply`, {
          method: 'POST',
          token: ag1Tok,
          body: { expectedRowVersion: 2 },
        }),
        httpJson(baseUrl, `/api/v1/swap-requests/${swapId}/apply`, {
          method: 'POST',
          token: adminTok,
          body: { expectedRowVersion: 2 },
        }),
      ]);
      assert.deepEqual([app1.status, app2.status].sort((a, b) => a - b), [200, 409]);
      const winner = app1.status === 200 ? app1 : app2;
      assert.equal(winner.json.expiredQrGrantsCount, 1);
      assert.equal((winner.json.replacementAssignment as Record<string, unknown>).seatNo, 1);
      assert.equal((winner.json.replacementAssignment as Record<string, unknown>).replacesId, asg1Id);
      assert.equal((winner.json.replacementAssignment as Record<string, unknown>).workerFeePaise, 0);

      // Verify DB state directly as app_runtime (QR grant expired, pool assigned, cross-tenant 404)
      await withTenantTx(pool, { tenantId: tA, role: 'app_runtime' }, async (client: PoolClient) => {
        const qrRes = await client.query<{ expired: boolean }>(
          `SELECT (expires_at <= now()) AS expired FROM atithi_product_v1.qr_grants WHERE tenant_id = $1 AND jti = $2`,
          [tA, qrOrigJti]
        );
        assert.equal(qrRes.rows[0]?.expired, true);

        const poolRes = await client.query<{ availability_status: string }>(
          `SELECT availability_status FROM atithi_product_v1.agency_standby_pool WHERE tenant_id = $1 AND id = $2`,
          [tA, poolW2Id]
        );
        assert.equal(poolRes.rows[0]?.availability_status, 'ASSIGNED');
      });

      const tenantBRead = await httpJson(baseUrl, `/api/v1/swap-requests/${swapId}`, {
        token: buyerBTok,
      });
      assert.equal(tenantBRead.status, 404);

      // E3-03: Hardened quotes live PG16 verification
      const qCreated = await httpJson(baseUrl, `/api/v1/bookings/${booking2Id}/quotes`, {
        method: 'POST',
        token: ag1Tok,
        idempotencyKey: `pg-q-${runTag}`,
        body: { quotedRatePaise: 98000, headcount: 2, notes: 'Experienced steward crew' },
      });
      assert.equal(qCreated.status, 201);

      const qReplay = await httpJson(baseUrl, `/api/v1/quotes`, {
        method: 'POST',
        token: ag1Tok,
        idempotencyKey: `pg-q-${runTag}`,
        body: { bookingId: booking2Id, quotedRatePaise: 98000, headcount: 2, notes: 'Experienced steward crew' },
      });
      assert.equal(qReplay.status, 200);
      assert.equal(qReplay.json.idempotentReplay, true);

      const qMismatch = await httpJson(baseUrl, `/api/v1/quotes`, {
        method: 'POST',
        token: ag1Tok,
        idempotencyKey: `pg-q-${runTag}`,
        body: { bookingId: booking2Id, quotedRatePaise: 99000, headcount: 2 },
      });
      assert.equal(qMismatch.status, 409);
      assert.equal(qMismatch.json.code, 'IDEMPOTENCY_CONFLICT');

      const qDup = await httpJson(baseUrl, `/api/v1/bookings/${booking2Id}/quotes`, {
        method: 'POST',
        token: ag1Tok,
        idempotencyKey: `pg-q-dup-${runTag}`,
        body: { quotedRatePaise: 98500, headcount: 2 },
      });
      assert.equal(qDup.status, 409);
      assert.equal(qDup.json.code, 'DUPLICATE_ACTIVE_QUOTE');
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
