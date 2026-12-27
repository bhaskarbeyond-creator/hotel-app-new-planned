/**
 * AtithiOps V14.51 — Pilot #001 Forced-RLS PG16 & HTTP Validation Tests (`server/pilotOps.test.ts`)
 *
 * Always runs HTTP/auth/validation tests offline (no Postgres required).
 * Live PG16 tests (forced RLS cross-tenant isolation, DB CHECK constraints,
 * append-only `dpdp_consents` grants, and full HTTP CRUD lifecycle) run whenever
 * `DATABASE_URL` is set (executed in GitHub CI `postgres16` job).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { signSessionToken } from './auth';
import { createPgPool, withTenantTx } from './db';

const TEST_SESSION_SECRET = 'pilot-ops-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'pilot-ops-test-product-secret-fedcba9876543210';

const TENANT_A = '11111111-1111-4111-8111-1111111111a1';
const TENANT_B = '22222222-2222-4222-8222-2222222222b2';
const WORKER_A = 'aaaaaaaa-1111-4111-8111-111111111101';
const BUYER_A = 'bbbbbbbb-1111-4111-8111-111111111101';
const AGENCY_A = 'cccccccc-1111-4111-8111-111111111101';
const ADMIN_B = 'dddddddd-2222-4222-8222-222222222202';

function makeToken(sub: string, tenantId: string, role: 'WORKER' | 'BUYER' | 'AGENCY' | 'ADMIN'): string {
  const now = Math.floor(Date.now() / 1000);
  return signSessionToken(
    { sub, tenantId, role, typ: 'session', iat: now, exp: now + 3600 },
    TEST_SESSION_SECRET
  );
}

async function startServer(pgPool?: ReturnType<typeof createPgPool>) {
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    ...(pgPool ? { pgPool } : {}),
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

test('[V14.51] Pilot Ops HTTP: fail-closed 401 unauthenticated, 403 RBAC, 400 INVALID_MASKED_KYC without echoing raw ID, and 503 when DB absent', async () => {
  const { server, baseUrl } = await startServer();
  try {
    // 1. Unauthenticated requests always fail closed with 401 even with forged x-tenant-id header
    for (const ep of [
      '/api/v1/pilot-ops/dpdp-consents',
      '/api/v1/pilot-ops/worker-kyc',
      '/api/v1/pilot-ops/shift-alerts',
      '/api/v1/pilot-ops/standby-pool',
    ]) {
      const r = await jsonReq(baseUrl, ep, { headers: { 'x-tenant-id': TENANT_A } });
      assert.equal(r.status, 401, `Expected 401 on GET ${ep}`);
      assert.equal(r.json?.ok, false);
      assert.equal(r.json?.code, 'UNAUTHORIZED');
    }

    const workerTok = makeToken(WORKER_A, TENANT_A, 'WORKER');
    const buyerTok = makeToken(BUYER_A, TENANT_A, 'BUYER');
    const agencyTok = makeToken(AGENCY_A, TENANT_A, 'AGENCY');

    // 2. Deny-by-default RBAC checks
    const buyerKyc = await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', { token: buyerTok });
    assert.equal(buyerKyc.status, 403);
    assert.equal(buyerKyc.json?.code, 'FORBIDDEN');

    const workerStandby = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', { token: workerTok });
    assert.equal(workerStandby.status, 403);

    const workerPatchAlert = await jsonReq(
      baseUrl,
      `/api/v1/pilot-ops/shift-alerts/${crypto.randomUUID()}`,
      { method: 'PATCH', token: workerTok, body: { status: 'ACKNOWLEDGED' } }
    );
    assert.equal(workerPatchAlert.status, 403);

    const buyerPostStandby = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
      method: 'POST',
      token: buyerTok,
      body: { workerLabelMasked: 'Staff #1', roleName: 'Server', priorityRank: 1 },
    });
    assert.equal(buyerPostStandby.status, 403);

    // 3. Reject all 5 overlength/non-ASCII Aadhaar/PAN counterexamples with 400 INVALID_MASKED_KYC
    const blockedRawIds = [
      '1234.5678.9012',
      '१२३४५६७८९०१२',
      '1234 5678 9012',
      'ABCDE1234F',
      '12345',
    ];
    for (const rawId of blockedRawIds) {
      for (const docType of ['AADHAAR', 'PAN'] as const) {
        const res = await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', {
          method: 'POST',
          token: workerTok,
          body: { docType, last4Masked: rawId, expiryDate: '2028-06-30' },
        });
        assert.equal(res.status, 400, `Expected 400 for ${docType} input length=${rawId.length}`);
        assert.equal(res.json?.ok, false);
        assert.equal(res.json?.code, 'INVALID_MASKED_KYC');
        assert.ok(!res.text.includes(rawId), 'Response must never echo raw KYC input');
      }
    }

    // 4. Honest 503 DB_UNAVAILABLE when authenticated with valid payload and no PG pool
    const noDbConsent = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents', {
      method: 'POST',
      token: workerTok,
      body: {
        purpose: 'QR_ATTENDANCE',
        granted: true,
        requestType: 'CONSENT',
        locale: 'te',
        policyVersion: 'dpdp-r3-v1',
      },
    });
    assert.equal(noDbConsent.status, 503);
    assert.equal(noDbConsent.json?.code, 'DB_UNAVAILABLE');

    const noDbStandby = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
      method: 'POST',
      token: agencyTok,
      body: { workerLabelMasked: 'Crew #S1', roleName: 'Server', priorityRank: 1 },
    });
    assert.equal(noDbStandby.status, 503);
    assert.equal(noDbStandby.json?.code, 'DB_UNAVAILABLE');
  } finally {
    await stopServer(server);
  }
});

test(
  '[V14.51] Pilot Ops PG16: forced RLS cross-tenant isolation, DB CHECK constraints, append-only dpdp_consents, and HTTP CRUD',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL });
    const { server, baseUrl } = await startServer(pool);
    try {
      const workerTokA = makeToken(WORKER_A, TENANT_A, 'WORKER');
      const buyerTokA = makeToken(BUYER_A, TENANT_A, 'BUYER');
      const agencyTokA = makeToken(AGENCY_A, TENANT_A, 'AGENCY');
      const adminTokB = makeToken(ADMIN_B, TENANT_B, 'ADMIN');

      // 1. Happy-path create across all 4 resources for Tenant A
      const consentRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents', {
        method: 'POST',
        token: workerTokA,
        body: {
          purpose: 'WHATSAPP_ALERTS',
          granted: true,
          requestType: 'CONSENT',
          locale: 'te',
          policyVersion: 'dpdp-r3-v1',
        },
      });
      assert.equal(consentRes.status, 201);
      const consentId = String((consentRes.json?.data as { id: string }).id);

      const kycRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', {
        method: 'POST',
        token: workerTokA,
        body: { docType: 'AADHAAR', last4Masked: '4321', expiryDate: '2028-12-31' },
      });
      assert.equal(kycRes.status, 201);
      const kycId = String((kycRes.json?.data as { id: string }).id);

      const alertRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', {
        method: 'POST',
        token: workerTokA,
        body: { shiftRef: 'BK-2601', alertType: 'RUNNING_LATE', etaMinutes: 15, note: 'Traffic at gate' },
      });
      assert.equal(alertRes.status, 201);
      const alertId = String((alertRes.json?.data as { id: string }).id);

      const standbyRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/standby-pool', {
        method: 'POST',
        token: agencyTokA,
        body: { workerLabelMasked: 'Standby #14', roleName: 'Banquet Server', priorityRank: 1 },
      });
      assert.equal(standbyRes.status, 201);
      const standbyId = String((standbyRes.json?.data as { id: string }).id);

      // 2. Patch alert & standby pool for Tenant A
      const ackRes = await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
        method: 'PATCH',
        token: buyerTokA,
        body: { status: 'ACKNOWLEDGED' },
      });
      assert.equal(ackRes.status, 200);
      assert.equal((ackRes.json?.data as { status: string }).status, 'ACKNOWLEDGED');

      const updStandby = await jsonReq(baseUrl, `/api/v1/pilot-ops/standby-pool/${standbyId}`, {
        method: 'PATCH',
        token: agencyTokA,
        body: { availabilityStatus: 'ASSIGNED', swapReason: 'Covering BK-2601 delay' },
      });
      assert.equal(updStandby.status, 200);
      assert.equal((updStandby.json?.data as { availabilityStatus: string }).availabilityStatus, 'ASSIGNED');

      // 3. Forced RLS cross-tenant isolation: Tenant B sees zero rows and cannot PATCH Tenant A rows
      for (const ep of [
        '/api/v1/pilot-ops/dpdp-consents',
        '/api/v1/pilot-ops/worker-kyc',
        '/api/v1/pilot-ops/shift-alerts',
        '/api/v1/pilot-ops/standby-pool',
      ]) {
        const listB = await jsonReq(baseUrl, ep, { token: adminTokB });
        assert.equal(listB.status, 200);
        const rows = listB.json?.data as Array<{ id: string }>;
        assert.ok(
          !rows.some((r) => [consentId, kycId, alertId, standbyId].includes(r.id)),
          `Cross-tenant leak detected on ${ep}`
        );
      }
      const patchCrossAlert = await jsonReq(baseUrl, `/api/v1/pilot-ops/shift-alerts/${alertId}`, {
        method: 'PATCH',
        token: adminTokB,
        body: { status: 'RESOLVED' },
      });
      assert.equal(patchCrossAlert.status, 404);

      const patchCrossStandby = await jsonReq(baseUrl, `/api/v1/pilot-ops/standby-pool/${standbyId}`, {
        method: 'PATCH',
        token: adminTokB,
        body: { availabilityStatus: 'UNAVAILABLE' },
      });
      assert.equal(patchCrossStandby.status, 404);

      // 4. DB CHECK constraints directly reject raw 12-digit Aadhaar and 10-char PAN
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
            client.query(
              `INSERT INTO atithi_product_v1.worker_kyc_docs
                 (tenant_id, id, worker_user_id, doc_type, last4_masked, expiry_date, status)
               VALUES ($1, $2, $3, 'AADHAAR', '123456789012', '2028-01-01', 'PENDING')`,
              [TENANT_A, crypto.randomUUID(), WORKER_A]
            )
          ),
        (err: unknown) => (err as { code?: string }).code === '23514'
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
            client.query(
              `INSERT INTO atithi_product_v1.worker_kyc_docs
                 (tenant_id, id, worker_user_id, doc_type, last4_masked, expiry_date, status)
               VALUES ($1, $2, $3, 'PAN', 'ABCDE1234F', '2028-01-01', 'PENDING')`,
              [TENANT_A, crypto.randomUUID(), WORKER_A]
            )
          ),
        (err: unknown) => (err as { code?: string }).code === '23514'
      );

      // 5. Append-only dpdp_consents denies UPDATE and DELETE for app_runtime
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
            client.query(
              `UPDATE atithi_product_v1.dpdp_consents SET granted = false WHERE id = $1`,
              [consentId]
            )
          ),
        (err: unknown) => {
          const code = (err as { code?: string }).code;
          return code === '42501' || code === 'P0001';
        }
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
            client.query(`DELETE FROM atithi_product_v1.dpdp_consents WHERE id = $1`, [consentId])
          ),
        (err: unknown) => {
          const code = (err as { code?: string }).code;
          return code === '42501' || code === 'P0001';
        }
      );
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
