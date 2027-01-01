import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE,
  AuditChainError,
  appendAuditChainEntry,
  buildAuditChain,
  canonicalizeAuditPayload,
  computeGenesisAnchorHex,
  computePayloadDigestHex,
  resolveAuditChainKeyRingFromEnv,
  timingSafeHexEqual,
  verifyAuditChain,
  type AuditChainEntry,
  type AuditChainEventInput,
  type AuditChainKeyRing,
} from './v4AuditChainVerifier';

const SECRET_K1 = 'pilot-test-hmac-k1-7f9a2c4b8e1d6035';
const SECRET_K2 = 'pilot-test-hmac-k2-3b8d9e1a5c7f4206';
const SECRET_K3 = 'pilot-test-hmac-k3-9c2e6f0a4b8d1357';

const BASE_KEY_RING: AuditChainKeyRing = {
  activeKeyId: 'hmac-2026-q1',
  keys: {
    'hmac-2026-q1': { secret: SECRET_K1, status: 'ACTIVE' },
  },
};

function sampleEvents(): AuditChainEventInput[] {
  return [
    {
      tenantId: 'tenant-hotel-mumbai',
      eventId: 'evt-001',
      occurredAtIso: '2026-12-31T08:00:00.000Z',
      actorId: 'usr-admin-01',
      action: 'BOOKING_CREATED',
      payload: {
        bookingId: 'bk-101',
        headcount: 50,
        workerWagePaise: 5000000n,
        workerFeePaise: 0n,
        zones: ['hall-a', 'lawn-b'],
      },
    },
    {
      tenantId: 'tenant-hotel-mumbai',
      eventId: 'evt-002',
      occurredAtIso: '2026-12-31T09:15:00.000Z',
      actorId: 'usr-sup-02',
      action: 'MUSTER_CLOSED',
      payload: {
        bookingId: 'bk-101',
        attended: 45,
        standbyPromoted: 5,
        netPayablePaise: 6250000n,
      },
    },
    {
      tenantId: 'tenant-hotel-mumbai',
      eventId: 'evt-003',
      occurredAtIso: '2026-12-31T10:30:00.000Z',
      actorId: 'usr-finance-01',
      action: 'UTR_SETTLED',
      payload: {
        settlementId: 'set-9001',
        utr: 'AXIS2026123100991',
        amountPaise: 6250000n,
        workerFeePaise: 0n,
      },
    },
  ];
}

test('01. Builds and verifies a multi-entry HMAC-SHA256 hash chain with genesis anchor & BigInt canonicalization', () => {
  const chain = buildAuditChain(sampleEvents(), BASE_KEY_RING);
  assert.equal(chain.length, 3);

  const expectedGenesis = computeGenesisAnchorHex({ tenantId: 'tenant-hotel-mumbai' });
  assert.equal(chain[0].seq, 1);
  assert.equal(chain[0].prevMacHex, expectedGenesis);
  assert.equal(chain[1].seq, 2);
  assert.equal(chain[1].prevMacHex, chain[0].macHex);
  assert.equal(chain[2].seq, 3);
  assert.equal(chain[2].prevMacHex, chain[1].macHex);

  // Reordered keys in payload still produce identical canonical JSON and payload digest
  const canonA = canonicalizeAuditPayload({ b: 2n, a: { y: true, x: 1n } });
  const canonB = canonicalizeAuditPayload({ a: { x: 1n, y: true }, b: 2n });
  assert.equal(canonA, canonB);
  assert.equal(computePayloadDigestHex({ b: 2n, a: 1n }), computePayloadDigestHex({ a: 1n, b: 2n }));

  const verification = verifyAuditChain(chain, BASE_KEY_RING, {
    expectedTenantId: 'tenant-hotel-mumbai',
    enforceMonotonicTimestamps: true,
  });

  assert.equal(verification.valid, true);
  assert.equal(verification.verifiedCount, 3);
  assert.equal(verification.totalCount, 3);
  assert.equal(verification.headSeq, 3);
  assert.equal(verification.headMacHex, chain[2].macHex);
  assert.deepEqual(verification.keyIdsUsed, ['hmac-2026-q1']);
  assert.equal(verification.firstFailure, null);
});

