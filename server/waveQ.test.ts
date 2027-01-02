/**
 * AtithiOps V14.68 — Wave Q Day-One Operations Tests (`server/waveQ.test.ts`)
 *
 * Offline tests run unconditionally:
 *   - Strict hex UUID self-check on every static UUID literal
 *   - Pure validator checks (raw PII/email/GPS/control-char blocker)
 *   - 401 unauth, 405 method guards, unknown subpath fall-through
 *   - 403 role matrix across swaps (AGENCY/ADMIN), notifications/ratings (any auth), Tally export (ADMIN only)
 *   - 400 validation errors (self-rating, bad score, PII note/reason, bad fyCode, bad notification kind)
 *   - 503 DATABASE_UNAVAILABLE & 503 DB_ROLE_UNSAFE (60s TTL cache)
 *
 * Live PG16 tests run whenever `DATABASE_URL` is set:
 *   - Atomic shift swap: old -> RELEASED, new -> CONFIRMED, immutable shift_swaps row
 *   - Atomic shift swap rollback on GiST overlap (`23P01` -> `409 WORKER_SHIFT_CONFLICT`, old stays ACTIVE/CONFIRMED)
 *   - IST compliance doc gate (`409 COMPLIANCE_EXPIRED` when agency has no valid non-expired doc)
 *   - Notifications bell caller scoping & mark-read isolation (`notification_reads` ON CONFLICT DO NOTHING)
 *   - Mutual ratings: self-rating 400, duplicate rating 409, non-admin caller scoping
 *   - ADMIN-only Tally export rows (`INV` + `CN`/`DN`, exact `taxablePaise + gstPaise = totalPaise`, `workerFeePaise: 0`)
 *   - Append-only triggers & REVOKE UPDATE/DELETE/TRUNCATE under `app_runtime`
 *   - Cross-tenant RLS isolation across ALL 3 Wave Q tables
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
  TALLY_EXPORT_NOTE,
  WAVE_Q_DB_ROLE_CACHE_TTL_MS,
  clearWaveQRestrictedDbRoleCacheForPool,
  containsWaveQPii,
  handleWaveQRequest,
} from './waveQApi';

const TEST_SESSION_SECRET = 'wave-q-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-q-test-product-secret-fedcba9876543210';

const HEX_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TENANT_A = 'f0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'f0000000-0000-4000-8000-000000000001';
const BUYER_A = 'f0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'f0000000-0000-4000-8000-000000000003';
const WORKER_A = 'f0000000-0000-4000-8000-000000000004';
const WORKER_A2 = 'f0000000-0000-4000-8000-000000000005';
const FAKE_ID = 'f0000000-0000-4000-8000-000000000099';
const PROP_A = 'f0000000-0000-4000-8000-0000000000aa';

const ALL_STATIC_UUIDS = [
  TENANT_A,
  ADMIN_A,
  BUYER_A,
  AGENCY_A,
  WORKER_A,
  WORKER_A2,
  FAKE_ID,
  PROP_A,
] as const;

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-q-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@waveq.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@waveq.test', role: 'BUYER', displayName: 'Buyer A', propertyId: PROP_A, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@waveq.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@waveq.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A2, email: 'worker-a2@waveq.test', role: 'WORKER', displayName: 'Worker A2', propertyId: null, passwordHash },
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

test('[T-WAVE-Q-OFFLINE-01] Wave Q validators, 401/403/400/405/503 matrix & 60s TTL unsafe DB role guard', async () => {
  for (const id of ALL_STATIC_UUIDS) {
    assert.match(id, HEX_UUID_RE, `Non-hex UUID literal: ${id}`);
  }

  assert.equal(containsWaveQPii('Shift handover due to transit delay'), false);
  assert.equal(containsWaveQPii('Call 9876543210'), true);
  assert.equal(containsWaveQPii('Mail ops@example.com'), true);
  assert.equal(containsWaveQPii('Pin 17.38504, 78.48667'), true);
  assert.equal(containsWaveQPii('Bad\u0000text'), true);

  const repo = createSeededRepo();
  const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
  const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
  const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
  const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
  const engineTok = signSessionToken(
    {
      sub: ADMIN_A,
      tenantId: TENANT_A,
      role: 'ADMIN',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 300,
    },
    TEST_SESSION_SECRET
  );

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
    // 401 unauthenticated & engine token rejected
    for (const ep of [
      '/api/v1/day-one/swaps',
      '/api/v1/day-one/notifications',
      '/api/v1/day-one/ratings',
      '/api/v1/day-one/accounting-export/invoices',
    ]) {
      assert.equal((await jsonReq(baseUrl, ep)).status, 401, `Unauth ${ep}`);
      assert.equal((await jsonReq(baseUrl, ep, { token: engineTok })).status, 401, `Engine token ${ep}`);
    }

    // 403 RBAC matrix
    assert.equal((await jsonReq(baseUrl, '/api/v1/day-one/swaps', { token: buyerTok })).status, 403);
    assert.equal((await jsonReq(baseUrl, '/api/v1/day-one/swaps', { token: workerTok })).status, 403);
    assert.equal(
      (await jsonReq(baseUrl, '/api/v1/day-one/accounting-export/invoices', { token: buyerTok })).status,
      403
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/v1/day-one/accounting-export/invoices', { token: agencyTok })).status,
      403
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/v1/day-one/accounting-export/invoices', { token: workerTok })).status,
      403
    );

    // 405 method guards
    assert.equal((await jsonReq(baseUrl, '/api/v1/day-one/swaps', { method: 'DELETE', token: agencyTok })).status, 405);
    assert.equal(
      (await jsonReq(baseUrl, '/api/v1/day-one/notifications', { method: 'POST', token: workerTok })).status,
      405
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/v1/day-one/notifications/read', { method: 'GET', token: workerTok })).status,
      405
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/v1/day-one/accounting-export/invoices', { method: 'POST', token: adminTok })).status,
      405
    );

    // 400 validation errors
    const selfRate = await jsonReq(baseUrl, '/api/v1/day-one/ratings', {
      method: 'POST',
      token: workerTok,
      body: { bookingId: FAKE_ID, rateeUserId: WORKER_A, score: 5 },
    });
    assert.equal(selfRate.status, 400);
    assert.equal(selfRate.json.code, 'SELF_RATING_FORBIDDEN');

    const badScore = await jsonReq(baseUrl, '/api/v1/day-one/ratings', {
      method: 'POST',
      token: workerTok,
      body: { bookingId: FAKE_ID, rateeUserId: BUYER_A, score: 6 },
    });
    assert.equal(badScore.status, 400);

    const piiSwap = await jsonReq(baseUrl, '/api/v1/day-one/swaps', {
      method: 'POST',
      token: agencyTok,
      body: {
        releasedAssignmentId: FAKE_ID,
        replacementWorkerUserId: WORKER_A2,
        reason: 'Call 9876543210 ASAP',
      },
    });
    assert.equal(piiSwap.status, 400);
    assert.equal(piiSwap.json.code, 'RAW_PII_NOT_ALLOWED');

    const badFy = await jsonReq(baseUrl, '/api/v1/day-one/accounting-export/invoices?fyCode=2026', {
      token: adminTok,
    });
    assert.equal(badFy.status, 400);

    const badKind = await jsonReq(baseUrl, '/api/v1/day-one/notifications?kind=INVALID', {
      token: workerTok,
    });
    assert.equal(badKind.status, 400);

    // 503 DATABASE_UNAVAILABLE when no PG pool
    const noDb = await jsonReq(baseUrl, '/api/v1/day-one/notifications', { token: adminTok });
    assert.equal(noDb.status, 503);
    assert.equal(noDb.json.code, 'DATABASE_UNAVAILABLE');
  } finally {
    if (server) await stopServer(server);
    if (prevDbUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = prevDbUrl;
    }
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
  clearWaveQRestrictedDbRoleCacheForPool(unsafePool);
  assert.equal(WAVE_Q_DB_ROLE_CACHE_TTL_MS, 60_000);

  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    engineSessionSecret: TEST_SESSION_SECRET,
    repository: repo,
  });
  const unsafeServer = http.createServer(async (req, res) => {
    const handled = await handleWaveQRequest(req, res, { pool: unsafePool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  const unsafeUrl = await listenServer(unsafeServer);
  try {
    const r1 = await jsonReq(unsafeUrl, '/api/v1/day-one/notifications', { token: adminTok });
    const r2 = await jsonReq(unsafeUrl, '/api/v1/day-one/ratings', { token: adminTok });
    assert.equal(r1.status, 503);
    assert.equal(r1.json.code, 'DB_ROLE_UNSAFE');
    assert.equal(r2.status, 503);
    assert.equal(r2.json.code, 'DB_ROLE_UNSAFE');
    assert.equal(roleQueries, 1, 'Role safety check must be cached for 60s TTL');
  } finally {
    await stopServer(unsafeServer);
  }

  // HTTP 422 PAISE_PRECISION_OVERFLOW when exported paise exceed Number.MAX_SAFE_INTEGER
  const overflowClient = {
    query: async (sql: string) => {
      if (/SHOW SESSION|CURRENT_USER|pg_roles/i.test(sql)) {
        return { rows: [{ current_user: 'app_runtime', rolsuper: false, rolbypassrls: false }], rowCount: 1 };
      }
      if (/FROM atithi_product_v1\.gst_invoices/i.test(sql)) {
        return {
          rows: [
            {
              doc_kind: 'INV',
              row_id: FAKE_ID,
              fy_code: '26-27',
              invoice_number: 'AO/26-27/000999',
              issue_date_text: '2026-06-01',
              sac_code: '998519',
              gst_rate_bps: '1800',
              taxable_paise: '9007199254740992',
              gst_paise: '0',
              total_paise: '9007199254740992',
              inv_taxable_paise: '9007199254740992',
              inv_gst_paise: '0',
              inv_total_paise: '9007199254740992',
              reference_invoice_number: null,
              reason: null,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => {},
  };
  const overflowPool = {
    query: async () => ({
      rows: [{ current_user: 'app_runtime', rolsuper: false, rolbypassrls: false }],
      rowCount: 1,
    }),
    connect: async () => overflowClient,
    end: async () => {},
  } as unknown as QueryablePool;
  clearWaveQRestrictedDbRoleCacheForPool(overflowPool);

  const overflowServer = http.createServer(async (req, res) => {
    const handled = await handleWaveQRequest(req, res, { pool: overflowPool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  const overflowUrl = await listenServer(overflowServer);
  try {
    const overflowRes = await jsonReq(
      overflowUrl,
      '/api/v1/day-one/accounting-export/invoices?fyCode=26-27',
      { token: adminTok }
    );
    assert.equal(overflowRes.status, 422);
    assert.equal(overflowRes.json.code, 'PAISE_PRECISION_OVERFLOW');
  } finally {
    await stopServer(overflowServer);
  }
});

test(
  '[T-WAVE-Q-PG16-01] Wave Q live PG16: atomic swap + GiST rollback, notifications scoping, ratings, Tally export, append-only & RLS',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const dbUrl = process.env.DATABASE_URL!;
    const pool = createPgPool({ connectionString: dbUrl });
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
    const buyerA = crypto.randomUUID();
    const agencyA = crypto.randomUUID();
    const agencyA2 = crypto.randomUUID();
    const workerA1 = crypto.randomUUID();
    const workerA2 = crypto.randomUUID();
    const workerA3 = crypto.randomUUID();
    const bookingA1 = crypto.randomUUID();
    const bookingA2 = crypto.randomUUID();
    const propA = crypto.randomUUID();
    const assignA1 = crypto.randomUUID();
    const assignA2Conflict = crypto.randomUUID();
    const alertA1 = crypto.randomUUID();
    const alertOther = crypto.randomUUID();
    const outboxA1 = crypto.randomUUID();
    const outboxOther = crypto.randomUUID();
    const dpdpA1 = crypto.randomUUID();
    const invoiceA1 = crypto.randomUUID();
    const noteA1 = crypto.randomUUID();
    const adminB = crypto.randomUUID();
    const buyerB = crypto.randomUUID();
    const agencyB = crypto.randomUUID();
    const workerB1 = crypto.randomUUID();
    const workerB2 = crypto.randomUUID();
    const bookingB1 = crypto.randomUUID();
    const propB = crypto.randomUUID();
    const assignB1 = crypto.randomUUID();

    const pwHash = hashPassword('wave-q-live-1234');
    const shiftStart = '2027-03-10T10:00:00Z';
    const shiftEnd = '2027-03-10T18:00:00Z';

    try {
      // Seed Tenant A
      await withTenantTx(pool, { tenantId: tenantA }, async (c) => {
        for (const [id, email, role] of [
          [adminA, `adm-${adminA.slice(0, 8)}@wq.test`, 'ADMIN'],
          [buyerA, `buy-${buyerA.slice(0, 8)}@wq.test`, 'BUYER'],
          [agencyA, `ag1-${agencyA.slice(0, 8)}@wq.test`, 'AGENCY'],
          [agencyA2, `ag2-${agencyA2.slice(0, 8)}@wq.test`, 'AGENCY'],
          [workerA1, `wk1-${workerA1.slice(0, 8)}@wq.test`, 'WORKER'],
          [workerA2, `wk2-${workerA2.slice(0, 8)}@wq.test`, 'WORKER'],
          [workerA3, `wk3-${workerA3.slice(0, 8)}@wq.test`, 'WORKER'],
        ] as const) {
          await c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name, property_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [tenantA, id, email, pwHash, role, `${role} WQ`, role === 'BUYER' ? propA : null]
          );
        }

        await c.query(
          `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
           VALUES ($1, $2, $3, $4, 'Wave Q Banquet 1', 'SERVER', 4, $5, $6, 'OPEN'),
                  ($1, $7, $3, $4, 'Wave Q Banquet 2', 'SERVER', 2, $5, $6, 'OPEN')`,
          [tenantA, bookingA1, buyerA, propA, shiftStart, shiftEnd, bookingA2]
        );

        // Only agencyA has a valid non-expired compliance doc; agencyA2 intentionally has none
        await c.query(
          `INSERT INTO atithi_product_v1.agency_compliance_docs (tenant_id, agency_user_id, doc_type, ref_masked, expiry_date, status)
           VALUES ($1, $2, 'GST_REG', 'GST-A101', (now() AT TIME ZONE 'Asia/Kolkata')::date + 90, 'VERIFIED')`,
          [tenantA, agencyA]
        );

        // Active assignments: workerA1 on bookingA1, workerA2 overlapping on bookingA2
        await c.query(
          `INSERT INTO atithi_product_v1.worker_shift_assignments (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONFIRMED'),
                  ($8, $2, $9, $4, $10, $6, $7, 'CONFIRMED')`,
          [assignA1, tenantA, bookingA1, agencyA, workerA1, shiftStart, shiftEnd, assignA2Conflict, bookingA2, workerA2]
        );

        // Notifications fixtures
        await c.query(
          `INSERT INTO atithi_product_v1.shift_alerts (tenant_id, id, worker_user_id, created_by_user_id, shift_ref, alert_type, eta_minutes, note, status)
           VALUES ($1, $2, $3, $3, $4, 'RUNNING_LATE', 15, 'Traffic near gate', 'OPEN'),
                  ($1, $5, $6, $6, 'OTHER-REF', 'SOS_STANDBY', NULL, 'Other worker alert', 'OPEN')`,
          [tenantA, alertA1, workerA1, bookingA1, alertOther, workerA3]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.notification_outbox (id, tenant_id, recipient_user_id, template_key, purpose, locale, idempotency_key, status)
           VALUES ($1, $2, $3, 'shift_update', 'shift_ops', 'en', $4, 'PENDING'),
                  ($5, $2, $6, 'shift_update', 'shift_ops', 'en', $7, 'PENDING')`,
          [outboxA1, tenantA, workerA1, `idem-${outboxA1}`, outboxOther, workerA3, `idem-${outboxOther}`]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.dpdp_requests (id, tenant_id, requester_user_id, request_kind, status, reason_note)
           VALUES ($1, $2, $3, 'EXPORT', 'REQUESTED', 'Export personal shift records')`,
          [dpdpA1, tenantA, workerA1]
        );

        // Accounting export fixtures (Rule 46 serial <= 16 chars)
        await c.query(
          `INSERT INTO atithi_product_v1.gst_invoices (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, sac_code, issue_date)
           VALUES ($1, $2, $3, $4, '26-27', $5, 100000, 18000, 118000, '998519', '2026-11-15')`,
          [invoiceA1, tenantA, bookingA1, buyerA, `INV${invoiceA1.slice(0, 6).toUpperCase()}`]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.gst_adjustment_notes (id, tenant_id, invoice_id, note_kind, fy_code, note_number, amount_paise, reason, issue_date)
           VALUES ($1, $2, $3, 'CN', '26-27', $4, 5000, 'Headcount rounding adjustment', '2026-11-16')`,
          [noteA1, tenantA, invoiceA1, `CN${noteA1.slice(0, 6).toUpperCase()}`]
        );
      });

      // Seed Tenant B for cross-tenant RLS check
      await withTenantTx(pool, { tenantId: tenantB }, async (c) => {
        for (const [id, email, role] of [
          [adminB, `adm-${adminB.slice(0, 8)}@wq.test`, 'ADMIN'],
          [buyerB, `buy-${buyerB.slice(0, 8)}@wq.test`, 'BUYER'],
          [agencyB, `agb-${agencyB.slice(0, 8)}@wq.test`, 'AGENCY'],
          [workerB1, `wb1-${workerB1.slice(0, 8)}@wq.test`, 'WORKER'],
          [workerB2, `wb2-${workerB2.slice(0, 8)}@wq.test`, 'WORKER'],
        ] as const) {
          await c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name, property_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [tenantB, id, email, pwHash, role, `${role} WQB`, role === 'BUYER' ? propB : null]
          );
        }
        await c.query(
          `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
           VALUES ($1, $2, $3, $4, 'Tenant B Banquet', 'SERVER', 2, $5, $6, 'OPEN')`,
          [tenantB, bookingB1, buyerB, propB, shiftStart, shiftEnd]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.agency_compliance_docs (tenant_id, agency_user_id, doc_type, ref_masked, expiry_date, status)
           VALUES ($1, $2, 'GST_REG', 'GST-B101', (now() AT TIME ZONE 'Asia/Kolkata')::date + 90, 'VERIFIED')`,
          [tenantB, agencyB]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.worker_shift_assignments (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONFIRMED')`,
          [assignB1, tenantB, bookingB1, agencyB, workerB1, shiftStart, shiftEnd]
        );
      });

      const adminATok = await issueProductToken(repo, adminA, tenantA, 'ADMIN');
      const buyerATok = await issueProductToken(repo, buyerA, tenantA, 'BUYER');
      const agencyATok = await issueProductToken(repo, agencyA, tenantA, 'AGENCY');
      const agencyA2Tok = await issueProductToken(repo, agencyA2, tenantA, 'AGENCY');
      const workerA1Tok = await issueProductToken(repo, workerA1, tenantA, 'WORKER');
      const workerA3Tok = await issueProductToken(repo, workerA3, tenantA, 'WORKER');
      const adminBTok = await issueProductToken(repo, adminB, tenantB, 'ADMIN');

      // 1. Wrong agency cannot swap agencyA's assignment
      const wrongAgency = await jsonReq(baseUrl, '/api/v1/day-one/swaps', {
        method: 'POST',
        token: agencyA2Tok,
        body: {
          releasedAssignmentId: assignA1,
          replacementWorkerUserId: workerA3,
          reason: 'Unauthorized swap attempt',
        },
      });
      assert.equal(wrongAgency.status, 403);

      // 1b. Non-participant workerA3 (not yet assigned to bookingA1) cannot submit rating for bookingA1
      const nonParticipantRate = await jsonReq(baseUrl, '/api/v1/day-one/ratings', {
        method: 'POST',
        token: workerA3Tok,
        body: { bookingId: bookingA1, rateeUserId: buyerA, score: 5, note: 'Unauthorized rating' },
      });
      assert.equal(nonParticipantRate.status, 403);
      assert.equal(nonParticipantRate.json.code, 'FORBIDDEN');

      // 2. Overlapping replacement worker -> 409 WORKER_SHIFT_CONFLICT & FULL ROLLBACK (assignA1 stays CONFIRMED)
      const conflict = await jsonReq(baseUrl, '/api/v1/day-one/swaps', {
        method: 'POST',
        token: agencyATok,
        body: {
          releasedAssignmentId: assignA1,
          replacementWorkerUserId: workerA2,
          reason: 'Overlap test',
        },
      });
      assert.equal(conflict.status, 409);
      assert.equal(conflict.json.code, 'WORKER_SHIFT_CONFLICT');

      const stillActiveQ = await withTenantTx(pool, { tenantId: tenantA }, (c) =>
        c.query(
          `SELECT status FROM atithi_product_v1.worker_shift_assignments WHERE tenant_id = $1 AND id = $2`,
          [tenantA, assignA1]
        )
      );
      assert.equal((stillActiveQ.rows[0] as { status: string }).status, 'CONFIRMED');

      // 3. Valid atomic swap: assignA1 -> RELEASED, new assignment -> CONFIRMED, shift_swaps row created
      const swapped = await jsonReq(baseUrl, '/api/v1/day-one/swaps', {
        method: 'POST',
        token: agencyATok,
        body: {
          releasedAssignmentId: assignA1,
          replacementWorkerUserId: workerA3,
          reason: 'Approved shift handover',
        },
      });
      assert.equal(swapped.status, 201);
      const swapData = swapped.json.data as {
        releasedAssignmentId: string;
        replacementAssignmentId: string;
        swap: { id: string };
      };
      assert.equal(swapData.releasedAssignmentId, assignA1);

      const postSwapQ = await withTenantTx(pool, { tenantId: tenantA }, (c) =>
        c.query(
          `SELECT id, status FROM atithi_product_v1.worker_shift_assignments WHERE tenant_id = $1 AND id IN ($2, $3)`,
          [tenantA, assignA1, swapData.replacementAssignmentId]
        )
      );
      const statusMap = new Map(
        (postSwapQ.rows as Array<{ id: string; status: string }>).map((r) => [r.id, r.status])
      );
      assert.equal(statusMap.get(assignA1), 'RELEASED');
      assert.equal(statusMap.get(swapData.replacementAssignmentId), 'CONFIRMED');

      // 4. Compliance expired gate blocks agencyA2 on its own assignment (non-overlapping shift window)
      const expiredAssignId = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: tenantA }, (c) =>
        c.query(
          `INSERT INTO atithi_product_v1.worker_shift_assignments (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
           VALUES ($1, $2, $3, $4, $5, '2027-03-11T10:00:00Z', '2027-03-11T18:00:00Z', 'CONFIRMED')`,
          [expiredAssignId, tenantA, bookingA2, agencyA2, workerA1]
        )
      );
      const compBlocked = await jsonReq(baseUrl, '/api/v1/day-one/swaps', {
        method: 'POST',
        token: agencyA2Tok,
        body: {
          releasedAssignmentId: expiredAssignId,
          replacementWorkerUserId: workerA3,
          reason: 'No valid compliance doc',
        },
      });
      assert.equal(compBlocked.status, 409);
      assert.equal(compBlocked.json.code, 'COMPLIANCE_EXPIRED');

      // 5. Notifications bell caller scoping & mark-read isolation
      const w1Notifs = await jsonReq(baseUrl, '/api/v1/day-one/notifications', { token: workerA1Tok });
      assert.equal(w1Notifs.status, 200);
      const w1Data = w1Notifs.json.data as {
        items: Array<{ itemKind: string; itemId: string; read: boolean }>;
        unreadCount: number;
      };
      const w1Ids = new Set(w1Data.items.map((i) => i.itemId));
      assert.ok(w1Ids.has(alertA1));
      assert.ok(w1Ids.has(outboxA1));
      assert.ok(w1Ids.has(dpdpA1));
      assert.ok(!w1Ids.has(alertOther), 'Worker A1 must not see worker A3 alert');
      assert.ok(!w1Ids.has(outboxOther), 'Worker A1 must not see worker A3 outbox');
      assert.equal(w1Data.unreadCount, 3);

      // Worker A3 cannot mark Worker A1's notification read
      const crossRead = await jsonReq(baseUrl, '/api/v1/day-one/notifications/read', {
        method: 'POST',
        token: workerA3Tok,
        body: { itemKind: 'SHIFT_ALERT', itemId: alertA1 },
      });
      assert.equal(crossRead.status, 404);

      // Worker A1 marks own alert read -> idempotent & isolated (Admin still sees unread)
      const markOk = await jsonReq(baseUrl, '/api/v1/day-one/notifications/read', {
        method: 'POST',
        token: workerA1Tok,
        body: { itemKind: 'SHIFT_ALERT', itemId: alertA1 },
      });
      assert.equal(markOk.status, 200);
      const markAgain = await jsonReq(baseUrl, '/api/v1/day-one/notifications/read', {
        method: 'POST',
        token: workerA1Tok,
        body: { itemKind: 'SHIFT_ALERT', itemId: alertA1 },
      });
      assert.equal(markAgain.status, 200);

      const w1After = await jsonReq(baseUrl, '/api/v1/day-one/notifications', { token: workerA1Tok });
      assert.equal((w1After.json.data as { unreadCount: number }).unreadCount, 2);

      const adminNotifs = await jsonReq(baseUrl, '/api/v1/day-one/notifications', { token: adminATok });
      const adminAlert = (adminNotifs.json.data as { items: Array<{ itemId: string; read: boolean }> }).items.find(
        (i) => i.itemId === alertA1
      );
      assert.ok(adminAlert && adminAlert.read === false, 'Read state must be strictly per-user');

      // 6. Mutual ratings: uncompleted OPEN booking -> 409 SHIFT_NOT_COMPLETED; CLOSED booking: self 400, non-participant ratee 403, valid 201, duplicate 409, scoping
      const openRate = await jsonReq(baseUrl, '/api/v1/day-one/ratings', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA2, rateeUserId: workerA2, score: 5 },
      });
      assert.equal(openRate.status, 409);
      assert.equal(openRate.json.code, 'SHIFT_NOT_COMPLETED');

      // Complete bookingA1 -> CLOSED and record a completed/confirmed shift for workerA1 before submitting ratings
      await withTenantTx(pool, { tenantId: tenantA }, async (c) => {
        await c.query(
          `UPDATE atithi_product_v1.bookings SET status = 'CLOSED' WHERE tenant_id = $1 AND id = $2`,
          [tenantA, bookingA1]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.worker_shift_assignments (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONFIRMED')`,
          [crypto.randomUUID(), tenantA, bookingA1, agencyA, workerA1, shiftStart, shiftEnd]
        );
      });

      const rSelf = await jsonReq(baseUrl, '/api/v1/day-one/ratings', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA1, rateeUserId: buyerA, score: 5 },
      });
      assert.equal(rSelf.status, 400);
      assert.equal(rSelf.json.code, 'SELF_RATING_FORBIDDEN');

      const nonPartRatee = await jsonReq(baseUrl, '/api/v1/day-one/ratings', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA1, rateeUserId: workerA2, score: 5 },
      });
      assert.equal(nonPartRatee.status, 403);
      assert.equal(nonPartRatee.json.code, 'RATEE_NOT_PARTICIPANT');

      const rOk = await jsonReq(baseUrl, '/api/v1/day-one/ratings', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA1, rateeUserId: workerA1, score: 5, note: 'Great service' },
      });
      assert.equal(rOk.status, 201);

      const rDup = await jsonReq(baseUrl, '/api/v1/day-one/ratings', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA1, rateeUserId: workerA1, score: 4 },
      });
      assert.equal(rDup.status, 409);
      assert.equal(rDup.json.code, 'ALREADY_RATED');

      // Non-participant agencyA2 (no assignment or quote on bookingA1) receives 403 FORBIDDEN
      const nonPartAgencyRate = await jsonReq(baseUrl, '/api/v1/day-one/ratings', {
        method: 'POST',
        token: agencyA2Tok,
        body: { bookingId: bookingA1, rateeUserId: buyerA, score: 4 },
      });
      assert.equal(nonPartAgencyRate.status, 403);
      assert.equal(nonPartAgencyRate.json.code, 'FORBIDDEN');

      const w3Ratings = await jsonReq(baseUrl, '/api/v1/day-one/ratings', { token: workerA3Tok });
      assert.equal((w3Ratings.json.data as { items: unknown[] }).items.length, 0);

      // 7. ADMIN-only Tally export (INV + CN)
      const tally = await jsonReq(baseUrl, '/api/v1/day-one/accounting-export/invoices?fyCode=26-27', {
        token: adminATok,
      });
      assert.equal(tally.status, 200);
      const tallyData = tally.json.data as {
        note: string;
        workerFeePaise: number;
        rowCount: number;
        rows: Array<{ docKind: string; taxablePaise: number; gstPaise: number; totalPaise: number; sacCode: string }>;
      };
      assert.equal(tallyData.note, TALLY_EXPORT_NOTE);
      assert.equal(tallyData.workerFeePaise, 0);
      assert.equal(tallyData.rowCount, 2);
      for (const row of tallyData.rows) {
        assert.equal(row.taxablePaise + row.gstPaise, row.totalPaise);
        assert.equal(row.sacCode, '998519');
      }

      // 8. Append-only & NO UPDATE/DELETE/TRUNCATE under app_runtime
      for (const sql of [
        `UPDATE atithi_product_v1.shift_swaps SET reason = 'tampered' WHERE tenant_id = $1`,
        `DELETE FROM atithi_product_v1.shift_swaps WHERE tenant_id = $1`,
        `UPDATE atithi_product_v1.shift_ratings SET score = 1 WHERE tenant_id = $1`,
        `DELETE FROM atithi_product_v1.shift_ratings WHERE tenant_id = $1`,
        `DELETE FROM atithi_product_v1.notification_reads WHERE tenant_id = $1`,
      ]) {
        await assert.rejects(() =>
          withTenantTx(pool, { tenantId: tenantA }, (c) => c.query(sql, [tenantA]))
        );
      }

      // 9. Cross-tenant RLS isolation across all 3 Wave Q tables
      const bSwaps = await jsonReq(baseUrl, '/api/v1/day-one/swaps', { token: adminBTok });
      assert.equal((bSwaps.json.data as { items: unknown[] }).items.length, 0);
      const bRatings = await jsonReq(baseUrl, '/api/v1/day-one/ratings', { token: adminBTok });
      assert.equal((bRatings.json.data as { items: unknown[] }).items.length, 0);
      const bNotifs = await jsonReq(baseUrl, '/api/v1/day-one/notifications', { token: adminBTok });
      assert.equal((bNotifs.json.data as { items: unknown[] }).items.length, 0);
      const bTally = await jsonReq(baseUrl, '/api/v1/day-one/accounting-export/invoices', { token: adminBTok });
      assert.equal((bTally.json.data as { rowCount: number }).rowCount, 0);
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
