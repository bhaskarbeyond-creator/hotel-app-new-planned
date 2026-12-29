import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer, type ServerConfig } from './index';
import { signSessionToken } from './auth';
import { createProductApiContext, signProductSessionToken, hashToken } from './productApi';

const TEST_SESSION_SECRET = 'test-session-secret-v1448-must-be-32-chars-min';
const TEST_PRODUCT_SESSION_SECRET = 'test-product-session-secret-v1448-32-chars-min';
const TEST_TENANT_ID = '11111111-1111-4111-8111-111111111111';
const TEST_WA_VERIFY_TOKEN = 'wa_verify_token_v1448';
const TEST_WA_APP_SECRET = 'wa_app_secret_v1448';
const TEST_RZP_WEBHOOK_SECRET = 'rzp_payments_webhook_secret_v1448';

const TEST_ROLE_CREDS: Record<'BUYER' | 'AGENCY' | 'ADMIN' | 'WORKER', { email: string; password: string }> = {
  BUYER: { email: 'buyer@grandpalace.demo', password: 'Buyer-V1448-TestPass!' },
  AGENCY: { email: 'agency@deccancrew.demo', password: 'Agency-V1448-TestPass!' },
  ADMIN: { email: 'admin@atithiops.demo', password: 'Admin-V1448-TestPass!' },
  WORKER: { email: 'worker@deccancrew.demo', password: 'Worker-V1448-TestPass!' },
};

const TEST_DEV_PASSWORD_MAP: Record<string, string> = Object.fromEntries(
  Object.values(TEST_ROLE_CREDS).map((c) => [c.email, c.password])
);

async function withServer(
  config: ServerConfig,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const isProd = config.nodeEnv === 'production';
  const defaultProductRepo =
    !isProd && !config.productRepository
      ? createProductApiContext({ nodeEnv: 'test', devPasswordMap: TEST_DEV_PASSWORD_MAP }).repository
      : undefined;
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SESSION_SECRET,
    ...(isProd ? {} : { productDevPasswordMap: TEST_DEV_PASSWORD_MAP }),
    ...(defaultProductRepo ? { productRepository: defaultProductRepo } : {}),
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

function makeLegacyAuthHeader(role: 'BUYER' | 'AGENCY' | 'ADMIN' | 'WORKER' = 'BUYER'): string {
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

async function loginRoleAuthHeader(
  baseUrl: string,
  role: 'BUYER' | 'AGENCY' | 'ADMIN' | 'WORKER',
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const creds = TEST_ROLE_CREDS[role];
  const res = await fetchImpl(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: creds.email, password: creds.password }),
  });
  assert.equal(res.status, 200, `Expected durable login 200 for ${role}, got ${res.status}`);
  const data = (await res.json()) as { token?: string };
  assert.ok(data.token && data.token.length > 20);
  return `Bearer ${data.token}`;
}

