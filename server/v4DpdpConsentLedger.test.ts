import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ALLOWED_DPDP_LOCALES,
  ALLOWED_DPDP_ROLES,
  DpdpConsentError,
  DpdpConsentLedger,
  computeConsentDigest,
  type AllowedDpdpLocale,
  type AllowedDpdpRole,
} from './v4DpdpConsentLedger.js';

const TENANT_A = 'a1000000-0000-4000-8000-000000000001';
const TENANT_B = 'b2000000-0000-4000-8000-000000000002';
const WORKER_1 = '11111111-1111-4111-8111-111111111111';
const AGENCY_1 = '22222222-2222-4222-8222-222222222222';
const BUYER_1 = '33333333-3333-4333-8333-333333333333';
const ADMIN_1 = '44444444-4444-4444-8444-444444444444';

describe('AtithiOps V4 — India DPDP Act 2023 Consent & Erasure-Tombstone Ledger', () => {
  it('1. records granular consent grants across all 4 allowed roles and 5 locales (en|te|hi|ta|kn) with SHA-256 consentDigest verification', () => {
    const ledger = new DpdpConsentLedger({ nowIso: () => '2026-12-31T12:00:00Z' });

    const rolePrincipals: Array<[AllowedDpdpRole, string, AllowedDpdpLocale]> = [
      ['ADMIN', ADMIN_1, 'en'],
      ['BUYER', BUYER_1, 'te'],
      ['AGENCY', AGENCY_1, 'hi'],
      ['WORKER', WORKER_1, 'ta'],
    ];

    for (const [role, pid, locale] of rolePrincipals) {
      const digest = computeConsentDigest({
        tenantId: TENANT_A,
        principalId: pid,
        principalRole: role,
        purposeCode: 'DIRECT_DBT_PAYOUT',
        noticeVersion: 'v2.1.0',
        locale,
        grantedAtIso: '2026-12-31T10:00:00Z',
        expiresAtIso: '2027-12-31T10:00:00Z',
      });

      const grant = ledger.recordConsentGrant({
        tenantId: TENANT_A,
        principalId: pid,
        principalRole: role,
        purposeCode: 'DIRECT_DBT_PAYOUT',
        noticeVersion: 'v2.1.0',
        locale,
        grantedAtIso: '2026-12-31T10:00:00Z',
        expiresAtIso: '2027-12-31T10:00:00Z',
        consentDigest: digest,
      });

      assert.equal(grant.consentDigest, digest);
      assert.equal(grant.locale, locale);
      assert.equal(grant.withdrawnAtIso, null);

      const permitted = ledger.assertPurposePermitted({
        tenantId: TENANT_A,
        principalId: pid,
        principalRole: role,
        purposeCode: 'DIRECT_DBT_PAYOUT',
      });
      assert.equal(permitted.grantId, grant.grantId);
    }

    // Verify 5th locale ('kn') also succeeds
    const knGrant = ledger.recordConsentGrant({
      tenantId: TENANT_A,
      principalId: WORKER_1,
      principalRole: 'WORKER',
      purposeCode: 'SHIFT_ALLOCATION',
      noticeVersion: 'v2.1.0',
      locale: 'kn',
      grantedAtIso: '2026-12-31T10:05:00Z',
    });
    assert.equal(knGrant.locale, 'kn');
    assert.deepEqual(ALLOWED_DPDP_ROLES, ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
    assert.deepEqual(ALLOWED_DPDP_LOCALES, ['en', 'te', 'hi', 'ta', 'kn']);
  });

  it('2. rejects SYSTEM/OPERATOR roles, unsupported locales, tampered digests, and invalid expiry ranges', () => {
    const ledger = new DpdpConsentLedger();

    for (const forbiddenRole of ['SYSTEM', 'OPERATOR', 'SUPER_ADMIN', 'worker']) {
      assert.throws(
        () =>
          ledger.recordConsentGrant({
            tenantId: TENANT_A,
            principalId: WORKER_1,
            principalRole: forbiddenRole as AllowedDpdpRole,
            purposeCode: 'DIRECT_DBT_PAYOUT',
            noticeVersion: 'v2.1.0',
            locale: 'en',
            grantedAtIso: '2026-12-31T10:00:00Z',
          }),
        (err: unknown) =>
          err instanceof DpdpConsentError &&
          err.httpStatus === 403 &&
          err.code === 'FORBIDDEN_ROLE'
      );
    }

    assert.throws(
      () =>
        ledger.recordConsentGrant({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'DIRECT_DBT_PAYOUT',
          noticeVersion: 'v2.1.0',
          locale: 'fr' as AllowedDpdpLocale,
          grantedAtIso: '2026-12-31T10:00:00Z',
        }),
      (err: unknown) => err instanceof DpdpConsentError && err.code === 'INVALID_INPUT'
    );

    assert.throws(
      () =>
        ledger.recordConsentGrant({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'DIRECT_DBT_PAYOUT',
          noticeVersion: 'v2.1.0',
          locale: 'en',
          grantedAtIso: '2026-12-31T10:00:00Z',
          expiresAtIso: '2026-12-31T09:59:59Z',
        }),
      (err: unknown) => err instanceof DpdpConsentError && err.code === 'INVALID_INPUT'
    );

    assert.throws(
      () =>
        ledger.recordConsentGrant({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'DIRECT_DBT_PAYOUT',
          noticeVersion: 'v2.1.0',
          locale: 'en',
          grantedAtIso: '2026-12-31T10:00:00Z',
          consentDigest: 'f'.repeat(64),
        }),
      (err: unknown) => err instanceof DpdpConsentError && err.code === 'DIGEST_MISMATCH'
    );
  });

  it('3. refuses storing any raw PII or credentials in consent grants or erasure records (RAW_PII_REJECTED)', () => {
    const ledger = new DpdpConsentLedger();

    // Embedded raw PII value in purpose/metadata key or record field
    assert.throws(
      () =>
        ledger.recordConsentGrant({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'DIRECT_DBT_PAYOUT',
          noticeVersion: 'v2.1.0',
          locale: 'en',
          grantedAtIso: '2026-12-31T10:00:00Z',
          aadhaar: '2345 6789 0123',
        } as unknown as Parameters<DpdpConsentLedger['recordConsentGrant']>[0]),
      (err: unknown) => err instanceof DpdpConsentError && err.code === 'RAW_PII_REJECTED'
    );

    assert.throws(
      () =>
        ledger.executeErasureRequest({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          requestedAtIso: '2026-12-31T12:00:00Z',
          records: [
            {
              datasetKey: 'worker_profile',
              statutoryCategory: null,
              nonStatutoryPiiFields: ['ABCDE1234F'], // raw PAN value rejected
            },
          ],
        }),
      (err: unknown) => err instanceof DpdpConsentError && err.code === 'RAW_PII_REJECTED'
    );
  });

  it('4. enforces strict purpose limitation: fails closed 403 CONSENT_REQUIRED on missing consent, purpose mismatch, role mismatch, or cross-tenant', () => {
    const ledger = new DpdpConsentLedger({ nowIso: () => '2026-12-31T12:00:00Z' });

    // Missing consent -> 403 CONSENT_REQUIRED
    assert.throws(
      () =>
        ledger.assertPurposePermitted({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'ATTENDANCE_QR_CHECKIN',
        }),
      (err: unknown) =>
        err instanceof DpdpConsentError &&
        err.httpStatus === 403 &&
        err.code === 'CONSENT_REQUIRED' &&
        err.reason === 'MISSING_CONSENT'
    );

    ledger.recordConsentGrant({
      tenantId: TENANT_A,
      principalId: WORKER_1,
      principalRole: 'WORKER',
      purposeCode: 'ATTENDANCE_QR_CHECKIN',
      noticeVersion: 'v2.1.0',
      locale: 'te',
      grantedAtIso: '2026-12-31T08:00:00Z',
    });

    // Different purpose -> PURPOSE_MISMATCH (403 CONSENT_REQUIRED)
    assert.throws(
      () =>
        ledger.assertPurposePermitted({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'BIOMETRIC_TRACKING',
        }),
      (err: unknown) =>
        err instanceof DpdpConsentError &&
        err.httpStatus === 403 &&
        err.code === 'CONSENT_REQUIRED' &&
        err.reason === 'PURPOSE_MISMATCH'
    );

    // Cross-tenant isolation: TENANT_B has no consent for WORKER_1
    assert.throws(
      () =>
        ledger.assertPurposePermitted({
          tenantId: TENANT_B,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'ATTENDANCE_QR_CHECKIN',
        }),
      (err: unknown) =>
        err instanceof DpdpConsentError &&
        err.httpStatus === 403 &&
        err.code === 'CONSENT_REQUIRED' &&
        err.reason === 'MISSING_CONSENT'
    );

    // Role mismatch
    assert.throws(
      () =>
        ledger.assertPurposePermitted({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'AGENCY',
          purposeCode: 'ATTENDANCE_QR_CHECKIN',
        }),
      (err: unknown) =>
        err instanceof DpdpConsentError &&
        err.httpStatus === 403 &&
        err.code === 'CONSENT_REQUIRED' &&
        err.reason === 'ROLE_MISMATCH'
    );
  });

  it('5. denies expired consent at and after expiresAtIso with 403 CONSENT_REQUIRED (CONSENT_EXPIRED)', () => {
    let clock = '2026-12-31T10:00:00Z';
    const ledger = new DpdpConsentLedger({ nowIso: () => clock });

    ledger.recordConsentGrant({
      tenantId: TENANT_A,
      principalId: WORKER_1,
      principalRole: 'WORKER',
      purposeCode: 'SHIFT_ALLOCATION',
      noticeVersion: 'v2.1.0',
      locale: 'hi',
      grantedAtIso: '2026-12-31T08:00:00Z',
      expiresAtIso: '2026-12-31T12:00:00Z',
    });

    assert.equal(
      ledger.checkPurposePermitted({
        tenantId: TENANT_A,
        principalId: WORKER_1,
        principalRole: 'WORKER',
        purposeCode: 'SHIFT_ALLOCATION',
      }).allowed,
      true
    );

    clock = '2026-12-31T12:00:00Z';
    assert.throws(
      () =>
        ledger.assertPurposePermitted({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'SHIFT_ALLOCATION',
        }),
      (err: unknown) =>
        err instanceof DpdpConsentError &&
        err.httpStatus === 403 &&
        err.code === 'CONSENT_REQUIRED' &&
        err.reason === 'CONSENT_EXPIRED'
    );
  });

  it('6. enforces right-to-withdrawal for a targeted purpose without invalidating independent consents', () => {
    const ledger = new DpdpConsentLedger({ nowIso: () => '2026-12-31T12:00:00Z' });

    ledger.recordConsentGrant({
      tenantId: TENANT_A,
      principalId: WORKER_1,
      principalRole: 'WORKER',
      purposeCode: 'MARKETING_PROMO',
      noticeVersion: 'v2.1.0',
      locale: 'en',
      grantedAtIso: '2026-12-31T08:00:00Z',
    });
    ledger.recordConsentGrant({
      tenantId: TENANT_A,
      principalId: WORKER_1,
      principalRole: 'WORKER',
      purposeCode: 'DIRECT_DBT_PAYOUT',
      noticeVersion: 'v2.1.0',
      locale: 'en',
      grantedAtIso: '2026-12-31T08:00:00Z',
    });

    const withdrawn = ledger.withdrawConsent({
      tenantId: TENANT_A,
      principalId: WORKER_1,
      principalRole: 'WORKER',
      purposeCode: 'MARKETING_PROMO',
      withdrawnAtIso: '2026-12-31T11:00:00Z',
    });
    assert.equal(withdrawn.length, 1);
    assert.equal(withdrawn[0].withdrawnAtIso, '2026-12-31T11:00:00Z');

    // Targeted purpose immediately blocked (403 CONSENT_WITHDRAWN)
    assert.throws(
      () =>
        ledger.assertPurposePermitted({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'MARKETING_PROMO',
        }),
      (err: unknown) =>
        err instanceof DpdpConsentError &&
        err.httpStatus === 403 &&
        err.code === 'CONSENT_REQUIRED' &&
        err.reason === 'CONSENT_WITHDRAWN'
    );

    // Separate consent remains active
    assert.equal(
      ledger.checkPurposePermitted({
        tenantId: TENANT_A,
        principalId: WORKER_1,
        principalRole: 'WORKER',
        purposeCode: 'DIRECT_DBT_PAYOUT',
      }).allowed,
      true
    );

    // Duplicate withdrawal fails cleanly
    assert.throws(
      () =>
        ledger.withdrawConsent({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'MARKETING_PROMO',
        }),
      (err: unknown) => err instanceof DpdpConsentError && err.code === 'CONSENT_ALREADY_WITHDRAWN'
    );
  });

  it('7. enforces statutory payroll/GST/EPFO retention locks during erasure while redacting non-statutory PII and creating tombstones', () => {
    const ledger = new DpdpConsentLedger({ nowIso: () => '2026-12-31T15:00:00Z' });

    ledger.recordConsentGrant({
      tenantId: TENANT_A,
      principalId: WORKER_1,
      principalRole: 'WORKER',
      purposeCode: 'SHIFT_ALLOCATION',
      noticeVersion: 'v2.1.0',
      locale: 'ta',
      grantedAtIso: '2026-12-31T08:00:00Z',
    });
    ledger.recordConsentGrant({
      tenantId: TENANT_A,
      principalId: WORKER_1,
      principalRole: 'WORKER',
      purposeCode: 'DIRECT_DBT_PAYOUT',
      noticeVersion: 'v2.1.0',
      locale: 'ta',
      grantedAtIso: '2026-12-31T09:00:00Z',
    });

    const receipt = ledger.executeErasureRequest({
      tenantId: TENANT_A,
      principalId: WORKER_1,
      principalRole: 'WORKER',
      requestedAtIso: '2026-12-31T14:00:00Z',
      records: [
        {
          datasetKey: 'worker_profile_cache',
          statutoryCategory: null,
          nonStatutoryPiiFields: ['displayName', 'emergencyNote', 'preferredLocality'],
        },
        {
          datasetKey: 'payroll_dbt_fy26',
          statutoryCategory: 'PAYROLL_LEDGER',
          retainedUntilIso: '2034-03-31T23:59:59Z', // Active 8-year lock overrides deletion
          nonStatutoryPiiFields: ['beneficiaryNickName'],
        },
        {
          datasetKey: 'gst_invoice_fy26',
          statutoryCategory: 'GST_INVOICE',
          retainedUntilIso: '2033-03-31T23:59:59Z',
          nonStatutoryPiiFields: [],
        },
        {
          datasetKey: 'epfo_challan_fy26',
          statutoryCategory: 'EPFO_FILING',
          retainedUntilIso: '2034-03-31T23:59:59Z',
          nonStatutoryPiiFields: [],
        },
        {
          datasetKey: 'payroll_legacy_fy15',
          statutoryCategory: 'PAYROLL_LEDGER',
          retainedUntilIso: '2024-03-31T23:59:59Z', // Expired statutory lock -> erased cleanly
          nonStatutoryPiiFields: [],
        },
      ],
    });

    assert.equal(receipt.activeConsentsRevokedCount, 2);
    assert.equal(receipt.zeroRawPiiRetained, true);
    assert.deepEqual(receipt.redactedNonStatutoryFields, [
      'payroll_dbt_fy26:beneficiaryNickName',
      'worker_profile_cache:displayName',
      'worker_profile_cache:emergencyNote',
      'worker_profile_cache:preferredLocality',
    ]);
    assert.equal(receipt.statutoryRetentionLocks.length, 3);
    assert.deepEqual(
      receipt.statutoryRetentionLocks.map((l) => l.category).sort(),
      ['EPFO_FILING', 'GST_INVOICE', 'PAYROLL_LEDGER']
    );
    assert.deepEqual(receipt.expiredStatutoryErasedDatasets, ['payroll_legacy_fy15']);

    // Verified tombstone blocks subsequent non-statutory consent checks (ERASURE_TOMBSTONED)
    assert.throws(
      () =>
        ledger.assertPurposePermitted({
          tenantId: TENANT_A,
          principalId: WORKER_1,
          principalRole: 'WORKER',
          purposeCode: 'SHIFT_ALLOCATION',
        }),
      (err: unknown) =>
        err instanceof DpdpConsentError &&
        err.httpStatus === 403 &&
        err.code === 'CONSENT_REQUIRED' &&
        err.reason === 'ERASURE_TOMBSTONED'
    );
  });

  it('8. verifies untampered erasure tombstone receipts and rejects tampered statutory locks or digests', () => {
    const ledger = new DpdpConsentLedger();
    const receipt = ledger.executeErasureRequest({
      tenantId: TENANT_A,
      principalId: AGENCY_1,
      principalRole: 'AGENCY',
      requestedAtIso: '2026-12-31T14:00:00Z',
      records: [
        {
          datasetKey: 'gst_agency_fy26',
          statutoryCategory: 'GST_INVOICE',
          retainedUntilIso: '2033-03-31T23:59:59Z',
          nonStatutoryPiiFields: ['tradeNote'],
        },
      ],
    });

    const validVerify = ledger.verifyErasureTombstoneReceipt(receipt);
    assert.equal(validVerify.ok, true);
    assert.equal(validVerify.code, 'OK');

    // Tamper by dropping statutory retention lock -> DIGEST_MISMATCH
    const tamperedLocks = {
      ...receipt,
      statutoryRetentionLocks: [],
    };
    const lockTamperVerify = ledger.verifyErasureTombstoneReceipt(tamperedLocks);
    assert.equal(lockTamperVerify.ok, false);
    assert.equal(lockTamperVerify.code, 'DIGEST_MISMATCH');

    // Tamper digest directly -> DIGEST_MISMATCH
    const badDigest = {
      ...receipt,
      tombstoneDigest: '0'.repeat(64),
    };
    const digestVerify = ledger.verifyErasureTombstoneReceipt(badDigest);
    assert.equal(digestVerify.ok, false);
    assert.equal(digestVerify.code, 'DIGEST_MISMATCH');
  });

  it('9. guarantees zero external third-party dependencies in server/v4DpdpConsentLedger.ts', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4DpdpConsentLedger.ts'),
      'utf8'
    );
    const importMatches = [...source.matchAll(/import\s+[^'"]+from\s+['"]([^'"]+)['"]/g)].map(
      (m) => m[1]
    );
    assert.deepEqual(importMatches, ['node:crypto']);
    assert.equal(/\brequire\s*\(/.test(source), false);
  });
});
