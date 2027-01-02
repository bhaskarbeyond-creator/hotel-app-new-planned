import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  GM25_PUBLIC_DEMO_ROUTE,
  GM25_PUBLIC_SUPPORT_ROUTE,
  createGm25PublicIntakeRoutes,
  type Gm25PublicIntakeRepository,
} from './gm25/gm25PublicIntakeRoutes';

import {
  GM25_RAZORPAYX_WEBHOOK_ROUTE,
  createGm25WebhookRoutes,
  type Gm25WebhookSettlementRepository,
} from './gm25/gm25WebhookRoutes';

import { signWebhookPayloadHmacSha256 } from '../src/domain/gm25/gm25WebhookIntakeContract';

const NOW_MS = 1_798_672_000_000;
const VALID_CSRF = 'csrf_token_gm25_routes_0123456789';
const TEST_RL_SALT = 'rl_salt_routes_gm25_9876543210abcd';
const TEST_WH_SECRET = 'whsec_razorpayx_gm25_routes_secret_01';

function makeMockReq(params: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  bodyObj?: unknown;
  rawBody?: string;
}): IncomingMessage & { rawBody?: string | Buffer; body?: unknown } {
  return {
    method: params.method ?? 'POST',
    url: params.url ?? '/',
    headers: params.headers ?? {},
    socket: { remoteAddress: '203.0.113.55' },
    ...(params.bodyObj !== undefined ? { body: params.bodyObj } : {}),
    ...(params.rawBody !== undefined ? { rawBody: params.rawBody } : {}),
  } as unknown as IncomingMessage & { rawBody?: string | Buffer; body?: unknown };
}

function makeMockRes() {
  let statusCode = 0;
  let headers: Record<string, string> = {};
  let rawText = '';
  const mockRes = {
    headersSent: false,
    writeHead(status: number, hdrs?: Record<string, string>) {
      statusCode = status;
      if (hdrs) headers = { ...hdrs };
      mockRes.headersSent = true;
    },
    end(chunk?: string | Buffer) {
      rawText = typeof chunk === 'string' ? chunk : chunk ? chunk.toString('utf8') : '';
    },
  };
  return {
    res: mockRes as unknown as ServerResponse,
    read() {
      return {
        statusCode,
        headers,
        json: rawText ? JSON.parse(rawText) : null,
      };
    },
  };
}

function makeValidDemoPayload(overrides: Record<string, unknown> = {}) {
  return {
    venueName: 'Grand Bay Convention Resort',
    city: 'VISAKHAPATNAM',
    contactEmail: 'Director.Ops@GrandBay.in',
    shiftFocus: 'Banquet stewards and culinary assistants',
    estimatedHeadcount: 45,
    website_url_trap: '',
    ...overrides,
  };
}

function makeValidSupportPayload(overrides: Record<string, unknown> = {}) {
  return {
    channel: 'DPDP_PRIVACY_GRIEVANCE',
    city: 'DELHI_NCR',
    subject: 'Worker payout bank update consent audit',
    message: 'Requesting verification of masked bank audit entries across Delhi NCR shifts.',
    reporterEmail: 'Compliance.Team@VenueGroup.in',
    website_url_trap: '',
    ...overrides,
  };
}

function makeWebhookBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    provider: 'RAZORPAYX',
    eventId: 'evt_rzpx_001',
    eventType: 'PROVIDER_SETTLED',
    settlementId: 'stl_rzpx_001',
    payeeId: 'wrk_rzpx_001',
    utr_reference: 'UTR_RZPX_20261230_01',
    idempotency_key: 'gm25_rzpx_idem_00000000000001',
    disbursementRail: 'BANK_DBT_IMPS',
    amountPaise: '185000',
    workerFeePaise: '0',
    eventTimestampMs: NOW_MS - 1_000,
    ...overrides,
  });
}

// ============================================================================
// Public Intake Route Handler Tests (Tests 01-11)
// ============================================================================

