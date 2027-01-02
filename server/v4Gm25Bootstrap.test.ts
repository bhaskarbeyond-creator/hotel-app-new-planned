import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  DEFAULT_GM25_SERVICE_NAME,
  GM25_BOOTSTRAP_ROUTES,
  SERVICE_SHUTTING_DOWN_CODE,
  createGm25Runtime,
  type Gm25BootstrapPoolLike,
} from './gm25/gm25Bootstrap';
import type { StructuredLogRecord } from './gm25/gm25Observability';
import { signWebhookPayloadHmacSha256 } from '../src/domain/gm25/gm25WebhookIntakeContract';

const NOW_MS = 1_798_750_000_000;
const VALID_CSRF = 'csrf_bootstrap_gm25_0123456789abcd';
const VALID_METRICS_TOKEN = 'gm25-bootstrap-metrics-token-prod-9981';
const VALID_WEBHOOK_SECRET = 'whsec_bootstrap_gm25_prod_secret_8812';
const VALID_RATE_LIMIT_SALT = 'rlsalt_bootstrap_gm25_prod_salt_7712';
const VALID_DATABASE_URL = 'postgres://gm25_svc:UltraSecretPgPass99@pg.internal:5432/atithiops_v4';

function makeMockReq(params: {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[]>;
  bodyObj?: unknown;
  rawBody?: string | Buffer;
}): IncomingMessage & { rawBody?: string | Buffer; body?: unknown } {
  return {
    method: params.method ?? 'GET',
    url: params.url ?? '/',
    headers: params.headers ?? {},
    socket: { remoteAddress: '203.0.113.77' },
    ...(params.bodyObj !== undefined ? { body: params.bodyObj } : {}),
    ...(params.rawBody !== undefined ? { rawBody: params.rawBody } : {}),
  } as unknown as IncomingMessage & { rawBody?: string | Buffer; body?: unknown };
}

function makeMockRes() {
  let statusCode = 0;
  const headers: Record<string, string> = {};
  let rawText = '';

  const res = {
    headersSent: false,
    setHeader(name: string, value: string | string[]) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value.join(',') : String(value);
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    writeHead(status: number, extraHeaders?: Record<string, string | string[] | number>) {
      statusCode = status;
      if (extraHeaders && typeof extraHeaders === 'object') {
        for (const [k, v] of Object.entries(extraHeaders)) {
          headers[k.toLowerCase()] = Array.isArray(v) ? v.join(',') : String(v);
        }
      }
      res.headersSent = true;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        rawText = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      }
    },
  };

  return {
    res: res as unknown as ServerResponse,
    read() {
      return {
        statusCode,
        headers,
        rawText,
        body: rawText ? JSON.parse(rawText) : null,
      };
    },
  };
}

function makeValidDemoBody(overrides: Record<string, unknown> = {}) {
  return {
    venueName: 'Bayview Palace Convention Center',
    city: 'MUMBAI',
    contactEmail: 'Operations.Head@BayviewPalace.in',
    shiftFocus: 'Banquet captains and culinary stewards',
    estimatedHeadcount: 50,
    website_url_trap: '',
    ...overrides,
  };
}

function makeValidSupportBody(overrides: Record<string, unknown> = {}) {
  return {
    channel: 'DPDP_PRIVACY_GRIEVANCE',
    city: 'BENGALURU',
    subject: 'Worker direct bank payout verification audit',
    message: 'Confirming zero worker fee compliance and UTR settlement finality.',
    reporterEmail: 'Audit.Desk@VenueGroup.in',
    website_url_trap: '',
    ...overrides,
  };
}

