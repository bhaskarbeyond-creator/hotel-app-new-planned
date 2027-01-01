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
const SYNTH_RECIPIENT_RAW = '+91 70322 94339';
const SYNTH_RECIPIENT_E164 = '917032294339';

const SANDBOX_ENV = {
  WHATSAPP_ACCESS_TOKEN: SYNTH_ACCESS_TOKEN,
  WHATSAPP_PHONE_NUMBER_ID: SYNTH_PHONE_ID,
  WHATSAPP_SANDBOX_ALLOWLIST: SYNTH_RECIPIENT_RAW,
};

test('[T-WA-01] Unconfigured env fails honestly with isWhatsAppConfigured() === false and NOT_CONFIGURED', async () => {
  assert.equal(isWhatsAppConfigured({}), false);
  const cfg = loadWhatsAppConfig({});
  assert.equal(cfg.apiVersion, 'v25.0');
  assert.equal(cfg.sandbox, true);
  assert.equal(cfg.mode, 'DISABLED');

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
    { to: SYNTH_RECIPIENT_RAW, templateName: 'jaspers_market_order_confirmation_v1' },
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
    outcome: 'REJECTED',
    retryable: false,
  });
});

test('[T-WA-02] Recipient normalization enforces strict Indian E.164 digits (91XXXXXXXXXX)', () => {
  assert.equal(normalizeWhatsAppRecipient('+91 70322 94339'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('0091-70322-94339'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('070322 94339'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('7032294339'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('917032294339'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('+91 (70322) 94339'), '917032294339');
  // Telugu & Devanagari digits
  assert.equal(normalizeWhatsAppRecipient('౭౦౩౨౨ ౯౪౩౩౯'), '917032294339');
  assert.equal(normalizeWhatsAppRecipient('७०३२२ ९४३३९'), '917032294339');

  // Invalid / short / unsupported chars rejected
  assert.equal(normalizeWhatsAppRecipient(''), null);
  assert.equal(normalizeWhatsAppRecipient('12345'), null);
  assert.equal(normalizeWhatsAppRecipient('5123456789'), null);
  assert.equal(normalizeWhatsAppRecipient('+91 70322 9433a'), null);
  assert.equal(normalizeWhatsAppRecipient('call-me'), null);
});

test('[T-WA-03] sendTemplateMessage posts exact Meta Graph v25.0 URL, Authorization header, template payload, and returns messageId', async () => {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;

  const res = await sendTemplateMessage(
    {
      to: SYNTH_RECIPIENT_RAW,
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
      env: SANDBOX_ENV,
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

  assert.equal(capturedUrl, `https://graph.facebook.com/v25.0/${SYNTH_PHONE_ID}/messages`);
  assert.equal(capturedInit?.method, 'POST');
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${SYNTH_ACCESS_TOKEN}`);
  assert.equal(headers['Content-Type'], 'application/json');

  const sentBody = JSON.parse(String(capturedInit?.body));
  assert.deepEqual(sentBody, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: SYNTH_RECIPIENT_E164,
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
    recipient: SYNTH_RECIPIENT_E164,
    sandbox: true,
  });
});

test('[T-WA-04] Error & timeout sanitization never leaks access token and marks ambiguous failures UNKNOWN_OUTCOME', async () => {
  const prodEnv = {
    WHATSAPP_ACCESS_TOKEN: SYNTH_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: SYNTH_PHONE_ID,
    WHATSAPP_SANDBOX_MODE: 'false',
    WHATSAPP_PRODUCTION_ENABLED: 'true',
  };

  // HTTP 500 echoes token — must return allowlisted message, UNKNOWN_OUTCOME, retryable: false
  const httpErr = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: prodEnv,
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
    assert.equal(httpErr.errorCode, 'UNKNOWN_OUTCOME');
    assert.equal(httpErr.outcome, 'UNKNOWN');
    assert.equal(httpErr.retryable, false);
    assert.ok(!httpErr.errorMessage.includes(SYNTH_ACCESS_TOKEN));
  }

  // Network error echoing raw token
  const netErr = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: prodEnv,
      fetchImpl: (async () => {
        throw new Error(`Request failed with token ${SYNTH_ACCESS_TOKEN}`);
      }) as typeof fetch,
    }
  );
  assert.equal(netErr.ok, false);
  if (!netErr.ok) {
    assert.equal(netErr.errorCode, 'UNKNOWN_OUTCOME');
    assert.equal(netErr.outcome, 'UNKNOWN');
    assert.equal(netErr.retryable, false);
    assert.ok(!netErr.errorMessage.includes(SYNTH_ACCESS_TOKEN));
  }

  // AbortController timeout
  const timeoutErr = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: prodEnv,
      timeoutMs: 100,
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
    assert.equal(timeoutErr.errorCode, 'UNKNOWN_OUTCOME');
    assert.equal(timeoutErr.outcome, 'UNKNOWN');
    assert.equal(timeoutErr.retryable, false);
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
  assert.equal(
    verifyMetaWebhookChallenge(
      { mode: 'subscribe', verifyToken: 'wrong-token', challenge: '1158201444' },
      SYNTH_VERIFY_TOKEN
    ).ok,
    false
  );
  assert.equal(
    verifyMetaWebhookChallenge(
      { mode: 'unsubscribe', verifyToken: SYNTH_VERIFY_TOKEN, challenge: '1158201444' },
      SYNTH_VERIFY_TOKEN
    ).ok,
    false
  );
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
  const tamperedBody = Buffer.from('{"object":"whatsapp_business_account","entry":[1]}', 'utf8');
  assert.equal(
    verifyMetaWebhookSignature(tamperedBody, `sha256=${validHex}`, SYNTH_APP_SECRET).verified,
    false
  );
  assert.equal(
    verifyMetaWebhookSignature(rawBody, validHex, SYNTH_APP_SECRET).verified,
    false
  );
  assert.equal(
    verifyMetaWebhookSignature(rawBody, `sha256=${validHex}`, '').verified,
    false
  );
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
              metadata: { phone_number_id: SYNTH_PHONE_ID },
              statuses: [
                { id: 'wamid.1', recipient_id: SYNTH_RECIPIENT_E164, status: 'sent', timestamp: '1766800001' },
                { id: 'wamid.2', recipient_id: SYNTH_RECIPIENT_E164, status: 'delivered', timestamp: '1766800002' },
                { id: 'wamid.3', recipient_id: SYNTH_RECIPIENT_E164, status: 'read', timestamp: '1766800003' },
                {
                  id: 'wamid.4',
                  recipient_id: SYNTH_RECIPIENT_E164,
                  status: 'failed',
                  timestamp: '1766800004',
                  errors: [{ code: 131047, title: 'Re-engagement message' }],
                },
                { id: 'wamid.bad', recipient_id: SYNTH_RECIPIENT_E164, status: 'unknown_status' },
              ],
              messages: [
                {
                  id: 'wamid.in1',
                  from: SYNTH_RECIPIENT_E164,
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
  assert.equal(parsed.statuses[0].wabaId, 'WABA_1');
  assert.equal(parsed.statuses[0].phoneNumberId, SYNTH_PHONE_ID);
  assert.equal(parsed.statuses[3].errorCode, '131047');
  assert.ok(parsed.statuses[3].errorTitle?.includes('24-hour'));
  assert.equal(parsed.messages.length, 1);
  assert.equal(parsed.messages[0].textBody, 'Confirmed for 6 PM shift');
  assert.equal(parsed.messages[0].wabaId, 'WABA_1');
  assert.equal(parsed.messages[0].phoneNumberId, SYNTH_PHONE_ID);

  assert.deepEqual(parseWhatsAppWebhookPayload({}), { statuses: [], messages: [] });
  assert.deepEqual(parseWhatsAppWebhookPayload(null), { statuses: [], messages: [] });
  assert.deepEqual(parseWhatsAppWebhookPayload('not-an-object'), { statuses: [], messages: [] });
});

test('[T-WA-08] P1-01: Sandbox blocks unlisted recipients and empty allowlist', async () => {
  const blocked = await sendTemplateMessage(
    { to: '+91 98765 43210', templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: SANDBOX_ENV,
      fetchImpl: (async () => {
        throw new Error('Must not call fetch for blocked sandbox recipient');
      }) as typeof fetch,
    }
  );
  assert.deepEqual(blocked, {
    ok: false,
    errorCode: 'SANDBOX_RECIPIENT_BLOCKED',
    errorMessage: 'Recipient is not on WHATSAPP_SANDBOX_ALLOWLIST.',
    outcome: 'REJECTED',
    retryable: false,
  });

  const emptyAllowlist = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_RAW, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: {
        WHATSAPP_ACCESS_TOKEN: SYNTH_ACCESS_TOKEN,
        WHATSAPP_PHONE_NUMBER_ID: SYNTH_PHONE_ID,
      },
    }
  );
  assert.equal(emptyAllowlist.ok, false);
  if (!emptyAllowlist.ok) assert.equal(emptyAllowlist.errorCode, 'SANDBOX_RECIPIENT_BLOCKED');
});

test('[T-WA-09] P1-01: Production mode requires explicit WHATSAPP_PRODUCTION_ENABLED=true', async () => {
  const res = await sendTemplateMessage(
    { to: '+91 98765 43210', templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: {
        WHATSAPP_ACCESS_TOKEN: SYNTH_ACCESS_TOKEN,
        WHATSAPP_PHONE_NUMBER_ID: SYNTH_PHONE_ID,
        WHATSAPP_SANDBOX_MODE: 'false',
      },
      fetchImpl: (async () => {
        throw new Error('Must not dispatch without WHATSAPP_PRODUCTION_ENABLED=true');
      }) as typeof fetch,
    }
  );
  assert.deepEqual(res, {
    ok: false,
    errorCode: 'PRODUCTION_NOT_ENABLED',
    errorMessage: 'Production WhatsApp sending requires WHATSAPP_PRODUCTION_ENABLED=true.',
    outcome: 'REJECTED',
    retryable: false,
  });
});

test('[T-WA-10] P1-02 / R-P2-01: Phone normalization rejects unsupported punctuation, raw control chars/tabs/newlines, misplaced +, and unbalanced parens', () => {
  assert.equal(normalizeWhatsAppRecipient('70322.94339'), null);
  assert.equal(normalizeWhatsAppRecipient('70322,94339'), null);
  assert.equal(normalizeWhatsAppRecipient('70322/94339'), null);
  assert.equal(normalizeWhatsAppRecipient('70322_94339'), null);
  assert.equal(normalizeWhatsAppRecipient('70322+94339'), null);
  assert.equal(normalizeWhatsAppRecipient('++917032294339'), null);
  assert.equal(normalizeWhatsAppRecipient('+07032294339'), null);
  assert.equal(normalizeWhatsAppRecipient('+00917032294339'), null);
  assert.equal(normalizeWhatsAppRecipient('9107032294339'), null);
  assert.equal(normalizeWhatsAppRecipient('(91 7032294339'), null);
  assert.equal(normalizeWhatsAppRecipient('91) 7032294339'), null);
  assert.equal(normalizeWhatsAppRecipient('\t917032294339'), null);
  assert.equal(normalizeWhatsAppRecipient('917032294339\n'), null);
  assert.equal(normalizeWhatsAppRecipient('9170322\r94339'), null);
  assert.equal(normalizeWhatsAppRecipient('9170322\t94339'), null);
  assert.equal(normalizeWhatsAppRecipient('\u0000917032294339'), null);
});

test('[T-WA-11] P1-03 / R-P1-01: HTTP 400/401/403/404 are REJECTED (non-retryable); HTTP 429 is REJECTED (retryable); HTTP 503 is UNKNOWN_OUTCOME (non-retryable)', async () => {
  for (const status of [400, 401, 403, 404]) {
    const res = await sendTemplateMessage(
      { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
      {
        env: SANDBOX_ENV,
        fetchImpl: (async () =>
          new Response(JSON.stringify({ error: { code: 100, message: 'evil provider text' } }), {
            status,
            headers: { 'content-type': 'application/json' } }
          )) as typeof fetch,
      }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.outcome, 'REJECTED');
      assert.equal(res.retryable, false);
    }
  }

  const rateLimited = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: SANDBOX_ENV,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: { code: 130429, message: 'throttle' } }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
    }
  );
  assert.equal(rateLimited.ok, false);
  if (!rateLimited.ok) {
    assert.equal(rateLimited.outcome, 'REJECTED');
    assert.equal(rateLimited.retryable, true);
  }

  const unavailable503 = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: SANDBOX_ENV,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: { code: 131000, message: 'service unavailable' } }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
    }
  );
  assert.equal(unavailable503.ok, false);
  if (!unavailable503.ok) {
    assert.equal(unavailable503.errorCode, 'UNKNOWN_OUTCOME');
    assert.equal(unavailable503.outcome, 'UNKNOWN');
    assert.equal(unavailable503.retryable, false);
  }
});

test('[T-WA-12] P1-03: HTTP 200 missing messageId returns UNKNOWN_OUTCOME (non-retryable)', async () => {
  const res = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: SANDBOX_ENV,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
    }
  );
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.errorCode, 'UNKNOWN_OUTCOME');
    assert.equal(res.outcome, 'UNKNOWN');
    assert.equal(res.retryable, false);
  }
});

test('[T-WA-13] P2-01: Out-of-range timeoutMs rejected cleanly (no TimeoutOverflowWarning)', async () => {
  for (const badTimeout of [0, -50, 99, 60_001, 2_147_483_648, Number.NaN, 500.5]) {
    const res = await sendTemplateMessage(
      { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
      { env: SANDBOX_ENV, timeoutMs: badTimeout }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorCode, 'INVALID_TIMEOUT');
      assert.equal(res.outcome, 'REJECTED');
      assert.equal(res.retryable, false);
    }
  }
});

test('[T-WA-14] P2-01: Hard deadline resolves UNKNOWN_OUTCOME even if fetchImpl ignores AbortSignal', async () => {
  const start = Date.now();
  const res = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: SANDBOX_ENV,
      timeoutMs: 100,
      fetchImpl: (async () =>
        new Promise<Response>(() => {
          // intentionally never settles and ignores AbortSignal
        })) as typeof fetch,
    }
  );
  const elapsed = Date.now() - start;
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.errorCode, 'UNKNOWN_OUTCOME');
    assert.equal(res.outcome, 'UNKNOWN');
    assert.equal(res.retryable, false);
  }
  assert.ok(elapsed < 1000, `Expected hard deadline ~100ms, got ${elapsed}ms`);
});

test('[T-WA-15] P2-02: Non-serializable payload returns INVALID_PAYLOAD instead of throwing TypeError', async () => {
  const circular: Record<string, unknown> = {};
  circular.self = circular;

  const res = await sendTemplateMessage(
    {
      to: SYNTH_RECIPIENT_E164,
      templateName: 'jaspers_market_order_confirmation_v1',
      components: [circular],
    },
    { env: SANDBOX_ENV }
  );
  assert.deepEqual(res, {
    ok: false,
    errorCode: 'INVALID_PAYLOAD',
    errorMessage: 'Template payload could not be serialized to JSON.',
    outcome: 'REJECTED',
    retryable: false,
  });
});

test('[T-WA-16] P2-03: Webhook parser rejects wrong top-level object, non-messages field, and invalid timestamps', () => {
  // Wrong top-level object
  const wrongObject = parseWhatsAppWebhookPayload({
    object: 'instagram',
    entry: [
      {
        id: 'WABA_1',
        changes: [
          {
            field: 'messages',
            value: {
              statuses: [{ id: 'wamid.1', recipient_id: SYNTH_RECIPIENT_E164, status: 'sent', timestamp: '1766800001' }],
            },
          },
        ],
      },
    ],
  });
  assert.deepEqual(wrongObject, { statuses: [], messages: [] });

  // Wrong field & invalid timestamps & non-primitive error code
  const mixed = parseWhatsAppWebhookPayload({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_99',
        changes: [
          {
            field: 'account_update',
            value: {
              statuses: [{ id: 'wamid.ignored', recipient_id: SYNTH_RECIPIENT_E164, status: 'sent', timestamp: '1766800001' }],
            },
          },
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: SYNTH_PHONE_ID },
              statuses: [
                { id: 'wamid.badts1', recipient_id: SYNTH_RECIPIENT_E164, status: 'sent', timestamp: 'not-a-ts' },
                { id: 'wamid.badts2', recipient_id: SYNTH_RECIPIENT_E164, status: 'sent', timestamp: -5 },
                {
                  id: 'wamid.objerr',
                  recipient_id: SYNTH_RECIPIENT_E164,
                  status: 'failed',
                  timestamp: '1766800010',
                  errors: [{ code: { nested: true }, title: 'ignored' }],
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(mixed.statuses.length, 1);
  assert.equal(mixed.statuses[0].id, 'wamid.objerr');
  assert.equal(mixed.statuses[0].errorCode, undefined);
  assert.equal(mixed.statuses[0].wabaId, 'WABA_99');
  assert.equal(mixed.statuses[0].phoneNumberId, SYNTH_PHONE_ID);

  // Missing wabaId, missing phoneNumberId, unsafe string timestamp, and unknown errorTitle text
  const unroutableAndUnsafe = parseWhatsAppWebhookPayload({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: SYNTH_PHONE_ID },
              statuses: [{ id: 'wamid.nowaba', recipient_id: SYNTH_RECIPIENT_E164, status: 'sent', timestamp: '1766800001' }],
            },
          },
        ],
      },
      {
        id: 'WABA_99',
        changes: [
          {
            field: 'messages',
            value: {
              statuses: [{ id: 'wamid.nophoneid', recipient_id: SYNTH_RECIPIENT_E164, status: 'sent', timestamp: '1766800001' }],
            },
          },
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: SYNTH_PHONE_ID },
              statuses: [
                { id: 'wamid.unsafets', recipient_id: SYNTH_RECIPIENT_E164, status: 'sent', timestamp: '9999999999999999' },
                {
                  id: 'wamid.unkerr',
                  recipient_id: SYNTH_RECIPIENT_E164,
                  status: 'failed',
                  timestamp: '1766800020',
                  errors: [{ code: 999999, title: 'UNTRUSTED_WEBHOOK_TITLE' }],
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(unroutableAndUnsafe.statuses.length, 1);
  assert.equal(unroutableAndUnsafe.statuses[0].id, 'wamid.unkerr');
  assert.equal(unroutableAndUnsafe.statuses[0].errorCode, '999999');
  assert.equal(unroutableAndUnsafe.statuses[0].errorTitle, 'WhatsApp delivery error reported by provider.');
  assert.ok(!unroutableAndUnsafe.statuses[0].errorTitle?.includes('UNTRUSTED_WEBHOOK_TITLE'));
});

test('[T-WA-17] P2-04: Known Meta error codes return allowlisted messages; unknown codes never echo provider text', async () => {
  const known = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: SANDBOX_ENV,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ error: { code: 132001, message: 'INTERNAL_DEBUG_LEAK_XYZ' } }),
          { status: 404, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch,
    }
  );
  assert.equal(known.ok, false);
  if (!known.ok) {
    assert.equal(known.errorCode, '132001');
    assert.ok(!known.errorMessage.includes('INTERNAL_DEBUG_LEAK_XYZ'));
    assert.ok(known.errorMessage.includes('template'));
  }

  const unknown = await sendTemplateMessage(
    { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
    {
      env: SANDBOX_ENV,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ error: { code: 999999, message: 'ARBITRARY_PROVIDER_SECRET_STRING' } }),
          { status: 400, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch,
    }
  );
  assert.equal(unknown.ok, false);
  if (!unknown.ok) {
    assert.ok(!unknown.errorMessage.includes('ARBITRARY_PROVIDER_SECRET_STRING'));
    assert.equal(unknown.errorMessage, 'WhatsApp API rejected the request.');
  }
});

test('[T-WA-18] P2-03: Webhook parser extracts valid numeric unix timestamps and omits error fields when absent', () => {
  const parsed = parseWhatsAppWebhookPayload({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_42',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '998877665544' },
              messages: [
                {
                  id: 'wamid.numts',
                  from: SYNTH_RECIPIENT_E164,
                  type: 'text',
                  timestamp: 1766800123,
                  text: { body: 'Arrived' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(parsed.messages.length, 1);
  assert.equal(parsed.messages[0].timestamp, '1766800123');
  assert.equal(parsed.messages[0].wabaId, 'WABA_42');
  assert.equal(parsed.messages[0].phoneNumberId, '998877665544');
});

test('[T-WA-19] V14.44 P2-01: Rejects prohibited Unicode whitespace (NBSP, em-space, ideographic space, BOM) before trim()', () => {
  assert.equal(normalizeWhatsAppRecipient('\u00A0917032294339'), null);
  assert.equal(normalizeWhatsAppRecipient('917032294339\u00A0'), null);
  assert.equal(normalizeWhatsAppRecipient('9170322\u00A094339'), null);
  assert.equal(normalizeWhatsAppRecipient('\u2003+91 70322 94339'), null);
  assert.equal(normalizeWhatsAppRecipient('+91 70322 94339\u3000'), null);
  assert.equal(normalizeWhatsAppRecipient('\uFEFF917032294339'), null);
});

test('[T-WA-20] V14.44 P2-02: Object.hasOwn prevents prototype keys (toString, __proto__, constructor) from matching Meta error map', async () => {
  for (const protoCode of ['toString', '__proto__', 'constructor']) {
    const res = await sendTemplateMessage(
      { to: SYNTH_RECIPIENT_E164, templateName: 'jaspers_market_order_confirmation_v1' },
      {
        env: SANDBOX_ENV,
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({ error: { code: protoCode, message: 'SHOULD_NOT_LEAK' } }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          )) as typeof fetch,
      }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorMessage, 'WhatsApp API rejected the request.');
      assert.equal(typeof res.errorMessage, 'string');
    }

    const parsed = parseWhatsAppWebhookPayload({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA_PROTO',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: SYNTH_PHONE_ID },
                statuses: [
                  {
                    id: 'wamid.proto',
                    recipient_id: SYNTH_RECIPIENT_E164,
                    status: 'failed',
                    timestamp: '1766800310',
                    errors: [{ code: protoCode, title: 'UNTRUSTED_PROTO_TITLE' }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    assert.equal(parsed.statuses.length, 1);
    assert.equal(parsed.statuses[0].errorTitle, 'WhatsApp delivery error reported by provider.');
  }
});

