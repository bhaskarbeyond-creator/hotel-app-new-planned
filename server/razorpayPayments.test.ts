import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  RAZORPAY_ORDERS_URL,
  createRazorpayOrder,
  isRazorpayPaymentsConfigured,
  parseRazorpayPaymentWebhook,
  serializeRazorpayOrderPayload,
  verifyRazorpayPaymentSignature,
  verifyRazorpayPaymentsWebhook,
} from './razorpayPayments';

const SYNTH_KEY_ID = 'rzp_test_SYNTHKEYID001';
const SYNTH_KEY_SECRET = 'synth_razorpay_secret_do_not_leak_999';
const SYNTH_WEBHOOK_SECRET = 'synth_razorpay_webhook_secret_888';
const SYNTH_ENV = { RAZORPAY_KEY_ID: SYNTH_KEY_ID, RAZORPAY_KEY_SECRET: SYNTH_KEY_SECRET };

test('[T-RZP-01] Unconfigured env returns false and NOT_CONFIGURED without calling fetch', async () => {
  assert.equal(isRazorpayPaymentsConfigured({}), false);
  assert.equal(isRazorpayPaymentsConfigured({ RAZORPAY_KEY_ID: SYNTH_KEY_ID }), false);
  assert.equal(isRazorpayPaymentsConfigured({ RAZORPAY_KEY_SECRET: SYNTH_KEY_SECRET }), false);

  let fetchCalled = false;
  const res = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-viz-001' },
    {
      env: {},
      fetchImpl: (async () => {
        fetchCalled = true;
        throw new Error('Must not call fetch when unconfigured');
      }) as typeof fetch,
    }
  );
  assert.equal(fetchCalled, false);
  assert.deepEqual(res, {
    ok: false,
    errorCode: 'NOT_CONFIGURED',
    errorMessage: 'Razorpay Payments credentials are not configured.',
    outcome: 'REJECTED',
    retryable: false,
  });
});

test('[T-RZP-02] Invalid amountPaise, non-INR currency, and invalid receipt are rejected before network call', async () => {
  const noFetch = (async () => {
    throw new Error('Should not reach fetch on validation error');
  }) as typeof fetch;

  for (const badAmount of [-100, 0, 99, 500.5, 100_000_001, Number.NaN]) {
    const res = await createRazorpayOrder(
      { amountPaise: badAmount, currency: 'INR', receipt: 'inv-ok' },
      { env: SYNTH_ENV, fetchImpl: noFetch }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorCode, 'INVALID_AMOUNT');
      assert.equal(res.outcome, 'REJECTED');
    }
  }

  const badCurrency = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'USD', receipt: 'inv-ok' },
    { env: SYNTH_ENV, fetchImpl: noFetch }
  );
  assert.equal(badCurrency.ok, false);
  if (!badCurrency.ok) assert.equal(badCurrency.errorCode, 'INVALID_CURRENCY');

  const badReceiptEmpty = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: '   ' },
    { env: SYNTH_ENV, fetchImpl: noFetch }
  );
  assert.equal(badReceiptEmpty.ok, false);
  if (!badReceiptEmpty.ok) assert.equal(badReceiptEmpty.errorCode, 'INVALID_RECEIPT');

  const badReceiptLong = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'r'.repeat(41) },
    { env: SYNTH_ENV, fetchImpl: noFetch }
  );
  assert.equal(badReceiptLong.ok, false);
  if (!badReceiptLong.ok) assert.equal(badReceiptLong.errorCode, 'INVALID_RECEIPT');
});