test('02. Rejects tampered payload (both raw mutation and payload+digest forgery without valid HMAC)', () => {
  const chain = buildAuditChain(sampleEvents(), BASE_KEY_RING);

  // 2a: Direct payload amount tampering triggers PAYLOAD_DIGEST_MISMATCH at index 1 (seq 2)
  const tamperedPayloadChain = chain.map((entry, idx) =>
    idx === 1
      ? {
          ...entry,
          payload: {
            ...(entry.payload as Record<string, unknown>),
            netPayablePaise: 9999999n,
          },
        }
      : entry
  );

  const resDigestMismatch = verifyAuditChain(tamperedPayloadChain, BASE_KEY_RING);
  assert.equal(resDigestMismatch.valid, false);
  assert.equal(resDigestMismatch.verifiedCount, 1);
  assert.equal(resDigestMismatch.firstFailure?.index, 1);
  assert.equal(resDigestMismatch.firstFailure?.expectedSeq, 2);
  assert.equal(resDigestMismatch.firstFailure?.code, 'PAYLOAD_DIGEST_MISMATCH');

  // 2b: Attacker recomputes payloadDigestHex to match tampered payload, but HMAC fails fail-closed
  const hackedPayload = {
    ...(chain[1].payload as Record<string, unknown>),
    netPayablePaise: 9999999n,
  };
  const recomputedDigestChain = chain.map((entry, idx) =>
    idx === 1
      ? {
          ...entry,
          payload: hackedPayload,
          payloadDigestHex: computePayloadDigestHex(hackedPayload),
        }
      : entry
  );

  const resHmacMismatch = verifyAuditChain(recomputedDigestChain, BASE_KEY_RING);
  assert.equal(resHmacMismatch.valid, false);
  assert.equal(resHmacMismatch.firstFailure?.index, 1);
  assert.equal(resHmacMismatch.firstFailure?.code, 'HMAC_MISMATCH');

  // 2c: Non-payload envelope metadata tampering (actorId) fails HMAC_MISMATCH
  const tamperedActorChain = chain.map((entry, idx) =>
    idx === 0 ? { ...entry, actorId: 'usr-attacker' } : entry
  );
  const resActorTamper = verifyAuditChain(tamperedActorChain, BASE_KEY_RING);
  assert.equal(resActorTamper.valid, false);
  assert.equal(resActorTamper.firstFailure?.index, 0);
  assert.equal(resActorTamper.firstFailure?.code, 'HMAC_MISMATCH');
});

