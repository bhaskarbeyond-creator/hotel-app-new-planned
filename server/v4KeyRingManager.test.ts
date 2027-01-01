import test from 'node:test';
import assert from 'node:assert/strict';
import util from 'node:util';
import {
  KeyRingError,
  createKeyRing,
  createKeyRingFromEnv,
} from './v4KeyRingManager';

const SECRET_K1 = 'kr_v1_prod_9Q7mKx2Lp8Vn4Rz6Wt1Yb5Hc3Fj8Nm';
const SECRET_K2 = 'kr_v2_prod_4D9sPq7Tx2Zm6Lv8Ny1Kb5Rc3Gh7Wp';
const SECRET_K3 = 'kr_v3_prod_8L2vBn5Kx9Qz3Mp7Wr1Jc6Td4Fh8Ys';
const PAYLOAD = JSON.stringify({ event: 'settlement.receipt', amountPaise: '450000' });

test('01. Deterministic active key-id selection regardless of input array order and signs/verifies cleanly', () => {
  const ringOrderA = createKeyRing({
    keys: [
      { keyId: 'key_2026_01', secret: SECRET_K1, status: 'ACTIVE' },
      { keyId: 'key_2026_02', secret: SECRET_K2, status: 'ACTIVE' },
    ],
  });
  const ringOrderB = createKeyRing({
    keys: [
      { keyId: 'key_2026_02', secret: SECRET_K2, status: 'ACTIVE' },
      { keyId: 'key_2026_01', secret: SECRET_K1, status: 'ACTIVE' },
    ],
  });

  // Lexicographically highest ACTIVE keyId wins deterministically
  assert.equal(ringOrderA.getSigningKeyId(), 'key_2026_02');
  assert.equal(ringOrderB.getSigningKeyId(), 'key_2026_02');

  const sigA = ringOrderA.sign(PAYLOAD, { context: 'receipt-v1' });
  const sigB = ringOrderB.sign(PAYLOAD, { context: 'receipt-v1' });
  assert.equal(sigA.keyId, 'key_2026_02');
  assert.equal(sigA.token, sigB.token);

  const verified = ringOrderB.verify(PAYLOAD, sigA.token, { context: 'receipt-v1' });
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.keyId, 'key_2026_02');
    assert.equal(verified.keyStatus, 'ACTIVE');
  }

  // Wrong domain context fails verification
  const wrongContext = ringOrderB.verify(PAYLOAD, sigA.token, { context: 'webhook-v1' });
  assert.equal(wrongContext.ok, false);
  if (!wrongContext.ok) {
    assert.equal(wrongContext.code, 'SIGNATURE_MISMATCH');
  }
});