test('[T-RZP-03] createRazorpayOrder sends exact /v1/orders payload, Basic Auth header, and validates full identity', async () => {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;
  const expectedAuth = `Basic ${Buffer.from(`${SYNTH_KEY_ID}:${SYNTH_KEY_SECRET}`).toString('base64')}`;

  const res = await createRazorpayOrder(
    {
      amountPaise: 250000,
      currency: 'INR',
      receipt: 'inv-viz-2026-001',
      notes: { tenant: 'vizag-hotel-01' },
    },
    {
      env: SYNTH_ENV,
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedInit = init;
        return new Response(
          JSON.stringify({
            entity: 'order',
            id: 'order_SYNTH20260001',
            amount: 250000,
            currency: 'INR',
            receipt: 'inv-viz-2026-001',
            status: 'created',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }) as typeof fetch,
    }
  );

  assert.equal(capturedUrl, RAZORPAY_ORDERS_URL);
  assert.equal(capturedInit?.method, 'POST');
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(headers.Authorization, expectedAuth);
  assert.equal(headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
    amount: 250000,
    currency: 'INR',
    receipt: 'inv-viz-2026-001',
    notes: { tenant: 'vizag-hotel-01' },
  });
  assert.deepEqual(res, {
    ok: true,
    orderId: 'order_SYNTH20260001',
    receipt: 'inv-viz-2026-001',
    amountPaise: 250000,
    currency: 'INR',
    status: 'created',
  });
});

test('[T-RZP-04] Error & timeout sanitization never leaks secrets and marks ambiguous outcomes UNKNOWN', async () => {
  const basicToken = Buffer.from(`${SYNTH_KEY_ID}:${SYNTH_KEY_SECRET}`).toString('base64');

  const httpErr = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-err-1' },
    {
      env: SYNTH_ENV,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'BAD_REQUEST_ERROR',
              description: `Auth failed Basic ${basicToken} secret=${SYNTH_KEY_SECRET} key=${SYNTH_KEY_ID}`,
            },
          }),
          { status: 502, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch,
    }
  );
  assert.equal(httpErr.ok, false);
  if (!httpErr.ok) {
    assert.equal(httpErr.errorCode, 'AMBIGUOUS_OUTCOME');
    assert.equal(httpErr.outcome, 'UNKNOWN');
    assert.equal(httpErr.retryable, false);
    assert.ok(!httpErr.errorMessage.includes(SYNTH_KEY_SECRET));
    assert.ok(!httpErr.errorMessage.includes(basicToken));
    assert.ok(!httpErr.errorMessage.includes(SYNTH_KEY_ID));
  }

  const timeoutErr = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-err-2' },
    {
      env: SYNTH_ENV,
      timeoutMs: 100,
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error(`Aborted Basic ${basicToken}`);
            err.name = 'AbortError';
            reject(err);
          });
        })) as typeof fetch,
    }
  );
  assert.equal(timeoutErr.ok, false);
  if (!timeoutErr.ok) {
    assert.equal(timeoutErr.errorCode, 'AMBIGUOUS_OUTCOME');
    assert.equal(timeoutErr.outcome, 'UNKNOWN');
    assert.equal(timeoutErr.retryable, false);
    assert.ok(!timeoutErr.errorMessage.includes(SYNTH_KEY_SECRET));
    assert.ok(!timeoutErr.errorMessage.includes(basicToken));
  }
});

test('[T-RZP-05] verifyRazorpayPaymentSignature verifies ${orderId}|${paymentId} HMAC-SHA256 fail-closed', () => {
  const orderId = 'order_SYNTH20260001';
  const paymentId = 'pay_SYNTH20260001';
  const validSig = crypto
    .createHmac('sha256', SYNTH_KEY_SECRET)
    .update(`${orderId}|${paymentId}`, 'utf8')
    .digest('hex');

  assert.deepEqual(
    verifyRazorpayPaymentSignature({ orderId, paymentId, signature: validSig }, SYNTH_KEY_SECRET),
    { ok: true, verified: true }
  );
  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId: 'pay_TAMPERED', signature: validSig }, SYNTH_KEY_SECRET)
      .verified,
    false
  );
  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId, signature: '' }, SYNTH_KEY_SECRET).verified,
    false
  );
  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId, signature: validSig }, '').verified,
    false
  );
});

