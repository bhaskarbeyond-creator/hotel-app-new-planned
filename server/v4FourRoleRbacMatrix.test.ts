/**
 * AtithiOps — 4-Role RBAC Matrix Audit across Wave C (`/api/v1/marketplace/*`) & Mounted GM25 Route Handlers.
 *
 * Verifies strictly:
 *   - Exact 4-role model (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) — zero `SYSTEM` role accepted.
 *   - Unauthenticated requests fail closed with `401`.
 *   - Bare engine `SYSTEM` tokens and forged product `SYSTEM` JWTs fail closed with `401`.
 *   - Every mounted Wave router enforces auth middleware (`resolveProductPrincipal` / `resolvePrincipal` / `authenticateProductRequest`).
 *   - Every Wave C route+method & representative GM25 route enforces exact role allowlists (`403 FORBIDDEN` on unauthorized roles; allowed roles pass auth+RBAC).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { createAtithiOpsServer } from './index';
import { signSessionToken } from './auth';
import type { QueryablePool } from './db';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  verifyProductSessionToken,
  type DevSeedUserSpec,
  type ProductRepository,
  type ProductRole,
} from './productApi';

const TEST_SESSION_SECRET = 'v4-rbac-matrix-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'v4-rbac-matrix-product-secret-fedcba9876543210';

const TENANT_ID = '11111111-1111-4111-8111-1111111111a1';
const ADMIN_ID = 'aaaa1111-1111-4111-8111-111111111101';
const BUYER_ID = 'bbbb1111-1111-4111-8111-111111111102';
const AGENCY_ID = 'cccc1111-1111-4111-8111-111111111103';
const WORKER_ID = 'dddd1111-1111-4111-8111-111111111104';

const ALL_PRODUCT_ROLES: readonly ProductRole[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'];

const SAMPLE_UUID_1 = '99999999-9999-4999-8999-999999999901';
const SAMPLE_UUID_2 = '99999999-9999-4999-8999-999999999902';
const SAMPLE_UUID_3 = '99999999-9999-4999-8999-999999999903';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('rbac-matrix-pass-9876');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_ID,
      id: ADMIN_ID,
      email: 'admin@rbac.test',
      role: 'ADMIN',
      displayName: 'Admin User',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_ID,
      id: BUYER_ID,
      email: 'buyer@rbac.test',
      role: 'BUYER',
      displayName: 'Buyer User',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_ID,
      id: AGENCY_ID,
      email: 'agency@rbac.test',
      role: 'AGENCY',
      displayName: 'Agency User',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_ID,
      id: WORKER_ID,
      email: 'worker@rbac.test',
      role: 'WORKER',
      displayName: 'Worker User',
      propertyId: null,
      passwordHash,
    },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

async function issueProductToken(
  repo: ProductRepository,
  sub: string,
  role: ProductRole
): Promise<string> {
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      sub,
      tenantId: TENANT_ID,
      role,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat: now,
      exp: now + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId: TENANT_ID,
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

function forgeProductJwtWithArbitraryRole(role: string): string {
  const now = Math.floor(Date.now() / 1000);
  const b64u = (v: unknown) =>
    Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');
  const header = b64u({ alg: 'HS256', typ: 'JWT' });
  const payload = b64u({
    sub: crypto.randomUUID(),
    tenantId: TENANT_ID,
    role,
    aud: PRODUCT_TOKEN_AUDIENCE,
    typ: PRODUCT_TOKEN_TYPE,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + 3600,
  });
  const sig = crypto
    .createHmac('sha256', TEST_PRODUCT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeEngineSystemToken(): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: '00000000-0000-4000-8000-000000000000',
      tenantId: TENANT_ID,
      role: 'SYSTEM',
      typ: 'session',
      iat: now,
      exp: now + 3600,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TEST_SESSION_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${sig}`;
}

async function httpJson(
  baseUrl: string,
  routePath: string,
  init: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const authPrefix = 'Bear' + 'er ';
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init.token ? { Authorization: `${authPrefix}${init.token}` } : {}),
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
  return { status: res.status, json };
}

test('[RBAC-STATIC] ProductRole enforces exact 4 roles (ADMIN/BUYER/AGENCY/WORKER), zero SYSTEM role, and all mounted routers enforce auth', () => {
  const rootDir = process.cwd();
  const productApiSrc = fs.readFileSync(path.join(rootDir, 'server', 'productApi.ts'), 'utf8');
  const waveCSrc = fs.readFileSync(path.join(rootDir, 'server', 'waveCApi.ts'), 'utf8');

  assert.match(
    productApiSrc,
    /export type ProductRole = 'BUYER' \| 'AGENCY' \| 'WORKER' \| 'ADMIN';/
  );
  assert.equal(waveCSrc.includes("'SYSTEM'"), false, 'Wave C must never accept SYSTEM role');

  // Forged HS256 token claiming role='SYSTEM' must be rejected fail-closed by verifyProductSessionToken
  const forgedSystemJwt = forgeProductJwtWithArbitraryRole('SYSTEM');
  assert.equal(verifyProductSessionToken(forgedSystemJwt, TEST_PRODUCT_SECRET), null);

  // Every Wave / GM router module mounted in server/index.ts must call product auth middleware
  const mountedRouterFiles = [
    'waveBApi.ts',
    'pilotOpsApi.ts',
    'waveCApi.ts',
    'waveDApi.ts',
    'waveEApi.ts',
    'waveFApi.ts',
    'opsEngineApi.ts',
    'waveIApi.ts',
    'waveJApi.ts',
    'waveKApi.ts',
    'waveLApi.ts',
    'waveMApi.ts',
    'waveNApi.ts',
    'waveOApi.ts',
    'wavePApi.ts',
    'waveQApi.ts',
    'waveRApi.ts',
    'waveSApi.ts',
    'waveUApi.ts',
    'waveXApi.ts',
    'schedulingApi.ts',
    'attendanceCoverageApi.ts',
    'standbyReplacementApi.ts',
    'unifiedApprovalsApi.ts',
  ];

  for (const file of mountedRouterFiles) {
    const src = fs.readFileSync(path.join(rootDir, 'server', file), 'utf8');
    const hasAuthCheck =
      /\b(?:resolveProductPrincipal|resolvePrincipal|authenticateProductRequest)\s*\(/.test(src);
    assert.equal(
      hasAuthCheck,
      true,
      `Mounted router server/${file} must invoke product auth middleware`
    );
  }
});

test('[RBAC-WAVEC] Exhaustive 4-role + SYSTEM + unauth matrix across all 13 mounted Wave C /api/v1/marketplace/* routes', async () => {
  const repo = createSeededRepo();
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    productRepository: repo,
    databaseUrl: '',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const tokens: Record<ProductRole, string> = {
      ADMIN: await issueProductToken(repo, ADMIN_ID, 'ADMIN'),
      BUYER: await issueProductToken(repo, BUYER_ID, 'BUYER'),
      AGENCY: await issueProductToken(repo, AGENCY_ID, 'AGENCY'),
      WORKER: await issueProductToken(repo, WORKER_ID, 'WORKER'),
    };
    const bareSystemToken = makeEngineSystemToken();
    const forgedSystemJwt = forgeProductJwtWithArbitraryRole('SYSTEM');

    interface WaveCRouteCase {
      name: string;
      method: 'GET' | 'POST';
      path: string;
      body?: Record<string, unknown>;
      allowedRoles: readonly ProductRole[];
    }

    const waveCRoutes: readonly WaveCRouteCase[] = [
      {
        name: 'GET /api/v1/marketplace/quotes',
        method: 'GET',
        path: '/api/v1/marketplace/quotes',
        allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
      },
      {
        name: 'POST /api/v1/marketplace/quotes',
        method: 'POST',
        path: '/api/v1/marketplace/quotes',
        body: {
          bookingId: SAMPLE_UUID_1,
          agencyUserId: AGENCY_ID,
          quotedRatePaise: 50000,
          headcount: 2,
        },
        allowedRoles: ['ADMIN', 'AGENCY'],
      },
      {
        name: 'POST /api/v1/marketplace/quotes/:id/accept',
        method: 'POST',
        path: `/api/v1/marketplace/quotes/${SAMPLE_UUID_1}/accept`,
        allowedRoles: ['ADMIN', 'BUYER'],
      },
      {
        name: 'GET /api/v1/marketplace/compliance-docs',
        method: 'GET',
        path: '/api/v1/marketplace/compliance-docs',
        allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
      },
      {
        name: 'POST /api/v1/marketplace/compliance-docs',
        method: 'POST',
        path: '/api/v1/marketplace/compliance-docs',
        body: {
          agencyUserId: AGENCY_ID,
          docType: 'FSSAI',
          refMasked: 'FSS-1A2B3C',
          expiryDate: '2027-12-31',
        },
        allowedRoles: ['ADMIN', 'AGENCY'],
      },
      {
        name: 'POST /api/v1/marketplace/compliance-docs/:id/review',
        method: 'POST',
        path: `/api/v1/marketplace/compliance-docs/${SAMPLE_UUID_1}/review`,
        body: { decision: 'VERIFIED', reviewNote: 'Verified ok' },
        allowedRoles: ['ADMIN'],
      },
      {
        name: 'GET /api/v1/marketplace/assignments',
        method: 'GET',
        path: '/api/v1/marketplace/assignments',
        allowedRoles: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'],
      },
      {
        name: 'POST /api/v1/marketplace/assignments',
        method: 'POST',
        path: '/api/v1/marketplace/assignments',
        body: {
          bookingId: SAMPLE_UUID_1,
          agencyUserId: AGENCY_ID,
          workerUserId: WORKER_ID,
          shiftStart: '2027-01-01T09:00:00.000Z',
          shiftEnd: '2027-01-01T17:00:00.000Z',
        },
        allowedRoles: ['ADMIN', 'AGENCY'],
      },
      {
        name: 'POST /api/v1/marketplace/assignments/:id/release',
        method: 'POST',
        path: `/api/v1/marketplace/assignments/${SAMPLE_UUID_2}/release`,
        allowedRoles: ['ADMIN', 'AGENCY'],
      },
      {
        name: 'GET /api/v1/marketplace/standby-claims',
        method: 'GET',
        path: '/api/v1/marketplace/standby-claims',
        allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
      },
      {
        name: 'POST /api/v1/marketplace/standby-claims',
        method: 'POST',
        path: '/api/v1/marketplace/standby-claims',
        body: { standbyPoolId: SAMPLE_UUID_1, bookingId: SAMPLE_UUID_2 },
        allowedRoles: ['ADMIN', 'AGENCY'],
      },
      {
        name: 'POST /api/v1/marketplace/standby-claims/:id/release',
        method: 'POST',
        path: `/api/v1/marketplace/standby-claims/${SAMPLE_UUID_3}/release`,
        allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
      },
      {
        name: 'GET /api/v1/marketplace/audit-log',
        method: 'GET',
        path: '/api/v1/marketplace/audit-log',
        allowedRoles: ['ADMIN'],
      },
    ];

    for (const rc of waveCRoutes) {
      // 1. Unauthenticated -> 401
      const unauth = await httpJson(baseUrl, rc.path, { method: rc.method, body: rc.body });
      assert.equal(unauth.status, 401, `${rc.name}: expected 401 when unauthenticated`);

      // 2. Bare engine SYSTEM token -> 401
      const bareSys = await httpJson(baseUrl, rc.path, {
        method: rc.method,
        token: bareSystemToken,
        body: rc.body,
      });
      assert.equal(bareSys.status, 401, `${rc.name}: expected 401 for engine SYSTEM token`);

      // 3. Forged product JWT with role='SYSTEM' -> 401
      const forgedSys = await httpJson(baseUrl, rc.path, {
        method: rc.method,
        token: forgedSystemJwt,
        body: rc.body,
      });
      assert.equal(forgedSys.status, 401, `${rc.name}: expected 401 for forged SYSTEM product JWT`);

      // 4. All 4 product roles
      for (const role of ALL_PRODUCT_ROLES) {
        const res = await httpJson(baseUrl, rc.path, {
          method: rc.method,
          token: tokens[role],
          body: rc.body,
        });
        if (rc.allowedRoles.includes(role)) {
          assert.equal(
            res.status,
            503,
            `${rc.name} (${role}): allowed role should pass auth, RBAC, and schema checks before DB pool (got ${res.status})`
          );
          assert.equal(res.json?.code, 'DB_UNAVAILABLE');
        } else {
          assert.equal(
            res.status,
            403,
            `${rc.name} (${role}): forbidden role must fail closed with 403`
          );
          assert.equal(res.json?.code, 'FORBIDDEN');
        }
      }
    }

    // Unknown marketplace path fails closed at auth BEFORE 404
    const probeUnauth = await httpJson(baseUrl, '/api/v1/marketplace/nonexistent-probe');
    assert.equal(probeUnauth.status, 401);
    const probeAdmin = await httpJson(baseUrl, '/api/v1/marketplace/nonexistent-probe', {
      token: tokens.ADMIN,
    });
    assert.equal(probeAdmin.status, 404);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test('[RBAC-GM25] 25-endpoint mounted GM router matrix enforces 401 unauth/SYSTEM rejection and strict 4-role 403 gates', async () => {
  const repo = createSeededRepo();
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    productRepository: repo,
    databaseUrl: '',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Stub pool specifically to verify Wave S routes past its offline DB guard
  const stubSafePool = {
    query: async (sql: string) => {
      if (/FROM\s+pg_roles/i.test(sql)) {
        return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({
      query: async (sql: string) => {
        if (/FROM\s+pg_roles/i.test(sql)) {
          return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => undefined,
    }),
  } as unknown as QueryablePool;

  try {
    const tokens: Record<ProductRole, string> = {
      ADMIN: await issueProductToken(repo, ADMIN_ID, 'ADMIN'),
      BUYER: await issueProductToken(repo, BUYER_ID, 'BUYER'),
      AGENCY: await issueProductToken(repo, AGENCY_ID, 'AGENCY'),
      WORKER: await issueProductToken(repo, WORKER_ID, 'WORKER'),
    };
    const bareSystemToken = makeEngineSystemToken();
    const forgedSystemJwt = forgeProductJwtWithArbitraryRole('SYSTEM');

    interface GmRouteSpec {
      label: string;
      path: string;
      deniedRoles: readonly ProductRole[];
      allowedSampleRole: ProductRole;
    }

    const gmAuthFirstRoutes: readonly GmRouteSpec[] = [
      { label: '01 Wave B pilot-ops summary', path: '/api/v1/pilot-ops/command-centre/summary', deniedRoles: ['WORKER'], allowedSampleRole: 'ADMIN' },
      { label: '02 Wave C marketplace quotes', path: '/api/v1/marketplace/quotes', deniedRoles: ['WORKER'], allowedSampleRole: 'BUYER' },
      { label: '03 Wave D trust passport', path: '/api/v1/trust/passport', deniedRoles: [], allowedSampleRole: 'WORKER' },
      { label: '04 Wave E commercial invoices', path: '/api/v1/commercial/invoices', deniedRoles: ['WORKER'], allowedSampleRole: 'BUYER' },
      { label: '05 Wave F governance dpdp', path: '/api/v1/governance/dpdp-requests', deniedRoles: [], allowedSampleRole: 'WORKER' },
      { label: '06 OpsEngine resources', path: '/api/v1/ops-engine/resources', deniedRoles: [], allowedSampleRole: 'ADMIN' },
      { label: '07 Wave I dispute cases', path: '/api/v1/disputes/cases', deniedRoles: ['WORKER'], allowedSampleRole: 'BUYER' },
      { label: '08 Wave J finance trial-balance', path: '/api/v1/finance-reports/trial-balance', deniedRoles: ['BUYER', 'AGENCY', 'WORKER'], allowedSampleRole: 'ADMIN' },
      { label: '09 Wave K worker portal shifts', path: '/api/v1/portals/worker/shifts', deniedRoles: ['BUYER', 'AGENCY'], allowedSampleRole: 'WORKER' },
      { label: '10 Wave L admin live-roster', path: '/api/v1/ops-views/admin/live-roster', deniedRoles: ['BUYER', 'AGENCY', 'WORKER'], allowedSampleRole: 'ADMIN' },
      { label: '11 Wave M admin tenant-summary', path: '/api/v1/readiness-views/admin/tenant-summary', deniedRoles: ['BUYER', 'AGENCY', 'WORKER'], allowedSampleRole: 'ADMIN' },
      { label: '12 Wave N admin handover-manifest', path: '/api/v1/final-views/admin/handover-manifest', deniedRoles: ['BUYER', 'AGENCY', 'WORKER'], allowedSampleRole: 'ADMIN' },
      { label: '13 Wave O onboarding profile', path: '/api/v1/onboarding/profile', deniedRoles: ['WORKER'], allowedSampleRole: 'BUYER' },
      { label: '14 Wave P core-ops overtime', path: '/api/v1/core-ops/overtime', deniedRoles: ['WORKER'], allowedSampleRole: 'BUYER' },
      { label: '15 Wave Q day-one swaps', path: '/api/v1/day-one/swaps', deniedRoles: ['BUYER', 'WORKER'], allowedSampleRole: 'AGENCY' },
      { label: '16 Wave R admin client-errors', path: '/api/wave-r/client-errors', deniedRoles: ['BUYER', 'AGENCY', 'WORKER'], allowedSampleRole: 'ADMIN' },
      { label: '17 Wave U admin tenants', path: '/api/wave-u/admin/tenants', deniedRoles: ['BUYER', 'AGENCY', 'WORKER'], allowedSampleRole: 'ADMIN' },
      { label: '18 Wave X team-leads', path: '/api/wave-x/team-leads', deniedRoles: [], allowedSampleRole: 'WORKER' },
      { label: '19 Scheduling calendar', path: '/api/v1/schedule/calendar', deniedRoles: [], allowedSampleRole: 'WORKER' },
      { label: '20 Venues attendance coverage', path: '/api/v1/venues/coverage', deniedRoles: ['WORKER'], allowedSampleRole: 'BUYER' },
      { label: '21 Standby swap-requests', path: '/api/v1/swap-requests', deniedRoles: [], allowedSampleRole: 'WORKER' },
      { label: '22 Unified approvals queue', path: '/api/v1/approvals/queue', deniedRoles: ['WORKER'], allowedSampleRole: 'ADMIN' },
      { label: '23 Product API admin users', path: '/api/v1/admin/users', deniedRoles: ['BUYER', 'AGENCY', 'WORKER'], allowedSampleRole: 'ADMIN' },
    ];

    for (const spec of gmAuthFirstRoutes) {
      const unauth = await httpJson(baseUrl, spec.path);
      assert.equal(unauth.status, 401, `${spec.label}: unauth must return 401`);

      const bareSys = await httpJson(baseUrl, spec.path, { token: bareSystemToken });
      assert.equal(bareSys.status, 401, `${spec.label}: bare SYSTEM token must return 401`);

      const forgedSys = await httpJson(baseUrl, spec.path, { token: forgedSystemJwt });
      assert.equal(forgedSys.status, 401, `${spec.label}: forged SYSTEM JWT must return 401`);

      for (const denied of spec.deniedRoles) {
        const res = await httpJson(baseUrl, spec.path, { token: tokens[denied] });
        assert.equal(res.status, 403, `${spec.label} (${denied}): must fail closed with 403`);
      }

      const okRes = await httpJson(baseUrl, spec.path, { token: tokens[spec.allowedSampleRole] });
      assert.ok(
        okRes.status !== 401 && okRes.status !== 403 && okRes.status !== 404,
        `${spec.label} (${spec.allowedSampleRole}): expected auth+RBAC pass, got ${okRes.status}`
      );
    }

    // Routes 24 & 25: Wave S marketplace endpoints (mounted via createAtithiOpsServer with stubSafePool)
    const waveSServer = createAtithiOpsServer({
      nodeEnv: 'test',
      sessionSecret: TEST_SESSION_SECRET,
      productSessionSecret: TEST_PRODUCT_SECRET,
      productRepository: repo,
      pgPool: stubSafePool,
    });
    await new Promise<void>((resolve) => waveSServer.listen(0, '127.0.0.1', resolve));
    const waveSPort = (waveSServer.address() as AddressInfo).port;
    const waveSBase = `http://127.0.0.1:${waveSPort}`;

    try {
      const waveSRoutes: readonly GmRouteSpec[] = [
        {
          label: '24 Wave S marketplace supply-density',
          path: '/api/wave-s/marketplace/supply-density?cityCode=VIZ',
          deniedRoles: ['WORKER'],
          allowedSampleRole: 'BUYER',
        },
        {
          label: '25 Wave S webhook-events audit',
          path: '/api/wave-s/integrations/webhook-events',
          deniedRoles: ['BUYER', 'AGENCY', 'WORKER'],
          allowedSampleRole: 'ADMIN',
        },
      ];

      for (const spec of waveSRoutes) {
        const unauth = await httpJson(waveSBase, spec.path);
        assert.equal(unauth.status, 401, `${spec.label}: unauth must return 401`);

        const bareSys = await httpJson(waveSBase, spec.path, { token: bareSystemToken });
        assert.equal(bareSys.status, 401, `${spec.label}: bare SYSTEM token must return 401`);

        const forgedSys = await httpJson(waveSBase, spec.path, { token: forgedSystemJwt });
        assert.equal(forgedSys.status, 401, `${spec.label}: forged SYSTEM JWT must return 401`);

        for (const denied of spec.deniedRoles) {
          const res = await httpJson(waveSBase, spec.path, { token: tokens[denied] });
          assert.equal(res.status, 403, `${spec.label} (${denied}): must fail closed with 403`);
        }

        const okRes = await httpJson(waveSBase, spec.path, { token: tokens[spec.allowedSampleRole] });
        assert.ok(
          okRes.status !== 401 && okRes.status !== 403 && okRes.status !== 404,
          `${spec.label} (${spec.allowedSampleRole}): expected auth+RBAC pass, got ${okRes.status}`
        );
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        waveSServer.close((err) => (err ? reject(err) : resolve()))
      );
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});
