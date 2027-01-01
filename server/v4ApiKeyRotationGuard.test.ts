import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ApiKeyRotationGuardError,
  buildDeterministicAuditReceipt,
  computeApiKeySha256,
  issueApiKeyRecord,
  revokeApiKeyImmediately,
  rotateApiKeyPair,
  verifyPresentedApiKey,
} from './v4ApiKeyRotationGuard';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4ApiKeyRotationGuard.ts');

function syntheticRawKey(): string {
  return `ak_synth_${crypto.randomBytes(24).toString('hex')}`;
}

function adminGov(overrides: Partial<Parameters<typeof issueApiKeyRecord>[0]['governance']> = {}) {
  return {
    makerId: 'admin-maker-01',
    makerRole: 'ADMIN',
    checkerId: 'admin-checker-02',
    checkerRole: 'ADMIN',
    checkerMfaVerified: true,
    checkerMfaVerifiedAtUtc: '2027-01-01T09:55:00Z',
    ...overrides,
  };
}

test('[V4-AKR-01] Issues hashed-only API key record without ever storing raw secret or using key-in-obj', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  const codeOnly = src
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  assert.equal(/\bin\s+[A-Za-z_$]/.test(codeOnly), false);

  const rawKey = syntheticRawKey();
  const { record, auditReceipt } = issueApiKeyRecord({
    keyId: 'key-hyd-001',
    tenantId: 'tenant-hyd-hotel-01',
    ownerRole: 'AGENCY',
    rawKey,
    scopes: ['webhooks:deliver', 'shifts:read'],
    nowUtc: '2027-01-01T10:00:00Z',
    expiresAtUtc: '2027-06-01T10:00:00Z',
    governance: adminGov(),
  });

  const serialized = JSON.stringify({ record, auditReceipt });
  assert.equal(serialized.includes(rawKey), false, 'Raw secret must never be persisted');
  assert.equal(record.keyHashSha256, computeApiKeySha256(rawKey));
  assert.match(record.maskedPrefix, /^ak_syn\*{4}$/);
  assert.equal(record.status, 'ACTIVE');
});

test('[V4-AKR-02] Verifies valid key with timingSafeEqual and rejects tampered candidate key', () => {
  const rawKey = syntheticRawKey();
  const { record } = issueApiKeyRecord({
    keyId: 'key-hyd-002',
    tenantId: 'tenant-hyd-hotel-01',
    ownerRole: 'BUYER',
    rawKey,
    scopes: ['invoices:read'],
    nowUtc: '2027-01-01T10:00:00Z',
    expiresAtUtc: '2027-06-01T10:00:00Z',
    governance: adminGov(),
  });

  const valid = verifyPresentedApiKey([record], {
    candidateRawKey: rawKey,
    tenantId: 'tenant-hyd-hotel-01',
    requiredScope: 'invoices:read',
    nowUtc: '2027-01-02T10:00:00Z',
  });
  assert.deepEqual(valid, {
    ok: true,
    matchedKeyId: 'key-hyd-002',
    status: 'ACTIVE',
    ownerRole: 'BUYER',
  });

  const tampered = `${rawKey.slice(0, -1)}${rawKey.endsWith('0') ? '1' : '0'}`;
  const rejected = verifyPresentedApiKey([record], {
    candidateRawKey: tampered,
    tenantId: 'tenant-hyd-hotel-01',
    requiredScope: 'invoices:read',
    nowUtc: '2027-01-02T10:00:00Z',
  });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.code, 'KEY_NOT_FOUND');
});