test('[T-RZP-06] verifyRazorpayPaymentsWebhook checks raw-body HMAC-SHA256 fail-closed', () => {
  const rawBody = Buffer.from('{"event":"payment.captured","created_at":1766800001,"payload":{}}', 'utf8');
  const validSig = crypto.createHmac('sha256', SYNTH_WEBHOOK_SECRET).update(rawBody).digest('hex');

  assert.deepEqual(verifyRazorpayPaymentsWebhook(rawBody, validSig, SYNTH_WEBHOOK_SECRET), {
    ok: true,
    verified: true,
  });
  const tampered = Buffer.from('{"event":"payment.captured","created_at":1766800002,"payload":{}}', 'utf8');
  assert.equal(verifyRazorpayPaymentsWebhook(tampered, validSig, SYNTH_WEBHOOK_SECRET).verified, false);
  assert.equal(verifyRazorpayPaymentsWebhook(rawBody, validSig, '').verified, false);
  assert.equal(verifyRazorpayPaymentsWebhook('', validSig, SYNTH_WEBHOOK_SECRET).verified, false);
});

test('[T-RZP-07] parseRazorpayPaymentWebhook handles captured, failed, authorized, order.paid, and malformed input', () => {
  const captured = parseRazorpayPaymentWebhook({
    event: 'payment.captured',
    created_at: 1766800001,
    account_id: 'acc_SYNTH01',
    payload: {
      payment: {
        entity: {
          id: 'pay_001',
          order_id: 'order_001',
          amount: 250000,
          currency: 'INR',
          status: 'captured',
        },
      },
    },
  });
  assert.deepEqual(captured, {
    event: 'payment.captured',
    createdAt: 1766800001,
    accountId: 'acc_SYNTH01',
    paymentId: 'pay_001',
    orderId: 'order_001',
    amountPaise: 250000,
    currency: 'INR',
    status: 'captured',
  });

  const failed = parseRazorpayPaymentWebhook({
    event: 'payment.failed',
    created_at: 1766800002,
    payload: {
      payment: {
        entity: {
          id: 'pay_002',
          order_id: 'order_002',
          amount: 10000,
          currency: 'INR',
          status: 'failed',
          error_code: 'BAD_REQUEST_ERROR',
          error_description: 'UNTRUSTED_ARBITRARY_TEXT',
        },
      },
    },
  });
  assert.equal(failed?.event, 'payment.failed');
  if (failed?.event === 'payment.failed') {
    assert.equal(failed.errorCode, 'BAD_REQUEST_ERROR');
    assert.ok(!failed.errorDescription?.includes('UNTRUSTED_ARBITRARY_TEXT'));
  }

  assert.equal(parseRazorpayPaymentWebhook({ event: 'refund.created', created_at: 1766800003, payload: {} }), null);
  assert.equal(parseRazorpayPaymentWebhook({}), null);
  assert.equal(parseRazorpayPaymentWebhook(null), null);
  assert.equal(parseRazorpayPaymentWebhook('bad-payload'), null);
});

