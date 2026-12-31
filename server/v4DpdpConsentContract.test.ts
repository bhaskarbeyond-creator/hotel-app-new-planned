import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DPDP_LEGAL_REVIEW_STATUS,
  assertConsentActive,
  evaluateErasureEligibility,
  type DpdpConsentRecord,
} from './v4DpdpConsentContract';

const TENANT_A = '00000000-0000-4000-8000-000000000010';
const TENANT_B = '00000000-0000-4000-8000-000000000020';
const USER_1 = '00000000-0000-4000-8000-000000000101';
const USER_2 = '00000000-0000-4000-8000-000000000202';
const BASE_NOW_MS = 1_750_000_000_000;

function makeConsent(overrides: Partial<DpdpConsentRecord> = {}): DpdpConsentRecord {
  return {
    id: 'consent-001',
    tenantId: TENANT_A,
    userId: USER_1,
    purpose: 'QR_GATE_ATTENDANCE',
    granted: true,
    withdrawnAtMs: null,
    expiresAtMs: BASE_NOW_MS + 86_400_000,
    ...overrides,
  };
}

test('[PACK-W36-01] assertConsentActive allows valid active consent and fails closed on missing, withdrawn, expired, purpose-mismatch, cross-user, and cross-tenant consent', () => {
  const active = assertConsentActive({
    consentRecord: makeConsent(),
    requiredPurpose: 'QR_GATE_ATTENDANCE',
    tenantId: TENANT_A,
    userId: USER_1,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(active.ok, true);
  if (active.ok) {
    assert.equal(active.status, 200);
    assert.equal(active.purpose, 'QR_GATE_ATTENDANCE');
    assert.equal(active.dpdpCounselApproved, false);
  }

  // 1. Missing consent record -> 403 CONSENT_REQUIRED
  const missing = assertConsentActive({
    consentRecord: null,
    requiredPurpose: 'QR_GATE_ATTENDANCE',
    tenantId: TENANT_A,
    userId: USER_1,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.status, 403);
    assert.equal(missing.error, 'CONSENT_REQUIRED');
    assert.equal(missing.reason, 'MISSING_RECORD');
  }

  // 2. Withdrawn consent -> 403 CONSENT_WITHDRAWN
  const withdrawn = assertConsentActive({
    consentRecord: makeConsent({ withdrawnAtMs: BASE_NOW_MS - 1_000 }),
    requiredPurpose: 'QR_GATE_ATTENDANCE',
    tenantId: TENANT_A,
    userId: USER_1,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(withdrawn.ok, false);
  if (!withdrawn.ok) {
    assert.equal(withdrawn.status, 403);
    assert.equal(withdrawn.error, 'CONSENT_WITHDRAWN');
    assert.equal(withdrawn.reason, 'WITHDRAWN');
  }

  // 3. Expired consent (at exact expiry boundary and past) -> 403 CONSENT_REQUIRED (EXPIRED)
  for (const nowAtOrPast of [BASE_NOW_MS + 86_400_000, BASE_NOW_MS + 86_400_001]) {
    const expired = assertConsentActive({
      consentRecord: makeConsent(),
      requiredPurpose: 'QR_GATE_ATTENDANCE',
      tenantId: TENANT_A,
      userId: USER_1,
      nowMs: nowAtOrPast,
    });
    assert.equal(expired.ok, false);
    if (!expired.ok) {
      assert.equal(expired.status, 403);
      assert.equal(expired.error, 'CONSENT_REQUIRED');
      assert.equal(expired.reason, 'EXPIRED');
    }
  }

  // 4. Purpose mismatch -> 403 CONSENT_REQUIRED (PURPOSE_MISMATCH)
  const wrongPurpose = assertConsentActive({
    consentRecord: makeConsent({ purpose: 'SHIFT_WHATSAPP_ALERTS' }),
    requiredPurpose: 'PAYOUT_SETTLEMENT',
    tenantId: TENANT_A,
    userId: USER_1,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(wrongPurpose.ok, false);
  if (!wrongPurpose.ok) {
    assert.equal(wrongPurpose.status, 403);
    assert.equal(wrongPurpose.error, 'CONSENT_REQUIRED');
    assert.equal(wrongPurpose.reason, 'PURPOSE_MISMATCH');
  }

  // 5. Cross-tenant consent -> 403 CONSENT_REQUIRED (TENANT_MISMATCH)
  const crossTenant = assertConsentActive({
    consentRecord: makeConsent({ tenantId: TENANT_B }),
    requiredPurpose: 'QR_GATE_ATTENDANCE',
    tenantId: TENANT_A,
    userId: USER_1,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(crossTenant.ok, false);
  if (!crossTenant.ok) {
    assert.equal(crossTenant.status, 403);
    assert.equal(crossTenant.error, 'CONSENT_REQUIRED');
    assert.equal(crossTenant.reason, 'TENANT_MISMATCH');
  }

  // 6. Cross-user consent -> 403 CONSENT_REQUIRED (USER_MISMATCH)
  const crossUser = assertConsentActive({
    consentRecord: makeConsent({ userId: USER_2 }),
    requiredPurpose: 'QR_GATE_ATTENDANCE',
    tenantId: TENANT_A,
    userId: USER_1,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(crossUser.ok, false);
  if (!crossUser.ok) {
    assert.equal(crossUser.status, 403);
    assert.equal(crossUser.error, 'CONSENT_REQUIRED');
    assert.equal(crossUser.reason, 'USER_MISMATCH');
  }
});

test('[PACK-W36-02] evaluateErasureEligibility preserves legal-hold and statutory tax/GST/financial/payroll records while allowing eligible PII erasure', () => {
  // 1. Active legal hold preserves even personal PII profiles -> LEGAL_HOLD_ACTIVE
  const heldProfile = evaluateErasureEligibility({
    recordType: 'WORKER_PROFILE',
    hasLegalHold: true,
    retentionExpiresAtMs: BASE_NOW_MS - 1_000,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(heldProfile.ok, true);
  assert.equal(heldProfile.erasable, false);
  assert.equal(heldProfile.action, 'PRESERVE');
  assert.equal(heldProfile.reason, 'LEGAL_HOLD_ACTIVE');
  assert.equal(heldProfile.dpdpCounselApproved, false);

  // 2. Statutory tax/GST/financial/payroll records remain preserved -> RETENTION_ACTIVE
  for (const statutoryType of [
    'TAX_LEDGER',
    'GST_INVOICE',
    'FINANCIAL_POSTING',
    'PAYROLL_LEDGER',
    'TDS_ENTRY',
  ]) {
    const activeStat = evaluateErasureEligibility({
      recordType: statutoryType,
      hasLegalHold: false,
      retentionExpiresAtMs: BASE_NOW_MS + 100_000,
      nowMs: BASE_NOW_MS,
    });
    assert.equal(activeStat.ok, true);
    assert.equal(activeStat.statutoryCategory, true);
    assert.equal(activeStat.erasable, false);
    assert.equal(activeStat.action, 'PRESERVE');
    assert.equal(activeStat.reason, 'RETENTION_ACTIVE');

    // Without explicit past expiry, statutory records also fail closed as RETENTION_ACTIVE
    const noExpiryStat = evaluateErasureEligibility({
      recordType: statutoryType,
      hasLegalHold: false,
      retentionExpiresAtMs: null,
      nowMs: BASE_NOW_MS,
    });
    assert.equal(noExpiryStat.erasable, false);
    assert.equal(noExpiryStat.reason, 'RETENTION_ACTIVE');
  }

  // 3. Personal PII profile with active retention lock stays preserved -> RETENTION_ACTIVE
  const activePersonal = evaluateErasureEligibility({
    recordType: 'WORKER_PROFILE',
    hasLegalHold: false,
    retentionExpiresAtMs: BASE_NOW_MS + 5_000,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(activePersonal.erasable, false);
  assert.equal(activePersonal.reason, 'RETENTION_ACTIVE');

  // 4. Personal PII profile with no legal hold and expired/no retention lock -> ERASURE_ELIGIBLE
  const erasableProfile = evaluateErasureEligibility({
    recordType: 'WORKER_PROFILE',
    hasLegalHold: false,
    retentionExpiresAtMs: BASE_NOW_MS - 1_000,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(erasableProfile.ok, true);
  assert.equal(erasableProfile.statutoryCategory, false);
  assert.equal(erasableProfile.erasable, true);
  assert.equal(erasableProfile.action, 'DELETE_OR_ANONYMIZE');
  assert.equal(erasableProfile.reason, 'ERASURE_ELIGIBLE');
  assert.equal(erasableProfile.dpdpCounselApproved, false);

  // 5. Unclassified record types fail closed
  const unknownType = evaluateErasureEligibility({
    recordType: 'UNKNOWN_CUSTOM_TABLE',
    hasLegalHold: false,
    retentionExpiresAtMs: BASE_NOW_MS - 1_000,
    nowMs: BASE_NOW_MS,
  });
  assert.equal(unknownType.ok, false);
  assert.equal(unknownType.erasable, false);
  assert.equal(unknownType.reason, 'UNCLASSIFIED_RECORD_TYPE');
});

test('[PACK-W36-03] Enforces honest non-live DPDP legal review disclaimer, zero raw PII fields, and zero reserved role refs', () => {
  assert.equal(DPDP_LEGAL_REVIEW_STATUS.dpdpCounselApproved, false);
  assert.equal(DPDP_LEGAL_REVIEW_STATUS.reviewStage, 'PENDING_LEGAL_COUNSEL_SIGNOFF');
  assert.match(DPDP_LEGAL_REVIEW_STATUS.disclaimer, /dpdpCounselApproved:\s*false/i);
  assert.match(DPDP_LEGAL_REVIEW_STATUS.disclaimer, /before live launch/i);

  const implSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4DpdpConsentContract.ts'),
    'utf8'
  );
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4DpdpConsentContract.test.ts'),
    'utf8'
  );
  const bannedRole = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(bannedRole), false);
  assert.equal(testSrc.includes(bannedRole), false);

  // Ensure zero raw PII field names appear in consent or retention contracts
  const rawPiiTokens = [
    `${'aadhaar'}${'Number'}`,
    `${'pan'}${'Number'}`,
    `${'bank'}${'AccountNumber'}`,
    `${'ifsc'}${'Code'}`,
  ];
  for (const rawPiiToken of rawPiiTokens) {
    assert.equal(implSrc.includes(rawPiiToken), false);
    assert.equal(testSrc.includes(rawPiiToken), false);
  }
});
