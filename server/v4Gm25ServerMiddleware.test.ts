import test from 'node:test';
import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';

import {
  WEBHOOK_SECRET_UNCONFIGURED_CODE,
  createGm25WebhookMiddleware,
  evaluateGm25WebhookRequest,
} from './gm25/gm25WebhookMiddleware';

import {
  Gm25SlidingWindowRateLimiter,
  RATE_LIMIT_SALT_UNCONFIGURED_CODE,
  createGm25RateLimitMiddleware,
} from './gm25/gm25RateLimitGuard';

import {
  buildScrubbedErrorResponse,
  createGm25PiiScrubberMiddleware,
  scrubGm25Payload,
  scrubGm25Text,
} from './gm25/gm25PiiScrubberMiddleware';

import {
  WebhookIntakeProcessor,
  signWebhookPayloadHmacSha256,
} from '../src/domain/gm25/gm25WebhookIntakeContract';

const TEST_WEBHOOK_SECRET = 'whsec_gm25_middleware_9988776655443322';
const TEST_RATE_LIMIT_SALT = 'rl_salt_gm25_prod_1122334455667788';
const NOW_MS = 1_798_672_000_000;

function makeWebhookPayload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    provider: 'RAZORPAYX',
    eventId: 'evt_mw_001',
    eventType: 'PROVIDER_SETTLED',
    settlementId: 'stl_mw_001',
    payeeId: 'wrk_mw_001',
    utr_reference: 'UTR_MW_20261230_001',
    idempotency_key: 'gm25_mw_idem_00000000000001',
    disbursementRail: 'BANK_DBT_IMPS',
    amountPaise: '250000',
    workerFeePaise: '0',
    eventTimestampMs: NOW_MS - 1_500,
    ...overrides,
  });
}

function makeMockHttpRes() {
  let statusCode = 0;
  let headers: Record<string, string> = {};
  let bodyText = '';
  const mockRes = {
    headersSent: false,
    writeHead(status: number, hdrs?: Record<string, string>) {
      statusCode = status;
      if (hdrs) headers = { ...hdrs };
      mockRes.headersSent = true;
    },
    end(chunk?: string | Buffer) {
      bodyText = typeof chunk === 'string' ? chunk : chunk ? chunk.toString('utf8') : '';
    },
  };
  return {
    res: mockRes as unknown as ServerResponse,
    read() {
      return {
        statusCode,
        headers,
        json: bodyText ? JSON.parse(bodyText) : null,
      };
    },
  };
}

// ============================================================================
// 1. GM25 Webhook Middleware Tests (Tests 01-08)
// ============================================================================

test('01. Missing / empty / whitespace webhook secret fails closed with 503 WEBHOOK_SECRET_UNCONFIGURED (never falls back)', () => {
  const rawBody = makeWebhookPayload();
  const sig = signWebhookPayloadHmacSha256(rawBody, TEST_WEBHOOK_SECRET);

  for (const env of [{}, { GM25_WEBHOOK_SECRET: '' }, { GM25_WEBHOOK_SECRET: '   ' }]) {
    const res = evaluateGm25WebhookRequest(
      { rawBody, headers: { 'x-gm25-signature': sig } },
      { env, nowMs: () => NOW_MS }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 503);
      assert.equal(res.body.error, WEBHOOK_SECRET_UNCONFIGURED_CODE);
    }
  }
});

test('02. Valid HMAC-SHA256 webhook verifies cleanly via timingSafeEqual and HTTP middleware', async () => {
  const rawBody = makeWebhookPayload();
  const sig = signWebhookPayloadHmacSha256(rawBody, TEST_WEBHOOK_SECRET);
  const mw = createGm25WebhookMiddleware({
    env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET },
    nowMs: () => NOW_MS,
  });

  const mock = makeMockHttpRes();
  const res = await mw(
    {
      rawBody,
      headers: { 'x-gm25-signature': sig },
    } as never,
    mock.res
  );

  assert.equal(res.ok, true);
  assert.equal(mock.read().statusCode, 200);
  assert.equal(mock.read().json.disposition, 'ACCEPTED_NEW');
  assert.equal(mock.read().json.state, 'CONFIRMED_SETTLED');
});

