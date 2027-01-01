import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  WebhookDeliveryGuardError,
  buildWebhookSignatureHeader,
  claimOutboxForDelivery,
  computeRetryBackoffMs,
  createOutboxEntry,
  recordDeliveryAttemptOutcome,
  validateWebhookDestinationUrl,
  verifyWebhookSignatureHeader,
} from './v4WebhookDeliveryLedger';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4WebhookDeliveryLedger.ts');

function makeRuntimeTestSecret(): string {
  return crypto.randomBytes(24).toString('hex');
}

test('[V4-WHK-01] Happy-path PENDING -> IN_FLIGHT -> DELIVERED transition updates ledger cleanly', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  assert.equal(/\bMath\.random\s*\(/.test(src), false, 'Math.random() must not be used in core planner');

  const t0 = 1_767_225_600_000;
  const entry = createOutboxEntry({
    deliveryId: 'wh-deliv-001',
    tenantId: 'tenant-hyd-hotel-01',
    subscriberRole: 'BUYER',
    destinationUrl: 'https://hooks.partnerhotel.example.in/v4/atithiops',
    eventType: 'shift.completed',
    payloadJson: JSON.stringify({ shiftId: 's-1', workerFeePaise: '0' }),
    nowMs: t0,
  });

  assert.equal(entry.status, 'PENDING');
  const claimed = claimOutboxForDelivery(entry, t0);
  assert.equal(claimed.status, 'IN_FLIGHT');
  assert.equal(claimed.attemptCount, 1);

  const { entry: delivered, safeLog } = recordDeliveryAttemptOutcome(claimed, {
    nowMs: t0 + 120,
    succeeded: true,
    httpStatus: 202,
  });
  assert.equal(delivered.status, 'DELIVERED');
  assert.equal(delivered.deliveredAtMs, t0 + 120);
  assert.equal(safeLog.httpStatus, 202);
  assert.equal(safeLog.errorRedacted, null);
});

test('[V4-WHK-02] Deterministic exponential retry backoff progression with explicit deterministic jitter', () => {
  assert.equal(computeRetryBackoffMs(1, { baseDelayMs: 1000, maxDelayMs: 60_000, jitterMs: 0 }), 1000);
  assert.equal(computeRetryBackoffMs(2, { baseDelayMs: 1000, maxDelayMs: 60_000, jitterMs: 150 }), 2150);
  assert.equal(computeRetryBackoffMs(3, { baseDelayMs: 1000, maxDelayMs: 60_000, jitterMs: 250 }), 4250);
  assert.equal(computeRetryBackoffMs(10, { baseDelayMs: 1000, maxDelayMs: 30_000, jitterMs: 5000 }), 30_000);

  let cur = createOutboxEntry({
    deliveryId: 'wh-retry-002',
    tenantId: 'tenant-hyd-hotel-01',
    subscriberRole: 'AGENCY',
    destinationUrl: 'https://erp.hospitality.example.in/webhooks',
    eventType: 'payout.settled',
    payloadJson: '{"batch":"b-1"}',
    nowMs: 100_000,
    maxAttempts: 4,
  });

  cur = claimOutboxForDelivery(cur, 100_000);
  const res1 = recordDeliveryAttemptOutcome(cur, {
    nowMs: 100_100,
    succeeded: false,
    httpStatus: 503,
    rawErrorDetail: 'Upstream 503',
    backoff: { baseDelayMs: 1000, maxDelayMs: 60_000, jitterMs: 100 },
  });
  assert.equal(res1.entry.status, 'RETRY_SCHEDULED');
  assert.equal(res1.entry.nextAttemptAtMs, 101_200);

  // Claiming before nextAttemptAtMs must fail
  assert.throws(() => claimOutboxForDelivery(res1.entry, 101_000), WebhookDeliveryGuardError);

  cur = claimOutboxForDelivery(res1.entry, 101_200);
  const res2 = recordDeliveryAttemptOutcome(cur, {
    nowMs: 101_300,
    succeeded: false,
    httpStatus: 502,
    backoff: { baseDelayMs: 1000, maxDelayMs: 60_000, jitterMs: 100 },
  });
  assert.equal(res2.entry.nextAttemptAtMs, 103_400); // 2000 + 100 = 2100ms
});

test('[V4-WHK-03] Transitions to DEAD_LETTER cleanly when maxAttempts is exhausted', () => {
  let cur = createOutboxEntry({
    deliveryId: 'wh-dlq-003',
    tenantId: 'tenant-hyd-hotel-01',
    subscriberRole: 'ADMIN',
    destinationUrl: 'https://audit.example.in/sink',
    eventType: 'compliance.expired',
    payloadJson: '{"ok":false}',
    nowMs: 1000,
    maxAttempts: 2,
  });

  cur = claimOutboxForDelivery(cur, 1000);
  cur = recordDeliveryAttemptOutcome(cur, { nowMs: 1100, succeeded: false, httpStatus: 500 }).entry;
  assert.equal(cur.status, 'RETRY_SCHEDULED');

  cur = claimOutboxForDelivery(cur, cur.nextAttemptAtMs);
  const terminal = recordDeliveryAttemptOutcome(cur, { nowMs: 5000, succeeded: false, httpStatus: 500 });
  assert.equal(terminal.entry.status, 'DEAD_LETTER');
  assert.equal(terminal.entry.attemptCount, 2);

  // Dead-letter is terminal
  assert.throws(() => claimOutboxForDelivery(terminal.entry, 999_999), WebhookDeliveryGuardError);
});