function makeSignedWebhookReq(overrides: Record<string, unknown> = {}, secret = VALID_WEBHOOK_SECRET) {
  const rawBody = JSON.stringify({
    provider: 'RAZORPAYX',
    eventId: 'evt_boot_001',
    eventType: 'PROVIDER_SETTLED',
    settlementId: 'stl_boot_001',
    payeeId: 'wrk_boot_001',
    utr_reference: 'UTR_BOOT_20261230_001',
    idempotency_key: 'gm25_boot_idem_00000000000001',
    disbursementRail: 'BANK_DBT_IMPS',
    amountPaise: '250000',
    workerFeePaise: '0',
    eventTimestampMs: NOW_MS - 1_000,
    ...overrides,
  });
  const sig = signWebhookPayloadHmacSha256(rawBody, secret);
  return {
    rawBody,
    req: makeMockReq({
      method: 'POST',
      url: GM25_BOOTSTRAP_ROUTES.WEBHOOK_RAZORPAYX,
      headers: {
        'x-razorpayx-signature': sig,
      },
      rawBody,
    }),
  };
}

function makeMockPool(options: { throwMessage?: string } = {}): {
  pool: Gm25BootstrapPoolLike;
  queries: Array<{ text: string; values: readonly unknown[] }>;
  getEndCalls: () => number;
} {
  const queries: Array<{ text: string; values: readonly unknown[] }> = [];
  let endCalls = 0;
  const settlements = new Map<string, Record<string, unknown>>();
  const webhooksSeen = new Map<string, { settlement_id: string; ledger_event_id: string; idempotency_key: string; utr_reference: string; payload_hash: string; state: string }>();

  const queryImpl = async <R = Record<string, unknown>>(
    text: string,
    values: readonly unknown[] = []
  ) => {
    queries.push({ text, values });
    if (options.throwMessage) {
      throw new Error(options.throwMessage);
    }

    if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK' || text.includes("set_config('app.tenant_id'")) {
      return { rows: [] as R[], rowCount: 0 };
    }
    if (text.includes('INSERT INTO public.gm25_public_demo_requests')) {
      return { rows: [{ reference_id: String(values[0]) } as unknown as R], rowCount: 1 };
    }
    if (text.includes('INSERT INTO public.gm25_public_support_tickets')) {
      return { rows: [{ reference_id: String(values[0]) } as unknown as R], rowCount: 1 };
    }
    if (text.includes('FROM public.gm25_settlement_webhooks')) {
      const idem = String(values[1]);
      const hit = webhooksSeen.get(idem);
      return { rows: hit ? ([hit] as unknown as R[]) : [], rowCount: hit ? 1 : 0 };
    }
    if (text.includes('FROM public.gm25_settlements')) {
      const row = settlements.get(String(values[1]));
      return { rows: row ? [row as R] : [], rowCount: row ? 1 : 0 };
    }
    if (text.includes('INSERT INTO public.gm25_settlements')) {
      settlements.set(String(values[1]), {settlement_id: String(values[1]), payee_id: String(values[2]), disbursement_rail: String(values[3]), amount_paise: String(values[4]), state: String(values[7]), version: 1});
      return {
        rows: [
          {
            settlement_id: String(values[1]),
            state: String(values[7]),
            version: 1,
          } as unknown as R,
        ],
        rowCount: 1,
      };
    }
    if (text.includes('INSERT INTO public.gm25_settlement_webhooks')) {
      const ledgerId = String(values[0]);
      const idem = String(values[8]);
      webhooksSeen.set(idem, {
        settlement_id: String(values[5]),
        ledger_event_id: ledgerId,
        idempotency_key: idem,
        utr_reference: String(values[7]),
        payload_hash: String(values[12]),
        state: String(values[13]),
      });
      return { rows: [{ ledger_event_id: ledgerId } as unknown as R], rowCount: 1 };
    }
    return { rows: [] as R[], rowCount: 0 };
  };

  const pool: Gm25BootstrapPoolLike = {
    query: queryImpl,
    async connect() {
      return {
        query: queryImpl,
        release() {
          // noop
        },
      };
    },
    async end() {
      endCalls += 1;
    },
  };

  return {
    pool,
    queries,
    getEndCalls: () => endCalls,
  };
}

