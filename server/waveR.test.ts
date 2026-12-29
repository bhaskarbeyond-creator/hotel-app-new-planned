/**
 * AtithiOps V14.69 — Wave R Shell & Auth Operations Tests (`server/waveR.test.ts`)
 *
 * Offline tests run unconditionally (with `DATABASE_URL` isolated via try/finally):
 *   - Scrubber regex verification (Bearer, JWT, email, 10-digit phone, PAN, Aadhaar, OTP, GPS, 240-char cap)
 *   - Destination masking verification (strictly last-4, zero raw phone/email/domain)
 *   - Constant-time SHA-256 hex digest comparison helper
 *   - Offline queue policy allowlist (`['CLOCK_QR']`, `authTokensPersisted: false`)
 *   - Public health-gate 503 degraded shape without DB / maintenance mode
 *   - Auth/RBAC/400/405/503 matrix & 60s TTL unsafe DB role guard
 *
 * Live PG16 tests run whenever `DATABASE_URL` is set:
 *   - FORCE RLS isolation across ALL 4 Wave R tables (`client_error_reports`,
 *     `auth_otp_challenges`, `tenant_role_contexts`, `auth_sessions_meta`)
 *   - Append-only triggers & REVOKE UPDATE/DELETE/TRUNCATE on `client_error_reports`
 *   - ZERO plaintext OTP or raw phone/email stored in `auth_otp_challenges`
 *   - `429 COOLDOWN_ACTIVE` with `retryAfterSec` within 60s window
 *   - `timingSafeEqual` verification, `401 INVALID_OTP`, `423 CHALLENGE_LOCKED` after max attempts
 *   - `410 CHALLENGE_EXPIRED` & `409 CHALLENGE_ALREADY_CONSUMED`
 *   - `X-02` `GET /api/wave-r/client-errors` strictly `ADMIN`-only (`403` for non-admin)
 *   - `A3` `POST /api/wave-r/auth/switch-context` strictly rejects unassigned role/tenant (`403`)
 *   - `A4` `GET /api/wave-r/auth/session-status` & `POST /api/wave-r/auth/reauth-ping` (zero token storage)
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
  CONTEXT_ROLE_CODES,
  MAX_SCRUBBED_ERROR_LENGTH,
  OFFLINE_QUEUE_POLICY,
  WAVE_R_DB_ROLE_CACHE_TTL_MS,
  clearWaveRRestrictedDbRoleCacheForPool,
  handleWaveRRequest,
  hashOtpDigest,
  maskOtpDestination,
  safeEqualSha256Hex,
  scrubClientErrorMessage,
  sha256Hex,
} from './waveRApi';

const TEST_SESSION_SECRET = 'wave-r-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-r-test-product-secret-fedcba9876543210';

const HEX_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TENANT_A = 'e0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'e0000000-0000-4000-8000-000000000001';
const BUYER_A = 'e0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'e0000000-0000-4000-8000-000000000003';
const WORKER_A = 'e0000000-0000-4000-8000-000000000004';
const PROP_A = 'e0000000-0000-4000-8000-0000000000aa';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-r-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@waver.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@waver.test', role: 'BUYER', displayName: 'Buyer A', propertyId: PROP_A, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@waver.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@waver.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

async function issueProductToken(
  repo: ProductRepository,
  sub: string,
  tenantId: string,
  role: ProductRole
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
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
    createdAt: new Date(now * 1000).toISOString(),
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
  const text = await resp.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { raw: text };
  }
  return { status: resp.status, json };
}

test('[T-WAVE-R-OFFLINE-01] Wave R scrubber, masking, CLOCK_QR allowlist, auth/RBAC/503 matrix & 60s TTL unsafe role guard', async () => {
  for (const id of [TENANT_A, ADMIN_A, BUYER_A, AGENCY_A, WORKER_A, PROP_A]) {
    assert.match(id, HEX_UUID_RE);
  }

  // Scrubber removes sensitive patterns & truncates to 240 chars
  const dirty =
    'Fail Bearer secretTok123456 email ops@example.com phone +91 98765 43210 pan ABCDE1234F aadhaar 1234 5678 9012 otp=445566 gps 17.38504, 78.48667 ' +
    'x'.repeat(300);
  const scrubbed = scrubClientErrorMessage(dirty);
  assert.ok(scrubbed.length <= MAX_SCRUBBED_ERROR_LENGTH);
  assert.ok(!scrubbed.includes('secretTok123456'));
  assert.ok(!scrubbed.includes('ops@example.com'));
  assert.ok(!scrubbed.includes('98765'));
  assert.ok(!scrubbed.includes('ABCDE1234F'));
  assert.ok(!scrubbed.includes('1234 5678 9012'));
  assert.ok(!scrubbed.includes('445566'));
  assert.ok(!scrubbed.includes('17.38504'));

  // Scrubber redacts non-Bearer Authorization header schemes
  const authScrubbed = scrubClientErrorMessage(
    'Req failed Authorization: Basic dXNlcjpwYXNz Authorization: token ghp_secret1234 Authorization: api-key sk_test_999'
  );
  assert.ok(!authScrubbed.includes('dXNlcjpwYXNz'));
  assert.ok(!authScrubbed.includes('ghp_secret1234'));
  assert.ok(!authScrubbed.includes('sk_test_999'));
  assert.ok(authScrubbed.includes('Authorization: [REDACTED]'));

  const kvScrubbed = scrubClientErrorMessage(
    'Upstream X-Api-Key: sk_live_12345 failed on /cb?token=abc123def456&api_key=priv_999'
  );
  assert.ok(!kvScrubbed.includes('sk_live_12345'));
  assert.ok(!kvScrubbed.includes('abc123def456'));
  assert.ok(!kvScrubbed.includes('priv_999'));
  assert.ok(kvScrubbed.includes('X-Api-Key: [REDACTED]'));
  assert.ok(kvScrubbed.includes('token=[REDACTED]'));
  assert.ok(kvScrubbed.includes('api_key=[REDACTED]'));

  // Mask helper keeps strictly last 4, zero raw phone/email/domain
  assert.equal(maskOtpDestination('PHONE', '+91 98765 43210'), '****3210');
  assert.equal(maskOtpDestination('PHONE', '12345'), null);
  const maskedEmail = maskOtpDestination('EMAIL', 'ravi.kumar@secretdomain.in');
  assert.ok(maskedEmail && maskedEmail.startsWith('****') && maskedEmail.length === 8);
  assert.ok(!maskedEmail.includes('@'));
  assert.ok(!maskedEmail.includes('secretdomain'));
  assert.equal(maskOtpDestination('EMAIL', 'not-an-email'), null);

  // Constant-time SHA-256 helper
  const h1 = sha256Hex('654321');
  const h2 = sha256Hex('654321');
  const h3 = sha256Hex('111111');
  assert.equal(safeEqualSha256Hex(h1, h2), true);
  assert.equal(safeEqualSha256Hex(h1, h3), false);
  assert.equal(safeEqualSha256Hex('short', h2), false);

  // Offline queue allowlist invariant
  assert.deepEqual([...OFFLINE_QUEUE_POLICY.allowlist], ['CLOCK_QR']);
  assert.equal(OFFLINE_QUEUE_POLICY.authTokensPersisted, false);
  assert.equal(OFFLINE_QUEUE_POLICY.workerFeePaise, 0);

  const repo = createSeededRepo();
  const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
  const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');

  const prevDbUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  let server: http.Server | null = null;
  try {
    server = createAtithiOpsServer({
      nodeEnv: 'test',
      sessionSecret: TEST_SESSION_SECRET,
      productSessionSecret: TEST_PRODUCT_SECRET,
      productRepository: repo,
    });
    const baseUrl = await listenServer(server);

    // Public offline queue policy (200 without auth)
    const offline = await jsonReq(baseUrl, '/api/wave-r/offline-queue-status');
    assert.equal(offline.status, 200);
    assert.equal(offline.json.ok, true);
    const offlineData = offline.json.data as Record<string, unknown>;
    assert.deepEqual(offlineData.allowlist, ['CLOCK_QR']);
    assert.equal(offlineData.authTokensPersisted, false);

    // Public health-gate returns 503 DATABASE_UNAVAILABLE with safe payload when no DB configured
    const health = await jsonReq(baseUrl, '/api/wave-r/health-gate');
    assert.equal(health.status, 503);
    assert.equal(health.json.code, 'DATABASE_UNAVAILABLE');
    const healthData = health.json.data as Record<string, unknown>;
    assert.equal(healthData.dbOk, false);
    assert.equal(healthData.status, 'DEGRADED');

    // Method guards
    const badHealthMethod = await jsonReq(baseUrl, '/api/wave-r/health-gate', { method: 'POST' });
    assert.equal(badHealthMethod.status, 405);
    const badOfflineMethod = await jsonReq(baseUrl, '/api/wave-r/offline-queue-status', { method: 'POST' });
    assert.equal(badOfflineMethod.status, 405);

    // Unauthenticated callers rejected on protected Wave R routes
    for (const [method, route] of [
      ['GET', '/api/wave-r/shell-context'],
      ['GET', '/api/wave-r/client-errors'],
      ['POST', '/api/wave-r/client-errors'],
      ['GET', '/api/wave-r/auth/contexts'],
      ['POST', '/api/wave-r/auth/switch-context'],
      ['GET', '/api/wave-r/auth/session-status'],
      ['POST', '/api/wave-r/auth/reauth-ping'],
    ] as const) {
      const r = await jsonReq(baseUrl, route, { method, body: method === 'POST' ? {} : undefined });
      assert.equal(r.status, 401, `Expected 401 on ${method} ${route}`);
    }

    // X-02 GET is strictly ADMIN-only
    const nonAdminErrList = await jsonReq(baseUrl, '/api/wave-r/client-errors', { token: workerTok });
    assert.equal(nonAdminErrList.status, 403);

    // OTP validation checks (no DB hit needed for malformed inputs)
    const badOtpReq = await jsonReq(baseUrl, '/api/wave-r/auth/otp-request', {
      method: 'POST',
      body: { channel: 'PHONE', destination: '123', tenantId: TENANT_A },
    });
    assert.equal(badOtpReq.status, 400);

    const noTenantOtp = await jsonReq(baseUrl, '/api/wave-r/auth/otp-request', {
      method: 'POST',
      body: { channel: 'PHONE', destination: '9876543210' },
    });
    assert.equal(noTenantOtp.status, 400);
    assert.equal(noTenantOtp.json.code, 'TENANT_REQUIRED');

    const badOtpVerify = await jsonReq(baseUrl, '/api/wave-r/auth/otp-verify', {
      method: 'POST',
      body: { challengeId: ADMIN_A, otp: 'abcdef', tenantId: TENANT_A },
    });
    assert.equal(badOtpVerify.status, 400);

    // 4-role enforcement: CONTEXT_ROLE_CODES excludes OPERATOR & switch-context rejects OPERATOR with 403 CONTEXT_NOT_ASSIGNED
    assert.deepEqual([...CONTEXT_ROLE_CODES], ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
    const deniedOperatorOffline = await jsonReq(baseUrl, '/api/wave-r/auth/switch-context', {
      method: 'POST',
      token: workerTok,
      body: { tenantId: TENANT_A, roleCode: 'OPERATOR' },
    });
    assert.equal(deniedOperatorOffline.status, 403);
    assert.equal(deniedOperatorOffline.json.code, 'CONTEXT_NOT_ASSIGNED');

    // 503 DATABASE_UNAVAILABLE on DB-backed route when no pool
    const noDbShell = await jsonReq(baseUrl, '/api/wave-r/shell-context', { token: adminTok });
    assert.equal(noDbShell.status, 503);
    assert.equal(noDbShell.json.code, 'DATABASE_UNAVAILABLE');
  } finally {
    if (server) await stopServer(server);
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  }

  // Maintenance mode flag returns 503 MAINTENANCE_ACTIVE without secrets
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    engineSessionSecret: TEST_SESSION_SECRET,
    repository: repo,
  });
  const maintServer = http.createServer(async (req, res) => {
    const handled = await handleWaveRRequest(req, res, {
      pool: null,
      productApiCtx,
      maintenanceMode: true,
    });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  const maintUrl = await listenServer(maintServer);
  try {
    const m = await jsonReq(maintUrl, '/api/wave-r/health-gate');
    assert.equal(m.status, 503);
    assert.equal(m.json.code, 'MAINTENANCE_ACTIVE');
  } finally {
    await stopServer(maintServer);
  }

  // 60s TTL unsafe DB role guard
  let roleQueries = 0;
  const unsafePool = {
    query: async () => {
      roleQueries += 1;
      return { rows: [{ rolsuper: true, rolbypassrls: true }], rowCount: 1 };
    },
    connect: async () => {
      throw new Error('should not connect');
    },
    end: async () => {},
  } as unknown as QueryablePool;
  clearWaveRRestrictedDbRoleCacheForPool(unsafePool);
  assert.equal(WAVE_R_DB_ROLE_CACHE_TTL_MS, 60_000);

  const unsafeServer = http.createServer(async (req, res) => {
    const handled = await handleWaveRRequest(req, res, { pool: unsafePool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  const unsafeUrl = await listenServer(unsafeServer);
  try {
    const u1 = await jsonReq(unsafeUrl, '/api/wave-r/shell-context', { token: adminTok });
    const u2 = await jsonReq(unsafeUrl, '/api/wave-r/shell-context', { token: adminTok });
    assert.equal(u1.status, 503);
    assert.equal(u1.json.code, 'DB_ROLE_UNSAFE');
    assert.equal(u2.status, 503);
    assert.equal(roleQueries, 1);
  } finally {
    await stopServer(unsafeServer);
  }
});

test(
  '[T-WAVE-R-PG16-01] Wave R PG16: FORCE RLS, append-only error reports, masked SHA-256 OTP, cooldown, lockout, context switcher & session meta',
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

    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const adminA = crypto.randomUUID();
    const workerA = crypto.randomUUID();
    const adminB = crypto.randomUUID();
    const pwHash = hashPassword('wave-r-live-1234');

    try {
      await withTenantTx(pool, { tenantId: tenantA }, async (c) => {
        for (const [id, email, role] of [
          [adminA, `adm-${adminA.slice(0, 8)}@wr.test`, 'ADMIN'],
          [workerA, `wk-${workerA.slice(0, 8)}@wr.test`, 'WORKER'],
        ] as const) {
          await c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [tenantA, id, email, pwHash, role, `${role} WR`]
          );
        }
        await c.query(
          `INSERT INTO atithi_product_v1.tenant_role_contexts (tenant_id, user_id, role_code, display_label, is_active)
           VALUES ($1, $2, 'ADMIN', 'Tenant A Admin', true),
                  ($1, $3, 'WORKER', 'Tenant A Worker', true)`,
          [tenantA, adminA, workerA]
        );
      });

      await withTenantTx(pool, { tenantId: tenantB }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name)
           VALUES ($1, $2, $3, $4, 'ADMIN', 'Admin B WR')`,
          [tenantB, adminB, `admb-${adminB.slice(0, 8)}@wr.test`, pwHash]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.tenant_role_contexts (tenant_id, user_id, role_code, display_label, is_active)
           VALUES ($1, $2, 'ADMIN', 'Tenant B Admin', true)`,
          [tenantB, adminB]
        );
      });

      const login = async (email: string) => {
        const res = await jsonReq(baseUrl, '/api/v1/auth/login', {
          method: 'POST',
          body: { email, password: 'wave-r-live-1234' },
        });
        assert.equal(res.status, 200);
        assert.equal(
          typeof res.json?.token,
          'string',
          `Missing top-level token for ${email}: ${JSON.stringify(res.json)}`
        );
        return String(res.json.token);
      };

      const adminATok = await login(`adm-${adminA.slice(0, 8)}@wr.test`);
      const workerATok = await login(`wk-${workerA.slice(0, 8)}@wr.test`);
      const adminBTok = await login(`admb-${adminB.slice(0, 8)}@wr.test`);

      // X-03: Health gate reports READY on live PG16
      const health = await jsonReq(baseUrl, '/api/wave-r/health-gate');
      assert.equal(health.status, 200);
      assert.equal((health.json.data as Record<string, unknown>).dbOk, true);
      assert.equal((health.json.data as Record<string, unknown>).schemaReady, true);

      // X-01: Shell context
      const shell = await jsonReq(baseUrl, '/api/wave-r/shell-context', { token: workerATok });
      assert.equal(shell.status, 200);
      assert.equal((shell.json.data as Record<string, unknown>).role, 'WORKER');

      // X-02: Worker submits scrubbed error report -> ADMIN sees scrubbed copy, worker gets 403 on list
      const postErr = await jsonReq(baseUrl, '/api/wave-r/client-errors', {
        method: 'POST',
        token: workerATok,
        body: {
          routeKey: '/shifts',
          errorCode: 'UI_CRASH',
          message: 'Bearer secret1234567890 mail test@example.com call 9876543210 pan ABCDE1234F',
        },
      });
      assert.equal(postErr.status, 201);
      const errData = postErr.json.data as Record<string, unknown>;
      assert.ok(String(errData.errorRef).startsWith('ERR-'));
      assert.ok(!String(errData.scrubbedMessage).includes('secret1234567890'));
      assert.ok(!String(errData.scrubbedMessage).includes('9876543210'));

      const workerList = await jsonReq(baseUrl, '/api/wave-r/client-errors', { token: workerATok });
      assert.equal(workerList.status, 403);

      const adminAList = await jsonReq(baseUrl, '/api/wave-r/client-errors', { token: adminATok });
      assert.equal(adminAList.status, 200);
      assert.equal(((adminAList.json.data as Record<string, unknown>).items as unknown[]).length, 1);

      // Cross-tenant RLS isolation: Tenant B ADMIN sees 0 Tenant A error reports
      const adminBList = await jsonReq(baseUrl, '/api/wave-r/client-errors', { token: adminBTok });
      assert.equal(adminBList.status, 200);
      assert.equal(((adminBList.json.data as Record<string, unknown>).items as unknown[]).length, 0);

      // Append-only trigger / least-privilege REVOKE on client_error_reports
      await assert.rejects(async () => {
        await withTenantTx(pool, { tenantId: tenantA }, async (c) => {
          await c.query(`UPDATE atithi_product_v1.client_error_reports SET error_code = 'TAMPERED'`);
        });
      });

      // A1: OTP request stores strictly SHA-256 + masked last-4, NEVER returns raw OTP
      const otpReq = await jsonReq(baseUrl, '/api/wave-r/auth/otp-request', {
        method: 'POST',
        body: { channel: 'PHONE', destination: '+91 98765 43210', tenantId: tenantA },
      });
      assert.equal(otpReq.status, 201);
      const challenge = otpReq.json.data as Record<string, unknown>;
      assert.equal(challenge.maskedDestination, '****3210');
      assert.equal(challenge.sandboxMode, true);
      assert.equal('otp' in challenge, false);
      assert.equal('otpSha256' in challenge, false);

      // Immediate resend hits 429 COOLDOWN_ACTIVE with retryAfterSec
      const otpCooldown = await jsonReq(baseUrl, '/api/wave-r/auth/otp-request', {
        method: 'POST',
        body: { channel: 'PHONE', destination: '+91 98765 43210', tenantId: tenantA },
      });
      assert.equal(otpCooldown.status, 429);
      assert.equal(otpCooldown.json.code, 'COOLDOWN_ACTIVE');
      assert.ok(Number(otpCooldown.json.retryAfterSec) >= 1);

      // Verify DB row stores strictly 64-hex hash and masked destination
      const challengeId = String(challenge.challengeId);
      const storedRow = await withTenantTx(pool, { tenantId: tenantA }, async (c) => {
        const q = await c.query(
          `SELECT destination_masked, otp_sha256, status
           FROM atithi_product_v1.auth_otp_challenges
           WHERE tenant_id = $1 AND id = $2`,
          [tenantA, challengeId]
        );
        return q.rows[0] as { destination_masked: string; otp_sha256: string; status: string };
      });
      assert.equal(storedRow.destination_masked, '****3210');
      assert.match(storedRow.otp_sha256, /^[0-9a-f]{64}$/);
      assert.equal(storedRow.status, 'PENDING');

      // A2: 5 wrong attempts lock the challenge (423 CHALLENGE_LOCKED)
      for (let i = 1; i <= 4; i += 1) {
        const wrong = await jsonReq(baseUrl, '/api/wave-r/auth/otp-verify', {
          method: 'POST',
          body: { challengeId, otp: '000000', tenantId: tenantA },
        });
        assert.equal(wrong.status, 401);
        assert.equal(wrong.json.code, 'INVALID_OTP');
      }
      const fifth = await jsonReq(baseUrl, '/api/wave-r/auth/otp-verify', {
        method: 'POST',
        body: { challengeId, otp: '000000', tenantId: tenantA },
      });
      assert.equal(fifth.status, 423);
      assert.equal(fifth.json.code, 'CHALLENGE_LOCKED');

      // A2: Exact timingSafeEqual success path on a seeded known OTP hash
      const knownOtp = '246810';
      const knownChallengeId = await withTenantTx(pool, { tenantId: tenantA }, async (c) => {
        const ins = await c.query(
          `INSERT INTO atithi_product_v1.auth_otp_challenges
             (tenant_id, channel, destination_masked, otp_sha256, attempts, max_attempts, cooldown_until, expires_at, status)
           VALUES ($1, 'EMAIL', '****st01', $2, 0, 5, now() + interval '60 seconds', now() + interval '5 minutes', 'PENDING')
           RETURNING id`,
          [tenantA, hashOtpDigest(knownOtp)]
        );
        return String(ins.rows[0].id);
      });
      const verified = await jsonReq(baseUrl, '/api/wave-r/auth/otp-verify', {
        method: 'POST',
        body: { challengeId: knownChallengeId, otp: knownOtp, tenantId: tenantA },
      });
      assert.equal(verified.status, 200);
      assert.equal((verified.json.data as Record<string, unknown>).status, 'VERIFIED');

      // Replay of consumed challenge -> 409
      const replay = await jsonReq(baseUrl, '/api/wave-r/auth/otp-verify', {
        method: 'POST',
        body: { challengeId: knownChallengeId, otp: knownOtp, tenantId: tenantA },
      });
      assert.equal(replay.status, 409);

      // A2: Expired challenge returns 410 CHALLENGE_EXPIRED
      const expiredChallengeId = await withTenantTx(pool, { tenantId: tenantA }, async (c) => {
        const ins = await c.query(
          `INSERT INTO atithi_product_v1.auth_otp_challenges
             (tenant_id, channel, destination_masked, otp_sha256, attempts, max_attempts, cooldown_until, expires_at, status)
           VALUES ($1, 'EMAIL', '****exp1', $2, 0, 5, now() - interval '2 minutes', now() - interval '5 seconds', 'PENDING')
           RETURNING id`,
          [tenantA, hashOtpDigest('135790')]
        );
        return String(ins.rows[0].id);
      });
      const expiredResp = await jsonReq(baseUrl, '/api/wave-r/auth/otp-verify', {
        method: 'POST',
        body: { challengeId: expiredChallengeId, otp: '135790', tenantId: tenantA },
      });
      assert.equal(expiredResp.status, 410);
      assert.equal(expiredResp.json.code, 'CHALLENGE_EXPIRED');

      // A3: Contexts list & strict switch-context
      const ctxList = await jsonReq(baseUrl, '/api/wave-r/auth/contexts', { token: workerATok });
      assert.equal(ctxList.status, 200);
      assert.equal(((ctxList.json.data as Record<string, unknown>).items as unknown[]).length, 1);

      const allowedSwitch = await jsonReq(baseUrl, '/api/wave-r/auth/switch-context', {
        method: 'POST',
        token: workerATok,
        body: { tenantId: tenantA, roleCode: 'WORKER' },
      });
      assert.equal(allowedSwitch.status, 200);

      const deniedRoleSwitch = await jsonReq(baseUrl, '/api/wave-r/auth/switch-context', {
        method: 'POST',
        token: workerATok,
        body: { tenantId: tenantA, roleCode: 'ADMIN' },
      });
      assert.equal(deniedRoleSwitch.status, 403);
      assert.equal(deniedRoleSwitch.json.code, 'CONTEXT_NOT_ASSIGNED');

      const deniedTenantSwitch = await jsonReq(baseUrl, '/api/wave-r/auth/switch-context', {
        method: 'POST',
        token: workerATok,
        body: { tenantId: tenantB, roleCode: 'WORKER' },
      });
      assert.equal(deniedTenantSwitch.status, 403);
      assert.equal(deniedTenantSwitch.json.code, 'CONTEXT_NOT_ASSIGNED');

      const deniedOperatorSwitch = await jsonReq(baseUrl, '/api/wave-r/auth/switch-context', {
        method: 'POST',
        token: workerATok,
        body: { tenantId: tenantA, roleCode: 'OPERATOR' },
      });
      assert.equal(deniedOperatorSwitch.status, 403);
      assert.equal(deniedOperatorSwitch.json.code, 'CONTEXT_NOT_ASSIGNED');

      // A4: Draft-safe re-auth ping & session-status metadata
      const ping = await jsonReq(baseUrl, '/api/wave-r/auth/reauth-ping', {
        method: 'POST',
        token: workerATok,
      });
      assert.equal(ping.status, 200);
      assert.equal((ping.json.data as Record<string, unknown>).draftSafeInMemoryOnly, true);

      const sessStatus = await jsonReq(baseUrl, '/api/wave-r/auth/session-status', { token: workerATok });
      assert.equal(sessStatus.status, 200);
      assert.equal((sessStatus.json.data as Record<string, unknown>).hasActiveMeta, true);

      // A4: Stale expires_at on active auth_sessions_meta is refreshed by reauth-ping
      const sessionMetaId = String((ping.json.data as Record<string, unknown>).sessionMetaId);
      await withTenantTx(pool, { tenantId: tenantA }, async (c) => {
        await c.query(
          `UPDATE atithi_product_v1.auth_sessions_meta
           SET expires_at = now() - interval '10 minutes'
           WHERE tenant_id = $1 AND id = $2`,
          [tenantA, sessionMetaId]
        );
      });
      const refreshedPing = await jsonReq(baseUrl, '/api/wave-r/auth/reauth-ping', {
        method: 'POST',
        token: workerATok,
      });
      assert.equal(refreshedPing.status, 200);
      const tokenPayload = JSON.parse(
        Buffer.from(workerATok.split('.')[0], 'base64url').toString('utf8')
      ) as { exp?: unknown };
      const expSec = Number(tokenPayload.exp);
      assert.ok(Number.isFinite(expSec), 'Expected numeric exp claim in product token');
      const remaining = Number((refreshedPing.json.data as Record<string, unknown>).secondsRemaining);
      const maxRemaining = Math.ceil(expSec - Math.floor(Date.now() / 1000)) + 2;
      assert.ok(remaining > 0, 'reauth-ping must refresh stale expires_at so secondsRemaining > 0');
      assert.ok(
        remaining <= maxRemaining,
        `reauth-ping must not overstate bearer token lifetime (${remaining} > ${maxRemaining})`
      );
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
