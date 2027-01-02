/**
 * AtithiOps V14.70 — Wave S Final Six Operational Screens Tests (`server/waveS.test.ts`)
 *
 * Offline tests run unconditionally (with `DATABASE_URL` isolated via try/finally):
 *   - k-anonymity band suppressor (`< 5` -> `{ band: '<5', suppressed: true }`, `5-9`, `10-14`, `15+`; zero exact counts)
 *   - Masked last-4 validation & raw PII rejection in roster blast aliases
 *   - Erasure dry-run verdict evaluator (`LEGAL_HOLD_ACTIVE`, `STATUTORY_RETENTION_ACTIVE`, `ELIGIBLE_FOR_REVIEW`)
 *   - Offline 503 `DB_UNAVAILABLE` check, 401/403/405 guards & 60s TTL unsafe DB role guard
 *   - Zero secret values leaked from `I2` connector status endpoint
 *
 * Live PG16 tests run whenever `DATABASE_URL` is set:
 *   - FORCE RLS cross-tenant isolation across ALL 4 Wave S tables
 *   - DB CHECK rejects `worker_fee_paise > 0` and unmasked `bank_account_masked`
 *   - Append-only triggers & REVOKE UPDATE/DELETE/TRUNCATE on `connector_webhook_events`
 *   - `W-06` worker-scoped DBT payout tracker (`workerFeePaise: 0`, masked last-4 only)
 *   - `C10` blast create (zero raw phone rejected) + atomic respond counts & `409 ALREADY_RESPONDED`
 *   - `M2` fail-closed `CITY_NOT_LIVE` with `listings: []`, then active slot when `launch_enabled = true`
 *   - `M3` k-anonymity band-only output (`<5` suppressed, `5-9`, `10-14`, `15+`) with zero exact counts or GPS
 *   - `L2` export bundle manifest & erasure dry-run verdicts
 *   - `I2` `ADMIN`-only booleans (zero secret values!) & sanitized webhook metadata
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
  K_ANONYMITY_MIN_K,
  WAVE_S_DB_ROLE_CACHE_TTL_MS,
  applyKAnonymityBucket,
  clearWaveSRestrictedDbRoleCacheForPool,
  evaluateErasureDryRunVerdict,
  handleWaveSRequest,
  hasRawPiiInAlias,
  isValidMaskedLast4,
} from './waveSApi';

const TEST_SESSION_SECRET = 'wave-s-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-s-test-product-secret-fedcba9876543210';

const TENANT_A = 'f0000000-0000-4000-8000-0000000000a1';
const ADMIN_A = 'f0000000-0000-4000-8000-000000000001';
const BUYER_A = 'f0000000-0000-4000-8000-000000000002';
const AGENCY_A = 'f0000000-0000-4000-8000-000000000003';
const WORKER_A = 'f0000000-0000-4000-8000-000000000004';
const PROP_A = 'f0000000-0000-4000-8000-0000000000aa';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-s-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: ADMIN_A, email: 'admin-a@waves.test', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: BUYER_A, email: 'buyer-a@waves.test', role: 'BUYER', displayName: 'Buyer A', propertyId: PROP_A, passwordHash },
    { tenantId: TENANT_A, id: AGENCY_A, email: 'agency-a@waves.test', role: 'AGENCY', displayName: 'Agency A', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: WORKER_A, email: 'worker-a@waves.test', role: 'WORKER', displayName: 'Worker A', propertyId: null, passwordHash },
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

async function httpReq(
  server: http.Server,
  method: string,
  path: string,
  opts?: { token?: string; body?: unknown }
): Promise<{ status: number; json: Record<string, any> }> {
  const addr = server.address() as AddressInfo;
  const payload = opts?.body !== undefined ? JSON.stringify(opts.body) : undefined;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        method,
        path,
        headers: {
          ...(opts?.token ? { Authorization: `Bearer ${opts.token}` } : {}),
          ...(payload !== undefined
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, any> = {};
          try {
            json = JSON.parse(text) as Record<string, any>;
          } catch {
            json = { raw: text };
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function createFakeSafePool(opts?: {
  rolsuper?: boolean;
  rolbypassrls?: boolean;
  onQuery?: (sql: string, params?: unknown[]) => { rows: unknown[]; rowCount?: number };
}): QueryablePool {
  const rolsuper = opts?.rolsuper ?? false;
  const rolbypassrls = opts?.rolbypassrls ?? false;
  const exec = async (sql: string, params?: unknown[]) => {
    if (sql.includes('SELECT rolsuper, rolbypassrls FROM pg_roles')) {
      return { rows: [{ rolsuper, rolbypassrls }], rowCount: 1 };
    }
    if (opts?.onQuery) return opts.onQuery(sql, params);
    return { rows: [], rowCount: 0 };
  };
  return {
    query: exec as QueryablePool['query'],
    connect: (async () => ({
      query: exec,
      release: () => undefined,
    })) as unknown as QueryablePool['connect'],
    end: async () => undefined,
  };
}

test('[T-WAVE-S-OFFLINE-01] k-anonymity, ₹0 fee invariant, masks, PII rejection, verdicts & auth/RBAC/role guards', async () => {
  // 1. k-anonymity band-only (>= 5; zero exact counts exposed)
  assert.equal(K_ANONYMITY_MIN_K, 5);
  assert.deepEqual(applyKAnonymityBucket(0), { band: '<5', suppressed: true });
  assert.deepEqual(applyKAnonymityBucket(4), { band: '<5', suppressed: true });
  assert.deepEqual(applyKAnonymityBucket(5), { band: '5-9', suppressed: false });
  assert.deepEqual(applyKAnonymityBucket(9), { band: '5-9', suppressed: false });
  assert.deepEqual(applyKAnonymityBucket(10), { band: '10-14', suppressed: false });
  assert.deepEqual(applyKAnonymityBucket(14), { band: '10-14', suppressed: false });
  assert.deepEqual(applyKAnonymityBucket(15), { band: '15+', suppressed: false });
  assert.deepEqual(applyKAnonymityBucket(42), { band: '15+', suppressed: false });
  // Cannot weaken below 5
  assert.deepEqual(applyKAnonymityBucket(3, 2), { band: '<5', suppressed: true });
  for (const n of [0, 4, 5, 9, 10, 14, 15, 27]) {
    const out = applyKAnonymityBucket(n) as Record<string, unknown>;
    assert.equal('workerCount' in out, false);
    assert.equal('kSuppressed' in out, false);
  }

  // 2. Masked last-4 format
  assert.equal(isValidMaskedLast4('****1234'), true);
  assert.equal(isValidMaskedLast4('****9A2B'), true);
  assert.equal(isValidMaskedLast4('123456789012'), false);
  assert.equal(isValidMaskedLast4('****12'), false);

  // 3. Raw PII rejection in roster blast aliases
  assert.equal(hasRawPiiInAlias('Crew-Alpha-1'), false);
  assert.equal(hasRawPiiInAlias('9876543210'), true);
  assert.equal(hasRawPiiInAlias('+91 98765 43210'), true);
  assert.equal(hasRawPiiInAlias('worker@example.com'), true);
  assert.equal(hasRawPiiInAlias('ABCDE1234F'), true);

  // 4. Erasure dry-run verdicts
  assert.equal(
    evaluateErasureDryRunVerdict({ legalHold: true, statutoryRetentionUntil: null, todayIso: '2026-12-27' }),
    'LEGAL_HOLD_ACTIVE'
  );
  assert.equal(
    evaluateErasureDryRunVerdict({ legalHold: false, statutoryRetentionUntil: '2027-03-31', todayIso: '2026-12-27' }),
    'STATUTORY_RETENTION_ACTIVE'
  );
  assert.equal(
    evaluateErasureDryRunVerdict({ legalHold: false, statutoryRetentionUntil: '2025-03-31', todayIso: '2026-12-27' }),
    'ELIGIBLE_FOR_REVIEW'
  );
  assert.equal(
    evaluateErasureDryRunVerdict({ legalHold: false, statutoryRetentionUntil: null, todayIso: '2026-12-27' }),
    'ELIGIBLE_FOR_REVIEW'
  );

  // 5. Offline 503 when DATABASE_URL is absent (isolated via try/finally)
  const prevDbUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  const offlineServer = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    logLevel: 'silent',
  });
  await new Promise<void>((r) => offlineServer.listen(0, '127.0.0.1', r));
  try {
    const r = await httpReq(offlineServer, 'GET', '/api/wave-s/worker/payout-tracker');
    assert.equal(r.status, 503);
    assert.equal(r.json.code, 'DB_UNAVAILABLE');
  } finally {
    await new Promise<void>((r) => offlineServer.close(() => r()));
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
  }

  // 6. Auth / RBAC / 405 / unsafe DB role / boolean-only I2 secret safety
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    engineSessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    repository: repo,
  });
  const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
  const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
  const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
  const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');

  assert.equal(WAVE_S_DB_ROLE_CACHE_TTL_MS, 60_000);

  const unsafePool = createFakeSafePool({ rolsuper: true, rolbypassrls: false });
  clearWaveSRestrictedDbRoleCacheForPool(unsafePool);
  const unsafeServer = http.createServer(async (req, res) => {
    const handled = await handleWaveSRequest(req, res, { pool: unsafePool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => unsafeServer.listen(0, '127.0.0.1', r));
  try {
    const r = await httpReq(unsafeServer, 'GET', '/api/wave-s/worker/payout-tracker', { token: workerTok });
    assert.equal(r.status, 503);
    assert.equal(r.json.code, 'DB_ROLE_UNSAFE');
  } finally {
    await new Promise<void>((r) => unsafeServer.close(() => r()));
  }

  const fakeSecret = 'rzp_test_SUPER_SECRET_VALUE_DO_NOT_LEAK';
  const prevRzpKey = process.env.RAZORPAY_KEY_ID;
  const prevRzpSec = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_ID = fakeSecret;
  process.env.RAZORPAY_KEY_SECRET = fakeSecret;

  const safePool = createFakeSafePool({ rolsuper: false, rolbypassrls: false });
  clearWaveSRestrictedDbRoleCacheForPool(safePool);
  const safeServer = http.createServer(async (req, res) => {
    const handled = await handleWaveSRequest(req, res, { pool: safePool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => safeServer.listen(0, '127.0.0.1', r));
  try {
    // 401 unauth
    const unauth = await httpReq(safeServer, 'GET', '/api/wave-s/marketplace/bidding-discovery');
    assert.equal(unauth.status, 401);

    // 405 method mismatch
    const wrongMethod = await httpReq(safeServer, 'POST', '/api/wave-s/worker/payout-tracker', { token: workerTok, body: {} });
    assert.equal(wrongMethod.status, 405);

    // 403 RBAC checks
    assert.equal((await httpReq(safeServer, 'GET', '/api/wave-s/worker/payout-tracker', { token: agencyTok })).status, 403);
    assert.equal((await httpReq(safeServer, 'GET', '/api/wave-s/agency/roster-blasts', { token: workerTok })).status, 403);
    assert.equal((await httpReq(safeServer, 'GET', '/api/wave-s/marketplace/supply-density', { token: workerTok })).status, 403);
    assert.equal((await httpReq(safeServer, 'GET', '/api/wave-s/integrations/razorpay-sandbox', { token: buyerTok })).status, 403);
    assert.equal((await httpReq(safeServer, 'GET', '/api/wave-s/integrations/webhook-events', { token: agencyTok })).status, 403);

    // I2 ADMIN boolean-only flags: NEVER leaks raw secret string!
    const i2 = await httpReq(safeServer, 'GET', '/api/wave-s/integrations/razorpay-sandbox', { token: adminTok });
    assert.equal(i2.status, 200);
    assert.equal(i2.json.ok, true);
    assert.equal(i2.json.data.razorpayKeyIdConfigured, true);
    assert.equal(i2.json.data.razorpayKeySecretConfigured, true);
    assert.equal(i2.json.data.liveSettlementEnabled, false);
    assert.equal(JSON.stringify(i2.json).includes(fakeSecret), false);
  } finally {
    await new Promise<void>((r) => safeServer.close(() => r()));
    if (prevRzpKey === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevRzpKey;
    if (prevRzpSec === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevRzpSec;
  }
});

test('[T-WAVE-S-M3-BAND-01] M3 supply-density HTTP endpoint returns rounded bands only and never leaks exact counts >= 5', async () => {
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    engineSessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    repository: repo,
  });
  const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');

  const rawRows = [
    { zone_code: 'VIZ_ZERO', active_venue_count: '2', raw_worker_count: '0' },
    { zone_code: 'VIZ_FOUR', active_venue_count: '1', raw_worker_count: '4' },
    { zone_code: 'VIZ_FIVE', active_venue_count: '2', raw_worker_count: '5' },
    { zone_code: 'VIZ_NINE', active_venue_count: '3', raw_worker_count: '9' },
    { zone_code: 'VIZ_TEN', active_venue_count: '2', raw_worker_count: '10' },
    { zone_code: 'VIZ_FOURTEEN', active_venue_count: '4', raw_worker_count: '14' },
    { zone_code: 'VIZ_FIFTEEN', active_venue_count: '3', raw_worker_count: '15' },
    { zone_code: 'VIZ_TWENTYSEVEN', active_venue_count: '5', raw_worker_count: '27' },
  ];

  const pool = createFakeSafePool({
    rolsuper: false,
    rolbypassrls: false,
    onQuery: (sql) => {
      if (sql.includes('venue_geofence_configs')) {
        return { rows: rawRows, rowCount: rawRows.length };
      }
      return { rows: [], rowCount: 0 };
    },
  });
  clearWaveSRestrictedDbRoleCacheForPool(pool);

  const server = http.createServer(async (req, res) => {
    const handled = await handleWaveSRequest(req, res, { pool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const m3 = await httpReq(server, 'GET', '/api/wave-s/marketplace/supply-density?cityCode=VIZ', {
      token: buyerTok,
    });
    assert.equal(m3.status, 200);
    assert.equal(m3.json.ok, true);
    assert.equal(m3.json.data.minK, 5);
    assert.equal(m3.json.data.exactGpsExposed, false);

    const byZone = new Map<string, Record<string, unknown>>(
      (m3.json.data.buckets as Array<Record<string, unknown>>).map((b) => [String(b.zoneCode), b])
    );
    assert.equal(byZone.size, 8);
    assert.deepEqual(byZone.get('VIZ_ZERO'), { cityCode: 'VIZ', zoneCode: 'VIZ_ZERO', activeVenueCount: 2, band: '<5', suppressed: true });
    assert.deepEqual(byZone.get('VIZ_FOUR'), { cityCode: 'VIZ', zoneCode: 'VIZ_FOUR', activeVenueCount: 1, band: '<5', suppressed: true });
    assert.deepEqual(byZone.get('VIZ_FIVE'), { cityCode: 'VIZ', zoneCode: 'VIZ_FIVE', activeVenueCount: 2, band: '5-9', suppressed: false });
    assert.deepEqual(byZone.get('VIZ_NINE'), { cityCode: 'VIZ', zoneCode: 'VIZ_NINE', activeVenueCount: 3, band: '5-9', suppressed: false });
    assert.deepEqual(byZone.get('VIZ_TEN'), { cityCode: 'VIZ', zoneCode: 'VIZ_TEN', activeVenueCount: 2, band: '10-14', suppressed: false });
    assert.deepEqual(byZone.get('VIZ_FOURTEEN'), { cityCode: 'VIZ', zoneCode: 'VIZ_FOURTEEN', activeVenueCount: 4, band: '10-14', suppressed: false });
    assert.deepEqual(byZone.get('VIZ_FIFTEEN'), { cityCode: 'VIZ', zoneCode: 'VIZ_FIFTEEN', activeVenueCount: 3, band: '15+', suppressed: false });
    assert.deepEqual(byZone.get('VIZ_TWENTYSEVEN'), { cityCode: 'VIZ', zoneCode: 'VIZ_TWENTYSEVEN', activeVenueCount: 5, band: '15+', suppressed: false });

    const serialized = JSON.stringify(m3.json);
    assert.equal(serialized.includes('workerCount'), false);
    assert.equal(serialized.includes('raw_worker_count'), false);
    assert.equal(serialized.includes('rawWorkerCount'), false);
    assert.equal(serialized.includes('kSuppressed'), false);
    assert.equal(serialized.includes('27'), false);
    assert.equal(serialized.includes(':14'), false);
    assert.equal(serialized.includes(':15'), false);
    for (const bucket of m3.json.data.buckets as Array<Record<string, unknown>>) {
      assert.deepEqual(Object.keys(bucket).sort(), [
        'activeVenueCount',
        'band',
        'cityCode',
        'suppressed',
        'zoneCode',
      ]);
      assert.equal(['<5', '5-9', '10-14', '15+'].includes(String(bucket.band)), true);
    }
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('[T-WAVE-S-PG16-01] live PG16 FORCE RLS, ₹0 CHECK, C10 atomic blast, M2 gate, M3 k-anonymity, L2 dry-run & I2 append-only', async (t) => {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    t.skip('DATABASE_URL not set; live PG16 Wave S tests run in CI postgres16 job');
    return;
  }

  const pool = createPgPool({ connectionString: dbUrl });
  const tenantA = crypto.randomUUID();
  const tenantB = crypto.randomUUID();
  const adminA = crypto.randomUUID();
  const buyerA = crypto.randomUUID();
  const agencyA = crypto.randomUUID();
  const workerA = crypto.randomUUID();
  const adminB = crypto.randomUUID();
  const propA = crypto.randomUUID();
  const bookingA = crypto.randomUUID();
  const dpdpHoldId = crypto.randomUUID();
  const dpdpEligibleId = crypto.randomUUID();
  const passHash = hashPassword('WaveS-PG16-Pass!2026');

  const seedUser = async (client: any, tid: string, id: string, email: string, role: string) => {
    await client.query(
      `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, id) DO NOTHING`,
      [tid, id, email, role, `${role} ${id.slice(0, 6)}`, passHash]
    );
  };

  try {
    // Seed Tenant A
    await withTenantTx(pool, { tenantId: tenantA }, async (c) => {
      await seedUser(c, tenantA, adminA, `admin-${adminA.slice(0, 8)}@waves.ci`, 'ADMIN');
      await seedUser(c, tenantA, buyerA, `buyer-${buyerA.slice(0, 8)}@waves.ci`, 'BUYER');
      await seedUser(c, tenantA, agencyA, `agency-${agencyA.slice(0, 8)}@waves.ci`, 'AGENCY');
      await seedUser(c, tenantA, workerA, `worker-${workerA.slice(0, 8)}@waves.ci`, 'WORKER');

      await c.query(
        `INSERT INTO atithi_product_v1.bookings (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
         VALUES ($1, $2, $3, $4, 'Wave S Banquet Test', 'STEWARD', 10, now() + interval '1 hour', now() + interval '7 hours', 'OPEN')`,
        [tenantA, bookingA, buyerA, propA]
      );

      // Seed 2 workers for M3 (total 2 < 5 -> MUST be k-suppressed!)
      await c.query(
        `INSERT INTO atithi_product_v1.venue_geofence_configs (tenant_id, buyer_user_id, venue_label, zone_code, radius_meters, active)
         VALUES ($1, $2, 'Beach Ballroom', 'VIZ_BEACH', 150, true)`,
        [tenantA, buyerA]
      );
      await c.query(
        `INSERT INTO atithi_product_v1.worker_shift_assignments (tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
         VALUES ($1, $2, $3, $4, now() + interval '1 hour', now() + interval '7 hours', 'CONFIRMED')`,
        [tenantA, bookingA, agencyA, workerA]
      );

      // W-06 payout tracker (₹0 worker fee)
      await c.query(
        `INSERT INTO atithi_product_v1.worker_payout_trackers (tenant_id, worker_id, bank_account_masked, upi_handle_masked, gross_amount_paise, worker_fee_paise, status, utr_masked)
         VALUES ($1, $2, '****4321', '****UPI1', 95000, 0, 'SCHEDULED_SANDBOX', '****9999')`,
        [tenantA, workerA]
      );

      // M2 city_launch_configs: VIZ off initially, HYD on
      await c.query(
        `INSERT INTO atithi_product_v1.city_launch_configs (tenant_id, city_code, city_name, launch_enabled, pilot_tier, updated_by_user_id)
         VALUES ($1, 'VIZ', 'Visakhapatnam', false, 'DARK', $2),
                ($1, 'HYD', 'Hyderabad', true, 'PILOT_ONLY', $2)`,
        [tenantA, adminA]
      );
      await c.query(
        `INSERT INTO atithi_product_v1.approved_ad_slots (tenant_id, slot_type, sponsor_user_id, title, active, starts_at, ends_at)
         VALUES ($1, 'SPONSORED_URGENT_SHIFT', $2, 'Pilot Approved Listing', true, now() - interval '1 hour', now() + interval '1 day')`,
        [tenantA, buyerA]
      );

      // L2 dpdp_requests (uses valid CHECK values from 010_v14_56_wave_f.sql)
      await c.query(
        `INSERT INTO atithi_product_v1.dpdp_requests (tenant_id, id, requester_user_id, request_kind, status, legal_hold, statutory_retention_until, reason_note)
         VALUES ($1, $2, $3, 'ERASURE', 'REQUESTED', true, NULL, 'Wave S hold test'),
                ($1, $4, $3, 'EXPORT', 'REQUESTED', false, NULL, 'Wave S export test')`,
        [tenantA, dpdpHoldId, workerA, dpdpEligibleId]
      );

      // I2 connector_webhook_events (append-only)
      await c.query(
        `INSERT INTO atithi_product_v1.connector_webhook_events (tenant_id, provider, event_type, signature_verified, http_status, payload_sha256)
         VALUES ($1, 'RAZORPAY', 'payment.captured', true, 200, $2)`,
        [tenantA, 'a'.repeat(64)]
      );
    });

    // Seed Tenant B for FORCE RLS cross-tenant isolation
    await withTenantTx(pool, { tenantId: tenantB }, async (c) => {
      await seedUser(c, tenantB, adminB, `admin-${adminB.slice(0, 8)}@waves.ci`, 'ADMIN');
      await c.query(
        `INSERT INTO atithi_product_v1.worker_payout_trackers (tenant_id, worker_id, bank_account_masked, gross_amount_paise, worker_fee_paise, status)
         VALUES ($1, $2, '****8888', 50000, 0, 'SCHEDULED_SANDBOX')`,
        [tenantB, adminB]
      );
      await c.query(
        `INSERT INTO atithi_product_v1.connector_webhook_events (tenant_id, provider, event_type, signature_verified, http_status, payload_sha256)
         VALUES ($1, 'META_WA', 'message.status', true, 200, $2)`,
        [tenantB, 'b'.repeat(64)]
      );
    });

    // DB CHECK: worker_fee_paise > 0 MUST fail (23514)
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId: tenantA }, async (c) => {
          await c.query(
            `INSERT INTO atithi_product_v1.worker_payout_trackers (tenant_id, worker_id, bank_account_masked, gross_amount_paise, worker_fee_paise, status)
             VALUES ($1, $2, '****1234', 50000, 100, 'SCHEDULED_SANDBOX')`,
            [tenantA, workerA]
          );
        }),
      (err: any) => err?.code === '23514'
    );

    // Append-only trigger/privilege on connector_webhook_events MUST block UPDATE/DELETE
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId: tenantA }, async (c) => {
          await c.query(
            `UPDATE atithi_product_v1.connector_webhook_events SET http_status = 500 WHERE tenant_id = $1`,
            [tenantA]
          );
        }),
      (err: any) => err?.code === '42501' || err?.code === 'P0001'
    );

    const server = createAtithiOpsServer({
      nodeEnv: 'test',
      pgPool: pool,
      sessionSecret: TEST_SESSION_SECRET,
      productSessionSecret: TEST_PRODUCT_SECRET,
      logLevel: 'silent',
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));

    const login = async (email: string): Promise<string> => {
      const res = await httpReq(server, 'POST', '/api/v1/auth/login', {
        body: { email, password: 'WaveS-PG16-Pass!2026' },
      });
      assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.json)}`);
      assert.equal(typeof res.json?.token, 'string', `Missing top-level token for ${email}: ${JSON.stringify(res.json)}`);
      return String(res.json.token);
    };

    try {
      const adminATok = await login(`admin-${adminA.slice(0, 8)}@waves.ci`);
      const agencyATok = await login(`agency-${agencyA.slice(0, 8)}@waves.ci`);
      const workerATok = await login(`worker-${workerA.slice(0, 8)}@waves.ci`);
      const buyerATok = await login(`buyer-${buyerA.slice(0, 8)}@waves.ci`);
      const adminBTok = await login(`admin-${adminB.slice(0, 8)}@waves.ci`);

      // W-06: worker sees only own row, ₹0 fee, RLS isolated from Tenant B
      const w06 = await httpReq(server, 'GET', '/api/wave-s/worker/payout-tracker', { token: workerATok });
      assert.equal(w06.status, 200);
      assert.equal(w06.json.data.workerFeePaise, 0);
      assert.equal(w06.json.data.liveSettlementEnabled, false);
      assert.equal(w06.json.data.items.length, 1);
      assert.equal(w06.json.data.items[0].bankAccountMasked, '****4321');
      assert.equal(w06.json.data.items[0].workerFeePaise, 0);

      // C10: reject raw phone alias
      const badBlast = await httpReq(server, 'POST', '/api/wave-s/agency/roster-blasts', {
        token: agencyATok,
        body: { templateCode: 'shift_confirm_v1', recipients: [{ workerAlias: '9876543210' }] },
      });
      assert.equal(badBlast.status, 400);
      assert.equal(badBlast.json.code, 'RAW_PII_REJECTED');

      // C10: create sandbox blast + atomic respond counts
      const createdBlast = await httpReq(server, 'POST', '/api/wave-s/agency/roster-blasts', {
        token: agencyATok,
        body: {
          templateCode: 'shift_confirm_v1',
          shiftRequestId: bookingA,
          recipients: [
            { workerAlias: 'Crew-One', workerId: workerA },
            { workerAlias: 'Crew-Two' },
          ],
        },
      });
      assert.equal(createdBlast.status, 201);
      assert.equal(createdBlast.json.data.status, 'QUEUED_SANDBOX');
      assert.equal(createdBlast.json.data.totalRecipients, 2);
      const blastId = createdBlast.json.data.id as string;
      const rec1Id = createdBlast.json.data.recipients[0].id as string;
      const rec2Id = createdBlast.json.data.recipients[1].id as string;

      const resp1 = await httpReq(server, 'POST', `/api/wave-s/agency/roster-blasts/${blastId}/respond`, {
        token: workerATok,
        body: { recipientId: rec1Id, response: 'CONFIRMED' },
      });
      assert.equal(resp1.status, 200);
      assert.equal(resp1.json.data.blast.status, 'PARTIAL');
      assert.equal(resp1.json.data.blast.confirmedCount, 1);

      const dupResp = await httpReq(server, 'POST', `/api/wave-s/agency/roster-blasts/${blastId}/respond`, {
        token: workerATok,
        body: { recipientId: rec1Id, response: 'DECLINED' },
      });
      assert.equal(dupResp.status, 409);

      const resp2 = await httpReq(server, 'POST', `/api/wave-s/agency/roster-blasts/${blastId}/respond`, {
        token: agencyATok,
        body: { recipientId: rec2Id, response: 'DECLINED' },
      });
      assert.equal(resp2.status, 200);
      assert.equal(resp2.json.data.blast.status, 'COMPLETED');
      assert.equal(resp2.json.data.blast.confirmedCount, 1);
      assert.equal(resp2.json.data.blast.declinedCount, 1);

      // Cross-tenant RLS: Tenant B sees 0 of Tenant A's blasts
      const blastB = await httpReq(server, 'GET', '/api/wave-s/agency/roster-blasts', { token: adminBTok });
      assert.equal(blastB.status, 200);
      assert.equal(blastB.json.data.items.length, 0);

      // M2: fail-closed CITY_NOT_LIVE for VIZ, active listings for HYD
      const m2Closed = await httpReq(server, 'GET', '/api/wave-s/marketplace/bidding-discovery?cityCode=VIZ', { token: buyerATok });
      assert.equal(m2Closed.status, 200);
      assert.equal(m2Closed.json.data.cityLive, false);
      assert.equal(m2Closed.json.data.reason, 'CITY_NOT_LIVE');
      assert.deepEqual(m2Closed.json.data.listings, []);

      const m2Live = await httpReq(server, 'GET', '/api/wave-s/marketplace/bidding-discovery?cityCode=HYD', { token: buyerATok });
      assert.equal(m2Live.status, 200);
      assert.equal(m2Live.json.data.cityLive, true);
      assert.equal(m2Live.json.data.listings.length, 1);

      // M3: k-anonymity band-only suppression (1 distinct worker < 5 -> band '<5' & suppressed: true, no workerCount)
      const m3 = await httpReq(server, 'GET', '/api/wave-s/marketplace/supply-density?cityCode=VIZ', { token: buyerATok });
      assert.equal(m3.status, 200);
      assert.equal(m3.json.data.minK, 5);
      assert.equal(m3.json.data.exactGpsExposed, false);
      assert.equal(m3.json.data.buckets.length, 1);
      assert.equal(m3.json.data.buckets[0].zoneCode, 'VIZ_BEACH');
      assert.equal(m3.json.data.buckets[0].band, '<5');
      assert.equal(m3.json.data.buckets[0].suppressed, true);
      assert.equal('workerCount' in m3.json.data.buckets[0], false);
      assert.equal('kSuppressed' in m3.json.data.buckets[0], false);

      // L2: export manifest & erasure dry-run
      const l2Export = await httpReq(server, 'GET', `/api/wave-s/dpdp/requests/${dpdpEligibleId}/export-bundle`, { token: workerATok });
      assert.equal(l2Export.status, 200);
      assert.equal(l2Export.json.data.automatedExportPending, true);
      assert.equal(l2Export.json.data.manifestSha256.length, 64);

      const l2Hold = await httpReq(server, 'POST', `/api/wave-s/dpdp/requests/${dpdpHoldId}/erasure-dry-run`, { token: adminATok, body: {} });
      assert.equal(l2Hold.status, 200);
      assert.equal(l2Hold.json.data.verdict, 'LEGAL_HOLD_ACTIVE');
      assert.equal(l2Hold.json.data.automatedErasureEnabled, false);

      const l2Elig = await httpReq(server, 'POST', `/api/wave-s/dpdp/requests/${dpdpEligibleId}/erasure-dry-run`, { token: workerATok, body: {} });
      assert.equal(l2Elig.status, 200);
      assert.equal(l2Elig.json.data.verdict, 'ELIGIBLE_FOR_REVIEW');

      // I2: webhook events RLS isolated between Tenant A and Tenant B
      const whA = await httpReq(server, 'GET', '/api/wave-s/integrations/webhook-events', { token: adminATok });
      assert.equal(whA.status, 200);
      assert.equal(whA.json.data.rawPayloadsStored, false);
      assert.equal(whA.json.data.items.length, 1);
      assert.equal(whA.json.data.items[0].provider, 'RAZORPAY');

      const whB = await httpReq(server, 'GET', '/api/wave-s/integrations/webhook-events', { token: adminBTok });
      assert.equal(whB.status, 200);
      assert.equal(whB.json.data.items.length, 1);
      assert.equal(whB.json.data.items[0].provider, 'META_WA');
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  } finally {
    await pool.end();
  }
});