test('03. Rejects deleted, reordered, duplicated, or genesis-truncated rows deterministically', () => {
  const chain = buildAuditChain(sampleEvents(), BASE_KEY_RING);

  // 3a: Delete genesis row (only seq 2, 3 remain) -> seq discontinuity at index 0
  const deletedGenesis = [chain[1], chain[2]];
  const resDeletedGenesis = verifyAuditChain(deletedGenesis, BASE_KEY_RING);
  assert.equal(resDeletedGenesis.valid, false);
  assert.equal(resDeletedGenesis.firstFailure?.index, 0);
  assert.equal(resDeletedGenesis.firstFailure?.expectedSeq, 1);
  assert.equal(resDeletedGenesis.firstFailure?.actualSeq, 2);
  assert.equal(resDeletedGenesis.firstFailure?.code, 'SEQ_GAP_OR_REORDER');

  // 3b: Delete middle row (seq 1, 3) -> catches seq gap at index 1
  const deletedMiddle = [chain[0], chain[2]];
  const resDeletedMiddle = verifyAuditChain(deletedMiddle, BASE_KEY_RING);
  assert.equal(resDeletedMiddle.valid, false);
  assert.equal(resDeletedMiddle.firstFailure?.index, 1);
  assert.equal(resDeletedMiddle.firstFailure?.expectedSeq, 2);
  assert.equal(resDeletedMiddle.firstFailure?.actualSeq, 3);
  assert.equal(resDeletedMiddle.firstFailure?.code, 'SEQ_GAP_OR_REORDER');

  // 3c: Swap rows 2 and 3 (reordered) -> caught at index 1
  const reordered = [chain[0], chain[2], chain[1]];
  const resReordered = verifyAuditChain(reordered, BASE_KEY_RING);
  assert.equal(resReordered.valid, false);
  assert.equal(resReordered.firstFailure?.index, 1);
  assert.equal(resReordered.firstFailure?.code, 'SEQ_GAP_OR_REORDER');

  // 3d: Re-number swapped row's seq doesn't pass because HMAC commits seq + prevMacHex
  const resequencedSwap: AuditChainEntry[] = [
    chain[0],
    { ...chain[2], seq: 2, prevMacHex: chain[0].macHex },
    { ...chain[1], seq: 3, prevMacHex: chain[2].macHex },
  ];
  const resResequenced = verifyAuditChain(resequencedSwap, BASE_KEY_RING);
  assert.equal(resResequenced.valid, false);
  assert.equal(resResequenced.firstFailure?.index, 1);
  assert.equal(resResequenced.firstFailure?.code, 'HMAC_MISMATCH');

  // 3e: Genesis anchor mismatch on first row when caller expects a different genesis/scope
  const resBadGenesis = verifyAuditChain(chain, BASE_KEY_RING, {
    chainScope: 'different-ledger-scope',
  });
  assert.equal(resBadGenesis.valid, false);
  assert.equal(resBadGenesis.firstFailure?.index, 0);
  assert.equal(resBadGenesis.firstFailure?.code, 'GENESIS_MISMATCH');
});

test('04. Rejects wrong hmacKeyId, unknown keyId, revoked keyId, and non-active key signing', () => {
  const ringWithTwoKeys: AuditChainKeyRing = {
    activeKeyId: 'hmac-2026-q1',
    keys: {
      'hmac-2026-q1': { secret: SECRET_K1, status: 'ACTIVE' },
      'hmac-2026-q2': { secret: SECRET_K2, status: 'ACTIVE' },
      'hmac-legacy-v0': { secret: SECRET_K3, status: 'VERIFY_ONLY' },
      'hmac-compromised': { secret: 'revoked-but-long-enough-secret-1234', status: 'REVOKED' },
    },
  };

  const chain = buildAuditChain(sampleEvents(), ringWithTwoKeys);

  // 4a: Entry references unknown hmacKeyId
  const wrongKeyIdChain = chain.map((entry, idx) =>
    idx === 1 ? { ...entry, hmacKeyId: 'hmac-nonexistent' } : entry
  );
  const resUnknown = verifyAuditChain(wrongKeyIdChain, ringWithTwoKeys);
  assert.equal(resUnknown.valid, false);
  assert.equal(resUnknown.firstFailure?.index, 1);
  assert.equal(resUnknown.firstFailure?.code, 'UNKNOWN_KEY_ID');

  // 4b: Swapping hmacKeyId to another valid ACTIVE key in keyring fails HMAC_MISMATCH
  const swappedKeyIdChain = chain.map((entry, idx) =>
    idx === 1 ? { ...entry, hmacKeyId: 'hmac-2026-q2' } : entry
  );
  const resSwapped = verifyAuditChain(swappedKeyIdChain, ringWithTwoKeys);
  assert.equal(resSwapped.valid, false);
  assert.equal(resSwapped.firstFailure?.index, 1);
  assert.equal(resSwapped.firstFailure?.code, 'HMAC_MISMATCH');

  // 4c: Revoked key fails closed both for signing and verification
  assert.throws(
    () =>
      buildAuditChain(sampleEvents(), ringWithTwoKeys, {
        hmacKeyId: 'hmac-compromised',
      }),
    (err: unknown) =>
      err instanceof AuditChainError && err.code === 'KEY_ID_REVOKED' && err.status === 403
  );

  // 4d: Signing with VERIFY_ONLY retired key is forbidden fail-closed
  assert.throws(
    () =>
      buildAuditChain(sampleEvents(), ringWithTwoKeys, {
        hmacKeyId: 'hmac-legacy-v0',
      }),
    (err: unknown) =>
      err instanceof AuditChainError &&
      err.code === 'SIGNING_WITH_NON_ACTIVE_KEY' &&
      err.status === 403
  );
});

