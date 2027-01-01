import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { presentDecisionReceipt } from './v4DecisionReceiptPresenter';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4DecisionReceiptPresenter.ts');

function validDigestHex(seed: string): string {
  return crypto.createHash('sha256').update(seed, 'utf8').digest('hex');
}

function makeRow(overrides: Partial<Parameters<typeof presentDecisionReceipt>[0]> = {}) {
  return {
    receiptId: 'rcpt-2027-001',
    tenantId: 'tenant-hyd-hotel-01',
    actionType: 'TENANT_SUSPENSION',
    outcome: 'APPROVED',
    makerId: 'adm-maker-01',
    makerRole: 'ADMIN',
    checkerId: 'adm-checker-02',
    checkerRole: 'ADMIN',
    decisionSha256: validDigestHex('approved-row-001').toUpperCase(),
    decidedAtUtcIso: '2027-01-01T10:15:00Z',
    mfaStepUpExpiresAtUtcIso: '2027-01-01T10:25:00Z',
    ...overrides,
  };
}

test('[V4-DRP-01] Presents complete verified ADMIN/BUYER decision receipt and enforces zero key-in-obj', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  const codeLines = src
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  assert.equal(/\bin\s+[A-Za-z_$]/.test(codeLines), false);

  const res = presentDecisionReceipt(makeRow());
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.receipt.decisionSha256, validDigestHex('approved-row-001'));
    assert.equal(res.receipt.digestVerified, true);
    assert.equal(res.receipt.decidedAtUtcIso, '2027-01-01T10:15:00Z');
    assert.equal(res.receipt.mfaStepUpExpiresAtUtcIso, '2027-01-01T10:25:00Z');
    assert.equal(res.receipt.makerCheckerDistinct, true);
  }
});

test('[V4-DRP-02] Preserves missing or null decisionSha256 honestly as UNKNOWN without fabrication', () => {
  for (const absent of [undefined, null, '', 'UNKNOWN']) {
    const res = presentDecisionReceipt(makeRow({ decisionSha256: absent as string | null | undefined }));
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.receipt.decisionSha256, 'UNKNOWN');
      assert.equal(res.receipt.digestVerified, false);
    }
  }

  const malformed = presentDecisionReceipt(makeRow({ decisionSha256: 'not-a-sha256' }));
  assert.equal(malformed.ok, false);
  if (!malformed.ok) assert.equal(malformed.code, 'INVALID_DIGEST_FORMAT');
});

test('[V4-DRP-03] Keeps missing mfaStepUpExpiresAtUtcIso honestly null for ADMIN and BUYER', () => {
  const res = presentDecisionReceipt(
    makeRow({
      checkerRole: 'BUYER',
      mfaStepUpExpiresAtUtcIso: null,
    })
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.receipt.mfaStepUpExpiresAtUtcIso, null);
  }
});

test('[V4-DRP-04] Forces mfaStepUpExpiresAtUtcIso strictly null for AGENCY and WORKER roles', () => {
  for (const nonMfaRole of ['AGENCY', 'WORKER'] as const) {
    const res = presentDecisionReceipt(
      makeRow({
        checkerRole: nonMfaRole,
        mfaStepUpExpiresAtUtcIso: '2027-01-01T10:25:00Z',
      })
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.receipt.mfaStepUpExpiresAtUtcIso, null);
    }
  }
});

test('[V4-DRP-05] Flags case-variant same maker/checker identity cleanly as makerCheckerDistinct=false', () => {
  const res = presentDecisionReceipt(
    makeRow({
      makerId: 'Admin.Ops.01',
      checkerId: 'admin.ops.01',
    })
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.receipt.makerCheckerDistinct, false);
  }
});

test('[V4-DRP-06] Masks actor emails and phone numbers so zero raw PII leaks into receipt badges', () => {
  const rawEmail = 'kavita.hotelops@tajhyd.example.in';
  const rawPhone = '+919876543210';

  const res = presentDecisionReceipt(
    makeRow({
      makerId: rawEmail,
      checkerId: rawPhone,
    })
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    const serialized = JSON.stringify(res.receipt);
    assert.equal(serialized.includes(rawEmail), false);
    assert.equal(serialized.includes('tajhyd.example.in'), false);
    assert.equal(serialized.includes('9876543210'), false);
    assert.match(res.receipt.makerBadge, /^ADMIN:k\*\*\*#[0-9a-f]{6}$/);
    assert.match(res.receipt.checkerBadge, /^ADMIN:\*\*\*10#[0-9a-f]{6}$/);
  }
});

test('[V4-DRP-07] Fails closed on non-UTC offsets, malformed dates, or calendar-rollover timestamps', () => {
  for (const badIso of ['2027-01-01T10:15:00+05:30', '2027-02-30T10:15:00Z', 'not-a-timestamp']) {
    const res = presentDecisionReceipt(makeRow({ decidedAtUtcIso: badIso }));
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'INVALID_TIMESTAMP');
  }

  const badMfaIso = presentDecisionReceipt(makeRow({ mfaStepUpExpiresAtUtcIso: '2027-04-31T10:25:00Z' }));
  assert.equal(badMfaIso.ok, false);
  if (!badMfaIso.ok) assert.equal(badMfaIso.code, 'INVALID_TIMESTAMP');
});

test('[V4-DRP-08] Rejects forbidden SYSTEM and OPERATOR roles across maker and checker positions', () => {
  for (const forbidden of ['SYSTEM', 'OPERATOR']) {
    const resMaker = presentDecisionReceipt(makeRow({ makerRole: forbidden }));
    assert.equal(resMaker.ok, false);
    if (!resMaker.ok) assert.equal(resMaker.code, 'FORBIDDEN_ROLE');

    const resChecker = presentDecisionReceipt(makeRow({ checkerRole: forbidden }));
    assert.equal(resChecker.ok, false);
    if (!resChecker.ok) assert.equal(resChecker.code, 'FORBIDDEN_ROLE');
  }
});

test('[V4-DRP-09] Protects role and outcome registries from Object.prototype keys via Object.hasOwn', () => {
  for (const protoKey of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const badRole = presentDecisionReceipt(makeRow({ makerRole: protoKey }));
    assert.equal(badRole.ok, false);
    if (!badRole.ok) assert.equal(badRole.code, 'FORBIDDEN_ROLE');

    const badOutcome = presentDecisionReceipt(makeRow({ outcome: protoKey }));
    assert.equal(badOutcome.ok, false);
    if (!badOutcome.ok) assert.equal(badOutcome.code, 'INVALID_OUTCOME');
  }
});

test('[V4-DRP-10] Emits deterministic presenterEnvelopeSha256 across repeated presentations', () => {
  const row = makeRow({ decisionSha256: null, mfaStepUpExpiresAtUtcIso: null });
  const a = presentDecisionReceipt(row);
  const b = presentDecisionReceipt(row);
  const c = presentDecisionReceipt(makeRow({ decisionSha256: null, mfaStepUpExpiresAtUtcIso: null, outcome: 'REJECTED' }));

  assert.equal(a.ok && b.ok && c.ok, true);
  if (a.ok && b.ok && c.ok) {
    assert.match(a.receipt.presenterEnvelopeSha256, /^[0-9a-f]{64}$/);
    assert.equal(a.receipt.presenterEnvelopeSha256, b.receipt.presenterEnvelopeSha256);
    assert.notEqual(a.receipt.presenterEnvelopeSha256, c.receipt.presenterEnvelopeSha256);
  }
});
