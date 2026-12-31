import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createGm25ObservabilityCollector } from './gm25/gm25Observability';
import {
  evaluateGm25Livez,
  evaluateGm25MetricsAuth,
  evaluateGm25Readyz,
  extractCandidateMetricsToken,
  handleGm25HealthAndMetricsRoutes,
  handleGm25LivezRequest,
  handleGm25ReadyzRequest,
  handleGuardedGm25MetricsRequest,
  resolveMetricsTokenFromEnv,
  timingSafeVerifyToken,
} from './gm25/gm25HealthAndMetricsGuard';

const VALID_METRICS_TOKEN = 'gm25-ops-metrics-token-prod-2026-x9k2';
const VALID_WEBHOOK_SECRET = 'gm25-whsec-prod-signing-secret-88412';
const VALID_RATE_LIMIT_SALT = 'gm25-rlsalt-prod-hmac-key-77319';
const VALID_DATABASE_URL = 'postgres://svc_gm25:UltraPrivateDbPass@pg.internal:5432/atithiops_v4';

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 0;
  let rawBody = '';
  const res = {
    headersSent: false,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    writeHead(status: number, extraHeaders?: Record<string, string>) {
      statusCode = status;
      if (extraHeaders) {
        for (const [k, v] of Object.entries(extraHeaders)) {
          headers[k.toLowerCase()] = String(v);
        }
      }
      res.headersSent = true;
    },
    end(chunk?: string) {
      if (chunk) rawBody += chunk;
    },
    _read() {
      return {
        statusCode,
        headers,
        rawBody,
        body: rawBody ? JSON.parse(rawBody) : null,
      };
    },
  };
  return res;
}

function makeCollector() {
  const collector = createGm25ObservabilityCollector({
    service: 'atithiops-gm25',
    nowMs: () => 1798718400000,
  });
  collector.recordObservation({
    route: '/api/v1/public/demo-requests',
    statusCode: 201,
    latencyMs: 24,
  });
  return collector;
}

