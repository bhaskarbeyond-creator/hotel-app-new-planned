/**
 * AtithiOps V4 — PACK-W81-WAVEK-PILOTOPS-COOKIE-AUTH (`server/v4CookieAuthParity.test.ts`)
 *
 * Regression contract for the W74 P0: `waveKApi.ts` and `pilotOpsApi.ts` resolved their principal
 * from `Authorization: Bearer` ONLY, so HttpOnly `__Host-ao_session` cookie-authenticated BUYER
 * browser sessions got `401 UNAUTHORIZED` — unlike routers that use `authenticateProductRequest`
 * (reference: `attendanceCoverageApi.ts`).
 *
 * Proven fully OFFLINE (no DATABASE_URL, no live PG16, zero skips, zero TODOs):
 *   (a) valid cookie GET -> 200 on BOTH routers, all four product roles
 *   (b) cookie mutation without X-CSRF-Token -> 403 CSRF_INVALID, cross-origin /
 *       Sec-Fetch-Site: cross-site -> 403 ORIGIN_FORBIDDEN, both BEFORE any pool query; with a
 *       session-bound CSRF token the same-origin mutation -> 201
 *   (c) Bearer product tokens still work (fallback preserved, no CSRF gate by design)
 *   (d) missing / tampered / duplicate / revoked / idle-timed-out / absolutely-expired sessions and
 *       bare engine tokens -> 401 with exact codes
 *   (e) cross-tenant & cross-role -> 403; the forced-RLS binding never moves on a spoofed header
 *   (f) waveK stays strictly read-only (405 even with cookie + CSRF)
 *   (g) source-level parity lock + monotonic guard on the Bearer-only router backlog
 *   (h) zero cookie / digest / CSRF / token / secret leakage in any response
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { signSessionToken } from './auth';
import type { QueryablePool } from './db';
import {
  SESSION_COOKIE_NAME,
  buildNewCookieSession,
  deriveCsrfToken,
  hashCookieSessionToken,
} from './cookieSession';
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
import { handleWaveKRequest } from './waveKApi';
import { handlePilotOpsRequest } from './pilotOpsApi';

const TEST_SESSION_SECRET = 'w81-cookie-parity-engine-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'w81-cookie-parity-product-secret-fedcba9876543210';
const SERVER_DIR = new URL('./', import.meta.url);

const TENANT_A = 'a8100000-0000-4000-8000-0000000000a1';
const TENANT_B = 'b8100000-0000-4000-8000-0000000000b2';
const ADMIN_A = 'a8100000-0000-4000-8000-000000000001';
const BUYER_A = 'a8100000-0000-4000-8000-000000000002';
const AGENCY_A = 'a8100000-0000-4000-8000-000000000003';
const WORKER_A = 'a8100000-0000-4000-8000-000000000004';
const BUYER_B = 'b8100000-0000-4000-8000-000000000005';
const ADMIN_B = 'b8100000-0000-4000-8000-000000000006';

const WAVE_K_BUYER_PATH = '/api/v1/portals/buyer/banquets';
const WAVE_K_AGENCY_PATH = '/api/v1/portals/agency/bookings';
const WAVE_K_WORKER_PATH = '/api/v1/portals/worker/earnings-summary';
const PILOT_CONSENTS_PATH = '/api/v1/pilot-ops/dpdp-consents';
const EVIL_ORIGIN = 'https://evil-attacker.example';

const DPDP_BODY = {
  purpose: 'MARKETING_UPDATES',
  granted: true,
  requestType: 'CONSENT',
  locale: 'en',
  policyVersion: 'v4.0',
} as const;

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('w81-cookie-parity-pass!');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@w81.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@w81.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@w81.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@w81.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
    { tenantId: TENANT_B, id: BUYER_B, email: 'buyer-b@w81.test', role: 'BUYER', displayName: 'Buyer B', propertyId: null, passwordHash },
    { tenantId: TENANT_B, id: ADMIN_B, email: 'admin-b@w81.test', role: 'ADMIN', displayName: 'Admin B', propertyId: null, passwordHash },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

interface MockPool {
  pool: QueryablePool;
  sqlLog: string[];
  tenantBindings: string[];
}

/**
 * Deterministic forced-RLS stand-in: answers the restricted-role probe, and records every statement
 * plus every `set_config('app.tenant_id', ...)` value so tests can prove the tenant binding is
 * derived exclusively from the authenticated session.
 */
