/**
 * AtithiOps V4 — Unit Tests for `server/v4AgencyComplianceExpiryEngine.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyExpiryBucket,
  evaluateAgencyDispatchCompliance,
  MANDATORY_STATUTORY_DOCS,
  type AgencyStatutoryDocument,
  type StatutoryDocType,
} from './v4AgencyComplianceExpiryEngine';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const AGENCY_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AGENCY_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

// 2026-12-31 15:30 IST -> IST date is 2026-12-31
const NOW_IST_2026_12_31 = Date.UTC(2026, 11, 31, 10, 0, 0);

function makeAllMandatoryValidDocs(
  overrides: Partial<Record<StatutoryDocType, Partial<AgencyStatutoryDocument>>> = {}
): AgencyStatutoryDocument[] {
  return MANDATORY_STATUTORY_DOCS.map((docType, idx) => ({
    docId: `doc-${idx + 1}`,
    tenantId: TENANT_A,
    agencyId: AGENCY_A,
    docType,
    refMasked: `${docType}-****${1000 + idx}`,
    stateCode: 'KA',
    expiryDate: '2027-06-30',
    verificationStatus: 'VERIFIED',
    ...(overrides[docType] ?? {}),
  }));
}

test('[COMPLIANCE-EXPIRY-01] Module has zero external imports', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server/v4AgencyComplianceExpiryEngine.ts'),
    'utf8'
  );
  const imports = [
    ...src.matchAll(/^\s*(?:import|export)\b[^;\n]*\bfrom\s+['"]([^'"]+)['"]/gm),
  ].map((m) => m[1]);
  assert.deepEqual(imports, []);
});

test('[COMPLIANCE-EXPIRY-02] Classifies VALID, EXPIRING_30D, EXPIRING_7D, and EXPIRED buckets accurately across boundaries', () => {
  const today = '2026-12-31';

  const valid = classifyExpiryBucket('2027-02-01', today); // +32d
  assert.equal(valid.bucket, 'VALID');
  assert.equal(valid.daysRemaining, 32);
  assert.equal(valid.isDispatchValid, true);

  const boundary30 = classifyExpiryBucket('2027-01-30', today); // +30d
  assert.equal(boundary30.bucket, 'EXPIRING_30D');
  assert.equal(boundary30.daysRemaining, 30);
  assert.equal(boundary30.isDispatchValid, true);

  const boundary8 = classifyExpiryBucket('2027-01-08', today); // +8d
  assert.equal(boundary8.bucket, 'EXPIRING_30D');
  assert.equal(boundary8.daysRemaining, 8);

  const boundary7 = classifyExpiryBucket('2027-01-07', today); // +7d
  assert.equal(boundary7.bucket, 'EXPIRING_7D');
  assert.equal(boundary7.daysRemaining, 7);
  assert.equal(boundary7.isDispatchValid, true);

  const sameDay = classifyExpiryBucket('2026-12-31', today); // 0d
  assert.equal(sameDay.bucket, 'EXPIRING_7D');
  assert.equal(sameDay.daysRemaining, 0);
  assert.equal(sameDay.isDispatchValid, true);

  const expiredYesterday = classifyExpiryBucket('2026-12-30', today); // -1d
  assert.equal(expiredYesterday.bucket, 'EXPIRED');
  assert.equal(expiredYesterday.daysRemaining, -1);
  assert.equal(expiredYesterday.isDispatchValid, false);
});

test('[COMPLIANCE-EXPIRY-03] Allows auto-dispatch only when ALL 7 Pan-India statutory docs are VERIFIED and non-expired', () => {
  const docs = makeAllMandatoryValidDocs({
    EPFO: { expiryDate: '2027-01-20' }, // EXPIRING_30D (+20d)
    ESIC: { expiryDate: '2027-01-05' }, // EXPIRING_7D (+5d)
  });

  const res = evaluateAgencyDispatchCompliance(docs, {
    expectedTenantId: TENANT_A,
    expectedAgencyId: AGENCY_A,
    nowMs: NOW_IST_2026_12_31,
  });

  assert.equal(res.dispatchAllowed, true);
  assert.equal(res.blockReason, 'DISPATCH_ALLOWED');
  assert.equal(res.alertSeverity, 'CRITICAL'); // EXPIRING_7D alert raised without blocking valid dispatch
  assert.deepEqual(res.expiring7dDocTypes, ['ESIC']);
  assert.deepEqual(res.expiring30dDocTypes, ['EPFO']);
  assert.deepEqual(res.expiredDocTypes, []);
  assert.deepEqual(res.missingDocTypes, []);
});

test('[COMPLIANCE-EXPIRY-04] Fails closed auto-dispatch whenever ANY mandatory statutory doc is expired (PSARA/FSSAI/ESIC/WC/GL)', () => {
  for (const expiredDocType of MANDATORY_STATUTORY_DOCS) {
    const docs = makeAllMandatoryValidDocs({
      [expiredDocType]: { expiryDate: '2026-12-30' },
    });

    const res = evaluateAgencyDispatchCompliance(docs, {
      expectedTenantId: TENANT_A,
      expectedAgencyId: AGENCY_A,
      nowMs: NOW_IST_2026_12_31,
    });

    assert.equal(res.dispatchAllowed, false, `Expected dispatch blocked for expired ${expiredDocType}`);
    assert.equal(res.blockReason, 'EXPIRED_MANDATORY_STATUTORY_DOC');
    assert.equal(res.alertSeverity, 'BLOCKED');
    assert.deepEqual(res.expiredDocTypes, [expiredDocType]);
  }
});

test('[COMPLIANCE-EXPIRY-05] Fails closed when any mandatory statutory doc is missing or PENDING/REJECTED', () => {
  const withoutPsara = makeAllMandatoryValidDocs().filter((d) => d.docType !== 'PSARA');
  const resMissing = evaluateAgencyDispatchCompliance(withoutPsara, {
    expectedTenantId: TENANT_A,
    expectedAgencyId: AGENCY_A,
    nowMs: NOW_IST_2026_12_31,
  });
  assert.equal(resMissing.dispatchAllowed, false);
  assert.equal(resMissing.blockReason, 'MISSING_MANDATORY_STATUTORY_DOC');
  assert.deepEqual(resMissing.missingDocTypes, ['PSARA']);

  const withPendingFssai = makeAllMandatoryValidDocs({
    FSSAI: { verificationStatus: 'PENDING' },
  });
  const resPending = evaluateAgencyDispatchCompliance(withPendingFssai, {
    expectedTenantId: TENANT_A,
    expectedAgencyId: AGENCY_A,
    nowMs: NOW_IST_2026_12_31,
  });
  assert.equal(resPending.dispatchAllowed, false);
  assert.equal(resPending.blockReason, 'UNVERIFIED_MANDATORY_STATUTORY_DOC');
  assert.deepEqual(resPending.unverifiedDocTypes, ['FSSAI']);

  const withRejectedGl = makeAllMandatoryValidDocs({
    GL_INSURANCE: { verificationStatus: 'REJECTED' },
  });
  const resRejected = evaluateAgencyDispatchCompliance(withRejectedGl, {
    expectedTenantId: TENANT_A,
    expectedAgencyId: AGENCY_A,
    nowMs: NOW_IST_2026_12_31,
  });
  assert.equal(resRejected.dispatchAllowed, false);
  assert.equal(resRejected.blockReason, 'EXPIRED_MANDATORY_STATUTORY_DOC');
});

test('[COMPLIANCE-EXPIRY-06] Accepts renewed VERIFIED statutory doc alongside an older expired filing for the same docType', () => {
  const docs = [
    ...makeAllMandatoryValidDocs(),
    // Older expired ESIC filing from prior year alongside renewed 2027 ESIC filing
    {
      docId: 'doc-esic-old',
      tenantId: TENANT_A,
      agencyId: AGENCY_A,
      docType: 'ESIC' as const,
      refMasked: 'ESIC-****0001',
      stateCode: 'MH',
      expiryDate: '2026-06-30',
      verificationStatus: 'VERIFIED' as const,
    },
  ];

  const res = evaluateAgencyDispatchCompliance(docs, {
    expectedTenantId: TENANT_A,
    expectedAgencyId: AGENCY_A,
    nowMs: NOW_IST_2026_12_31,
  });
  assert.equal(res.dispatchAllowed, true);
  assert.equal(res.blockReason, 'DISPATCH_ALLOWED');
});

test('[COMPLIANCE-EXPIRY-07] Fails closed on cross-tenant/cross-agency docs, invalid dates, and raw PII in refMasked', () => {
  const crossTenantDocs = makeAllMandatoryValidDocs({
    PSARA: { tenantId: TENANT_B },
  });
  const rTenant = evaluateAgencyDispatchCompliance(crossTenantDocs, {
    expectedTenantId: TENANT_A,
    expectedAgencyId: AGENCY_A,
    nowMs: NOW_IST_2026_12_31,
  });
  assert.equal(rTenant.dispatchAllowed, false);
  assert.equal(rTenant.blockReason, 'TENANT_MISMATCH');

  const crossAgencyDocs = makeAllMandatoryValidDocs({
    WC_INSURANCE: { agencyId: AGENCY_B },
  });
  const rAgency = evaluateAgencyDispatchCompliance(crossAgencyDocs, {
    expectedTenantId: TENANT_A,
    expectedAgencyId: AGENCY_A,
    nowMs: NOW_IST_2026_12_31,
  });
  assert.equal(rAgency.dispatchAllowed, false);
  assert.equal(rAgency.blockReason, 'AGENCY_MISMATCH');

  // Impossible calendar date 2026-02-30 fails closed
  const invalidCalendarDocs = makeAllMandatoryValidDocs({
    SHOPS_ESTABLISHMENT: { expiryDate: '2026-02-30' },
  });
  const rDate = evaluateAgencyDispatchCompliance(invalidCalendarDocs, {
    expectedTenantId: TENANT_A,
    expectedAgencyId: AGENCY_A,
    nowMs: NOW_IST_2026_12_31,
  });
  assert.equal(rDate.dispatchAllowed, false);
  assert.equal(rDate.blockReason, 'INVALID_DOCUMENT');

  // Raw PAN inside refMasked fails closed
  const synthPan = ['ABC', 'DE12', '34F'].join('');
  const rawPiiDocs = makeAllMandatoryValidDocs({
    EPFO: { refMasked: `EPFO-${synthPan}` },
  });
  const rPii = evaluateAgencyDispatchCompliance(rawPiiDocs, {
    expectedTenantId: TENANT_A,
    expectedAgencyId: AGENCY_A,
    nowMs: NOW_IST_2026_12_31,
  });
  assert.equal(rPii.dispatchAllowed, false);
  assert.equal(rPii.blockReason, 'RAW_PII_IN_REFERENCE');
});