test('03. Tampered payload body or mismatched signature fails closed with 401', () => {
  const rawBody = makeWebhookPayload({ amountPaise: '250000' });
  const sig = signWebhookPayloadHmacSha256(rawBody, TEST_WEBHOOK_SECRET);
  const tampered = makeWebhookPayload({ amountPaise: '999999' });

  const res = evaluateGm25WebhookRequest(
    { rawBody: tampered, headers: { 'x-gm25-signature': sig } },
    { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET }, nowMs: () => NOW_MS }
  );
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'SIGNATURE_INVALID');
  }
});

test('04. Wrong-length, non-hex, and missing HMAC signatures fail closed with 401 without throwing RangeError', () => {
  const rawBody = makeWebhookPayload();

  for (const badSig of [undefined, '', 'short', 'f'.repeat(128), 'g'.repeat(64)]) {
    const res = evaluateGm25WebhookRequest(
      { rawBody, headers: badSig !== undefined ? { 'x-gm25-signature': badSig } : {} },
      { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET }, nowMs: () => NOW_MS }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 401);
    }
  }
});

test('05. Replay window rejects stale and future-skewed signed webhooks with 400', () => {
  const processor = new WebhookIntakeProcessor();

  const staleBody = makeWebhookPayload({ eventTimestampMs: NOW_MS - 301_000 });
  const staleRes = evaluateGm25WebhookRequest(
    {
      rawBody: staleBody,
      headers: { 'x-gm25-signature': signWebhookPayloadHmacSha256(staleBody, TEST_WEBHOOK_SECRET) },
    },
    { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET }, nowMs: () => NOW_MS, processor }
  );
  assert.equal(staleRes.ok, false);
  if (!staleRes.ok) {
    assert.equal(staleRes.status, 400);
    assert.equal(staleRes.body.error, 'TIMESTAMP_STALE');
  }

  const futureBody = makeWebhookPayload({ eventTimestampMs: NOW_MS + 301_000 });
  const futureRes = evaluateGm25WebhookRequest(
    {
      rawBody: futureBody,
      headers: { 'x-gm25-signature': signWebhookPayloadHmacSha256(futureBody, TEST_WEBHOOK_SECRET) },
    },
    { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET }, nowMs: () => NOW_MS, processor }
  );
  assert.equal(futureRes.ok, false);
  if (!futureRes.ok) {
    assert.equal(futureRes.status, 400);
    assert.equal(futureRes.body.error, 'TIMESTAMP_FUTURE_SKEW');
  }
});

test('06. Idempotent duplicate delivery returns 200 IDEMPOTENT_REPLAY and conflicting payload returns 409 CONFLICT', () => {
  const processor = new WebhookIntakeProcessor();
  const rawBody = makeWebhookPayload();
  const sig = signWebhookPayloadHmacSha256(rawBody, TEST_WEBHOOK_SECRET);

  const first = evaluateGm25WebhookRequest(
    { rawBody, headers: { 'x-gm25-signature': sig } },
    { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET }, nowMs: () => NOW_MS, processor }
  );
  assert.equal(first.ok, true);
  if (first.ok) processor.recordCommittedWebhookReplay(first.outcome);

  const replay = evaluateGm25WebhookRequest(
    { rawBody, headers: { 'x-gm25-signature': sig } },
    { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET }, nowMs: () => NOW_MS + 1_000, processor }
  );
  assert.equal(replay.ok, true);
  if (replay.ok) {
    assert.equal(replay.status, 200);
    assert.equal(replay.body.disposition, 'IDEMPOTENT_REPLAY');
  }

  const conflictBody = makeWebhookPayload({ amountPaise: '250001' });
  const conflict = evaluateGm25WebhookRequest(
    {
      rawBody: conflictBody,
      headers: { 'x-gm25-signature': signWebhookPayloadHmacSha256(conflictBody, TEST_WEBHOOK_SECRET) },
    },
    { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET }, nowMs: () => NOW_MS + 1_500, processor }
  );
  assert.equal(conflict.ok, false);
  if (!conflict.ok) {
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error, 'PAYLOAD_FINGERPRINT_MISMATCH');
    assert.equal(conflict.body.code, 'PAYLOAD_FINGERPRINT_MISMATCH');
  }
});

// ============================================================================
// 2. GM25 Sliding-Window Rate Limit Guard Tests (Tests 07-12)
// ============================================================================

