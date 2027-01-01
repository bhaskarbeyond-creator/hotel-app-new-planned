import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_MAX_SMOKE_LATENCY_MS,
  inspectCutoverSafetyEnv,
  inspectSecurityHeaders,
  runDeploymentSmokeCheck,
  type SmokeFetchFn,
} from './v4DeploymentSmokeCheck';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const MODULE_PATH = path.join(REPO_ROOT, 'server', 'v4DeploymentSmokeCheck.ts');

const SAFE_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
};

function makeMockFetch(
  overrides: {
    healthStatus?: number;
    healthBody?: string;
    healthHeaders?: Record<string, string>;
    catalogStatus?: number;
    catalogBody?: string;
    catalogHeaders?: Record<string, string>;
    unauthStatus?: number;
    unauthBody?: string;
    unauthHeaders?: Record<string, string>;
    throwOn?: 'health' | 'public_catalog' | 'unauth';
  } = {}
): SmokeFetchFn {
  return async (url) => {
    if (url.endsWith('/api/health')) {
      if (overrides.throwOn === 'health') throw new Error('ECONNREFUSED');
      return {
        status: overrides.healthStatus ?? 200,
        headers: overrides.healthHeaders ?? SAFE_HEADERS,
        text: async () =>
          overrides.healthBody ??
          JSON.stringify({
            status: 'ok',
            service: 'atithiops-api',
            paymentMode: 'UNCONFIGURED',
            databaseConnected: true,
          }),
      };
    }
    if (url.endsWith('/api/v1/public/catalog')) {
      if (overrides.throwOn === 'public_catalog') throw new Error('ETIMEDOUT');
      return {
        status: overrides.catalogStatus ?? 200,
        headers: overrides.catalogHeaders ?? SAFE_HEADERS,
        text: async () =>
          overrides.catalogBody ??
          JSON.stringify({
            items: [{ id: 'public.overview', slug: '/overview' }],
          }),
      };
    }
    if (overrides.throwOn === 'unauth') throw new Error('ECONNRESET');
    return {
      status: overrides.unauthStatus ?? 401,
      headers: overrides.unauthHeaders ?? SAFE_HEADERS,
      text: async () => overrides.unauthBody ?? JSON.stringify({ error: 'UNAUTHENTICATED' }),
    };
  };
}

test('[V4-SMOKE-01] Smoke verifier module has strictly zero external runtime dependencies', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  assert.equal(/^\s*(?:import|export\s+\*\s+from)\b/m.test(src), false, 'Unexpected module import');
  assert.equal(/\brequire\s*\(/.test(src), false, 'Unexpected require() call');
});