test('[T-RZP-08] P1-01: Network error, HTTP 502/504, and malformed HTTP 200 return AMBIGUOUS_OUTCOME (non-retryable)', async () => {
  const netErr = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-net-1' },
    {
      env: SYNTH_ENV,
      fetchImpl: (async () => {
        throw new Error('ECONNRESET after send');
      }) as typeof fetch,
    }
  );
  assert.equal(netErr.ok, false);
  if (!netErr.ok) {
    assert.equal(netErr.errorCode, 'AMBIGUOUS_OUTCOME');
    assert.equal(netErr.outcome, 'UNKNOWN');
    assert.equal(netErr.retryable, false);
  }

  for (const status of [502, 504]) {
    const res = await createRazorpayOrder(
      { amountPaise: 50000, currency: 'INR', receipt: `inv-http-${status}` },
      {
        env: SYNTH_ENV,
        fetchImpl: (async () => new Response('<html>Bad Gateway</html>', { status })) as typeof fetch,
      }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorCode, 'AMBIGUOUS_OUTCOME');
      assert.equal(res.outcome, 'UNKNOWN');
      assert.equal(res.retryable, false);
      assert.ok(!res.errorMessage.includes('Bad Gateway'));
    }
  }

  const bad2xx = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-bad-2xx' },
    {
      env: SYNTH_ENV,
      fetchImpl: (async () => new Response('not-json', { status: 200 })) as typeof fetch,
    }
  );
  assert.equal(bad2xx.ok, false);
  if (!bad2xx.ok) {
    assert.equal(bad2xx.errorCode, 'AMBIGUOUS_OUTCOME');
    assert.equal(bad2xx.outcome, 'UNKNOWN');
    assert.equal(bad2xx.retryable, false);
  }
});

test('[T-RZP-09] P1-01: HTTP 400/401/403/404 return REJECTED (non-retryable)', async () => {
  for (const status of [400, 401, 403, 404]) {
    const res = await createRazorpayOrder(
      { amountPaise: 50000, currency: 'INR', receipt: `inv-4xx-${status}` },
      {
        env: SYNTH_ENV,
        fetchImpl: (async () =>
          new Response(JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR', description: 'raw' } }), {
            status,
            headers: { 'content-type': 'application/json' },
          })) as typeof fetch,
      }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.outcome, 'REJECTED');
      assert.equal(res.retryable, false);
    }
  }
});

test('[T-RZP-10] P1-02: Order response identity validation rejects wrong entity, non-order_ id, receipt mismatch, or invalid status', async () => {
  const base = {
    entity: 'order',
    id: 'order_SYNTH001',
    amount: 50000,
    currency: 'INR',
    receipt: 'inv-match-01',
    status: 'created',
  };

  const cases = [
    { ...base, entity: 'payment' },
    { ...base, id: 'pay_NOTORDER' },
    { ...base, receipt: 'inv-other-99' },
    { ...base, amount: 49999 },
    { ...base, status: 'cancelled' },
  ];

  for (const payload of cases) {
    const res = await createRazorpayOrder(
      { amountPaise: 50000, currency: 'INR', receipt: 'inv-match-01' },
      {
        env: SYNTH_ENV,
        fetchImpl: (async () =>
          new Response(JSON.stringify(payload), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })) as typeof fetch,
      }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorCode, 'AMBIGUOUS_OUTCOME');
      assert.equal(res.outcome, 'UNKNOWN');
      assert.equal(res.retryable, false);
    }
  }
});

test('[T-RZP-11] P1-03: order.paid keeps ₹500 order amount strictly distinct from ₹200 final installment payment', () => {
  const parsed = parseRazorpayPaymentWebhook({
    event: 'order.paid',
    created_at: 1766800100,
    account_id: 'acc_VIZAG01',
    payload: {
      order: {
        entity: {
          id: 'order_INSTALLMENT_500',
          amount: 50000,
          amount_paid: 50000,
          currency: 'INR',
          status: 'paid',
          receipt: 'inv-inst-500',
        },
      },
      payment: {
        entity: {
          id: 'pay_FINAL_200',
          order_id: 'order_INSTALLMENT_500',
          amount: 20000,
          currency: 'INR',
          status: 'captured',
        },
      },
    },
  });

  assert.deepEqual(parsed, {
    event: 'order.paid',
    createdAt: 1766800100,
    accountId: 'acc_VIZAG01',
    orderId: 'order_INSTALLMENT_500',
    orderAmountPaise: 50000,
    orderAmountPaidPaise: 50000,
    orderCurrency: 'INR',
    orderStatus: 'paid',
    orderReceipt: 'inv-inst-500',
    paymentId: 'pay_FINAL_200',
    paymentAmountPaise: 20000,
    paymentCurrency: 'INR',
    paymentStatus: 'captured',
  });
});

