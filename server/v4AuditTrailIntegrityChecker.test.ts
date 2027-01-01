import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_GENESIS_ANCHOR_HASH,
  computeAuditEntryHash,
  verifyAuditTrailIntegrity,
  type AuditEventRecord,
} from './v4AuditTrailIntegrityChecker';

function buildValidChain(count: number, genesis = DEFAULT_GENESIS_ANCHOR_HASH): AuditEventRecord[] {
  const roles = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
  const chain: AuditEventRecord[] = [];
  let prevHash = genesis;

  for (let i = 0; i < count; i += 1) {
    const seq = i + 1;
    const occurredAtIso = new Date(Date.UTC(2027, 0, 1, 0, i, 0)).toISOString();
    const base: Omit<AuditEventRecord, 'entryHash'> = {
      eventId: `evt-20270101-${String(seq).padStart(4, '0')}`,
      tenantId: 'tenant-hyd-hotel-01',
      seq,
      occurredAtIso,
      actorId: `actor-${roles[i % roles.length].toLowerCase()}-01`,
      actorRole: roles[i % roles.length],
      action: `SHIFT_EVENT_${seq}`,
      payload: {
        workerFeePaise: '0',
        shiftSeq: seq,
        cityCode: 'HYD',
      },
      prevHash,
    };
    const entryHash = computeAuditEntryHash(base);
    chain.push({ ...base, entryHash });
    prevHash = entryHash;
  }

  return chain;
}

test('[V4-ATIC-01] Intact multi-role hash chain passes with exact headHash and null firstDivergentIndex', () => {
  const chain = buildValidChain(4);
  const report = verifyAuditTrailIntegrity(chain);

  assert.equal(report.integrityStatus, 'INTACT');
  assert.equal(report.checkedCount, 4);
  assert.equal(report.isEmpty, false);
  assert.equal(report.firstDivergentIndex, null);
  assert.deepEqual(report.anomalies, []);
  assert.equal(report.headHash, chain[3].entryHash);
  assert.match(report.reportDigestSha256, /^[0-9a-f]{64}$/);
});

test('[V4-ATIC-02] Handles empty audit_events log safely (INTACT by default, TAMPERED if requireNonEmpty)', () => {
  const emptyReport = verifyAuditTrailIntegrity([]);
  assert.equal(emptyReport.integrityStatus, 'INTACT');
  assert.equal(emptyReport.checkedCount, 0);
  assert.equal(emptyReport.isEmpty, true);
  assert.equal(emptyReport.headHash, DEFAULT_GENESIS_ANCHOR_HASH);
  assert.equal(emptyReport.firstDivergentIndex, null);

  const strictEmpty = verifyAuditTrailIntegrity([], { requireNonEmpty: true });
  assert.equal(strictEmpty.integrityStatus, 'TAMPERED');
  assert.equal(strictEmpty.anomalies[0].code, 'MALFORMED_RECORD');
});

test('[V4-ATIC-03] Detects single-field payload tampering with HASH_MISMATCH at exact firstDivergentIndex', () => {
  const chain = buildValidChain(4);
  const tampered = chain.map((rec, idx) =>
    idx === 2 ? { ...rec, payload: { ...rec.payload, shiftSeq: 999 } } : rec
  );

  const report = verifyAuditTrailIntegrity(tampered);
  assert.equal(report.integrityStatus, 'TAMPERED');
  assert.equal(report.firstDivergentIndex, 2);
  assert.equal(report.anomalies[0].code, 'HASH_MISMATCH');
  assert.equal(report.anomalies[0].seq, 3);
});

test('[V4-ATIC-04] Flags deleted middle record with both SEQUENCE_GAP and CHAIN_BREAK', () => {
  const chain = buildValidChain(4);
  const withDeletedMiddle = [chain[0], chain[1], chain[3]];

  const report = verifyAuditTrailIntegrity(withDeletedMiddle);
  assert.equal(report.integrityStatus, 'TAMPERED');
  assert.equal(report.firstDivergentIndex, 2);

  const codes = new Set(report.anomalies.map((a) => a.code));
  assert.equal(codes.has('SEQUENCE_GAP'), true);
  assert.equal(codes.has('CHAIN_BREAK'), true);
});