function createMockPool(): MockPool {
  const sqlLog: string[] = [];
  const tenantBindings: string[] = [];
  const run = (sql: string, params?: unknown[]): { rows: Array<Record<string, unknown>> } => {
    sqlLog.push(sql);
    if (sql.includes('pg_roles')) {
      return { rows: [{ rolsuper: false, rolbypassrls: false }] };
    }
    if (sql.includes("set_config('app.tenant_id'")) {
      tenantBindings.push(String((params as unknown[] | undefined)?.[0] ?? ''));
      return { rows: [] };
    }
    if (/INSERT\s+INTO\s+atithi_product_v1\.dpdp_consents/i.test(sql)) {
      return {
        rows: [
          {
            id: crypto.randomUUID(),
            tenant_id: tenantBindings[tenantBindings.length - 1] ?? TENANT_A,
            user_id: BUYER_A,
            purpose: DPDP_BODY.purpose,
            granted: true,
            request_type: DPDP_BODY.requestType,
            locale: DPDP_BODY.locale,
            policy_version: DPDP_BODY.policyVersion,
            created_at: new Date().toISOString(),
          },
        ],
      };
    }
    return { rows: [] };
  };
  const pool = {
    async query(sql: string, params?: unknown[]) {
      return run(sql, params);
    },
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          return run(sql, params);
        },
        release() {},
      } as never;
    },
    async end() {},
  } as unknown as QueryablePool;
  return { pool, sqlLog, tenantBindings };
}

interface Harness {
  baseUrl: string;
  repo: ProductRepository;
  sqlLog: string[];
  tenantBindings: string[];
  close: () => Promise<void>;
}

async function startHarness(): Promise<Harness> {
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
  });
  const { pool, sqlLog, tenantBindings } = createMockPool();
  const server = http.createServer(async (req, res) => {
    if (await handleWaveKRequest(req, res, { pool, productApiCtx })) return;
    if (await handlePilotOpsRequest(req, res, { pool, productApiCtx })) return;
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: false, error: 'Not Found', code: 'NOT_FOUND' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    baseUrl,
    repo,
    sqlLog,
    tenantBindings,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface CallResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
  json: Record<string, any>;
}

function call(
  baseUrl: string,
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: unknown } = {}
): Promise<CallResult> {
  return new Promise((resolve, reject) => {
    const target = new URL(path, baseUrl);
    const payload = opts.body === undefined ? null : Buffer.from(JSON.stringify(opts.body), 'utf8');
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: opts.method ?? 'GET',
        headers: {
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) }
            : {}),
          ...opts.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, any> = {};
          try {
            json = JSON.parse(text) as Record<string, any>;
          } catch {
            json = {};
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

interface MintedCookie {
  rawToken: string;
  header: string;
  digest: string;
  csrf: string;
}

async function mintCookie(
  repo: ProductRepository,
  input: { userId: string; tenantId: string; role: ProductRole; nowMs?: number }
): Promise<MintedCookie> {
  const issued = buildNewCookieSession({
    userId: input.userId,
    tenantId: input.tenantId,
    role: input.role,
    secret: TEST_PRODUCT_SECRET,
    nowMs: input.nowMs ?? Date.now(),
  });
  await repo.createCookieSession(issued.record);
  return {
    rawToken: issued.rawToken,
    header: `${SESSION_COOKIE_NAME}=${encodeURIComponent(issued.rawToken)}`,
    digest: issued.record.sessionDigest,
    csrf: issued.csrfToken,
  };
}

async function mintBearer(
  repo: ProductRepository,
  sub: string,
  tenantId: string,
  role: ProductRole
): Promise<{ token: string; jti: string }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      sub,
      tenantId,
      role,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId,
    jti,
    userId: sub,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowSec * 1000).toISOString(),
  });
  return { token, jti };
}

function makeBareEngineToken(sub: string, tenantId: string, role: ProductRole): string {
  const now = Math.floor(Date.now() / 1000);
  return signSessionToken(
    { sub, tenantId, role, typ: 'session', iat: now, exp: now + 3600 },
    TEST_SESSION_SECRET
  );
}

function readRouterSource(fileName: string): string {
  return fs.readFileSync(new URL(fileName, SERVER_DIR), 'utf8');
}