test('01. Metrics returns 503 METRICS_TOKEN_UNCONFIGURED when GM25_METRICS_TOKEN is unset or whitespace in production', () => {
  const collector = makeCollector();

  for (const env of [
    { NODE_ENV: 'production' },
    { NODE_ENV: 'production', GM25_METRICS_TOKEN: '' },
    { NODE_ENV: 'production', GM25_METRICS_TOKEN: '    ' },
    { NODE_ENV: 'development' }, // Never falls back to any hardcoded token
  ]) {
    const res = createMockRes();
    const handled = handleGuardedGm25MetricsRequest(
      {
        method: 'GET',
        url: '/api/v1/gm25/metrics',
        headers: { authorization: `Bearer ${VALID_METRICS_TOKEN}` },
      } as Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
      res as unknown as ServerResponse,
      collector,
      { env }
    );
    assert.equal(handled, true);
    const out = res._read();
    assert.equal(out.statusCode, 503);
    assert.equal(out.body.error, 'METRICS_TOKEN_UNCONFIGURED');
    assert.equal(out.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(out.headers['cache-control'], 'no-store');
  }
});

test('02. Under-length and low-entropy GM25_METRICS_TOKEN values are rejected fail-closed with 503', () => {
  assert.equal(resolveMetricsTokenFromEnv({ GM25_METRICS_TOKEN: 'short-123' }), null);
  assert.equal(resolveMetricsTokenFromEnv({ GM25_METRICS_TOKEN: 'aaaaaaaaaaaaaaaaaaaa' }), null);

  const auth = evaluateGm25MetricsAuth(
    { authorization: 'Bearer short-123' },
    { env: { NODE_ENV: 'production', GM25_METRICS_TOKEN: 'short-123' } }
  );
  assert.equal(auth.ok, false);
  if (!auth.ok) {
    assert.equal(auth.status, 503);
    assert.equal(auth.body.error, 'METRICS_TOKEN_UNCONFIGURED');
  }
});

test('03. Missing, empty, wrong, short, and oversized tokens fail closed with 403 FORBIDDEN without RangeError', () => {
  const collector = makeCollector();
  const candidates: Array<Record<string, string | string[] | undefined>> = [
    {},
    { authorization: '' },
    { authorization: 'Bearer ' },
    { 'x-metrics-token': '' },
    { authorization: 'Bearer wrong' }, // much shorter than expected
    { authorization: `Bearer ${'x'.repeat(256)}` }, // much longer than expected
    { authorization: `Bearer ${VALID_METRICS_TOKEN.slice(0, -1)}Z` }, // exact same length, wrong last char
    { 'x-metrics-token': 'completely-wrong-token-value-12345' },
  ];

  for (const headers of candidates) {
    const res = createMockRes();
    handleGuardedGm25MetricsRequest(
      { method: 'GET', url: '/api/v1/gm25/metrics', headers } as Pick<
        IncomingMessage,
        'method' | 'url' | 'headers'
      >,
      res as unknown as ServerResponse,
      collector,
      { env: { NODE_ENV: 'production', GM25_METRICS_TOKEN: VALID_METRICS_TOKEN } }
    );
    const out = res._read();
    assert.equal(out.statusCode, 403);
    assert.deepEqual(out.body, { error: 'FORBIDDEN', message: 'Access denied.' });
    assert.equal(out.headers['cache-control'], 'no-store');
  }
});

test('04. timingSafeVerifyToken safely rejects length mismatches, CRLF, and empty inputs without throwing RangeError', () => {
  assert.equal(timingSafeVerifyToken(VALID_METRICS_TOKEN, VALID_METRICS_TOKEN), true);
  assert.equal(timingSafeVerifyToken(VALID_METRICS_TOKEN, 'a'), false);
  assert.equal(timingSafeVerifyToken(VALID_METRICS_TOKEN, `${VALID_METRICS_TOKEN}extra`), false);
  assert.equal(timingSafeVerifyToken(VALID_METRICS_TOKEN, ''), false);
  assert.equal(timingSafeVerifyToken('', VALID_METRICS_TOKEN), false);
  assert.equal(timingSafeVerifyToken(VALID_METRICS_TOKEN, `${VALID_METRICS_TOKEN}\r\n`), false);
});

test('05. Malformed Authorization schemes, conflicting dual headers, and array headers return 403 FORBIDDEN', () => {
  assert.equal(extractCandidateMetricsToken({ authorization: 'Basic dXNlcjpwYXNz' }), null);
  assert.equal(
    extractCandidateMetricsToken({
      authorization: `Bearer ${VALID_METRICS_TOKEN}`,
      'x-metrics-token': 'different-token-value',
    }),
    null
  );
  assert.equal(
    extractCandidateMetricsToken({
      'x-metrics-token': [VALID_METRICS_TOKEN, VALID_METRICS_TOKEN],
    }),
    null
  );

  const decision = evaluateGm25MetricsAuth(
    {
      authorization: `Bearer ${VALID_METRICS_TOKEN}`,
      'x-metrics-token': 'conflicting-second-token',
    },
    { env: { NODE_ENV: 'production', GM25_METRICS_TOKEN: VALID_METRICS_TOKEN } }
  );
  assert.equal(decision.ok, false);
  if (!decision.ok) {
    assert.equal(decision.status, 403);
  }
});

test('06. Exact valid token via Authorization Bearer or X-Metrics-Token returns 200 deterministic metrics snapshot', () => {
  const collector = makeCollector();

  const resBearer = createMockRes();
  handleGuardedGm25MetricsRequest(
    {
      method: 'GET',
      url: '/api/v1/gm25/metrics',
      headers: {
        authorization: `Bearer ${VALID_METRICS_TOKEN}`,
        'x-request-id': 'req-admin-metrics-01',
      },
    } as Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    resBearer as unknown as ServerResponse,
    collector,
    { env: { NODE_ENV: 'production', GM25_METRICS_TOKEN: VALID_METRICS_TOKEN } }
  );

  const outBearer = resBearer._read();
  assert.equal(outBearer.statusCode, 200);
  assert.equal(outBearer.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(outBearer.headers['cache-control'], 'no-store');
  assert.equal(outBearer.headers['x-request-id'], 'req-admin-metrics-01');
  assert.equal(outBearer.body.endpoint, '/api/v1/gm25/metrics');
  assert.equal(outBearer.body.requests.total, 1);

  const resHeader = createMockRes();
  handleGuardedGm25MetricsRequest(
    {
      method: 'GET',
      url: '/api/v1/gm25/metrics',
      headers: {
        'x-metrics-token': VALID_METRICS_TOKEN,
        'x-request-id': 'req-admin-metrics-01',
      },
    } as Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    resHeader as unknown as ServerResponse,
    collector,
    { env: { NODE_ENV: 'production', GM25_METRICS_TOKEN: VALID_METRICS_TOKEN } }
  );

  assert.equal(resHeader._read().statusCode, 200);
  assert.equal(resHeader._read().rawBody, outBearer.rawBody);
});

test('07. Zero plaintext tokens, DB URLs, webhook secrets, or wrong candidate secrets leak in any response', () => {
  const collector = makeCollector();
  const wrongCandidate = 'wrong-candidate-secret-should-never-echo-9911';
  const env = {
    NODE_ENV: 'production',
    GM25_METRICS_TOKEN: VALID_METRICS_TOKEN,
    GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
    GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    DATABASE_URL: VALID_DATABASE_URL,
  };

  const cases = [
    { authorization: `Bearer ${wrongCandidate}` },
    { authorization: `Bearer ${VALID_METRICS_TOKEN}` },
    {},
  ];

  for (const headers of cases) {
    const res = createMockRes();
    handleGuardedGm25MetricsRequest(
      { method: 'GET', url: '/api/v1/gm25/metrics', headers } as Pick<
        IncomingMessage,
        'method' | 'url' | 'headers'
      >,
      res as unknown as ServerResponse,
      collector,
      { env }
    );
    const serialized = JSON.stringify(res._read());
    assert.ok(!serialized.includes(VALID_METRICS_TOKEN));
    assert.ok(!serialized.includes(VALID_WEBHOOK_SECRET));
    assert.ok(!serialized.includes(VALID_RATE_LIMIT_SALT));
    assert.ok(!serialized.includes(VALID_DATABASE_URL));
    assert.ok(!serialized.includes('UltraPrivateDbPass'));
    assert.ok(!serialized.includes(wrongCandidate));
  }
});

test('08. Authenticated non-GET on /api/v1/gm25/metrics returns 405 METHOD_NOT_ALLOWED with no-store', () => {
  const collector = makeCollector();
  const res = createMockRes();
  handleGuardedGm25MetricsRequest(
    {
      method: 'POST',
      url: '/api/v1/gm25/metrics',
      headers: { authorization: `Bearer ${VALID_METRICS_TOKEN}` },
    } as Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    res as unknown as ServerResponse,
    collector,
    { env: { NODE_ENV: 'production', GM25_METRICS_TOKEN: VALID_METRICS_TOKEN } }
  );
  const out = res._read();
  assert.equal(out.statusCode, 405);
  assert.equal(out.body.error, 'METHOD_NOT_ALLOWED');
  assert.equal(out.headers['cache-control'], 'no-store');
});

test('09. CRLF injection in X-Request-Id fails closed 400 across metrics, livez, and readyz without echoing', async () => {
  const collector = makeCollector();
  const badHeaders = {
    'x-request-id': 'req-bad\r\nSet-Cookie: session=evil',
    authorization: `Bearer ${VALID_METRICS_TOKEN}`,
  };

  const resMetrics = createMockRes();
  handleGuardedGm25MetricsRequest(
    { method: 'GET', url: '/api/v1/gm25/metrics', headers: badHeaders } as Pick<
      IncomingMessage,
      'method' | 'url' | 'headers'
    >,
    resMetrics as unknown as ServerResponse,
    collector,
    { env: { GM25_METRICS_TOKEN: VALID_METRICS_TOKEN } }
  );
  assert.equal(resMetrics._read().statusCode, 400);
  assert.equal(resMetrics._read().body.error, 'CRLF_INJECTION_REJECTED');
  assert.equal(resMetrics._read().headers['x-request-id'], undefined);

  const resLivez = createMockRes();
  handleGm25LivezRequest(
    { method: 'GET', url: '/api/v1/gm25/livez', headers: badHeaders } as Pick<
      IncomingMessage,
      'method' | 'url' | 'headers'
    >,
    resLivez as unknown as ServerResponse
  );
  assert.equal(resLivez._read().statusCode, 400);
  assert.equal(resLivez._read().headers['x-request-id'], undefined);

  const resReadyz = createMockRes();
  await handleGm25ReadyzRequest(
    { method: 'GET', url: '/api/v1/gm25/readyz', headers: badHeaders } as Pick<
      IncomingMessage,
      'method' | 'url' | 'headers'
    >,
    resReadyz as unknown as ServerResponse
  );
  assert.equal(resReadyz._read().statusCode, 400);
  assert.equal(resReadyz._read().headers['x-request-id'], undefined);
});

test('10. GET /api/v1/gm25/livez always returns 200 { status: alive, uptimeSec } regardless of DB or secret state', () => {
  const res = createMockRes();
  const matched = handleGm25LivezRequest(
    {
      method: 'GET',
      url: '/api/v1/gm25/livez?probe=k8s',
      headers: { 'x-request-id': 'req-k8s-livez-01' },
    } as Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    res as unknown as ServerResponse,
    { uptimeSecFn: () => 42.5 }
  );

  assert.equal(matched, true);
  const out = res._read();
  assert.equal(out.statusCode, 200);
  assert.deepEqual(out.body, { status: 'alive', uptimeSec: 42.5 });
  assert.equal(out.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(out.headers['cache-control'], 'no-store');
  assert.equal(out.headers['x-request-id'], 'req-k8s-livez-01');
  assert.equal(evaluateGm25Livez({ uptimeSecFn: () => -5 }).uptimeSec, 0);
});

test('11. Non-GET on /api/v1/gm25/livez and /api/v1/gm25/readyz returns 405 METHOD_NOT_ALLOWED', async () => {
  const resLivez = createMockRes();
  handleGm25LivezRequest(
    { method: 'POST', url: '/api/v1/gm25/livez', headers: {} } as Pick<
      IncomingMessage,
      'method' | 'url' | 'headers'
    >,
    resLivez as unknown as ServerResponse
  );
  assert.equal(resLivez._read().statusCode, 405);
  assert.equal(resLivez._read().body.error, 'METHOD_NOT_ALLOWED');
  assert.equal(resLivez._read().headers['cache-control'], 'no-store');

  const resReadyz = createMockRes();
  await handleGm25ReadyzRequest(
    { method: 'DELETE', url: '/api/v1/gm25/readyz', headers: {} } as Pick<
      IncomingMessage,
      'method' | 'url' | 'headers'
    >,
    resReadyz as unknown as ServerResponse
  );
  assert.equal(resReadyz._read().statusCode, 405);
  assert.equal(resReadyz._read().body.error, 'METHOD_NOT_ALLOWED');
  assert.equal(resReadyz._read().headers['cache-control'], 'no-store');
});

test('12. readyz returns 503 not_ready when DB dependency is missing even if secrets exist', async () => {
  const res = createMockRes();
  await handleGm25ReadyzRequest(
    { method: 'GET', url: '/api/v1/gm25/readyz', headers: {} } as Pick<
      IncomingMessage,
      'method' | 'url' | 'headers'
    >,
    res as unknown as ServerResponse,
    {
      env: {
        GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
        GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
      },
    }
  );
  const out = res._read();
  assert.equal(out.statusCode, 503);
  assert.deepEqual(out.body, {
    status: 'not_ready',
    checks: { db: false, webhookSecret: true, rateLimitSalt: true },
  });
  assert.equal(out.headers['cache-control'], 'no-store');
});

test('13. readyz returns 503 not_ready when GM25_WEBHOOK_SECRET is missing or too short', async () => {
  const rMissing = await evaluateGm25Readyz({
    env: {
      DATABASE_URL: VALID_DATABASE_URL,
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
  });
  assert.equal(rMissing.status, 503);
  assert.deepEqual(rMissing.body, {
    status: 'not_ready',
    checks: { db: true, webhookSecret: false, rateLimitSalt: true },
  });

  const rShort = await evaluateGm25Readyz({
    env: {
      DATABASE_URL: VALID_DATABASE_URL,
      GM25_WEBHOOK_SECRET: 'short',
      GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
    },
  });
  assert.equal(rShort.status, 503);
  assert.equal(rShort.body.checks.webhookSecret, false);
});

test('14. readyz returns 503 not_ready when GM25_RATE_LIMIT_SALT is missing or too short', async () => {
  const rMissing = await evaluateGm25Readyz({
    env: {
      DATABASE_URL: VALID_DATABASE_URL,
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
    },
  });
  assert.equal(rMissing.status, 503);
  assert.deepEqual(rMissing.body, {
    status: 'not_ready',
    checks: { db: true, webhookSecret: true, rateLimitSalt: false },
  });

  const rShort = await evaluateGm25Readyz({
    env: {
      DATABASE_URL: VALID_DATABASE_URL,
      GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
      GM25_RATE_LIMIT_SALT: 'too-short',
    },
  });
  assert.equal(rShort.status, 503);
  assert.equal(rShort.body.checks.rateLimitSalt, false);
});

test('15. readyz async pingDb failure returns 503 with db:false and leaks zero DB URL or error text', async () => {
  const res = createMockRes();
  await handleGm25ReadyzRequest(
    { method: 'GET', url: '/api/v1/gm25/readyz', headers: {} } as Pick<
      IncomingMessage,
      'method' | 'url' | 'headers'
    >,
    res as unknown as ServerResponse,
    {
      env: {
        DATABASE_URL: VALID_DATABASE_URL,
        GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
        GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
      },
      pingDb: async () => {
        throw new Error(`ECONNREFUSED ${VALID_DATABASE_URL}`);
      },
    }
  );
  const out = res._read();
  assert.equal(out.statusCode, 503);
  assert.deepEqual(out.body, {
    status: 'not_ready',
    checks: { db: false, webhookSecret: true, rateLimitSalt: true },
  });
  assert.ok(!out.rawBody.includes('UltraPrivateDbPass'));
  assert.ok(!out.rawBody.includes('ECONNREFUSED'));
});

test('16. readyz returns 200 ready ONLY when db, webhookSecret, and rateLimitSalt are all healthy and zero secrets leak', async () => {
  const env = {
    DATABASE_URL: VALID_DATABASE_URL,
    GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
    GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
  };
  const res1 = createMockRes();
  const res2 = createMockRes();

  await handleGm25ReadyzRequest(
    {
      method: 'GET',
      url: '/api/v1/gm25/readyz',
      headers: { 'x-request-id': 'req-k8s-readyz-01' },
    } as Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    res1 as unknown as ServerResponse,
    { env, pingDb: async () => true }
  );
  await handleGm25ReadyzRequest(
    {
      method: 'GET',
      url: '/api/v1/gm25/readyz',
      headers: { 'x-request-id': 'req-k8s-readyz-01' },
    } as Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    res2 as unknown as ServerResponse,
    { env, pingDb: async () => true }
  );

  const out1 = res1._read();
  const out2 = res2._read();
  assert.equal(out1.statusCode, 200);
  assert.equal(out1.rawBody, out2.rawBody);
  assert.deepEqual(out1.body, {
    status: 'ready',
    checks: { db: true, webhookSecret: true, rateLimitSalt: true },
  });
  assert.equal(out1.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(out1.headers['cache-control'], 'no-store');
  assert.equal(out1.headers['x-request-id'], 'req-k8s-readyz-01');
  assert.ok(!out1.rawBody.includes(VALID_DATABASE_URL));
  assert.ok(!out1.rawBody.includes(VALID_WEBHOOK_SECRET));
  assert.ok(!out1.rawBody.includes(VALID_RATE_LIMIT_SALT));
});

test('17. handleGm25HealthAndMetricsRoutes dispatches livez, readyz, guarded metrics, and returns false on unknown paths', async () => {
  const collector = makeCollector();
  const deps = {
    collector,
    metricsAuth: { env: { NODE_ENV: 'production', GM25_METRICS_TOKEN: VALID_METRICS_TOKEN } },
    livez: { uptimeSecFn: () => 101 },
    readyz: {
      env: {
        DATABASE_URL: VALID_DATABASE_URL,
        GM25_WEBHOOK_SECRET: VALID_WEBHOOK_SECRET,
        GM25_RATE_LIMIT_SALT: VALID_RATE_LIMIT_SALT,
      },
    },
  };

  const rLive = createMockRes();
  assert.equal(
    await handleGm25HealthAndMetricsRoutes(
      { method: 'GET', url: '/api/v1/gm25/livez', headers: {} } as Pick<
        IncomingMessage,
        'method' | 'url' | 'headers'
      >,
      rLive as unknown as ServerResponse,
      deps
    ),
    true
  );
  assert.equal(rLive._read().statusCode, 200);

  const rReady = createMockRes();
  assert.equal(
    await handleGm25HealthAndMetricsRoutes(
      { method: 'GET', url: '/api/v1/gm25/readyz', headers: {} } as Pick<
        IncomingMessage,
        'method' | 'url' | 'headers'
      >,
      rReady as unknown as ServerResponse,
      deps
    ),
    true
  );
  assert.equal(rReady._read().statusCode, 200);

  const rMetricsNoAuth = createMockRes();
  assert.equal(
    await handleGm25HealthAndMetricsRoutes(
      { method: 'GET', url: '/api/v1/gm25/metrics', headers: {} } as Pick<
        IncomingMessage,
        'method' | 'url' | 'headers'
      >,
      rMetricsNoAuth as unknown as ServerResponse,
      deps
    ),
    true
  );
  assert.equal(rMetricsNoAuth._read().statusCode, 403);

  const rUnknown = createMockRes();
  assert.equal(
    await handleGm25HealthAndMetricsRoutes(
      { method: 'GET', url: '/api/v1/other', headers: {} } as Pick<
        IncomingMessage,
        'method' | 'url' | 'headers'
      >,
      rUnknown as unknown as ServerResponse,
      deps
    ),
    false
  );
});
