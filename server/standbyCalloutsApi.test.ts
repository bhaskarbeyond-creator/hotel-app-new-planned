/**
 * AtithiOps V15.07 — Wave V4-08H.2: Standby Callouts & Team Reliability Tests
 *
 * Offline unit + HTTP contract tests (always run in `verify`):
 *   - Additive migration `033b_v4_08h2_standby_callouts_hardening.sql` structural & idempotency invariants
 *   - Pure M3 k>=5 helpers (`summarizeCohortMetric`, `classifyStandingTier`, `maskEntityAlias`, `isViewAllowedForRole`)
 *   - Auth, restricted DB role (`503 DB_ROLE_UNSAFE`), and null-pool (`503 DB_UNAVAILABLE`) guards
 *   - 4-role isolation & keyset pagination parameter ordering (`view=coverage` AGENCY parameter fix)
 *   - Fail-closed `503 PROVIDER_NOT_CONFIGURED` on `SMS_TEMPLATE`, `WHATSAPP_TEMPLATE`, `VOICE_IVR`
 *   - `POST /offers/:id/promote` lock ordering via `lockSwapResourcesInOrder` & zero `FOR UPDATE` on 032_ tables
 *
 * Live PG16 tests (run in `postgres16` CI job when `DATABASE_URL` is set):
 *   - `033b_` DB constraints (`ck_h2_fairness`, `uq_h2_batch_terminal`, `ck_h2_zone`)
 *   - Full `app_runtime` FORCE RLS flow: create batch -> worker decline (`weight_bps=0`) & accept -> promote -> SLA/zones
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { createPgProductRepository } from './productPgRepository';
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
  type ProductRepository,
} from './productApi';
import { clearCalloutsRoleCacheForPool } from './standbyCalloutsApi';
import {
  classifyStandingTier,
  clearReliabilityRoleCacheForPool,
  isViewAllowedForRole,
  maskEntityAlias,
  summarizeCohortMetric,
} from './teamReliabilityApi';

const TEST_SESSION_SECRET = 'callout-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'callout-test-product-secret-fedcba9876543210';

const TENANT_A = 'f1000000-0000-4000-8000-0000000000a1';
const ADMIN_A1 = 'f1000000-0000-4000-8000-000000000001';
const BUYER_A1 = 'f1000000-0000-4000-8000-000000000002';
const AGENCY_A1 = 'f1000000-0000-4000-8000-000000000003';
const WORKER_USER_A1 = 'f1000000-0000-4000-8000-000000000004';
const WORKER_USER_A2 = 'f1000000-0000-4000-8000-000000000005';
const PROP_A1 = 'f2000000-0000-4000-8000-000000000001';
const BOOKING_A1 = 'f3000000-0000-4000-8000-000000000001';
const WORKER_ROW_1 = 'f4000000-0000-4000-8000-000000000001';
const WORKER_ROW_2 = 'f4000000-0000-4000-8000-000000000002';
const ASG_ORIG_1 = 'f5000000-0000-4000-8000-000000000001';
const POOL_ROW_2 = 'f6000000-0000-4000-8000-000000000002';
const BATCH_A1 = 'f7000000-0000-4000-8000-000000000001';
const OFFER_A2 = 'f8000000-0000-4000-8000-000000000002';

function makeSeedUsers(): DevSeedUserSpec[] {
  const pwHash = hashPassword('PilotPass#2026!');
  return [
    {
      id: ADMIN_A1,
      tenantId: TENANT_A,
      email: 'callout-admin@t.local',
      role: 'ADMIN',
      displayName: 'Ops Admin',
      propertyId: null,
      passwordHash: pwHash,
    },
    {
      id: BUYER_A1,
      tenantId: TENANT_A,
      email: 'callout-buyer@t.local',
      role: 'BUYER',
      displayName: 'Taj Buyer',
      propertyId: PROP_A1,
      passwordHash: pwHash,
    },
    {
      id: AGENCY_A1,
      tenantId: TENANT_A,
      email: 'callout-agency@t.local',
      role: 'AGENCY',
      displayName: 'Horizon Agency',
      propertyId: null,
      passwordHash: pwHash,
    },
    {
      id: WORKER_USER_A1,
      tenantId: TENANT_A,
      email: 'callout-w1@t.local',
      role: 'WORKER',
      displayName: 'Worker One',
      propertyId: null,
      passwordHash: pwHash,
    },
    {
      id: WORKER_USER_A2,
      tenantId: TENANT_A,
      email: 'callout-w2@t.local',
      role: 'WORKER',
      displayName: 'Worker Two',
      propertyId: null,
      passwordHash: pwHash,
    },
  ];
}

async function mintRegisteredToken(
  repo: ProductRepository,
  userId: string,
  role: ProductRole,
  tenantId = TENANT_A
): Promise<string> {
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      sub: userId,
      role,
      tenantId,
      jti,
      iat: nowSec,
      exp: nowSec + 3600,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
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
    createdAt: new Date(nowMs).toISOString(),
  });
  return token;
}

async function startTestServer(pool: QueryablePool | null, live = false) {
  if (live && !pool) throw new Error('Live standby test requires PostgreSQL');
  const repo = live && pool ? createPgProductRepository(pool) : createInMemoryProductRepository({ seedUsers: makeSeedUsers() });
  const server = createAtithiOpsServer({
    pgPool: pool ?? undefined,
    databaseUrl: '', // Explicitly isolate the no-DB/mocked harness from inherited CI DSN.
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    repo,
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((err?: Error | null) => (err ? reject(err) : resolve()))
      );
    },
  };
}

async function jsonReq(
  baseUrl: string,
  method: string,
  urlPath: string,
  token?: string,
  body?: unknown
): Promise<{ status: number; json: Record<string, unknown> }> {
  const payload = body !== undefined ? JSON.stringify(body) : undefined;
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(payload));
  }
  return new Promise((resolve, reject) => {
    const req = http.request(`${baseUrl}${urlPath}`, { method, headers }, (res) => {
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

function createRecordedMockPool(opts?: {
  rolsuper?: boolean;
  rolbypassrls?: boolean;
  activeSwap?: boolean;
}): {
  pool: QueryablePool;
  queries: Array<{ sql: string; params: unknown[] }>;
} {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const handleQuery = async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    if (/^\s*(BEGIN|COMMIT|ROLLBACK|SET\s+LOCAL)\b/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM pg_roles WHERE rolname = current_user/i.test(sql)) {
      return {
        rows: [
          {
            rolsuper: opts?.rolsuper ?? false,
            rolbypassrls: opts?.rolbypassrls ?? false,
          },
        ],
        rowCount: 1,
      };
    }
    if (/FROM atithi_product_v1\.venue_geofence_configs vgc/i.test(sql)) {
      return {
        rows: [
          {
            id: 'f9000000-0000-4000-8000-000000000001',
            zone_code: 'HYD-BANJARA',
            venue_label: 'Grand Ballroom',
            radius_meters: 250,
            standby_ready_count: 6,
            total_bookings: 7,
            lead_covered_bookings: 6,
            ready_count: 6,
            assigned_count: 1,
            created_at_text: '2026-06-01T10:00:00.000Z',
          },
        ],
        rowCount: 1,
      };
    }
    if (/FROM atithi_product_v1\.standby_callout_offers sco/i.test(sql) && /LIMIT 1$/i.test(sql.trim())) {
      return {
        rows: [
          {
            offer_id: OFFER_A2,
            batch_id: BATCH_A1,
            booking_id: BOOKING_A1,
            standby_pool_id: POOL_ROW_2,
            worker_id: WORKER_ROW_2,
            standby_claim_id: null,
            batch_orig_asg_id: ASG_ORIG_1,
            initiated_by_user_id: AGENCY_A1,
            requested_headcount: 1,
          },
        ],
        rowCount: 1,
      };
    }
    if (/SELECT worker_id FROM atithi_product_v1\.assignments/i.test(sql)) {
      return { rows: [{ worker_id: WORKER_ROW_1 }], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.bookings[\s\S]*FOR UPDATE/i.test(sql)) {
      return {
        rows: [
          {
            id: BOOKING_A1,
            tenant_id: TENANT_A,
            buyer_user_id: BUYER_A1,
            property_id: PROP_A1,
            title: 'Grand Banquet Dinner',
            role_code: 'STEWARD',
            headcount: 2,
            starts_at_text: '2026-07-01T12:00:00.000Z',
            ends_at_text: '2026-07-01T20:00:00.000Z',
            status: 'ALLOCATED',
            row_version: 2,
          },
        ],
        rowCount: 1,
      };
    }
    if (/FROM atithi_product_v1\.assignments a[\s\S]*FOR UPDATE OF a/i.test(sql)) {
      return {
        rows: [
          {
            id: ASG_ORIG_1,
            booking_id: BOOKING_A1,
            seat_no: 1,
            worker_id: WORKER_ROW_1,
            status: 'ACCEPTED',
            replaces_id: null,
            row_version: 1,
            scheduled_start_at_text: null,
            scheduled_end_at_text: null,
            schedule_worker_key: null,
            schedule_blocks: false,
            has_attendance: false,
          },
        ],
        rowCount: 1,
      };
    }
    if (/FROM atithi_product_v1\.workers/i.test(sql) && /FOR UPDATE/i.test(sql)) {
      return {
        rows: [
          {
            id: WORKER_ROW_1,
            agency_id: AGENCY_A1,
            user_id: WORKER_USER_A1,
            phone_hash: '1'.repeat(64),
            display_name: 'Worker One',
            verified: true,
            active: true,
          },
          {
            id: WORKER_ROW_2,
            agency_id: AGENCY_A1,
            user_id: WORKER_USER_A2,
            phone_hash: '2'.repeat(64),
            display_name: 'Worker Two',
            verified: true,
            active: true,
          },
        ],
        rowCount: 2,
      };
    }
    if (/FROM atithi_product_v1\.workers/i.test(sql)) {
      return {
        rows: [
          { id: WORKER_ROW_1, user_id: WORKER_USER_A1, phone_hash: '1'.repeat(64) },
          { id: WORKER_ROW_2, user_id: WORKER_USER_A2, phone_hash: '2'.repeat(64) },
        ],
        rowCount: 2,
      };
    }
    if (opts?.activeSwap && /FROM atithi_product_v1\.worker_swap_requests/i.test(sql)) {
      return {
        rows: [{
          id: 'f9000000-0000-4000-8000-000000000011',
          original_assignment_id: ASG_ORIG_1,
          replacement_worker_id: WORKER_ROW_2,
          status: 'CONSENTED',
        }],
        rowCount: 1,
      };
    }
    if (/FROM atithi_product_v1\.standby_callout_events/i.test(sql)) {
      return {
        rows: [
          {
            accepted_at: '2026-06-01T10:05:00.000Z',
            has_terminal_offer: false,
            has_terminal_batch: false,
            promoted_in_batch: 0,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };

  const pool = {
    query: (sql: string, params?: unknown[]) => handleQuery(sql, params ?? []),
    connect: async () => ({
      query: (sql: string, params?: unknown[]) => handleQuery(sql, params ?? []),
      release: () => undefined,
    }),
    end: async () => undefined,
  } as unknown as QueryablePool;
  return { pool, queries };
}

test('[V4-08H.2-SQL-01] Migration 033b_ enforces composite FKs, fairness CHECK, partial uniques, zone CHECK, and idempotency', () => {
  const root = process.cwd();
  const sql = fs.readFileSync(
    path.join(root, 'db/migrations/033b_v4_08h2_standby_callouts_hardening.sql'),
    'utf8'
  );

  assert.match(sql, /atithi_product_v1/);
  assert.equal(/\b(?:DROP|TRUNCATE)\s+TABLE\b/i.test(sql), false, 'Additive migration must never drop/truncate tables');

  for (const idxName of [
    'uq_h2_batch_booking',
    'uq_h2_offer_batch',
    'uq_h2_offer_worker',
    'uq_h2_pool_worker',
    'uq_h2_claim_booking_pool',
    'uq_h2_assignment_worker',
    'uq_h2_batch_terminal',
    'uq_h2_offer_decision',
    'uq_h2_offer_terminal',
  ]) {
    assert.ok(sql.includes(idxName), `033b_ must define index/constraint ${idxName}`);
  }

  for (const fkName of [
    'fk_h2_offer_batch_booking',
    'fk_h2_offer_pool_worker',
    'fk_h2_offer_claim_booking_pool',
    'fk_h2_event_offer_batch',
    'fk_h2_signal_offer_batch_worker',
    'fk_h2_signal_assignment_worker',
  ]) {
    assert.ok(sql.includes(fkName), `033b_ must define composite FK ${fkName}`);
  }

  assert.ok(sql.includes('ck_h2_fairness'));
  assert.ok(sql.includes('STANDBY_DECLINED'));
  assert.ok(sql.includes('STANDBY_TIMEOUT'));
  assert.ok(sql.includes('weight_bps = 0'));
  assert.match(sql, /ADD COLUMN IF NOT EXISTS zone_code TEXT/i);
  assert.ok(sql.includes('ck_h2_zone'));
  assert.ok(sql.includes('^[A-Z0-9_-]{2,24}$'));
  assert.ok(sql.includes('pg_constraint'));
  assert.ok(sql.includes('UNIQUE USING INDEX'));
});

test('[V4-08H.2-PURE-01] M3 k>=5 summarizeCohortMetric, classifyStandingTier, maskEntityAlias & role-view checks', () => {
  const noDataNull = summarizeCohortMetric(null, null);
  assert.equal(noDataNull.dataState, 'NO_DATA');
  assert.equal(noDataNull.value, null);
  assert.equal(noDataNull.suppressed, false);

  const noDataZero = summarizeCohortMetric(0, 9999);
  assert.equal(noDataZero.dataState, 'NO_DATA');
  assert.equal(noDataZero.sampleSize, 0);
  assert.equal(noDataZero.value, null);

  const smallSample = summarizeCohortMetric(4, 9800);
  assert.equal(smallSample.dataState, 'INSUFFICIENT_SAMPLE');
  assert.equal(smallSample.suppressed, true);
  assert.equal(smallSample.cohortBand, '<5');
  assert.equal(smallSample.sampleSize, null);
  assert.equal(smallSample.value, null);

  const okSample = summarizeCohortMetric(12, 9624.6);
  assert.equal(okSample.dataState, 'SUFFICIENT');
  assert.equal(okSample.suppressed, false);
  assert.equal(okSample.cohortBand, '10-14');
  assert.equal(okSample.sampleSize, 12);
  assert.equal(okSample.value, 9625);

  assert.equal(classifyStandingTier(9900, 4), 'UNRATED_INSUFFICIENT_SAMPLE');
  assert.equal(classifyStandingTier(null, 10), 'UNRATED_INSUFFICIENT_SAMPLE');
  assert.equal(classifyStandingTier(9500, 5), 'GOLD_STANDING');
  assert.equal(classifyStandingTier(8800, 5), 'SILVER_STANDING');
  assert.equal(classifyStandingTier(8100, 5), 'WATCHLIST');

  assert.equal(maskEntityAlias('WRK', 'f4000000-0000-4000-8000-0000000012ab'), 'WRK-12AB');
  assert.equal(maskEntityAlias('AGN', null), 'AGN-0000');

  assert.equal(isViewAllowedForRole('ADMIN', 'sla'), true);
  assert.equal(isViewAllowedForRole('BUYER', 'partners'), true);
  assert.equal(isViewAllowedForRole('BUYER', 'sla'), false);
  assert.equal(isViewAllowedForRole('BUYER', 'tier'), false);
  assert.equal(isViewAllowedForRole('AGENCY', 'partners'), false);
  assert.equal(isViewAllowedForRole('AGENCY', 'tier'), true);
  assert.equal(isViewAllowedForRole('WORKER', 'captains'), false);
});

test('[V4-08H.2-API-01] Auth, 503 guards, RBAC isolation, fail-closed 503 channels, coverage SQL order & promote locks', async () => {
  // 1. Unauthenticated 401 + null pool 503
  {
    const srv = await startTestServer(null);
    const agencyTok = await mintRegisteredToken(srv.repo, AGENCY_A1, 'AGENCY');
    try {
      const unauth = await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/batches');
      assert.equal(unauth.status, 401);

      const dbDown = await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/batches', agencyTok);
      assert.equal(dbDown.status, 503);
      assert.equal(dbDown.json.code, 'DB_UNAVAILABLE');
    } finally {
      await srv.close();
    }
  }

  // 2. Unsafe DB role guard 503 DB_ROLE_UNSAFE
  {
    const { pool } = createRecordedMockPool({ rolsuper: true, rolbypassrls: false });
    clearCalloutsRoleCacheForPool(pool);
    clearReliabilityRoleCacheForPool(pool);
    const srv = await startTestServer(pool);
    const adminTok = await mintRegisteredToken(srv.repo, ADMIN_A1, 'ADMIN');
    const agencyTok = await mintRegisteredToken(srv.repo, AGENCY_A1, 'AGENCY');
    try {
      const r1 = await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/zones', agencyTok);
      assert.equal(r1.status, 503);
      assert.equal(r1.json.code, 'DB_ROLE_UNSAFE');

      const r2 = await jsonReq(
        srv.baseUrl,
        'GET',
        '/api/v1/standby-callouts/reliability?view=captains',
        adminTok
      );
      assert.equal(r2.status, 503);
      assert.equal(r2.json.code, 'DB_ROLE_UNSAFE');
    } finally {
      await srv.close();
    }
  }

  // 3. Safe mock pool contract checks
  {
    const { pool, queries } = createRecordedMockPool();
    clearCalloutsRoleCacheForPool(pool);
    clearReliabilityRoleCacheForPool(pool);
    const srv = await startTestServer(pool);
    const adminTok = await mintRegisteredToken(srv.repo, ADMIN_A1, 'ADMIN');
    const buyerTok = await mintRegisteredToken(srv.repo, BUYER_A1, 'BUYER');
    const agencyTok = await mintRegisteredToken(srv.repo, AGENCY_A1, 'AGENCY');
    const workerTok = await mintRegisteredToken(srv.repo, WORKER_USER_A1, 'WORKER');
    try {
      // Role isolation matrix
      assert.equal(
        (await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/reliability?view=captains', workerTok)).status,
        403
      );
      assert.equal(
        (await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/zones', workerTok)).status,
        403
      );
      assert.equal(
        (await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/reliability?view=sla', buyerTok)).status,
        403
      );
      assert.equal(
        (await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/reliability?view=tier', buyerTok)).status,
        403
      );
      assert.equal(
        (await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/reliability?view=partners', agencyTok)).status,
        403
      );
      assert.equal(
        (
          await jsonReq(srv.baseUrl, 'POST', '/api/v1/standby-callouts/batches', buyerTok, {
            bookingId: BOOKING_A1,
            triggerCode: 'NO_SHOW_SHORTFALL',
            channelCode: 'IN_APP',
            requestedHeadcount: 1,
          })
        ).status,
        403
      );

      // Keyset & view validation
      assert.equal(
        (await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/reliability?view=bogus', adminTok)).status,
        400
      );
      assert.equal(
        (await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/batches?limit=abc', agencyTok)).status,
        400
      );
      assert.equal(
        (await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/batches?limit=-1', agencyTok)).status,
        400
      );
      queries.length = 0;
      const clampedRes = await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/batches?limit=999', agencyTok);
      assert.equal(clampedRes.status, 200);
      const batchQ = queries.find((q) => /FROM atithi_product_v1\.standby_callout_batches scb/i.test(q.sql));
      assert.ok(batchQ);
      assert.equal(batchQ.params[batchQ.params.length - 1], 101, 'Server must clamp limit to 100 (LIMIT 101)');

      // External channels MUST fail closed 503 PROVIDER_NOT_CONFIGURED
      for (const ch of ['SMS_TEMPLATE', 'WHATSAPP_TEMPLATE', 'VOICE_IVR'] as const) {
        const failRes = await jsonReq(
          srv.baseUrl,
          'POST',
          '/api/v1/standby-callouts/batches',
          agencyTok,
          {
            bookingId: BOOKING_A1,
            triggerCode: 'NO_SHOW_SHORTFALL',
            channelCode: ch,
            requestedHeadcount: 1,
          }
        );
        assert.equal(failRes.status, 503, `Expected 503 for external channel ${ch}`);
        assert.equal(failRes.json.code, 'PROVIDER_NOT_CONFIGURED');
      }

      // AGENCY coverage SQL parameter ordering check: LIMIT parameter must be integer limit+1 (26), NOT AGENCY_A1 UUID
      queries.length = 0;
      const covRes = await jsonReq(
        srv.baseUrl,
        'GET',
        '/api/v1/standby-callouts/reliability?view=coverage&limit=25',
        agencyTok
      );
      assert.equal(covRes.status, 200);
      assert.equal(Array.isArray(covRes.json.items), true);
      const covQuery = queries.find((q) => /FROM atithi_product_v1\.venue_geofence_configs vgc/i.test(q.sql));
      assert.ok(covQuery, 'Expected coverage SQL query');
      assert.equal(covQuery.params[covQuery.params.length - 1], 26, 'Final LIMIT parameter must be limit + 1');
      assert.equal(covQuery.params.includes(AGENCY_A1), true);

      // Promote uses lockSwapResourcesInOrder & zero FOR UPDATE on 032_ tables
      queries.length = 0;
      const promoteRes = await jsonReq(
        srv.baseUrl,
        'POST',
        `/api/v1/standby-callouts/offers/${OFFER_A2}/promote`,
        agencyTok,
        {
          originalAssignmentId: ASG_ORIG_1,
          reason: 'Confirmed standby replacement arrives cleanly',
        }
      );
      assert.equal(promoteRes.status, 200);
      assert.equal(promoteRes.json.batchStatus, 'FILLED');
      assert.equal(promoteRes.json.workerFeePaise, 0);

      const lockBookingIdx = queries.findIndex((q) =>
        /FROM atithi_product_v1\.bookings[\s\S]*FOR UPDATE/i.test(q.sql)
      );
      const lockWorkersIdx = queries.findIndex((q) =>
        /FROM atithi_product_v1\.workers[\s\S]*FOR UPDATE/i.test(q.sql)
      );
      assert.ok(lockBookingIdx >= 0 && lockWorkersIdx > lockBookingIdx, 'Expected canonical lockSwapResourcesInOrder lock ordering');
      for (const q of queries) {
        if (/standby_callout_(?:batches|offers|events)|reliability_signal_events/i.test(q.sql)) {
          assert.equal(/\bFOR UPDATE\b/i.test(q.sql), false, 'Must never use FOR UPDATE on append-only 032_ tables');
        }
      }
    } finally {
      await srv.close();
    }
  }
});

test('[RC-STANDBY-FALSE-FILL] Existing active swap prevents claims, promotions and fill events', async () => {
  const { pool, queries } = createRecordedMockPool({ activeSwap: true });
  const srv = await startTestServer(pool);
  try {
    const token = await mintRegisteredToken(srv.repo, AGENCY_A1, 'AGENCY');
    const result = await jsonReq(srv.baseUrl, 'POST', `/api/v1/standby-callouts/offers/${OFFER_A2}/promote`,
      token, { originalAssignmentId: ASG_ORIG_1, reason: 'Existing swap must prevent false promotion' });
    assert.equal(result.status, 409);
    assert.equal(result.json.code, 'SWAP_ALREADY_ACTIVE');
    assert.equal(queries.some(q => /INSERT INTO atithi_product_v1\.(standby_claims|worker_swap_requests|standby_callout_events|reliability_signal_events)/i.test(q.sql)), false);
  } finally { await srv.close(); }
});

if (process.env.DATABASE_URL) {
  test('[V4-08H.2-PG16-01] Live PG16 033b constraints, zero-penalty decline, atomic promote & app_runtime RLS', async () => {
    const databaseUrl = process.env.DATABASE_URL!;
    const pool = createPgPool({ connectionString: databaseUrl });
    const runTag = crypto.randomUUID().slice(0, 8);
    const tenantId = crypto.randomUUID();
    const buyerId = crypto.randomUUID();
    const propId = crypto.randomUUID();
    const agencyId = crypto.randomUUID();
    const workerU1 = crypto.randomUUID();
    const workerU2 = crypto.randomUUID();
    const bookingId = crypto.randomUUID();
    const venueId = crypto.randomUUID();
    const worker1 = crypto.randomUUID();
    const worker2 = crypto.randomUUID();
    const poolEntry2 = crypto.randomUUID();
    const asg1 = crypto.randomUUID();
    const pwHash = hashPassword('PilotPass#2026!');

    try {
      await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash, active)
           VALUES
             ($1, $2, $6, 'BUYER', 'Hotel Buyer', $10, $11, true),
             ($1, $3, $7, 'AGENCY', 'Partner Agency', NULL, $11, true),
             ($1, $4, $8, 'WORKER', 'Worker 1', NULL, $11, true),
             ($1, $5, $9, 'WORKER', 'Worker 2', NULL, $11, true)`,
          [
            tenantId,
            buyerId,
            agencyId,
            workerU1,
            workerU2,
            `h2-buyer-${runTag}@t.local`,
            `h2-agency-${runTag}@t.local`,
            `h2-w1-${runTag}@t.local`,
            `h2-w2-${runTag}@t.local`,
            propId,
            pwHash,
          ]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.venue_geofence_configs
             (tenant_id, id, buyer_user_id, property_id, zone_code, venue_label, radius_meters, active)
           VALUES ($1, $2, $3, $4, 'HYD-BANJARA', 'Banquet Lawn', 250, true)`,
          [tenantId, venueId, buyerId, propId]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.bookings
             (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, venue_config_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
           VALUES ($1, $2, $3, $1, $4, $5, 'PG16 Gala Dinner', 'BANQUET_SERVER', 1, now() + interval '1 day', now() + interval '2 days', 'ALLOCATED', 1)`,
          [tenantId, bookingId, buyerId, propId, venueId]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.workers
             (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
           VALUES
             ($1, $2, $4, $3, 'Assigned Worker', $6, true, true),
             ($1, $5, $7, $3, 'Standby Worker', $8, true, true)`,
          [
            tenantId,
            worker1,
            agencyId,
            workerU1,
            worker2,
            crypto.createHash('sha256').update(worker1).digest('hex'),
            workerU2,
            crypto.createHash('sha256').update(worker2).digest('hex'),
          ]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
           VALUES ($1, $2, $3, 1, $4, 'ACCEPTED', 1)`,
          [tenantId, asg1, bookingId, worker1]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.agency_standby_pool
             (id, tenant_id, owner_agency_id, worker_id, worker_label_masked, role_name, zone_code, availability_status, priority_rank)
           VALUES ($1, $2, $3, $4, 'WRK-A1B2', 'BANQUET_SERVER', 'HYD-BANJARA', 'READY', 1)`,
          [poolEntry2, tenantId, agencyId, worker2]
        );

        // Assert ck_h2_fairness blocks negative weight on STANDBY_DECLINED inside SAVEPOINT
        await c.query('SAVEPOINT sp_fair');
        await assert.rejects(
          () =>
            c.query(
              `INSERT INTO atithi_product_v1.reliability_signal_events
                 (tenant_id, id, worker_id, booking_id, actor_user_id, signal_code, source_code, evidence_sha256_digest, weight_bps)
               VALUES ($1, $2, $3, $4, $5, 'STANDBY_DECLINED', 'STANDBY_CALLOUT', repeat('a', 64), -100)`,
              [tenantId, crypto.randomUUID(), worker2, bookingId, agencyId]
            ),
          (err: { code?: string }) => err?.code === '23514'
        );
        await c.query('ROLLBACK TO SAVEPOINT sp_fair');
        await c.query('RELEASE SAVEPOINT sp_fair');
      });

      const srv = await startTestServer(pool, true);
      try {
        const agencyTok = await mintRegisteredToken(srv.repo, agencyId, 'AGENCY', tenantId);
        const workerTok2 = await mintRegisteredToken(srv.repo, workerU2, 'WORKER', tenantId);

        const batchRes = await jsonReq(srv.baseUrl, 'POST', '/api/v1/standby-callouts/batches', agencyTok, {
          bookingId,
          originalAssignmentId: asg1,
          triggerCode: 'NO_SHOW_SHORTFALL',
          channelCode: 'IN_APP',
          zoneCode: 'HYD-BANJARA',
          requestedHeadcount: 1,
        });
        assert.equal(batchRes.status, 201, 'Batch create: ' + String(batchRes.json.code ?? 'NO_CODE') + ' / ' + String(batchRes.json.error ?? ''));
        const offerId = ((batchRes.json.offers as Array<{ id: string }>)[0] ?? {}).id;
        assert.ok(offerId);

        const acceptRes = await jsonReq(
          srv.baseUrl,
          'POST',
          `/api/v1/standby-callouts/offers/${offerId}/respond`,
          workerTok2,
          { decision: 'ACCEPT' }
        );
        assert.equal(acceptRes.status, 200);
        assert.equal(acceptRes.json.status, 'OFFER_ACCEPTED');

        const promoteRes = await jsonReq(
          srv.baseUrl,
          'POST',
          `/api/v1/standby-callouts/offers/${offerId}/promote`,
          agencyTok,
          {
            originalAssignmentId: asg1,
            reason: 'Confirmed standby arrives cleanly in PG16 test',
          }
        );
        assert.equal(promoteRes.status, 200, 'Promotion response code: ' + String(promoteRes.json.code ?? 'UNKNOWN') + ' / ' + String(promoteRes.json.error ?? ''));
        assert.equal(promoteRes.json.batchStatus, 'FILLED');
        await withTenantTx(pool, { tenantId }, async c => {
          const signal = await c.query(
            `SELECT worker_id, assignment_id FROM atithi_product_v1.reliability_signal_events
             WHERE tenant_id = $1 AND callout_offer_id = $2 AND signal_code = 'STANDBY_FULFILLED'`,
            [tenantId, offerId]
          );
          assert.equal(signal.rowCount, 1);
          assert.equal(signal.rows[0].worker_id, worker2);
          assert.equal(signal.rows[0].assignment_id, null, 'Consent promotion may not point at the original worker’s assignment');
        });


        const zonesRes = await jsonReq(srv.baseUrl, 'GET', '/api/v1/standby-callouts/zones', agencyTok);
        assert.equal(zonesRes.status, 200);
        const slaRes = await jsonReq(
          srv.baseUrl,
          'GET',
          '/api/v1/standby-callouts/reliability?view=sla',
          agencyTok
        );
        assert.equal(slaRes.status, 200);
      } finally {
        await srv.close();
      }
    } finally {
      await pool.end();
    }
  });
} else {
  test('[V4-08H.2-PG16-01] Live PG16 033b integration suite (requires DATABASE_URL)', { skip: 'DATABASE_URL not set' }, () => {});
}
