import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  RAZORPAY_ORDERS_URL,
  createRazorpayOrder,
  isRazorpayPaymentsConfigured,
  parseRazorpayPaymentWebhook,
  verifyRazorpayPaymentSignature,
  verifyRazorpayPaymentsWebhook,
} from './razorpayPayments';

const SYNTH_KEY_ID = 'rzp_test_SYNTHKEYID001';
const SYNTH_KEY_SECRET = 'synth_razorpay_secret_do_not_leak_999';
const SYNTH_WEBHOOK_SECRET = 'synth_razorpay_webhook_secret_888';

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
    retryable: false,
  });
});

test('[T-RZP-02] Invalid amountPaise, non-INR currency, and >40-char receipt are rejected before network call', async () => {
  const env = { RAZORPAY_KEY_ID: SYNTH_KEY_ID, RAZORPAY_KEY_SECRET: SYNTH_KEY_SECRET };
  const noFetch = (async () => {
    throw new Error('Should not reach fetch on validation error');
  }) as typeof fetch;

  for (const badAmount of [-100, 0, 99, 500.5, 100_000_001, Number.NaN]) {
    const res = await createRazorpayOrder(
      { amountPaise: badAmount, currency: 'INR', receipt: 'inv-ok' },
      { env, fetchImpl: noFetch }
    );
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.errorCode, 'INVALID_AMOUNT');
  }

  const badCurrency = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'USD', receipt: 'inv-ok' },
    { env, fetchImpl: noFetch }
  );
  assert.equal(badCurrency.ok, false);
  if (!badCurrency.ok) assert.equal(badCurrency.errorCode, 'INVALID_CURRENCY');

  const badReceiptEmpty = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: '   ' },
    { env, fetchImpl: noFetch }
  );
  assert.equal(badReceiptEmpty.ok, false);
  if (!badReceiptEmpty.ok) assert.equal(badReceiptEmpty.errorCode, 'INVALID_RECEIPT');

  const badReceiptLong = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'r'.repeat(41) },
    { env, fetchImpl: noFetch }
  );
  assert.equal(badReceiptLong.ok, false);
  if (!badReceiptLong.ok) assert.equal(badReceiptLong.errorCode, 'INVALID_RECEIPT');
});

test('[T-RZP-03] createRazorpayOrder sends exact /v1/orders payload and Basic Auth header', async () => {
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
      env: { RAZORPAY_KEY_ID: SYNTH_KEY_ID, RAZORPAY_KEY_SECRET: SYNTH_KEY_SECRET },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedInit = init;
        return new Response(
          JSON.stringify({
            id: 'order_SYNTH20260001',
            amount: 250000,
            currency: 'INR',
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
    amountPaise: 250000,
    currency: 'INR',
    status: 'created',
  });
});

test('[T-RZP-04] Error & timeout sanitization never leaks keySecret, keyId, or Basic Auth header', async () => {
  const env = { RAZORPAY_KEY_ID: SYNTH_KEY_ID, RAZORPAY_KEY_SECRET: SYNTH_KEY_SECRET };
  const basicToken = Buffer.from(`${SYNTH_KEY_ID}:${SYNTH_KEY_SECRET}`).toString('base64');

  const httpErr = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-err-1' },
    {
      env,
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
    assert.equal(httpErr.retryable, true);
    assert.ok(!httpErr.errorMessage.includes(SYNTH_KEY_SECRET));
    assert.ok(!httpErr.errorMessage.includes(basicToken));
    assert.ok(!httpErr.errorMessage.includes(SYNTH_KEY_ID));
    assert.ok(httpErr.errorMessage.includes('[REDACTED]'));
  }

  const timeoutErr = await createRazorpayOrder(
    { amountPaise: 50000, currency: 'INR', receipt: 'inv-err-2' },
    {
      env,
      timeoutMs: 25,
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
    assert.equal(timeoutErr.errorCode, 'TIMEOUT');
    assert.equal(timeoutErr.retryable, true);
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

  // Tampered paymentId
  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId: 'pay_TAMPERED', signature: validSig }, SYNTH_KEY_SECRET)
      .verified,
    false
  );

  // Missing signature / secret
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
  const rawBody = Buffer.from('{"event":"payment.captured","payload":{}}', 'utf8');
  const validSig = crypto.createHmac('sha256', SYNTH_WEBHOOK_SECRET).update(rawBody).digest('hex');

  assert.deepEqual(verifyRazorpayPaymentsWebhook(rawBody, validSig, SYNTH_WEBHOOK_SECRET), {
    ok: true,
    verified: true,
  });

  // Tampered body
  const tampered = Buffer.from('{"event":"payment.captured","payload":{"x":1}}', 'utf8');
  assert.equal(verifyRazorpayPaymentsWebhook(tampered, validSig, SYNTH_WEBHOOK_SECRET).verified, false);

  // Missing secret / empty body
  assert.equal(verifyRazorpayPaymentsWebhook(rawBody, validSig, '').verified, false);
  assert.equal(verifyRazorpayPaymentsWebhook('', validSig, SYNTH_WEBHOOK_SECRET).verified, false);
});

test('[T-RZP-07] parseRazorpayPaymentWebhook handles captured, failed, authorized, order.paid, and malformed input', () => {
  const captured = parseRazorpayPaymentWebhook({
    event: 'payment.captured',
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
    accountId: 'acc_SYNTH01',
    paymentId: 'pay_001',
    orderId: 'order_001',
    amountPaise: 250000,
    currency: 'INR',
    status: 'captured',
  });

  const failed = parseRazorpayPaymentWebhook({
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_002',
          order_id: 'order_002',
          amount: 10000,
          currency: 'INR',
          status: 'failed',
          error_code: 'BAD_REQUEST_ERROR',
          error_description: 'Payment cancelled by user',
        },
      },
    },
  });
  assert.equal(failed?.event, 'payment.failed');
  assert.equal(failed?.errorCode, 'BAD_REQUEST_ERROR');
  assert.equal(failed?.errorDescription, 'Payment cancelled by user');

  const orderPaid = parseRazorpayPaymentWebhook({
    event: 'order.paid',
    payload: {
      order: { entity: { id: 'order_003', amount: 500000, currency: 'INR', status: 'paid' } },
      payment: { entity: { id: 'pay_003', order_id: 'order_003', amount: 500000, currency: 'INR', status: 'captured' } },
    },
  });
  assert.equal(orderPaid?.event, 'order.paid');
  assert.equal(orderPaid?.orderId, 'order_003');
  assert.equal(orderPaid?.paymentId, 'pay_003');
  assert.equal(orderPaid?.amountPaise, 500000);

  // Unsupported / malformed never throw
  assert.equal(parseRazorpayPaymentWebhook({ event: 'refund.created' }), null);
  assert.equal(parseRazorpayPaymentWebhook({}), null);
  assert.equal(parseRazorpayPaymentWebhook(null), null);
  assert.equal(parseRazorpayPaymentWebhook('bad-payload'), null);
});
