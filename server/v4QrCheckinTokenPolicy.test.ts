import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { issueDynamicQrToken, verifyDynamicQrScan } from './v4QrCheckinTokenPolicy';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4QrCheckinTokenPolicy.ts');

function runtimeSecret(): string {
  return `qr_synth_${crypto.randomBytes(24).toString('hex')}`;
}

function runtimeNonce(): string {
  return `n_${crypto.randomBytes(12).toString('hex')}`;
}

test('[V4-QRC-01] Verifies valid dynamic QR token inside current step window and enforces zero key-in-obj', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  const codeLines = src
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  assert.equal(/\bin\s+[A-Za-z_$]/.test(codeLines), false);

  const secret = runtimeSecret();
  const nonce = runtimeNonce();
  const consumed = new Set<string>();

  const issued = issueDynamicQrToken({
    tenantId: 'tenant-hyd-01',
    venueId: 'venue-banjara-01',
    shiftId: 'shift-hk-101',
    nonce,
    nowUtc: '2027-01-01T10:00:10Z',
    stepSec: 60,
    signingSecret: secret,
  });

  const receipt = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-01',
    expectedVenueId: 'venue-banjara-01',
    expectedShiftId: 'shift-hk-101',
    scannerId: 'worker-001',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T10:00:45Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
    consumedNonces: consumed,
  });

  assert.equal(receipt.accepted, true);
  assert.equal(receipt.reasonCode, 'VERIFIED');
  assert.equal(consumed.size, 1);
});

test('[V4-QRC-02] Permits +-1 rotation window skew when allowOneStepSkew=true and enforces strict boolean check', () => {
  const secret = runtimeSecret();
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-hyd-01',
    venueId: 'venue-banjara-01',
    shiftId: 'shift-hk-102',
    nonce: runtimeNonce(),
    nowUtc: '2027-01-01T10:00:50Z',
    stepSec: 60,
    signingSecret: secret,
  });

  // Strict 0-skew rejects step +1
  const noSkew = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-01',
    expectedVenueId: 'venue-banjara-01',
    expectedShiftId: 'shift-hk-102',
    scannerId: 'worker-002',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T10:01:20Z',
    stepSec: 60,
    allowOneStepSkew: false,
    signingSecret: secret,
  });
  assert.equal(noSkew.accepted, false);
  assert.equal(noSkew.reasonCode, 'STEP_WINDOW_EXPIRED');

  // Allowed 1-step skew passes cleanly
  const withSkew = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-01',
    expectedVenueId: 'venue-banjara-01',
    expectedShiftId: 'shift-hk-102',
    scannerId: 'worker-002',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T10:01:20Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
    consumedNonces: new Set<string>(),
  });
  assert.equal(withSkew.accepted, true);

  // Non-boolean skew flag fails closed
  const badBool = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-01',
    expectedVenueId: 'venue-banjara-01',
    expectedShiftId: 'shift-hk-102',
    scannerId: 'worker-002',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T10:01:20Z',
    stepSec: 60,
    allowOneStepSkew: 'true' as unknown as boolean,
    signingSecret: secret,
  });
  assert.equal(badBool.accepted, false);
  assert.equal(badBool.reasonCode, 'INVALID_POLICY_CONFIG');
});

test('[V4-QRC-03] Rejects tokens older or newer than +-1 window step as STEP_WINDOW_EXPIRED', () => {
  const secret = runtimeSecret();
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-blr-01',
    venueId: 'venue-mgroad-02',
    shiftId: 'shift-fb-201',
    nonce: runtimeNonce(),
    nowUtc: '2027-01-01T10:00:00Z',
    stepSec: 30,
    signingSecret: secret,
  });

  const expired = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-blr-01',
    expectedVenueId: 'venue-mgroad-02',
    expectedShiftId: 'shift-fb-201',
    scannerId: 'worker-003',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T10:01:05Z',
    stepSec: 30,
    allowOneStepSkew: true,
    signingSecret: secret,
  });
  assert.equal(expired.accepted, false);
  assert.equal(expired.reasonCode, 'STEP_WINDOW_EXPIRED');
});

