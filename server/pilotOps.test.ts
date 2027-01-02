/**
 * AtithiOps V14.51.2 — Pilot #001 Forced-RLS PG16 & HTTP Validation Tests (`server/pilotOps.test.ts`)
 *
 * Always runs HTTP/auth/validation/role-guard/TTL tests offline (explicitly clears inherited
 * DATABASE_URL / PG* env vars for the no-DB test server — A51-01).
 * Live PG16 tests run whenever `DATABASE_URL` is set (GitHub CI `postgres16` job) using REAL
 * PostgreSQL-backed product sessions (`createPgProductRepository` + `/api/v1/auth/login` — A511-08).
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
  DB_ROLE_CACHE_TTL_MS,
  clearRestrictedDbRoleCacheForPool,
  computeEffectiveKycStatus,
  handlePilotOpsRequest,
  isSafeMaskedStandbyLabel,
} from './pilotOpsApi';

const TEST_SESSION_SECRET = 'pilot-ops-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'pilot-ops-test-product-secret-fedcba9876543210';

const TENANT_A = '11111111-1111-4111-8111-1111111111a1';
const TENANT_B = '22222222-2222-4222-8222-2222222222b2';
const WORKER_A = 'aaaaaaaa-1111-4111-8111-111111111101';
const BUYER_A = 'bbbbbbbb-1111-4111-8111-111111111101';
const AGENCY_A = 'cccccccc-1111-4111-8111-111111111101';
const AGENCY_A2 = 'cccccccc-1111-4111-8111-111111111102';
const ADMIN_B = 'dddddddd-2222-4222-8222-222222222202';

const BAD_STANDBY_LABELS = [
  '1234 5678 9012',
  '12345-67890',
  'ABCDE 1234 F',
  '१२३४५६७८९०१२',
  'WKR-१०४२',
  'Ravi Kumar',
  'Standby #14 (Server)',
  'Staff #1',
  '9876543210',
  'Call 987654321099',
  'PAN ABCDE1234F',
  'worker@example.com',
  'wkr-1042',
  'WKR-1042 ',
  'X'.repeat(49),
] as const;

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('test-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_A,
      id: WORKER_A,
      email: 'worker-a@pilotops.test',
      role: 'WORKER',
      displayName: 'Worker A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: BUYER_A,
      email: 'buyer-a@pilotops.test',
      role: 'BUYER',
      displayName: 'Buyer A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: AGENCY_A,
      email: 'agency-a@pilotops.test',
      role: 'AGENCY',
      displayName: 'Agency A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: AGENCY_A2,
      email: 'agency-a2@pilotops.test',
      role: 'AGENCY',
      displayName: 'Agency A2',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_B,
      id: ADMIN_B,
      email: 'admin-b@pilotops.test',
      role: 'ADMIN',
      displayName: 'Admin B',
      propertyId: null,
      passwordHash,
    },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

async function issueProductToken(
  repo: ProductRepository,
  sub: string,
  tenantId: string,
  role: ProductRole,
  secret = TEST_PRODUCT_SECRET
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
    {
      sub,
      tenantId,
      role,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat: now,
      exp: now + 3600,
    },
    secret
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

function makeBareEngineToken(sub: string, tenantId: string, role: ProductRole): string {
  const now = Math.floor(Date.now() / 1000);
  return signSessionToken(
    { sub, tenantId, role, typ: 'session', iat: now, exp: now + 3600 },
    TEST_SESSION_SECRET
  );
}

async function withNoDbEnv<T>(fn: () => Promise<T>): Promise<T> {
  const keys = ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try {
    return await fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = saved[k];
      }
    }
  }
}

async function startServer(repo: ProductRepository, pgPool?: QueryablePool) {
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    productRepository: repo,
    ...(pgPool ? { pgPool } : { databaseUrl: '' }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, baseUrl };
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

async function jsonReq(
  baseUrl: string,
  path: string,
  init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.headers ?? {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, text, json };
}

test('[V14.51.2] Pilot Ops HTTP: A51-01 no-DB 503, A511-01 demo shift reject, A511-02 userId filter guard, A511-04 positive alias allowlist, and A511-05 DB role TTL', async () => {
  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const { server, baseUrl } = await startServer(repo);
    try {
      // 1. Unauthenticated requests & bare engine tokens fail closed with 401
      const bareEngineTok = makeBareEngineToken(WORKER_A, TENANT_A, 'WORKER');
      for (const ep of [
        '/api/v1/pilot-ops/dpdp-consents',
        '/api/v1/pilot-ops/worker-kyc',
        '/api/v1/pilot-ops/shift-alerts',
        '/api/v1/pilot-ops/standby-pool',
      ]) {
        const unauth = await jsonReq(baseUrl, ep, { headers: { 'x-tenant-id': TENANT_A } });
        assert.equal(unauth.status, 401, `Expected 401 unauth on GET ${ep}`);
        assert.equal(unauth.json?.code, 'UNAUTHORIZED');

        const bare = await jsonReq(baseUrl, ep, { token: bareEngineTok });
        assert.equal(bare.status, 401, `Expected 401 for bare engine token on GET ${ep}`);
        assert.equal(bare.json?.code, 'UNAUTHORIZED');
      }

      const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
      const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
      const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');

      // 2. Deny-by-default RBAC checks
      assert.equal((await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', { token: buyerTok })).status, 403);
      assert.equal((await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', { token: workerTok })).status, 403);
      assert.equal(
        (
          await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${crypto.randomUUID()}`, {
            method: 'PATCH',
            token: workerTok,
            body: { status: 'ACKNOWLEDGED' },
          })
        ).status,
        403
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
            method: 'POST',
            token: buyerTok,
            body: { workerLabelMasked: 'WKR-1042', roleName: 'Server', priorityRank: 1 },
          })
        ).status,
        403
      );

      // A511-02: DPDP consent ?userId query guard
      const badUserFilter = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents?userId=not-a-uuid', {
        token: workerTok,
      });
      assert.equal(badUserFilter.status, 400);
      assert.equal(badUserFilter.json?.code, 'INVALID_USER_ID');

      const foreignUserFilter = await jsonReq(baseUrl, `/api/v1/pilot-ops/dpdp-consents?userId=${BUYER_A}`, {
        token: workerTok,
      });
      assert.equal(foreignUserFilter.status, 403);

      // Worker cannot submit KYC for another worker (A51-05)
      const otherKyc = await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', {
        method: 'POST',
        token: workerTok,
        body: {
          docType: 'AADHAAR',
          last4Masked: '4321',
          expiryDate: '2028-06-30',
          workerUserId: BUYER_A,
        },
      });
      assert.equal(otherKyc.status, 403);

      // 3. Reject overlength/non-ASCII Aadhaar/PAN counterexamples without echoing raw ID (F50-01)
      for (const rawId of ['1234.5678.9012', '१२३४५६७८९०१२', '1234 5678 9012', 'ABCDE1234F', '12345']) {
        for (const docType of ['AADHAAR', 'PAN'] as const) {
          const res = await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', {
            method: 'POST',
            token: workerTok,
            body: { docType, last4Masked: rawId, expiryDate: '2028-06-30' },
          });
          assert.equal(res.status, 400);
          assert.equal(res.json?.code, 'INVALID_MASKED_KYC');
          assert.ok(!res.text.includes(rawId), 'Response must never echo raw KYC input');
        }
      }

      // 4. Strict positive allowlist for standby aliases (A511-04)
      for (const badLabel of BAD_STANDBY_LABELS) {
        assert.equal(isSafeMaskedStandbyLabel(badLabel), false, `Expected alias rejected: ${badLabel}`);
        const r = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
          method: 'POST',
          token: agencyTok,
          body: { workerLabelMasked: badLabel, roleName: 'Server', priorityRank: 1 },
        });
        assert.equal(r.status, 400, `Expected 400 for standby alias: ${badLabel}`);
        assert.equal(r.json?.code, 'INVALID_STANDBY_LABEL');
      }
      assert.equal(isSafeMaskedStandbyLabel('WKR-1042'), true);
      assert.equal(isSafeMaskedStandbyLabel('STF-0089'), true);
      assert.equal(isSafeMaskedStandbyLabel('STBY-A10F'), true);

      // 5. Demo & unsafe shift_ref rejected (A511-01)
      for (const badShiftRef of ['BK-2601', 'BK 2601/<script>', 'demo-shift']) {
        const badShift = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', {
          method: 'POST',
          token: workerTok,
          body: { shiftRef: badShiftRef, alertType: 'RUNNING_LATE', etaMinutes: 15 },
        });
        assert.equal(badShift.status, 400, `Expected 400 for shiftRef: ${badShiftRef}`);
        assert.equal(badShift.json?.code, 'INVALID_SHIFT_REF');
      }

      // 6. Isolated no-DB 503 DB_UNAVAILABLE (A51-01)
      const noDbConsent = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents', {
        method: 'POST',
        token: workerTok,
        body: {
          items: [
            {
              purpose: 'QR_ATTENDANCE',
              granted: true,
              requestType: 'CONSENT',
              locale: 'te',
              policyVersion: 'dpdp-r3-v1',
            },
          ],
        },
      });
      assert.equal(noDbConsent.status, 503);
      assert.equal(noDbConsent.json?.code, 'DB_UNAVAILABLE');

      // 7. Dynamic IST KYC expiry calculation (A51-11)
      const fixedNow = new Date('2026-12-27T01:00:00Z'); // 2026-12-27 06:30 IST
      assert.equal(computeEffectiveKycStatus('PENDING', '2026-12-26', fixedNow), 'EXPIRED');
      assert.equal(computeEffectiveKycStatus('VERIFIED', '2026-12-26', fixedNow), 'EXPIRED');
      assert.equal(computeEffectiveKycStatus('PENDING', '2027-01-10', fixedNow), 'EXPIRING_SOON');
      assert.equal(computeEffectiveKycStatus('PENDING', '2027-06-30', fixedNow), 'PENDING');
      assert.equal(computeEffectiveKycStatus('REJECTED', '2026-01-01', fixedNow), 'REJECTED');
    } finally {
      await stopServer(server);
    }
  });

  // 8. Restricted DB role guard TTL re-verification detects post-startup privilege escalation (A511-05)
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
    repository: repo,
  });
  let roleProbeCount = 0;
  let roleEscalated = false;
  const ttlPool: QueryablePool = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql.includes('pg_roles')) {
            return { rows: [{ rolsuper: roleEscalated, rolbypassrls: roleEscalated }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      } as never;
    },
    async query(sql: string) {
      if (sql.includes('pg_roles')) {
        roleProbeCount += 1;
        return {
          rows: [{ rolsuper: roleEscalated, rolbypassrls: roleEscalated }],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    },
    async end() {},
  };
  clearRestrictedDbRoleCacheForPool(ttlPool);
  const realDateNow = Date.now;
  let fakeNow = realDateNow();
  Date.now = () => fakeNow;

  const ttlServer = http.createServer(async (req, res) => {
    const handled = await handlePilotOpsRequest(req, res, { pool: ttlPool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => ttlServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (ttlServer.address() as AddressInfo).port;
    const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');

    // First call probes role (safe)
    const r1 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/pilot-ops/dpdp-consents', { token: workerTok });
    assert.equal(r1.status, 200);
    assert.equal(roleProbeCount, 1);

    // Escalate role privileges before TTL expires -> cached safe within TTL window
    roleEscalated = true;
    fakeNow += DB_ROLE_CACHE_TTL_MS - 1_000;
    const r2 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/pilot-ops/dpdp-consents', { token: workerTok });
    assert.equal(r2.status, 200);
    assert.equal(roleProbeCount, 1);

    // Advance past TTL -> re-probes and fails closed with 503 DB_ROLE_UNSAFE
    fakeNow += 2_000;
    const r3 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/pilot-ops/dpdp-consents', { token: workerTok });
    assert.equal(r3.status, 503);
    assert.equal(r3.json?.code, 'DB_ROLE_UNSAFE');
    assert.equal(roleProbeCount, 2);
  } finally {
    Date.now = realDateNow;
    clearRestrictedDbRoleCacheForPool(ttlPool);
    await stopServer(ttlServer);
  }
});

test(
  '[V14.51.2] Pilot Ops PG16: real PG sessions, authoritative shift-alert authz, user-scoped DPDP GET, owner_agency_id FK, and positive alias allowlist',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL });
    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const propA1 = crypto.randomUUID();
    const propA2 = crypto.randomUUID();

    const ids = {
      buyerA1: crypto.randomUUID(),
      buyerA2: crypto.randomUUID(),
      agencyA1: crypto.randomUUID(),
      agencyA2: crypto.randomUUID(),
      workerA1: crypto.randomUUID(),
      workerA2: crypto.randomUUID(),
      adminA: crypto.randomUUID(),
      adminB: crypto.randomUUID(),
      workerRowA1: crypto.randomUUID(),
      workerRowA2: crypto.randomUUID(),
      bookingA1: crypto.randomUUID(),
      assignmentA1: crypto.randomUUID(),
    };
    const pw = `PilotOps-${runTag}-9!`;
    const emails = {
      buyerA1: `buyer1-${runTag}@pilotops.test`,
      buyerA2: `buyer2-${runTag}@pilotops.test`,
      agencyA1: `agency1-${runTag}@pilotops.test`,
      agencyA2: `agency2-${runTag}@pilotops.test`,
      workerA1: `worker1-${runTag}@pilotops.test`,
      workerA2: `worker2-${runTag}@pilotops.test`,
      adminA: `admina-${runTag}@pilotops.test`,
      adminB: `adminb-${runTag}@pilotops.test`,
    };
    const pwHash = hashPassword(pw);

    await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
      const usersToInsert = [
        [ids.buyerA1, emails.buyerA1, 'BUYER', 'Buyer A1', propA1],
        [ids.buyerA2, emails.buyerA2, 'BUYER', 'Buyer A2', propA2],
        [ids.agencyA1, emails.agencyA1, 'AGENCY', 'Agency A1', null],
        [ids.agencyA2, emails.agencyA2, 'AGENCY', 'Agency A2', null],
        [ids.workerA1, emails.workerA1, 'WORKER', 'Worker A1', null],
        [ids.workerA2, emails.workerA2, 'WORKER', 'Worker A2', null],
        [ids.adminA, emails.adminA, 'ADMIN', 'Admin A', null],
      ] as const;
      for (const [id, email, role, displayName, propertyId] of usersToInsert) {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [tenantA, id, email, role, displayName, propertyId, pwHash]
        );
      }

      // Worker 1 belongs to Agency A1; Worker 2 belongs to Agency A2
      await client.query(
        `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
         VALUES ($1, $2, $3, $4, 'Worker A1', $5, true, true),
                ($1, $6, $7, $8, 'Worker A2', $9, true, true)`,
        [
          tenantA,
          ids.workerRowA1,
          ids.workerA1,
          ids.agencyA1,
          crypto.createHash('sha256').update(`p1-${runTag}`).digest('hex'),
          ids.workerRowA2,
          ids.workerA2,
          ids.agencyA2,
          crypto.createHash('sha256').update(`p2-${runTag}`).digest('hex'),
        ]
      );

      // Authoritative booking owned by Buyer A1 / propA1 with agency_tenant_id = tenantA
      const startsAt = new Date(Date.now() + 3600_000).toISOString();
      const endsAt = new Date(Date.now() + 6 * 3600_000).toISOString();
      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES ($1, $2, $3, $1, $4, 'PG Pilot Gala', 'BANQUET_SERVER', 4, $5, $6, 'ALLOCATED', 1)`,
        [tenantA, ids.bookingA1, ids.buyerA1, propA1, startsAt, endsAt]
      );

      // Assign ONLY workerA1 to bookingA1 (workerA2 is unassigned)
      await client.query(
        `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
         VALUES ($1, $2, $3, 1, $4, 'ACCEPTED', 1)`,
        [tenantA, ids.assignmentA1, ids.bookingA1, ids.workerRowA1]
      );
    });

    await withTenantTx(pool, { tenantId: tenantB, role: 'app_runtime' }, async (client) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'ADMIN', 'Admin B', NULL, $4)`,
        [tenantB, ids.adminB, emails.adminB, pwHash]
      );
    });

    // A511-08: Use REAL PostgreSQL-backed product repository & /api/v1/auth/login sessions
    const repo = createPgProductRepository(pool, { role: 'app_runtime' });
    const { server, baseUrl } = await startServer(repo, pool);
    const login = async (email: string) => {
      const r = await jsonReq(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        body: { email, password: pw },
      });
      assert.equal(r.status, 200, `Login failed for ${email}: ${r.text}`);
      assert.equal(r.json?.persistenceMode, 'postgres');
      return String(r.json?.token);
    };

    try {
      const buyer1Tok = await login(emails.buyerA1);
      const buyer2Tok = await login(emails.buyerA2);
      const agency1Tok = await login(emails.agencyA1);
      const agency2Tok = await login(emails.agencyA2);
      const worker1Tok = await login(emails.workerA1);
      const worker2Tok = await login(emails.workerA2);
      const adminATok = await login(emails.adminA);
      const adminBTok = await login(emails.adminB);

      // 1. Atomic DPDP batch insert + ALL_OPTIONAL_PURPOSES withdrawal + A511-02 user-scoping
      const batchRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents', {
        method: 'POST',
        token: worker1Tok,
        body: {
          items: [
            { purpose: 'WHATSAPP_ALERTS', granted: true, requestType: 'CONSENT', locale: 'te', policyVersion: 'dpdp-r3-v1' },
            { purpose: 'QR_ATTENDANCE', granted: true, requestType: 'CONSENT', locale: 'te', policyVersion: 'dpdp-r3-v1' },
          ],
        },
      });
      assert.equal(batchRes.status, 201);
      const consentId = String((batchRes.json?.data as Array<{ id: string }>)[0].id);

      const withdrawRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents', {
        method: 'POST',
        token: worker1Tok,
        body: { purpose: 'ALL_OPTIONAL_PURPOSES', granted: false, requestType: 'WITHDRAW', locale: 'te', policyVersion: 'dpdp-r3-v1' },
      });
      assert.equal(withdrawRes.status, 201);

      // ADMIN default GET must NOT mix worker1's rows
      const adminDefaultConsents = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents', { token: adminATok });
      assert.equal(adminDefaultConsents.status, 200);
      assert.equal((adminDefaultConsents.json?.data as Array<unknown>).length, 0);

      // ADMIN explicit ?userId=<workerA1> returns strictly worker1's rows
      const adminFilteredConsents = await jsonReq(
        baseUrl,
        `/api/v1/pilot-ops/dpdp-consents?userId=${ids.workerA1}`,
        { token: adminATok }
      );
      assert.equal(adminFilteredConsents.status, 200);
      const filteredRows = adminFilteredConsents.json?.data as Array<{ userId: string }>;
      assert.equal(filteredRows.length, 3);
      assert.ok(filteredRows.every((r) => r.userId === ids.workerA1));

      // Non-admin cannot pass another user's ID
      const workerOtherConsent = await jsonReq(
        baseUrl,
        `/api/v1/pilot-ops/dpdp-consents?userId=${ids.adminA}`,
        { token: worker1Tok }
      );
      assert.equal(workerOtherConsent.status, 403);

      // 2. Worker KYC metadata insert + dynamic IST EXPIRED status
      const kycRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', {
        method: 'POST',
        token: worker1Tok,
        body: { docType: 'AADHAAR', last4Masked: '4321', expiryDate: '2025-01-01' },
      });
      assert.equal(kycRes.status, 201);
      assert.equal((kycRes.json?.data as { status: string }).status, 'EXPIRED');
      const kycId = String((kycRes.json?.data as { id: string }).id);

      // 3. Authoritative shift alerts authz (A511-01)
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', {
            method: 'POST',
            token: worker1Tok,
            body: { shiftRef: 'BK-2601', alertType: 'RUNNING_LATE', etaMinutes: 15 },
          })
        ).status,
        400
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', {
            method: 'POST',
            token: worker1Tok,
            body: { shiftRef: crypto.randomUUID(), alertType: 'RUNNING_LATE', etaMinutes: 15 },
          })
        ).status,
        404
      );
      // Unassigned worker2 rejected with 403
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', {
            method: 'POST',
            token: worker2Tok,
            body: { shiftRef: ids.bookingA1, alertType: 'RUNNING_LATE', etaMinutes: 15 },
          })
        ).status,
        403
      );
      // Assigned worker1 succeeds
      const alertRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', {
        method: 'POST',
        token: worker1Tok,
        body: { shiftRef: ids.bookingA1, alertType: 'RUNNING_LATE', etaMinutes: 15, note: 'Traffic at gate' },
      });
      assert.equal(alertRes.status, 201);
      const alertId = String((alertRes.json?.data as { id: string }).id);

      // Buyer 2 and Agency 2 CANNOT read or patch Buyer 1 / Agency 1's alert
      assert.ok(
        !(
          (await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', { token: buyer2Tok })).json
            ?.data as Array<{ id: string }>
        ).some((r) => r.id === alertId)
      );
      assert.equal(
        (
          await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
            method: 'PATCH',
            token: buyer2Tok,
            body: { status: 'ACKNOWLEDGED' },
          })
        ).status,
        403
      );
      assert.ok(
        !(
          (await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', { token: agency2Tok })).json
            ?.data as Array<{ id: string }>
        ).some((r) => r.id === alertId)
      );
      assert.equal(
        (
          await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
            method: 'PATCH',
            token: agency2Tok,
            body: { status: 'ACKNOWLEDGED' },
          })
        ).status,
        403
      );

      // Authorized Agency 1 sees & acknowledges; Buyer 1 resolves; Admin A gets 409 going back to OPEN
      assert.ok(
        (
          (await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', { token: agency1Tok })).json
            ?.data as Array<{ id: string }>
        ).some((r) => r.id === alertId)
      );
      assert.equal(
        (
          await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
            method: 'PATCH',
            token: agency1Tok,
            body: { status: 'ACKNOWLEDGED' },
          })
        ).status,
        200
      );
      assert.equal(
        (
          await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
            method: 'PATCH',
            token: buyer1Tok,
            body: { status: 'RESOLVED' },
          })
        ).status,
        200
      );
      const invalidBack = await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
        method: 'PATCH',
        token: adminATok,
        body: { status: 'OPEN' },
      });
      assert.equal(invalidBack.status, 409);
      assert.equal(invalidBack.json?.code, 'INVALID_TRANSITION');

      // 4. Agency standby pool owner_agency_id validation (A511-07) + positive alias allowlist (A511-04)
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
            method: 'POST',
            token: adminATok,
            body: { workerLabelMasked: 'STF-0089', roleName: 'Server', priorityRank: 1 },
          })
        ).status,
        400
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
            method: 'POST',
            token: adminATok,
            body: {
              workerLabelMasked: 'STF-0089',
              roleName: 'Server',
              priorityRank: 1,
              ownerAgencyId: crypto.randomUUID(),
            },
          })
        ).status,
        404
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
            method: 'POST',
            token: adminATok,
            body: {
              workerLabelMasked: 'STF-0089',
              roleName: 'Server',
              priorityRank: 1,
              ownerAgencyId: ids.workerA1,
            },
          })
        ).status,
        400
      );
      const adminStandbyRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
        method: 'POST',
        token: adminATok,
        body: {
          workerLabelMasked: 'STF-0089',
          roleName: 'Banquet Server',
          priorityRank: 2,
          ownerAgencyId: ids.agencyA1,
        },
      });
      assert.equal(adminStandbyRes.status, 201);

      const standbyRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
        method: 'POST',
        token: agency1Tok,
        body: { workerLabelMasked: 'WKR-1042', roleName: 'Banquet Server', priorityRank: 1 },
      });
      assert.equal(standbyRes.status, 201);
      const standbyId = String((standbyRes.json?.data as { id: string }).id);

      assert.ok(
        !(
          (await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', { token: agency2Tok })).json
            ?.data as Array<{ id: string }>
        ).some((r) => r.id === standbyId)
      );
      assert.equal(
        (
          await jsonReq(baseUrl, `/api/v1/pilot-ops/standby-pool/${standbyId}`, {
            method: 'PATCH',
            token: agency2Tok,
            body: { availabilityStatus: 'UNAVAILABLE' },
          })
        ).status,
        404
      );

      // 5. All A511-04 counterexamples rejected at BOTH HTTP and PG16 CHECK levels
      for (const badLabel of ['1234 5678 9012', '12345-67890', 'ABCDE 1234 F', '१२३४५६७८९०१२', 'WKR-१०४२', 'Ravi Kumar']) {
        assert.equal(
          (
            await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
              method: 'POST',
              token: agency1Tok,
              body: { workerLabelMasked: badLabel, roleName: 'Server', priorityRank: 3 },
            })
          ).status,
          400
        );
        await assert.rejects(
          () =>
            withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
              client.query(
                `INSERT INTO atithi_product_v1.agency_standby_pool
                   (tenant_id, id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status)
                 VALUES ($1, $2, $3, $4, 'Server', 1, 'READY')`,
                [tenantA, crypto.randomUUID(), ids.agencyA1, badLabel]
              )
            ),
          (err: unknown) => (err as { code?: string }).code === '23514'
        );
      }

      // 6. Forced RLS cross-tenant isolation
      for (const ep of [
        `/api/v1/pilot-ops/dpdp-consents?userId=${ids.workerA1}`,
        '/api/v1/pilot-ops/worker-kyc',
        '/api/v1/pilot-ops/shift-alerts',
        '/api/v1/pilot-ops/standby-pool',
      ]) {
        const listB = await jsonReq(baseUrl, ep, { token: adminBTok });
        assert.equal(listB.status, 200);
        const rows = listB.json?.data as Array<{ id: string }>;
        assert.ok(!rows.some((r) => [consentId, kycId, alertId, standbyId].includes(r.id)));
      }

      // 7. DB grants: app_runtime denied UPDATE/DELETE on dpdp_consents and UPDATE on worker_kyc_docs
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
            client.query(`UPDATE atithi_product_v1.dpdp_consents SET granted = false WHERE id = $1`, [consentId])
          ),
        (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code))
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
            client.query(`DELETE FROM atithi_product_v1.dpdp_consents WHERE id = $1`, [consentId])
          ),
        (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code))
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
            client.query(`UPDATE atithi_product_v1.worker_kyc_docs SET status = 'VERIFIED' WHERE id = $1`, [kycId])
          ),
        (err: unknown) => (err as { code?: string }).code === '42501'
      );
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