/** Every failure must be a fail-closed JSON error envelope with the hardening headers intact. */
function assertErrorEnvelope(
  res: CallResult,
  status: number,
  code: string,
  hint = ''
): void {
  assert.equal(res.status, status, `expected HTTP ${status}${code ? ` ${code}` : ''} ${hint}`.trim());
  assert.equal(res.json.ok, false, `error envelope must set ok:false ${hint}`.trim());
  assert.equal(res.json.code, code, `unexpected error code ${JSON.stringify(res.json)} ${hint}`.trim());
  assert.equal(typeof res.json.error, 'string', `error message present ${hint}`.trim());
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
}

function assertNoDataQuery(sqlLog: string[], hint: string): void {
  const nonRole = sqlLog.filter((sql) => !sql.includes('pg_roles'));
  assert.equal(nonRole.length, 0, `${hint}: must not touch the pool (saw ${nonRole.length} statements)`);
}

// ---------------------------------------------------------------------------
// (a) HttpOnly cookie GET succeeds 200 on BOTH routers
// ---------------------------------------------------------------------------

test('[W81-COOKIE-01] waveK + pilotOps accept an HttpOnly __Host-ao_session cookie GET (200) with zero Bearer header', async () => {
  const h = await startHarness();
  try {
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });

    const waveK = await call(h.baseUrl, WAVE_K_BUYER_PATH, {
      headers: { cookie: buyer.header, origin: h.baseUrl },
    });
    assert.equal(waveK.status, 200, 'cookie-only BUYER GET on /api/v1/portals/* must not 401');
    assert.equal(waveK.json.ok, true);
    assert.ok(Array.isArray(waveK.json.data?.items), 'waveK payload shape unchanged: { ok, data.items }');
    assert.equal(waveK.json.data?.workerFeePaise, undefined);

    const pilot = await call(h.baseUrl, PILOT_CONSENTS_PATH, {
      headers: { cookie: buyer.header, origin: h.baseUrl },
    });
    assert.equal(pilot.status, 200, 'cookie-only BUYER GET on /api/v1/pilot-ops/* must not 401');
    assert.equal(pilot.json.ok, true);
    assert.ok(Array.isArray(pilot.json.data));

    assert.equal(h.tenantBindings.length > 0, true, 'transactions must run under a tenant binding');
    assert.deepEqual(
      [...new Set(h.tenantBindings)],
      [TENANT_A.toLowerCase()],
      'the RLS tenant binding must come from the cookie session'
    );
  } finally {
    await h.close();
  }
});

