import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';

async function withServer(
  config: { paymentProvider?: string; razorpayWebhookSecret?: string; internalApiToken?: string; qrSigningSecret?: string },
  fn: (baseUrl: string) => Promise<void>
) {
  const server = createAtithiOpsServer(config);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('[S-01] GET /api/health returns ok, security headers, and never leaks secret values', async () => {
  const secret = 'whsec_super_secret_test_value_12345';
  await withServer({ razorpayWebhookSecret: secret, paymentProvider: 'MOCK_SANDBOX' }, async (base) => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    const text = await res.text();
    assert.equal(text.includes(secret), false, 'Health endpoint leaked secret!');
    const json = JSON.parse(text) as { status: string; webhookSecretConfigured: boolean; paymentMode: string };
    assert.equal(json.status, 'ok');
    assert.equal(json.webhookSecretConfigured, true);
    assert.equal(json.paymentMode, 'MOCK_SANDBOX');
  });
});

test('[S-02] POST /api/webhooks/razorpay fails closed (503) when secret is unconfigured', async () => {
  await withServer({ razorpayWebhookSecret: '' }, async (base) => {
    const res = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'payment.captured', id: 'evt_1' }),
    });
    assert.equal(res.status, 503);
  });
});

test('[S-03] POST /api/webhooks/razorpay rejects forged HMAC (401) and accepts valid HMAC (200)', async () => {
  const secret = 'whsec_ci_integration_secret';
  const rawBody = JSON.stringify({ event: 'payment.captured', id: 'evt_valid_1' });
  const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  await withServer({ razorpayWebhookSecret: secret }, async (base) => {
    const forged = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': '0'.repeat(64) },
      body: rawBody,
    });
    assert.equal(forged.status, 401);

    const ok = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': validSig },
      body: rawBody,
    });
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { accepted: boolean; signatureVerified: boolean; payloadFingerprint: string };
    assert.equal(body.accepted, true);
    assert.equal(body.signatureVerified, true);
    assert.match(body.payloadFingerprint, /^[a-f0-9]{64}$/);
  });
});

