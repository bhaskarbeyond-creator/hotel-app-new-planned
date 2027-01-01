import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_REPLAY_WINDOW_SEC,
  WebhookCryptoConfigError,
  buildWebhookRetrySchedule,
  computeDeterministicBackoff,
  evaluateWebhookDeliveryTransition,
  signTimestampedWebhookPayload,
  verifyTimestampedWebhookSignature,
} from './v4WebhookRetryPolicy';

const VALID_WEBHOOK_SECRET = 'whsec_prod_atithiops_0123456789abcdef_987654';
const SAMPLE_BODY = JSON.stringify({
  eventId: 'evt_rzpx_990011',
  type: 'payout.processed',
  amountPaise: '125000',
});

test('01. Deterministic exponential backoff with SHA-256-seeded jitter stays within exact bounds and caps at maxDelayMs', () => {
  const policy = {
    baseDelayMs: 5_000,
    multiplier: 2,
    maxDelayMs: 40_000,
    jitterRatio: 0.25,
    maxAttempts: 6,
  };

  const b1a = computeDeterministicBackoff({ attempt: 1, seedKey: 'deliv-001' }, policy);
  const b1b = computeDeterministicBackoff({ attempt: 1, seedKey: 'deliv-001' }, policy);
  const b1Other = computeDeterministicBackoff({ attempt: 1, seedKey: 'deliv-002' }, policy);

  // Determinism: identical seed + attempt => byte-identical delay
  assert.deepEqual(b1a, b1b);
  assert.equal(b1a.cappedBaseMs, 5_000);
  assert.equal(b1a.jitterMinMs, 3_750);
  assert.equal(b1a.jitterMaxMs, 6_250);
  assert.equal(b1a.delayMs >= b1a.jitterMinMs && b1a.delayMs <= b1a.jitterMaxMs, true);

  // Different seeds spread across the jitter window
  assert.equal(
    b1Other.delayMs >= b1Other.jitterMinMs && b1Other.delayMs <= b1Other.jitterMaxMs,
    true
  );

  // Check cap at attempt 5 (5000 * 2^4 = 80_000 -> capped to 40_000)
  const b5 = computeDeterministicBackoff({ attempt: 5, seedKey: 'deliv-001' }, policy);
  assert.equal(b5.rawExponentialMs, 80_000);
  assert.equal(b5.cappedBaseMs, 40_000);
  assert.equal(b5.jitterMinMs, 30_000);
  assert.equal(b5.jitterMaxMs, 40_000);
  assert.equal(b5.delayMs >= 30_000 && b5.delayMs <= 40_000, true);
});

test('02. Retry schedule transitions cleanly to DEAD_LETTER at maxAttempts and immediately on permanent 4xx', () => {
  const startMs = Date.UTC(2026, 11, 31, 12, 0, 0);
  const schedule = buildWebhookRetrySchedule('dlv-schedule-02', startMs, {
    baseDelayMs: 1_000,
    multiplier: 2,
    maxDelayMs: 10_000,
    jitterRatio: 0.2,
    maxAttempts: 4,
  });

  assert.equal(schedule.length, 4);
  assert.equal(schedule[0].nextState, 'RETRY_SCHEDULED');
  assert.equal(schedule[1].nextState, 'RETRY_SCHEDULED');
  assert.equal(schedule[2].nextState, 'RETRY_SCHEDULED');
  assert.equal(schedule[3].nextState, 'DEAD_LETTER');
  if (schedule[3].nextState === 'DEAD_LETTER') {
    assert.equal(schedule[3].reason, 'MAX_ATTEMPTS_EXCEEDED');
    assert.equal(schedule[3].nextRetryAtMs, null);
  }

  // Permanent 4xx moves directly to DEAD_LETTER on attempt 1
  const perm4xx = evaluateWebhookDeliveryTransition(
    { attempt: 1, seedKey: 'dlv-perm-422', httpStatus: 422, nowMs: startMs },
    { maxAttempts: 5 }
  );
  assert.equal(perm4xx.nextState, 'DEAD_LETTER');
  if (perm4xx.nextState === 'DEAD_LETTER') {
    assert.equal(perm4xx.reason, 'PERMANENT_CLIENT_ERROR');
  }

  // Transient 429 / 503 stays RETRY_SCHEDULED while below maxAttempts
  const transient429 = evaluateWebhookDeliveryTransition(
    { attempt: 1, seedKey: 'dlv-429', httpStatus: 429, nowMs: startMs },
    { maxAttempts: 5 }
  );
  assert.equal(transient429.nextState, 'RETRY_SCHEDULED');
});

