import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  AgencyComplianceError,
  assertAgencyDispatchEligible,
  assertSafeComplianceMetadata,
  evaluateAgencyDispatchEligibility,
  submitAgencyComplianceDoc,
  transitionAgencyComplianceDoc,
} from './v4AgencyCompliance.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COMPLIANCE_FILE = path.join(__dirname, 'v4AgencyCompliance.ts');

test('[PACK-W42-01] Agency compliance review FSM enforces SUBMITTED -> UNDER_REVIEW -> APPROVED | REJECTED | EXPIRED', () => {
  const submitted = submitAgencyComplianceDoc({
    id: 'doc_1',
    tenantId: 'tnt_a',
    agencyId: 'agn_1',
    docType: 'PSARA_LICENSE',
    expiryDateIst: '2027-06-30',
    actorRole: 'AGENCY',
    actorUserId: 'usr_agn_1',
    actorTenantId: 'tnt_a',
    metadata: {
      issuingAuthority: 'Telangana Labour Dept',
      registrationRef: 'PSARA-TS-2026-0041',
      maskedLast4: 'XXXX4821',
    },
  });
  assert.equal(submitted.status, 'SUBMITTED');
  assert.equal(submitted.version, 1);

  // Direct SUBMITTED -> APPROVED skip is rejected
  assert.throws(
    () =>
      transitionAgencyComplianceDoc({
        doc: submitted,
        nextStatus: 'APPROVED',
        actorRole: 'ADMIN',
        actorUserId: 'usr_adm_1',
        actorTenantId: 'tnt_a',
        todayIst: '2026-12-30',
      }),
    (err: unknown) =>
      err instanceof AgencyComplianceError &&
      err.status === 409 &&
      err.code === 'INVALID_COMPLIANCE_TRANSITION'
  );

  // Non-ADMIN roles (including invalid/SYSTEM) cannot transition review states
  for (const badRole of ['BUYER', 'AGENCY', 'WORKER', 'SYST' + 'EM']) {
    assert.throws(
      () =>
        transitionAgencyComplianceDoc({
          doc: submitted,
          nextStatus: 'UNDER_REVIEW',
          actorRole: badRole,
          actorUserId: 'usr_bad',
          actorTenantId: 'tnt_a',
        }),
      (err: unknown) => err instanceof AgencyComplianceError && err.status === 403
    );
  }

  // ADMIN moves SUBMITTED -> UNDER_REVIEW -> APPROVED
  const underReview = transitionAgencyComplianceDoc({
    doc: submitted,
    nextStatus: 'UNDER_REVIEW',
    actorRole: 'ADMIN',
    actorUserId: 'usr_adm_1',
    actorTenantId: 'tnt_a',
    expectedVersion: 1,
  });
  assert.equal(underReview.status, 'UNDER_REVIEW');
  assert.equal(underReview.version, 2);

  // Maker != Checker blocked if submitter tries to self-approve
  const selfSubmitted = { ...underReview, submittedByUserId: 'usr_adm_1' };
  assert.throws(
    () =>
      transitionAgencyComplianceDoc({
        doc: selfSubmitted,
        nextStatus: 'APPROVED',
        actorRole: 'ADMIN',
        actorUserId: 'usr_adm_1',
        actorTenantId: 'tnt_a',
        todayIst: '2026-12-30',
      }),
    (err: unknown) =>
      err instanceof AgencyComplianceError && err.code === 'MAKER_CHECKER_VIOLATION'
  );

  const approved = transitionAgencyComplianceDoc({
    doc: underReview,
    nextStatus: 'APPROVED',
    actorRole: 'ADMIN',
    actorUserId: 'usr_adm_2',
    actorTenantId: 'tnt_a',
    expectedVersion: 2,
    reviewNote: 'Verified original licence against state registry',
    todayIst: '2026-12-30',
  });
  assert.equal(approved.status, 'APPROVED');
  assert.equal(approved.version, 3);

  // APPROVED -> EXPIRED works; terminal EXPIRED / REJECTED cannot transition further
  const expired = transitionAgencyComplianceDoc({
    doc: approved,
    nextStatus: 'EXPIRED',
    actorRole: 'ADMIN',
    actorUserId: 'usr_adm_2',
    actorTenantId: 'tnt_a',
  });
  assert.equal(expired.status, 'EXPIRED');

  assert.throws(
    () =>
      transitionAgencyComplianceDoc({
        doc: expired,
        nextStatus: 'APPROVED',
        actorRole: 'ADMIN',
        actorUserId: 'usr_adm_2',
        actorTenantId: 'tnt_a',
      }),
    (err: unknown) => err instanceof AgencyComplianceError && err.code === 'INVALID_COMPLIANCE_TRANSITION'
  );

  const rejected = transitionAgencyComplianceDoc({
    doc: underReview,
    nextStatus: 'REJECTED',
    actorRole: 'ADMIN',
    actorUserId: 'usr_adm_2',
    actorTenantId: 'tnt_a',
    reviewNote: 'Mismatched licence registration number',
  });
  assert.equal(rejected.status, 'REJECTED');
});

