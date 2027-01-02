/**
 * AtithiOps V14.54 — Wave D Forced-RLS PG16 & HTTP Validation Tests (`server/waveD.test.ts`)
 *
 * Offline HTTP/RBAC/SLA/PII/exact-GPS/masked-ref/SHA-256/TTL/no-DB tests always run cleanly
 * (explicitly stripping inherited DATABASE_URL / PG* env vars inside the no-DB test server).
 * Live PG16 tests run whenever `DATABASE_URL` is set (GitHub CI `postgres16` job) using REAL
 * PostgreSQL-backed product sessions (`createPgProductRepository` + `/api/v1/auth/login`).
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
import { encodeKeysetCursor } from './keyset';
import {
  WAVE_D_DB_ROLE_CACHE_TTL_MS,
  clearWaveDRestrictedDbRoleCacheForPool,
  computeGrievanceSlaDueAt,
  containsTrustPiiOrExactGps,
  handleWaveDRequest,
} from './waveDApi';

const TEST_SESSION_SECRET = 'wave-d-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-d-test-product-secret-fedcba9876543210';

const TENANT_A = '33333333-3333-4333-8333-3333333333d1';
const ADMIN_A = 'dddddddd-3333-4333-8333-333333333301';
const BUYER_A = 'bbbbbbbb-3333-4333-8333-333333333301';
const AGENCY_A = 'cccccccc-3333-4333-8333-333333333301';
const WORKER_A = 'aaaaaaaa-3333-4333-8333-333333333301';

const VALID_SHA256 = crypto.createHash('sha256').update('posh-ack-sample-v1').digest('hex');

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-d-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_A,
      id: ADMIN_A,
      email: 'admin-a@waved.test',
      role: 'ADMIN',
      displayName: 'Admin A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: BUYER_A,
      email: 'buyer-a@waved.test',
      role: 'BUYER',
      displayName: 'Buyer A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: AGENCY_A,
      email: 'agency-a@waved.test',
      role: 'AGENCY',
      displayName: 'Agency A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: WORKER_A,
      email: 'worker-a@waved.test',
      role: 'WORKER',
      displayName: 'Worker A',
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
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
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
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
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

function assertNoWalletKeys(payload: unknown, pathLabel: string): void {
  const serialized = JSON.stringify(payload);
  for (const forbidden of ['amount_paise', 'amountPaise', 'walletBalance', 'balancePaise', 'wallet_balance']) {
    assert.equal(serialized.includes(forbidden), false, `Forbidden field "${forbidden}" leaked in ${pathLabel}`);
  }
}

test('[V14.54] Trust helpers: SLA offsets (4h/24h/72h/168h) and PII / exact GPS guard', () => {
  const baseMs = Date.parse('2026-12-27T08:00:00.000Z');
  const expectations = {
    CRITICAL: 4,
    HIGH: 24,
    MEDIUM: 72,
    LOW: 168,
  } as const;
  for (const [severity, hours] of Object.entries(expectations)) {
    const due = computeGrievanceSlaDueAt(severity as keyof typeof expectations, baseMs);
    assert.equal(Date.parse(due) - baseMs, hours * 3_600_000, `Unexpected SLA offset for ${severity}`);
  }

  assert.equal(containsTrustPiiOrExactGps('Safe coarse summary near West Lobby'), false);
  assert.equal(containsTrustPiiOrExactGps('Call 9876543210 immediately'), true);
  assert.equal(containsTrustPiiOrExactGps('Aadhaar 1234 5678 9012 attached'), true);
  assert.equal(containsTrustPiiOrExactGps('PAN ABCDE1234F requested'), true);
  assert.equal(containsTrustPiiOrExactGps('Email worker@example.com for details'), true);
  assert.equal(containsTrustPiiOrExactGps('17.3850, 78.4867', false), false);
  assert.equal(containsTrustPiiOrExactGps('17.3850, 78.4867', true), true);
  assert.equal(containsTrustPiiOrExactGps('-17.3850, -78.4867', true), true);
  assert.equal(containsTrustPiiOrExactGps('౧౭.౬౮౬౮, ౮౩.౨౧౮౫', true), true);
  assert.equal(containsTrustPiiOrExactGps('Call ౯౮౭౬౫౪౩౨౧౦ now'), true);
  assert.equal(containsTrustPiiOrExactGps('Banjara Hills Zone 3', true), false);
});

test('[V14.54] Wave D HTTP: auth, RBAC, PII/GPS, masked ref, PoSH SHA-256, cursor, no-DB 503, and 60s DB role TTL', async () => {
  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const { server, baseUrl } = await startServer(repo);
    try {
      const bareTok = makeBareEngineToken(ADMIN_A, TENANT_A, 'ADMIN');

      // 1. Unauth & bare engine tokens fail closed with 401 on all trust endpoints
      for (const ep of [
        '/api/v1/trust/passport',
        '/api/v1/trust/payout-status',
        '/api/v1/trust/grievances',
        '/api/v1/trust/incidents',
        '/api/v1/trust/sos',
        '/api/v1/trust/posh-ack',
      ]) {
        const unauth = await jsonReq(baseUrl, ep);
        assert.equal(unauth.status, 401, `Expected 401 unauth on ${ep}`);
        const bare = await jsonReq(baseUrl, ep, { token: bareTok });
        assert.equal(bare.status, 401, `Expected 401 bare token on ${ep}`);
      }

      const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
      const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
      const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
      const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');

      // 2. RBAC: passport is WORKER-only
      for (const tok of [adminTok, buyerTok, agencyTok]) {
        const r = await jsonReq(baseUrl, '/api/v1/trust/passport', { token: tok });
        assert.equal(r.status, 403);
        assert.equal(r.json?.code, 'FORBIDDEN');
      }

      // RBAC: BUYER / AGENCY blocked from grievances, sos, posh-ack (GET and POST)
      for (const tok of [buyerTok, agencyTok]) {
        for (const ep of ['/api/v1/trust/grievances', '/api/v1/trust/sos', '/api/v1/trust/posh-ack']) {
          const g = await jsonReq(baseUrl, ep, { token: tok });
          assert.equal(g.status, 403, `Expected 403 GET ${ep}`);
          assert.equal(g.json?.code, 'FORBIDDEN');
        }
      }

      // RBAC: non-WORKER blocked from creating grievances, SOS, PoSH ack
      for (const tok of [adminTok, buyerTok, agencyTok]) {
        const gr = await jsonReq(baseUrl, '/api/v1/trust/grievances', {
          method: 'POST',
          token: tok,
          body: { category: 'SAFETY', severity: 'HIGH', summary: 'Blocked non-worker submission' },
        });
        assert.equal(gr.status, 403);
        const sos = await jsonReq(baseUrl, '/api/v1/trust/sos', {
          method: 'POST',
          token: tok,
          body: { coarseZone: 'Zone 1', idempotencyKey: 'sos-rbac-1' },
        });
        assert.equal(sos.status, 403);
        const posh = await jsonReq(baseUrl, '/api/v1/trust/posh-ack', {
          method: 'POST',
          token: tok,
          body: { policyVersion: '2026.1', ackSha256: VALID_SHA256, locale: 'en' },
        });
        assert.equal(posh.status, 403);
      }

      // 3. PII rejection on grievance & incident summaries (no echo)
      for (const badSummary of [
        'Call supervisor at 9876543210',
        'Aadhaar 1234 5678 9012 checked',
        'PAN ABCDE1234F noted',
        'Write to help@hotel.example.com',
      ]) {
        const gr = await jsonReq(baseUrl, '/api/v1/trust/grievances', {
          method: 'POST',
          token: workerTok,
          body: { category: 'PAY_DELAY', severity: 'MEDIUM', summary: badSummary },
        });
        assert.equal(gr.status, 400, `Expected PII rejection for: ${badSummary}`);
        assert.equal(gr.json?.code, 'NOTES_CONTAIN_PII');
        assert.ok(!gr.text.includes(badSummary));

        const inc = await jsonReq(baseUrl, '/api/v1/trust/incidents', {
          method: 'POST',
          token: workerTok,
          body: {
            refMasked: 'INC-1A2B3C',
            category: 'OTHER',
            summary: badSummary,
            idempotencyKey: `inc-pii-${crypto.randomUUID()}`,
          },
        });
        assert.equal(inc.status, 400, `Expected incident PII rejection for: ${badSummary}`);
        assert.equal(inc.json?.code, 'NOTES_CONTAIN_PII');
      }

      // 4. SOS coarseZone blocks phone & exact GPS lat/long (ASCII, negative, and Telugu numerals)
      for (const badZone of [
        '17.3850, 78.4867',
        '-17.3850, -78.4867',
        '౧౭.౬౮౬౮, ౮౩.౨౧౮౫',
        'Call 9876543210',
        'Call ౯౮౭౬౫౪౩౨౧౦',
      ]) {
        const sos = await jsonReq(baseUrl, '/api/v1/trust/sos', {
          method: 'POST',
          token: workerTok,
          body: { coarseZone: badZone, idempotencyKey: `sos-bad-${crypto.randomUUID()}` },
        });
        assert.equal(sos.status, 400);
        assert.equal(sos.json?.code, 'INVALID_COARSE_ZONE');
      }

      // 5. Incident masked ref validation
      const badRef = await jsonReq(baseUrl, '/api/v1/trust/incidents', {
        method: 'POST',
        token: workerTok,
        body: {
          refMasked: 'UNMASKED-RAW-NAME-12345',
          category: 'PROPERTY',
          summary: 'Glassware breakage near service door',
          idempotencyKey: 'inc-bad-ref-1',
        },
      });
      assert.equal(badRef.status, 400);
      assert.equal(badRef.json?.code, 'INVALID_MASKED_REF');

      // 6. PoSH ack rejects non-64-hex SHA-256 and extra workerUserId field (strictObject)
      const badSha = await jsonReq(baseUrl, '/api/v1/trust/posh-ack', {
        method: 'POST',
        token: workerTok,
        body: { policyVersion: '2026.1', ackSha256: 'data:image/png;base64,AAAA', locale: 'en' },
      });
      assert.equal(badSha.status, 400);
      assert.equal(badSha.json?.code, 'INVALID_PAYLOAD');

      const extraField = await jsonReq(baseUrl, '/api/v1/trust/posh-ack', {
        method: 'POST',
        token: workerTok,
        body: {
          policyVersion: '2026.1',
          ackSha256: VALID_SHA256,
          locale: 'en',
          workerUserId: ADMIN_A,
        },
      });
      assert.equal(extraField.status, 400);
      assert.equal(extraField.json?.code, 'INVALID_PAYLOAD');

      // 7. Malformed timestamptz cursor -> 400 INVALID_CURSOR
      const badCursor = encodeKeysetCursor('createdAt', 'abc', crypto.randomUUID());
      const curRes = await jsonReq(
        baseUrl,
        `/api/v1/trust/grievances?cursor=${encodeURIComponent(badCursor)}`,
        { token: workerTok }
      );
      assert.equal(curRes.status, 400);
      assert.equal(curRes.json?.code, 'INVALID_CURSOR');

      // 8. No-DB returns 503 DB_UNAVAILABLE
      const noDb = await jsonReq(baseUrl, '/api/v1/trust/passport', { token: workerTok });
      assert.equal(noDb.status, 503);
      assert.equal(noDb.json?.code, 'DB_UNAVAILABLE');
    } finally {
      await stopServer(server);
    }
  });

  // 9. 60s TTL restricted DB role guard detects privilege escalation -> 503 DB_ROLE_UNSAFE
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
    repository: repo,
  });
  let probeCount = 0;
  let escalated = false;
  const mockPool: QueryablePool = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql.includes('pg_roles')) {
            return { rows: [{ rolsuper: escalated, rolbypassrls: escalated }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      } as never;
    },
    async query(sql: string) {
      if (sql.includes('pg_roles')) {
        probeCount += 1;
        return {
          rows: [{ rolsuper: escalated, rolbypassrls: escalated }],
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
  clearWaveDRestrictedDbRoleCacheForPool(mockPool);
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;

  const ttlServer = http.createServer(async (req, res) => {
    const handled = await handleWaveDRequest(req, res, { pool: mockPool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => ttlServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (ttlServer.address() as AddressInfo).port;
    const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');

    const r1 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/trust/passport', {
      token: workerTok,
    });
    assert.equal(r1.status, 200);
    assert.equal(probeCount, 1);

    escalated = true;
    fakeNow += WAVE_D_DB_ROLE_CACHE_TTL_MS - 1_000;
    const r2 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/trust/passport', {
      token: workerTok,
    });
    assert.equal(r2.status, 200);
    assert.equal(probeCount, 1);

    fakeNow += 2_000;
    const r3 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/trust/passport', {
      token: workerTok,
    });
    assert.equal(r3.status, 503);
    assert.equal(r3.json?.code, 'DB_ROLE_UNSAFE');
    assert.equal(probeCount, 2);
  } finally {
    Date.now = realNow;
    clearWaveDRestrictedDbRoleCacheForPool(mockPool);
    await stopServer(ttlServer);
  }
});

test('[P1-03] Wave D GET /api/v1/trust/incidents binds AGENCY scope strictly to reporter-worker ownership', async () => {
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
    repository: repo,
  });
  const capturedSql: string[] = [];
  const otherWorkerId = 'aaaaaaaa-3333-4333-8333-333333333399';
  const sharedBookingId = 'bbbbbbbb-4444-4444-8444-444444444401';
  const fakeIncidents = [
    {
      id: '11111111-1111-4111-8111-111111111101',
      booking_id: sharedBookingId,
      reporter_user_id: WORKER_A,
      category: 'SAFETY_HAZARD',
      severity: 'HIGH',
      status: 'OPEN',
      summary: 'Owned worker incident',
      created_at: new Date('2026-04-10T10:00:00.000Z'),
      resolved_at: null,
    },
    {
      id: '11111111-1111-4111-8111-111111111102',
      booking_id: sharedBookingId,
      reporter_user_id: otherWorkerId,
      category: 'SAFETY_HAZARD',
      severity: 'HIGH',
      status: 'OPEN',
      summary: 'Foreign worker on shared booking',
      created_at: new Date('2026-04-10T10:05:00.000Z'),
      resolved_at: null,
    },
  ];
  const assignedPairs = new Set([`${AGENCY_A}:${sharedBookingId}:${WORKER_A}`]);

  const mockPool: QueryablePool = {
    async connect() {
      return {
        async query(sql: string, params: unknown[] = []) {
          if (sql.includes('pg_roles')) {
            return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
          }
          if (sql.includes('FROM atithi_product_v1.incident_reports')) {
            capturedSql.push(sql);
            assert.match(sql, /a\.worker_user_id = i\.reporter_user_id/);
            assert.match(sql, /w\.user_id = i\.reporter_user_id/);
            const agencyUserId = String(params[0]);
            const rows = fakeIncidents.filter((row) =>
              assignedPairs.has(`${agencyUserId}:${row.booking_id}:${row.reporter_user_id}`)
            );
            return { rows, rowCount: rows.length };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      } as never;
    },
    async query(sql: string) {
      if (sql.includes('pg_roles')) {
        return {
          rows: [{ rolsuper: false, rolbypassrls: false }],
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
  clearWaveDRestrictedDbRoleCacheForPool(mockPool);

  const server = http.createServer(async (req, res) => {
    const handled = await handleWaveDRequest(req, res, { pool: mockPool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
    const res = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/trust/incidents', {
      token: agencyTok,
    });
    assert.equal(res.status, 200);
    assert.equal(capturedSql.length, 1);
    const data = (res.json?.data ?? {}) as { items?: Array<Record<string, unknown>> };
    const items = Array.isArray(data.items) ? data.items : [];
    assert.equal(items.length, 1);
    assert.equal(items[0]?.id, '11111111-1111-4111-8111-111111111101');
    assert.equal(items[0]?.reporterUserId, WORKER_A);
  } finally {
    clearWaveDRestrictedDbRoleCacheForPool(mockPool);
    await stopServer(server);
  }
});

test(
  '[V14.54] Wave D PG16: grievances optimistic lock, idempotent incidents/SOS, agency scoping, PoSH hash, passport, payout status mirror, RLS, append-only',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL });
    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const propA1 = crypto.randomUUID();

    const ids = {
      adminA: crypto.randomUUID(),
      adminB: crypto.randomUUID(),
      buyerA1: crypto.randomUUID(),
      agencyA1: crypto.randomUUID(),
      agencyA2: crypto.randomUUID(),
      workerA1: crypto.randomUUID(),
      workerA2: crypto.randomUUID(),
      bookingA1: crypto.randomUUID(),
      bookingA2: crypto.randomUUID(),
      assignA1: crypto.randomUUID(),
      assignA2: crypto.randomUUID(),
    };
    const pw = `WaveD-${runTag}-9!`;
    const pwHash = hashPassword(pw);
    const emails = {
      adminA: `wd-admin-a-${runTag}@waved.test`,
      adminB: `wd-admin-b-${runTag}@waved.test`,
      buyerA1: `wd-buyer-1-${runTag}@waved.test`,
      agencyA1: `wd-agency-1-${runTag}@waved.test`,
      agencyA2: `wd-agency-2-${runTag}@waved.test`,
      workerA1: `wd-worker-1-${runTag}@waved.test`,
      workerA2: `wd-worker-2-${runTag}@waved.test`,
    };

    await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
      const users = [
        [ids.adminA, emails.adminA, 'ADMIN', 'Admin A', null],
        [ids.buyerA1, emails.buyerA1, 'BUYER', 'Buyer A1', propA1],
        [ids.agencyA1, emails.agencyA1, 'AGENCY', 'Agency A1', null],
        [ids.agencyA2, emails.agencyA2, 'AGENCY', 'Agency A2', null],
        [ids.workerA1, emails.workerA1, 'WORKER', 'Worker A1', null],
        [ids.workerA2, emails.workerA2, 'WORKER', 'Worker A2', null],
      ] as const;
      for (const [id, email, role, displayName, propertyId] of users) {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [tenantA, id, email, role, displayName, propertyId, pwHash]
        );
      }

      const startsAt = new Date(Date.now() + 3600_000).toISOString();
      const endsAt = new Date(Date.now() + 8 * 3600_000).toISOString();
      for (const [bid, title, status] of [
        [ids.bookingA1, 'Wave D Active Shift', 'IN_PROGRESS'],
        [ids.bookingA2, 'Wave D Closed Shift', 'CLOSED'],
      ] as const) {
        await client.query(
          `INSERT INTO atithi_product_v1.bookings
             (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
           VALUES ($1, $2, $3, $1, $4, $5, 'BANQUET_SERVER', 5, $6, $7, $8, 1)`,
          [tenantA, bid, ids.buyerA1, propA1, title, startsAt, endsAt, status]
        );
      }

      await client.query(
        `INSERT INTO atithi_product_v1.worker_shift_assignments
           (tenant_id, id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
         VALUES
           ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, 'ACTIVE'),
           ($1, $8, $9, $4, $5, ($6::timestamptz + interval '1 day'), ($7::timestamptz + interval '1 day'), 'CONFIRMED')`,
        [tenantA, ids.assignA1, ids.bookingA1, ids.agencyA1, ids.workerA1, startsAt, endsAt, ids.assignA2, ids.bookingA2]
      );
    });

    await withTenantTx(pool, { tenantId: tenantB, role: 'app_runtime' }, async (client) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'ADMIN', 'Admin B', NULL, $4)`,
        [tenantB, ids.adminB, emails.adminB, pwHash]
      );
    });

    const repo = createPgProductRepository(pool, { role: 'app_runtime' });
    const { server, baseUrl } = await startServer(repo, pool);
    const login = async (email: string) => {
      const r = await jsonReq(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        body: { email, password: pw },
      });
      assert.equal(r.status, 200, `Login failed for ${email}: ${r.text}`);
      return String(r.json?.token);
    };

    try {
      const adminATok = await login(emails.adminA);
      const adminBTok = await login(emails.adminB);
      const agency1Tok = await login(emails.agencyA1);
      const agency2Tok = await login(emails.agencyA2);
      const worker1Tok = await login(emails.workerA1);
      const worker2Tok = await login(emails.workerA2);

      // 1. Worker creates grievance -> 201, server-computed slaDueAt, rowVersion: 1, event row written
      const grBefore = Date.now();
      const grRes = await jsonReq(baseUrl, '/api/v1/trust/grievances', {
        method: 'POST',
        token: worker1Tok,
        body: {
          category: 'PAY_DELAY',
          severity: 'HIGH',
          summary: 'Shift payout confirmation delayed past 48 hours',
        },
      });
      assert.equal(grRes.status, 201, grRes.text);
      const grData = grRes.json?.data as {
        id: string;
        status: string;
        rowVersion: number;
        slaDueAt: string;
      };
      assert.equal(grData.status, 'OPEN');
      assert.equal(grData.rowVersion, 1);
      const slaDiffMs = Date.parse(grData.slaDueAt) - grBefore;
      assert.ok(slaDiffMs >= 23.5 * 3_600_000 && slaDiffMs <= 24.5 * 3_600_000);

      // Worker cannot set RESOLVED / CLOSED
      const workerClose = await jsonReq(baseUrl, `/api/v1/trust/grievances/${grData.id}`, {
        method: 'PATCH',
        token: worker1Tok,
        body: { rowVersion: 1, status: 'RESOLVED' },
      });
      assert.equal(workerClose.status, 403);
      assert.equal(workerClose.json?.code, 'FORBIDDEN');

      // Other worker cannot see or patch Worker 1's grievance
      const worker2List = await jsonReq(baseUrl, '/api/v1/trust/grievances', { token: worker2Tok });
      assert.equal(worker2List.status, 200);
      assert.equal((worker2List.json?.data as { items: unknown[] }).items.length, 0);

      // Admin updates with rowVersion: 1 -> 200, rowVersion: 2
      const adminPatch = await jsonReq(baseUrl, `/api/v1/trust/grievances/${grData.id}`, {
        method: 'PATCH',
        token: adminATok,
        body: { rowVersion: 1, status: 'TRIAGED', note: 'Reviewed by ops desk' },
      });
      assert.equal(adminPatch.status, 200, adminPatch.text);
      assert.equal((adminPatch.json?.data as { rowVersion: number; status: string }).rowVersion, 2);
      assert.equal((adminPatch.json?.data as { rowVersion: number; status: string }).status, 'TRIAGED');

      // Stale rowVersion: 1 PATCH -> 409 VERSION_CONFLICT
      const stalePatch = await jsonReq(baseUrl, `/api/v1/trust/grievances/${grData.id}`, {
        method: 'PATCH',
        token: adminATok,
        body: { rowVersion: 1, status: 'RESOLVED' },
      });
      assert.equal(stalePatch.status, 409);
      assert.equal(stalePatch.json?.code, 'VERSION_CONFLICT');

      // 2. Idempotent incident report + agency scoping (Agency 1 sees, rival Agency 2 does not)
      const incKey = `inc-${runTag}-1`;
      const inc1 = await jsonReq(baseUrl, '/api/v1/trust/incidents', {
        method: 'POST',
        token: worker1Tok,
        body: {
          bookingId: ids.bookingA1,
          refMasked: 'INC-1A2B3C',
          category: 'INJURY',
          summary: 'Minor slip reported near banquet pantry ramp',
          idempotencyKey: incKey,
        },
      });
      assert.equal(inc1.status, 201, inc1.text);
      const incData1 = inc1.json?.data as { id: string; replayed: boolean };
      assert.equal(incData1.replayed, false);

      const inc2 = await jsonReq(baseUrl, '/api/v1/trust/incidents', {
        method: 'POST',
        token: worker1Tok,
        body: {
          bookingId: ids.bookingA1,
          refMasked: 'INC-1A2B3C',
          category: 'INJURY',
          summary: 'Minor slip reported near banquet pantry ramp',
          idempotencyKey: incKey,
        },
      });
      assert.equal(inc2.status, 200, inc2.text);
      const incData2 = inc2.json?.data as { id: string; replayed: boolean };
      assert.equal(incData2.replayed, true);
      assert.equal(incData2.id, incData1.id);

      // P1-1: Cross-user incident idempotency key reuse returns 409 IDEMPOTENCY_CONFLICT (never leaks Worker 1's row)
      const incCrossUser = await jsonReq(baseUrl, '/api/v1/trust/incidents', {
        method: 'POST',
        token: worker2Tok,
        body: {
          bookingId: ids.bookingA1,
          refMasked: 'INC-9A8B7C',
          category: 'OTHER',
          summary: 'Different worker reusing same idempotency key',
          idempotencyKey: incKey,
        },
      });
      assert.equal(incCrossUser.status, 409, incCrossUser.text);
      assert.equal(incCrossUser.json?.code, 'IDEMPOTENCY_CONFLICT');
      assert.equal(incCrossUser.text.includes(incData1.id), false);

      const ag1Inc = await jsonReq(baseUrl, '/api/v1/trust/incidents', { token: agency1Tok });
      assert.equal(ag1Inc.status, 200);
      assert.equal((ag1Inc.json?.data as { items: Array<{ id: string }> }).items.some((r) => r.id === incData1.id), true);

      const ag2Inc = await jsonReq(baseUrl, '/api/v1/trust/incidents', { token: agency2Tok });
      assert.equal(ag2Inc.status, 200);
      assert.equal((ag2Inc.json?.data as { items: unknown[] }).items.length, 0);

      // 3. Idempotent SOS event
      const sosKey = `sos-${runTag}-1`;
      const sos1 = await jsonReq(baseUrl, '/api/v1/trust/sos', {
        method: 'POST',
        token: worker1Tok,
        body: { bookingId: ids.bookingA1, coarseZone: 'Banjara Hills Zone 3', idempotencyKey: sosKey },
      });
      assert.equal(sos1.status, 201, sos1.text);
      const sosData1 = sos1.json?.data as { id: string; replayed: boolean };
      assert.equal(sosData1.replayed, false);

      const sos2 = await jsonReq(baseUrl, '/api/v1/trust/sos', {
        method: 'POST',
        token: worker1Tok,
        body: { bookingId: ids.bookingA1, coarseZone: 'Banjara Hills Zone 3', idempotencyKey: sosKey },
      });
      assert.equal(sos2.status, 200, sos2.text);
      const sosData2 = sos2.json?.data as { id: string; replayed: boolean };
      assert.equal(sosData2.replayed, true);
      assert.equal(sosData2.id, sosData1.id);

      // P1-1: Cross-user SOS idempotency key reuse returns 409 IDEMPOTENCY_CONFLICT (never drops SOS or leaks Worker 1's row)
      const sosCrossUser = await jsonReq(baseUrl, '/api/v1/trust/sos', {
        method: 'POST',
        token: worker2Tok,
        body: { bookingId: ids.bookingA1, coarseZone: 'Gachibowli Zone 1', idempotencyKey: sosKey },
      });
      assert.equal(sosCrossUser.status, 409, sosCrossUser.text);
      assert.equal(sosCrossUser.json?.code, 'IDEMPOTENCY_CONFLICT');
      assert.equal(sosCrossUser.text.includes(sosData1.id), false);

      // 4. PoSH acknowledgement bound to principal.userId, SHA-256 hash only
      const poshRes = await jsonReq(baseUrl, '/api/v1/trust/posh-ack', {
        method: 'POST',
        token: worker1Tok,
        body: { policyVersion: '2026.1', ackSha256: VALID_SHA256, locale: 'en' },
      });
      assert.equal(poshRes.status, 201, poshRes.text);
      const poshData = poshRes.json?.data as { id: string; workerUserId: string; ackSha256: string };
      assert.equal(poshData.workerUserId, ids.workerA1);
      assert.equal(poshData.ackSha256, VALID_SHA256);

      // 5. Worker passport returns Worker 1's exact counts, zeroWorkerFee: true, no other IDs or wallet fields
      const passRes = await jsonReq(baseUrl, '/api/v1/trust/passport', { token: worker1Tok });
      assert.equal(passRes.status, 200, passRes.text);
      const passData = passRes.json?.data as {
        workerUserId: string;
        zeroWorkerFee: boolean;
        activeAssignments: number;
        completedShifts: number;
        openGrievances: number;
        poshAcknowledged: boolean;
        latestPoshPolicyVersion: string | null;
      };
      assert.equal(passData.workerUserId, ids.workerA1);
      assert.equal(passData.zeroWorkerFee, true);
      assert.equal(passData.activeAssignments, 2);
      assert.equal(passData.completedShifts, 1);
      assert.equal(passData.openGrievances, 1);
      assert.equal(passData.poshAcknowledged, true);
      assert.equal(passData.latestPoshPolicyVersion, '2026.1');
      assert.equal(JSON.stringify(passData).includes(ids.workerA2), false);
      assertNoWalletKeys(passData, 'passport');

      // P1-2: Admin resolves grievance -> Worker cannot reopen back to OPEN or append note (409 INVALID_TRANSITION)
      const adminResolve = await jsonReq(baseUrl, `/api/v1/trust/grievances/${grData.id}`, {
        method: 'PATCH',
        token: adminATok,
        body: { rowVersion: 2, status: 'RESOLVED', note: 'Settled in batch' },
      });
      assert.equal(adminResolve.status, 200, adminResolve.text);
      assert.equal((adminResolve.json?.data as { rowVersion: number; status: string }).rowVersion, 3);
      assert.equal((adminResolve.json?.data as { status: string }).status, 'RESOLVED');

      const workerReopen = await jsonReq(baseUrl, `/api/v1/trust/grievances/${grData.id}`, {
        method: 'PATCH',
        token: worker1Tok,
        body: { rowVersion: 3, status: 'OPEN', note: 'Trying to reopen' },
      });
      assert.equal(workerReopen.status, 409, workerReopen.text);
      assert.equal(workerReopen.json?.code, 'INVALID_TRANSITION');

      // 6. Payout status mirror returns status strings only (no amount_paise / wallet / balance)
      for (const tok of [worker1Tok, adminATok]) {
        const payRes = await jsonReq(baseUrl, '/api/v1/trust/payout-status', { token: tok });
        assert.equal(payRes.status, 200, payRes.text);
        assertNoWalletKeys(payRes.json?.data, 'payout-status');
        assert.equal((payRes.json?.data as { mode: string }).mode, 'STATUS_MIRROR_NO_WALLET');
      }

      // 7. Cross-tenant RLS isolation: Tenant B ADMIN sees 0 rows across all Wave D endpoints
      for (const ep of [
        '/api/v1/trust/grievances',
        '/api/v1/trust/incidents',
        '/api/v1/trust/sos',
        '/api/v1/trust/posh-ack',
      ]) {
        const resB = await jsonReq(baseUrl, ep, { token: adminBTok });
        assert.equal(resB.status, 200, ep);
        assert.equal((resB.json?.data as { items: unknown[] }).items.length, 0, `RLS leak on ${ep}`);
      }
      const payB = await jsonReq(baseUrl, '/api/v1/trust/payout-status', { token: adminBTok });
      assert.equal(payB.status, 200);
      assert.equal((payB.json?.data as { bookingStatuses: unknown[] }).bookingStatuses.length, 0);

      // 8. Append-only enforcement on grievance_events, sos_events, posh_acknowledgements
      const evRow = await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        const q = await client.query(
          `SELECT id FROM atithi_product_v1.grievance_events WHERE grievance_id = $1 LIMIT 1`,
          [grData.id]
        );
        assert.ok(q.rows.length >= 1, 'Expected grievance_events rows');
        return String(q.rows[0].id);
      });

      const appendOnlyChecks: Array<{ label: string; updateSql: string; deleteSql: string; id: string }> = [
        {
          label: 'grievance_events',
          updateSql: `UPDATE atithi_product_v1.grievance_events SET note = 'TAMPER' WHERE id = $1`,
          deleteSql: `DELETE FROM atithi_product_v1.grievance_events WHERE id = $1`,
          id: evRow,
        },
        {
          label: 'sos_events',
          updateSql: `UPDATE atithi_product_v1.sos_events SET status = 'BROADCAST' WHERE id = $1`,
          deleteSql: `DELETE FROM atithi_product_v1.sos_events WHERE id = $1`,
          id: sosData1.id,
        },
        {
          label: 'posh_acknowledgements',
          updateSql: `UPDATE atithi_product_v1.posh_acknowledgements SET policy_version = 'TAMPER' WHERE id = $1`,
          deleteSql: `DELETE FROM atithi_product_v1.posh_acknowledgements WHERE id = $1`,
          id: poshData.id,
        },
      ];

      for (const chk of appendOnlyChecks) {
        await assert.rejects(
          () =>
            withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
              client.query(chk.updateSql, [chk.id])
            ),
          (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code)),
          `Expected append-only UPDATE rejection on ${chk.label}`
        );
        await assert.rejects(
          () =>
            withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
              client.query(chk.deleteSql, [chk.id])
            ),
          (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code)),
          `Expected append-only DELETE rejection on ${chk.label}`
        );
      }
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
