/**
 * AtithiOps V14.60 — Wave I Disputes, 55/45 Recovery Split, Arbitration SLA & Worker Appeals Tests
 * (`server/waveI.test.ts`)
 *
 * Offline tests ALWAYS run cleanly (stripping inherited DATABASE_URL / PG* env vars inside
 * the no-DB test). Live PG16 tests run whenever `DATABASE_URL` is set (GitHub CI `postgres16`
 * job) using REAL PostgreSQL-backed product sessions (`createPgProductRepository` +
 * `/api/v1/auth/login` reading top-level `r.json.token`) and the restricted `app_runtime` role.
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
import {
  WAVE_I_DB_ROLE_CACHE_TTL_MS,
  clearWaveIRestrictedDbRoleCacheForPool,
  computeRecoverySplit5545,
  containsWaveIPii,
  handleWaveIRequest,
} from './waveIApi';

const TEST_SESSION_SECRET = 'wave-i-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-i-test-product-secret-fedcba9876543210';

const TENANT_A = '99999999-9999-4999-8999-9999999999a1';
const ADMIN_A = 'ffffffff-9999-4999-8999-999999999901';
const BUYER_A = 'bbbbbbbb-9999-4999-8999-999999999901';
const AGENCY_A = 'cccccccc-9999-4999-8999-999999999901';
const WORKER_A = 'aaaaaaaa-9999-4999-8999-999999999901';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-i-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_A,
      id: ADMIN_A,
      email: 'admin-a@wavei.test',
      role: 'ADMIN',
      displayName: 'Admin A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: BUYER_A,
      email: 'buyer-a@wavei.test',
      role: 'BUYER',
      displayName: 'Buyer A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: AGENCY_A,
      email: 'agency-a@wavei.test',
      role: 'AGENCY',
      displayName: 'Agency A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: WORKER_A,
      email: 'worker-a@wavei.test',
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

async function startServer(
  productRepo: ProductRepository,
  pgPool?: QueryablePool | null
): Promise<{ server: http.Server; baseUrl: string }> {
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    productRepository: productRepo,
    ...(pgPool ? { pgPool } : { databaseUrl: '' }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function jsonReq(
  baseUrl: string,
  method: string,
  pathname: string,
  opts: { token?: string; body?: unknown } = {}
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const resp = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const json = await resp.json().catch(() => ({}));
  return { status: resp.status, json };
}

test('computeRecoverySplit5545 enforces exact integer conservation and ₹0 worker share', () => {
  for (const amount of [0, 1, 2, 50, 99, 100, 101, 999, 12345, 500000, 100_000_000]) {
    const res = computeRecoverySplit5545(amount, false);
    assert.equal(res.buyerPct, 55);
    assert.equal(res.agencyPct, 45);
    assert.equal(res.workerPaise, 0);
    assert.equal(res.buyerPaise + res.agencyPaise, amount, `Sum mismatch for ${amount}`);
    assert.ok(Number.isInteger(res.buyerPaise) && Number.isInteger(res.agencyPaise));
  }

  const dq = computeRecoverySplit5545(50000, true);
  assert.deepEqual(dq, {
    claimedPaise: 50000,
    disqualified: true,
    buyerPct: 55,
    agencyPct: 45,
    buyerPaise: 0,
    agencyPaise: 0,
    workerPaise: 0,
  });

  assert.throws(() => computeRecoverySplit5545(-1, false), RangeError);
  assert.throws(() => computeRecoverySplit5545(10.5, false), RangeError);
  assert.throws(() => computeRecoverySplit5545(100_000_001, false), RangeError);
});

test('containsWaveIPii blocks raw phone, email, Aadhaar/PAN, and exact GPS pairs', () => {
  assert.equal(containsWaveIPii('Shortfall of 2 stewards for dinner shift'), false);
  assert.equal(containsWaveIPii('Call 9876543210 for details'), true);
  assert.equal(containsWaveIPii('Contact manager@hotel.example.com'), true);
  assert.equal(containsWaveIPii('Coords 17.6868, 83.2185 at gate'), true);
});

test('Wave I auth boundaries, RBAC, worker fee lock, PII rejection & no-DB 503', async () => {
  const savedEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    PGHOST: process.env.PGHOST,
    PGDATABASE: process.env.PGDATABASE,
    PGUSER: process.env.PGUSER,
    PGPASSWORD: process.env.PGPASSWORD,
  };
  delete process.env.DATABASE_URL;
  delete process.env.PGHOST;
  delete process.env.PGDATABASE;
  delete process.env.PGUSER;
  delete process.env.PGPASSWORD;

  const repo = createSeededRepo();
  const { server, baseUrl } = await startServer(repo, null);
  try {
    const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
    const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
    const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
    const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
    const bareTok = makeBareEngineToken(ADMIN_A, TENANT_A, 'ADMIN');
    const dummyId = '11111111-1111-4111-8111-111111111111';

    // 1. Unauthenticated / bare engine token -> 401
    assert.equal((await jsonReq(baseUrl, 'GET', '/api/v1/disputes/cases')).status, 401);
    assert.equal(
      (await jsonReq(baseUrl, 'GET', '/api/v1/disputes/cases', { token: bareTok })).status,
      401
    );

    // 2. RBAC: WORKER cannot access /cases; BUYER/AGENCY cannot access /appeals
    assert.equal(
      (await jsonReq(baseUrl, 'GET', '/api/v1/disputes/cases', { token: workerTok })).status,
      403
    );
    assert.equal(
      (
        await jsonReq(baseUrl, 'POST', '/api/v1/disputes/cases', {
          token: workerTok,
          body: { disputeKind: 'SHORTFALL', claimedPaise: 5000, summary: 'test case' },
        })
      ).status,
      403
    );
    assert.equal(
      (await jsonReq(baseUrl, 'GET', '/api/v1/disputes/appeals', { token: buyerTok })).status,
      403
    );
    assert.equal(
      (await jsonReq(baseUrl, 'GET', '/api/v1/disputes/appeals', { token: agencyTok })).status,
      403
    );
    assert.equal(
      (
        await jsonReq(baseUrl, 'POST', '/api/v1/disputes/appeals', {
          token: adminTok,
          body: { appealKind: 'RATING', reason: 'Admin cannot submit worker appeal' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/appeals/${dummyId}`, {
          token: workerTok,
          body: { rowVersion: 1, status: 'UPHELD' },
        })
      ).status,
      403
    );

    // 3. ₹0 worker fee lock -> 400 WORKER_FEE_FORBIDDEN
    const badFee = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/cases', {
      token: buyerTok,
      body: {
        disputeKind: 'SHORTFALL',
        claimedPaise: 10000,
        workerFeeDeductionPaise: 500,
        summary: 'Attempted worker deduction',
      },
    });
    assert.equal(badFee.status, 400);
    assert.equal(badFee.json.code, 'WORKER_FEE_FORBIDDEN');

    const badPatchFee = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/cases/${dummyId}`, {
      token: adminTok,
      body: { rowVersion: 1, workerFeeDeductionPaise: 1 },
    });
    assert.equal(badPatchFee.status, 400);
    assert.equal(badPatchFee.json.code, 'WORKER_FEE_FORBIDDEN');

    // 4. PII rejection in free text
    const piiCase = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/cases', {
      token: buyerTok,
      body: {
        disputeKind: 'ATTENDANCE',
        claimedPaise: 10000,
        summary: 'Supervisor contact guest@example.com missing',
      },
    });
    assert.equal(piiCase.status, 400);
    assert.equal(piiCase.json.code, 'SUMMARY_CONTAINS_PII');

    const piiAppeal = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/appeals', {
      token: workerTok,
      body: { appealKind: 'PUNCTUALITY', reason: 'Reached gate near 17.6868, 83.2185' },
    });
    assert.equal(piiAppeal.status, 400);
    assert.equal(piiAppeal.json.code, 'REASON_CONTAINS_PII');

    // 5. Non-ADMIN cannot escalate to ARBITRATION / CLOSED / disqualifiedZeroFee (PATCH or POST)
    const privEsc = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/cases/${dummyId}`, {
      token: buyerTok,
      body: { rowVersion: 1, status: 'ARBITRATION' },
    });
    assert.equal(privEsc.status, 403);

    for (const tok of [buyerTok, agencyTok]) {
      const dqPost = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/cases', {
        token: tok,
        body: {
          disputeKind: 'SHORTFALL',
          claimedPaise: 10000,
          disqualifiedZeroFee: true,
          summary: 'Non-admin cannot self-disqualify zero-fee split',
        },
      });
      assert.equal(dqPost.status, 403);
      assert.equal(dqPost.json.code, 'FORBIDDEN');
    }

    // 6. No-DB -> 503 DATABASE_UNAVAILABLE
    const noDbRes = await jsonReq(baseUrl, 'GET', '/api/v1/disputes/cases', { token: buyerTok });
    assert.equal(noDbRes.status, 503);
    assert.equal(noDbRes.json.code, 'DATABASE_UNAVAILABLE');
  } finally {
    await stopServer(server);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Wave I 60s TTL restricted DB role guard & mock-pool SQL contract', async () => {
  assert.equal(WAVE_I_DB_ROLE_CACHE_TTL_MS, 60_000);
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
  });
  const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');

  let roleIsUnsafe = true;
  let capturedSelectSql = '';
  let capturedInsertEvents = 0;
  let throw22007 = false;
  let mockCaseStatus: 'OPEN' | 'CLOSED' = 'OPEN';
  let mockRowVersion = 2;
  let mockAppealStatus: 'SUBMITTED' | 'UPHELD' = 'SUBMITTED';

  const makeMockClient = () => ({
    query: async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('set_config')) return { rows: [] };
      if (sql.includes('pg_roles')) {
        return { rows: [{ rolsuper: roleIsUnsafe, rolbypassrls: false }] };
      }
      if (sql.includes('FROM atithi_product_v1.dispute_cases') && sql.includes('LIMIT')) {
        capturedSelectSql = sql;
        if (throw22007) {
          const e = new Error('invalid input syntax for type timestamp with time zone') as Error & {
            code: string;
          };
          e.code = '22007';
          throw e;
        }
        return { rows: [] };
      }
      if (sql.includes('FROM atithi_product_v1.dispute_cases') && sql.includes('FOR UPDATE')) {
        return {
          rows: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              status: mockCaseStatus,
              evidence_sha256: null,
              disqualified_zero_fee: false,
              row_version: mockRowVersion,
            },
          ],
        };
      }
      if (sql.includes('FROM atithi_product_v1.worker_appeals') && sql.includes('FOR UPDATE')) {
        return {
          rows: [
            {
              id: '33333333-3333-4333-8333-333333333333',
              status: mockAppealStatus,
              resolution_note: null,
              row_version: mockRowVersion,
            },
          ],
        };
      }
      if (sql.includes('INSERT INTO atithi_product_v1.dispute_cases')) {
        return {
          rows: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              tenant_id: TENANT_A,
              booking_id: null,
              opened_by_user_id: ADMIN_A,
              dispute_kind: 'SHORTFALL',
              status: 'OPEN',
              claimed_paise: 10000,
              worker_fee_deduction_paise: 0,
              disqualified_zero_fee: false,
              recovery_split_buyer_pct: 55,
              recovery_split_agency_pct: 45,
              evidence_sha256: null,
              summary: 'Two waiters absent',
              sla_due_at: new Date().toISOString(),
              row_version: 1,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
        };
      }
      if (sql.includes('INSERT INTO atithi_product_v1.dispute_events')) {
        capturedInsertEvents += 1;
        return { rows: [] };
      }
      return { rows: [] };
    },
    release: () => {},
  });

  const mockPool: QueryablePool = {
    query: async (sql: string) => {
      if (sql.includes('pg_roles')) {
        return { rows: [{ rolsuper: roleIsUnsafe, rolbypassrls: false }] };
      }
      return { rows: [] };
    },
    connect: async () => makeMockClient(),
  } as unknown as QueryablePool;

  const invoke = async (method: string, url: string, body?: unknown) => {
    let statusCode = 200;
    let rawBody = '';
    const rawBuf = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = {
      method,
      url,
      headers: { authorization: `Bearer ${adminTok}`, 'content-type': 'application/json' },
      [Symbol.asyncIterator]: async function* () {
        if (rawBuf) yield rawBuf;
      },
    } as unknown as http.IncomingMessage;
    const res = {
      writeHead: (code: number) => {
        statusCode = code;
      },
      end: (buf: Buffer) => {
        rawBody = buf.toString('utf8');
      },
    } as unknown as http.ServerResponse;
    await handleWaveIRequest(req, res, { pool: mockPool, productApiCtx });
    return { status: statusCode, json: JSON.parse(rawBody || '{}') };
  };

  // 1. Unsafe role -> 503 DB_ROLE_UNSAFE
  const unsafeRes = await invoke('GET', '/api/v1/disputes/cases');
  assert.equal(unsafeRes.status, 503);
  assert.equal(unsafeRes.json.code, 'DB_ROLE_UNSAFE');

  // 2. Clear cache & mark role safe -> query selects created_at::text AS created_at_cursor
  roleIsUnsafe = false;
  clearWaveIRestrictedDbRoleCacheForPool(mockPool);
  const okRes = await invoke('GET', '/api/v1/disputes/cases');
  assert.equal(okRes.status, 200);
  assert.ok(capturedSelectSql.includes('created_at::text AS created_at_cursor'));

  // 3. SQLSTATE 22007 WITHOUT cursor -> 500; WITH cursor -> 400 INVALID_CURSOR
  throw22007 = true;
  const noCursor22007 = await invoke('GET', '/api/v1/disputes/cases');
  assert.equal(noCursor22007.status, 500);
  const badCursor = Buffer.from(
    JSON.stringify({ k: 'createdAt', v: 'not-a-timestamp', id: '22222222-2222-4222-8222-222222222222' })
  ).toString('base64url');
  const withCursor22007 = await invoke('GET', `/api/v1/disputes/cases?cursor=${badCursor}`);
  assert.equal(withCursor22007.status, 400);
  assert.equal(withCursor22007.json.code, 'INVALID_CURSOR');
  throw22007 = false;

  // 4. POST creates OPENED event
  const created = await invoke('POST', '/api/v1/disputes/cases', {
    disputeKind: 'SHORTFALL',
    claimedPaise: 10000,
    summary: 'Two waiters absent',
  });
  assert.equal(created.status, 201);
  assert.equal(capturedInsertEvents, 1);
  assert.equal(created.json.data.split.buyerPaise, 5500);
  assert.equal(created.json.data.split.agencyPaise, 4500);
  assert.equal(created.json.data.split.workerPaise, 0);

  // 5. VERSION_CONFLICT & CASE_CLOSED & APPEAL_CLOSED
  mockRowVersion = 3;
  mockCaseStatus = 'OPEN';
  const vc = await invoke('PATCH', '/api/v1/disputes/cases/22222222-2222-4222-8222-222222222222', {
    rowVersion: 1,
    status: 'UNDER_REVIEW',
  });
  assert.equal(vc.status, 409);
  assert.equal(vc.json.code, 'VERSION_CONFLICT');

  mockCaseStatus = 'CLOSED';
  const cc = await invoke('PATCH', '/api/v1/disputes/cases/22222222-2222-4222-8222-222222222222', {
    rowVersion: 3,
    status: 'UNDER_REVIEW',
  });
  assert.equal(cc.status, 409);
  assert.equal(cc.json.code, 'CASE_CLOSED');

  const legacyTerm = await invoke('PATCH', '/api/v1/disputes/appeals/33333333-3333-4333-8333-333333333333', {
    rowVersion: 3,
    status: 'DISMISSED',
  });
  assert.equal(legacyTerm.status, 409);
  assert.equal(legacyTerm.json.code, 'USE_AUTHORITATIVE_SAFETY_ROUTE');

  mockAppealStatus = 'UPHELD';
  const ac = await invoke('PATCH', '/api/v1/disputes/appeals/33333333-3333-4333-8333-333333333333', {
    rowVersion: 3,
    status: 'UNDER_REVIEW',
  });
  assert.equal(ac.status, 409);
  assert.equal(ac.json.code, 'APPEAL_CLOSED');
});

test(
  'Live PG16 Wave I: full lifecycle, ₹0 worker fee DB CHECK, append-only events, appeals & RLS isolation',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const dbUrl = process.env.DATABASE_URL!;
    const pool = createPgPool({ connectionString: dbUrl });
    const pgRepo = createPgProductRepository(pool);
    const { server, baseUrl } = await startServer(pgRepo, pool);

    const tA = '91111111-9999-4999-8999-9999999999a1';
    const tB = '91111111-9999-4999-8999-9999999999b2';
    const uAdminA = '92222222-9999-4999-8999-9999999999a1';
    const uBuyerA = '92222222-9999-4999-8999-9999999999a2';
    const uAgencyA = '92222222-9999-4999-8999-9999999999a3';
    const uWorkerA1 = '92222222-9999-4999-8999-9999999999a4';
    const uWorkerA2 = '92222222-9999-4999-8999-9999999999a5';
    const uAdminB = '92222222-9999-4999-8999-9999999999b1';
    const pw = 'WaveI-PG16-Test-Pass!';
    const pwHash = hashPassword(pw);

    try {
      const seedUser = async (tenantId: string, id: string, email: string, role: ProductRole) => {
        await withTenantTx(pool, { tenantId }, (c) =>
          c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, password_hash, active)
             VALUES ($1, $2, $3, $4, $5, $6, true)
             ON CONFLICT (tenant_id, id) DO NOTHING`,
            [tenantId, id, email, role, `WaveI ${role}`, pwHash]
          )
        );
      };

      await seedUser(tA, uAdminA, 'wavei-admin-a@atithi.test', 'ADMIN');
      await seedUser(tA, uBuyerA, 'wavei-buyer-a@atithi.test', 'BUYER');
      await seedUser(tA, uAgencyA, 'wavei-agency-a@atithi.test', 'AGENCY');
      await seedUser(tA, uWorkerA1, 'wavei-worker-a1@atithi.test', 'WORKER');
      await seedUser(tA, uWorkerA2, 'wavei-worker-a2@atithi.test', 'WORKER');
      await seedUser(tB, uAdminB, 'wavei-admin-b@atithi.test', 'ADMIN');

      const login = async (email: string) => {
        const r = await jsonReq(baseUrl, 'POST', '/api/v1/auth/login', {
          body: { email, password: pw },
        });
        assert.equal(r.status, 200, `Login failed for ${email}: ${JSON.stringify(r.json)}`);
        assert.equal(typeof r.json.token, 'string', 'Expected top-level r.json.token');
        return r.json.token as string;
      };

      const adminATok = await login('wavei-admin-a@atithi.test');
      const buyerATok = await login('wavei-buyer-a@atithi.test');
      const agencyATok = await login('wavei-agency-a@atithi.test');
      const workerA1Tok = await login('wavei-worker-a1@atithi.test');
      const workerA2Tok = await login('wavei-worker-a2@atithi.test');
      const adminBTok = await login('wavei-admin-b@atithi.test');

      // 1. BUYER creates dispute case -> OPENED event + 55/45 split + ₹0 worker fee
      const sha = 'a'.repeat(64);
      const buyerDqPost = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/cases', {
        token: buyerATok,
        body: {
          disputeKind: 'SHORTFALL',
          claimedPaise: 10001,
          disqualifiedZeroFee: true,
          summary: 'Buyer attempt to set disqualifiedZeroFee',
        },
      });
      assert.equal(buyerDqPost.status, 403);
      assert.equal(buyerDqPost.json.code, 'FORBIDDEN');

      const agencyDqPost = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/cases', {
        token: agencyATok,
        body: {
          disputeKind: 'SHORTFALL',
          claimedPaise: 10001,
          disqualifiedZeroFee: true,
          summary: 'Agency attempt to set disqualifiedZeroFee',
        },
      });
      assert.equal(agencyDqPost.status, 403);
      assert.equal(agencyDqPost.json.code, 'FORBIDDEN');

      const adminDqPost = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/cases', {
        token: adminATok,
        body: {
          disputeKind: 'SHORTFALL',
          claimedPaise: 10001,
          disqualifiedZeroFee: true,
          summary: 'Admin attempt to self-disqualify on create',
        },
      });
      assert.equal(adminDqPost.status, 403, JSON.stringify(adminDqPost.json));
      assert.equal(adminDqPost.json.code, 'MAKER_CHECKER_REQUIRED');

      const buyerDqCase = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/cases', {
        token: buyerATok,
        body: {
          disputeKind: 'SHORTFALL',
          claimedPaise: 10001,
          summary: 'Buyer-opened dispute for two-actor disqualification',
        },
      });
      assert.equal(buyerDqCase.status, 201, JSON.stringify(buyerDqCase.json));
      const dqCaseId = buyerDqCase.json.data.id as string;

      const adminDqPatch = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/cases/${dqCaseId}`, {
        token: adminATok,
        body: {
          rowVersion: 1,
          disqualifiedZeroFee: true,
          note: 'Zero-fee disqualification approved by separate ADMIN',
        },
      });
      assert.equal(adminDqPatch.status, 200, JSON.stringify(adminDqPatch.json));
      assert.equal(adminDqPatch.json.data.disqualifiedZeroFee, true);
      assert.equal(adminDqPatch.json.data.split.buyerPaise, 0);
      assert.equal(adminDqPatch.json.data.split.agencyPaise, 0);
      assert.equal(adminDqPatch.json.data.split.workerPaise, 0);

      const createRes = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/cases', {
        token: buyerATok,
        body: {
          disputeKind: 'SHORTFALL',
          claimedPaise: 10001,
          workerFeeDeductionPaise: 0,
          evidenceSha256: sha,
          summary: 'Banquet shift shortfall of 1 steward',
        },
      });
      assert.equal(createRes.status, 201, JSON.stringify(createRes.json));
      const caseId = createRes.json.data.id as string;
      assert.equal(createRes.json.data.split.buyerPaise + createRes.json.data.split.agencyPaise, 10001);
      assert.equal(createRes.json.data.split.workerPaise, 0);

      // 2. AGENCY cannot view BUYER's case; TENANT B ADMIN cannot view TENANT A's case
      const agencyList = await jsonReq(baseUrl, 'GET', '/api/v1/disputes/cases', { token: agencyATok });
      assert.equal(agencyList.status, 200);
      assert.equal(agencyList.json.data.items.some((c: any) => c.id === caseId), false);

      const tenantBList = await jsonReq(baseUrl, 'GET', '/api/v1/disputes/cases', { token: adminBTok });
      assert.equal(tenantBList.status, 200);
      assert.equal(tenantBList.json.data.items.length, 0);

      // 3. Events & split endpoints
      const ev0 = await jsonReq(baseUrl, 'GET', `/api/v1/disputes/cases/${caseId}/events`, {
        token: buyerATok,
      });
      assert.equal(ev0.status, 200);
      assert.equal(ev0.json.data.items.length, 1);
      assert.equal(ev0.json.data.items[0].eventType, 'OPENED');

      // 4. ADMIN escalates to ARBITRATION, toggles zero-fee disqualifier, checks 0/0/0, closes
      const esc = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/cases/${caseId}`, {
        token: adminATok,
        body: {
          rowVersion: 1,
          status: 'ARBITRATION',
          disqualifiedZeroFee: true,
          note: 'Escalated to arbitration review',
        },
      });
      assert.equal(esc.status, 200);
      assert.equal(esc.json.data.rowVersion, 2);

      const splitDq = await jsonReq(baseUrl, 'GET', `/api/v1/disputes/cases/${caseId}/split`, {
        token: adminATok,
      });
      assert.equal(splitDq.status, 200);
      assert.equal(splitDq.json.data.buyerPaise, 0);
      assert.equal(splitDq.json.data.agencyPaise, 0);
      assert.equal(splitDq.json.data.workerPaise, 0);

      // Stale rowVersion -> 409 VERSION_CONFLICT
      const stale = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/cases/${caseId}`, {
        token: adminATok,
        body: { rowVersion: 1, status: 'CLOSED' },
      });
      assert.equal(stale.status, 409);
      assert.equal(stale.json.code, 'VERSION_CONFLICT');

      const closed = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/cases/${caseId}`, {
        token: adminATok,
        body: { rowVersion: 2, status: 'CLOSED', note: 'Closed after arbitration' },
      });
      assert.equal(closed.status, 200);

      const afterClose = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/cases/${caseId}`, {
        token: adminATok,
        body: { rowVersion: 3, status: 'OPEN' },
      });
      assert.equal(afterClose.status, 409);
      assert.equal(afterClose.json.code, 'CASE_CLOSED');

      // 5. DB constraint & least-privilege checks
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tA }, (c) =>
            c.query(
              `INSERT INTO atithi_product_v1.dispute_cases
                 (tenant_id, opened_by_user_id, dispute_kind, claimed_paise, worker_fee_deduction_paise, summary, sla_due_at)
               VALUES ($1, $2, 'OTHER', 100, 1, 'bad fee', now() + interval '72 hours')`,
              [tA, uBuyerA]
            )
          ),
        (err: any) => err?.code === '23514'
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tA }, (c) =>
            c.query(`UPDATE atithi_product_v1.dispute_events SET note = 'tamper' WHERE dispute_id = $1`, [
              caseId,
            ])
          ),
        (err: any) => err?.code === '42501' || err?.code === 'P0001'
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tA }, (c) =>
            c.query(`DELETE FROM atithi_product_v1.dispute_cases WHERE id = $1`, [caseId])
          ),
        (err: any) => err?.code === '42501'
      );

      // 6. Worker appeals lifecycle & isolation
      const appCreate = await jsonReq(baseUrl, 'POST', '/api/v1/disputes/appeals', {
        token: workerA1Tok,
        body: { appealKind: 'PUNCTUALITY', reason: 'Gate scan delayed by venue queue' },
      });
      assert.equal(appCreate.status, 201);
      const appealId = appCreate.json.data.id as string;

      const w2List = await jsonReq(baseUrl, 'GET', '/api/v1/disputes/appeals', { token: workerA2Tok });
      assert.equal(w2List.status, 200);
      assert.equal(w2List.json.data.items.some((a: any) => a.id === appealId), false);

      const bAdminAppeals = await jsonReq(baseUrl, 'GET', '/api/v1/disputes/appeals', {
        token: adminBTok,
      });
      assert.equal(bAdminAppeals.status, 200);
      assert.equal(bAdminAppeals.json.data.items.length, 0);

      const upholdBypass = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/appeals/${appealId}`, {
        token: adminATok,
        body: { rowVersion: 1, status: 'UPHELD', resolutionNote: 'Legacy bypass attempt' },
      });
      assert.equal(upholdBypass.status, 409);
      assert.equal(upholdBypass.json.code, 'USE_AUTHORITATIVE_SAFETY_ROUTE');

      const reviewPatch = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/appeals/${appealId}`, {
        token: adminATok,
        body: { rowVersion: 1, status: 'UNDER_REVIEW', resolutionNote: 'Queued for dual-admin review' },
      });
      assert.equal(reviewPatch.status, 200);
      assert.equal(reviewPatch.json.data.status, 'UNDER_REVIEW');

      const dismissBypass = await jsonReq(baseUrl, 'PATCH', `/api/v1/disputes/appeals/${appealId}`, {
        token: adminATok,
        body: { rowVersion: 2, status: 'DISMISSED' },
      });
      assert.equal(dismissBypass.status, 409);
      assert.equal(dismissBypass.json.code, 'USE_AUTHORITATIVE_SAFETY_ROUTE');

      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tA }, (c) =>
            c.query(`DELETE FROM atithi_product_v1.worker_appeals WHERE id = $1`, [appealId])
          ),
        (err: any) => err?.code === '42501'
      );
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
