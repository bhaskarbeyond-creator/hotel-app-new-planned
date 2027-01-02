/**
 * AtithiOps V14.56 — Wave F Forced-RLS PG16 & HTTP Validation Tests (`server/waveF.test.ts`)
 *
 * Offline unit/HTTP/RBAC/PII/self-approval/default-deny/cursor/no-DB/TTL tests always run cleanly
 * (stripping inherited DATABASE_URL / PG* env vars inside the no-DB test).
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
import { getIstIsoDate } from './pilotOpsApi';
import {
  WAVE_F_DB_ROLE_CACHE_TTL_MS,
  clearWaveFRestrictedDbRoleCacheForPool,
  containsGovernancePii,
  handleWaveFRequest,
} from './waveFApi';

const TEST_SESSION_SECRET = 'wave-f-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-f-test-product-secret-fedcba9876543210';

const TENANT_A = '55555555-5555-4555-8555-5555555555f1';
const ADMIN_A = 'ffffffff-5555-4555-8555-555555555501';
const BUYER_A = 'bbbbbbbb-5555-4555-8555-555555555501';
const WORKER_A = 'aaaaaaaa-5555-4555-8555-555555555501';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-f-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_A,
      id: ADMIN_A,
      email: 'admin-a@wavef.test',
      role: 'ADMIN',
      displayName: 'Admin A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: BUYER_A,
      email: 'buyer-a@wavef.test',
      role: 'BUYER',
      displayName: 'Buyer A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: WORKER_A,
      email: 'worker-a@wavef.test',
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

// Simulates a missing `policy_proposals` relation: any client query touching that table fails with 42P01,
// every other query (role check, tenant GUC, ROLLBACK) passes through to the real connection.
function createSchemaFaultPool(real: QueryablePool): QueryablePool {
  const wrapClient = (client: {
    query: (text: unknown, values?: unknown) => Promise<unknown>;
    release: (err?: unknown) => unknown;
  }) => ({
    query: (text: unknown, values?: unknown) => {
      if (typeof text === 'string' && text.includes('policy_proposals')) {
        return Promise.reject(
          Object.assign(new Error('relation "atithi_product_v1.policy_proposals" does not exist'), { code: '42P01' })
        );
      }
      return client.query(text, values);
    },
    release: (err?: unknown) => client.release(err),
  });
  return {
    query: real.query.bind(real),
    connect: async () => wrapClient((await real.connect()) as unknown as Parameters<typeof wrapClient>[0]),
    end: real.end.bind(real),
  } as unknown as QueryablePool;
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

test('[V14.56] Governance PII guard catches phones, PAN, Aadhaar, and email', () => {
  assert.equal(containsGovernancePii('Routine DPDP Rule 14 export request'), false);
  assert.equal(containsGovernancePii('Reach me at 9876543210'), true);
  assert.equal(containsGovernancePii('PAN ABCDE1234F attached'), true);
  assert.equal(containsGovernancePii('Aadhaar 1234 5678 9012 note'), true);
  assert.equal(containsGovernancePii('owner@hotel.example.com'), true);
});

test('[V14.56] Wave F HTTP: auth, RBAC, self-approval, city default-deny, PII, cursor, no-DB 503, 60s TTL', async () => {
  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const { server, baseUrl } = await startServer(repo);
    try {
      const bareTok = makeBareEngineToken(ADMIN_A, TENANT_A, 'ADMIN');

      // 1. Unauth & bare engine tokens fail closed with 401 on all governance endpoints
      for (const ep of [
        '/api/v1/governance/dpdp-requests',
        '/api/v1/governance/templates',
        '/api/v1/governance/outbox',
        '/api/v1/governance/cities',
        '/api/v1/governance/policy-approvals',
      ]) {
        const unauth = await jsonReq(baseUrl, ep);
        assert.equal(unauth.status, 401, `Expected 401 unauth on ${ep}`);
        const bare = await jsonReq(baseUrl, ep, { token: bareTok });
        assert.equal(bare.status, 401, `Expected 401 bare token on ${ep}`);
      }

      const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
      const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
      const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');

      // 2. Non-ADMIN RBAC blocks
      for (const [label, tok] of [
        ['BUYER', buyerTok],
        ['WORKER', workerTok],
      ] as const) {
        const dpdpHold = await jsonReq(baseUrl, '/api/v1/governance/dpdp-requests', {
          method: 'POST',
          token: tok,
          body: { requestKind: 'ERASURE', reasonNote: 'Blocked hold flag', legalHold: true },
        });
        assert.equal(dpdpHold.status, 403, `${label} must not set legalHold`);

        const dpdpPatch = await jsonReq(baseUrl, `/api/v1/governance/dpdp-requests/${crypto.randomUUID()}`, {
          method: 'PATCH',
          token: tok,
          body: { rowVersion: 1, status: 'VERIFIED', summary: 'Blocked patch' },
        });
        assert.equal(dpdpPatch.status, 403, `${label} must not PATCH dpdp-requests`);

        const tplPost = await jsonReq(baseUrl, '/api/v1/governance/templates', {
          method: 'POST',
          token: tok,
          body: {
            templateKey: 'shift.reminder',
            purpose: 'SHIFT_ALERT',
            locale: 'en',
            bodyTemplate: 'Your shift starts soon.',
          },
        });
        assert.equal(tplPost.status, 403, `${label} must not POST templates`);

        const outboxGet = await jsonReq(baseUrl, '/api/v1/governance/outbox', { token: tok });
        assert.equal(outboxGet.status, 403, `${label} must not GET outbox`);

        const outboxPost = await jsonReq(baseUrl, '/api/v1/governance/outbox', {
          method: 'POST',
          token: tok,
          body: {
            recipientUserId: WORKER_A,
            templateKey: 'shift.reminder',
            purpose: 'SHIFT_ALERT',
            locale: 'en',
            idempotencyKey: `blocked-${label}-1`,
          },
        });
        assert.equal(outboxPost.status, 403, `${label} must not POST outbox`);

        const outboxClaim = await jsonReq(baseUrl, '/api/v1/governance/outbox/claim', {
          method: 'POST',
          token: tok,
          body: { workerId: 'worker-1', limit: 1 },
        });
        assert.equal(outboxClaim.status, 403, `${label} must not POST outbox/claim`);

        const cityPost = await jsonReq(baseUrl, '/api/v1/governance/cities', {
          method: 'POST',
          token: tok,
          body: { cityCode: 'VTZ', cityName: 'Visakhapatnam' },
        });
        assert.equal(cityPost.status, 403, `${label} must not POST cities`);

        const polPost = await jsonReq(baseUrl, '/api/v1/governance/policy-approvals', {
          method: 'POST',
          token: tok,
          body: {
            policyKey: 'dpdp.retention.v1',
            version: 1,
            policySha256: 'a'.repeat(64),
            makerUserId: BUYER_A,
            decision: 'APPROVED',
            effectiveDate: getIstIsoDate(),
          },
        });
        assert.equal(polPost.status, 403, `${label} must not POST policy-approvals`);
      }

      // 3. Self-approval is decided from the persisted proposal's maker (P0-06 derives makerUserId
      //    from the DB row, never the body). With no DB the route must fail closed with 503 before any
      //    maker lookup; the 400 SELF_APPROVAL_FORBIDDEN path needs a live pool (see PG16 test).
      const selfApprove = await jsonReq(baseUrl, '/api/v1/governance/policy-approvals', {
        method: 'POST',
        token: adminTok,
        body: {
          policyKey: 'dpdp.retention.v1',
          version: 1,
          policySha256: 'a'.repeat(64),
          makerUserId: ADMIN_A,
          decision: 'APPROVED',
          effectiveDate: getIstIsoDate(),
        },
      });
      assert.equal(selfApprove.status, 503);
      assert.equal(selfApprove.json?.code, 'DB_UNAVAILABLE');

      // 4. DARK city cannot have launchEnabled=true
      const badCity = await jsonReq(baseUrl, '/api/v1/governance/cities', {
        method: 'POST',
        token: adminTok,
        body: { cityCode: 'VTZ', cityName: 'Visakhapatnam', pilotTier: 'DARK', launchEnabled: true },
      });
      assert.equal(badCity.status, 400);
      assert.equal(badCity.json?.code, 'INVALID_CITY_CONFIG');

      // 5. PII rejection across DPDP reason/summary, template body, outbox purpose, city name
      for (const badText of [
        'Call 9876543210 for update',
        'PAN ABCDE1234F check',
        'Aadhaar 1234 5678 9012',
        'legal@venue.example.com',
      ]) {
        const dCreate = await jsonReq(baseUrl, '/api/v1/governance/dpdp-requests', {
          method: 'POST',
          token: workerTok,
          body: { requestKind: 'EXPORT', reasonNote: badText },
        });
        assert.equal(dCreate.status, 400);
        assert.equal(dCreate.json?.code, 'NOTES_CONTAIN_PII');

        const dPatch = await jsonReq(baseUrl, `/api/v1/governance/dpdp-requests/${crypto.randomUUID()}`, {
          method: 'PATCH',
          token: adminTok,
          body: { rowVersion: 1, status: 'VERIFIED', summary: badText },
        });
        assert.equal(dPatch.status, 400);
        assert.equal(dPatch.json?.code, 'NOTES_CONTAIN_PII');

        const tplPii = await jsonReq(baseUrl, '/api/v1/governance/templates', {
          method: 'POST',
          token: adminTok,
          body: {
            templateKey: 'shift.reminder',
            purpose: 'SHIFT_ALERT',
            locale: 'en',
            bodyTemplate: badText,
          },
        });
        assert.equal(tplPii.status, 400);
        assert.equal(tplPii.json?.code, 'NOTES_CONTAIN_PII');

        const obPii = await jsonReq(baseUrl, '/api/v1/governance/outbox', {
          method: 'POST',
          token: adminTok,
          body: {
            recipientUserId: WORKER_A,
            templateKey: 'shift.reminder',
            purpose: badText.slice(0, 60),
            locale: 'en',
            idempotencyKey: `ob-pii-${crypto.randomUUID()}`,
          },
        });
        assert.equal(obPii.status, 400);
        assert.equal(obPii.json?.code, 'NOTES_CONTAIN_PII');

        const cityPii = await jsonReq(baseUrl, '/api/v1/governance/cities', {
          method: 'POST',
          token: adminTok,
          body: { cityCode: 'HYD', cityName: badText },
        });
        assert.equal(cityPii.status, 400);
        assert.equal(cityPii.json?.code, 'NOTES_CONTAIN_PII');
      }

      // 6. Malformed cursor -> 400 INVALID_CURSOR
      const badCursor = encodeKeysetCursor('createdAt', 'not-a-timestamp', crypto.randomUUID());
      const curRes = await jsonReq(
        baseUrl,
        `/api/v1/governance/dpdp-requests?cursor=${encodeURIComponent(badCursor)}`,
        { token: adminTok }
      );
      assert.equal(curRes.status, 400);
      assert.equal(curRes.json?.code, 'INVALID_CURSOR');

      // 6b. P0-01: Legacy DPDP PATCH rejects terminal COMPLETED / REJECTED
      for (const terminalStatus of ['COMPLETED', 'REJECTED'] as const) {
        const legTerm = await jsonReq(baseUrl, `/api/v1/governance/dpdp-requests/${crypto.randomUUID()}`, {
          method: 'PATCH',
          token: adminTok,
          body: { rowVersion: 1, status: terminalStatus, summary: 'Legacy terminal mutation attempt' },
        });
        assert.equal(legTerm.status, 409);
        assert.equal(legTerm.json?.code, 'USE_AUTHORITATIVE_SAFETY_ROUTE');
      }

      // 7. No-DB returns 503 DB_UNAVAILABLE
      const noDb = await jsonReq(baseUrl, '/api/v1/governance/dpdp-requests', { token: adminTok });
      assert.equal(noDb.status, 503);
      assert.equal(noDb.json?.code, 'DB_UNAVAILABLE');
    } finally {
      await stopServer(server);
    }
  });

  // 8. 60s TTL restricted DB role guard detects privilege escalation -> 503 DB_ROLE_UNSAFE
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
  clearWaveFRestrictedDbRoleCacheForPool(mockPool);
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;

  const ttlServer = http.createServer(async (req, res) => {
    const handled = await handleWaveFRequest(req, res, { pool: mockPool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => ttlServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (ttlServer.address() as AddressInfo).port;
    const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');

    const r1 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/governance/dpdp-requests', {
      token: adminTok,
    });
    assert.equal(r1.status, 200);
    assert.equal(probeCount, 1);

    escalated = true;
    fakeNow += WAVE_F_DB_ROLE_CACHE_TTL_MS - 1_000;
    const r2 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/governance/dpdp-requests', {
      token: adminTok,
    });
    assert.equal(r2.status, 200);
    assert.equal(probeCount, 1);

    fakeNow += 2_000;
    const r3 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/governance/dpdp-requests', {
      token: adminTok,
    });
    assert.equal(r3.status, 503);
    assert.equal(r3.json?.code, 'DB_ROLE_UNSAFE');
    assert.equal(probeCount, 2);
  } finally {
    Date.now = realNow;
    clearWaveFRestrictedDbRoleCacheForPool(mockPool);
    await stopServer(ttlServer);
  }

  // 9. V14.56.1 offline SQL contract checks for P1-1 (request_type filter) and P2-1 (FAILED sweep)
  const executedSql: string[] = [];
  const contractRepo = createSeededRepo();
  const contractCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
    repository: contractRepo,
  });
  const contractPool: QueryablePool = {
    async connect() {
      return {
        async query(sql: string) {
          executedSql.push(sql);
          if (sql.includes('FROM atithi_product_v1.users WHERE id = $1')) {
            return { rows: [{ id: WORKER_A }], rowCount: 1 };
          }
          if (sql.includes('FROM atithi_product_v1.notification_outbox')) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('FROM atithi_product_v1.dpdp_consents')) {
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      } as never;
    },
    async query(sql: string) {
      if (sql.includes('pg_roles')) {
        return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    },
    async end() {},
  };
  clearWaveFRestrictedDbRoleCacheForPool(contractPool);
  const contractServer = http.createServer(async (req, res) => {
    const handled = await handleWaveFRequest(req, res, { pool: contractPool, productApiCtx: contractCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => contractServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (contractServer.address() as AddressInfo).port;
    const adminTok = await issueProductToken(contractRepo, ADMIN_A, TENANT_A, 'ADMIN');

    const consentGateRes = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/governance/outbox', {
      method: 'POST',
      token: adminTok,
      body: {
        recipientUserId: WORKER_A,
        templateKey: 'shift.reminder',
        purpose: 'SHIFT_ALERT',
        locale: 'en',
        idempotencyKey: 'contract-consent-check',
      },
    });
    assert.equal(consentGateRes.status, 409);
    assert.equal(consentGateRes.json?.code, 'CONSENT_REQUIRED');
    const consentSql = executedSql.find((s) => s.includes('FROM atithi_product_v1.dpdp_consents'));
    assert.ok(consentSql, 'Expected dpdp_consents query');
    assert.match(consentSql, /request_type\s+IN\s*\(\s*'CONSENT'\s*,\s*'WITHDRAW'\s*\)/i);

    executedSql.length = 0;
    const claimRes = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/governance/outbox/claim', {
      method: 'POST',
      token: adminTok,
      body: { workerId: 'sweep-worker', limit: 1 },
    });
    assert.equal(claimRes.status, 200);
    const sweepIdx = executedSql.findIndex(
      (s) =>
        s.includes('UPDATE atithi_product_v1.notification_outbox') &&
        s.includes("status = 'FAILED'") &&
        s.includes('attempts >= max_attempts') &&
        s.includes('lease_until < now()')
    );
    const claimIdx = executedSql.findIndex((s) => s.includes('FOR UPDATE SKIP LOCKED'));
    assert.ok(sweepIdx >= 0, 'Expected exhausted outbox FAILED sweep query');
    assert.ok(claimIdx > sweepIdx, 'Expected FAILED sweep to execute before FOR UPDATE SKIP LOCKED claim');
  } finally {
    clearWaveFRestrictedDbRoleCacheForPool(contractPool);
    await stopServer(contractServer);
  }
});

test(
  '[V14.56] Wave F PG16: DPDP legal hold & retention gates, consent-gated outbox, concurrent SKIP LOCKED claim, default-deny city, maker-checker, RLS & append-only',
  { skip: !process.env.DATABASE_URL ? 'DATABASE_URL not set (runs in CI PostgreSQL 16 job)' : false },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL });
    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();

    const ids = {
      adminA1: crypto.randomUUID(),
      adminA2: crypto.randomUUID(),
      buyerA1: crypto.randomUUID(),
      workerA1: crypto.randomUUID(),
      adminB: crypto.randomUUID(),
    };
    const pw = `WaveF-${runTag}-9!`;
    const pwHash = hashPassword(pw);
    const emails = {
      adminA1: `wf-admin-1-${runTag}@wavef.test`,
      adminA2: `wf-admin-2-${runTag}@wavef.test`,
      buyerA1: `wf-buyer-1-${runTag}@wavef.test`,
      workerA1: `wf-worker-1-${runTag}@wavef.test`,
      adminB: `wf-admin-b-${runTag}@wavef.test`,
    };

    await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
      const users = [
        [ids.adminA1, emails.adminA1, 'ADMIN', 'Admin A1'],
        [ids.adminA2, emails.adminA2, 'ADMIN', 'Admin A2'],
        [ids.buyerA1, emails.buyerA1, 'BUYER', 'Buyer A1'],
        [ids.workerA1, emails.workerA1, 'WORKER', 'Worker A1'],
      ] as const;
      for (const [id, email, role, displayName] of users) {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
          [tenantA, id, email, role, displayName, pwHash]
        );
      }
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
      const admin1Tok = await login(emails.adminA1);
      const admin2Tok = await login(emails.adminA2);
      const worker1Tok = await login(emails.workerA1);
      const adminBTok = await login(emails.adminB);
      const todayIst = getIstIsoDate();

      // 1. DPDP ERASURE blocked by legalHold -> retention -> completed
      const dpdpCreate = await jsonReq(baseUrl, '/api/v1/governance/dpdp-requests', {
        method: 'POST',
        token: admin1Tok,
        body: {
          requestKind: 'ERASURE',
          reasonNote: 'Audit erasure hold verification',
          legalHold: true,
        },
      });
      assert.equal(dpdpCreate.status, 201, dpdpCreate.text);
      const dpdpReq = dpdpCreate.json?.data as { id: string; rowVersion: number };

      const legacyBlocked = await jsonReq(baseUrl, `/api/v1/governance/dpdp-requests/${dpdpReq.id}`, {
        method: 'PATCH',
        token: admin1Tok,
        body: {
          rowVersion: 1,
          status: 'COMPLETED',
          summary: 'Attempt legacy completion bypass',
        },
      });
      assert.equal(legacyBlocked.status, 409, legacyBlocked.text);
      assert.equal(legacyBlocked.json?.code, 'USE_AUTHORITATIVE_SAFETY_ROUTE');

      const blockedHold = await jsonReq(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpReq.id}/decide`, {
        method: 'POST',
        token: admin2Tok,
        body: {
          expectedRowVersion: 1,
          status: 'COMPLETED',
          summary: 'Attempt completion during legal hold',
        },
      });
      assert.equal(blockedHold.status, 409, blockedHold.text);
      assert.equal(blockedHold.json?.code, 'LEGAL_HOLD_ACTIVE');

      const setRetention = await jsonReq(baseUrl, `/api/v1/governance/dpdp-requests/${dpdpReq.id}`, {
        method: 'PATCH',
        token: admin1Tok,
        body: {
          rowVersion: 1,
          status: 'BLOCKED_RETENTION',
          legalHold: false,
          statutoryRetentionUntil: todayIst,
          summary: 'Cleared hold; statutory retention still active today',
        },
      });
      assert.equal(setRetention.status, 200, setRetention.text);
      assert.equal((setRetention.json?.data as { rowVersion: number }).rowVersion, 2);

      const blockedRet = await jsonReq(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpReq.id}/decide`, {
        method: 'POST',
        token: admin2Tok,
        body: {
          expectedRowVersion: 2,
          status: 'COMPLETED',
          summary: 'Attempt completion during statutory retention',
        },
      });
      assert.equal(blockedRet.status, 409, blockedRet.text);
      assert.equal(blockedRet.json?.code, 'STATUTORY_RETENTION_ACTIVE');

      const staleVer = await jsonReq(baseUrl, `/api/v1/governance/dpdp-requests/${dpdpReq.id}`, {
        method: 'PATCH',
        token: admin1Tok,
        body: {
          rowVersion: 1,
          status: 'VERIFIED',
          summary: 'Stale rowVersion rejected',
        },
      });
      assert.equal(staleVer.status, 409, staleVer.text);
      assert.equal(staleVer.json?.code, 'VERSION_CONFLICT');

      const outcomeRow = await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        const q = await client.query(
          `SELECT id FROM atithi_product_v1.dpdp_request_outcomes WHERE request_id = $1 ORDER BY created_at ASC`,
          [dpdpReq.id]
        );
        return q.rows;
      });
      assert.equal(outcomeRow.length, 2, 'Expected 2 immutable outcome rows (REQUESTED, BLOCKED_RETENTION)');

      // 2. Notification templates: non-ADMIN sees only approved = true
      const tplApproved = await jsonReq(baseUrl, '/api/v1/governance/templates', {
        method: 'POST',
        token: admin1Tok,
        body: {
          templateKey: 'shift.reminder',
          purpose: 'SHIFT_ALERT',
          locale: 'en',
          bodyTemplate: 'Your scheduled shift reminder is ready.',
          approved: true,
        },
      });
      assert.equal(tplApproved.status, 201, tplApproved.text);

      const tplDraft = await jsonReq(baseUrl, '/api/v1/governance/templates', {
        method: 'POST',
        token: admin1Tok,
        body: {
          templateKey: 'shift.draft',
          purpose: 'SHIFT_ALERT',
          locale: 'te',
          bodyTemplate: 'Draft template pending approval.',
          approved: false,
        },
      });
      assert.equal(tplDraft.status, 201, tplDraft.text);

      const workerTpls = await jsonReq(baseUrl, '/api/v1/governance/templates', { token: worker1Tok });
      assert.equal(workerTpls.status, 200);
      assert.equal((workerTpls.json?.data as { items: unknown[] }).items.length, 1);

      // 3. Notification outbox consent gate & idempotent replay
      const obKey = `ob-${runTag}-1`;
      const noConsent = await jsonReq(baseUrl, '/api/v1/governance/outbox', {
        method: 'POST',
        token: admin1Tok,
        body: {
          recipientUserId: ids.workerA1,
          templateKey: 'shift.reminder',
          purpose: 'SHIFT_ALERT',
          locale: 'en',
          idempotencyKey: obKey,
        },
      });
      assert.equal(noConsent.status, 409, noConsent.text);
      assert.equal(noConsent.json?.code, 'CONSENT_REQUIRED');

      // V14.56.1 P1-1: an 'EXPORT' row with granted = true must NEVER satisfy notification consent
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.dpdp_consents
             (tenant_id, id, user_id, purpose, granted, request_type, locale, policy_version)
           VALUES ($1, $2, $3, 'SHIFT_ALERT', true, 'EXPORT', 'en', '2026.1')`,
          [tenantA, crypto.randomUUID(), ids.workerA1]
        );
      });

      const exportOnlyDenied = await jsonReq(baseUrl, '/api/v1/governance/outbox', {
        method: 'POST',
        token: admin1Tok,
        body: {
          recipientUserId: ids.workerA1,
          templateKey: 'shift.reminder',
          purpose: 'SHIFT_ALERT',
          locale: 'en',
          idempotencyKey: `ob-export-denied-${runTag}`,
        },
      });
      assert.equal(exportOnlyDenied.status, 409, exportOnlyDenied.text);
      assert.equal(exportOnlyDenied.json?.code, 'CONSENT_REQUIRED');

      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.dpdp_consents
             (tenant_id, id, user_id, purpose, granted, request_type, locale, policy_version)
           VALUES ($1, $2, $3, 'SHIFT_ALERT', true, 'CONSENT', 'en', '2026.1')`,
          [tenantA, crypto.randomUUID(), ids.workerA1]
        );
      });

      const enqueued = await jsonReq(baseUrl, '/api/v1/governance/outbox', {
        method: 'POST',
        token: admin1Tok,
        body: {
          recipientUserId: ids.workerA1,
          templateKey: 'shift.reminder',
          purpose: 'SHIFT_ALERT',
          locale: 'en',
          idempotencyKey: obKey,
        },
      });
      assert.equal(enqueued.status, 201, enqueued.text);
      assert.equal((enqueued.json?.data as { replayed: boolean }).replayed, false);

      const replayed = await jsonReq(baseUrl, '/api/v1/governance/outbox', {
        method: 'POST',
        token: admin1Tok,
        body: {
          recipientUserId: ids.workerA1,
          templateKey: 'shift.reminder',
          purpose: 'SHIFT_ALERT',
          locale: 'en',
          idempotencyKey: obKey,
        },
      });
      assert.equal(replayed.status, 200, replayed.text);
      assert.equal((replayed.json?.data as { replayed: boolean }).replayed, true);

      // 4. Concurrent FOR UPDATE SKIP LOCKED outbox claim: 5 parallel claims -> exactly 1 wins
      const claimResults = await Promise.all(
        Array.from({ length: 5 }, (_, idx) =>
          jsonReq(baseUrl, '/api/v1/governance/outbox/claim', {
            method: 'POST',
            token: admin1Tok,
            body: { workerId: `worker-${idx}`, limit: 1 },
          })
        )
      );
      const winners = claimResults.filter(
        (r) => r.status === 200 && (r.json?.data as { items: unknown[] }).items.length === 1
      );
      const empties = claimResults.filter(
        (r) => r.status === 200 && (r.json?.data as { items: unknown[] }).items.length === 0
      );
      assert.equal(winners.length, 1, 'Exactly one concurrent claim must succeed');
      assert.equal(empties.length, 4, 'Other four concurrent claims must get 0 items');
      const wonRow = (winners[0].json?.data as { items: Array<{ attempts: number; status: string }> }).items[0];
      assert.equal(wonRow.status, 'CLAIMED');
      assert.equal(wonRow.attempts, 1);

      // 4b. V14.56.1 P2-1: expired exhausted CLAIMED outbox row is swept to FAILED on claim
      const exhaustedId = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.notification_outbox
             (id, tenant_id, recipient_user_id, template_key, purpose, locale, idempotency_key,
              status, attempts, max_attempts, lease_until, claimed_by)
           VALUES ($1, $2, $3, 'shift.reminder', 'SHIFT_ALERT', 'en', $4,
                   'CLAIMED', 3, 3, now() - interval '1 minute', 'stale-worker')`,
          [exhaustedId, tenantA, ids.workerA1, `ob-exhausted-${runTag}`]
        );
      });
      const sweepClaim = await jsonReq(baseUrl, '/api/v1/governance/outbox/claim', {
        method: 'POST',
        token: admin1Tok,
        body: { workerId: 'sweeper', limit: 1 },
      });
      assert.equal(sweepClaim.status, 200, sweepClaim.text);
      assert.equal((sweepClaim.json?.data as { items: unknown[] }).items.length, 0);
      const exhaustedAfter = await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        const q = await client.query(
          `SELECT status FROM atithi_product_v1.notification_outbox WHERE id = $1`,
          [exhaustedId]
        );
        return q.rows[0] as { status: string } | undefined;
      });
      assert.equal(exhaustedAfter?.status, 'FAILED', 'Expired exhausted CLAIMED row must transition to FAILED');

      // 5. Default-deny city_launch_configs
      const vtz = await jsonReq(baseUrl, '/api/v1/governance/cities', {
        method: 'POST',
        token: admin1Tok,
        body: { cityCode: 'VTZ', cityName: 'Visakhapatnam' },
      });
      assert.equal(vtz.status, 201, vtz.text);
      assert.equal((vtz.json?.data as { launchEnabled: boolean; pilotTier: string }).launchEnabled, false);
      assert.equal((vtz.json?.data as { pilotTier: string }).pilotTier, 'DARK');

      // 6a. PACK-W69: the persisted proposal ledger is the ONLY source of the maker.
      // Each proposal has exactly one maker; the worker-role case uses its own policy key.
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.policy_proposals
             (tenant_id, id, policy_key, version, policy_sha256, maker_user_id)
           VALUES ($1, $2, 'dpdp.retention.v1', 1, $3, $4),
                  ($1, $5, 'dpdp.worker.v1', 1, $3, $6)`,
          [tenantA, crypto.randomUUID(), 'b'.repeat(64), ids.adminA1, crypto.randomUUID(), ids.workerA1]
        );
      });

      // 6. Maker-checker policy_approvals
      const selfPol = await jsonReq(baseUrl, '/api/v1/governance/policy-approvals', {
        method: 'POST',
        token: admin1Tok,
        body: {
          policyKey: 'dpdp.retention.v1',
          version: 1,
          policySha256: 'b'.repeat(64),
          makerUserId: ids.adminA1,
          decision: 'APPROVED',
          effectiveDate: todayIst,
        },
      });
      assert.equal(selfPol.status, 400);
      assert.equal(selfPol.json?.code, 'SELF_APPROVAL_FORBIDDEN');

      const workerMaker = await jsonReq(baseUrl, '/api/v1/governance/policy-approvals', {
        method: 'POST',
        token: admin2Tok,
        body: {
          policyKey: 'dpdp.worker.v1',
          version: 1,
          policySha256: 'b'.repeat(64),
          makerUserId: ids.workerA1,
          decision: 'APPROVED',
          effectiveDate: todayIst,
        },
      });
      assert.equal(workerMaker.status, 400);
      assert.equal(workerMaker.json?.code, 'INVALID_MAKER_ROLE');

      const polOk = await jsonReq(baseUrl, '/api/v1/governance/policy-approvals', {
        method: 'POST',
        token: admin2Tok,
        body: {
          policyKey: 'dpdp.retention.v1',
          version: 1,
          policySha256: 'b'.repeat(64),
          makerUserId: ids.adminA1,
          decision: 'APPROVED',
          effectiveDate: todayIst,
        },
      });
      assert.equal(polOk.status, 201, polOk.text);
      const polData = polOk.json?.data as { id: string; effectiveDate: string };
      assert.equal(polData.effectiveDate, todayIst);

      const polDup = await jsonReq(baseUrl, '/api/v1/governance/policy-approvals', {
        method: 'POST',
        token: admin2Tok,
        body: {
          policyKey: 'dpdp.retention.v1',
          version: 1,
          policySha256: 'b'.repeat(64),
          makerUserId: ids.adminA1,
          decision: 'APPROVED',
          effectiveDate: todayIst,
        },
      });
      assert.equal(polDup.status, 409, polDup.text);
      assert.equal(polDup.json?.code, 'CONFLICT');

      // 6b. PACK-W69 (c): forged maker — a body makerUserId that differs from the persisted maker is rejected
      const forgedMaker = await jsonReq(baseUrl, '/api/v1/governance/policy-approvals', {
        method: 'POST',
        token: admin2Tok,
        body: {
          policyKey: 'dpdp.retention.v1',
          version: 1,
          policySha256: 'b'.repeat(64),
          makerUserId: ids.adminA2,
          decision: 'APPROVED',
          effectiveDate: todayIst,
        },
      });
      assert.equal(forgedMaker.status, 400, forgedMaker.text);
      assert.equal(forgedMaker.json?.code, 'FORGED_MAKER_REJECTED');

      // 6c. PACK-W69 (f): missing relation (42P01) on the proposal ledger maps to 503 SCHEMA_UNAVAILABLE, never 404
      const faultSrv = await startServer(repo, createSchemaFaultPool(pool));
      try {
        const faultRes = await jsonReq(faultSrv.baseUrl, '/api/v1/governance/policy-approvals', {
          method: 'POST',
          token: admin2Tok,
          body: {
            policyKey: 'dpdp.retention.v1',
            version: 1,
            policySha256: 'b'.repeat(64),
            makerUserId: ids.adminA1,
            decision: 'APPROVED',
            effectiveDate: todayIst,
          },
        });
        assert.equal(faultRes.status, 503, faultRes.text);
        assert.equal(faultRes.json?.code, 'SCHEMA_UNAVAILABLE');
      } finally {
        await stopServer(faultSrv.server);
      }

      // 7. Cross-tenant RLS isolation: Tenant B ADMIN sees 0 rows on all list endpoints + outcomes
      for (const ep of [
        '/api/v1/governance/dpdp-requests',
        '/api/v1/governance/templates',
        '/api/v1/governance/outbox',
        '/api/v1/governance/cities',
        '/api/v1/governance/policy-approvals',
      ]) {
        const resB = await jsonReq(baseUrl, ep, { token: adminBTok });
        assert.equal(resB.status, 200, ep);
        assert.equal((resB.json?.data as { items: unknown[] }).items.length, 0, `RLS leak on ${ep}`);
      }
      const tenantBOutcomes = await withTenantTx(pool, { tenantId: tenantB, role: 'app_runtime' }, async (client) => {
        const q = await client.query(`SELECT id FROM atithi_product_v1.dpdp_request_outcomes`);
        return q.rows;
      });
      assert.equal(tenantBOutcomes.length, 0, 'RLS leak on dpdp_request_outcomes');

      // 8. Append-only enforcement on dpdp_request_outcomes and policy_approvals
      const appendOnlyChecks = [
        {
          label: 'dpdp_request_outcomes',
          updateSql: `UPDATE atithi_product_v1.dpdp_request_outcomes SET summary = 'TAMPER' WHERE id = $1`,
          deleteSql: `DELETE FROM atithi_product_v1.dpdp_request_outcomes WHERE id = $1`,
          id: String(outcomeRow[0].id),
        },
        {
          label: 'policy_approvals',
          updateSql: `UPDATE atithi_product_v1.policy_approvals SET decision = 'REJECTED' WHERE id = $1`,
          deleteSql: `DELETE FROM atithi_product_v1.policy_approvals WHERE id = $1`,
          id: polData.id,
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
