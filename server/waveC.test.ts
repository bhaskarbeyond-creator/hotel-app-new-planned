/**
 * AtithiOps V14.53 — Wave C Forced-RLS PG16 & HTTP Validation Tests (`server/waveC.test.ts`)
 *
 * Offline HTTP/RBAC/keyset/PII/masked-ref/TTL/no-DB tests always run cleanly (explicitly
 * stripping inherited DATABASE_URL / PG* env vars inside the no-DB test server).
 * Live PG16 tests run whenever `DATABASE_URL` is set (GitHub CI `postgres16` job) using REAL
 * PostgreSQL-backed product sessions (`createPgProductRepository` + `/api/v1/auth/login`).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
  DEFAULT_KEYSET_LIMIT,
  MAX_KEYSET_LIMIT,
  decodeKeysetCursor,
  encodeKeysetCursor,
  parseKeysetParams,
} from './keyset';
import {
  WAVE_C_DB_ROLE_CACHE_TTL_MS,
  clearWaveCRestrictedDbRoleCacheForPool,
  handleWaveCRequest,
} from './waveCApi';
import {
  clearWaveIRestrictedDbRoleCacheForPool,
  handleWaveIRequest,
} from './waveIApi';
import { resolveAllowedOpsViewTabs } from '../src/components/OpsViewsPanel';

const TEST_SESSION_SECRET = 'wave-c-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-c-test-product-secret-fedcba9876543210';

const TENANT_A = '22222222-2222-4222-8222-2222222222c1';
const ADMIN_A = 'dddddddd-2222-4222-8222-222222222201';
const BUYER_A = 'bbbbbbbb-2222-4222-8222-222222222201';
const AGENCY_A = 'cccccccc-2222-4222-8222-222222222201';
const WORKER_A = 'aaaaaaaa-2222-4222-8222-222222222201';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-c-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_A,
      id: ADMIN_A,
      email: 'admin-a@wavec.test',
      role: 'ADMIN',
      displayName: 'Admin A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: BUYER_A,
      email: 'buyer-a@wavec.test',
      role: 'BUYER',
      displayName: 'Buyer A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: AGENCY_A,
      email: 'agency-a@wavec.test',
      role: 'AGENCY',
      displayName: 'Agency A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: WORKER_A,
      email: 'worker-a@wavec.test',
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

test('[V14.53] Keyset helper: allowlist, base64url cursor round-trip, default 25 and clamp 100', () => {
  const allowlist = {
    createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz' as const, defaultDir: 'desc' as const },
    quotedRatePaise: { sqlExpr: 'quoted_rate_paise', pgType: 'bigint' as const, defaultDir: 'desc' as const },
  };
  const id = crypto.randomUUID();
  const cursor = encodeKeysetCursor('createdAt', '2026-12-27T08:00:00.000Z', id);
  const decoded = decodeKeysetCursor(cursor, 'createdAt');
  assert.equal(decoded.ok, true);
  if (decoded.ok) {
    assert.equal(decoded.cursor.c, 'createdAt');
    assert.equal(decoded.cursor.id, id.toLowerCase());
  }
  assert.equal(decodeKeysetCursor(cursor, 'quotedRatePaise').ok, false);
  assert.equal(decodeKeysetCursor('not!valid!cursor', 'createdAt').ok, false);

  const defParams = parseKeysetParams(new URLSearchParams(), allowlist, 'createdAt');
  assert.equal(defParams.ok, true);
  if (defParams.ok) {
    assert.equal(defParams.params.limit, DEFAULT_KEYSET_LIMIT);
    assert.equal(DEFAULT_KEYSET_LIMIT, 25);
  }

  const clamped = parseKeysetParams(new URLSearchParams('limit=9999'), allowlist, 'createdAt');
  assert.equal(clamped.ok, true);
  if (clamped.ok) {
    assert.equal(clamped.params.limit, MAX_KEYSET_LIMIT);
    assert.equal(MAX_KEYSET_LIMIT, 100);
  }

  const badSort = parseKeysetParams(new URLSearchParams('sort=drop_table'), allowlist, 'createdAt');
  assert.equal(badSort.ok, false);
  if (!badSort.ok) assert.equal(badSort.code, 'INVALID_SORT');

  const protoSort = parseKeysetParams(new URLSearchParams('sort=toString'), allowlist, 'createdAt');
  assert.equal(protoSort.ok, false);
  if (!protoSort.ok) assert.equal(protoSort.code, 'INVALID_SORT');

  // Strict type validation in decodeKeysetCursor (microsecond timestamptz ok, 'abc' rejected)
  const pgTs = '2026-12-27 08:00:00.123456+00';
  const pgCursor = encodeKeysetCursor('createdAt', pgTs, id);
  const pgDecoded = decodeKeysetCursor(pgCursor, 'createdAt', 'timestamptz');
  assert.equal(pgDecoded.ok, true);
  if (pgDecoded.ok) assert.equal(pgDecoded.cursor.v, pgTs);

  const badTsCursor = encodeKeysetCursor('createdAt', 'abc', id);
  assert.equal(decodeKeysetCursor(badTsCursor, 'createdAt', 'timestamptz').ok, false);
  const badBigintCursor = encodeKeysetCursor('quotedRatePaise', '12.5', id);
  assert.equal(decodeKeysetCursor(badBigintCursor, 'quotedRatePaise', 'bigint').ok, false);
  assert.equal(decodeKeysetCursor(encodeKeysetCursor('id', 'not-a-uuid', id), 'id', 'uuid').ok, false);
  assert.equal(decodeKeysetCursor(encodeKeysetCursor('d', '2026-02-30', id), 'd', 'date').ok, false);
});

test('[V14.53] Wave C HTTP: auth, RBAC, keyset errors, masked ref, PII rejection, no-DB 503, and 60s DB role TTL', async () => {
  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const { server, baseUrl } = await startServer(repo);
    try {
      const bareTok = makeBareEngineToken(ADMIN_A, TENANT_A, 'ADMIN');

      // 1. Unauth & bare engine tokens fail closed with 401 on all marketplace endpoints
      for (const ep of [
        '/api/v1/marketplace/quotes',
        '/api/v1/marketplace/compliance-docs',
        '/api/v1/marketplace/assignments',
        '/api/v1/marketplace/standby-claims',
        '/api/v1/marketplace/audit-log',
      ]) {
        const unauth = await jsonReq(baseUrl, ep);
        assert.equal(unauth.status, 401, `Expected 401 unauth on ${ep}`);
        assert.equal(unauth.json?.code, 'UNAUTHORIZED');

        const bare = await jsonReq(baseUrl, ep, { token: bareTok });
        assert.equal(bare.status, 401, `Expected 401 bare engine token on ${ep}`);
        assert.equal(bare.json?.code, 'UNAUTHORIZED');
      }

      const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
      const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
      const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
      const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');

      // 2. WORKER blocked from quotes, compliance-docs, standby-claims, audit-log
      for (const ep of [
        '/api/v1/marketplace/quotes',
        '/api/v1/marketplace/compliance-docs',
        '/api/v1/marketplace/standby-claims',
        '/api/v1/marketplace/audit-log',
      ]) {
        assert.equal((await jsonReq(baseUrl, ep, { token: workerTok })).status, 403, ep);
      }

      // 3. Non-ADMIN blocked from audit-log
      for (const tok of [buyerTok, agencyTok, workerTok]) {
        assert.equal(
          (await jsonReq(baseUrl, '/api/v1/marketplace/audit-log', { token: tok })).status,
          403
        );
      }

      // 4. Invalid sort column & malformed cursor fail closed with 400
      const badSort = await jsonReq(baseUrl, '/api/v1/marketplace/quotes?sort=drop_table', {
        token: adminTok,
      });
      assert.equal(badSort.status, 400);
      assert.equal(badSort.json?.code, 'INVALID_SORT');

      const badCursor = await jsonReq(baseUrl, '/api/v1/marketplace/quotes?cursor=bad!cursor', {
        token: adminTok,
      });
      assert.equal(badCursor.status, 400);
      assert.equal(badCursor.json?.code, 'INVALID_CURSOR');

      // Malformed timestamptz cursor payload ('abc') returns 400 INVALID_CURSOR, never 500
      const malformedTsCursor = encodeKeysetCursor('createdAt', 'abc', crypto.randomUUID());
      const badTsRes = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/quotes?sort=createdAt&cursor=${encodeURIComponent(malformedTsCursor)}`,
        { token: adminTok }
      );
      assert.equal(badTsRes.status, 400);
      assert.equal(badTsRes.json?.code, 'INVALID_CURSOR');

      // BUYER is forbidden from claiming standby pool entries
      const buyerClaim = await jsonReq(baseUrl, '/api/v1/marketplace/standby-claims', {
        method: 'POST',
        token: buyerTok,
        body: { standbyPoolId: crypto.randomUUID(), bookingId: crypto.randomUUID() },
      });
      assert.equal(buyerClaim.status, 403);
      assert.equal(buyerClaim.json?.code, 'FORBIDDEN');

      // 5. Raw / unmasked compliance doc refs rejected with 400 INVALID_MASKED_REF
      for (const badRef of ['123456789012', 'GSTIN27ABCDE', 'fss-1234', 'AB-12']) {
        const res = await jsonReq(baseUrl, '/api/v1/marketplace/compliance-docs', {
          method: 'POST',
          token: agencyTok,
          body: {
            docType: 'FSSAI',
            refMasked: badRef,
            expiryDate: '2028-06-30',
          },
        });
        assert.equal(res.status, 400, `Expected 400 for refMasked=${badRef}`);
        assert.equal(res.json?.code, 'INVALID_MASKED_REF');
      }

      // 6. Obvious raw PII in quote notes rejected with 400 NOTES_CONTAIN_PII
      const piiRes = await jsonReq(baseUrl, '/api/v1/marketplace/quotes', {
        method: 'POST',
        token: agencyTok,
        body: {
          bookingId: crypto.randomUUID(),
          quotedRatePaise: 95000,
          headcount: 10,
          notes: 'Reach supervisor at 9876543210 or PAN ABCDE1234F',
        },
      });
      assert.equal(piiRes.status, 400);
      assert.equal(piiRes.json?.code, 'NOTES_CONTAIN_PII');
      assert.ok(!piiRes.text.includes('9876543210'));

      // 7. No-DB returns 503 DB_UNAVAILABLE
      const noDbQuotes = await jsonReq(baseUrl, '/api/v1/marketplace/quotes', { token: adminTok });
      assert.equal(noDbQuotes.status, 503);
      assert.equal(noDbQuotes.json?.code, 'DB_UNAVAILABLE');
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
  clearWaveCRestrictedDbRoleCacheForPool(mockPool);
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;

  const ttlServer = http.createServer(async (req, res) => {
    const handled = await handleWaveCRequest(req, res, { pool: mockPool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => ttlServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (ttlServer.address() as AddressInfo).port;
    const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');

    const r1 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/marketplace/quotes', {
      token: adminTok,
    });
    assert.equal(r1.status, 200);
    assert.equal(probeCount, 1);

    escalated = true;
    fakeNow += WAVE_C_DB_ROLE_CACHE_TTL_MS - 1_000;
    const r2 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/marketplace/quotes', {
      token: adminTok,
    });
    assert.equal(r2.status, 200);
    assert.equal(probeCount, 1);

    fakeNow += 2_000;
    const r3 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/marketplace/quotes', {
      token: adminTok,
    });
    assert.equal(r3.status, 503);
    assert.equal(r3.json?.code, 'DB_ROLE_UNSAFE');
    assert.equal(probeCount, 2);
  } finally {
    Date.now = realNow;
    clearWaveCRestrictedDbRoleCacheForPool(mockPool);
    await stopServer(ttlServer);
  }
});

test(
  '[V14.53] Wave C PG16: compliance gating, GiST cross-agency overlap, concurrent standby claim, keyset pagination, RLS, append-only audit log',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL });
    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const propA1 = crypto.randomUUID();

    const ids = {
      adminA: crypto.randomUUID(),
      adminA2: crypto.randomUUID(),
      adminB: crypto.randomUUID(),
      buyerA1: crypto.randomUUID(),
      agencyA1: crypto.randomUUID(),
      agencyA2: crypto.randomUUID(),
      workerA1: crypto.randomUUID(),
      bookingA1: crypto.randomUUID(),
      bookingA2: crypto.randomUUID(),
      standbyPoolA1: crypto.randomUUID(),
    };
    const pw = `WaveC-${runTag}-9!`;
    const pwHash = hashPassword(pw);
    const emails = {
      adminA: `wc-admin-a-${runTag}@wavec.test`,
      adminA2: `wc-admin-a2-${runTag}@wavec.test`,
      adminB: `wc-admin-b-${runTag}@wavec.test`,
      buyerA1: `wc-buyer-1-${runTag}@wavec.test`,
      agencyA1: `wc-agency-1-${runTag}@wavec.test`,
      agencyA2: `wc-agency-2-${runTag}@wavec.test`,
      workerA1: `wc-worker-1-${runTag}@wavec.test`,
    };

    await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
      const users = [
        [ids.adminA, emails.adminA, 'ADMIN', 'Admin A', null],
        [ids.adminA2, emails.adminA2, 'ADMIN', 'Admin A2 Checker', null],
        [ids.buyerA1, emails.buyerA1, 'BUYER', 'Buyer A1', propA1],
        [ids.agencyA1, emails.agencyA1, 'AGENCY', 'Agency A1', null],
        [ids.agencyA2, emails.agencyA2, 'AGENCY', 'Agency A2', null],
        [ids.workerA1, emails.workerA1, 'WORKER', 'Worker A1', null],
      ] as const;
      for (const [id, email, role, displayName, propertyId] of users) {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [tenantA, id, email, role, displayName, propertyId, pwHash]
        );
      }

      const startsAt = new Date(Date.now() + 3600_000).toISOString();
      const endsAt = new Date(Date.now() + 6 * 3600_000).toISOString();
      for (const [bid, title] of [
        [ids.bookingA1, 'Wave C Gala 1'],
        [ids.bookingA2, 'Wave C Gala 2'],
      ] as const) {
        await client.query(
          `INSERT INTO atithi_product_v1.bookings
             (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
           VALUES ($1, $2, $3, $1, $4, $5, 'BANQUET_SERVER', 10, $6, $7, 'OPEN', 1)`,
          [tenantA, bid, ids.buyerA1, propA1, title, startsAt, endsAt]
        );
      }

      await client.query(
        `INSERT INTO atithi_product_v1.agency_standby_pool
           (tenant_id, id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status)
         VALUES ($1, $2, $3, 'WKR-8821', 'Banquet Server', 1, 'READY')`,
        [tenantA, ids.standbyPoolA1, ids.agencyA1]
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
      const adminA2Tok = await login(emails.adminA2);
      const adminBTok = await login(emails.adminB);
      const buyer1Tok = await login(emails.buyerA1);
      const agency1Tok = await login(emails.agencyA1);
      const agency2Tok = await login(emails.agencyA2);

      // 1. Expired compliance doc blocks BOTH quote accept and worker assignment (409 COMPLIANCE_EXPIRED)
      const expDoc = await jsonReq(baseUrl, '/api/v1/marketplace/compliance-docs', {
        method: 'POST',
        token: adminATok,
        body: {
          agencyUserId: ids.agencyA1,
          docType: 'FSSAI',
          refMasked: 'FSS-1A2B3C',
          expiryDate: '2024-01-01',
          status: 'VERIFIED',
        },
      });
      assert.equal(expDoc.status, 201);
      assert.equal((expDoc.json?.data as { status: string }).status, 'PENDING');
      const expDocId = String((expDoc.json?.data as { id: string }).id);
      const expReview = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/compliance-docs/${expDocId}/review`,
        {
          method: 'POST',
          token: adminA2Tok,
          body: { decision: 'VERIFIED', reviewNote: 'Expired test doc checked by 2nd admin' },
        }
      );
      assert.equal(expReview.status, 201);
      assert.equal((expReview.json?.data as { effectiveStatus: string }).effectiveStatus, 'EXPIRED');

      const q1 = await jsonReq(baseUrl, '/api/v1/marketplace/quotes', {
        method: 'POST',
        token: agency1Tok,
        body: {
          bookingId: ids.bookingA1,
          quotedRatePaise: 90000,
          headcount: 10,
          notes: 'Standard banquet brigade',
        },
      });
      assert.equal(q1.status, 201);
      const q1Id = String((q1.json?.data as { id: string }).id);

      const q1AcceptExpired = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/quotes/${q1Id}/accept`,
        { method: 'POST', token: buyer1Tok }
      );
      assert.equal(q1AcceptExpired.status, 409);
      assert.equal(q1AcceptExpired.json?.code, 'COMPLIANCE_EXPIRED');

      const shiftStart = '2027-01-15T10:00:00.000Z';
      const shiftEnd = '2027-01-15T18:00:00.000Z';
      const assignExpired = await jsonReq(baseUrl, '/api/v1/marketplace/assignments', {
        method: 'POST',
        token: agency1Tok,
        body: {
          bookingId: ids.bookingA1,
          workerUserId: ids.workerA1,
          shiftStart,
          shiftEnd,
        },
      });
      assert.equal(assignExpired.status, 409);
      assert.equal(assignExpired.json?.code, 'COMPLIANCE_EXPIRED');

      // 2. Agency cannot self-verify compliance doc (forced PENDING)
      const selfDoc = await jsonReq(baseUrl, '/api/v1/marketplace/compliance-docs', {
        method: 'POST',
        token: agency1Tok,
        body: {
          docType: 'LABOUR_LICENSE',
          refMasked: 'LAB-9F8E7D',
          expiryDate: '2029-12-31',
          status: 'VERIFIED',
        },
      });
      assert.equal(selfDoc.status, 201);
      assert.equal((selfDoc.json?.data as { status: string }).status, 'PENDING');

      // 3. Submit PENDING compliance docs as Admin A, reject self-review, then verify via 2nd Admin checker
      for (const agId of [ids.agencyA1, ids.agencyA2]) {
        const okDoc = await jsonReq(baseUrl, '/api/v1/marketplace/compliance-docs', {
          method: 'POST',
          token: adminATok,
          body: {
            agencyUserId: agId,
            docType: 'LABOUR_LICENSE',
            refMasked: 'LIC-A1B2C3',
            expiryDate: '2029-12-31',
            status: 'VERIFIED',
          },
        });
        assert.equal(okDoc.status, 201);
        assert.equal((okDoc.json?.data as { status: string }).status, 'PENDING');
        const okDocId = String((okDoc.json?.data as { id: string }).id);
        const selfRev = await jsonReq(
          baseUrl,
          `/api/v1/marketplace/compliance-docs/${okDocId}/review`,
          {
            method: 'POST',
            token: adminATok,
            body: { decision: 'VERIFIED' },
          }
        );
        assert.equal(selfRev.status, 403);
        assert.equal(selfRev.json?.code, 'MAKER_CHECKER_REQUIRED');
        const checkerRev = await jsonReq(
          baseUrl,
          `/api/v1/marketplace/compliance-docs/${okDocId}/review`,
          {
            method: 'POST',
            token: adminA2Tok,
            body: { decision: 'VERIFIED', reviewNote: 'Verified by independent admin checker' },
          }
        );
        assert.equal(checkerRev.status, 201);
        assert.equal((checkerRev.json?.data as { effectiveStatus: string }).effectiveStatus, 'VERIFIED');
      }

      // 3b. Assignment before quote acceptance is blocked with 403 QUOTE_NOT_ACCEPTED
      const preAcceptAssign = await jsonReq(baseUrl, '/api/v1/marketplace/assignments', {
        method: 'POST',
        token: agency1Tok,
        body: {
          bookingId: ids.bookingA1,
          workerUserId: ids.workerA1,
          shiftStart,
          shiftEnd,
        },
      });
      assert.equal(preAcceptAssign.status, 403);
      assert.equal(preAcceptAssign.json?.code, 'QUOTE_NOT_ACCEPTED');

      // Quote accept now succeeds (200) under restricted app_runtime role (advisory lock, no FOR UPDATE)
      const q1Accepted = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/quotes/${q1Id}/accept`,
        { method: 'POST', token: buyer1Tok }
      );
      assert.equal(q1Accepted.status, 200);
      assert.equal((q1Accepted.json?.data as { status: string }).status, 'ACCEPTED');

      // 3c. Assignment rejects non-WORKER userId (400 INVALID_WORKER) and missing worker (404 WORKER_NOT_FOUND)
      const nonWorkerAssign = await jsonReq(baseUrl, '/api/v1/marketplace/assignments', {
        method: 'POST',
        token: agency1Tok,
        body: {
          bookingId: ids.bookingA1,
          workerUserId: ids.buyerA1,
          shiftStart,
          shiftEnd,
        },
      });
      assert.equal(nonWorkerAssign.status, 400);
      assert.equal(nonWorkerAssign.json?.code, 'INVALID_WORKER');

      const missingWorkerAssign = await jsonReq(baseUrl, '/api/v1/marketplace/assignments', {
        method: 'POST',
        token: agency1Tok,
        body: {
          bookingId: ids.bookingA1,
          workerUserId: crypto.randomUUID(),
          shiftStart,
          shiftEnd,
        },
      });
      assert.equal(missingWorkerAssign.status, 404);
      assert.equal(missingWorkerAssign.json?.code, 'WORKER_NOT_FOUND');

      // Create & accept second quote for agency2 so both agencies hold accepted quotes for overlap test
      const q2 = await jsonReq(baseUrl, '/api/v1/marketplace/quotes', {
        method: 'POST',
        token: agency2Tok,
        body: {
          bookingId: ids.bookingA2,
          quotedRatePaise: 120000,
          headcount: 12,
        },
      });
      assert.equal(q2.status, 201);
      const q2Id = String((q2.json?.data as { id: string }).id);
      const q2Accepted = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/quotes/${q2Id}/accept`,
        { method: 'POST', token: buyer1Tok }
      );
      assert.equal(q2Accepted.status, 200);

      // 3d. Keyset microsecond precision: 2 quotes sharing the exact same millisecond
      const microAId = crypto.randomUUID();
      const microBId = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.shift_quotes
             (id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status, created_at, updated_at)
           VALUES
             ($1, $3, $4, $5, 70001, 4, 'DECLINED', '2027-02-01 12:00:00.123100+00'::timestamptz, '2027-02-01 12:00:00.123100+00'::timestamptz),
             ($2, $3, $4, $5, 70002, 4, 'EXPIRED', '2027-02-01 12:00:00.123900+00'::timestamptz, '2027-02-01 12:00:00.123900+00'::timestamptz)`,
          [microAId, microBId, tenantA, ids.bookingA1, ids.agencyA1]
        );
      });

      const msPage1 = await jsonReq(
        baseUrl,
        '/api/v1/marketplace/quotes?sort=createdAt&dir=desc&limit=1',
        { token: adminATok }
      );
      assert.equal(msPage1.status, 200);
      const mp1 = msPage1.json?.data as { items: Array<{ id: string }>; nextCursor: string | null };
      assert.equal(mp1.items[0].id, microBId);
      assert.ok(mp1.nextCursor);
      const v2Page = await jsonReq(baseUrl, '/api/v1/marketplace/v2/quotes?sort=createdAt&dir=desc&limit=1', { token: adminATok });
      assert.equal(v2Page.status, 200);
      const v2Quote = (v2Page.json?.data as {items: Array<Record<string,unknown>>}).items[0];
      assert.equal(v2Quote.id, microBId);
      assert.equal(v2Quote.quotedRatePaise, '70002');
      assert.equal((mp1.items[0] as Record<string, unknown>).quotedRatePaise, 70002);
      assert.deepEqual(Object.keys(v2Quote).sort(), ['id','headcount','status','quotedRatePaise','createdAt'].sort());


      const msPage2 = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/quotes?sort=createdAt&dir=desc&limit=1&cursor=${encodeURIComponent(mp1.nextCursor!)}`,
        { token: adminATok }
      );
      assert.equal(msPage2.status, 200);
      const mp2 = msPage2.json?.data as { items: Array<{ id: string }> };
      assert.equal(mp2.items[0].id, microAId);

      // Malformed timestamptz cursor rejected with 400 INVALID_CURSOR
      const badPgCursor = encodeKeysetCursor('createdAt', 'abc', crypto.randomUUID());
      const badPgRes = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/quotes?sort=createdAt&cursor=${encodeURIComponent(badPgCursor)}`,
        { token: adminATok }
      );
      assert.equal(badPgRes.status, 400);
      assert.equal(badPgRes.json?.code, 'INVALID_CURSOR');

      const page1 = await jsonReq(
        baseUrl,
        '/api/v1/marketplace/quotes?sort=quotedRatePaise&dir=desc&limit=1',
        { token: adminATok }
      );
      assert.equal(page1.status, 200);
      const p1Data = page1.json?.data as { items: Array<{ id: string }>; nextCursor: string | null };
      assert.equal(p1Data.items.length, 1);
      assert.ok(p1Data.nextCursor, 'Expected nextCursor on page 1');

      const page2 = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/quotes?sort=quotedRatePaise&dir=desc&limit=1&cursor=${encodeURIComponent(p1Data.nextCursor!)}`,
        { token: adminATok }
      );
      assert.equal(page2.status, 200);
      const p2Data = page2.json?.data as { items: Array<{ id: string }>; nextCursor: string | null };
      assert.equal(p2Data.items.length, 1);
      assert.notEqual(p1Data.items[0].id, p2Data.items[0].id);

      // 4. Cross-agency concurrent worker overlap rejected (409 WORKER_SHIFT_CONFLICT via GiST)
      const [ovA, ovB] = await Promise.all([
        jsonReq(baseUrl, '/api/v1/marketplace/assignments', {
          method: 'POST',
          token: agency1Tok,
          body: {
            bookingId: ids.bookingA1,
            workerUserId: ids.workerA1,
            shiftStart,
            shiftEnd,
          },
        }),
        jsonReq(baseUrl, '/api/v1/marketplace/assignments', {
          method: 'POST',
          token: agency2Tok,
          body: {
            bookingId: ids.bookingA2,
            workerUserId: ids.workerA1,
            shiftStart: '2027-01-15T14:00:00.000Z',
            shiftEnd: '2027-01-15T20:00:00.000Z',
          },
        }),
      ]);
      const statuses = [ovA.status, ovB.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409]);
      const conflictRes = ovA.status === 409 ? ovA : ovB;
      const winRes = ovA.status === 201 ? ovA : ovB;
      assert.equal(conflictRes.json?.code, 'WORKER_SHIFT_CONFLICT');
      const winAssignId = String((winRes.json?.data as { id: string }).id);
      const winTok = ovA.status === 201 ? agency1Tok : agency2Tok;

      // Release frees the window
      const rel = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/assignments/${winAssignId}/release`,
        { method: 'POST', token: winTok }
      );
      assert.equal(rel.status, 200);
      assert.equal((rel.json?.data as { status: string }).status, 'RELEASED');

      const reAssign = await jsonReq(baseUrl, '/api/v1/marketplace/assignments', {
        method: 'POST',
        token: agency2Tok,
        body: {
          bookingId: ids.bookingA2,
          workerUserId: ids.workerA1,
          shiftStart,
          shiftEnd,
        },
      });
      assert.equal(reAssign.status, 201);

      // 5. Standby claim authorization: BUYER and rival AGENCY get 403 FORBIDDEN
      const buyerClaim = await jsonReq(baseUrl, '/api/v1/marketplace/standby-claims', {
        method: 'POST',
        token: buyer1Tok,
        body: { standbyPoolId: ids.standbyPoolA1, bookingId: ids.bookingA1 },
      });
      assert.equal(buyerClaim.status, 403);
      assert.equal(buyerClaim.json?.code, 'FORBIDDEN');

      const rivalClaim = await jsonReq(baseUrl, '/api/v1/marketplace/standby-claims', {
        method: 'POST',
        token: agency2Tok,
        body: { standbyPoolId: ids.standbyPoolA1, bookingId: ids.bookingA2 },
      });
      assert.equal(rivalClaim.status, 404);
      assert.equal(rivalClaim.json?.code, 'NOT_FOUND');

      // Concurrent standby double-claim by owning agency & admin rejected (409 STANDBY_ALREADY_CLAIMED)
      const [cl1, cl2] = await Promise.all([
        jsonReq(baseUrl, '/api/v1/marketplace/standby-claims', {
          method: 'POST',
          token: agency1Tok,
          body: { standbyPoolId: ids.standbyPoolA1, bookingId: ids.bookingA1 },
        }),
        jsonReq(baseUrl, '/api/v1/marketplace/standby-claims', {
          method: 'POST',
          token: adminATok,
          body: { standbyPoolId: ids.standbyPoolA1, bookingId: ids.bookingA1 },
        }),
      ]);
      assert.deepEqual([cl1.status, cl2.status].sort((a, b) => a - b), [201, 409]);
      const claimConflict = cl1.status === 409 ? cl1 : cl2;
      const claimWin = cl1.status === 201 ? cl1 : cl2;
      assert.equal(claimConflict.json?.code, 'STANDBY_ALREADY_CLAIMED');
      const claimId = String((claimWin.json?.data as { id: string }).id);
      const claimOwnerTok = cl1.status === 201 ? agency1Tok : adminATok;

      // Release allows re-claim by owning agency
      const relClaim = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/standby-claims/${claimId}/release`,
        { method: 'POST', token: claimOwnerTok }
      );
      assert.equal(relClaim.status, 200);
      const reClaim = await jsonReq(baseUrl, '/api/v1/marketplace/standby-claims', {
        method: 'POST',
        token: agency1Tok,
        body: { standbyPoolId: ids.standbyPoolA1, bookingId: ids.bookingA1 },
      });
      assert.equal(reClaim.status, 201);

      // 6. Cross-tenant RLS isolation: Tenant B sees zero Tenant A rows across all resources
      for (const ep of [
        '/api/v1/marketplace/quotes',
        '/api/v1/marketplace/compliance-docs',
        '/api/v1/marketplace/assignments',
        '/api/v1/marketplace/standby-claims',
        '/api/v1/marketplace/audit-log',
      ]) {
        const resB = await jsonReq(baseUrl, ep, { token: adminBTok });
        assert.equal(resB.status, 200, ep);
        assert.equal((resB.json?.data as { items: unknown[] }).items.length, 0, `RLS leak on ${ep}`);
      }

      // 7. Keyset pagination on audit log + append-only enforcement
      const auditPage1 = await jsonReq(baseUrl, '/api/v1/marketplace/audit-log?limit=2', {
        token: adminATok,
      });
      assert.equal(auditPage1.status, 200);
      const ap1 = auditPage1.json?.data as { items: Array<{ id: string }>; nextCursor: string | null };
      assert.equal(ap1.items.length, 2);
      assert.ok(ap1.nextCursor);

      const auditPage2 = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/audit-log?limit=2&cursor=${encodeURIComponent(ap1.nextCursor!)}`,
        { token: adminATok }
      );
      assert.equal(auditPage2.status, 200);
      const ap2 = auditPage2.json?.data as { items: Array<{ id: string }> };
      assert.ok(ap2.items.length >= 1);
      assert.ok(!ap2.items.some((r) => ap1.items.some((x) => x.id === r.id)));

      const sampleAuditId = ap1.items[0].id;
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
            client.query(
              `UPDATE atithi_product_v1.marketplace_audit_log SET action = 'TAMPERED' WHERE id = $1`,
              [sampleAuditId]
            )
          ),
        (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code))
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
            client.query(`DELETE FROM atithi_product_v1.marketplace_audit_log WHERE id = $1`, [
              sampleAuditId,
            ])
          ),
        (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code))
      );
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);

test('[V4-08S.3] Constant-time internal bearer auth, BUYER compliance-doc scope, Maker!=Checker guards & OpsViewsPanel role clamp', async () => {
  // 1. server/index.ts uses constant-time isAuthorizedBearer on all 5 internal bearer endpoints
  const indexSrc = fs.readFileSync(path.join(process.cwd(), 'server/index.ts'), 'utf8');
  assert.equal(/!==\s*`Bearer \$\{internalApiToken\}`/.test(indexSrc), false);
  assert.equal(/===\s*`Bearer \$\{internalApiToken\}`/.test(indexSrc), false);
  const bearerMatches = indexSrc.match(/isAuthorizedBearer\(authHeader,\s*internalApiToken\)/g) ?? [];
  assert.equal(bearerMatches.length, 5, 'All 5 internal bearer routes must use isAuthorizedBearer');

  const internalToken = 'v4-08s3-internal-token-0123456789abcdef';
  const authServer = createAtithiOpsServer({
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    internalApiToken: internalToken,
    qrSigningSecret: 'v4-08s3-qr-secret-0123456789abcdef',
    overrideSigningSecret: 'v4-08s3-override-secret-0123456789',
    serverKycPepper: 'v4-08s3-kyc-pepper-0123456789abcdef',
  });
  await new Promise<void>((resolve) => authServer.listen(0, '127.0.0.1', resolve));
  try {
    const authUrl = `http://127.0.0.1:${(authServer.address() as AddressInfo).port}`;
    const flipped = internalToken.slice(0, -1) + (internalToken.endsWith('f') ? 'e' : 'f');
    for (const ep of [
      '/api/qr/mint',
      '/api/qr/verify',
      '/api/overrides/sign',
      '/api/settlements/evaluate',
    ]) {
      for (const badTok of ['', 'short', flipped]) {
        const res = await jsonReq(authUrl, ep, {
          method: 'POST',
          token: badTok || undefined,
          headers: { 'x-tenant-id': TENANT_A },
          body: {},
        });
        assert.equal(res.status, 401, `expected 401 for ${ep} with bad token`);
        assert.equal(res.json?.error, 'UNAUTHORIZED');
      }
    }
  } finally {
    await stopServer(authServer);
  }

  // 2 & 3. server/waveCApi.ts BUYER compliance-doc scope + ADMIN creation forced to PENDING
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    repository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
  });
  const capturedQueries: Array<{ text: string; params: unknown[] }> = [];
  const runFakeCQuery = async (text: string, params?: unknown[]) => {
    const sql = String(text);
    capturedQueries.push({ text: sql, params: params ?? [] });
    if (sql.includes('pg_roles') || sql.includes('rolsuper')) {
      return {
        rows: [{ rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false, rolcanlogin: true }],
        rowCount: 1,
        command: 'SELECT',
        oid: 0,
        fields: [],
      } as never;
    }
    if (sql.includes('SELECT property_id FROM atithi_product_v1.users')) {
      return { rows: [{ property_id: 'eeeeeeee-2222-4222-8222-222222222201' }], rowCount: 1 } as never;
    }
    if (sql.includes('INSERT INTO atithi_product_v1.agency_compliance_docs')) {
      const p = params ?? [];
      return {
        rows: [{
          id: p[0],
          tenant_id: p[1],
          agency_user_id: p[2],
          submitted_by_user_id: p[3],
          doc_type: p[4],
          ref_masked: p[5],
          expiry_date: p[6],
          status: p[7],
          created_at: new Date().toISOString(),
        }],
        rowCount: 1,
      } as never;
    }
    return { rows: [], rowCount: 0 } as never;
  };
  const fakePoolC: QueryablePool = {
    async connect() {
      return { query: runFakeCQuery, release() {} } as never;
    },
    query: runFakeCQuery,
    async end() {},
  };
  clearWaveCRestrictedDbRoleCacheForPool(fakePoolC);
  const waveCServer = http.createServer(async (req, res) => {
    const handled = await handleWaveCRequest(req, res, { pool: fakePoolC, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => waveCServer.listen(0, '127.0.0.1', resolve));
  try {
    const urlC = `http://127.0.0.1:${(waveCServer.address() as AddressInfo).port}`;
    const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
    const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');

    // BUYER GET /compliance-docs must NOT use WHERE TRUE; must scope via bookings/quotes/assignments
    const listRes = await jsonReq(urlC, '/api/v1/marketplace/compliance-docs', { token: buyerTok });
    assert.equal(listRes.status, 200);
    const docsQuery = capturedQueries.find((q) =>
      q.text.includes('FROM atithi_product_v1.agency_compliance_docs')
    );
    assert.ok(docsQuery, 'Expected compliance-docs SELECT query');
    assert.equal(/\bWHERE\s+TRUE\b/i.test(docsQuery.text), false, 'BUYER must never get WHERE TRUE');
    assert.ok(docsQuery.text.includes('atithi_product_v1.shift_quotes'));
    assert.ok(docsQuery.text.includes('atithi_product_v1.worker_shift_assignments'));
    assert.ok(docsQuery.text.includes("('ACTIVE', 'CONFIRMED')"));
    assert.ok(docsQuery.text.includes('b.buyer_user_id'));
    assert.ok(docsQuery.text.includes('b.property_id'));
    assert.ok(docsQuery.params.includes(BUYER_A));

    // ADMIN POST /compliance-docs sending status='VERIFIED' MUST still be stored as PENDING
    const createRes = await jsonReq(urlC, '/api/v1/marketplace/compliance-docs', {
      method: 'POST',
      token: adminTok,
      body: {
        agencyUserId: AGENCY_A,
        docType: 'FSSAI',
        refMasked: 'FSS-1A2B3C',
        expiryDate: '2029-12-31',
        status: 'VERIFIED',
      },
    });
    assert.equal(createRes.status, 201);
    assert.equal((createRes.json?.data as { status: string }).status, 'PENDING');
    const insQuery = capturedQueries.find((q) =>
      q.text.includes('INSERT INTO atithi_product_v1.agency_compliance_docs')
    );
    assert.ok(insQuery);
    assert.equal(insQuery.params[3], ADMIN_A, 'submitted_by_user_id must record principal.userId');
    assert.equal(insQuery.params[7], 'PENDING', 'Maker != Checker: ADMIN creation must persist PENDING');
    const auditQuery = capturedQueries.find((q) =>
      q.text.includes('INSERT INTO atithi_product_v1.marketplace_audit_log')
    );
    assert.ok(auditQuery);
    assert.ok(String(auditQuery.params[6]).includes('"status":"PENDING"'));
  } finally {
    clearWaveCRestrictedDbRoleCacheForPool(fakePoolC);
    await stopServer(waveCServer);
  }

  // 4. server/waveIApi.ts Maker != Checker on disqualifiedZeroFee and manual dispute closure
  const ADMIN_B = 'dddddddd-2222-4222-8222-222222222202';
  const repoI = createInMemoryProductRepository({
    seedUsers: [
      { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@wavei.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash: hashPassword('pass-1234') },
      { tenantId: TENANT_A, id: ADMIN_B, email: 'admin-b@wavei.test', role: 'ADMIN', displayName: 'Admin B', propertyId: null, passwordHash: hashPassword('pass-1234') },
      { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@wavei.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash: hashPassword('pass-1234') },
    ],
  });
  const ctxI = createProductApiContext({
    repository: repoI,
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
  });
  const caseId = crypto.randomUUID();
  const runFakeIQuery = async (text: string, params?: unknown[]) => {
    const sql = String(text);
    if (sql.includes('pg_roles') || sql.includes('rolsuper')) {
      return {
        rows: [{ rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false, rolcanlogin: true }],
        rowCount: 1,
        command: 'SELECT',
        oid: 0,
        fields: [],
      } as never;
    }
    if (sql.includes('SELECT id, opened_by_user_id, status')) {
      return {
        rows: [{
          id: caseId,
          opened_by_user_id: ADMIN_A,
          status: 'ARBITRATION',
          evidence_sha256: null,
          disqualified_zero_fee: false,
          row_version: 1,
        }],
        rowCount: 1,
      } as never;
    }
    if (sql.includes('UPDATE atithi_product_v1.dispute_cases')) {
      const p = params ?? [];
      return {
        rows: [{
          id: caseId,
          tenant_id: TENANT_A,
          booking_id: null,
          opened_by_user_id: ADMIN_A,
          dispute_kind: 'SHORTFALL',
          status: p[0],
          claimed_paise: 10000,
          worker_fee_deduction_paise: 0,
          disqualified_zero_fee: p[2],
          recovery_split_buyer_pct: 55,
          recovery_split_agency_pct: 45,
          evidence_sha256: p[1],
          summary: 'Test dispute',
          sla_due_at: new Date().toISOString(),
          row_version: 2,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }],
        rowCount: 1,
      } as never;
    }
    return { rows: [], rowCount: 0 } as never;
  };
  const fakePoolI: QueryablePool = {
    async connect() {
      return { query: runFakeIQuery, release() {} } as never;
    },
    query: runFakeIQuery,
    async end() {},
  };
  clearWaveIRestrictedDbRoleCacheForPool(fakePoolI);
  const waveIServer = http.createServer(async (req, res) => {
    const handled = await handleWaveIRequest(req, res, { pool: fakePoolI, productApiCtx: ctxI });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => waveIServer.listen(0, '127.0.0.1', resolve));
  try {
    const urlI = `http://127.0.0.1:${(waveIServer.address() as AddressInfo).port}`;
    const adminATok = await issueProductToken(repoI, ADMIN_A, TENANT_A, 'ADMIN');
    const adminBTok = await issueProductToken(repoI, ADMIN_B, TENANT_A, 'ADMIN');

    // ADMIN cannot self-approve disqualifiedZeroFee on creation
    const selfDqPost = await jsonReq(urlI, '/api/v1/disputes/cases', {
      method: 'POST',
      token: adminATok,
      body: {
        disputeKind: 'SHORTFALL',
        claimedPaise: 10000,
        disqualifiedZeroFee: true,
        summary: 'Admin self-disqualify attempt',
      },
    });
    assert.equal(selfDqPost.status, 403);
    assert.equal(selfDqPost.json?.code, 'MAKER_CHECKER_REQUIRED');

    // ADMIN_A cannot close or toggle disqualifiedZeroFee on a dispute opened by ADMIN_A
    for (const patchBody of [
      { rowVersion: 1, status: 'CLOSED', note: 'Self close attempt' },
      { rowVersion: 1, disqualifiedZeroFee: true, note: 'Self disqualify attempt' },
    ]) {
      const selfPatch = await jsonReq(urlI, `/api/v1/disputes/cases/${caseId}`, {
        method: 'PATCH',
        token: adminATok,
        body: patchBody,
      });
      assert.equal(selfPatch.status, 403);
      assert.equal(selfPatch.json?.code, 'MAKER_CHECKER_REQUIRED');
    }

    // Distinct checker ADMIN_B CAN approve/close ADMIN_A's dispute
    const checkerPatch = await jsonReq(urlI, `/api/v1/disputes/cases/${caseId}`, {
      method: 'PATCH',
      token: adminBTok,
      body: { rowVersion: 1, status: 'CLOSED', disqualifiedZeroFee: true, note: 'Checker approved' },
    });
    assert.equal(checkerPatch.status, 200);
  } finally {
    clearWaveIRestrictedDbRoleCacheForPool(fakePoolI);
    await stopServer(waveIServer);
  }

  // 5. OpsViewsPanel internally clamps caller-supplied allowedTabs against role allowlist
  assert.deepEqual(
    resolveAllowedOpsViewTabs('BUYER', ['fraud-monitor', 'preprod-gates', 'statutory']),
    []
  );
  assert.deepEqual(
    resolveAllowedOpsViewTabs('BUYER', ['fraud-monitor', 'event-quotes', 'agency-alerts']),
    ['event-quotes']
  );
  assert.deepEqual(
    resolveAllowedOpsViewTabs('AGENCY', ['live-roster', 'fraud-monitor', 'preprod-gates']),
    []
  );
  assert.deepEqual(
    resolveAllowedOpsViewTabs('AGENCY', ['event-quotes', 'agency-alerts', 'statutory']),
    ['agency-alerts']
  );
  assert.deepEqual(resolveAllowedOpsViewTabs('WORKER', ['event-quotes', 'agency-alerts']), []);
  assert.deepEqual(resolveAllowedOpsViewTabs(undefined, ['fraud-monitor', 'live-roster']), []);
  assert.deepEqual(resolveAllowedOpsViewTabs('ADMIN', ['live-roster', 'fraud-monitor']), [
    'live-roster',
    'fraud-monitor',
  ]);
});

test('[V4-08S.4] Migration 025 append-only compliance reviews, Maker!=Checker /review, latest effectiveStatus & BUYER column privacy', async () => {
  const root = process.cwd();
  const mig025 = fs.readFileSync(
    path.join(root, 'db/migrations/025_v4_08s4_compliance_reviews.sql'),
    'utf8'
  );
  assert.ok(mig025.includes('CREATE TABLE IF NOT EXISTS atithi_product_v1.agency_compliance_doc_reviews'));
  assert.ok(mig025.includes("decision IN ('VERIFIED', 'REJECTED')"));
  assert.ok(mig025.includes('ADD COLUMN IF NOT EXISTS submitted_by_user_id UUID NULL'));
  assert.ok(mig025.includes('uq_agency_compliance_docs_tenant_id'));
  assert.ok(mig025.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(mig025.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(mig025.includes('GRANT SELECT, INSERT ON atithi_product_v1.agency_compliance_doc_reviews TO app_runtime'));
  assert.ok(mig025.includes('REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.agency_compliance_doc_reviews FROM app_runtime'));

  const ciYml = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  const mig025Runs = ciYml.match(/db\/migrations\/025_v4_08s4_compliance_reviews\.sql/g) ?? [];
  assert.equal(mig025Runs.length, 4, 'Migration 025 must run twice in BOTH CI migration blocks');

  const TENANT_A = '11111111-1111-4111-8111-111111111111';
  const ADMIN_MAKER = 'aaaaaaaa-2222-4222-8222-222222222201';
  const ADMIN_CHECKER = 'aaaaaaaa-2222-4222-8222-222222222202';
  const BUYER_A = 'bbbbbbbb-2222-4222-8222-222222222201';
  const AGENCY_A = 'cccccccc-2222-4222-8222-222222222201';
  const DOC_ID = 'dddddddd-2222-4222-8222-222222222201';

  const repo = createInMemoryProductRepository({
    seedUsers: [
      { tenantId: TENANT_A, id: ADMIN_MAKER, email: 'maker@s4.test', role: 'ADMIN', displayName: 'Maker Admin', propertyId: null, passwordHash: hashPassword('pass-1234') },
      { tenantId: TENANT_A, id: ADMIN_CHECKER, email: 'checker@s4.test', role: 'ADMIN', displayName: 'Checker Admin', propertyId: null, passwordHash: hashPassword('pass-1234') },
      { tenantId: TENANT_A, id: BUYER_A, email: 'buyer@s4.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash: hashPassword('pass-1234') },
      { tenantId: TENANT_A, id: AGENCY_A, email: 'agency@s4.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash: hashPassword('pass-1234') },
    ],
  });
  const productApiCtx = createProductApiContext({
    repository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
  });

  const reviews: Array<{ decision: 'VERIFIED' | 'REJECTED'; createdAt: string }> = [];
  let lastSelectSql = '';
  const runFakeQuery = async (text: string, params?: unknown[]) => {
    const sql = String(text);
    if (sql.includes('pg_roles') || sql.includes('rolsuper')) {
      return {
        rows: [{ rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false, rolcanlogin: true }],
        rowCount: 1,
      } as never;
    }
    if (sql.includes('SELECT property_id FROM atithi_product_v1.users')) {
      return { rows: [{ property_id: 'eeeeeeee-2222-4222-8222-222222222201' }], rowCount: 1 } as never;
    }
    if (sql.includes('FROM atithi_product_v1.agency_compliance_docs d')) {
      lastSelectSql = sql;
      const latest = reviews.length > 0 ? reviews[reviews.length - 1].decision : null;
      return {
        rows: [{
          id: DOC_ID,
          tenant_id: TENANT_A,
          agency_user_id: AGENCY_A,
          submitted_by_user_id: ADMIN_MAKER,
          doc_type: 'FSSAI',
          ref_masked: 'FSS-1A2B3C',
          expiry_date: '2029-12-31',
          status: 'PENDING',
          review_decision: latest,
          created_at: '2026-12-28T10:00:00.000Z',
          created_at_cursor: '2026-12-28T10:00:00.000Z',
        }],
        rowCount: 1,
      } as never;
    }
    if (sql.includes('FROM atithi_product_v1.agency_compliance_docs') && sql.includes('WHERE id = $1')) {
      return {
        rows: [{
          id: DOC_ID,
          tenant_id: TENANT_A,
          agency_user_id: AGENCY_A,
          submitted_by_user_id: ADMIN_MAKER,
          doc_type: 'FSSAI',
          ref_masked: 'FSS-1A2B3C',
          expiry_date: '2029-12-31',
          status: 'PENDING',
          created_at: '2026-12-28T10:00:00.000Z',
        }],
        rowCount: 1,
      } as never;
    }
    if (sql.includes('INSERT INTO atithi_product_v1.agency_compliance_doc_reviews')) {
      const p = params ?? [];
      const createdAt = new Date().toISOString();
      reviews.push({ decision: p[3] as 'VERIFIED' | 'REJECTED', createdAt });
      return {
        rows: [{
          id: p[0],
          tenant_id: p[1],
          doc_id: p[2],
          decision: p[3],
          reviewer_user_id: p[4],
          review_note: p[5],
          created_at: createdAt,
        }],
        rowCount: 1,
      } as never;
    }
    return { rows: [], rowCount: 0 } as never;
  };
  const fakePool: QueryablePool = {
    async connect() {
      return { query: runFakeQuery, release() {} } as never;
    },
    query: runFakeQuery,
    async end() {},
  };
  clearWaveCRestrictedDbRoleCacheForPool(fakePool);
  const srv = http.createServer(async (req, res) => {
    const handled = await handleWaveCRequest(req, res, { pool: fakePool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const makerTok = await issueProductToken(repo, ADMIN_MAKER, TENANT_A, 'ADMIN');
    const checkerTok = await issueProductToken(repo, ADMIN_CHECKER, TENANT_A, 'ADMIN');
    const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
    const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');

    // Non-ADMIN callers rejected with 403 FORBIDDEN
    for (const tok of [buyerTok, agencyTok]) {
      const nonAdmin = await jsonReq(url, `/api/v1/marketplace/compliance-docs/${DOC_ID}/review`, {
        method: 'POST',
        token: tok,
        body: { decision: 'VERIFIED' },
      });
      assert.equal(nonAdmin.status, 403);
      assert.equal(nonAdmin.json?.code, 'FORBIDDEN');
    }

    // Submitter ADMIN (maker) CANNOT self-review -> 403 MAKER_CHECKER_REQUIRED
    const selfRev = await jsonReq(url, `/api/v1/marketplace/compliance-docs/${DOC_ID}/review`, {
      method: 'POST',
      token: makerTok,
      body: { decision: 'VERIFIED' },
    });
    assert.equal(selfRev.status, 403);
    assert.equal(selfRev.json?.code, 'MAKER_CHECKER_REQUIRED');

    // Independent ADMIN checker verifies -> append-only row inserted, effectiveStatus becomes VERIFIED
    const verifyRes = await jsonReq(url, `/api/v1/marketplace/compliance-docs/${DOC_ID}/review`, {
      method: 'POST',
      token: checkerTok,
      body: { decision: 'VERIFIED', reviewNote: 'Matched licence register' },
    });
    assert.equal(verifyRes.status, 201);
    assert.equal((verifyRes.json?.data as { effectiveStatus: string }).effectiveStatus, 'VERIFIED');

    // BUYER GET returns ONLY {id, docType, expiryDate, status, effectiveStatus} (no agencyUserId / refMasked)
    const buyerList = await jsonReq(url, '/api/v1/marketplace/compliance-docs', { token: buyerTok });
    assert.equal(buyerList.status, 200);
    assert.equal(lastSelectSql.includes('ref_masked'), false, 'BUYER SQL projection must omit ref_masked');
    assert.equal(lastSelectSql.includes('SELECT d.agency_user_id'), false, 'BUYER SQL projection must omit agency_user_id');
    const buyerItem = ((buyerList.json?.data as { items: Record<string, unknown>[] }).items)[0];
    assert.deepEqual(
      Object.keys(buyerItem).sort(),
      ['docType', 'effectiveStatus', 'expiryDate', 'id', 'status']
    );
    assert.equal(buyerItem.effectiveStatus, 'VERIFIED');

    // Subsequent append-only REJECTED review overrides latest effectiveStatus to REJECTED
    const rejectRes = await jsonReq(url, `/api/v1/marketplace/compliance-docs/${DOC_ID}/review`, {
      method: 'POST',
      token: checkerTok,
      body: { decision: 'REJECTED', reviewNote: 'Superseded by renewal issue' },
    });
    assert.equal(rejectRes.status, 201);
    assert.equal((rejectRes.json?.data as { effectiveStatus: string }).effectiveStatus, 'REJECTED');
    assert.equal(reviews.length, 2, 'Review history must remain append-only');

    const buyerAfterReject = await jsonReq(url, '/api/v1/marketplace/compliance-docs', { token: buyerTok });
    const afterItem = ((buyerAfterReject.json?.data as { items: Record<string, unknown>[] }).items)[0];
    assert.equal(afterItem.effectiveStatus, 'REJECTED');
  } finally {
    clearWaveCRestrictedDbRoleCacheForPool(fakePool);
    await stopServer(srv);
  }
});