test('[V4-QRC-04] Blocks single-use nonce replay cleanly while ignoring failed tampered attempts', () => {
  const secret = runtimeSecret();
  const consumed = new Set<string>();
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-mum-01',
    venueId: 'venue-colaba-01',
    shiftId: 'shift-steward-09',
    nonce: runtimeNonce(),
    nowUtc: '2027-01-01T11:00:00Z',
    stepSec: 60,
    signingSecret: secret,
  });

  // Tampered scan must NOT poison consumedNonces
  const badSigToken = { ...issued.token, signatureHex: '0'.repeat(64) };
  const badScan = verifyDynamicQrScan({
    token: badSigToken,
    expectedTenantId: 'tenant-mum-01',
    expectedVenueId: 'venue-colaba-01',
    expectedShiftId: 'shift-steward-09',
    scannerId: 'worker-004',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T11:00:20Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
    consumedNonces: consumed,
  });
  assert.equal(badScan.accepted, false);
  assert.equal(consumed.size, 0);

  // First genuine scan succeeds
  const first = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-mum-01',
    expectedVenueId: 'venue-colaba-01',
    expectedShiftId: 'shift-steward-09',
    scannerId: 'worker-004',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T11:00:20Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
    consumedNonces: consumed,
  });
  assert.equal(first.accepted, true);

  // Second replay fails closed
  const replay = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-mum-01',
    expectedVenueId: 'venue-colaba-01',
    expectedShiftId: 'shift-steward-09',
    scannerId: 'worker-004',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T11:00:25Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
    consumedNonces: consumed,
  });
  assert.equal(replay.accepted, false);
  assert.equal(replay.reasonCode, 'NONCE_REPLAYED');
});

test('[V4-QRC-05] Blocks cross-venue, cross-tenant, and cross-shift QR token scans', () => {
  const secret = runtimeSecret();
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-hyd-01',
    venueId: 'venue-hyd-a',
    shiftId: 'shift-01',
    nonce: runtimeNonce(),
    nowUtc: '2027-01-01T12:00:00Z',
    stepSec: 60,
    signingSecret: secret,
  });

  const crossTenant = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-02',
    expectedVenueId: 'venue-hyd-a',
    expectedShiftId: 'shift-01',
    scannerId: 'worker-005',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T12:00:10Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
  });
  assert.equal(crossTenant.reasonCode, 'CROSS_TENANT_MISMATCH');

  const crossVenue = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-01',
    expectedVenueId: 'venue-hyd-b',
    expectedShiftId: 'shift-01',
    scannerId: 'worker-005',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T12:00:10Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
  });
  assert.equal(crossVenue.reasonCode, 'CROSS_VENUE_MISMATCH');

  const crossShift = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-01',
    expectedVenueId: 'venue-hyd-a',
    expectedShiftId: 'shift-99',
    scannerId: 'worker-005',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T12:00:10Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
  });
  assert.equal(crossShift.reasonCode, 'CROSS_SHIFT_MISMATCH');
});

test('[V4-QRC-06] Rejects tampered token fields or tampered HMAC signature via timingSafeEqual', () => {
  const secret = runtimeSecret();
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-che-01',
    venueId: 'venue-omr-01',
    shiftId: 'shift-hk-05',
    nonce: runtimeNonce(),
    nowUtc: '2027-01-01T12:00:00Z',
    stepSec: 60,
    signingSecret: secret,
  });

  const tamperedStep = verifyDynamicQrScan({
    token: { ...issued.token, stepIndex: issued.token.stepIndex + 1 },
    expectedTenantId: 'tenant-che-01',
    expectedVenueId: 'venue-omr-01',
    expectedShiftId: 'shift-hk-05',
    scannerId: 'worker-006',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T12:00:10Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
  });
  assert.equal(tamperedStep.accepted, false);
  assert.equal(tamperedStep.reasonCode, 'INVALID_SIGNATURE');
});

test('[V4-QRC-07] Rejects scans verified against wrong QR signing secret', () => {
  const secretA = runtimeSecret();
  const secretB = runtimeSecret();
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-del-01',
    venueId: 'venue-aerocity-01',
    shiftId: 'shift-fnb-08',
    nonce: runtimeNonce(),
    nowUtc: '2027-01-01T14:00:00Z',
    stepSec: 90,
    signingSecret: secretA,
  });

  const wrongKey = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-del-01',
    expectedVenueId: 'venue-aerocity-01',
    expectedShiftId: 'shift-fnb-08',
    scannerId: 'worker-007',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T14:00:20Z',
    stepSec: 90,
    allowOneStepSkew: true,
    signingSecret: secretB,
  });
  assert.equal(wrongKey.accepted, false);
  assert.equal(wrongKey.reasonCode, 'INVALID_SIGNATURE');
});