test('01. Importing gm25Bootstrap has ZERO side effects (no app env reads, no timers, no auto-listen)', async () => {
  const trackedKeys = new Set([
    'GM25_METRICS_TOKEN',
    'GM25_WEBHOOK_SECRET',
    'RAZORPAYX_WEBHOOK_SECRET',
    'GM25_RATE_LIMIT_SALT',
    'DATABASE_URL',
  ]);
  const envReads: string[] = [];
  const originalEnvDescriptor = Object.getOwnPropertyDescriptor(process, 'env')!;
  const rawEnv = process.env;
  const originalSetInterval = globalThis.setInterval;
  const originalSetTimeout = globalThis.setTimeout;
  let timersCreated = 0;

  const envProxy = new Proxy(rawEnv, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && trackedKeys.has(prop)) {
        envReads.push(prop);
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  Object.defineProperty(process, 'env', {
    configurable: true,
    enumerable: true,
    get() {
      return envProxy;
    },
  });

  globalThis.setInterval = ((..._args: unknown[]) => {
    timersCreated += 1;
    throw new Error('setInterval forbidden during module import');
  }) as unknown as typeof setInterval;
  globalThis.setTimeout = ((..._args: unknown[]) => {
    timersCreated += 1;
    throw new Error('setTimeout forbidden during module import');
  }) as unknown as typeof setTimeout;

  try {
    const cacheBusterUrl = new URL(`./gm25/gm25Bootstrap.ts?importCheck=${Date.now()}`, import.meta.url).href;
    const mod = await import(cacheBusterUrl);
    assert.equal(typeof mod.createGm25Runtime, 'function');
    assert.deepEqual(envReads, []);
    assert.equal(timersCreated, 0);
  } finally {
    Object.defineProperty(process, 'env', originalEnvDescriptor);
    globalThis.setInterval = originalSetInterval;
    globalThis.setTimeout = originalSetTimeout;
  }
});

test('02. GET /api/v1/gm25/livez returns 200 alive even when completely unconfigured', async () => {
  const runtime = createGm25Runtime({
    env: {},
    pool: null,
    now: () => NOW_MS,
    uptimeSecFn: () => 42.125,
  });

  const mock = makeMockRes();
  const handled = await runtime.handleRequest(
    makeMockReq({ method: 'GET', url: GM25_BOOTSTRAP_ROUTES.LIVEZ }),
    mock.res
  );

  assert.equal(handled, true);
  const out = mock.read();
  assert.equal(out.statusCode, 200);
  assert.deepEqual(out.body, { status: 'alive', uptimeSec: 42.125 });
  assert.equal(out.headers['cache-control'], 'no-store');
  assert.match(out.headers['x-request-id'], /^req_[0-9a-f-]+$/);
});

test('03. Unconfigured runtime fails closed with 503 on public intake, webhook, readyz, and prod metrics', async () => {
  const runtime = createGm25Runtime({
    env: { NODE_ENV: 'production' },
    pool: null,
    now: () => NOW_MS,
  });

  // readyz -> 503 not_ready
  const readyRes = makeMockRes();
  await runtime.handleRequest(makeMockReq({ method: 'GET', url: GM25_BOOTSTRAP_ROUTES.READYZ }), readyRes.res);
  assert.equal(readyRes.read().statusCode, 503);
  assert.deepEqual(readyRes.read().body, {
    status: 'not_ready',
    checks: { db: false, webhookSecret: false, rateLimitSalt: false },
  });

  // prod metrics -> 503 METRICS_TOKEN_UNCONFIGURED
  const metricsRes = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'GET',
      url: GM25_BOOTSTRAP_ROUTES.METRICS,
      headers: { authorization: `Bearer ${VALID_METRICS_TOKEN}` },
    }),
    metricsRes.res
  );
  assert.equal(metricsRes.read().statusCode, 503);
  assert.equal(metricsRes.read().body.error, 'METRICS_TOKEN_UNCONFIGURED');

  // webhook -> 503 WEBHOOK_SECRET_UNCONFIGURED
  const webhookReq = makeSignedWebhookReq();
  const webhookRes = makeMockRes();
  await runtime.handleRequest(webhookReq.req, webhookRes.res);
  assert.equal(webhookRes.read().statusCode, 503);
  assert.equal(webhookRes.read().body.error, 'WEBHOOK_SECRET_UNCONFIGURED');

  // intake with rate limit salt in non-prod (still pool=null) -> 503 DB_UNCONFIGURED
  const noPoolNonProd = createGm25Runtime({
    env: { GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT },
    pool: null,
    now: () => NOW_MS,
  });
  const demoRes = makeMockRes();
  await noPoolNonProd.handleRequest(
    makeMockReq({
      method: 'POST',
      url: GM25_BOOTSTRAP_ROUTES.PUBLIC_DEMO,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidDemoBody(),
    }),
    demoRes.res
  );
  assert.equal(demoRes.read().statusCode, 503);
  assert.equal(demoRes.read().body.error, 'DB_UNCONFIGURED');

  const supportRes = makeMockRes();
  await noPoolNonProd.handleRequest(
    makeMockReq({
      method: 'POST',
      url: GM25_BOOTSTRAP_ROUTES.PUBLIC_SUPPORT,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidSupportBody(),
    }),
    supportRes.res
  );
  assert.equal(supportRes.read().statusCode, 503);
  assert.equal(supportRes.read().body.error, 'DB_UNCONFIGURED');
});