test('[T-RZP-12] P1-03: Webhook parser rejects missing created_at, empty account_id, and incomplete order/payment entities', () => {
  // Missing created_at
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: { id: 'pay_001', amount: 1000, currency: 'INR', status: 'captured' },
        },
      },
    }),
    null
  );

  // Blank account_id
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'payment.captured',
      created_at: 1766800001,
      account_id: '   ',
      payload: {
        payment: {
          entity: { id: 'pay_001', amount: 1000, currency: 'INR', status: 'captured' },
        },
      },
    }),
    null
  );

  // payment.captured missing amount
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'payment.captured',
      created_at: 1766800001,
      payload: {
        payment: {
          entity: { id: 'pay_001', currency: 'INR', status: 'captured' },
        },
      },
    }),
    null
  );

  // order.paid missing amount_paid
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'order.paid',
      created_at: 1766800001,
      payload: {
        order: {
          entity: { id: 'order_001', amount: 50000, currency: 'INR', status: 'paid' },
        },
      },
    }),
    null
  );
});

test('[T-RZP-13] P2-01: Strict receipt rejects leading/trailing whitespace and embedded newlines without trimming', async () => {
  for (const badReceipt of [' inv-1', 'inv-1 ', 'inv-1\n', 'inv\r-1', 'inv\t1', '']) {
    const res = await createRazorpayOrder(
      { amountPaise: 50000, currency: 'INR', receipt: badReceipt },
      { env: SYNTH_ENV }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorCode, 'INVALID_RECEIPT');
      assert.equal(res.outcome, 'REJECTED');
      assert.equal(res.retryable, false);
    }
  }
});

test('[T-RZP-14] P2-02: Notes validation enforces max 15 entries and max 256 chars per key/value', async () => {
  const tooManyNotes: Record<string, string> = {};
  for (let i = 0; i < 16; i += 1) {
    tooManyNotes[`k${i}`] = `v${i}`;
  }
  const tooManyRes = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-notes-1', notes: tooManyNotes },
    { env: SYNTH_ENV }
  );
  assert.equal(tooManyRes.ok, false);
  if (!tooManyRes.ok) {
    assert.equal(tooManyRes.errorCode, 'INVALID_NOTES');
    assert.equal(tooManyRes.outcome, 'REJECTED');
  }

  const tooLongVal = await createRazorpayOrder(
    {
      amountPaise: 50000,
      currency: 'INR',
      receipt: 'inv-notes-2',
      notes: { memo: 'x'.repeat(257) },
    },
    { env: SYNTH_ENV }
  );
  assert.equal(tooLongVal.ok, false);
  if (!tooLongVal.ok) assert.equal(tooLongVal.errorCode, 'INVALID_NOTES');
});

test('[T-RZP-15] P2-02: Non-serializable payload returns INVALID_PAYLOAD (not NETWORK_ERROR)', async () => {
  const noFetch = (async () => {
    throw new Error('Must not call fetch on invalid payload');
  }) as typeof fetch;

  // Non-string BigInt note value is rejected before fetch
  const badInput = {
    amountPaise: 50000,
    currency: 'INR',
    receipt: 'inv-payload-err',
    notes: { boom: BigInt(42) as unknown as string },
  };
  const res = await createRazorpayOrder(badInput, { env: SYNTH_ENV, fetchImpl: noFetch });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.outcome, 'REJECTED');
    assert.equal(res.retryable, false);
    assert.equal(res.errorCode, 'INVALID_NOTES');
  }

  // Circular reference & BigInt directly hit JSON.stringify try/catch and classify as INVALID_PAYLOAD
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.deepEqual(serializeRazorpayOrderPayload(circular), {
    ok: false,
    errorCode: 'INVALID_PAYLOAD',
    errorMessage: 'Order payload could not be serialized to JSON.',
    outcome: 'REJECTED',
    retryable: false,
  });
  assert.deepEqual(serializeRazorpayOrderPayload({ amount: BigInt(500) }), {
    ok: false,
    errorCode: 'INVALID_PAYLOAD',
    errorMessage: 'Order payload could not be serialized to JSON.',
    outcome: 'REJECTED',
    retryable: false,
  });
});