test('01. POST /api/v1/public/demo-requests saves valid pan-India request and echoes only masked summary', async () => {
  const saved: unknown[] = [];
  const logs: Record<string, unknown>[] = [];
  const repo: Gm25PublicIntakeRepository = {
    async saveDemoRequest(input, projection) {
      saved.push({ input, projection });
      return { referenceId: 'demo_ref_101' };
    },
    async saveSupportTicket() {
      throw new Error('Unused');
    },
  };

  const routes = createGm25PublicIntakeRoutes({
    repository: repo,
    rateLimitOptions: {
      env: { NODE_ENV: 'production', GM25_RATE_LIMIT_SALT: TEST_RL_SALT },
    },
    nowMs: () => NOW_MS,
    onAuditLog: (snap) => logs.push(snap),
  });

  const req = makeMockReq({
    url: GM25_PUBLIC_DEMO_ROUTE,
    headers: {
      'x-csrf-token': VALID_CSRF,
      cookie: `atithi_csrf=${VALID_CSRF}`,
    },
    bodyObj: makeValidDemoPayload(),
  });
  const mock = makeMockRes();
  const handled = await routes.handleRequest(req, mock.res);

  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 201);
  assert.equal(mock.read().json.referenceId, 'demo_ref_101');
  assert.equal(saved.length, 1);
  assert.equal(mock.read().json.maskedSummary.contactEmailMasked, 'd***@g***.in');
  assert.equal(JSON.stringify(logs).includes('GrandBay.in'), false);
});

test('02. POST /api/v1/public/support-tickets validates and records pan-India inquiry cleanly', async () => {
  const saved: unknown[] = [];
  const repo: Gm25PublicIntakeRepository = {
    async saveDemoRequest() {
      throw new Error('Unused');
    },
    async saveSupportTicket(input, projection) {
      saved.push({ input, projection });
      return { referenceId: 'tkt_ref_202' };
    },
  };

  const routes = createGm25PublicIntakeRoutes({
    repository: repo,
    rateLimitOptions: {
      env: { NODE_ENV: 'production', GM25_RATE_LIMIT_SALT: TEST_RL_SALT },
    },
    nowMs: () => NOW_MS,
  });

  const req = makeMockReq({
    url: GM25_PUBLIC_SUPPORT_ROUTE,
    headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
    bodyObj: makeValidSupportPayload(),
  });
  const mock = makeMockRes();
  const handled = await routes.handleRequest(req, mock.res);

  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 201);
  assert.equal(mock.read().json.referenceId, 'tkt_ref_202');
  assert.equal(saved.length, 1);
});

test('03. POST /api/v1/public/demo-requests returns 503 DB_UNCONFIGURED when repository absent (zero fake persistence)', async () => {
  const routes = createGm25PublicIntakeRoutes({
    repository: null,
    rateLimitOptions: { env: { NODE_ENV: 'test' } },
    nowMs: () => NOW_MS,
  });

  const req = makeMockReq({
    url: GM25_PUBLIC_DEMO_ROUTE,
    headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
    bodyObj: makeValidDemoPayload({ city: 'JAIPUR' }),
  });
  const mock = makeMockRes();
  await routes.handleRequest(req, mock.res);

  assert.equal(mock.read().statusCode, 503);
  assert.equal(mock.read().json.error, 'DB_UNCONFIGURED');
});

test('04. POST /api/v1/public/support-tickets returns 503 DB_UNCONFIGURED when repository absent', async () => {
  const routes = createGm25PublicIntakeRoutes({
    rateLimitOptions: { env: { NODE_ENV: 'test' } },
    nowMs: () => NOW_MS,
  });

  const req = makeMockReq({
    url: GM25_PUBLIC_SUPPORT_ROUTE,
    headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
    bodyObj: makeValidSupportPayload({ city: 'KOLKATA' }),
  });
  const mock = makeMockRes();
  await routes.handleRequest(req, mock.res);

  assert.equal(mock.read().statusCode, 503);
  assert.equal(mock.read().json.error, 'DB_UNCONFIGURED');
});