test('[V4-WHK-04] SSRF firewall blocks localhost, RFC1918, cloud metadata, IPv6 loopback/ULA/link-local, and plain HTTP', () => {
  const blockedUrls = [
    'http://hooks.partner.example.in/insecure',
    'https://localhost/webhook',
    'https://sub.localhost/webhook',
    'https://127.0.0.1/webhook',
    'https://10.20.30.40/webhook',
    'https://172.16.5.4/webhook',
    'https://192.168.1.50/webhook',
    'https://169.254.169.254/latest/meta-data',
    'https://metadata.google.internal/computeMetadata/v1',
    'https://0.0.0.0/hook',
    'https://[::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[fc00::1]/hook',
    'https://[fe80::1]/hook',
  ];

  for (const url of blockedUrls) {
    const check = validateWebhookDestinationUrl(url);
    assert.equal(check.ok, false, `Expected SSRF firewall to block ${url}`);
    if (!check.ok) {
      assert.equal(check.code, 'SSRF_BLOCKED_DESTINATION');
    }
  }
});

test('[V4-WHK-05] Rejects URL-embedded credentials, control characters, and non-4-role actors (SYSTEM/OPERATOR)', () => {
  const credsCheck = validateWebhookDestinationUrl('https://user:pass@hooks.example.in/v1');
  assert.equal(credsCheck.ok, false);

  const ctrlCheck = validateWebhookDestinationUrl('https://hooks.example.in/v1\nX-Injected: 1');
  assert.equal(ctrlCheck.ok, false);

  assert.throws(
    () =>
      createOutboxEntry({
        deliveryId: 'wh-bad-role',
        tenantId: 'tenant-hyd-hotel-01',
        subscriberRole: 'SYSTEM',
        destinationUrl: 'https://hooks.example.in/v1',
        eventType: 'shift.started',
        payloadJson: '{}',
        nowMs: 1000,
      }),
    (err: unknown) => err instanceof WebhookDeliveryGuardError && err.code === 'FORBIDDEN_ROLE'
  );
});

test('[V4-WHK-06] HMAC-SHA256 t=<unix>,v1=<hex> signature build and timingSafeEqual verification roundtrip succeeds', () => {
  const secret = makeRuntimeTestSecret();
  const body = JSON.stringify({ event: 'payout.settled', paise: '150000' });
  const ts = 1_767_225_600;

  const header = buildWebhookSignatureHeader(body, secret, ts);
  assert.match(header, /^t=\d+,v1=[0-9a-f]{64}$/);

  const verified = verifyWebhookSignatureHeader(body, header, secret, {
    nowSec: ts + 120,
    toleranceSec: 300,
  });
  assert.deepEqual(verified, { ok: true, timestampSec: ts });
});

test('[V4-WHK-07] Fails HMAC verification cleanly on tampered body or wrong signing secret', () => {
  const secret = makeRuntimeTestSecret();
  const wrongSecret = makeRuntimeTestSecret();
  const body = JSON.stringify({ amountPaise: '50000' });
  const ts = 1_767_225_600;
  const header = buildWebhookSignatureHeader(body, secret, ts);

  const tamperedBody = verifyWebhookSignatureHeader(
    JSON.stringify({ amountPaise: '99999' }),
    header,
    secret,
    { nowSec: ts + 10 }
  );
  assert.equal(tamperedBody.ok, false);
  if (!tamperedBody.ok) assert.equal(tamperedBody.code, 'SIGNATURE_INVALID');

  const badSecret = verifyWebhookSignatureHeader(body, header, wrongSecret, { nowSec: ts + 10 });
  assert.equal(badSecret.ok, false);
  if (!badSecret.ok) assert.equal(badSecret.code, 'SIGNATURE_INVALID');
});

test('[V4-WHK-08] Rejects expired or skewed webhook signatures outside 300s replay tolerance window', () => {
  const secret = makeRuntimeTestSecret();
  const body = '{"ok":true}';
  const ts = 1_767_225_600;
  const header = buildWebhookSignatureHeader(body, secret, ts);

  const stale = verifyWebhookSignatureHeader(body, header, secret, {
    nowSec: ts + 301,
    toleranceSec: 300,
  });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.code, 'SIGNATURE_EXPIRED');

  const tooFarFuture = verifyWebhookSignatureHeader(body, header, secret, {
    nowSec: ts - 305,
    toleranceSec: 300,
  });
  assert.equal(tooFarFuture.ok, false);
  if (!tooFarFuture.ok) assert.equal(tooFarFuture.code, 'SIGNATURE_EXPIRED');
});