test('[V4-ATIC-05] Detects reordered events via SEQUENCE_GAP, CHAIN_BREAK, and TIMESTAMP_REGRESSION', () => {
  const chain = buildValidChain(4);
  const reordered = [chain[0], chain[2], chain[1], chain[3]];

  const report = verifyAuditTrailIntegrity(reordered);
  assert.equal(report.integrityStatus, 'TAMPERED');
  assert.equal(report.firstDivergentIndex, 1);

  const codes = new Set(report.anomalies.map((a) => a.code));
  assert.equal(codes.has('SEQUENCE_GAP'), true);
  assert.equal(codes.has('CHAIN_BREAK'), true);
  assert.equal(codes.has('TIMESTAMP_REGRESSION'), true);
});

test('[V4-ATIC-06] Flags duplicate eventId across chain entries with DUPLICATE_EVENT_ID', () => {
  const chain = buildValidChain(3);
  // Re-chain with duplicate eventId on index 2 while keeping hashes internally valid
  const dupBase: Omit<AuditEventRecord, 'entryHash'> = {
    ...chain[2],
    eventId: chain[0].eventId,
  };
  const dupEntry: AuditEventRecord = {
    ...dupBase,
    entryHash: computeAuditEntryHash(dupBase),
  };

  const report = verifyAuditTrailIntegrity([chain[0], chain[1], dupEntry]);
  assert.equal(report.integrityStatus, 'TAMPERED');
  assert.equal(report.firstDivergentIndex, 2);
  assert.ok(report.anomalies.some((a) => a.code === 'DUPLICATE_EVENT_ID'));
});

test('[V4-ATIC-07] Enforces monotonic UTC timestamps within configurable clockSkewToleranceMs', () => {
  const e1Base: Omit<AuditEventRecord, 'entryHash'> = {
    eventId: 'evt-ts-1',
    tenantId: 'tenant-hyd-hotel-01',
    seq: 1,
    occurredAtIso: '2027-01-01T00:05:00.000Z',
    actorId: 'actor-admin-01',
    actorRole: 'ADMIN',
    action: 'CREATE',
    payload: { ok: true },
    prevHash: DEFAULT_GENESIS_ANCHOR_HASH,
  };
  const e1: AuditEventRecord = { ...e1Base, entryHash: computeAuditEntryHash(e1Base) };

  // 1500ms backward skew
  const e2Base: Omit<AuditEventRecord, 'entryHash'> = {
    eventId: 'evt-ts-2',
    tenantId: 'tenant-hyd-hotel-01',
    seq: 2,
    occurredAtIso: '2027-01-01T00:04:58.500Z',
    actorId: 'actor-buyer-01',
    actorRole: 'BUYER',
    action: 'UPDATE',
    payload: { ok: true },
    prevHash: e1.entryHash,
  };
  const e2: AuditEventRecord = { ...e2Base, entryHash: computeAuditEntryHash(e2Base) };

  // Within 2000ms skew tolerance -> INTACT
  assert.equal(
    verifyAuditTrailIntegrity([e1, e2], { clockSkewToleranceMs: 2000 }).integrityStatus,
    'INTACT'
  );

  // Exceeds 500ms skew tolerance -> TAMPERED (TIMESTAMP_REGRESSION)
  const strictRes = verifyAuditTrailIntegrity([e1, e2], { clockSkewToleranceMs: 500 });
  assert.equal(strictRes.integrityStatus, 'TAMPERED');
  assert.equal(strictRes.firstDivergentIndex, 1);
  assert.ok(strictRes.anomalies.some((a) => a.code === 'TIMESTAMP_REGRESSION'));
});