test('07. Production mode rate limiter fails closed with 503 RATE_LIMIT_SALT_UNCONFIGURED when salt missing', () => {
  const limiter = new Gm25SlidingWindowRateLimiter({
    env: { NODE_ENV: 'production' },
    nowMs: () => NOW_MS,
  });

  const decision = limiter.checkAndConsume({
    destination: 'public.hotels.demo',
    clientIp: '203.0.113.15',
    contactEmail: 'ops@venue.in',
  });
  assert.equal(decision.allowed, false);
  if (!decision.allowed && decision.status === 503) {
    assert.equal(decision.status, 503);
    assert.equal(decision.body.error, RATE_LIMIT_SALT_UNCONFIGURED_CODE);
  }
});

test('08. Sliding-window limiter allows up to quota then enforces 429 with accurate Retry-After', () => {
  let clock = NOW_MS;
  const limiter = new Gm25SlidingWindowRateLimiter({
    env: { NODE_ENV: 'production', GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT },
    rules: {
      'public.hotels.demo': { windowMs: 60_000, maxRequests: 3 },
    },
    nowMs: () => clock,
  });

  const input = {
    destination: 'public.hotels.demo' as const,
    clientIp: '203.0.113.20',
    contactEmail: 'events@hotel.in',
  };

  assert.equal(limiter.checkAndConsume(input).allowed, true); // t = 0
  clock += 10_000;
  assert.equal(limiter.checkAndConsume(input).allowed, true); // t = 10s
  clock += 10_000;
  assert.equal(limiter.checkAndConsume(input).allowed, true); // t = 20s

  // t = 25s -> blocked; oldest entry was at t=0 so expires at t=60s => 35s left
  clock += 5_000;
  const blocked = limiter.checkAndConsume(input);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed && blocked.status === 429) {
    assert.equal(blocked.status, 429);
    assert.equal(blocked.retryAfterSeconds, 35);
    assert.equal(blocked.headers['Retry-After'], '35');
    assert.equal(blocked.body.error, 'RATE_LIMIT_EXCEEDED');
  }

  // t = 61s -> oldest entry (t=0) slid out of 60s window! Next request allowed
  clock = NOW_MS + 61_000;
  const recovered = limiter.checkAndConsume(input);
  assert.equal(recovered.allowed, true);
});

test('09. Rate-limit HMAC bucket keys contain ZERO raw IP, email, or phone PII', () => {
  const rawIp = '198.51.100.77';
  const rawEmail = 'GM.Private@PalaceHotel.co.in';
  const rawPhone = '+91 9876543210';

  const limiter = new Gm25SlidingWindowRateLimiter({
    env: { NODE_ENV: 'production', GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT },
    nowMs: () => NOW_MS,
  });

  const decision = limiter.checkAndConsume({
    destination: 'public.contact.support',
    clientIp: rawIp,
    contactEmail: rawEmail,
    contactPhone: rawPhone,
  });
  assert.equal(decision.allowed, true);
  const trackedKeys = limiter.getTrackedBucketKeys();
  assert.equal(trackedKeys.length, 1);
  const key = trackedKeys[0];
  assert.equal(key.startsWith('gm25:rl:public.contact.support:'), true);
  assert.equal(key.includes(rawIp), false);
  assert.equal(key.toLowerCase().includes('palacehotel'), false);
  assert.equal(key.includes('9876543210'), false);
});

