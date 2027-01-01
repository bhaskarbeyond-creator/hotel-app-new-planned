import assert from 'node:assert/strict';
import test from 'node:test';
import { WAVE_C_REGISTRY } from '../navigation/waveC/registry';
import { createSessionGenRef } from './gm25/gm25HttpCore';
import {
  readReceipts,
  writeLocal,
  readPlans,
  resolveWaveCReceiptDigest,
  type LocalReceipt,
} from './waveCBindingsClient.ts';
import type { WaveCContract } from '../navigation/waveC/contracts';

const ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const DIGEST = 'a'.repeat(64);
const ENVELOPE = 'b'.repeat(64);

function contract(id: string): WaveCContract {
  const c = WAVE_C_REGISTRY.find((x) => x.id === id);
  assert.ok(c, `registry entry ${id} must exist`);
  return c;
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function ctxFor(data: unknown) {
  return {
    sessionGenRef: createSessionGenRef(),
    csrfToken: 'unit-test-csrf-token-0123456789abcdef',
    fetchImpl: (() => Promise.resolve(jsonResponse(data))) as never,
  };
}

test('[WC-RECEIPT-01] minimal binding receipt {id,status,version} still parses (zero regression)', async () => {
  const c = contract('agency.settlements.exports');
  const r = await writeLocal(c, ctxFor({ id: ID, status: 'SAVED', version: 1 }), 'POST', {});
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.ok && r.data.status, 'SAVED');
  assert.equal(r.ok && r.data.version, 1);
  assert.equal(resolveWaveCReceiptDigest(r.ok ? r.data : ({} as LocalReceipt)), null, 'no digest sent -> honest unknown, never fabricated');
});

test('[WC-RECEIPT-02] presenter-safe decision evidence parses and is surfaced honestly', async () => {
  const c = contract('agency.settlements.exports');
  const receipt = {
    id: ID,
    status: 'APPROVED',
    version: 2,
    decisionSha256: DIGEST,
    presenterEnvelopeSha256: ENVELOPE,
    digestVerified: true,
    makerCheckerDistinct: true,
    intentDigest: DIGEST,
    proposedAt: '2027-01-01T10:00:00.000Z',
    decidedAt: '2027-01-01T10:05:00.000Z',
    decidedAtUtcIso: '2027-01-01T10:05:00.000Z',
    mfaIssuedAt: '2027-01-01T10:01:00.000Z',
    mfaExpiresAt: '2027-01-01T10:06:00.000Z',
    mfaConsumedAt: '2027-01-01T10:02:00.000Z',
    mfaStepUpExpiresAtUtcIso: null, // AGENCY/WORKER: presenter forces null
  };
  const r = await writeLocal(c, ctxFor(receipt), 'POST', {});
  assert.ok(r.ok);
  const data = (r as { ok: true; data: LocalReceipt }).data;
  assert.equal(data.decisionSha256, DIGEST);
  assert.equal(data.mfaStepUpExpiresAtUtcIso, null);
  assert.equal(data.mfaIssuedAt, '2027-01-01T10:01:00.000Z');
  assert.equal(data.proposedAt, '2027-01-01T10:00:00.000Z');
  assert.equal(data.decidedAt, '2027-01-01T10:05:00.000Z');
  assert.equal(data.intentDigest, DIGEST);
  assert.equal(resolveWaveCReceiptDigest(data), DIGEST, 'verified backend digest is surfaced verbatim');
  const list = await readReceipts(c, ctxFor([receipt]));
  assert.ok(list.ok);
  assert.equal((list as { ok: true; data: LocalReceipt[] }).data[0].decidedAtUtcIso, '2027-01-01T10:05:00.000Z');
});

test('[WC-RECEIPT-03] UNKNOWN/absent digests parse honestly and resolve to null (never fabricated)', async () => {
  const c = contract('agency.settlements.exports');
  for (const decisionSha256 of ['UNKNOWN', null, undefined]) {
    const raw = { id: ID, status: 'APPROVED', version: 2, ...(decisionSha256 === undefined ? {} : { decisionSha256 }) };
    const r = await writeLocal(c, ctxFor(raw), 'POST', {});
    assert.ok(r.ok, `decisionSha256=${String(decisionSha256)} must be accepted`);
    assert.equal(resolveWaveCReceiptDigest((r as { ok: true; data: LocalReceipt }).data), null);
  }
});