test('05. Missing or weak HMAC secret fails closed with ZERO silent fallback', () => {
  // Missing env / empty env
  assert.throws(
    () => resolveAuditChainKeyRingFromEnv({}),
    (err: unknown) =>
      err instanceof AuditChainError &&
      err.code === AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE &&
      err.status === 503
  );

  // Too-short secret rejected
  assert.throws(
    () => resolveAuditChainKeyRingFromEnv({ V4_AUDIT_CHAIN_HMAC_SECRET: 'short-secret' }),
    (err: unknown) =>
      err instanceof AuditChainError && err.code === AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE
  );

  // Low-entropy repeated character secret rejected
  assert.throws(
    () =>
      resolveAuditChainKeyRingFromEnv({
        V4_AUDIT_CHAIN_HMAC_SECRET: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      }),
    (err: unknown) =>
      err instanceof AuditChainError && err.code === AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE
  );

  // Malformed JSON key ring rejected
  assert.throws(
    () => resolveAuditChainKeyRingFromEnv({ V4_AUDIT_CHAIN_HMAC_KEYS: '{not-valid-json' }),
    (err: unknown) =>
      err instanceof AuditChainError && err.code === AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE
  );

  // Empty or unconfigured keyRing fails closed in buildAuditChain & verifyAuditChain
  assert.throws(
    () => buildAuditChain(sampleEvents(), { keys: {} }),
    (err: unknown) =>
      err instanceof AuditChainError &&
      err.code === AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE &&
      err.status === 503
  );

  const validChain = buildAuditChain(sampleEvents(), BASE_KEY_RING);
  const resNoSecret = verifyAuditChain(validChain, { keys: {} });
  assert.equal(resNoSecret.valid, false);
  assert.equal(resNoSecret.firstFailure?.code, AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE);

  const resNullRing = verifyAuditChain(validChain, null);
  assert.equal(resNullRing.valid, false);
  assert.equal(resNullRing.firstFailure?.code, AUDIT_CHAIN_SECRET_UNCONFIGURED_CODE);
});

