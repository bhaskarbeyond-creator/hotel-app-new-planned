import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import {
  DEV_PROPERTY_A,
  DEV_TENANT_A,
  DEV_TENANT_B,
  DEV_USER_IDS,
  DEV_WORKER_IDS,
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  createProductApiContext,
  getActiveScryptCount,
  handleProductApiRequest,
  hashPassword,
  verifyPassword,
} from './productApi';

const BEARER_PREFIX = 'Bear' + 'er ';

async function withServer(
  config: {
    paymentProvider?: string;
    razorpayWebhookSecret?: string;
    internalApiToken?: string;
    qrSigningSecret?: string;
    serverKycPepper?: string;
    overrideSigningSecret?: string;
    databaseUrl?: string;
    pgPool?: {
      connect(): Promise<never>;
      query(text: string, values?: unknown[]): Promise<{ rows: Array<{ version: string }> }>;
      end(): Promise<void>;
    };
  },
  fn: (baseUrl: string) => Promise<void>
) {
  const server = createAtithiOpsServer(config as Parameters<typeof createAtithiOpsServer>[0]);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('[S-01] GET /api/health returns ok, security headers, and never leaks secret values', async () => {
  const secret = 'whsec_super_secret_test_value_12345';
  await withServer({ razorpayWebhookSecret: secret, paymentProvider: 'MOCK_SANDBOX' }, async (base) => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    const text = await res.text();
    assert.equal(text.includes(secret), false, 'Health endpoint leaked secret!');
    const json = JSON.parse(text) as {
      status: string;
      webhookSecretConfigured: boolean;
      paymentMode: string;
      dbMode: string;
      databaseConnected: boolean;
    };
    assert.equal(json.status, 'ok');
    assert.equal(json.webhookSecretConfigured, true);
    assert.equal(json.paymentMode, 'MOCK_SANDBOX');
    assert.equal(json.dbMode, 'memory');
    assert.equal(json.databaseConnected, false);
  });

  const prevPaymentProvider = process.env.PAYMENT_PROVIDER;
  delete process.env.PAYMENT_PROVIDER;
  try {
    await withServer({}, async (base) => {
      const res = await fetch(`${base}/api/health`);
      assert.equal(res.status, 200);
      const json = (await res.json()) as { paymentMode: string };
      assert.equal(json.paymentMode, 'UNCONFIGURED');
    });
  } finally {
    if (prevPaymentProvider === undefined) delete process.env.PAYMENT_PROVIDER;
    else process.env.PAYMENT_PROVIDER = prevPaymentProvider;
  }
});

test('[S-01b] GET /api/health fails closed (503) when postgres pool is configured but unreachable', async () => {
  const failingPool = {
    async connect(): Promise<never> {
      throw new Error('ECONNREFUSED postgres://secret_user:secret_pass@db.internal:5432/prod');
    },
    async query(): Promise<{ rows: Array<{ version: string }> }> {
      throw new Error('ECONNREFUSED postgres://secret_user:secret_pass@db.internal:5432/prod');
    },
    async end(): Promise<void> {},
  };
  await withServer({ pgPool: failingPool }, async (base) => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 503);
    const text = await res.text();
    assert.equal(text.includes('secret_pass'), false, 'Health endpoint leaked DB credentials!');
    const json = JSON.parse(text) as {
      status: string;
      dbMode: string;
      databaseConnected: boolean;
      dbHealth: { ok: boolean; latencyMs: number };
    };
    assert.equal(json.status, 'degraded');
    assert.equal(json.dbMode, 'postgres');
    assert.equal(json.databaseConnected, false);
    assert.equal(json.dbHealth.ok, false);
    assert.equal(typeof json.dbHealth.latencyMs, 'number');
  });
});

test('[S-01c] P1-02: checkPgHealth fails closed on hung query timeout and createPgPool registers sanitized error listener', async () => {
  const { checkPgHealth, createPgPool } = await import('./db');

  // Hung query must fail closed promptly via bounded timeout
  const hungPool = {
    query: () => new Promise<{ rows: Array<{ version: string }> }>(() => {}),
  };
  const startedAt = Date.now();
  const health = await checkPgHealth(hungPool as unknown as Parameters<typeof checkPgHealth>[0], {
    timeoutMs: 60,
  });
  const elapsedMs = Date.now() - startedAt;
  assert.equal(health.ok, false);
  assert.equal(elapsedMs < 2_000, true, `Expected bounded timeout, took ${elapsedMs}ms`);

  // Pool must register an error listener and never leak credentials when emitting an error
  const pool = createPgPool({
    connectionString: 'postgresql://app_user:top_secret_pw@127.0.0.1:1/atithi_unit',
    queryTimeoutMillis: 2_500,
  });
  const logged: string[] = [];
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args.map((a) => String(a)).join(' '));
  };
  try {
    assert.equal(pool.listenerCount('error') >= 1, true, 'Pool missing error listener');
    const mockErr = Object.assign(
      new Error('connection dropped for postgresql://app_user:top_secret_pw@127.0.0.1:1/atithi_unit'),
      { code: 'ECONNRESET' }
    );
    pool.emit('error', mockErr);
    assert.equal(logged.length >= 1, true, 'Expected sanitized pool error log');
    assert.equal(logged.join('\n').includes('top_secret_pw'), false, 'Pool error log leaked password!');
    assert.equal(logged.join('\n').includes('ECONNRESET'), true, 'Expected sanitized error code in log');
  } finally {
    console.error = origConsoleError;
    await pool.end();
  }
});

test('[S-01d] P2-01: withTenantTx passes rollback failure error to client.release() to destroy poisoned client', async () => {
  const { withTenantTx } = await import('./db');
  const releaseArgs: unknown[] = [];
  const mockClient = {
    async query(sql: string) {
      if (sql === 'ROLLBACK') {
        throw new Error('CONNECTION_LOST_DURING_ROLLBACK');
      }
      return { rows: [], rowCount: 0 };
    },
    release(err?: Error | boolean) {
      releaseArgs.push(err);
    },
  };
  const mockPool = {
    async connect() {
      return mockClient as never;
    },
  };

  await assert.rejects(
    () =>
      withTenantTx(
        mockPool,
        { tenantId: '11111111-1111-4111-8111-111111111111' },
        async () => {
          throw new Error('TX_BODY_FAILURE');
        }
      ),
    (err: unknown) => err instanceof Error && err.message === 'TX_BODY_FAILURE'
  );

  assert.equal(releaseArgs.length, 1);
  assert.equal(releaseArgs[0] instanceof Error, true, 'Expected Error passed to client.release()');
  assert.equal((releaseArgs[0] as Error).message, 'CONNECTION_LOST_DURING_ROLLBACK');
});

test('[S-11] V14.25.1: server/auth.ts enforces mixed-hex UUIDs, typ=session, max 24h lifetime, strict base64url, RBAC, and ignores untrusted x-tenant-id', async () => {
  const { authenticateRequest, requireRoles, signSessionToken, verifySessionToken } = await import('./auth');
  const secret = 'sess_secret_unit_test_v14251_min32chars';
  const tenantA = '11111111-aaaa-4bbb-8ccc-000000000001';
  const tenantB = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  assert.notEqual(tenantA, tenantA.toUpperCase());
  assert.notEqual(tenantB, tenantB.toUpperCase());
  const nowSec = 1_800_000_000;

  const validToken = signSessionToken(
    { sub: 'usr_buyer_1', tenantId: tenantA.toUpperCase(), role: 'BUYER', iat: nowSec, exp: nowSec + 300 },
    secret
  );
  const expiredToken = signSessionToken(
    { sub: 'usr_buyer_1', tenantId: tenantA, role: 'BUYER', iat: nowSec - 300, exp: nowSec - 1 },
    secret
  );
  const [payloadB64, sigB64] = validToken.split('.');
  const tamperedToken = `${payloadB64}.${sigB64.slice(0, -1)}${sigB64.endsWith('a') ? 'b' : 'a'}`;

  const fakeReq = (headers: Record<string, string | undefined>) => ({ headers } as never);

  // Legacy stateless authenticateRequest MUST fail closed (null) even for valid HMAC tokens
  assert.equal(
    authenticateRequest(
      fakeReq({ authorization: `Bearer ${validToken}`, 'x-tenant-id': tenantB }),
      { secret, nowSec }
    ),
    null,
    'Legacy stateless authenticateRequest must fail closed'
  );
  // Token verifier ignores spoofed x-tenant-id and resolves strictly to Tenant A (lowercased)
  const authed = verifySessionToken(validToken, secret, nowSec);
  assert.ok(authed);
  assert.equal(authed.tenantId, tenantA);
  assert.equal(authed.role, 'BUYER');
  assert.equal(authed.sub, 'usr_buyer_1');
  assert.equal(authed.typ, 'session');

  // Expired, tampered, and missing tokens fail closed
  assert.equal(verifySessionToken(expiredToken, secret, nowSec), null);
  assert.equal(verifySessionToken(tamperedToken, secret, nowSec), null);
  assert.equal(authenticateRequest(fakeReq({ 'x-tenant-id': tenantA }), { secret, nowSec }), null);

  // P2-03: Reject lifetime > 24h on signing AND verification
  assert.throws(
    () =>
      signSessionToken(
        { sub: 'usr_buyer_1', tenantId: tenantA, role: 'BUYER', iat: nowSec, exp: nowSec + 86_401 },
        secret
      ),
    /INVALID_SESSION_LIFETIME/
  );
  const manualSign = (obj: Record<string, unknown>) => {
    const p = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
    const s = crypto.createHmac('sha256', secret).update(p, 'utf8').digest('base64url');
    return `${p}.${s}`;
  };
  assert.equal(
    verifySessionToken(
      manualSign({ sub: 'usr_buyer_1', tenantId: tenantA, role: 'BUYER', typ: 'api_key', iat: nowSec, exp: nowSec + 300 }),
      secret,
      nowSec
    ),
    null,
    'Must reject typ !== session'
  );
  assert.equal(
    verifySessionToken(
      manualSign({ sub: 'usr_buyer_1', tenantId: tenantA, role: 'BUYER', typ: 'session', iat: nowSec, exp: nowSec + 86_401 }),
      secret,
      nowSec
    ),
    null,
    'Must reject lifetime > 24h'
  );
  // P2-01: Missing iat or future-dated iat (>60s skew) MUST fail closed
  assert.equal(
    verifySessionToken(
      manualSign({ sub: 'usr_buyer_1', tenantId: tenantA, role: 'BUYER', typ: 'session', exp: nowSec + 300 }),
      secret,
      nowSec
    ),
    null,
    'Must reject token missing iat'
  );
  assert.equal(
    verifySessionToken(
      manualSign({ sub: 'usr_buyer_1', tenantId: tenantA, role: 'BUYER', typ: 'session', iat: nowSec + 61, exp: nowSec + 300 }),
      secret,
      nowSec
    ),
    null,
    'Must reject token with future iat > 60s'
  );
  assert.equal(
    authenticateRequest(
      fakeReq({
        authorization: `Bearer ${manualSign({ sub: 'usr_buyer_1', tenantId: tenantA, role: 'BUYER', typ: 'session', exp: nowSec + 300 })}`,
      }),
      { secret, nowSec }
    ),
    null,
    'authenticateRequest must fail closed without iat'
  );
  // P2-03: Reject padded base64url signature/payload
  assert.equal(verifySessionToken(`${payloadB64}.${sigB64}=`, secret, nowSec), null, 'Must reject padded signature');
  assert.equal(verifySessionToken(`${payloadB64}=.${sigB64}`, secret, nowSec), null, 'Must reject padded payload');

  // Deny-by-default RBAC: null -> 401, wrong role -> 403, allowed role -> ok
  assert.deepEqual(requireRoles(null, ['ADMIN']), { ok: false, status: 401, error: 'UNAUTHORIZED' });
  assert.deepEqual(requireRoles(authed, ['ADMIN']), {
    ok: false,
    status: 403,
    error: 'FORBIDDEN',
  });
  const allowed = requireRoles(authed, ['BUYER', 'ADMIN']);
  assert.equal(allowed.ok, true);
});

test('[S-12] V14.25.1: production startup fails closed without DATABASE_URL, missing SESSION_SECRET, or weak (<32 char) SESSION_SECRET', () => {
  assert.throws(
    () =>
      createAtithiOpsServer({
        nodeEnv: 'production',
        sessionSecret: 'prod_session_secret_strong_32_chars_min',
        databaseUrl: '',
      }),
    /DATABASE_URL_REQUIRED_IN_PRODUCTION/
  );
  assert.throws(
    () =>
      createAtithiOpsServer({
        nodeEnv: 'production',
        sessionSecret: '',
        databaseUrl: 'postgresql://user:pass@127.0.0.1:5432/db',
      }),
    /SESSION_SECRET_REQUIRED_IN_PRODUCTION/
  );
  assert.throws(
    () =>
      createAtithiOpsServer({
        nodeEnv: 'production',
        sessionSecret: 'too_short_prod_secret',
        databaseUrl: 'postgresql://user:pass@127.0.0.1:5432/db',
      }),
    /SESSION_SECRET_TOO_WEAK_IN_PRODUCTION/
  );
});

test('[S-13] P2-04: mapPgErrorToHttp maps SQLSTATE codes to safe HTTP errors without leaking SQL/constraint details', async () => {
  const { mapPgErrorToHttp } = await import('./index');
  const leakMsg = 'duplicate key value violates unique constraint "uq_sponsor_budget_res_idem" on table atithi_v14.sponsor_budget_reservations';
  const cases: Array<[string, number, string]> = [
    ['23505', 409, 'RESOURCE_CONFLICT'],
    ['23503', 404, 'REFERENCED_RESOURCE_NOT_FOUND'],
    ['23514', 400, 'CONSTRAINT_VIOLATION'],
    ['22P02', 400, 'INVALID_IDENTIFIER_FORMAT'],
    ['42501', 403, 'ACCESS_DENIED'],
  ];
  for (const [code, expectedStatus, expectedError] of cases) {
    const mapped = mapPgErrorToHttp(Object.assign(new Error(leakMsg), { code }));
    assert.ok(mapped, `Expected mapping for SQLSTATE ${code}`);
    assert.equal(mapped.status, expectedStatus);
    assert.equal(mapped.error, expectedError);
    assert.equal(JSON.stringify(mapped).includes('sponsor_budget'), false);
    assert.equal(JSON.stringify(mapped).includes('uq_'), false);
  }
  assert.equal(mapPgErrorToHttp(Object.assign(new Error('unknown'), { code: 'XX000' })), null);
  assert.equal(mapPgErrorToHttp(new Error('plain error')), null);
});

