/**
 * AtithiOps V14.71.0 — Wave T Code-Ceiling Hardening Tests (`server/waveT.test.ts`)
 *
 * Offline test `[T-WAVE-T-OFFLINE-01]` runs unconditionally:
 *   - `hashOtpDigest` uses keyed HMAC-SHA256 and differs from unkeyed `sha256Hex`
 *   - Two distinct phones ending in `3210` produce distinct `computeCooldownKey` outputs
 *   - Equivalent phone formatting normalizes to identical `computeCooldownKey`
 *   - Production mode with neither `OTP_HMAC_SECRET` nor `SESSION_SECRET` fails closed with `503 OTP_SECRET_MISSING`
 *
 * Live PG16 test `[T-WAVE-T-GOLDEN-01]` runs whenever `DATABASE_URL` is set:
 *   - Real `/api/v1/auth/login` returning top-level `res.json.token`
 *   - A1: two distinct phones ending in `3210` do NOT collide on 60s cooldown (both 201), repeat same phone -> 429
 *   - Wave P: unassigned `AGENCY` calling `POST /api/v1/core-ops/corrections` -> `403 AGENCY_NOT_ASSIGNED`
 *   - Wave P: assigned `AGENCY` calling `POST /api/v1/core-ops/corrections` -> `201`
 *   - Wave B -> W-06: `ADMIN` approves `FINANCE_APPROVED` -> atomically creates `worker_payout_trackers`
 *     (`SCHEDULED_SANDBOX`, `worker_fee_paise = 0`, `bank_account_masked = '****0000'`), unique partial index
 *     blocks duplicate retry, and `GET /api/wave-s/worker/payout-tracker` returns matching row & `workerFeePaise === 0`
 *   - I3: `GET /api/v1/day-one/accounting-export/invoices?fyCode=26-27` valid & Tally CSV `escapeFormulae`-safe
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import Papa from 'papaparse';
import { createAtithiOpsServer } from './index';
import { createPgPool, withTenantTx } from './db';
import { createPgProductRepository } from './productPgRepository';
import {
  createInMemoryProductRepository,
  createProductApiContext,
  hashPassword,
} from './productApi';
import {
  computeCooldownKey,
  handleWaveRRequest,
  hashOtpDigest,
  resolveOtpHmacSecret,
  sha256Hex,
} from './waveRApi';

const TEST_SESSION_SECRET = 'wave-t-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-t-test-product-secret-fedcba9876543210';
const TEST_QR_SECRET = 'wave-t-test-qr-signing-secret-0123456789abcdef';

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
): Promise<{ status: number; json: Record<string, unknown> }> {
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
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

test('[T-WAVE-T-OFFLINE-01] keyed HMAC-SHA256 OTP digest, collision-free cooldown keys, and prod 503 OTP_SECRET_MISSING', async () => {
  const otp = '482913';
  const secret = 'wave-t-unit-hmac-secret-key';
  const digestHmac = hashOtpDigest(otp, secret);
  const digestPlain = sha256Hex(otp);

  assert.match(digestHmac, /^[0-9a-f]{64}$/);
  assert.notEqual(digestHmac, digestPlain, 'OTP digest must use keyed HMAC-SHA256, not unkeyed SHA-256');
  assert.equal(
    digestHmac,
    crypto.createHmac('sha256', secret).update(otp, 'utf8').digest('hex')
  );

  // Two distinct phones ending in 3210 MUST produce different cooldown keys
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const keyA = computeCooldownKey(tenantId, 'PHONE', '+91 98765 43210', secret);
  const keyB = computeCooldownKey(tenantId, 'PHONE', '+91 99999 43210', secret);
  const keyAAlt = computeCooldownKey(tenantId, 'PHONE', '919876543210', secret);

  assert.match(keyA, /^[0-9a-f]{64}$/);
  assert.match(keyB, /^[0-9a-f]{64}$/);
  assert.notEqual(keyA, keyB, 'Distinct phones sharing last-4 3210 must not collide');
  assert.equal(keyA, keyAAlt, 'Equivalent E.164 phone formatting must normalize identically');

  // Production fail-closed check when neither OTP_HMAC_SECRET nor SESSION_SECRET is set
  const prevNodeEnv = process.env.NODE_ENV;
  const prevOtpSecret = process.env.OTP_HMAC_SECRET;
  const prevSessionSecret = process.env.SESSION_SECRET;

  const repo = createInMemoryProductRepository({ seedUsers: [] });
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    engineSessionSecret: TEST_SESSION_SECRET,
    repository: repo,
  });
  const server = http.createServer(async (req, res) => {
    const handled = await handleWaveRRequest(req, res, { pool: null, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  const baseUrl = await listenServer(server);

  try {
    process.env.NODE_ENV = 'production';
    delete process.env.OTP_HMAC_SECRET;
    delete process.env.SESSION_SECRET;

    assert.equal(resolveOtpHmacSecret(), null);

    const reqRes = await jsonReq(baseUrl, '/api/wave-r/auth/otp-request', {
      method: 'POST',
      body: { channel: 'PHONE', destination: '+91 98765 43210', tenantId },
    });
    assert.equal(reqRes.status, 503);
    assert.equal(reqRes.json.code, 'OTP_SECRET_MISSING');

    const verifyRes = await jsonReq(baseUrl, '/api/wave-r/auth/otp-verify', {
      method: 'POST',
      body: { challengeId: tenantId, otp: '123456', tenantId },
    });
    assert.equal(verifyRes.status, 503);
    assert.equal(verifyRes.json.code, 'OTP_SECRET_MISSING');

    // Rejects SESSION_SECRET fallback across all NODE_ENV values and rejects <32-byte OTP_HMAC_SECRET
    process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef-session-secret';
    assert.equal(resolveOtpHmacSecret(), null);

    process.env.OTP_HMAC_SECRET = 'short-secret-under-32b';
    assert.equal(resolveOtpHmacSecret(), null);

    process.env.OTP_HMAC_SECRET = 'dedicated-otp-hmac-secret-at-least-32-bytes';
    assert.equal(resolveOtpHmacSecret(), 'dedicated-otp-hmac-secret-at-least-32-bytes');

    const unconfReqRes = await jsonReq(baseUrl, '/api/wave-r/auth/otp-request', {
      method: 'POST',
      body: { channel: 'PHONE', destination: '+91 98765 43210', tenantId },
    });
    assert.equal(unconfReqRes.status, 503);
    assert.equal(unconfReqRes.json.code, 'OTP_DELIVERY_NOT_CONFIGURED');

    const unconfVerifyRes = await jsonReq(baseUrl, '/api/wave-r/auth/otp-verify', {
      method: 'POST',
      body: { challengeId: tenantId, otp: '123456', tenantId },
    });
    assert.equal(unconfVerifyRes.status, 503);
    assert.equal(unconfVerifyRes.json.code, 'OTP_DELIVERY_NOT_CONFIGURED');
  } finally {
    await stopServer(server);
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevOtpSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = prevOtpSecret;
    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;
  }
});

test(
  '[T-WAVE-T-GOLDEN-01] Wave T PG16 unbroken golden journey: A1 full-dest cooldown, AGENCY correction AuthZ, atomic finance->payout continuity, W-06, and I3 Tally CSV',
  { skip: !process.env.DATABASE_URL },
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

    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const adminA = crypto.randomUUID();
    const buyerA = crypto.randomUUID();
    const agencyAssigned = crypto.randomUUID();
    const agencyUnassigned = crypto.randomUUID();
    const agencyOther = crypto.randomUUID();
    // Ensure unverifiedWorker UUID sorts strictly BEFORE verifiedWorker UUID so test proves
    // attendance ranking (CHECK_IN + CHECK_OUT) — NOT UUID sort order — selects the winner!
    const workerUuidPair = [crypto.randomUUID(), crypto.randomUUID()].sort();
    const workerUserUnverified = workerUuidPair[0];
    const workerUserA = workerUuidPair[1];
    const workerUserOffered = crypto.randomUUID();
    const workerRowA = crypto.randomUUID();
    const workerRowUnverified = crypto.randomUUID();
    const workerRowOffered = crypto.randomUUID();
    const propertyA = crypto.randomUUID();
    const assignmentA = crypto.randomUUID();
    const assignmentUnverified = crypto.randomUUID();
    const assignmentOffered = crypto.randomUUID();
    const quoteA = crypto.randomUUID();
    const quoteOther = crypto.randomUUID();
    const invoiceA = crypto.randomUUID();

    const pw = `WaveT-${runTag}-9!`;
    const pwHash = hashPassword(pw);

    const emails = {
      adminA: `wt-admin-${runTag}@wavet.test`,
      buyerA: `wt-buyer-${runTag}@wavet.test`,
      agencyAssigned: `wt-ag-ok-${runTag}@wavet.test`,
      agencyUnassigned: `wt-ag-no-${runTag}@wavet.test`,
      agencyOther: `wt-ag-hi-${runTag}@wavet.test`,
      workerA: `wt-worker-${runTag}@wavet.test`,
      workerUnverified: `wt-wk-unv-${runTag}@wavet.test`,
      workerOffered: `wt-wk-off-${runTag}@wavet.test`,
    };

    try {
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        for (const [id, email, role, label, propId] of [
          [adminA, emails.adminA, 'ADMIN', 'Wave T Admin', null],
          [buyerA, emails.buyerA, 'BUYER', 'Wave T Buyer', propertyA],
          [agencyAssigned, emails.agencyAssigned, 'AGENCY', 'Wave T Assigned Agency', null],
          [agencyUnassigned, emails.agencyUnassigned, 'AGENCY', 'Wave T Unassigned Agency', null],
          [agencyOther, emails.agencyOther, 'AGENCY', 'Wave T Higher Quote Agency', null],
          [workerUserA, emails.workerA, 'WORKER', 'Wave T Verified Worker', null],
          [workerUserUnverified, emails.workerUnverified, 'WORKER', 'Wave T Unverified Worker', null],
          [workerUserOffered, emails.workerOffered, 'WORKER', 'Wave T Offered Worker', null],
        ] as const) {
          await c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name, property_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [tenantA, id, email, pwHash, role, label, propId]
          );
        }
      });

      // Login helper strictly reading top-level res.json.token
      const login = async (email: string): Promise<string> => {
        const res = await jsonReq(baseUrl, '/api/v1/auth/login', {
          method: 'POST',
          body: { email, password: pw },
        });
        assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.json)}`);
        assert.equal(typeof res.json?.token, 'string', `Missing top-level token for ${email}`);
        return String(res.json.token);
      };

      const adminTok = await login(emails.adminA);
      const buyerTok = await login(emails.buyerA);
      const agencyAssignedTok = await login(emails.agencyAssigned);
      const agencyUnassignedTok = await login(emails.agencyUnassigned);
      const workerTok = await login(emails.workerA);

      // P2-2: Create golden-path booking via real POST /api/v1/core-ops/bookings (B2)
      // Shift window brackets Date.now() so real CHECK_IN and CHECK_OUT API calls succeed.
      const bkRes = await jsonReq(baseUrl, '/api/v1/core-ops/bookings', {
        method: 'POST',
        token: buyerTok,
        body: {
          title: 'Wave T Banquet Shift',
          roleCode: 'STEWARD',
          headcount: 2,
          startsAt: new Date(Date.now() - 60 * 60_000).toISOString(),
          endsAt: new Date(Date.now() + 6 * 60 * 60_000).toISOString(),
        },
      });
      assert.equal(bkRes.status, 201, `B2 booking creation failed: ${JSON.stringify(bkRes.json)}`);
      const bookingA = String(((bkRes.json.data as { booking: { id: string } }).booking).id);

      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.workers
             (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
           VALUES
             ($1, $2, $3, $4, 'Wave T Verified Steward', $5, true, true),
             ($1, $6, $7, $4, 'Wave T Unverified Steward', $8, true, true),
             ($1, $9, $10, $4, 'Wave T Offered Steward', $11, true, true)`,
          [
            tenantA,
            workerRowA,
            workerUserA,
            agencyAssigned,
            sha256Hex(`9198765${runTag}`),
            workerRowUnverified,
            workerUserUnverified,
            sha256Hex(`9198767${runTag}`),
            workerRowOffered,
            workerUserOffered,
            sha256Hex(`9198766${runTag}`),
          ]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.assignments
             (tenant_id, id, booking_id, seat_no, worker_id, status)
           VALUES
             ($1, $2, $3, 1, $4, 'ACCEPTED'),
             ($1, $5, $3, 2, $6, 'ACCEPTED'),
             ($1, $7, $3, 3, $8, 'OFFERED')`,
          [
            tenantA,
            assignmentA,
            bookingA,
            workerRowA,
            assignmentUnverified,
            workerRowUnverified,
            assignmentOffered,
            workerRowOffered,
          ]
        );

        // Agency assigned quote = 65000; unrelated agency quote = 99000 (must NOT leak to workerUserA)
        await c.query(
          `INSERT INTO atithi_product_v1.shift_quotes
             (id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status)
           VALUES
             ($1, $2, $3, $4, 65000, 1, 'ACCEPTED'),
             ($5, $2, $3, $6, 99000, 1, 'ACCEPTED')`,
          [quoteA, tenantA, bookingA, agencyAssigned, quoteOther, agencyOther]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.gst_invoices
             (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, sac_code, issue_date)
           VALUES ($1, $2, $3, $4, '26-27', $5, 65000, 11700, 76700, '998519', CURRENT_DATE)`,
          [invoiceA, tenantA, bookingA, buyerA, `WT-${runTag.slice(0, 6).toUpperCase()}`]
        );
      });

      // A1: Two DIFFERENT phones ending in 3210 have distinct HMAC cooldown keys & OTP request fails closed (503) with ZERO DB inserts
      const cooldownKey1 = computeCooldownKey(tenantA, 'PHONE', '+91 98765 43210', 'wave-t-32byte-otp-hmac-test-secret');
      const cooldownKey2 = computeCooldownKey(tenantA, 'PHONE', '+91 99999 43210', 'wave-t-32byte-otp-hmac-test-secret');
      assert.notEqual(cooldownKey1, cooldownKey2);

      const prevWaveTOtpSecret = process.env.OTP_HMAC_SECRET;
      try {
        process.env.OTP_HMAC_SECRET = 'wave-t-32byte-otp-hmac-test-secret';
        const otp1 = await jsonReq(baseUrl, '/api/wave-r/auth/otp-request', {
          method: 'POST',
          body: { channel: 'PHONE', destination: '+91 98765 43210', tenantId: tenantA },
        });
        assert.equal(otp1.status, 503);
        assert.equal(otp1.json.code, 'OTP_DELIVERY_NOT_CONFIGURED');
      } finally {
        if (prevWaveTOtpSecret === undefined) delete process.env.OTP_HMAC_SECRET;
        else process.env.OTP_HMAC_SECRET = prevWaveTOtpSecret;
      }

      const otpInsertedRows = await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        const q = await c.query(
          `SELECT COUNT(*)::int AS cnt
           FROM atithi_product_v1.auth_otp_challenges
           WHERE tenant_id = $1`,
          [tenantA]
        );
        return Number(q.rows[0]?.cnt ?? 0);
      });
      assert.equal(otpInsertedRows, 0);

      // Wave P: Unassigned AGENCY POST /corrections -> 403 AGENCY_NOT_ASSIGNED
      const deniedCorrection = await jsonReq(baseUrl, '/api/v1/core-ops/corrections', {
        method: 'POST',
        token: agencyUnassignedTok,
        body: {
          bookingId: bookingA,
          fieldName: 'HEADCOUNT',
          proposedValue: '2',
          reason: 'Attempt by unassigned agency',
        },
      });
      assert.equal(deniedCorrection.status, 403);
      assert.equal(deniedCorrection.json.code, 'AGENCY_NOT_ASSIGNED');

      // Assigned AGENCY POST /corrections -> 201
      const allowedCorrection = await jsonReq(baseUrl, '/api/v1/core-ops/corrections', {
        method: 'POST',
        token: agencyAssignedTok,
        body: {
          bookingId: bookingA,
          fieldName: 'HEADCOUNT',
          proposedValue: '2',
          reason: 'Confirmed extra banquet steward',
        },
      });
      assert.equal(
        allowedCorrection.status,
        201,
        `Assigned agency correction failed: ${JSON.stringify(allowedCorrection.json)}`
      );

      // P2-A: Real CHECK_IN and CHECK_OUT attendance via gate-token + clock for verifiedWorker ONLY
      const inQrRes = await jsonReq(baseUrl, `/api/v1/assignments/${assignmentA}/gate-token`, {
        method: 'POST',
        token: buyerTok,
        body: { purpose: 'CHECK_IN', ttlMs: 60_000 },
      });
      assert.equal(inQrRes.status, 200, `CHECK_IN gate-token failed: ${JSON.stringify(inQrRes.json)}`);
      const inQrToken = String(inQrRes.json.token);

      const clockInRes = await jsonReq(baseUrl, `/api/v1/assignments/${assignmentA}/clock`, {
        method: 'POST',
        token: workerTok,
        body: { token: inQrToken, action: 'CHECK_IN' },
      });
      assert.equal(clockInRes.status, 200, `CHECK_IN clock failed: ${JSON.stringify(clockInRes.json)}`);

      const outQrRes = await jsonReq(baseUrl, `/api/v1/assignments/${assignmentA}/gate-token`, {
        method: 'POST',
        token: buyerTok,
        body: { purpose: 'CHECK_OUT', ttlMs: 60_000 },
      });
      assert.equal(outQrRes.status, 200, `CHECK_OUT gate-token failed: ${JSON.stringify(outQrRes.json)}`);
      const outQrToken = String(outQrRes.json.token);

      const clockOutRes = await jsonReq(baseUrl, `/api/v1/assignments/${assignmentA}/clock`, {
        method: 'POST',
        token: workerTok,
        body: { token: outQrToken, action: 'CHECK_OUT' },
      });
      assert.equal(clockOutRes.status, 200, `CHECK_OUT clock failed: ${JSON.stringify(clockOutRes.json)}`);

      // Wave B -> W-06: ADMIN approves FINANCE_APPROVED with approvedHeadcount=2
      // P1-1: unverifiedWorker (has_check_in=false) MUST be excluded even with an open slot!
      // Only verifiedWorker (CHECK_IN+CHECK_OUT) receives a payout tracker.
      const closeRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
        method: 'POST',
        token: adminTok,
        body: {
          bookingId: bookingA,
          approvedHeadcount: 2,
          status: 'FINANCE_APPROVED',
          notes: 'Verified attendance close for Wave W golden path',
        },
      });
      assert.equal(closeRes.status, 201, `Shift close failed: ${JSON.stringify(closeRes.json)}`);
      const closeData = closeRes.json.data as {
        payoutTrackersQueued: number;
        reconciliation: {
          approvedHeadcount: number;
          alreadyQueuedCount: number;
          remainingSlotsBeforeClose: number;
          eligibleWorkerCount: number;
          verifiedAttendanceCount: number;
          unverifiedExcludedCount: number;
          excessAssignmentsExcluded: number;
          headcountShortfall: number;
        };
      };
      assert.equal(
        closeData.payoutTrackersQueued,
        1,
        'Unverified worker without CHECK_IN must be excluded even when approvedHeadcount=2'
      );
      assert.equal(closeData.reconciliation.approvedHeadcount, 2);
      assert.equal(closeData.reconciliation.alreadyQueuedCount, 0);
      assert.equal(closeData.reconciliation.remainingSlotsBeforeClose, 2);
      assert.equal(closeData.reconciliation.eligibleWorkerCount, 2);
      assert.ok(closeData.reconciliation.verifiedAttendanceCount >= 1);
      assert.ok(closeData.reconciliation.unverifiedExcludedCount >= 1);
      assert.equal(closeData.reconciliation.excessAssignmentsExcluded, 0);
      assert.equal(closeData.reconciliation.headcountShortfall, 1);

      // Assert exact DB rows — verifiedWorker (NOT unverifiedWorker or OFFERED) matched to 65000 quote
      const trackerRows = await withTenantTx(
        pool,
        { tenantId: tenantA, role: 'app_runtime' },
        async (c) => {
          const q = await c.query(
            `SELECT worker_id, booking_id, status, bank_account_masked, gross_amount_paise, worker_fee_paise
             FROM atithi_product_v1.worker_payout_trackers
             WHERE tenant_id = $1 AND booking_id = $2`,
            [tenantA, bookingA]
          );
          return q.rows as Array<{
            worker_id: string;
            booking_id: string;
            status: string;
            bank_account_masked: string;
            gross_amount_paise: string | number;
            worker_fee_paise: string | number;
          }>;
        }
      );
      assert.equal(trackerRows.length, 1);
      assert.equal(trackerRows[0].worker_id, workerUserA);
      assert.equal(trackerRows[0].booking_id, bookingA);
      assert.equal(trackerRows[0].status, 'SCHEDULED_SANDBOX');
      assert.equal(trackerRows[0].bank_account_masked, '****0000');
      assert.equal(Number(trackerRows[0].gross_amount_paise), 65000);
      assert.equal(Number(trackerRows[0].worker_fee_paise), 0);

      // P1-2: Second FINANCE_APPROVED close with approvedHeadcount=1 hits cumulative cap (remainingSlots=0)
      const closeRes2 = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
        method: 'POST',
        token: adminTok,
        body: {
          bookingId: bookingA,
          approvedHeadcount: 1,
          status: 'FINANCE_APPROVED',
          notes: 'Repeated finance approval testing cumulative headcount cap',
        },
      });
      assert.equal(closeRes2.status, 201, `Second shift close failed: ${JSON.stringify(closeRes2.json)}`);
      const close2Data = closeRes2.json.data as {
        payoutTrackersQueued: number;
        reconciliation: {
          alreadyQueuedCount: number;
          remainingSlotsBeforeClose: number;
        };
      };
      assert.equal(close2Data.reconciliation.alreadyQueuedCount, 1);
      assert.equal(close2Data.reconciliation.remainingSlotsBeforeClose, 0);
      assert.equal(
        close2Data.payoutTrackersQueued,
        0,
        'Second FINANCE_APPROVED close with remainingSlotsBeforeClose=0 must queue 0 trackers'
      );

      const postRetryCount = await withTenantTx(
        pool,
        { tenantId: tenantA, role: 'app_runtime' },
        async (c) => {
          const q = await c.query(
            `SELECT COUNT(*)::int AS cnt
             FROM atithi_product_v1.worker_payout_trackers
             WHERE tenant_id = $1 AND booking_id = $2`,
            [tenantA, bookingA]
          );
          return Number(q.rows[0]?.cnt ?? 0);
        }
      );
      assert.equal(postRetryCount, 1, 'Total tracker count for booking must stay unchanged at 1');

      // W-06: Worker payout tracker returns queued row with ₹0 worker fee
      const w06 = await jsonReq(baseUrl, '/api/wave-s/worker/payout-tracker', { token: workerTok });
      assert.equal(w06.status, 200);
      const w06Data = w06.json.data as {
        workerFeePaise: number;
        items: Array<{
          shiftCloseId: string | null;
          status: string;
          bankAccountMasked: string;
          grossAmountPaise: number;
          workerFeePaise: number;
        }>;
      };
      assert.equal(w06Data.workerFeePaise, 0);
      assert.equal(w06Data.items.length, 1);
      assert.equal(w06Data.items[0].status, 'SCHEDULED_SANDBOX');
      assert.equal(w06Data.items[0].bankAccountMasked, '****0000');
      assert.equal(w06Data.items[0].grossAmountPaise, 65000);
      assert.equal(w06Data.items[0].workerFeePaise, 0);

      // I3: Tally CSV export valid & escapeFormulae-safe
      const tally = await jsonReq(
        baseUrl,
        '/api/v1/day-one/accounting-export/invoices?fyCode=26-27',
        { token: adminTok }
      );
      assert.equal(tally.status, 200);
      const tallyData = tally.json.data as {
        workerFeePaise: number;
        rows: Array<Record<string, unknown>>;
      };
      assert.equal(tallyData.workerFeePaise, 0);
      assert.ok(tallyData.rows.length >= 1);

      const csv = Papa.unparse(tallyData.rows, { escapeFormulae: true });
      assert.ok(csv.includes('invoiceNumber'));
      assert.ok(csv.includes('65000'));

      const formulaCsv = Papa.unparse([{ reason: "=cmd|'/C calc'!A0" }], { escapeFormulae: true });
      assert.ok(formulaCsv.includes("'=cmd|"), `Expected formula escaping, got: ${formulaCsv}`);
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