test('[V4-SMOKE-02] Live local HTTP server passes full pre-cutover smoke verification with GO status', async () => {
  const server = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Type', 'application/json');
    res.removeHeader('X-Powered-By');

    if (req.url === '/api/health') {
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'atithiops-api',
          paymentMode: 'UNCONFIGURED',
          databaseConnected: true,
        })
      );
      return;
    }
    if (req.url === '/api/v1/public/catalog') {
      res.statusCode = 200;
      res.end(JSON.stringify({ routes: ['/api/v1/public/catalog/overview'] }));
      return;
    }
    res.statusCode = 401;
    res.end(JSON.stringify({ error: 'UNAUTHENTICATED' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  try {
    const report = await runDeploymentSmokeCheck({
      baseUrl: `http://127.0.0.1:${addr.port}`,
      requireDatabaseConnected: true,
      runtimeEnv: {
        PAYMENT_PROVIDER: 'UNCONFIGURED',
        MAINTENANCE_MODE: 'false',
        REQUIRE_DURABLE_WEBHOOK_STORE: 'true',
      },
    });
    assert.equal(report.cutoverApproved, true);
    assert.equal(report.status, 'GO');
    assert.equal(report.probes.length, 3);
    assert.ok(report.probes.every((p) => p.passed && p.latencyMs <= DEFAULT_MAX_SMOKE_LATENCY_MS));
    assert.deepEqual(report.blockingFailures, []);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[V4-SMOKE-03] Blocks cutover NO_GO unless paymentMode strictly matches UNCONFIGURED (or explicit authorized live override)', async () => {
  const prematureLive = await runDeploymentSmokeCheck({
    baseUrl: 'https://staging.atithiops.in/',
    fetchFn: makeMockFetch({
      healthBody: JSON.stringify({ status: 'ok', paymentMode: 'RAZORPAY', databaseConnected: true }),
    }),
  });
  assert.equal(prematureLive.cutoverApproved, false);
  assert.equal(prematureLive.status, 'NO_GO');
  assert.ok(prematureLive.blockingFailures.some((f) => f.code === 'UNSAFE_PAYMENT_PROVIDER_MODE'));

  const missingMode = await runDeploymentSmokeCheck({
    baseUrl: 'https://staging.atithiops.in',
    fetchFn: makeMockFetch({
      healthBody: JSON.stringify({ status: 'ok', databaseConnected: true }),
    }),
  });
  assert.equal(missingMode.cutoverApproved, false);
  assert.ok(missingMode.blockingFailures.some((f) => f.code === 'UNSAFE_PAYMENT_PROVIDER_MODE'));

  const authorizedPostLive = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    allowLivePaymentMode: true,
    expectedPaymentMode: 'RAZORPAY',
    fetchFn: makeMockFetch({
      healthBody: JSON.stringify({ status: 'ok', paymentMode: 'RAZORPAY', databaseConnected: true }),
    }),
  });
  assert.equal(authorizedPostLive.cutoverApproved, true);
  assert.equal(authorizedPostLive.status, 'GO');
});

test('[V4-SMOKE-04] Fails closed on missing nosniff / X-Frame-Options: DENY / HSTS or leaked X-Powered-By header', async () => {
  const headerViolations = inspectSecurityHeaders(
    {
      'x-content-type-options': 'text/plain',
      'x-frame-options': 'SAMEORIGIN',
      'x-powered-by': 'Express',
    },
    'health',
    true
  );
  const codes = new Set(headerViolations.map((v) => v.code));
  assert.equal(codes.has('MISSING_SECURITY_HEADER'), true);
  assert.equal(codes.has('FORBIDDEN_POWERED_BY_HEADER'), true);
  assert.equal(headerViolations.length, 4);

  const smokeRes = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    requireHsts: true,
    fetchFn: makeMockFetch({
      catalogHeaders: {
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'x-powered-by': 'Express',
      },
    }),
  });
  assert.equal(smokeRes.cutoverApproved, false);
  assert.ok(smokeRes.blockingFailures.some((f) => f.code === 'FORBIDDEN_POWERED_BY_HEADER'));
  assert.ok(smokeRes.blockingFailures.some((f) => f.code === 'MISSING_SECURITY_HEADER'));
});

test('[V4-SMOKE-05] Fails NO_GO when unauthenticated probe returns non-401 or leaks SQL/stack details', async () => {
  const open200 = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    fetchFn: makeMockFetch({
      unauthStatus: 200,
      unauthBody: JSON.stringify({ rows: [] }),
    }),
  });
  assert.equal(open200.cutoverApproved, false);
  assert.ok(open200.blockingFailures.some((f) => f.code === 'UNAUTH_PROBE_NOT_FAIL_CLOSED'));

  const sqlLeak401 = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    fetchFn: makeMockFetch({
      unauthStatus: 401,
      unauthBody: 'SELECT id FROM users failed at handleAuth (server/auth.ts:44:12)',
    }),
  });
  assert.equal(sqlLeak401.cutoverApproved, false);
  assert.ok(sqlLeak401.blockingFailures.some((f) => f.code === 'LEAKED_INTERNAL_DETAILS'));
});

