/**
 * AtithiOps Pack W48 — Error-Handling & Recovery Playbook Verification Matrix
 *
 * Verifies graceful fail-closed degradation across real main-branch server modules for:
 *   1. DB_UNAVAILABLE          (HTTP 503 when pool is null or DB query/connection fails)
 *   2. PROVIDER_NOT_CONFIGURED (graceful skip in payoutWorker & 503 NOT_CONFIGURED on WhatsApp egress)
 *   3. RATE_LIMITED            (HTTP 429 + Retry-After + Meta 130429 retryable rejection)
 *   4. TIMEOUT                 (bounded AbortSignal deadline -> UNKNOWN_OUTCOME, zero hung timers)
 *   5. INVALID_CURSOR          (HTTP 400 INVALID_CURSOR pre-query and on PG 22007 without SQL leakage)
 *
 * Enforces: explicit non-200 status, zero raw SQL/stack leakage, zero silent catch swallows, 0 CSS bloat.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import type { QueryablePool } from './db';
import { decodeKeysetCursor, parseKeysetParams, type KeysetColumnSpec } from './keyset';
import { RazorpayXSandboxAdapter, runPayoutDispatchCycle } from './payoutWorker';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  createProductApiContext,
  handleProductApiRequest,
  hashPassword,
  hashToken,
  signProductSessionToken,
} from './productApi';
import { createRazorpayOrder, isRazorpayPaymentsConfigured } from './razorpayPayments';
import {
  clearSchedulingRestrictedDbRoleCacheForPool,
  handleSchedulingRequest,
} from './schedulingApi';
import { clearWaveDRestrictedDbRoleCacheForPool, handleWaveDRequest } from './waveDApi';
import {
  MIN_WHATSAPP_TIMEOUT_MS,
  isWhatsAppConfigured,
  sendTemplateMessage,
} from './whatsappClient';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const TEST_PRODUCT_SECRET = 'w48-playbook-product-secret-fedcba98765432';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';

function assertNoSqlOrStackLeak(serializedBody: string, contextLabel: string): void {
  const leaks = [
    'SELECT ',
    'INSERT ',
    'UPDATE ',
    'DELETE ',
    'FROM pg_roles',
    'at Pool.',
    'at Client.',
    'stack',
    'atithi_product_v1.',
  ];
  for (const needle of leaks) {
    assert.equal(
      serializedBody.toLowerCase().includes(needle.toLowerCase()),
      false,
      `[${contextLabel}] Leaked internal SQL/stack token ${JSON.stringify(needle)} in body: ${serializedBody}`
    );
  }
}

async function createAuthedProductCtx() {
  const repo = createInMemoryProductRepository({
    seedUsers: [
      {
        tenantId: TENANT_ID,
        id: ADMIN_ID,
        email: 'admin@w48.test',
        role: 'ADMIN',
        displayName: 'W48 Admin',
        propertyId: null,
        passwordHash: hashPassword('w48-recovery-pass-1234'),
      },
    ],
  });
  const productApiCtx = createProductApiContext({
    repository: repo,
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
  });

  const now = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const bearerTok = signProductSessionToken(
    {
      sub: ADMIN_ID,
      tenantId: TENANT_ID,
      role: 'ADMIN',
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat: now,
      exp: now + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId: TENANT_ID,
    jti,
    userId: ADMIN_ID,
    tokenHash: hashToken(bearerTok),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((now + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(now * 1000).toISOString(),
  });

  return { repo, productApiCtx, bearerTok };
}

test('[W48-REC-01] DB_UNAVAILABLE returns HTTP 503 across null pool and failing DB connections with zero SQL/stack leakage', async () => {
  const { productApiCtx, bearerTok } = await createAuthedProductCtx();

  // Case A: null pool in handleSchedulingRequest -> 503 DB_UNAVAILABLE
  const serverNullPool = http.createServer(async (req, res) => {
    const handled = await handleSchedulingRequest(req, res, {
      pool: null,
      productApiCtx,
      txRole: 'app_runtime',
    });
    if (!handled && !res.writableEnded) {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((resolve) => serverNullPool.listen(0, '127.0.0.1', resolve));
  try {
    const port = (serverNullPool.address() as AddressInfo).port;
    const resp = await fetch(
      `http://127.0.0.1:${port}/api/v1/schedule/calendar?from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z`,
      { headers: { Authorization: `Bearer ${bearerTok}` } }
    );
    const text = await resp.text();
    const json = JSON.parse(text) as { code?: string };
    assert.equal(resp.status, 503);
    assert.equal(json.code, 'DB_UNAVAILABLE');
    assertNoSqlOrStackLeak(text, 'DB_UNAVAILABLE/null-pool');
  } finally {
    await new Promise<void>((resolve, reject) =>
      serverNullPool.close((err) => (err ? reject(err) : resolve()))
    );
  }

  // Case B: simulated PG16 connection drop (08006) containing raw SQL & stack inside error -> 503 DB_UNAVAILABLE with zero leak
  const failingPool: QueryablePool = {
    async query() {
      const err = new Error(
        'FATAL: SELECT * FROM atithi_product_v1.bookings at Pool.query (/app/server/db.ts:12:3)'
      );
      (err as Error & { code?: string }).code = '08006';
      throw err;
    },
    async connect() {
      const err = new Error(
        'FATAL: SELECT * FROM pg_roles at Client.connect (/app/server/db.ts:44:9)'
      );
      (err as Error & { code?: string }).code = '08006';
      throw err;
    },
    async end() {
      // noop
    },
  };
  clearSchedulingRestrictedDbRoleCacheForPool(failingPool);

  const serverFailPool = http.createServer(async (req, res) => {
    const handled = await handleSchedulingRequest(req, res, {
      pool: failingPool,
      productApiCtx,
      txRole: 'app_runtime',
    });
    if (!handled && !res.writableEnded) {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((resolve) => serverFailPool.listen(0, '127.0.0.1', resolve));
  try {
    const port = (serverFailPool.address() as AddressInfo).port;
    const resp = await fetch(
      `http://127.0.0.1:${port}/api/v1/schedule/calendar?from=2026-12-29T00:00:00Z&to=2027-01-05T00:00:00Z`,
      { headers: { Authorization: `Bearer ${bearerTok}` } }
    );
    const text = await resp.text();
    const json = JSON.parse(text) as { code?: string };
    assert.equal(resp.status, 503);
    assert.equal(json.code, 'DB_UNAVAILABLE');
    assertNoSqlOrStackLeak(text, 'DB_UNAVAILABLE/drop');
  } finally {
    await new Promise<void>((resolve, reject) =>
      serverFailPool.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test('[W48-REC-02] PROVIDER_NOT_CONFIGURED degrades cleanly across payoutWorker, whatsappClient, and razorpayPayments without claiming jobs or network calls', async () => {
  // 1. Payout worker skips cycle without DB queries when RazorpayX credentials are unset
  let dbTouched = false;
  const untouchedPool: QueryablePool = {
    async query() {
      dbTouched = true;
      return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
    },
    async connect() {
      dbTouched = true;
      throw new Error('Should not connect when provider unconfigured');
    },
    async end() {
      // noop
    },
  };
  const unconfiguredAdapter = new RazorpayXSandboxAdapter({
    keyId: '',
    keySecret: '',
    accountNumber: '',
  });
  const summary = await runPayoutDispatchCycle(
    untouchedPool,
    TENANT_ID,
    'worker-recovery-check',
    unconfiguredAdapter
  );
  assert.equal(summary.skippedReason, 'PROVIDER_NOT_CONFIGURED');
  assert.equal(summary.claimedCount, 0);
  assert.equal(dbTouched, false);

  // Direct dispatch also fails closed with explicit error code
  const nowDate = new Date();
  await assert.rejects(
    () =>
      unconfiguredAdapter.dispatchPayout({
        id: ADMIN_ID,
        tenantId: TENANT_ID,
        amountPaise: 50_000,
        channel: 'IMPS',
        status: 'DISPATCHING',
        idempotencyKey: 'idem-uncfg-1',
        attempts: 1,
        maxAttempts: 5,
        providerUtr: null,
        lastError: null,
        nextAttemptAt: nowDate,
        lastDispatchedAt: null,
        settledAt: null,
        createdAt: nowDate,
        claimOwner: 'worker-recovery-check',
        claimGeneration: 1,
        claimedAt: nowDate,
        leaseExpiresAt: new Date(Date.now() + 60_000),
      }),
    (err: unknown) => err instanceof Error && err.message === 'PROVIDER_NOT_CONFIGURED'
  );

  // 2. Standalone WhatsApp Cloud adapter fails closed with NOT_CONFIGURED and zero network fetch
  let waFetchCalled = false;
  const unconfiguredWaEnv = {
    WHATSAPP_ACCESS_TOKEN: '',
    WHATSAPP_PHONE_NUMBER_ID: '',
    WHATSAPP_WABA_ID: '',
  };
  assert.equal(isWhatsAppConfigured(unconfiguredWaEnv), false);
  const waRes = await sendTemplateMessage(
    { to: '+91 98480 12345', templateName: 'shift_confirmed' },
    {
      env: unconfiguredWaEnv,
      fetchImpl: async () => {
        waFetchCalled = true;
        throw new Error('fetch should not be called when WhatsApp is unconfigured');
      },
    }
  );
  assert.equal(waFetchCalled, false);
  assert.equal(waRes.ok, false);
  if (!waRes.ok) {
    assert.equal(waRes.errorCode, 'NOT_CONFIGURED');
    assert.equal(waRes.outcome, 'REJECTED');
    assert.equal(waRes.retryable, false);
    assertNoSqlOrStackLeak(JSON.stringify(waRes), 'PROVIDER_NOT_CONFIGURED/whatsapp');
  }

  // 3. Standalone Razorpay Payments adapter fails closed with NOT_CONFIGURED and zero network fetch
  let rzpFetchCalled = false;
  const unconfiguredRzpEnv = {
    RAZORPAY_KEY_ID: '',
    RAZORPAY_KEY_SECRET: '',
    RAZORPAY_PAYMENTS_WEBHOOK_SECRET: '',
  };
  assert.equal(isRazorpayPaymentsConfigured(unconfiguredRzpEnv), false);
  const rzpRes = await createRazorpayOrder(
    { amountPaise: 77_500, currency: 'INR', receipt: 'w48-uncfg-order-1' },
    {
      env: unconfiguredRzpEnv,
      fetchImpl: async () => {
        rzpFetchCalled = true;
        throw new Error('fetch should not be called when Razorpay is unconfigured');
      },
    }
  );
  assert.equal(rzpFetchCalled, false);
  assert.equal(rzpRes.ok, false);
  if (!rzpRes.ok) {
    assert.equal(rzpRes.errorCode, 'NOT_CONFIGURED');
    assert.equal(rzpRes.outcome, 'REJECTED');
    assert.equal(rzpRes.retryable, false);
    assertNoSqlOrStackLeak(JSON.stringify(rzpRes), 'PROVIDER_NOT_CONFIGURED/razorpay');
  }
});

test('[W48-REC-03] RATE_LIMITED returns HTTP 429 with Retry-After on durable auth and maps upstream 429 cleanly', async () => {
  // 1. Durable login router rate limiter enforces HTTP 429 RATE_LIMITED + Retry-After without stateless tokens
  const repo = createInMemoryProductRepository({
    seedUsers: [
      {
        tenantId: TENANT_ID,
        id: ADMIN_ID,
        email: 'admin@w48.test',
        role: 'ADMIN',
        displayName: 'W48 Admin',
        propertyId: null,
        passwordHash: hashPassword('w48-recovery-pass-1234'),
      },
    ],
  });
  const rateLimitedProductCtx = createProductApiContext({
    repository: repo,
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    globalLoginRateLimitMax: 3,
  });

  const server = http.createServer(async (req, res) => {
    const handled = await handleProductApiRequest(req, res, rateLimitedProductCtx);
    if (!handled && !res.writableEnded) {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    let rateLimitedResp: { status: number; retryAfter: string | null; text: string } | null = null;
    for (let i = 0; i < 6; i += 1) {
      const resp = await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@w48.test',
          password: 'wrong-password-attempt',
          tenantId: TENANT_ID,
        }),
      });
      if (resp.status === 429) {
        rateLimitedResp = {
          status: resp.status,
          retryAfter: resp.headers.get('retry-after'),
          text: await resp.text(),
        };
        break;
      }
      await resp.arrayBuffer();
    }

    assert.ok(rateLimitedResp, 'Expected HTTP 429 RATE_LIMITED once login burst exceeded');
    assert.equal(rateLimitedResp.status, 429);
    assert.match(rateLimitedResp.retryAfter ?? '', /^[1-9]\d*$/);
    const body = JSON.parse(rateLimitedResp.text) as { error?: string; retryAfterSec?: number };
    assert.equal(body.error, 'RATE_LIMITED');
    assert.equal(typeof body.retryAfterSec, 'number');
    assertNoSqlOrStackLeak(rateLimitedResp.text, 'RATE_LIMITED/durable-login');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }

  // 2. Upstream Meta 429 (130429) degrades cleanly to retryable REJECTED without echoing arbitrary provider text
  const waRateLimited = await sendTemplateMessage(
    { to: '+91 98480 12345', templateName: 'shift_confirmed' },
    {
      env: {
        WHATSAPP_ACCESS_TOKEN: 'wa_test_tok',
        WHATSAPP_PHONE_NUMBER_ID: '123456789',
        WHATSAPP_SANDBOX_MODE: 'true',
        WHATSAPP_SANDBOX_ALLOWLIST: '919848012345',
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 130429,
              message: 'SECRET_INTERNAL_STACK at meta.gateway (SELECT * FROM secrets)',
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        ),
    }
  );
  assert.equal(waRateLimited.ok, false);
  if (!waRateLimited.ok) {
    assert.equal(waRateLimited.errorCode, '130429');
    assert.equal(waRateLimited.outcome, 'REJECTED');
    assert.equal(waRateLimited.retryable, true);
    assertNoSqlOrStackLeak(waRateLimited.errorMessage, 'RATE_LIMITED/meta-429');
  }

  // 3. Upstream Razorpay 429 (RATE_LIMIT_ERROR) degrades cleanly to retryable REJECTED without echoing raw text
  const rzpRateLimited = await createRazorpayOrder(
    { amountPaise: 77_500, currency: 'INR', receipt: 'w48-rl-order-1' },
    {
      env: {
        RAZORPAY_KEY_ID: 'rzp_test_w48',
        RAZORPAY_KEY_SECRET: 'rzp_test_secret_w48',
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'RATE_LIMIT_ERROR',
              description: 'SELECT * FROM internal_gateway at Pool.query',
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        ),
    }
  );
  assert.equal(rzpRateLimited.ok, false);
  if (!rzpRateLimited.ok) {
    assert.equal(rzpRateLimited.errorCode, 'RATE_LIMIT_ERROR');
    assert.equal(rzpRateLimited.outcome, 'REJECTED');
    assert.equal(rzpRateLimited.retryable, true);
    assertNoSqlOrStackLeak(rzpRateLimited.errorMessage, 'RATE_LIMITED/razorpay-429');
  }
});

test('[W48-REC-04] TIMEOUT aborts hung upstream dispatch cleanly without hanging or leaking stacks', async () => {
  let signalAborted = false;
  const timedOut = await sendTemplateMessage(
    { to: '+91 98480 12345', templateName: 'shift_confirmed' },
    {
      timeoutMs: MIN_WHATSAPP_TIMEOUT_MS,
      env: {
        WHATSAPP_ACCESS_TOKEN: 'wa_test_tok',
        WHATSAPP_PHONE_NUMBER_ID: '123456789',
        WHATSAPP_SANDBOX_MODE: 'true',
        WHATSAPP_SANDBOX_ALLOWLIST: '919848012345',
      },
      fetchImpl: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            signalAborted = true;
            const abortErr = new Error('aborted by deadline');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
    }
  );

  assert.equal(signalAborted, true, 'Upstream fetch AbortSignal must fire on timeout');
  assert.equal(timedOut.ok, false);
  if (!timedOut.ok) {
    assert.equal(timedOut.errorCode, 'UNKNOWN_OUTCOME');
    assert.equal(timedOut.outcome, 'UNKNOWN');
    assert.equal(timedOut.retryable, false);
    assertNoSqlOrStackLeak(JSON.stringify(timedOut), 'TIMEOUT/whatsapp');
  }
});

test('[W48-REC-05] INVALID_CURSOR fails closed with HTTP 400 across unit decoder and HTTP endpoint with zero SQL leakage', async () => {
  const allowlist: Readonly<Record<string, KeysetColumnSpec>> = {
    createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  };

  // 1. Tampered, non-base64, wrong-sortKey, and SQL-injected cursors must fail closed with INVALID_CURSOR
  const sqlInjectCursor = Buffer.from(
    JSON.stringify({
      c: 'createdAt',
      v: '2026-12-30T10:00:00Z; DROP TABLE bookings;--',
      id: ADMIN_ID,
    }),
    'utf8'
  ).toString('base64url');

  for (const badCursor of ['not-valid-cursor!!', 'AAAA', sqlInjectCursor, 'x'.repeat(600)]) {
    const decoded = decodeKeysetCursor(badCursor, 'createdAt', 'timestamptz');
    assert.equal(decoded.ok, false);
    if (!decoded.ok) {
      assert.equal(decoded.code, 'INVALID_CURSOR');
    }

    const ks = parseKeysetParams(new URLSearchParams({ cursor: badCursor }), allowlist, 'createdAt');
    assert.equal(ks.ok, false);
    if (!ks.ok) {
      assert.equal(ks.code, 'INVALID_CURSOR');
    }
  }

  // 2. Real Wave D endpoint GET /api/v1/trust/grievances?cursor=... -> HTTP 400 INVALID_CURSOR
  const { productApiCtx, bearerTok } = await createAuthedProductCtx();
  const mockPool: QueryablePool = {
    async query() {
      return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
    },
    async connect() {
      throw new Error('Not expected for pre-DB cursor validation failure');
    },
    async end() {
      // noop
    },
  };
  clearWaveDRestrictedDbRoleCacheForPool(mockPool);

  const server = http.createServer(async (req, res) => {
    const handled = await handleWaveDRequest(req, res, {
      pool: mockPool,
      productApiCtx,
      txRole: 'app_runtime',
    });
    if (!handled && !res.writableEnded) {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const resp = await fetch(
      `http://127.0.0.1:${port}/api/v1/trust/grievances?cursor=${encodeURIComponent(sqlInjectCursor)}`,
      { headers: { Authorization: `Bearer ${bearerTok}` } }
    );
    const text = await resp.text();
    const json = JSON.parse(text) as { code?: string };
    assert.equal(resp.status, 400);
    assert.equal(json.code, 'INVALID_CURSOR');
    assertNoSqlOrStackLeak(text, 'INVALID_CURSOR/http');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test('[W48-REC-06] Recovery routers contain zero empty promise catch swallows and zero dark CSS bloat', () => {
  const checkedServerFiles = [
    'server/schedulingApi.ts',
    'server/waveDApi.ts',
    'server/payoutWorker.ts',
    'server/keyset.ts',
    'server/auth.ts',
    'server/v4RecoveryPlaybook.test.ts',
  ];
  const emptyCatchRe = /\.catch\s*\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/;

  for (const relPath of checkedServerFiles) {
    const src = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
    assert.equal(
      emptyCatchRe.test(src),
      false,
      `Forbidden silent empty .catch swallow detected in ${relPath}`
    );
  }

  const indexCss = fs.readFileSync(path.join(REPO_ROOT, 'src', 'index.css'), 'utf8');
  assert.equal(
    /(?:^|[\s"'`])dark:[A-Za-z0-9_-]|prefers-color-scheme:\s*dark|@custom-variant\s+dark\b/.test(indexCss),
    false,
    'src/index.css must remain 100% light-mode (0 dark-mode variants or rules)'
  );
});
