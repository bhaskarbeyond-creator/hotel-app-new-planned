import { fileURLToPath } from 'node:url';
/**
 * PACK-W96 — Cookie-auth parity for the final eight Bearer-only read routers
 * (waveJ, waveL, waveM, waveN, waveO, waveP, waveR, waveX) and the optional
 * `idempotencyKey` accepted by pilot-ops `kycCreateSchema` (PACK-W89 WorkerKycPanel).
 *
 * Each router now delegates to `authenticateProductRequest` (HttpOnly `__Host-ao_session`
 * cookie + Bearer fallback). Expected contract per router:
 *   - cookie GET (authorised role)       -> 200
 *   - Bearer GET (authorised role)       -> 200
 *   - no credentials                     -> 401
 *   - invalid Bearer                     -> 401
 *
 * Static guards always run. Live PG16 tests run only when DATABASE_URL is set (CI postgres16 job).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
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
const ADMIN_A = 'aaaaaaaa-0096-4111-8111-000000000a01';
const WORKER_A = 'aaaaaaaa-0096-4111-8111-000000000a03';
const ADMIN_B = 'bbbbbbbb-0096-4222-8222-000000000b01';
const TEST_PRODUCT_SECRET = 'w96-cookie-auth-batch3-product-secret-0123456789abcdef';
const TEST_SESSION_SECRET = 'w96-cookie-auth-batch3-session-secret-0123456789abcdef';
const TEST_QR_SECRET = 'w96-cookie-auth-batch3-qr-secret-0123456789abcdef';

const here = path.dirname(fileURLToPath(import.meta.url));

function readSource(name: string): string {
  return fs.readFileSync(path.join(here, name), 'utf8');
}

// Routers migrated by PACK-W96.
const MIGRATED_ROUTERS = [
  'waveJApi.ts',
  'waveLApi.ts',
  'waveMApi.ts',
  'waveNApi.ts',
  'waveOApi.ts',
  'wavePApi.ts',
  'waveRApi.ts',
  'waveXApi.ts',
];

// Files that still contain a manual Bearer verifier after PACK-W96. These are explicitly out of
// scope for this pack (do-not-touch list) or are the shared primitives themselves. Any other
// non-test server file that reintroduces a manual verifier fails the guard below.
const KNOWN_REMAINING_MANUAL_VERIFIERS = new Set([
  'opsEngineApi.ts',
  'productApi.ts',
  'productPgRepository.ts',
  'waveBApi.ts',
  'waveQApi.ts',
  'waveSApi.ts',
]);

const MANUAL_VERIFIER_RE = /\bverifyProductSessionToken\(|\bisSessionActive\(|\bextractBearerToken\(/;

// ---------------------------------------------------------------------------
// Static guards (always run)
// ---------------------------------------------------------------------------

for (const file of MIGRATED_ROUTERS) {
  test(`[W96-STATIC] ${file} has no manual Bearer verifier and uses authenticateProductRequest`, () => {
    const src = readSource(file);
    assert.ok(src.includes('authenticateProductRequest'), `${file} must use authenticateProductRequest`);
    assert.ok(!MANUAL_VERIFIER_RE.test(src), `${file} must not call a manual verifier`);
    assert.ok(!/\bhashToken\(/.test(src), `${file} must not hash tokens itself`);
  });
}

test('[W96-STATIC] the eight migrated routers are the only ones changed in scope (no manual verifier left)', () => {
  const files = fs
    .readdirSync(here)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const remaining = files.filter((f) => MANUAL_VERIFIER_RE.test(readSource(f))).sort();
  const unexpected = remaining.filter((f) => !KNOWN_REMAINING_MANUAL_VERIFIERS.has(f));
  assert.deepEqual(unexpected, [], `unexpected manual verifiers reintroduced: ${unexpected.join(', ')}`);
});

test('[W96-STATIC] pilotOpsApi kycCreateSchema accepts an optional bounded idempotencyKey', () => {
  const src = readSource('pilotOpsApi.ts');
  const start = src.indexOf('const kycCreateSchema = z.strictObject({');
  assert.ok(start >= 0, 'kycCreateSchema must exist');
  const block = src.slice(start, src.indexOf('});', start) + 3);
  assert.ok(
    /idempotencyKey: z\.optional\(z\.string\(\)\.check\(z\.refine\(\(v\) => \/\^\[A-Za-z0-9\._:-\]\{1,128\}\$\/\.test\(v\)\)\)\)/.test(block),
    'idempotencyKey must be optional and charset/length bounded to 1..128'
  );
});

// ---------------------------------------------------------------------------
// Live PG16 harness
// ---------------------------------------------------------------------------

interface Ctx {
  baseUrl: string;
  origin: string;
  adminCookie: string;
  adminCsrf: string;
  workerCookie: string;
  workerCsrf: string;
  adminBearer: string;
  workerBearer: string;
  close(): Promise<void>;
}

async function bootstrap(): Promise<Ctx> {
  const pool = createPgPool({ connectionString: DATABASE_URL }) as unknown as QueryablePool;
  const passwordHash = hashPassword('w96-pass-1234');
  const repo: ProductRepository = createInMemoryProductRepository({
    seedUsers: [
      { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@w96.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
      { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@w96.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
      { tenantId: TENANT_B, id: ADMIN_B, email: 'admin-b@w96.test', role: 'ADMIN', displayName: 'Admin B', propertyId: null, passwordHash },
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
    await repo.createSession({
      tenantId,
      jti,
      userId,
      tokenHash: hashToken(token),
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date(nowMs + 3600_000).toISOString(),
      revokedAt: null,
      createdAt: new Date(nowMs).toISOString(),
    });
    return token;
  };
  const cookieFor = async (tenantId: string, userId: string, role: ProductRole) => {
    const issued = buildNewCookieSession({ tenantId, userId, role, secret: TEST_PRODUCT_SECRET, nowMs });
    await repo.createCookieSession(issued.record);
    return { cookie: `${SESSION_COOKIE_NAME}=${issued.rawToken}`, csrf: issued.csrfToken };
  };

  const adminCk = await cookieFor(TENANT_A, ADMIN_A, 'ADMIN');
  const workerCk = await cookieFor(TENANT_A, WORKER_A, 'WORKER');
  await cookieFor(TENANT_B, ADMIN_B, 'ADMIN');
  const adminBearer = await bearerFor(TENANT_A, ADMIN_A, 'ADMIN');
  const workerBearer = await bearerFor(TENANT_A, WORKER_A, 'WORKER');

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
    adminCookie: adminCk.cookie,
    adminCsrf: adminCk.csrf,
    workerCookie: workerCk.cookie,
    workerCsrf: workerCk.csrf,
    adminBearer,
    workerBearer,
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

// One representative GET per migrated router. ADMIN is authorised for every path below.
const ROUTES: Array<{ name: string; file: string; getPath: string }> = [
  { name: 'waveJ finance-reports', file: 'waveJApi.ts', getPath: '/api/v1/finance-reports/trial-balance' },
  { name: 'waveL ops-views', file: 'waveLApi.ts', getPath: '/api/v1/ops-views/admin/live-roster' },
  { name: 'waveM readiness-views', file: 'waveMApi.ts', getPath: '/api/v1/readiness-views/admin/tenant-summary' },
  { name: 'waveN final-views', file: 'waveNApi.ts', getPath: '/api/v1/final-views/admin/handover-manifest' },
  { name: 'waveO onboarding', file: 'waveOApi.ts', getPath: '/api/v1/onboarding/profile' },
  { name: 'waveP core-ops', file: 'wavePApi.ts', getPath: '/api/v1/core-ops/overtime' },
  { name: 'waveR shell auth', file: 'waveRApi.ts', getPath: '/api/wave-r/auth/session-status' },
  { name: 'waveX team-lead opt-in', file: 'waveXApi.ts', getPath: '/api/wave-x/opt-in' },
];

for (const route of ROUTES) {
  test(`[W96-PG16] ${route.name}: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401`, { skip: skipReason }, async () => {
    const srv = await bootstrap();
    try {
      const cookie = await call(srv.baseUrl, route.getPath, {
        headers: { Cookie: srv.adminCookie, Origin: srv.origin },
      });
      assert.equal(cookie.status, 200, `cookie GET ${route.getPath}: ${cookie.text}`);

      const bearer = await call(srv.baseUrl, route.getPath, {
        headers: { Authorization: `Bearer ${srv.adminBearer}` },
      });
      assert.equal(bearer.status, 200, `bearer GET ${route.getPath}: ${bearer.text}`);

      const missing = await call(srv.baseUrl, route.getPath);
      assert.equal(missing.status, 401, `missing credentials must be 401: ${missing.text}`);

      const invalid = await call(srv.baseUrl, route.getPath, {
        headers: { Authorization: 'Bearer not.a.valid.token' },
      });
      assert.equal(invalid.status, 401, `invalid bearer must be 401: ${invalid.text}`);
    } finally {
      await srv.close();
    }
  });
}

test('[W96-PG16] waveX role allowlist still enforced after migration (cookie GET opt-in by WORKER allowed, unknown cookie 401)', { skip: skipReason }, async () => {
  const srv = await bootstrap();
  try {
    const worker = await call(srv.baseUrl, '/api/wave-x/opt-in', {
      headers: { Cookie: srv.workerCookie, Origin: srv.origin },
    });
    assert.equal(worker.status, 200, `WORKER cookie GET opt-in: ${worker.text}`);
    const unknown = await call(srv.baseUrl, '/api/wave-x/opt-in', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=deadbeef`, Origin: srv.origin },
    });
    assert.equal(unknown.status, 401, `unknown cookie session: ${unknown.text}`);
  } finally {
    await srv.close();
  }
});

test('[W96-PG16] waveR OTP routes stay pre-auth reachable (no 401 without a session)', { skip: skipReason }, async () => {
  const srv = await bootstrap();
  try {
    const res = await call(srv.baseUrl, '/api/wave-r/auth/otp-request', {
      method: 'POST',
      headers: { Origin: srv.origin },
      body: { channel: 'EMAIL', destination: 'pre-auth@example.test' },
    });
    assert.notEqual(res.status, 401, `pre-auth OTP request must not require a session: ${res.text}`);
    assert.notEqual(res.status, 403, `pre-auth OTP request without session must not be CSRF-gated: ${res.text}`);
  } finally {
    await srv.close();
  }
});

test('[W96-PG16] pilot-ops worker-kyc accepts a valid idempotencyKey and rejects a PII-bearing one', { skip: skipReason }, async () => {
  const srv = await bootstrap();
  try {
    const validKey = `kyc-w96-${crypto.randomBytes(4).toString('hex')}`;
    const ok = await call(srv.baseUrl, '/api/v1/pilot-ops/worker-kyc', {
      method: 'POST',
      headers: { Cookie: srv.workerCookie, Origin: srv.origin, 'X-CSRF-Token': srv.workerCsrf },
      body: { docType: 'AADHAAR', last4Masked: '1234', expiryDate: '2030-01-01', idempotencyKey: validKey },
    });
    assert.ok(
      !(ok.status === 400 && ok.json?.code === 'INVALID_PAYLOAD'),
      `valid idempotencyKey must not fail schema validation: ${ok.status} ${ok.text}`
    );

    const bad = await call(srv.baseUrl, '/api/v1/pilot-ops/worker-kyc', {
      method: 'POST',
      headers: { Cookie: srv.workerCookie, Origin: srv.origin, 'X-CSRF-Token': srv.workerCsrf },
      body: { docType: 'AADHAAR', last4Masked: '1234', expiryDate: '2030-01-01', idempotencyKey: 'Ravi Kumar 9999' },
    });
    assert.equal(bad.status, 400, `idempotencyKey with spaces must be rejected: ${bad.text}`);
    assert.equal(bad.json?.code, 'INVALID_PAYLOAD');
  } finally {
    await srv.close();
  }
});