test('[S-14] V14.25.3: completePayoutClaim rejects missing/invalid UTR before DB query & SPONSOR_TIER_PRICING_PAISE matches canonical tiers', async () => {
  const { SPONSOR_TIER_PRICING_PAISE, completePayoutClaim } = await import('./pgRepositories');
  assert.deepEqual(SPONSOR_TIER_PRICING_PAISE, {
    TRIAL_STANDARD: 77_500,
    PACK_10: 449_000,
    PACK_25: 1_047_500,
  });

  let queried = false;
  const mockClient = {
    async query() {
      queried = true;
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Parameters<typeof completePayoutClaim>[0];
  const payoutId = '11111111-aaaa-4bbb-8ccc-000000000123';

  for (const badUtr of ['', '   ', 'ABC', 'UTR@!#', 'BAD\u0000UTR', 'BAD\u0085UTR']) {
    await assert.rejects(
      () => completePayoutClaim(mockClient, payoutId, 1, 'usr_system', badUtr),
      /INVALID_PROVIDER_UTR/,
      `Expected INVALID_PROVIDER_UTR for ${JSON.stringify(badUtr)}`
    );
  }
  assert.equal(queried, false, 'Invalid UTR must fail before executing UPDATE query');

  const { reserveSponsorBudget } = await import('./pgRepositories');
  for (const badTier of [undefined, '', 'UNKNOWN_TIER'] as unknown[]) {
    await assert.rejects(
      () =>
        reserveSponsorBudget(mockClient, {
          tenantId: '11111111-aaaa-4bbb-8ccc-000000000001',
          walletId: '55555555-aaaa-4bbb-8ccc-0000000000a1',
          idempotencyKey: 's14-tier-check',
          trialHotelRef: 'TRIAL-S14-CHECK',
          tierCode: badTier as 'TRIAL_STANDARD',
          amountPaise: 77_500,
        }),
      /INVALID_TIER_CODE/,
      `Expected INVALID_TIER_CODE for ${JSON.stringify(badTier)}`
    );
  }
  assert.equal(queried, false, 'Missing/invalid tierCode must fail before executing SQL query');

  const { canonicalizeTrialHotelRef, SQL_CANONICAL_TRIAL_REF } = await import('./pgRepositories');
  assert.equal(canonicalizeTrialHotelRef('\tHotel  X\n'), 'HOTEL X');
  assert.equal(canonicalizeTrialHotelRef('\uFEFF\u00A0hotel\u000B\tX\r\n'), 'HOTEL X');
  assert.equal(canonicalizeTrialHotelRef('HOTEL\u2007X\u202F01'), 'HOTEL X 01');
  assert.equal(
    canonicalizeTrialHotelRef('\u0085\u1680\u2000\u200Ahotel\u2028\u2029\u205F\u3000x\uFEFF'),
    'HOTEL X'
  );
  assert.equal(SQL_CANONICAL_TRIAL_REF.includes('\\s'), false, 'SQL canonicalizer must not use locale-dependent \\s');
  assert.equal(SQL_CANONICAL_TRIAL_REF.includes('\\\\u2007'), false);
  assert.ok(SQL_CANONICAL_TRIAL_REF.includes('\\\\u2000-\\\\u200A'));
  assert.ok(SQL_CANONICAL_TRIAL_REF.includes('\\\\u202F'));
});

test('[S-15] V14.26.1 Stage 4C-2: raw-byte HMAC webhook verifier, isConfigured() pre-check & fail-closed RazorpayXSandboxAdapter', async () => {
  const { verifyRazorpayWebhookSignature } = await import('./webhooks');
  const { RazorpayXSandboxAdapter, runPayoutDispatchCycle } = await import('./payoutWorker');

  const secret = 'whsec_stage4c_test_key';
  const rawBuf = Buffer.from('{"event":"payout.processed","id":"evt_4c_1"}', 'utf8');
  const validSig = crypto.createHmac('sha256', secret).update(rawBuf).digest('hex');

  assert.equal(verifyRazorpayWebhookSignature(rawBuf, validSig, secret).status, 'VERIFIED');
  assert.equal(verifyRazorpayWebhookSignature(rawBuf.toString('utf8'), validSig, secret).status, 'VERIFIED');
  assert.equal(
    verifyRazorpayWebhookSignature(Buffer.from('{"event":"payout.processed","id":"evt_4c_2"}'), validSig, secret).status,
    'INVALID'
  );
  assert.equal(verifyRazorpayWebhookSignature(rawBuf, undefined, secret).status, 'INVALID');
  assert.equal(verifyRazorpayWebhookSignature(rawBuf, 'not-hex', secret).status, 'INVALID');
  assert.equal(verifyRazorpayWebhookSignature(rawBuf, validSig, 'wrong_secret').status, 'INVALID');
  assert.equal(verifyRazorpayWebhookSignature(rawBuf, validSig, '').status, 'UNCONFIGURED');
  assert.equal(verifyRazorpayWebhookSignature(rawBuf, validSig, undefined).status, 'UNCONFIGURED');

  // Fail-closed adapter when env vars are unset (never fabricates UTRs)
  const unconfigured = new RazorpayXSandboxAdapter({ keyId: '', keySecret: '', accountNumber: '' });
  assert.equal(unconfigured.isConfigured(), false);
  assert.equal(unconfigured.isDispatchEnabled(), false);
  const configured = new RazorpayXSandboxAdapter({ keyId: 'rzp_test_1', keySecret: 'sec_1', accountNumber: '123456' });
  assert.equal(configured.isConfigured(), true);
  // P2-05: Sandbox adapter MUST report isDispatchEnabled() === false even when credentials are set
  assert.equal(configured.isDispatchEnabled(), false);

  // P2-02 / P2-05: runPayoutDispatchCycle skips DB completely when unconfigured OR dispatch is disabled
  let dbTouched = false;
  const untouchedPool = {
    async connect() {
      dbTouched = true;
      throw new Error('SHOULD_NOT_CONNECT');
    },
    async query() {
      dbTouched = true;
      throw new Error('SHOULD_NOT_QUERY');
    },
    async end() {},
  };
  const skipped = await runPayoutDispatchCycle(
    untouchedPool as unknown as Parameters<typeof runPayoutDispatchCycle>[0],
    '11111111-aaaa-4bbb-8ccc-000000000001',
    'worker-unconfigured',
    unconfigured
  );
  assert.equal(dbTouched, false, 'Must not touch DB or claim rows when adapter is unconfigured');
  assert.equal(skipped.skippedReason, 'PROVIDER_NOT_CONFIGURED');
  assert.equal(skipped.claimedCount, 0);
  assert.equal(skipped.reclaimedCount, 0);
  assert.deepEqual(skipped.ambiguousQuarantinedIds, []);
  assert.deepEqual(skipped.deadLetteredIds, []);

  const skippedDisabled = await runPayoutDispatchCycle(
    untouchedPool as unknown as Parameters<typeof runPayoutDispatchCycle>[0],
    '11111111-aaaa-4bbb-8ccc-000000000001',
    'worker-sandbox-disabled',
    configured
  );
  assert.equal(dbTouched, false, 'Must not touch DB or claim rows when sandbox dispatch is disabled');
  assert.equal(skippedDisabled.skippedReason, 'PROVIDER_DISPATCH_DISABLED');
  assert.equal(skippedDisabled.claimedCount, 0);

  await assert.rejects(
    () =>
      unconfigured.dispatchPayout({
        tenantId: '11111111-aaaa-4bbb-8ccc-000000000001',
        id: '11111111-aaaa-4bbb-8ccc-000000000999',
        idempotencyKey: 's15-po-1',
        amountPaise: 45_000,
        channel: 'UPI',
        status: 'DISPATCHING',
        attempts: 1,
        maxAttempts: 5,
        providerUtr: null,
        lastError: null,
        nextAttemptAt: new Date(),
        lastDispatchedAt: new Date(),
        settledAt: null,
        createdAt: new Date(),
        claimOwner: 'worker-1',
        claimGeneration: 1,
        claimedAt: new Date(),
        leaseExpiresAt: new Date(Date.now() + 60_000),
      }),
    /PROVIDER_NOT_CONFIGURED/
  );
});

test('[S-02] POST /api/webhooks/razorpay fails closed (503) when secret is unconfigured', async () => {
  await withServer({ razorpayWebhookSecret: '' }, async (base) => {
    const res = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'payment.captured', id: 'evt_1' }),
    });
    assert.equal(res.status, 503);
  });
});

test('[S-03] POST /api/webhooks/razorpay rejects forged HMAC (401) and fails closed (503 WEBHOOK_STORE_UNAVAILABLE) without PG pool', async () => {
  const secret = 'whsec_ci_integration_secret';
  const rawBody = JSON.stringify({ event: 'payment.captured', id: 'evt_valid_1' });
  const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  await withServer({ razorpayWebhookSecret: secret }, async (base) => {
    const forged = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': '0'.repeat(64) },
      body: rawBody,
    });
    assert.equal(forged.status, 401);

    // P1-03: Valid HMAC without durable PG store MUST return 503 (never 200 accepted: true)
    const noStore = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': validSig },
      body: rawBody,
    });
    assert.equal(noStore.status, 503);
    const body = (await noStore.json()) as { error: string };
    assert.equal(body.error, 'WEBHOOK_STORE_UNAVAILABLE');
  });
});

test('[S-04] POST /api/settlements/evaluate enforces server KYC hash (V14.13), blocks fraud (422) and allows clean DBT event (200)', async () => {
  const { computeServerKycHash } = await import('../src/domain/fraudGuard');
  const now = 2_000_000;
  const kycPepper = 'pepper_server_s04';
  const kycIdentity = { docType: 'PAN' as const, idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '9876' };
  const serverHash = computeServerKycHash(kycIdentity, kycPepper);
  const cleanPayload = {
    threeWay: {
      bookingId: 'EVT-1',
      beoAuthorizedHeadcount: 20,
      writtenAddendumApproved: false,
      securityGatePassCount: 20,
      spotCheckCount: 20,
      billedHeadcount: 20,
    },
    assignments: [
      {
        workerId: 'W-1',
        kycMaskedHash: serverHash,
        kycIdentity,
        propertyId: 'P-1',
        bookingId: 'EVT-1',
        shiftStartMs: 0,
        shiftEndMs: 1000,
        verifiedRole: 'STEWARD',
        billedRole: 'STEWARD',
        clockInDistanceMeters: 50,
        scheduledMinutes: 480,
        billedMinutes: 480,
        actualWorkedMinutes: 480,
        floorExtensionApproved: false,
        surgeMultiplierApplied: 1,
        surgeApproved: false,
        dpdpConsentRecorded: true,
      },
    ],
    collusion: { managerId: 'M-1', totalBookingsReviewed: 10, topAgencyBookingsCount: 5, reviewDurationSeconds: 180 },
    settlement: {
      channel: 'UPI',
      agencyLicenseValidUntilMs: now + 86_400_000,
      evaluationTimeMs: now,
      monthlyEcrUploaded: true,
      offeredDailyWagePaise: 90000,
      stateMinDailyWagePaise: 70000,
      invoiceAgeDays: 10,
      invoicePaid: false,
    },
  };

  // V14.13: Missing serverKycPepper MUST fail closed (503)
  await withServer({ internalApiToken: 'tok_test_internal_123', serverKycPepper: '' }, async (base) => {
    const res = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `${BEARER_PREFIX}tok_test_internal_123`,
        'x-tenant-id': '11111111-1111-4111-8111-111111111111',
      },
      body: JSON.stringify(cleanPayload),
    });
    assert.equal(res.status, 503);
  });

  await withServer({ internalApiToken: 'tok_test_internal_123', serverKycPepper: kycPepper }, async (base) => {
    // E18: unauthenticated request MUST return 401
    const unauth = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(cleanPayload),
    });
    assert.equal(unauth.status, 401);

    const authHeaders = {
      'content-type': 'application/json',
      authorization: `${BEARER_PREFIX}tok_test_internal_123`,
      'x-tenant-id': '11111111-1111-4111-8111-111111111111',
    };

    const okRes = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(cleanPayload),
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { decision: string; passed: boolean };
    assert.equal(okJson.decision, 'ALLOW_DBT_QUEUE');
    assert.equal(okJson.passed, true);

    // V14.13: Missing kycIdentity MUST return 422 F01_MISSING_SERVER_KYC_IDENTITY
    const { kycIdentity: _drop, ...noIdentityRow } = cleanPayload.assignments[0];
    const missingIdRes = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ...cleanPayload, assignments: [noIdentityRow] }),
    });
    assert.equal(missingIdRes.status, 422);
    const missingIdJson = (await missingIdRes.json()) as { findings: Array<{ code: string }> };
    assert.ok(missingIdJson.findings.some((f) => f.code === 'F01_MISSING_SERVER_KYC_IDENTITY'));

    // V14.13: Spoofed client kycMaskedHash mismatch MUST return 422 F01_KYC_HASH_MISMATCH
    const mismatchRes = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ...cleanPayload, assignments: [{ ...cleanPayload.assignments[0], kycMaskedHash: 'f'.repeat(64) }] }),
    });
    assert.equal(mismatchRes.status, 422);
    const mismatchJson = (await mismatchRes.json()) as { findings: Array<{ code: string }> };
    assert.ok(mismatchJson.findings.some((f) => f.code === 'F01_KYC_HASH_MISMATCH'));

    // E1/E2: lowercase "cash" and unknown "CRYPTO" MUST return 422!
    for (const badChannel of ['PETTY_CASH', 'cash', 'CRYPTO']) {
      const fraudPayload = {
        ...cleanPayload,
        settlement: { ...cleanPayload.settlement, channel: badChannel },
      };
      const blockRes = await fetch(`${base}/api/settlements/evaluate`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(fraudPayload),
      });
      assert.equal(blockRes.status, 422, `Expected 422 for channel='${badChannel}'`);
      const blockJson = (await blockRes.json()) as { decision: string; passed: boolean };
      assert.equal(blockJson.decision, 'BLOCK_SETTLEMENT');
      assert.equal(blockJson.passed, false);
    }

    // ChatGPT 6.2 Sol catch: empty assignments[] MUST return 422 F02_MISSING_ASSIGNMENT_EVIDENCE
    const emptyRes = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ...cleanPayload, assignments: [] }),
    });
    assert.equal(emptyRes.status, 422);
    const emptyJson = (await emptyRes.json()) as { decision: string; findings: Array<{ code: string }> };
    assert.equal(emptyJson.decision, 'BLOCK_SETTLEMENT');
    assert.ok(emptyJson.findings.some((f) => f.code === 'F02_MISSING_ASSIGNMENT_EVIDENCE'));

    // E19: assignments: [null] MUST return 422 (never 500!)
    const nullRowRes = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ...cleanPayload, assignments: [null] }),
    });
    assert.equal(nullRowRes.status, 422);
  });
});

test('[S-05] V14.14: POST /api/qr/verify requires auth (401/503), binds tenant & assignment (401), blocks replay (409)', async () => {
  const { mintBoundGateQrToken } = await import('../src/domain/geoLocation');
  await withServer({ internalApiToken: 'tok_qr', qrSigningSecret: '' }, async (base) => {
    const res = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'x', venueId: 'V1', assignmentId: 'A1' }),
    });
    assert.equal(res.status, 503);
  });

  const secret = 'qr_test_secret_v1414';
  const tenantA = '11111111-1111-4111-8111-111111111111';
  const tenantB = '22222222-2222-4222-8222-222222222222';
  const authHeaders = {
    'content-type': 'application/json',
    authorization: `${BEARER_PREFIX}tok_qr`,
    'x-tenant-id': tenantA,
  };
  const validToken = mintBoundGateQrToken({
    tenantId: tenantA,
    venueId: 'PROP-VIZAG-01',
    assignmentId: 'ASG-204-W1',
    jti: 'jti-unique-001',
    nowMs: Date.now(),
    secret,
    ttlMs: 60_000,
  });

  await withServer({ internalApiToken: 'tok_qr', qrSigningSecret: secret }, async (base) => {
    // Anonymous verify MUST return 401
    const anon = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: validToken, venueId: 'PROP-VIZAG-01', assignmentId: 'ASG-204-W1' }),
    });
    assert.equal(anon.status, 401);

    // Cross-tenant reuse MUST return 401 (tenant mismatch)
    const crossTenant = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { ...authHeaders, 'x-tenant-id': tenantB },
      body: JSON.stringify({ token: validToken, venueId: 'PROP-VIZAG-01', assignmentId: 'ASG-204-W1' }),
    });
    assert.equal(crossTenant.status, 401);

    // Wrong venueId or wrong assignmentId MUST return 401
    const badVenue = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ token: validToken, venueId: 'PROP-OTHER', assignmentId: 'ASG-204-W1' }),
    });
    assert.equal(badVenue.status, 401);
    const badAsg = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ token: validToken, venueId: 'PROP-VIZAG-01', assignmentId: 'ASG-OTHER' }),
    });
    assert.equal(badAsg.status, 401);

    // First valid redemption succeeds (200)
    const ok = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ token: validToken, venueId: 'PROP-VIZAG-01', assignmentId: 'ASG-204-W1' }),
    });
    assert.equal(ok.status, 200);
    const json = (await ok.json()) as { valid: boolean; jti: string; tenantId: string };
    assert.equal(json.valid, true);
    assert.equal(json.tenantId, tenantA);
    assert.equal(json.jti, 'jti-unique-001');

    // Second redemption (same-tenant replay!) MUST return 409 QR_TOKEN_REPLAYED
    const replay = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ token: validToken, venueId: 'PROP-VIZAG-01', assignmentId: 'ASG-204-W1' }),
    });
    assert.equal(replay.status, 409);
    const replayJson = (await replay.json()) as { error: string };
    assert.equal(replayJson.error, 'QR_TOKEN_REPLAYED');

    // P1-06: null JSON body & numeric venueId MUST return 400 (never 500!)
    const nullBody = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: 'null',
    });
    assert.equal(nullBody.status, 400);
    const numVenue = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ token: validToken, venueId: 12345, assignmentId: 'ASG-204-W1' }),
    });
    assert.equal(numVenue.status, 400);
  });
});

