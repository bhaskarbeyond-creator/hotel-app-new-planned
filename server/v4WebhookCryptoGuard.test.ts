import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WebhookCryptoGuardError,
  assertWebhookTimestampFresh,
  computeRawWebhookHmacHex,
  verifyRawWebhookSignature,
} from './v4WebhookCryptoGuard';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');
const TEST_SECRET = 'whsec_pack_w26_test_signing_key_9876543210';

test('[PACK-W26-01] Valid raw-byte HMAC-SHA256 passes; whitespace tampering, non-Buffer JSON, forged, and mismatched-length signatures fail with 401', () => {
  const exactRawPayload = Buffer.from('{"event":"payout.processed","amountPaise":150000}', 'utf8');
  const expectedSigHex = computeRawWebhookHmacHex(exactRawPayload, TEST_SECRET);

  // Raw hex signature succeeds
  const validRawHex = verifyRawWebhookSignature({
    rawBody: exactRawPayload,
    signatureHeader: expectedSigHex,
    secret: TEST_SECRET,
  });
  assert.equal(validRawHex.ok, true);
  assert.equal(validRawHex.status, 200);
  assert.equal(validRawHex.code, 'SIGNATURE_VALID');

  // Prefixed sha256= signature succeeds
  const validPrefixed = verifyRawWebhookSignature({
    rawBody: exactRawPayload,
    signatureHeader: `sha256=${expectedSigHex}`,
    secret: TEST_SECRET,
  });
  assert.equal(validPrefixed.ok, true);
  assert.equal(validPrefixed.status, 200);

  // JSON-equivalent payload with added whitespace MUST fail (strictly raw-byte verified)
  const reserializedWhitespaceBody = Buffer.from(
    JSON.stringify(JSON.parse(exactRawPayload.toString('utf8')), null, 2),
    'utf8'
  );
  const whitespaceTamper = verifyRawWebhookSignature({
    rawBody: reserializedWhitespaceBody,
    signatureHeader: expectedSigHex,
    secret: TEST_SECRET,
  });
  assert.equal(whitespaceTamper.ok, false);
  assert.equal(whitespaceTamper.status, 401);
  assert.equal(whitespaceTamper.code, 'INVALID_WEBHOOK_SIGNATURE');

  // Forged 64-hex signature fails 401
  const forgedHex = `${expectedSigHex[0] === '0' ? 'f' : '0'}${expectedSigHex.slice(1)}`;
  const forgedRes = verifyRawWebhookSignature({
    rawBody: exactRawPayload,
    signatureHeader: forgedHex,
    secret: TEST_SECRET,
  });
  assert.equal(forgedRes.ok, false);
  assert.equal(forgedRes.status, 401);

  // Missing, non-hex, and length-mismatched signatures fail 401
  for (const badSig of [undefined, null, '', 'abc', expectedSigHex.slice(0, 62), `${expectedSigHex}00`, ['sha256=a']]) {
    const res = verifyRawWebhookSignature({
      rawBody: exactRawPayload,
      signatureHeader: badSig,
      secret: TEST_SECRET,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);
    assert.equal(res.code, 'INVALID_WEBHOOK_SIGNATURE');
  }

  // Non-Buffer object fails closed 401 (blocks accidental JSON object hashing)
  const nonBufferRes = verifyRawWebhookSignature({
    rawBody: { event: 'payout.processed' } as unknown as Buffer,
    signatureHeader: expectedSigHex,
    secret: TEST_SECRET,
  });
  assert.equal(nonBufferRes.ok, false);
  assert.equal(nonBufferRes.status, 401);
});

test('[PACK-W26-02] Missing, blank, or placeholder secret fails closed with 503 WEBHOOK_SECRET_NOT_CONFIGURED', () => {
  const rawBody = Buffer.from('{"ok":true}', 'utf8');
  const badSecrets = [
    undefined,
    null,
    '',
    '   ',
    'changeme',
    'placeholder',
    '<WEBHOOK_SECRET>',
    '${RAZORPAY_WEBHOOK_SECRET}',
    'YOUR_SECRET_HERE',
    'dummy_secret',
  ];

  for (const secret of badSecrets) {
    const res = verifyRawWebhookSignature({
      rawBody,
      signatureHeader: '0'.repeat(64),
      secret,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 503);
    assert.equal(res.code, 'WEBHOOK_SECRET_NOT_CONFIGURED');
    if (typeof secret === 'string' && secret.trim()) {
      assert.equal(JSON.stringify(res).includes(secret.trim()), false);
    }
  }
});

test('[PACK-W26-03] Anti-replay timestamp window accepts in-window timestamps and rejects stale/future/invalid values', () => {
  const nowMs = 1_750_000_000_000; // 1,750,000,000 sec
  const nowSec = nowMs / 1000;

  assert.equal(assertWebhookTimestampFresh({ timestampSec: nowSec, nowMs, maxSkewSec: 300 }), nowSec);
  assert.equal(assertWebhookTimestampFresh({ timestampSec: String(nowSec - 300), nowMs, maxSkewSec: 300 }), nowSec - 300);
  assert.equal(assertWebhookTimestampFresh({ timestampSec: nowSec + 300, nowMs, maxSkewSec: 300 }), nowSec + 300);

  const outOfWindowInputs: Array<number | string> = [
    nowSec - 301,
    nowSec + 301,
    0,
    -100,
    Number.NaN,
    'not-a-timestamp',
    '',
  ];

  for (const badTs of outOfWindowInputs) {
    assert.throws(
      () => assertWebhookTimestampFresh({ timestampSec: badTs, nowMs, maxSkewSec: 300 }),
      (err: unknown) =>
        err instanceof WebhookCryptoGuardError &&
        err.status === 401 &&
        err.code === 'WEBHOOK_TIMESTAMP_OUT_OF_WINDOW',
      `Expected 401 WEBHOOK_TIMESTAMP_OUT_OF_WINDOW for timestamp ${String(badTs)}`
    );
  }

  // Hygiene check
  const srcPath = path.join(WORKSPACE_ROOT, 'server', 'v4WebhookCryptoGuard.ts');
  const src = readFileSync(srcPath, 'utf8');
  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(/vizag\s+pilot/i.test(src), false);
  assert.equal(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/.test(src), false);
});
