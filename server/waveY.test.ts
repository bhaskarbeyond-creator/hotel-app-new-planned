/**
 * AtithiOps V14.77.0 — Wave Y Tests (`server/waveY.test.ts`)
 *
 * Offline test `[T-WAVE-Y-OFFLINE-01]` runs unconditionally:
 *   - `POST /api/wave-x/team-leads/no-show-sweep` RBAC (`401` unauth, `403` WORKER,
 *     `403` non-admin tenant-wide sweep, `405` GET)
 *   - `graceMinutes` strict integer bounds (`-1`, `121`, `15.5`, string -> `400`)
 *   - `runTeamLeadNoShowSweep` safe no-op when `attendance_events` table is absent
 *   - `POST /api/wave-u/admin/tenants` rejects invalid `bootstrapAdminUserId` (`400`)
 *
 * Live PG16 unbroken cross-wave E2E `[T-WAVE-Y-FULL-E2E-01]` runs whenever `DATABASE_URL` is set:
 *   1. Real `POST /api/v1/auth/login` (Admin, Buyer, Agency, Worker — top-level `res.json.token`)
 *   2. `POST /api/v1/core-ops/bookings` (B2 booking window covering `now()`)
 *   3. `POST /api/v1/marketplace/quotes` + `POST /api/v1/marketplace/quotes/:id/accept`
 *   4. `POST /api/wave-x/opt-in` (`leadOptIn: true` as Worker)
 *   5. `POST /api/wave-x/team-leads/nominate` (Model 4 cold-start lead assigned)
 *   6. `POST /api/wave-x/team-leads/no-show-sweep` (flips `ASSIGNED -> AT_RISK` before `CHECK_IN`)
 *   7. Real `POST /api/v1/assignments/:id/gate-token` + `POST /api/v1/assignments/:id/clock` (`CHECK_IN` & `CHECK_OUT`)
 *   8. `POST /api/v1/pilot-ops/shift-closes` (`FINANCE_APPROVED`, `approvedHeadcount: 1`, `worker_fee_paise = 0`)
 *   9. `POST /api/wave-x/payout-bonus` (scoped `workerId`, `bonusPaise: 10000`)
 *  10. `GET /api/wave-s/worker/payout-tracker` (`grossAmountPaise: 75000`, `bonusPaise: 10000`, `workerFeePaise: 0`)
 *  11. `GET /api/v1/day-one/accounting-export/invoices` (`I3` returns `200`, `workerFeePaise: 0`, formula-safe)
 *  12. `POST /api/wave-u/admin/tenants` (`O-01` with `bootstrapAdminUserId` -> `bootstrappedFlagsCount >= 3`, `bootstrappedRoleContext === true`)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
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
  clearWaveURestrictedDbRoleCacheForPool,
  handleWaveURequest,
} from './waveUApi';
import {
  clearWaveXRestrictedDbRoleCacheForPool,
  handleWaveXRequest,
  runTeamLeadNoShowSweep,
} from './waveXApi';

const TEST_SESSION_SECRET = 'wave-y-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-y-test-product-secret-fedcba9876543210';
const TEST_QR_SECRET = 'wave-y-test-qr-secret-00112233445566778899aabb';

const TENANT_A = 'f0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'f0000000-0000-4000-8000-000000000001';
const BUYER_A = 'f0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'f0000000-0000-4000-8000-000000000003';
const WORKER_A = 'f0000000-0000-4000-8000-000000000004';
const FAKE_UUID = 'f0000000-0000-4000-8000-0000000000ff';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-y-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { id: ADMIN_A, tenantId: TENANT_A, email: 'admin@wy.test', role: 'ADMIN', displayName: 'Admin Y', propertyId: null, passwordHash },
    { id: BUYER_A, tenantId: TENANT_A, email: 'buyer@wy.test', role: 'BUYER', displayName: 'Buyer Y', propertyId: null, passwordHash },
    { id: AGENCY_A, tenantId: TENANT_A, email: 'agency@wy.test', role: 'AGENCY', displayName: 'Agency Y', propertyId: null, passwordHash },
    { id: WORKER_A, tenantId: TENANT_A, email: 'worker@wy.test', role: 'WORKER', displayName: 'Worker Y', propertyId: null, passwordHash },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

async function issueToken(repo: ProductRepository, userId: string, tenantId: string, role: ProductRole) {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      typ: PRODUCT_TOKEN_TYPE,
      aud: PRODUCT_TOKEN_AUDIENCE,
      sub: userId,
      tenantId,
      role,
      jti,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId,
    jti,
    userId,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowSec * 1000).toISOString(),
  });
  return token;
}

async function listenServer(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
}

async function jsonReq(
  baseUrl: string,
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: payload,
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

test('[T-WAVE-Y-OFFLINE-01] Wave Y no-show-sweep RBAC/bounds, missing-table safety, and O-01 bootstrap validation', async () => {
  // 1. runTeamLeadNoShowSweep safely returns zero when attendance_events table does not exist
  const missingTblClient = {
    query: async (sql: string) => {
      assert.match(sql, /to_regclass\('atithi_product_v1\.attendance_events'\)/);
      return { rows: [{ has_att: false }] };
    },
  };
  const noopRes = await runTeamLeadNoShowSweep(missingTblClient, TENANT_A, 15);
  assert.deepEqual(noopRes, {
    flippedCount: 0,
    atRiskLeadIds: [],
    promotedLeads: [],
    fallbackBookingIds: [],
  });

  // Invalid UUID guards return zero without querying DB
  const neverClient = {
    query: async () => {
      throw new Error('Should not execute query for invalid UUID');
    },
  };
  assert.deepEqual(await runTeamLeadNoShowSweep(neverClient, 'not-a-uuid', 15), {
    flippedCount: 0,
    atRiskLeadIds: [],
    promotedLeads: [],
    fallbackBookingIds: [],
  });
  assert.deepEqual(await runTeamLeadNoShowSweep(neverClient, TENANT_A, 15, 'bad-booking-id'), {
    flippedCount: 0,
    atRiskLeadIds: [],
    promotedLeads: [],
    fallbackBookingIds: [],
  });

  // 1b. autoPromote: true promotes backup candidate when eligible pool has another worker
  const bookingIdMock = 'f0000000-0000-4000-8000-0000000000b1';
  const flippedLeadMock = 'f0000000-0000-4000-8000-0000000000c1';
  const promotedLeadMock = 'f0000000-0000-4000-8000-0000000000c2';
  const backupWorkerMock = 'f0000000-0000-4000-8000-0000000000d2';
  let sawBackupInsert = false;
  const promoteMockClient = {
    query: async (sql: string) => {
      if (sql.includes("to_regclass('atithi_product_v1.attendance_events')")) {
        return { rows: [{ has_att: true }] };
      }
      if (sql.includes("SET status = 'AT_RISK'")) {
        return {
          rows: [
            {
              id: flippedLeadMock,
              booking_id: bookingIdMock,
              worker_id: WORKER_A,
              assigned_by_user_id: BUYER_A,
              valid_from_text: '2026-12-27T10:00:00Z',
              valid_until_text: '2026-12-27T16:00:00Z',
              stipend_paise: 20000,
              booster_paise: 10000,
            },
          ],
        };
      }
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
      if (sql.includes("status IN ('ASSIGNED', 'BACKUP_ACTIVATED')")) return { rows: [] };
      if (sql.includes("status IN ('REVOKED', 'AT_RISK')")) {
        return { rows: [{ worker_id: WORKER_A }] };
      }
      if (sql.includes('to_regclass(')) {
        return { rows: [{ has_direct: false, has_att: true, has_inc: false, has_rat: false }] };
      }
      if (sql.includes('lead_opt_in = true')) {
        return { rows: [{ worker_id: backupWorkerMock, verified_shifts: 0, last_led_at: null, recent_leads_30d: 0 }] };
      }
      if (sql.includes("'BACKUP_ACTIVATED'")) {
        sawBackupInsert = true;
        return { rows: [{ id: promotedLeadMock, worker_id: backupWorkerMock }] };
      }
      return { rows: [] };
    },
  };
  const promoteRes = await runTeamLeadNoShowSweep(promoteMockClient, TENANT_A, 15, bookingIdMock, {
    autoPromote: true,
    actorUserId: BUYER_A,
  });
  assert.equal(sawBackupInsert, true);
  assert.equal(promoteRes.flippedCount, 1);
  assert.deepEqual(promoteRes.atRiskLeadIds, [flippedLeadMock]);
  assert.equal(promoteRes.promotedLeads.length, 1);
  assert.equal(promoteRes.promotedLeads[0]?.leadId, promotedLeadMock);
  assert.equal(promoteRes.promotedLeads[0]?.workerId, backupWorkerMock);
  assert.deepEqual(promoteRes.fallbackBookingIds, []);

  // 1c. autoPromote: true records NO_LEAD_FALLBACK when eligible pool is empty
  let sawFallbackInsert = false;
  const fallbackMockClient = {
    query: async (sql: string) => {
      if (sql.includes("to_regclass('atithi_product_v1.attendance_events')")) {
        return { rows: [{ has_att: true }] };
      }
      if (sql.includes("SET status = 'AT_RISK'")) {
        return {
          rows: [
            {
              id: flippedLeadMock,
              booking_id: bookingIdMock,
              worker_id: WORKER_A,
              assigned_by_user_id: BUYER_A,
              valid_from_text: '2026-12-27T10:00:00Z',
              valid_until_text: '2026-12-27T16:00:00Z',
              stipend_paise: 20000,
              booster_paise: 10000,
            },
          ],
        };
      }
      if (sql.includes('to_regclass(')) {
        return { rows: [{ has_direct: false, has_att: true, has_inc: false, has_rat: false }] };
      }
      if (sql.includes("'NO_LEAD_FALLBACK'")) {
        sawFallbackInsert = true;
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const fallbackRes = await runTeamLeadNoShowSweep(fallbackMockClient, TENANT_A, 15, bookingIdMock, {
    autoPromote: true,
    actorUserId: BUYER_A,
  });
  assert.equal(sawFallbackInsert, true);
  assert.equal(fallbackRes.promotedLeads.length, 0);
  assert.deepEqual(fallbackRes.fallbackBookingIds, [bookingIdMock]);

  // 2. HTTP RBAC, method, bounds, and O-01 bootstrap validation guards
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
  });
  const adminTok = await issueToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
  const buyerTok = await issueToken(repo, BUYER_A, TENANT_A, 'BUYER');
  const agencyTok = await issueToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
  const workerTok = await issueToken(repo, WORKER_A, TENANT_A, 'WORKER');

  const unsafePool = {
    query: async () => ({ rows: [{ rolsuper: true, rolbypassrls: false }] }),
    connect: async () => {
      throw new Error('Should not connect when role check fails');
    },
  } as unknown as QueryablePool;
  clearWaveXRestrictedDbRoleCacheForPool(unsafePool);
  clearWaveURestrictedDbRoleCacheForPool(unsafePool);

  const server = http.createServer(async (req, res) => {
    const handledX = await handleWaveXRequest(req, res, { pool: unsafePool, productApiCtx });
    if (handledX) return;
    const handledU = await handleWaveURequest(req, res, { pool: unsafePool, productApiCtx });
    if (handledU) return;
    res.writeHead(404);
    res.end();
  });
  const baseUrl = await listenServer(server);
  try {
    // 401 unauthenticated & 405 GET
    assert.equal(
      (await jsonReq(baseUrl, '/api/wave-x/team-leads/no-show-sweep', { method: 'POST' })).status,
      401
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/wave-x/team-leads/no-show-sweep', { method: 'GET', token: adminTok })).status,
      405
    );

    // 403 WORKER forbidden
    assert.equal(
      (
        await jsonReq(baseUrl, '/api/wave-x/team-leads/no-show-sweep', {
          method: 'POST',
          token: workerTok,
          body: { bookingId: FAKE_UUID },
        })
      ).status,
      403
    );

    // 403 non-admin tenant-wide sweep (bookingId omitted)
    for (const [label, tok] of [
      ['BUYER', buyerTok],
      ['AGENCY', agencyTok],
    ] as const) {
      const res = await jsonReq(baseUrl, '/api/wave-x/team-leads/no-show-sweep', {
        method: 'POST',
        token: tok,
        body: { graceMinutes: 15 },
      });
      assert.equal(res.status, 403, `${label} tenant-wide sweep must return 403`);
      assert.equal(res.json?.code, 'FORBIDDEN');
    }

    // 400 graceMinutes bounds validation
    for (const badGrace of [-1, 121, 15.5, '15'] as const) {
      const res = await jsonReq(baseUrl, '/api/wave-x/team-leads/no-show-sweep', {
        method: 'POST',
        token: adminTok,
        body: { graceMinutes: badGrace },
      });
      assert.equal(res.status, 400, `graceMinutes=${String(badGrace)} must return 400`);
      assert.equal(res.json?.code, 'INVALID_INPUT');
    }

    // 503 DB_ROLE_UNSAFE when valid ADMIN tenant-wide sweep reaches pool guard
    const unsafeSweep = await jsonReq(baseUrl, '/api/wave-x/team-leads/no-show-sweep', {
      method: 'POST',
      token: adminTok,
    });
    assert.equal(unsafeSweep.status, 503);
    assert.equal(unsafeSweep.json?.code, 'DB_ROLE_UNSAFE');

    // O-01 invalid bootstrapAdminUserId rejected with 400
    const badBootstrap = await jsonReq(baseUrl, '/api/wave-u/admin/tenants', {
      method: 'POST',
      token: adminTok,
      body: {
        tenantCode: 'WY_BAD_BOOT',
        displayName: 'Wave Y Invalid Bootstrap',
        businessType: 'HOTEL',
        reason: 'Testing invalid bootstrap admin UUID',
        bootstrapAdminUserId: 'not-a-valid-uuid',
      },
    });
    assert.equal(badBootstrap.status, 400);
    assert.equal(badBootstrap.json?.code, 'VALIDATION_FAILED');
  } finally {
    await stopServer(server);
  }
});

test(
  '[T-WAVE-Y-FULL-E2E-01] Unbroken cross-wave PG16 E2E: login -> B2 booking -> quote/accept -> opt-in -> nominate -> no-show-sweep -> gate QR clock -> shift-close -> bonus -> W-06 tracker -> I3 invoice export -> O-01 bootstrap',
  { skip: !process.env.DATABASE_URL ? 'DATABASE_URL not set (runs in CI PostgreSQL 16 job)' : false },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const repo = createPgProductRepository(pool);
    const server = createAtithiOpsServer({
      nodeEnv: 'test',
      sessionSecret: TEST_SESSION_SECRET,
      productSessionSecret: TEST_PRODUCT_SECRET,
      qrSigningSecret: TEST_QR_SECRET,
      productRepository: repo,
      pgPool: pool,
    });
    const baseUrl = await listenServer(server);

    const runTag = crypto.randomBytes(5).toString('hex');
    const tenantA = crypto.randomUUID();
    const propA = crypto.randomUUID();
    const adminA = crypto.randomUUID();
    const buyerA = crypto.randomUUID();
    const agencyA = crypto.randomUUID();
    const workerA = crypto.randomUUID();
    const workerRowId = crypto.randomUUID();
    const assignmentId = crypto.randomUUID();

    const pw = `WaveY-${runTag}-9!`;
    const pwHash = hashPassword(pw);

    const emails = {
      adminA: `wy-admin-${runTag}@wavey.test`,
      buyerA: `wy-buyer-${runTag}@wavey.test`,
      agencyA: `wy-agency-${runTag}@wavey.test`,
      workerA: `wy-worker-${runTag}@wavey.test`,
    };

    try {
      // Seed tenant actors + worker profile (property_id assigned on buyerA for B2 booking creation)
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name, property_id)
           VALUES
             ($1, $2, $3, $4, 'ADMIN', 'Admin YA', NULL),
             ($1, $5, $6, $4, 'BUYER', 'Buyer YA', $7),
             ($1, $8, $9, $4, 'AGENCY', 'Agency YA', NULL),
             ($1, $10, $11, $4, 'WORKER', 'Worker YA', NULL)`,
          [tenantA, adminA, emails.adminA, pwHash, buyerA, emails.buyerA, propA, agencyA, emails.agencyA, workerA, emails.workerA]
        );
        await c.query(
          `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
           VALUES ($1, $2, $3, $4, 'Worker YA', repeat('9', 64), true, true)`,
          [tenantA, workerRowId, workerA, agencyA]
        );
      });

      // 1. Real POST /api/v1/auth/login (top-level res.json.token)
      const login = async (email: string): Promise<string> => {
        const res = await jsonReq(baseUrl, '/api/v1/auth/login', {
          method: 'POST',
          body: { email, password: pw },
        });
        assert.equal(res.status, 200, `Login failed for ${email}: ${res.text}`);
        assert.ok(res.json && typeof res.json.token === 'string', `Missing top-level token for ${email}`);
        return res.json.token;
      };
      const adminTok = await login(emails.adminA);
      const buyerTok = await login(emails.buyerA);
      const agencyTok = await login(emails.agencyA);
      const workerTok = await login(emails.workerA);

      // 2. POST /api/v1/core-ops/bookings (B2 booking window covering now())
      const nowMs = Date.now();
      const bookingRes = await jsonReq(baseUrl, '/api/v1/core-ops/bookings', {
        method: 'POST',
        token: buyerTok,
        body: {
          title: 'Wave Y Full E2E Banquet Shift',
          roleCode: 'STEWARD',
          headcount: 1,
          startsAt: new Date(nowMs - 10 * 60_000).toISOString(),
          endsAt: new Date(nowMs + 5 * 3600_000).toISOString(),
        },
      });
      assert.equal(bookingRes.status, 201, `Create booking failed: ${bookingRes.text}`);
      const bookingData = bookingRes.json?.data as { booking?: { id?: string } } | undefined;
      const bookingId = String(bookingData?.booking?.id ?? '');
      assert.ok(bookingId.length > 0, 'Missing booking ID from B2 response');

      // 3. POST /api/v1/marketplace/quotes + accept (assigns Agency & sets quoted rate 75000 paise)
      const quoteRes = await jsonReq(baseUrl, '/api/v1/marketplace/quotes', {
        method: 'POST',
        token: agencyTok,
        body: {
          bookingId,
          quotedRatePaise: 75000,
          headcount: 1,
          notes: 'Experienced banquet steward rate',
        },
      });
      assert.equal(quoteRes.status, 201, `Quote create failed: ${quoteRes.text}`);
      const quoteId = String((quoteRes.json?.data as { id?: string } | undefined)?.id ?? '');
      assert.ok(quoteId.length > 0, 'Missing quote ID');

      // Seed verified, non-expired IST compliance document for agency (ref_masked must match ^[A-Z]{2,4}-[0-9A-F]{4,8}$)
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.agency_compliance_docs (tenant_id, agency_user_id, doc_type, ref_masked, expiry_date, status)
           VALUES ($1, $2, 'GST_REG', 'GST-A1B2', (now() AT TIME ZONE 'Asia/Kolkata')::date + 90, 'VERIFIED')`,
          [tenantA, agencyA]
        );
      });

      const acceptRes = await jsonReq(baseUrl, `/api/v1/marketplace/quotes/${quoteId}/accept`, {
        method: 'POST',
        token: buyerTok,
      });
      assert.equal(acceptRes.status, 200, `Quote accept failed: ${acceptRes.text}`);

      // Seed ACCEPTED assignment linking workerRowId -> bookingId
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status)
           VALUES ($1, $2, $3, 1, $4, 'ACCEPTED')`,
          [tenantA, assignmentId, bookingId, workerRowId]
        );
      });

      // 4. POST /api/wave-x/opt-in (leadOptIn: true as Worker)
      const optInRes = await jsonReq(baseUrl, '/api/wave-x/opt-in', {
        method: 'POST',
        token: workerTok,
        body: { leadOptIn: true },
      });
      assert.equal(optInRes.status, 200, `Opt-in failed: ${optInRes.text}`);
      assert.equal((optInRes.json?.data as { leadOptIn?: boolean } | undefined)?.leadOptIn, true);

      // 5. POST /api/wave-x/team-leads/nominate (Model 4 cold-start lead assigned)
      const nomRes = await jsonReq(baseUrl, '/api/wave-x/team-leads/nominate', {
        method: 'POST',
        token: buyerTok,
        body: { bookingId, stipendPaise: 20000, boosterPaise: 10000 },
      });
      assert.equal(nomRes.status, 201, `Nominate failed: ${nomRes.text}`);
      const nomData = nomRes.json?.data as {
        status?: string;
        lead?: { id?: string; status?: string; isColdStart?: boolean };
      };
      const leadId = String(nomData?.lead?.id ?? '');
      assert.ok(leadId.length > 0, 'Missing nominated lead ID');
      assert.equal(nomData?.lead?.status, 'ASSIGNED');
      assert.equal(nomData?.lead?.isColdStart, true);

      // 6. POST /api/wave-x/team-leads/no-show-sweep (ASSIGNED -> AT_RISK before CHECK_IN, autoPromote: true -> NO_LEAD_FALLBACK)
      const sweepRes = await jsonReq(baseUrl, '/api/wave-x/team-leads/no-show-sweep', {
        method: 'POST',
        token: buyerTok,
        body: { bookingId, graceMinutes: 15, autoPromote: true },
      });
      assert.equal(sweepRes.status, 200, `No-show sweep failed: ${sweepRes.text}`);
      const sweepData = sweepRes.json?.data as {
        flippedCount?: number;
        atRiskLeadIds?: string[];
        graceMinutes?: number;
        autoPromote?: boolean;
        promotedLeads?: unknown[];
        fallbackBookingIds?: string[];
        promotedCount?: number;
        fallbackCount?: number;
      };
      assert.equal(sweepData?.flippedCount, 1);
      assert.equal(sweepData?.graceMinutes, 15);
      assert.equal(sweepData?.autoPromote, true);
      assert.ok(Array.isArray(sweepData?.atRiskLeadIds) && sweepData.atRiskLeadIds.includes(leadId));
      assert.equal(sweepData?.promotedCount, 0);
      assert.equal(sweepData?.fallbackCount, 1);
      assert.ok(Array.isArray(sweepData?.fallbackBookingIds) && sweepData.fallbackBookingIds.includes(bookingId));

      const leadListRes = await jsonReq(baseUrl, `/api/wave-x/team-leads?bookingId=${bookingId}`, {
        token: buyerTok,
      });
      assert.equal(leadListRes.status, 200);
      const listedItems = (leadListRes.json?.data as { items?: Array<{ id?: string; status?: string }> })?.items ?? [];
      assert.equal(listedItems.find((r) => r.id === leadId)?.status, 'AT_RISK');
      assert.ok(listedItems.some((r) => r.status === 'NO_LEAD_FALLBACK'), 'Expected NO_LEAD_FALLBACK row after autoPromote sweep');

      // 7. Real gate-token + clock CHECK_IN & CHECK_OUT
      const checkInTokenRes = await jsonReq(baseUrl, `/api/v1/assignments/${assignmentId}/gate-token`, {
        method: 'POST',
        token: buyerTok,
        body: { purpose: 'CHECK_IN' },
      });
      assert.equal(checkInTokenRes.status, 200, `CHECK_IN gate-token failed: ${checkInTokenRes.text}`);
      assert.ok(typeof checkInTokenRes.json?.token === 'string');

      const checkInClockRes = await jsonReq(baseUrl, `/api/v1/assignments/${assignmentId}/clock`, {
        method: 'POST',
        token: workerTok,
        body: { token: checkInTokenRes.json.token, action: 'CHECK_IN' },
      });
      assert.equal(checkInClockRes.status, 200, `CHECK_IN clock failed: ${checkInClockRes.text}`);
      assert.equal(checkInClockRes.json?.clocked, true);

      const checkOutTokenRes = await jsonReq(baseUrl, `/api/v1/assignments/${assignmentId}/gate-token`, {
        method: 'POST',
        token: buyerTok,
        body: { purpose: 'CHECK_OUT' },
      });
      assert.equal(checkOutTokenRes.status, 200, `CHECK_OUT gate-token failed: ${checkOutTokenRes.text}`);
      assert.ok(typeof checkOutTokenRes.json?.token === 'string');

      const checkOutClockRes = await jsonReq(baseUrl, `/api/v1/assignments/${assignmentId}/clock`, {
        method: 'POST',
        token: workerTok,
        body: { token: checkOutTokenRes.json.token, action: 'CHECK_OUT' },
      });
      assert.equal(checkOutClockRes.status, 200, `CHECK_OUT clock failed: ${checkOutClockRes.text}`);
      assert.equal(checkOutClockRes.json?.clocked, true);

      // 8. POST /api/v1/pilot-ops/shift-closes (FINANCE_APPROVED) is HELD pending migration 035 (PACK-W87, KEEP HOLD).
      //    Assert 503 FEATURE_HELD_PENDING_035 AND zero payout-tracker / finance shift-close mutations.
      const countTrackersY = async (): Promise<number> =>
        withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
          const q = await c.query(
            `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.worker_payout_trackers
             WHERE tenant_id = $1 AND booking_id = $2`,
            [tenantA, bookingId]
          );
          return Number(q.rows[0]?.cnt ?? 0);
        });
      const countClosesY = async (): Promise<number> =>
        withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
          const q = await c.query(
            `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.finance_shift_closes
             WHERE tenant_id = $1 AND booking_id = $2`,
            [tenantA, bookingId]
          );
          return Number(q.rows[0]?.cnt ?? 0);
        });
      const trackersBeforeY = await countTrackersY();
      const closesBeforeY = await countClosesY();

      const closeRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
        method: 'POST',
        token: adminTok,
        body: {
          bookingId,
          approvedHeadcount: 1,
          status: 'FINANCE_APPROVED',
          notes: 'Verified full attendance shift close',
        },
      });
      assert.equal(closeRes.status, 503, `Expected approved hold 503: ${closeRes.text}`);
      assert.equal(closeRes.json?.code, 'FEATURE_HELD_PENDING_035');
      assert.equal(await countTrackersY(), trackersBeforeY, 'Held close must not queue payout trackers');
      assert.equal(await countClosesY(), closesBeforeY, 'Held close must not persist a finance shift close');
      assert.equal(trackersBeforeY, 0);

      // 9-10. Payout tracker stays empty while held (no tracker to bonus or read).
      const trackerRes = await jsonReq(baseUrl, '/api/wave-s/worker/payout-tracker', {
        token: workerTok,
      });
      assert.equal(trackerRes.status, 200, `Payout tracker failed: ${trackerRes.text}`);
      const trackerData = trackerRes.json?.data as {
        workerFeePaise?: number;
        items?: Array<unknown>;
      };
      assert.equal(trackerData?.workerFeePaise, 0);
      assert.ok(Array.isArray(trackerData?.items) && trackerData.items.length === 0);
      assert.equal(await countTrackersY(), 0, 'Tracker read must not create payout rows');

      // 11. GET /api/v1/day-one/accounting-export/invoices (I3)
      const exportRes = await jsonReq(baseUrl, '/api/v1/day-one/accounting-export/invoices', {
        token: adminTok,
      });
      assert.equal(exportRes.status, 200, `Invoice export failed: ${exportRes.text}`);
      const exportData = exportRes.json?.data as {
        source?: string;
        workerFeePaise?: number;
        rows?: Array<Record<string, unknown>>;
      };
      // PACK-W87: the accounting export route (waveQApi.ts) reports source DB_QUERY, not PG16_LIVE.
      assert.equal(exportData?.source, 'DB_QUERY');
      assert.equal(exportData?.workerFeePaise, 0);
      assert.ok(Array.isArray(exportData?.rows));
      for (const row of exportData.rows) {
        for (const val of Object.values(row)) {
          if (typeof val === 'string') {
            assert.equal(/^[=+\-@\t\r]/.test(val), false, `Unsafe formula prefix in export field: ${val}`);
          }
        }
      }

      // 12. POST /api/wave-u/admin/tenants (O-01 with atomic flag + role context bootstrap)
      const tenantCode = `WY_${runTag.toUpperCase()}`;
      const provRes = await jsonReq(baseUrl, '/api/wave-u/admin/tenants', {
        method: 'POST',
        token: adminTok,
        body: {
          tenantCode,
          displayName: 'Wave Y Bootstrap Hotel',
          businessType: 'HOTEL',
          reason: 'Full cross-wave O-01 operational bootstrap check',
          bootstrapAdminUserId: adminA,
          bootstrapRoleContextLabel: 'Main Ops Admin',
        },
      });
      assert.equal(provRes.status, 201, `Tenant provision failed: ${provRes.text}`);
      const provData = provRes.json?.data as {
        bootstrappedFlagsCount?: number;
        bootstrappedRoleContext?: boolean;
        item?: { id?: string };
      };
      assert.ok((provData?.bootstrappedFlagsCount ?? 0) >= 3, 'Expected >= 3 fail-closed bootstrap flags');
      assert.equal(provData?.bootstrappedRoleContext, true);

      // Verify honest BOOTSTRAP_ROLE_CONTEXT audit entry (no raw email/password/token)
      const auditRes = await jsonReq(baseUrl, '/api/wave-u/admin/control-audit', {
        token: adminTok,
      });
      assert.equal(auditRes.status, 200);
      const auditItems =
        (auditRes.json?.data as {
          items?: Array<{ entityType?: string; action?: string; afterJson?: Record<string, unknown> }>;
        })?.items ?? [];
      const ctxAudit = auditItems.find(
        (a) => a.entityType === 'TENANT_LIFECYCLE' && a.action === 'BOOTSTRAP_ROLE_CONTEXT'
      );
      assert.ok(ctxAudit, 'Expected BOOTSTRAP_ROLE_CONTEXT audit row');
      assert.equal(ctxAudit.afterJson?.userId, adminA);
      assert.equal(ctxAudit.afterJson?.roleCode, 'ADMIN');
      assert.equal(JSON.stringify(ctxAudit).includes(emails.adminA), false);
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