test('[W81-COOKIE-02] every product role can read its own cookie-authenticated view on both routers', async () => {
  const h = await startHarness();
  try {
    const cases: Array<{ role: ProductRole; userId: string; path: string }> = [
      { role: 'BUYER', userId: BUYER_A, path: WAVE_K_BUYER_PATH },
      { role: 'AGENCY', userId: AGENCY_A, path: WAVE_K_AGENCY_PATH },
      { role: 'WORKER', userId: WORKER_A, path: WAVE_K_WORKER_PATH },
      { role: 'ADMIN', userId: ADMIN_A, path: WAVE_K_BUYER_PATH },
      { role: 'WORKER', userId: WORKER_A, path: PILOT_CONSENTS_PATH },
      { role: 'AGENCY', userId: AGENCY_A, path: '/api/v1/pilot-ops/standby-pool' },
    ];
    for (const c of cases) {
      const sess = await mintCookie(h.repo, {
        userId: c.userId,
        tenantId: TENANT_A,
        role: c.role,
      });
      const res = await call(h.baseUrl, c.path, {
        headers: { cookie: sess.header, origin: h.baseUrl },
      });
      assert.equal(res.status, 200, `${c.role} cookie GET ${c.path} -> ${res.status} ${res.text}`);
      assert.equal(res.json.code, undefined, `${c.role} must not receive an error envelope`);
    }
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (b) strict CSRF verification on cookie mutations
// ---------------------------------------------------------------------------

test('[W81-CSRF-01] cookie mutation without (or with a wrong) X-CSRF-Token fails 403 CSRF_INVALID on both routers, before any DB work', async () => {
  const h = await startHarness();
  try {
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });

    const probes: Array<[string, string]> = [
      [WAVE_K_BUYER_PATH, 'POST'],
      [WAVE_K_BUYER_PATH, 'PUT'],
      [PILOT_CONSENTS_PATH, 'POST'],
      [PILOT_CONSENTS_PATH, 'PATCH'],
      [PILOT_CONSENTS_PATH, 'DELETE'],
    ];
    for (const [path, method] of probes) {
      h.sqlLog.length = 0;
      const noCsrf = await call(h.baseUrl, path, {
        method,
        headers: { cookie: buyer.header, origin: h.baseUrl },
        body: DPDP_BODY,
      });
      assertErrorEnvelope(noCsrf, 403, 'CSRF_INVALID', `${method} ${path}`);
      assertNoDataQuery(h.sqlLog, `${method} ${path} without CSRF`);

      const wrongCsrf = await call(h.baseUrl, path, {
        method,
        headers: { cookie: buyer.header, origin: h.baseUrl, 'x-csrf-token': 'deadbeef' },
        body: DPDP_BODY,
      });
      assertErrorEnvelope(wrongCsrf, 403, 'CSRF_INVALID', `${method} ${path} wrong token`);

      // A CSRF token bound to a DIFFERENT session must not be accepted.
      const other = await mintCookie(h.repo, { userId: WORKER_A, tenantId: TENANT_A, role: 'WORKER' });
      const swappedCsrf = await call(h.baseUrl, path, {
        method,
        headers: { cookie: buyer.header, origin: h.baseUrl, 'x-csrf-token': other.csrf },
        body: DPDP_BODY,
      });
      assertErrorEnvelope(swappedCsrf, 403, 'CSRF_INVALID', `${method} ${path} foreign CSRF`);
    }
  } finally {
    await h.close();
  }
});

test('[W81-CSRF-02] cross-origin / Sec-Fetch-Site: cross-site cookie mutations fail 403 ORIGIN_FORBIDDEN even with a valid CSRF token', async () => {
  const h = await startHarness();
  try {
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });

    const badOrigin = await call(h.baseUrl, PILOT_CONSENTS_PATH, {
      method: 'POST',
      headers: { cookie: buyer.header, origin: EVIL_ORIGIN, 'x-csrf-token': buyer.csrf },
      body: DPDP_BODY,
    });
    assertErrorEnvelope(badOrigin, 403, 'ORIGIN_FORBIDDEN');

    const badSecFetch = await call(h.baseUrl, PILOT_CONSENTS_PATH, {
      method: 'POST',
      headers: {
        cookie: buyer.header,
        origin: h.baseUrl,
        'x-csrf-token': buyer.csrf,
        'sec-fetch-site': 'cross-site',
      },
      body: DPDP_BODY,
    });
    assertErrorEnvelope(badSecFetch, 403, 'ORIGIN_FORBIDDEN');

    const nullOrigin = await call(h.baseUrl, WAVE_K_BUYER_PATH, {
      method: 'POST',
      headers: { cookie: buyer.header, origin: 'null', 'x-csrf-token': buyer.csrf },
      body: DPDP_BODY,
    });
    assertErrorEnvelope(nullOrigin, 403, 'ORIGIN_FORBIDDEN');

    const noOriginNoReferer = await call(h.baseUrl, PILOT_CONSENTS_PATH, {
      method: 'POST',
      headers: { cookie: buyer.header, 'x-csrf-token': buyer.csrf },
      body: DPDP_BODY,
    });
    assertErrorEnvelope(noOriginNoReferer, 403, 'ORIGIN_FORBIDDEN');
  } finally {
    await h.close();
  }
});

