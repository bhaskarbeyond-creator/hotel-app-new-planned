/**
 * AtithiOps V14.63 — Wave L Read-Only Ops Views Tests (`server/waveL.test.ts`)
 *
 * Offline tests run unconditionally (401 unauth, 405 non-GET, 403 role matrix across
 * all 6 endpoints, 503 no-DB, 503 DB_ROLE_UNSAFE).
 * Live PG16 tests run whenever `DATABASE_URL` is set using real PostgreSQL-backed
 * product sessions and forced RLS. EVERY UUID literal is strictly hex RFC 4122.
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
  EXTERNAL_GATES_PENDING,
  STATUTORY_REGISTER_DISCLAIMER,
  WAVE_L_DB_ROLE_CACHE_TTL_MS,
  clearWaveLRestrictedDbRoleCacheForPool,
  handleWaveLRequest,
} from './waveLApi';

const TEST_SESSION_SECRET = 'wave-l-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-l-test-product-secret-fedcba9876543210';

const TENANT_A = 'c0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'c0000000-0000-4000-8000-000000000001';
const BUYER_A = 'c0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'c0000000-0000-4000-8000-000000000003';
const WORKER_A = 'c0000000-0000-4000-8000-000000000004';

const ADMIN_ONLY_ENDPOINTS = [
  '/api/v1/ops-views/admin/live-roster',
  '/api/v1/ops-views/admin/fraud-monitor',
  '/api/v1/ops-views/admin/statutory-register',
  '/api/v1/ops-views/admin/preprod-gates',
] as const;

const BUYER_OR_ADMIN = ['/api/v1/ops-views/buyer/event-quotes'] as const;
const AGENCY_OR_ADMIN = ['/api/v1/ops-views/agency/attendance-alerts'] as const;
const ALL_ENDPOINTS = [...ADMIN_ONLY_ENDPOINTS, ...BUYER_OR_ADMIN, ...AGENCY_OR_ADMIN] as const;

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-l-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@wavel.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@wavel.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@wavel.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@wavel.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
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

test('Wave L auth (401), read-only 405, role isolation matrix (403) & no-DB (503)', async () => {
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

    for (const ep of ADMIN_ONLY_ENDPOINTS) {
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: buyerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: agencyTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: workerTok })).status, 403);
    }
    for (const ep of BUYER_OR_ADMIN) {
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: agencyTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: workerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: buyerTok })).status, 503);
    }
    for (const ep of AGENCY_OR_ADMIN) {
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

test('Wave L 60s TTL restricted DB role guard rejects superuser with 503 DB_ROLE_UNSAFE', async () => {
  assert.equal(WAVE_L_DB_ROLE_CACHE_TTL_MS, 60_000);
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
      if (sql.includes('pg_roles')) return { rows: [{ rolsuper: unsafe, rolbypassrls: false }] };
      return { rows: [] };
    },
    connect: async () => ({
      query: async () => ({ rows: [{ cnt: 0 }] }),
      release: () => {},
    }),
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
    await handleWaveLRequest(req, res, { pool: mockPool, productApiCtx });
    return { status: statusCode, json: JSON.parse(rawBody || '{}') };
  };

  const blocked = await call('/api/v1/ops-views/admin/fraud-monitor');
  assert.equal(blocked.status, 503);
  assert.equal(blocked.json.code, 'DB_ROLE_UNSAFE');

  unsafe = false;
  clearWaveLRestrictedDbRoleCacheForPool(mockPool);
  const ok = await call('/api/v1/ops-views/admin/fraud-monitor');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.source, 'PG16_LIVE');
  assert.equal(ok.json.data.selfReferralBlockedCheck, 'DB_ENFORCED');
  assert.equal(ok.json.data.workerFeeInvariant, 'DB_ENFORCED_ZERO');
});

test(
  'Live PG16 Wave L: exact counts, quote total math & cross-tenant RLS isolation across all 6 endpoints',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const pgRepo = createPgProductRepository(pool);
    const { server, baseUrl } = await startServer(pgRepo, pool);

    const tA = 'c1111111-9999-4999-8999-9999999999a1';
    const tB = 'c1111111-9999-4999-8999-9999999999b2';
    const propA = 'c2222222-9999-4999-8999-999999999901';
    const uAdminA = 'c3333333-9999-4999-8999-9999999999a1';
    const uAdminA2 = 'c3333333-9999-4999-8999-9999999999a5';
    const uBuyerA = 'c3333333-9999-4999-8999-9999999999a2';
    const uAgencyA = 'c3333333-9999-4999-8999-9999999999a3';
    const uWorkerA = 'c3333333-9999-4999-8999-9999999999a4';
    const uAdminB = 'c3333333-9999-4999-8999-9999999999b1';
    const bookingA = 'c4444444-9999-4999-8999-9999999999a1';
    const pw = 'WaveL-PG16-Test-Pass!';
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
            [tenantId, id, email, role, `WaveL ${role}`, propertyId, pwHash]
          )
        );
      };

      await seedUser(tA, uAdminA, 'wavel-admin-a@atithi.test', 'ADMIN');
      await seedUser(tA, uAdminA2, 'wavel-admin-a2@atithi.test', 'ADMIN');
      await seedUser(tA, uBuyerA, 'wavel-buyer-a@atithi.test', 'BUYER', propA);
      await seedUser(tA, uAgencyA, 'wavel-agency-a@atithi.test', 'AGENCY');
      await seedUser(tA, uWorkerA, 'wavel-worker-a@atithi.test', 'WORKER');
      await seedUser(tB, uAdminB, 'wavel-admin-b@atithi.test', 'ADMIN');

      await withTenantTx(pool, { tenantId: tA }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
           VALUES ($1, $2, $3, $4, 'Summit Banquet', 'STEWARD', 6, now() + interval '1 day', now() + interval '1 day 6 hours', 'OPEN')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, bookingA, uBuyerA, propA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.worker_shift_assignments (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
           VALUES ('c5555555-9999-4999-8999-9999999999a1', $1, $2, $3, $4, now() + interval '1 day', now() + interval '1 day 6 hours', 'CONFIRMED')
           ON CONFLICT (id) DO NOTHING`,
          [tA, bookingA, uAgencyA, uWorkerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.shift_alerts (tenant_id, id, worker_user_id, shift_ref, alert_type, eta_minutes, status)
           VALUES ($1, 'c6666666-9999-4999-8999-9999999999a1', $2, $3, 'RUNNING_LATE', 20, 'OPEN')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, uWorkerA, bookingA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.shift_quotes (id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status)
           VALUES ('c7777777-9999-4999-8999-9999999999a1', $1, $2, $3, 80000, 6, 'SENT')
           ON CONFLICT (id) DO NOTHING`,
          [tA, bookingA, uAgencyA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.dispute_cases (id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status, claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee, summary, sla_due_at)
           VALUES ('c8888888-9999-4999-8999-9999999999a1', $1, $2, $3, 'QUALITY', 'OPEN', 0, 0, true, 'Disqualified check', now() + interval '72 hours')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, bookingA, uAdminA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.worker_grievances (id, tenant_id, worker_user_id, category, severity, status, summary, sla_due_at)
           VALUES ('c9999999-9999-4999-8999-9999999999a1', $1, $2, 'SAFETY', 'CRITICAL', 'OPEN', 'Urgent gate safety issue', now() + interval '4 hours')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, uWorkerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.worker_kyc_docs (tenant_id, id, worker_user_id, doc_type, last4_masked, expiry_date, status)
           VALUES ($1, 'ca111111-9999-4999-8999-9999999999a1', $2, 'AADHAAR', '1234', '2020-01-01', 'EXPIRED')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, uWorkerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.notification_outbox (tenant_id, recipient_user_id, template_key, purpose, locale, idempotency_key, status, attempts, max_attempts)
           VALUES ($1, $2, 'shift.warn', 'SHIFT_WARN', 'en', 'wl-fail-1', 'FAILED', 3, 3)
           ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
          [tA, uWorkerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.gst_invoices (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, sac_code, gst_rate_bps, issue_date)
           VALUES ('cb111111-9999-4999-8999-9999999999a1', $1, $2, $3, '26-27', 'WL2627-0001', 100000, 18000, 118000, '998513', 1800, '2026-12-20')
           ON CONFLICT (tenant_id, invoice_number) DO NOTHING`,
          [tA, bookingA, uBuyerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.dpdp_consents (tenant_id, id, user_id, purpose, granted, request_type, locale, policy_version)
           VALUES ($1, 'cc111111-9999-4999-8999-9999999999a1', $2, 'shift_roster', true, 'CONSENT', 'en', 'v1.0')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, uWorkerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.dpdp_requests (id, tenant_id, requester_user_id, request_kind, status, legal_hold, reason_note)
           VALUES ('cd111111-9999-4999-8999-9999999999a1', $1, $2, 'ERASURE', 'BLOCKED_LEGAL_HOLD', true, 'Pending audit hold')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, uWorkerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.posh_acknowledgements (id, tenant_id, worker_user_id, policy_version, ack_sha256, locale)
           VALUES ('ce111111-9999-4999-8999-9999999999a1', $1, $2, 'posh-v1', repeat('d', 64), 'en')
           ON CONFLICT (id) DO NOTHING`,
          [tA, uWorkerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.city_launch_configs (tenant_id, city_code, city_name, launch_enabled, pilot_tier, updated_by_user_id)
           VALUES ($1, 'VTZ', 'Visakhapatnam', true, 'PILOT_ONLY', $2),
                  ($1, 'HYD', 'Hyderabad', false, 'DARK', $2)
           ON CONFLICT (tenant_id, city_code) DO NOTHING`,
          [tA, uAdminA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.policy_approvals (tenant_id, policy_key, version, policy_sha256, maker_user_id, checker_user_id, decision, effective_date)
           VALUES ($1, 'pilot_terms', 2, repeat('e', 64), $2, $3, 'APPROVED', '2026-12-01')
           ON CONFLICT (tenant_id, policy_key, version) DO NOTHING`,
          [tA, uAdminA, uAdminA2]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.ops_resource_records (id, tenant_id, resource_key, screen_id, owner_user_id, title, record_status, priority)
           VALUES ('cf111111-9999-4999-8999-9999999999a1', $1, 'backup-restore-drill-log', 'J1', $2, 'PG16 drill verified', 'ACTIVE', 'HIGH')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, uAdminA]
        );
      });

      const login = async (email: string) => {
        const r = await jsonReq(baseUrl, 'POST', '/api/v1/auth/login', { body: { email, password: pw } });
        assert.equal(r.status, 200);
        assert.equal(typeof r.json.token, 'string');
        return r.json.token as string;
      };

      const adminATok = await login('wavel-admin-a@atithi.test');
      const buyerATok = await login('wavel-buyer-a@atithi.test');
      const agencyATok = await login('wavel-agency-a@atithi.test');
      const adminBTok = await login('wavel-admin-b@atithi.test');

      // 1. O-02 live roster
      const r1 = await jsonReq(baseUrl, 'GET', '/api/v1/ops-views/admin/live-roster', { token: adminATok });
      assert.equal(r1.status, 200);
      assert.equal(r1.json.data.source, 'PG16_LIVE');
      assert.equal(r1.json.data.totalOpenShiftAlertsCount, 1);
      assert.equal(r1.json.data.items.length, 1);
      assert.equal(r1.json.data.items[0].openShiftAlertsCount, 1);

      // 2. O-04 fraud monitor
      const r2 = await jsonReq(baseUrl, 'GET', '/api/v1/ops-views/admin/fraud-monitor', { token: adminATok });
      assert.equal(r2.status, 200);
      assert.equal(r2.json.data.disqualifiedDisputesCount, 1);
      assert.equal(r2.json.data.openCriticalGrievancesCount, 1);
      assert.equal(r2.json.data.expiredKycDocsCount, 1);
      assert.equal(r2.json.data.failedOutboxCount, 1);
      assert.equal(r2.json.data.selfReferralBlockedCheck, 'DB_ENFORCED');
      assert.equal(r2.json.data.workerFeeInvariant, 'DB_ENFORCED_ZERO');

      // 3. B9 event quotes
      const r3 = await jsonReq(baseUrl, 'GET', '/api/v1/ops-views/buyer/event-quotes', { token: buyerATok });
      assert.equal(r3.status, 200);
      assert.equal(r3.json.data.items.length, 1);
      assert.equal(r3.json.data.items[0].estimatedTotalPaise, 480000); // 80000 * 6

      // 4. C5 agency attendance alerts
      const r4 = await jsonReq(baseUrl, 'GET', '/api/v1/ops-views/agency/attendance-alerts', { token: agencyATok });
      assert.equal(r4.status, 200);
      assert.equal(r4.json.data.items.length, 1);
      assert.equal(r4.json.data.items[0].etaMinutes, 20);

      // 5. L3 statutory register
      const r5 = await jsonReq(baseUrl, 'GET', '/api/v1/ops-views/admin/statutory-register', { token: adminATok });
      assert.equal(r5.status, 200);
      assert.equal(r5.json.data.disclaimer, STATUTORY_REGISTER_DISCLAIMER);
      assert.equal(r5.json.data.gstInvoicesCount, 1);
      assert.equal(r5.json.data.gstFyRange.minFy, '26-27');
      assert.equal(r5.json.data.dpdpConsentsCount, 1);
      assert.equal(r5.json.data.dpdpLegalHoldCount, 1);
      assert.equal(r5.json.data.poshAcknowledgementsCount, 1);
      assert.equal(r5.json.data.approvedPolicies[0].latestApprovedVersion, 2);

      // 6. J2 preprod gates
      const r6 = await jsonReq(baseUrl, 'GET', '/api/v1/ops-views/admin/preprod-gates', { token: adminATok });
      assert.equal(r6.status, 200);
      assert.equal(r6.json.data.cityLaunchCounts.darkCount, 1);
      assert.equal(r6.json.data.cityLaunchCounts.pilotOnlyCount, 1);
      assert.equal(r6.json.data.policyApprovalsCount, 1);
      assert.equal(r6.json.data.opsRecordsTotalCount, 1);
      assert.deepEqual(r6.json.data.externalGatesPending, [...EXTERNAL_GATES_PENDING]);

      // Cross-tenant RLS isolation
      const r2B = await jsonReq(baseUrl, 'GET', '/api/v1/ops-views/admin/fraud-monitor', { token: adminBTok });
      assert.equal(r2B.status, 200);
      assert.equal(r2B.json.data.disqualifiedDisputesCount, 0);
      assert.equal(r2B.json.data.openCriticalGrievancesCount, 0);
      const r6B = await jsonReq(baseUrl, 'GET', '/api/v1/ops-views/admin/preprod-gates', { token: adminBTok });
      assert.equal(r6B.status, 200);
      assert.equal(r6B.json.data.opsRecordsTotalCount, 0);
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