test('10. Non-production rate limiter uses ephemeral CSPRNG salt and HTTP middleware writes 429 + Retry-After', () => {
  const limiterA = new Gm25SlidingWindowRateLimiter({ env: { NODE_ENV: 'test' } });
  const limiterB = new Gm25SlidingWindowRateLimiter({ env: { NODE_ENV: 'test' } });
  const keyA = limiterA.computeBucketKey({ destination: 'public.hotels.demo', clientIp: '1.2.3.4' });
  const keyB = limiterB.computeBucketKey({ destination: 'public.hotels.demo', clientIp: '1.2.3.4' });
  assert.ok(keyA && keyB);
  assert.notEqual(keyA, keyB, 'Ephemeral CSPRNG salts must differ per instance when env unset');

  const enforce = createGm25RateLimitMiddleware({
    env: { NODE_ENV: 'production', GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT },
    rules: { 'public.contact.support': { windowMs: 30_000, maxRequests: 1 } },
    nowMs: () => NOW_MS,
  });

  const mock1 = makeMockHttpRes();
  const d1 = enforce(
    { headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1' }, socket: {} as never },
    mock1.res,
    'public.contact.support'
  );
  assert.equal(d1.allowed, true);

  const mock2 = makeMockHttpRes();
  const d2 = enforce(
    { headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1' }, socket: {} as never },
    mock2.res,
    'public.contact.support'
  );
  assert.equal(d2.allowed, false);
  assert.equal(mock2.read().statusCode, 429);
  assert.equal(mock2.read().headers['Retry-After'], '30');
});

// ============================================================================
// 3. Authoritative GM25 PII / GPS / Secret Scrubber Tests (Tests 11-20)
// ============================================================================

test('11. Scrubs Indian mobile numbers (+91 and bare 10-digit formats)', () => {
  const out = scrubGm25Text('Call steward at +91 9876543210 or backup 91-9811122233 or 88001 12233 now');
  assert.equal(out.includes('9876543210'), false);
  assert.equal(out.includes('9811122233'), false);
  assert.equal(out.includes('88001'), false);
  assert.equal(out.match(/\[REDACTED_PHONE\]/g)?.length, 3);
});

test('12. Scrubs 12-digit continuous and 4-4-4 spaced/hyphenated Aadhaar numbers', () => {
  const out = scrubGm25Text('Aadhaar refs 123456789012 and 2345 6789 0123 and 3456-7890-1234 checked.');
  assert.equal(out.includes('123456789012'), false);
  assert.equal(out.includes('2345 6789 0123'), false);
  assert.equal(out.includes('3456-7890-1234'), false);
  assert.equal(out.match(/\[REDACTED_AADHAAR\]/g)?.length, 3);
});

test('13. Scrubs PAN identifiers (upper & mixed case) and email addresses', () => {
  const out = scrubGm25Text('Vendor PAN ABCDE1234F or abcde9999z billed ops.manager@TajBanquets.co.in');
  assert.equal(out.includes('ABCDE1234F'), false);
  assert.equal(out.includes('abcde9999z'), false);
  assert.equal(out.includes('TajBanquets.co.in'), false);
  assert.equal(out.match(/\[REDACTED_PAN\]/g)?.length, 2);
  assert.equal(out.includes('[REDACTED_EMAIL]'), true);
});

test('14. Scrubs decimal lat/lng and DMS GPS coordinates', () => {
  const outDec = scrubGm25Text('Gate beacon at 17.6868, 83.2185 and lat=19.0760, lng=72.8777 inside basement');
  assert.equal(outDec.includes('17.6868'), false);
  assert.equal(outDec.includes('83.2185'), false);
  assert.equal(outDec.includes('19.0760'), false);
  assert.equal(outDec.includes('72.8777'), false);

  const outDms = scrubGm25Text(`Gate scan near 28°36'50.2"N 77°12'32.4"E confirmed`);
  assert.equal(outDms.includes(`28°36'50.2"N`), false);
  assert.equal(outDms.includes(`77°12'32.4"E`), false);
  assert.equal(outDms.includes('[REDACTED_GPS]'), true);
});

test('15. Scrubs Authorization Bearer, JWTs, Cookie, and Set-Cookie session tokens', () => {
  const out = scrubGm25Text(
    'Authorization: Bearer sk_secret_abc123.xyz | Cookie: atithi_session=sess_secret_val; atithi_csrf=csrf_secret_99 | Set-Cookie: sessionid=xyz999; HttpOnly'
  );
  assert.equal(out.includes('sk_secret_abc123'), false);
  assert.equal(out.includes('sess_secret_val'), false);
  assert.equal(out.includes('csrf_secret_99'), false);
  assert.equal(out.includes('xyz999'), false);
});

test('16. Recursively scrubs nested objects, arrays, and sensitive keys while preserving non-PII fields', () => {
  const payload = {
    bookingId: 'bk_2026_101',
    venueCode: 'DEL_01',
    nested: [
      {
        note: 'Steward phone +91 9820012345 PAN ABCDE1234F at 12.9716, 77.5946',
        aadhaar: '1234 5678 9012',
        authorization: 'Bearer secret_jwt_token',
      },
    ],
  };

  const scrubbed = scrubGm25Payload(payload);
  assert.equal(scrubbed.bookingId, 'bk_2026_101');
  assert.equal(scrubbed.venueCode, 'DEL_01');
  assert.equal(scrubbed.nested[0].aadhaar, '[REDACTED]');
  assert.equal(scrubbed.nested[0].authorization, '[REDACTED]');
  assert.equal(scrubbed.nested[0].note.includes('9820012345'), false);
  assert.equal(scrubbed.nested[0].note.includes('ABCDE1234F'), false);
  assert.equal(scrubbed.nested[0].note.includes('12.9716'), false);
});

test('17. Circular object and array references scrub safely without throwing RangeError', () => {
  const root: Record<string, unknown> = {
    email: 'leak@example.com',
    notes: ['Bearer tok_123456'],
  };
  root.self = root;
  (root.notes as unknown[]).push(root.notes);

  const scrubbed = scrubGm25Payload(root);
  assert.equal(scrubbed.email, '[REDACTED]');
  assert.equal(scrubbed.self, '[Circular]');
  assert.equal((scrubbed.notes as unknown[])[0], 'Bearer [REDACTED_TOKEN]');
  assert.equal((scrubbed.notes as unknown[])[1], '[Circular]');
});

test('18. Scrubs Error message, stack trace, and nested Error cause before logging or HTTP response', () => {
  const cause = new Error('DB auth failed for ops@venue.in Cookie: atithi_session=abc_secret');
  const outer = new Error(
    'Failed payout notify for +91 9876543210 PAN AAAAA1111A near 19.0760, 72.8777',
    { cause }
  );

  const resp = buildScrubbedErrorResponse({
    status: 500,
    code: 'INTERNAL_FAILURE',
    err: outer,
    includeStack: true,
  });
  const serialized = JSON.stringify(resp);
  assert.equal(serialized.includes('9876543210'), false);
  assert.equal(serialized.includes('AAAAA1111A'), false);
  assert.equal(serialized.includes('19.0760'), false);
  assert.equal(serialized.includes('ops@venue.in'), false);
  assert.equal(serialized.includes('abc_secret'), false);
});

test('19. createGm25PiiScrubberMiddleware redacts request headers and emits scrubbed HTTP error JSON', () => {
  const emitted: Record<string, unknown>[] = [];
  const scrubber = createGm25PiiScrubberMiddleware({
    onAuditLog: (snap) => emitted.push(snap),
  });

  const safeReq = scrubber.sanitizeRequestMetadata({
    method: 'POST',
    url: '/api/gm25/public/contact',
    headers: {
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.' + 'eyJzdWIiOiJ1MSJ9.' + 'sig123456',
      cookie: 'atithi_session=super_secret_cookie_val',
      'x-request-id': 'req_ok_01',
    },
  });
  scrubber.sanitizeLogRecord(safeReq);
  assert.equal(emitted.length, 1);
  const logJson = JSON.stringify(emitted[0]);
  assert.equal(logJson.includes('super_secret_cookie_val'), false);
  assert.equal(logJson.includes('sig123456'), false);
  assert.equal(logJson.includes('req_ok_01'), true);

  const mock = makeMockHttpRes();
  scrubber.sendScrubbedError(
    mock.res,
    400,
    'BAD_INPUT',
    new Error('Rejected raw Aadhaar 9999 8888 7777')
  );
  assert.equal(mock.read().statusCode, 400);
  assert.equal(mock.read().json.message.includes('9999 8888 7777'), false);
  assert.equal(mock.read().json.message.includes('[REDACTED_AADHAAR]'), true);
});

test('20. Regression check: scrubber preserves non-PII BigInt amounts and invoice numbers untouched', () => {
  const msg = 'Invoice INV-2026-0091 total=141600n paise settled cleanly.';
  assert.equal(scrubGm25Text(msg), msg);
});

test('21. Under-length webhook secret returns 503 and empty webhook body returns 400 fail-closed', () => {
  const rawBody = makeWebhookPayload();
  const shortSecretRes = evaluateGm25WebhookRequest(
    { rawBody, headers: { 'x-gm25-signature': 'a'.repeat(64) } },
    { env: { GM25_WEBHOOK_SECRET: 'too_short' }, nowMs: () => NOW_MS }
  );
  assert.equal(shortSecretRes.ok, false);
  if (!shortSecretRes.ok) {
    assert.equal(shortSecretRes.status, 503);
    assert.equal(shortSecretRes.body.error, WEBHOOK_SECRET_UNCONFIGURED_CODE);
  }

  const emptyBodyRes = evaluateGm25WebhookRequest(
    { rawBody: '   ', headers: { 'x-gm25-signature': signWebhookPayloadHmacSha256('   ', TEST_WEBHOOK_SECRET) } },
    { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET }, nowMs: () => NOW_MS }
  );
  assert.equal(emptyBodyRes.ok, false);
  if (!emptyBodyRes.ok) {
    assert.equal(emptyBodyRes.status, 400);
    assert.equal(emptyBodyRes.body.error, 'EMPTY_WEBHOOK_BODY');
  }
});