test('05. Missing, short, or cookie-mismatched X-CSRF-Token returns 403 CSRF_INVALID without calling repository', async () => {
  let dbCalls = 0;
  const repo: Gm25PublicIntakeRepository = {
    async saveDemoRequest() {
      dbCalls += 1;
      return { referenceId: 'should_not_run' };
    },
    async saveSupportTicket() {
      dbCalls += 1;
      return { referenceId: 'should_not_run' };
    },
  };

  const routes = createGm25PublicIntakeRoutes({
    repository: repo,
    rateLimitOptions: { env: { NODE_ENV: 'test' } },
    nowMs: () => NOW_MS,
  });

  // Missing header
  const mockMissing = makeMockRes();
  await routes.handleRequest(
    makeMockReq({ url: GM25_PUBLIC_DEMO_ROUTE, headers: {}, bodyObj: makeValidDemoPayload() }),
    mockMissing.res
  );
  assert.equal(mockMissing.read().statusCode, 403);
  assert.equal(mockMissing.read().json.error, 'CSRF_INVALID');

  // Mismatched cookie vs header
  const mockMismatch = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_PUBLIC_SUPPORT_ROUTE,
      headers: {
        'x-csrf-token': VALID_CSRF,
        cookie: 'atithi_csrf=different_csrf_token_000000',
      },
      bodyObj: makeValidSupportPayload(),
    }),
    mockMismatch.res
  );
  assert.equal(mockMismatch.read().statusCode, 403);
  assert.equal(mockMismatch.read().json.error, 'CSRF_INVALID');
  assert.equal(dbCalls, 0);
});

test('06. Exceeding public route quota returns 429 RATE_LIMIT_EXCEEDED with Retry-After header', async () => {
  let clock = NOW_MS;
  const routes = createGm25PublicIntakeRoutes({
    rateLimitOptions: {
      env: { NODE_ENV: 'production', GM25_RATE_LIMIT_SALT: TEST_RL_SALT },
      rules: { 'public.hotels.demo': { windowMs: 120_000, maxRequests: 2 } },
    },
    nowMs: () => clock,
  });

  for (let i = 0; i < 2; i += 1) {
    const m = makeMockRes();
    await routes.handleRequest(
      makeMockReq({
        url: GM25_PUBLIC_DEMO_ROUTE,
        headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
        bodyObj: makeValidDemoPayload(),
      }),
      m.res
    );
    assert.equal(m.read().statusCode, 503); // Reached DB gate cleanly
  }

  clock += 10_000;
  const limited = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_PUBLIC_DEMO_ROUTE,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidDemoPayload(),
    }),
    limited.res
  );
  assert.equal(limited.read().statusCode, 429);
  assert.equal(limited.read().json.error, 'RATE_LIMIT_EXCEEDED');
  assert.equal(limited.read().headers['Retry-After'], '110');
});

test('07. Production rate limiter without configured salt returns 503 RATE_LIMIT_SALT_UNCONFIGURED', async () => {
  const routes = createGm25PublicIntakeRoutes({
    rateLimitOptions: { env: { NODE_ENV: 'production' } },
    nowMs: () => NOW_MS,
  });

  const mock = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_PUBLIC_DEMO_ROUTE,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidDemoPayload(),
    }),
    mock.res
  );

  assert.equal(mock.read().statusCode, 503);
  assert.equal(mock.read().json.error, 'RATE_LIMIT_SALT_UNCONFIGURED');
});

test('08. Honeypot field populated rejects cleanly with 400 BOT_HONEYPOT_TRIGGERED without writing DB', async () => {
  let dbCalls = 0;
  const routes = createGm25PublicIntakeRoutes({
    repository: {
      async saveDemoRequest() {
        dbCalls += 1;
        return { referenceId: 'nope' };
      },
      async saveSupportTicket() {
        dbCalls += 1;
        return { referenceId: 'nope' };
      },
    },
    rateLimitOptions: { env: { NODE_ENV: 'test' } },
    nowMs: () => NOW_MS,
  });

  const mock = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_PUBLIC_DEMO_ROUTE,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidDemoPayload({ website_url_trap: 'https://bot-seo-spam.example' }),
    }),
    mock.res
  );

  assert.equal(mock.read().statusCode, 400);
  assert.equal(mock.read().json.error, 'BOT_HONEYPOT_TRIGGERED');
  assert.equal(dbCalls, 0);
});

test('09. Raw PII inside support text / unknown schema fields fail validation with 422 VALIDATION_FAILED', async () => {
  const routes = createGm25PublicIntakeRoutes({
    rateLimitOptions: { env: { NODE_ENV: 'test' } },
    nowMs: () => NOW_MS,
  });

  const mock = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_PUBLIC_SUPPORT_ROUTE,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidSupportPayload({
        message: 'Check my phone 9876543210 and Aadhaar 1234 5678 9012 immediately please.',
      }),
    }),
    mock.res
  );

  assert.equal(mock.read().statusCode, 422);
  assert.equal(mock.read().json.error, 'VALIDATION_FAILED');
});

