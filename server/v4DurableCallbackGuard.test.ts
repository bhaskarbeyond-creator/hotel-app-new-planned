import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_CALLBACK_IDEMPOTENCY_KEY_LENGTH,
  guardDurableCallbackRequest,
  requireDurableStoreForCallback,
  validateCallbackIdempotencyKey,
  type CallbackResponseLike,
  type DurablePoolLike,
} from './v4DurableCallbackGuard';

interface MockResponse extends CallbackResponseLike {
  headers: Record<string, string>;
  bodyText: string;
  ended: boolean;
}

function createMockRes(): MockResponse {
  const headers: Record<string, string> = {};
  const res: MockResponse = {
    statusCode: 200,
    writableEnded: false,
    headers,
    bodyText: '',
    ended: false,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    end(chunk?: string) {
      if (typeof chunk === 'string') {
        res.bodyText += chunk;
      }
      res.ended = true;
      res.writableEnded = true;
      return res;
    },
  };
  return res;
}

function createFakePool(): DurablePoolLike {
  return {
    async query() {
      return { rows: [], rowCount: 0 };
    },
  };
}

test('[PACK-W14-01] Absent activePool (null/undefined/invalid) fails closed with 503 DURABLE_STORE_REQUIRED and never returns 200', () => {
  for (const absentPool of [null, undefined, {}, { query: 'not-a-fn' }] as unknown[]) {
    const res = createMockRes();
    const result = requireDurableStoreForCallback(
      absentPool as DurablePoolLike | null | undefined,
      res
    );

    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 503);
      assert.equal(result.error, 'DURABLE_STORE_REQUIRED');
      assert.equal(result.accepted, false);
      assert.equal(result.persisted, false);
      assert.equal(result.durableStorage, false);
      assert.equal(result.pool, null);
    }

    assert.equal(res.statusCode, 503);
    assert.notEqual(res.statusCode, 200);
    assert.equal(res.ended, true);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(res.headers['cache-control'], 'no-store');

    const parsed = JSON.parse(res.bodyText);
    assert.deepEqual(parsed, {
      ok: false,
      error: 'DURABLE_STORE_REQUIRED',
      accepted: false,
      persisted: false,
      durableStorage: false,
    });
  }

  // Optional sanitized metadata attaches under `meta` without altering mandatory contract keys
  const metaRes = createMockRes();
  const withMeta = requireDurableStoreForCallback(null, metaRes, {
    route: ' /api/webhooks/razorpay ',
    provider: 'razorpay',
    requestId: 'req-42',
  });
  assert.equal(withMeta.ok, false);
  const parsedWithMeta = JSON.parse(metaRes.bodyText);
  assert.equal(parsedWithMeta.ok, false);
  assert.equal(parsedWithMeta.error, 'DURABLE_STORE_REQUIRED');
  assert.equal(parsedWithMeta.accepted, false);
  assert.equal(parsedWithMeta.persisted, false);
  assert.equal(parsedWithMeta.durableStorage, false);
  assert.deepEqual(parsedWithMeta.meta, {
    route: '/api/webhooks/razorpay',
    provider: 'razorpay',
    requestId: 'req-42',
  });
});

test('[PACK-W14-02] Valid activePool passes through without prematurely writing an HTTP response', () => {
  const pool = createFakePool();
  const res = createMockRes();
  const result = requireDurableStoreForCallback(pool, res, {
    route: '/api/webhooks/razorpay',
    provider: 'razorpay',
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.pool, pool);
    assert.equal(result.durableStorage, true);
  }
  assert.equal(res.ended, false);
  assert.equal(res.bodyText, '');
});

