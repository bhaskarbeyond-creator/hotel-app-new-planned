import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  isWhatsAppConfigured,
  loadWhatsAppConfig,
  normalizeWhatsAppRecipient,
  parseWhatsAppWebhookPayload,
  sendTemplateMessage,
  verifyMetaWebhookChallenge,
  verifyMetaWebhookSignature,
} from './whatsappClient';

const SYNTH_ACCESS_TOKEN = 'EAAG_SYNTH_TEST_TOKEN_DO_NOT_LEAK_987654321';
const SYNTH_PHONE_ID = '102030405060708';
const SYNTH_APP_SECRET = 'synth-meta-app-secret-for-unit-tests';
const SYNTH_VERIFY_TOKEN = 'synth-verify-token-2026';

test('[T-WA-01] Unconfigured env fails honestly with isWhatsAppConfigured() === false and NOT_CONFIGURED', async () => {
  assert.equal(isWhatsAppConfigured({}), false);
  assert.equal(loadWhatsAppConfig({}).apiVersion, 'v25.0');
  assert.equal(loadWhatsAppConfig({}).sandbox, true);

  // Partial config (missing phone ID or token) must also report false
  assert.equal(isWhatsAppConfigured({ WHATSAPP_ACCESS_TOKEN: SYNTH_ACCESS_TOKEN }), false);
  assert.equal(isWhatsAppConfigured({ WHATSAPP_PHONE_NUMBER_ID: SYNTH_PHONE_ID }), false);
  assert.equal(
    isWhatsAppConfigured({
      WHATSAPP_ACCESS_TOKEN: SYNTH_ACCESS_TOKEN,
      WHATSAPP_PHONE_NUMBER_ID: 'not-numeric-id',
    }),
    false
  );

  let fetchCalled = false;
  const result = await sendTemplateMessage(
    { to: '+91 70322 94339', templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: {},
      fetchImpl: (async () => {
        fetchCalled = true;
        throw new Error('Should not be called when unconfigured');
      }) as typeof fetch,
    }
  );
  assert.equal(fetchCalled, false);
  assert.deepEqual(result, {
    ok: false,
    errorCode: 'NOT_CONFIGURED',
    errorMessage: 'WhatsApp Cloud API credentials are not configured.',
    retryable: false,
  });
});