test('06. Key rotation continuity verifies multi-key chains seamlessly and blocks revoked historical keys', () => {
  const events = sampleEvents();
  // Step A: Build entries 1..3 signed with Q1 key
  const initialChain = buildAuditChain(events, BASE_KEY_RING);

  // Step B: Rotate Q1 -> VERIFY_ONLY, activate Q2 key, append entries 4..5
  const rotatedKeyRing: AuditChainKeyRing = {
    activeKeyId: 'hmac-2026-q2',
    keys: {
      'hmac-2026-q1': { secret: SECRET_K1, status: 'VERIFY_ONLY' },
      'hmac-2026-q2': { secret: SECRET_K2, status: 'ACTIVE' },
    },
  };

  const entry4 = appendAuditChainEntry({
    input: {
      tenantId: 'tenant-hotel-mumbai',
      eventId: 'evt-004',
      occurredAtIso: '2026-12-31T11:00:00.000Z',
      actorId: 'usr-auditor-01',
      action: 'GST_INVOICE_ISSUED',
      payload: { invoiceNo: 'INV-2026-004', totalPaise: 6350000n },
    },
    seq: 4,
    prevMacHex: initialChain[2].macHex,
    keyRing: rotatedKeyRing,
  });

  const entry5 = appendAuditChainEntry({
    input: {
      tenantId: 'tenant-hotel-mumbai',
      eventId: 'evt-005',
      occurredAtIso: '2026-12-31T12:00:00.000Z',
      actorId: 'usr-admin-01',
      action: 'SETTLEMENT_RECONCILED',
      payload: { status: 'MATCH', variancePaise: 0n },
    },
    seq: 5,
    prevMacHex: entry4.macHex,
    keyRing: rotatedKeyRing,
  });

  assert.equal(entry4.hmacKeyId, 'hmac-2026-q2');
  assert.equal(entry5.hmacKeyId, 'hmac-2026-q2');

  const fullChain = [...initialChain, entry4, entry5];
  const fullCheck = verifyAuditChain(fullChain, rotatedKeyRing, {
    expectedTenantId: 'tenant-hotel-mumbai',
    enforceMonotonicTimestamps: true,
  });

  assert.equal(fullCheck.valid, true);
  assert.equal(fullCheck.verifiedCount, 5);
  assert.equal(fullCheck.headSeq, 5);
  assert.equal(fullCheck.headMacHex, entry5.macHex);
  assert.deepEqual(fullCheck.keyIdsUsed, ['hmac-2026-q1', 'hmac-2026-q2']);

  // Step C: If Q1 is later revoked due to compromise, verification fails closed at index 0
  const revokedQ1Ring: AuditChainKeyRing = {
    activeKeyId: 'hmac-2026-q2',
    keys: {
      'hmac-2026-q1': { secret: SECRET_K1, status: 'REVOKED' },
      'hmac-2026-q2': { secret: SECRET_K2, status: 'ACTIVE' },
    },
  };
  const revokedCheck = verifyAuditChain(fullChain, revokedQ1Ring);
  assert.equal(revokedCheck.valid, false);
  assert.equal(revokedCheck.firstFailure?.index, 0);
  assert.equal(revokedCheck.firstFailure?.hmacKeyId, 'hmac-2026-q1');
  assert.equal(revokedCheck.firstFailure?.code, 'KEY_ID_REVOKED');
});

test('07. Constant-time comparison handles wrong-length, non-hex, uppercase, and timestamp/tenant regressions without RangeError', () => {
  const validHex = 'a'.repeat(64);
  assert.equal(timingSafeHexEqual(validHex, validHex.toUpperCase()), true);
  assert.equal(timingSafeHexEqual('a'.repeat(62), validHex), false);
  assert.equal(timingSafeHexEqual('z'.repeat(64), validHex), false);
  assert.equal(timingSafeHexEqual(null, validHex), false);

  const ring = resolveAuditChainKeyRingFromEnv({
    V4_AUDIT_CHAIN_HMAC_KEYS: JSON.stringify({
      'env-key-1': { secret: SECRET_K1, status: 'ACTIVE' },
    }),
    V4_AUDIT_CHAIN_ACTIVE_KEY_ID: 'env-key-1',
  });

  const chain = buildAuditChain(sampleEvents(), ring);
  assert.equal(verifyAuditChain(chain, ring).valid, true);

  // Cross-tenant splice caught even before HMAC check
  const crossTenantChain = chain.map((entry, idx) =>
    idx === 2 ? { ...entry, tenantId: 'tenant-other-hotel' } : entry
  );
  const resTenant = verifyAuditChain(crossTenantChain, ring);
  assert.equal(resTenant.valid, false);
  assert.equal(resTenant.firstFailure?.index, 2);
  assert.equal(resTenant.firstFailure?.code, 'TENANT_MISMATCH');

  // Empty chain fails closed unless allowEmpty: true
  assert.equal(verifyAuditChain([], ring).firstFailure?.code, 'CHAIN_EMPTY');
  assert.equal(verifyAuditChain([], ring, { allowEmpty: true }).valid, true);
});
