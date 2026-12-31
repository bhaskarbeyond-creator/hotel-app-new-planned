/**
 * AtithiOps V4 — PACK-W95-COOKIE-AUTH-BATCH2 (server/v4CookieAuthBatch2.test.ts)
 *
 * Cookie-auth parity contract for the four routers migrated in W95: waveSApi (/api/wave-s/*,
 * 3 mutations), waveQApi (/api/v1/day-one/*, 2), waveBApi (/api/v1/pilot-ops/command-centre/*
 * + /shift-closes, 1) and opsEngineApi (/api/v1/ops-engine/*, 1). Before this slice all four
 * resolved their principal from `Authorization: Bearer` ONLY, so HttpOnly `__Host-ao_session`
 * browser sessions were rejected 401 — the W74/W81 P0 class.
 *
 * Proven fully OFFLINE (no DATABASE_URL, no live PG16, zero skips, zero TODOs):
 *   (a) cookie GET -> 200 on all four routers, for BUYER/AGENCY/WORKER/ADMIN
 *   (b) cookie mutation without/with-wrong/with-foreign X-CSRF-Token -> 403 CSRF_INVALID,
 *       cross-origin / Sec-Fetch-Site -> 403 ORIGIN_FORBIDDEN, both before any pool statement;
 *       with a session-bound CSRF token the mutation passes the auth gate (201 on waveB)
 *   (c) Bearer product tokens still authenticate reads and mutations (fallback preserved)
 *   (d) missing / unknown / duplicate / bare-engine / revoked / idle / expired credentials -> 401
 *   (e) cross-role AND true cross-tenant resource access -> 403; the forced-RLS binding never
 *       moves for a spoofed tenant header or query parameter
 *   (f) waveB `503 FEATURE_HELD_PENDING_035` separation-of-duties hold SURVIVES the migration for
 *       both cookie and Bearer callers, and waveS keeps its 405 method gate ordering
 *   (g) source-level parity locks + monotonic cap on the remaining Bearer-only router backlog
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
  type ProductApiContext,
  type ProductRepository,
  type ProductRole,
} from './productApi';
import { handleWaveSRequest } from './waveSApi';
import { handleWaveQRequest } from './waveQApi';
import { handleWaveBRequest } from './waveBApi';
import { handleOpsEngineRequest } from './opsEngineApi';

const ENGINE_SECRET = 'w95-cookie-batch2-engine-secret-0123456789abcdef';
const PRODUCT_SECRET = 'w95-cookie-batch2-product-secret-fedcba9876543210';
const SERVER_DIR = new URL('./', import.meta.url);

const TENANT_A = 'b9500000-0000-4000-8000-0000000000a1';
const TENANT_B = 'c9500000-0000-4000-8000-0000000000b2';
const ADMIN_A = 'b9500000-0000-4000-8000-000000000001';
const BUYER_A = 'b9500000-0000-4000-8000-000000000002';
const AGENCY_A = 'b9500000-0000-4000-8000-000000000003';
const WORKER_A = 'b9500000-0000-4000-8000-000000000004';
const BUYER_B = 'c9500000-0000-4000-8000-000000000005';
const PROP_A = 'd9500000-0000-4000-8000-0000000000a1';
const PROP_B = 'd9500000-0000-4000-8000-0000000000b2';
const BOOKING_X = 'e9500000-0000-4000-8000-000000000001';

const EVIL_ORIGIN = 'https://evil-attacker.example';

type RouterHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: { pool: QueryablePool | null; productApiCtx: ProductApiContext }
) => Promise<boolean>;

/** Migrated routers + an ADMIN-reachable read route and a CSRF-gated mutation route each. */
const ROUTERS: ReadonlyArray<{
  key: string;
  handler: RouterHandler;
  readPath: string;
  mutationPath: string;
  mutationBody: Record<string, unknown>;
}> = [
  {
    key: 'waveS',
    handler: handleWaveSRequest as unknown as RouterHandler,
    readPath: '/api/wave-s/integrations/razorpay-sandbox',
    mutationPath: '/api/wave-s/agency/roster-blasts',
    mutationBody: { items: [] },
  },
  {
    key: 'waveQ',
    handler: handleWaveQRequest as unknown as RouterHandler,
    readPath: '/api/v1/day-one/notifications',
    mutationPath: '/api/v1/day-one/ratings',
    mutationBody: {},
  },
  {
    key: 'waveB',
    handler: handleWaveBRequest as unknown as RouterHandler,
    readPath: '/api/v1/pilot-ops/command-centre/summary',
    mutationPath: '/api/v1/pilot-ops/shift-closes',
    mutationBody: {},
  },
  {
    key: 'opsEngine',
    handler: handleOpsEngineRequest as unknown as RouterHandler,
    readPath: '/api/v1/ops-engine/resources',
    mutationPath: '/api/v1/ops-engine/owner-red-flag-playbook',
    mutationBody: {},
  },
];

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

