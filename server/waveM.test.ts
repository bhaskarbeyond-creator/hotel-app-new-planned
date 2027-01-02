/**
 * AtithiOps V14.64 — Wave M Read-Only Readiness Views Tests (`server/waveM.test.ts`)
 *
 * Offline tests run unconditionally (401 unauth, 405 non-GET, 403 role matrix across
 * all 6 endpoints, 404 unknown subpath, 400 INVALID_CURSOR, 503 no-DB,
 * 503 DB_ROLE_UNSAFE, strict hex UUID self-check).
 * Live PG16 tests run whenever `DATABASE_URL` is set using real PostgreSQL-backed
 * product sessions, forced RLS, agency own-only isolation, dynamic IST expiry,
 * and microsecond-safe keyset cursor pagination.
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
  COMPLIANCE_VAULT_NOTE,
  MONTHLY_CLOSE_NOTE,
  WAVE_M_DB_ROLE_CACHE_TTL_MS,
  clearWaveMRestrictedDbRoleCacheForPool,
  handleWaveMRequest,
} from './waveMApi';

const TEST_SESSION_SECRET = 'wave-m-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-m-test-product-secret-fedcba9876543210';

const HEX_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TENANT_A = 'd0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'd0000000-0000-4000-8000-000000000001';
const BUYER_A = 'd0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'd0000000-0000-4000-8000-000000000003';
const WORKER_A = 'd0000000-0000-4000-8000-000000000004';

const ALL_STATIC_TEST_UUIDS = [TENANT_A, ADMIN_A, BUYER_A, AGENCY_A, WORKER_A] as const;

const ADMIN_ONLY_ENDPOINTS = [
  '/api/v1/readiness-views/admin/tenant-summary',
  '/api/v1/readiness-views/admin/monthly-close',
  '/api/v1/readiness-views/admin/marketplace-gates',
  '/api/v1/readiness-views/admin/eco-compliance',
] as const;

const AGENCY_OR_ADMIN_ENDPOINTS = [
  '/api/v1/readiness-views/agency/compliance-vault',
  '/api/v1/readiness-views/agency/standby-bench',
] as const;

const ALL_ENDPOINTS = [...ADMIN_ONLY_ENDPOINTS, ...AGENCY_OR_ADMIN_ENDPOINTS] as const;

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-m-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@wavem.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@wavem.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@wavem.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@wavem.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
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

test('Wave M auth (401), read-only 405, role matrix (403), 404 & no-DB (503)', async () => {
  for (const id of ALL_STATIC_TEST_UUIDS) {
    assert.match(id, HEX_UUID_RE, `Expected strict hex UUID: ${id}`);
  }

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

    // Unknown subpath -> 404
    const unknown = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/admin/does-not-exist', {
      token: adminTok,
    });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.code, 'NOT_FOUND');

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

    for (const ep of ADMIN_ONLY_ENDPOINTS) {
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: buyerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: agencyTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: workerTok })).status, 403);
    }

    for (const ep of AGENCY_OR_ADMIN_ENDPOINTS) {
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: buyerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: workerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: agencyTok })).status, 503);
    }
  } finally {
    await stopServer(server);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Wave M 60s TTL restricted DB role guard (503 DB_ROLE_UNSAFE) & invalid cursor (400)', async () => {
  assert.equal(WAVE_M_DB_ROLE_CACHE_TTL_MS, 60_000);
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
  });
  const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');

  let unsafe = true;
  const mockPool: QueryablePool = {
    query: async (sql: string) => {
      if (sql.includes('pg_roles')) {
        return {
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
          rows: [{ rolsuper: unsafe, rolbypassrls: false }],
        };
      }
      return { command: 'SELECT', rowCount: 0, oid: 0, fields: [], rows: [] };
    },
    connect: async () => ({
      query: async () => ({
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
        rows: [{ cnt: 0 }],
      }),
      release: () => {},
    }),
    end: async () => {},
  } as unknown as QueryablePool;

  const call = async (url: string) => {
    let statusCode = 200;
    let rawBody = '';
    const req = {
      method: 'GET',
      url,
      headers: { authorization: `Bearer ${adminTok}` },
    } as unknown as http.IncomingMessage;
    const res = {
      writeHead: (code: number) => {
        statusCode = code;
      },
      end: (buf: Buffer) => {
        rawBody = buf.toString('utf8');
      },
    } as unknown as http.ServerResponse;
    await handleWaveMRequest(req, res, { pool: mockPool, productApiCtx });
    return { status: statusCode, json: JSON.parse(rawBody || '{}') };
  };

  const blocked = await call('/api/v1/readiness-views/admin/eco-compliance');
  assert.equal(blocked.status, 503);
  assert.equal(blocked.json.code, 'DB_ROLE_UNSAFE');

  unsafe = false;
  clearWaveMRestrictedDbRoleCacheForPool(mockPool);
  const ok = await call('/api/v1/readiness-views/admin/eco-compliance');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.source, 'PG16_LIVE');
  assert.equal(ok.json.data.workerFeeInvariant, 'DB_ENFORCED_ZERO');
  assert.equal(ok.json.data.noSelfReferralCheck, 'DB_ENFORCED');
  assert.equal(ok.json.data.closedSystemCreditsOnly, true);
  assert.equal(ok.json.data.caLegalOpinionStatus, 'PENDING_EXTERNAL');

  const badCursor = await call(
    '/api/v1/readiness-views/agency/compliance-vault?cursor=not-a-valid-cursor'
  );
  assert.equal(badCursor.status, 400);
  assert.equal(badCursor.json.code, 'INVALID_CURSOR');

  const badBenchCursor = await call(
    '/api/v1/readiness-views/agency/standby-bench?cursor=%%%invalid%%%'
  );
  assert.equal(badBenchCursor.status, 400);
  assert.equal(badBenchCursor.json.code, 'INVALID_CURSOR');
});

test(
  'Live PG16 Wave M: exact counts, agency own-only isolation, IST expiry, keyset cursors & cross-tenant RLS',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const pgRepo = createPgProductRepository(pool);
    const { server, baseUrl } = await startServer(pgRepo, pool);

    const tA = 'd1111111-9999-4999-8999-9999999999a1';
    const tB = 'd1111111-9999-4999-8999-9999999999b2';
    const propA = 'd2222222-9999-4999-8999-999999999901';
    const propB = 'd2222222-9999-4999-8999-999999999902';

    const uAdminA = 'd3333333-9999-4999-8999-9999999999a1';
    const uAdminA2 = 'd3333333-9999-4999-8999-9999999999a6';
    const uBuyerA = 'd3333333-9999-4999-8999-9999999999a2';
    const uAgencyA = 'd3333333-9999-4999-8999-9999999999a3';
    const uAgencyA2 = 'd3333333-9999-4999-8999-9999999999a5';
    const uWorkerA = 'd3333333-9999-4999-8999-9999999999a4';

    const uAdminB = 'd3333333-9999-4999-8999-9999999999b1';
    const uBuyerB = 'd3333333-9999-4999-8999-9999999999b2';

    const bookingA = 'd4444444-9999-4999-8999-9999999999a1';
    const bookingB = 'd4444444-9999-4999-8999-9999999999b1';

    const docValid = 'd5555555-9999-4999-8999-9999999999a1';
    const docSoon = 'd5555555-9999-4999-8999-9999999999a2';
    const docExpired = 'd5555555-9999-4999-8999-9999999999a3';
    const docOtherAgency = 'd5555555-9999-4999-8999-9999999999a4';

    const poolRow1 = 'd6666666-9999-4999-8999-9999999999a1';
    const poolRow2 = 'd6666666-9999-4999-8999-9999999999a2';
    const poolRowOtherAgency = 'd6666666-9999-4999-8999-9999999999a3';
    const claimRow1 = 'd7777777-9999-4999-8999-9999999999a1';
    const claimRowOther = 'd7777777-9999-4999-8999-9999999999a2';

    const invA = 'd8888888-9999-4999-8999-9999999999a1';
    const cnA = 'd8888888-9999-4999-8999-9999999999a2';
    const dnA = 'd8888888-9999-4999-8999-9999999999a3';
    const closeSub = 'd9999999-9999-4999-8999-9999999999a1';
    const closeAppr = 'd9999999-9999-4999-8999-9999999999a2';
    const closeDisp = 'd9999999-9999-4999-8999-9999999999a3';
    const assignA = 'da111111-9999-4999-8999-9999999999a1';
    const disputeA = 'db111111-9999-4999-8999-9999999999a1';

    for (const id of [
      tA, tB, propA, propB, uAdminA, uAdminA2, uBuyerA, uAgencyA, uAgencyA2, uWorkerA,
      uAdminB, uBuyerB, bookingA, bookingB, docValid, docSoon, docExpired, docOtherAgency,
      poolRow1, poolRow2, poolRowOtherAgency, claimRow1, claimRowOther, invA, cnA, dnA,
      closeSub, closeAppr, closeDisp, assignA, disputeA,
    ]) {
      assert.match(id, HEX_UUID_RE, `Expected strict hex UUID: ${id}`);
    }

    const pw = 'WaveM-PG16-Test-Pass!';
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
            [tenantId, id, email, role, `WaveM ${role}`, propertyId, pwHash]
          )
        );
      };

      await seedUser(tA, uAdminA, 'wavem-admin-a@atithi.test', 'ADMIN');
      await seedUser(tA, uAdminA2, 'wavem-admin-a2@atithi.test', 'ADMIN');
      await seedUser(tA, uBuyerA, 'wavem-buyer-a@atithi.test', 'BUYER', propA);
      await seedUser(tA, uAgencyA, 'wavem-agency-a@atithi.test', 'AGENCY');
      await seedUser(tA, uAgencyA2, 'wavem-agency-a2@atithi.test', 'AGENCY');
      await seedUser(tA, uWorkerA, 'wavem-worker-a@atithi.test', 'WORKER');
      await seedUser(tB, uAdminB, 'wavem-admin-b@atithi.test', 'ADMIN');
      await seedUser(tB, uBuyerB, 'wavem-buyer-b@atithi.test', 'BUYER', propB);

      await withTenantTx(pool, { tenantId: tA }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
           VALUES ($1, $2, $3, $4, 'WaveM Gala', 'STEWARD', 8, now() + interval '1 day', now() + interval '1 day 6 hours', 'OPEN')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, bookingA, uBuyerA, propA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.city_launch_configs (tenant_id, city_code, city_name, launch_enabled, pilot_tier, updated_by_user_id)
           VALUES ($1, 'HYD', 'Hyderabad', true, 'PILOT_ONLY', $2),
                  ($1, 'BLR', 'Bengaluru', false, 'DARK', $2)
           ON CONFLICT (tenant_id, city_code) DO NOTHING`,
          [tA, uAdminA]
        );
        // Compliance docs spanning VALID, EXPIRING_SOON, EXPIRED (IST dynamic) + another agency
        await c.query(
          `INSERT INTO atithi_product_v1.agency_compliance_docs (id, tenant_id, agency_user_id, doc_type, ref_masked, expiry_date, status, created_at)
           VALUES ($1, $5, $6, 'GST_REG', 'GST-1A2B', ((now() AT TIME ZONE 'Asia/Kolkata')::date + 90), 'VERIFIED', '2026-12-20T10:00:00.100001Z'),
                  ($2, $5, $6, 'FSSAI', 'FSS-3C4D', ((now() AT TIME ZONE 'Asia/Kolkata')::date + 10), 'VERIFIED', '2026-12-20T10:00:00.200002Z'),
                  ($3, $5, $6, 'LABOUR_LICENSE', 'LAB-5E6F', ((now() AT TIME ZONE 'Asia/Kolkata')::date - 5), 'VERIFIED', '2026-12-20T10:00:00.300003Z'),
                  ($4, $5, $7, 'INSURANCE', 'INS-7A8B', ((now() AT TIME ZONE 'Asia/Kolkata')::date + 60), 'PENDING', '2026-12-20T10:00:00.400004Z')
           ON CONFLICT (id) DO NOTHING`,
          [docValid, docSoon, docExpired, docOtherAgency, tA, uAgencyA, uAgencyA2]
        );
        // Standby pool (no created_at column; uses updated_at!) + active standby_claims
        await c.query(
          `INSERT INTO atithi_product_v1.agency_standby_pool (tenant_id, id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status, updated_at)
           VALUES ($1, $2, $5, 'WKR-1042', 'STEWARD', 1, 'READY', '2026-12-21T08:00:00.100001Z'),
                  ($1, $3, $5, 'WKR-2048', 'RUNNER', 2, 'ASSIGNED', '2026-12-21T08:00:00.200002Z'),
                  ($1, $4, $6, 'STF-0089', 'CHEF', 3, 'UNAVAILABLE', '2026-12-21T08:00:00.300003Z')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, poolRow1, poolRow2, poolRowOtherAgency, uAgencyA, uAgencyA2]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.standby_claims (id, tenant_id, standby_pool_id, booking_id, claimed_by_user_id, status)
           VALUES ($1, $3, $4, $6, $7, 'CLAIMED'),
                  ($2, $3, $5, $6, $8, 'CLAIMED')
           ON CONFLICT (id) DO NOTHING`,
          [claimRow1, claimRowOther, tA, poolRow2, poolRowOtherAgency, bookingA, uAgencyA, uAgencyA2]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.gst_invoices (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, sac_code, gst_rate_bps, issue_date)
           VALUES ($1, $2, $3, $4, '26-27', 'WM2627-0001', 200000, 36000, 236000, '998513', 1800, '2026-12-22')
           ON CONFLICT (tenant_id, invoice_number) DO NOTHING`,
          [invA, tA, bookingA, uBuyerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.gst_adjustment_notes (id, tenant_id, invoice_id, note_kind, fy_code, note_number, amount_paise, reason, issue_date)
           VALUES ($1, $3, $4, 'CN', '26-27', 'WMCN26-0001', 10000, 'Correction credit', '2026-12-23'),
                  ($2, $3, $4, 'DN', '26-27', 'WMDN26-0001', 5000, 'Addition debit', '2026-12-23')
           ON CONFLICT (tenant_id, note_number) DO NOTHING`,
          [cnA, dnA, tA, invA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.finance_shift_closes (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status, notes)
           VALUES ($1, $4, $5, $6, 'BUYER', 8, 'SUBMITTED', 'Submit close'),
                  ($2, $4, $5, $7, 'ADMIN', 8, 'FINANCE_APPROVED', 'Approved close'),
                  ($3, $4, $5, $6, 'BUYER', 7, 'DISPUTED', 'Disputed close')
           ON CONFLICT (id) DO NOTHING`,
          [closeSub, closeAppr, closeDisp, tA, bookingA, uBuyerA, uAdminA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.policy_approvals (tenant_id, policy_key, version, policy_sha256, maker_user_id, checker_user_id, decision, effective_date)
           VALUES ($1, 'wave_m_terms', 1, repeat('a', 64), $2, $3, 'APPROVED', '2026-12-01'),
                  ($1, 'wave_m_terms', 2, repeat('b', 64), $2, $3, 'REJECTED', '2026-12-15')
           ON CONFLICT (tenant_id, policy_key, version) DO NOTHING`,
          [tA, uAdminA, uAdminA2]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.worker_shift_assignments (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
           VALUES ($1, $2, $3, $4, $5, now() + interval '1 day', now() + interval '1 day 6 hours', 'ACTIVE')
           ON CONFLICT (id) DO NOTHING`,
          [assignA, tA, bookingA, uAgencyA, uWorkerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.dispute_cases (id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status, claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee, summary, sla_due_at)
           VALUES ($1, $2, $3, $4, 'QUALITY', 'OPEN', 5000, 0, false, 'Wave M dispute', now() + interval '72 hours')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [disputeA, tA, bookingA, uAdminA]
        );
      });

      await withTenantTx(pool, { tenantId: tB }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
           VALUES ($1, $2, $3, $4, 'Tenant B Booking', 'STEWARD', 4, now() + interval '2 days', now() + interval '2 days 4 hours', 'OPEN')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tB, bookingB, uBuyerB, propB]
        );
      });

      const login = async (email: string) => {
        const r = await jsonReq(baseUrl, 'POST', '/api/v1/auth/login', { body: { email, password: pw } });
        assert.equal(r.status, 200);
        assert.equal(typeof r.json.token, 'string');
        return r.json.token as string;
      };

      const adminATok = await login('wavem-admin-a@atithi.test');
      const agencyATok = await login('wavem-agency-a@atithi.test');
      const adminBTok = await login('wavem-admin-b@atithi.test');

      // 1. O-01 tenant-summary
      const r1 = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/admin/tenant-summary', { token: adminATok });
      assert.equal(r1.status, 200);
      assert.equal(r1.json.data.source, 'PG16_LIVE');
      assert.deepEqual(r1.json.data.usersByRole, { buyer: 1, agency: 2, worker: 1, admin: 2 });
      assert.equal(r1.json.data.bookingsCount, 1);
      assert.equal(r1.json.data.activeCitiesCount, 1);
      assert.equal(r1.json.data.cityLaunchCount, 2);

      // 2. A-01 compliance-vault: ADMIN sees all 4, AGENCY A sees only own 3, IST dynamic state, cursor pagination
      const r2Admin = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/agency/compliance-vault?limit=2', { token: adminATok });
      assert.equal(r2Admin.status, 200);
      assert.equal(r2Admin.json.data.note, COMPLIANCE_VAULT_NOTE);
      assert.equal(r2Admin.json.data.items.length, 2);
      assert.ok(r2Admin.json.data.nextCursor);
      const r2AdminP2 = await jsonReq(
        baseUrl,
        'GET',
        `/api/v1/readiness-views/agency/compliance-vault?limit=2&cursor=${encodeURIComponent(r2Admin.json.data.nextCursor)}`,
        { token: adminATok }
      );
      assert.equal(r2AdminP2.status, 200);
      assert.equal(r2AdminP2.json.data.items.length, 2);
      assert.equal(r2AdminP2.json.data.nextCursor, null);

      const allAdminDocs = [...r2Admin.json.data.items, ...r2AdminP2.json.data.items];
      const byDocId = new Map(allAdminDocs.map((d: any) => [d.docId, d]));
      assert.equal(byDocId.get(docValid).istStatus, 'VALID');
      assert.equal(byDocId.get(docSoon).istStatus, 'EXPIRING_SOON');
      assert.equal(byDocId.get(docExpired).istStatus, 'EXPIRED');
      assert.equal(byDocId.get(docOtherAgency).istStatus, 'VALID');

      const r2Agency = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/agency/compliance-vault', { token: agencyATok });
      assert.equal(r2Agency.status, 200);
      assert.equal(r2Agency.json.data.items.length, 3);
      assert.ok(r2Agency.json.data.items.every((d: any) => d.agencyUserId === uAgencyA));

      // 3. C4 standby-bench: ADMIN sees all 3, AGENCY A sees only own 2, cursor pagination via updated_at::text
      const r3Admin = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/agency/standby-bench?limit=2', { token: adminATok });
      assert.equal(r3Admin.status, 200);
      assert.deepEqual(r3Admin.json.data.counts, { ready: 1, assigned: 1, unavailable: 1, activeClaimed: 2 });
      assert.equal(r3Admin.json.data.items.length, 2);
      assert.ok(r3Admin.json.data.nextCursor);
      const r3AdminP2 = await jsonReq(
        baseUrl,
        'GET',
        `/api/v1/readiness-views/agency/standby-bench?limit=2&cursor=${encodeURIComponent(r3Admin.json.data.nextCursor)}`,
        { token: adminATok }
      );
      assert.equal(r3AdminP2.status, 200);
      assert.equal(r3AdminP2.json.data.items.length, 1);
      assert.equal(r3AdminP2.json.data.nextCursor, null);

      const r3Agency = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/agency/standby-bench', { token: agencyATok });
      assert.equal(r3Agency.status, 200);
      assert.deepEqual(r3Agency.json.data.counts, { ready: 1, assigned: 1, unavailable: 0, activeClaimed: 1 });
      assert.equal(r3Agency.json.data.items.length, 2);
      assert.ok(r3Agency.json.data.items.every((i: any) => i.ownerAgencyId === uAgencyA));

      // 4. E-10 monthly-close
      const r4 = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/admin/monthly-close', { token: adminATok });
      assert.equal(r4.status, 200);
      assert.equal(r4.json.data.note, MONTHLY_CLOSE_NOTE);
      assert.deepEqual(r4.json.data.gstInvoices, {
        count: 1,
        taxablePaise: 200000,
        gstPaise: 36000,
        totalPaise: 236000,
        minFy: '26-27',
        maxFy: '26-27',
      });
      assert.deepEqual(r4.json.data.gstAdjustmentNotes, { total: 2, creditNotes: 1, debitNotes: 1 });
      assert.deepEqual(r4.json.data.financeShiftCloses, { submitted: 1, financeApproved: 1, disputed: 1 });
      assert.deepEqual(r4.json.data.policyApprovals, { approved: 1, rejected: 1 });

      // 5. M1 marketplace-gates
      const r5 = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/admin/marketplace-gates', { token: adminATok });
      assert.equal(r5.status, 200);
      assert.equal(r5.json.data.verifiedAgencyDocsCount, 2); // valid + expiring soon (non-expired VERIFIED)
      assert.equal(r5.json.data.expiredAgencyDocsCount, 1);
      assert.equal(r5.json.data.activeAssignmentsCount, 1);
      assert.equal(r5.json.data.approvedPoliciesCount, 1);
      assert.equal(r5.json.data.pilotEnabledCitiesCount, 1);

      // 6. M4 eco-compliance
      const r6 = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/admin/eco-compliance', { token: adminATok });
      assert.equal(r6.status, 200);
      assert.equal(r6.json.data.workerFeeInvariant, 'DB_ENFORCED_ZERO');
      assert.equal(r6.json.data.noSelfReferralCheck, 'DB_ENFORCED');
      assert.equal(r6.json.data.closedSystemCreditsOnly, true);
      assert.equal(r6.json.data.caLegalOpinionStatus, 'PENDING_EXTERNAL');
      assert.equal(r6.json.data.disputeCount, 1);
      assert.equal(r6.json.data.invoiceCount, 1);

      // Cross-tenant RLS isolation (Tenant B sees only its own admin/buyer/booking)
      const r1B = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/admin/tenant-summary', { token: adminBTok });
      assert.equal(r1B.status, 200);
      assert.deepEqual(r1B.json.data.usersByRole, { buyer: 1, agency: 0, worker: 0, admin: 1 });
      assert.equal(r1B.json.data.bookingsCount, 1);
      assert.equal(r1B.json.data.activeCitiesCount, 0);

      const r4B = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/admin/monthly-close', { token: adminBTok });
      assert.equal(r4B.status, 200);
      assert.equal(r4B.json.data.gstInvoices.count, 0);
      assert.equal(r4B.json.data.gstAdjustmentNotes.total, 0);

      const r6B = await jsonReq(baseUrl, 'GET', '/api/v1/readiness-views/admin/eco-compliance', { token: adminBTok });
      assert.equal(r6B.status, 200);
      assert.equal(r6B.json.data.disputeCount, 0);
      assert.equal(r6B.json.data.invoiceCount, 0);
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