test('[S-06] V14.13: POST /api/qr/mint requires auth & assignmentId, mints single-use v3 token, and 413 sends Connection: close', async () => {
  await withServer({ internalApiToken: 'tok_mint', qrSigningSecret: 'qr_mint_sec' }, async (base) => {
    const authHeaders = {
      'content-type': 'application/json',
      authorization: `${BEARER_PREFIX}tok_mint`,
      'x-tenant-id': '11111111-1111-4111-8111-111111111111',
    };
    const unauth = await fetch(`${base}/api/qr/mint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ venueId: 'vizag.hall.01', assignmentId: 'ASG-1' }),
    });
    assert.equal(unauth.status, 401);

    const minted = await fetch(`${base}/api/qr/mint`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ venueId: 'vizag.hall.01', assignmentId: 'ASG-1', ttlMs: 60_000 }),
    });
    assert.equal(minted.status, 200);
    const { token, jti } = (await minted.json()) as { token: string; jti: string };
    assert.ok(token.startsWith('v3.'));
    assert.equal(token.split('.').length, 8);
    assert.ok(jti.length > 8);

    const verified = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ token, venueId: 'vizag.hall.01', assignmentId: 'ASG-1' }),
    });
    assert.equal(verified.status, 200);

    // F-01: Oversized >1 MB body MUST return 413 with Connection: close (never wedge keep-alive)
    const big = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: 'x'.repeat(1024 * 1024 + 512),
    });
    assert.equal(big.status, 413);
    assert.equal(big.headers.get('connection')?.toLowerCase(), 'close');
  });
});

test('[S-07] V14.14 Audit Closure: Invalid kycMaskedHash (blank/numeric/null/short), Telugu UTF-8 QR round-trip, global jti replay, and 36-hyphen UUID rejection', async () => {
  const { computeServerKycHash } = await import('../src/domain/fraudGuard');
  const { mintBoundGateQrToken } = await import('../src/domain/geoLocation');
  const kycPepper = 'pep_v1414_s07';
  const qrSecret = 'qr_v1414_s07';
  const tenantA = '11111111-1111-4111-8111-111111111111';
  const tenantB = '22222222-2222-4222-8222-222222222222';
  const now = 2_000_000;
  const kycIdentity = { docType: 'PAN' as const, idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '9876' };
  const serverHash = computeServerKycHash(kycIdentity, kycPepper);

  const baseEval = {
    threeWay: {
      bookingId: 'EVT-1',
      beoAuthorizedHeadcount: 20,
      writtenAddendumApproved: false,
      securityGatePassCount: 20,
      spotCheckCount: 20,
      billedHeadcount: 20,
    },
    assignments: [
      {
        workerId: 'W-1',
        kycIdentity,
        propertyId: 'P-1',
        bookingId: 'EVT-1',
        shiftStartMs: 0,
        shiftEndMs: 1000,
        verifiedRole: 'STEWARD',
        billedRole: 'STEWARD',
        clockInDistanceMeters: 50,
        scheduledMinutes: 480,
        billedMinutes: 480,
        actualWorkedMinutes: 480,
        floorExtensionApproved: false,
        surgeMultiplierApplied: 1,
        surgeApproved: false,
        dpdpConsentRecorded: true,
      },
    ],
    collusion: { managerId: 'M-1', totalBookingsReviewed: 10, topAgencyBookingsCount: 5, reviewDurationSeconds: 180 },
    settlement: {
      channel: 'UPI',
      agencyLicenseValidUntilMs: now + 86_400_000,
      evaluationTimeMs: now,
      monthlyEcrUploaded: true,
      offeredDailyWagePaise: 90000,
      stateMinDailyWagePaise: 70000,
      invoiceAgeDays: 10,
      invoicePaid: false,
    },
  };

  await withServer({ internalApiToken: 'tok_v1414', qrSigningSecret: qrSecret, serverKycPepper: kycPepper }, async (base) => {
    const authA = { 'content-type': 'application/json', authorization: `${BEARER_PREFIX}tok_v1414`, 'x-tenant-id': tenantA };

    // 1. P2: 36 hyphens MUST be rejected with 400 across ALL tenant-scoped endpoints
    const badUuidHeaders = { ...authA, 'x-tenant-id': '-'.repeat(36) };
    for (const ep of ['/api/qr/mint', '/api/qr/verify', '/api/settlements/evaluate']) {
      const r = await fetch(`${base}${ep}`, { method: 'POST', headers: badUuidHeaders, body: '{}' });
      assert.equal(r.status, 400, `Expected 400 for 36-hyphen UUID on ${ep}`);
    }

    // 2. P0: Omitted kycMaskedHash succeeds (server derives it); blank/numeric/null/short MUST return 422 F01_INVALID_KYC_HASH
    const omittedOk = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify(baseEval),
    });
    assert.equal(omittedOk.status, 200);

    for (const badHash of ['', '   ', 12345, null, 'abc123', 'z'.repeat(64)]) {
      const r = await fetch(`${base}/api/settlements/evaluate`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          ...baseEval,
          assignments: [{ ...baseEval.assignments[0], kycMaskedHash: badHash }],
        }),
      });
      assert.equal(r.status, 422, `Expected 422 for kycMaskedHash=${JSON.stringify(badHash)}`);
      const j = (await r.json()) as { findings: Array<{ code: string }> };
      assert.ok(j.findings.some((f) => f.code === 'F01_INVALID_KYC_HASH'), `Expected F01_INVALID_KYC_HASH for ${JSON.stringify(badHash)}`);
    }

    // Valid 64-hex uppercase matching hash succeeds
    const upperOk = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        ...baseEval,
        assignments: [{ ...baseEval.assignments[0], kycMaskedHash: serverHash.toUpperCase() }],
      }),
    });
    assert.equal(upperOk.status, 200);

    // 3. P1: Multi-byte Telugu venueId + assignmentId (<=128 UTF-8 bytes) round-trips through mint & verify
    const teluguVenue = 'విశాఖ-బ్యాంక్వెట్-హాల్-01'; // 71 UTF-8 bytes
    const teluguAsg = 'షిఫ్ట్-అసైన్మెంట్-204-01'; // 70 UTF-8 bytes
    const mintTel = await fetch(`${base}/api/qr/mint`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ venueId: teluguVenue, assignmentId: teluguAsg, ttlMs: 60_000 }),
    });
    assert.equal(mintTel.status, 200);
    const telBody = (await mintTel.json()) as { token: string };
    const verifyTel = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ token: telBody.token, venueId: teluguVenue, assignmentId: teluguAsg }),
    });
    assert.equal(verifyTel.status, 200);

    // Oversized Telugu venueId (>128 UTF-8 bytes) rejected identically at mint
    const tooLongTel = await fetch(`${base}/api/qr/mint`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ venueId: 'వి'.repeat(45), assignmentId: 'ASG-1', ttlMs: 60_000 }),
    });
    assert.equal(tooLongTel.status, 400);

    // 4. P0: Global jti uniqueness blocks even a validly-signed token for tenantB reusing tenantA's redeemed jti
    const sharedJti = 'jti-global-uniq-999';
    const tokA = mintBoundGateQrToken({ tenantId: tenantA, venueId: 'V1', assignmentId: 'A1', jti: sharedJti, nowMs: Date.now(), secret: qrSecret, ttlMs: 60_000 });
    const tokB = mintBoundGateQrToken({ tenantId: tenantB, venueId: 'V1', assignmentId: 'A1', jti: sharedJti, nowMs: Date.now(), secret: qrSecret, ttlMs: 60_000 });
    const rA = await fetch(`${base}/api/qr/verify`, { method: 'POST', headers: authA, body: JSON.stringify({ token: tokA, venueId: 'V1', assignmentId: 'A1' }) });
    assert.equal(rA.status, 200);
    const rB = await fetch(`${base}/api/qr/verify`, { method: 'POST', headers: { ...authA, 'x-tenant-id': tenantB }, body: JSON.stringify({ token: tokB, venueId: 'V1', assignmentId: 'A1' }) });
    assert.equal(rB.status, 409);
    assert.equal(((await rB.json()) as { error: string }).error, 'QR_TOKEN_REPLAYED');
  });
});

test('[S-08] V14.15: Duplicate PAN w/ changed bank blocked, POST /api/overrides/sign (503/401/200), fractional ttlMs (400), and UUID v7 accepted', async () => {
  const { AUTHORIZED_FLOOR_APPROVERS, SAAS_TIER_PLANS, verifySignedFloorOverride } = await import('../src/domain/promotions');
  const kycPepper = 'pep_v1415_s08';
  const qrSecret = 'qr_v1415_s08';
  const overrideSecret = 'ovr_v1415_s08';
  const tenantV7 = '0194b1a0-7f00-7abc-8def-1234567890ab'; // Valid RFC-9562 UUIDv7
  const now = 2_000_000;

  // 1. /api/overrides/sign fails closed (503) when overrideSigningSecret unset
  await withServer({ internalApiToken: 'tok_v1415', overrideSigningSecret: '' }, async (base) => {
    const r = await fetch(`${base}/api/overrides/sign`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `${BEARER_PREFIX}tok_v1415`,
        'x-tenant-id': tenantV7,
      },
      body: '{}',
    });
    assert.equal(r.status, 503);
  });

  await withServer(
    {
      internalApiToken: 'tok_v1415',
      qrSigningSecret: qrSecret,
      serverKycPepper: kycPepper,
      overrideSigningSecret: overrideSecret,
    },
    async (base) => {
      const authV7 = {
        'content-type': 'application/json',
        authorization: `${BEARER_PREFIX}tok_v1415`,
        'x-tenant-id': tenantV7,
      };

      // 2. /api/overrides/sign requires auth (401), rejects 36 hyphens (400), signs & verifies with UUIDv7 (200)
      const unauth = await fetch(`${base}/api/overrides/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-tenant-id': tenantV7 },
        body: '{}',
      });
      assert.equal(unauth.status, 401);

      const badUuid = await fetch(`${base}/api/overrides/sign`, {
        method: 'POST',
        headers: { ...authV7, 'x-tenant-id': '-'.repeat(36) },
        body: '{}',
      });
      assert.equal(badUuid.status, 400);

      const futureExpMs = Date.now() + 86_400_000;
      const minArr = Math.floor(SAAS_TIER_PLANS.STARTER_15.annualPriceExGstPaise * 0.75);
      const signRes = await fetch(`${base}/api/overrides/sign`, {
        method: 'POST',
        headers: authV7,
        body: JSON.stringify({
          quoteId: 'Q-V1415-01',
          tier: 'STARTER_15',
          minAllowedArrPaise: minArr,
          approverId: AUTHORIZED_FLOOR_APPROVERS[0],
          expiresAtMs: futureExpMs,
          reason: 'Pilot multi-property commitment',
        }),
      });
      assert.equal(signRes.status, 200);
      const { approval, auditEvent } = (await signRes.json()) as {
        approval: Parameters<typeof verifySignedFloorOverride>[0]['approval'];
        auditEvent: { eventType: string; tenantId: string; quoteId: string; approverId: string; minAllowedArrPaise: number; issuedAtMs: number; expiresAtMs: number };
      };
      assert.equal(auditEvent.eventType, 'FLOOR_OVERRIDE_SIGNED');
      assert.equal(auditEvent.tenantId, tenantV7);
      assert.equal(auditEvent.expiresAtMs, futureExpMs);
      const verified = verifySignedFloorOverride({
        approval,
        secret: overrideSecret,
        expectedTenantId: tenantV7,
        expectedQuoteId: 'Q-V1415-01',
        tier: 'STARTER_15',
        effectiveArrPaise: minArr,
        nowMs: auditEvent.issuedAtMs,
      });
      assert.equal(verified.valid, true);

      // 3. Fractional ttlMs in /api/qr/mint MUST return 400 INVALID_TTL
      const fracTtl = await fetch(`${base}/api/qr/mint`, {
        method: 'POST',
        headers: authV7,
        body: JSON.stringify({ venueId: 'V1', assignmentId: 'A1', ttlMs: 1234.5 }),
      });
      assert.equal(fracTtl.status, 400);
      assert.equal(((await fracTtl.json()) as { error: string }).error, 'INVALID_TTL');

      // 4. Duplicate PAN with DIFFERENT bank account MUST be blocked (422 F01_GHOST_DUPLICATE_IDENTITY)
      const dupPanEval = {
        threeWay: {
          bookingId: 'EVT-DUP',
          beoAuthorizedHeadcount: 20,
          writtenAddendumApproved: false,
          securityGatePassCount: 20,
          spotCheckCount: 20,
          billedHeadcount: 20,
        },
        assignments: [
          {
            workerId: 'W-1',
            kycIdentity: { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '1111' },
            propertyId: 'P-1',
            bookingId: 'EVT-DUP',
            shiftStartMs: 0,
            shiftEndMs: 3600_000,
            verifiedRole: 'STEWARD',
            billedRole: 'STEWARD',
            clockInDistanceMeters: 50,
            scheduledMinutes: 480,
            billedMinutes: 480,
            actualWorkedMinutes: 480,
            floorExtensionApproved: false,
            surgeMultiplierApplied: 1,
            surgeApproved: false,
            dpdpConsentRecorded: true,
          },
          {
            workerId: 'W-2',
            kycIdentity: { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'HDFC0004321', bankAccountLast4: '2222' },
            propertyId: 'P-1',
            bookingId: 'EVT-DUP',
            shiftStartMs: 0,
            shiftEndMs: 3600_000,
            verifiedRole: 'STEWARD',
            billedRole: 'STEWARD',
            clockInDistanceMeters: 50,
            scheduledMinutes: 480,
            billedMinutes: 480,
            actualWorkedMinutes: 480,
            floorExtensionApproved: false,
            surgeMultiplierApplied: 1,
            surgeApproved: false,
            dpdpConsentRecorded: true,
          },
        ],
        collusion: { managerId: 'M-1', totalBookingsReviewed: 10, topAgencyBookingsCount: 5, reviewDurationSeconds: 180 },
        settlement: {
          channel: 'UPI',
          agencyLicenseValidUntilMs: now + 86_400_000,
          evaluationTimeMs: now,
          monthlyEcrUploaded: true,
          offeredDailyWagePaise: 90000,
          stateMinDailyWagePaise: 70000,
          invoiceAgeDays: 10,
          invoicePaid: false,
        },
      };
      const dupRes = await fetch(`${base}/api/settlements/evaluate`, {
        method: 'POST',
        headers: authV7,
        body: JSON.stringify(dupPanEval),
      });
      assert.equal(dupRes.status, 422);
      const dupJson = (await dupRes.json()) as { findings: Array<{ code: string }> };
      assert.ok(dupJson.findings.some((f) => f.code === 'F01_GHOST_DUPLICATE_IDENTITY'));
    }
  );
});

test('[S-09] V14.15.1: /api/overrides/sign rejects expired & >7d TTL (400), /api/settlements/evaluate blocks lowercase/padded pan duplicates & spoofed workerDocType', async () => {
  const { AUTHORIZED_FLOOR_APPROVERS, SAAS_TIER_PLANS } = await import('../src/domain/promotions');
  const kycPepper = 'pep_v14151_s09';
  const overrideSecret = 'ovr_v14151_s09';
  const tenantId = '0194b1a0-7f00-7abc-8def-1234567890cd';
  const minArr = Math.floor(SAAS_TIER_PLANS.STARTER_15.annualPriceExGstPaise * 0.75);
  const now = 2_000_000;

  await withServer(
    { internalApiToken: 'tok_v14151', serverKycPepper: kycPepper, overrideSigningSecret: overrideSecret },
    async (base) => {
      const headers = {
        'content-type': 'application/json',
        authorization: `${BEARER_PREFIX}tok_v14151`,
        'x-tenant-id': tenantId,
      };

      // 1. Expired expiresAtMs rejected (400 INVALID_OVERRIDE_EXPIRY)
      const expired = await fetch(`${base}/api/overrides/sign`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          quoteId: 'Q-EXP',
          tier: 'STARTER_15',
          minAllowedArrPaise: minArr,
          approverId: AUTHORIZED_FLOOR_APPROVERS[0],
          expiresAtMs: Date.now() - 10_000,
          reason: 'Expired approval test',
        }),
      });
      assert.equal(expired.status, 400);
      assert.equal(((await expired.json()) as { error: string }).error, 'INVALID_OVERRIDE_EXPIRY');

      // 2. >7-day TTL rejected (400 INVALID_OVERRIDE_EXPIRY)
      const tooLong = await fetch(`${base}/api/overrides/sign`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          quoteId: 'Q-LONG',
          tier: 'STARTER_15',
          minAllowedArrPaise: minArr,
          approverId: AUTHORIZED_FLOOR_APPROVERS[0],
          expiresAtMs: Date.now() + 8 * 24 * 60 * 60 * 1000,
          reason: 'Overlong approval test',
        }),
      });
      assert.equal(tooLong.status, 400);
      assert.equal(((await tooLong.json()) as { error: string }).error, 'INVALID_OVERRIDE_EXPIRY');

      // 3. Lowercase 'pan' & padded ' PAN ' with different bank accounts -> 422 F01_GHOST_DUPLICATE_IDENTITY
      const baseEval = {
        threeWay: {
          bookingId: 'EVT-NORM',
          beoAuthorizedHeadcount: 20,
          writtenAddendumApproved: false,
          securityGatePassCount: 20,
          spotCheckCount: 20,
          billedHeadcount: 20,
        },
        collusion: { managerId: 'M-1', totalBookingsReviewed: 10, topAgencyBookingsCount: 5, reviewDurationSeconds: 180 },
        settlement: {
          channel: 'UPI',
          agencyLicenseValidUntilMs: now + 86_400_000,
          evaluationTimeMs: now,
          monthlyEcrUploaded: true,
          offeredDailyWagePaise: 90000,
          stateMinDailyWagePaise: 70000,
          invoiceAgeDays: 10,
          invoicePaid: false,
        },
      };
      const asgCommon = {
        propertyId: 'P-1',
        bookingId: 'EVT-NORM',
        shiftStartMs: 0,
        shiftEndMs: 3600_000,
        verifiedRole: 'STEWARD',
        billedRole: 'STEWARD',
        clockInDistanceMeters: 50,
        scheduledMinutes: 480,
        billedMinutes: 480,
        actualWorkedMinutes: 480,
        floorExtensionApproved: false,
        surgeMultiplierApplied: 1,
        surgeApproved: false,
        dpdpConsentRecorded: true,
      };
      const normDupRes = await fetch(`${base}/api/settlements/evaluate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...baseEval,
          assignments: [
            {
              ...asgCommon,
              workerId: 'W-1',
              workerDocType: 'pan',
              kycIdentity: { docType: 'pan', idNormalized: 'abcde1234f', bankIfsc: 'SBIN0001234', bankAccountLast4: '1111' },
            },
            {
              ...asgCommon,
              workerId: 'W-2',
              workerDocType: ' PAN ',
              kycIdentity: { docType: ' PAN ', idNormalized: 'ABCDE1234F', bankIfsc: 'HDFC0004321', bankAccountLast4: '2222' },
            },
          ],
        }),
      });
      assert.equal(normDupRes.status, 422);
      const normDupJson = (await normDupRes.json()) as { findings: Array<{ code: string }> };
      assert.ok(normDupJson.findings.some((f) => f.code === 'F01_GHOST_DUPLICATE_IDENTITY'));

      // 4. Client trying to downgrade workerDocType to AADHAAR_LAST4 on a PAN identity -> 422 F01_INVALID_KYC_IDENTITY
      const spoofRes = await fetch(`${base}/api/settlements/evaluate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...baseEval,
          assignments: [
            {
              ...asgCommon,
              workerId: 'W-3',
              workerDocType: 'AADHAAR_LAST4',
              kycIdentity: { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '1111' },
            },
          ],
        }),
      });
      assert.equal(spoofRes.status, 422);
      const spoofJson = (await spoofRes.json()) as { findings: Array<{ code: string }> };
      assert.ok(spoofJson.findings.some((f) => f.code === 'F01_INVALID_KYC_IDENTITY'));
    }
  );
});

