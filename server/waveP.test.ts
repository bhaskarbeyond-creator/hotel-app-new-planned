/**
 * AtithiOps V14.67 — Wave P Core Operating Loop Tests (`server/waveP.test.ts`)
 *
 * Offline tests run unconditionally:
 *   - Strict hex UUID self-check on every static UUID literal
 *   - Pure validator checks (masked alias allowlist, raw PII/GPS blocker)
 *   - 401 unauth, 405 method guards, 404 unknown subpath
 *   - 403 role matrix across all 6 endpoints
 *   - 400 validation errors (bad booking time range, PII text, invalid alias)
 *   - 503 DATABASE_UNAVAILABLE & 503 DB_ROLE_UNSAFE (60s TTL cache)
 *
 * Live PG16 tests run whenever `DATABASE_URL` is set:
 *   - B2 real booking creation (and buyer property scope enforcement)
 *   - B7 overtime submission, self-approval 403, approval, 409 ALREADY_DECIDED & 409 VERSION_CONFLICT
 *   - B8 booking correction maker-checker 403 SELF_APPROVAL_FORBIDDEN & peer approval
 *   - A-02 bulk masked roster CSV import into agency_standby_pool (rejecting raw phone/Aadhaar/PAN rows) + append-only batch audit
 *   - B-03 buyer delegations & C9 agency staff permissions own-only scoping + 409 VERSION_CONFLICT
 *   - Cross-tenant RLS isolation across ALL 5 Wave P tables + NO DELETE/TRUNCATE under app_runtime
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
  WAVE_P_DB_ROLE_CACHE_TTL_MS,
  clearWavePRestrictedDbRoleCacheForPool,
  containsWavePPii,
  handleWavePRequest,
  isValidMaskedAlias,
} from './wavePApi';

const TEST_SESSION_SECRET = 'wave-p-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-p-test-product-secret-fedcba9876543210';

const HEX_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TENANT_A = 'e0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'e0000000-0000-4000-8000-000000000001';
const BUYER_A = 'e0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'e0000000-0000-4000-8000-000000000003';
const WORKER_A = 'e0000000-0000-4000-8000-000000000004';
const FAKE_ID = 'e0000000-0000-4000-8000-000000000099';
const PROP_A = 'e0000000-0000-4000-8000-0000000000aa';

const ALL_STATIC_UUIDS = [TENANT_A, ADMIN_A, BUYER_A, AGENCY_A, WORKER_A, FAKE_ID, PROP_A] as const;

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-p-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@wavep.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@wavep.test', role: 'BUYER', displayName: 'Buyer A', propertyId: PROP_A, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@wavep.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@wavep.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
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
  pathName: string,
  opts: { method?: string; token?: string | null; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const resp = await fetch(`${baseUrl}${pathName}`, {
    method: opts.method ?? 'GET',
    headers,
    body,
  });
  const json = (await resp.json()) as Record<string, unknown>;
  return { status: resp.status, json };
}

async function withNoDbEnv<T>(fn: () => Promise<T>): Promise<T> {
  const keys = ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
  const saved = new Map<string, string | undefined>();
  for (const k of keys) {
    saved.set(k, process.env[k]);
    delete process.env[k];
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of saved.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('Wave P pure validators & offline auth/method/RBAC/validation/no-DB matrix', async () => {
  for (const id of ALL_STATIC_UUIDS) {
    assert.match(id, HEX_UUID_RE, `Static UUID must be strict hex: ${id}`);
  }

  // Positive masked alias allowlist
  assert.equal(isValidMaskedAlias('WKR-A10F'), true);
  assert.equal(isValidMaskedAlias('MGR-123456'), true);
  assert.equal(isValidMaskedAlias('9876543210'), false);
  assert.equal(isValidMaskedAlias('123456789012'), false);
  assert.equal(isValidMaskedAlias('ABCDE1234F'), false);
  assert.equal(isValidMaskedAlias('Ramesh Kumar'), false);
  assert.equal(isValidMaskedAlias('wkr-a10f'), false);

  // PII / GPS blocker
  assert.equal(containsWavePPii('Extra banquet service'), false);
  assert.equal(containsWavePPii('Call 9876543210'), true);
  assert.equal(containsWavePPii('ops@hotel.example'), true);
  assert.equal(containsWavePPii('17.6868, 83.2185'), true);

  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const server = createAtithiOpsServer({
      nodeEnv: 'test',
      sessionSecret: TEST_SESSION_SECRET,
      productSessionSecret: TEST_PRODUCT_SECRET,
      productRepository: repo,
      databaseUrl: '',
    });
    const baseUrl = await listenServer(server);
    try {
      const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
      const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
      const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
      const bareTok = signSessionToken(
        {
          sub: ADMIN_A,
          tenantId: TENANT_A,
          role: 'ADMIN',
          typ: 'session',
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        TEST_SESSION_SECRET
      );

      // 404 unknown route & 405 wrong method
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/unknown', { token: buyerTok })).status, 404);
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/bookings', { method: 'GET', token: buyerTok })).status, 405);
      assert.equal((await jsonReq(baseUrl, `/api/v1/core-ops/overtime/${FAKE_ID}`, { method: 'DELETE', token: buyerTok })).status, 405);

      // 401 unauthenticated & bare engine token across ALL endpoints
      for (const [m, p] of [
        ['POST', '/api/v1/core-ops/bookings'],
        ['GET', '/api/v1/core-ops/overtime'],
        ['POST', '/api/v1/core-ops/overtime'],
        ['PATCH', `/api/v1/core-ops/overtime/${FAKE_ID}`],
        ['GET', '/api/v1/core-ops/corrections'],
        ['POST', '/api/v1/core-ops/corrections'],
        ['PATCH', `/api/v1/core-ops/corrections/${FAKE_ID}`],
        ['GET', '/api/v1/core-ops/roster-imports'],
        ['POST', '/api/v1/core-ops/roster-imports'],
        ['GET', '/api/v1/core-ops/buyer-delegations'],
        ['PATCH', `/api/v1/core-ops/buyer-delegations/${FAKE_ID}`],
        ['GET', '/api/v1/core-ops/agency-permissions'],
        ['PATCH', `/api/v1/core-ops/agency-permissions/${FAKE_ID}`],
      ] as const) {
        assert.equal((await jsonReq(baseUrl, p, { method: m })).status, 401, `${m} ${p} must 401 unauth`);
        assert.equal((await jsonReq(baseUrl, p, { method: m, token: bareTok })).status, 401, `${m} ${p} must 401 bare token`);
      }

      // 403 RBAC matrix
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/bookings', { method: 'POST', token: agencyTok, body: {} })).status, 403);
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/bookings', { method: 'POST', token: workerTok, body: {} })).status, 403);
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/overtime', { token: workerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, `/api/v1/core-ops/overtime/${FAKE_ID}`, { method: 'PATCH', token: agencyTok, body: {} })).status, 403);
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/corrections', { token: workerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, `/api/v1/core-ops/corrections/${FAKE_ID}`, { method: 'PATCH', token: agencyTok, body: {} })).status, 403);
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/roster-imports', { token: buyerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/roster-imports', { token: workerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/buyer-delegations', { token: agencyTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, '/api/v1/core-ops/agency-permissions', { token: buyerTok })).status, 403);

      // 400 validations
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/core-ops/bookings', {
            method: 'POST',
            token: buyerTok,
            body: {
              title: 'Gala Dinner',
              roleCode: 'SERVER',
              headcount: 10,
              startsAt: '2027-02-10T18:00:00Z',
              endsAt: '2027-02-10T12:00:00Z',
            },
          })
        ).status,
        400
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/core-ops/buyer-delegations', {
            method: 'POST',
            token: buyerTok,
            body: { delegateLabelMasked: '9876543210', permissionScope: 'CREATE_EVENT' },
          })
        ).status,
        400
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/core-ops/agency-permissions', {
            method: 'POST',
            token: agencyTok,
            body: { staffLabelMasked: 'Rahul Verma', permissionScope: 'MANAGE_ROSTER' },
          })
        ).status,
        400
      );

      // 503 DATABASE_UNAVAILABLE
      const noDb = await jsonReq(baseUrl, '/api/v1/core-ops/overtime', { token: buyerTok });
      assert.equal(noDb.status, 503);
      assert.equal(noDb.json.code, 'DATABASE_UNAVAILABLE');
    } finally {
      await stopServer(server);
    }
  });
});

test('Wave P 60s TTL restricted DB role guard (503 DB_ROLE_UNSAFE)', async () => {
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    repository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
  });
  const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
  let roleChecks = 0;
  const unsafePool = {
    query: async (sql: string) => {
      if (sql.includes('pg_roles')) {
        roleChecks += 1;
        return { rows: [{ rolsuper: true, rolbypassrls: false }], command: 'SELECT', rowCount: 1, oid: 0, fields: [] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
    connect: async () =>
      ({
        query: async () => ({ rows: [], command: 'OK', rowCount: 0, oid: 0, fields: [] }),
        release: () => undefined,
      }) as never,
  } as unknown as QueryablePool;

  const srv = http.createServer((req, res) => {
    void handleWavePRequest(req, res, { pool: unsafePool, productApiCtx });
  });
  const baseUrl = await listenServer(srv);
  try {
    assert.equal(WAVE_P_DB_ROLE_CACHE_TTL_MS, 60_000);
    const r1 = await jsonReq(baseUrl, '/api/v1/core-ops/overtime', { token: buyerTok });
    const r2 = await jsonReq(baseUrl, '/api/v1/core-ops/overtime', { token: buyerTok });
    assert.equal(r1.status, 503);
    assert.equal(r1.json.code, 'DB_ROLE_UNSAFE');
    assert.equal(r2.status, 503);
    assert.equal(roleChecks, 1);
  } finally {
    clearWavePRestrictedDbRoleCacheForPool(unsafePool);
    await stopServer(srv);
  }
});

test(
  'Live PG16 Wave P: B2 booking, B7 OT conflicts, B8 maker-checker, A-02 roster CSV import, B-03/C9 scoping & cross-tenant RLS',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const propA = crypto.randomUUID();
    const propOther = crypto.randomUUID();
    const ids = {
      adminA: crypto.randomUUID(),
      buyerA1: crypto.randomUUID(),
      buyerA2: crypto.randomUUID(),
      agencyA1: crypto.randomUUID(),
      agencyA2: crypto.randomUUID(),
      workerA: crypto.randomUUID(),
      adminB: crypto.randomUUID(),
    };
    const pw = `WaveP-${runTag}-9!`;
    const pwHash = hashPassword(pw);
    const emails = {
      adminA: `wp-admin-a-${runTag}@wavep.test`,
      buyerA1: `wp-buyer-a1-${runTag}@wavep.test`,
      buyerA2: `wp-buyer-a2-${runTag}@wavep.test`,
      agencyA1: `wp-agency-a1-${runTag}@wavep.test`,
      agencyA2: `wp-agency-a2-${runTag}@wavep.test`,
      workerA: `wp-worker-a-${runTag}@wavep.test`,
      adminB: `wp-admin-b-${runTag}@wavep.test`,
    };

    await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
      for (const [id, email, role, displayName, propertyId] of [
        [ids.adminA, emails.adminA, 'ADMIN', 'Admin A', null],
        [ids.buyerA1, emails.buyerA1, 'BUYER', 'Buyer A1', propA],
        [ids.buyerA2, emails.buyerA2, 'BUYER', 'Buyer A2', propOther],
        [ids.agencyA1, emails.agencyA1, 'AGENCY', 'Agency A1', null],
        [ids.agencyA2, emails.agencyA2, 'AGENCY', 'Agency A2', null],
        [ids.workerA, emails.workerA, 'WORKER', 'Worker A', null],
      ] as const) {
        await c.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [tenantA, id, email, role, displayName, propertyId, pwHash]
        );
      }
    });

    await withTenantTx(pool, { tenantId: tenantB, role: 'app_runtime' }, async (c) => {
      await c.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'ADMIN', 'Admin B', NULL, $4)`,
        [tenantB, ids.adminB, emails.adminB, pwHash]
      );
    });

    const repo = createPgProductRepository(pool, { role: 'app_runtime' });
    const server = createAtithiOpsServer({
      nodeEnv: 'test',
      sessionSecret: TEST_SESSION_SECRET,
      productSessionSecret: TEST_PRODUCT_SECRET,
      productRepository: repo,
      pgPool: pool,
    });
    const baseUrl = await listenServer(server);

    const login = async (email: string) => {
      const r = await jsonReq(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        body: { email, password: pw },
      });
      assert.equal(r.status, 200);
      return String(r.json.token);
    };

    try {
      const adminATok = await login(emails.adminA);
      const buyerA1Tok = await login(emails.buyerA1);
      const buyerA2Tok = await login(emails.buyerA2);
      const agencyA1Tok = await login(emails.agencyA1);
      const agencyA2Tok = await login(emails.agencyA2);
      const adminBTok = await login(emails.adminB);

      // B2: Buyer A1 cannot spoof another property
      const badProp = await jsonReq(baseUrl, '/api/v1/core-ops/bookings', {
        method: 'POST',
        token: buyerA1Tok,
        body: {
          title: 'Spoofed Venue Event',
          roleCode: 'SERVER',
          headcount: 10,
          startsAt: '2027-03-01T10:00:00Z',
          endsAt: '2027-03-01T16:00:00Z',
          propertyId: propOther,
        },
      });
      assert.equal(badProp.status, 403);

      // B2: Valid booking creation
      const createdBk = await jsonReq(baseUrl, '/api/v1/core-ops/bookings', {
        method: 'POST',
        token: buyerA1Tok,
        body: {
          title: 'Vizag Reception Gala',
          roleCode: 'BANQUET_SERVER',
          headcount: 30,
          startsAt: '2027-03-01T10:00:00Z',
          endsAt: '2027-03-01T18:00:00Z',
        },
      });
      assert.equal(createdBk.status, 201);
      const bookingId = String(((createdBk.json.data as { booking: { id: string } }).booking).id);

      // B7: Agency requests overtime, buyer approves, second approve -> 409 ALREADY_DECIDED
      const otCreate = await jsonReq(baseUrl, '/api/v1/core-ops/overtime', {
        method: 'POST',
        token: agencyA1Tok,
        body: { bookingId, extraMinutes: 90, breakMinutes: 15, reason: 'Dinner ran late' },
      });
      assert.equal(otCreate.status, 201);
      const otId = String(((otCreate.json.data as { item: { id: string } }).item).id);

      // Buyer A1 submits own OT and tries self-approval -> 403
      const otSelf = await jsonReq(baseUrl, '/api/v1/core-ops/overtime', {
        method: 'POST',
        token: buyerA1Tok,
        body: { bookingId, extraMinutes: 30, breakMinutes: 0, reason: 'Setup overtime' },
      });
      assert.equal(otSelf.status, 201);
      const otSelfId = String(((otSelf.json.data as { item: { id: string } }).item).id);
      const selfAttempt = await jsonReq(baseUrl, `/api/v1/core-ops/overtime/${otSelfId}`, {
        method: 'PATCH',
        token: buyerA1Tok,
        body: { status: 'APPROVED', expectedRowVersion: 1 },
      });
      assert.equal(selfAttempt.status, 403);
      assert.equal(selfAttempt.json.code, 'SELF_APPROVAL_FORBIDDEN');

      // Buyer A1 stale rowVersion on agency OT -> 409 VERSION_CONFLICT
      const otStale = await jsonReq(baseUrl, `/api/v1/core-ops/overtime/${otId}`, {
        method: 'PATCH',
        token: buyerA1Tok,
        body: { status: 'APPROVED', expectedRowVersion: 9 },
      });
      assert.equal(otStale.status, 409);
      assert.equal(otStale.json.code, 'VERSION_CONFLICT');

      // Buyer A1 approves agency OT
      const otApprove = await jsonReq(baseUrl, `/api/v1/core-ops/overtime/${otId}`, {
        method: 'PATCH',
        token: buyerA1Tok,
        body: { status: 'APPROVED', expectedRowVersion: 1 },
      });
      assert.equal(otApprove.status, 200);

      // Re-decide -> 409 ALREADY_DECIDED
      const otAgain = await jsonReq(baseUrl, `/api/v1/core-ops/overtime/${otId}`, {
        method: 'PATCH',
        token: adminATok,
        body: { status: 'REJECTED', expectedRowVersion: 2 },
      });
      assert.equal(otAgain.status, 409);
      assert.equal(otAgain.json.code, 'ALREADY_DECIDED');

      // B8: Correction maker-checker
      const corrCreate = await jsonReq(baseUrl, '/api/v1/core-ops/corrections', {
        method: 'POST',
        token: buyerA1Tok,
        body: { bookingId, fieldName: 'HEADCOUNT', proposedValue: '35', reason: 'Extra VIP table' },
      });
      assert.equal(corrCreate.status, 201);
      const corrId = String(((corrCreate.json.data as { item: { id: string } }).item).id);

      const corrSelf = await jsonReq(baseUrl, `/api/v1/core-ops/corrections/${corrId}`, {
        method: 'PATCH',
        token: buyerA1Tok,
        body: { status: 'APPROVED', expectedRowVersion: 1 },
      });
      assert.equal(corrSelf.status, 403);
      assert.equal(corrSelf.json.code, 'SELF_APPROVAL_FORBIDDEN');

      const corrAgencyForbidden = await jsonReq(baseUrl, `/api/v1/core-ops/corrections/${corrId}`, {
        method: 'PATCH',
        token: agencyA1Tok,
        body: { status: 'APPROVED', expectedRowVersion: 1 },
      });
      assert.equal(corrAgencyForbidden.status, 403);
      assert.equal(corrAgencyForbidden.json.code, 'FORBIDDEN');

      const corrAdminApprove = await jsonReq(baseUrl, `/api/v1/core-ops/corrections/${corrId}`, {
        method: 'PATCH',
        token: adminATok,
        body: { status: 'APPROVED', expectedRowVersion: 1 },
      });
      assert.equal(corrAdminApprove.status, 200);

      // Unassigned agency submits correction -> 403 AGENCY_NOT_ASSIGNED
      const corrByAgencyUnassigned = await jsonReq(baseUrl, '/api/v1/core-ops/corrections', {
        method: 'POST',
        token: agencyA1Tok,
        body: { bookingId, fieldName: 'HEADCOUNT', proposedValue: '36', reason: 'Backup server added' },
      });
      assert.equal(corrByAgencyUnassigned.status, 403);
      assert.equal(corrByAgencyUnassigned.json.code, 'AGENCY_NOT_ASSIGNED');

      // Assign agency via ACCEPTED shift_quotes row, then submit correction -> owning BUYER approves
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.shift_quotes
             (tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status)
           VALUES ($1, $2, $3, 65000, 30, 'ACCEPTED')`,
          [tenantA, bookingId, ids.agencyA1]
        );
      });
      const corrByAgency = await jsonReq(baseUrl, '/api/v1/core-ops/corrections', {
        method: 'POST',
        token: agencyA1Tok,
        body: { bookingId, fieldName: 'HEADCOUNT', proposedValue: '36', reason: 'Backup server added' },
      });
      assert.equal(corrByAgency.status, 201);
      const corrByAgencyId = String(((corrByAgency.json.data as { item: { id: string } }).item).id);
      const corrBuyerApprove = await jsonReq(baseUrl, `/api/v1/core-ops/corrections/${corrByAgencyId}`, {
        method: 'PATCH',
        token: buyerA1Tok,
        body: { status: 'APPROVED', expectedRowVersion: 1 },
      });
      assert.equal(corrBuyerApprove.status, 200);

      // A-02: Roster bulk import inserts valid masked aliases into agency_standby_pool, rejects raw phone/Aadhaar/PAN
      const impRes = await jsonReq(baseUrl, '/api/v1/core-ops/roster-imports', {
        method: 'POST',
        token: agencyA1Tok,
        body: {
          rows: [
            { alias: 'WKR-A10F', roleName: 'Banquet Server', priorityRank: 1 },
            { alias: 'WKR-B20E', roleName: 'Steward', priorityRank: 2 },
            { alias: '9876543210', roleName: 'Server', priorityRank: 3 },
            { alias: '123456789012', roleName: 'Server', priorityRank: 4 },
            { alias: 'ABCDE1234F', roleName: 'Server', priorityRank: 5 },
          ],
        },
      });
      assert.equal(impRes.status, 201);
      const batch = (impRes.json.data as { batch: { acceptedRows: number; rejectedRows: number; status: string; acceptedAliases: string[] } }).batch;
      assert.equal(batch.acceptedRows, 2);
      assert.equal(batch.rejectedRows, 3);
      assert.equal(batch.status, 'PARTIAL');
      assert.deepEqual(batch.acceptedAliases, ['WKR-A10F', 'WKR-B20E']);

      const standbyCnt = await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        const q = await c.query(
          `SELECT count(*)::int AS cnt FROM atithi_product_v1.agency_standby_pool WHERE owner_agency_id = $1 AND worker_label_masked = ANY($2::text[])`,
          [ids.agencyA1, ['WKR-A10F', 'WKR-B20E']]
        );
        return Number(q.rows[0]?.cnt ?? 0);
      });
      assert.equal(standbyCnt, 2);

      // B-03 & C9: own-only scoping + 409 VERSION_CONFLICT
      const delCreate = await jsonReq(baseUrl, '/api/v1/core-ops/buyer-delegations', {
        method: 'POST',
        token: buyerA1Tok,
        body: { delegateLabelMasked: 'MGR-10A2', permissionScope: 'APPROVE_OVERTIME' },
      });
      assert.equal(delCreate.status, 201);
      const delId = String(((delCreate.json.data as { item: { id: string } }).item).id);
      const buyer2Del = await jsonReq(baseUrl, '/api/v1/core-ops/buyer-delegations', { token: buyerA2Tok });
      assert.equal(((buyer2Del.json.data as { items: unknown[] }).items).length, 0);
      const delConflict = await jsonReq(baseUrl, `/api/v1/core-ops/buyer-delegations/${delId}`, {
        method: 'PATCH',
        token: buyerA1Tok,
        body: { expectedRowVersion: 9, active: false },
      });
      assert.equal(delConflict.status, 409);

      const permCreate = await jsonReq(baseUrl, '/api/v1/core-ops/agency-permissions', {
        method: 'POST',
        token: agencyA1Tok,
        body: { staffLabelMasked: 'SUP-44F0', permissionScope: 'MANAGE_ROSTER' },
      });
      assert.equal(permCreate.status, 201);
      const agency2Perm = await jsonReq(baseUrl, '/api/v1/core-ops/agency-permissions', { token: agencyA2Tok });
      assert.equal(((agency2Perm.json.data as { items: unknown[] }).items).length, 0);

      // Cross-tenant RLS isolation across ALL 5 tables
      for (const path of [
        '/api/v1/core-ops/overtime',
        '/api/v1/core-ops/corrections',
        '/api/v1/core-ops/roster-imports',
        '/api/v1/core-ops/buyer-delegations',
        '/api/v1/core-ops/agency-permissions',
      ]) {
        const resB = await jsonReq(baseUrl, path, { token: adminBTok });
        assert.equal(resB.status, 200);
        assert.equal(((resB.json.data as { items: unknown[] }).items).length, 0, `Cross-tenant leak on ${path}`);
      }

      // Append-only enforcement on roster_import_batches & NO DELETE grant
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
            await c.query(`UPDATE atithi_product_v1.roster_import_batches SET rejected_rows = 0`);
          }),
        (err: { code?: string; message?: string }) =>
          err.code === '42501' || String(err.message ?? '').toLowerCase().includes('append-only')
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
            await c.query(`DELETE FROM atithi_product_v1.overtime_adjustments WHERE id = $1`, [otId]);
          }),
        (err: { code?: string }) => err.code === '42501'
      );
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
