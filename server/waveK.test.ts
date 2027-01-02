/**
 * AtithiOps V14.62 — Wave K Live Portal Read-Views Tests (`server/waveK.test.ts`)
 *
 * Offline tests run unconditionally (401 unauth, 405 non-GET, 403 cross-role matrix,
 * 503 no-DB, 503 DB_ROLE_UNSAFE, 400 malformed assignmentId UUID).
 * Live PG16 tests run whenever `DATABASE_URL` is set using real PostgreSQL-backed
 * product sessions (`/api/v1/auth/login` reading top-level `r.json.token`) and forced RLS.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { signSessionToken } from './auth';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import { createPgProductRepository } from './productPgRepository';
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
import {
  WAVE_K_DB_ROLE_CACHE_TTL_MS,
  WORKER_EARNINGS_NOTE,
  WORKER_SHIFT_VENUE_NOTE,
  clearWaveKRestrictedDbRoleCacheForPool,
  handleWaveKRequest,
} from './waveKApi';

const TEST_SESSION_SECRET = 'wave-k-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-k-test-product-secret-fedcba9876543210';

const TENANT_A = '9a999999-9999-4999-8999-9999999999a1';
const ADMIN_A = 'fa999999-9999-4999-8999-999999999901';
const BUYER_A = 'ba999999-9999-4999-8999-999999999901';
const AGENCY_A = 'ca999999-9999-4999-8999-999999999901';
const WORKER_A = 'aa999999-9999-4999-8999-999999999901';
const SAMPLE_UUID = 'dd999999-9999-4999-8999-999999999901';

const BUYER_ENDPOINTS = [
  '/api/v1/portals/buyer/banquets',
  '/api/v1/portals/buyer/fill-status',
  '/api/v1/portals/buyer/agency-reliability',
] as const;

const AGENCY_ENDPOINTS = [
  '/api/v1/portals/agency/bookings',
  '/api/v1/portals/agency/repeat-metrics',
] as const;

const WORKER_ENDPOINTS = [
  '/api/v1/portals/worker/shifts',
  `/api/v1/portals/worker/shifts/${SAMPLE_UUID}`,
  '/api/v1/portals/worker/earnings-summary',
] as const;

const ALL_ENDPOINTS = [...BUYER_ENDPOINTS, ...AGENCY_ENDPOINTS, ...WORKER_ENDPOINTS] as const;

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-k-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@wavek.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@wavek.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@wavek.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@wavek.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

async function issueProductToken(
  repo: ProductRepository,
  sub: string,
  tenantId: string,
  role: ProductRole
): Promise<string> {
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

async function startServer(
  productRepo: ProductRepository,
  pgPool?: QueryablePool | null
): Promise<{ server: http.Server; baseUrl: string }> {
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    productRepository: productRepo,
    ...(pgPool ? { pgPool } : { databaseUrl: '' }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function jsonReq(
  baseUrl: string,
  method: string,
  pathname: string,
  opts: { token?: string; body?: unknown } = {}
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const resp = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const json = await resp.json().catch(() => ({}));
  return { status: resp.status, json };
}

test('Wave K auth (401), read-only 405, cross-role isolation (403), invalid UUID (400) & no-DB (503)', async () => {
  const savedEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    PGHOST: process.env.PGHOST,
    PGDATABASE: process.env.PGDATABASE,
    PGUSER: process.env.PGUSER,
    PGPASSWORD: process.env.PGPASSWORD,
  };
  delete process.env.DATABASE_URL;
  delete process.env.PGHOST;
  delete process.env.PGDATABASE;
  delete process.env.PGUSER;
  delete process.env.PGPASSWORD;

  const repo = createSeededRepo();
  const { server, baseUrl } = await startServer(repo, null);
  try {
    const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
    const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
    const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
    const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
    const bareTok = signSessionToken(
      { sub: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN', typ: 'session', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 },
      TEST_SESSION_SECRET
    );

    for (const ep of ALL_ENDPOINTS) {
      assert.equal((await jsonReq(baseUrl, 'GET', ep)).status, 401, `Unauth GET ${ep}`);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: bareTok })).status, 401, `Bare token GET ${ep}`);
      for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) {
        const res = await jsonReq(baseUrl, m, ep, { token: adminTok, body: {} });
        assert.equal(res.status, 405, `Expected 405 for ${m} ${ep}`);
        assert.equal(res.json.code, 'METHOD_NOT_ALLOWED');
      }
      const noDb = await jsonReq(baseUrl, 'GET', ep, { token: adminTok });
      assert.equal(noDb.status, 503, `Expected 503 without DB for ${ep}`);
      assert.equal(noDb.json.code, 'DATABASE_UNAVAILABLE');
    }

    // Cross-role isolation matrix
    for (const ep of BUYER_ENDPOINTS) {
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: agencyTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: workerTok })).status, 403);
    }
    for (const ep of AGENCY_ENDPOINTS) {
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: buyerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: workerTok })).status, 403);
    }
    for (const ep of WORKER_ENDPOINTS) {
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: buyerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: agencyTok })).status, 403);
    }

    // Malformed assignmentId UUID -> 400 INVALID_ID
    const badId = await jsonReq(baseUrl, 'GET', '/api/v1/portals/worker/shifts/not-a-uuid', { token: workerTok });
    assert.equal(badId.status, 400);
    assert.equal(badId.json.code, 'INVALID_ID');
  } finally {
    await stopServer(server);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Wave K 60s TTL restricted DB role guard rejects superuser with 503 DB_ROLE_UNSAFE', async () => {
  assert.equal(WAVE_K_DB_ROLE_CACHE_TTL_MS, 60_000);
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
  });
  const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');

  let unsafe = true;
  const mockPool: QueryablePool = {
    query: async (sql: string) => {
      if (sql.includes('pg_roles')) return { rows: [{ rolsuper: unsafe, rolbypassrls: false }] };
      return { rows: [] };
    },
    connect: async () => ({
      query: async () => ({
        rows: [
          {
            total_count: 0,
            active_count: 0,
            confirmed_count: 0,
            released_count: 0,
            cancelled_count: 0,
            completed_shifts_count: 0,
          },
        ],
      }),
      release: () => {},
    }),
  } as unknown as QueryablePool;

  const call = async (url: string) => {
    let statusCode = 200;
    let rawBody = '';
    const req = {
      method: 'GET',
      url,
      headers: { authorization: `Bearer ${workerTok}` },
    } as unknown as http.IncomingMessage;
    const res = {
      writeHead: (code: number) => {
        statusCode = code;
      },
      end: (buf: Buffer) => {
        rawBody = buf.toString('utf8');
      },
    } as unknown as http.ServerResponse;
    await handleWaveKRequest(req, res, { pool: mockPool, productApiCtx });
    return { status: statusCode, json: JSON.parse(rawBody || '{}') };
  };

  const blocked = await call('/api/v1/portals/worker/earnings-summary');
  assert.equal(blocked.status, 503);
  assert.equal(blocked.json.code, 'DB_ROLE_UNSAFE');

  unsafe = false;
  clearWaveKRestrictedDbRoleCacheForPool(mockPool);
  const ok = await call('/api/v1/portals/worker/earnings-summary');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.source, 'PG16_LIVE');
  assert.equal(ok.json.data.workerFeePaise, 0);
  assert.equal(ok.json.data.walletBalanceSupported, false);
  assert.equal(ok.json.data.note, WORKER_EARNINGS_NOTE);
});

test(
  'Live PG16 Wave K: all 8 portal read-views, worker 404 isolation & cross-tenant RLS isolation',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const pgRepo = createPgProductRepository(pool);
    const { server, baseUrl } = await startServer(pgRepo, pool);

    const tA = 'b1111111-9999-4999-8999-9999999999a1';
    const tB = 'b1111111-9999-4999-8999-9999999999b2';
    const propA = 'b2222222-9999-4999-8999-999999999901';
    const uAdminA = 'b3333333-9999-4999-8999-9999999999a1';
    const uBuyerA = 'b3333333-9999-4999-8999-9999999999a2';
    const uAgencyA = 'b3333333-9999-4999-8999-9999999999a3';
    const uWorkerA1 = 'b3333333-9999-4999-8999-9999999999a4';
    const uWorkerA2 = 'b3333333-9999-4999-8999-9999999999a5';
    const uBuyerB = 'b3333333-9999-4999-8999-9999999999b2';
    const bookingA1 = 'b4444444-9999-4999-8999-9999999999a1';
    const bookingA2 = 'b4444444-9999-4999-8999-9999999999a2';
    const asgA1 = 'b5555555-9999-4999-8999-9999999999a1';
    const asgA2 = 'b5555555-9999-4999-8999-9999999999a2';
    const pw = 'WaveK-PG16-Test-Pass!';
    const pwHash = hashPassword(pw);

    try {
      const seedUser = async (
        tenantId: string,
        id: string,
        email: string,
        role: ProductRole,
        propertyId: string | null = null
      ) => {
        await withTenantTx(pool, { tenantId }, (c) =>
          c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash, active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, true)
             ON CONFLICT (tenant_id, id) DO NOTHING`,
            [tenantId, id, email, role, `WaveK ${role}`, propertyId, pwHash]
          )
        );
      };

      await seedUser(tA, uAdminA, 'wavek-admin-a@atithi.test', 'ADMIN');
      await seedUser(tA, uBuyerA, 'wavek-buyer-a@atithi.test', 'BUYER', propA);
      await seedUser(tA, uAgencyA, 'wavek-agency-a@atithi.test', 'AGENCY');
      await seedUser(tA, uWorkerA1, 'wavek-worker-a1@atithi.test', 'WORKER');
      await seedUser(tA, uWorkerA2, 'wavek-worker-a2@atithi.test', 'WORKER');
      await seedUser(tB, uBuyerB, 'wavek-buyer-b@atithi.test', 'BUYER');

      await withTenantTx(pool, { tenantId: tA }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
           VALUES
             ($1, $2, $3, $4, 'Harbor Gala Dinner', 'STEWARD', 4, now() + interval '1 day', now() + interval '1 day 6 hours', 'OPEN'),
             ($1, $5, $3, $4, 'Corporate Awards Night', 'CAPTAIN', 2, now() - interval '2 days', now() - interval '1 day 18 hours', 'CLOSED')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, bookingA1, uBuyerA, propA, bookingA2]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.shift_quotes (id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status)
           VALUES
             ('b6666666-9999-4999-8999-9999999999a1', $1, $2, $4, 75000, 4, 'ACCEPTED'),
             ('b6666666-9999-4999-8999-9999999999a2', $1, $3, $4, 95000, 2, 'ACCEPTED')
           ON CONFLICT (id) DO NOTHING`,
          [tA, bookingA1, bookingA2, uAgencyA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.shift_alerts (tenant_id, id, worker_user_id, shift_ref, alert_type, status)
           VALUES ($1, 'b7777777-9999-4999-8999-9999999999a1', $2, $3, 'RUNNING_LATE', 'OPEN')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, uWorkerA1, bookingA1]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.worker_shift_assignments (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
           VALUES
             ($1, $2, $3, $4, $5, now() + interval '1 day', now() + interval '1 day 6 hours', 'CONFIRMED'),
             ($6, $2, $7, $4, $8, now() - interval '2 days', now() - interval '1 day 18 hours', 'ACTIVE')
           ON CONFLICT (id) DO NOTHING`,
          [asgA1, tA, bookingA1, uAgencyA, uWorkerA1, asgA2, bookingA2, uWorkerA2]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.dispute_cases (id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status, claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee, summary, sla_due_at)
           VALUES ('b8888888-9999-4999-8999-9999999999a1', $1, $2, $3, 'SHORTFALL', 'OPEN', 5000, 0, false, 'Late arrival report', now() + interval '72 hours')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, bookingA1, uBuyerA]
        );
      });

      const login = async (email: string) => {
        const r = await jsonReq(baseUrl, 'POST', '/api/v1/auth/login', { body: { email, password: pw } });
        assert.equal(r.status, 200);
        assert.equal(typeof r.json.token, 'string');
        return r.json.token as string;
      };

      const buyerATok = await login('wavek-buyer-a@atithi.test');
      const agencyATok = await login('wavek-agency-a@atithi.test');
      const workerA1Tok = await login('wavek-worker-a1@atithi.test');
      const buyerBTok = await login('wavek-buyer-b@atithi.test');

      // B1
      const b1 = await jsonReq(baseUrl, 'GET', '/api/v1/portals/buyer/banquets', { token: buyerATok });
      assert.equal(b1.status, 200);
      assert.equal(b1.json.data.source, 'PG16_LIVE');
      assert.equal(b1.json.data.items.length, 2);
      const gala = b1.json.data.items.find((x: any) => x.bookingId === bookingA1);
      assert.equal(gala.acceptedQuotesCount, 1);
      assert.equal(gala.openShiftAlertsCount, 1);

      // B4
      const b4 = await jsonReq(baseUrl, 'GET', '/api/v1/portals/buyer/fill-status', { token: buyerATok });
      assert.equal(b4.status, 200);
      const galaFill = b4.json.data.items.find((x: any) => x.bookingId === bookingA1);
      assert.equal(galaFill.requestedHeadcount, 4);
      assert.equal(galaFill.filledCount, 1);
      assert.equal(galaFill.shortfallCount, 3);
      assert.equal(galaFill.fillPct, 25);

      // B11
      const b11 = await jsonReq(baseUrl, 'GET', '/api/v1/portals/buyer/agency-reliability', { token: buyerATok });
      assert.equal(b11.status, 200);
      assert.equal(b11.json.data.items.length, 1);
      assert.equal(b11.json.data.items[0].acceptedQuotesCount, 2);
      assert.equal(b11.json.data.items[0].activeConfirmedAssignmentsCount, 2);
      assert.equal(b11.json.data.items[0].openDisputesCount, 1);
      assert.equal(b11.json.data.items[0].closedDisputesCount, 0);

      // C1
      const c1 = await jsonReq(baseUrl, 'GET', '/api/v1/portals/agency/bookings', { token: agencyATok });
      assert.equal(c1.status, 200);
      assert.equal(c1.json.data.items.length, 2);

      // C8
      const c8 = await jsonReq(baseUrl, 'GET', '/api/v1/portals/agency/repeat-metrics', { token: agencyATok });
      assert.equal(c8.status, 200);
      assert.equal(c8.json.data.items.length, 1);
      assert.equal(c8.json.data.items[0].totalBookingsCount, 2);
      assert.equal(c8.json.data.items[0].isRepeatProperty, true);

      // W-01 strictly own shifts
      const w1 = await jsonReq(baseUrl, 'GET', '/api/v1/portals/worker/shifts', { token: workerA1Tok });
      assert.equal(w1.status, 200);
      assert.equal(w1.json.data.workerFeePaise, 0);
      assert.equal(w1.json.data.items.length, 1);
      assert.equal(w1.json.data.items[0].assignmentId, asgA1);

      // W-02 own assignment 200, other worker assignment 404
      const w2Own = await jsonReq(baseUrl, 'GET', `/api/v1/portals/worker/shifts/${asgA1}`, { token: workerA1Tok });
      assert.equal(w2Own.status, 200);
      assert.equal(w2Own.json.data.workerFeePaise, 0);
      assert.equal(w2Own.json.data.venueNote, WORKER_SHIFT_VENUE_NOTE);
      const w2Other = await jsonReq(baseUrl, 'GET', `/api/v1/portals/worker/shifts/${asgA2}`, { token: workerA1Tok });
      assert.equal(w2Other.status, 404);

      // W-08
      const w8 = await jsonReq(baseUrl, 'GET', '/api/v1/portals/worker/earnings-summary', { token: workerA1Tok });
      assert.equal(w8.status, 200);
      assert.equal(w8.json.data.totalAssignmentsCount, 1);
      assert.equal(w8.json.data.confirmedCount, 1);
      assert.equal(w8.json.data.walletBalanceSupported, false);
      assert.equal(w8.json.data.workerFeePaise, 0);
      assert.equal(w8.json.data.note, WORKER_EARNINGS_NOTE);

      // Cross-tenant RLS isolation
      const b1B = await jsonReq(baseUrl, 'GET', '/api/v1/portals/buyer/banquets', { token: buyerBTok });
      assert.equal(b1B.status, 200);
      assert.equal(b1B.json.data.items.length, 0);
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