test('[S-10] V14.19: POST /api/chat/sanitize enforces auth (503/401), bounds (422 empty/>2000), shift window (422), and redacts Telugu phone & @ybl handle (200)', async () => {
  const tenantId = '0194b1a0-7f00-7abc-8def-1234567890ef';

  await withServer({ internalApiToken: '' }, async (base) => {
    const r = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tenant-id': tenantId },
      body: JSON.stringify({ body: 'hi' }),
    });
    assert.equal(r.status, 503);
  });

  await withServer({ internalApiToken: 'tok_chat_v1419' }, async (base) => {
    const headers = {
      'content-type': 'application/json',
      authorization: `${BEARER_PREFIX}tok_chat_v1419`,
      'x-tenant-id': tenantId,
    };

    // Unauthenticated -> 401
    const unauth = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tenant-id': tenantId },
      body: JSON.stringify({ body: 'hi' }),
    });
    assert.equal(unauth.status, 401);

    // Invalid tenant UUID -> 400
    const badTenant = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers: { ...headers, 'x-tenant-id': 'not-a-uuid' },
      body: JSON.stringify({ body: 'hi' }),
    });
    assert.equal(badTenant.status, 400);

    // Empty / invisible-only -> 422
    const empty = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: '\u200B\u2066   ' }),
    });
    assert.equal(empty.status, 422);
    assert.equal(((await empty.json()) as { error: string }).error, 'EMPTY_MESSAGE');

    // Over 2000 Unicode code points -> 422
    const over = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: 'x'.repeat(2001) }),
    });
    assert.equal(over.status, 422);
    assert.equal(((await over.json()) as { error: string }).error, 'MESSAGE_TOO_LONG');

    // Zero-duration shift window -> 422
    const nowServer = Date.now();
    const badWin = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: 'Reached gate', shiftStartMs: nowServer, shiftEndMs: nowServer }),
    });
    assert.equal(badWin.status, 422);
    assert.equal(((await badWin.json()) as { error: string }).error, 'INVALID_SHIFT_WINDOW');

    // NUL byte -> 422 NULL_BYTE_FORBIDDEN
    const nulRes = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: 'hi\u0000there' }),
    });
    assert.equal(nulRes.status, 422);
    assert.equal(((await nulRes.json()) as { error: string }).error, 'NULL_BYTE_FORBIDDEN');

    // Redaction expansion >2000 code points -> 422 SANITIZED_MESSAGE_TOO_LONG
    const expRes = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: `${'a'.repeat(1990)} wa.me/x` }),
    });
    assert.equal(expRes.status, 422);
    assert.equal(((await expRes.json()) as { error: string }).error, 'SANITIZED_MESSAGE_TOO_LONG');

    // V14.20 R-01: Expired shift MUST return STRICT_IN_APP_ONLY even if caller spoofs nowMs inside the old shift window!
    const oldStart = nowServer - 48 * 60 * 60_000;
    const oldEnd = oldStart + 6 * 60 * 60_000;
    const spoofed = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        body: 'Reached gate',
        shiftStartMs: oldStart,
        shiftEndMs: oldEnd,
        nowMs: oldStart + 60_000,
      }),
    });
    assert.equal(spoofed.status, 200);
    assert.equal(((await spoofed.json()) as { contactChannelPolicy: string }).contactChannelPolicy, 'STRICT_IN_APP_ONLY');

    // Active shift (relative to server Date.now()) with Telugu mobile number & @ybl handle -> 200 redacted & MASKED_RELAY_ALLOWED
    const ok = await fetch(`${base}/api/chat/sanitize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        body: 'ఫోన్ ౯౮౭౬౫ ౪౩౨౧౦ pay raj@ybl',
        shiftStartMs: nowServer - 60_000,
        shiftEndMs: nowServer + 6 * 60 * 60_000,
      }),
    });
    assert.equal(ok.status, 200);
    const json = (await ok.json()) as {
      ok: boolean;
      tenantId: string;
      sanitizedText: string;
      leakBlocked: boolean;
      leakCodes: string[];
      contactChannelPolicy: string;
    };
    assert.equal(json.ok, true);
    assert.equal(json.tenantId, tenantId);
    assert.equal(json.leakBlocked, true);
    assert.ok(json.leakCodes.includes('PHONE_NUMBER_LEAK'));
    assert.ok(json.leakCodes.includes('UPI_HANDLE_LEAK'));
    assert.equal(json.sanitizedText.includes('@ybl'), false);
    assert.equal(json.sanitizedText.includes('౯౮౭౬౫'), false);
    assert.equal(json.contactChannelPolicy, 'MASKED_RELAY_ALLOWED');
  });
});

test('[S-16] V14.26.1 Stage 4C-2: webhook ignores spoofed x-tenant-id, rejects unmapped account_id (403), and reconcile rejects safe-integer overflow (500)', async () => {
  const { signSessionToken } = await import('./auth');
  const webhookSecret = 'whsec_s16_tenant_map_secret';
  const sessionSecret = 'sess_s16_reconcile_secret_at_least_32_chars';
  const tenantA = '11111111-aaaa-4bbb-8ccc-000000000001';
  const tenantB = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

  // Mock pool returning unsafe bigint sum (> Number.MAX_SAFE_INTEGER) for reconcile test
  const overflowPool = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql.includes('total_succeeded_paise')) {
            return {
              rows: [
                {
                  pending_count: 0,
                  dispatching_count: 0,
                  retry_wait_count: 0,
                  succeeded_count: 1,
                  dead_letter_count: 0,
                  stale_lease_count: 0,
                  total_succeeded_paise: '9007199254740993', // Number.MAX_SAFE_INTEGER + 2
                  missing_utr_count: 0,
                  ambiguous_outcome_count: 0,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('unmatched_webhook_count')) {
            return { rows: [{ unmatched_webhook_count: 0 }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query() {
      return { rows: [] };
    },
    async end() {},
  };

  // 1. No webhook tenant map/id configured -> 503 even if spoofed x-tenant-id is sent!
  const prodSecretS16 = 'prod_s16_reconcile_secret_at_least_32_chars';
  const adminPassS16 = 'S16-Admin-TestPass!91';
  const prodRepoS16 = createProductApiContext({
    nodeEnv: 'test',
    devPasswordMap: { 'admin@atithiops.demo': adminPassS16 },
  }).repository;
  const serverNoMap = createAtithiOpsServer({
    pgPool: overflowPool as unknown as NonNullable<Parameters<typeof createAtithiOpsServer>[0]>['pgPool'],
    razorpayWebhookSecret: webhookSecret,
    sessionSecret,
    productSessionSecret: prodSecretS16,
    productDevPasswordMap: { 'admin@atithiops.demo': adminPassS16 },
    productRepository: prodRepoS16,
    nodeEnv: 'test',
  });
  await new Promise<void>((resolve) => serverNoMap.listen(0, '127.0.0.1', () => resolve()));
  const baseNoMap = `http://127.0.0.1:${(serverNoMap.address() as AddressInfo).port}`;
  try {
    const rawBody = JSON.stringify({ id: 'evt_spoof_1', event: 'payout.processed', account_id: 'acc_unknown' });
    const sig = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
    const res = await fetch(`${baseNoMap}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': sig,
        'x-tenant-id': tenantB,
      },
      body: rawBody,
    });
    assert.equal(res.status, 503);
    assert.equal(((await res.json()) as { error: string }).error, 'WEBHOOK_TENANT_MAPPING_NOT_CONFIGURED');

    // Legacy stateless signSessionToken MUST fail closed (401)
    const nowSec = Math.floor(Date.now() / 1000);
    const legacyToken = signSessionToken({ sub: 'usr_admin', tenantId: tenantA, role: 'ADMIN', iat: nowSec, exp: nowSec + 300 }, sessionSecret);
    const legacyRecRes = await fetch(`${baseNoMap}/api/payouts/reconcile`, {
      method: 'GET',
      headers: { authorization: `Bearer ${legacyToken}` },
    });
    assert.equal(legacyRecRes.status, 401);

    // Durable ADMIN login reaches reconcile and verifies 500 SAFE_INTEGER_OVERFLOW instead of silent rounding
    const loginRes = await fetch(`${baseNoMap}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@atithiops.demo', password: adminPassS16 }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = (await loginRes.json()) as { token: string };
    const recRes = await fetch(`${baseNoMap}/api/payouts/reconcile`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(recRes.status, 500);
    assert.equal(((await recRes.json()) as { error: string }).error, 'SAFE_INTEGER_OVERFLOW');
  } finally {
    await new Promise<void>((resolve) => serverNoMap.close(() => resolve()));
  }

  // 2. With razorpayWebhookTenantMap, unmapped account_id -> 403 UNMAPPED_WEBHOOK_ACCOUNT even with spoofed x-tenant-id
  const serverWithMap = createAtithiOpsServer({
    pgPool: overflowPool as unknown as NonNullable<Parameters<typeof createAtithiOpsServer>[0]>['pgPool'],
    razorpayWebhookSecret: webhookSecret,
    razorpayWebhookTenantMap: { acc_verified_a: tenantA },
    sessionSecret,
    nodeEnv: 'test',
  });
  await new Promise<void>((resolve) => serverWithMap.listen(0, '127.0.0.1', () => resolve()));
  const baseWithMap = `http://127.0.0.1:${(serverWithMap.address() as AddressInfo).port}`;
  try {
    const rawBody = JSON.stringify({ id: 'evt_unmapped_1', event: 'payout.processed', account_id: 'acc_evil' });
    const sig = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
    const res = await fetch(`${baseWithMap}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': sig,
        'x-tenant-id': tenantA,
      },
      body: rawBody,
    });
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { error: string }).error, 'UNMAPPED_WEBHOOK_ACCOUNT');
  } finally {
    await new Promise<void>((resolve) => serverWithMap.close(() => resolve()));
  }
});

test('[S-17] V14.26.2 Stage 4C-3: fullySettled/reconciled is false when unmatchedWebhookCount > 0', async () => {
  const { signSessionToken } = await import('./auth');
  const sessionSecret = 'sess_s17_reconcile_secret_at_least_32_chars';
  const tenantA = '11111111-aaaa-4bbb-8ccc-000000000001';

  const poolWithUnmatched = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql.includes('total_succeeded_paise')) {
            return {
              rows: [
                {
                  pending_count: 0,
                  dispatching_count: 0,
                  retry_wait_count: 0,
                  succeeded_count: 1,
                  dead_letter_count: 0,
                  stale_lease_count: 0,
                  total_succeeded_paise: '50000',
                  missing_utr_count: 0,
                  ambiguous_outcome_count: 0,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('unmatched_webhook_count')) {
            return { rows: [{ unmatched_webhook_count: 1 }], rowCount: 1 };
          }
          if (sql.includes('reversal_outstanding_paise')) {
            return { rows: [{ reversal_outstanding_paise: '0' }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query() {
      return { rows: [] };
    },
    async end() {},
  };

  const prodSecretS17 = 'prod_s17_reconcile_secret_at_least_32_chars';
  const adminPassS17 = 'S17-Admin-TestPass!91';
  const prodRepoS17 = createProductApiContext({
    nodeEnv: 'test',
    devPasswordMap: { 'admin@atithiops.demo': adminPassS17 },
  }).repository;
  const server = createAtithiOpsServer({
    pgPool: poolWithUnmatched as unknown as NonNullable<Parameters<typeof createAtithiOpsServer>[0]>['pgPool'],
    sessionSecret,
    productSessionSecret: prodSecretS17,
    productDevPasswordMap: { 'admin@atithiops.demo': adminPassS17 },
    productRepository: prodRepoS17,
    nodeEnv: 'test',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const legacyToken = signSessionToken({ sub: 'usr_admin', tenantId: tenantA, role: 'ADMIN', iat: nowSec, exp: nowSec + 300 }, sessionSecret);
    const legacyRes = await fetch(`${base}/api/payouts/reconcile`, {
      method: 'GET',
      headers: { authorization: `Bearer ${legacyToken}` },
    });
    assert.equal(legacyRes.status, 401);

    const loginRes = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@atithiops.demo', password: adminPassS17 }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = (await loginRes.json()) as { token: string };
    const res = await fetch(`${base}/api/payouts/reconcile`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      outboxConsistent: boolean;
      unmatchedWebhookCount: number;
      fullySettled: boolean;
      reconciled: boolean;
    };
    assert.equal(body.outboxConsistent, true);
    assert.equal(body.unmatchedWebhookCount, 1);
    assert.equal(body.fullySettled, false);
    assert.equal(body.reconciled, false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[S-18] V14.26.3: default-quarantine NOT_FOUND without supportsProviderIdempotency, omitted amountPaise on payout.failed/reversed, transactional reversal cap, and pre-dispatch DB lease check', async () => {
  const { runPayoutDispatchCycle, SUBMISSION_UNKNOWN_MARKER } = await import('./payoutWorker');
  const { processRazorpayWebhookEvent } = await import('./webhooks');
  const fs = await import('node:fs');
  const path = await import('node:path');

  const tenantId = '11111111-aaaa-4bbb-8ccc-000000000001';
  const poId = '22222222-aaaa-4bbb-8ccc-000000000002';

  // 1. P0-01: Reclaimed job returning NOT_FOUND on adapter without supportsProviderIdempotency -> quarantined (dispatchPayout called 0 times)
  let dispatchCalls = 0;
  let lastDeadLetterError = '';
  const reclaimedRow = {
    tenant_id: tenantId,
    id: poId,
    idempotency_key: 's18-idem-1',
    amount_paise: '500000',
    channel: 'UPI',
    status: 'DISPATCHING',
    attempts: 2,
    max_attempts: 5,
    provider_utr: null,
    last_error: null,
    next_attempt_at: new Date(),
    last_dispatched_at: new Date(),
    settled_at: null,
    created_at: new Date(),
    claim_owner: 'worker-s18',
    claim_generation: 2,
    lease_expires_at: new Date(Date.now() + 300_000),
  };
  let reclaimedReturned = false;
  const mockWorkerPool = {
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          if (sql.includes('WITH exhausted_rows')) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('UPDATE atithi_v14.payout_outbox') && sql.includes("status = 'DEAD_LETTER'") && sql.includes('RETURNING id')) {
            if (Array.isArray(params) && typeof params[4] === 'string') {
              lastDeadLetterError = params[4];
            }
            return { rows: [{ id: poId }], rowCount: 1 };
          }
          if (sql.includes('UPDATE atithi_v14.payout_outbox') && sql.includes("status = 'DISPATCHING'") && sql.includes('RETURNING')) {
            if (!reclaimedReturned) {
              reclaimedReturned = true;
              return { rows: [reclaimedRow], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query() {
      return { rows: [] };
    },
    async end() {},
  };

  const nfNoIdempAdapter = {
    name: 'NO_IDEMP_STUB',
    isConfigured: () => true,
    isDispatchEnabled: () => true,
    async dispatchPayout() {
      dispatchCalls += 1;
      throw new Error('MUST_NOT_DISPATCH');
    },
    async lookupPayoutStatus() {
      return 'NOT_FOUND' as const;
    },
  };

  const nfSummary = await runPayoutDispatchCycle(
    mockWorkerPool as unknown as Parameters<typeof runPayoutDispatchCycle>[0],
    tenantId,
    'worker-s18',
    nfNoIdempAdapter,
    { reclaimExpired: true }
  );
  assert.equal(dispatchCalls, 0);
  assert.deepEqual(nfSummary.ambiguousQuarantinedIds, [poId]);
  assert.ok(lastDeadLetterError.includes(SUBMISSION_UNKNOWN_MARKER));

  // 1b. P1-06: Pre-dispatch DB re-read rejects dispatch when remaining_ms < dispatchTimeoutMs + lookupTimeoutMs + 5_000
  let headroomDispatchCalls = 0;
  let claimedOnce = false;
  const freshRow = { ...reclaimedRow, attempts: 1 };
  const headroomPool = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql.includes('SELECT claim_owner,') && sql.includes('remaining_ms')) {
            return {
              rows: [
                {
                  claim_owner: 'worker-s18',
                  claim_generation: 2,
                  lease_expires_at: new Date(Date.now() + 10_000),
                  remaining_ms: '10000', // < 5_000 + 5_000 + 5_000 = 15_000 required
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('UPDATE atithi_v14.payout_outbox') && sql.includes("status = 'DISPATCHING'") && sql.includes('RETURNING')) {
            if (!claimedOnce) {
              claimedOnce = true;
              return { rows: [freshRow], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query() {
      return { rows: [] };
    },
    async end() {},
  };
  const headroomSummary = await runPayoutDispatchCycle(
    headroomPool as unknown as Parameters<typeof runPayoutDispatchCycle>[0],
    tenantId,
    'worker-s18',
    {
      name: 'HEADROOM_STUB',
      isConfigured: () => true,
      isDispatchEnabled: () => true,
      supportsProviderIdempotency: true,
      async dispatchPayout() {
        headroomDispatchCalls += 1;
        return { status: 'SUCCEEDED' as const, providerUtr: 'HDFC261226HDR01' };
      },
    },
    { reclaimExpired: false, dispatchTimeoutMs: 5_000, lookupTimeoutMs: 5_000 }
  );
  assert.equal(headroomDispatchCalls, 0);
  assert.deepEqual(headroomSummary.staleRejectedIds, [poId]);

  // 2. P1-04 & P1-05: Omitted amountPaise on payout.failed / payout.reversed -> IGNORED;
  //    two distinct payout.reversed webhooks on ₹5,000 -> first succeeds, second REVERSAL_EXCEEDS_DISBURSED
  const events = new Map<string, { fp: string; status: string }>();
  const reversals = new Map<string, number>();
  let usedForUpdate = false;
  const mockWebhookPool = {
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          if (sql.includes('INSERT INTO atithi_v14.webhook_events')) {
            const eventId = String(params?.[1]);
            const fp = String(params?.[2]);
            if (events.has(eventId)) return { rows: [], rowCount: 0 };
            events.set(eventId, { fp, status: 'RECEIVED' });
            return { rows: [{ provider_event_id: eventId }], rowCount: 1 };
          }
          if (sql.includes('UPDATE atithi_v14.webhook_events')) {
            const eventId = String(params?.[1]);
            const status = sql.includes("'IGNORED'") ? 'IGNORED' : 'PROCESSED';
            const rec = events.get(eventId);
            if (rec) rec.status = status;
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes('FROM atithi_v14.payout_outbox') && sql.includes('FOR UPDATE')) {
            usedForUpdate = true;
            return { rows: [{ status: 'SUCCEEDED', amount_paise: '500000' }], rowCount: 1 };
          }
          if (sql.includes('COALESCE(SUM(amount_paise), 0)') && sql.includes('FROM atithi_v14.payout_reversals')) {
            const sum = Array.from(reversals.values()).reduce((a, b) => a + b, 0);
            return { rows: [{ existing_sum: String(sum) }], rowCount: 1 };
          }
          if (sql.includes('INSERT INTO atithi_v14.payout_reversals')) {
            const eventId = String(params?.[3]);
            const amt = Number(params?.[4]);
            if (reversals.has(eventId)) return { rows: [], rowCount: 0 };
            reversals.set(eventId, amt);
            return { rows: [{ id: String(params?.[1]) }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query() {
      return { rows: [] };
    },
    async end() {},
  };

  const failNoAmt = await processRazorpayWebhookEvent(
    mockWebhookPool as unknown as Parameters<typeof processRazorpayWebhookEvent>[0],
    {
      tenantId,
      eventId: 'evt_fail_noamt',
      eventType: 'payout.failed',
      rawBody: Buffer.from('{"event":"payout.failed"}'),
      payoutId: poId,
    }
  );
  assert.equal(failNoAmt.status, 'IGNORED');
  assert.equal(failNoAmt.reason, 'AMOUNT_MISSING_OR_MISMATCH');

  const revNoAmt = await processRazorpayWebhookEvent(
    mockWebhookPool as unknown as Parameters<typeof processRazorpayWebhookEvent>[0],
    {
      tenantId,
      eventId: 'evt_rev_noamt',
      eventType: 'payout.reversed',
      rawBody: Buffer.from('{"event":"payout.reversed"}'),
      payoutId: poId,
    }
  );
  assert.equal(revNoAmt.status, 'IGNORED');
  assert.equal(revNoAmt.reason, 'AMOUNT_MISSING_OR_MISMATCH');

  // P1-04 (V14.26.4): Unsupported payout.* event (payout.queued) -> IGNORED (UNSUPPORTED_EVENT_TYPE)
  const queuedEv = await processRazorpayWebhookEvent(
    mockWebhookPool as unknown as Parameters<typeof processRazorpayWebhookEvent>[0],
    {
      tenantId,
      eventId: 'evt_payout_queued',
      eventType: 'payout.queued',
      rawBody: Buffer.from('{"event":"payout.queued","id":"evt_payout_queued"}'),
      payoutId: poId,
      amountPaise: 500_000,
    }
  );
  assert.equal(queuedEv.accepted, true);
  assert.equal(queuedEv.status, 'IGNORED');
  assert.equal(queuedEv.payoutReconciled, false);
  assert.equal(queuedEv.reason, 'UNSUPPORTED_EVENT_TYPE');
  assert.equal(events.get('evt_payout_queued')?.status, 'IGNORED');

  // P1-05 (V14.26.4): Partial payout.reversed before any reversal -> IGNORED (PARTIAL_REVERSAL_UNSUPPORTED)
  const partialRev = await processRazorpayWebhookEvent(
    mockWebhookPool as unknown as Parameters<typeof processRazorpayWebhookEvent>[0],
    {
      tenantId,
      eventId: 'evt_rev_partial',
      eventType: 'payout.reversed',
      rawBody: Buffer.from('{"event":"payout.reversed","id":"evt_rev_partial"}'),
      payoutId: poId,
      amountPaise: 200_000,
    }
  );
  assert.equal(partialRev.status, 'IGNORED');
  assert.equal(partialRev.payoutReconciled, false);
  assert.equal(partialRev.reason, 'PARTIAL_REVERSAL_UNSUPPORTED');
  assert.equal(reversals.size, 0);

  const rev1 = await processRazorpayWebhookEvent(
    mockWebhookPool as unknown as Parameters<typeof processRazorpayWebhookEvent>[0],
    {
      tenantId,
      eventId: 'evt_rev_1',
      eventType: 'payout.reversed',
      rawBody: Buffer.from('{"event":"payout.reversed","id":"evt_rev_1"}'),
      payoutId: poId,
      amountPaise: 500_000,
    }
  );
  assert.equal(usedForUpdate, true);
  assert.equal(rev1.status, 'PROCESSED');
  assert.equal(rev1.payoutReconciled, true);

  const rev2 = await processRazorpayWebhookEvent(
    mockWebhookPool as unknown as Parameters<typeof processRazorpayWebhookEvent>[0],
    {
      tenantId,
      eventId: 'evt_rev_2',
      eventType: 'payout.reversed',
      rawBody: Buffer.from('{"event":"payout.reversed","id":"evt_rev_2"}'),
      payoutId: poId,
      amountPaise: 500_000,
    }
  );
  assert.equal(rev2.status, 'IGNORED');
  assert.equal(rev2.payoutReconciled, false);
  assert.equal(rev2.reason, 'REVERSAL_EXCEEDS_DISBURSED');
  assert.equal(Array.from(reversals.values()).reduce((a, b) => a + b, 0), 500_000);

  // 3. P1-08 (V14.26.4): Verify migration 003 uses MAX() over regexp_matches(..., 'g'), LEAST cap, and NOT EXISTS overlap guard
  const migSql = fs.readFileSync(path.join(process.cwd(), 'db/migrations/003_v14_26_reversals.sql'), 'utf8');
  assert.ok(migSql.includes(String.raw`\[REVERSED_PAISE:[0-9]+\]`));
  assert.ok(migSql.includes("'legacy_backfill_' || po.id::text"));
  assert.ok(migSql.includes("regexp_matches(po.last_error, '\\[REVERSED_PAISE:([0-9]+)\\]', 'g')"));
  assert.ok(migSql.includes('MAX(m[1]::numeric)'));
  assert.ok(migSql.includes('LEAST(parsed.max_reversed_paise, po.amount_paise::numeric)::bigint'));
  assert.ok(migSql.includes('AND NOT EXISTS ('));
  assert.ok(migSql.includes('r.tenant_id = po.tenant_id'));
  assert.ok(migSql.includes('r.payout_id = po.id'));
  assert.ok(migSql.includes('ON CONFLICT (tenant_id, provider_event_id) DO NOTHING'));
});

test('[S-19] V14.29: All 15 /api/v1 routes (P0-01..P0-03, P1-01..P1-08, P1-12, P2-04)', async () => {
  const sessionSecret = 'sess_s19_engine_secret_at_least_32_chars_ok';
  const productSessionSecret = 'prod_s19_isolated_secret_at_least_32_chars!';
  const qrSigningSecret = 'qr_s19_product_api_secret_at_least_32_chars';

  // P0-03: fail closed in production without PostgreSQL / distinct PRODUCT_SESSION_SECRET
  assert.throws(
    () =>
      createProductApiContext({
        nodeEnv: 'production',
        productSessionSecret: 'x'.repeat(40),
        engineSessionSecret: sessionSecret,
      }),
    /DATABASE_URL_REQUIRED_IN_PRODUCTION/
  );
  assert.throws(
    () =>
      createAtithiOpsServer({
        nodeEnv: 'production',
        sessionSecret,
        qrSigningSecret,
        databaseUrl: 'postgres://user:pass@127.0.0.1:5432/atithi_test',
      }),
    /PRODUCT_SESSION_SECRET_REQUIRED_IN_PRODUCTION/
  );
  assert.throws(
    () =>
      createAtithiOpsServer({
        nodeEnv: 'production',
        sessionSecret,
        productSessionSecret: sessionSecret,
        qrSigningSecret,
        databaseUrl: 'postgres://user:pass@127.0.0.1:5432/atithi_test',
      }),
    /PRODUCT_SESSION_SECRET_MUST_DIFFER_FROM_SESSION_SECRET/
  );

  // Distinct per-user synthetic test credentials (never a shared passcode)
  const passwords = {
    buyerA: 'BuyerA-TestPass!91',
    agencyA: 'AgencyA-TestPass!92',
    workerA1: 'WorkerA1-TestPass!93',
    workerA2: 'WorkerA2-TestPass!94',
    adminA: 'AdminA-TestPass!95',
    buyerB: 'BuyerB-TestPass!96',
  };
  const productDevPasswordMap: Record<string, string> = {
    'buyer@grandpalace.demo': passwords.buyerA,
    'agency@deccancrew.demo': passwords.agencyA,
    'worker@deccancrew.demo': passwords.workerA1,
    'worker2@deccancrew.demo': passwords.workerA2,
    'admin@atithiops.demo': passwords.adminA,
    'buyer@royalcourt.demo': passwords.buyerB,
  };

  const server = createAtithiOpsServer({
    sessionSecret,
    productSessionSecret,
    qrSigningSecret,
    productDevPasswordMap,
    nodeEnv: 'test',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const login = async (email: string, password: string, role?: string) => {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(role ? { email, role, password } : { email, password }),
    });
    const body = (await res.json()) as {
      token?: string;
      error?: string;
      persistenceMode?: string;
      user?: { sub: string; tenantId: string; role: string; displayName: string; propertyId: string | null };
    };
    return { status: res.status, headers: res.headers, body };
  };

  try {
    // P0-01: wrong password & cross-account password rejected (401)
    const badLogin = await login('buyer@grandpalace.demo', 'wrong-password-123');
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.body.error, 'INVALID_CREDENTIALS');

    const crossPw = await login('agency@deccancrew.demo', passwords.buyerA);
    assert.equal(crossPw.status, 401);
    assert.equal(crossPw.body.error, 'INVALID_CREDENTIALS');

    // Per-user salted scrypt login succeeds for all test roles
    const buyerA = await login('buyer@grandpalace.demo', passwords.buyerA, 'BUYER');
    const agencyA = await login('agency@deccancrew.demo', passwords.agencyA, 'AGENCY');
    const workerA1 = await login('worker@deccancrew.demo', passwords.workerA1, 'WORKER');
    const workerA2 = await login('worker2@deccancrew.demo', passwords.workerA2, 'WORKER');
    const adminA = await login('admin@atithiops.demo', passwords.adminA, 'ADMIN');
    const buyerB = await login('buyer@royalcourt.demo', passwords.buyerB, 'BUYER');

    for (const r of [buyerA, agencyA, workerA1, workerA2, adminA, buyerB]) {
      assert.equal(r.status, 200);
      assert.ok(r.body.token);
      assert.equal(r.body.persistenceMode, 'memory');
    }

    // P0-02: audience-isolated token claims (2-part payloadB64.sigB64 format)
    const payloadJson = JSON.parse(
      Buffer.from(buyerA.body.token!.split('.')[0], 'base64url').toString('utf8')
    ) as { iat: number; exp: number; typ: string; aud: string; jti: string };
    assert.equal(payloadJson.typ, PRODUCT_TOKEN_TYPE);
    assert.equal(payloadJson.aud, PRODUCT_TOKEN_AUDIENCE);
    assert.match(payloadJson.jti, /^[0-9a-f-]{36}$/i);
    assert.ok(payloadJson.exp - payloadJson.iat <= 8 * 3600);

    const authHeader = (tok: string) => ({
      'content-type': 'application/json',
      authorization: `Bearer ${tok}`,
    });

    // P0-03: legacy stateless tokens fail closed (401); durable product-v1 tokens enforce ADMIN RBAC on /api/payouts/claim
    const nowSecS19 = Math.floor(Date.now() / 1000);
    const { signSessionToken: signLegacyS19 } = await import('./auth');
    const legacyAdminS19 = signLegacyS19(
      { sub: 'usr_admin', tenantId: DEV_USER_IDS.adminA, role: 'ADMIN', iat: nowSecS19, exp: nowSecS19 + 300 },
      sessionSecret
    );
    const legacyAttempt = await fetch(`${base}/api/payouts/claim`, {
      method: 'POST',
      headers: authHeader(legacyAdminS19),
      body: JSON.stringify({ workerId: 's19-probe' }),
    });
    assert.equal(legacyAttempt.status, 401);

    const buyerForbiddenAttempt = await fetch(`${base}/api/payouts/claim`, {
      method: 'POST',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ workerId: 's19-probe' }),
    });
    assert.equal(buyerForbiddenAttempt.status, 403);

    const adminAuthAcceptedAttempt = await fetch(`${base}/api/payouts/claim`, {
      method: 'POST',
      headers: authHeader(adminA.body.token!),
      body: JSON.stringify({ workerId: 's19-probe' }),
    });
    assert.notEqual(adminAuthAcceptedAttempt.status, 401);
    assert.notEqual(adminAuthAcceptedAttempt.status, 403);

    // 3. GET /api/v1/me
    const meRes = await fetch(`${base}/api/v1/me`, { headers: authHeader(buyerA.body.token!) });
    assert.equal(meRes.status, 200);
    const me = (await meRes.json()) as {
      sub: string;
      tenantId: string;
      role: string;
      displayName: string;
      propertyId: string | null;
    };
    assert.equal(me.sub, DEV_USER_IDS.buyerA);
    assert.equal(me.role, 'BUYER');
    assert.equal(me.tenantId, '11111111-1111-4111-8111-111111111111');
    assert.equal(me.propertyId, DEV_PROPERTY_A);
    assert.ok(me.displayName.length > 0);

    // P2-04: malformed path param -> 400 MALFORMED_ID
    const malformedRes = await fetch(`${base}/api/v1/bookings/%E0%A4%A`, {
      headers: authHeader(buyerA.body.token!),
    });
    assert.equal(malformedRes.status, 400);
    assert.equal(((await malformedRes.json()) as { error: string }).error, 'MALFORMED_ID');

    // 5. POST /api/v1/bookings — P1-08 idempotency + RBAC (active shift window for CHECK_IN/CHECK_OUT)
    const startIso = new Date(Date.now() - 30 * 60_000).toISOString();
    const endIso = new Date(Date.now() + 4 * 3600_000).toISOString();
    const bookingPayload = {
      title: 'Sunset Terrace Reception',
      roleCode: 'BANQUET_SERVER',
      headcount: 6,
      startsAt: startIso,
      endsAt: endIso,
      propertyId: DEV_PROPERTY_A,
    };

    const noIdem = await fetch(`${base}/api/v1/bookings`, {
      method: 'POST',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify(bookingPayload),
    });
    assert.equal(noIdem.status, 400);

    const workerCreate = await fetch(`${base}/api/v1/bookings`, {
      method: 'POST',
      headers: { ...authHeader(workerA1.body.token!), 'idempotency-key': 'idem-worker-nope' },
      body: JSON.stringify(bookingPayload),
    });
    assert.equal(workerCreate.status, 403);

    const createdRes = await fetch(`${base}/api/v1/bookings`, {
      method: 'POST',
      headers: { ...authHeader(buyerA.body.token!), 'idempotency-key': 'idem-s19-001' },
      body: JSON.stringify(bookingPayload),
    });
    assert.equal(createdRes.status, 201);
    const created = (await createdRes.json()) as {
      booking: { id: string; status: string; rowVersion: number };
      idempotentReplay: boolean;
    };
    assert.equal(created.booking.status, 'OPEN');
    assert.equal(created.booking.rowVersion, 1);
    assert.equal(created.idempotentReplay, false);
    const bookingId = created.booking.id;

    const replayRes = await fetch(`${base}/api/v1/bookings`, {
      method: 'POST',
      headers: { ...authHeader(buyerA.body.token!), 'idempotency-key': 'idem-s19-001' },
      body: JSON.stringify(bookingPayload),
    });
    assert.equal(replayRes.status, 200);
    const replay = (await replayRes.json()) as { booking: { id: string }; idempotentReplay: boolean };
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.booking.id, bookingId);

    const conflictRes = await fetch(`${base}/api/v1/bookings`, {
      method: 'POST',
      headers: { ...authHeader(buyerA.body.token!), 'idempotency-key': 'idem-s19-001' },
      body: JSON.stringify({ ...bookingPayload, headcount: 10 }),
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(((await conflictRes.json()) as { error: string }).error, 'IDEMPOTENCY_CONFLICT');

    // 4. GET /api/v1/bookings — pagination
    const listPage1 = await fetch(`${base}/api/v1/bookings?limit=1`, {
      headers: authHeader(buyerA.body.token!),
    });
    assert.equal(listPage1.status, 200);
    const page1 = (await listPage1.json()) as { items: unknown[]; nextCursor: string | null; total: number };
    assert.equal(page1.items.length, 1);
    assert.ok(page1.total >= 2);
    assert.ok(page1.nextCursor);

    // 6. GET /api/v1/bookings/:id — cross-tenant isolation (Tenant B -> 404)
    const crossTenantGet = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
      headers: authHeader(buyerB.body.token!),
    });
    assert.equal(crossTenantGet.status, 404);

    // 7. PATCH /api/v1/bookings/:id — P1-02 required expectedVersion, CAS STALE_VERSION & P1-04 preconditions
    const missingVersionPatch = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
      method: 'PATCH',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ status: 'CANCELLED' }),
    });
    assert.equal(missingVersionPatch.status, 400);
    assert.equal(((await missingVersionPatch.json()) as { error: string }).error, 'EXPECTED_VERSION_REQUIRED');

    const staleVersion = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
      method: 'PATCH',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ status: 'CANCELLED', expectedVersion: 99 }),
    });
    assert.equal(staleVersion.status, 409);
    assert.equal(((await staleVersion.json()) as { error: string }).error, 'STALE_VERSION');

    const badTransition = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
      method: 'PATCH',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ status: 'CLOSED', expectedVersion: 1 }),
    });
    assert.equal(badTransition.status, 409);
    assert.equal(((await badTransition.json()) as { error: string }).error, 'INVALID_STATE_TRANSITION');

    const missingPrecond = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
      method: 'PATCH',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ status: 'ALLOCATED', expectedVersion: 1 }),
    });
    assert.equal(missingPrecond.status, 409);
    assert.equal(((await missingPrecond.json()) as { error: string }).error, 'PRECONDITION_FAILED');

    // 8. PUT /api/v1/bookings/:id/assignments — P1-02 required expectedVersion & P1-03 non-destructive seat assignment
    const missingVersionAssign = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
      method: 'PUT',
      headers: authHeader(agencyA.body.token!),
      body: JSON.stringify({
        assignments: [{ seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 }],
      }),
    });
    assert.equal(missingVersionAssign.status, 400);
    assert.equal(((await missingVersionAssign.json()) as { error: string }).error, 'EXPECTED_VERSION_REQUIRED');

    const assignRes = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
      method: 'PUT',
      headers: authHeader(agencyA.body.token!),
      body: JSON.stringify({
        expectedVersion: 1,
        assignments: [{ seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 }],
      }),
    });
    assert.equal(assignRes.status, 200);
    const assigned = (await assignRes.json()) as {
      booking: { status: string; rowVersion: number };
      assignments: Array<{ id: string; seatNo: number; workerId: string; status: string; rowVersion: number }>;
    };
    assert.equal(assigned.booking.status, 'ALLOCATED');
    assert.equal(assigned.assignments.length, 1);
    const assignmentId = assigned.assignments[0].id;
    const bookingVersionAfterAssign = assigned.booking.rowVersion;

    // P1-01: object-level authz — assigned workerA1 sees booking (no reports), unassigned workerA2 gets 403
    const worker1Get = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
      headers: authHeader(workerA1.body.token!),
    });
    assert.equal(worker1Get.status, 200);
    const worker1Detail = (await worker1Get.json()) as { reports: unknown[] };
    assert.equal(worker1Detail.reports.length, 0);

    const worker2Get = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
      headers: authHeader(workerA2.body.token!),
    });
    assert.equal(worker2Get.status, 403);

    const worker2List = (await (
      await fetch(`${base}/api/v1/bookings`, { headers: authHeader(workerA2.body.token!) })
    ).json()) as { items: Array<{ id: string }> };
    assert.equal(worker2List.items.some((b) => b.id === bookingId), false);

    const worker2Dispute = await fetch(`${base}/api/v1/bookings/${bookingId}/disputes`, {
      method: 'POST',
      headers: authHeader(workerA2.body.token!),
      body: JSON.stringify({ evidenceNote: 'Unassigned worker should be denied' }),
    });
    assert.equal(worker2Dispute.status, 403);

    // 9. PATCH /api/v1/assignments/:id — P1-02 mandatory expectedVersion, workerA2 denied (403), workerA1 accepts (200)
    const missingAssignPatchVer = await fetch(`${base}/api/v1/assignments/${assignmentId}`, {
      method: 'PATCH',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({ status: 'ACCEPTED' }),
    });
    assert.equal(missingAssignPatchVer.status, 400);
    assert.equal(((await missingAssignPatchVer.json()) as { error: string }).error, 'EXPECTED_VERSION_REQUIRED');

    const worker2Accept = await fetch(`${base}/api/v1/assignments/${assignmentId}`, {
      method: 'PATCH',
      headers: authHeader(workerA2.body.token!),
      body: JSON.stringify({ status: 'ACCEPTED', expectedVersion: assigned.assignments[0].rowVersion }),
    });
    assert.equal(worker2Accept.status, 403);

    const acceptRes = await fetch(`${base}/api/v1/assignments/${assignmentId}`, {
      method: 'PATCH',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({ status: 'ACCEPTED', expectedVersion: assigned.assignments[0].rowVersion }),
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(((await acceptRes.json()) as { assignment: { status: string } }).assignment.status, 'ACCEPTED');

    // 10 & 11. P1-05: purpose-bound QR & strict CHECK_IN -> CHECK_OUT sequence
    const outQrEarly = (await (
      await fetch(`${base}/api/v1/assignments/${assignmentId}/gate-token`, {
        method: 'POST',
        headers: authHeader(buyerA.body.token!),
        body: JSON.stringify({ purpose: 'CHECK_OUT', ttlMs: 60_000 }),
      })
    ).json()) as { token: string; purpose: string };
    assert.equal(outQrEarly.purpose, 'CHECK_OUT');

    const earlyCheckout = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
      method: 'POST',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({ token: outQrEarly.token, action: 'CHECK_OUT' }),
    });
    assert.equal(earlyCheckout.status, 409);
    assert.equal(((await earlyCheckout.json()) as { error: string }).error, 'INVALID_CLOCK_SEQUENCE');

    const inQrRes = await fetch(`${base}/api/v1/assignments/${assignmentId}/gate-token`, {
      method: 'POST',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ purpose: 'CHECK_IN', ttlMs: 60_000 }),
    });
    assert.equal(inQrRes.status, 200);
    const inQr = (await inQrRes.json()) as { token: string; jti: string; purpose: string };
    assert.ok(inQr.token.startsWith('v3.'));
    assert.equal(inQr.purpose, 'CHECK_IN');

    // Wrong action for purpose -> 409 QR_PURPOSE_MISMATCH
    const mismatchClock = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
      method: 'POST',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({ token: inQr.token, action: 'CHECK_OUT' }),
    });
    assert.equal(mismatchClock.status, 409);
    assert.equal(((await mismatchClock.json()) as { error: string }).error, 'QR_PURPOSE_MISMATCH');

    // Valid CHECK_IN -> 200 (ALLOCATED -> IN_PROGRESS)
    const clockIn = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
      method: 'POST',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({ token: inQr.token, action: 'CHECK_IN' }),
    });
    assert.equal(clockIn.status, 200);
    const clockInBody = (await clockIn.json()) as {
      assignment: { checkedInAt: string | null; checkedOutAt: string | null };
      booking: { status: string; rowVersion: number };
    };
    assert.ok(clockInBody.assignment.checkedInAt);
    assert.equal(clockInBody.assignment.checkedOutAt, null);
    assert.equal(clockInBody.booking.status, 'IN_PROGRESS');

    // Replay same CHECK_IN QR -> 409 QR_ALREADY_USED
    const clockReplay = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
      method: 'POST',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({ token: inQr.token, action: 'CHECK_IN' }),
    });
    assert.equal(clockReplay.status, 409);
    assert.equal(((await clockReplay.json()) as { error: string }).error, 'QR_ALREADY_USED');

    // Valid CHECK_OUT with fresh CHECK_OUT QR -> 200
    const outQr = (await (
      await fetch(`${base}/api/v1/assignments/${assignmentId}/gate-token`, {
        method: 'POST',
        headers: authHeader(buyerA.body.token!),
        body: JSON.stringify({ purpose: 'CHECK_OUT', ttlMs: 60_000 }),
      })
    ).json()) as { token: string };
    const clockOut = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
      method: 'POST',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({ token: outQr.token, action: 'CHECK_OUT' }),
    });
    assert.equal(clockOut.status, 200);
    assert.ok(
      ((await clockOut.json()) as { assignment: { checkedOutAt: string | null } }).assignment.checkedOutAt
    );

    // P1-05: future shift outside CHECK_IN window (-2h .. endsAt+1h) -> 409 OUTSIDE_ATTENDANCE_WINDOW
    const futureBookRes = await fetch(`${base}/api/v1/bookings`, {
      method: 'POST',
      headers: { ...authHeader(buyerA.body.token!), 'idempotency-key': 'idem-s19-future-win' },
      body: JSON.stringify({
        ...bookingPayload,
        title: 'Future Shift Window Test',
        startsAt: new Date(Date.now() + 5 * 3600_000).toISOString(),
        endsAt: new Date(Date.now() + 9 * 3600_000).toISOString(),
      }),
    });
    assert.equal(futureBookRes.status, 201);
    const futureBookId = ((await futureBookRes.json()) as { booking: { id: string } }).booking.id;
    const futureAssignRes = await fetch(`${base}/api/v1/bookings/${futureBookId}/assignments`, {
      method: 'PUT',
      headers: authHeader(agencyA.body.token!),
      body: JSON.stringify({
        expectedVersion: 1,
        assignments: [{ seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 }],
      }),
    });
    assert.equal(futureAssignRes.status, 200);
    const futureAsg = ((await futureAssignRes.json()) as {
      assignments: Array<{ id: string; rowVersion: number }>;
    }).assignments[0];
    const futureAcceptRes = await fetch(`${base}/api/v1/assignments/${futureAsg.id}`, {
      method: 'PATCH',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({ status: 'ACCEPTED', expectedVersion: futureAsg.rowVersion }),
    });
    assert.equal(futureAcceptRes.status, 200);
    const futureInQr = (await (
      await fetch(`${base}/api/v1/assignments/${futureAsg.id}/gate-token`, {
        method: 'POST',
        headers: authHeader(buyerA.body.token!),
        body: JSON.stringify({ purpose: 'CHECK_IN', ttlMs: 60_000 }),
      })
    ).json()) as { token: string };
    const outsideWindowClock = await fetch(`${base}/api/v1/assignments/${futureAsg.id}/clock`, {
      method: 'POST',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({ token: futureInQr.token, action: 'CHECK_IN' }),
    });
    assert.equal(outsideWindowClock.status, 409);
    assert.equal(
      ((await outsideWindowClock.json()) as { error: string }).error,
      'OUTSIDE_ATTENDANCE_WINDOW'
    );

    // P1-03: removing/reassigning a seat with recorded attendance -> 409 ATTENDANCE_RECORDED_LOCKED
    const lockedSwap = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
      method: 'PUT',
      headers: authHeader(agencyA.body.token!),
      body: JSON.stringify({
        expectedVersion: Math.max(bookingVersionAfterAssign, clockInBody.booking.rowVersion),
        assignments: [{ seatNo: 1, workerId: DEV_WORKER_IDS.workerA2 }],
      }),
    });
    assert.equal(lockedSwap.status, 409);
    assert.equal(((await lockedSwap.json()) as { error: string }).error, 'ATTENDANCE_RECORDED_LOCKED');

    // P1-06: add seat 2 (workerA2), submit report rev 1 with verifiedHeadcount = 1, then complete seat 2 -> STALE_REPORT_SNAPSHOT
    const addSeat2Res = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
      method: 'PUT',
      headers: authHeader(agencyA.body.token!),
      body: JSON.stringify({
        expectedVersion: Math.max(bookingVersionAfterAssign, clockInBody.booking.rowVersion),
        assignments: [
          { seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 },
          { seatNo: 2, workerId: DEV_WORKER_IDS.workerA2 },
        ],
      }),
    });
    assert.equal(addSeat2Res.status, 200);
    const seat2Asg = ((await addSeat2Res.json()) as {
      assignments: Array<{ id: string; seatNo: number; rowVersion: number }>;
    }).assignments.find((a) => a.seatNo === 2)!;
    const seat2Accept = await fetch(`${base}/api/v1/assignments/${seat2Asg.id}`, {
      method: 'PATCH',
      headers: authHeader(workerA2.body.token!),
      body: JSON.stringify({ status: 'ACCEPTED', expectedVersion: seat2Asg.rowVersion }),
    });
    assert.equal(seat2Accept.status, 200);

    // 12. P1-06: server-computed verifiedHeadcount ignores spoofed client value
    const reportRes = await fetch(`${base}/api/v1/bookings/${bookingId}/reports`, {
      method: 'POST',
      headers: authHeader(agencyA.body.token!),
      body: JSON.stringify({
        notes: 'All banquet duties completed cleanly.',
        headcountVerified: 99,
        verifiedHeadcount: 99,
      }),
    });
    assert.equal(reportRes.status, 201);
    const reportBody = (await reportRes.json()) as {
      report: {
        id: string;
        status: string;
        verifiedHeadcount: number;
        notes: string | null;
        evidenceFingerprint: string | null;
      };
      booking: { status: string };
    };
    assert.equal(reportBody.report.status, 'SUBMITTED');
    assert.equal(reportBody.report.verifiedHeadcount, 1);
    assert.equal(reportBody.booking.status, 'RECONCILING');
    assert.match(reportBody.report.evidenceFingerprint ?? '', /^[0-9a-f]{64}$/);
    assert.equal((reportBody.report.notes ?? '').includes('[evidence_sha256:'), false);

    // Complete seat 2 attendance after rev 1 was submitted (live count becomes 2)
    const seat2InQr = (await (
      await fetch(`${base}/api/v1/assignments/${seat2Asg.id}/gate-token`, {
        method: 'POST',
        headers: authHeader(buyerA.body.token!),
        body: JSON.stringify({ purpose: 'CHECK_IN', ttlMs: 60_000 }),
      })
    ).json()) as { token: string };
    const seat2In = await fetch(`${base}/api/v1/assignments/${seat2Asg.id}/clock`, {
      method: 'POST',
      headers: authHeader(workerA2.body.token!),
      body: JSON.stringify({ token: seat2InQr.token, action: 'CHECK_IN' }),
    });
    assert.equal(seat2In.status, 200);

    // P1-04: With seat 2 checked IN (no CHECK_OUT yet), approving a fresh matching report -> 409 UNRESOLVED_ATTENDANCE
    const unresolvedRepRes = await fetch(`${base}/api/v1/bookings/${bookingId}/reports`, {
      method: 'POST',
      headers: authHeader(agencyA.body.token!),
      body: JSON.stringify({ notes: 'Submitted while seat 2 still checked in.' }),
    });
    assert.equal(unresolvedRepRes.status, 201);
    const unresolvedRepId = ((await unresolvedRepRes.json()) as { report: { id: string } }).report.id;
    const unresolvedApprove = await fetch(`${base}/api/v1/reports/${unresolvedRepId}`, {
      method: 'PATCH',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ status: 'APPROVED', notes: 'Should block unresolved check-in' }),
    });
    assert.equal(unresolvedApprove.status, 409);
    assert.equal(((await unresolvedApprove.json()) as { error: string }).error, 'UNRESOLVED_ATTENDANCE');

    const seat2OutQr = (await (
      await fetch(`${base}/api/v1/assignments/${seat2Asg.id}/gate-token`, {
        method: 'POST',
        headers: authHeader(buyerA.body.token!),
        body: JSON.stringify({ purpose: 'CHECK_OUT', ttlMs: 60_000 }),
      })
    ).json()) as { token: string };
    const seat2Out = await fetch(`${base}/api/v1/assignments/${seat2Asg.id}/clock`, {
      method: 'POST',
      headers: authHeader(workerA2.body.token!),
      body: JSON.stringify({ token: seat2OutQr.token, action: 'CHECK_OUT' }),
    });
    assert.equal(seat2Out.status, 200);

    // P1-06: approving stale latest rev 2 (verifiedHeadcount=1 while live=2) -> 409 STALE_REPORT_SNAPSHOT
    const staleSnapApprove = await fetch(`${base}/api/v1/reports/${unresolvedRepId}`, {
      method: 'PATCH',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ status: 'APPROVED', notes: 'Stale snapshot attempt' }),
    });
    assert.equal(staleSnapApprove.status, 409);
    assert.equal(((await staleSnapApprove.json()) as { error: string }).error, 'STALE_REPORT_SNAPSHOT');

    // Mint a fresh gate token before closing so we can verify P1-05 BOOKING_TERMINAL clock rejection
    const postCloseQr = (await (
      await fetch(`${base}/api/v1/assignments/${seat2Asg.id}/gate-token`, {
        method: 'POST',
        headers: authHeader(buyerA.body.token!),
        body: JSON.stringify({ purpose: 'CHECK_OUT', ttlMs: 60_000 }),
      })
    ).json()) as { token: string };

    // P1-06: adminA submits rev 2 (verifiedHeadcount = 2) and attempts self-approval -> 403 SELF_APPROVAL_FORBIDDEN
    const adminReportRes = await fetch(`${base}/api/v1/bookings/${bookingId}/reports`, {
      method: 'POST',
      headers: authHeader(adminA.body.token!),
      body: JSON.stringify({ notes: 'Admin reconciliation revision.' }),
    });
    assert.equal(adminReportRes.status, 201);
    const adminReportBody = (await adminReportRes.json()) as { report: { id: string; verifiedHeadcount: number } };
    assert.equal(adminReportBody.report.verifiedHeadcount, 2);
    const adminReportId = adminReportBody.report.id;

    const selfApprove = await fetch(`${base}/api/v1/reports/${adminReportId}`, {
      method: 'PATCH',
      headers: authHeader(adminA.body.token!),
      body: JSON.stringify({ status: 'APPROVED', notes: 'Self-approval attempt' }),
    });
    assert.equal(selfApprove.status, 403);
    assert.equal(((await selfApprove.json()) as { error: string }).error, 'SELF_APPROVAL_FORBIDDEN');

    // 13. PATCH /api/v1/reports/:id — approving superseded rev 1 -> 409 SUPERSEDED_REPORT_REVISION
    const supersededApprove = await fetch(`${base}/api/v1/reports/${reportBody.report.id}`, {
      method: 'PATCH',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ status: 'APPROVED', notes: 'Attempt approving superseded rev 1.' }),
    });
    assert.equal(supersededApprove.status, 409);
    assert.equal(((await supersededApprove.json()) as { error: string }).error, 'SUPERSEDED_REPORT_REVISION');

    // BUYER approves latest rev 2 (RECONCILING -> CLOSED); re-review -> 409 REPORT_ALREADY_APPROVED
    const approveRes = await fetch(`${base}/api/v1/reports/${adminReportId}`, {
      method: 'PATCH',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ status: 'APPROVED', notes: 'Matches gate count.' }),
    });
    assert.equal(approveRes.status, 200);
    const approved = (await approveRes.json()) as {
      report: { status: string; notes: string | null; evidenceFingerprint: string | null };
      booking: { status: string };
    };
    assert.equal(approved.report.status, 'APPROVED');
    assert.equal(approved.booking.status, 'CLOSED');
    assert.match(approved.report.evidenceFingerprint ?? '', /^[0-9a-f]{64}$/);
    assert.equal(approved.report.notes, 'Matches gate count.');

    // P1-05: clocking on CLOSED booking -> 409 BOOKING_TERMINAL
    const terminalClock = await fetch(`${base}/api/v1/assignments/${seat2Asg.id}/clock`, {
      method: 'POST',
      headers: authHeader(workerA2.body.token!),
      body: JSON.stringify({ token: postCloseQr.token, action: 'CHECK_OUT' }),
    });
    assert.equal(terminalClock.status, 409);
    assert.equal(((await terminalClock.json()) as { error: string }).error, 'BOOKING_TERMINAL');

    const reReview = await fetch(`${base}/api/v1/reports/${adminReportId}`, {
      method: 'PATCH',
      headers: authHeader(buyerA.body.token!),
      body: JSON.stringify({ status: 'REVISION_REQUESTED', notes: 'Post-approval mutation attempt' }),
    });
    assert.equal(reReview.status, 409);
    assert.equal(((await reReview.json()) as { error: string }).error, 'REPORT_ALREADY_APPROVED');

    // P1-04: assignment mutation on CLOSED booking -> 409 BOOKING_TERMINAL
    const terminalAssign = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
      method: 'PUT',
      headers: authHeader(agencyA.body.token!),
      body: JSON.stringify({
        expectedVersion: 1,
        assignments: [{ seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 }],
      }),
    });
    assert.equal(terminalAssign.status, 409);
    assert.equal(((await terminalAssign.json()) as { error: string }).error, 'BOOKING_TERMINAL');

    // 14 & 15. P1-07: disputes — workerA1 opens, workerA1 denied PATCH, adminA cannot self-resolve
    const disputeRes = await fetch(`${base}/api/v1/bookings/${bookingId}/disputes`, {
      method: 'POST',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({
        evidenceNote: 'Confirmed continuous service with floor captain.',
      }),
    });
    assert.equal(disputeRes.status, 201);
    const workerDispute = (await disputeRes.json()) as { dispute: { id: string; rowVersion: number } };

    const adminOwnDispute = (await (
      await fetch(`${base}/api/v1/bookings/${bookingId}/disputes`, {
        method: 'POST',
        headers: authHeader(adminA.body.token!),
        body: JSON.stringify({ evidenceNote: 'Admin-opened billing check.' }),
      })
    ).json()) as { dispute: { id: string; rowVersion: number } };

    const selfResolve = await fetch(`${base}/api/v1/disputes/${adminOwnDispute.dispute.id}`, {
      method: 'PATCH',
      headers: authHeader(adminA.body.token!),
      body: JSON.stringify({
        status: 'RESOLVED',
        resolutionNote: 'Self-resolve attempt',
        expectedVersion: adminOwnDispute.dispute.rowVersion,
      }),
    });
    assert.equal(selfResolve.status, 403);
    assert.equal(((await selfResolve.json()) as { error: string }).error, 'SELF_RESOLUTION_FORBIDDEN');

    const workerResolve = await fetch(`${base}/api/v1/disputes/${workerDispute.dispute.id}`, {
      method: 'PATCH',
      headers: authHeader(workerA1.body.token!),
      body: JSON.stringify({
        status: 'RESOLVED',
        resolutionNote: 'Worker self-resolve attempt',
        expectedVersion: workerDispute.dispute.rowVersion,
      }),
    });
    assert.equal(workerResolve.status, 403);

    const missingDisputeVer = await fetch(`${base}/api/v1/disputes/${workerDispute.dispute.id}`, {
      method: 'PATCH',
      headers: authHeader(adminA.body.token!),
      body: JSON.stringify({
        status: 'RESOLVED',
        resolutionNote: 'Missing version attempt',
      }),
    });
    assert.equal(missingDisputeVer.status, 400);
    assert.equal(((await missingDisputeVer.json()) as { error: string }).error, 'EXPECTED_VERSION_REQUIRED');

    const staleDispute = await fetch(`${base}/api/v1/disputes/${workerDispute.dispute.id}`, {
      method: 'PATCH',
      headers: authHeader(adminA.body.token!),
      body: JSON.stringify({
        status: 'RESOLVED',
        resolutionNote: 'Stale version attempt',
        expectedVersion: 99,
      }),
    });
    assert.equal(staleDispute.status, 409);
    assert.equal(((await staleDispute.json()) as { error: string }).error, 'STALE_VERSION');

    const adminResolve = await fetch(`${base}/api/v1/disputes/${workerDispute.dispute.id}`, {
      method: 'PATCH',
      headers: authHeader(adminA.body.token!),
      body: JSON.stringify({
        status: 'RESOLVED',
        resolutionNote: 'Approved INR 150 break adjustment.',
        expectedVersion: workerDispute.dispute.rowVersion,
      }),
    });
    assert.equal(adminResolve.status, 200);
    assert.equal(((await adminResolve.json()) as { dispute: { status: string } }).dispute.status, 'RESOLVED');

    // 2. POST /api/v1/auth/logout — revokes token (subsequent call -> 401 TOKEN_REVOKED)
    const logoutRes = await fetch(`${base}/api/v1/auth/logout`, {
      method: 'POST',
      headers: authHeader(buyerA.body.token!),
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${base}/api/v1/me`, {
      headers: authHeader(buyerA.body.token!),
    });
    assert.equal(afterLogout.status, 401);
    assert.equal(((await afterLogout.json()) as { error: string }).error, 'TOKEN_REVOKED');

    // P1-15: duplicate active email + password across multiple tenants -> 409 TENANT_SELECTION_REQUIRED
    const sharedPw = 'SharedTenant!Pass99';
    const sharedEmail = 'shared-ops@multi.demo';
    const multiRepo = createInMemoryProductRepository({
      seedUsers: [
        {
          tenantId: DEV_TENANT_A,
          id: DEV_USER_IDS.adminA,
          email: sharedEmail,
          role: 'ADMIN',
          displayName: 'Multi Admin A',
          propertyId: null,
          passwordHash: hashPassword(sharedPw),
        },
        {
          tenantId: DEV_TENANT_B,
          id: DEV_USER_IDS.adminB,
          email: sharedEmail,
          role: 'ADMIN',
          displayName: 'Multi Admin B',
          propertyId: null,
          passwordHash: hashPassword(sharedPw),
        },
      ],
    });
    const multiServer = createAtithiOpsServer({
      sessionSecret,
      productSessionSecret,
      qrSigningSecret,
      productRepository: multiRepo,
      nodeEnv: 'test',
    });
    await new Promise<void>((resolve) => multiServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const multiBase = `http://127.0.0.1:${(multiServer.address() as AddressInfo).port}`;
      const ambigRes = await fetch(`${multiBase}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: sharedEmail, password: sharedPw }),
      });
      assert.equal(ambigRes.status, 409);
      assert.equal(((await ambigRes.json()) as { error: string }).error, 'TENANT_SELECTION_REQUIRED');

      const scopedRes = await fetch(`${multiBase}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: sharedEmail, password: sharedPw, tenantId: DEV_TENANT_B }),
      });
      assert.equal(scopedRes.status, 200);
      const scopedBody = (await scopedRes.json()) as { user: { tenantId: string } };
      assert.equal(scopedBody.user.tenantId, DEV_TENANT_B);
    } finally {
      await new Promise<void>((resolve) => multiServer.close(() => resolve()));
    }

    // P1-03 & P1-04/P1-06: non-ADMIN AGENCY cannot assign another agency's worker; CLOSED rejects stale evidence fingerprint
    const rivalAgencyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa999';
    const ownerRepo = createInMemoryProductRepository({
      seedUsers: [
        {
          tenantId: DEV_TENANT_A,
          id: rivalAgencyId,
          email: 'rival-agency@deccan.demo',
          role: 'AGENCY',
          displayName: 'Rival Agency',
          propertyId: null,
          passwordHash: hashPassword('RivalAgency!Pass1'),
        },
        {
          tenantId: DEV_TENANT_A,
          id: DEV_USER_IDS.agencyA,
          email: 'owner-agency@deccan.demo',
          role: 'AGENCY',
          displayName: 'Owner Agency',
          propertyId: null,
          passwordHash: hashPassword('OwnerAgency!Pass1'),
        },
        {
          tenantId: DEV_TENANT_A,
          id: DEV_USER_IDS.adminA,
          email: 'ops-admin@deccan.demo',
          role: 'ADMIN',
          displayName: 'Ops Admin',
          propertyId: null,
          passwordHash: hashPassword('OpsAdmin!Pass1'),
        },
        {
          tenantId: DEV_TENANT_A,
          id: DEV_USER_IDS.buyerA,
          email: 'ops-buyer@deccan.demo',
          role: 'BUYER',
          displayName: 'Ops Buyer',
          propertyId: DEV_PROPERTY_A,
          passwordHash: hashPassword('OpsBuyer!Pass1'),
        },
      ],
    });
    const ownBookId = crypto.randomUUID();
    await ownerRepo.createBooking({
      tenantId: DEV_TENANT_A,
      actorId: DEV_USER_IDS.buyerA,
      idempotencyKey: 'idem-owner-guard-01',
      requestFingerprint: 'fp-owner-guard-01',
      booking: {
        id: ownBookId,
        tenantId: DEV_TENANT_A,
        buyerUserId: DEV_USER_IDS.buyerA,
        agencyTenantId: null,
        propertyId: DEV_PROPERTY_A,
        title: 'Ownership & Fingerprint Guard Shift',
        roleCode: 'BANQUET_SERVER',
        headcount: 2,
        startsAt: new Date(Date.now() - 30 * 60_000).toISOString(),
        endsAt: new Date(Date.now() + 4 * 3600_000).toISOString(),
        status: 'OPEN',
        rowVersion: 1,
        createdAt: new Date().toISOString(),
      },
    });
    await assert.rejects(
      () =>
        ownerRepo.replaceBookingAssignmentsAtomic({
          tenantId: DEV_TENANT_A,
          bookingId: ownBookId,
          actorId: rivalAgencyId,
          actorRole: 'AGENCY',
          expectedVersion: 1,
          seats: [{ seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 }],
        }),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        'code' in err &&
        (err as { status: number; code: string }).status === 403 &&
        (err as { status: number; code: string }).code === 'FORBIDDEN'
    );
    const adminAssigned = await ownerRepo.replaceBookingAssignmentsAtomic({
      tenantId: DEV_TENANT_A,
      bookingId: ownBookId,
      actorId: DEV_USER_IDS.adminA,
      actorRole: 'ADMIN',
      expectedVersion: 1,
      seats: [{ seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 }],
    });
    assert.equal(adminAssigned.assignments.length, 1);

    // P1-01: Rival AGENCY cannot overwrite booking containing another agency's assignment (even with empty roster)
    await assert.rejects(
      () =>
        ownerRepo.replaceBookingAssignmentsAtomic({
          tenantId: DEV_TENANT_A,
          bookingId: ownBookId,
          actorId: rivalAgencyId,
          actorRole: 'AGENCY',
          expectedVersion: adminAssigned.booking.rowVersion,
          seats: [],
        }),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        'code' in err &&
        (err as { status: number; code: string }).status === 403 &&
        (err as { status: number; code: string }).code === 'FORBIDDEN'
    );

    // P1-01: Rival AGENCY cannot PATCH status of an assignment owned by another agency
    await assert.rejects(
      () =>
        ownerRepo.updateAssignmentStatus({
          tenantId: DEV_TENANT_A,
          assignmentId: adminAssigned.assignments[0].id,
          actor: {
            sub: rivalAgencyId,
            tenantId: DEV_TENANT_A,
            role: 'AGENCY',
            aud: PRODUCT_TOKEN_AUDIENCE,
            typ: PRODUCT_TOKEN_TYPE,
            jti: crypto.randomUUID(),
            iat: Math.floor(Date.now() / 1000),
            exp: Math.floor(Date.now() / 1000) + 3600,
          },
          nextStatus: 'DECLINED',
          expectedVersion: adminAssigned.assignments[0].rowVersion,
        }),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        'code' in err &&
        (err as { status: number; code: string }).status === 403 &&
        (err as { status: number; code: string }).code === 'FORBIDDEN'
    );

    // P1-01: Rival AGENCY cannot clock attendance for an assignment owned by another agency
    await assert.rejects(
      () =>
        ownerRepo.consumeQrGrantAndClock({
          tenantId: DEV_TENANT_A,
          assignmentId: adminAssigned.assignments[0].id,
          jti: crypto.randomUUID(),
          purpose: 'CHECK_IN',
          actor: {
            sub: rivalAgencyId,
            tenantId: DEV_TENANT_A,
            role: 'AGENCY',
            aud: PRODUCT_TOKEN_AUDIENCE,
            typ: PRODUCT_TOKEN_TYPE,
            jti: crypto.randomUUID(),
            iat: Math.floor(Date.now() / 1000),
            exp: Math.floor(Date.now() / 1000) + 3600,
          },
          nowIso: new Date().toISOString(),
        }),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        'code' in err &&
        (err as { status: number; code: string }).status === 403 &&
        (err as { status: number; code: string }).code === 'FORBIDDEN'
    );

    // Submit report rev 1 (dedicated evidenceFingerprint column, clean notes), then add seat 2 -> approve rejects STALE_REPORT_SNAPSHOT
    const subRep = await ownerRepo.submitReportRevision({
      tenantId: DEV_TENANT_A,
      bookingId: ownBookId,
      actorId: DEV_USER_IDS.agencyA,
      notes: 'Rev 1 snapshot before seat 2',
    });
    assert.match(subRep.report.evidenceFingerprint ?? '', /^[0-9a-f]{64}$/);
    assert.equal(subRep.report.notes, 'Rev 1 snapshot before seat 2');
    await ownerRepo.replaceBookingAssignmentsAtomic({
      tenantId: DEV_TENANT_A,
      bookingId: ownBookId,
      actorId: DEV_USER_IDS.agencyA,
      actorRole: 'AGENCY',
      expectedVersion: adminAssigned.booking.rowVersion,
      seats: [
        { seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 },
        { seatNo: 2, workerId: DEV_WORKER_IDS.workerA2 },
      ],
    });
    await assert.rejects(
      () =>
        ownerRepo.reviewReportRevision({
          tenantId: DEV_TENANT_A,
          reportId: subRep.report.id,
          actorId: DEV_USER_IDS.buyerA,
          nextStatus: 'APPROVED',
          notes: 'Should fail on changed assignment fingerprint',
        }),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        'code' in err &&
        (err as { status: number; code: string }).status === 409 &&
        (err as { status: number; code: string }).code === 'STALE_REPORT_SNAPSHOT'
    );

    // P1-12: async verifyPassword returns a Promise and validates correctly
    const asyncHash = hashPassword('AsyncScrypt!Test99');
    const pwPromise = verifyPassword('AsyncScrypt!Test99', asyncHash);
    assert.ok(pwPromise instanceof Promise, 'verifyPassword must be async');
    assert.equal(await pwPromise, true);
    assert.equal(await verifyPassword('WrongPass!Test99', asyncHash), false);

    // P1-12: bounded rate-limiter map does NOT evict active locked-out keys + explicit global auth cap (429)
    const capCtx = createProductApiContext({
      productSessionSecret,
      qrSigningSecret,
      nodeEnv: 'test',
      rateLimitMaxEntries: 1,
      globalLoginRateLimitMax: 25,
    });
    const capServer = http.createServer((req, res) => {
      void handleProductApiRequest(req, res, capCtx);
    });
    await new Promise<void>((resolve) => capServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const capBase = `http://127.0.0.1:${(capServer.address() as AddressInfo).port}`;
      const capLogin = async (email: string) => {
        const r = await fetch(`${capBase}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password: 'bad-password-999' }),
        });
        return {
          status: r.status,
          body: (await r.json()) as { error?: string; scope?: string },
        };
      };
      // Lock out key A (10 attempts fill its bucket)
      for (let i = 0; i < 10; i += 1) {
        const r = await capLogin('locked-a@example.demo');
        assert.equal(r.status, 401);
      }
      const keyALocked = await capLogin('locked-a@example.demo');
      assert.equal(keyALocked.status, 429);
      assert.equal(keyALocked.body.scope, 'KEY');

      // New key B must NOT evict locked key A — rejected with 429 CAPACITY
      const keyBCapacity = await capLogin('flood-b@example.demo');
      assert.equal(keyBCapacity.status, 429);
      assert.equal(keyBCapacity.body.scope, 'CAPACITY');
      assert.equal(capCtx.rateLimitState.size, 1);

      // Key A remains locked out
      const keyAStillLocked = await capLogin('locked-a@example.demo');
      assert.equal(keyAStillLocked.status, 429);
      assert.equal(keyAStillLocked.body.scope, 'KEY');
    } finally {
      await new Promise<void>((resolve) => capServer.close(() => resolve()));
    }

    // P1-12: Partially consumed unexpired key (1 attempt < max) MUST NOT be evicted at capacity
    const partialCtx = createProductApiContext({
      productSessionSecret,
      qrSigningSecret,
      nodeEnv: 'test',
      rateLimitMaxEntries: 1,
      globalLoginRateLimitMax: 25,
    });
    const partialServer = http.createServer((req, res) => {
      void handleProductApiRequest(req, res, partialCtx);
    });
    await new Promise<void>((resolve) => partialServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const pBase = `http://127.0.0.1:${(partialServer.address() as AddressInfo).port}`;
      const pLogin = async (email: string) => {
        const r = await fetch(`${pBase}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password: 'bad-password-999' }),
        });
        return {
          status: r.status,
          body: (await r.json()) as { error?: string; scope?: string },
        };
      };
      // Consume 1 attempt (< 10) for partial-a
      assert.equal((await pLogin('partial-a@example.demo')).status, 401);
      assert.equal(partialCtx.rateLimitState.size, 1);

      // Flood key B must return 429 CAPACITY and MUST NOT evict partial-a
      const floodB = await pLogin('flood-b@example.demo');
      assert.equal(floodB.status, 429);
      assert.equal(floodB.body.scope, 'CAPACITY');
      assert.equal(partialCtx.rateLimitState.size, 1);

      // Confirm partial-a's prior 1 attempt was preserved: only 9 more attempts allowed before 429 KEY
      for (let i = 0; i < 9; i += 1) {
        assert.equal((await pLogin('partial-a@example.demo')).status, 401);
      }
      const eleventh = await pLogin('partial-a@example.demo');
      assert.equal(eleventh.status, 429);
      assert.equal(eleventh.body.scope, 'KEY');
    } finally {
      await new Promise<void>((resolve) => partialServer.close(() => resolve()));
    }

    const globalCtx = createProductApiContext({
      productSessionSecret,
      qrSigningSecret,
      nodeEnv: 'test',
      globalLoginRateLimitMax: 3,
    });
    const globalServer = http.createServer((req, res) => {
      void handleProductApiRequest(req, res, globalCtx);
    });
    await new Promise<void>((resolve) => globalServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const gBase = `http://127.0.0.1:${(globalServer.address() as AddressInfo).port}`;
      const gLogin = async (email: string) => {
        const r = await fetch(`${gBase}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password: 'bad-password-999' }),
        });
        return { status: r.status, headers: r.headers, body: (await r.json()) as { scope?: string } };
      };
      for (let i = 0; i < 3; i += 1) {
        assert.equal((await gLogin(`global-${i}@example.demo`)).status, 401);
      }
      const fourth = await gLogin('global-3@example.demo');
      assert.equal(fourth.status, 429);
      assert.equal(fourth.body.scope, 'GLOBAL');
      assert.ok(fourth.headers.get('retry-after'));
    } finally {
      await new Promise<void>((resolve) => globalServer.close(() => resolve()));
    }

    // V14.29.7: Booking-level BUYER authorization (different property -> 403 on GET & PATCH; ADMIN retains oversight)
    const buyerAuthPass = 'BuyerAuth!Pass297';
    const buyerAuthHash = hashPassword(buyerAuthPass);
    const secondPropertyId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02';
    const secondBuyerId = '11111111-1111-4111-8111-111111111199';
    const buyerAuthCtx = createProductApiContext({
      productSessionSecret,
      qrSigningSecret,
      nodeEnv: 'test',
      repository: createInMemoryProductRepository({
        seedUsers: [
          {
            tenantId: DEV_TENANT_A,
            id: DEV_USER_IDS.buyerA,
            email: 'buyer-owner@authz.demo',
            role: 'BUYER',
            displayName: 'Owner Buyer',
            propertyId: DEV_PROPERTY_A,
            passwordHash: buyerAuthHash,
          },
          {
            tenantId: DEV_TENANT_A,
            id: secondBuyerId,
            email: 'buyer-other@authz.demo',
            role: 'BUYER',
            displayName: 'Other Property Buyer',
            propertyId: secondPropertyId,
            passwordHash: buyerAuthHash,
          },
          {
            tenantId: DEV_TENANT_A,
            id: DEV_USER_IDS.adminA,
            email: 'admin-oversight@authz.demo',
            role: 'ADMIN',
            displayName: 'Tenant Admin',
            propertyId: null,
            passwordHash: buyerAuthHash,
          },
          {
            tenantId: DEV_TENANT_A,
            id: DEV_USER_IDS.agencyA,
            email: 'agency-owner@authz.demo',
            role: 'AGENCY',
            displayName: 'Owning Agency',
            propertyId: null,
            passwordHash: buyerAuthHash,
          },
          {
            tenantId: DEV_TENANT_A,
            id: '22222222-2222-4222-8222-222222222299',
            email: 'agency-rival@authz.demo',
            role: 'AGENCY',
            displayName: 'Rival Agency',
            propertyId: null,
            passwordHash: buyerAuthHash,
          },
        ],
      }),
    });
    const buyerAuthServer = http.createServer((req, res) => {
      void handleProductApiRequest(req, res, buyerAuthCtx);
    });
    await new Promise<void>((resolve) => buyerAuthServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const baBase = `http://127.0.0.1:${(buyerAuthServer.address() as AddressInfo).port}`;
      const baLogin = async (email: string) => {
        const r = await fetch(`${baBase}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password: buyerAuthPass }),
        });
        assert.equal(r.status, 200);
        return ((await r.json()) as { token: string }).token;
      };
      const ownerToken = await baLogin('buyer-owner@authz.demo');
      const otherBuyerToken = await baLogin('buyer-other@authz.demo');
      const tenantAdminToken = await baLogin('admin-oversight@authz.demo');

      const nowMs = Date.now();
      const createRes = await fetch(`${baBase}/api/v1/bookings`, {
        method: 'POST',
        headers: {
          ...authHeader(ownerToken),
          'idempotency-key': 'v14-29-7-buyer-authz-1',
        },
        body: JSON.stringify({
          title: 'Lobby Concierge Shift',
          roleCode: 'CONCIERGE',
          headcount: 2,
          startsAt: new Date(nowMs + 3_600_000).toISOString(),
          endsAt: new Date(nowMs + 10_800_000).toISOString(),
          propertyId: DEV_PROPERTY_A,
        }),
      });
      assert.equal(createRes.status, 201);
      const createdBookingId = ((await createRes.json()) as { booking: { id: string } }).booking.id;

      // Second buyer at a different property does not see booking in list and cannot GET or PATCH
      const otherListRes = await fetch(`${baBase}/api/v1/bookings`, {
        headers: authHeader(otherBuyerToken),
      });
      assert.equal(otherListRes.status, 200);
      assert.equal(
        ((await otherListRes.json()) as { items: Array<{ id: string }> }).items.some(
          (item) => item.id === createdBookingId
        ),
        false
      );

      const otherGet = await fetch(`${baBase}/api/v1/bookings/${createdBookingId}`, {
        headers: authHeader(otherBuyerToken),
      });
      assert.equal(otherGet.status, 403);
      assert.equal(((await otherGet.json()) as { error: string }).error, 'FORBIDDEN');

      const otherPatch = await fetch(`${baBase}/api/v1/bookings/${createdBookingId}`, {
        method: 'PATCH',
        headers: authHeader(otherBuyerToken),
        body: JSON.stringify({ status: 'CANCELLED', expectedVersion: 1 }),
      });
      assert.equal(otherPatch.status, 403);
      assert.equal(((await otherPatch.json()) as { error: string }).error, 'FORBIDDEN');

      // Owning buyer and ADMIN retain list & GET access
      const ownerGet = await fetch(`${baBase}/api/v1/bookings/${createdBookingId}`, {
        headers: authHeader(ownerToken),
      });
      assert.equal(ownerGet.status, 200);
      const adminGet = await fetch(`${baBase}/api/v1/bookings/${createdBookingId}`, {
        headers: authHeader(tenantAdminToken),
      });
      assert.equal(adminGet.status, 200);

      // V14.29.8: AGENCY list + detail scoping (open booking visible to both; assigned booking scoped to owning agency)
      const ownerAgencyToken = await baLogin('agency-owner@authz.demo');
      const rivalAgencyToken = await baLogin('agency-rival@authz.demo');

      const rivalOpenList = (await (
        await fetch(`${baBase}/api/v1/bookings`, { headers: authHeader(rivalAgencyToken) })
      ).json()) as { items: Array<{ id: string }> };
      assert.equal(rivalOpenList.items.some((item) => item.id === createdBookingId), true);
      const rivalOpenGet = await fetch(`${baBase}/api/v1/bookings/${createdBookingId}`, {
        headers: authHeader(rivalAgencyToken),
      });
      assert.equal(rivalOpenGet.status, 200);

      // Assign workerA1 (owned by agencyA) to the booking
      const assignAgencyRes = await fetch(`${baBase}/api/v1/bookings/${createdBookingId}/assignments`, {
        method: 'PUT',
        headers: authHeader(ownerAgencyToken),
        body: JSON.stringify({
          expectedVersion: 1,
          assignments: [{ seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 }],
        }),
      });
      assert.equal(assignAgencyRes.status, 200);

      const ownerAgencyList = (await (
        await fetch(`${baBase}/api/v1/bookings`, { headers: authHeader(ownerAgencyToken) })
      ).json()) as { items: Array<{ id: string }> };
      assert.equal(ownerAgencyList.items.some((item) => item.id === createdBookingId), true);
      const ownerAgencyGet = await fetch(`${baBase}/api/v1/bookings/${createdBookingId}`, {
        headers: authHeader(ownerAgencyToken),
      });
      assert.equal(ownerAgencyGet.status, 200);

      const rivalAssignedList = (await (
        await fetch(`${baBase}/api/v1/bookings`, { headers: authHeader(rivalAgencyToken) })
      ).json()) as { items: Array<{ id: string }> };
      assert.equal(rivalAssignedList.items.some((item) => item.id === createdBookingId), false);
      const rivalAssignedGet = await fetch(`${baBase}/api/v1/bookings/${createdBookingId}`, {
        headers: authHeader(rivalAgencyToken),
      });
      assert.equal(rivalAssignedGet.status, 403);
      assert.equal(((await rivalAssignedGet.json()) as { error: string }).error, 'FORBIDDEN');

      // V14.29.9: Unassigned CANCELLED booking must be excluded from unrelated AGENCY list and detail (403)
      const cancelBookRes = await fetch(`${baBase}/api/v1/bookings`, {
        method: 'POST',
        headers: {
          ...authHeader(ownerToken),
          'idempotency-key': 'v14-29-9-cancelled-unassigned',
        },
        body: JSON.stringify({
          title: 'Cancelled Unassigned Shift',
          roleCode: 'CONCIERGE',
          headcount: 1,
          startsAt: new Date(nowMs + 7_200_000).toISOString(),
          endsAt: new Date(nowMs + 14_400_000).toISOString(),
          propertyId: DEV_PROPERTY_A,
        }),
      });
      assert.equal(cancelBookRes.status, 201);
      const cancelledBookingId = ((await cancelBookRes.json()) as { booking: { id: string } }).booking.id;

      const cancelPatchRes = await fetch(`${baBase}/api/v1/bookings/${cancelledBookingId}`, {
        method: 'PATCH',
        headers: authHeader(ownerToken),
        body: JSON.stringify({ status: 'CANCELLED', expectedVersion: 1 }),
      });
      assert.equal(cancelPatchRes.status, 200);

      const rivalCancelledList = (await (
        await fetch(`${baBase}/api/v1/bookings`, { headers: authHeader(rivalAgencyToken) })
      ).json()) as { items: Array<{ id: string }> };
      assert.equal(rivalCancelledList.items.some((item) => item.id === cancelledBookingId), false);
      const rivalCancelledGet = await fetch(`${baBase}/api/v1/bookings/${cancelledBookingId}`, {
        headers: authHeader(rivalAgencyToken),
      });
      assert.equal(rivalCancelledGet.status, 403);
      assert.equal(((await rivalCancelledGet.json()) as { error: string }).error, 'FORBIDDEN');
    } finally {
      await new Promise<void>((resolve) => buyerAuthServer.close(() => resolve()));
    }

    // V14.29.7: >5 login candidates fail closed with 409 TENANT_SELECTION_REQUIRED without running scrypt
    const sharedHash = hashPassword('SharedMany!Pass1');
    const manyCtx = createProductApiContext({
      productSessionSecret,
      qrSigningSecret,
      nodeEnv: 'test',
      repository: createInMemoryProductRepository({
        seedUsers: Array.from({ length: 6 }, (_, idx) => ({
          tenantId: `cccccccc-cccc-4ccc-8ccc-00000000000${idx + 1}`,
          id: `dddddddd-dddd-4ddd-8ddd-00000000000${idx + 1}`,
          email: 'many-tenants@multi.demo',
          role: 'ADMIN' as const,
          displayName: `Multi Admin ${idx + 1}`,
          propertyId: null,
          passwordHash: sharedHash,
        })),
      }),
    });
    const manyServer = http.createServer((req, res) => {
      void handleProductApiRequest(req, res, manyCtx);
    });
    await new Promise<void>((resolve) => manyServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const mBase = `http://127.0.0.1:${(manyServer.address() as AddressInfo).port}`;
      const manyRes = await fetch(`${mBase}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'many-tenants@multi.demo', password: 'SharedMany!Pass1' }),
      });
      assert.equal(manyRes.status, 409);
      assert.equal(((await manyRes.json()) as { error: string }).error, 'TENANT_SELECTION_REQUIRED');
    } finally {
      await new Promise<void>((resolve) => manyServer.close(() => resolve()));
    }

    // V14.29.7: bounded concurrent scrypt semaphore (MAX_CONCURRENT_SCRYPT = 8 -> 429 AUTH_BUSY + Retry-After: 1)
    const busyCtx = createProductApiContext({
      productSessionSecret,
      qrSigningSecret,
      nodeEnv: 'test',
      globalLoginRateLimitMax: 50,
    });
    const busyServer = http.createServer((req, res) => {
      void handleProductApiRequest(req, res, busyCtx);
    });
    await new Promise<void>((resolve) => busyServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const bBase = `http://127.0.0.1:${(busyServer.address() as AddressInfo).port}`;
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, idx) =>
          fetch(`${bBase}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: `busy-${idx}@example.demo`, password: 'bad-password-999' }),
          }).then(async (r) => ({
            status: r.status,
            retryAfter: r.headers.get('retry-after'),
            body: (await r.json()) as { error?: string },
          }))
        )
      );
      const busyHits = results.filter((r) => r.status === 429 && r.body.error === 'AUTH_BUSY');
      assert.ok(busyHits.length >= 1, `Expected at least one 429 AUTH_BUSY among 12 concurrent logins, got ${JSON.stringify(results.map((r) => ({ s: r.status, e: r.body.error })))}`);
      for (const hit of busyHits) {
        assert.equal(hit.retryAfter, '1');
      }
      assert.equal(getActiveScryptCount(), 0, 'Expected activeScryptCount to return to 0 after completion');
    } finally {
      await new Promise<void>((resolve) => busyServer.close(() => resolve()));
    }

    // P1-12: login rate-limit verification (>10 attempts/60s -> 429 w/ Retry-After)
    let saw429 = false;
    for (let i = 0; i < 12; i += 1) {
      const rl = await login('ratelimit-check@example.demo', 'nope-pass-123');
      if (rl.status === 429) {
        assert.ok(rl.headers.get('retry-after'));
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true, 'Expected HTTP 429 rate limit after repeated login attempts');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
