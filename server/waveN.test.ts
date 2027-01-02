/**
 * AtithiOps V14.65 — Wave N Read-Only Final Views Tests (`server/waveN.test.ts`)
 *
 * Offline tests run unconditionally (401 unauth, 405 non-GET, 403 role matrix across
 * all 6 endpoints, 404 unknown subpath, 400 INVALID_CURSOR, 503 no-DB,
 * 503 DB_ROLE_UNSAFE, strict hex UUID self-check).
 * Live PG16 tests run whenever `DATABASE_URL` is set using real PostgreSQL-backed
 * product sessions, forced RLS, agency own-only isolation on C7, exact integer paise
 * math, and all 5 deterministic 3-way match states.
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
  AGENCY_PAYOUT_LEDGER_NOTE,
  HANDOVER_MANIFEST_NOTE,
  UTR_RECON_NOTE,
  WAVE_N_DB_ROLE_CACHE_TTL_MS,
  clearWaveNRestrictedDbRoleCacheForPool,
  handleWaveNRequest,
} from './waveNApi';

const TEST_SESSION_SECRET = 'wave-n-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-n-test-product-secret-fedcba9876543210';

const HEX_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TENANT_A = 'e0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'e0000000-0000-4000-8000-000000000001';
const BUYER_A = 'e0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'e0000000-0000-4000-8000-000000000003';
const WORKER_A = 'e0000000-0000-4000-8000-000000000004';

const ALL_STATIC_TEST_UUIDS = [TENANT_A, ADMIN_A, BUYER_A, AGENCY_A, WORKER_A] as const;

const ADMIN_ONLY_ENDPOINTS = [
  '/api/v1/final-views/admin/handover-manifest',
  '/api/v1/final-views/admin/commercial-solver',
  '/api/v1/final-views/admin/utr-reconciliation',
  '/api/v1/final-views/admin/three-way-match',
  '/api/v1/final-views/admin/batch-readiness',
] as const;

const AGENCY_OR_ADMIN_ENDPOINTS = [
  '/api/v1/final-views/agency/payout-ledger',
] as const;

const ALL_ENDPOINTS = [...ADMIN_ONLY_ENDPOINTS, ...AGENCY_OR_ADMIN_ENDPOINTS] as const;

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-n-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@waven.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@waven.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@waven.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@waven.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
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

test('Wave N auth (401), read-only 405, role matrix (403), 404 & no-DB (503)', async () => {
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

    const unknown = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/admin/unknown-route', {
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

test('Wave N 60s TTL restricted DB role guard (503 DB_ROLE_UNSAFE) & invalid cursor (400)', async () => {
  assert.equal(WAVE_N_DB_ROLE_CACHE_TTL_MS, 60_000);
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
        rows: [{ approved_cnt: 0, approved_headcount_total: 0, submitted_cnt: 0, disputed_cnt: 0 }],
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
    await handleWaveNRequest(req, res, { pool: mockPool, productApiCtx });
    return { status: statusCode, json: JSON.parse(rawBody || '{}') };
  };

  const blocked = await call('/api/v1/final-views/admin/batch-readiness');
  assert.equal(blocked.status, 503);
  assert.equal(blocked.json.code, 'DB_ROLE_UNSAFE');

  unsafe = false;
  clearWaveNRestrictedDbRoleCacheForPool(mockPool);
  const ok = await call('/api/v1/final-views/admin/batch-readiness');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.source, 'PG16_LIVE');
  assert.equal(ok.json.data.executionStatus, 'PENDING_EXTERNAL_RAZORPAYX');

  const badLedgerCursor = await call(
    '/api/v1/final-views/agency/payout-ledger?cursor=bad-cursor-value'
  );
  assert.equal(badLedgerCursor.status, 400);
  assert.equal(badLedgerCursor.json.code, 'INVALID_CURSOR');

  const badMatchCursor = await call(
    '/api/v1/final-views/admin/three-way-match?cursor=%%%invalid%%%'
  );
  assert.equal(badMatchCursor.status, 400);
  assert.equal(badMatchCursor.json.code, 'INVALID_CURSOR');
});

test(
  'Live PG16 Wave N: manifest counts, C7 agency isolation, integer paise math, all 5 three-way match states & cross-tenant RLS',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const pgRepo = createPgProductRepository(pool);
    const { server, baseUrl } = await startServer(pgRepo, pool);

    const tA = 'e1111111-9999-4999-8999-9999999999a1';
    const tB = 'e1111111-9999-4999-8999-9999999999b2';
    const propA = 'e2222222-9999-4999-8999-999999999901';
    const propB = 'e2222222-9999-4999-8999-999999999902';

    const uAdminA = 'e3333333-9999-4999-8999-9999999999a1';
    const uAdminA2 = 'e3333333-9999-4999-8999-9999999999a6';
    const uBuyerA = 'e3333333-9999-4999-8999-9999999999a2';
    const uAgencyA = 'e3333333-9999-4999-8999-9999999999a3';
    const uAgencyA2 = 'e3333333-9999-4999-8999-9999999999a5';
    const uAdminB = 'e3333333-9999-4999-8999-9999999999b1';
    const uBuyerB = 'e3333333-9999-4999-8999-9999999999b2';

    // 5 bookings covering EVERY 3-way match status in Tenant A
    const bkMatched = 'e4444444-9999-4999-8999-999999999901';
    const bkNoQuote = 'e4444444-9999-4999-8999-999999999902';
    const bkNoClose = 'e4444444-9999-4999-8999-999999999903';
    const bkNoInv = 'e4444444-9999-4999-8999-999999999904';
    const bkVariance = 'e4444444-9999-4999-8999-999999999905';
    const bkSubmittedMatch = 'e4444444-9999-4999-8999-999999999906';
    const bkDisputedMatch = 'e4444444-9999-4999-8999-999999999907';
    const bkTenantB = 'e4444444-9999-4999-8999-9999999999b1';

    const qMatched = 'e5555555-9999-4999-8999-999999999901';
    const qNoClose = 'e5555555-9999-4999-8999-999999999903';
    const qNoInv = 'e5555555-9999-4999-8999-999999999904';
    const qVariance = 'e5555555-9999-4999-8999-999999999905';
    const qDeclined = 'e5555555-9999-4999-8999-999999999906';
    const qSubmittedMatch = 'e5555555-9999-4999-8999-999999999907';
    const qDisputedMatch = 'e5555555-9999-4999-8999-999999999908';

    const fscMatched = 'e6666666-9999-4999-8999-999999999901';
    const fscNoInv = 'e6666666-9999-4999-8999-999999999904';
    const fscVariance = 'e6666666-9999-4999-8999-999999999905';
    const fscSubmittedMatch = 'e6666666-9999-4999-8999-999999999906';
    const fscDisputedMatch = 'e6666666-9999-4999-8999-999999999907';

    const invMatched = 'e7777777-9999-4999-8999-999999999901';
    const invVariance = 'e7777777-9999-4999-8999-999999999905';
    const invSubmittedMatch = 'e7777777-9999-4999-8999-999999999906';
    const invDisputedMatch = 'e7777777-9999-4999-8999-999999999907';

    const disputeA = 'e8888888-9999-4999-8999-999999999901';
    const opsA = 'e9999999-9999-4999-8999-999999999901';

    for (const id of [
      tA, tB, propA, propB, uAdminA, uAdminA2, uBuyerA, uAgencyA, uAgencyA2,
      uAdminB, uBuyerB, bkMatched, bkNoQuote, bkNoClose, bkNoInv, bkVariance,
      bkSubmittedMatch, bkDisputedMatch, bkTenantB,
      qMatched, qNoClose, qNoInv, qVariance, qDeclined, qSubmittedMatch, qDisputedMatch,
      fscMatched, fscNoInv, fscVariance, fscSubmittedMatch, fscDisputedMatch,
      invMatched, invVariance, invSubmittedMatch, invDisputedMatch, disputeA, opsA,
    ]) {
      assert.match(id, HEX_UUID_RE, `Expected strict hex UUID: ${id}`);
    }

    const pw = 'WaveN-PG16-Test-Pass!';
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
            [tenantId, id, email, role, `WaveN ${role}`, propertyId, pwHash]
          )
        );
      };

      await seedUser(tA, uAdminA, 'waven-admin-a@atithi.test', 'ADMIN');
      await seedUser(tA, uAdminA2, 'waven-admin-a2@atithi.test', 'ADMIN');
      await seedUser(tA, uBuyerA, 'waven-buyer-a@atithi.test', 'BUYER', propA);
      await seedUser(tA, uAgencyA, 'waven-agency-a@atithi.test', 'AGENCY');
      await seedUser(tA, uAgencyA2, 'waven-agency-a2@atithi.test', 'AGENCY');
      await seedUser(tB, uAdminB, 'waven-admin-b@atithi.test', 'ADMIN');
      await seedUser(tB, uBuyerB, 'waven-buyer-b@atithi.test', 'BUYER', propB);

      await withTenantTx(pool, { tenantId: tA }, async (c) => {
        // 7 bookings spanning all 5 3-way match states + SUBMITTED/DISPUTED matching-headcount guards
        await c.query(
          `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status, created_at)
           VALUES ($1, $2, $9, $10, 'Matched Banquet', 'STEWARD', 10, now() + interval '1 day', now() + interval '1 day 6 hours', 'CLOSED', '2026-12-20T01:00:00.100001Z'),
                  ($1, $3, $9, $10, 'Missing Quote Event', 'STEWARD', 5, now() + interval '1 day', now() + interval '1 day 6 hours', 'OPEN', '2026-12-20T02:00:00.200002Z'),
                  ($1, $4, $9, $10, 'Missing Close Event', 'RUNNER', 4, now() + interval '1 day', now() + interval '1 day 6 hours', 'ALLOCATED', '2026-12-20T03:00:00.300003Z'),
                  ($1, $5, $9, $10, 'Missing Invoice Event', 'CHEF', 6, now() + interval '1 day', now() + interval '1 day 6 hours', 'RECONCILING', '2026-12-20T04:00:00.400004Z'),
                  ($1, $6, $9, $10, 'Variance Gala', 'STEWARD', 8, now() + interval '1 day', now() + interval '1 day 6 hours', 'CLOSED', '2026-12-20T05:00:00.500005Z'),
                  ($1, $7, $9, $10, 'Submitted Close Guard Event', 'RUNNER', 4, now() + interval '1 day', now() + interval '1 day 6 hours', 'RECONCILING', '2026-12-20T06:00:00.600006Z'),
                  ($1, $8, $9, $10, 'Disputed Close Guard Event', 'RUNNER', 4, now() + interval '1 day', now() + interval '1 day 6 hours', 'RECONCILING', '2026-12-20T07:00:00.700007Z')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, bkMatched, bkNoQuote, bkNoClose, bkNoInv, bkVariance, bkSubmittedMatch, bkDisputedMatch, uBuyerA, propA]
        );

        // Accepted quotes: Agency A owns 4 (matched, noClose, noInv, submittedMatch), Agency A2 owns 2 (variance, disputedMatch)
        // Plus 1 DECLINED quote (must be excluded from payout-ledger & commercial-solver!)
        await c.query(
          `INSERT INTO atithi_product_v1.shift_quotes (id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status, created_at)
           VALUES ($1, $8, $9, $15, 100000, 10, 'ACCEPTED', '2026-12-21T01:00:00.100001Z'),
                  ($2, $8, $10, $15, 50000, 4, 'ACCEPTED', '2026-12-21T02:00:00.200002Z'),
                  ($3, $8, $11, $15, 80000, 6, 'ACCEPTED', '2026-12-21T03:00:00.300003Z'),
                  ($4, $8, $12, $16, 90000, 8, 'ACCEPTED', '2026-12-21T04:00:00.400004Z'),
                  ($5, $8, $9, $16, 70000, 10, 'DECLINED', '2026-12-21T05:00:00.500005Z'),
                  ($6, $8, $13, $15, 50000, 4, 'ACCEPTED', '2026-12-21T06:00:00.600006Z'),
                  ($7, $8, $14, $16, 50000, 4, 'ACCEPTED', '2026-12-21T07:00:00.700007Z')
           ON CONFLICT (id) DO NOTHING`,
          [qMatched, qNoClose, qNoInv, qVariance, qDeclined, qSubmittedMatch, qDisputedMatch, tA, bkMatched, bkNoClose, bkNoInv, bkVariance, bkSubmittedMatch, bkDisputedMatch, uAgencyA, uAgencyA2]
        );

        // Finance shift closes:
        // - Matched (10, FINANCE_APPROVED) -> MATCHED
        // - NoInv (6, FINANCE_APPROVED) -> MISSING_INVOICE
        // - Variance (6 vs 8, FINANCE_APPROVED) -> HEADCOUNT_VARIANCE
        // - SubmittedMatch (4 vs 4, SUBMITTED) -> MISSING_CLOSE (must NEVER match without FINANCE_APPROVED)
        // - DisputedMatch (4 vs 4, DISPUTED) -> MISSING_CLOSE (must NEVER match without FINANCE_APPROVED)
        await c.query(
          `INSERT INTO atithi_product_v1.finance_shift_closes (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status, notes)
           VALUES ($1, $6, $7, $12, 'ADMIN', 10, 'FINANCE_APPROVED', 'Matched approved'),
                  ($2, $6, $8, $12, 'ADMIN', 6, 'FINANCE_APPROVED', 'Approved awaiting invoice'),
                  ($3, $6, $9, $12, 'ADMIN', 6, 'FINANCE_APPROVED', 'Short 2 seats approved'),
                  ($4, $6, $10, $13, 'BUYER', 4, 'SUBMITTED', 'Matching headcount but SUBMITTED only'),
                  ($5, $6, $11, $13, 'BUYER', 4, 'DISPUTED', 'Matching headcount but DISPUTED')
           ON CONFLICT (id) DO NOTHING`,
          [fscMatched, fscNoInv, fscVariance, fscSubmittedMatch, fscDisputedMatch, tA, bkMatched, bkNoInv, bkVariance, bkSubmittedMatch, bkDisputedMatch, uAdminA, uBuyerA]
        );

        // GST invoices: Matched (1180000), Variance (637200), SubmittedMatch (236000), DisputedMatch (236000)
        await c.query(
          `INSERT INTO atithi_product_v1.gst_invoices (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, sac_code, gst_rate_bps, issue_date)
           VALUES ($1, $5, $6, $10, '26-27', 'WN2627-0001', 1000000, 180000, 1180000, '998513', 1800, '2026-12-22'),
                  ($2, $5, $7, $10, '26-27', 'WN2627-0002', 540000, 97200, 637200, '998513', 1800, '2026-12-22'),
                  ($3, $5, $8, $10, '26-27', 'WN2627-0003', 200000, 36000, 236000, '998513', 1800, '2026-12-22'),
                  ($4, $5, $9, $10, '26-27', 'WN2627-0004', 200000, 36000, 236000, '998513', 1800, '2026-12-22')
           ON CONFLICT (tenant_id, invoice_number) DO NOTHING`,
          [invMatched, invVariance, invSubmittedMatch, invDisputedMatch, tA, bkMatched, bkVariance, bkSubmittedMatch, bkDisputedMatch, uBuyerA]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.city_launch_configs (tenant_id, city_code, city_name, launch_enabled, pilot_tier, updated_by_user_id)
           VALUES ($1, 'HYD', 'Hyderabad', true, 'PILOT_ONLY', $2)
           ON CONFLICT (tenant_id, city_code) DO NOTHING`,
          [tA, uAdminA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.policy_approvals (tenant_id, policy_key, version, policy_sha256, maker_user_id, checker_user_id, decision, effective_date)
           VALUES ($1, 'wave_n_policy', 1, repeat('c', 64), $2, $3, 'APPROVED', '2026-12-01')
           ON CONFLICT (tenant_id, policy_key, version) DO NOTHING`,
          [tA, uAdminA, uAdminA2]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.dispute_cases (id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status, claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee, summary, sla_due_at)
           VALUES ($1, $2, $3, $4, 'QUALITY', 'OPEN', 10000, 0, false, 'Wave N dispute check', now() + interval '72 hours')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [disputeA, tA, bkVariance, uAdminA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.ops_resource_records (id, tenant_id, resource_key, screen_id, owner_user_id, title, record_status, priority)
           VALUES ($1, $2, 'backup-restore-drill-log', 'J1', $3, 'Wave N handover log', 'ACTIVE', 'NORMAL')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [opsA, tA, uAdminA]
        );
      });

      await withTenantTx(pool, { tenantId: tB }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
           VALUES ($1, $2, $3, $4, 'Tenant B Only Booking', 'STEWARD', 3, now() + interval '2 days', now() + interval '2 days 4 hours', 'OPEN')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tB, bkTenantB, uBuyerB, propB]
        );
      });

      const login = async (email: string) => {
        const r = await jsonReq(baseUrl, 'POST', '/api/v1/auth/login', { body: { email, password: pw } });
        assert.equal(r.status, 200);
        assert.equal(typeof r.json.token, 'string');
        return r.json.token as string;
      };

      const adminATok = await login('waven-admin-a@atithi.test');
      const agencyATok = await login('waven-agency-a@atithi.test');
      const adminBTok = await login('waven-admin-b@atithi.test');

      // 1. O-09 handover-manifest
      const r1 = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/admin/handover-manifest', { token: adminATok });
      assert.equal(r1.status, 200);
      assert.equal(r1.json.data.source, 'PG16_LIVE');
      assert.equal(r1.json.data.note, HANDOVER_MANIFEST_NOTE);
      assert.equal(r1.json.data.bookingsCount, 7);
      assert.equal(r1.json.data.invoicesCount, 4);
      assert.equal(r1.json.data.policiesApprovedCount, 1);
      assert.equal(r1.json.data.citiesCount, 1);
      assert.equal(r1.json.data.disputesCount, 1);
      assert.equal(r1.json.data.opsRecordsCount, 1);

      // 2. C7 agency payout-ledger: ADMIN sees all 6 accepted quotes, AGENCY A sees only own 4, cursor pagination works
      const r2Admin = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/agency/payout-ledger?limit=4', { token: adminATok });
      assert.equal(r2Admin.status, 200);
      assert.equal(r2Admin.json.data.note, AGENCY_PAYOUT_LEDGER_NOTE);
      assert.equal(r2Admin.json.data.items.length, 4);
      assert.ok(r2Admin.json.data.nextCursor);
      const r2AdminP2 = await jsonReq(
        baseUrl,
        'GET',
        `/api/v1/final-views/agency/payout-ledger?limit=4&cursor=${encodeURIComponent(r2Admin.json.data.nextCursor)}`,
        { token: adminATok }
      );
      assert.equal(r2AdminP2.status, 200);
      assert.equal(r2AdminP2.json.data.items.length, 2);
      assert.equal(r2AdminP2.json.data.nextCursor, null);

      const r2Agency = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/agency/payout-ledger', { token: agencyATok });
      assert.equal(r2Agency.status, 200);
      assert.equal(r2Agency.json.data.items.length, 4);
      assert.ok(r2Agency.json.data.items.every((i: any) => i.agencyUserId === uAgencyA));

      // 3. E-07 commercial-solver exact integer paise math
      // Accepted quotes: (100000*10) + (50000*4) + (80000*6) + (90000*8) + (50000*4) + (50000*4) = 2800000
      const r3 = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/admin/commercial-solver', { token: adminATok });
      assert.equal(r3.status, 200);
      assert.equal(r3.json.data.source, 'PG16_LIVE');
      assert.equal(r3.json.data.invoiceCount, 4);
      assert.equal(r3.json.data.acceptedQuotesCount, 6);
      assert.equal(r3.json.data.totalTaxablePaise, 1940000);
      assert.equal(r3.json.data.totalGstPaise, 349200);
      assert.equal(r3.json.data.totalBilledPaise, 2289200);
      assert.equal(r3.json.data.quotedTotalPaise, 2800000);
      assert.equal(r3.json.data.workerFeePaise, 0);

      // 4. E-08 utr-reconciliation
      const r4 = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/admin/utr-reconciliation', { token: adminATok });
      assert.equal(r4.status, 200);
      assert.equal(r4.json.data.note, UTR_RECON_NOTE);
      assert.equal(typeof r4.json.data.payoutOutboxAccessible, 'boolean');
      assert.deepEqual(r4.json.data.financeShiftCloses, { submitted: 1, financeApproved: 3, disputed: 1 });

      // 5. E3 three-way-match: verify all 5 deterministic statuses + SUBMITTED/DISPUTED guards + pagination
      const r5p1 = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/admin/three-way-match?limit=4', { token: adminATok });
      assert.equal(r5p1.status, 200);
      assert.equal(r5p1.json.data.items.length, 4);
      assert.ok(r5p1.json.data.nextCursor);
      const r5p2 = await jsonReq(
        baseUrl,
        'GET',
        `/api/v1/final-views/admin/three-way-match?limit=4&cursor=${encodeURIComponent(r5p1.json.data.nextCursor)}`,
        { token: adminATok }
      );
      assert.equal(r5p2.status, 200);
      assert.equal(r5p2.json.data.items.length, 3);
      assert.equal(r5p2.json.data.nextCursor, null);

      const byBookingId = new Map<string, any>(
        [...r5p1.json.data.items, ...r5p2.json.data.items].map((i: any) => [i.bookingId, i])
      );
      assert.equal(byBookingId.get(bkMatched).matchStatus, 'MATCHED');
      assert.equal(byBookingId.get(bkNoQuote).matchStatus, 'MISSING_QUOTE');
      assert.equal(byBookingId.get(bkNoClose).matchStatus, 'MISSING_CLOSE');
      assert.equal(byBookingId.get(bkNoInv).matchStatus, 'MISSING_INVOICE');
      assert.equal(byBookingId.get(bkVariance).matchStatus, 'HEADCOUNT_VARIANCE');
      assert.notEqual(byBookingId.get(bkSubmittedMatch).matchStatus, 'MATCHED');
      assert.equal(byBookingId.get(bkSubmittedMatch).matchStatus, 'MISSING_CLOSE');
      assert.notEqual(byBookingId.get(bkDisputedMatch).matchStatus, 'MATCHED');
      assert.equal(byBookingId.get(bkDisputedMatch).matchStatus, 'MISSING_CLOSE');

      // 6. E5 batch-readiness
      const r6 = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/admin/batch-readiness', { token: adminATok });
      assert.equal(r6.status, 200);
      assert.equal(r6.json.data.financeApprovedCount, 3);
      assert.equal(r6.json.data.financeApprovedHeadcountTotal, 22);
      assert.equal(r6.json.data.submittedPendingCount, 1);
      assert.equal(r6.json.data.disputedCount, 1);
      assert.equal(r6.json.data.executionStatus, 'PENDING_EXTERNAL_RAZORPAYX');

      // Cross-tenant RLS isolation (Tenant B sees only its own 1 booking, 0 invoices/quotes/closes)
      const r1B = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/admin/handover-manifest', { token: adminBTok });
      assert.equal(r1B.status, 200);
      assert.equal(r1B.json.data.bookingsCount, 1);
      assert.equal(r1B.json.data.invoicesCount, 0);
      assert.equal(r1B.json.data.disputesCount, 0);

      const r3B = await jsonReq(baseUrl, 'GET', '/api/v1/final-views/admin/commercial-solver', { token: adminBTok });
      assert.equal(r3B.status, 200);
      assert.equal(r3B.json.data.totalBilledPaise, 0);
      assert.equal(r3B.json.data.quotedTotalPaise, 0);
      assert.equal(r3B.json.data.workerFeePaise, 0);
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
