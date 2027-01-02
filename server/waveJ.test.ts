/**
 * AtithiOps V14.61 — Wave J Read-Only Finance Reconciliation & Ledger Reporting Tests
 * (`server/waveJ.test.ts`)
 *
 * Offline tests run unconditionally (stripping inherited DATABASE_URL / PG* env vars in
 * the no-DB test). Live PG16 tests run whenever `DATABASE_URL` is set using REAL
 * PostgreSQL-backed product sessions (`/api/v1/auth/login` reading top-level `r.json.token`)
 * and the restricted `app_runtime` role.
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
  DEAD_LETTER_PAYOUT_NOTE,
  STATUTORY_TAX_DISCLAIMER,
  TRIAL_BALANCE_NOTE,
  WAVE_J_DB_ROLE_CACHE_TTL_MS,
  clearWaveJRestrictedDbRoleCacheForPool,
  handleWaveJRequest,
  redactLastError,
} from './waveJApi';

const TEST_SESSION_SECRET = 'wave-j-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-j-test-product-secret-fedcba9876543210';

const TENANT_A = '8a888888-8888-4888-8888-8888888888a1';
const ADMIN_A = 'fa888888-8888-4888-8888-888888888801';
const BUYER_A = 'ba888888-8888-4888-8888-888888888801';
const AGENCY_A = 'ca888888-8888-4888-8888-888888888801';
const WORKER_A = 'aa888888-8888-4888-8888-888888888801';

const ALL_ENDPOINTS = [
  '/api/v1/finance-reports/trial-balance',
  '/api/v1/finance-reports/deferred-schedule',
  '/api/v1/finance-reports/tax-breakdown',
  '/api/v1/finance-reports/dead-letter-review',
  '/api/v1/finance-reports/cashflow-reserve',
  '/api/v1/finance-reports/event-profitability',
] as const;

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-j-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@wavej.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@wavej.test', role: 'BUYER', displayName: 'Buyer A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@wavej.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@wavej.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

async function issueProductToken(
  repo: ProductRepository,
  sub: string,
  tenantId: string,
  role: ProductRole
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
    createdAt: new Date(nowMs).toISOString(),
  });
  return token;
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

test('Wave J auth (401), ADMIN-only RBAC (403 across all 6 endpoints), read-only 405 & no-DB 503', async () => {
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
    const bareTok = signSessionToken(
      { sub: ADMIN_A, tenantId: TENANT_A, role: 'ADMIN', typ: 'session', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 },
      TEST_SESSION_SECRET
    );

    for (const ep of ALL_ENDPOINTS) {
      // Unauthenticated & bare engine token -> 401
      assert.equal((await jsonReq(baseUrl, 'GET', ep)).status, 401, `Unauth GET ${ep}`);
      assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: bareTok })).status, 401, `Bare token GET ${ep}`);

      // Non-GET -> 405
      for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) {
        const res = await jsonReq(baseUrl, m, ep, { token: adminTok, body: {} });
        assert.equal(res.status, 405, `Expected 405 for ${m} ${ep}`);
        assert.equal(res.json.code, 'METHOD_NOT_ALLOWED');
      }

      // BUYER, AGENCY, WORKER -> 403 FORBIDDEN
      for (const [roleName, tok] of [
        ['BUYER', buyerTok],
        ['AGENCY', agencyTok],
        ['WORKER', workerTok],
      ] as const) {
        const res = await jsonReq(baseUrl, 'GET', ep, { token: tok });
        assert.equal(res.status, 403, `Expected 403 for ${roleName} GET ${ep}`);
        assert.equal(res.json.code, 'FORBIDDEN');
      }

      // ADMIN without DB -> 503 DATABASE_UNAVAILABLE
      const noDb = await jsonReq(baseUrl, 'GET', ep, { token: adminTok });
      assert.equal(noDb.status, 503, `Expected 503 without DB for GET ${ep}`);
      assert.equal(noDb.json.code, 'DATABASE_UNAVAILABLE');
    }
  } finally {
    await stopServer(server);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Wave J 60s TTL restricted DB role guard rejects superuser with 503 DB_ROLE_UNSAFE', async () => {
  assert.equal(WAVE_J_DB_ROLE_CACHE_TTL_MS, 60_000);
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
  });
  const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');

  let unsafe = true;
  const mockPool: QueryablePool = {
    query: async (sql: string) => {
      if (sql.includes('pg_roles')) return { rows: [{ rolsuper: unsafe, rolbypassrls: false }] };
      return { rows: [] };
    },
    connect: async () => ({
      query: async (sql: string) => {
        if (sql.includes('gst_invoices')) {
          return { rows: [{ taxable_paise: '0', gst_paise: '0', total_paise: '0', invoice_count: 0 }] };
        }
        return { rows: [{}] };
      },
      release: () => {},
    }),
  } as unknown as QueryablePool;

  const call = async (url: string) => {
    let statusCode = 200;
    let rawBody = '';
    const req = {
      method: 'GET',
      url,
      headers: { authorization: `Bearer ${adminTok}` },
    } as unknown as http.IncomingMessage;
    const res = {
      writeHead: (code: number) => {
        statusCode = code;
      },
      end: (buf: Buffer) => {
        rawBody = buf.toString('utf8');
      },
    } as unknown as http.ServerResponse;
    await handleWaveJRequest(req, res, { pool: mockPool, productApiCtx });
    return { status: statusCode, json: JSON.parse(rawBody || '{}') };
  };

  const blocked = await call('/api/v1/finance-reports/trial-balance');
  assert.equal(blocked.status, 503);
  assert.equal(blocked.json.code, 'DB_ROLE_UNSAFE');

  unsafe = false;
  clearWaveJRestrictedDbRoleCacheForPool(mockPool);
  const ok = await call('/api/v1/finance-reports/trial-balance');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.source, 'PG16_LIVE');
  assert.equal(ok.json.data.balanced, true);
  assert.equal(ok.json.data.balancedNote, TRIAL_BALANCE_NOTE);
});

test('Wave J redactLastError masks 6+ digit runs, leaves 5-digit numbers untouched, and caps at 120 chars', () => {
  assert.equal(redactLastError(null), null);
  assert.equal(redactLastError(undefined), null);
  assert.equal(redactLastError('HTTP 502 error ref 12345'), 'HTTP 502 error ref 12345');
  assert.equal(
    redactLastError('Account 123456789012 rejected UTR 987654 code 54321'),
    'Account [REDACTED] rejected UTR [REDACTED] code 54321'
  );
  const longErr = `Gateway timeout ${'x'.repeat(200)} 99999999`;
  const redactedLong = redactLastError(longErr);
  assert.ok(redactedLong !== null);
  assert.equal(redactedLong.length, 120);
  assert.equal(redactedLong.includes('99999999'), false);

  const longErrEarlySecret = `UTR 1234567890 failed ${'y'.repeat(200)}`;
  assert.ok(longErrEarlySecret.length >= 200);
  const redactedEarly = redactLastError(longErrEarlySecret);
  assert.ok(redactedEarly !== null);
  assert.equal(redactedEarly.length, 120);
  assert.ok(redactedEarly.includes('[REDACTED]'));
  assert.equal(redactedEarly.includes('1234567890'), false);
});

test(
  'Live PG16 Wave J: exact paise reconciliation across all 6 endpoints & cross-tenant RLS isolation',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const pgRepo = createPgProductRepository(pool);
    const { server, baseUrl } = await startServer(pgRepo, pool);

    const tA = 'a1111111-9999-4999-8999-9999999999a1';
    const tB = 'a1111111-9999-4999-8999-9999999999b2';
    const uAdminA = 'a2222222-9999-4999-8999-9999999999a1';
    const uBuyerA = 'a2222222-9999-4999-8999-9999999999a2';
    const uAgencyA = 'a2222222-9999-4999-8999-9999999999a3';
    const uWorkerA = 'a2222222-9999-4999-8999-9999999999a4';
    const uAdminB = 'a2222222-9999-4999-8999-9999999999b1';
    const bookingA = 'a3333333-9999-4999-8999-9999999999a1';
    const invA1 = 'a4444444-9999-4999-8999-9999999999a1';
    const invA2 = 'a4444444-9999-4999-8999-9999999999a2';
    const pw = 'WaveJ-PG16-Test-Pass!';
    const pwHash = hashPassword(pw);

    try {
      const seedUser = async (tenantId: string, id: string, email: string, role: ProductRole) => {
        await withTenantTx(pool, { tenantId }, (c) =>
          c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, password_hash, active)
             VALUES ($1, $2, $3, $4, $5, $6, true)
             ON CONFLICT (tenant_id, id) DO NOTHING`,
            [tenantId, id, email, role, `WaveJ ${role}`, pwHash]
          )
        );
      };

      await seedUser(tA, uAdminA, 'wavej-admin-a@atithi.test', 'ADMIN');
      await seedUser(tA, uBuyerA, 'wavej-buyer-a@atithi.test', 'BUYER');
      await seedUser(tA, uAgencyA, 'wavej-agency-a@atithi.test', 'AGENCY');
      await seedUser(tA, uWorkerA, 'wavej-worker-a@atithi.test', 'WORKER');
      await seedUser(tB, uAdminB, 'wavej-admin-b@atithi.test', 'ADMIN');

      // Seed Tenant A booking, 2 invoices (1 with 1800 bps, 1 NULL pre-V14.57), CN/DN, credits, dispute, shift close, failed outbox
      await withTenantTx(pool, { tenantId: tA }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
           VALUES ($1, $2, $3, gen_random_uuid(), 'Vizag Gala Dinner', 'STEWARD', 10, now() + interval '1 day', now() + interval '1 day 6 hours', 'OPEN')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, bookingA, uBuyerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.gst_invoices (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, sac_code, gst_rate_bps, issue_date)
           VALUES ($1, $2, $3, $4, '26-27', 'WJ2627-0001', 100000, 18000, 118000, '998513', 1800, '2026-12-15')
           ON CONFLICT (tenant_id, invoice_number) DO NOTHING`,
          [invA1, tA, bookingA, uBuyerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.gst_invoices (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, sac_code, gst_rate_bps, issue_date)
           VALUES ($1, $2, NULL, $3, '26-27', 'WJ2627-0002', 50000, 9000, 59000, '998519', NULL, '2026-11-20')
           ON CONFLICT (tenant_id, invoice_number) DO NOTHING`,
          [invA2, tA, uBuyerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.gst_adjustment_notes (tenant_id, invoice_id, note_kind, fy_code, note_number, amount_paise, reason, issue_date)
           VALUES ($1, $2, 'CN', '26-27', 'WJCN-0001', 10000, 'Headcount reduction', '2026-12-16'),
                  ($1, $2, 'DN', '26-27', 'WJDN-0001', 2500, 'Extra overtime hour', '2026-12-17')
           ON CONFLICT (tenant_id, note_number) DO NOTHING`,
          [tA, invA1]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.service_credit_ledger (tenant_id, org_user_id, entry_kind, delta_paise, reference_note, idempotency_key, payload_sha256)
           VALUES ($1, $2, 'GRANT', 20000, 'Pilot credit grant', 'wj-grant-1', repeat('a', 64)),
                  ($1, $2, 'CONSUME', -5000, 'Applied to shift', 'wj-consume-1', repeat('b', 64)),
                  ($1, $2, 'EXPIRE', -2000, 'Quarter expiry', 'wj-expire-1', repeat('c', 64))
           ON CONFLICT (tenant_id, org_user_id, idempotency_key) DO NOTHING`,
          [tA, uBuyerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.dispute_cases (id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status, claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee, summary, sla_due_at)
           VALUES ('a5555555-9999-4999-8999-9999999999a1', $1, $2, $3, 'SHORTFALL', 'OPEN', 10001, 0, false, 'One steward absent', now() + interval '72 hours')
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tA, bookingA, uBuyerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.finance_shift_closes (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status)
           VALUES ('a6666666-9999-4999-8999-9999999999a1', $1, $2, $3, 'ADMIN', 9, 'FINANCE_APPROVED')
           ON CONFLICT (id) DO NOTHING`,
          [tA, bookingA, uAdminA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.notification_outbox (tenant_id, recipient_user_id, template_key, purpose, locale, idempotency_key, status, attempts, max_attempts)
           VALUES ($1, $2, 'shift.alert', 'SHIFT_ALERT', 'en', 'wj-dlq-1', 'FAILED', 3, 3)
           ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
          [tA, uWorkerA]
        );
      });

      const login = async (email: string) => {
        const r = await jsonReq(baseUrl, 'POST', '/api/v1/auth/login', {
          body: { email, password: pw },
        });
        assert.equal(r.status, 200);
        assert.equal(typeof r.json.token, 'string');
        return r.json.token as string;
      };

      const adminATok = await login('wavej-admin-a@atithi.test');
      const buyerATok = await login('wavej-buyer-a@atithi.test');
      const agencyATok = await login('wavej-agency-a@atithi.test');
      const workerATok = await login('wavej-worker-a@atithi.test');
      const adminBTok = await login('wavej-admin-b@atithi.test');

      // RBAC check on live PG16 server
      for (const ep of ALL_ENDPOINTS) {
        assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: buyerATok })).status, 403);
        assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: agencyATok })).status, 403);
        assert.equal((await jsonReq(baseUrl, 'GET', ep, { token: workerATok })).status, 403);
      }

      // 1. Trial Balance exact paise math
      const tb = await jsonReq(baseUrl, 'GET', '/api/v1/finance-reports/trial-balance', { token: adminATok });
      assert.equal(tb.status, 200);
      assert.equal(tb.json.data.source, 'PG16_LIVE');
      assert.equal(tb.json.data.invoices.taxablePaise, 150000);
      assert.equal(tb.json.data.invoices.gstPaise, 27000);
      assert.equal(tb.json.data.invoices.totalPaise, 177000);
      assert.equal(tb.json.data.gstTotalCheckPaise, 177000);
      assert.equal(tb.json.data.balanced, true);
      assert.equal(tb.json.data.adjustmentNotes.creditNotesPaise, 10000);
      assert.equal(tb.json.data.adjustmentNotes.debitNotesPaise, 2500);
      assert.equal(tb.json.data.serviceCredits.netSignedPaise, 13000);
      assert.equal(tb.json.data.disputes.claimedPaise, 10001);
      assert.equal(tb.json.data.disputes.workerFeeDeductionPaise, 0);

      // 2. Deferred schedule
      const def = await jsonReq(baseUrl, 'GET', '/api/v1/finance-reports/deferred-schedule', { token: adminATok });
      assert.equal(def.status, 200);
      assert.equal(def.json.data.openBookingsCount, 1);
      assert.equal(def.json.data.items.length, 2);

      // 3. Tax breakdown includes UNSPECIFIED_PRE_V1457 bucket & statutory disclaimer
      const tax = await jsonReq(baseUrl, 'GET', '/api/v1/finance-reports/tax-breakdown', { token: adminATok });
      assert.equal(tax.status, 200);
      assert.equal(tax.json.data.disclaimer, STATUTORY_TAX_DISCLAIMER);
      assert.ok(tax.json.data.items.some((r: any) => r.rateBucket === 'UNSPECIFIED_PRE_V1457' && r.gstRateBps === null));
      assert.ok(tax.json.data.items.some((r: any) => r.sacCode === '998513' && r.gstRateBps === 1800));

      // 4. Dead-letter review
      const dlq = await jsonReq(baseUrl, 'GET', '/api/v1/finance-reports/dead-letter-review', { token: adminATok });
      assert.equal(dlq.status, 200);
      assert.equal(dlq.json.data.note, DEAD_LETTER_PAYOUT_NOTE);
      assert.equal(dlq.json.data.items.length, 1);
      assert.equal(dlq.json.data.items[0].status, 'FAILED');

      // 5. Cash-flow reserve
      const cf = await jsonReq(baseUrl, 'GET', '/api/v1/finance-reports/cashflow-reserve', { token: adminATok });
      assert.equal(cf.status, 200);
      assert.equal(cf.json.data.netBilledPaise, 169500); // 177000 + 2500 - 10000
      assert.equal(cf.json.data.outstandingCreditsLiabilityPaise, 13000);
      assert.equal(cf.json.data.openDisputeExposurePaise, 10001);

      // 6. Event profitability joins invoices, CN/DN, 55/45 split, and shift close
      const prof = await jsonReq(baseUrl, 'GET', '/api/v1/finance-reports/event-profitability', { token: adminATok });
      assert.equal(prof.status, 200);
      assert.equal(prof.json.data.items.length, 1);
      const row = prof.json.data.items[0];
      assert.equal(row.netBilledPaise, 110500); // 118000 + 2500 - 10000
      assert.equal(row.buyerRecoveryPaise + row.agencyRecoveryPaise, 10001);
      assert.equal(row.workerDeductionPaise, 0);
      assert.equal(row.latestCloseStatus, 'FINANCE_APPROVED');
      assert.equal(row.latestApprovedHeadcount, 9);

      // 7. Tenant B sees strictly ZERO Tenant A records
      const tbB = await jsonReq(baseUrl, 'GET', '/api/v1/finance-reports/trial-balance', { token: adminBTok });
      assert.equal(tbB.status, 200);
      assert.equal(tbB.json.data.invoices.totalPaise, 0);
      assert.equal(tbB.json.data.disputes.claimedPaise, 0);
      const dlqB = await jsonReq(baseUrl, 'GET', '/api/v1/finance-reports/dead-letter-review', { token: adminBTok });
      assert.equal(dlqB.json.data.items.length, 0);
      const profB = await jsonReq(baseUrl, 'GET', '/api/v1/finance-reports/event-profitability', { token: adminBTok });
      assert.equal(profB.json.data.items.length, 0);
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
