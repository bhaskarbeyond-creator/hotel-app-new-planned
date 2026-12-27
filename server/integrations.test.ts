import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

test('[T-INT-03] POST /api/integrations/whatsapp/webhook returns 503 unset, 401 bad HMAC, 202 valid HMAC w/ persisted:false, duplicate replay flag, zero PII', async () => {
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
    const ok1 = await fetch(`${baseUrl}/api/integrations/whatsapp/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': goodSig,
      },
      body: payload,
    });
    assert.equal(ok1.status, 202);
    const bodyText1 = await ok1.text();
    assert.ok(!bodyText1.includes('919848012345'), 'Must not echo sender phone');
    assert.ok(!bodyText1.includes('SENSITIVE_MSG_BODY_SHOULD_NOT_ECHO'), 'Must not echo message body');
    const json1 = JSON.parse(bodyText1) as {
      accepted: boolean;
      persisted: boolean;
      duplicate: boolean;
      signatureVerified: boolean;
      messagesCount: number;
    };
    assert.equal(json1.accepted, true);
    assert.equal(json1.persisted, false);
    assert.equal(json1.duplicate, false);
    assert.equal(json1.signatureVerified, true);
    assert.equal(json1.messagesCount, 1);

    const ok2 = await fetch(`${baseUrl}/api/integrations/whatsapp/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': goodSig,
      },
      body: payload,
    });
    assert.equal(ok2.status, 202);
    const json2 = (await ok2.json()) as { accepted: boolean; persisted: boolean; duplicate: boolean };
    assert.equal(json2.accepted, true);
    assert.equal(json2.persisted, false);
    assert.equal(json2.duplicate, true);
  });
});

test('[T-INT-04] POST /api/integrations/razorpay/payments/webhook rejects legacy-only secret with 503, returns 401 bad HMAC, 400 bad payload, 202 w/ persisted:false & duplicate replay flag', async () => {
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

  // H-10: Must return 503 even if legacy RAZORPAY_WEBHOOK_SECRET is configured!
  await withServer({ razorpayWebhookSecret: 'legacy_payout_secret_only' }, async (baseUrl) => {
    const r = await fetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: validPayload,
    });
    assert.equal(r.status, 503);
  });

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
    const ok1 = await fetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': goodSig,
      },
      body: validPayload,
    });
    assert.equal(ok1.status, 202);
    const json1 = (await ok1.json()) as {
      accepted: boolean;
      persisted: boolean;
      duplicate: boolean;
      signatureVerified: boolean;
      event: string;
    };
    assert.equal(json1.accepted, true);
    assert.equal(json1.persisted, false);
    assert.equal(json1.duplicate, false);
    assert.equal(json1.signatureVerified, true);
    assert.equal(json1.event, 'order.paid');

    const ok2 = await fetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': goodSig,
      },
      body: validPayload,
    });
    assert.equal(ok2.status, 202);
    const json2 = (await ok2.json()) as { accepted: boolean; persisted: boolean; duplicate: boolean };
    assert.equal(json2.accepted, true);
    assert.equal(json2.persisted, false);
    assert.equal(json2.duplicate, true);
  });
});

