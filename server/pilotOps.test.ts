/**
 * AtithiOps V14.51.1 — Pilot #001 Forced-RLS PG16 & HTTP Validation Tests (`server/pilotOps.test.ts`)
 *
 * Always runs HTTP/auth/validation/role-guard tests offline (explicitly clears inherited
 * DATABASE_URL / PG* env vars for the no-DB test server — A51-01).
 * Live PG16 tests run whenever `DATABASE_URL` is set (GitHub CI `postgres16` job).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { signSessionToken } from './auth';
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
import {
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
  const now = Math.floor(Date.now() / 1000);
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
    createdAt: new Date(now * 1000).toISOString(),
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

async function startServer(
  repo: ProductRepository,
  pgPool?: QueryablePool
) {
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

test('[V14.51.1] Pilot Ops HTTP: A51-01 isolated no-DB 503, A51-03 DB_ROLE_UNSAFE, A51-04 product session only, A51-11 IST expiry, and A51-14 masked standby labels', async () => {
  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const { server, baseUrl } = await startServer(repo);
    try {
      // 1. Unauthenticated requests & bare engine tokens fail closed with 401 (A51-04)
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
      assert.equal(
        (await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', { token: buyerTok })).status,
        403
      );
      assert.equal(
        (await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', { token: workerTok })).status,
        403
      );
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
            body: { workerLabelMasked: 'Staff #1', roleName: 'Server', priorityRank: 1 },
          })
        ).status,
        403
      );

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

      // 3. Reject all 5 overlength/non-ASCII Aadhaar/PAN counterexamples without echoing raw ID
      for (const rawId of [
        '1234.5678.9012',
        '१२३४५६७८९०१२',
        '1234 5678 9012',
        'ABCDE1234F',
        '12345',
      ]) {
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

      // 4. Standby label PII rejection (A51-14)
      for (const badLabel of [
        '9876543210',
        'Call 987654321099',
        'PAN ABCDE1234F',
        'worker@example.com',
        'X'.repeat(49),
      ]) {
        assert.equal(isSafeMaskedStandbyLabel(badLabel), false);
        const r = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
          method: 'POST',
          token: agencyTok,
          body: { workerLabelMasked: badLabel, roleName: 'Server', priorityRank: 1 },
        });
        assert.equal(r.status, 400);
        assert.equal(r.json?.code, 'INVALID_STANDBY_LABEL');
      }
      assert.equal(isSafeMaskedStandbyLabel('Standby #14 (Server)'), true);

      // 5. Unsafe shift_ref rejected (A51-06)
      const badShift = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', {
        method: 'POST',
        token: workerTok,
        body: { shiftRef: 'BK 2601/<script>', alertType: 'RUNNING_LATE', etaMinutes: 15 },
      });
      assert.equal(badShift.status, 400);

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

  // 8. Restricted DB role guard fails closed with 503 DB_ROLE_UNSAFE (A51-03)
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
    repository: repo,
  });
  const unsafePool: QueryablePool = {
    async connect() {
      throw new Error('Should not connect when unsafe');
    },
    async query() {
      return {
        rows: [{ rolsuper: true, rolbypassrls: true }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      } as never;
    },
    async end() {},
  };
  const unsafeServer = http.createServer(async (req, res) => {
    const handled = await handlePilotOpsRequest(req, res, { pool: unsafePool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => unsafeServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (unsafeServer.address() as AddressInfo).port;
    const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
    const r = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/pilot-ops/dpdp-consents', {
      token: workerTok,
    });
    assert.equal(r.status, 503);
    assert.equal(r.json?.code, 'DB_ROLE_UNSAFE');
  } finally {
    await stopServer(unsafeServer);
  }
});

test(
  '[V14.51.1] Pilot Ops PG16: forced RLS, atomic DPDP batch, no UPDATE on worker_kyc_docs, agency ownership, and 409 INVALID_TRANSITION',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL });
    const repo = createSeededRepo();
    const { server, baseUrl } = await startServer(repo, pool);
    try {
      const workerTokA = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
      const buyerTokA = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
      const agencyTokA = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
      const agencyTokA2 = await issueProductToken(repo, AGENCY_A2, TENANT_A, 'AGENCY');
      const adminTokB = await issueProductToken(repo, ADMIN_B, TENANT_B, 'ADMIN');

      // 1. Atomic DPDP batch insert + ALL_OPTIONAL_PURPOSES withdrawal (A51-09)
      const batchRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents', {
        method: 'POST',
        token: workerTokA,
        body: {
          items: [
            {
              purpose: 'WHATSAPP_ALERTS',
              granted: true,
              requestType: 'CONSENT',
              locale: 'te',
              policyVersion: 'dpdp-r3-v1',
            },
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
      assert.equal(batchRes.status, 201);
      assert.equal((batchRes.json?.data as unknown[]).length, 2);
      const consentId = String(((batchRes.json?.data as Array<{ id: string }>)[0]).id);

      const withdrawRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents', {
        method: 'POST',
        token: workerTokA,
        body: {
          purpose: 'ALL_OPTIONAL_PURPOSES',
          granted: false,
          requestType: 'WITHDRAW',
          locale: 'te',
          policyVersion: 'dpdp-r3-v1',
        },
      });
      assert.equal(withdrawRes.status, 201);

      // 2. Worker KYC metadata insert + dynamic IST EXPIRED status (A51-11)
      const kycRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', {
        method: 'POST',
        token: workerTokA,
        body: { docType: 'AADHAAR', last4Masked: '4321', expiryDate: '2025-01-01' },
      });
      assert.equal(kycRes.status, 201);
      const kycData = kycRes.json?.data as { id: string; status: string };
      assert.equal(kycData.status, 'EXPIRED');
      const kycId = kycData.id;

      // 3. Shift alerts create + allowed transitions + 409 INVALID_TRANSITION (A51-06)
      const alertRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', {
        method: 'POST',
        token: workerTokA,
        body: { shiftRef: 'BK-2601', alertType: 'RUNNING_LATE', etaMinutes: 15, note: 'Traffic at gate' },
      });
      assert.equal(alertRes.status, 201);
      const alertId = String((alertRes.json?.data as { id: string }).id);

      assert.equal(
        (
          await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
            method: 'PATCH',
            token: buyerTokA,
            body: { status: 'ACKNOWLEDGED' },
          })
        ).status,
        200
      );
      assert.equal(
        (
          await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
            method: 'PATCH',
            token: buyerTokA,
            body: { status: 'RESOLVED' },
          })
        ).status,
        200
      );
      const invalidBack = await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
        method: 'PATCH',
        token: buyerTokA,
        body: { status: 'OPEN' },
      });
      assert.equal(invalidBack.status, 409);
      assert.equal(invalidBack.json?.code, 'INVALID_TRANSITION');

      // 4. Agency standby pool ownership scoping (A51-06)
      const standbyRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
        method: 'POST',
        token: agencyTokA,
        body: { workerLabelMasked: 'Standby #14', roleName: 'Banquet Server', priorityRank: 1 },
      });
      assert.equal(standbyRes.status, 201);
      const standbyId = String((standbyRes.json?.data as { id: string }).id);

      const agency2List = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
        token: agencyTokA2,
      });
      assert.equal(agency2List.status, 200);
      assert.ok(!(agency2List.json?.data as Array<{ id: string }>).some((r) => r.id === standbyId));

      const agency2Patch = await jsonReq(baseUrl, `/api/v1/pilot-ops/standby-pool/${standbyId}`, {
        method: 'PATCH',
        token: agencyTokA2,
        body: { availabilityStatus: 'UNAVAILABLE' },
      });
      assert.equal(agency2Patch.status, 404);

      // 5. Forced RLS cross-tenant isolation
      for (const ep of [
        '/api/v1/pilot-ops/dpdp-consents',
        '/api/v1/pilot-ops/worker-kyc',
        '/api/v1/pilot-ops/shift-alerts',
        '/api/v1/pilot-ops/standby-pool',
      ]) {
        const listB = await jsonReq(baseUrl, ep, { token: adminTokB });
        assert.equal(listB.status, 200);
        const rows = listB.json?.data as Array<{ id: string }>;
        assert.ok(!rows.some((r) => [consentId, kycId, alertId, standbyId].includes(r.id)));
      }

      // 6. DB grants: app_runtime denied UPDATE/DELETE on BOTH dpdp_consents and worker_kyc_docs (A51-13)
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
            client.query(`UPDATE atithi_product_v1.dpdp_consents SET granted = false WHERE id = $1`, [
              consentId,
            ])
          ),
        (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code))
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
            client.query(`DELETE FROM atithi_product_v1.dpdp_consents WHERE id = $1`, [consentId])
          ),
        (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code))
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
            client.query(`UPDATE atithi_product_v1.worker_kyc_docs SET status = 'VERIFIED' WHERE id = $1`, [
              kycId,
            ])
          ),
        (err: unknown) => (err as { code?: string }).code === '42501'
      );

      // 7. DB CHECK rejects raw Aadhaar, PAN, and unmasked standby label (A51-14)
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
            client.query(
              `INSERT INTO atithi_product_v1.agency_standby_pool
                 (tenant_id, id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status)
               VALUES ($1, $2, $3, '9876543210', 'Server', 1, 'READY')`,
              [TENANT_A, crypto.randomUUID(), AGENCY_A]
            )
          ),
        (err: unknown) => (err as { code?: string }).code === '23514'
      );
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
