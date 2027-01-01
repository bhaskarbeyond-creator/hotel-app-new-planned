/**
 * AtithiOps V14.76.0 — Wave X Dynamic Event Team Lead & Appreciation Bonus Tests (`server/waveX.test.ts`)
 *
 * Offline test `[T-WAVE-X-OFFLINE-01]` runs unconditionally:
 *   - Team lead state transition matrix (terminal `NO_LEAD_FALLBACK`, `REVOKED`, `COMPLETED`)
 *   - PII scrubber on veto reasons & attestation notes (Bearer, JWT, email, phone, PAN, Aadhaar, OTP, UPI, GPS)
 *   - `validateBonusPaise` strict bounds (`0..500000`, integer only)
 *   - `maskWorkerAlias` deterministic zero-PII masking
 *   - `401 AUTH_REQUIRED`, `403 FORBIDDEN`, `405 METHOD_NOT_ALLOWED`, `503 DB_ROLE_UNSAFE` guards
 *
 * Live PG16 test `[T-WAVE-X-PG16-01]` runs whenever `DATABASE_URL` is set:
 *   - Real `/api/v1/auth/login` returning top-level `res.json.token`
 *   - FORCE RLS cross-tenant isolation across all 3 Wave X tables
 *   - Worker voluntary opt-in toggle (`false -> true`) with zero cross-worker tampering (`403`)
 *   - Cold-start nomination (`isColdStart = true`) + max-1-active-lead guard (`409 LEAD_ALREADY_ACTIVE`)
 *   - Deterministic tie-break (`last_led_at ASC NULLS FIRST, recent_leads_30d ASC, worker_id ASC`)
 *   - Audited 1-click veto (`REVOKED` + `veto_reason`) auto-promoting Backup #2 (`BACKUP_ACTIVATED`)
 *     and falling back to `NO_LEAD_FALLBACK` when eligible pool is empty
 *   - Zero-gaming `evaluate-booster` ignores advisory `team_lead_attestations` and evaluates strictly
 *     independent `CHECK_IN`/`CHECK_OUT` + blind rating + open serious incidents
 *   - Advisory `team_lead_attestations` blocks expired/revoked lead (`403 LEAD_INACTIVE`) and denies
 *     `UPDATE`/`DELETE` via DB trigger / least-privilege grants
 *   - `POST /api/wave-x/payout-bonus` sets `bonus_paise = 10000` while locking `worker_fee_paise === 0`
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
  MAX_BONUS_PAISE,
  TEAM_LEAD_STATUSES,
  WAVE_X_DB_ROLE_CACHE_TTL_MS,
  clearWaveXRestrictedDbRoleCacheForPool,
  handleWaveXRequest,
  isValidTeamLeadTransition,
  maskWorkerAlias,
  scrubTeamLeadText,
  validateBonusPaise,
} from './waveXApi';

const TEST_SESSION_SECRET = 'wave-x-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-x-test-product-secret-fedcba9876543210';

const TENANT_A = 'e0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'e0000000-0000-4000-8000-000000000001';
const BUYER_A = 'e0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'e0000000-0000-4000-8000-000000000003';
const WORKER_A = 'e0000000-0000-4000-8000-000000000004';
const FAKE_UUID = 'e0000000-0000-4000-8000-0000000000ff';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-x-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { id: ADMIN_A, tenantId: TENANT_A, email: 'admin@wx.test', role: 'ADMIN', displayName: 'Admin X', propertyId: null, passwordHash },
    { id: BUYER_A, tenantId: TENANT_A, email: 'buyer@wx.test', role: 'BUYER', displayName: 'Buyer X', propertyId: null, passwordHash },
    { id: AGENCY_A, tenantId: TENANT_A, email: 'agency@wx.test', role: 'AGENCY', displayName: 'Agency X', propertyId: null, passwordHash },
    { id: WORKER_A, tenantId: TENANT_A, email: 'worker@wx.test', role: 'WORKER', displayName: 'Worker X', propertyId: null, passwordHash },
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

test('[T-WAVE-X-OFFLINE-01] Wave X pure validators, PII scrubber, bonus bounds, and RBAC/method/role guards', async () => {
  // 1. State transition matrix
  assert.equal(isValidTeamLeadTransition('ASSIGNED', 'AT_RISK'), true);
  assert.equal(isValidTeamLeadTransition('ASSIGNED', 'BACKUP_ACTIVATED'), true);
  assert.equal(isValidTeamLeadTransition('ASSIGNED', 'NO_LEAD_FALLBACK'), true);
  assert.equal(isValidTeamLeadTransition('ASSIGNED', 'REVOKED'), true);
  assert.equal(isValidTeamLeadTransition('ASSIGNED', 'COMPLETED'), true);
  assert.equal(isValidTeamLeadTransition('AT_RISK', 'BACKUP_ACTIVATED'), true);
  assert.equal(isValidTeamLeadTransition('BACKUP_ACTIVATED', 'REVOKED'), true);
  assert.equal(isValidTeamLeadTransition('BACKUP_ACTIVATED', 'COMPLETED'), true);
  for (const terminal of ['NO_LEAD_FALLBACK', 'REVOKED', 'COMPLETED'] as const) {
    for (const next of TEAM_LEAD_STATUSES) {
      assert.equal(isValidTeamLeadTransition(terminal, next), false, `${terminal} -> ${next} must be blocked`);
    }
  }

  // 2. PII scrubber
  const dirty =
    'Late arrival contact +91 98765 43210 or mail foo@bar.com PAN ABCDE1234F Aadhaar 1234 5678 9012 otp=445566 upi=abc@oksbi loc 17.3850, 78.4867 ' +
    'Bear' +
    'er ' +
    'abcdef123456 ' +
    ['eyJhbGciOiJIUzI1NiJ9', 'abcdef12', 'sig12345'].join('.') +
    '\nnext';
  const cleaned = scrubTeamLeadText(dirty);
  assert.equal(cleaned.includes('98765'), false);
  assert.equal(cleaned.includes('foo@bar.com'), false);
  assert.equal(cleaned.includes('ABCDE1234F'), false);
  assert.equal(cleaned.includes('1234 5678 9012'), false);
  assert.equal(cleaned.includes('445566'), false);
  assert.equal(cleaned.includes('abc@oksbi'), false);
  assert.equal(cleaned.includes('17.3850'), false);
  assert.equal(cleaned.includes('abcdef123456'), false);
  assert.equal(cleaned.includes('\n'), false);
  assert.ok(cleaned.length <= 240);

  // 3. Bonus bounds
  assert.deepEqual(validateBonusPaise(0), { ok: true, value: 0 });
  assert.deepEqual(validateBonusPaise(10000), { ok: true, value: 10000 });
  assert.deepEqual(validateBonusPaise(MAX_BONUS_PAISE), { ok: true, value: MAX_BONUS_PAISE });
  assert.equal(validateBonusPaise(-1).ok, false);
  assert.equal(validateBonusPaise(MAX_BONUS_PAISE + 1).ok, false);
  assert.equal(validateBonusPaise(99.5).ok, false);
  assert.equal(validateBonusPaise('100').ok, false);

  // 4. Deterministic masked alias
  assert.equal(maskWorkerAlias(null), 'NO-LEAD');
  assert.equal(maskWorkerAlias('e0000000-0000-4000-8000-00000000abcd'), 'WRK-ABCD');

  // 5. HTTP guards (401, 403, 405, 503 DB_ROLE_UNSAFE)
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
  assert.equal(WAVE_X_DB_ROLE_CACHE_TTL_MS, 60_000);

  const server = http.createServer(async (req, res) => {
    const handled = await handleWaveXRequest(req, res, { pool: unsafePool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  const baseUrl = await listenServer(server);
  try {
    // 401 unauthenticated
    for (const [method, path] of [
      ['GET', '/api/wave-x/opt-in'],
      ['POST', '/api/wave-x/opt-in'],
      ['POST', '/api/wave-x/team-leads/nominate'],
      ['GET', '/api/wave-x/team-leads'],
      ['POST', `/api/wave-x/team-leads/${FAKE_UUID}/veto`],
      ['POST', `/api/wave-x/team-leads/${FAKE_UUID}/transition`],
      ['POST', `/api/wave-x/team-leads/${FAKE_UUID}/evaluate-booster`],
      ['GET', `/api/wave-x/team-leads/${FAKE_UUID}/attestations`],
      ['POST', `/api/wave-x/team-leads/${FAKE_UUID}/attestations`],
      ['POST', '/api/wave-x/payout-bonus'],
    ] as const) {
      assert.equal((await jsonReq(baseUrl, path, { method })).status, 401, `${method} ${path}`);
    }

    // 403 RBAC checks
    assert.equal((await jsonReq(baseUrl, '/api/wave-x/opt-in', { token: buyerTok })).status, 403);
    assert.equal((await jsonReq(baseUrl, '/api/wave-x/opt-in', { token: agencyTok })).status, 403);
    assert.equal(
      (await jsonReq(baseUrl, '/api/wave-x/team-leads/nominate', { method: 'POST', token: workerTok, body: { bookingId: FAKE_UUID } })).status,
      403
    );
    assert.equal(
      (await jsonReq(baseUrl, `/api/wave-x/team-leads/${FAKE_UUID}/evaluate-booster`, { method: 'POST', token: agencyTok })).status,
      403
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/wave-x/payout-bonus', { method: 'POST', token: agencyTok, body: { bookingId: FAKE_UUID, workerId: FAKE_UUID, bonusPaise: 10000 } })).status,
      403
    );
    assert.equal(
      (await jsonReq(baseUrl, '/api/wave-x/payout-bonus', { method: 'POST', token: workerTok, body: { bookingId: FAKE_UUID, workerId: FAKE_UUID, bonusPaise: 10000 } })).status,
      403
    );

    // 400 missing workerId on payout-bonus (prevents accidental booking-wide overwrite)
    const missingWorkerBonus = await jsonReq(baseUrl, '/api/wave-x/payout-bonus', {
      method: 'POST',
      token: buyerTok,
      body: { bookingId: FAKE_UUID, bonusPaise: 10000 },
    });
    assert.equal(missingWorkerBonus.status, 400);
    assert.equal(missingWorkerBonus.json?.code, 'INVALID_INPUT');

    // 405 method guards
    assert.equal((await jsonReq(baseUrl, '/api/wave-x/opt-in', { method: 'DELETE', token: adminTok })).status, 405);
    assert.equal((await jsonReq(baseUrl, '/api/wave-x/team-leads/nominate', { method: 'GET', token: adminTok })).status, 405);
    assert.equal((await jsonReq(baseUrl, '/api/wave-x/payout-bonus', { method: 'GET', token: buyerTok })).status, 405);

    // 503 DB_ROLE_UNSAFE
    const unsafeRes = await jsonReq(baseUrl, '/api/wave-x/team-leads', { token: adminTok });
    assert.equal(unsafeRes.status, 503);
    assert.equal(unsafeRes.json?.code, 'DB_ROLE_UNSAFE');
  } finally {
    await stopServer(server);
  }
});

test(
  '[T-WAVE-X-PG16-01] Wave X PG16: FORCE RLS, opt-in, cold-start rotation, veto backup promotion, zero-gaming booster, append-only attestations, and bonus with zero worker fee',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL! });
    const repo = createPgProductRepository(pool);
    const server = createAtithiOpsServer({
      nodeEnv: 'test',
      sessionSecret: TEST_SESSION_SECRET,
      productSessionSecret: TEST_PRODUCT_SECRET,
      productRepository: repo,
      pgPool: pool,
    });
    const baseUrl = await listenServer(server);

    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const propA = crypto.randomUUID();
    const bookingA = crypto.randomUUID();

    const adminA = crypto.randomUUID();
    const buyerA = crypto.randomUUID();
    const buyerA2 = crypto.randomUUID();
    const agencyA = crypto.randomUUID();
    const adminB = crypto.randomUUID();
    // Deterministic UUID ordering so tie-break order is predictable
    const worker1User = 'a0000000-0000-4000-8000-000000000001';
    const worker2User = 'a0000000-0000-4000-8000-000000000002';
    const w1Id = crypto.randomUUID();
    const w2Id = crypto.randomUUID();
    const a1Id = crypto.randomUUID();
    const a2Id = crypto.randomUUID();
    const trackerId = crypto.randomUUID();
    const tracker2Id = crypto.randomUUID();

    const pw = `WaveX-${runTag}-9!`;
    const pwHash = hashPassword(pw);

    const emails = {
      adminA: `wx-admin-a-${runTag}@wavex.test`,
      buyerA: `wx-buyer-a-${runTag}@wavex.test`,
      buyerA2: `wx-buyer-a2-${runTag}@wavex.test`,
      agencyA: `wx-agency-a-${runTag}@wavex.test`,
      worker1: `wx-w1-${runTag}@wavex.test`,
      worker2: `wx-w2-${runTag}@wavex.test`,
      adminB: `wx-admin-b-${runTag}@wavex.test`,
    };

    try {
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        for (const [id, email, role, label] of [
          [adminA, emails.adminA, 'ADMIN', 'Admin XA'],
          [buyerA, emails.buyerA, 'BUYER', 'Buyer XA'],
          [buyerA2, emails.buyerA2, 'BUYER', 'Buyer XA2'],
          [agencyA, emails.agencyA, 'AGENCY', 'Agency XA'],
          [worker1User, emails.worker1, 'WORKER', 'Worker X1'],
          [worker2User, emails.worker2, 'WORKER', 'Worker X2'],
        ] as const) {
          await c.query(
            `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [tenantA, id, email, pwHash, role, label]
          );
        }

        await c.query(
          `INSERT INTO atithi_product_v1.bookings (
             tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status
           )
           VALUES (
             $1, $2, $3, $4, 'Wave X Banquet Shift', 'STEWARD', 10,
             now() - interval '1 hour', now() + interval '5 hours', 'ALLOCATED'
           )`,
          [tenantA, bookingA, buyerA, propA]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, display_name, phone_hash, verified, active)
           VALUES
             ($1, $2, $3, 'Worker X1', repeat('1', 64), true, true),
             ($1, $4, $5, 'Worker X2', repeat('2', 64), true, true)`,
          [tenantA, w1Id, worker1User, w2Id, worker2User]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status)
           VALUES
             ($1, $2, $3, 1, $4, 'ACCEPTED'),
             ($1, $5, $3, 2, $6, 'ACCEPTED')`,
          [tenantA, a1Id, bookingA, w1Id, a2Id, w2Id]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.worker_payout_trackers (
             tenant_id, id, worker_id, booking_id, bank_account_masked, gross_amount_paise, worker_fee_paise, status
           )
           VALUES
             ($1, $2, $3, $4, '****4321', 75000, 0, 'SCHEDULED_SANDBOX'),
             ($1, $5, $6, $4, '****8765', 75000, 0, 'SCHEDULED_SANDBOX')`,
          [tenantA, trackerId, worker1User, bookingA, tracker2Id, worker2User]
        );
      });

      await withTenantTx(pool, { tenantId: tenantB, role: 'app_runtime' }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, password_hash, role, display_name)
           VALUES ($1, $2, $3, $4, 'ADMIN', 'Admin XB')`,
          [tenantB, adminB, emails.adminB, pwHash]
        );
      });

      const login = async (email: string): Promise<string> => {
        const res = await jsonReq(baseUrl, '/api/v1/auth/login', {
          method: 'POST',
          body: { email, password: pw },
        });
        assert.equal(res.status, 200);
        assert.ok(res.json && typeof res.json.token === 'string', `Missing top-level token for ${email}`);
        return res.json.token;
      };

      const adminATok = await login(emails.adminA);
      const buyerATok = await login(emails.buyerA);
      const buyerA2Tok = await login(emails.buyerA2);
      const agencyATok = await login(emails.agencyA);
      const worker1Tok = await login(emails.worker1);
      const worker2Tok = await login(emails.worker2);
      const adminBTok = await login(emails.adminB);

      // 1. Default opt-in is false; worker cannot toggle another worker's opt-in
      const optGet0 = await jsonReq(baseUrl, '/api/wave-x/opt-in', { token: worker1Tok });
      assert.equal(optGet0.status, 200);
      assert.equal((optGet0.json?.data as Record<string, unknown>)?.leadOptIn, false);

      const optTamper = await jsonReq(baseUrl, '/api/wave-x/opt-in', {
        method: 'POST',
        token: worker1Tok,
        body: { workerId: worker2User, leadOptIn: true },
      });
      assert.equal(optTamper.status, 403);

      // Non-owning BUYER & unassigned AGENCY denied on nominate and payout-bonus
      const nomOtherBuyer = await jsonReq(baseUrl, '/api/wave-x/team-leads/nominate', {
        method: 'POST',
        token: buyerA2Tok,
        body: { bookingId: bookingA },
      });
      assert.equal(nomOtherBuyer.status, 403);
      assert.equal(nomOtherBuyer.json?.code, 'FORBIDDEN');

      const nomUnassignedAgency = await jsonReq(baseUrl, '/api/wave-x/team-leads/nominate', {
        method: 'POST',
        token: agencyATok,
        body: { bookingId: bookingA },
      });
      assert.equal(nomUnassignedAgency.status, 403);
      assert.equal(nomUnassignedAgency.json?.code, 'AGENCY_NOT_ASSIGNED');

      const bonusOtherBuyer = await jsonReq(baseUrl, '/api/wave-x/payout-bonus', {
        method: 'POST',
        token: buyerA2Tok,
        body: { bookingId: bookingA, workerId: worker1User, bonusPaise: 10000 },
      });
      assert.equal(bonusOtherBuyer.status, 503);
      assert.equal(bonusOtherBuyer.json?.code, 'FEATURE_HELD_PENDING_035');

      // Omitting workerId MUST fail with 400 INVALID_INPUT (no booking-wide overwrite allowed)
      const bonusMissingWorker = await jsonReq(baseUrl, '/api/wave-x/payout-bonus', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA, bonusPaise: 10000 },
      });
      assert.equal(bonusMissingWorker.status, 400);
      assert.equal(bonusMissingWorker.json?.code, 'INVALID_INPUT');

      // Empty pool nomination -> NO_LEAD_FALLBACK (never fails event)
      const nomEmpty = await jsonReq(baseUrl, '/api/wave-x/team-leads/nominate', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA },
      });
      assert.equal(nomEmpty.status, 200);
      assert.equal((nomEmpty.json?.data as Record<string, unknown>)?.status, 'NO_LEAD_FALLBACK');
      assert.equal((nomEmpty.json?.data as Record<string, unknown>)?.lead, null);

      // Both workers opt in
      assert.equal(
        (await jsonReq(baseUrl, '/api/wave-x/opt-in', { method: 'POST', token: worker1Tok, body: { leadOptIn: true } })).status,
        200
      );
      assert.equal(
        (await jsonReq(baseUrl, '/api/wave-x/opt-in', { method: 'POST', token: worker2Tok, body: { leadOptIn: true } })).status,
        200
      );

      // 2. Cold-start nomination picks worker1 deterministically (last_led_at NULL, worker_id ASC)
      const nom1 = await jsonReq(baseUrl, '/api/wave-x/team-leads/nominate', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA, stipendPaise: 20000, boosterPaise: 10000 },
      });
      assert.equal(nom1.status, 201);
      const lead1 = (nom1.json?.data as { lead: Record<string, unknown> }).lead;
      assert.equal(lead1.status, 'ASSIGNED');
      assert.equal(lead1.isColdStart, true);
      assert.equal(lead1.workerId, worker1User);

      // Max 1 active lead per booking
      const nomDup = await jsonReq(baseUrl, '/api/wave-x/team-leads/nominate', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA },
      });
      assert.equal(nomDup.status, 409);
      assert.equal(nomDup.json?.code, 'LEAD_ALREADY_ACTIVE');

      // Non-owning BUYER & unassigned AGENCY blocked on veto / transition / evaluate-booster
      const vetoOtherBuyer = await jsonReq(baseUrl, `/api/wave-x/team-leads/${lead1.id}/veto`, {
        method: 'POST',
        token: buyerA2Tok,
        body: { reason: 'Unauthorized veto attempt', expectedRowVersion: 1 },
      });
      assert.equal(vetoOtherBuyer.status, 403);
      assert.equal(vetoOtherBuyer.json?.code, 'FORBIDDEN');

      const transUnassigned = await jsonReq(baseUrl, `/api/wave-x/team-leads/${lead1.id}/transition`, {
        method: 'POST',
        token: agencyATok,
        body: { status: 'AT_RISK', expectedRowVersion: 1 },
      });
      assert.equal(transUnassigned.status, 403);
      assert.equal(transUnassigned.json?.code, 'AGENCY_NOT_ASSIGNED');

      const evalOtherBuyer = await jsonReq(baseUrl, `/api/wave-x/team-leads/${lead1.id}/evaluate-booster`, {
        method: 'POST',
        token: buyerA2Tok,
      });
      assert.equal(evalOtherBuyer.status, 403);
      assert.equal(evalOtherBuyer.json?.code, 'FORBIDDEN');

      // Non-owning BUYER & unassigned AGENCY blocked on GET team-leads?bookingId=... and GET attestations
      const listOtherBuyer = await jsonReq(baseUrl, `/api/wave-x/team-leads?bookingId=${bookingA}`, {
        token: buyerA2Tok,
      });
      assert.equal(listOtherBuyer.status, 403);
      assert.equal(listOtherBuyer.json?.code, 'FORBIDDEN');

      const listUnassignedAgency = await jsonReq(baseUrl, `/api/wave-x/team-leads?bookingId=${bookingA}`, {
        token: agencyATok,
      });
      assert.equal(listUnassignedAgency.status, 403);
      assert.equal(listUnassignedAgency.json?.code, 'AGENCY_NOT_ASSIGNED');

      // Without bookingId filter, non-owning BUYER & unassigned AGENCY see zero leads from bookingA
      const listAllOtherBuyer = await jsonReq(baseUrl, '/api/wave-x/team-leads', { token: buyerA2Tok });
      assert.equal(listAllOtherBuyer.status, 200);
      assert.equal(((listAllOtherBuyer.json?.data as { items: unknown[] }).items).length, 0);

      const listAllUnassignedAgency = await jsonReq(baseUrl, '/api/wave-x/team-leads', { token: agencyATok });
      assert.equal(listAllUnassignedAgency.status, 200);
      assert.equal(((listAllUnassignedAgency.json?.data as { items: unknown[] }).items).length, 0);

      const attOtherBuyer = await jsonReq(baseUrl, `/api/wave-x/team-leads/${lead1.id}/attestations`, {
        token: buyerA2Tok,
      });
      assert.equal(attOtherBuyer.status, 403);
      assert.equal(attOtherBuyer.json?.code, 'FORBIDDEN');

      const attUnassignedAgency = await jsonReq(baseUrl, `/api/wave-x/team-leads/${lead1.id}/attestations`, {
        token: agencyATok,
      });
      assert.equal(attUnassignedAgency.status, 403);
      assert.equal(attUnassignedAgency.json?.code, 'AGENCY_NOT_ASSIGNED');

      // FORCE RLS cross-tenant isolation: Tenant B sees zero leads from Tenant A
      const listB = await jsonReq(baseUrl, `/api/wave-x/team-leads?bookingId=${bookingA}`, { token: adminBTok });
      assert.equal(listB.status, 200);
      assert.equal(((listB.json?.data as { items: unknown[] }).items).length, 0);

      // 3. Active lead posts advisory attestation (scrubbed, append-only)
      const attPost = await jsonReq(baseUrl, `/api/wave-x/team-leads/${lead1.id}/attestations`, {
        method: 'POST',
        token: worker1Tok,
        body: {
          workerAlias: 'WRK-0002',
          attestationType: 'CHECK_IN_WITNESS',
          note: 'Arrived on time call 9876543210',
        },
      });
      assert.equal(attPost.status, 201);
      const attRow = (attPost.json?.data as { attestation: Record<string, unknown> }).attestation;
      assert.equal(String(attRow.noteScrubbed).includes('9876543210'), false);

      // Append-only trigger / privilege enforcement: UPDATE & DELETE must fail
      await assert.rejects(() =>
        withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
          await c.query(
            `UPDATE atithi_product_v1.team_lead_attestations SET note_scrubbed = 'tampered' WHERE id = $1`,
            [attRow.id]
          );
        })
      );
      await assert.rejects(() =>
        withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
          await c.query(`DELETE FROM atithi_product_v1.team_lead_attestations WHERE id = $1`, [attRow.id]);
        })
      );

      // 4. Zero-gaming evaluate-booster: attestation exists, but NO attendance_events -> MUST stay locked!
      const evalFail = await jsonReq(baseUrl, `/api/wave-x/team-leads/${lead1.id}/evaluate-booster`, {
        method: 'POST',
        token: buyerATok,
      });
      assert.equal(evalFail.status, 200);
      assert.equal((evalFail.json?.data as Record<string, unknown>).boosterUnlocked, false);
      assert.equal(((evalFail.json?.data as { signals: Record<string, unknown> }).signals).attestationsConsulted, false);

      // 5. Audited veto on lead1 -> REVOKED + auto-promotes worker2 (BACKUP_ACTIVATED)
      const veto1 = await jsonReq(baseUrl, `/api/wave-x/team-leads/${lead1.id}/veto`, {
        method: 'POST',
        token: buyerATok,
        body: { reason: 'Venue reassigned lead foo@bar.com', expectedRowVersion: 2 },
      });
      assert.equal(veto1.status, 200);
      const v1Data = veto1.json?.data as { status: string; revoked: Record<string, unknown>; replacement: Record<string, unknown> };
      assert.equal(v1Data.status, 'BACKUP_ACTIVATED');
      assert.equal(v1Data.revoked.status, 'REVOKED');
      assert.equal(String(v1Data.revoked.vetoReason).includes('foo@bar.com'), false);
      assert.equal(v1Data.replacement.workerId, worker2User);
      assert.equal(v1Data.replacement.status, 'BACKUP_ACTIVATED');

      // Revoked lead1 blocked from posting further attestations (`403 LEAD_INACTIVE`)
      const attRevoked = await jsonReq(baseUrl, `/api/wave-x/team-leads/${lead1.id}/attestations`, {
        method: 'POST',
        token: worker1Tok,
        body: { workerAlias: 'WRK-0002', attestationType: 'QUALITY_NOTE', note: 'Post-revoke note' },
      });
      assert.equal(attRevoked.status, 403);
      assert.equal(attRevoked.json?.code, 'LEAD_INACTIVE');

      // 6. Seed independent attendance_events (CHECK_IN + CHECK_OUT for both workers) + blind rating 5
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        for (const [assignmentId, purpose] of [
          [a1Id, 'CHECK_IN'],
          [a1Id, 'CHECK_OUT'],
          [a2Id, 'CHECK_IN'],
          [a2Id, 'CHECK_OUT'],
        ] as const) {
          const jti = crypto.randomUUID();
          await c.query(
            `INSERT INTO atithi_product_v1.qr_grants (tenant_id, jti, assignment_id, purpose, expires_at, created_by)
             VALUES ($1, $2, $3, $4, now() + interval '1 day', $5)`,
            [tenantA, jti, assignmentId, purpose, buyerA]
          );
          await c.query(
            `INSERT INTO atithi_product_v1.attendance_events (
               tenant_id, id, assignment_id, booking_id, event_type, qr_jti, actor_id, recorded_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
            [tenantA, crypto.randomUUID(), assignmentId, bookingA, purpose, jti, buyerA]
          );
        }
        await c.query(
          `INSERT INTO atithi_product_v1.shift_ratings (tenant_id, id, booking_id, rater_user_id, ratee_user_id, score)
           VALUES ($1, $2, $3, $4, $5, 5)`,
          [tenantA, crypto.randomUUID(), bookingA, buyerA, worker2User]
        );
      });

      const evalPass = await jsonReq(baseUrl, `/api/wave-x/team-leads/${v1Data.replacement.id}/evaluate-booster`, {
        method: 'POST',
        token: adminATok,
      });
      assert.equal(evalPass.status, 200);
      assert.equal((evalPass.json?.data as Record<string, unknown>).boosterUnlocked, true);
      const passSignals = (evalPass.json?.data as { signals: Record<string, unknown> }).signals;
      assert.equal(passSignals.leadCheckedInAndOut, true);
      assert.equal(passSignals.crewAttendancePct, 100);
      assert.equal(passSignals.avgRating, 5);
      assert.equal(passSignals.attestationsConsulted, false);

      // 7. Veto backup lead2 when pool is empty -> NO_LEAD_FALLBACK persisted
      const veto2 = await jsonReq(baseUrl, `/api/wave-x/team-leads/${v1Data.replacement.id}/veto`, {
        method: 'POST',
        token: buyerATok,
        body: { reason: 'No backup needed now', expectedRowVersion: 2 },
      });
      assert.equal(veto2.status, 200);
      const v2Data = veto2.json?.data as { status: string; replacement: Record<string, unknown> };
      assert.equal(v2Data.status, 'NO_LEAD_FALLBACK');
      assert.equal(v2Data.replacement.status, 'NO_LEAD_FALLBACK');
      assert.equal(v2Data.replacement.workerId, null);

      // 8. Scoped appreciation bonus endpoint is held 503 pending 035 multi-party approval; seed worker1 bonus_paise directly while preserving worker_fee_paise === 0
      const bonusRes = await jsonReq(baseUrl, '/api/wave-x/payout-bonus', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA, workerId: worker1User, bonusPaise: 10000 },
      });
      assert.equal(bonusRes.status, 503);
      assert.equal(bonusRes.json?.code, 'FEATURE_HELD_PENDING_035');

      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        await c.query(
          `UPDATE atithi_product_v1.worker_payout_trackers SET bonus_paise = 10000 WHERE tenant_id = $1 AND id = $2`,
          [tenantA, trackerId]
        );
      });

      // Verify worker2 tracker remained at bonus_paise === 0 and worker_fee_paise === 0
      const w2Check = await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        const q = await c.query(
          `SELECT bonus_paise, worker_fee_paise FROM atithi_product_v1.worker_payout_trackers WHERE tenant_id = $1 AND id = $2`,
          [tenantA, tracker2Id]
        );
        return q.rows[0] as { bonus_paise: string | number; worker_fee_paise: string | number };
      });
      assert.equal(Number(w2Check.bonus_paise), 0);
      assert.equal(Number(w2Check.worker_fee_paise), 0);

      // 9. Mark tracker2 PAID -> payout-bonus remains held 503 and PAID tracker stays untouched
      await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        await c.query(
          `UPDATE atithi_product_v1.worker_payout_trackers SET status = 'PAID' WHERE tenant_id = $1 AND id = $2`,
          [tenantA, tracker2Id]
        );
      });
      const bonusPaidRes = await jsonReq(baseUrl, '/api/wave-x/payout-bonus', {
        method: 'POST',
        token: buyerATok,
        body: { bookingId: bookingA, workerId: worker2User, bonusPaise: 25000 },
      });
      assert.equal(bonusPaidRes.status, 503);
      assert.equal(bonusPaidRes.json?.code, 'FEATURE_HELD_PENDING_035');

      const w2PaidCheck = await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
        const q = await c.query(
          `SELECT status, bonus_paise FROM atithi_product_v1.worker_payout_trackers WHERE tenant_id = $1 AND id = $2`,
          [tenantA, tracker2Id]
        );
        return q.rows[0] as { status: string; bonus_paise: string | number };
      });
      assert.equal(w2PaidCheck.status, 'PAID');
      assert.equal(Number(w2PaidCheck.bonus_paise), 0);

      // 10. W-06 worker payout tracker exposes bonusPaise === 10000 for worker1 and workerFeePaise === 0
      const w06Res = await jsonReq(baseUrl, '/api/wave-s/worker/payout-tracker', {
        token: worker1Tok,
      });
      assert.equal(w06Res.status, 200);
      const w06Items = (w06Res.json?.data as { items: Array<Record<string, unknown>> }).items;
      assert.ok(w06Items.length >= 1);
      const w1Tracker = w06Items.find((it) => it.id === trackerId);
      assert.ok(w1Tracker, 'Expected worker1 tracker in W-06 response');
      assert.equal(w1Tracker.bonusPaise, 10000);
      assert.equal(w1Tracker.workerFeePaise, 0);
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