test('04. Production public intake without GM25_RATE_LIMIT_SALT fails closed with 503 RATE_LIMIT_SALT_UNCONFIGURED', async () => {
  const { pool } = makeMockPool();
  const runtime = createGm25Runtime({
    env: { NODE_ENV: 'production', GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET },
    pool,
    now: () => NOW_MS,
  });

  const mock = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'POST',
      url: GM25_BOOTSTRAP_ROUTES.PUBLIC_DEMO,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidDemoBody(),
    }),
    mock.res
  );

  assert.equal(mock.read().statusCode, 503);
  assert.equal(mock.read().body.error, 'RATE_LIMIT_SALT_UNCONFIGURED');
});

test('05. GET /api/v1/gm25/readyz returns 200 ONLY when DB + webhookSecret + rateLimitSalt are ALL configured', async () => {
  const { pool } = makeMockPool();

  const missingWebhook = createGm25Runtime({
    env: { GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT },
    pool,
  });
  const res1 = makeMockRes();
  await missingWebhook.handleRequest(makeMockReq({ url: GM25_BOOTSTRAP_ROUTES.READYZ }), res1.res);
  assert.equal(res1.read().statusCode, 503);
  assert.deepEqual(res1.read().body.checks, { db: true, webhookSecret: false, rateLimitSalt: true });

  const missingSalt = createGm25Runtime({
    env: { GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET },
    pool,
  });
  const res2 = makeMockRes();
  await missingSalt.handleRequest(makeMockReq({ url: GM25_BOOTSTRAP_ROUTES.READYZ }), res2.res);
  assert.equal(res2.read().statusCode, 503);
  assert.deepEqual(res2.read().body.checks, { db: true, webhookSecret: true, rateLimitSalt: false });

  const missingDbEvenWithUrl = createGm25Runtime({
    env: {
      DATABASE_URL: VALID_DATABASE_URL,
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
    pool: null,
  });
  const res3 = makeMockRes();
  await missingDbEvenWithUrl.handleRequest(makeMockReq({ url: GM25_BOOTSTRAP_ROUTES.READYZ }), res3.res);
  assert.equal(res3.read().statusCode, 503);
  assert.deepEqual(res3.read().body.checks, { db: false, webhookSecret: true, rateLimitSalt: true });

  const allReady = createGm25Runtime({
    env: {
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
    pool,
  });
  const res4 = makeMockRes();
  await allReady.handleRequest(makeMockReq({ url: GM25_BOOTSTRAP_ROUTES.READYZ }), res4.res);
  assert.equal(res4.read().statusCode, 200);
  assert.deepEqual(res4.read().body, {
    status: 'ready',
    checks: { db: true, webhookSecret: true, rateLimitSalt: true },
  });
});

test('06. GET /api/v1/gm25/readyz respects RAZORPAYX_WEBHOOK_SECRET and failing pingDb()', async () => {
  const { pool } = makeMockPool();

  const readyWithRzpx = createGm25Runtime({
    env: {
      RAZORPAYX_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
    pool,
    pingDb: async () => true,
  });
  const okRes = makeMockRes();
  await readyWithRzpx.handleRequest(makeMockReq({ url: GM25_BOOTSTRAP_ROUTES.READYZ }), okRes.res);
  assert.equal(okRes.read().statusCode, 200);

  const failedPing = createGm25Runtime({
    env: {
      RAZORPAYX_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
    pool,
    pingDb: async () => false,
  });
  const failRes = makeMockRes();
  await failedPing.handleRequest(makeMockReq({ url: GM25_BOOTSTRAP_ROUTES.READYZ }), failRes.res);
  assert.equal(failRes.read().statusCode, 503);
  assert.equal(failRes.read().body.checks.db, false);
});

test('07. GET /api/v1/gm25/metrics returns 403 on missing/wrong/length-mismatched tokens and 200 on valid token', async () => {
  const runtime = createGm25Runtime({
    env: {
      NODE_ENV: 'production',
      GM25_METRICS_TOKEN: VALID_METRICS_TOKEN,
    },
    now: () => NOW_MS,
  });

  const badHeadersList: Array<Record<string, string>> = [
    {},
    { authorization: 'Bearer short' },
    { authorization: 'Bearer ' + 'x'.repeat(256) },
    { 'x-metrics-token': VALID_METRICS_TOKEN + '_tampered' },
  ];

  for (const badHeaders of badHeadersList) {
    const res = makeMockRes();
    await runtime.handleRequest(
      makeMockReq({ method: 'GET', url: GM25_BOOTSTRAP_ROUTES.METRICS, headers: badHeaders }),
      res.res
    );
    const out = res.read();
    assert.equal(out.statusCode, 403);
    assert.equal(out.body.error, 'FORBIDDEN');
    assert.equal(out.rawText.includes(VALID_METRICS_TOKEN), false);
  }

  const validRes = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'GET',
      url: GM25_BOOTSTRAP_ROUTES.METRICS,
      headers: { authorization: `Bearer ${VALID_METRICS_TOKEN}` },
    }),
    validRes.res
  );
  const okOut = validRes.read();
  assert.equal(okOut.statusCode, 200);
  assert.equal(okOut.body.service, DEFAULT_GM25_SERVICE_NAME);
  assert.equal(okOut.body.readOnly, true);
  assert.equal(okOut.body.requests.clientError4xx >= 4, true);
});

test('08. X-Request-Id propagates validated correlation ID across all routes and rejects CRLF injection with 400', async () => {
  const logs: StructuredLogRecord[] = [];
  const { pool } = makeMockPool();
  const runtime = createGm25Runtime({
    env: {
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
      GM25_METRICS_TOKEN: VALID_METRICS_TOKEN,
    },
    pool,
    now: () => NOW_MS,
    logger: (_line, record) => logs.push(record),
  });

  const validCorr = 'req-w164-trace-abc12345';
  const livezRes = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'GET',
      url: GM25_BOOTSTRAP_ROUTES.LIVEZ,
      headers: { 'x-request-id': validCorr },
    }),
    livezRes.res
  );
  assert.equal(livezRes.read().statusCode, 200);
  assert.equal(livezRes.read().headers['x-request-id'], validCorr);

  const crlfRes = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'GET',
      url: GM25_BOOTSTRAP_ROUTES.LIVEZ,
      headers: { 'x-request-id': 'req-bad12345\r\nX-Injected: evil' },
    }),
    crlfRes.res
  );
  const crlfOut = crlfRes.read();
  assert.equal(crlfOut.statusCode, 400);
  assert.equal(crlfOut.body.error, 'CRLF_INJECTION_REJECTED');
  assert.equal(crlfOut.headers['x-request-id'], undefined);

  const encodedCrlfRes = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'GET',
      url: GM25_BOOTSTRAP_ROUTES.METRICS,
      headers: {
        authorization: `Bearer ${VALID_METRICS_TOKEN}`,
        'x-request-id': 'req-encoded-%0d%0a-attack',
      },
    }),
    encodedCrlfRes.res
  );
  assert.equal(encodedCrlfRes.read().statusCode, 400);
  assert.equal(encodedCrlfRes.read().body.error, 'CRLF_INJECTION_REJECTED');
  assert.equal(JSON.stringify(logs).includes('X-Injected'), false);
});