test('[T-RZP-16] P2-03: Out-of-range timeoutMs rejected cleanly (no TimeoutOverflowWarning)', async () => {
  for (const badTimeout of [0, -10, 99, 60_001, 2_147_483_648, Number.NaN, 150.5]) {
    const res = await createRazorpayOrder(
      { amountPaise: 50000, currency: 'INR', receipt: 'inv-timeout-bad' },
      { env: SYNTH_ENV, timeoutMs: badTimeout }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorCode, 'INVALID_TIMEOUT');
      assert.equal(res.outcome, 'REJECTED');
      assert.equal(res.retryable, false);
    }
  }
});

test('[T-RZP-17] P2-03: Hard deadline resolves AMBIGUOUS_OUTCOME even if fetchImpl ignores AbortSignal', async () => {
  const start = Date.now();
  const res = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-deadline' },
    {
      env: SYNTH_ENV,
      timeoutMs: 100,
      fetchImpl: (async () =>
        new Promise<Response>(() => {
          // intentionally never settles
        })) as typeof fetch,
    }
  );
  const elapsed = Date.now() - start;
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.errorCode, 'AMBIGUOUS_OUTCOME');
    assert.equal(res.outcome, 'UNKNOWN');
    assert.equal(res.retryable, false);
  }
  assert.ok(elapsed < 1000, `Expected hard deadline ~100ms, got ${elapsed}ms`);
});

test('[T-RZP-18] P2-04: Allowlisted error codes return stable messages; arbitrary non-JSON text is never echoed', async () => {
  const res = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-err-allow' },
    {
      env: SYNTH_ENV,
      fetchImpl: (async () =>
        new Response('STACKTRACE_SECRET_INTERNAL_DIAGNOSTIC', { status: 400 })) as typeof fetch,
    }
  );
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.outcome, 'REJECTED');
    assert.ok(!res.errorMessage.includes('STACKTRACE_SECRET_INTERNAL_DIAGNOSTIC'));
    assert.equal(res.errorMessage, 'Razorpay API rejected the order request.');
  }

  const rateLimit = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-err-429' },
    {
      env: SYNTH_ENV,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ error: { code: 'RATE_LIMIT_ERROR', description: 'SECRET_DEBUG' } }),
          { status: 429, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch,
    }
  );
  assert.equal(rateLimit.ok, false);
  if (!rateLimit.ok) {
    assert.equal(rateLimit.outcome, 'REJECTED');
    assert.equal(rateLimit.retryable, true);
    assert.ok(!rateLimit.errorMessage.includes('SECRET_DEBUG'));
  }
});

test('[T-RZP-19] P1-03: order.paid without nested payment object still parses cleanly; malformed nested payment rejects', () => {
  const validOrderOnly = parseRazorpayPaymentWebhook({
    event: 'order.paid',
    created_at: 1766800200,
    payload: {
      order: {
        entity: {
          id: 'order_ONLY_01',
          amount: 50000,
          amount_paid: 50000,
          currency: 'INR',
          status: 'paid',
        },
      },
    },
  });
  assert.equal(validOrderOnly?.event, 'order.paid');
  if (validOrderOnly?.event === 'order.paid') {
    assert.equal(validOrderOnly.orderAmountPaise, 50000);
    assert.equal(validOrderOnly.orderAmountPaidPaise, 50000);
    assert.equal(validOrderOnly.paymentId, undefined);
  }

  const badNestedPayment = parseRazorpayPaymentWebhook({
    event: 'order.paid',
    created_at: 1766800200,
    payload: {
      order: {
        entity: {
          id: 'order_ONLY_01',
          amount: 50000,
          amount_paid: 50000,
          currency: 'INR',
          status: 'paid',
        },
      },
      payment: { entity: { id: 'bad_id', amount: -5 } },
    },
  });
  assert.equal(badNestedPayment, null);
});