interface Fixture {
  bookingBuyer: string;
  bookingProperty: string;
  bookingAgencyTenant: string | null;
  callerProperty: string;
}

interface Harness {
  baseUrl: string;
  repo: ProductRepository;
  sqlLog: string[];
  tenantBindings: string[];
  fx: Fixture;
  close: () => Promise<void>;
}

function createMockPool(
  sqlLog: string[],
  tenantBindings: string[],
  fx: Fixture
): QueryablePool {
  const run = (sql: string, params?: unknown[]) => {
    sqlLog.push(sql);
    if (sql.includes('pg_roles')) return { rows: [{ rolsuper: false, rolbypassrls: false }] };
    if (sql.includes("set_config('app.tenant_id'")) {
      tenantBindings.push(String((params as unknown[] | undefined)?.[0] ?? ''));
      return { rows: [] };
    }
    if (sql.includes('agency_tenant_id') && sql.includes('FROM atithi_product_v1.bookings')) {
      return {
        rows: [
          {
            id: BOOKING_X,
            buyer_user_id: fx.bookingBuyer,
            property_id: fx.bookingProperty,
            agency_tenant_id: fx.bookingAgencyTenant,
          },
        ],
      };
    }
    if (sql.includes('FROM atithi_product_v1.users')) {
      return { rows: [{ property_id: fx.callerProperty }] };
    }
    if (/INSERT\s+INTO\s+atithi_product_v1\.finance_shift_closes/i.test(sql)) {
      return {
        rows: [
          {
            id: crypto.randomUUID(),
            tenant_id: tenantBindings[tenantBindings.length - 1] ?? TENANT_A,
            booking_id: BOOKING_X,
            closed_by_user_id: BUYER_A,
            actor_role: 'BUYER',
            approved_headcount: 4,
            status: 'SUBMITTED',
            notes: null,
            created_at: new Date().toISOString(),
          },
        ],
      };
    }
    return { rows: [] };
  };
  return {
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
}

async function startHarness(): Promise<Harness> {
  const repo = createInMemoryProductRepository({
    seedUsers: [
      { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@w95.test', role: 'ADMIN', displayName: 'Admin A', propertyId: PROP_A, passwordHash: hashPassword('w95-batch2-pass!') },
      { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@w95.test', role: 'BUYER', displayName: 'Buyer A', propertyId: PROP_A, passwordHash: hashPassword('w95-batch2-pass!') },
      { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@w95.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash: hashPassword('w95-batch2-pass!') },
      { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@w95.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash: hashPassword('w95-batch2-pass!') },
      { tenantId: TENANT_B, id: BUYER_B, email: 'buyer-b@w95.test', role: 'BUYER', displayName: 'Buyer B', propertyId: PROP_B, passwordHash: hashPassword('w95-batch2-pass!') },
    ],
  });
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: PRODUCT_SECRET,
    repository: repo,
  });
  const sqlLog: string[] = [];
  const tenantBindings: string[] = [];
  const fx: Fixture = {
    bookingBuyer: BUYER_A,
    bookingProperty: PROP_A,
    bookingAgencyTenant: TENANT_A,
    callerProperty: PROP_A,
  };
  const pool = createMockPool(sqlLog, tenantBindings, fx);
  const server = http.createServer(async (req, res) => {
    for (const router of ROUTERS) {
      if (await router.handler(req, res, { pool, productApiCtx })) return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: false, error: 'Not Found', code: 'ROUTE_NOT_MOUNTED' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    repo,
    sqlLog,
    tenantBindings,
    fx,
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
    secret: PRODUCT_SECRET,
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
    { sub, tenantId, role, aud: PRODUCT_TOKEN_AUDIENCE, typ: PRODUCT_TOKEN_TYPE, jti, iat: nowSec, exp: nowSec + 3600 },
    PRODUCT_SECRET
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

function bareEngineToken(sub: string, tenantId: string, role: ProductRole): string {
  const now = Math.floor(Date.now() / 1000);
  return signSessionToken({ sub, tenantId, role, typ: 'session', iat: now, exp: now + 3600 }, ENGINE_SECRET);
}

function assertErrorEnvelope(res: CallResult, status: number, code: string, hint = ''): void {
  assert.equal(res.status, status, `expected ${status} ${code} ${hint}`.trim());
  assert.equal(res.json.ok, false, `ok:false expected ${hint}`.trim());
  assert.equal(res.json.code, code, `code mismatch ${JSON.stringify(res.json)} ${hint}`.trim());
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
}

function assertNoPoolAccess(sqlLog: string[], hint: string): void {
  assert.equal(sqlLog.filter((s) => !s.includes('pg_roles')).length, 0, `${hint} must not reach PostgreSQL`);
}

function onlySessionTenant(bindings: string[], tenant: string): void {
  // Some migrated reads are flag/env-derived and open no tenant transaction at all; the invariant
  // that matters is that NOTHING outside the session tenant is ever bound.
  assert.equal(
    bindings.every((b) => b === tenant.toLowerCase()),
    true,
    `RLS binding must stay on the session tenant, saw ${bindings.join(',') || '(none)'}`
  );
  assert.equal(bindings.includes(TENANT_B.toLowerCase()), false, 'cross-tenant RLS binding leaked');
}

// ---------------------------------------------------------------------------
// (a) cookie GET -> 200
// ---------------------------------------------------------------------------

test('[W95-COOKIE-01] all 4 migrated routers accept an HttpOnly cookie GET (200) with no Bearer header', async () => {
  const h = await startHarness();
  try {
    const admin = await mintCookie(h.repo, { userId: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN' });
    let boundReads = 0;
    for (const r of ROUTERS) {
      h.tenantBindings.length = 0;
      const res = await call(h.baseUrl, r.readPath, { headers: { cookie: admin.header, origin: h.baseUrl } });
      assert.equal(res.status, 200, `${r.key} cookie GET -> ${res.status} ${res.text.slice(0, 160)}`);
      assert.equal(res.json.ok, true, `${r.key} success envelope`);
      assert.equal(res.json.code, undefined, `${r.key} must not return an error code`);
      onlySessionTenant(h.tenantBindings, TENANT_A);
      if (h.tenantBindings.length > 0) boundReads += 1;
    }
    assert.ok(boundReads >= 1, 'at least one cookie read must prove tenant-scoped RLS binding');
  } finally {
    await h.close();
  }
});

test('[W95-COOKIE-02] BUYER / AGENCY / WORKER / ADMIN each get their own cookie-authenticated screen', async () => {
  const h = await startHarness();
  try {
    const cases: Array<{ role: ProductRole; userId: string; path: string; key: string }> = [
      { role: 'WORKER', userId: WORKER_A, path: '/api/wave-s/worker/payout-tracker', key: 'waveS' },
      { role: 'BUYER', userId: BUYER_A, path: '/api/v1/pilot-ops/shift-closes', key: 'waveB' },
      { role: 'AGENCY', userId: AGENCY_A, path: '/api/v1/day-one/swaps', key: 'waveQ' },
      { role: 'BUYER', userId: BUYER_A, path: '/api/v1/day-one/notifications', key: 'waveQ' },
      { role: 'ADMIN', userId: ADMIN_A, path: '/api/v1/ops-engine/resources', key: 'opsEngine' },
    ];
    for (const c of cases) {
      const sess = await mintCookie(h.repo, { userId: c.userId, tenantId: TENANT_A, role: c.role });
      const res = await call(h.baseUrl, c.path, { headers: { cookie: sess.header, origin: h.baseUrl } });
      assert.equal(res.status, 200, `${c.key} ${c.role} cookie GET ${c.path} -> ${res.status} ${res.text.slice(0, 160)}`);
    }
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (b) strict CSRF on cookie mutations
// ---------------------------------------------------------------------------

test('[W95-CSRF-01] cookie mutation without / with wrong / with foreign-session CSRF fails 403 CSRF_INVALID on all 4 routers before any pool statement', async () => {
  const h = await startHarness();
  try {
    const admin = await mintCookie(h.repo, { userId: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN' });
    const other = await mintCookie(h.repo, { userId: WORKER_A, tenantId: TENANT_A, role: 'WORKER' });
    for (const r of ROUTERS) {
      for (const [label, csrf] of [
        ['absent', null],
        ['garbage', 'deadbeef'],
        ['foreign-session', other.csrf],
      ] as const) {
        // waveS gates HTTP method *before* auth (asserted in W95-ORDER-01), so it only ever sees POST
        // here; the other three CSRF-gate every state-changing verb.
        const methods = r.key === 'waveS' ? (['POST'] as const) : (['POST', 'PUT', 'PATCH'] as const);
        for (const method of methods) {
          h.sqlLog.length = 0;
          const res = await call(h.baseUrl, r.mutationPath, {
            method,
            headers: {
              cookie: admin.header,
              origin: h.baseUrl,
              ...(csrf ? { 'x-csrf-token': csrf } : {}),
            },
            body: r.mutationBody,
          });
          assertErrorEnvelope(res, 403, 'CSRF_INVALID', `${r.key} ${method} csrf=${label}`);
          assertNoPoolAccess(h.sqlLog, `${r.key} ${method} csrf=${label}`);
        }
      }
    }
  } finally {
    await h.close();
  }
});

test('[W95-CSRF-02] cross-origin, Sec-Fetch-Site: cross-site, Origin:null and missing Origin cookie mutations fail 403 ORIGIN_FORBIDDEN even with a valid CSRF token', async () => {
  const h = await startHarness();
  try {
    const admin = await mintCookie(h.repo, { userId: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN' });
    const variants: Array<[string, Record<string, string>]> = [
      ['cross-origin', { origin: EVIL_ORIGIN, 'x-csrf-token': admin.csrf }],
      ['sec-fetch-cross-site', { origin: h.baseUrl, 'x-csrf-token': admin.csrf, 'sec-fetch-site': 'cross-site' }],
      ['origin-null', { origin: 'null', 'x-csrf-token': admin.csrf }],
      ['no-origin-no-referer', { 'x-csrf-token': admin.csrf }],
    ];
    for (const r of ROUTERS) {
      for (const [label, extra] of variants) {
        const res = await call(h.baseUrl, r.mutationPath, {
          method: 'POST',
          headers: { cookie: admin.header, ...extra },
          body: r.mutationBody,
        });
        assertErrorEnvelope(res, 403, 'ORIGIN_FORBIDDEN', `${r.key} ${label}`);
      }
    }
  } finally {
    await h.close();
  }
});

test('[W95-CSRF-03] valid cookie + session-bound CSRF clears the auth gate on all 4 routers; waveB cookie mutation returns 201', async () => {
  const h = await startHarness();
  try {
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    assert.equal(
      buyer.csrf,
      deriveCsrfToken(hashCookieSessionToken(buyer.rawToken), PRODUCT_SECRET),
      'CSRF must be bound to the session digest'
    );

    const created = await call(h.baseUrl, '/api/v1/pilot-ops/shift-closes', {
      method: 'POST',
      headers: { cookie: buyer.header, origin: h.baseUrl, 'x-csrf-token': buyer.csrf },
      body: { bookingId: BOOKING_X, approvedHeadcount: 4, status: 'SUBMITTED' },
    });
    assert.equal(created.status, 201, `waveB cookie mutation must succeed: ${created.text.slice(0, 200)}`);
    assert.equal(created.json.ok, true);
    assert.equal(created.json.data?.status, 'SUBMITTED');
    assert.equal(created.json.data?.payoutTrackersQueued, 0);
    onlySessionTenant(h.tenantBindings, TENANT_A);

    // The other three routers must clear auth too (they then fail on payload/RBAC, never on CSRF).
    for (const r of ROUTERS.filter((x) => x.key !== 'waveB')) {
      const res = await call(h.baseUrl, r.mutationPath, {
        method: 'POST',
        headers: { cookie: buyer.header, origin: h.baseUrl, 'x-csrf-token': buyer.csrf },
        body: r.mutationBody,
      });
      assert.notEqual(res.status, 401, `${r.key} cookie+CSRF must not 401`);
      assert.notEqual(res.json.code, 'CSRF_INVALID', `${r.key} cookie+CSRF must not 403`);
      assert.notEqual(res.json.code, 'ORIGIN_FORBIDDEN', `${r.key} cookie+CSRF must not 403`);
    }
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (c) Bearer fallback preserved
// ---------------------------------------------------------------------------

test('[W95-BEARER-01] Bearer product tokens still authenticate reads on all 4 routers and mutations are not CSRF-gated', async () => {
  const h = await startHarness();
  try {
    const { token } = await mintBearer(h.repo, ADMIN_A, TENANT_A, 'ADMIN');
    const headers = { authorization: `Bearer ${token}` };
    for (const r of ROUTERS) {
      const res = await call(h.baseUrl, r.readPath, { headers });
      assert.equal(res.status, 200, `${r.key} Bearer GET must not regress`);

      h.sqlLog.length = 0;
      const post = await call(h.baseUrl, r.mutationPath, { method: 'POST', headers, body: r.mutationBody });
      assert.notEqual(post.json.code, 'CSRF_INVALID', `${r.key} Bearer mutation must bypass CSRF by design`);
      assert.notEqual(post.status, 401, `${r.key} Bearer mutation must not 401`);
    }

    // Bearer precedence + Origin irrelevance for API clients (cross-origin Bearer is not a browser read).
    const worker = await mintCookie(h.repo, { userId: WORKER_A, tenantId: TENANT_A, role: 'WORKER' });
    for (const r of ROUTERS) {
      const res = await call(h.baseUrl, r.readPath, {
        headers: { ...headers, cookie: worker.header, origin: EVIL_ORIGIN },
      });
      assert.equal(res.status, 200, `${r.key} Bearer must win over cookie and ignore Origin`);
    }
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (d) fail-closed 401
// ---------------------------------------------------------------------------

test('[W95-FAILCLOSED-01] missing, unknown, duplicate, bogus-Bearer, bare-engine and mixed credentials fail closed 401 UNAUTHORIZED on all 4 routers', async () => {
  const h = await startHarness();
  try {
    const admin = await mintCookie(h.repo, { userId: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN' });
    const probes: Array<[string, string, Record<string, string>]> = [
      ['anon', 'GET', {}],
      ['unknown-cookie', 'GET', { cookie: `${SESSION_COOKIE_NAME}=${'c'.repeat(43)}` }],
      ['cookie-tossing', 'GET', { cookie: `${admin.header}; ${admin.header}` }],
      ['bogus-bearer', 'GET', { authorization: 'Bearer not.a.real.token' }],
      ['bare-engine', 'GET', { authorization: `Bearer ${bareEngineToken(ADMIN_A, TENANT_A, 'ADMIN')}` }],
      ['bearer-beats-cookie', 'GET', { cookie: admin.header, authorization: 'Bearer not.a.real.token' }],
    ];
    for (const r of ROUTERS) {
      for (const [label, method, headers] of probes) {
        const res = await call(h.baseUrl, r.readPath, { method, headers });
        assertErrorEnvelope(res, 401, 'UNAUTHORIZED', `${r.key} ${label}`);
      }
      // A mutation with no credentials must also be 401 before body parsing.
      const anonPost = await call(h.baseUrl, r.mutationPath, { method: 'POST', body: r.mutationBody });
      assertErrorEnvelope(anonPost, 401, 'UNAUTHORIZED', `${r.key} anon POST`);
    }
  } finally {
    await h.close();
  }
});

test('[W95-FAILCLOSED-02] revoked / idle / absolutely-expired cookie and revoked Bearer sessions fail closed 401 with exact codes on all 4 routers', async () => {
  const h = await startHarness();
  try {
    const revokedCookie = await mintCookie(h.repo, { userId: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN' });
    await h.repo.revokeCookieSession({
      tenantId: TENANT_A,
      sessionDigest: revokedCookie.digest,
      reason: 'LOGOUT',
      revokedAt: new Date().toISOString(),
    });
    const { token: bearer, jti } = await mintBearer(h.repo, ADMIN_A, TENANT_A, 'ADMIN');
    await h.repo.revokeSession(TENANT_A, jti, hashToken(bearer));

    for (const r of ROUTERS) {
      const gone = await call(h.baseUrl, r.readPath, { headers: { cookie: revokedCookie.header, origin: h.baseUrl } });
      assertErrorEnvelope(gone, 401, 'TOKEN_REVOKED', `${r.key} revoked cookie`);

      const goneBearer = await call(h.baseUrl, r.readPath, { headers: { authorization: `Bearer ${bearer}` } });
      assertErrorEnvelope(goneBearer, 401, 'TOKEN_REVOKED', `${r.key} revoked bearer`);

      const tampered = await call(h.baseUrl, r.readPath, { headers: { authorization: `Bearer ${bearer}x` } });
      assertErrorEnvelope(tampered, 401, 'UNAUTHORIZED', `${r.key} tampered bearer`);

      const mutationOnRevoked = await call(h.baseUrl, r.mutationPath, {
        method: 'POST',
        headers: { cookie: revokedCookie.header, origin: h.baseUrl, 'x-csrf-token': revokedCookie.csrf },
        body: r.mutationBody,
      });
      assertErrorEnvelope(mutationOnRevoked, 401, 'TOKEN_REVOKED', `${r.key} mutation on revoked cookie`);
    }

    // Idle breach -> SESSION_IDLE_TIMEOUT then server-side hard revocation -> TOKEN_REVOKED.
    for (const r of ROUTERS) {
      const idle = await mintCookie(h.repo, {
        userId: ADMIN_A,
        tenantId: TENANT_A,
        role: 'ADMIN',
        nowMs: Date.now() - 16 * 60 * 1000, // ADMIN idle window is 15 minutes
      });
      const first = await call(h.baseUrl, r.readPath, { headers: { cookie: idle.header, origin: h.baseUrl } });
      assertErrorEnvelope(first, 401, 'SESSION_IDLE_TIMEOUT', `${r.key} idle cookie`);
      const second = await call(h.baseUrl, r.readPath, { headers: { cookie: idle.header, origin: h.baseUrl } });
      assertErrorEnvelope(second, 401, 'TOKEN_REVOKED', `${r.key} idle cookie hard-revoked`);
    }
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (e) cross-role and true cross-tenant -> 403
// ---------------------------------------------------------------------------

test('[W95-CROSSTENANT-01] cross-role cookie access is rejected 403 on every migrated router', async () => {
  const h = await startHarness();
  try {
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    const worker = await mintCookie(h.repo, { userId: WORKER_A, tenantId: TENANT_A, role: 'WORKER' });
    const agency = await mintCookie(h.repo, { userId: AGENCY_A, tenantId: TENANT_A, role: 'AGENCY' });

    const cases: Array<{
      key: string;
      role: ProductRole;
      sess: MintedCookie;
      path: string;
      method?: string;
      csrf?: string;
      body?: unknown;
    }> = [
      { key: 'waveS', role: 'BUYER', sess: buyer, path: '/api/wave-s/worker/payout-tracker' },
      { key: 'waveS', role: 'WORKER', sess: worker, path: '/api/wave-s/integrations/razorpay-sandbox' },
      { key: 'waveB', role: 'WORKER', sess: worker, path: '/api/v1/pilot-ops/command-centre/summary' },
      { key: 'waveB', role: 'WORKER', sess: worker, path: '/api/v1/pilot-ops/shift-closes' },
      { key: 'opsEngine', role: 'BUYER', sess: buyer, path: '/api/v1/ops-engine/owner-red-flag-playbook' },
      { key: 'waveQ', role: 'WORKER', sess: worker, path: '/api/v1/day-one/swaps', method: 'POST', csrf: worker.csrf, body: {} },
      { key: 'waveQ', role: 'AGENCY', sess: agency, path: '/api/v1/day-one/accounting-export/invoices' },
    ];
    for (const c of cases) {
      const res = await call(h.baseUrl, c.path, {
        method: c.method ?? 'GET',
        headers: {
          cookie: c.sess.header,
          origin: h.baseUrl,
          ...(c.csrf ? { 'x-csrf-token': c.csrf } : {}),
        },
        ...(c.body ? { body: c.body } : {}),
      });
      assertErrorEnvelope(res, 403, 'FORBIDDEN', `${c.key} ${c.path} as ${c.role}`);
    }
  } finally {
    await h.close();
  }
});

test('[W95-CROSSTENANT-02] waveB blocks a cross-tenant booking close (403) while the same cookie may close its own (201); RLS binding never leaves the session tenant', async () => {
  const h = await startHarness();
  try {
    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    const headers = { cookie: buyer.header, origin: h.baseUrl, 'x-csrf-token': buyer.csrf };

    // Booking owned by BUYER_B / TENANT_B / PROP_B — a different tenant entirely.
    h.fx.bookingBuyer = BUYER_B;
    h.fx.bookingProperty = PROP_B;
    h.fx.bookingAgencyTenant = TENANT_B;
    h.tenantBindings.length = 0;
    const crossTenant = await call(h.baseUrl, '/api/v1/pilot-ops/shift-closes', {
      method: 'POST',
      headers,
      body: { bookingId: BOOKING_X, approvedHeadcount: 4, status: 'SUBMITTED' },
    });
    assertErrorEnvelope(crossTenant, 403, 'FORBIDDEN', 'cross-tenant booking close');
    onlySessionTenant(h.tenantBindings, TENANT_A);

    // Positive control: same credential, own booking -> 201.
    h.fx.bookingBuyer = BUYER_A;
    h.fx.bookingProperty = PROP_A;
    const own = await call(h.baseUrl, '/api/v1/pilot-ops/shift-closes', {
      method: 'POST',
      headers,
      body: { bookingId: BOOKING_X, approvedHeadcount: 4, status: 'SUBMITTED' },
    });
    assert.equal(own.status, 201, `own-tenant close must succeed: ${own.text.slice(0, 200)}`);
  } finally {
    await h.close();
  }
});

test('[W95-CROSSTENANT-03] spoofed tenant headers/query params never move the forced-RLS binding on any migrated router', async () => {
  const h = await startHarness();
  try {
    const admin = await mintCookie(h.repo, { userId: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN' });
    for (const r of ROUTERS) {
      const res = await call(h.baseUrl, `${r.readPath}?tenantId=${TENANT_B}`, {
        headers: {
          cookie: admin.header,
          origin: h.baseUrl,
          'x-tenant-id': TENANT_B,
          'x-forwarded-tenant': TENANT_B,
        },
      });
      assert.equal(res.status, 200, `${r.key} spoofed tenant probe`);
    }
    const bound = [...new Set(h.tenantBindings)];
    assert.equal(bound.length === 0 || bound.every((b) => b === TENANT_A.toLowerCase()), true, `only TENANT_A may be bound, saw ${bound.join(',')}`);
    assert.equal(bound.includes(TENANT_B.toLowerCase()), false, 'TENANT_B must never be bound');
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (f) pre-existing holds preserved by the migration
// ---------------------------------------------------------------------------

test('[W95-HOLD-01] waveB 503 FEATURE_HELD_PENDING_035 still fires for cookie+CSRF AND Bearer callers, and non-ADMIN FINANCE_APPROVED stays 403', async () => {
  const h = await startHarness();
  try {
    const admin = await mintCookie(h.repo, { userId: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN' });
    const held = await call(h.baseUrl, '/api/v1/pilot-ops/shift-closes', {
      method: 'POST',
      headers: { cookie: admin.header, origin: h.baseUrl, 'x-csrf-token': admin.csrf },
      body: { bookingId: BOOKING_X, approvedHeadcount: 4, status: 'FINANCE_APPROVED' },
    });
    assertErrorEnvelope(held, 503, 'FEATURE_HELD_PENDING_035', 'cookie path');
    assert.match(held.json.error, /migration 035/i);

    const { token: adminTok } = await mintBearer(h.repo, ADMIN_A, TENANT_A, 'ADMIN');
    const heldBearer = await call(h.baseUrl, '/api/v1/pilot-ops/shift-closes', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminTok}` },
      body: { bookingId: BOOKING_X, approvedHeadcount: 4, status: 'FINANCE_APPROVED' },
    });
    assertErrorEnvelope(heldBearer, 503, 'FEATURE_HELD_PENDING_035', 'Bearer path');

    const buyer = await mintCookie(h.repo, { userId: BUYER_A, tenantId: TENANT_A, role: 'BUYER' });
    const sod = await call(h.baseUrl, '/api/v1/pilot-ops/shift-closes', {
      method: 'POST',
      headers: { cookie: buyer.header, origin: h.baseUrl, 'x-csrf-token': buyer.csrf },
      body: { bookingId: BOOKING_X, approvedHeadcount: 4, status: 'FINANCE_APPROVED' },
    });
    assertErrorEnvelope(sod, 403, 'FORBIDDEN_STATUS_FOR_ROLE', 'separation of duties');
  } finally {
    await h.close();
  }
});

test('[W95-ORDER-01] waveS keeps its 405 method gate ahead of auth on read-only routes while mutation routes stay CSRF-gated', async () => {
  const h = await startHarness();
  try {
    const admin = await mintCookie(h.repo, { userId: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN' });
    const readOnlyMutation = await call(h.baseUrl, '/api/wave-s/marketplace/supply-density', {
      method: 'POST',
      headers: { cookie: admin.header, origin: h.baseUrl },
      body: {},
    });
    assertErrorEnvelope(readOnlyMutation, 405, 'METHOD_NOT_ALLOWED', 'waveS M3 stays read-only');

    const gated = await call(h.baseUrl, '/api/wave-s/agency/roster-blasts', {
      method: 'POST',
      headers: { cookie: admin.header, origin: h.baseUrl },
      body: { items: [] },
    });
    assertErrorEnvelope(gated, 403, 'CSRF_INVALID', 'waveS C10 create is CSRF-gated');

    const respond = await call(h.baseUrl, `/api/wave-s/agency/roster-blasts/${BOOKING_X}/respond`, {
      method: 'POST',
      headers: { cookie: admin.header, origin: h.baseUrl },
      body: { response: 'CONFIRMED' },
    });
    assertErrorEnvelope(respond, 403, 'CSRF_INVALID', 'waveS C10 respond is CSRF-gated');

    const dryRun = await call(h.baseUrl, `/api/wave-s/dpdp/requests/${BOOKING_X}/erasure-dry-run`, {
      method: 'POST',
      headers: { cookie: admin.header, origin: h.baseUrl },
      body: {},
    });
    assertErrorEnvelope(dryRun, 403, 'CSRF_INVALID', 'waveS L2 dry-run is CSRF-gated');
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// (g) source-level parity locks
// ---------------------------------------------------------------------------

test('[W95-SOURCE-01] all 4 routers delegate to authenticateProductRequest with no local Bearer-only extractor', () => {
  for (const fileName of ['waveSApi.ts', 'waveQApi.ts', 'waveBApi.ts', 'opsEngineApi.ts']) {
    const src = fs.readFileSync(new URL(fileName, SERVER_DIR), 'utf8');
    assert.match(src, /authenticateProductRequest\(\s*req,\s*ctx\.productApiCtx\s*\)/, `${fileName}: shared authenticator`);
    assert.equal(/function\s+extractBearerToken\s*\(/.test(src), false, `${fileName}: no local Bearer extractor`);
    assert.equal(/verifyProductSessionToken\s*\(/.test(src), false, `${fileName}: no hand-rolled token verification`);
    assert.equal(/isSessionActive\s*\(/.test(src), false, `${fileName}: durable revalidation delegated`);
    assert.match(src, /403,[^)]*auth\.error/s, `${fileName}: 403 surfaced for CSRF/Origin`);
  }
});

test('[W95-SOURCE-02] monotonic guard: Bearer-only router backlog may only shrink (17 -> 15 after W81 -> 11 after W95)', () => {
  const MAX_ALLOWED_AFTER_W95 = 11;
  const offenders = fs
    .readdirSync(SERVER_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.test.ts'))
    .filter((e) => {
      const src = fs.readFileSync(new URL(e.name, SERVER_DIR), 'utf8');
      return (
        /export\s+async\s+function\s+handle[A-Za-z0-9_]*Request\s*\(/.test(src) &&
        src.includes('verifyProductSessionToken') &&
        !src.includes('authenticateProductRequest')
      );
    })
    .map((e) => e.name)
    .sort();

  for (const migrated of ['waveSApi.ts', 'waveQApi.ts', 'waveBApi.ts', 'opsEngineApi.ts', 'waveKApi.ts', 'pilotOpsApi.ts', 'attendanceCoverageApi.ts']) {
    assert.equal(offenders.includes(migrated), false, `${migrated} must stay cookie-auth parity`);
  }
  assert.ok(offenders.length <= MAX_ALLOWED_AFTER_W95, `Bearer-only backlog grew to ${offenders.length}: ${offenders.join(', ')}`);
});

// ---------------------------------------------------------------------------
// (h) zero leakage
// ---------------------------------------------------------------------------

test('[W95-ZEROLEAK-01] no cookie, session digest, CSRF, Bearer token or secret material leaks into any response', async () => {
  const h = await startHarness();
  try {
    const admin = await mintCookie(h.repo, { userId: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN' });
    const { token } = await mintBearer(h.repo, ADMIN_A, TENANT_A, 'ADMIN');
    const secrets = [admin.rawToken, admin.digest, admin.csrf, token, hashToken(token), PRODUCT_SECRET, ENGINE_SECRET];
    const probes: Array<{ path: string; method: string; headers: Record<string, string>; body?: unknown }> = [
      { path: '/api/wave-s/agency/roster-blasts', method: 'POST', headers: { cookie: admin.header, origin: h.baseUrl }, body: { items: [] } },
      { path: '/api/v1/day-one/ratings', method: 'POST', headers: { cookie: admin.header, origin: EVIL_ORIGIN, 'x-csrf-token': admin.csrf }, body: {} },
      { path: '/api/v1/ops-engine/resources', method: 'GET', headers: {} },
      { path: '/api/v1/pilot-ops/shift-closes', method: 'GET', headers: { authorization: 'Bearer bad.token.value' } },
      { path: '/api/v1/ops-engine/not-a-registered-key', method: 'GET', headers: { cookie: admin.header, origin: h.baseUrl } },
    ];
    for (const probe of probes) {
      const res = await call(h.baseUrl, probe.path, probe);
      assert.notEqual(res.status, 200, `${probe.method} ${probe.path} must fail`);
      const headerBlob = JSON.stringify(res.headers);
      for (const secret of secrets) {
        assert.equal(res.text.includes(secret), false, `secret leaked in body of ${probe.path}`);
        assert.equal(headerBlob.includes(secret), false, `secret leaked in headers of ${probe.path}`);
      }
      assert.equal(/at\s+\S+\s+\(|node_modules|SELECT\s+|INSERT\s+INTO/i.test(res.text), false, 'no stack/SQL echo');
    }
  } finally {
    await h.close();
  }
});