test('09. Configured public demo-requests & support-tickets persist via parameterized PG repositories', async () => {
  const { pool, queries } = makeMockPool();
  const runtime = createGm25Runtime({
    env: {
      NODE_ENV: 'production',
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
    pool,
    tenantId: 'pilot-mumbai-01',
    now: () => NOW_MS,
  });

  const demoRes = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'POST',
      url: GM25_BOOTSTRAP_ROUTES.PUBLIC_DEMO,
      headers: {
        'x-csrf-token': VALID_CSRF,
        cookie: `atithi_csrf=${VALID_CSRF}`,
        'x-request-id': 'req-demo-mumbai-01',
      },
      bodyObj: makeValidDemoBody(),
    }),
    demoRes.res
  );
  assert.equal(demoRes.read().statusCode, 201);
  assert.equal(demoRes.read().headers['x-request-id'], 'req-demo-mumbai-01');
  assert.equal(demoRes.read().body.maskedSummary.contactEmailMasked, 'o***@b***.in');

  const supportRes = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'POST',
      url: GM25_BOOTSTRAP_ROUTES.PUBLIC_SUPPORT,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidSupportBody(),
    }),
    supportRes.res
  );
  assert.equal(supportRes.read().statusCode, 201);

  assert.equal(queries.some((q) => q.text.includes('INSERT INTO public.gm25_public_demo_requests') && q.text.includes('$11')), true);
  assert.equal(queries.some((q) => q.text.includes('INSERT INTO public.gm25_public_support_tickets') && q.text.includes('$11')), true);
});

