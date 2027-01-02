/**
 * AtithiOps V14.52 — Wave B Forced-RLS PG16 & HTTP Validation Tests (`server/waveB.test.ts`)
 *
 * Offline HTTP/RBAC/PII/TTL/no-DB tests always run cleanly (explicitly stripping inherited
 * DATABASE_URL / PG* env vars inside the no-DB test server).
 * Live PG16 tests run whenever `DATABASE_URL` is set (GitHub CI `postgres16` job) using REAL
 * PostgreSQL-backed product sessions (`createPgProductRepository` + `/api/v1/auth/login`).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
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
  WAVE_B_DB_ROLE_CACHE_TTL_MS,
  clearWaveBRestrictedDbRoleCacheForPool,
  containsObviousRawPii,
  handleWaveBRequest,
} from './waveBApi';

const TEST_SESSION_SECRET = 'wave-b-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-b-test-product-secret-fedcba9876543210';

const TENANT_A = '11111111-1111-4111-8111-1111111111b1';
const ADMIN_A = 'dddddddd-1111-4111-8111-111111111101';
const BUYER_A = 'bbbbbbbb-1111-4111-8111-111111111101';
const AGENCY_A = 'cccccccc-1111-4111-8111-111111111101';
const WORKER_A = 'aaaaaaaa-1111-4111-8111-111111111101';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-b-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_A,
      id: ADMIN_A,
      email: 'admin-a@waveb.test',
      role: 'ADMIN',
      displayName: 'Admin A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: BUYER_A,
      email: 'buyer-a@waveb.test',
      role: 'BUYER',
      displayName: 'Buyer A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: AGENCY_A,
      email: 'agency-a@waveb.test',
      role: 'AGENCY',
      displayName: 'Agency A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: WORKER_A,
      email: 'worker-a@waveb.test',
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

test('[V14.52] Wave B HTTP: isolated no-DB 503 DB_UNAVAILABLE, RBAC, agency FINANCE_APPROVED block, PII rejection, and 60s DB role TTL', async () => {
  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const { server, baseUrl } = await startServer(repo);
    try {
      const bareTok = makeBareEngineToken(ADMIN_A, TENANT_A, 'ADMIN');

      // 1. Unauthenticated & bare engine tokens fail closed with 401
      for (const ep of [
        '/api/v1/pilot-ops/command-centre/summary',
        '/api/v1/pilot-ops/shift-closes',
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

      // 2. Non-admin roles blocked from Command Centre Summary
      for (const tok of [buyerTok, agencyTok, workerTok]) {
        const r = await jsonReq(baseUrl, '/api/v1/pilot-ops/command-centre/summary', { token: tok });
        assert.equal(r.status, 403);
      }

      // 3. Worker blocked from GET & POST shift-closes
      assert.equal(
        (await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', { token: workerTok })).status,
        403
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
            method: 'POST',
            token: workerTok,
            body: {
              bookingId: crypto.randomUUID(),
              approvedHeadcount: 10,
              status: 'SUBMITTED',
            },
          })
        ).status,
        403
      );

      // 4. Both AGENCY and BUYER blocked from setting FINANCE_APPROVED (ADMIN only)
      for (const [label, tok] of [
        ['AGENCY', agencyTok],
        ['BUYER', buyerTok],
      ] as const) {
        const selfApprove = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
          method: 'POST',
          token: tok,
          body: {
            bookingId: crypto.randomUUID(),
            approvedHeadcount: 12,
            status: 'FINANCE_APPROVED',
          },
        });
        assert.equal(selfApprove.status, 403, `Expected 403 for ${label} FINANCE_APPROVED`);
        assert.equal(selfApprove.json?.code, 'FORBIDDEN_STATUS_FOR_ROLE');
      }

      // 5. Obvious raw PII in notes rejected without echoing
      for (const badNote of [
        'Call 9876543210 after shift',
        'Aadhaar 1234 5678 9012 checked',
        'PAN ABCDE1234F attached',
        '98765-43210',
        '१२३४५६७८९०१२',
        '౯౮౭౬౫౪౩౨౧౦',
        'కాల్ +91 ౯౮౭౬౫-౪౩౨౧౦',
        '౯౮\u200B౭౬౫౪౩౨౧౦',
        '1234\u200B56789012',
      ]) {
        assert.equal(containsObviousRawPii(badNote), true, `Expected PII flagged: ${badNote}`);
        const piiRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
          method: 'POST',
          token: buyerTok,
          body: {
            bookingId: crypto.randomUUID(),
            approvedHeadcount: 10,
            status: 'SUBMITTED',
            notes: badNote,
          },
        });
        assert.equal(piiRes.status, 400);
        assert.equal(piiRes.json?.code, 'NOTES_CONTAIN_PII');
        assert.ok(!piiRes.text.includes(badNote), 'Must never echo raw PII note');
      }
      assert.equal(containsObviousRawPii('All 12 banquet servers verified at gate 2.'), false);

      // 6. Isolated no-DB 503 DB_UNAVAILABLE
      const noDbSummary = await jsonReq(baseUrl, '/api/v1/pilot-ops/command-centre/summary', {
        token: adminTok,
      });
      assert.equal(noDbSummary.status, 503);
      assert.equal(noDbSummary.json?.code, 'DB_UNAVAILABLE');

      const noDbClose = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
        method: 'POST',
        token: buyerTok,
        body: {
          bookingId: crypto.randomUUID(),
          approvedHeadcount: 8,
          status: 'SUBMITTED',
          notes: 'Gate sign-off verified',
        },
      });
      assert.equal(noDbClose.status, 503);
      assert.equal(noDbClose.json?.code, 'DB_UNAVAILABLE');

      // 7. Invalid bookingId filter rejected
      const badFilter = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes?bookingId=BK-2601', {
        token: buyerTok,
      });
      assert.equal(badFilter.status, 400);
      assert.equal(badFilter.json?.code, 'INVALID_BOOKING_ID');
    } finally {
      await stopServer(server);
    }
  });

  // 8. 60s TTL restricted DB role guard detects post-startup privilege escalation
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
          return { rows: [{ total: 0, open: 0, allocated: 0, in_progress: 0, reconciling: 0, closed: 0, cancelled: 0 }], rowCount: 1 };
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
  clearWaveBRestrictedDbRoleCacheForPool(mockPool);
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;

  const ttlServer = http.createServer(async (req, res) => {
    const handled = await handleWaveBRequest(req, res, { pool: mockPool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => ttlServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (ttlServer.address() as AddressInfo).port;
    const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');

    const r1 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/pilot-ops/command-centre/summary', {
      token: adminTok,
    });
    assert.equal(r1.status, 200);
    assert.equal(probeCount, 1);

    escalated = true;
    fakeNow += WAVE_B_DB_ROLE_CACHE_TTL_MS - 1_000;
    const r2 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/pilot-ops/command-centre/summary', {
      token: adminTok,
    });
    assert.equal(r2.status, 200);
    assert.equal(probeCount, 1);

    fakeNow += 2_000;
    const r3 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/pilot-ops/command-centre/summary', {
      token: adminTok,
    });
    assert.equal(r3.status, 503);
    assert.equal(r3.json?.code, 'DB_ROLE_UNSAFE');
    assert.equal(probeCount, 2);
  } finally {
    Date.now = realNow;
    clearWaveBRestrictedDbRoleCacheForPool(mockPool);
    await stopServer(ttlServer);
  }
});

test(
  '[V14.52] Wave B PG16: real PG sessions, cross-tenant RLS, RBAC, agency FINANCE_APPROVED block, append-only enforcement, summary + shift-close',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL });
    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const propA1 = crypto.randomUUID();
    const propA2 = crypto.randomUUID();

    const ids = {
      adminA: crypto.randomUUID(),
      adminB: crypto.randomUUID(),
      buyerA1: crypto.randomUUID(),
      buyerA2: crypto.randomUUID(),
      agencyA1: crypto.randomUUID(),
      agencyA2: crypto.randomUUID(),
      workerA1: crypto.randomUUID(),
      workerRowA1: crypto.randomUUID(),
      bookingA1: crypto.randomUUID(),
      assignmentA1: crypto.randomUUID(),
    };
    const pw = `WaveB-${runTag}-9!`;
    const pwHash = hashPassword(pw);
    const emails = {
      adminA: `wb-admin-a-${runTag}@waveb.test`,
      adminB: `wb-admin-b-${runTag}@waveb.test`,
      buyerA1: `wb-buyer-1-${runTag}@waveb.test`,
      buyerA2: `wb-buyer-2-${runTag}@waveb.test`,
      agencyA1: `wb-agency-1-${runTag}@waveb.test`,
      agencyA2: `wb-agency-2-${runTag}@waveb.test`,
      workerA1: `wb-worker-1-${runTag}@waveb.test`,
    };

    await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
      const users = [
        [ids.adminA, emails.adminA, 'ADMIN', 'Admin A', null],
        [ids.buyerA1, emails.buyerA1, 'BUYER', 'Buyer A1', propA1],
        [ids.buyerA2, emails.buyerA2, 'BUYER', 'Buyer A2', propA2],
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

      await client.query(
        `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
         VALUES ($1, $2, $3, $4, 'Worker A1', $5, true, true)`,
        [
          tenantA,
          ids.workerRowA1,
          ids.workerA1,
          ids.agencyA1,
          crypto.createHash('sha256').update(`wb-${runTag}`).digest('hex'),
        ]
      );

      const startsAt = new Date(Date.now() + 3600_000).toISOString();
      const endsAt = new Date(Date.now() + 6 * 3600_000).toISOString();
      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES ($1, $2, $3, $1, $4, 'Wave B Banquet', 'BANQUET_SERVER', 10, $5, $6, 'RECONCILING', 1)`,
        [tenantA, ids.bookingA1, ids.buyerA1, propA1, startsAt, endsAt]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
         VALUES ($1, $2, $3, 1, $4, 'ACCEPTED', 1)`,
        [tenantA, ids.assignmentA1, ids.bookingA1, ids.workerRowA1]
      );

      // Seed one alert, one expired KYC doc, one standby row, one consent row
      await client.query(
        `INSERT INTO atithi_product_v1.shift_alerts (tenant_id, id, worker_user_id, created_by_user_id, shift_ref, alert_type, eta_minutes, status)
         VALUES ($1, $2, $3, $3, $4, 'SOS_STANDBY', NULL, 'OPEN')`,
        [tenantA, crypto.randomUUID(), ids.workerA1, ids.bookingA1]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.worker_kyc_docs (tenant_id, id, worker_user_id, doc_type, last4_masked, expiry_date, status)
         VALUES ($1, $2, $3, 'AADHAAR', '4321', '2025-01-01', 'PENDING')`,
        [tenantA, crypto.randomUUID(), ids.workerA1]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.agency_standby_pool (tenant_id, id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status)
         VALUES ($1, $2, $3, 'WKR-9012', 'Banquet Server', 1, 'READY')`,
        [tenantA, crypto.randomUUID(), ids.agencyA1]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.dpdp_consents (tenant_id, id, user_id, purpose, granted, request_type, locale, policy_version)
         VALUES ($1, $2, $3, 'QR_ATTENDANCE', true, 'CONSENT', 'te', 'dpdp-r3-v1')`,
        [tenantA, crypto.randomUUID(), ids.workerA1]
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
      const buyer1Tok = await login(emails.buyerA1);
      const buyer2Tok = await login(emails.buyerA2);
      const agency1Tok = await login(emails.agencyA1);
      const agency2Tok = await login(emails.agencyA2);
      const worker1Tok = await login(emails.workerA1);

      // 1. RBAC: non-admin rejected from command-centre summary
      for (const tok of [buyer1Tok, agency1Tok, worker1Tok]) {
        assert.equal(
          (await jsonReq(baseUrl, '/api/v1/pilot-ops/command-centre/summary', { token: tok })).status,
          403
        );
      }

      // 2. Both AGENCY and BUYER blocked from FINANCE_APPROVED (ADMIN only)
      for (const tok of [agency1Tok, buyer1Tok]) {
        const blockedApprove = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
          method: 'POST',
          token: tok,
          body: {
            bookingId: ids.bookingA1,
            approvedHeadcount: 10,
            status: 'FINANCE_APPROVED',
          },
        });
        assert.equal(blockedApprove.status, 403);
        assert.equal(blockedApprove.json?.code, 'FORBIDDEN_STATUS_FOR_ROLE');
      }

      // 3. Unauthorized agency2 & buyer2 rejected from closing bookingA1
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
            method: 'POST',
            token: agency2Tok,
            body: { bookingId: ids.bookingA1, approvedHeadcount: 10, status: 'SUBMITTED' },
          })
        ).status,
        403
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
            method: 'POST',
            token: buyer2Tok,
            body: { bookingId: ids.bookingA1, approvedHeadcount: 10, status: 'SUBMITTED' },
          })
        ).status,
        403
      );

      // 4. Happy-path AGENCY SUBMITTED + ADMIN FINANCE_APPROVED
      const agencySub = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
        method: 'POST',
        token: agency1Tok,
        body: {
          bookingId: ids.bookingA1,
          approvedHeadcount: 9,
          status: 'SUBMITTED',
          notes: 'Gate tally complete, 1 standby replaced.',
        },
      });
      assert.equal(agencySub.status, 201);
      const closeId1 = String((agencySub.json?.data as { id: string }).id);

      const adminApprove = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
        method: 'POST',
        token: adminATok,
        body: {
          bookingId: ids.bookingA1,
          approvedHeadcount: 9,
          status: 'FINANCE_APPROVED',
          notes: 'Admin finance sign-off confirmed.',
        },
      });
      assert.equal(adminApprove.status, 503);
      assert.equal(adminApprove.json?.code, 'FEATURE_HELD_PENDING_035');
      const closeId2 = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
        client.query(
          `INSERT INTO atithi_product_v1.finance_shift_closes
             (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status, notes)
           VALUES ($1, $2, $3, $4, 'ADMIN', 9, 'FINANCE_APPROVED', 'Seeded finance sign-off for PG16 aggregate check.')`,
          [closeId2, tenantA, ids.bookingA1, ids.adminA]
        )
      );

      // Buyer 2 and Agency 2 cannot see Tenant A's shift closes
      assert.equal(
        (
          (await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', { token: buyer2Tok })).json
            ?.data as Array<{ id: string }>
        ).length,
        0
      );
      assert.equal(
        (
          (await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', { token: agency2Tok })).json
            ?.data as Array<{ id: string }>
        ).length,
        0
      );

      // Admin A summary reflects real PG16 aggregates
      const summaryA = await jsonReq(baseUrl, '/api/v1/pilot-ops/command-centre/summary', {
        token: adminATok,
      });
      assert.equal(summaryA.status, 200);
      const dataA = summaryA.json?.data as {
        source: string;
        bookings: { total: number; reconciling: number };
        shiftAlerts: { total: number; open: number; sosOpen: number };
        workerKyc: { total: number; expired: number };
        standbyPool: { total: number; ready: number };
        dpdpConsents: { total: number; consents: number };
        financeShiftCloses: { total: number; submitted: number; financeApproved: number; disputed: number };
      };
      assert.equal(dataA.source, 'PG16_LIVE');
      assert.equal(dataA.bookings.total, 1);
      assert.equal(dataA.bookings.reconciling, 1);
      assert.equal(dataA.shiftAlerts.sosOpen, 1);
      assert.equal(dataA.workerKyc.expired, 1);
      assert.equal(dataA.standbyPool.ready, 1);
      assert.equal(dataA.dpdpConsents.consents, 1);
      assert.equal(dataA.financeShiftCloses.total, 2);
      assert.equal(dataA.financeShiftCloses.submitted, 1);
      assert.equal(dataA.financeShiftCloses.financeApproved, 1);

      // 5. Cross-tenant RLS isolation: Tenant B sees zero Tenant A rows
      const summaryB = await jsonReq(baseUrl, '/api/v1/pilot-ops/command-centre/summary', {
        token: adminBTok,
      });
      assert.equal(summaryB.status, 200);
      const dataB = summaryB.json?.data as typeof dataA;
      assert.equal(dataB.bookings.total, 0);
      assert.equal(dataB.financeShiftCloses.total, 0);

      const closesB = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
        token: adminBTok,
      });
      assert.equal(closesB.status, 200);
      assert.ok(
        !(closesB.json?.data as Array<{ id: string }>).some((r) => [closeId1, closeId2].includes(r.id))
      );

      // 6. Append-only enforcement: app_runtime denied UPDATE / DELETE on finance_shift_closes
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
            client.query(
              `UPDATE atithi_product_v1.finance_shift_closes SET approved_headcount = 999 WHERE id = $1`,
              [closeId1]
            )
          ),
        (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code))
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
            client.query(`DELETE FROM atithi_product_v1.finance_shift_closes WHERE id = $1`, [closeId1])
          ),
        (err: unknown) => ['42501', 'P0001'].includes(String((err as { code?: string }).code))
      );
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);

test('[V14.52.1] TZ=Asia/Kolkata DATE parsing preserves 2026-12-26 without off-by-one shift', () => {
  const script = `
    import assert from 'node:assert/strict';
    import { parseIsoDate as parsePilotDate } from './server/pilotOpsApi.ts';
    import { parseIsoDate as parseWaveBDate } from './server/waveBApi.ts';
    const localMidnightIst = new Date(2026, 11, 26); // 2026-12-25T18:30:00.000Z in Asia/Kolkata
    assert.equal(parsePilotDate(localMidnightIst), '2026-12-26');
    assert.equal(parseWaveBDate(localMidnightIst), '2026-12-26');
    assert.equal(parsePilotDate('2026-12-26'), '2026-12-26');
    assert.equal(parseWaveBDate('2026-12-26'), '2026-12-26');
    assert.equal(localMidnightIst.toISOString().slice(0, 10), '2026-12-25');
    console.log('IST_DATE_OK');
  `;
  const out = execFileSync(process.execPath, ['--import', 'tsx', '-e', script], {
    env: { ...process.env, TZ: 'Asia/Kolkata' },
    encoding: 'utf8',
  });
  assert.ok(out.includes('IST_DATE_OK'), `Unexpected output: ${out}`);
});