test('[PACK-W14-03] Malformed, empty, whitespace-padded, non-string, or oversized idempotency keys return 400 INVALID_IDEMPOTENCY_KEY', () => {
  const invalidCases: Array<{ value: unknown; expectedReason: string }> = [
    { value: null, expectedReason: 'NON_STRING' },
    { value: undefined, expectedReason: 'NON_STRING' },
    { value: 12345, expectedReason: 'NON_STRING' },
    { value: ['evt_1'], expectedReason: 'NON_STRING' },
    { value: '', expectedReason: 'EMPTY' },
    { value: '   ', expectedReason: 'WHITESPACE_PADDED' },
    { value: ' evt_123', expectedReason: 'WHITESPACE_PADDED' },
    { value: 'evt_123 ', expectedReason: 'WHITESPACE_PADDED' },
    { value: '\tevt_123\n', expectedReason: 'WHITESPACE_PADDED' },
    { value: 'evt 123', expectedReason: 'CONTAINS_WHITESPACE' },
    { value: 'evt\n123', expectedReason: 'CONTAINS_WHITESPACE' },
    {
      value: 'k'.repeat(MAX_CALLBACK_IDEMPOTENCY_KEY_LENGTH + 1),
      expectedReason: 'OVERSIZED',
    },
    { value: 'evt_123;DROP_TABLE', expectedReason: 'MALFORMED_CHARS' },
    { value: 'evt_<script>', expectedReason: 'MALFORMED_CHARS' },
    { value: '../etc/passwd', expectedReason: 'MALFORMED_CHARS' },
    { value: 'evt\u0000null', expectedReason: 'MALFORMED_CHARS' },
  ];

  for (const tc of invalidCases) {
    const res = validateCallbackIdempotencyKey(tc.value);
    assert.equal(res.ok, false, `Expected key=${JSON.stringify(tc.value)} to fail`);
    if (!res.ok) {
      assert.equal(res.status, 400);
      assert.equal(res.error, 'INVALID_IDEMPOTENCY_KEY');
      assert.equal(res.reason, tc.expectedReason);
      assert.deepEqual(res.envelope, {
        ok: false,
        status: 400,
        error: 'INVALID_IDEMPOTENCY_KEY',
        accepted: false,
        persisted: false,
        message: res.message,
      });
    }
  }
});

test('[PACK-W14-04] Valid UUID and provider callback keys pass validation and combined guard', () => {
  const validUuid = '550e8400-e29b-41d4-a716-446655440000';
  const uuidResult = validateCallbackIdempotencyKey(validUuid);
  assert.equal(uuidResult.ok, true);
  if (uuidResult.ok) {
    assert.equal(uuidResult.key, validUuid);
    assert.equal(uuidResult.isUuid, true);
  }

  const maxLenKey = 'x'.repeat(MAX_CALLBACK_IDEMPOTENCY_KEY_LENGTH);
  for (const validKey of [
    'evt_1PabcXYZ_001',
    'wa:msg:waba99:mid.12345',
    'rzp/pay_99887766:captured',
    maxLenKey,
  ]) {
    const keyResult = validateCallbackIdempotencyKey(validKey);
    assert.equal(keyResult.ok, true, `Expected valid key=${validKey} to pass`);
    if (keyResult.ok) {
      assert.equal(keyResult.key, validKey);
      assert.equal(keyResult.isUuid, false);
    }
  }

  // Combined guard enforces key validation first (400), then durable pool (503), then allows pass-through
  const pool = createFakePool();
  const badKeyRes = createMockRes();
  const badKeyCombined = guardDurableCallbackRequest(pool, badKeyRes, ' padded-key ');
  assert.equal(badKeyCombined.ok, false);
  assert.equal(badKeyRes.statusCode, 400);
  assert.equal(JSON.parse(badKeyRes.bodyText).error, 'INVALID_IDEMPOTENCY_KEY');

  const noPoolRes = createMockRes();
  const noPoolCombined = guardDurableCallbackRequest(null, noPoolRes, validUuid, {
    route: '/api/webhooks/razorpay',
  });
  assert.equal(noPoolCombined.ok, false);
  assert.equal(noPoolRes.statusCode, 503);
  assert.equal(JSON.parse(noPoolRes.bodyText).error, 'DURABLE_STORE_REQUIRED');
  assert.equal(JSON.parse(noPoolRes.bodyText).accepted, false);
  assert.equal(JSON.parse(noPoolRes.bodyText).persisted, false);

  const okRes = createMockRes();
  const okCombined = guardDurableCallbackRequest(pool, okRes, validUuid);
  assert.equal(okCombined.ok, true);
  if (okCombined.ok) {
    assert.equal(okCombined.pool, pool);
    assert.equal(okCombined.key, validUuid);
    assert.equal(okCombined.isUuid, true);
    assert.equal(okCombined.durableStorage, true);
  }
  assert.equal(okRes.ended, false);
});

test('[PACK-W14-05] Standalone contract contains zero reserved service-role tokens', () => {
  const implSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4DurableCallbackGuard.ts'),
    'utf8'
  );
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4DurableCallbackGuard.test.ts'),
    'utf8'
  );
  const banned = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(banned), false);
  assert.equal(testSrc.includes(banned), false);
});