test('10. Configured RazorpayX settlement webhook verifies HMAC, persists once, deduplicates replay, and enforces ₹0 worker fee', async () => {
  const { pool, queries } = makeMockPool();
  const runtime = createGm25Runtime({
    env: {
      NODE_ENV: 'production',
      RAZORPAYX_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
    pool,
    tenantId: 'pilot-hyd-02',
    now: () => NOW_MS,
  });

  const signed1 = makeSignedWebhookReq();
  const res1 = makeMockRes();
  await runtime.handleRequest(signed1.req, res1.res);
  assert.equal(res1.read().statusCode, 200);
  assert.equal(res1.read().body.persisted, true);
  assert.equal(res1.read().body.state, 'CONFIRMED_SETTLED');

  const insertCountAfterFirst = queries.filter((q) => q.text.includes('INSERT INTO public.gm25_settlement_webhooks')).length;
  assert.equal(insertCountAfterFirst, 1);

  // Replay delivery must NOT write a duplicate DB row
  const signedReplay = makeSignedWebhookReq();
  const res2 = makeMockRes();
  await runtime.handleRequest(signedReplay.req, res2.res);
  assert.equal(res2.read().statusCode, 200);
  assert.equal(res2.read().body.disposition, 'IDEMPOTENT_REPLAY');
  assert.equal(res2.read().body.persisted, false);
  assert.equal(queries.filter((q) => q.text.includes('INSERT INTO public.gm25_settlement_webhooks')).length, 1);

  // Non-zero worker fee rejected fail-closed (422)
  const badFee = makeSignedWebhookReq({
    eventId: 'evt_boot_badfee',
    utr_reference: 'UTR_BOOT_BADFEE',
    idempotency_key: 'gm25_boot_idem_badfee_00001',
    workerFeePaise: '500',
  });
  const res3 = makeMockRes();
  await runtime.handleRequest(badFee.req, res3.res);
  assert.equal(res3.read().statusCode, 422);
});

test('11. Scrubs raw PII (mobile, Aadhaar, PAN, email, GPS) and runtime secrets from error responses & logs', async () => {
  const logs: StructuredLogRecord[] = [];
  const rawLeakError =
    `PG failure for +919876543210 Aadhaar 2345 6789 0123 PAN ABCDE1234F email worker@hotel.in ` +
    `GPS 17.686812, 83.218482 using secret ${VALID_WEBHOOK_SECRET} token ${VALID_METRICS_TOKEN} dsn ${VALID_DATABASE_URL}`;

  const { pool } = makeMockPool({ throwMessage: rawLeakError });
  const runtime = createGm25Runtime({
    env: {
      NODE_ENV: 'production',
      GM25_METRICS_TOKEN: VALID_METRICS_TOKEN,
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
      DATABASE_URL: VALID_DATABASE_URL,
    },
    pool,
    tenantId: 'pilot-scrub-01',
    now: () => NOW_MS,
    logger: (_line, record) => logs.push(record),
  });

  const demoRes = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'POST',
      url: GM25_BOOTSTRAP_ROUTES.PUBLIC_DEMO,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidDemoBody(),
    }),
    demoRes.res
  );

  const out = demoRes.read();
  assert.equal(out.statusCode, 500);
  assert.equal(out.body.error, 'DEMO_PERSISTENCE_FAILED');

  const combinedText = `${out.rawText} ${JSON.stringify(logs)}`;
  for (const sensitive of [
    '9876543210',
    '2345 6789 0123',
    'ABCDE1234F',
    'worker@hotel.in',
    '17.686812',
    'Operations.Head@BayviewPalace.in',
    VALID_WEBHOOK_SECRET,
    VALID_METRICS_TOKEN,
    'UltraSecretPgPass99',
  ]) {
    assert.equal(combinedText.includes(sensitive), false, `Sensitive string leaked: ${sensitive}`);
  }
});