test('03. Timestamped HMAC-SHA256 (t=...,v1=...) verifies validly within 300s replay window and rejects expired/future timestamps', () => {
  const issuedAtSec = 1_767_200_000;
  const signed = signTimestampedWebhookPayload({
    rawBody: SAMPLE_BODY,
    secret: VALID_WEBHOOK_SECRET,
    timestampSec: issuedAtSec,
  });

  assert.match(signed.signatureHeader, /^t=1767200000,v1=[0-9a-f]{64}$/);

  // Exact boundary (300s old) -> accepted
  const atBoundary = verifyTimestampedWebhookSignature({
    rawBody: SAMPLE_BODY,
    signatureHeader: signed.signatureHeader,
    secret: VALID_WEBHOOK_SECRET,
    nowSec: issuedAtSec + DEFAULT_REPLAY_WINDOW_SEC,
  });
  assert.equal(atBoundary.ok, true);
  if (atBoundary.ok) {
    assert.equal(atBoundary.status, 200);
    assert.equal(atBoundary.timestampSec, issuedAtSec);
    assert.equal(atBoundary.ageSec, 300);
  }

  // Replay window exceeded (301s old) -> 401 SIGNATURE_EXPIRED
  const expired = verifyTimestampedWebhookSignature({
    rawBody: SAMPLE_BODY,
    signatureHeader: signed.signatureHeader,
    secret: VALID_WEBHOOK_SECRET,
    nowSec: issuedAtSec + DEFAULT_REPLAY_WINDOW_SEC + 1,
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) {
    assert.equal(expired.status, 401);
    assert.equal(expired.code, 'SIGNATURE_EXPIRED');
  }

  // Future timestamp exceeding skew -> 401 SIGNATURE_FUTURE_TIMESTAMP
  const futureSkew = verifyTimestampedWebhookSignature({
    rawBody: SAMPLE_BODY,
    signatureHeader: signed.signatureHeader,
    secret: VALID_WEBHOOK_SECRET,
    nowSec: issuedAtSec - 120,
  });
  assert.equal(futureSkew.ok, false);
  if (!futureSkew.ok) {
    assert.equal(futureSkew.status, 401);
    assert.equal(futureSkew.code, 'SIGNATURE_FUTURE_TIMESTAMP');
  }
});

test('04. Detects tampered body, tampered timestamp, wrong-length/forged v1 signature, and malformed headers', () => {
  const issuedAtSec = 1_767_200_000;
  const signed = signTimestampedWebhookPayload({
    rawBody: SAMPLE_BODY,
    secret: VALID_WEBHOOK_SECRET,
    timestampSec: issuedAtSec,
  });

  // 1. Tampered payload
  const tamperedBody = verifyTimestampedWebhookSignature({
    rawBody: SAMPLE_BODY.replace('125000', '999999'),
    signatureHeader: signed.signatureHeader,
    secret: VALID_WEBHOOK_SECRET,
    nowSec: issuedAtSec + 5,
  });
  assert.equal(tamperedBody.ok, false);
  if (!tamperedBody.ok) {
    assert.equal(tamperedBody.status, 401);
    assert.equal(tamperedBody.code, 'SIGNATURE_MISMATCH');
  }

  // 2. Tampered timestamp with original v1
  const tamperedTimestamp = verifyTimestampedWebhookSignature({
    rawBody: SAMPLE_BODY,
    signatureHeader: `t=${issuedAtSec + 1},v1=${signed.signatureHex}`,
    secret: VALID_WEBHOOK_SECRET,
    nowSec: issuedAtSec + 5,
  });
  assert.equal(tamperedTimestamp.ok, false);
  if (!tamperedTimestamp.ok) {
    assert.equal(tamperedTimestamp.status, 401);
    assert.equal(tamperedTimestamp.code, 'SIGNATURE_MISMATCH');
  }

  // 3. Single-nibble flipped v1 digest (same byte length, exercised through crypto.timingSafeEqual)
  const lastChar = signed.signatureHex.endsWith('0') ? '1' : '0';
  const flippedHex = signed.signatureHex.slice(0, -1) + lastChar;
  const forgedDigest = verifyTimestampedWebhookSignature({
    rawBody: SAMPLE_BODY,
    signatureHeader: `t=${issuedAtSec},v1=${flippedHex}`,
    secret: VALID_WEBHOOK_SECRET,
    nowSec: issuedAtSec + 5,
  });
  assert.equal(forgedDigest.ok, false);
  if (!forgedDigest.ok) {
    assert.equal(forgedDigest.status, 401);
    assert.equal(forgedDigest.code, 'SIGNATURE_MISMATCH');
  }

  // 4. Truncated v1 / duplicate headers / CRLF rejected safely
  for (const badHeader of [
    `t=${issuedAtSec},v1=deadbeef`,
    [`t=${issuedAtSec},v1=${signed.signatureHex}`],
    `t=${issuedAtSec}\r\n,v1=${signed.signatureHex}`,
    undefined,
  ]) {
    const badFormat = verifyTimestampedWebhookSignature({
      rawBody: SAMPLE_BODY,
      signatureHeader: badHeader,
      secret: VALID_WEBHOOK_SECRET,
      nowSec: issuedAtSec + 5,
    });
    assert.equal(badFormat.ok, false);
    if (!badFormat.ok) {
      assert.equal(badFormat.status, 401);
      assert.equal(badFormat.code, 'INVALID_SIGNATURE_FORMAT');
    }
  }
});

test('05. Fails closed on missing, placeholder, or <32-byte weak secrets with zero secret or expected digest leakage', () => {
  const issuedAtSec = 1_767_200_000;
  const signed = signTimestampedWebhookPayload({
    rawBody: SAMPLE_BODY,
    secret: VALID_WEBHOOK_SECRET,
    timestampSec: issuedAtSec,
  });

  for (const badSecret of [undefined, '', '   ', 'changeme', 'short_secret_31_bytes_123456789', 'a'.repeat(40)]) {
    const expectedCode =
      !badSecret || !badSecret.trim() ? 'WEBHOOK_SECRET_MISSING' : 'WEBHOOK_SECRET_WEAK';

    assert.throws(
      () =>
        signTimestampedWebhookPayload({
          rawBody: SAMPLE_BODY,
          secret: badSecret,
          timestampSec: issuedAtSec,
        }),
      (err: unknown) => {
        assert.equal(err instanceof WebhookCryptoConfigError, true);
        if (badSecret && badSecret.trim()) {
          assert.equal((err as Error).message.includes(badSecret.trim()), false);
        }
        return true;
      }
    );

    const res = verifyTimestampedWebhookSignature({
      rawBody: SAMPLE_BODY,
      signatureHeader: signed.signatureHeader,
      secret: badSecret,
      nowSec: issuedAtSec + 5,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 503);
      assert.equal(res.code, expectedCode);
      const serialized = JSON.stringify(res);
      if (badSecret && badSecret.trim()) {
        assert.equal(serialized.includes(badSecret.trim()), false);
      }
    }
  }

  // Verification mismatch output must NEVER leak secret or expected signature
  const mismatch = verifyTimestampedWebhookSignature({
    rawBody: SAMPLE_BODY,
    signatureHeader: `t=${issuedAtSec},v1=${'0'.repeat(64)}`,
    secret: VALID_WEBHOOK_SECRET,
    nowSec: issuedAtSec + 5,
  });
  const mismatchJson = JSON.stringify(mismatch);
  assert.equal(mismatchJson.includes(VALID_WEBHOOK_SECRET), false);
  assert.equal(mismatchJson.includes(signed.signatureHex), false);
});
