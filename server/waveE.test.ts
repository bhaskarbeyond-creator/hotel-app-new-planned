/**
 * AtithiOps V14.55 — Wave E Forced-RLS PG16 & HTTP Validation Tests (`server/waveE.test.ts`)
 *
 * Offline unit/HTTP/RBAC/Rule-46/SHA-256/PII/ad-slot/self-referral/cursor/no-DB/TTL tests
 * always run cleanly (stripping inherited DATABASE_URL / PG* env vars inside the no-DB test).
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
  WAVE_E_DB_ROLE_CACHE_TTL_MS,
  clearWaveERestrictedDbRoleCacheForPool,
  computeCreditPayloadSha256,
  containsCommercialPii,
  deriveIndianFyCode,
  formatRule46Serial,
  handleWaveERequest,
  isInOpenIndianFy,
  isValidGstAmount,
} from './waveEApi';

const TEST_SESSION_SECRET = 'wave-e-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-e-test-product-secret-fedcba9876543210';

const TENANT_A = '44444444-4444-4444-8444-4444444444e1';
const ADMIN_A = 'eeeeeeee-4444-4444-8444-444444444401';
const BUYER_A = 'bbbbbbbb-4444-4444-8444-444444444401';
const AGENCY_A = 'cccccccc-4444-4444-8444-444444444401';
const WORKER_A = 'aaaaaaaa-4444-4444-8444-444444444401';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-e-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_A,
      id: ADMIN_A,
      email: 'admin-a@wavee.test',
      role: 'ADMIN',
      displayName: 'Admin A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: BUYER_A,
      email: 'buyer-a@wavee.test',
      role: 'BUYER',
      displayName: 'Buyer A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: AGENCY_A,
      email: 'agency-a@wavee.test',
      role: 'AGENCY',
      displayName: 'Agency A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: WORKER_A,
      email: 'worker-a@wavee.test',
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

test('[V14.55] Commercial helpers: Rule 46 FY serials (<=16 chars), credit SHA-256 determinism, PII guard', () => {
  assert.equal(deriveIndianFyCode('2026-03-31'), '25-26');
  assert.equal(deriveIndianFyCode('2026-04-01'), '26-27');
  assert.equal(deriveIndianFyCode('2026-12-27'), '26-27');

  const invSerial = formatRule46Serial('26-27', 'INV', 1);
  assert.equal(invSerial, 'AO2627INV000001');
  assert.ok(invSerial.length <= 16);

  const cnSerial = formatRule46Serial('26-27', 'CN', 1);
  assert.equal(cnSerial, 'AO2627CN000001');
  assert.ok(cnSerial.length <= 16);

  const maxInvSerial = formatRule46Serial('26-27', 'INV', 9_999_999);
  assert.equal(maxInvSerial, 'AO2627INV9999999');
  assert.equal(maxInvSerial.length, 16);
  assert.throws(() => formatRule46Serial('26-27', 'INV', 10_000_000), /RULE_46_SERIAL_OVERFLOW/);

  const h1 = computeCreditPayloadSha256({
    orgUserId: BUYER_A.toUpperCase(),
    entryKind: 'GRANT',
    deltaPaise: 50000,
    referenceNote: '  Pilot credit  ',
  });
  const h2 = computeCreditPayloadSha256({
    orgUserId: BUYER_A.toLowerCase(),
    entryKind: 'GRANT',
    deltaPaise: 50000,
    referenceNote: 'Pilot credit',
  });
  const h3 = computeCreditPayloadSha256({
    orgUserId: BUYER_A.toLowerCase(),
    entryKind: 'GRANT',
    deltaPaise: 60000,
    referenceNote: 'Pilot credit',
  });
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.match(h1, /^[0-9a-f]{64}$/);

  assert.equal(containsCommercialPii('Monthly banquet platform fee adjustment'), false);
  assert.equal(containsCommercialPii('Call 9876543210 for billing'), true);
  assert.equal(containsCommercialPii('PAN ABCDE1234F on invoice'), true);
  assert.equal(containsCommercialPii('Aadhaar 1234 5678 9012 note'), true);
  assert.equal(containsCommercialPii('billing@hotel.example.com'), true);

  // V14.55.1 P1-B: GST slab validation & open Indian FY helper
  assert.equal(isValidGstAmount(100000, 18000), true);
  assert.equal(isValidGstAmount(100000, 18000, 1800), true);
  assert.equal(isValidGstAmount(100000, 5000, 500), true);
  assert.equal(isValidGstAmount(100000, 0, 0), true);
  assert.equal(isValidGstAmount(100000, 12345), false);
  assert.equal(isValidGstAmount(100000, 5000, 1800), false);
  assert.equal(isValidGstAmount(100000, 10000, 1000), false);

  const fixedNow = new Date('2026-12-27T08:00:00Z');
  assert.equal(isInOpenIndianFy('2026-04-01', fixedNow), true);
  assert.equal(isInOpenIndianFy('2027-03-31', fixedNow), true);
  assert.equal(isInOpenIndianFy('2026-03-31', fixedNow), false);
  assert.equal(isInOpenIndianFy('2027-04-01', fixedNow), false);
});

test('[V14.55] Wave E HTTP: auth, RBAC, ad slot allowlist, self-referral, PII, delta sign, cursor, no-DB 503, 60s TTL', async () => {
  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const { server, baseUrl } = await startServer(repo);
    try {
      const bareTok = makeBareEngineToken(ADMIN_A, TENANT_A, 'ADMIN');

      // 1. Unauth & bare engine tokens fail closed with 401 on all commercial endpoints
      for (const ep of [
        '/api/v1/commercial/invoices',
        '/api/v1/commercial/adjustment-notes',
        '/api/v1/commercial/credits',
        '/api/v1/commercial/credits/balance',
        '/api/v1/commercial/ad-slots',
        '/api/v1/commercial/referrals',
      ]) {
        const unauth = await jsonReq(baseUrl, ep);
        assert.equal(unauth.status, 401, `Expected 401 unauth on ${ep}`);
        const bare = await jsonReq(baseUrl, ep, { token: bareTok });
        assert.equal(bare.status, 401, `Expected 401 bare token on ${ep}`);
      }

      const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
      const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
      const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');

      // 2. WORKER blocked from invoices, adjustment-notes, credits (P2-5), credits/balance, POST referrals
      for (const ep of [
        '/api/v1/commercial/invoices',
        '/api/v1/commercial/adjustment-notes',
        '/api/v1/commercial/credits',
        '/api/v1/commercial/credits/balance',
      ]) {
        const r = await jsonReq(baseUrl, ep, { token: workerTok });
        assert.equal(r.status, 403, `Expected 403 for WORKER on GET ${ep}`);
        assert.equal(r.json?.code, 'FORBIDDEN');
      }
      const wCreditsPost = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
        method: 'POST',
        token: workerTok,
        body: {
          entryKind: 'CONSUME',
          deltaPaise: -100,
          referenceNote: 'Blocked worker credit attempt',
          idempotencyKey: 'worker-cred-blocked-1',
        },
      });
      assert.equal(wCreditsPost.status, 403, 'P2-5: WORKER POST /credits must return 403');
      assert.equal(wCreditsPost.json?.code, 'FORBIDDEN');
      const wRef = await jsonReq(baseUrl, '/api/v1/commercial/referrals', {
        method: 'POST',
        token: workerTok,
        body: { referrerUserId: WORKER_A, referredUserId: BUYER_A, attributionCode: 'WORK-REF-1' },
      });
      assert.equal(wRef.status, 403);

      // 3. Non-ADMIN blocked from issuing invoices, notes, ad slots, and GRANT/EXPIRE credits
      const bInv = await jsonReq(baseUrl, '/api/v1/commercial/invoices', {
        method: 'POST',
        token: buyerTok,
        body: {
          orgUserId: BUYER_A,
          taxablePaise: 100000,
          gstPaise: 18000,
          sacCode: '998513',
          issueDate: '2026-12-27',
        },
      });
      assert.equal(bInv.status, 403);

      const bNote = await jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
        method: 'POST',
        token: buyerTok,
        body: {
          invoiceId: crypto.randomUUID(),
          noteKind: 'CN',
          amountPaise: 5000,
          reason: 'Rebate',
          issueDate: '2026-12-27',
        },
      });
      assert.equal(bNote.status, 403);

      const bAd = await jsonReq(baseUrl, '/api/v1/commercial/ad-slots', {
        method: 'POST',
        token: buyerTok,
        body: {
          slotType: 'PREFERRED_AGENCY',
          sponsorUserId: BUYER_A,
          title: 'Featured Partner',
          startsAt: '2026-12-27T08:00:00Z',
          endsAt: '2027-01-10T08:00:00Z',
        },
      });
      assert.equal(bAd.status, 403);

      for (const [kind, delta] of [
        ['GRANT', 10000],
        ['EXPIRE', -10000],
      ] as const) {
        const bCred = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
          method: 'POST',
          token: buyerTok,
          body: {
            entryKind: kind,
            deltaPaise: delta,
            referenceNote: 'Unauthorized adjustment',
            idempotencyKey: `b-${kind}-1`,
          },
        });
        assert.equal(bCred.status, 403);
      }

      // 4. Unapproved ad slot types fail closed with 400 INVALID_AD_SLOT_TYPE
      for (const badType of ['BANNER', 'POPUP', 'WORKER_DB_UNLOCK']) {
        const r = await jsonReq(baseUrl, '/api/v1/commercial/ad-slots', {
          method: 'POST',
          token: adminTok,
          body: {
            slotType: badType,
            sponsorUserId: BUYER_A,
            title: 'Disallowed Slot',
            startsAt: '2026-12-27T08:00:00Z',
            endsAt: '2027-01-10T08:00:00Z',
          },
        });
        assert.equal(r.status, 400, `Expected 400 for bad ad slot type ${badType}`);
        assert.equal(r.json?.code, 'INVALID_AD_SLOT_TYPE');
      }

      // 5. Self-referral forbidden
      const selfRef = await jsonReq(baseUrl, '/api/v1/commercial/referrals', {
        method: 'POST',
        token: buyerTok,
        body: { referrerUserId: BUYER_A, referredUserId: BUYER_A, attributionCode: 'SELF-0001' },
      });
      assert.equal(selfRef.status, 400);
      assert.equal(selfRef.json?.code, 'SELF_REFERRAL_FORBIDDEN');

      // 6. PII rejected in adjustment reason, credit referenceNote, ad slot title
      for (const badText of [
        'Call 9876543210 now',
        'PAN ABCDE1234F check',
        'Aadhaar 1234 5678 9012',
        'ops@venue.example.com',
      ]) {
        const n = await jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
          method: 'POST',
          token: adminTok,
          body: {
            invoiceId: crypto.randomUUID(),
            noteKind: 'CN',
            amountPaise: 5000,
            reason: badText,
            issueDate: '2026-12-27',
          },
        });
        assert.equal(n.status, 400);
        assert.equal(n.json?.code, 'NOTES_CONTAIN_PII');

        const c = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
          method: 'POST',
          token: adminTok,
          body: {
            orgUserId: BUYER_A,
            entryKind: 'GRANT',
            deltaPaise: 10000,
            referenceNote: badText,
            idempotencyKey: `pii-${crypto.randomUUID()}`,
          },
        });
        assert.equal(c.status, 400);
        assert.equal(c.json?.code, 'NOTES_CONTAIN_PII');

        const a = await jsonReq(baseUrl, '/api/v1/commercial/ad-slots', {
          method: 'POST',
          token: adminTok,
          body: {
            slotType: 'B2B_PARTNER_CARD',
            sponsorUserId: BUYER_A,
            title: badText,
            startsAt: '2026-12-27T08:00:00Z',
            endsAt: '2027-01-10T08:00:00Z',
          },
        });
        assert.equal(a.status, 400);
        assert.equal(a.json?.code, 'NOTES_CONTAIN_PII');
      }

      // 7. Delta sign guard
      const negGrant = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
        method: 'POST',
        token: adminTok,
        body: {
          orgUserId: BUYER_A,
          entryKind: 'GRANT',
          deltaPaise: -100,
          referenceNote: 'Wrong sign',
          idempotencyKey: 'sign-1',
        },
      });
      assert.equal(negGrant.status, 400);
      assert.equal(negGrant.json?.code, 'INVALID_DELTA_SIGN');

      const posConsume = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
        method: 'POST',
        token: buyerTok,
        body: {
          entryKind: 'CONSUME',
          deltaPaise: 100,
          referenceNote: 'Wrong sign',
          idempotencyKey: 'sign-2',
        },
      });
      assert.equal(posConsume.status, 400);
      assert.equal(posConsume.json?.code, 'INVALID_DELTA_SIGN');

      // 7b. V14.55.1 P1-B: closed-FY backdated issueDate -> 400 INVALID_ISSUE_DATE & mismatched GST -> 400 INVALID_GST_AMOUNT
      const todayIst = getIstIsoDate();
      const closedFyDate = '2024-12-27';
      const closedInv = await jsonReq(baseUrl, '/api/v1/commercial/invoices', {
        method: 'POST',
        token: adminTok,
        body: {
          orgUserId: BUYER_A,
          taxablePaise: 100000,
          gstPaise: 18000,
          sacCode: '998513',
          issueDate: closedFyDate,
        },
      });
      assert.equal(closedInv.status, 400, closedInv.text);
      assert.equal(closedInv.json?.code, 'INVALID_ISSUE_DATE');

      const closedNote = await jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
        method: 'POST',
        token: adminTok,
        body: {
          invoiceId: crypto.randomUUID(),
          noteKind: 'CN',
          amountPaise: 5000,
          reason: 'Closed FY note rejected',
          issueDate: closedFyDate,
        },
      });
      assert.equal(closedNote.status, 400, closedNote.text);
      assert.equal(closedNote.json?.code, 'INVALID_ISSUE_DATE');

      const badGst = await jsonReq(baseUrl, '/api/v1/commercial/invoices', {
        method: 'POST',
        token: adminTok,
        body: {
          orgUserId: BUYER_A,
          taxablePaise: 100000,
          gstPaise: 12345,
          sacCode: '998513',
          issueDate: todayIst,
        },
      });
      assert.equal(badGst.status, 400, badGst.text);
      assert.equal(badGst.json?.code, 'INVALID_GST_AMOUNT');

      const badGstSlab = await jsonReq(baseUrl, '/api/v1/commercial/invoices', {
        method: 'POST',
        token: adminTok,
        body: {
          orgUserId: BUYER_A,
          taxablePaise: 100000,
          gstPaise: 5000,
          gstRateBps: 1800,
          sacCode: '998513',
          issueDate: todayIst,
        },
      });
      assert.equal(badGstSlab.status, 400, badGstSlab.text);
      assert.equal(badGstSlab.json?.code, 'INVALID_GST_AMOUNT');

      // 8. Malformed cursor -> 400 INVALID_CURSOR
      const badCursor = encodeKeysetCursor('createdAt', 'not-a-timestamp', crypto.randomUUID());
      const curRes = await jsonReq(
        baseUrl,
        `/api/v1/commercial/invoices?cursor=${encodeURIComponent(badCursor)}`,
        { token: adminTok }
      );
      assert.equal(curRes.status, 400);
      assert.equal(curRes.json?.code, 'INVALID_CURSOR');

      // 9. No-DB returns 503 DB_UNAVAILABLE
      const noDb = await jsonReq(baseUrl, '/api/v1/commercial/invoices', { token: adminTok });
      assert.equal(noDb.status, 503);
      assert.equal(noDb.json?.code, 'DB_UNAVAILABLE');
    } finally {
      await stopServer(server);
    }
  });

  // 10. 60s TTL restricted DB role guard detects privilege escalation -> 503 DB_ROLE_UNSAFE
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
  clearWaveERestrictedDbRoleCacheForPool(mockPool);
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;

  const ttlServer = http.createServer(async (req, res) => {
    const handled = await handleWaveERequest(req, res, { pool: mockPool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => ttlServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (ttlServer.address() as AddressInfo).port;
    const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');

    const r1 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/commercial/invoices', {
      token: adminTok,
    });
    assert.equal(r1.status, 200);
    assert.equal(probeCount, 1);

    escalated = true;
    fakeNow += WAVE_E_DB_ROLE_CACHE_TTL_MS - 1_000;
    const r2 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/commercial/invoices', {
      token: adminTok,
    });
    assert.equal(r2.status, 200);
    assert.equal(probeCount, 1);

    fakeNow += 2_000;
    const r3 = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/commercial/invoices', {
      token: adminTok,
    });
    assert.equal(r3.status, 503);
    assert.equal(r3.json?.code, 'DB_ROLE_UNSAFE');
    assert.equal(probeCount, 2);
  } finally {
    Date.now = realNow;
    clearWaveERestrictedDbRoleCacheForPool(mockPool);
    await stopServer(ttlServer);
  }

  // 11. V14.55.1 P2-3: offline mock-pool check that GET /ad-slots hides sponsorUserId from non-ADMIN callers
  const redactRepo = createSeededRepo();
  const redactCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
    repository: redactRepo,
  });
  const adSlotPool: QueryablePool = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql.includes('approved_ad_slots')) {
            return {
              rows: [
                {
                  id: crypto.randomUUID(),
                  tenant_id: TENANT_A,
                  slot_type: 'PREFERRED_AGENCY',
                  sponsor_user_id: AGENCY_A,
                  title: 'Featured Partner',
                  active: true,
                  starts_at: '2026-12-27T08:00:00.000Z',
                  ends_at: '2027-01-10T08:00:00.000Z',
                  created_at: '2026-12-27T08:00:00.000Z',
                  created_at_cursor: '2026-12-27 08:00:00+00',
                  starts_at_cursor: '2026-12-27 08:00:00+00',
                  ends_at_cursor: '2027-01-10 08:00:00+00',
                  updated_at: '2026-12-27T08:00:00.000Z',
                },
              ],
              rowCount: 1,
            };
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
  clearWaveERestrictedDbRoleCacheForPool(adSlotPool);
  const redactServer = http.createServer(async (req, res) => {
    const handled = await handleWaveERequest(req, res, { pool: adSlotPool, productApiCtx: redactCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => redactServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (redactServer.address() as AddressInfo).port;
    const adminTok = await issueProductToken(redactRepo, ADMIN_A, TENANT_A, 'ADMIN');
    const buyerTok = await issueProductToken(redactRepo, BUYER_A, TENANT_A, 'BUYER');
    const workerTok = await issueProductToken(redactRepo, WORKER_A, TENANT_A, 'WORKER');

    const adminList = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/commercial/ad-slots', {
      token: adminTok,
    });
    assert.equal(adminList.status, 200);
    assert.equal(
      ((adminList.json?.data as { items: Array<{ sponsorUserId: string | null }> }).items[0]).sponsorUserId,
      AGENCY_A
    );

    for (const tok of [buyerTok, workerTok]) {
      const resList = await jsonReq(`http://127.0.0.1:${port}`, '/api/v1/commercial/ad-slots', {
        token: tok,
      });
      assert.equal(resList.status, 200);
      const row = (resList.json?.data as { items: Array<{ sponsorUserId: string | null }> }).items[0];
      assert.equal(row.sponsorUserId, null, 'P2-3: non-ADMIN must not see sponsorUserId');
    }
  } finally {
    clearWaveERestrictedDbRoleCacheForPool(adSlotPool);
    await stopServer(redactServer);
  }
});

test(
  '[V14.55] Wave E PG16: atomic Rule 46 serials, immutable invoices/notes, non-cash credit race & replay, ad slots, referrals, RLS, append-only',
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
      buyerA2: crypto.randomUUID(),
      agencyA1: crypto.randomUUID(),
      workerA1: crypto.randomUUID(),
      bookingA1: crypto.randomUUID(),
    };
    const pw = `WaveE-${runTag}-9!`;
    const pwHash = hashPassword(pw);
    const emails = {
      adminA: `we-admin-a-${runTag}@wavee.test`,
      adminB: `we-admin-b-${runTag}@wavee.test`,
      buyerA1: `we-buyer-1-${runTag}@wavee.test`,
      buyerA2: `we-buyer-2-${runTag}@wavee.test`,
      agencyA1: `we-agency-1-${runTag}@wavee.test`,
      workerA1: `we-worker-1-${runTag}@wavee.test`,
    };

    await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
      const users = [
        [ids.adminA, emails.adminA, 'ADMIN', 'Admin A', null],
        [ids.buyerA1, emails.buyerA1, 'BUYER', 'Buyer A1', propA1],
        [ids.buyerA2, emails.buyerA2, 'BUYER', 'Buyer A2', propA1],
        [ids.agencyA1, emails.agencyA1, 'AGENCY', 'Agency A1', null],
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
      const endsAt = new Date(Date.now() + 8 * 3600_000).toISOString();
      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES ($1, $2, $3, $1, $4, 'Wave E Banquet', 'BANQUET_SERVER', 5, $5, $6, 'CLOSED', 1)`,
        [tenantA, ids.bookingA1, ids.buyerA1, propA1, startsAt, endsAt]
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
      const worker1Tok = await login(emails.workerA1);

      const todayIst = getIstIsoDate();
      const openFyCode = deriveIndianFyCode(todayIst);
      const openFyDigits = openFyCode.replace('-', '');

      // 1. POST /invoices held pending migration 035 (503 FEATURE_HELD_PENDING_035)
      const invResults = await Promise.all(
        Array.from({ length: 5 }, () =>
          jsonReq(baseUrl, '/api/v1/commercial/invoices', {
            method: 'POST',
            token: adminATok,
            body: {
              orgUserId: ids.buyerA1,
              bookingId: ids.bookingA1,
              taxablePaise: 100000,
              gstPaise: 18000,
              sacCode: '998513',
              issueDate: todayIst,
            },
          })
        )
      );
      for (const r of invResults) {
        assert.equal(r.status, 503, r.text);
        assert.equal(r.json?.code, 'FEATURE_HELD_PENDING_035');
      }

      const firstInvId = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
        client.query(
          `INSERT INTO atithi_product_v1.gst_invoices
             (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, gst_rate_bps, sac_code, issue_date)
           VALUES ($1, $2, $3, $4, $5, $6, 100000, 18000, 118000, 1800, '998513', $7::date)`,
          [
            firstInvId,
            tenantA,
            ids.bookingA1,
            ids.buyerA1,
            openFyCode,
            `AO${openFyDigits}INV901`,
            todayIst,
          ]
        )
      );
      const firstInv = { id: firstInvId, issueDate: todayIst, totalPaise: 118000 };

      // 2. Worker GST invoice POST hits 503 FEATURE_HELD_PENDING_035 before DB lookup
      const workerInv = await jsonReq(baseUrl, '/api/v1/commercial/invoices', {
        method: 'POST',
        token: adminATok,
        body: {
          orgUserId: ids.workerA1,
          taxablePaise: 1000,
          gstPaise: 180,
          sacCode: '998513',
          issueDate: todayIst,
        },
      });
      assert.equal(workerInv.status, 503, workerInv.text);
      assert.equal(workerInv.json?.code, 'FEATURE_HELD_PENDING_035');

      // 3. POST /adjustment-notes held pending migration 035 (503 FEATURE_HELD_PENDING_035)
      const cnRes = await jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
        method: 'POST',
        token: adminATok,
        body: {
          invoiceId: firstInv.id,
          noteKind: 'CN',
          amountPaise: 5000,
          reason: 'Shortfall service fee credit',
          issueDate: todayIst,
        },
      });
      assert.equal(cnRes.status, 503, cnRes.text);
      assert.equal(cnRes.json?.code, 'FEATURE_HELD_PENDING_035');

      const cnData = {
        id: crypto.randomUUID(),
        noteNumber: `AO${openFyDigits}CN901`,
        issueDate: todayIst,
      };
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, (client) =>
        client.query(
          `INSERT INTO atithi_product_v1.gst_adjustment_notes
             (id, tenant_id, invoice_id, note_kind, fy_code, note_number, amount_paise, reason, issue_date)
           VALUES ($1, $2, $3, 'CN', $4, $5, 5000, 'Seeded CN for RLS and append-only checks', $6::date)`,
          [cnData.id, tenantA, firstInv.id, openFyCode, cnData.noteNumber, todayIst]
        )
      );

      const cnOver = await jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
        method: 'POST',
        token: adminATok,
        body: {
          invoiceId: firstInv.id,
          noteKind: 'CN',
          amountPaise: 113001,
          reason: 'Exceeds original invoice total',
          issueDate: todayIst,
        },
      });
      assert.equal(cnOver.status, 503, cnOver.text);
      assert.equal(cnOver.json?.code, 'FEATURE_HELD_PENDING_035');

      const cnRace = await Promise.all([
        jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
          method: 'POST',
          token: adminATok,
          body: {
            invoiceId: firstInv.id,
            noteKind: 'CN',
            amountPaise: 70000,
            reason: 'Concurrent CN A',
            issueDate: todayIst,
          },
        }),
        jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
          method: 'POST',
          token: adminATok,
          body: {
            invoiceId: firstInv.id,
            noteKind: 'CN',
            amountPaise: 70000,
            reason: 'Concurrent CN B',
            issueDate: todayIst,
          },
        }),
      ]);
      for (const r of cnRace) {
        assert.equal(r.status, 503, r.text);
        assert.equal(r.json?.code, 'FEATURE_HELD_PENDING_035');
      }

      const dnRes = await jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
        method: 'POST',
        token: adminATok,
        body: {
          invoiceId: firstInv.id,
          noteKind: 'DN',
          amountPaise: 2500,
          reason: 'Extra banquet staffing adjustment',
          issueDate: todayIst,
        },
      });
      assert.equal(dnRes.status, 503, dnRes.text);
      assert.equal(dnRes.json?.code, 'FEATURE_HELD_PENDING_035');

      // 4. POST /credits held pending migration 035 (503 FEATURE_HELD_PENDING_035); GET balance reads seeded ledger
      const grantKey = `grant-${runTag}-1`;
      const grant1 = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
        method: 'POST',
        token: adminATok,
        body: {
          orgUserId: ids.buyerA1,
          entryKind: 'GRANT',
          deltaPaise: 50000,
          referenceNote: 'Pilot onboarding non-cash grant',
          idempotencyKey: grantKey,
        },
      });
      assert.equal(grant1.status, 503, grant1.text);
      assert.equal(grant1.json?.code, 'FEATURE_HELD_PENDING_035');

      const grantReplay = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
        method: 'POST',
        token: adminATok,
        body: {
          orgUserId: ids.buyerA1,
          entryKind: 'GRANT',
          deltaPaise: 50000,
          referenceNote: 'Pilot onboarding non-cash grant',
          idempotencyKey: grantKey,
        },
      });
      assert.equal(grantReplay.status, 503, grantReplay.text);
      assert.equal(grantReplay.json?.code, 'FEATURE_HELD_PENDING_035');

      const grantMismatch = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
        method: 'POST',
        token: adminATok,
        body: {
          orgUserId: ids.buyerA1,
          entryKind: 'GRANT',
          deltaPaise: 90000,
          referenceNote: 'Pilot onboarding non-cash grant',
          idempotencyKey: grantKey,
        },
      });
      assert.equal(grantMismatch.status, 503, grantMismatch.text);
      assert.equal(grantMismatch.json?.code, 'FEATURE_HELD_PENDING_035');

      const raceResults = await Promise.all([
        jsonReq(baseUrl, '/api/v1/commercial/credits', {
          method: 'POST',
          token: buyer1Tok,
          body: {
            entryKind: 'CONSUME',
            deltaPaise: -30000,
            referenceNote: 'Shift redemption A',
            idempotencyKey: `consume-${runTag}-a`,
          },
        }),
        jsonReq(baseUrl, '/api/v1/commercial/credits', {
          method: 'POST',
          token: buyer1Tok,
          body: {
            entryKind: 'CONSUME',
            deltaPaise: -30000,
            referenceNote: 'Shift redemption B',
            idempotencyKey: `consume-${runTag}-b`,
          },
        }),
      ]);
      for (const r of raceResults) {
        assert.equal(r.status, 503, r.text);
        assert.equal(r.json?.code, 'FEATURE_HELD_PENDING_035');
      }

      const grantData1 = { id: crypto.randomUUID() };
      const seededPayloadSha = crypto.createHash('sha256').update(`seed:${runTag}`).digest('hex');
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.service_credit_ledger
             (id, tenant_id, org_user_id, entry_kind, delta_paise, reference_note, idempotency_key, payload_sha256)
           VALUES ($1, $2, $3, 'GRANT', 50000, 'Seeded onboarding non-cash grant', $4, $5)`,
          [grantData1.id, tenantA, ids.buyerA1, grantKey, seededPayloadSha]
        );
        await client.query(
          `INSERT INTO atithi_product_v1.service_credit_ledger
             (id, tenant_id, org_user_id, entry_kind, delta_paise, reference_note, idempotency_key, payload_sha256)
           VALUES ($1, $2, $3, 'CONSUME', -30000, 'Seeded shift redemption', $4, $5)`,
          [crypto.randomUUID(), tenantA, ids.buyerA1, `consume-${runTag}-seed`, seededPayloadSha]
        );
      });

      const balRes = await jsonReq(baseUrl, '/api/v1/commercial/credits/balance', { token: buyer1Tok });
      assert.equal(balRes.status, 200, balRes.text);
      const balData = balRes.json?.data as {
        mode: string;
        balancePaise: number;
        nonTransferable: boolean;
        nonWithdrawable: boolean;
      };
      assert.equal(balData.mode, 'CLOSED_SYSTEM_NON_CASH');
      assert.equal(balData.nonTransferable, true);
      assert.equal(balData.nonWithdrawable, true);
      assert.equal(balData.balancePaise, 20000);

      // 5. Approved ad slots
      const slotRes = await jsonReq(baseUrl, '/api/v1/commercial/ad-slots', {
        method: 'POST',
        token: adminATok,
        body: {
          slotType: 'PREFERRED_AGENCY',
          sponsorUserId: ids.agencyA1,
          title: 'Hyderabad Preferred Hospitality Partner',
          active: true,
          startsAt: new Date(Date.now() - 60_000).toISOString(),
          endsAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      });
      assert.equal(slotRes.status, 201, slotRes.text);
      const workerSlotList = await jsonReq(baseUrl, '/api/v1/commercial/ad-slots', {
        token: worker1Tok,
      });
      assert.equal(workerSlotList.status, 200);
      const workerSlots = (workerSlotList.json?.data as { items: Array<{ sponsorUserId: string | null }> }).items;
      assert.equal(workerSlots.length, 1);
      assert.equal(workerSlots[0].sponsorUserId, null, 'P2-3: WORKER must not see sponsorUserId');

      const adminSlotList = await jsonReq(baseUrl, '/api/v1/commercial/ad-slots', {
        token: adminATok,
      });
      assert.equal(adminSlotList.status, 200);
      const adminSlots = (adminSlotList.json?.data as { items: Array<{ sponsorUserId: string | null }> }).items;
      assert.equal(adminSlots[0].sponsorUserId, ids.agencyA1, 'ADMIN must see sponsorUserId');

      // 6. Referrals: BUYER_1 -> BUYER_2 succeeds; duplicate returns 409 ALREADY_ATTRIBUTED
      const ref1 = await jsonReq(baseUrl, '/api/v1/commercial/referrals', {
        method: 'POST',
        token: buyer1Tok,
        body: {
          referrerUserId: ids.buyerA1,
          referredUserId: ids.buyerA2,
          attributionCode: `REF-${runTag.slice(0, 6).toUpperCase()}`,
        },
      });
      assert.equal(ref1.status, 201, ref1.text);
      const refData = ref1.json?.data as { id: string };

      const refDup = await jsonReq(baseUrl, '/api/v1/commercial/referrals', {
        method: 'POST',
        token: buyer1Tok,
        body: {
          referrerUserId: ids.buyerA1,
          referredUserId: ids.buyerA2,
          attributionCode: `REF-DUP-1`,
        },
      });
      assert.equal(refDup.status, 409, refDup.text);
      assert.equal(refDup.json?.code, 'ALREADY_ATTRIBUTED');

      // 7. Cross-tenant RLS isolation: Tenant B ADMIN sees 0 rows across all endpoints
      for (const ep of [
        '/api/v1/commercial/invoices',
        '/api/v1/commercial/adjustment-notes',
        '/api/v1/commercial/credits',
        '/api/v1/commercial/ad-slots',
        '/api/v1/commercial/referrals',
      ]) {
        const resB = await jsonReq(baseUrl, ep, { token: adminBTok });
        assert.equal(resB.status, 200, ep);
        assert.equal((resB.json?.data as { items: unknown[] }).items.length, 0, `RLS leak on ${ep}`);
      }
      const balB = await jsonReq(
        baseUrl,
        `/api/v1/commercial/credits/balance?orgUserId=${ids.buyerA1}`,
        { token: adminBTok }
      );
      assert.equal(balB.status, 200);
      assert.equal((balB.json?.data as { balancePaise: number }).balancePaise, 0);

      // 8. Append-only enforcement on all 4 immutable tables
      const appendOnlyChecks: Array<{ label: string; updateSql: string; deleteSql: string; id: string }> = [
        {
          label: 'gst_invoices',
          updateSql: `UPDATE atithi_product_v1.gst_invoices SET total_paise = 0 WHERE id = $1`,
          deleteSql: `DELETE FROM atithi_product_v1.gst_invoices WHERE id = $1`,
          id: firstInv.id,
        },
        {
          label: 'gst_adjustment_notes',
          updateSql: `UPDATE atithi_product_v1.gst_adjustment_notes SET reason = 'TAMPER' WHERE id = $1`,
          deleteSql: `DELETE FROM atithi_product_v1.gst_adjustment_notes WHERE id = $1`,
          id: cnData.id,
        },
        {
          label: 'service_credit_ledger',
          updateSql: `UPDATE atithi_product_v1.service_credit_ledger SET delta_paise = 0 WHERE id = $1`,
          deleteSql: `DELETE FROM atithi_product_v1.service_credit_ledger WHERE id = $1`,
          id: grantData1.id,
        },
        {
          label: 'referral_attributions',
          updateSql: `UPDATE atithi_product_v1.referral_attributions SET attribution_code = 'TAMPER' WHERE id = $1`,
          deleteSql: `DELETE FROM atithi_product_v1.referral_attributions WHERE id = $1`,
          id: refData.id,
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