test('[WC-RECEIPT-04] fabricated or malformed digests are rejected fail-closed', async () => {
  const c = contract('agency.settlements.exports');
  const bad = ['A'.repeat(64), 'deadbeef', 'a'.repeat(63), 'a'.repeat(65), 'unknown', `${DIGEST} `, `${'g'.repeat(64)}`];
  for (const decisionSha256 of bad) {
    const r = await writeLocal(c, ctxFor({ id: ID, status: 'APPROVED', decisionSha256 }), 'POST', {});
    assert.ok(!r.ok, `malformed decisionSha256 ${JSON.stringify(decisionSha256)} must be rejected`);
    assert.equal(r.ok ? '' : (r as { code: string }).code, 'INVALID_RESPONSE');
  }
  for (const intentDigest of ['zz'.repeat(32), '']) {
    const r = await readReceipts(c, ctxFor([{ id: ID, status: 'SAVED', intentDigest }]));
    assert.ok(!r.ok, `malformed intentDigest ${JSON.stringify(intentDigest)} must be rejected`);
  }
  // A leaked grant hash under an unknown key must never enter the client (strictObject).
  const leaked = await readReceipts(c, ctxFor([{ id: ID, status: 'SAVED', grantHash: 'c'.repeat(64) }]));
  assert.ok(!leaked.ok, 'unknown receipt keys are rejected (no token material)');
});

test('[WC-RECEIPT-05] evidence timestamps use the strict presenter UTC ISO-8601 contract', async () => {
  const c = contract('agency.settlements.exports');
  const bad = [
    '2027-02-31T10:00:00.000Z', // calendar rollover
    '2027-01-01T10:00:00+00:00', // offset form
    '2027-01-01', // date only
    '2027-01-01 10:00:00Z', // missing T
    '2027-01-01T10:00:00.000000Z', // >3 fractional digits
    'not-a-timestamp',
  ];
  for (const decidedAt of bad) {
    const r = await readReceipts(c, ctxFor([{ id: ID, status: 'APPROVED', decidedAt }]));
    assert.ok(!r.ok, `malformed decidedAt ${JSON.stringify(decidedAt)} must be rejected`);
  }
  const good = await readReceipts(c, ctxFor([
    { id: ID, status: 'APPROVED', decidedAt: '2027-01-01T10:05:00Z' },
    { id: ID, status: 'APPROVED', decidedAt: '2027-01-01T10:05:00.123Z' },
  ]));
  assert.ok(good.ok, 'second-precision and millisecond ISO forms must be accepted');
});

test('[WC-RECEIPT-06] queue plan rows with batch2 evidence projection still parse (paging test R7 shape)', async () => {
  const c = contract('admin.approvals.waivers');
  const decided = {
    id: ID,
    version: 2,
    makerIsCurrentUser: false,
    description: 'Independent review',
    status: 'APPROVED',
    disputeRef: ID,
    reason: 'Reviewed',
    priorValue: null,
    requestedValue: null,
    amount_paise: '9007199254740993',
    proposedAt: '2027-01-01T10:00:00.000Z',
    decidedAt: '2027-01-01T10:05:00.000Z',
    intentDigest: DIGEST,
    mfaIssuedAt: '2027-01-01T10:01:00.000Z',
    mfaExpiresAt: '2027-01-01T10:06:00.000Z',
    mfaConsumedAt: '2027-01-01T10:02:00.000Z',
  };
  const pending = {
    id: 'ffffffff-eeee-4ddd-8ccc-bbbbbbbbbbbb',
    version: 1,
    makerIsCurrentUser: true,
    description: 'Pending proposal',
    status: 'PENDING',
    disputeRef: ID,
    reason: null,
    priorValue: null,
    requestedValue: null,
    amount_paise: null,
    proposedAt: null,
    decidedAt: null,
    intentDigest: null,
    mfaIssuedAt: null,
    mfaExpiresAt: null,
    mfaConsumedAt: null,
  };
  const r = await readPlans(c, ctxFor([decided, pending]));
  assert.ok(r.ok, 'decided + pending queue rows must parse');
  const rows = (r as unknown as { ok: true; data: Array<Record<string, unknown>> }).data;
  assert.equal(rows[0].intentDigest, DIGEST);
  assert.equal(rows[0].mfaExpiresAt, '2027-01-01T10:06:00.000Z');
  assert.equal(rows[1].mfaExpiresAt, null, 'pending rows must not invent MFA values');
});