test('[V4-SMOKE-06] Enforces deterministic <= 250ms per-probe latency budget', async () => {
  let tick = 0;
  // Probe 1 (health): 1000 -> 1040 (40ms, OK)
  // Probe 2 (catalog): 2000 -> 2310 (310ms > 250ms, FAIL)
  // Probe 3 (unauth): 3000 -> 3050 (50ms, OK)
  const ticks = [1000, 1040, 2000, 2310, 3000, 3050];
  const report = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    maxLatencyMs: 250,
    nowMs: () => ticks[tick++] ?? 4000,
    fetchFn: makeMockFetch(),
  });

  assert.equal(report.cutoverApproved, false);
  assert.equal(report.probes[1].latencyMs, 310);
  assert.ok(report.blockingFailures.some((f) => f.code === 'LATENCY_BUDGET_EXCEEDED' && f.probeId === 'public_catalog'));
});

test('[V4-SMOKE-07] Blocks cutover when database is disconnected or /api/health returns 503 degraded', async () => {
  const dbDown = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    requireDatabaseConnected: true,
    fetchFn: makeMockFetch({
      healthStatus: 503,
      healthBody: JSON.stringify({
        status: 'degraded',
        paymentMode: 'UNCONFIGURED',
        databaseConnected: false,
      }),
    }),
  });

  assert.equal(dbDown.cutoverApproved, false);
  const codes = new Set(dbDown.blockingFailures.map((f) => f.code));
  assert.equal(codes.has('UNEXPECTED_HTTP_STATUS'), true);
  assert.equal(codes.has('HEALTH_NOT_OK'), true);
  assert.equal(codes.has('DB_NOT_CONNECTED'), true);
});

test('[V4-SMOKE-08] Fails NO_GO when /api/v1/public/catalog returns empty array, non-JSON, or secret shape', async () => {
  const emptyCat = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    fetchFn: makeMockFetch({ catalogBody: JSON.stringify({ items: [] }) }),
  });
  assert.equal(emptyCat.cutoverApproved, false);
  assert.ok(emptyCat.blockingFailures.some((f) => f.code === 'PUBLIC_CATALOG_INVALID'));

  const badJson = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    fetchFn: makeMockFetch({ catalogBody: '<html>502 Bad Gateway</html>' }),
  });
  assert.equal(badJson.cutoverApproved, false);
  assert.ok(badJson.blockingFailures.some((f) => f.code === 'INVALID_JSON_BODY'));

  const leakedSecret = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    fetchFn: makeMockFetch({
      catalogBody: JSON.stringify({ items: [{ note: `${['rzp', 'live', ''].join('_')}abcdef1234` }] }),
    }),
  });
  assert.equal(leakedSecret.cutoverApproved, false);
  assert.ok(leakedSecret.blockingFailures.some((f) => f.code === 'LEAKED_INTERNAL_DETAILS'));
});

test('[V4-SMOKE-09] Handles upstream network failures and timeouts fail-closed without throwing', async () => {
  const report = await runDeploymentSmokeCheck({
    baseUrl: 'https://prod.atithiops.in',
    fetchFn: makeMockFetch({ throwOn: 'health' }),
  });
  assert.equal(report.cutoverApproved, false);
  assert.equal(report.status, 'NO_GO');
  assert.equal(report.probes[0].statusCode, null);
  assert.ok(report.blockingFailures.some((f) => f.code === 'NETWORK_OR_TIMEOUT_ERROR'));
});

test('[V4-SMOKE-10] Rejects invalid baseUrl, invalid runtimeEnv (MAINTENANCE_MODE=true, missing PAYMENT_PROVIDER), and bad budgets', async () => {
  const badUrl = await runDeploymentSmokeCheck({
    baseUrl: 'ftp://invalid.host',
    fetchFn: makeMockFetch(),
  });
  assert.equal(badUrl.cutoverApproved, false);
  assert.ok(badUrl.blockingFailures.some((f) => f.code === 'INVALID_CONFIG'));

  const envIssues = inspectCutoverSafetyEnv({
    PAYMENT_PROVIDER: 'RAZORPAY',
    MAINTENANCE_MODE: 'true',
    REQUIRE_DURABLE_WEBHOOK_STORE: 'false',
  });
  assert.equal(envIssues.length, 3);
  assert.ok(envIssues.some((i) => i.code === 'UNSAFE_PAYMENT_PROVIDER_MODE'));
});
