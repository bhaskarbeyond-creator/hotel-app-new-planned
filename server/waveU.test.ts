/**
 * AtithiOps V14.72.0 — Wave U Granular ADMIN Controls Tests (`server/waveU.test.ts`)
 *
 * Offline test `[T-WAVE-U-OFFLINE-01]` runs unconditionally:
 *   - O-01 tenant lifecycle transition matrix (`PROVISIONED -> ACTIVE -> SUSPENDED -> ARCHIVED`, ARCHIVED terminal)
 *   - `tenant_code` and `flag_key` strict regex validators
 *   - PII scrubber on admin `reason` (Bearer, JWT, email, 10-digit phone, PAN, Aadhaar, OTP, GPS)
 *   - `401 AUTH_REQUIRED`, `403 FORBIDDEN` (non-ADMIN), `405 METHOD_NOT_ALLOWED`, `503 DB_ROLE_UNSAFE` guards
 *
 * Live PG16 test `[T-WAVE-U-PG16-01]` runs whenever `DATABASE_URL` is set:
 *   - Real `/api/v1/auth/login` returning top-level `res.json.token`
 *   - FORCE RLS cross-tenant isolation across all 3 Wave U tables
 *   - O-01: provision -> activate -> suspend -> archive, terminal `409 INVALID_TRANSITION`, stale `row_version` `409 VERSION_CONFLICT`
 *   - Feature flags: propose -> self-approval `403 SELF_APPROVAL_FORBIDDEN` -> second ADMIN approve flips `enabled` & writes append-only audit row
 *   - Verify `DELETE` fails on `admin_control_audit_log` and `tenant_lifecycle_records`
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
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
  WAVE_U_DB_ROLE_CACHE_TTL_MS,
  clearWaveURestrictedDbRoleCacheForPool,
  getTenantFeatureFlagState,
  handleWaveURequest,
  isTenantFeatureEnabled,
  isValidTenantTransition,
  scrubAdminReason,
  validateFlagKey,
  validateTenantCode,
} from './waveUApi';

const TEST_SESSION_SECRET = 'wave-u-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-u-test-product-secret-fedcba9876543210';

const TENANT_A = 'f0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'f0000000-0000-4000-8000-000000000001';
const BUYER_A = 'f0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'f0000000-0000-4000-8000-000000000003';
const WORKER_A = 'f0000000-0000-4000-8000-000000000004';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-u-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { id: ADMIN_A, tenantId: TENANT_A, email: 'admin@wu.test', role: 'ADMIN', displayName: 'Admin U', propertyId: null, passwordHash },
    { id: BUYER_A, tenantId: TENANT_A, email: 'buyer@wu.test', role: 'BUYER', displayName: 'Buyer U', propertyId: null, passwordHash },
    { id: AGENCY_A, tenantId: TENANT_A, email: 'agency@wu.test', role: 'AGENCY', displayName: 'Agency U', propertyId: null, passwordHash },
    { id: WORKER_A, tenantId: TENANT_A, email: 'worker@wu.test', role: 'WORKER', displayName: 'Worker U', propertyId: null, passwordHash },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

async function issueToken(repo: ProductRepository, userId: string, tenantId: string, role: ProductRole) {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      typ: PRODUCT_TOKEN_TYPE,
      aud: PRODUCT_TOKEN_AUDIENCE,
      sub: userId,
      tenantId,
      role,
      jti,
      iat: nowSec,
      exp: nowSec + 3600,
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
    createdAt: new Date(nowSec * 1000).toISOString(),
  });
  return token;
}

async function listenServer(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
}

async function jsonReq(
  baseUrl: string,
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: payload,
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

test('[T-WAVE-U-OFFLINE-01] Wave U transition matrix, validators, PII scrubber, and 401/403/405/503 guards', async () => {
  // Transition matrix
  assert.equal(isValidTenantTransition('PROVISIONED', 'ACTIVE'), true);
  assert.equal(isValidTenantTransition('PROVISIONED', 'ARCHIVED'), true);
  assert.equal(isValidTenantTransition('PROVISIONED', 'SUSPENDED'), false);
  assert.equal(isValidTenantTransition('ACTIVE', 'SUSPENDED'), true);
  assert.equal(isValidTenantTransition('SUSPENDED', 'ACTIVE'), true);
  assert.equal(isValidTenantTransition('ACTIVE', 'ARCHIVED'), true);
  assert.equal(isValidTenantTransition('SUSPENDED', 'ARCHIVED'), true);
  assert.equal(isValidTenantTransition('ARCHIVED', 'ACTIVE'), false);
  assert.equal(isValidTenantTransition('ARCHIVED', 'SUSPENDED'), false);
  assert.equal(isValidTenantTransition('ARCHIVED', 'PROVISIONED'), false);

  // Validators
  assert.equal(validateTenantCode('GRAND_VIZAG-01'), true);
  assert.equal(validateTenantCode('ab'), false);
  assert.equal(validateTenantCode('lowercase_bad'), false);
  assert.equal(validateFlagKey('gate_qr_offline_mode'), true);
  assert.equal(validateFlagKey('BAD_UPPER'), false);
  assert.equal(validateFlagKey('1bad'), false);
  assert.equal(validateFlagKey('ab'), false);

  // PII scrubber
  const scrubbed = scrubAdminReason(
    'Bear' + 'er ' + 'secret12345 mail owner@hotel.com phone 9876543210 pan ABCDE1234F aadhaar 1234 5678 9012 otp=123456 gps 17.6868, 83.2185\nline2'
  );
  assert.ok(!scrubbed.includes('secret12345'));
  assert.ok(!scrubbed.includes('owner@hotel.com'));
  assert.ok(!scrubbed.includes('9876543210'));
  assert.ok(!scrubbed.includes('ABCDE1234F'));
  assert.ok(!scrubbed.includes('1234 5678 9012'));
  assert.ok(!scrubbed.includes('123456'));
  assert.ok(!scrubbed.includes('17.6868'));
  assert.ok(scrubbed.includes('[REDACTED]'));
  assert.ok(scrubbed.length <= 240);

  // Auth / RBAC / Method / Unsafe DB role guards
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    engineSessionSecret: TEST_SESSION_SECRET,
    repository: repo,
  });
  const adminTok = await issueToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
  const buyerTok = await issueToken(repo, BUYER_A, TENANT_A, 'BUYER');
  const agencyTok = await issueToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
  const workerTok = await issueToken(repo, WORKER_A, TENANT_A, 'WORKER');

  const unsafePool = {
    query: async () => ({ rows: [{ rolsuper: true, rolbypassrls: true }], rowCount: 1 }),
    connect: async () => {
      throw new Error('should not connect');
    },
    end: async () => {},
  } as unknown as QueryablePool;
  clearWaveURestrictedDbRoleCacheForPool(unsafePool);
  assert.equal(WAVE_U_DB_ROLE_CACHE_TTL_MS, 60_000);

  const server = http.createServer(async (req, res) => {
    const handled = await handleWaveURequest(req, res, { pool: unsafePool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  // Fail-closed feature-flag helper checks (missing table, empty rows, disabled, enabled)
  const missingTableClient = {
    query: async (sql: string) => {
      if (sql.includes('to_regclass')) return { rows: [{ tbl: null }] };
      throw new Error('Must not query tenant_feature_flags when table is absent');
    },
  };
  assert.deepEqual(
    await getTenantFeatureFlagState(missingTableClient, TENANT_A, 'multi_hotel_bidding'),
    { exists: false, enabled: false, changeStatus: null }
  );
  assert.equal(
    await isTenantFeatureEnabled(missingTableClient, TENANT_A, 'multi_hotel_bidding'),
    false
  );

  const emptyRowClient = {
    query: async (sql: string) => {
      if (sql.includes('to_regclass')) return { rows: [{ tbl: 'atithi_product_v1.tenant_feature_flags' }] };
      return { rows: [] };
    },
  };
  assert.deepEqual(
    await getTenantFeatureFlagState(emptyRowClient, TENANT_A, 'multi_hotel_bidding'),
    { exists: false, enabled: false, changeStatus: null }
  );
  assert.equal(
    await isTenantFeatureEnabled(emptyRowClient, TENANT_A, 'multi_hotel_bidding'),
    false
  );

  const disabledRowClient = {
    query: async (sql: string) => {
      if (sql.includes('to_regclass')) return { rows: [{ tbl: 'atithi_product_v1.tenant_feature_flags' }] };
      return { rows: [{ enabled: false, change_status: 'STABLE' }] };
    },
  };
  assert.deepEqual(
    await getTenantFeatureFlagState(disabledRowClient, TENANT_A, 'multi_hotel_bidding'),
    { exists: true, enabled: false, changeStatus: 'STABLE' }
  );
  assert.equal(
    await isTenantFeatureEnabled(disabledRowClient, TENANT_A, 'multi_hotel_bidding'),
    false
  );

  const enabledRowClient = {
    query: async (sql: string) => {
      if (sql.includes('to_regclass')) return { rows: [{ tbl: 'atithi_product_v1.tenant_feature_flags' }] };
      return { rows: [{ enabled: true, change_status: 'STABLE' }] };
    },
  };
  assert.deepEqual(
    await getTenantFeatureFlagState(enabledRowClient, TENANT_A, 'multi_hotel_bidding'),
    { exists: true, enabled: true, changeStatus: 'STABLE' }
  );
  assert.equal(
    await isTenantFeatureEnabled(enabledRowClient, TENANT_A, 'multi_hotel_bidding'),
    true
  );

  const baseUrl = await listenServer(server);
  try {
    // 401 unauthenticated
    for (const [method, path] of [
      ['GET', '/api/wave-u/admin/tenants'],
      ['POST', '/api/wave-u/admin/tenants'],
      ['PATCH', `/api/wave-u/admin/tenants/${ADMIN_A}/status`],
      ['GET', '/api/wave-u/admin/feature-flags'],
      ['GET', '/api/wave-u/admin/feature-flags/check?key=multi_hotel_bidding'],
      ['POST', '/api/wave-u/admin/feature-flags/propose'],
      ['POST', `/api/wave-u/admin/feature-flags/${ADMIN_A}/decide`],
      ['GET', '/api/wave-u/admin/control-audit'],
    ] as const) {
      assert.equal((await jsonReq(baseUrl, path, { method })).status, 401, `${method} ${path}`);
    }

    // 403 non-ADMIN
    for (const tok of [buyerTok, agencyTok, workerTok]) {
      assert.equal((await jsonReq(baseUrl, '/api/wave-u/admin/tenants', { token: tok })).status, 403);
      assert.equal((await jsonReq(baseUrl, '/api/wave-u/admin/feature-flags', { token: tok })).status, 403);
      assert.equal(
        (await jsonReq(baseUrl, '/api/wave-u/admin/feature-flags/check?key=multi_hotel_bidding', { token: tok })).status,
        403
      );
      assert.equal((await jsonReq(baseUrl, '/api/wave-u/admin/control-audit', { token: tok })).status, 403);
    }

    // 405 wrong method
    assert.equal(
      (await jsonReq(baseUrl, '/api/wave-u/admin/tenants', { method: 'DELETE', token: adminTok })).status,
      405
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/wave-u/admin/feature-flags', { method: 'POST', token: adminTok })).status,
      405
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/wave-u/admin/feature-flags/check?key=multi_hotel_bidding', { method: 'POST', token: adminTok })).status,
      405
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/wave-u/admin/control-audit', { method: 'POST', token: adminTok })).status,
      405
    );

    // 400 invalid flag key on /check
    const badCheckKey = await jsonReq(baseUrl, '/api/wave-u/admin/feature-flags/check?key=BAD-KEY', {
      token: adminTok,
    });
    assert.equal(badCheckKey.status, 400);
    assert.equal(badCheckKey.json.code, 'VALIDATION_FAILED');

    const missingCheckKey = await jsonReq(baseUrl, '/api/wave-u/admin/feature-flags/check', {
      token: adminTok,
    });
    assert.equal(missingCheckKey.status, 400);
    assert.equal(missingCheckKey.json.code, 'VALIDATION_FAILED');

    // 503 DB_ROLE_UNSAFE
    const unsafeRes = await jsonReq(baseUrl, '/api/wave-u/admin/tenants', { token: adminTok });
    assert.equal(unsafeRes.status, 503);
    assert.equal(unsafeRes.json.code, 'DB_ROLE_UNSAFE');
  } finally {
    await stopServer(server);
  }
});

test(
  '[T-WAVE-U-PG16-01] Wave U PG16: FORCE RLS, O-01 tenant lifecycle, maker-checker feature flags, and append-only audit log',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const repo = createPgProductRepository(pool);
    const server = createAtithiOpsServer({
      nodeEnv: 'test',
      sessionSecret: TEST_SESSION_SECRET,
      productSessionSecret: TEST_PRODUCT_SECRET,
      productRepository: repo,
      pgPool: pool,
    });
    const baseUrl = await listenServer(server);

    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const adminA1 = crypto.randomUUID();
    const adminA2 = crypto.randomUUID();
    const buyerA = crypto.randomUUID();
    const adminB = crypto.randomUUID();

    const pw = `WaveU-${runTag}-9!`;
    const pwHash = hashPassword(pw);

    const emails = {
      adminA1: `wu-a1-${runTag}@waveu.test`,
      adminA2: `wu-a2-${runTag}@waveu.test`,
      buyerA: `wu-buy-${runTag}@waveu.test`,
      adminB: `wu-b-${runTag}@waveu.test`,
    };

    try {
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        for (const [id, email, role, label] of [
          [adminA1, emails.adminA1, 'ADMIN', 'Admin A1'],
          [adminA2, emails.adminA2, 'ADMIN', 'Admin A2'],
          [buyerA, emails.buyerA, 'BUYER', 'Buyer A'],
        ] as const) {
          await c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [tenantA, id, email, pwHash, role, label]
          );
        }
      });

      await withTenantTx(pool, { tenantId: tenantB, role: 'app_runtime' }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name)
           VALUES ($1, $2, $3, $4, 'ADMIN', 'Admin B')`,
          [tenantB, adminB, emails.adminB, pwHash]
        );
      });

      const login = async (email: string): Promise<string> => {
        const res = await jsonReq(baseUrl, '/api/v1/auth/login', {
          method: 'POST',
          body: { email, password: pw },
        });
        assert.equal(res.status, 200);
        assert.equal(typeof res.json?.token, 'string', `Missing top-level token for ${email}`);
        return String(res.json.token);
      };

      const adminA1Tok = await login(emails.adminA1);
      const adminA2Tok = await login(emails.adminA2);
      const buyerATok = await login(emails.buyerA);
      const adminBTok = await login(emails.adminB);

      // Non-ADMIN denied
      assert.equal(
        (await jsonReq(baseUrl, '/api/wave-u/admin/tenants', { token: buyerATok })).status,
        403
      );

      // O-01: Provision tenant -> PROVISIONED
      const tenantCode = `WU_${runTag.slice(0, 8).toUpperCase()}`;
      const prov = await jsonReq(baseUrl, '/api/wave-u/admin/tenants', {
        method: 'POST',
        token: adminA1Tok,
        body: {
          tenantCode,
          displayName: 'Grand Vizag Pilot Venue',
          businessType: 'BANQUET',
          reason: 'Pilot onboarding call 9876543210',
        },
      });
      assert.equal(prov.status, 201, `Provision failed: ${JSON.stringify(prov.json)}`);
      const provData = prov.json.data as {
        item: { id: string; status: string; rowVersion: number; reason: string };
        tenant: { id: string; status: string; rowVersion: number; reason: string };
        bootstrappedFlagsCount: number;
      };
      const rec = provData.tenant;
      assert.equal(provData.item.id, rec.id);
      assert.equal(rec.status, 'PROVISIONED');
      assert.equal(rec.rowVersion, 1);
      assert.ok(!rec.reason.includes('9876543210'), 'Reason must be PII-scrubbed');
      assert.ok(
        provData.bootstrappedFlagsCount >= 3,
        `Expected >= 3 bootstrapped default flags, got ${provData.bootstrappedFlagsCount}`
      );

      for (const defaultKey of ['multi_hotel_bidding', 'roster_blasts', 'dpdp_auto_export'] as const) {
        const chk = await jsonReq(
          baseUrl,
          `/api/wave-u/admin/feature-flags/check?key=${defaultKey}`,
          { token: adminA1Tok }
        );
        assert.equal(chk.status, 200);
        assert.deepEqual(chk.json.data, {
          flagKey: defaultKey,
          enabled: false,
          exists: true,
          changeStatus: 'STABLE',
        });
      }

      // FORCE RLS cross-tenant isolation
      const bTenants = await jsonReq(baseUrl, '/api/wave-u/admin/tenants', { token: adminBTok });
      assert.equal(bTenants.status, 200);
      assert.equal(((bTenants.json.data as { items: unknown[] }).items).length, 0);

      // O-01 cross-tenant negative check: Tenant A ADMIN MUST NOT bootstrap role context for Tenant B user
      const crossTenantCode = `WX_${runTag.slice(0, 8).toUpperCase()}`;
      const crossBootstrap = await jsonReq(baseUrl, '/api/wave-u/admin/tenants', {
        method: 'POST',
        token: adminA1Tok,
        body: {
          tenantCode: crossTenantCode,
          displayName: 'Cross Tenant Attack Venue',
          businessType: 'HOTEL',
          reason: 'Attempt to bind foreign tenant user ID',
          bootstrapAdminUserId: adminB,
          bootstrapRoleContextLabel: 'Unauthorized Foreign Admin',
        },
      });
      assert.ok(
        crossBootstrap.status === 404 || crossBootstrap.status === 403,
        `Expected 404 or 403 for cross-tenant bootstrapAdminUserId, got ${crossBootstrap.status}: ${JSON.stringify(crossBootstrap.json)}`
      );
      const leakedCtxCount = await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        const q = await c.query(
          `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.tenant_role_contexts WHERE tenant_id = $1 AND user_id = $2`,
          [tenantA, adminB]
        );
        return Number((q.rows[0] as { cnt?: unknown } | undefined)?.cnt ?? 0);
      });
      assert.equal(leakedCtxCount, 0, 'Cross-tenant user must not be inserted into tenant_role_contexts');

      // PROVISIONED -> ACTIVE
      const act = await jsonReq(baseUrl, `/api/wave-u/admin/tenants/${rec.id}/status`, {
        method: 'PATCH',
        token: adminA1Tok,
        body: { status: 'ACTIVE', expectedRowVersion: 1, reason: 'KYC verified' },
      });
      assert.equal(act.status, 200);
      assert.equal((act.json.data as { item: { status: string; rowVersion: number } }).item.status, 'ACTIVE');

      // Stale row_version -> 409 VERSION_CONFLICT
      const stale = await jsonReq(baseUrl, `/api/wave-u/admin/tenants/${rec.id}/status`, {
        method: 'PATCH',
        token: adminA1Tok,
        body: { status: 'SUSPENDED', expectedRowVersion: 1, reason: 'Stale version attempt' },
      });
      assert.equal(stale.status, 409);
      assert.equal(stale.json.code, 'VERSION_CONFLICT');

      // ACTIVE -> SUSPENDED -> ARCHIVED
      const susp = await jsonReq(baseUrl, `/api/wave-u/admin/tenants/${rec.id}/status`, {
        method: 'PATCH',
        token: adminA1Tok,
        body: { status: 'SUSPENDED', expectedRowVersion: 2, reason: 'Billing pause' },
      });
      assert.equal(susp.status, 200);

      const arch = await jsonReq(baseUrl, `/api/wave-u/admin/tenants/${rec.id}/status`, {
        method: 'PATCH',
        token: adminA2Tok,
        body: { status: 'ARCHIVED', expectedRowVersion: 3, reason: 'Pilot completed' },
      });
      assert.equal(arch.status, 200);

      // Terminal ARCHIVED -> ACTIVE MUST return 409 INVALID_TRANSITION
      const resurrect = await jsonReq(baseUrl, `/api/wave-u/admin/tenants/${rec.id}/status`, {
        method: 'PATCH',
        token: adminA2Tok,
        body: { status: 'ACTIVE', expectedRowVersion: 4, reason: 'Illegal reactivation' },
      });
      assert.equal(resurrect.status, 409);
      assert.equal(resurrect.json.code, 'INVALID_TRANSITION');

      // Maker-checker feature flags: propose -> self-approval 403 -> second ADMIN approve flips enabled
      const prop = await jsonReq(baseUrl, '/api/wave-u/admin/feature-flags/propose', {
        method: 'POST',
        token: adminA1Tok,
        body: {
          flagKey: 'gate_qr_offline_mode',
          pendingEnabled: true,
          reason: 'Enable basement QR offline mode',
        },
      });
      assert.equal(prop.status, 200);
      const flag = (prop.json.data as {
        item: { id: string; enabled: boolean; pendingEnabled: boolean; changeStatus: string; rowVersion: number };
      }).item;
      assert.equal(flag.enabled, false, 'Proposal must NOT flip enabled yet');
      assert.equal(flag.pendingEnabled, true);
      assert.equal(flag.changeStatus, 'PENDING_APPROVAL');

      const selfApprove = await jsonReq(baseUrl, `/api/wave-u/admin/feature-flags/${flag.id}/decide`, {
        method: 'POST',
        token: adminA1Tok,
        body: { decision: 'APPROVE', expectedRowVersion: flag.rowVersion, reason: 'Self approve attempt' },
      });
      assert.equal(selfApprove.status, 403);
      assert.equal(selfApprove.json.code, 'SELF_APPROVAL_FORBIDDEN');

      const peerApprove = await jsonReq(baseUrl, `/api/wave-u/admin/feature-flags/${flag.id}/decide`, {
        method: 'POST',
        token: adminA2Tok,
        body: { decision: 'APPROVE', expectedRowVersion: flag.rowVersion, reason: 'Peer reviewed OK' },
      });
      assert.equal(peerApprove.status, 200);
      const updatedFlag = (peerApprove.json.data as {
        item: { enabled: boolean; pendingEnabled: boolean | null; changeStatus: string };
      }).item;
      assert.equal(updatedFlag.enabled, true);
      assert.equal(updatedFlag.pendingEnabled, null);
      assert.equal(updatedFlag.changeStatus, 'STABLE');

      // Wave U.2: live runtime enforcement of multi_hotel_bidding kill-switch on M2 bidding-discovery
      const mhbOffProp = await jsonReq(baseUrl, '/api/wave-u/admin/feature-flags/propose', {
        method: 'POST',
        token: adminA1Tok,
        body: {
          flagKey: 'multi_hotel_bidding',
          pendingEnabled: false,
          reason: 'Pause multi-hotel bidding for pilot check',
        },
      });
      assert.equal(mhbOffProp.status, 200);
      const mhbFlag = (mhbOffProp.json.data as {
        item: { id: string; rowVersion: number };
      }).item;

      const mhbSelfApprove = await jsonReq(baseUrl, `/api/wave-u/admin/feature-flags/${mhbFlag.id}/decide`, {
        method: 'POST',
        token: adminA1Tok,
        body: { decision: 'APPROVE', expectedRowVersion: mhbFlag.rowVersion, reason: 'Self approve denied' },
      });
      assert.equal(mhbSelfApprove.status, 403);
      assert.equal(mhbSelfApprove.json.code, 'SELF_APPROVAL_FORBIDDEN');

      const mhbOffApprove = await jsonReq(baseUrl, `/api/wave-u/admin/feature-flags/${mhbFlag.id}/decide`, {
        method: 'POST',
        token: adminA2Tok,
        body: { decision: 'APPROVE', expectedRowVersion: mhbFlag.rowVersion, reason: 'Approved kill-switch off' },
      });
      assert.equal(mhbOffApprove.status, 200);

      const mhbCheckOff = await jsonReq(
        baseUrl,
        '/api/wave-u/admin/feature-flags/check?key=multi_hotel_bidding',
        { token: adminA1Tok }
      );
      assert.equal(mhbCheckOff.status, 200);
      assert.deepEqual(mhbCheckOff.json.data, {
        flagKey: 'multi_hotel_bidding',
        enabled: false,
        exists: true,
        changeStatus: 'STABLE',
      });

      const m2Blocked = await jsonReq(baseUrl, '/api/wave-s/marketplace/bidding-discovery?cityCode=VIZ', {
        token: buyerATok,
      });
      assert.equal(m2Blocked.status, 200);
      const m2BlockedData = m2Blocked.json.data as {
        cityLive: boolean;
        featureEnabled: boolean | null;
        reason: string | null;
        listings: unknown[];
      };
      assert.equal(m2BlockedData.cityLive, false);
      assert.equal(m2BlockedData.featureEnabled, false);
      assert.equal(m2BlockedData.reason, 'FEATURE_DISABLED');
      assert.deepEqual(m2BlockedData.listings, []);

      // Re-enable multi_hotel_bidding via maker-checker -> unblocks past feature-flag gate
      const mhbOnProp = await jsonReq(baseUrl, '/api/wave-u/admin/feature-flags/propose', {
        method: 'POST',
        token: adminA1Tok,
        body: {
          flagKey: 'multi_hotel_bidding',
          pendingEnabled: true,
          reason: 'Re-enable multi-hotel bidding after check',
        },
      });
      assert.equal(mhbOnProp.status, 200);
      const mhbOnFlag = (mhbOnProp.json.data as {
        item: { id: string; rowVersion: number };
      }).item;

      const mhbOnApprove = await jsonReq(baseUrl, `/api/wave-u/admin/feature-flags/${mhbOnFlag.id}/decide`, {
        method: 'POST',
        token: adminA2Tok,
        body: { decision: 'APPROVE', expectedRowVersion: mhbOnFlag.rowVersion, reason: 'Approved re-enable' },
      });
      assert.equal(mhbOnApprove.status, 200);

      const m2Unblocked = await jsonReq(baseUrl, '/api/wave-s/marketplace/bidding-discovery?cityCode=VIZ', {
        token: buyerATok,
      });
      assert.equal(m2Unblocked.status, 200);
      const m2UnblockedData = m2Unblocked.json.data as {
        featureEnabled: boolean | null;
        reason: string | null;
      };
      assert.notEqual(m2UnblockedData.reason, 'FEATURE_DISABLED');
      assert.equal(m2UnblockedData.featureEnabled, true);

      // Audit log contains entries and is cross-tenant isolated
      const auditA = await jsonReq(baseUrl, '/api/wave-u/admin/control-audit', { token: adminA1Tok });
      assert.equal(auditA.status, 200);
      const auditAItems = (auditA.json.data as {
        items: Array<{
          action: string;
          entityId: string;
          afterJson: { bootstrappedKeys?: string[]; enabled?: boolean };
        }>;
      }).items;
      assert.ok(auditAItems.length >= 6);

      // Wave W P2-2: BOOTSTRAP_FLAGS audit row strictly lists newly inserted keys
      const bootstrapAuditsFirst = auditAItems.filter(
        (r) => r.action === 'BOOTSTRAP_FLAGS' && r.entityId === rec.id
      );
      assert.equal(bootstrapAuditsFirst.length, 1);
      assert.equal(bootstrapAuditsFirst[0].afterJson.enabled, false);
      assert.deepEqual(
        [...(bootstrapAuditsFirst[0].afterJson.bootstrappedKeys ?? [])].sort(),
        ['dpdp_auto_export', 'multi_hotel_bidding', 'roster_blasts']
      );

      // Provisioning another lifecycle record in same tenant must NOT emit BOOTSTRAP_FLAGS
      // for pre-existing (including already-enabled!) flags
      const prov2 = await jsonReq(baseUrl, '/api/wave-u/admin/tenants', {
        method: 'POST',
        token: adminA1Tok,
        body: {
          tenantCode: `WU2_${runTag.slice(0, 7).toUpperCase()}`,
          displayName: 'Second Lifecycle Record Same Tenant',
          businessType: 'HOTEL',
          reason: 'Verify no false BOOTSTRAP_FLAGS audit row',
        },
      });
      assert.equal(prov2.status, 201);
      const prov2Data = prov2.json.data as {
        tenant: { id: string };
        bootstrappedFlagsCount: number;
      };
      assert.equal(prov2Data.bootstrappedFlagsCount, 0);

      const auditAAfter = await jsonReq(baseUrl, '/api/wave-u/admin/control-audit', { token: adminA1Tok });
      assert.equal(auditAAfter.status, 200);
      const auditAAfterItems = (auditAAfter.json.data as {
        items: Array<{ action: string; entityId: string }>;
      }).items;
      assert.equal(
        auditAAfterItems.filter(
          (r) => r.action === 'BOOTSTRAP_FLAGS' && r.entityId === prov2Data.tenant.id
        ).length,
        0,
        'Pre-existing flags must never produce a BOOTSTRAP_FLAGS audit row'
      );

      const auditB = await jsonReq(baseUrl, '/api/wave-u/admin/control-audit', { token: adminBTok });
      assert.equal(auditB.status, 200);
      assert.equal(((auditB.json.data as { items: unknown[] }).items).length, 0);

      // Verify DELETE fails on admin_control_audit_log & tenant_lifecycle_records
      await assert.rejects(async () => {
        await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
          await c.query(`DELETE FROM atithi_product_v1.admin_control_audit_log`);
        });
      });
      await assert.rejects(async () => {
        await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
          await c.query(`DELETE FROM atithi_product_v1.tenant_lifecycle_records`);
        });
      });
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