test('[T-INT-01] GET /api/health always returns a fresh server-generated UUID X-Request-Id (ignores untrusted inbound header)', async () => {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  await withServer({}, async (baseUrl) => {
    const r1 = await fetch(`${baseUrl}/api/health`);
    assert.equal(r1.status, 200);
    const id1 = r1.headers.get('x-request-id');
    assert.ok(id1 && uuidRegex.test(id1), `Expected UUID v4 X-Request-Id, got ${id1}`);

    const r2 = await fetch(`${baseUrl}/api/health`, {
      headers: { 'X-Request-Id': 'req-v1448.custom_01' },
    });
    assert.equal(r2.status, 200);
    const id2 = r2.headers.get('x-request-id');
    assert.ok(id2 && uuidRegex.test(id2), `Expected server-generated UUID v4, got ${id2}`);
    assert.notEqual(id2, 'req-v1448.custom_01');
    assert.notEqual(id2, id1);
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

test('[T-INT-03] POST /api/integrations/whatsapp/webhook returns 503 unset, 401 bad HMAC, 503 DURABLE_STORE_REQUIRED when non-durable w/ persisted:false, duplicate replay flag, zero PII', async () => {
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
    assert.equal(ok1.status, 503);
    const bodyText1 = await ok1.text();
    assert.ok(!bodyText1.includes('919848012345'), 'Must not echo sender phone');
    assert.ok(!bodyText1.includes('SENSITIVE_MSG_BODY_SHOULD_NOT_ECHO'), 'Must not echo message body');
    const json1 = JSON.parse(bodyText1) as {
      error: string;
      accepted: boolean;
      persisted: boolean;
      durableStorage: boolean;
      duplicate: boolean;
      signatureVerified: boolean;
      messagesCount: number;
    };
    assert.equal(json1.error, 'DURABLE_STORE_REQUIRED');
    assert.equal(json1.accepted, false);
    assert.equal(json1.persisted, false);
    assert.equal(json1.durableStorage, false);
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
    assert.equal(ok2.status, 503);
    const json2 = (await ok2.json()) as {
      error: string;
      accepted: boolean;
      persisted: boolean;
      durableStorage: boolean;
      duplicate: boolean;
    };
    assert.equal(json2.error, 'DURABLE_STORE_REQUIRED');
    assert.equal(json2.accepted, false);
    assert.equal(json2.persisted, false);
    assert.equal(json2.durableStorage, false);
    assert.equal(json2.duplicate, true);
  });
});

test('[T-INT-04] POST /api/integrations/razorpay/payments/webhook rejects legacy-only secret with 503, returns 401 bad HMAC, 400 bad payload, 503 DURABLE_STORE_REQUIRED when non-durable & duplicate replay flag', async () => {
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
    assert.equal(ok1.status, 503);
    const json1 = (await ok1.json()) as {
      error: string;
      accepted: boolean;
      persisted: boolean;
      durableStorage: boolean;
      duplicate: boolean;
      signatureVerified: boolean;
      event: string;
    };
    assert.equal(json1.error, 'DURABLE_STORE_REQUIRED');
    assert.equal(json1.accepted, false);
    assert.equal(json1.persisted, false);
    assert.equal(json1.durableStorage, false);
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
    assert.equal(ok2.status, 503);
    const json2 = (await ok2.json()) as {
      error: string;
      accepted: boolean;
      persisted: boolean;
      durableStorage: boolean;
      duplicate: boolean;
    };
    assert.equal(json2.error, 'DURABLE_STORE_REQUIRED');
    assert.equal(json2.accepted, false);
    assert.equal(json2.persisted, false);
    assert.equal(json2.durableStorage, false);
    assert.equal(json2.duplicate, true);
  });
});