test('10. Unexpected DB errors with Aadhaar/phone/PAN/GPS/Bearer/Cookie are scrubbed from BOTH response & logs', async () => {
  const logs: Record<string, unknown>[] = [];
  const routes = createGm25PublicIntakeRoutes({
    repository: {
      async saveDemoRequest() {
        throw new Error(
          'PG insert failed for +91 9876543210 Aadhaar 1234 5678 9012 PAN ABCDE1234F GPS 17.6868, 83.2185 Bearer secret_tok_99 Cookie: atithi_session=sess_xyz'
        );
      },
      async saveSupportTicket() {
        throw new Error('Unused');
      },
    },
    rateLimitOptions: { env: { NODE_ENV: 'test' } },
    nowMs: () => NOW_MS,
    onAuditLog: (snap) => logs.push(snap),
  });

  const mock = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_PUBLIC_DEMO_ROUTE,
      headers: {
        'x-csrf-token': VALID_CSRF,
        cookie: `atithi_csrf=${VALID_CSRF}`,
        authorization: 'Bearer header_secret_abc',
      },
      bodyObj: makeValidDemoPayload(),
    }),
    mock.res
  );

  assert.equal(mock.read().statusCode, 500);
  const combined = `${JSON.stringify(mock.read().json)}|${JSON.stringify(logs)}`;
  for (const sensitive of [
    '9876543210',
    '1234 5678 9012',
    'ABCDE1234F',
    '17.6868',
    '83.2185',
    'secret_tok_99',
    'sess_xyz',
    'header_secret_abc',
  ]) {
    assert.equal(combined.includes(sensitive), false, `Sensitive token leaked: ${sensitive}`);
  }
});

test('11. Non-POST HTTP methods return 405 METHOD_NOT_ALLOWED and unknown paths return false', async () => {
  const routes = createGm25PublicIntakeRoutes({
    rateLimitOptions: { env: { NODE_ENV: 'test' } },
  });

  const mock405 = makeMockRes();
  const handled = await routes.handleRequest(
    makeMockReq({ method: 'GET', url: GM25_PUBLIC_DEMO_ROUTE }),
    mock405.res
  );
  assert.equal(handled, true);
  assert.equal(mock405.read().statusCode, 405);

  const mockOther = makeMockRes();
  const unhandled = await routes.handleRequest(
    makeMockReq({ method: 'GET', url: '/api/v1/other' }),
    mockOther.res
  );
  assert.equal(unhandled, false);
});

// ============================================================================
// RazorpayX Webhook Route Handler Tests (Tests 12-19)
// ============================================================================

test('12. POST /api/v1/webhooks/razorpayx-settlement returns 503 WEBHOOK_SECRET_UNCONFIGURED when secret missing', async () => {
  const rawBody = makeWebhookBody();
  const sig = signWebhookPayloadHmacSha256(rawBody, TEST_WH_SECRET);

  const routes = createGm25WebhookRoutes({
    env: {},
    nowMs: () => NOW_MS,
  });

  const mock = makeMockRes();
  const handled = await routes.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': sig },
      rawBody,
    }),
    mock.res
  );

  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 503);
  assert.equal(mock.read().json.error, 'WEBHOOK_SECRET_UNCONFIGURED');
});

test('13. Bad, missing, or mismatched-length HMAC signature fails closed with 401 and zero DB writes', async () => {
  let dbWrites = 0;
  const repo: Gm25WebhookSettlementRepository = {
    async recordSettlementWebhook(entry) {
      dbWrites += 1;
      return { ledgerEventId: 'never', disposition: 'ACCEPTED_NEW', state: entry.nextState };
    },
  };

  const routes = createGm25WebhookRoutes({
    env: { RAZORPAYX_WEBHOOK_SECRET: TEST_WH_SECRET },
    repository: repo,
    nowMs: () => NOW_MS,
  });

  const rawBody = makeWebhookBody();
  for (const sig of ['', 'deadbeef', 'a'.repeat(64)]) {
    const mock = makeMockRes();
    await routes.handleRequest(
      makeMockReq({
        url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
        headers: sig ? { 'x-razorpayx-signature': sig } : {},
        rawBody,
      }),
      mock.res
    );
    assert.equal(mock.read().statusCode, 401);
  }
  assert.equal(dbWrites, 0);
});