test('[S-04] POST /api/settlements/evaluate blocks fraud (422) and allows clean DBT event (200)', async () => {
  const now = 2_000_000;
  const cleanPayload = {
    threeWay: {
      bookingId: 'EVT-1',
      beoAuthorizedHeadcount: 20,
      writtenAddendumApproved: false,
      securityGatePassCount: 20,
      spotCheckCount: 20,
      billedHeadcount: 20,
    },
    assignments: [
      {
        workerId: 'W-1',
        kycMaskedHash: 'a'.repeat(64),
        propertyId: 'P-1',
        bookingId: 'EVT-1',
        shiftStartMs: 0,
        shiftEndMs: 1000,
        verifiedRole: 'STEWARD',
        billedRole: 'STEWARD',
        clockInDistanceMeters: 50,
        scheduledMinutes: 480,
        billedMinutes: 480,
        actualWorkedMinutes: 480,
        floorExtensionApproved: false,
        surgeMultiplierApplied: 1,
        surgeApproved: false,
        dpdpConsentRecorded: true,
      },
    ],
    collusion: { managerId: 'M-1', totalBookingsReviewed: 10, topAgencyBookingsCount: 5, reviewDurationSeconds: 180 },
    settlement: {
      channel: 'UPI',
      agencyLicenseValidUntilMs: now + 86_400_000,
      evaluationTimeMs: now,
      monthlyEcrUploaded: true,
      offeredDailyWagePaise: 90000,
      stateMinDailyWagePaise: 70000,
      invoiceAgeDays: 10,
      invoicePaid: false,
    },
  };

  await withServer({ internalApiToken: 'tok_test_internal_123' }, async (base) => {
    // E18: unauthenticated request MUST return 401
    const unauth = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(cleanPayload),
    });
    assert.equal(unauth.status, 401);

    const authHeaders = {
      'content-type': 'application/json',
      authorization: 'Bearer tok_test_internal_123',
      'x-tenant-id': '11111111-1111-4111-8111-111111111111',
    };

    const okRes = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(cleanPayload),
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { decision: string; passed: boolean };
    assert.equal(okJson.decision, 'ALLOW_DBT_QUEUE');
    assert.equal(okJson.passed, true);

    // E1/E2: lowercase "cash" and unknown "CRYPTO" MUST return 422!
    for (const badChannel of ['PETTY_CASH', 'cash', 'CRYPTO']) {
      const fraudPayload = {
        ...cleanPayload,
        settlement: { ...cleanPayload.settlement, channel: badChannel },
      };
      const blockRes = await fetch(`${base}/api/settlements/evaluate`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(fraudPayload),
      });
      assert.equal(blockRes.status, 422, `Expected 422 for channel='${badChannel}'`);
      const blockJson = (await blockRes.json()) as { decision: string; passed: boolean };
      assert.equal(blockJson.decision, 'BLOCK_SETTLEMENT');
      assert.equal(blockJson.passed, false);
    }

    // ChatGPT 6.2 Sol catch: empty assignments[] MUST return 422 F02_MISSING_ASSIGNMENT_EVIDENCE
    const emptyRes = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ...cleanPayload, assignments: [] }),
    });
    assert.equal(emptyRes.status, 422);
    const emptyJson = (await emptyRes.json()) as { decision: string; findings: Array<{ code: string }> };
    assert.equal(emptyJson.decision, 'BLOCK_SETTLEMENT');
    assert.ok(emptyJson.findings.some((f) => f.code === 'F02_MISSING_ASSIGNMENT_EVIDENCE'));

    // E19: assignments: [null] MUST return 422 (never 500!)
    const nullRowRes = await fetch(`${base}/api/settlements/evaluate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ...cleanPayload, assignments: [null] }),
    });
    assert.equal(nullRowRes.status, 422);
  });
});

test('[S-05] POST /api/qr/verify fails closed (503) when unconfigured, rejects forged/wrong-venue (401), accepts valid token (200)', async () => {
  const { mintGateQrToken } = await import('../src/domain/geoLocation');
  await withServer({ qrSigningSecret: '' }, async (base) => {
    const res = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'x', venueId: 'V1' }),
    });
    assert.equal(res.status, 503);
  });

  const secret = 'qr_test_secret_v148';
  const validToken = mintGateQrToken('PROP-VIZAG-01', Date.now(), secret, 60_000);
  await withServer({ qrSigningSecret: secret }, async (base) => {
    const badVenue = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: validToken, venueId: 'PROP-OTHER' }),
    });
    assert.equal(badVenue.status, 401);

    const ok = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: validToken, venueId: 'PROP-VIZAG-01' }),
    });
    assert.equal(ok.status, 200);
    const json = (await ok.json()) as { valid: boolean };
    assert.equal(json.valid, true);

    // P1-06: null JSON body & numeric venueId MUST return 400 (never 500!)
    const nullBody = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'null',
    });
    assert.equal(nullBody.status, 400);
    const numVenue = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: validToken, venueId: 12345 }),
    });
    assert.equal(numVenue.status, 400);
  });
});

test('[S-06] V14.11: POST /api/qr/mint requires auth (401/503), mints verifiable token (200), and 413 sends Connection: close', async () => {
  await withServer({ internalApiToken: 'tok_mint', qrSigningSecret: 'qr_mint_sec' }, async (base) => {
    const unauth = await fetch(`${base}/api/qr/mint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ venueId: 'vizag.hall.01' }),
    });
    assert.equal(unauth.status, 401);

    const minted = await fetch(`${base}/api/qr/mint`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok_mint',
        'x-tenant-id': '11111111-1111-4111-8111-111111111111',
      },
      body: JSON.stringify({ venueId: 'vizag.hall.01', ttlMs: 60_000 }),
    });
    assert.equal(minted.status, 200);
    const { token } = (await minted.json()) as { token: string };

    const verified = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, venueId: 'vizag.hall.01' }),
    });
    assert.equal(verified.status, 200);

    // F-01: Oversized >1 MB body MUST return 413 with Connection: close (never wedge keep-alive)
    const big = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(1024 * 1024 + 512),
    });
    assert.equal(big.status, 413);
    assert.equal(big.headers.get('connection')?.toLowerCase(), 'close');
  });
});
