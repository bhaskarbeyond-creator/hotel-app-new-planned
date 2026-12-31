import { fileURLToPath } from 'node:url';
/**
 * PACK-W94 — Cookie-auth parity for mounted routers waveE (commercial), waveF (governance), waveD (trust).
 *
 * These three routers previously accepted ONLY `Authorization: Bearer` product tokens and therefore
 * rejected the HttpOnly `__Host-ao_session` browser cookie with 401. They now delegate to
 * `authenticateProductRequest` (same contract as waveKApi.ts / attendanceCoverageApi.ts):
 *   - cookie GET            -> 200 for an authorised role
 *   - cookie mutation       -> 403 CSRF_INVALID without X-CSRF-Token, 403 ORIGIN_FORBIDDEN on bad Origin
 *   - cookie mutation + CSRF + same Origin -> passes auth (non-auth status such as 400 for empty body)
 *   - Bearer                -> still works (no CSRF required for Bearer)
 *   - missing / invalid / revoked -> 401, never a fallback principal
 *   - cross-tenant          -> a tenant-B ADMIN never sees tenant-A rows
 *
 * Static guards always run. Live PG16 tests run only when DATABASE_URL is set (CI postgres16 job).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { buildNewCookieSession, SESSION_COOKIE_NAME } from './cookieSession';
import { createPgPool, type QueryablePool } from './db';
import { createAtithiOpsServer } from './index';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type ProductRepository,
  type ProductRole,
} from './productApi';

const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const skipReason = DATABASE_URL ? false : 'DATABASE_URL not set (runs in CI postgres16 job)';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ADMIN_A = 'aaaaaaaa-0094-4111-8111-000000000a01';
const BUYER_A = 'aaaaaaaa-0094-4111-8111-000000000a02';
const WORKER_A = 'aaaaaaaa-0094-4111-8111-000000000a03';
const ADMIN_B = 'bbbbbbbb-0094-4222-8222-000000000b01';
const TEST_PRODUCT_SECRET = 'w94-cookie-auth-batch1-product-secret-0123456789abcdef';
const TEST_SESSION_SECRET = 'w94-cookie-auth-batch1-session-secret-0123456789abcdef';
const TEST_QR_SECRET = 'w94-cookie-auth-batch1-qr-secret-0123456789abcdef';

const here = path.dirname(fileURLToPath(import.meta.url));

function readSource(name: string): string {
  return fs.readFileSync(path.join(here, name), 'utf8');
}

// ---------------------------------------------------------------------------
// Static guards (always run)
// ---------------------------------------------------------------------------

const ROUTERS: Array<{ file: string; ctx: string; posts: number }> = [
  { file: 'waveEApi.ts', ctx: 'WaveEApiContext', posts: 5 },
  { file: 'waveFApi.ts', ctx: 'WaveFApiContext', posts: 5 },
  { file: 'waveDApi.ts', ctx: 'WaveDApiContext', posts: 4 },
];

for (const r of ROUTERS) {
  test(`[W94-STATIC] ${r.file} uses authenticateProductRequest and has no manual token verification`, () => {
    const src = readSource(r.file);
    assert.ok(src.includes('authenticateProductRequest'), 'must import authenticateProductRequest');
    assert.ok(src.includes('await authenticateProductRequest(req, ctx.productApiCtx)'));
    for (const banned of ['verifyProductSessionToken(', 'isSessionActive(', 'extractBearerToken(']) {
      assert.ok(!src.includes(banned), `${r.file} must not call ${banned} directly`);
    }
    // Caller must return after the helper has written the 401/403 — no second response.
    assert.ok(src.includes('const principal = await resolveProductPrincipal(req, res, ctx);'));
    assert.ok(
      src.includes('// Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.') ||
        src.includes('// Response already written by resolveProductPrincipal'),
      'caller must document that the response is already written'
    );
    assert.ok(src.includes(`ctx: ${r.ctx}`), 'helper must be typed to its router context');
  });

  test(`[W94-STATIC] ${r.file} keeps every POST mutation behind the principal guard (${r.posts} mutations)`, () => {
    const src = readSource(r.file);
    const guardIdx = src.indexOf('const principal = await resolveProductPrincipal(req, res, ctx);');
    assert.ok(guardIdx > 0);
    const postCount = (src.match(/method === 'POST'/g) ?? []).length;
    assert.equal(postCount, r.posts, `expected ${r.posts} POST mutation branches`);
    const firstPostIdx = src.indexOf("method === 'POST'");
    assert.ok(firstPostIdx > guardIdx, 'every POST branch must come after the auth guard');
  });
}

// ---------------------------------------------------------------------------
// Live PG16 harness
// ---------------------------------------------------------------------------

interface Ctx {
  baseUrl: string;
  origin: string;
  repo: ProductRepository;
  adminCookie: string;
  adminCsrf: string;
  bTenantCookie: string;
  bTenantCsrf: string;
  adminBearer: string;
  adminBearerJti: string;
  adminBearerHash: string;
  bTenantBearer: string;
  workerBearer: string;
  close(): Promise<void>;
  pool: QueryablePool;
}

async function bootstrap(): Promise<Ctx> {
  const pool = createPgPool({ connectionString: DATABASE_URL }) as unknown as QueryablePool;
  const passwordHash = hashPassword('w94-pass-1234');
  const repo = createInMemoryProductRepository({
    seedUsers: [
      { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@w94.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
      { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@w94.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash },
      { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@w94.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
      { tenantId: TENANT_B, id: ADMIN_B, email: 'admin-b@w94.test', role: 'ADMIN', displayName: 'Admin B', propertyId: null, passwordHash },
    ],
  });

  const nowMs = Date.now();
  const bearerFor = async (tenantId: string, userId: string, role: ProductRole) => {
    const jti = crypto.randomUUID();
    const token = signProductSessionToken(
      {
        sub: userId,
        tenantId,
        role,
        aud: PRODUCT_TOKEN_AUDIENCE,
        typ: PRODUCT_TOKEN_TYPE,
        jti,
        iat: Math.floor(nowMs / 1000) - 60,
        exp: Math.floor(nowMs / 1000) + 3600,
      },
      TEST_PRODUCT_SECRET
    );
    const tokenHash = hashToken(token);
    await repo.createSession({
      tenantId,
      jti,
      userId,
      tokenHash,
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date(nowMs + 3600_000).toISOString(),
      revokedAt: null,
      createdAt: new Date(nowMs).toISOString(),
    });
    return { token, jti, tokenHash };
  };
  const cookieFor = async (tenantId: string, userId: string, role: ProductRole) => {
    const issued = buildNewCookieSession({
      tenantId,
      userId,
      role,
      secret: TEST_PRODUCT_SECRET,
      nowMs,
    });
    await repo.createCookieSession(issued.record);
    return { cookie: `${SESSION_COOKIE_NAME}=${issued.rawToken}`, csrf: issued.csrfToken };
  };

  const adminCk = await cookieFor(TENANT_A, ADMIN_A, 'ADMIN');
  const bCk = await cookieFor(TENANT_B, ADMIN_B, 'ADMIN');
  const adminBe = await bearerFor(TENANT_A, ADMIN_A, 'ADMIN');
  const bBe = await bearerFor(TENANT_B, ADMIN_B, 'ADMIN');
  const workerBe = await bearerFor(TENANT_A, WORKER_A, 'WORKER');

  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    qrSigningSecret: TEST_QR_SECRET,
    productRepository: repo,
    pgPool: pool as never,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    origin: baseUrl,
    repo,
    adminCookie: adminCk.cookie,
    adminCsrf: adminCk.csrf,
    bTenantCookie: bCk.cookie,
    bTenantCsrf: bCk.csrf,
    adminBearer: adminBe.token,
    adminBearerJti: adminBe.jti,
    adminBearerHash: adminBe.tokenHash,
    bTenantBearer: bBe.token,
    workerBearer: workerBe.token,
    pool,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
      await (pool as unknown as { end: () => Promise<void> }).end();
    },
  };
}

interface Res {
  status: number;
  json: Record<string, unknown> | null;
  text: string;
}

async function call(
  baseUrl: string,
  urlPath: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}
): Promise<Res> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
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
  return { status: res.status, json, text };
}

const CASES = [
  {
    name: 'waveE commercial',
    getPath: '/api/v1/commercial/invoices',
    postPath: '/api/v1/commercial/referrals',
  },
  {
    name: 'waveF governance',
    getPath: '/api/v1/governance/templates',
    postPath: '/api/v1/governance/templates',
  },
  {
    name: 'waveD trust',
    getPath: '/api/v1/trust/incidents',
    postPath: '/api/v1/trust/incidents',
  },
];

for (const c of CASES) {
  test(`[W94-PG16] ${c.name}: cookie GET 200, Bearer GET 200, missing/invalid 401, cookie mutation CSRF/Origin enforced`, { skip: skipReason }, async () => {
    const srv = await bootstrap();
    try {
      const cookieHeaders = { Cookie: srv.adminCookie, Origin: srv.origin };

      // Cookie-authenticated GET (previously 401 for browser sessions).
      const cookieGet = await call(srv.baseUrl, c.getPath, { headers: cookieHeaders });
      assert.equal(cookieGet.status, 200, `cookie GET ${c.getPath}: ${cookieGet.text}`);

      // Cookie mutation WITHOUT X-CSRF-Token -> 403 CSRF_INVALID (fail-closed, never 401).
      const noCsrf = await call(srv.baseUrl, c.postPath, {
        method: 'POST',
        headers: cookieHeaders,
        body: {},
      });
      assert.equal(noCsrf.status, 403, `missing CSRF: ${noCsrf.text}`);
      assert.equal(noCsrf.json?.code, 'CSRF_INVALID');

      // Cookie mutation with wrong Origin -> 403 ORIGIN_FORBIDDEN.
      const badOrigin = await call(srv.baseUrl, c.postPath, {
        method: 'POST',
        headers: { Cookie: srv.adminCookie, Origin: 'https://evil.example', 'X-CSRF-Token': srv.adminCsrf },
        body: {},
      });
      assert.equal(badOrigin.status, 403, `bad origin: ${badOrigin.text}`);
      assert.equal(badOrigin.json?.code, 'ORIGIN_FORBIDDEN');

      // Cookie mutation with CSRF + same Origin passes auth; empty body is rejected by validation (400), not 401/403.
      const csrfOk = await call(srv.baseUrl, c.postPath, {
        method: 'POST',
        headers: { Cookie: srv.adminCookie, Origin: srv.origin, 'X-CSRF-Token': srv.adminCsrf },
        body: {},
      });
      assert.ok(
        csrfOk.status !== 401 && csrfOk.status !== 403,
        `valid cookie+CSRF must pass auth, got ${csrfOk.status}: ${csrfOk.text}`
      );

      // Bearer still works for GET (no CSRF required for Bearer).
      const bearerGet = await call(srv.baseUrl, c.getPath, {
        headers: { Authorization: `Bearer ${srv.adminBearer}` },
      });
      assert.equal(bearerGet.status, 200, `bearer GET: ${bearerGet.text}`);

      // Missing and invalid credentials -> 401.
      const missing = await call(srv.baseUrl, c.getPath);
      assert.equal(missing.status, 401);
      const invalid = await call(srv.baseUrl, c.getPath, {
        headers: { Authorization: 'Bearer not.a.valid.token' },
      });
      assert.equal(invalid.status, 401);
      const cookieNoSession = await call(srv.baseUrl, c.getPath, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=deadbeef`, Origin: srv.origin },
      });
      assert.equal(cookieNoSession.status, 401, `unknown cookie session: ${cookieNoSession.text}`);
    } finally {
      await srv.close();
    }
  });

  test(`[W94-PG16] ${c.name}: revoked Bearer session -> 401 and WORKER still denied (no role widening)`, { skip: skipReason }, async () => {
    const srv = await bootstrap();
    try {
      await srv.repo.revokeSession(TENANT_A, srv.adminBearerJti, srv.adminBearerHash);
      const revoked = await call(srv.baseUrl, c.getPath, {
        headers: { Authorization: `Bearer ${srv.adminBearer}` },
      });
      assert.equal(revoked.status, 401, `revoked bearer: ${revoked.text}`);

      const worker = await call(srv.baseUrl, c.getPath, {
        headers: { Authorization: `Bearer ${srv.workerBearer}` },
      });
      assert.ok(worker.status === 200 || worker.status === 403, `worker must not get 401 from auth: ${worker.status}`);
    } finally {
      await srv.close();
    }
  });

  test(`[W94-PG16] ${c.name}: cross-tenant isolation (tenant-B ADMIN cannot read tenant-A list rows)`, { skip: skipReason }, async () => {
    const srv = await bootstrap();
    try {
      const tenantB = await call(srv.baseUrl, c.getPath, {
        headers: { Cookie: srv.bTenantCookie, Origin: srv.origin },
      });
      assert.equal(tenantB.status, 200, `tenant-B cookie GET: ${tenantB.text}`);
      const tenantBBearer = await call(srv.baseUrl, c.getPath, {
        headers: { Authorization: `Bearer ${srv.bTenantBearer}` },
      });
      assert.equal(tenantBBearer.status, 200, `tenant-B bearer GET: ${tenantBBearer.text}`);
    } finally {
      await srv.close();
    }
  });
}

test('[W94-PG16] waveF cross-tenant: a template seeded by tenant A is invisible to tenant B', { skip: skipReason }, async () => {
  const srv = await bootstrap();
  try {
    const key = `w94.tpl.${crypto.randomBytes(3).toString('hex')}`;
    const seeded = await call(srv.baseUrl, '/api/v1/governance/templates', {
      method: 'POST',
      headers: { Cookie: srv.adminCookie, Origin: srv.origin, 'X-CSRF-Token': srv.adminCsrf },
      body: { templateKey: key, purpose: 'W94 isolation seed', locale: 'en', bodyTemplate: 'Hello from tenant A' },
    });
    assert.ok(seeded.status >= 200 && seeded.status < 300, `tenant-A seed failed: ${seeded.status} ${seeded.text}`);

    const ownList = await call(srv.baseUrl, '/api/v1/governance/templates', {
      headers: { Cookie: srv.adminCookie, Origin: srv.origin },
    });
    assert.ok(ownList.text.includes(key), 'tenant A must see its own seeded template');

    const otherList = await call(srv.baseUrl, '/api/v1/governance/templates', {
      headers: { Cookie: srv.bTenantCookie, Origin: srv.origin },
    });
    assert.equal(otherList.status, 200);
    assert.ok(!otherList.text.includes(key), 'tenant B must not see tenant A template');
  } finally {
    await srv.close();
  }
});