test('[V4-ATIC-08] Rejects forbidden SYSTEM and OPERATOR actor roles even on validly hashed records', () => {
  for (const badRole of ['SYSTEM', 'OPERATOR']) {
    const base: Omit<AuditEventRecord, 'entryHash'> = {
      eventId: `evt-role-${badRole}`,
      tenantId: 'tenant-hyd-hotel-01',
      seq: 1,
      occurredAtIso: '2027-01-01T00:00:00.000Z',
      actorId: 'actor-bad-01',
      actorRole: badRole,
      action: 'MUTATE',
      payload: { ok: false },
      prevHash: DEFAULT_GENESIS_ANCHOR_HASH,
    };
    const rec: AuditEventRecord = { ...base, entryHash: computeAuditEntryHash(base) };
    const report = verifyAuditTrailIntegrity([rec]);

    assert.equal(report.integrityStatus, 'TAMPERED');
    assert.equal(report.firstDivergentIndex, 0);
    assert.ok(report.anomalies.some((a) => a.code === 'FORBIDDEN_ACTOR_ROLE'));
  }
});

test('[V4-ATIC-09] Fails closed with CHAIN_BREAK when genesis anchor hash mismatches record 0 prevHash', () => {
  const customAnchor = 'f'.repeat(64);
  const chain = buildValidChain(2, DEFAULT_GENESIS_ANCHOR_HASH);

  const report = verifyAuditTrailIntegrity(chain, { genesisAnchorHash: customAnchor });
  assert.equal(report.integrityStatus, 'TAMPERED');
  assert.equal(report.firstDivergentIndex, 0);
  assert.equal(report.anomalies[0].code, 'CHAIN_BREAK');
});

test('[V4-ATIC-10] Emits deterministic reportDigestSha256 and classifies pure sequence offset as GAP_DETECTED', () => {
  const chain = buildValidChain(3);
  const r1 = verifyAuditTrailIntegrity(chain);
  const r2 = verifyAuditTrailIntegrity(chain);
  assert.equal(r1.reportDigestSha256, r2.reportDigestSha256);

  // Pure expectedStartSeq mismatch with valid hashes yields GAP_DETECTED
  const gapReport = verifyAuditTrailIntegrity(chain, { expectedStartSeq: 10 });
  assert.equal(gapReport.integrityStatus, 'GAP_DETECTED');
  assert.equal(gapReport.firstDivergentIndex, 0);
  assert.ok(gapReport.anomalies.every((a) => a.code === 'SEQUENCE_GAP'));
  assert.notEqual(gapReport.reportDigestSha256, r1.reportDigestSha256);
});

// ---------------------------------------------------------------------------
// Audit-fix regressions: payload keys named __proto__ are hashed, and '|' cannot
// make two distinct (actorRole, action) tuples share one hash preimage.
// ---------------------------------------------------------------------------

const auditGenesis = DEFAULT_GENESIS_ANCHOR_HASH;

function auditRecord(overrides: Partial<AuditEventRecord> = {}): AuditEventRecord {
  const base = {
    eventId: 'evt-audit-001',
    tenantId: 'tenant-audit-01',
    seq: 1,
    occurredAtIso: '2027-01-01T00:00:00Z',
    actorId: 'actor-audit-01',
    actorRole: 'ADMIN',
    action: 'TENANT_SUSPEND',
    payload: { reason: 'review' },
    prevHash: auditGenesis,
  };
  const merged = { ...base, ...overrides };
  return { ...merged, entryHash: computeAuditEntryHash(merged) };
}

test('R1. A forged "__proto__" payload key is detected (previously hashed identically)', () => {
  const honest = auditRecord();
  const forged = {
    ...honest,
    payload: JSON.parse('{"reason":"review","__proto__":{"adminOverride":true}}') as Record<string, unknown>,
  };
  assert.notEqual(
    computeAuditEntryHash({ ...honest, payload: forged.payload }),
    honest.entryHash,
    'a __proto__ key must change the canonical hash'
  );
  const report = verifyAuditTrailIntegrity([forged]);
  assert.equal(report.integrityStatus, 'TAMPERED');
  assert.ok(report.anomalies.some((a) => a.code === 'HASH_MISMATCH'));
});

test('R2. Pipe characters in action/actorRole are malformed, closing the preimage ambiguity', () => {
  const piped = auditRecord({ action: 'X|Y' });
  const report = verifyAuditTrailIntegrity([piped]);
  assert.notEqual(report.integrityStatus, 'INTACT');
  assert.ok(report.anomalies.some((a) => a.code === 'MALFORMED_RECORD'));
});