test('[T-INT-05] POST /api/integrations/razorpay/orders rejects legacy stateless token (401), enforces 400 missing Idempotency-Key / bad notes / bad phone, and honest 503 NOT_CONFIGURED or PAYABLE_VERIFICATION_REQUIRED', async () => {
  await withServer({ razorpayKeyId: '', razorpayKeySecret: '' }, async (baseUrl) => {
    const unauth = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amountPaise: 50000, currency: 'INR', receipt: 'rcpt-1' }),
    });
    assert.equal(unauth.status, 401);

    // P0-3: Legacy stateless signSessionToken MUST fail closed with 401
    const legacyDenied = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeLegacyAuthHeader('BUYER'),
        'Idempotency-Key': 'ord-idem-legacy-rejected',
      },
      body: JSON.stringify({ amountPaise: 50000, currency: 'INR', receipt: 'rcpt-1' }),
    });
    assert.equal(legacyDenied.status, 401);

    const buyerAuth = await loginRoleAuthHeader(baseUrl, 'BUYER');

    const missingIdem = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: buyerAuth,
      },
      body: JSON.stringify({ amountPaise: 50000, currency: 'INR', receipt: 'rcpt-1' }),
    });
    assert.equal(missingIdem.status, 400);

    const badNotes = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: buyerAuth,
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
        Authorization: buyerAuth,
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
        Authorization: buyerAuth,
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

  // H-08 / H-15: Configured keys unconditionally fail closed with 503 PAYABLE_VERIFICATION_REQUIRED
  // even when a pgPool is attached; invalid __proto__ notes return 400 without burning the Idempotency-Key
  const stubPool = {
    query: async () => ({ rows: [], rowCount: 0 }),
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => undefined,
    }),
  } as unknown as ServerConfig['pgPool'];

  await withServer(
    {
      razorpayKeyId: 'rzp_test_synth_id',
      razorpayKeySecret: 'rzp_test_synth_secret',
      pgPool: stubPool,
    },
    async (baseUrl) => {
      const buyerAuth = await loginRoleAuthHeader(baseUrl, 'BUYER');
      const protoNotesRes = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: buyerAuth,
          'Idempotency-Key': 'ord-idem-reuse-after-400',
        },
        body: '{"amountPaise":50000,"currency":"INR","receipt":"rcpt-2","notes":{"__proto__":{"polluted":true}}}',
      });
      assert.equal(protoNotesRes.status, 400);
      const protoJson = (await protoNotesRes.json()) as { error: string };
      assert.equal(protoJson.error, 'INVALID_NOTES');

      // Reusing the same Idempotency-Key after an invalid request MUST NOT return 409 (key was never burned)
      const invalidCurrencyRes = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: buyerAuth,
          'Idempotency-Key': 'ord-idem-reuse-after-400',
        },
        body: JSON.stringify({ amountPaise: 50000, currency: 'USD', receipt: 'rcpt-2' }),
      });
      assert.equal(invalidCurrencyRes.status, 400);

      const resWithPool = await fetch(`${baseUrl}/api/integrations/razorpay/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: buyerAuth,
          'Idempotency-Key': 'ord-idem-reuse-after-400',
        },
        body: JSON.stringify({ amountPaise: 50000, currency: 'INR', receipt: 'rcpt-2' }),
      });
      assert.equal(resWithPool.status, 503);
      const json = (await resWithPool.json()) as { error: string };
      assert.equal(json.error, 'PAYABLE_VERIFICATION_REQUIRED');
    }
  );
});

test('[T-INT-06] POST /api/invoices/draft-pdf enforces 401 unauth + legacy rejection, 400 caApproved:true, 400 bad glyphs, and returns valid %PDF- bytes when authenticated', async () => {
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

    const legacyRes = await fetch(`${baseUrl}/api/invoices/draft-pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: makeLegacyAuthHeader('AGENCY') },
      body: JSON.stringify(validInvoice),
    });
    assert.equal(legacyRes.status, 401);

    const agencyAuth = await loginRoleAuthHeader(baseUrl, 'AGENCY');

    // H-01: Reject caller-supplied caApproved: true
    const caAttempt = await fetch(`${baseUrl}/api/invoices/draft-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: agencyAuth,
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
        Authorization: agencyAuth,
      },
      body: JSON.stringify({ ...validInvoice, customerName: 'అతిథి హాల్' }),
    });
    assert.equal(badGlyph.status, 400);

    const ok = await fetch(`${baseUrl}/api/invoices/draft-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: agencyAuth,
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

test('[T-INT-07] V14.48.1/V14.48.2 H-06/H-07/H-11/H-13/H-14 & OpenAPI: WA send RBAC/consent/idempotency/rate-limit, staging REVOKE UPDATE, nginx access_log off, and quoted bearerFormat', async () => {
  await withServer({ whatsappAccessToken: '', whatsappPhoneNumberId: '', whatsappWabaId: '' }, async (baseUrl) => {
    const unauth = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed', consentConfirmed: true }),
    });
    assert.equal(unauth.status, 401);

    const legacyAdmin = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: makeLegacyAuthHeader('ADMIN'),
        'Idempotency-Key': 'wa-legacy-rejected',
      },
      body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed', consentConfirmed: true }),
    });
    assert.equal(legacyAdmin.status, 401);

    // Strictly ADMIN: BUYER and AGENCY get 403
    for (const deniedRole of ['BUYER', 'AGENCY'] as const) {
      const deniedAuth = await loginRoleAuthHeader(baseUrl, deniedRole);
      const denied = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: deniedAuth,
          'Idempotency-Key': `wa-denied-${deniedRole}`,
        },
        body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed', consentConfirmed: true }),
      });
      assert.equal(denied.status, 403);
    }

    const adminAuth = await loginRoleAuthHeader(baseUrl, 'ADMIN');

    // Missing consentConfirmed: true returns 400 CONSENT_REQUIRED
    const noConsent = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: adminAuth,
        'Idempotency-Key': 'wa-no-consent',
      },
      body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed' }),
    });
    assert.equal(noConsent.status, 400);
    assert.equal(((await noConsent.json()) as { error: string }).error, 'CONSENT_REQUIRED');

    // Missing Idempotency-Key returns 400
    const noIdem = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: adminAuth,
      },
      body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed', consentConfirmed: true }),
    });
    assert.equal(noIdem.status, 400);
    assert.equal(((await noIdem.json()) as { error: string }).error, 'MISSING_OR_INVALID_IDEMPOTENCY_KEY');

    // Bad phone returns 400 WITHOUT burning the Idempotency-Key
    const badPhone = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: adminAuth,
        'Idempotency-Key': 'wa-idem-reuse-1',
      },
      body: JSON.stringify({ to: '12345', templateName: 'shift_confirmed', consentConfirmed: true }),
    });
    assert.equal(badPhone.status, 400);

    // Reusing the key after validation failure proceeds and returns honest 503 NOT_CONFIGURED
    const uncfg = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: adminAuth,
        'Idempotency-Key': 'wa-idem-reuse-1',
      },
      body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed', consentConfirmed: true }),
    });
    assert.equal(uncfg.status, 503);
    assert.equal(((await uncfg.json()) as { error: string }).error, 'NOT_CONFIGURED');

    // H-16: Retrying the same Idempotency-Key after 503 NOT_CONFIGURED MUST NOT burn the key (returns 503, not 409)
    const retryAfter503 = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: adminAuth,
        'Idempotency-Key': 'wa-idem-reuse-1',
      },
      body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed', consentConfirmed: true }),
    });
    assert.equal(retryAfter503.status, 503);
    assert.equal(((await retryAfter503.json()) as { error: string }).error, 'NOT_CONFIGURED');

    // Per-tenant rate limit returns 429 RATE_LIMITED after 30 accepted dispatches in window
    let saw429 = false;
    for (let i = 0; i < 31; i += 1) {
      const rl = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: adminAuth,
          'Idempotency-Key': `wa-rl-${i}`,
        },
        body: JSON.stringify({ to: '+91 98480 12345', templateName: 'shift_confirmed', consentConfirmed: true }),
      });
      if (rl.status === 429) {
        assert.equal(((await rl.json()) as { error: string }).error, 'RATE_LIMITED');
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true, 'Expected 429 RATE_LIMITED after exceeding per-tenant send limit');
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
  assert.ok(composeText.includes('REQUIRE_DURABLE_WEBHOOK_STORE: ${REQUIRE_DURABLE_WEBHOOK_STORE:-true}'));

  const stagingEnvText = fs.readFileSync(
    path.resolve(process.cwd(), 'deploy/staging/staging.env.example'),
    'utf8'
  );
  assert.ok(stagingEnvText.includes('REQUIRE_DURABLE_WEBHOOK_STORE='));

  const nginxText = fs.readFileSync(path.resolve(process.cwd(), 'deploy/staging/nginx.conf'), 'utf8');
  assert.ok(
    nginxText.includes('location = /api/integrations/whatsapp/webhook') &&
      nginxText.includes('access_log off;'),
    'Expected access_log off on exact WhatsApp webhook location in nginx.conf'
  );
});