test('[T-RZP-20] V14.44 P1-01: Webhook parser rejects contradictory order.paid totals/links and payment event/status mismatches', () => {
  // order.paid with orderAmountPaidPaise !== orderAmountPaise
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'order.paid',
      created_at: 1766800300,
      payload: {
        order: {
          entity: {
            id: 'order_MISMATCH_1',
            amount: 50000,
            amount_paid: 40000,
            currency: 'INR',
            status: 'paid',
          },
        },
      },
    }),
    null
  );

  // order.paid with non-paid order status
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'order.paid',
      created_at: 1766800300,
      payload: {
        order: {
          entity: {
            id: 'order_MISMATCH_2',
            amount: 50000,
            amount_paid: 50000,
            currency: 'INR',
            status: 'attempted',
          },
        },
      },
    }),
    null
  );

  // order.paid with payment.order_id !== order.id
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'order.paid',
      created_at: 1766800300,
      payload: {
        order: {
          entity: {
            id: 'order_MISMATCH_3',
            amount: 50000,
            amount_paid: 50000,
            currency: 'INR',
            status: 'paid',
          },
        },
        payment: {
          entity: {
            id: 'pay_OTHER_ORDER',
            order_id: 'order_DIFFERENT',
            amount: 50000,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    }),
    null
  );

  // order.paid with paymentAmountPaise > orderAmountPaise
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'order.paid',
      created_at: 1766800300,
      payload: {
        order: {
          entity: {
            id: 'order_MISMATCH_4',
            amount: 50000,
            amount_paid: 50000,
            currency: 'INR',
            status: 'paid',
          },
        },
        payment: {
          entity: {
            id: 'pay_OVERPAY',
            order_id: 'order_MISMATCH_4',
            amount: 60000,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    }),
    null
  );

  // order.paid with non-captured payment status
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'order.paid',
      created_at: 1766800300,
      payload: {
        order: {
          entity: {
            id: 'order_MISMATCH_5',
            amount: 50000,
            amount_paid: 50000,
            currency: 'INR',
            status: 'paid',
          },
        },
        payment: {
          entity: {
            id: 'pay_FAILED',
            order_id: 'order_MISMATCH_5',
            amount: 50000,
            currency: 'INR',
            status: 'failed',
          },
        },
      },
    }),
    null
  );

  // Contradictory payment event vs status
  for (const [event, status] of [
    ['payment.captured', 'failed'],
    ['payment.failed', 'captured'],
    ['payment.authorized', 'failed'],
  ] as const) {
    assert.equal(
      parseRazorpayPaymentWebhook({
        event,
        created_at: 1766800301,
        payload: {
          payment: {
            entity: {
              id: 'pay_CONTRADICT',
              order_id: 'order_001',
              amount: 10000,
              currency: 'INR',
              status,
            },
          },
        },
      }),
      null
    );
  }
});

test('[T-RZP-21] V14.44 P2-01: Rejects non-plain objects in notes (Date, Array, class instance) and non-string JSON output', async () => {
  class CustomNote {
    tenant = 'vizag';
  }
  const noFetch = (async () => {
    throw new Error('Must not call fetch for non-plain notes');
  }) as typeof fetch;

  for (const badNotes of [new Date(), ['a'], new CustomNote()]) {
    const res = await createRazorpayOrder(
      {
        amountPaise: 50000,
        currency: 'INR',
        receipt: 'inv-plain-notes',
        notes: badNotes as unknown as Record<string, string>,
      },
      { env: SYNTH_ENV, fetchImpl: noFetch }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorCode, 'INVALID_NOTES');
      assert.equal(res.outcome, 'REJECTED');
      assert.equal(res.retryable, false);
    }
  }

  assert.deepEqual(serializeRazorpayOrderPayload(undefined), {
    ok: false,
    errorCode: 'INVALID_PAYLOAD',
    errorMessage: 'Order payload could not be serialized to JSON.',
    outcome: 'REJECTED',
    retryable: false,
  });
});