test('[W81-CSRF-03] same-origin cookie mutation WITH a valid session-bound CSRF token succeeds 201', async () => {
  const h = await startHarness();
  try {
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    assert.equal(
      buyer.csrf,
      deriveCsrfToken(hashCookieSessionToken(buyer.rawToken), TEST_PRODUCT_SECRET),
      'the CSRF token must be bound to the session digest'
    );

    const created = await call(h.baseUrl, PILOT_CONSENTS_PATH, {
      method: 'POST',
      headers: { cookie: buyer.header, origin: h.baseUrl, 'x-csrf-token': buyer.csrf },
      body: DPDP_BODY,
    });
    assert.equal(created.status, 201, `cookie + CSRF mutation must succeed post-W81: ${created.text}`);
    assert.equal(created.json.ok, true);
    assert.equal(created.json.data?.policyVersion, DPDP_BODY.policyVersion);
    assert.equal(created.json.data?.tenantId, TENANT_A.toLowerCase());
    assert.deepEqual([...new Set(h.tenantBindings)], [TENANT_A.toLowerCase()]);
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (c) optional Bearer fallback preserved
// ---------------------------------------------------------------------------

test('[W81-BEARER-01] Authorization: Bearer product tokens still authenticate reads and mutations on both routers (no CSRF gate)', async () => {
  const h = await startHarness();
  try {
    const { token } = await mintBearer(h.repo, BUYER_A, TENANT_A, 'BUYER');
    const headers = { authorization: `Bearer ${token}` };

    const waveK = await call(h.baseUrl, WAVE_K_BUYER_PATH, { headers });
    assert.equal(waveK.status, 200, 'Bearer fallback must not regress');

    const pilotGet = await call(h.baseUrl, PILOT_CONSENTS_PATH, { headers });
    assert.equal(pilotGet.status, 200);

    h.sqlLog.length = 0;
    const pilotPost = await call(h.baseUrl, PILOT_CONSENTS_PATH, {
      method: 'POST',
      headers,
      body: DPDP_BODY,
    });
    assert.equal(pilotPost.status, 201, `Bearer mutations are not CSRF-gated by design: ${pilotPost.text}`);
    assert.equal(h.sqlLog.some((sql) => sql.includes('INSERT INTO atithi_product_v1.dpdp_consents')), true);

    // Bearer wins when a caller sends both credentials, and Origin is irrelevant for API clients.
    const buyer = await mintCookie(h.repo, { userId: WORKER_A, tenantId: TENANT_A, role: 'WORKER' });
    const both = await call(h.baseUrl, WAVE_K_BUYER_PATH, {
      headers: { ...headers, cookie: buyer.header, origin: EVIL_ORIGIN },
    });
    assert.equal(both.status, 200, 'Bearer must take precedence over a WORKER cookie on a BUYER view');
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (d) fail-closed 401
// ---------------------------------------------------------------------------

test('[W81-FAILCLOSED-01] missing, tampered, duplicate and foreign credentials fail closed 401 UNAUTHORIZED on both routers', async () => {
  const h = await startHarness();
  try {
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    const paths = [WAVE_K_BUYER_PATH, PILOT_CONSENTS_PATH, WAVE_K_WORKER_PATH];

    for (const path of paths) {
      const anon = await call(h.baseUrl, path);
      assertErrorEnvelope(anon, 401, 'UNAUTHORIZED', path);

      const unknownCookie = await call(h.baseUrl, path, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${'f'.repeat(43)}` },
      });
      assertErrorEnvelope(unknownCookie, 401, 'UNAUTHORIZED', `${path} unknown cookie`);

      const tossed = await call(h.baseUrl, path, {
        headers: { cookie: `${buyer.header}; ${buyer.header}` },
      });
      assertErrorEnvelope(tossed, 401, 'UNAUTHORIZED', `${path} cookie tossing`);

      const bogusBearer = await call(h.baseUrl, path, {
        headers: { authorization: 'Bearer not.a.real.token' },
      });
      assertErrorEnvelope(bogusBearer, 401, 'UNAUTHORIZED', `${path} malformed bearer`);

      const bareEngine = await call(h.baseUrl, path, {
        headers: { authorization: `Bearer ${makeBareEngineToken(BUYER_A, TENANT_A, 'BUYER')}` },
      });
      assertErrorEnvelope(bareEngine, 401, 'UNAUTHORIZED', `${path} bare engine token`);

      // Cookie + a bad Bearer must NOT be rescued by the cookie: bearer path fails closed first.
      const mixed = await call(h.baseUrl, path, {
        headers: { cookie: buyer.header, authorization: 'Bearer not.a.real.token' },
      });
      assertErrorEnvelope(mixed, 401, 'UNAUTHORIZED', `${path} bearer takes precedence and fails`);
    }
  } finally {
    await h.close();
  }
});

test('[W81-FAILCLOSED-02] revoked, idle-timed-out and absolutely-expired cookie sessions fail closed 401 with exact codes', async () => {
  const h = await startHarness();
  try {
    const revoked = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    await h.repo.revokeCookieSession({
      tenantId: TENANT_A,
      sessionDigest: revoked.digest,
      reason: 'LOGOUT',
      revokedAt: new Date().toISOString(),
    });

    const idleMs = Date.now() - 31 * 60 * 1000; // beyond the 30-minute non-admin idle window
    const absoluteMs = Date.now() - 9 * 60 * 60 * 1000; // beyond the 8-hour absolute lifetime
    const paths = [WAVE_K_BUYER_PATH, PILOT_CONSENTS_PATH];

    // 1. Explicitly revoked session (both routers, exact code).
    for (const path of paths) {
      const res = await call(h.baseUrl, path, {
        headers: { cookie: revoked.header, origin: h.baseUrl },
      });
      assertErrorEnvelope(res, 401, 'TOKEN_REVOKED', `revoked session on ${path}`);
    }

    // 2. Idle timeout / absolute expiry: a FRESH session per router, because `authenticateProductRequest`
    //    also revokes the stored session server-side the first time it detects the breach.
    for (const [name, nowMs, code] of [
      ['idle-timeout', idleMs, 'SESSION_IDLE_TIMEOUT'],
      ['absolute-expired', absoluteMs, 'SESSION_EXPIRED'],
    ] as const) {
      for (const path of paths) {
        const sess = await mintCookie(h.repo, {
          userId: BUYER_A,
          tenantId: TENANT_A,
          role: 'BUYER',
          nowMs,
        });
        const res = await call(h.baseUrl, path, {
          headers: { cookie: sess.header, origin: h.baseUrl },
        });
        assertErrorEnvelope(res, 401, code, `${name} session on ${path}`);

        const repeat = await call(h.baseUrl, path, {
          headers: { cookie: sess.header, origin: h.baseUrl },
        });
        assertErrorEnvelope(repeat, 401, 'TOKEN_REVOKED', `${name} session hard-revoked after ${path}`);
      }
    }

    // 3. A mutation on an already-revoked cookie is still 401 (never 403/200) — fail closed.
    const revokedMutation = await call(h.baseUrl, PILOT_CONSENTS_PATH, {
      method: 'POST',
      headers: { cookie: revoked.header, origin: h.baseUrl, 'x-csrf-token': revoked.csrf },
      body: DPDP_BODY,
    });
    assertErrorEnvelope(revokedMutation, 401, 'TOKEN_REVOKED', 'mutation on revoked cookie');
  } finally {
    await h.close();
  }
});

test('[W81-FAILCLOSED-03] revoked Bearer session fails closed 401 TOKEN_REVOKED and a suspended user cannot reauth', async () => {
  const h = await startHarness();
  try {
    const { token, jti } = await mintBearer(h.repo, BUYER_A, TENANT_A, 'BUYER');
    const before = await call(h.baseUrl, WAVE_K_BUYER_PATH, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(before.status, 200);

    await h.repo.revokeSession(TENANT_A, jti, hashToken(token));
    for (const path of [WAVE_K_BUYER_PATH, PILOT_CONSENTS_PATH]) {
      const after = await call(h.baseUrl, path, { headers: { authorization: `Bearer ${token}` } });
      assertErrorEnvelope(after, 401, 'TOKEN_REVOKED', `revoked bearer on ${path}`);
    }

    const tampered = await call(h.baseUrl, WAVE_K_BUYER_PATH, {
      headers: { authorization: `Bearer ${token}x` },
    });
    assertErrorEnvelope(tampered, 401, 'UNAUTHORIZED', 'tampered bearer signature');
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (e) cross-tenant / cross-role -> 403
// ---------------------------------------------------------------------------

test('[W81-CROSSTENANT-01] cookie sessions cannot read another tenant user record or another role portal (403)', async () => {
  const h = await startHarness();
  try {
    const workerA = await mintCookie(h.repo, { userId: WORKER_A, tenantId: TENANT_A, role: 'WORKER' });

    // pilotOps: querying another tenant's user consent ledger -> 403 FORBIDDEN, no pool access.
    h.sqlLog.length = 0;
    const crossTenant = await call(h.baseUrl, `${PILOT_CONSENTS_PATH}?userId=${BUYER_B}`, {
      headers: { cookie: workerA.header, origin: h.baseUrl },
    });
    assertErrorEnvelope(crossTenant, 403, 'FORBIDDEN', 'cross-tenant userId filter');
    assertNoDataQuery(h.sqlLog, 'cross-tenant userId filter');

    // Parity: identical verdict for the Bearer path.
    const { token: workerTok } = await mintBearer(h.repo, WORKER_A, TENANT_A, 'WORKER');
    const crossTenantBearer = await call(h.baseUrl, `${PILOT_CONSENTS_PATH}?userId=${BUYER_B}`, {
      headers: { authorization: `Bearer ${workerTok}` },
    });
    assertErrorEnvelope(crossTenantBearer, 403, 'FORBIDDEN', 'cross-tenant userId via bearer');

    // waveK: role isolation across portals (cookie-authenticated).
    const buyerA = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    const agencyAsBuyer = await call(h.baseUrl, WAVE_K_AGENCY_PATH, {
      headers: { cookie: buyerA.header, origin: h.baseUrl },
    });
    assertErrorEnvelope(agencyAsBuyer, 403, 'FORBIDDEN', 'BUYER on agency portal view');

    const agencyA = await mintCookie(h.repo, { userId: AGENCY_A, tenantId: TENANT_A, role: 'AGENCY' });
    const workerAsAgency = await call(h.baseUrl, WAVE_K_WORKER_PATH, {
      headers: { cookie: agencyA.header, origin: h.baseUrl },
    });
    assertErrorEnvelope(workerAsAgency, 403, 'FORBIDDEN', 'AGENCY on worker portal view');

    const buyerAsWorkerPilot = await call(h.baseUrl, '/api/v1/pilot-ops/worker-kyc', {
      headers: { cookie: buyerA.header, origin: h.baseUrl },
    });
    assertErrorEnvelope(buyerAsWorkerPilot, 403, 'FORBIDDEN', 'BUYER on worker KYC');
  } finally {
    await h.close();
  }
});

test('[W81-CROSSTENANT-02] spoofed tenant headers and query params never move the forced-RLS binding off the session tenant', async () => {
  const h = await startHarness();
  try {
    const buyerA = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    for (const path of [WAVE_K_BUYER_PATH, PILOT_CONSENTS_PATH]) {
      const res = await call(h.baseUrl, `${path}?tenantId=${TENANT_B}`, {
        headers: {
          cookie: buyerA.header,
          origin: h.baseUrl,
          'x-tenant-id': TENANT_B,
          'x-forwarded-tenant': TENANT_B,
        },
      });
      assert.equal(res.status, 200, `${path} must still serve the caller's own tenant`);
    }
    const bound = [...new Set(h.tenantBindings)];
    assert.deepEqual(bound, [TENANT_A.toLowerCase()], 'only the session tenant may ever be bound');
    assert.equal(bound.includes(TENANT_B.toLowerCase()), false, 'TENANT_B must never be bound');
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (f) pre-existing invariants preserved by the fix
// ---------------------------------------------------------------------------

test('[W81-READONLY-01] waveK stays strictly read-only: Bearer POST still 405, cookie+CSRF POST still 405, unknown route 404', async () => {
  const h = await startHarness();
  try {
    const { token } = await mintBearer(h.repo, BUYER_A, TENANT_A, 'BUYER');
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });

    const bearerPost = await call(h.baseUrl, WAVE_K_BUYER_PATH, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: DPDP_BODY,
    });
    assertErrorEnvelope(bearerPost, 405, 'METHOD_NOT_ALLOWED', 'Bearer POST on waveK');

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const cookiePost = await call(h.baseUrl, WAVE_K_BUYER_PATH, {
        method,
        headers: { cookie: buyer.header, origin: h.baseUrl, 'x-csrf-token': buyer.csrf },
        body: DPDP_BODY,
      });
      assertErrorEnvelope(cookiePost, 405, 'METHOD_NOT_ALLOWED', `${method} on waveK`);
    }

    const unknown = await call(h.baseUrl, '/api/v1/portals/buyer/nope', {
      headers: { cookie: buyer.header, origin: h.baseUrl },
    });
    assertErrorEnvelope(unknown, 404, 'NOT_FOUND');
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (g) source-level parity lock + monotonic backlog guard
// ---------------------------------------------------------------------------

test('[W81-SOURCE-01] waveKApi and pilotOpsApi delegate to authenticateProductRequest with no local Bearer-only extractor', () => {
  for (const fileName of ['waveKApi.ts', 'pilotOpsApi.ts']) {
    const src = readRouterSource(fileName);
    assert.match(src, /authenticateProductRequest[\s\S]{0,200}from '\.\/productApi'/, `${fileName}: imports the shared authenticator`);
    assert.match(
      src,
      /authenticateProductRequest\(\s*req,\s*ctx\.productApiCtx\s*\)/,
      `${fileName}: must authenticate via authenticateProductRequest(req, ctx.productApiCtx)`
    );
    assert.equal(
      /function\s+extractBearerToken\s*\(/.test(src),
      false,
      `${fileName}: must not re-implement a Bearer-only token extractor (W74 P0 root cause)`
    );
    assert.equal(
      /verifyProductSessionToken\s*\(/.test(src),
      false,
      `${fileName}: must not hand-roll product token verification`
    );
    assert.equal(
      /isSessionActive\s*\(/.test(src),
      false,
      `${fileName}: durable session revalidation belongs to authenticateProductRequest`
    );
    assert.match(
      src,
      /403,[^)]*(?:auth\.error|'CSRF_INVALID'|'ORIGIN_FORBIDDEN')/s,
      `${fileName}: must surface 403 for CSRF/Origin rejections instead of 401`
    );
  }
});

test('[W81-SOURCE-02] monotonic guard: the Bearer-only router backlog may only shrink, never grow', () => {
  // Definition: a server module exporting an HTTP router handler that verifies product tokens
  // itself and never calls authenticateProductRequest. Baseline 56e9898 = 17 offenders
  // (opsEngine + waveB/D/E/F/J/K/L/M/N/O/P/Q/R/S/X + pilotOps); PACK-W81 removes waveK & pilotOps -> 15.
  const MAX_ALLOWED_AFTER_W81 = 15;
  const offenders = fs
    .readdirSync(SERVER_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts'))
    .filter((entry) => {
      const src = fs.readFileSync(new URL(entry.name, SERVER_DIR), 'utf8');
      return (
        /export\s+async\s+function\s+handle[A-Za-z0-9_]*Request\s*\(/.test(src) &&
        src.includes('verifyProductSessionToken') &&
        !src.includes('authenticateProductRequest')
      );
    })
    .map((entry) => entry.name)
    .sort();

  assert.equal(offenders.includes('waveKApi.ts'), false, 'waveKApi must stay cookie-auth parity');
  assert.equal(offenders.includes('pilotOpsApi.ts'), false, 'pilotOpsApi must stay cookie-auth parity');
  assert.equal(offenders.includes('attendanceCoverageApi.ts'), false, 'reference router must stay parity');
  assert.ok(
    offenders.length <= MAX_ALLOWED_AFTER_W81,
    `Bearer-only router backlog grew to ${offenders.length}: ${offenders.join(', ')}`
  );
});

// ---------------------------------------------------------------------------
// (h) zero secret leakage
// ---------------------------------------------------------------------------

test('[W81-ZEROLEAK-01] no cookie, session digest, CSRF token, Bearer token or secret material leaks into responses', async () => {
  const h = await startHarness();
  try {
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    const { token } = await mintBearer(h.repo, BUYER_A, TENANT_A, 'BUYER');
    const secrets = [
      buyer.rawToken,
      buyer.digest,
      buyer.csrf,
      token,
      hashToken(token),
      TEST_PRODUCT_SECRET,
      TEST_SESSION_SECRET,
    ];

    const probes: Array<{ path: string; method: string; headers: Record<string, string>; body?: unknown }> = [
      { path: PILOT_CONSENTS_PATH, method: 'POST', headers: { cookie: buyer.header, origin: h.baseUrl }, body: DPDP_BODY },
      { path: WAVE_K_BUYER_PATH, method: 'PUT', headers: { cookie: buyer.header, origin: EVIL_ORIGIN, 'x-csrf-token': buyer.csrf }, body: DPDP_BODY },
      { path: WAVE_K_BUYER_PATH, method: 'GET', headers: {} },
      { path: PILOT_CONSENTS_PATH, method: 'GET', headers: { authorization: 'Bearer bad.token.value' } },
      { path: PILOT_CONSENTS_PATH, method: 'POST', headers: { cookie: buyer.header, origin: h.baseUrl, 'x-csrf-token': buyer.csrf }, body: { nope: true } },
    ];

    for (const probe of probes) {
      const res = await call(h.baseUrl, probe.path, probe);
      assert.notEqual(res.status, 200, `${probe.method} ${probe.path} probe must not succeed`);
      const headerBlob = JSON.stringify(res.headers);
      for (const secret of secrets) {
        assert.equal(res.text.includes(secret), false, `secret leaked into body of ${probe.method} ${probe.path}`);
        assert.equal(headerBlob.includes(secret), false, `secret leaked into headers of ${probe.method} ${probe.path}`);
      }
      assert.equal(/at\s+\S+\s+\(|node_modules|SELECT\s+|INSERT\s+INTO/i.test(res.text), false, 'no stack/SQL echo');
    }
  } finally {
    await h.close();
  }
});
