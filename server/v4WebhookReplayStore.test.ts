import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TenantWebhookReplayStore,
  WebhookReplayError,
  signWebhookCanonicalPayload,
} from './v4WebhookReplayStore.js';

const BASE_NOW_SEC = 1_735_689_600; // 2025-01-01T00:00:00Z
const TEST_SECRET_A = 'tenant-alpha-hmac-signing-key-fixture';
const TEST_SECRET_B = 'tenant-beta-hmac-signing-key-fixture';

describe('AtithiOps V4 — Tenant-Scoped Webhook Replay & Timestamp-Skew Store', () => {
  it('1. accepts valid HMAC-SHA256 webhook within ±300s default skew window (string & Buffer bodies) and rejects exact duplicate replay', () => {
    const nowMs = BASE_NOW_SEC * 1000;
    const store = new TenantWebhookReplayStore({ nowMs: () => nowMs });
    const rawBody = JSON.stringify({ event: 'payout.settled', amountPaise: '150000' });
    const signatureHex = signWebhookCanonicalPayload(BASE_NOW_SEC - 120, rawBody, TEST_SECRET_A);

    const first = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'evt_001',
      timestamp: BASE_NOW_SEC - 120,
      rawBody,
      signatureHex,
      secret: TEST_SECRET_A,
    });

    assert.equal(first.ok, true);
    if (first.ok) {
      assert.equal(first.tenantId, 'tenant-alpha');
      assert.equal(first.provider, 'razorpayx');
      assert.equal(first.deliveryId, 'evt_001');
      assert.equal(first.timestampSeconds, BASE_NOW_SEC - 120);
      assert.equal(first.expiresAtMs, nowMs + 600_000);
    }
    assert.equal(store.size, 1);

    const replay = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'evt_001',
      timestamp: String(BASE_NOW_SEC - 120),
      rawBody: Buffer.from(rawBody, 'utf8'),
      signatureHex,
      secret: TEST_SECRET_A,
    });

    assert.equal(replay.ok, false);
    if (!replay.ok) {
      assert.equal(replay.code, 'REPLAY_DETECTED');
    }
  });

  it('2. isolates replay state strictly across (tenantId, provider, deliveryId) tuples without delimiter collisions', () => {
    const store = new TenantWebhookReplayStore({ nowMs: () => BASE_NOW_SEC * 1000 });
    const rawBody = '{"status":"ok"}';
    const sigA = signWebhookCanonicalPayload(BASE_NOW_SEC, rawBody, TEST_SECRET_A);
    const sigB = signWebhookCanonicalPayload(BASE_NOW_SEC, rawBody, TEST_SECRET_B);

    // Same deliveryId across different tenants must succeed independently
    const resAlpha = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'cashfree',
      deliveryId: 'deliv_shared_1',
      timestamp: BASE_NOW_SEC,
      rawBody,
      signatureHex: sigA,
      secret: TEST_SECRET_A,
    });
    const resBeta = store.verifyAndConsume({
      tenantId: 'tenant-beta',
      provider: 'cashfree',
      deliveryId: 'deliv_shared_1',
      timestamp: BASE_NOW_SEC,
      rawBody,
      signatureHex: sigB,
      secret: TEST_SECRET_B,
    });
    assert.equal(resAlpha.ok, true);
    assert.equal(resBeta.ok, true);

    // Same tenantId & deliveryId across different providers must succeed
    const resOtherProvider = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'deliv_shared_1',
      timestamp: BASE_NOW_SEC,
      rawBody,
      signatureHex: sigA,
      secret: TEST_SECRET_A,
    });
    assert.equal(resOtherProvider.ok, true);

    // Adversarial delimiter collision test: ("a:b", "p", "c") vs ("a", "b:p", "c")
    const delim1 = store.verifyAndConsume({
      tenantId: 'a:b',
      provider: 'p',
      deliveryId: 'c',
      timestamp: BASE_NOW_SEC,
      rawBody,
      signatureHex: sigA,
      secret: TEST_SECRET_A,
    });
    const delim2 = store.verifyAndConsume({
      tenantId: 'a',
      provider: 'b:p',
      deliveryId: 'c',
      timestamp: BASE_NOW_SEC,
      rawBody,
      signatureHex: sigA,
      secret: TEST_SECRET_A,
    });
    assert.equal(delim1.ok, true);
    assert.equal(delim2.ok, true);
    assert.equal(store.size, 5);
  });

  it('3. fails closed on stale, future-dated, NaN, negative, float, empty, and missing timestamps', () => {
    const store = new TenantWebhookReplayStore({
      maxSkewSeconds: 300,
      nowMs: () => BASE_NOW_SEC * 1000,
    });
    const rawBody = '{"ping":true}';

    // Exact boundary +300s and -300s succeed; +301s and -301s fail
    for (const boundaryTs of [BASE_NOW_SEC - 300, BASE_NOW_SEC + 300]) {
      const ok = store.verifyAndConsume({
        tenantId: 'tenant-alpha',
        provider: 'stripe',
        deliveryId: `boundary_${boundaryTs}`,
        timestamp: boundaryTs,
        rawBody,
        signatureHex: signWebhookCanonicalPayload(boundaryTs, rawBody, TEST_SECRET_A),
        secret: TEST_SECRET_A,
      });
      assert.equal(ok.ok, true, `Boundary timestamp ${boundaryTs} should succeed`);
    }

    for (const skewedTs of [BASE_NOW_SEC - 301, BASE_NOW_SEC + 301]) {
      const sig = signWebhookCanonicalPayload(skewedTs, rawBody, TEST_SECRET_A);
      const res = store.verifyAndConsume({
        tenantId: 'tenant-alpha',
        provider: 'stripe',
        deliveryId: `skew_${skewedTs}`,
        timestamp: skewedTs,
        rawBody,
        signatureHex: sig,
        secret: TEST_SECRET_A,
      });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.code, 'TIMESTAMP_SKEW_EXCEEDED');
    }

    const invalidTimestamps: unknown[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -1,
      1735689600.5,
      '',
      '   ',
      '1735689600.5',
      '1e9',
      '01735689600',
      null,
      undefined,
    ];

    for (const badTs of invalidTimestamps) {
      const res = store.verifyAndConsume({
        tenantId: 'tenant-alpha',
        provider: 'stripe',
        deliveryId: 'bad_ts',
        timestamp: badTs as number,
        rawBody,
        signatureHex: 'a'.repeat(64),
        secret: TEST_SECRET_A,
      });
      assert.equal(res.ok, false, `Expected failure for timestamp ${String(badTs)}`);
      if (!res.ok) assert.equal(res.code, 'INVALID_TIMESTAMP');
    }
  });

  it('4. enforces strict hex/length validation and constant-time HMAC-SHA256 verification, rejecting tampered bodies & timestamps', () => {
    const store = new TenantWebhookReplayStore({ nowMs: () => BASE_NOW_SEC * 1000 });
    const rawBody = '{"workerId":"wrk_1","netPaise":"9007199254740993"}';
    const validSig = signWebhookCanonicalPayload(BASE_NOW_SEC, rawBody, TEST_SECRET_A);

    // Malformed signature formats
    const malformedSigs = [
      '',
      'abc',
      'g'.repeat(64),
      validSig.slice(0, 62),
      validSig + '00',
      `sha256=${validSig}`,
      ` ${validSig}`,
    ];
    for (const badSig of malformedSigs) {
      const res = store.verifyAndConsume({
        tenantId: 'tenant-alpha',
        provider: 'razorpayx',
        deliveryId: 'evt_malformed',
        timestamp: BASE_NOW_SEC,
        rawBody,
        signatureHex: badSig,
        secret: TEST_SECRET_A,
      });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.code, 'MALFORMED_SIGNATURE');
    }

    // Tampered body -> INVALID_SIGNATURE
    const tamperedBodyRes = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'evt_tamper',
      timestamp: BASE_NOW_SEC,
      rawBody: '{"workerId":"wrk_1","netPaise":"9007199254740999"}',
      signatureHex: validSig,
      secret: TEST_SECRET_A,
    });
    assert.equal(tamperedBodyRes.ok, false);
    if (!tamperedBodyRes.ok) assert.equal(tamperedBodyRes.code, 'INVALID_SIGNATURE');

    // Tampered timestamp with old signature -> INVALID_SIGNATURE
    const tamperedTsRes = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'evt_tamper',
      timestamp: BASE_NOW_SEC + 1,
      rawBody,
      signatureHex: validSig,
      secret: TEST_SECRET_A,
    });
    assert.equal(tamperedTsRes.ok, false);
    if (!tamperedTsRes.ok) assert.equal(tamperedTsRes.code, 'INVALID_SIGNATURE');

    // Critically: failed signature attempts must NOT poison legitimate deliveryId!
    const legitRes = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'evt_tamper',
      timestamp: BASE_NOW_SEC,
      rawBody,
      signatureHex: validSig,
      secret: TEST_SECRET_A,
    });
    assert.equal(legitRes.ok, true);
  });

  it('5. enforces bounded maxEntries capacity with deterministic oldest-entry eviction', () => {
    let clockMs = BASE_NOW_SEC * 1000;
    const store = new TenantWebhookReplayStore({
      maxEntries: 3,
      ttlMs: 600_000,
      nowMs: () => clockMs,
    });
    const rawBody = '{"seq":true}';

    for (let i = 1; i <= 5; i += 1) {
      const ts = BASE_NOW_SEC + i;
      const res = store.verifyAndConsume({
        tenantId: 'tenant-alpha',
        provider: 'razorpayx',
        deliveryId: `evt_${i}`,
        timestamp: ts,
        rawBody,
        signatureHex: signWebhookCanonicalPayload(ts, rawBody, TEST_SECRET_A),
        secret: TEST_SECRET_A,
      });
      assert.equal(res.ok, true);
      assert.ok(store.size <= 3, `Store size ${store.size} exceeded maxEntries 3`);
    }

    // Oldest entries (evt_1, evt_2) evicted; newest (evt_3, evt_4, evt_5) retained
    assert.equal(store.size, 3);
    assert.equal(store.has('tenant-alpha', 'razorpayx', 'evt_1'), false);
    assert.equal(store.has('tenant-alpha', 'razorpayx', 'evt_2'), false);
    assert.equal(store.has('tenant-alpha', 'razorpayx', 'evt_3'), true);
    assert.equal(store.has('tenant-alpha', 'razorpayx', 'evt_4'), true);
    assert.equal(store.has('tenant-alpha', 'razorpayx', 'evt_5'), true);
  });

  it('6. deterministically evicts expired TTL entries before bounded capacity check and allows post-TTL reuse', () => {
    let clockMs = BASE_NOW_SEC * 1000;
    const store = new TenantWebhookReplayStore({
      maxSkewSeconds: 300,
      maxEntries: 2,
      ttlMs: 10_000,
      nowMs: () => clockMs,
    });
    const rawBody = '{"ttl":"check"}';

    const r1 = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'evt_ttl_1',
      timestamp: BASE_NOW_SEC,
      rawBody,
      signatureHex: signWebhookCanonicalPayload(BASE_NOW_SEC, rawBody, TEST_SECRET_A),
      secret: TEST_SECRET_A,
    });
    assert.equal(r1.ok, true);

    clockMs += 5_000;
    const r2 = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'evt_ttl_2',
      timestamp: BASE_NOW_SEC + 5,
      rawBody,
      signatureHex: signWebhookCanonicalPayload(BASE_NOW_SEC + 5, rawBody, TEST_SECRET_A),
      secret: TEST_SECRET_A,
    });
    assert.equal(r2.ok, true);
    assert.equal(store.size, 2);

    // Advance clock past evt_ttl_1 expiry (at +10_000ms) but before evt_ttl_2 expiry (at +15_000ms)
    clockMs += 5_000;
    assert.equal(store.has('tenant-alpha', 'razorpayx', 'evt_ttl_1'), false);
    assert.equal(store.has('tenant-alpha', 'razorpayx', 'evt_ttl_2'), true);
    assert.equal(store.size, 1);

    // Inserting evt_ttl_3 must NOT evict evt_ttl_2 because evt_ttl_1 was pruned
    const r3 = store.verifyAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'evt_ttl_3',
      timestamp: BASE_NOW_SEC + 10,
      rawBody,
      signatureHex: signWebhookCanonicalPayload(BASE_NOW_SEC + 10, rawBody, TEST_SECRET_A),
      secret: TEST_SECRET_A,
    });
    assert.equal(r3.ok, true);
    assert.equal(store.has('tenant-alpha', 'razorpayx', 'evt_ttl_2'), true);
    assert.equal(store.has('tenant-alpha', 'razorpayx', 'evt_ttl_3'), true);
  });

  it('7. fails closed on missing/untrimmed identifiers, empty secrets, invalid constructor options, and throws WebhookReplayError from assertValidAndConsume', () => {
    assert.throws(() => new TenantWebhookReplayStore({ maxSkewSeconds: 0 }), RangeError);
    assert.throws(() => new TenantWebhookReplayStore({ maxEntries: 0 }), RangeError);
    assert.throws(() => new TenantWebhookReplayStore({ ttlMs: -5 }), RangeError);

    const store = new TenantWebhookReplayStore({ nowMs: () => BASE_NOW_SEC * 1000 });
    const rawBody = '{}';
    const sig = signWebhookCanonicalPayload(BASE_NOW_SEC, rawBody, TEST_SECRET_A);

    const invalidInputs = [
      { tenantId: '', provider: 'p', deliveryId: 'd', secret: TEST_SECRET_A },
      { tenantId: ' tenant-alpha ', provider: 'p', deliveryId: 'd', secret: TEST_SECRET_A },
      { tenantId: 'tenant-alpha', provider: 'p\n', deliveryId: 'd', secret: TEST_SECRET_A },
      { tenantId: 'tenant-alpha', provider: 'p', deliveryId: 'd', secret: '' },
    ];

    for (const bad of invalidInputs) {
      const res = store.verifyAndConsume({
        ...bad,
        timestamp: BASE_NOW_SEC,
        rawBody,
        signatureHex: sig,
      });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.code, 'INVALID_INPUT');
    }

    // assertValidAndConsume succeeds once, then throws WebhookReplayError on replay
    const ok = store.assertValidAndConsume({
      tenantId: 'tenant-alpha',
      provider: 'razorpayx',
      deliveryId: 'evt_throw_once',
      timestamp: BASE_NOW_SEC,
      rawBody,
      signatureHex: sig,
      secret: TEST_SECRET_A,
    });
    assert.equal(ok.deliveryId, 'evt_throw_once');

    assert.throws(
      () =>
        store.assertValidAndConsume({
          tenantId: 'tenant-alpha',
          provider: 'razorpayx',
          deliveryId: 'evt_throw_once',
          timestamp: BASE_NOW_SEC,
          rawBody,
          signatureHex: sig,
          secret: TEST_SECRET_A,
        }),
      (err: unknown) => {
        assert.ok(err instanceof WebhookReplayError);
        assert.equal(err.code, 'REPLAY_DETECTED');
        return true;
      }
    );
  });

  it('8. guarantees zero external third-party dependencies in server/v4WebhookReplayStore.ts', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4WebhookReplayStore.ts'),
      'utf8'
    );
    const importMatches = [...source.matchAll(/import\s+[^'"]+from\s+['"]([^'"]+)['"]/g)].map(
      (m) => m[1]
    );
    assert.deepEqual(importMatches, ['node:crypto']);
    assert.equal(/\brequire\s*\(/.test(source), false);
  });
});
