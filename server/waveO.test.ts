/**
 * AtithiOps V14.66 — Wave O Onboarding API Tests (`server/waveO.test.ts`)
 *
 * Offline tests run unconditionally:
 *   - Strict hex UUID self-check on every static UUID literal
 *   - Pure validator checks (taxRefMasked, ISO calendar date, PII/GPS blocker)
 *   - 401 unauth, 405 method guards, 404 unknown subpath
 *   - 403 role matrix + ADMIN-only VERIFIED/REJECTED status guard
 *   - 400 validation errors (raw GSTIN/PAN/Aadhaar, PII, bad ref, invalid date, bad locale)
 *   - 503 DATABASE_UNAVAILABLE & 503 DB_ROLE_UNSAFE (60s TTL cache)
 *
 * Live PG16 tests run whenever `DATABASE_URL` is set:
 *   - Onboarding profile create, 409 VERSION_CONFLICT, ADMIN VERIFIED transition & RLS
 *   - Venue coarse zone create, list cursor pagination, PATCH 409 VERSION_CONFLICT & RLS
 *   - Specialist licence create, dynamic IST expiry status, cursor pagination & RLS
 *   - Worker locale preference GET/PUT round-trip (`en` -> `te` -> `hi`) & RLS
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
  WAVE_O_DB_ROLE_CACHE_TTL_MS,
  clearWaveORestrictedDbRoleCacheForPool,
  containsWaveOPii,
  handleWaveORequest,
  isValidIsoCalendarDate,
  isValidTaxRefMasked,
} from './waveOApi';

const TEST_SESSION_SECRET = 'wave-o-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-o-test-product-secret-fedcba9876543210';

const HEX_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TENANT_A = 'f0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'f0000000-0000-4000-8000-000000000001';
const BUYER_A = 'f0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'f0000000-0000-4000-8000-000000000003';
const WORKER_A = 'f0000000-0000-4000-8000-000000000004';
const VENUE_FAKE_ID = 'f0000000-0000-4000-8000-000000000099';

const ALL_STATIC_UUIDS = [TENANT_A, ADMIN_A, BUYER_A, AGENCY_A, WORKER_A, VENUE_FAKE_ID] as const;

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-o-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@waveo.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@waveo.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@waveo.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@waveo.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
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

async function listenServer(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function jsonReq(
  baseUrl: string,
  method: string,
  path: string,
  opts: { token?: string; body?: unknown } = {}
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

test('Wave O pure validators & offline auth/method/RBAC/validation/no-DB matrix', async () => {
  for (const id of ALL_STATIC_UUIDS) {
    assert.match(id, HEX_UUID_RE, `Expected strict hex UUID: ${id}`);
  }

  // Pure validators
  assert.equal(isValidTaxRefMasked('TAX-9A2B'), true);
  assert.equal(isValidTaxRefMasked('GST-27-XXXX'), true);
  assert.equal(isValidTaxRefMasked('27AAPFU0939F1ZV'), false, 'raw 15-char GSTIN must fail');
  assert.equal(isValidTaxRefMasked('ABCDE1234F'), false, 'raw 10-char PAN must fail');
  assert.equal(isValidTaxRefMasked('123456789012'), false, 'raw 12-digit Aadhaar must fail');
  assert.equal(isValidTaxRefMasked('ab'), false, 'too short / lowercase must fail');

  assert.equal(isValidIsoCalendarDate('2026-12-31'), true);
  assert.equal(isValidIsoCalendarDate('2026-02-31'), false, 'invalid calendar date must fail');
  assert.equal(isValidIsoCalendarDate('2024-02-29'), true, 'leap year date must pass');
  assert.equal(isValidIsoCalendarDate('2026-2-5'), false);

  assert.equal(containsWaveOPii('Grand Banquet Hall'), false);
  assert.equal(containsWaveOPii('Call 9876543210'), true);
  assert.equal(containsWaveOPii('user@example.com'), true);
  assert.equal(containsWaveOPii('17.4321, 78.4123'), true);
  assert.equal(containsWaveOPii('PAN ABCDE1234F'), true);

  const prevDbUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  const repo = createSeededRepo();
  const server = createAtithiOpsServer({
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    productRepository: repo,
  });
  const baseUrl = await listenServer(server);

  try {
    const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
    const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
    const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
    const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
    const legacyTok = signSessionToken(
      { sub: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 },
      TEST_SESSION_SECRET
    );

    // 404 unknown subpath
    assert.equal((await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/unknown', { token: adminTok })).status, 404);

    // 405 method guards
    assert.equal((await jsonReq(baseUrl, 'DELETE', '/api/v1/onboarding/profile', { token: adminTok })).status, 405);
    assert.equal((await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/venues', { token: buyerTok })).status, 405);
    assert.equal((await jsonReq(baseUrl, 'DELETE', `/api/v1/onboarding/venues/${VENUE_FAKE_ID}`, { token: buyerTok })).status, 405);
    assert.equal((await jsonReq(baseUrl, 'DELETE', '/api/v1/onboarding/specialist-licences', { token: agencyTok })).status, 405);
    assert.equal((await jsonReq(baseUrl, 'POST', '/api/v1/onboarding/locale', { token: workerTok })).status, 405);

    // 401 unauth & legacy token rejected
    for (const [m, p] of [
      ['GET', '/api/v1/onboarding/profile'],
      ['PUT', '/api/v1/onboarding/profile'],
      ['GET', '/api/v1/onboarding/venues'],
      ['POST', '/api/v1/onboarding/venues'],
      ['PATCH', `/api/v1/onboarding/venues/${VENUE_FAKE_ID}`],
      ['GET', '/api/v1/onboarding/specialist-licences'],
      ['POST', '/api/v1/onboarding/specialist-licences'],
      ['GET', '/api/v1/onboarding/locale'],
      ['PUT', '/api/v1/onboarding/locale'],
    ] as const) {
      assert.equal((await jsonReq(baseUrl, m, p)).status, 401, `Expected 401 for unauth ${m} ${p}`);
      assert.equal((await jsonReq(baseUrl, m, p, { token: legacyTok })).status, 401, `Expected 401 for legacy ${m} ${p}`);
    }

    // 403 role matrix
    assert.equal((await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/profile', { token: workerTok })).status, 403);
    assert.equal((await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', { token: workerTok, body: { planTier: 'PAY_PER_EVENT', orgLabel: 'Org', status: 'DRAFT' } })).status, 403);
    assert.equal((await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/venues', { token: agencyTok })).status, 403);
    assert.equal((await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/venues', { token: workerTok })).status, 403);
    assert.equal((await jsonReq(baseUrl, 'PATCH', `/api/v1/onboarding/venues/${VENUE_FAKE_ID}`, { token: agencyTok, body: { expectedRowVersion: 1 } })).status, 403);
    assert.equal((await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/specialist-licences', { token: buyerTok })).status, 403);
    assert.equal((await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/specialist-licences', { token: workerTok })).status, 403);

    // 403 ADMIN-only VERIFIED / REJECTED status on PUT /profile
    const buyerVerify = await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', {
      token: buyerTok,
      body: { planTier: 'PAY_PER_EVENT', orgLabel: 'Deccan Palace', status: 'VERIFIED' },
    });
    assert.equal(buyerVerify.status, 403);
    assert.equal(buyerVerify.json.code, 'ADMIN_ONLY_STATUS');

    const agencyReject = await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', {
      token: agencyTok,
      body: { planTier: 'STARTER_15', orgLabel: 'Apex Staffing', status: 'REJECTED' },
    });
    assert.equal(agencyReject.status, 403);
    assert.equal(agencyReject.json.code, 'ADMIN_ONLY_STATUS');

    // 403 cross-role profileKind
    assert.equal(
      (await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', {
        token: buyerTok,
        body: { profileKind: 'AGENCY', planTier: 'PAY_PER_EVENT', orgLabel: 'Wrong Kind', status: 'DRAFT' },
      })).status,
      403
    );

    // 400 validation guards (raw GSTIN/PAN, PII, masked ref, invalid date, bad locale)
    assert.equal(
      (await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', {
        token: buyerTok,
        body: { planTier: 'PAY_PER_EVENT', orgLabel: 'Valid Org', taxRefMasked: '27AAPFU0939F1ZV', status: 'DRAFT' },
      })).status,
      400
    );
    assert.equal(
      (await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', {
        token: buyerTok,
        body: { planTier: 'PAY_PER_EVENT', orgLabel: 'Contact 9876543210', status: 'DRAFT' },
      })).status,
      400
    );
    assert.equal(
      (await jsonReq(baseUrl, 'POST', '/api/v1/onboarding/venues', {
        token: buyerTok,
        body: { venueLabel: 'Hall at 17.4321, 78.4123', zoneCode: 'HYD_01', radiusMeters: 150 },
      })).status,
      400
    );
    assert.equal(
      (await jsonReq(baseUrl, 'POST', '/api/v1/onboarding/specialist-licences', {
        token: agencyTok,
        body: { licenceCategory: 'BARTENDER', refMasked: 'RAW-FULL-123456', expiryDate: '2027-06-01' },
      })).status,
      400
    );
    assert.equal(
      (await jsonReq(baseUrl, 'POST', '/api/v1/onboarding/specialist-licences', {
        token: agencyTok,
        body: { licenceCategory: 'BARTENDER', refMasked: 'BL-A1B2', expiryDate: '2026-02-31' },
      })).status,
      400
    );
    assert.equal(
      (await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/locale', {
        token: workerTok,
        body: { locale: 'fr' },
      })).status,
      400
    );

    // 503 DATABASE_UNAVAILABLE when pool is null
    const noDb = await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/locale', { token: workerTok });
    assert.equal(noDb.status, 503);
    assert.equal(noDb.json.code, 'DATABASE_UNAVAILABLE');
  } finally {
    await stopServer(server);
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
  }
});

test('Wave O 60s TTL restricted DB role guard (503 DB_ROLE_UNSAFE) & invalid cursor (400)', async () => {
  assert.equal(WAVE_O_DB_ROLE_CACHE_TTL_MS, 60_000);
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
  });

  let roleChecks = 0;
  const unsafePool = {
    query: async (sql: string) => {
      if (sql.includes('pg_roles')) {
        roleChecks += 1;
        return { rows: [{ rolsuper: true, rolbypassrls: false }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => {
      throw new Error('should not connect when unsafe');
    },
  } as unknown as QueryablePool;

  const safeNoopPool = {
    query: async (sql: string) => {
      if (sql.includes('pg_roles')) {
        return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => {
      throw new Error('invalid cursor must fail before DB connect');
    },
  } as unknown as QueryablePool;

  const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');

  const mkServer = (pool: QueryablePool) =>
    http.createServer((req, res) => {
      void handleWaveORequest(req, res, { pool, productApiCtx }).then((handled) => {
        if (!handled) {
          res.writeHead(404);
          res.end();
        }
      });
    });

  const unsafeSrv = mkServer(unsafePool);
  const unsafeUrl = await listenServer(unsafeSrv);
  try {
    clearWaveORestrictedDbRoleCacheForPool(unsafePool);
    const r1 = await jsonReq(unsafeUrl, 'GET', '/api/v1/onboarding/locale', { token: adminTok });
    const r2 = await jsonReq(unsafeUrl, 'GET', '/api/v1/onboarding/locale', { token: adminTok });
    assert.equal(r1.status, 503);
    assert.equal(r1.json.code, 'DB_ROLE_UNSAFE');
    assert.equal(r2.status, 503);
    assert.equal(roleChecks, 1, 'Role safety check must be cached for 60s TTL');
  } finally {
    await stopServer(unsafeSrv);
  }

  const safeSrv = mkServer(safeNoopPool);
  const safeUrl = await listenServer(safeSrv);
  try {
    const badCursor = await jsonReq(
      safeUrl,
      'GET',
      '/api/v1/onboarding/venues?cursor=not-a-valid-cursor',
      { token: adminTok }
    );
    assert.equal(badCursor.status, 400);
    assert.equal(badCursor.json.code, 'INVALID_CURSOR');
  } finally {
    await stopServer(safeSrv);
  }
});

test(
  'Live PG16 Wave O: profile optimistic lock & ADMIN verify, venue PATCH 409, licence IST expiry, W-00 locale round-trip & cross-tenant RLS',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const productRepo = createPgProductRepository(pool);
    const server = createAtithiOpsServer({
      sessionSecret: TEST_SESSION_SECRET,
      productSessionSecret: TEST_PRODUCT_SECRET,
      pgPool: pool,
      productRepository: productRepo,
    });
    const baseUrl = await listenServer(server);

    const tA = 'f1111111-0000-4000-8000-00000000000a';
    const tB = 'f1111111-0000-4000-8000-00000000000b';
    const uAdminA = 'f2222222-0000-4000-8000-000000000001';
    const uBuyerA = 'f2222222-0000-4000-8000-000000000002';
    const uAgencyA = 'f2222222-0000-4000-8000-000000000003';
    const uWorkerA = 'f2222222-0000-4000-8000-000000000004';
    const uAdminB = 'f2222222-0000-4000-8000-0000000000b1';
    const uBuyerB = 'f2222222-0000-4000-8000-0000000000b2';
    const uAgencyB = 'f2222222-0000-4000-8000-0000000000b3';
    const uWorkerB = 'f2222222-0000-4000-8000-0000000000b4';

    for (const id of [tA, tB, uAdminA, uBuyerA, uAgencyA, uWorkerA, uAdminB, uBuyerB, uAgencyB, uWorkerB]) {
      assert.match(id, HEX_UUID_RE, `Expected strict hex UUID: ${id}`);
    }

    const pw = 'WaveO-PG16-Test-Pass!';
    const pwHash = hashPassword(pw);

    try {
      const seedUser = async (tenantId: string, id: string, email: string, role: ProductRole) => {
        await withTenantTx(pool, { tenantId }, (c) =>
          c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash, active)
             VALUES ($1, $2, $3, $4, $5, NULL, $6, true)
             ON CONFLICT (tenant_id, id) DO NOTHING`,
            [tenantId, id, email, role, `WaveO ${role}`, pwHash]
          )
        );
      };
      await seedUser(tA, uAdminA, 'waveo-admin-a@atithi.test', 'ADMIN');
      await seedUser(tA, uBuyerA, 'waveo-buyer-a@atithi.test', 'BUYER');
      await seedUser(tA, uAgencyA, 'waveo-agency-a@atithi.test', 'AGENCY');
      await seedUser(tA, uWorkerA, 'waveo-worker-a@atithi.test', 'WORKER');
      await seedUser(tB, uAdminB, 'waveo-admin-b@atithi.test', 'ADMIN');
      await seedUser(tB, uBuyerB, 'waveo-buyer-b@atithi.test', 'BUYER');
      await seedUser(tB, uAgencyB, 'waveo-agency-b@atithi.test', 'AGENCY');
      await seedUser(tB, uWorkerB, 'waveo-worker-b@atithi.test', 'WORKER');

      const login = async (email: string) => {
        const r = await jsonReq(baseUrl, 'POST', '/api/v1/auth/login', { body: { email, password: pw } });
        assert.equal(r.status, 200);
        return r.json.token as string;
      };

      const adminATok = await login('waveo-admin-a@atithi.test');
      const buyerATok = await login('waveo-buyer-a@atithi.test');
      const agencyATok = await login('waveo-agency-a@atithi.test');
      const workerATok = await login('waveo-worker-a@atithi.test');
      const adminBTok = await login('waveo-admin-b@atithi.test');
      const buyerBTok = await login('waveo-buyer-b@atithi.test');
      const agencyBTok = await login('waveo-agency-b@atithi.test');
      const workerBTok = await login('waveo-worker-b@atithi.test');

      // 1. Onboarding profile lifecycle + 409 VERSION_CONFLICT + ADMIN verify + RLS
      const pCreate = await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', {
        token: buyerATok,
        body: { planTier: 'PAY_PER_EVENT', orgLabel: 'Grand Palace Hyd', taxRefMasked: 'TAX-9A2B', status: 'DRAFT' },
      });
      assert.equal(pCreate.status, 201);
      assert.equal(pCreate.json.data.profile.rowVersion, 1);

      const pStale = await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', {
        token: buyerATok,
        body: { planTier: 'STARTER_15', orgLabel: 'Grand Palace Hyd', taxRefMasked: 'TAX-9A2B', status: 'SUBMITTED', expectedRowVersion: 99 },
      });
      assert.equal(pStale.status, 409);
      assert.equal(pStale.json.code, 'VERSION_CONFLICT');

      const pSubmit = await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', {
        token: buyerATok,
        body: { planTier: 'STARTER_15', orgLabel: 'Grand Palace Hyd', taxRefMasked: 'TAX-9A2B', status: 'SUBMITTED', expectedRowVersion: 1 },
      });
      assert.equal(pSubmit.status, 200);
      assert.equal(pSubmit.json.data.profile.rowVersion, 2);

      const pAdminVerify = await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/profile', {
        token: adminATok,
        body: { userId: uBuyerA, profileKind: 'BUYER', planTier: 'STARTER_15', orgLabel: 'Grand Palace Hyd', taxRefMasked: 'TAX-9A2B', status: 'VERIFIED', expectedRowVersion: 2 },
      });
      assert.equal(pAdminVerify.status, 200);
      assert.equal(pAdminVerify.json.data.profile.status, 'VERIFIED');
      assert.equal(pAdminVerify.json.data.profile.rowVersion, 3);

      // Tenant B admin sees 0 Tenant A profiles
      const pTenantB = await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/profile', { token: adminBTok });
      assert.equal(pTenantB.status, 200);
      assert.equal(pTenantB.json.data.profiles.length, 0);

      // 2. Venue coarse zone configs + PATCH 409 VERSION_CONFLICT + cursor pagination + RLS
      const v1 = await jsonReq(baseUrl, 'POST', '/api/v1/onboarding/venues', {
        token: buyerATok,
        body: { venueLabel: 'Hall One', zoneCode: 'HYD_WEST_01', radiusMeters: 150 },
      });
      assert.equal(v1.status, 201);
      const v2 = await jsonReq(baseUrl, 'POST', '/api/v1/onboarding/venues', {
        token: buyerATok,
        body: { venueLabel: 'Hall Two', zoneCode: 'HYD_EAST_02', radiusMeters: 300 },
      });
      assert.equal(v2.status, 201);

      const vp1 = await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/venues?limit=1', { token: buyerATok });
      assert.equal(vp1.status, 200);
      assert.equal(vp1.json.data.items.length, 1);
      assert.ok(vp1.json.data.nextCursor);

      const vPatchStale = await jsonReq(baseUrl, 'PATCH', `/api/v1/onboarding/venues/${v1.json.data.venue.id}`, {
        token: buyerATok,
        body: { expectedRowVersion: 99, radiusMeters: 200 },
      });
      assert.equal(vPatchStale.status, 409);
      assert.equal(vPatchStale.json.code, 'VERSION_CONFLICT');

      const vPatchOk = await jsonReq(baseUrl, 'PATCH', `/api/v1/onboarding/venues/${v1.json.data.venue.id}`, {
        token: buyerATok,
        body: { expectedRowVersion: 1, radiusMeters: 250, active: false },
      });
      assert.equal(vPatchOk.status, 200);
      assert.equal(vPatchOk.json.data.venue.rowVersion, 2);
      assert.equal(vPatchOk.json.data.venue.active, false);

      // Tenant B buyer sees 0 venues & gets 404 patching Tenant A venue
      const vBList = await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/venues', { token: buyerBTok });
      assert.equal(vBList.status, 200);
      assert.equal(vBList.json.data.items.length, 0);
      const vBPatch = await jsonReq(baseUrl, 'PATCH', `/api/v1/onboarding/venues/${v1.json.data.venue.id}`, {
        token: buyerBTok,
        body: { expectedRowVersion: 2, radiusMeters: 100 },
      });
      assert.equal(vBPatch.status, 404);

      // 3. Specialist licences + dynamic IST expiry status + RLS
      const istNow = new Date(Date.now() + 330 * 60 * 1000);
      const isoOffset = (days: number) => {
        const d = new Date(istNow.getTime() + days * 86_400_000);
        return d.toISOString().slice(0, 10);
      };
      const lExpired = await jsonReq(baseUrl, 'POST', '/api/v1/onboarding/specialist-licences', {
        token: agencyATok,
        body: { licenceCategory: 'BARTENDER', refMasked: 'BL-00AA', expiryDate: isoOffset(-5) },
      });
      const lSoon = await jsonReq(baseUrl, 'POST', '/api/v1/onboarding/specialist-licences', {
        token: agencyATok,
        body: { licenceCategory: 'FSSAI_FOOD', refMasked: 'FS-11BB', expiryDate: isoOffset(10) },
      });
      const lValid = await jsonReq(baseUrl, 'POST', '/api/v1/onboarding/specialist-licences', {
        token: agencyATok,
        body: { licenceCategory: 'FIRE_SAFETY', refMasked: 'FR-22CC', expiryDate: isoOffset(90) },
      });
      assert.equal(lExpired.json.data.licence.istStatus, 'EXPIRED');
      assert.equal(lSoon.json.data.licence.istStatus, 'EXPIRING_SOON');
      assert.equal(lValid.json.data.licence.istStatus, 'VALID');
      assert.equal(lExpired.json.data.licence.status, 'PENDING');

      const lListB = await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/specialist-licences', { token: agencyBTok });
      assert.equal(lListB.status, 200);
      assert.equal(lListB.json.data.items.length, 0);

      // 4. Worker locale preference round-trip + RLS
      const locDefault = await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/locale', { token: workerATok });
      assert.equal(locDefault.status, 200);
      assert.equal(locDefault.json.data.locale, 'en');
      assert.equal(locDefault.json.data.updatedAt, null);

      const locTe = await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/locale', { token: workerATok, body: { locale: 'te' } });
      assert.equal(locTe.status, 200);
      assert.equal(locTe.json.data.locale, 'te');
      assert.ok(locTe.json.data.updatedAt);

      const locHi = await jsonReq(baseUrl, 'PUT', '/api/v1/onboarding/locale', { token: workerATok, body: { locale: 'hi' } });
      assert.equal(locHi.status, 200);
      assert.equal(locHi.json.data.locale, 'hi');

      const locGet = await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/locale', { token: workerATok });
      assert.equal(locGet.json.data.locale, 'hi');

      const locOtherTenant = await jsonReq(baseUrl, 'GET', '/api/v1/onboarding/locale', { token: workerBTok });
      assert.equal(locOtherTenant.json.data.locale, 'en');
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