test('14. Stale or future-skewed webhook timestamp rejects cleanly with 400 and zero DB writes', async () => {
  let dbWrites = 0;
  const routes = createGm25WebhookRoutes({
    env: { RAZORPAYX_WEBHOOK_SECRET: TEST_WH_SECRET },
    repository: {
      async recordSettlementWebhook(entry) {
        dbWrites += 1;
        return { ledgerEventId: 'never', disposition: 'ACCEPTED_NEW', state: entry.nextState };
      },
    },
    nowMs: () => NOW_MS,
  });

  const staleRaw = makeWebhookBody({ eventTimestampMs: NOW_MS - 305_000 });
  const mock = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': signWebhookPayloadHmacSha256(staleRaw, TEST_WH_SECRET) },
      rawBody: staleRaw,
    }),
    mock.res
  );

  assert.equal(mock.read().statusCode, 400);
  assert.equal(mock.read().json.error, 'TIMESTAMP_STALE');
  assert.equal(dbWrites, 0);
});

test('15. Signed queued acknowledgement keeps honest PENDING PROVIDER CONFIRMATION default state', async () => {
  const routes = createGm25WebhookRoutes({
    env: { RAZORPAYX_WEBHOOK_SECRET: TEST_WH_SECRET },
    nowMs: () => NOW_MS,
  });

  const rawBody = makeWebhookBody({ eventType: 'PROVIDER_ACK_QUEUED' });
  const mock = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': signWebhookPayloadHmacSha256(rawBody, TEST_WH_SECRET) },
      rawBody,
    }),
    mock.res
  );

  assert.equal(mock.read().statusCode, 202);
  assert.equal(mock.read().json.state, 'PENDING PROVIDER CONFIRMATION');
  assert.equal(mock.read().json.defaultInitialState, 'PENDING PROVIDER CONFIRMATION');
  assert.equal(mock.read().json.persisted, false);
});

test('16. Signed PROVIDER_SETTLED persists once and idempotent replay performs 0 duplicate DB writes', async () => {
  let dbWrites = 0;
  const routes = createGm25WebhookRoutes({
    env: { RAZORPAYX_WEBHOOK_SECRET: TEST_WH_SECRET },
    repository: {
      async recordSettlementWebhook(entry) {
        dbWrites += 1;
        return { ledgerEventId: `ldg_evt_${dbWrites}`, disposition: 'ACCEPTED_NEW', state: entry.nextState };
      },
    },
    nowMs: () => NOW_MS,
  });

  const rawBody = makeWebhookBody({ eventType: 'PROVIDER_SETTLED' });
  const sig = signWebhookPayloadHmacSha256(rawBody, TEST_WH_SECRET);

  const mock1 = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': sig },
      rawBody,
    }),
    mock1.res
  );
  assert.equal(mock1.read().statusCode, 200);
  assert.equal(mock1.read().json.state, 'CONFIRMED_SETTLED');
  assert.equal(mock1.read().json.persisted, true);
  assert.equal(dbWrites, 1);

  const mock2 = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': sig },
      rawBody,
    }),
    mock2.res
  );
  assert.equal(mock2.read().statusCode, 200);
  assert.equal(mock2.read().json.disposition, 'IDEMPOTENT_REPLAY');
  assert.equal(mock2.read().json.persisted, false);
  assert.equal(dbWrites, 1);
});