test('[V4-WHK-09] Rejects illegal state transitions (e.g., PENDING -> DELIVERED directly or DELIVERED replay)', () => {
  const pending = createOutboxEntry({
    deliveryId: 'wh-state-09',
    tenantId: 'tenant-hyd-hotel-01',
    subscriberRole: 'WORKER',
    destinationUrl: 'https://hooks.example.in/worker',
    eventType: 'attendance.verified',
    payloadJson: '{}',
    nowMs: 1000,
  });

  // Skipping IN_FLIGHT
  assert.throws(
    () => recordDeliveryAttemptOutcome(pending, { nowMs: 1100, succeeded: true }),
    (err: unknown) => err instanceof WebhookDeliveryGuardError && err.code === 'INVALID_STATE_TRANSITION'
  );

  const delivered = recordDeliveryAttemptOutcome(claimOutboxForDelivery(pending, 1000), {
    nowMs: 1100,
    succeeded: true,
  }).entry;

  assert.throws(
    () => claimOutboxForDelivery(delivered, 2000),
    (err: unknown) => err instanceof WebhookDeliveryGuardError && err.code === 'INVALID_STATE_TRANSITION'
  );
});

test('[V4-WHK-10] Scrubs signing secrets, Bearer headers, signatures, and credentials from delivery error logs', () => {
  const secret = makeRuntimeTestSecret();
  const inFlight = claimOutboxForDelivery(
    createOutboxEntry({
      deliveryId: 'wh-scrub-10',
      tenantId: 'tenant-hyd-hotel-01',
      subscriberRole: 'BUYER',
      destinationUrl: 'https://hooks.example.in/v4',
      eventType: 'invoice.issued',
      payloadJson: '{}',
      nowMs: 1000,
    }),
    1000
  );

  const result = recordDeliveryAttemptOutcome(inFlight, {
    nowMs: 1200,
    succeeded: false,
    httpStatus: 500,
    signingSecret: secret,
    rawErrorDetail: `Post https://apiuser:apipass@hooks.example.in failed with Bearer demoTokenVal999 v1=abc123def secret=${secret}`,
  });

  const redacted = result.safeLog.errorRedacted ?? '';
  assert.equal(redacted.includes(secret), false);
  assert.equal(redacted.includes('apipass'), false);
  assert.equal(redacted.includes('demoTokenVal999'), false);
  assert.equal(redacted.includes('abc123def'), false);
  assert.match(redacted, /\[REDACTED/);
});

// ---- Audit wave 2 regression tests (R-numbered) ----
function r2FreshClaimedEntry() {
  return claimOutboxForDelivery(
    createOutboxEntry({
      deliveryId: 'dlv-r2-0001',
      tenantId: 'tenant-r2-01',
      subscriberRole: 'BUYER',
      destinationUrl: 'https://hooks.example.com/in',
      eventType: 'booking.created',
      payloadJson: '{}',
      nowMs: 1000,
    }),
    1000,
  );
}

test('R1. Trailing-dot FQDN forms of localhost and internal hosts are blocked', () => {
  for (const url of ['https://localhost./hook', 'https://api.localhost./x', 'https://metadata.google.internal./x']) {
    assert.equal(validateWebhookDestinationUrl(url).ok, false, url);
  }
});

test('R2. NAT64-embedded IPv4 (64:ff9b::/96) targeting loopback or metadata is blocked', () => {
  for (const url of ['https://[64:ff9b::7f00:1]/h', 'https://[64:ff9b::a9fe:a9fe]/h']) {
    assert.equal(validateWebhookDestinationUrl(url).ok, false, url);
  }
});

test('R3. A success outcome with a non-2xx HTTP status is rejected instead of recorded as DELIVERED', () => {
  assert.throws(
    () => recordDeliveryAttemptOutcome(r2FreshClaimedEntry(), { nowMs: 2000, succeeded: true, httpStatus: 500 }),
    (e: unknown) => e instanceof WebhookDeliveryGuardError && e.code === 'INVALID_INPUT',
  );
});

test('R4. A success with no HTTP status records null, not a fabricated 200', () => {
  const { entry } = recordDeliveryAttemptOutcome(r2FreshClaimedEntry(), { nowMs: 2000, succeeded: true });
  assert.equal(entry.status, 'DELIVERED');
  assert.equal(entry.lastHttpStatus, null);
});

test('R5. Prototype-chain status values fail as INVALID_STATE_TRANSITION, not a TypeError', () => {
  const bogus = { ...r2FreshClaimedEntry(), status: 'constructor' as any };
  assert.throws(
    () => claimOutboxForDelivery(bogus, 1000),
    (e: unknown) => e instanceof WebhookDeliveryGuardError && e.code === 'INVALID_STATE_TRANSITION',
  );
});