test('12. Webhook missing pool when secret IS configured returns 503 DB_UNCONFIGURED without fake writes', async () => {
  const runtime = createGm25Runtime({
    env: {
      NODE_ENV: 'production',
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
    pool: null,
    now: () => NOW_MS,
  });

  const signed = makeSignedWebhookReq();
  const res = makeMockRes();
  await runtime.handleRequest(signed.req, res.res);
  assert.equal(res.read().statusCode, 503);
  assert.equal(res.read().body.error, 'DB_UNCONFIGURED');
});

test('13. historicalUtr adapter is wired cleanly on runtime.repositories and fails closed 503 without pool', async () => {
  const unconfigured = createGm25Runtime({ env: {}, pool: null });
  await assert.rejects(
    () => unconfigured.repositories.historicalUtr.hasUtr('pilot-a', 'UTR123456'),
    (err: unknown) => (err as { status?: number; code?: string }).status === 503 && (err as { code?: string }).code === 'DB_UNCONFIGURED'
  );

  const { pool, queries } = makeMockPool();
  const configured = createGm25Runtime({
    env: { GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET, GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT },
    pool,
  });
  const exists = await configured.repositories.historicalUtr.hasUtr('pilot-a', '  utr_boot_99 ');
  assert.equal(exists, false);
  assert.equal(queries[0].values[1], 'UTR_BOOT_99');
});

test('14. createHttpHandler returns 404 NOT_FOUND on unmatched paths and toExpressMiddleware delegates next()', async () => {
  const runtime = createGm25Runtime({ env: {}, pool: null, now: () => NOW_MS });
  const httpHandler = runtime.createHttpHandler();

  const res404 = makeMockRes();
  await httpHandler(
    makeMockReq({ method: 'GET', url: '/api/v1/unknown/route', headers: { 'x-request-id': 'req-404-trace-01' } }),
    res404.res
  );
  assert.equal(res404.read().statusCode, 404);
  assert.equal(res404.read().body.error, 'NOT_FOUND');
  assert.equal(res404.read().headers['x-request-id'], 'req-404-trace-01');

  const middleware = runtime.toExpressMiddleware();
  let nextCalled = false;
  await new Promise<void>((resolve) => {
    const resMid = makeMockRes();
    middleware(
      makeMockReq({ method: 'GET', url: '/other-app-route' }),
      resMid.res,
      () => {
        nextCalled = true;
        resolve();
      }
    );
  });
  assert.equal(nextCalled, true);
});

test('15. Idempotent shutdown() safely closes pool once across repeated/concurrent calls and puts runtime into fail-closed drain', async () => {
  const { pool, getEndCalls } = makeMockPool();
  let hookCalls = 0;
  let epfoShutdownCalls = 0;

  const runtime = createGm25Runtime({
    env: {
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
    pool,
    now: () => NOW_MS,
    onShutdown: async () => {
      hookCalls += 1;
    },
    epfoEsicAdapter: {
      async shutdown() {
        epfoShutdownCalls += 1;
      },
    },
  });

  assert.equal(runtime.isShutDown(), false);

  await Promise.all([runtime.shutdown(), runtime.shutdown(), runtime.shutdown()]);
  await runtime.shutdown();

  assert.equal(runtime.isShutDown(), true);
  assert.equal(getEndCalls(), 1);
  assert.equal(hookCalls, 1);
  assert.equal(epfoShutdownCalls, 1);

  // /readyz reports 503 not_ready after shutdown
  const readyRes = makeMockRes();
  await runtime.handleRequest(makeMockReq({ url: GM25_BOOTSTRAP_ROUTES.READYZ }), readyRes.res);
  assert.equal(readyRes.read().statusCode, 503);
  assert.equal(readyRes.read().body.status, 'not_ready');

  // Mutating intake/webhook routes reject 503 SERVICE_SHUTTING_DOWN
  const demoRes = makeMockRes();
  await runtime.handleRequest(
    makeMockReq({
      method: 'POST',
      url: GM25_BOOTSTRAP_ROUTES.PUBLIC_DEMO,
      headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
      bodyObj: makeValidDemoBody(),
    }),
    demoRes.res
  );
  assert.equal(demoRes.read().statusCode, 503);
  assert.equal(demoRes.read().body.error, SERVICE_SHUTTING_DOWN_CODE);

  // /livez still responds 200 alive
  const liveRes = makeMockRes();
  await runtime.handleRequest(makeMockReq({ url: GM25_BOOTSTRAP_ROUTES.LIVEZ }), liveRes.res);
  assert.equal(liveRes.read().statusCode, 200);
});

test('16. shutdown() never throws even when pool.end() and hooks throw', async () => {
  const logs: StructuredLogRecord[] = [];
  const runtime = createGm25Runtime({
    env: { DATABASE_URL: VALID_DATABASE_URL },
    pool: {
      async query() {
        return { rows: [], rowCount: 0 };
      },
      async end() {
        throw new Error(`pool close failed for ${VALID_DATABASE_URL}`);
      },
    },
    logger: (_line, record) => logs.push(record),
    onShutdown() {
      throw new Error('hook cleanup error');
    },
  });

  await assert.doesNotReject(async () => {
    await runtime.shutdown();
    await runtime.shutdown();
  });
  assert.equal(runtime.isShutDown(), true);
  assert.equal(JSON.stringify(logs).includes('UltraSecretPgPass99'), false);
});

test('17. Capabilities and metrics snapshot reflect configuration flags and bounded request telemetry accurately', async () => {
  let clock = NOW_MS;
  const { pool } = makeMockPool();
  const runtime = createGm25Runtime({
    env: {
      GM25_METRICS_TOKEN: VALID_METRICS_TOKEN,
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
    pool,
    now: () => {
      clock += 5;
      return clock;
    },
  });

  assert.deepEqual(runtime.capabilities, {
    dbConfigured: true,
    webhookSecretConfigured: true,
    rateLimitSaltConfigured: true,
    metricsTokenConfigured: true,
    epfoEsicAdapterAttached: false,
    expressMountSupported: true,
  });

  await runtime.handleRequest(
    makeMockReq({ method: 'GET', url: GM25_BOOTSTRAP_ROUTES.LIVEZ }),
    makeMockRes().res
  );
  await runtime.handleRequest(
    makeMockReq({ method: 'GET', url: GM25_BOOTSTRAP_ROUTES.READYZ }),
    makeMockRes().res
  );

  const snap = runtime.getMetricsSnapshot();
  assert.equal(snap.requests.total, 2);
  assert.equal(snap.requests.ok2xx, 2);
  assert.equal(snap.histogram.retainedSamples, 2);
  assert.equal(snap.routes.length, 2);
  assert.equal(Object.isFrozen(snap), true);
});