test('[V4-AKR-03] Supports dual-key overlap inside <=7d grace window and expires old key afterward', () => {
  const oldKey = syntheticRawKey();
  const newKey = syntheticRawKey();

  const issued = issueApiKeyRecord({
    keyId: 'key-v1',
    tenantId: 'tenant-blr-01',
    ownerRole: 'AGENCY',
    rawKey: oldKey,
    scopes: ['webhooks:deliver', 'attendance:sync'],
    nowUtc: '2027-01-01T10:00:00Z',
    expiresAtUtc: '2027-06-01T10:00:00Z',
    governance: adminGov(),
  }).record;

  const { previousRecord, nextRecord } = rotateApiKeyPair(issued, {
    newKeyId: 'key-v2',
    newRawKey: newKey,
    nowUtc: '2027-02-01T10:00:00Z',
    graceHours: 72,
    newExpiresAtUtc: '2027-08-01T10:00:00Z',
    governance: adminGov({ checkerMfaVerifiedAtUtc: '2027-02-01T09:50:00Z' }),
  });

  const keyring = [previousRecord, nextRecord];

  // Both work during 72h grace window
  const oldDuringGrace = verifyPresentedApiKey(keyring, {
    candidateRawKey: oldKey,
    tenantId: 'tenant-blr-01',
    requiredScope: 'webhooks:deliver',
    nowUtc: '2027-02-03T10:00:00Z',
  });
  assert.equal(oldDuringGrace.ok, true);

  const newDuringGrace = verifyPresentedApiKey(keyring, {
    candidateRawKey: newKey,
    tenantId: 'tenant-blr-01',
    requiredScope: 'webhooks:deliver',
    nowUtc: '2027-02-03T10:00:00Z',
  });
  assert.equal(newDuringGrace.ok, true);

  // Past 72h grace window, old key fails closed while new key remains active
  const oldAfterGrace = verifyPresentedApiKey(keyring, {
    candidateRawKey: oldKey,
    tenantId: 'tenant-blr-01',
    requiredScope: 'webhooks:deliver',
    nowUtc: '2027-02-04T10:00:01Z',
  });
  assert.equal(oldAfterGrace.ok, false);
  if (!oldAfterGrace.ok) assert.equal(oldAfterGrace.code, 'GRACE_WINDOW_EXPIRED');

  const newAfterGrace = verifyPresentedApiKey(keyring, {
    candidateRawKey: newKey,
    tenantId: 'tenant-blr-01',
    requiredScope: 'webhooks:deliver',
    nowUtc: '2027-02-04T10:00:01Z',
  });
  assert.equal(newAfterGrace.ok, true);
});

test('[V4-AKR-04] Rejects rotation grace windows exceeding strict 7-day (168h) ceiling', () => {
  const issued = issueApiKeyRecord({
    keyId: 'key-cap-1',
    tenantId: 'tenant-mum-01',
    ownerRole: 'BUYER',
    rawKey: syntheticRawKey(),
    scopes: ['catalog:read'],
    nowUtc: '2027-01-01T10:00:00Z',
    expiresAtUtc: '2027-06-01T10:00:00Z',
    governance: adminGov(),
  }).record;

  assert.throws(
    () =>
      rotateApiKeyPair(issued, {
        newKeyId: 'key-cap-2',
        newRawKey: syntheticRawKey(),
        nowUtc: '2027-02-01T10:00:00Z',
        graceHours: 169,
        newExpiresAtUtc: '2027-08-01T10:00:00Z',
        governance: adminGov({ checkerMfaVerifiedAtUtc: '2027-02-01T09:50:00Z' }),
      }),
    (err: unknown) => err instanceof ApiKeyRotationGuardError && err.code === 'GRACE_WINDOW_EXCEEDED'
  );
});

test('[V4-AKR-05] Rejects expired API keys and malformed rollover UTC timestamps fail-closed', () => {
  const rawKey = syntheticRawKey();
  const issued = issueApiKeyRecord({
    keyId: 'key-exp-1',
    tenantId: 'tenant-del-01',
    ownerRole: 'AGENCY',
    rawKey,
    scopes: ['shifts:read'],
    nowUtc: '2027-01-01T10:00:00Z',
    expiresAtUtc: '2027-01-10T10:00:00Z',
    governance: adminGov(),
  }).record;

  const expiredCheck = verifyPresentedApiKey([issued], {
    candidateRawKey: rawKey,
    tenantId: 'tenant-del-01',
    requiredScope: 'shifts:read',
    nowUtc: '2027-01-10T10:00:00Z',
  });
  assert.equal(expiredCheck.ok, false);
  if (!expiredCheck.ok) assert.equal(expiredCheck.code, 'KEY_EXPIRED');

  const rolloverDate = verifyPresentedApiKey([issued], {
    candidateRawKey: rawKey,
    tenantId: 'tenant-del-01',
    requiredScope: 'shifts:read',
    nowUtc: '2027-02-30T10:00:00Z',
  });
  assert.equal(rolloverDate.ok, false);
  if (!rolloverDate.ok) assert.equal(rolloverDate.code, 'INVALID_TIMESTAMP');
});

