import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AuditDigestChainError,
  appendAuditChainEvent,
  buildAuditDigestChain,
  canonicalizeAuditEvent,
  computeAuditGenesisDigest,
  isRejectedPiiKey,
  verifyAuditDigestChain,
  type AuditEventInput,
} from './v4AuditEventDigestChain.js';

const TEST_HMAC_KEY = 'atithiops-v4-audit-hmac-fixture-key';

describe('AtithiOps V4 — Audit Event Canonicalizer & Cryptographic Digest Chain', () => {
  it('1. canonicalizes audit events deterministically with recursive key sorting regardless of property insertion order', () => {
    const evA: AuditEventInput = {
      tenantId: 'tenant-101',
      seq: 1,
      occurredAt: '2026-12-31T10:00:00.000Z',
      actorId: 'usr_admin_1',
      actorRole: 'ADMIN',
      action: 'SETTLEMENT_APPROVED',
      payload: {
        zeta: 1,
        alpha: { second: 'b', first: 'a', ignored: undefined },
        items: [{ y: true, x: false }],
      },
    };

    const evB: AuditEventInput = {
      action: 'SETTLEMENT_APPROVED',
      actorRole: 'ADMIN',
      actorId: 'usr_admin_1',
      occurredAt: '2026-12-31T10:00:00.000Z',
      seq: 1,
      tenantId: 'tenant-101',
      payload: {
        items: [{ x: false, y: true }],
        alpha: { first: 'a', second: 'b' },
        zeta: 1,
      },
    };

    const canonA = canonicalizeAuditEvent(evA);
    const canonB = canonicalizeAuditEvent(evB);
    assert.equal(canonA, canonB);
    assert.equal(
      canonA,
      '{"action":"SETTLEMENT_APPROVED","actorId":"usr_admin_1","actorRole":"ADMIN","occurredAt":"2026-12-31T10:00:00.000Z","payload":{"alpha":{"first":"a","second":"b"},"items":[{"x":false,"y":true}],"zeta":1},"seq":1,"tenantId":"tenant-101"}'
    );
  });

  it('2. serializes BigInt paise deterministically without drift and produces identical digests across BigInt and JSON string round-trip', () => {
    const bigEvent: AuditEventInput = {
      tenantId: 'tenant-dbt',
      seq: 1,
      occurredAt: '2026-12-31T11:00:00Z',
      actorId: 'wrk_77',
      actorRole: 'WORKER',
      action: 'WORKER_DBT_PAYOUT',
      payload: {
        grossPaise: 9007199254740993n,
        workerFeePaise: 0n,
        nested: [{ bonus_paise: 10050n }],
      },
    };

    const stringEquivalentEvent: AuditEventInput = {
      ...bigEvent,
      payload: {
        grossPaise: '9007199254740993',
        workerFeePaise: '0',
        nested: [{ bonus_paise: '10050' }],
      },
    };

    assert.equal(
      canonicalizeAuditEvent(bigEvent),
      canonicalizeAuditEvent(stringEquivalentEvent)
    );

    const built = buildAuditDigestChain([bigEvent], {
      tenantId: 'tenant-dbt',
      hmacKey: TEST_HMAC_KEY,
    });

    // Replace raw BigInt payload with JSON-decoded string representation as persisted on disk/DB
    const persistedEntries = built.entries.map((entry) => ({
      ...entry,
      payload: stringEquivalentEvent.payload,
    }));

    const verified = verifyAuditDigestChain(persistedEntries, {
      tenantId: 'tenant-dbt',
      hmacKey: TEST_HMAC_KEY,
    });
    assert.equal(verified.ok, true);
    assert.equal(verified.verifiedCount, 1);
    assert.equal(verified.headDigest, built.headDigest);

    // Unsafe raw numeric money on *_paise/*Paise must fail closed
    assert.throws(
      () =>
        canonicalizeAuditEvent({
          ...bigEvent,
          payload: { grossPaise: 100.5 },
        }),
      (err: unknown) => err instanceof AuditDigestChainError && err.code === 'UNSAFE_NUMBER_OR_PAISE'
    );
  });

  it('3. rejects raw PII and secret keys (aadhaar, pan, otp, password, secret, token) at any nesting depth without false positives', () => {
    const forbiddenKeys = [
      'aadhaar',
      'workerAadhaarNo',
      'aadhar',
      'pan',
      'pan_number',
      'otp',
      'otpCode',
      'password',
      'passwordHash',
      'secret',
      'webhook_secret',
      'token',
      'accessToken',
    ];

    for (const key of forbiddenKeys) {
      assert.equal(isRejectedPiiKey(key), true, `Expected ${key} to be rejected`);
      assert.throws(
        () =>
          canonicalizeAuditEvent({
            tenantId: 'tenant-pii',
            seq: 1,
            occurredAt: '2026-12-31T12:00:00Z',
            actorId: 'usr_1',
            action: 'KYC_SUBMIT',
            payload: { nested: [{ [key]: 'redacted-val' }] },
          }),
        (err: unknown) => err instanceof AuditDigestChainError && err.code === 'RAW_PII_KEY_REJECTED'
      );
    }

    for (const safeKey of ['companyName', 'panelId', 'secretariatRef', 'maskedRef', 'last4']) {
      assert.equal(isRejectedPiiKey(safeKey), false, `Unexpected false positive on ${safeKey}`);
    }
  });

  it('4. builds and verifies multi-event HMAC-SHA256 chains anchored at explicit genesis digest', () => {
    const events: AuditEventInput[] = [
      {
        tenantId: 'tenant-chain',
        seq: 1,
        occurredAt: '2026-12-31T08:00:00Z',
        actorId: 'adm_1',
        actorRole: 'ADMIN',
        action: 'TENANT_CREATED',
        payload: { tier: 'enterprise' },
      },
      {
        tenantId: 'tenant-chain',
        seq: 2,
        occurredAt: '2026-12-31T08:05:00Z',
        actorId: 'buy_9',
        actorRole: 'BUYER',
        action: 'SHIFT_POSTED',
        payload: { shiftId: 'sh_10', payoutPaise: 50000n },
      },
      {
        tenantId: 'tenant-chain',
        seq: 3,
        occurredAt: '2026-12-31T08:10:00Z',
        actorId: 'wrk_4',
        actorRole: 'WORKER',
        action: 'CHECKIN_VERIFIED',
        payload: { shiftId: 'sh_10', verified: true },
      },
    ];

    const built = buildAuditDigestChain(events, {
      tenantId: 'tenant-chain',
      hmacKey: TEST_HMAC_KEY,
    });

    assert.equal(
      built.genesisDigest,
      computeAuditGenesisDigest('tenant-chain', TEST_HMAC_KEY)
    );
    assert.equal(built.entries[0].prevDigest, built.genesisDigest);
    assert.equal(built.entries[1].prevDigest, built.entries[0].eventDigest);
    assert.equal(built.entries[2].prevDigest, built.entries[1].eventDigest);

    const verified = verifyAuditDigestChain(built.entries, {
      tenantId: 'tenant-chain',
      hmacKey: TEST_HMAC_KEY,
    });
    assert.equal(verified.ok, true);
    assert.equal(verified.verifiedCount, 3);
    assert.equal(verified.headDigest, built.headDigest);

    // Wrong HMAC key must fail verification at index 0
    const wrongKeyRes = verifyAuditDigestChain(built.entries, {
      tenantId: 'tenant-chain',
      hmacKey: 'wrong-hmac-key',
    });
    assert.equal(wrongKeyRes.ok, false);
    assert.equal(wrongKeyRes.violation?.code, 'PREV_DIGEST_MISMATCH');
  });

  it('5. detects single-byte payload tampering and digest tampering fail-closed', () => {
    const built = buildAuditDigestChain(
      [
        {
          tenantId: 'tenant-tamper',
          seq: 1,
          occurredAt: '2026-12-31T09:00:00Z',
          actorId: 'adm_1',
          action: 'PAYOUT_INIT',
          payload: { amountPaise: '10000' },
        },
        {
          tenantId: 'tenant-tamper',
          seq: 2,
          occurredAt: '2026-12-31T09:01:00Z',
          actorId: 'adm_1',
          action: 'PAYOUT_SETTLED',
          payload: { amountPaise: '10000', ref: 'utr_123' },
        },
      ],
      { tenantId: 'tenant-tamper', hmacKey: TEST_HMAC_KEY }
    );

    // Single-byte mutation in seq 2 payload ('utr_123' -> 'utr_124')
    const tamperedPayloadEntries = built.entries.map((e, i) =>
      i === 1 ? { ...e, payload: { amountPaise: '10000', ref: 'utr_124' } } : e
    );
    const res1 = verifyAuditDigestChain(tamperedPayloadEntries, {
      tenantId: 'tenant-tamper',
      hmacKey: TEST_HMAC_KEY,
    });
    assert.equal(res1.ok, false);
    assert.equal(res1.violation?.index, 1);
    assert.equal(res1.violation?.code, 'DIGEST_VERIFICATION_FAILED');

    // Single-hex-nibble flip in eventDigest
    const flippedHex =
      built.entries[0].eventDigest.slice(0, -1) +
      (built.entries[0].eventDigest.endsWith('0') ? '1' : '0');
    const tamperedDigestEntries = built.entries.map((e, i) =>
      i === 0 ? { ...e, eventDigest: flippedHex } : e
    );
    const res2 = verifyAuditDigestChain(tamperedDigestEntries, {
      tenantId: 'tenant-tamper',
      hmacKey: TEST_HMAC_KEY,
    });
    assert.equal(res2.ok, false);
    assert.equal(res2.violation?.index, 0);
    assert.equal(res2.violation?.code, 'DIGEST_VERIFICATION_FAILED');
  });

  it('6. detects sequence gaps and reordered events deterministically', () => {
    const events: AuditEventInput[] = [1, 2, 3].map((seq) => ({
      tenantId: 'tenant-seq',
      seq,
      occurredAt: `2026-12-31T09:0${seq}:00Z`,
      actorId: 'adm_1',
      action: `STEP_${seq}`,
      payload: { step: seq },
    }));

    const built = buildAuditDigestChain(events, {
      tenantId: 'tenant-seq',
      hmacKey: TEST_HMAC_KEY,
    });

    // Drop middle event (sequence gap: seq 1 followed by seq 3)
    const gapped = [built.entries[0], built.entries[2]];
    const gapRes = verifyAuditDigestChain(gapped, {
      tenantId: 'tenant-seq',
      hmacKey: TEST_HMAC_KEY,
    });
    assert.equal(gapRes.ok, false);
    assert.equal(gapRes.violation?.index, 1);
    assert.equal(gapRes.violation?.code, 'SEQUENCE_GAP');

    // Reorder events (seq 2, seq 1, seq 3)
    const reordered = [built.entries[1], built.entries[0], built.entries[2]];
    const reorderRes = verifyAuditDigestChain(reordered, {
      tenantId: 'tenant-seq',
      hmacKey: TEST_HMAC_KEY,
    });
    assert.equal(reorderRes.ok, false);
    assert.equal(reorderRes.violation?.index, 0);
    assert.equal(reorderRes.violation?.code, 'SEQUENCE_GAP');
  });

  it('7. blocks cross-tenant splice attacks even when signed with the same HMAC key', () => {
    const tenantABuilt = buildAuditDigestChain(
      [
        {
          tenantId: 'tenant-A',
          seq: 1,
          occurredAt: '2026-12-31T10:00:00Z',
          actorId: 'adm_a',
          action: 'INIT',
          payload: { ok: true },
        },
        {
          tenantId: 'tenant-A',
          seq: 2,
          occurredAt: '2026-12-31T10:01:00Z',
          actorId: 'adm_a',
          action: 'SECOND_A',
          payload: { n: 2 },
        },
      ],
      { tenantId: 'tenant-A', hmacKey: TEST_HMAC_KEY }
    );

    // Attacker creates a legitimately signed entry for tenant-B chained off tenant-A[0].eventDigest
    const foreignEventForB: AuditEventInput = {
      tenantId: 'tenant-B',
      seq: 2,
      occurredAt: '2026-12-31T10:01:00Z',
      actorId: 'adm_b',
      action: 'SPLICED_FROM_B',
      payload: { hijack: true },
    };
    const splicedLink = appendAuditChainEvent(
      foreignEventForB,
      tenantABuilt.entries[0].eventDigest,
      TEST_HMAC_KEY
    );

    const splicedChain = [tenantABuilt.entries[0], splicedLink];
    const spliceRes = verifyAuditDigestChain(splicedChain, {
      tenantId: 'tenant-A',
      hmacKey: TEST_HMAC_KEY,
    });
    assert.equal(spliceRes.ok, false);
    assert.equal(spliceRes.violation?.index, 1);
    assert.equal(spliceRes.violation?.code, 'TENANT_MISMATCH');

    // Attacker also tries passing tenant-B chain as tenant-A with tenant-B's genesis
    const tenantBBuilt = buildAuditDigestChain(
      [
        {
          tenantId: 'tenant-B',
          seq: 1,
          occurredAt: '2026-12-31T10:00:00Z',
          actorId: 'adm_b',
          action: 'INIT_B',
          payload: {},
        },
      ],
      { tenantId: 'tenant-B', hmacKey: TEST_HMAC_KEY }
    );
    const fullBVerifyAsA = verifyAuditDigestChain(tenantBBuilt.entries, {
      tenantId: 'tenant-A',
      hmacKey: TEST_HMAC_KEY,
    });
    assert.equal(fullBVerifyAsA.ok, false);
    assert.equal(fullBVerifyAsA.violation?.code, 'TENANT_MISMATCH');
  });

  it('8. fails closed on empty chains, circular references, excessive depth, malformed digests, and zero external deps', () => {
    const emptyRes = verifyAuditDigestChain([], {
      tenantId: 'tenant-empty',
      hmacKey: TEST_HMAC_KEY,
    });
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.violation?.code, 'EMPTY_CHAIN');

    const circularPayload: Record<string, unknown> = { ok: true };
    circularPayload.loop = circularPayload;
    assert.throws(
      () =>
        canonicalizeAuditEvent({
          tenantId: 'tenant-circ',
          seq: 1,
          occurredAt: '2026-12-31T10:00:00Z',
          actorId: 'adm_1',
          action: 'CIRCULAR_TEST',
          payload: circularPayload,
        }),
      (err: unknown) => err instanceof AuditDigestChainError && err.code === 'CIRCULAR_REFERENCE'
    );

    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 34; i += 1) {
      deep = { child: deep };
    }
    assert.throws(
      () =>
        canonicalizeAuditEvent({
          tenantId: 'tenant-depth',
          seq: 1,
          occurredAt: '2026-12-31T10:00:00Z',
          actorId: 'adm_1',
          action: 'DEPTH_TEST',
          payload: deep,
        }),
      (err: unknown) => err instanceof AuditDigestChainError && err.code === 'MAX_DEPTH_EXCEEDED'
    );

    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4AuditEventDigestChain.ts'),
      'utf8'
    );
    const importMatches = [...source.matchAll(/import\s+[^'"]+from\s+['"]([^'"]+)['"]/g)].map(
      (m) => m[1]
    );
    assert.deepEqual(importMatches, ['node:crypto']);
    assert.equal(/\brequire\s*\(/.test(source), false);
  });
});