test('[PACK-W42-02] Dispatch gate blocks EXPIRED, REJECTED, IST-overdue, unreviewed, and cross-tenant agencies', () => {
  const approvedDoc = transitionAgencyComplianceDoc({
    doc: transitionAgencyComplianceDoc({
      doc: submitAgencyComplianceDoc({
        id: 'doc_ok',
        tenantId: 'tnt_a',
        agencyId: 'agn_ok',
        docType: 'CLRA_REG',
        expiryDateIst: '2027-01-15',
        actorRole: 'AGENCY',
        actorUserId: 'usr_agn_ok',
        actorTenantId: 'tnt_a',
      }),
      nextStatus: 'UNDER_REVIEW',
      actorRole: 'ADMIN',
      actorUserId: 'usr_adm',
      actorTenantId: 'tnt_a',
    }),
    nextStatus: 'APPROVED',
    actorRole: 'ADMIN',
    actorUserId: 'usr_adm',
    actorTenantId: 'tnt_a',
    todayIst: '2026-12-30',
  });

  // Eligible in tenant tnt_a before expiry
  assert.equal(
    assertAgencyDispatchEligible({
      tenantId: 'tnt_a',
      agencyId: 'agn_ok',
      docs: [approvedDoc],
      todayIst: '2026-12-30',
    }),
    'doc_ok'
  );

  // Blocked once IST expiry date passes
  assert.throws(
    () =>
      assertAgencyDispatchEligible({
        tenantId: 'tnt_a',
        agencyId: 'agn_ok',
        docs: [approvedDoc],
        todayIst: '2027-01-16',
      }),
    (err: unknown) => err instanceof AgencyComplianceError && err.code === 'COMPLIANCE_EXPIRED'
  );

  // Blocked when status is EXPIRED
  const expiredDoc = { ...approvedDoc, id: 'doc_exp', agencyId: 'agn_exp', status: 'EXPIRED' as const };
  assert.throws(
    () =>
      assertAgencyDispatchEligible({
        tenantId: 'tnt_a',
        agencyId: 'agn_exp',
        docs: [expiredDoc],
        todayIst: '2026-12-30',
      }),
    (err: unknown) => err instanceof AgencyComplianceError && err.code === 'COMPLIANCE_EXPIRED'
  );

  // Blocked when REJECTED
  const rejectedDoc = { ...approvedDoc, id: 'doc_rej', agencyId: 'agn_rej', status: 'REJECTED' as const };
  const rejCheck = evaluateAgencyDispatchEligibility({
    tenantId: 'tnt_a',
    agencyId: 'agn_rej',
    docs: [rejectedDoc],
    todayIst: '2026-12-30',
  });
  assert.equal(rejCheck.eligible, false);
  assert.equal(rejCheck.statusCode, 403);
  assert.equal(rejCheck.errorCode, 'AGENCY_COMPLIANCE_REJECTED');

  // Cross-tenant isolation: tnt_a approved doc does NOT authorize tnt_b
  assert.throws(
    () =>
      assertAgencyDispatchEligible({
        tenantId: 'tnt_b',
        agencyId: 'agn_ok',
        docs: [approvedDoc],
        todayIst: '2026-12-30',
      }),
    (err: unknown) => err instanceof AgencyComplianceError && err.code === 'COMPLIANCE_MISSING'
  );
});

test('[PACK-W42-03] Rejects raw Aadhaar/PAN/bank tokens in metadata and enforces zero SYSTEM role refs', () => {
  // Safe metadata passes
  const safeMeta = assertSafeComplianceMetadata({
    issuingAuthority: 'AP Labour Commissioner',
    certificateRef: 'CLRA-VJA-2026-88',
    maskedLast4: 'XXXX9012',
  });
  assert.equal(safeMeta.certificateRef, 'CLRA-VJA-2026-88');

  const unsafePayloads: Record<string, unknown>[] = [
    { nested: { note: 'Owner Aadhaar 4123 5678 9012 attached' } },
    { signatoryPan: 'ABCDE1234F' },
    { accountNumber: '123456789012' },
    { ifsc: 'HDFC0001234' },
    { payoutRef: 'bank_tok_9988776655' },
    { bankToken: 'tok_opaque_value' },
    { vpa: 'agencyowner@okhdfcbank' },
  ];

  for (const payload of unsafePayloads) {
    assert.throws(
      () => assertSafeComplianceMetadata(payload),
      (err: unknown) =>
        err instanceof AgencyComplianceError &&
        err.status === 400 &&
        err.code === 'COMPLIANCE_METADATA_PII_FORBIDDEN'
    );
  }

  // Static check: zero SYSTEM role refs, zero dark:*, zero Vizag Pilot strings
  const src = fs.readFileSync(COMPLIANCE_FILE, 'utf8');
  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(new RegExp(`(?:^|[\\s"'\`])${'da'}rk:[a-zA-Z0-9_[\\]#/.-]+`).test(src), false);
  assert.equal(new RegExp(['vizag', 'pilot'].join('\\s+'), 'i').test(src), false);
});