test('[T-WA-02] Recipient normalization enforces strict Indian E.164 digits (91XXXXXXXXXX)', () => {
  assert.equal(normalizeWhatsAppRecipient('+91 70322 94339'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('0091-70322-94339'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('070322 94339'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('7032294339'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('917032294339'), '917032294339');
  // Telugu & Devanagari digits
  assert.equal(normalizeWhatsAppRecipient('౭౦౩౨౨ ౯౪౩౩౯'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('७०३२२ ९४३३९'), '917032294339');

  // Invalid / short / non-Indian-mobile / alpha strings rejected
  assert.equal(normalizeWhatsAppRecipient(''), null);
  assert.equal(normalizeWhatsAppRecipient('12345'), null);
  assert.equal(normalizeWhatsAppRecipient('5123456789'), null); // starts with 5
  assert.equal(normalizeWhatsAppRecipient('+91 70322 9433a'), null);
  assert.equal(normalizeWhatsAppRecipient('call-me'), null);
});

test('[T-WA-03] sendTemplateMessage posts exact Meta Graph v25.0 URL, Bearer header, template payload, and returns messageId', async () => {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;

  const res = await sendTemplateMessage(
    {
      to: '+91 70322 94339',
      templateName: 'jaspers_market_order_confirmation_v1',
      languageCode: 'en_US',
      components: [
        {
          type: 'body',
          parameters: [{ type: 'text', text: 'Vizag Grand Hall' }],
        },
      ],
    },
    {
      env: {
        WHATSAPP_ACCESS_TOKEN: SYNTH_ACCESS_TOKEN,
        WHATSAPP_PHONE_NUMBER_ID: SYNTH_PHONE_ID,
      },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedInit = init;
        return new Response(
          JSON.stringify({
            messaging_product: 'whatsapp',
            messages: [{ id: 'wamid.HBgMOTE3MDMyMjk0MzM5FQIAERgSQTEyMzQ1' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }) as typeof fetch,
    }
  );

  assert.equal(
    capturedUrl,
    `https://graph.facebook.com/v25.0/${SYNTH_PHONE_ID}/messages`
  );
  assert.equal(capturedInit?.method, 'POST');
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${SYNTH_ACCESS_TOKEN}`);
  assert.equal(headers['Content-Type'], 'application/json');

  const sentBody = JSON.parse(String(capturedInit?.body));
  assert.deepEqual(sentBody, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '917032294339',
    type: 'template',
    template: {
      name: 'jaspers_market_order_confirmation_v1',
      language: { code: 'en_US' },
      components: [
        {
          type: 'body',
          parameters: [{ type: 'text', text: 'Vizag Grand Hall' }],
        },
      ],
    },
  });

  assert.deepEqual(res, {
    ok: true,
    messageId: 'wamid.HBgMOTE3MDMyMjk0MzM5FQIAERgSQTEyMzQ1',
    recipient: '917032294339',
    sandbox: true,
  });
});

test('[T-WA-04] Error & timeout sanitization never leaks access token into returned error', async () => {
  const env = {
    WHATSAPP_ACCESS_TOKEN: SYNTH_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: SYNTH_PHONE_ID,
    WHATSAPP_SANDBOX_MODE: 'false',
  };

  // HTTP 500 response echoing the access token
  const httpErr = await sendTemplateMessage(
    { to: '917032294339', templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 190,
              message: `Invalid OAuth token Bearer ${SYNTH_ACCESS_TOKEN} access_token=${SYNTH_ACCESS_TOKEN}`,
            },
          }),
          { status: 500, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch,
    }
  );
  assert.equal(httpErr.ok, false);
  if (!httpErr.ok) {
    assert.equal(httpErr.retryable, true);
    assert.ok(!httpErr.errorMessage.includes(SYNTH_ACCESS_TOKEN));
    assert.ok(httpErr.errorMessage.includes('[REDACTED]'));
  }

  // Network error echoing raw token
  const netErr = await sendTemplateMessage(
    { to: '917032294339', templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env,
      fetchImpl: (async () => {
        throw new Error(`Request failed with token ${SYNTH_ACCESS_TOKEN}`);
      }) as typeof fetch,
    }
  );
  assert.equal(netErr.ok, false);
  if (!netErr.ok) {
    assert.equal(netErr.errorCode, 'NETWORK_ERROR');
    assert.equal(netErr.retryable, true);
    assert.ok(!netErr.errorMessage.includes(SYNTH_ACCESS_TOKEN));
  }

  // AbortController timeout
  const timeoutErr = await sendTemplateMessage(
    { to: '917032294339', templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env,
      timeoutMs: 25,
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error(`Aborted ${SYNTH_ACCESS_TOKEN}`);
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        })) as typeof fetch,
    }
  );
  assert.equal(timeoutErr.ok, false);
  if (!timeoutErr.ok) {
    assert.equal(timeoutErr.errorCode, 'TIMEOUT');
    assert.equal(timeoutErr.retryable, true);
    assert.ok(!timeoutErr.errorMessage.includes(SYNTH_ACCESS_TOKEN));
  }
});

test('[T-WA-05] verifyMetaWebhookChallenge checks mode, constant-time verifyToken, and challenge', () => {
  assert.deepEqual(
    verifyMetaWebhookChallenge(
      { mode: 'subscribe', verifyToken: SYNTH_VERIFY_TOKEN, challenge: '1158201444' },
      SYNTH_VERIFY_TOKEN
    ),
    { ok: true, challenge: '1158201444' }
  );

  // Wrong token
  assert.equal(
    verifyMetaWebhookChallenge(
      { mode: 'subscribe', verifyToken: 'wrong-token', challenge: '1158201444' },
      SYNTH_VERIFY_TOKEN
    ).ok,
    false
  );

  // Wrong mode
  assert.equal(
    verifyMetaWebhookChallenge(
      { mode: 'unsubscribe', verifyToken: SYNTH_VERIFY_TOKEN, challenge: '1158201444' },
      SYNTH_VERIFY_TOKEN
    ).ok,
    false
  );

  // Missing expected secret fails closed
  assert.equal(
    verifyMetaWebhookChallenge(
      { mode: 'subscribe', verifyToken: SYNTH_VERIFY_TOKEN, challenge: '1158201444' },
      ''
    ).ok,
    false
  );
});

test('[T-WA-06] verifyMetaWebhookSignature enforces raw-body HMAC-SHA256 fail-closed verification', () => {
  const rawBody = Buffer.from('{"object":"whatsapp_business_account","entry":[]}', 'utf8');
  const validHex = crypto.createHmac('sha256', SYNTH_APP_SECRET).update(rawBody).digest('hex');

  assert.deepEqual(
    verifyMetaWebhookSignature(rawBody, `sha256=${validHex}`, SYNTH_APP_SECRET),
    { ok: true, verified: true }
  );

  // Tampered body rejected
  const tamperedBody = Buffer.from('{"object":"whatsapp_business_account","entry":[1]}', 'utf8');
  assert.equal(
    verifyMetaWebhookSignature(tamperedBody, `sha256=${validHex}`, SYNTH_APP_SECRET).verified,
    false
  );

  // Missing sha256= prefix rejected
  assert.equal(
    verifyMetaWebhookSignature(rawBody, validHex, SYNTH_APP_SECRET).verified,
    false
  );

  // Missing secret fails closed
  assert.equal(
    verifyMetaWebhookSignature(rawBody, `sha256=${validHex}`, '').verified,
    false
  );

  // Empty body fails closed
  assert.equal(
    verifyMetaWebhookSignature('', `sha256=${validHex}`, SYNTH_APP_SECRET).verified,
    false
  );
});

test('[T-WA-07] parseWhatsAppWebhookPayload extracts sent/delivered/read/failed statuses, messages, and survives malformed input', () => {
  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_1',
        changes: [
          {
            field: 'messages',
            value: {
              statuses: [
                { id: 'wamid.1', recipient_id: '917032294339', status: 'sent', timestamp: '1766800001' },
                { id: 'wamid.2', recipient_id: '917032294339', status: 'delivered', timestamp: '1766800002' },
                { id: 'wamid.3', recipient_id: '917032294339', status: 'read', timestamp: '1766800003' },
                {
                  id: 'wamid.4',
                  recipient_id: '917032294339',
                  status: 'failed',
                  timestamp: '1766800004',
                  errors: [{ code: 131047, title: 'Re-engagement message' }],
                },
                { id: 'wamid.bad', recipient_id: '917032294339', status: 'unknown_status' },
              ],
              messages: [
                {
                  id: 'wamid.in1',
                  from: '917032294339',
                  type: 'text',
                  timestamp: '1766800005',
                  text: { body: 'Confirmed for 6 PM shift' },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const parsed = parseWhatsAppWebhookPayload(payload);
  assert.equal(parsed.statuses.length, 4);
  assert.deepEqual(
    parsed.statuses.map((s) => s.status),
    ['sent', 'delivered', 'read', 'failed']
  );
  assert.equal(parsed.statuses[3].errorCode, '131047');
  assert.equal(parsed.statuses[3].errorTitle, 'Re-engagement message');
  assert.equal(parsed.messages.length, 1);
  assert.equal(parsed.messages[0].textBody, 'Confirmed for 6 PM shift');

  // Malformed / empty payloads never throw
  assert.deepEqual(parseWhatsAppWebhookPayload({}), { statuses: [], messages: [] });
  assert.deepEqual(parseWhatsAppWebhookPayload(null), { statuses: [], messages: [] });
  assert.deepEqual(parseWhatsAppWebhookPayload('not-an-object'), { statuses: [], messages: [] });
  assert.deepEqual(parseWhatsAppWebhookPayload({ entry: [{ changes: [null, { field: 'messages', value: {} }] }] }), {
    statuses: [],
    messages: [],
  });
});
