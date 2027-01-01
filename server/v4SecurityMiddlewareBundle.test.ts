import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { buildNewCookieSession } from './cookieSession';
import { createLogger } from './logger';
import {
  createV4SecurityMiddlewareBundle,
  scrubDpdpErrorPayload,
  type SanitizedErrorLogEntry,
  type SecurityMiddlewareStage,
  type V4SecurityRequest,
  type V4SecurityResponse,
} from './v4SecurityMiddlewareBundle';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const BUNDLE_SRC_PATH = path.join(REPO_ROOT, 'server', 'v4SecurityMiddlewareBundle.ts');
const CSRF_SECRET = 'csrf_bundle_integration_secret_atithiops_v4_987654';
const TENANT_UUID = '11111111-1111-4111-8111-111111111111';
const USER_UUID = '22222222-2222-4222-8222-222222222222';

function createCapturedPinoLogger() {
  const lines: string[] = [];
  const dest = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString('utf8'));
      callback();
    },
  });
  const logger = createLogger({ level: 'info', destination: dest });
  return { logger, lines };
}

test('enforces strict pipeline order: 403 CSRF -> 429 rate limit -> nosniff/no-store -> DPDP PII-scrubbed error log', async () => {
  let currentNowMs = 1_750_000_000_000;
  let downstreamCalls = 0;
  const stageLog: SecurityMiddlewareStage[] = [];
  const capturedErrorLogs: SanitizedErrorLogEntry[] = [];
  const pinoCapture = createCapturedPinoLogger();

  const bundle = createV4SecurityMiddlewareBundle({
    nodeEnv: 'test',
    csrfSecret: CSRF_SECRET,
    csrfExemptPaths: ['/api/webhooks/razorpay'],
    rateLimit: {
      windowMs: 60_000,
      maxRequests: 2,
      globalMaxRequests: 50,
      maxBuckets: 100,
    },
    logger: pinoCapture.logger,
    onErrorLog: (entry) => capturedErrorLogs.push(entry),
    onStage: (stage) => stageLog.push(stage),
    nowMs: () => currentNowMs,
  });

  const server = http.createServer((req, res) => {
    void bundle.handleHttpRequest(req as V4SecurityRequest, res as V4SecurityResponse, async (sReq, sRes) => {
      downstreamCalls += 1;
      const pathname = (sReq.url ?? '/').split('?')[0];

      if (pathname === '/api/v1/finance/boom') {
        const synthRzpKey = ['rzp', 'live', 'abc987654'].join('_');
        const leakErr = new Error(
          `DB failure for worker +91 9876543210 aadhaar 2345 6789 0123 PAN ABCDE1234F UPI ravi.ops@okicici at 17.6868, 83.2185 auth Bearer eyJhbGciOi.secretToken key ${synthRzpKey} cookie Cookie: __Host-ao_session=raw123`
        );
        throw leakErr;
      }

      sRes.statusCode = 200;
      sRes.setHeader('Content-Type', 'application/json; charset=utf-8');
      sRes.end(
        JSON.stringify({
          ok: true,
          path: pathname,
          requestId: sReq.id,
          correlationId: sReq.correlationId,
        })
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const sameOrigin = baseUrl;

  const session = buildNewCookieSession({
    tenantId: TENANT_UUID,
    userId: USER_UUID,
    role: 'ADMIN',
    secret: CSRF_SECRET,
    nowMs: currentNowMs,
  });
  const cookieHeader = `__Host-ao_session=${session.rawToken}`;

  try {
    // 1. Cross-origin POST -> 403 ORIGIN_FORBIDDEN (never hits rateLimit, securityHeaders, or handler)
    stageLog.length = 0;
    const crossOriginRes = await fetch(`${baseUrl}/api/v1/finance/payouts`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.attacker.example',
        Cookie: cookieHeader,
        'X-CSRF-Token': session.csrfToken,
        'X-Request-ID': 'trace-cross-origin-1',
      },
      body: JSON.stringify({ amountPaise: 50000 }),
    });
    assert.equal(crossOriginRes.status, 403);
    assert.equal(crossOriginRes.headers.get('x-request-id'), 'trace-cross-origin-1');
    assert.equal(crossOriginRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(crossOriginRes.headers.get('cache-control') ?? '', /no-store/);
    const crossBody = (await crossOriginRes.json()) as { code: string };
    assert.equal(crossBody.code, 'ORIGIN_FORBIDDEN');
    assert.deepEqual(stageLog, ['correlationId', 'csrfOrigin']);
    assert.equal(downstreamCalls, 0);

    // 2. Same-origin POST with valid CSRF (1 of 2 & 2 of 2 in window) -> 200 OK with nosniff + no-store
    for (let i = 1; i <= 2; i += 1) {
      stageLog.length = 0;
      const okRes = await fetch(`${baseUrl}/api/v1/finance/payouts`, {
        method: 'POST',
        headers: {
          Origin: sameOrigin,
          Cookie: cookieHeader,
          'X-CSRF-Token': session.csrfToken,
          'X-Request-ID': `trace-ok-${i}`,
        },
        body: JSON.stringify({ amountPaise: 50000 }),
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('x-request-id'), `trace-ok-${i}`);
      assert.equal(okRes.headers.get('x-correlation-id'), `trace-ok-${i}`);
      assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(okRes.headers.get('x-frame-options'), 'DENY');
      assert.equal(okRes.headers.get('referrer-policy'), 'no-referrer');
      assert.match(okRes.headers.get('cache-control') ?? '', /no-store/);
      assert.equal(okRes.headers.get('pragma'), 'no-cache');
      assert.deepEqual(stageLog, ['correlationId', 'csrfOrigin', 'rateLimit', 'securityHeaders']);
    }
    assert.equal(downstreamCalls, 2);

    // 3. Even while bucket is EXHAUSTED (2/2), invalid X-CSRF-Token MUST still return 403 BEFORE 429!
    stageLog.length = 0;
    const badCsrfOnFullBucket = await fetch(`${baseUrl}/api/v1/finance/payouts`, {
      method: 'POST',
      headers: {
        Origin: sameOrigin,
        Cookie: cookieHeader,
        'X-CSRF-Token': 'tampered_csrf_token_value',
      },
      body: JSON.stringify({ amountPaise: 50000 }),
    });
    assert.equal(badCsrfOnFullBucket.status, 403);
    assert.equal(((await badCsrfOnFullBucket.json()) as { code: string }).code, 'CSRF_INVALID');
    assert.deepEqual(stageLog, ['correlationId', 'csrfOrigin']);
    assert.equal(downstreamCalls, 2);

    // 4. Valid CSRF on exhausted bucket -> hits rateLimit -> 429 RATE_LIMITED (before securityHeaders/handler)
    stageLog.length = 0;
    const rateLimitedRes = await fetch(`${baseUrl}/api/v1/finance/payouts`, {
      method: 'POST',
      headers: {
        Origin: sameOrigin,
        Cookie: cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({ amountPaise: 50000 }),
    });
    assert.equal(rateLimitedRes.status, 429);
    assert.equal(rateLimitedRes.headers.get('ratelimit-limit'), '2');
    assert.equal(rateLimitedRes.headers.get('ratelimit-remaining'), '0');
    assert.ok(Number(rateLimitedRes.headers.get('retry-after')) >= 1);
    assert.equal(((await rateLimitedRes.json()) as { code: string }).code, 'RATE_LIMITED');
    assert.deepEqual(stageLog, ['correlationId', 'csrfOrigin', 'rateLimit']);
    assert.equal(downstreamCalls, 2);

    // 5. Advance sliding window past 60s -> allowed again; auth route receives nosniff + no-store; public health skips no-store
    currentNowMs += 61_000;
    const authRes = await fetch(`${baseUrl}/api/v1/auth/session`, {
      headers: { 'X-Request-ID': 'bad id with spaces!' },
    });
    assert.equal(authRes.status, 200);
    // Unsafe inbound X-Request-ID is replaced with a fresh UUID v4
    const mintedReqId = authRes.headers.get('x-request-id') ?? '';
    assert.match(mintedReqId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    assert.equal(authRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(authRes.headers.get('cache-control') ?? '', /no-store/);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('cache-control'), null);

    // 6. Downstream error with raw DPDP PII & secrets -> full pipeline runs -> errorScrubber scrubs log + 500 JSON
    currentNowMs += 61_000;
    stageLog.length = 0;
    const errRes = await fetch(`${baseUrl}/api/v1/finance/boom`, {
      method: 'POST',
      headers: {
        Origin: sameOrigin,
        Cookie: cookieHeader,
        'X-CSRF-Token': session.csrfToken,
        'X-Request-ID': 'trace-pii-boom-1',
      },
      body: JSON.stringify({ trigger: true }),
    });
    assert.equal(errRes.status, 500);
    assert.equal(errRes.headers.get('x-request-id'), 'trace-pii-boom-1');
    assert.equal(errRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(errRes.headers.get('cache-control') ?? '', /no-store/);
    assert.deepEqual(stageLog, [
      'correlationId',
      'csrfOrigin',
      'rateLimit',
      'securityHeaders',
      'errorScrubber',
    ]);

    const errHttpText = await errRes.text();
    assert.equal(errHttpText.includes('9876543210'), false);
    assert.equal(errHttpText.includes('ABCDE1234F'), false);
    assert.equal(errHttpText.includes('ravi.ops@okicici'), false);
    assert.equal(errHttpText.includes(['rzp', 'live', 'abc987654'].join('_')), false);
    assert.equal(errHttpText.includes('stack'), false);

    assert.equal(capturedErrorLogs.length, 1);
    const serializedCaptured = JSON.stringify(capturedErrorLogs[0]);
    const serializedPino = pinoCapture.lines.join('\n');
    for (const logBlob of [serializedCaptured, serializedPino]) {
      assert.equal(logBlob.includes('trace-pii-boom-1'), true);
      assert.equal(logBlob.includes('9876543210'), false, 'Mobile leaked in error log');
      assert.equal(logBlob.includes('2345 6789 0123'), false, 'Aadhaar leaked in error log');
      assert.equal(logBlob.includes('ABCDE1234F'), false, 'PAN leaked in error log');
      assert.equal(logBlob.includes('ravi.ops@okicici'), false, 'UPI leaked in error log');
      assert.equal(logBlob.includes('17.6868'), false, 'GPS leaked in error log');
      assert.equal(logBlob.includes('secretToken'), false, 'Bearer token leaked in error log');
      assert.equal(logBlob.includes('raw123'), false, 'Session cookie leaked in error log');
      assert.equal(logBlob.includes(['rzp', 'live', 'abc987654'].join('_')), false, 'Provider key leaked in error log');
      assert.match(logBlob, /\[REDACTED_PHONE\]|\[REDACTED\]/);
      assert.match(logBlob, /\[REDACTED_AADHAAR\]/);
      assert.match(logBlob, /\[REDACTED_PAN\]/);
      assert.match(logBlob, /\[REDACTED_UPI\]/);
      assert.match(logBlob, /\[REDACTED_GPS\]/);
      assert.match(logBlob, /\[REDACTED_KEY\]/);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('supports Express next()-chain error forwarding, csrfExemptPaths webhooks, and Bearer server calls', async () => {
  const errorLogs: SanitizedErrorLogEntry[] = [];
  const bundle = createV4SecurityMiddlewareBundle({
    csrfSecret: CSRF_SECRET,
    csrfExemptPaths: ['/api/webhooks/razorpay'],
    rateLimit: { windowMs: 60_000, maxRequests: 10 },
    onErrorLog: (e) => errorLogs.push(e),
  });

  // Simulated Express middleware runner executing requestMiddlewares -> route -> errorScrubberMiddleware
  async function runExpressStylePipeline(
    req: V4SecurityRequest,
    route: (req: V4SecurityRequest, res: V4SecurityResponse, next: (err?: unknown) => void) => void
  ): Promise<{ status: number; body: string; headers: Map<string, string> }> {
    const resHeaders = new Map<string, string>();
    let endedBody = '';
    let isEnded = false;
    const mockRes = {
      statusCode: 200,
      get headersSent() {
        return isEnded;
      },
      get writableEnded() {
        return isEnded;
      },
      setHeader(name: string, val: string) {
        resHeaders.set(name.toLowerCase(), String(val));
        return mockRes;
      },
      end(chunk?: string | Buffer) {
        endedBody = chunk ? chunk.toString() : '';
        isEnded = true;
        return mockRes;
      },
    } as unknown as V4SecurityResponse;

    const stack = [...bundle.requestMiddlewares, route];
    let idx = 0;
    await new Promise<void>((resolve) => {
      const next = (err?: unknown) => {
        if (err !== undefined && err !== null) {
          bundle.errorScrubberMiddleware(err, req, mockRes, () => resolve());
          resolve();
          return;
        }
        if (mockRes.writableEnded || idx >= stack.length) {
          resolve();
          return;
        }
        const fn = stack[idx];
        idx += 1;
        fn(req, mockRes, next);
      };
      next();
    });

    return { status: mockRes.statusCode, body: endedBody, headers: resHeaders };
  }

  // Webhook exempt route passes POST without CSRF token/Origin and forwards async error to errorScrubberMiddleware
  const webhookReq = {
    method: 'POST',
    url: '/api/webhooks/razorpay',
    headers: { 'x-request-id': 'wh-req-1' },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as V4SecurityRequest;

  const webhookResult = await runExpressStylePipeline(webhookReq, (_req, _res, next) => {
    next(Object.assign(new Error('Webhook boom mobile 9123456789'), { status: 502, code: 'UPSTREAM_PAN_ABCDE1234F' }));
  });
  assert.equal(webhookResult.status, 502);
  assert.equal(webhookResult.headers.get('x-request-id'), 'wh-req-1');
  assert.equal(webhookResult.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(JSON.stringify(errorLogs[0]).includes('9123456789'), false);
  assert.equal(webhookResult.body.includes('ABCDE1234F'), false);

  // Nested object DPDP scrub preserves safe operational metadata while redacting sensitive values
  const scrubbed = scrubDpdpErrorPayload({
    tenantId: TENANT_UUID,
    nested: {
      phone: '9876543210',
      note: 'User paying via test@okhdfcbank from 17.3850, 78.4867',
    },
  });
  assert.equal(scrubbed.tenantId, TENANT_UUID);
  assert.equal(scrubbed.nested.phone, '[REDACTED]');
  assert.equal(scrubbed.nested.note.includes('test@okhdfcbank'), false);
  assert.equal(scrubbed.nested.note.includes('17.3850'), false);

  // Hygiene & zero-external-dep verification on bundle source
  const src = fs.readFileSync(BUNDLE_SRC_PATH, 'utf8');
  assert.doesNotMatch(src, /\bSYSTEM\b/);
  assert.doesNotMatch(src, /\bdark:/);
  assert.doesNotMatch(src, /Vizag\s+Pilot/i);
  assert.doesNotMatch(src, /from\s+['"]express['"]/);
  assert.doesNotMatch(src, /from\s+['"]helmet['"]/);
});
