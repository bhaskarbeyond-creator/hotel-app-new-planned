import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer, type ServerConfig } from './index';
import { signSessionToken } from './auth';

const TEST_SESSION_SECRET = 'test-session-secret-v1448-must-be-32-chars-min';
const TEST_TENANT_ID = '11111111-1111-4111-8111-111111111111';
const TEST_WA_VERIFY_TOKEN = 'wa_verify_token_v1448';
const TEST_WA_APP_SECRET = 'wa_app_secret_v1448';
const TEST_RZP_WEBHOOK_SECRET = 'rzp_payments_webhook_secret_v1448';

async function withServer(
  config: ServerConfig,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    ...config,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

function makeAuthHeader(role: 'BUYER' | 'AGENCY' | 'ADMIN' | 'WORKER' = 'BUYER'): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const token = signSessionToken(
    {
      sub: 'usr_test_v1448',
      tenantId: TEST_TENANT_ID,
      role,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_SESSION_SECRET
  );
  return `Bearer ${token}`;
}

test('[T-INT-01] GET /api/health always returns X-Request-Id (generated and preserved safe inbound)', async () => {
  await withServer({}, async (baseUrl) => {
    const r1 = await fetch(`${baseUrl}/api/health`);
    assert.equal(r1.status, 200);
    const id1 = r1.headers.get('x-request-id');
    assert.ok(id1 && /^[0-9a-f-]{36}$/i.test(id1), `Expected UUID X-Request-Id, got ${id1}`);

    const r2 = await fetch(`${baseUrl}/api/health`, {
      headers: { 'X-Request-Id': 'req-v1448.custom_01' },
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('x-request-id'), 'req-v1448.custom_01');
  });
});

test('[T-INT-02] GET /api/integrations/whatsapp/webhook returns 503 unset, 403 invalid, 200 valid challenge', async () => {
  await withServer({ whatsappWebhookVerifyToken: '' }, async (baseUrl) => {
    const r = await fetch(
      `${baseUrl}/api/integrations/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=any&hub.challenge=chal123`
    );
    assert.equal(r.status, 503);
    assert.ok(r.headers.get('x-request-id'));
  });

  await withServer({ whatsappWebhookVerifyToken: TEST_WA_VERIFY_TOKEN }, async (baseUrl) => {
    const bad = await fetch(
      `${baseUrl}/api/integrations/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=chal123`
    );
    assert.equal(bad.status, 403);

    const ok = await fetch(
      `${baseUrl}/api/integrations/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${TEST_WA_VERIFY_TOKEN}&hub.challenge=meta_chal_987`
    );
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'meta_chal_987');
  });
});

test('[T-INT-03] POST /api/integrations/whatsapp/webhook returns 503 unset, 401 bad HMAC, 200 valid HMAC with zero PII echoed', async () => {
  const payload = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba_123',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'pn_456' },
              messages: [
                {
                  id: 'wamid.test.1',
                  from: '919848012345',
                  timestamp: '1735200000',
                  type: 'text',
                  text: { body: 'SENSITIVE_MSG_BODY_SHOULD_NOT_ECHO' },
                },
              ],
            },
          },
        ],
      },
    ],
  });

  await withServer({ whatsappAppSecret: '' }, async (baseUrl) => {
    const r = await fetch(`${baseUrl}/api/integrations/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    assert.equal(r.status, 503);
  });

  await withServer({ whatsappAppSecret: TEST_WA_APP_SECRET }, async (baseUrl) => {
    const bad = await fetch(`${baseUrl}/api/integrations/whatsapp/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': `sha256=${'0'.repeat(64)}`,
      },
      body: payload,
    });
    assert.equal(bad.status, 401);

    const goodSig =
      'sha256=' + crypto.createHmac('sha256', TEST_WA_APP_SECRET).update(payload).digest('hex');
    const ok = await fetch(`${baseUrl}/api/integrations/whatsapp/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': goodSig,
      },
      body: payload,
    });
    assert.equal(ok.status, 200);
    const bodyText = await ok.text();
    assert.ok(!bodyText.includes('919848012345'), 'Must not echo sender phone');
    assert.ok(!bodyText.includes('SENSITIVE_MSG_BODY_SHOULD_NOT_ECHO'), 'Must not echo message body');
    const body = JSON.parse(bodyText) as { accepted: boolean; signatureVerified: boolean; messagesCount: number };
    assert.equal(body.accepted, true);
    assert.equal(body.signatureVerified, true);
    assert.equal(body.messagesCount, 1);
  });
});

test('[T-INT-04] POST /api/integrations/razorpay/payments/webhook returns 503 unset, 401 bad HMAC, 400 invalid payload, 200 valid HMAC', async () => {
  const validPayload = JSON.stringify({
    event: 'order.paid',
    created_at: 1735200000,
    account_id: 'acc_test_123',
    payload: {
      order: {
        entity: {
          id: 'order_test_001',
          amount: 50000,
          amount_paid: 50000,
          amount_due: 0,
          currency: 'INR',
          receipt: 'rcpt_001',
          status: 'paid',
        },
      },
      payment: {
        entity: {
          id: 'pay_test_001',
          order_id: 'order_test_001',
          amount: 50000,
          currency: 'INR',
          status: 'captured',
        },
      },
    },
  });
  const invalidPayload = JSON.stringify({ event: 'unknown.event', created_at: 1735200000, payload: {} });

  await withServer(
    { razorpayPaymentsWebhookSecret: '', razorpayWebhookSecret: '' },
    async (baseUrl) => {
      const r = await fetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: validPayload,
      });
      assert.equal(r.status, 503);
    }
  );

  await withServer({ razorpayPaymentsWebhookSecret: TEST_RZP_WEBHOOK_SECRET }, async (baseUrl) => {
    const bad = await fetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': 'a'.repeat(64),
      },
      body: validPayload,
    });
    assert.equal(bad.status, 401);

    const invalidSig = crypto
      .createHmac('sha256', TEST_RZP_WEBHOOK_SECRET)
      .update(invalidPayload)
      .digest('hex');
    const badPayloadRes = await fetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': invalidSig,
      },
      body: invalidPayload,
    });
    assert.equal(badPayloadRes.status, 400);

    const goodSig = crypto
      .createHmac('sha256', TEST_RZP_WEBHOOK_SECRET)
      .update(validPayload)
      .digest('hex');
    const ok = await fetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': goodSig,
      },
      body: validPayload,
    });
    assert.equal(ok.status, 200);
    const json = (await ok.json()) as { accepted: boolean; signatureVerified: boolean; event: string };
    assert.equal(json.accepted, true);
    assert.equal(json.signatureVerified, true);
    assert.equal(json.event, 'order.paid');
  });
});

test('[T-INT-05] POST /api/integrations/razorpay/orders enforces 401 unauth, 400 bad phone, and honest 503 NOT_CONFIGURED when keys blank', async () => {
  await withServer({ razorpayKeyId: '', razorpayKeySecret: '' }, async (baseUrl) => {
    const unauth = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amountPaise: 50000, currency: 'INR', receipt: 'rcpt-1' }),
    });
    assert.equal(unauth.status, 401);

    const badPhone = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('BUYER'),
      },
      body: JSON.stringify({
        amountPaise: 50000,
        currency: 'INR',
        receipt: 'rcpt-1',
        contactPhone: '12345',
      }),
    });
    assert.equal(badPhone.status, 400);

    const uncfg = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('BUYER'),
      },
      body: JSON.stringify({
        amountPaise: 50000,
        currency: 'INR',
        receipt: 'rcpt-1',
        contactPhone: '+91 98480 12345',
      }),
    });
    assert.equal(uncfg.status, 503);
    const json = (await uncfg.json()) as { error: string };
    assert.equal(json.error, 'NOT_CONFIGURED');
  });
});

test('[T-INT-06] POST /api/invoices/draft-pdf enforces 401 unauth, 400 invalid input, and returns valid %PDF- bytes when authenticated', async () => {
  await withServer({}, async (baseUrl) => {
    const validInvoice = {
      invoiceNumber: 'INV-INT-001',
      issuedAtDate: '2026-12-26',
      supplierName: 'AtithiOps Hospitality Pvt Ltd',
      customerName: 'Grand Bay Convention Hall',
      placeOfSupply: 'Andhra Pradesh',
      gstRateBps: 1800,
      caApproved: false,
      contactPhone: '+91 98480 12345',
      lineItems: [{ description: 'Banquet Service Crew', quantity: 2, unitPricePaise: 75000 }],
    };

    const unauth = await fetch(`${baseUrl}/api/invoices/draft-pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validInvoice),
    });
    assert.equal(unauth.status, 401);

    const badGlyph = await fetch(`${baseUrl}/api/invoices/draft-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('AGENCY'),
      },
      body: JSON.stringify({ ...validInvoice, customerName: 'అతిథి హాల్' }),
    });
    assert.equal(badGlyph.status, 400);

    const ok = await fetch(`${baseUrl}/api/invoices/draft-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('AGENCY'),
      },
      body: JSON.stringify(validInvoice),
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'application/pdf');
    assert.ok(ok.headers.get('x-request-id'));
    const bytes = Buffer.from(await ok.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-');
  });
});