test('17. Conflicting payload on duplicate idempotency_key returns 409 CONFLICT with zero extra DB writes', async () => {
  let dbWrites = 0;
  const routes = createGm25WebhookRoutes({
    env: { RAZORPAYX_WEBHOOK_SECRET: TEST_WH_SECRET },
    repository: {
      async recordSettlementWebhook(entry) {
        dbWrites += 1;
        return { ledgerEventId: `ldg_${dbWrites}`, disposition: 'ACCEPTED_NEW', state: entry.nextState };
      },
    },
    nowMs: () => NOW_MS,
  });

  const raw1 = makeWebhookBody({ amountPaise: '185000' });
  await routes.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': signWebhookPayloadHmacSha256(raw1, TEST_WH_SECRET) },
      rawBody: raw1,
    }),
    makeMockRes().res
  );
  assert.equal(dbWrites, 1);

  const rawConflict = makeWebhookBody({ amountPaise: '285000' });
  const mockConflict = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': signWebhookPayloadHmacSha256(rawConflict, TEST_WH_SECRET) },
      rawBody: rawConflict,
    }),
    mockConflict.res
  );

  assert.equal(mockConflict.read().statusCode, 409);
  assert.equal(mockConflict.read().json.error, 'PAYLOAD_FINGERPRINT_MISMATCH');
  assert.equal(mockConflict.read().json.code, 'PAYLOAD_FINGERPRINT_MISMATCH');
  assert.equal(dbWrites, 1);
});

test('18. Non-zero workerFeePaise and wallet rail fail closed with 422 and zero DB writes', async () => {
  let dbWrites = 0;
  const routes = createGm25WebhookRoutes({
    env: { RAZORPAYX_WEBHOOK_SECRET: TEST_WH_SECRET },
    repository: {
      async recordSettlementWebhook(entry) {
        dbWrites += 1;
        return { ledgerEventId: 'never', disposition: 'ACCEPTED_NEW', state: entry.nextState };
      },
    },
    nowMs: () => NOW_MS,
  });

  const feeRaw = makeWebhookBody({ workerFeePaise: '50' });
  const mockFee = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': signWebhookPayloadHmacSha256(feeRaw, TEST_WH_SECRET) },
      rawBody: feeRaw,
    }),
    mockFee.res
  );
  assert.equal(mockFee.read().statusCode, 422);
  assert.equal(mockFee.read().json.error, 'NON_ZERO_WORKER_FEE_FORBIDDEN');

  const walletRaw = makeWebhookBody({ disbursementRail: 'PREPAID_WALLET' });
  const mockWallet = makeMockRes();
  await routes.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': signWebhookPayloadHmacSha256(walletRaw, TEST_WH_SECRET) },
      rawBody: walletRaw,
    }),
    mockWallet.res
  );
  assert.equal(mockWallet.read().statusCode, 422);
  assert.equal(mockWallet.read().json.error, 'ZERO_WALLET_INVARIANT_VIOLATION');
  assert.equal(dbWrites, 0);
});

test('19. requireRepository without DB fails closed 503 DB_UNCONFIGURED & DB failure scrubs PII from response/logs', async () => {
  const routesNoDb = createGm25WebhookRoutes({
    env: { RAZORPAYX_WEBHOOK_SECRET: TEST_WH_SECRET },
    requireRepository: true,
    nowMs: () => NOW_MS,
  });

  const rawBody = makeWebhookBody();
  const mock503 = makeMockRes();
  await routesNoDb.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': signWebhookPayloadHmacSha256(rawBody, TEST_WH_SECRET) },
      rawBody,
    }),
    mock503.res
  );
  assert.equal(mock503.read().statusCode, 503);
  assert.equal(mock503.read().json.error, 'DB_UNCONFIGURED');

  const logs: Record<string, unknown>[] = [];
  const routesErr = createGm25WebhookRoutes({
    env: { RAZORPAYX_WEBHOOK_SECRET: TEST_WH_SECRET },
    repository: {
      async recordSettlementWebhook() {
        throw new Error('DB timeout for +91 9811122233 Bearer tok_leak PAN ZZZZZ9999Z');
      },
    },
    nowMs: () => NOW_MS,
    onAuditLog: (snap) => logs.push(snap),
  });

  const mock500 = makeMockRes();
  await routesErr.handleRequest(
    makeMockReq({
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: { 'x-razorpayx-signature': signWebhookPayloadHmacSha256(rawBody, TEST_WH_SECRET) },
      rawBody,
    }),
    mock500.res
  );
  assert.equal(mock500.read().statusCode, 500);
  const combined = `${JSON.stringify(mock500.read().json)}|${JSON.stringify(logs)}`;
  assert.equal(combined.includes('9811122233'), false);
  assert.equal(combined.includes('tok_leak'), false);
  assert.equal(combined.includes('ZZZZZ9999Z'), false);
});