test('[V4-AKR-06] Immediate hard revocation kills rotating key immediately even inside active grace window', () => {
  const oldKey = syntheticRawKey();
  const newKey = syntheticRawKey();

  const issued = issueApiKeyRecord({
    keyId: 'key-rev-old',
    tenantId: 'tenant-che-01',
    ownerRole: 'AGENCY',
    rawKey: oldKey,
    scopes: ['webhooks:deliver'],
    nowUtc: '2027-01-01T10:00:00Z',
    expiresAtUtc: '2027-06-01T10:00:00Z',
    governance: adminGov(),
  }).record;

  const { previousRecord, nextRecord } = rotateApiKeyPair(issued, {
    newKeyId: 'key-rev-new',
    newRawKey: newKey,
    nowUtc: '2027-02-01T10:00:00Z',
    graceHours: 120,
    newExpiresAtUtc: '2027-08-01T10:00:00Z',
    governance: adminGov({ checkerMfaVerifiedAtUtc: '2027-02-01T09:50:00Z' }),
  });

  const { record: killedOld } = revokeApiKeyImmediately(previousRecord, {
    nowUtc: '2027-02-01T12:00:00Z',
    reason: 'Suspected partner log leak during rollout',
    governance: adminGov({ checkerMfaVerifiedAtUtc: '2027-02-01T11:55:00Z' }),
  });

  assert.equal(killedOld.status, 'REVOKED');
  assert.equal(killedOld.graceEndsAtUtc, null);

  const checkOld = verifyPresentedApiKey([killedOld, nextRecord], {
    candidateRawKey: oldKey,
    tenantId: 'tenant-che-01',
    requiredScope: 'webhooks:deliver',
    nowUtc: '2027-02-01T12:05:00Z',
  });
  assert.equal(checkOld.ok, false);
  if (!checkOld.ok) assert.equal(checkOld.code, 'KEY_REVOKED');

  const checkNew = verifyPresentedApiKey([killedOld, nextRecord], {
    candidateRawKey: newKey,
    tenantId: 'tenant-che-01',
    requiredScope: 'webhooks:deliver',
    nowUtc: '2027-02-01T12:05:00Z',
  });
  assert.equal(checkNew.ok, true);
});

test('[V4-AKR-07] Rejects non-ADMIN governance and forbidden SYSTEM/OPERATOR roles', () => {
  for (const forbiddenRole of ['SYSTEM', 'OPERATOR']) {
    assert.throws(
      () =>
        issueApiKeyRecord({
          keyId: `key-forbid-${forbiddenRole}`,
          tenantId: 'tenant-hyd-01',
          ownerRole: forbiddenRole,
          rawKey: syntheticRawKey(),
          scopes: ['catalog:read'],
          nowUtc: '2027-01-01T10:00:00Z',
          expiresAtUtc: '2027-06-01T10:00:00Z',
          governance: adminGov(),
        }),
      (err: unknown) => err instanceof ApiKeyRotationGuardError && err.code === 'FORBIDDEN_ROLE'
    );
  }

  assert.throws(
    () =>
      issueApiKeyRecord({
        keyId: 'key-non-admin-gov',
        tenantId: 'tenant-hyd-01',
        ownerRole: 'AGENCY',
        rawKey: syntheticRawKey(),
        scopes: ['catalog:read'],
        nowUtc: '2027-01-01T10:00:00Z',
        expiresAtUtc: '2027-06-01T10:00:00Z',
        governance: adminGov({ checkerRole: 'AGENCY' }),
      }),
    (err: unknown) => err instanceof ApiKeyRotationGuardError && err.code === 'FORBIDDEN_ROLE'
  );
});

