/**
 * AtithiOps V4-08EXT-REV2 — Fail-Closed External Adapters & OTP Security Tests
 *
 *   EXT2-01: All 6 ProviderIds fail closed (503 PROVIDER_NOT_CONFIGURED, 0 outbound calls)
 *   EXT2-02: Placeholder secret regex rejection & legal sign-off gate (CONFIGURED_UNVERIFIED -> 503)
 *   EXT2-03: Zero VITE_* secrets allowed + ₹0 worker fee / direct bank DBT / no worker wallet invariants
 *   EXT2-04: waveRApi auth/otp-request & auth/otp-verify return 503 with ZERO auth_otp_challenges inserts
 *   EXT2-05: resolveOtpHmacSecret requires >=32-byte OTP_HMAC_SECRET & rejects SESSION_SECRET fallback across all NODE_ENVs
 *   EXT2-06: payoutWorker NOT_DISPATCHED releases fenced claim without burning attempts or calling lookupPayoutStatus
 *   EXT2-07: payoutWorker genuine runtime fault still quarantines as AMBIGUOUS_OUTCOME (anti-double-payout invariant preserved)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  PROVIDER_IDS,
  PROVIDER_REQUIREMENTS,
  assertNoViteSecretKey,
  getAllProviderStatuses,
  getProviderAdapter,
  isPlaceholderOrEmptyValue,
} from './adapters/index';
import {
  createInMemoryProductRepository,
  createProductApiContext,
} from './productApi';
import { handleWaveRRequest, resolveOtpHmacSecret } from './waveRApi';
import {
  PayoutPreDispatchError,
  RazorpayXSandboxAdapter,
  runPayoutDispatchCycle,
  type PayoutProviderAdapter,
} from './payoutWorker';
import type { QueryablePool } from './db';

const TEST_PRODUCT_SECRET = 'ext2-test-product-secret-0123456789abcdef';
const TEST_ENGINE_SECRET = 'ext2-test-engine-secret-fedcba9876543210';
const TENANT_A = 'e2000000-0000-4000-8000-000000000001';
const CHALLENGE_A = 'e2000000-0000-4000-8000-000000000002';

async function listenServer(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

test('[EXT2-01] All 6 ProviderIds fail closed with 503 PROVIDER_NOT_CONFIGURED and 0 outbound calls when unconfigured', async () => {
  assert.deepEqual([...PROVIDER_IDS], [
    'RAZORPAY_PAYMENTS',
    'RAZORPAYX_DBT',
    'META_WHATSAPP',
    'DIGILOCKER_EKYC',
    'SMS_OTP',
    'GST_TALLY',
  ]);

  let outboundFetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    outboundFetchCalls += 1;
    throw new Error('OUTBOUND_CALL_FORBIDDEN');
  }) as typeof fetch;

  try {
    const statuses = getAllProviderStatuses({});
    assert.equal(statuses.length, 6);
    for (const snap of statuses) {
      assert.equal(snap.status, 'NOT_CONFIGURED');
      assert.equal(snap.credentialsPresent, false);
      assert.equal(snap.legalSignOffPresent, false);
      assert.equal(snap.invariants.workerFeePaise, 0);
      assert.equal(snap.invariants.workerWalletAllowed, false);

      const adapter = getProviderAdapter(snap.providerId);
      assert.equal(adapter.isConfigured({}), false);
      assert.equal(adapter.isReady({}), false);

      const res = await adapter.invokeFailClosed(
        { operation: 'smoke_check', tenantId: TENANT_A, workerFeePaise: 0 },
        {}
      );
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.status, 503);
        assert.equal(res.code, 'PROVIDER_NOT_CONFIGURED');
        assert.equal(res.providerId, snap.providerId);
        assert.equal(res.outboundCalled, false);
        assert.equal(res.workerFeePaise, 0);
        assert.equal(res.workerWalletAllowed, false);
      }
    }
    assert.equal(outboundFetchCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('[EXT2-02] Placeholder secrets rejected and missing legal sign-off stays 503 PROVIDER_NOT_CONFIGURED across all 6 providers', async () => {
  for (const sample of ['', '   ', 'changeme', 'CHANGEME', 'placeholder', 'TODO', 'your_api_key', 'your-secret', '<insert-key>']) {
    assert.equal(isPlaceholderOrEmptyValue(sample), true, `Expected placeholder rejection for '${sample}'`);
  }
  assert.equal(isPlaceholderOrEmptyValue('rzp_test_abcdef1234567890'), false);

  // Set placeholder credentials on SMS_OTP -> rejected as NOT_CONFIGURED with rejectedPlaceholderKeys populated
  const placeholderEnv: Record<string, string> = {
    SMS_OTP_PROVIDER_KEY: 'your_sms_key',
    SMS_OTP_SENDER_ID: 'changeme',
    OTP_HMAC_SECRET: '<otp-secret>',
    PROVIDER_LEGAL_SIGNOFF_SMS_OTP: 'true',
  };
  const smsAdapter = getProviderAdapter('SMS_OTP');
  const placeholderStatus = smsAdapter.getStatus(placeholderEnv);
  assert.equal(placeholderStatus.status, 'NOT_CONFIGURED');
  assert.equal(placeholderStatus.credentialsPresent, false);
  assert.deepEqual([...placeholderStatus.rejectedPlaceholderKeys], [
    'SMS_OTP_PROVIDER_KEY',
    'SMS_OTP_SENDER_ID',
    'OTP_HMAC_SECRET',
  ]);
  const placeholderRes = await smsAdapter.invokeFailClosed({ operation: 'send_otp' }, placeholderEnv);
  assert.equal(placeholderRes.ok, false);
  if (!placeholderRes.ok) {
    assert.equal(placeholderRes.status, 503);
    assert.equal(placeholderRes.code, 'PROVIDER_NOT_CONFIGURED');
    assert.equal(placeholderRes.outboundCalled, false);
  }

  // Real-shaped credentials WITHOUT legal sign-off -> CONFIGURED_UNVERIFIED and still 503
  const credsOnlyEnv: Record<string, string> = {
    RAZORPAY_KEY_ID: 'rzp_test_abcdef123456',
    RAZORPAY_KEY_SECRET: 'rzp_sec_abcdef12345678901234567890',
    RAZORPAY_PAYMENTS_WEBHOOK_SECRET: 'whsec_abcdef12345678901234567890',
    PAYMENT_PROVIDER: 'RAZORPAY',
  };
  const rzpAdapter = getProviderAdapter('RAZORPAY_PAYMENTS');
  const credsOnlyStatus = rzpAdapter.getStatus(credsOnlyEnv);
  assert.equal(credsOnlyStatus.credentialsPresent, true);
  assert.equal(credsOnlyStatus.legalSignOffPresent, false);
  assert.equal(credsOnlyStatus.status, 'CONFIGURED_UNVERIFIED');
  assert.equal(rzpAdapter.isConfigured(credsOnlyEnv), false);
  assert.equal(rzpAdapter.isReady(credsOnlyEnv), false);
  const credsOnlyRes = await rzpAdapter.invokeFailClosed({ operation: 'create_order' }, credsOnlyEnv);
  assert.equal(credsOnlyRes.ok, false);
  if (!credsOnlyRes.ok) {
    assert.equal(credsOnlyRes.status, 503);
    assert.equal(credsOnlyRes.code, 'PROVIDER_NOT_CONFIGURED');
    assert.equal(credsOnlyRes.legalSignOffPresent, false);
    assert.equal(credsOnlyRes.outboundCalled, false);
  }
});

test('[EXT2-03] Zero VITE_* keys permitted & ₹0 worker fee / direct bank DBT / no worker wallet invariants enforced', async () => {
  assert.throws(() => assertNoViteSecretKey('VITE_RAZORPAY_KEY_SECRET'), /VITE_SECRET_KEY_FORBIDDEN/);
  assert.throws(() => assertNoViteSecretKey('vite_otp_secret'), /VITE_SECRET_KEY_FORBIDDEN/);

  for (const id of PROVIDER_IDS) {
    const req = PROVIDER_REQUIREMENTS[id];
    assert.equal(req.legalSignOffEnvKey.startsWith('VITE_'), false);
    for (const k of req.requiredEnvKeys) {
      assert.equal(k.startsWith('VITE_'), false, `${id} must never read browser-exposed ${k}`);
    }
  }

  const dbtStatus = getProviderAdapter('RAZORPAYX_DBT').getStatus({});
  assert.equal(dbtStatus.invariants.workerFeePaise, 0);
  assert.equal(dbtStatus.invariants.workerWalletAllowed, false);
  assert.equal(dbtStatus.invariants.payoutRail, 'DIRECT_BANK_DBT');

  const dbt = getProviderAdapter('RAZORPAYX_DBT');
  await assert.rejects(
    () => dbt.invokeFailClosed({ operation: 'payout', workerFeePaise: 100 }),
    /WORKER_FEE_MUST_BE_ZERO/
  );
  await assert.rejects(
    () => dbt.invokeFailClosed({ operation: 'payout', useWorkerWallet: true }),
    /WORKER_WALLET_FORBIDDEN/
  );
  await assert.rejects(
    () => dbt.invokeFailClosed({ operation: 'payout', settlementRail: 'PLATFORM_WALLET' }),
    /DIRECT_BANK_DBT_ONLY/
  );
});

test('[EXT2-04] waveRApi auth/otp-request & auth/otp-verify fail closed with 503 and ZERO auth_otp_challenges DB inserts', async () => {
  const waveRSrc = fs.readFileSync(path.join(process.cwd(), 'server', 'waveRApi.ts'), 'utf8');
  assert.equal(waveRSrc.includes('DEV_TEST_OTP_HMAC_FALLBACK'), false);
  assert.equal(waveRSrc.includes('sandboxMode:'), false);

  let dbQueries = 0;
  let challengeInsertCalls = 0;
  const spyPool = {
    async connect() {
      dbQueries += 1;
      return {
        async query(sql: string) {
          dbQueries += 1;
          if (/auth_otp_challenges/i.test(sql)) challengeInsertCalls += 1;
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query(sql: string) {
      dbQueries += 1;
      if (/auth_otp_challenges/i.test(sql)) challengeInsertCalls += 1;
      return { rows: [], rowCount: 0 };
    },
    async end() {},
  } as unknown as QueryablePool;

  const repo = createInMemoryProductRepository({ seedUsers: [] });
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    engineSessionSecret: TEST_ENGINE_SECRET,
    repository: repo,
  });

  const server = http.createServer(async (req, res) => {
    const handled = await handleWaveRRequest(req, res, { pool: spyPool, productApiCtx });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  const baseUrl = await listenServer(server);
  const prevOtpSecret = process.env.OTP_HMAC_SECRET;

  try {
    // 1. Missing OTP_HMAC_SECRET -> 503 OTP_SECRET_MISSING, zero DB touches
    delete process.env.OTP_HMAC_SECRET;
    const missingReq = await fetch(`${baseUrl}/api/wave-r/auth/otp-request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'PHONE', destination: '+91 98765 43210', tenantId: TENANT_A }),
    });
    assert.equal(missingReq.status, 503);
    assert.equal(((await missingReq.json()) as { code: string }).code, 'OTP_SECRET_MISSING');

    const missingVerify = await fetch(`${baseUrl}/api/wave-r/auth/otp-verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId: CHALLENGE_A, otp: '123456', tenantId: TENANT_A }),
    });
    assert.equal(missingVerify.status, 503);
    assert.equal(((await missingVerify.json()) as { code: string }).code, 'OTP_SECRET_MISSING');

    // 2. Valid 32+ byte OTP_HMAC_SECRET -> still 503 OTP_DELIVERY_NOT_CONFIGURED, zero DB touches
    process.env.OTP_HMAC_SECRET = '0123456789abcdef0123456789abcdef-valid-32b';
    const unconfReq = await fetch(`${baseUrl}/api/wave-r/auth/otp-request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'PHONE', destination: '+91 98765 43210', tenantId: TENANT_A }),
    });
    assert.equal(unconfReq.status, 503);
    const unconfReqJson = (await unconfReq.json()) as { ok: boolean; code: string };
    assert.equal(unconfReqJson.ok, false);
    assert.equal(unconfReqJson.code, 'OTP_DELIVERY_NOT_CONFIGURED');

    const unconfVerify = await fetch(`${baseUrl}/api/wave-r/auth/otp-verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId: CHALLENGE_A, otp: '123456', tenantId: TENANT_A }),
    });
    assert.equal(unconfVerify.status, 503);
    const unconfVerifyJson = (await unconfVerify.json()) as { ok: boolean; code: string };
    assert.equal(unconfVerifyJson.ok, false);
    assert.equal(unconfVerifyJson.code, 'OTP_DELIVERY_NOT_CONFIGURED');

    assert.equal(challengeInsertCalls, 0);
    assert.equal(dbQueries, 0);
  } finally {
    await stopServer(server);
    if (prevOtpSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = prevOtpSecret;
  }
});

test('[EXT2-05] resolveOtpHmacSecret requires >=32-byte OTP_HMAC_SECRET and NEVER falls back to SESSION_SECRET across all NODE_ENV values', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevOtp = process.env.OTP_HMAC_SECRET;
  const prevSession = process.env.SESSION_SECRET;

  try {
    for (const envMode of ['development', 'test', 'production', undefined] as const) {
      if (envMode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = envMode;

      delete process.env.OTP_HMAC_SECRET;
      process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef-long-session-secret';
      assert.equal(
        resolveOtpHmacSecret(),
        null,
        `Must NEVER fall back to SESSION_SECRET in NODE_ENV=${String(envMode)}`
      );

      // 31 bytes rejected
      process.env.OTP_HMAC_SECRET = 'a'.repeat(31);
      assert.equal(resolveOtpHmacSecret(), null, '31-byte OTP_HMAC_SECRET must be rejected');

      // 32+ bytes accepted
      process.env.OTP_HMAC_SECRET = 'b'.repeat(32);
      assert.equal(resolveOtpHmacSecret(), 'b'.repeat(32));
    }
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevOtp === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = prevOtp;
    if (prevSession === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSession;
  }
});

test('[EXT2-06] payoutWorker NOT_DISPATCHED releases fenced claim without burning an attempt or labeling AMBIGUOUS_OUTCOME', async () => {
  const tenantId = TENANT_A;
  const poId = 'e2000000-0000-4000-8000-000000000010';
  let dbAttempts = 0;
  let dbStatus: 'PENDING' | 'DISPATCHING' | 'RETRY_WAIT' | 'DEAD_LETTER' = 'PENDING';
  let dbClaimOwner: string | null = null;
  let dbLeaseExpiresAt: Date | null = null;
  let lookupCalls = 0;
  let releaseSqlSeen = '';

  const rowSnapshot = () => ({
    tenant_id: tenantId,
    id: poId,
    idempotency_key: 'ext2-po-not-dispatched',
    amount_paise: '150000',
    channel: 'UPI',
    status: dbStatus,
    attempts: dbAttempts,
    max_attempts: 5,
    provider_utr: null,
    last_error: null,
    next_attempt_at: new Date(),
    last_dispatched_at: new Date(),
    settled_at: null,
    created_at: new Date(),
    claim_owner: dbClaimOwner,
    claim_generation: 1,
    lease_expires_at: dbLeaseExpiresAt,
  });

  const mockPool = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql.includes('claim_owner,') && sql.includes('remaining_ms')) {
            return {
              rows: [
                {
                  claim_owner: dbClaimOwner,
                  claim_generation: 1,
                  lease_expires_at: dbLeaseExpiresAt,
                  remaining_ms: '120000',
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('UPDATE atithi_v14.payout_outbox') && sql.includes("status = 'DISPATCHING'") && sql.includes('WITH next_rows')) {
            dbStatus = 'DISPATCHING';
            dbAttempts += 1;
            dbClaimOwner = 'worker-ext2';
            dbLeaseExpiresAt = new Date(Date.now() + 120_000);
            return { rows: [rowSnapshot()], rowCount: 1 };
          }
          if (sql.includes('UPDATE atithi_v14.payout_outbox') && sql.includes('attempts = GREATEST(0, attempts - 1)')) {
            releaseSqlSeen = sql;
            dbStatus = dbAttempts <= 1 ? 'PENDING' : 'RETRY_WAIT';
            dbAttempts = Math.max(0, dbAttempts - 1);
            dbClaimOwner = null;
            dbLeaseExpiresAt = null;
            return { rows: [{ id: poId }], rowCount: 1 };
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
  } as unknown as QueryablePool;

  // Adapter claims ready at cycle pre-check, then rejects strictly pre-dispatch with PayoutPreDispatchError
  const preDispatchRejectAdapter: PayoutProviderAdapter = {
    name: 'PRE_DISPATCH_TEST_ADAPTER',
    isConfigured: () => true,
    isDispatchEnabled: () => true,
    async dispatchPayout() {
      throw new PayoutPreDispatchError('PROVIDER_NOT_CONFIGURED');
    },
    async lookupPayoutStatus() {
      lookupCalls += 1;
      return 'NOT_FOUND' as const;
    },
  };

  const summary = await runPayoutDispatchCycle(
    mockPool,
    tenantId,
    'worker-ext2',
    preDispatchRejectAdapter,
    { reclaimExpired: false }
  );

  assert.deepEqual(summary.notDispatchedIds, [poId]);
  assert.deepEqual(summary.ambiguousQuarantinedIds, []);
  assert.deepEqual(summary.deadLetteredIds, []);
  assert.deepEqual(summary.failedPermanentIds, []);
  assert.equal(lookupCalls, 0, 'Pre-dispatch NOT_DISPATCHED must never call lookupPayoutStatus');
  assert.equal(dbAttempts, 0, 'Pre-dispatch release must restore attempts to 0 without burning an attempt');
  assert.equal(dbStatus, 'PENDING');
  assert.equal(dbClaimOwner, null);
  assert.equal(dbLeaseExpiresAt, null);
  assert.ok(releaseSqlSeen.includes("claim_owner = $4") && releaseSqlSeen.includes("claim_generation = $3"));

  // Also test RazorpayXSandboxAdapter pre-dispatch throws PayoutPreDispatchError when checked directly
  const sandboxUnconf = new RazorpayXSandboxAdapter({ keyId: '', keySecret: '', accountNumber: '' });
  await assert.rejects(
    () => sandboxUnconf.dispatchPayout({ ...rowSnapshot(), tenantId, id: poId, idempotencyKey: 'x', amountPaise: 100, channel: 'UPI', status: 'DISPATCHING', attempts: 1, maxAttempts: 5, providerUtr: null, lastError: null, nextAttemptAt: new Date(), lastDispatchedAt: new Date(), settledAt: null, createdAt: new Date(), claimOwner: 'w', claimGeneration: 1, claimedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 60_000) }),
    /PROVIDER_NOT_CONFIGURED/
  );
});

test('[EXT2-07] payoutWorker genuine post-dispatch runtime fault still quarantines as AMBIGUOUS_OUTCOME', async () => {
  const tenantId = TENANT_A;
  const poId = 'e2000000-0000-4000-8000-000000000011';
  let deadLettered = false;

  const mockPool = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql.includes('claim_owner,') && sql.includes('remaining_ms')) {
            return {
              rows: [
                {
                  claim_owner: 'worker-ext2',
                  claim_generation: 1,
                  lease_expires_at: new Date(Date.now() + 120_000),
                  remaining_ms: '120000',
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('UPDATE atithi_v14.payout_outbox') && sql.includes("status = 'DISPATCHING'") && sql.includes('WITH next_rows')) {
            return {
              rows: [
                {
                  tenant_id: tenantId,
                  id: poId,
                  idempotency_key: 'ext2-po-ambig',
                  amount_paise: '150000',
                  channel: 'UPI',
                  status: 'DISPATCHING',
                  attempts: 1,
                  max_attempts: 5,
                  provider_utr: null,
                  last_error: null,
                  next_attempt_at: new Date(),
                  last_dispatched_at: new Date(),
                  settled_at: null,
                  created_at: new Date(),
                  claim_owner: 'worker-ext2',
                  claim_generation: 1,
                  lease_expires_at: new Date(Date.now() + 120_000),
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('UPDATE atithi_v14.payout_outbox') && sql.includes("status = 'DEAD_LETTER'")) {
            deadLettered = true;
            return { rows: [{ id: poId }], rowCount: 1 };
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
  } as unknown as QueryablePool;

  const networkFaultAdapter: PayoutProviderAdapter = {
    name: 'NETWORK_FAULT_ADAPTER',
    isConfigured: () => true,
    isDispatchEnabled: () => true,
    async dispatchPayout() {
      throw new Error('ECONNRESET_AFTER_POST');
    },
  };

  const summary = await runPayoutDispatchCycle(
    mockPool,
    tenantId,
    'worker-ext2',
    networkFaultAdapter,
    { reclaimExpired: false }
  );

  assert.equal(deadLettered, true);
  assert.deepEqual(summary.ambiguousQuarantinedIds, [poId]);
  assert.deepEqual(summary.notDispatchedIds, []);
  assert.deepEqual(summary.deadLetteredIds, [poId]);
});