test('[T-RZP-22] V14.44 P2-02: Object.hasOwn rejects prototype keys (toString, __proto__, constructor) and unknown error codes', async () => {
  for (const protoCode of ['toString', '__proto__', 'constructor', 'UNKNOWN_PROVIDER_CODE']) {
    const res = await createRazorpayOrder(
      { amountPaise: 50000, currency: 'INR', receipt: 'inv-proto-err' },
      {
        env: SYNTH_ENV,
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({ error: { code: protoCode, description: 'LEAK_CHECK' } }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          )) as typeof fetch,
      }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorCode, 'HTTP_400');
      assert.equal(res.errorMessage, 'Razorpay API rejected the order request.');
      assert.equal(typeof res.errorMessage, 'string');
    }

    const parsed = parseRazorpayPaymentWebhook({
      event: 'payment.failed',
      created_at: 1766800305,
      payload: {
        payment: {
          entity: {
            id: 'pay_PROTO_01',
            order_id: 'order_001',
            amount: 10000,
            currency: 'INR',
            status: 'failed',
            error_code: protoCode,
          },
        },
      },
    });
    assert.equal(parsed?.event, 'payment.failed');
    if (parsed?.event === 'payment.failed') {
      assert.equal(parsed.errorCode, undefined);
      assert.equal(parsed.errorDescription, undefined);
    }
  }
});

test('[T-RZP-23] V14.44.1: Webhook parser rejects non-INR currencies and order.paid currency mismatch', () => {
  // order.paid with order.currency INR and payment.currency USD
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'order.paid',
      created_at: 1766800400,
      payload: {
        order: {
          entity: {
            id: 'order_CURR_01',
            amount: 50000,
            amount_paid: 50000,
            currency: 'INR',
            status: 'paid',
          },
        },
        payment: {
          entity: {
            id: 'pay_CURR_01',
            order_id: 'order_CURR_01',
            amount: 50000,
            currency: 'USD',
            status: 'captured',
          },
        },
      },
    }),
    null
  );

  // order.paid with non-INR order currency (order-only and with matching payment currency)
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'order.paid',
      created_at: 1766800401,
      payload: {
        order: {
          entity: {
            id: 'order_CURR_02',
            amount: 50000,
            amount_paid: 50000,
            currency: 'USD',
            status: 'paid',
          },
        },
      },
    }),
    null
  );
  assert.equal(
    parseRazorpayPaymentWebhook({
      event: 'order.paid',
      created_at: 1766800402,
      payload: {
        order: {
          entity: {
            id: 'order_CURR_03',
            amount: 50000,
            amount_paid: 50000,
            currency: 'USD',
            status: 'paid',
          },
        },
        payment: {
          entity: {
            id: 'pay_CURR_03',
            order_id: 'order_CURR_03',
            amount: 50000,
            currency: 'USD',
            status: 'captured',
          },
        },
      },
    }),
    null
  );

  // payment.* events with non-INR currency
  for (const [event, status] of [
    ['payment.captured', 'captured'],
    ['payment.failed', 'failed'],
    ['payment.authorized', 'authorized'],
  ] as const) {
    assert.equal(
      parseRazorpayPaymentWebhook({
        event,
        created_at: 1766800403,
        payload: {
          payment: {
            entity: {
              id: 'pay_CURR_NON_INR',
              order_id: 'order_001',
              amount: 10000,
              currency: 'USD',
              status,
            },
          },
        },
      }),
      null
    );
  }
});