test('[V4-AKR-08] Rejects missing MFA step-up and same-admin maker===checker self-approval', () => {
  assert.throws(
    () =>
      issueApiKeyRecord({
        keyId: 'key-no-mfa',
        tenantId: 'tenant-hyd-01',
        ownerRole: 'BUYER',
        rawKey: syntheticRawKey(),
        scopes: ['payouts:read'],
        nowUtc: '2027-01-01T10:00:00Z',
        expiresAtUtc: '2027-06-01T10:00:00Z',
        governance: adminGov({ checkerMfaVerified: false }),
      }),
    (err: unknown) => err instanceof ApiKeyRotationGuardError && err.code === 'MFA_STEP_UP_REQUIRED'
  );

  assert.throws(
    () =>
      issueApiKeyRecord({
        keyId: 'key-self-approve',
        tenantId: 'tenant-hyd-01',
        ownerRole: 'BUYER',
        rawKey: syntheticRawKey(),
        scopes: ['payouts:read'],
        nowUtc: '2027-01-01T10:00:00Z',
        expiresAtUtc: '2027-06-01T10:00:00Z',
        governance: adminGov({ makerId: 'admin-same-01', checkerId: 'admin-same-01' }),
      }),
    (err: unknown) => err instanceof ApiKeyRotationGuardError && err.code === 'MAKER_CHECKER_VIOLATION'
  );
});

test('[V4-AKR-09] Rejects Object.prototype keys in scope allowlist via Object.hasOwn safety', () => {
  for (const protoKey of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.throws(
      () =>
        issueApiKeyRecord({
          keyId: 'key-proto-issue',
          tenantId: 'tenant-hyd-01',
          ownerRole: 'AGENCY',
          rawKey: syntheticRawKey(),
          scopes: [protoKey],
          nowUtc: '2027-01-01T10:00:00Z',
          expiresAtUtc: '2027-06-01T10:00:00Z',
          governance: adminGov(),
        }),
      (err: unknown) => err instanceof ApiKeyRotationGuardError && err.code === 'INVALID_SCOPE'
    );
  }

  const rawKey = syntheticRawKey();
  const issued = issueApiKeyRecord({
    keyId: 'key-proto-verify',
    tenantId: 'tenant-hyd-01',
    ownerRole: 'AGENCY',
    rawKey,
    scopes: ['catalog:read'],
    nowUtc: '2027-01-01T10:00:00Z',
    expiresAtUtc: '2027-06-01T10:00:00Z',
    governance: adminGov(),
  }).record;

  const verifyProto = verifyPresentedApiKey([issued], {
    candidateRawKey: rawKey,
    tenantId: 'tenant-hyd-01',
    requiredScope: 'constructor',
    nowUtc: '2027-01-02T10:00:00Z',
  });
  assert.equal(verifyProto.ok, false);
  if (!verifyProto.ok) assert.equal(verifyProto.code, 'INVALID_SCOPE');
});

test('[V4-AKR-10] Produces deterministic SHA-256 audit receipt regardless of input scope ordering', () => {
  const a = buildDeterministicAuditReceipt({
    action: 'ROTATE',
    keyId: 'key-det-2',
    relatedKeyId: 'key-det-1',
    tenantId: 'tenant-hyd-01',
    ownerRole: 'AGENCY',
    makerId: 'admin-maker-01',
    checkerId: 'admin-checker-02',
    timestampUtc: '2027-03-01T12:00:00Z',
    scopes: ['webhooks:deliver', 'shifts:read'],
  });
  const b = buildDeterministicAuditReceipt({
    action: 'ROTATE',
    keyId: 'key-det-2',
    relatedKeyId: 'key-det-1',
    tenantId: 'tenant-hyd-01',
    ownerRole: 'AGENCY',
    makerId: 'admin-maker-01',
    checkerId: 'admin-checker-02',
    timestampUtc: '2027-03-01T12:00:00Z',
    scopes: ['shifts:read', 'webhooks:deliver'],
  });
  const c = buildDeterministicAuditReceipt({
    action: 'REVOKE',
    keyId: 'key-det-2',
    relatedKeyId: 'key-det-1',
    tenantId: 'tenant-hyd-01',
    ownerRole: 'AGENCY',
    makerId: 'admin-maker-01',
    checkerId: 'admin-checker-02',
    timestampUtc: '2027-03-01T12:00:00Z',
    scopes: ['shifts:read', 'webhooks:deliver'],
  });

  assert.match(a.receiptHashSha256, /^[0-9a-f]{64}$/);
  assert.equal(a.receiptHashSha256, b.receiptHashSha256);
  assert.notEqual(a.receiptHashSha256, c.receiptHashSha256);
});