test('[T-INT-08] V14.48.2 H-04/H-05: Both webhooks fail closed with 503 DURABLE_STORE_REQUIRED when REQUIRE_DURABLE_WEBHOOK_STORE=true', async () => {
  const prev = process.env.REQUIRE_DURABLE_WEBHOOK_STORE;
  process.env.REQUIRE_DURABLE_WEBHOOK_STORE = 'true';
  try {
    await withServer(
      { whatsappAppSecret: TEST_WA_APP_SECRET, razorpayPaymentsWebhookSecret: TEST_RZP_WEBHOOK_SECRET },
      async (baseUrl) => {
        const waBody = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
        const waSig =
          'sha256=' + crypto.createHmac('sha256', TEST_WA_APP_SECRET).update(waBody).digest('hex');
        const waRes = await fetch(`${baseUrl}/api/integrations/whatsapp/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': waSig },
          body: waBody,
        });
        assert.equal(waRes.status, 503);
        assert.equal(((await waRes.json()) as { error: string }).error, 'DURABLE_STORE_REQUIRED');

        const rzpBody = JSON.stringify({
          event: 'order.paid',
          created_at: 1735200000,
          payload: {
            order: {
              entity: {
                id: 'order_gate_1',
                amount: 50000,
                amount_paid: 50000,
                amount_due: 0,
                currency: 'INR',
                receipt: 'rcpt_gate_1',
                status: 'paid',
              },
            },
          },
        });
        const rzpSig = crypto.createHmac('sha256', TEST_RZP_WEBHOOK_SECRET).update(rzpBody).digest('hex');
        const rzpRes = await fetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': rzpSig },
          body: rzpBody,
        });
        assert.equal(rzpRes.status, 503);
        assert.equal(((await rzpRes.json()) as { error: string }).error, 'DURABLE_STORE_REQUIRED');
      }
    );
  } finally {
    if (prev === undefined) {
      delete process.env.REQUIRE_DURABLE_WEBHOOK_STORE;
    } else {
      process.env.REQUIRE_DURABLE_WEBHOOK_STORE = prev;
    }
  }
});

test('[T-INT-09] V14.48.3 H-04/H-05/H-13/H-14: NODE_ENV=production defaults webhooks to 503 DURABLE_STORE_REQUIRED and WHATSAPP_SANDBOX_MODE=false fails closed', async () => {
  const prevDurable = process.env.REQUIRE_DURABLE_WEBHOOK_STORE;
  const prevWaSandbox = process.env.WHATSAPP_SANDBOX_MODE;
  delete process.env.REQUIRE_DURABLE_WEBHOOK_STORE;
  process.env.WHATSAPP_SANDBOX_MODE = 'false';

  const stubPool = {
    query: async () => ({ rows: [], rowCount: 0 }),
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => undefined,
    }),
  } as unknown as ServerConfig['pgPool'];

  const prodSessionSecret = 'test-product-session-secret-v14483-32-chars-min';
  const prodBaseRepo = createProductApiContext({
    nodeEnv: 'test',
    devPasswordMap: TEST_DEV_PASSWORD_MAP,
  }).repository;
  const prodRepo = Object.assign(prodBaseRepo, { persistenceMode: 'postgres' as const });
  const seededAdmins = await prodRepo.findUsersByEmail('admin@atithiops.demo');
  const adminUser = seededAdmins[0];
  assert.ok(adminUser);
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const prodAdminToken = signProductSessionToken(
    {
      sub: adminUser.id,
      tenantId: adminUser.tenantId,
      role: 'ADMIN',
      aud: 'product-v1',
      typ: 'product-session',
      jti,
      iat: nowSec,
      exp: nowSec + 600,
    },
    prodSessionSecret
  );
  await prodRepo.createSession({
    tenantId: adminUser.tenantId,
    jti,
    userId: adminUser.id,
    tokenHash: hashToken(prodAdminToken),
    audience: 'product-v1',
    createdAt: new Date(nowSec * 1000).toISOString(),
    expiresAt: new Date((nowSec + 600) * 1000).toISOString(),
    revokedAt: null,
  });

  try {
    await withServer(
      {
        nodeEnv: 'production',
        logLevel: 'silent',
        pgPool: stubPool,
        productSessionSecret: prodSessionSecret,
        productRepository: prodRepo,
        whatsappAppSecret: TEST_WA_APP_SECRET,
        razorpayPaymentsWebhookSecret: TEST_RZP_WEBHOOK_SECRET,
      },
      async (baseUrl) => {
        const waBody = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
        const waSig =
          'sha256=' + crypto.createHmac('sha256', TEST_WA_APP_SECRET).update(waBody).digest('hex');
        const waRes = await fetch(`${baseUrl}/api/integrations/whatsapp/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': waSig },
          body: waBody,
        });
        assert.equal(waRes.status, 503);
        assert.equal(((await waRes.json()) as { error: string }).error, 'DURABLE_STORE_REQUIRED');

        const rzpBody = JSON.stringify({
          event: 'order.paid',
          created_at: 1735200000,
          payload: {
            order: {
              entity: {
                id: 'order_prod_1',
                amount: 50000,
                amount_paid: 50000,
                amount_due: 0,
                currency: 'INR',
                receipt: 'rcpt_prod_1',
                status: 'paid',
              },
            },
          },
        });
        const rzpSig = crypto.createHmac('sha256', TEST_RZP_WEBHOOK_SECRET).update(rzpBody).digest('hex');
        const rzpRes = await fetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': rzpSig },
          body: rzpBody,
        });
        assert.equal(rzpRes.status, 503);
        assert.equal(((await rzpRes.json()) as { error: string }).error, 'DURABLE_STORE_REQUIRED');

        const waSendRes = await fetch(`${baseUrl}/api/integrations/whatsapp/send`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${prodAdminToken}`,
            'Idempotency-Key': 'wa-prod-gate-1',
          },
          body: JSON.stringify({
            to: '+91 98480 12345',
            templateName: 'shift_confirmed',
            consentConfirmed: true,
          }),
        });
        assert.equal(waSendRes.status, 503);
        assert.equal(
          ((await waSendRes.json()) as { error: string }).error,
          'PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED'
        );
      }
    );
  } finally {
    if (prevDurable === undefined) {
      delete process.env.REQUIRE_DURABLE_WEBHOOK_STORE;
    } else {
      process.env.REQUIRE_DURABLE_WEBHOOK_STORE = prevDurable;
    }
    if (prevWaSandbox === undefined) {
      delete process.env.WHATSAPP_SANDBOX_MODE;
    } else {
      process.env.WHATSAPP_SANDBOX_MODE = prevWaSandbox;
    }
  }
});

test('[T-INT-10] V14.48.4 H-17/H-18: Parallel WA send reserves in-flight key (1 dispatch, 1x 409) and REQUIRE_DURABLE_WEBHOOK_STORE=false cannot override production 503', async () => {
  const prevDurable = process.env.REQUIRE_DURABLE_WEBHOOK_STORE;
  const prevSandboxMode = process.env.WHATSAPP_SANDBOX_MODE;
  const prevAllowlist = process.env.WHATSAPP_SANDBOX_ALLOWLIST;
  const realFetch = globalThis.fetch;

  let graphFetchCount = 0;
  let releaseGraphFetch: (() => void) | undefined;
  const graphGate = new Promise<void>((resolve) => {
    releaseGraphFetch = resolve;
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://graph.facebook.com/')) {
      graphFetchCount += 1;
      await graphGate;
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.concurrent.1' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  try {
    // Part A (H-17): 2 parallel sandbox WA send requests with identical Idempotency-Key -> 1x 200, 1x 409, 1 Graph call
    process.env.WHATSAPP_SANDBOX_MODE = 'true';
    process.env.WHATSAPP_SANDBOX_ALLOWLIST = '919848012345';

    await withServer(
      {
        whatsappAccessToken: 'EAA_test_sandbox_token_v14484',
        whatsappPhoneNumberId: '1234567890123',
        whatsappWabaId: 'waba_test_v14484',
      },
      async (baseUrl) => {
        const adminAuth = await loginRoleAuthHeader(baseUrl, 'ADMIN', realFetch);
        const headers = {
          'Content-Type': 'application/json',
          Authorization: adminAuth,
          'Idempotency-Key': 'wa-concurrent-idem-1',
        };
        const payload = JSON.stringify({
          to: '+91 98480 12345',
          templateName: 'shift_confirmed',
          consentConfirmed: true,
        });

        const p1 = realFetch(`${baseUrl}/api/integrations/whatsapp/send`, {
          method: 'POST',
          headers,
          body: payload,
        });
        // Give request 1 time to enter sendTemplateMessage and hold the in-flight reservation
        await new Promise((r) => setTimeout(r, 40));
        const p2 = realFetch(`${baseUrl}/api/integrations/whatsapp/send`, {
          method: 'POST',
          headers,
          body: payload,
        });
        const r2 = await p2;
        assert.equal(r2.status, 409);
        assert.equal(((await r2.json()) as { error: string }).error, 'DUPLICATE_SEND_REQUEST');

        releaseGraphFetch?.();
        const r1 = await p1;
        assert.equal(r1.status, 200);
        const r1Json = (await r1.json()) as { sent: boolean; messageId: string; sandbox: boolean };
        assert.equal(r1Json.sent, true);
        assert.equal(r1Json.messageId, 'wamid.concurrent.1');
        assert.equal(r1Json.sandbox, true);
        assert.equal(graphFetchCount, 1, 'Expected exactly one outbound Graph API dispatch');

        // Completed key stays in seenWhatsAppIdempotencyKeys so a 3rd request also gets 409
        const r3 = await realFetch(`${baseUrl}/api/integrations/whatsapp/send`, {
          method: 'POST',
          headers,
          body: payload,
        });
        assert.equal(r3.status, 409);
        assert.equal(((await r3.json()) as { error: string }).error, 'DUPLICATE_SEND_REQUEST');
      }
    );

    // Part B (H-18): NODE_ENV=production + REQUIRE_DURABLE_WEBHOOK_STORE=false MUST still return 503 DURABLE_STORE_REQUIRED
    process.env.REQUIRE_DURABLE_WEBHOOK_STORE = 'false';
    const stubPool = {
      query: async () => ({ rows: [], rowCount: 0 }),
      connect: async () => ({
        query: async () => ({ rows: [], rowCount: 0 }),
        release: () => undefined,
      }),
    } as unknown as ServerConfig['pgPool'];

    await withServer(
      {
        nodeEnv: 'production',
        logLevel: 'silent',
        pgPool: stubPool,
        productSessionSecret: 'test-product-session-secret-v14484-32-chars-min',
        whatsappAppSecret: TEST_WA_APP_SECRET,
        razorpayPaymentsWebhookSecret: TEST_RZP_WEBHOOK_SECRET,
      },
      async (baseUrl) => {
        const waBody = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
        const waSig =
          'sha256=' + crypto.createHmac('sha256', TEST_WA_APP_SECRET).update(waBody).digest('hex');
        const waRes = await realFetch(`${baseUrl}/api/integrations/whatsapp/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': waSig },
          body: waBody,
        });
        assert.equal(waRes.status, 503);
        assert.equal(((await waRes.json()) as { error: string }).error, 'DURABLE_STORE_REQUIRED');

        const rzpBody = JSON.stringify({
          event: 'order.paid',
          created_at: 1735200000,
          payload: {
            order: {
              entity: {
                id: 'order_prod_override_1',
                amount: 50000,
                amount_paid: 50000,
                amount_due: 0,
                currency: 'INR',
                receipt: 'rcpt_prod_ovr_1',
                status: 'paid',
              },
            },
          },
        });
        const rzpSig = crypto.createHmac('sha256', TEST_RZP_WEBHOOK_SECRET).update(rzpBody).digest('hex');
        const rzpRes = await realFetch(`${baseUrl}/api/integrations/razorpay/payments/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': rzpSig },
          body: rzpBody,
        });
        assert.equal(rzpRes.status, 503);
        assert.equal(((await rzpRes.json()) as { error: string }).error, 'DURABLE_STORE_REQUIRED');
      }
    );
  } finally {
    releaseGraphFetch?.();
    globalThis.fetch = realFetch;
    if (prevDurable === undefined) {
      delete process.env.REQUIRE_DURABLE_WEBHOOK_STORE;
    } else {
      process.env.REQUIRE_DURABLE_WEBHOOK_STORE = prevDurable;
    }
    if (prevSandboxMode === undefined) {
      delete process.env.WHATSAPP_SANDBOX_MODE;
    } else {
      process.env.WHATSAPP_SANDBOX_MODE = prevSandboxMode;
    }
    if (prevAllowlist === undefined) {
      delete process.env.WHATSAPP_SANDBOX_ALLOWLIST;
    } else {
      process.env.WHATSAPP_SANDBOX_ALLOWLIST = prevAllowlist;
    }
  }
});