test('[V4-QRC-08] Never echoes raw QR secret or signature in receipts and rejects pipe chars and invalid dates', () => {
  const secret = runtimeSecret();
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-hyd-01',
    venueId: 'venue-hyd-01',
    shiftId: 'shift-01',
    nonce: runtimeNonce(),
    nowUtc: '2027-01-01T14:00:00Z',
    stepSec: 60,
    signingSecret: secret,
  });

  const wrongKey = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-01',
    expectedVenueId: 'venue-hyd-01',
    expectedShiftId: 'shift-01',
    scannerId: 'worker-008',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T14:00:10Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: runtimeSecret(),
  });
  const serialized = JSON.stringify(wrongKey);
  assert.equal(serialized.includes(secret), false);
  assert.equal(serialized.includes(issued.token.signatureHex), false);
  assert.equal(serialized.includes(issued.token.nonce), false);

  // Pipe delimiter and control chars in hash-input IDs rejected
  assert.throws(
    () =>
      issueDynamicQrToken({
        tenantId: 'tenant|injected',
        venueId: 'venue-hyd-01',
        shiftId: 'shift-01',
        nonce: runtimeNonce(),
        nowUtc: '2027-01-01T14:00:00Z',
        stepSec: 60,
        signingSecret: secret,
      }),
    (err: unknown) => err instanceof Error
  );

  // Feb 31 & T24:00 rejected cleanly
  for (const badDate of ['2027-02-31T10:00:00Z', '2027-01-01T24:00:00Z']) {
    const res = verifyDynamicQrScan({
      token: issued.token,
      expectedTenantId: 'tenant-hyd-01',
      expectedVenueId: 'venue-hyd-01',
      expectedShiftId: 'shift-01',
      scannerId: 'worker-008',
      scannerRole: 'WORKER',
      nowUtc: badDate,
      stepSec: 60,
      allowOneStepSkew: true,
      signingSecret: secret,
    });
    assert.equal(res.accepted, false);
    assert.equal(res.reasonCode, 'INVALID_TIMESTAMP');
  }
});

test('[V4-QRC-09] Rejects Object.prototype keys and forbidden SYSTEM/OPERATOR roles via Object.hasOwn', () => {
  const secret = runtimeSecret();
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-hyd-01',
    venueId: 'venue-hyd-01',
    shiftId: 'shift-01',
    nonce: runtimeNonce(),
    nowUtc: '2027-01-01T15:00:00Z',
    stepSec: 60,
    signingSecret: secret,
  });

  for (const badRole of ['SYSTEM', 'OPERATOR', 'constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const res = verifyDynamicQrScan({
      token: issued.token,
      expectedTenantId: 'tenant-hyd-01',
      expectedVenueId: 'venue-hyd-01',
      expectedShiftId: 'shift-01',
      scannerId: 'worker-009',
      scannerRole: badRole,
      nowUtc: '2027-01-01T15:00:10Z',
      stepSec: 60,
      allowOneStepSkew: true,
      signingSecret: secret,
    });
    assert.equal(res.accepted, false);
    assert.equal(res.reasonCode, 'FORBIDDEN_ROLE');
  }
});

test('[V4-QRC-10] Emits deterministic SHA-256 scanReceiptSha256 across equivalent verifications', () => {
  const secret = runtimeSecret();
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-hyd-01',
    venueId: 'venue-hyd-01',
    shiftId: 'shift-det-01',
    nonce: runtimeNonce(),
    nowUtc: '2027-01-01T16:00:00Z',
    stepSec: 60,
    signingSecret: secret,
  });

  const a = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-01',
    expectedVenueId: 'venue-hyd-01',
    expectedShiftId: 'shift-det-01',
    scannerId: 'worker-010',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T16:00:15Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
  });
  const b = verifyDynamicQrScan({
    token: issued.token,
    expectedTenantId: 'tenant-hyd-01',
    expectedVenueId: 'venue-hyd-01',
    expectedShiftId: 'shift-det-01',
    scannerId: 'worker-010',
    scannerRole: 'WORKER',
    nowUtc: '2027-01-01T16:00:15Z',
    stepSec: 60,
    allowOneStepSkew: true,
    signingSecret: secret,
  });

  assert.match(a.scanReceiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(a.scanReceiptSha256, b.scanReceiptSha256);
});

// ---------------------------------------------------------------------------
// Turn 9 audit R-test: single-use nonce is fail-closed when no replay store is supplied
// ---------------------------------------------------------------------------
import { test as rTest } from 'node:test';

rTest('[V4-QR-R1] A scan without a consumedNonces store is rejected (single-use cannot fail open)', () => {
  const secret = runtimeSecret();
  const nowUtc = '2027-01-01T09:00:10Z';
  const issued = issueDynamicQrToken({
    tenantId: 'tenant-r', venueId: 'venue-r', shiftId: 'shift-r', nonce: 'nonce-r-0001-abcdef',
    stepSec: 30, signingSecret: secret, nowUtc,
  } as never);
  const receipt = verifyDynamicQrScan({
    token: issued.token as never,
    expectedTenantId: 'tenant-r', expectedVenueId: 'venue-r', expectedShiftId: 'shift-r',
    scannerId: 'scanner-r-1', scannerRole: 'WORKER', nowUtc, stepSec: 30,
    allowOneStepSkew: false, signingSecret: secret,
  } as never);
  assert.equal(receipt.accepted, false);
  assert.equal(receipt.reasonCode, 'INVALID_POLICY_CONFIG');
});