test('02. Seamless rotation overlap: ACTIVE signs new payloads while VERIFY_ONLY continues verifying prior payloads', () => {
  const initialRing = createKeyRing({
    keys: [{ keyId: 'k_2026_01', secret: SECRET_K1, status: 'ACTIVE' }],
  });

  const legacySig = initialRing.sign(PAYLOAD);
  assert.equal(legacySig.keyId, 'k_2026_01');

  const rotatedRing = initialRing.rotate({
    keyId: 'k_2026_02',
    secret: SECRET_K2,
  });

  assert.equal(rotatedRing.getSigningKeyId(), 'k_2026_02');

  // New signatures use k_2026_02
  const freshSig = rotatedRing.sign(PAYLOAD);
  assert.equal(freshSig.keyId, 'k_2026_02');
  assert.notEqual(freshSig.signatureHex, legacySig.signatureHex);

  // Old signature under VERIFY_ONLY k_2026_01 still verifies cleanly during overlap
  const legacyVerified = rotatedRing.verify(PAYLOAD, legacySig);
  assert.equal(legacyVerified.ok, true);
  if (legacyVerified.ok) {
    assert.equal(legacyVerified.keyId, 'k_2026_01');
    assert.equal(legacyVerified.keyStatus, 'VERIFY_ONLY');
  }

  // Fresh signature under ACTIVE k_2026_02 verifies cleanly
  const freshVerified = rotatedRing.verify(PAYLOAD, freshSig);
  assert.equal(freshVerified.ok, true);
  if (freshVerified.ok) {
    assert.equal(freshVerified.keyId, 'k_2026_02');
    assert.equal(freshVerified.keyStatus, 'ACTIVE');
  }

  // Cannot sign explicitly with VERIFY_ONLY key
  assert.throws(
    () => rotatedRing.sign(PAYLOAD, { keyId: 'k_2026_01' }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'KEY_NOT_ACTIVE'
  );
});

test('03. REVOKED key hard rejects both verification of valid historical MACs and signing', () => {
  const ring = createKeyRing({
    keys: [
      { keyId: 'k_2026_01', secret: SECRET_K1, status: 'VERIFY_ONLY' },
      { keyId: 'k_2026_02', secret: SECRET_K2, status: 'ACTIVE' },
    ],
  });

  const k1RingForSigning = createKeyRing({
    keys: [{ keyId: 'k_2026_01', secret: SECRET_K1, status: 'ACTIVE' }],
  });
  const validOldMac = k1RingForSigning.sign(PAYLOAD);

  // Before revocation: VERIFY_ONLY accepts valid historical signature
  assert.equal(ring.verify(PAYLOAD, validOldMac).ok, true);

  // After revocation: identical payload + valid historical MAC MUST hard-reject!
  const revokedRing = ring.revokeKey('k_2026_01');
  const rejected = revokedRing.verify(PAYLOAD, validOldMac);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.equal(rejected.code, 'KEY_REVOKED');
    assert.equal(rejected.keyId, 'k_2026_01');
  }

  // Signing with REVOKED key throws KEY_REVOKED
  assert.throws(
    () => revokedRing.sign(PAYLOAD, { keyId: 'k_2026_01' }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'KEY_REVOKED'
  );

  // Revoking the sole ACTIVE key stops default signing fail-closed
  const allInactiveRing = revokedRing.revokeKey('k_2026_02');
  assert.throws(
    () => allInactiveRing.sign(PAYLOAD),
    (err: unknown) => err instanceof KeyRingError && err.code === 'NO_ACTIVE_SIGNING_KEY'
  );
});

test('04. Rejects duplicate secrets, short (<32-byte) secrets, placeholders, low entropy, and duplicate keyIds', () => {
  // 1. Short (31-byte) secret
  const short31 = '0123456789abcdef0123456789abcde';
  assert.equal(Buffer.byteLength(short31, 'utf8'), 31);
  assert.throws(
    () =>
      createKeyRing({
        keys: [{ keyId: 'k_short', secret: short31, status: 'ACTIVE' }],
      }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'SECRET_TOO_SHORT'
  );

  // 2. Duplicate secret shared across two keyIds
  assert.throws(
    () =>
      createKeyRing({
        keys: [
          { keyId: 'k_one', secret: SECRET_K1, status: 'ACTIVE' },
          { keyId: 'k_two', secret: SECRET_K1, status: 'VERIFY_ONLY' },
        ],
      }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'DUPLICATE_SECRET_MATERIAL'
  );

  // 3. Duplicate secret during rotate()
  const baseRing = createKeyRing({
    keys: [{ keyId: 'k_one', secret: SECRET_K1, status: 'ACTIVE' }],
  });
  assert.throws(
    () => baseRing.rotate({ keyId: 'k_two', secret: SECRET_K1 }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'DUPLICATE_SECRET_MATERIAL'
  );

  // 4. Placeholder / low-entropy secret
  assert.throws(
    () =>
      createKeyRing({
        keys: [{ keyId: 'k_ph', secret: 'placeholder', status: 'ACTIVE' }],
      }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'SECRET_PLACEHOLDER'
  );
  assert.throws(
    () =>
      createKeyRing({
        keys: [{ keyId: 'k_low', secret: 'z'.repeat(40), status: 'ACTIVE' }],
      }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'SECRET_LOW_ENTROPY'
  );

  // 5. Duplicate keyId
  assert.throws(
    () =>
      createKeyRing({
        keys: [
          { keyId: 'k_dup', secret: SECRET_K1, status: 'ACTIVE' },
          { keyId: 'k_dup', secret: SECRET_K2, status: 'VERIFY_ONLY' },
        ],
      }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'DUPLICATE_KEY_ID'
  );
});

test('05. Rejects unknown keyId, tampered signature via timingSafeEqual, malformed signature format, and expired keys', () => {
  const ring = createKeyRing({
    keys: [
      { keyId: 'k_active', secret: SECRET_K1, status: 'ACTIVE' },
      { keyId: 'k_exp', secret: SECRET_K2, status: 'VERIFY_ONLY', expiresAtMs: 1_000 },
    ],
  });

  const sig = ring.sign(PAYLOAD);

  // Unknown keyId
  const unknown = ring.verify(PAYLOAD, {
    keyId: 'k_not_found',
    signatureHex: sig.signatureHex,
  });
  assert.equal(unknown.ok, false);
  if (!unknown.ok) {
    assert.equal(unknown.code, 'UNKNOWN_KEY_ID');
  }

  // Tampered single hex character
  const flipped = sig.signatureHex.endsWith('0') ? '1' : '0';
  const tampered = ring.verify(PAYLOAD, {
    keyId: 'k_active',
    signatureHex: sig.signatureHex.slice(0, -1) + flipped,
  });
  assert.equal(tampered.ok, false);
  if (!tampered.ok) {
    assert.equal(tampered.code, 'SIGNATURE_MISMATCH');
  }

  // Truncated hex length
  const badLen = ring.verify(PAYLOAD, 'k_active.deadbeef');
  assert.equal(badLen.ok, false);
  if (!badLen.ok) {
    assert.equal(badLen.code, 'INVALID_SIGNATURE_FORMAT');
  }

  // Expired key rejected
  const expRingSigner = createKeyRing({
    keys: [{ keyId: 'k_exp', secret: SECRET_K2, status: 'ACTIVE' }],
  });
  const expSig = expRingSigner.sign(PAYLOAD);
  const expiredCheck = ring.verify(PAYLOAD, expSig, { nowMs: 2_000 });
  assert.equal(expiredCheck.ok, false);
  if (!expiredCheck.ok) {
    assert.equal(expiredCheck.code, 'KEY_EXPIRED');
  }
});

test('06. Zero plaintext secret leakage across JSON.stringify, util.inspect, metadata, errors, and env loader', () => {
  const ring = createKeyRingFromEnv({
    V4_SIGNING_KEYRING_JSON: JSON.stringify({
      primarySigningKeyId: 'k_2026_03',
      keys: [
        { keyId: 'k_2026_01', secret: SECRET_K1, status: 'REVOKED' },
        { keyId: 'k_2026_02', secret: SECRET_K2, status: 'VERIFY_ONLY' },
        { keyId: 'k_2026_03', secret: SECRET_K3, status: 'ACTIVE' },
      ],
    }),
  });

  const ringJson = JSON.stringify(ring);
  const ringInspect = util.inspect(ring, { depth: 10 });
  const metaJson = JSON.stringify(ring.listKeyMetadata());
  const badVerify = ring.verify(PAYLOAD, {
    keyId: 'k_2026_03',
    signatureHex: 'f'.repeat(64),
  });
  const badVerifyJson = JSON.stringify(badVerify);

  for (const secret of [SECRET_K1, SECRET_K2, SECRET_K3]) {
    assert.equal(ringJson.includes(secret), false);
    assert.equal(ringInspect.includes(secret), false);
    assert.equal(metaJson.includes(secret), false);
    assert.equal(badVerifyJson.includes(secret), false);
  }

  assert.equal(ring.getSigningKeyId(), 'k_2026_03');
  assert.equal(ring.listKeyMetadata().length, 3);

  // Error thrown on short/duplicate secret never leaks secret bytes
  const shortLeakProbe = 'leaked_short_secret_probe_999';
  assert.throws(
    () =>
      createKeyRing({
        keys: [{ keyId: 'k_probe', secret: shortLeakProbe, status: 'ACTIVE' }],
      }),
    (err: unknown) => {
      assert.equal(err instanceof KeyRingError, true);
      assert.equal((err as Error).message.includes(shortLeakProbe), false);
      return true;
    }
  );
});

test('07. [REGRESSION] Expired ACTIVE keys MUST NOT sign — expiry enforced on the sign path, not only verify', () => {
  const pastMs = Date.now() - 60_000;
  const ring = createKeyRing({
    keys: [
      { keyId: 'k_exp_active', secret: SECRET_K1, status: 'ACTIVE', expiresAtMs: pastMs },
      { keyId: 'k_valid', secret: SECRET_K2, status: 'ACTIVE' },
    ],
    primarySigningKeyId: 'k_exp_active',
  });

  // Default primary selection is expired: sign() must fail closed, not mint tokens
  assert.throws(
    () => ring.sign(PAYLOAD),
    (err: unknown) => err instanceof KeyRingError && err.code === 'KEY_EXPIRED'
  );
  assert.throws(
    () => ring.getSigningKeyId(),
    (err: unknown) => err instanceof KeyRingError && err.code === 'KEY_EXPIRED'
  );

  // Explicit preferred keyId pointing at the expired key must also fail
  assert.throws(
    () => ring.sign(PAYLOAD, { keyId: 'k_exp_active' }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'KEY_EXPIRED'
  );

  // Non-expired key signs fine
  const goodSig = ring.sign(PAYLOAD, { keyId: 'k_valid' });
  assert.equal(goodSig.keyId, 'k_valid');
  assert.equal(ring.verify(PAYLOAD, goodSig).ok, true);

  // rotate() must fail fast on an already-expired replacement key
  assert.throws(
    () =>
      ring.rotate({
        keyId: 'k_new_exp',
        secret: SECRET_K3,
        expiresAtMs: pastMs,
      }),
    (err: unknown) => err instanceof KeyRingError && err.code === 'KEY_EXPIRED'
  );

  // rotate() with a fresh key works and the new ring signs cleanly
  const rotated = ring.rotate({ keyId: 'k_new_fresh', secret: SECRET_K3 });
  assert.equal(rotated.getSigningKeyId(), 'k_new_fresh');
  assert.equal(rotated.sign(PAYLOAD).keyId, 'k_new_fresh');
});