// ---- Audit wave 2 regression tests (R-numbered) ----
const R2_RAW_KEY = `ak_r2_${'Q'.repeat(30)}`;
const R2_NEW_KEY = `ak_r2_${'W'.repeat(30)}`;

function r2Governance(overrides: Record<string, unknown> = {}) {
  return {
    makerId: 'admin-maker-r2',
    makerRole: 'ADMIN',
    checkerId: 'admin-checker-r2',
    checkerRole: 'ADMIN',
    checkerMfaVerified: true,
    checkerMfaVerifiedAtUtc: '2027-01-01T09:55:00Z',
    ...overrides,
  };
}

function r2IssueArgs(overrides: Record<string, unknown> = {}) {
  return {
    keyId: 'key-r2-0001',
    tenantId: 'tenant-r2-01',
    ownerRole: 'AGENCY',
    rawKey: R2_RAW_KEY,
    scopes: ['webhooks:deliver'],
    nowUtc: '2027-01-01T10:00:00Z',
    expiresAtUtc: '2027-06-01T10:00:00Z',
    governance: r2Governance(),
    ...overrides,
  } as any;
}

test('R1. Issuance without a checker MFA timestamp is rejected (step-up must be provably fresh)', () => {
  const gov: any = r2Governance();
  delete gov.checkerMfaVerifiedAtUtc;
  assert.throws(
    () => issueApiKeyRecord(r2IssueArgs({ governance: gov })),
    (e: unknown) => e instanceof ApiKeyRotationGuardError && e.code === 'MFA_STEP_UP_REQUIRED',
  );
});

test('R2. Case-variant maker and checker IDs are treated as the same actor (four-eyes)', () => {
  assert.throws(
    () => issueApiKeyRecord(r2IssueArgs({ governance: r2Governance({ makerId: 'Admin-Maker-R2', checkerId: 'admin-maker-r2' }) })),
    (e: unknown) => e instanceof ApiKeyRotationGuardError && e.code === 'MAKER_CHECKER_VIOLATION',
  );
});

test('R3. Rotation cannot widen scopes beyond the current key scopes', () => {
  const { record } = issueApiKeyRecord(r2IssueArgs());
  assert.throws(
    () =>
      rotateApiKeyPair(record, {
        newKeyId: 'key-r2-0002',
        newRawKey: R2_NEW_KEY,
        scopes: ['webhooks:deliver', 'payouts:read'],
        nowUtc: '2027-02-01T10:00:00Z',
        graceHours: 24,
        newExpiresAtUtc: '2027-08-01T10:00:00Z',
        governance: r2Governance({ checkerMfaVerifiedAtUtc: '2027-02-01T09:50:00Z' }),
      }),
    (e: unknown) => e instanceof ApiKeyRotationGuardError && e.code === 'INVALID_SCOPE',
  );
});

test('R4. A rejected owner role is not echoed into the error (PAN-shaped input stays out)', () => {
  assert.throws(
    () => issueApiKeyRecord(r2IssueArgs({ ownerRole: 'ABCDE1234F' })),
    (e: unknown) => e instanceof ApiKeyRotationGuardError && !e.message.includes('ABCDE1234F'),
  );
});