test('[T-INT-05] POST /api/integrations/razorpay/orders enforces 401 unauth, 400 missing Idempotency-Key / bad notes / bad phone, and honest 503 NOT_CONFIGURED or PAYABLE_VERIFICATION_REQUIRED', async () => {
  await withServer({ razorpayKeyId: '', razorpayKeySecret: '' }, async (baseUrl) => {
    const unauth = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amountPaise: 50000, currency: 'INR', receipt: 'rcpt-1' }),
    });
    assert.equal(unauth.status, 401);

    const missingIdem = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('BUYER'),
      },
      body: JSON.stringify({ amountPaise: 50000, currency: 'INR', receipt: 'rcpt-1' }),
    });
    assert.equal(missingIdem.status, 400);

    const badNotes = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('BUYER'),
        'Idempotency-Key': 'ord-idem-bad-notes',
      },
      body: JSON.stringify({
        amountPaise: 50000,
        currency: 'INR',
        receipt: 'rcpt-1',
        notes: ['not', 'an', 'object'],
      }),
    });
    assert.equal(badNotes.status, 400);

    const badPhone = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('BUYER'),
        'Idempotency-Key': 'ord-idem-bad-phone',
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
        'Idempotency-Key': 'ord-idem-ok-1',
      },
      body: JSON.stringify({
        amountPaise: 50000,
        currency: 'INR',
        receipt: 'rcpt-1',
        contactPhone: '+91 98480 12345',
        notes: { bookingRef: 'BK-100' },
      }),
    });
    assert.equal(uncfg.status, 503);
    const json = (await uncfg.json()) as { error: string };
    assert.equal(json.error, 'NOT_CONFIGURED');
  });

  // H-08: Configured keys without verified server-side payable lookup fail closed with 503
  await withServer(
    { razorpayKeyId: 'rzp_test_synth_id', razorpayKeySecret: 'rzp_test_synth_secret' },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: makeAuthHeader('BUYER'),
          'Idempotency-Key': 'ord-idem-live-guard',
        },
        body: JSON.stringify({ amountPaise: 50000, currency: 'INR', receipt: 'rcpt-2' }),
      });
      assert.equal(res.status, 503);
      const json = (await res.json()) as { error: string };
      assert.equal(json.error, 'PAYABLE_VERIFICATION_REQUIRED');
    }
  );
});

test('[T-INT-06] POST /api/invoices/draft-pdf enforces 401 unauth, 400 caApproved:true, 400 bad glyphs, and returns valid %PDF- bytes when authenticated', async () => {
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

    // H-01: Reject caller-supplied caApproved: true
    const caAttempt = await fetch(`${baseUrl}/api/invoices/draft-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('AGENCY'),
      },
      body: JSON.stringify({ ...validInvoice, caApproved: true }),
    });
    assert.equal(caAttempt.status, 400);
    const caJson = (await caAttempt.json()) as { error: string };
    assert.equal(caJson.error, 'CA_APPROVAL_NOT_PERMITTED_ON_DRAFT_ENDPOINT');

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

test('[T-INT-07] V14.48.1 H-06/H-07/H-11 & OpenAPI: WhatsApp send route (401/503), staging REVOKE UPDATE on users, nginx access_log off, and quoted bearerFormat', async () => {
  await withServer({ whatsappAccessToken: '', whatsappPhoneNumberId: '', whatsappWabaId: '' }, async (baseUrl) => {
    const unauth = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed' }),
    });
    assert.equal(unauth.status, 401);

    const badPhone = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('AGENCY'),
      },
      body: JSON.stringify({ to: '12345', templateName: 'shift_confirmed' }),
    });
    assert.equal(badPhone.status, 400);

    const uncfg = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeAuthHeader('AGENCY'),
      },
      body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed' }),
    });
    assert.equal(uncfg.status, 503);
    const json = (await uncfg.json()) as { error: string };
    assert.equal(json.error, 'NOT_CONFIGURED');
  });

  const openapiLines = fs.readFileSync(path.resolve(process.cwd(), 'openapi.product.v1.yaml'), 'utf8').split('\n');
  assert.equal(
    openapiLines[15].trim(),
    'bearerFormat: "HMAC-SHA256 (aud: product-v1, max 8h TTL)"'
  );

  const composeText = fs.readFileSync(
    path.resolve(process.cwd(), 'deploy/staging/docker-compose.staging.yml'),
    'utf8'
  );
  assert.ok(composeText.includes('REVOKE UPDATE ON atithi_product_v1.users FROM app_runtime;'));

  const nginxText = fs.readFileSync(path.resolve(process.cwd(), 'deploy/staging/nginx.conf'), 'utf8');
  assert.ok(
    nginxText.includes('location = /api/integrations/whatsapp/webhook') &&
      nginxText.includes('access_log off;'),
    'Expected access_log off on exact WhatsApp webhook location in nginx.conf'
  );
});
