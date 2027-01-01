import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WorkerCredentialDocumentInput,
  WorkerCredentialGuardError,
  evaluateWorkerCredentialEligibility,
} from './v4WorkerDocumentExpiryGuard';

const AS_OF = '2026-12-31T10:00:00.000Z';

function makeKitchenValidDocs(): WorkerCredentialDocumentInput[] {
  return [
    {
      credentialType: 'FSSAI_FOOD_HANDLER',
      expiresAtUtcIso: '2027-08-15T00:00:00.000Z',
      verified: true,
    },
    {
      credentialType: 'POLICE_VERIFICATION',
      expiresAtUtcIso: '2027-06-01T00:00:00.000Z',
      verified: true,
    },
    {
      credentialType: 'FIRE_SAFETY',
      expiresAtUtcIso: '2027-05-10T00:00:00.000Z',
      verified: true,
    },
    {
      credentialType: 'AGE_18_ATTESTATION',
      expiresAtUtcIso: null,
      verified: true,
    },
    {
      credentialType: 'BANK_DBT_VERIFIED',
      expiresAtUtcIso: null,
      verified: true,
    },
  ];
}

test('1. All valid required credentials pass with ELIGIBLE verdict and zero blockers', () => {
  const res = evaluateWorkerCredentialEligibility({
    workerRefId: 'wrk-101',
    requestedByRole: 'AGENCY',
    roleCategory: 'KITCHEN_PREP',
    asOfUtcIso: AS_OF,
    dobIso: '1999-04-12',
    documents: makeKitchenValidDocs(),
  });

  assert.equal(res.verdict, 'ELIGIBLE');
  assert.equal(res.eligible, true);
  assert.equal(res.age18PlusVerified, true);
  assert.deepEqual(res.blockerCodes, []);
  assert.deepEqual(res.warningCodes, []);
  assert.equal(res.earliestExpiryUtcIso, '2027-05-10T00:00:00.000Z');
});

test('2. Document expiring within 30 days emits EXPIRING_SOON_30D warning while remaining ELIGIBLE', () => {
  const docs = makeKitchenValidDocs().map((d) =>
    d.credentialType === 'FIRE_SAFETY'
      ? { ...d, expiresAtUtcIso: '2027-01-20T00:00:00.000Z' }
      : d
  );

  const res = evaluateWorkerCredentialEligibility({
    workerRefId: 'wrk-102',
    roleCategory: 'KITCHEN_PREP',
    asOfUtcIso: AS_OF,
    dobIso: '1998-01-01',
    documents: docs,
  });

  assert.equal(res.verdict, 'ELIGIBLE');
  assert.equal(res.eligible, true);
  assert.deepEqual(res.blockerCodes, []);
  assert.deepEqual(res.warningCodes, ['EXPIRING_SOON_30D:FIRE_SAFETY']);
});

test('3. Expired required credential blocks assignment with EXPIRED blocker code', () => {
  const docs = makeKitchenValidDocs().map((d) =>
    d.credentialType === 'POLICE_VERIFICATION'
      ? { ...d, expiresAtUtcIso: '2026-12-30T23:59:59.000Z' }
      : d
  );

  const res = evaluateWorkerCredentialEligibility({
    workerRefId: 'wrk-103',
    roleCategory: 'KITCHEN_PREP',
    asOfUtcIso: AS_OF,
    dobIso: '1997-05-20',
    documents: docs,
  });

  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.eligible, false);
  assert.deepEqual(res.blockerCodes, ['EXPIRED_POLICE_VERIFICATION']);
});

test('4. Revoked credential blocks assignment even if expiry date is far in the future', () => {
  const docs = makeKitchenValidDocs().map((d) =>
    d.credentialType === 'BANK_DBT_VERIFIED'
      ? { ...d, revoked: true, expiresAtUtcIso: '2030-01-01T00:00:00.000Z' }
      : d
  );

  const res = evaluateWorkerCredentialEligibility({
    workerRefId: 'wrk-104',
    roleCategory: 'KITCHEN_PREP',
    asOfUtcIso: AS_OF,
    dobIso: '1995-11-11',
    documents: docs,
  });

  assert.equal(res.verdict, 'BLOCKED');
  assert.deepEqual(res.blockerCodes, ['REVOKED_BANK_DBT_VERIFIED']);
});

test('5. Missing FSSAI_FOOD_HANDLER blocks KITCHEN_PREP role assignment', () => {
  const docs = makeKitchenValidDocs().filter(
    (d) => d.credentialType !== 'FSSAI_FOOD_HANDLER'
  );

  const res = evaluateWorkerCredentialEligibility({
    workerRefId: 'wrk-105',
    roleCategory: 'KITCHEN_PREP',
    asOfUtcIso: AS_OF,
    dobIso: '1996-03-14',
    documents: docs,
  });

  assert.equal(res.verdict, 'BLOCKED');
  assert.deepEqual(res.blockerCodes, ['MISSING_FSSAI_FOOD_HANDLER']);
});

test('6. Underage (<18) worker is blocked and raw DOB never leaks into returned findings or digest input check', () => {
  const minorDob = '2009-01-01'; // 17 years old on 2026-12-31
  const res = evaluateWorkerCredentialEligibility({
    workerRefId: 'wrk-106',
    roleCategory: 'KITCHEN_PREP',
    asOfUtcIso: AS_OF,
    dobIso: minorDob,
    documents: makeKitchenValidDocs(),
  });

  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.eligible, false);
  assert.equal(res.age18PlusVerified, false);
  assert.deepEqual(res.blockerCodes, ['UNDERAGE_WORKER_BLOCKED']);
  assert.equal(JSON.stringify(res).includes(minorDob), false);
});

test('7. Invalid leap-year and calendar DOB strings fail closed without leaking raw DOB', () => {
  for (const badDob of ['2001-02-29', '1900-02-29', '2000-04-31', '1999-13-01']) {
    assert.throws(
      () =>
        evaluateWorkerCredentialEligibility({
          workerRefId: 'wrk-107',
          roleCategory: 'FOH_BANQUET',
          asOfUtcIso: AS_OF,
          dobIso: badDob,
          documents: [],
        }),
      (err: unknown) =>
        err instanceof WorkerCredentialGuardError &&
        err.code === 'INVALID_DOB_CALENDAR_DATE' &&
        !err.message.includes(badDob)
    );
  }

  // Valid leap-year DOB passes calendar validation (2000 is divisible by 400).
  const leapRes = evaluateWorkerCredentialEligibility({
    workerRefId: 'wrk-107b',
    roleCategory: 'STEWARDING',
    asOfUtcIso: AS_OF,
    dobIso: '2000-02-29',
    documents: [
      { credentialType: 'FSSAI_FOOD_HANDLER', expiresAtUtcIso: '2027-06-01T00:00:00.000Z', verified: true },
      { credentialType: 'POLICE_VERIFICATION', expiresAtUtcIso: '2027-06-01T00:00:00.000Z', verified: true },
      { credentialType: 'AGE_18_ATTESTATION', verified: true },
      { credentialType: 'BANK_DBT_VERIFIED', verified: true },
    ],
  });
  assert.equal(leapRes.verdict, 'ELIGIBLE');
});

test('8. Unknown role category fails closed with UNKNOWN_ROLE_CATEGORY', () => {
  assert.throws(
    () =>
      evaluateWorkerCredentialEligibility({
        workerRefId: 'wrk-108',
        roleCategory: 'SECURITY_BOUNCER' as never,
        asOfUtcIso: AS_OF,
        dobIso: '1995-07-07',
        documents: makeKitchenValidDocs(),
      }),
    (err: unknown) =>
      err instanceof WorkerCredentialGuardError &&
      err.code === 'UNKNOWN_ROLE_CATEGORY'
  );
});

test('9. earliestExpiryUtcIso selects the chronologically earliest non-revoked expiry', () => {
  const res = evaluateWorkerCredentialEligibility({
    workerRefId: 'wrk-109',
    roleCategory: 'HOUSEKEEPING',
    asOfUtcIso: AS_OF,
    dobIso: '1994-09-09',
    documents: [
      {
        credentialType: 'POLICE_VERIFICATION',
        expiresAtUtcIso: '2027-09-01T00:00:00.000Z',
        verified: true,
      },
      {
        credentialType: 'FIRST_AID',
        expiresAtUtcIso: '2027-02-15T12:30:00.000Z',
        verified: true,
      },
      {
        credentialType: 'AGE_18_ATTESTATION',
        verified: true,
      },
      {
        credentialType: 'BANK_DBT_VERIFIED',
        verified: true,
      },
    ],
  });

  assert.equal(res.verdict, 'ELIGIBLE');
  assert.equal(res.earliestExpiryUtcIso, '2027-02-15T12:30:00.000Z');
});

test('10. Deterministic SHA-256 verificationDigestSha256 matches identically across runs', () => {
  const input = {
    workerRefId: 'wrk-110',
    roleCategory: 'FOH_BANQUET' as const,
    asOfUtcIso: AS_OF,
    dobIso: '1993-08-19',
    documents: [
      {
        credentialType: 'POLICE_VERIFICATION' as const,
        expiresAtUtcIso: '2027-04-01T00:00:00.000Z',
        verified: true,
      },
      {
        credentialType: 'FIRST_AID' as const,
        expiresAtUtcIso: '2027-03-01T00:00:00.000Z',
        verified: true,
      },
      { credentialType: 'AGE_18_ATTESTATION' as const, verified: true },
      { credentialType: 'BANK_DBT_VERIFIED' as const, verified: true },
    ],
  };

  const a = evaluateWorkerCredentialEligibility(input);
  const b = evaluateWorkerCredentialEligibility(input);
  assert.equal(a.verificationDigestSha256, b.verificationDigestSha256);
  assert.match(a.verificationDigestSha256, /^[0-9a-f]{64}$/);
});

// ---------------------------------------------------------------------------
// Audit-fix regressions: duplicates resolve to the most restrictive record,
// verification must be explicit, and role lookups are own-property only.
// ---------------------------------------------------------------------------

const auditKitchenDocs = (extra: WorkerCredentialDocumentInput[] = []): WorkerCredentialDocumentInput[] => [
  { credentialType: 'FSSAI_FOOD_HANDLER', expiresAtUtcIso: '2030-01-01T00:00:00Z', verified: true },
  { credentialType: 'POLICE_VERIFICATION', expiresAtUtcIso: '2030-01-01T00:00:00Z', verified: true },
  { credentialType: 'FIRE_SAFETY', expiresAtUtcIso: '2030-01-01T00:00:00Z', verified: true },
  { credentialType: 'AGE_18_ATTESTATION', verified: true },
  { credentialType: 'BANK_DBT_VERIFIED', verified: true },
  ...extra,
];

const auditWorkerBase = {
  workerRefId: 'worker-audit-01',
  roleCategory: 'KITCHEN_PREP' as const,
  asOfUtcIso: '2027-01-01T00:00:00Z',
  dobIso: '1990-01-01',
};

test('R1. A valid duplicate cannot hide an expired credential record (order-independent)', () => {
  const expiredLater = { credentialType: 'FSSAI_FOOD_HANDLER' as const, expiresAtUtcIso: '2024-01-01T00:00:00Z', verified: true };
  const result = evaluateWorkerCredentialEligibility({
    ...auditWorkerBase,
    documents: auditKitchenDocs([expiredLater]),
  });
  assert.equal(result.verdict, 'BLOCKED');
  assert.ok(result.blockerCodes.includes('EXPIRED_FSSAI_FOOD_HANDLER'));
});

test('R2. An unverified duplicate cannot hide behind a verified record', () => {
  const unverifiedLater = { credentialType: 'FSSAI_FOOD_HANDLER' as const, expiresAtUtcIso: '2030-01-01T00:00:00Z', verified: false };
  const result = evaluateWorkerCredentialEligibility({
    ...auditWorkerBase,
    documents: auditKitchenDocs([unverifiedLater]),
  });
  assert.equal(result.verdict, 'BLOCKED');
  assert.ok(result.blockerCodes.includes('MISSING_FSSAI_FOOD_HANDLER'));
});

test('R3. A mandatory credential with verification omitted does not count as verified', () => {
  const documents = auditKitchenDocs().map((doc) => {
    if (doc.credentialType !== 'FSSAI_FOOD_HANDLER') return doc;
    const { verified: _omitted, ...rest } = doc;
    return rest;
  });
  const result = evaluateWorkerCredentialEligibility({ ...auditWorkerBase, documents });
  assert.equal(result.verdict, 'BLOCKED');
  assert.ok(result.blockerCodes.includes('MISSING_FSSAI_FOOD_HANDLER'));
});

test('R4. Prototype-chain role categories fail with UNKNOWN_ROLE_CATEGORY, not a TypeError', () => {
  for (const roleCategory of ['constructor', '__proto__', 'toString']) {
    assert.throws(
      () => evaluateWorkerCredentialEligibility({ ...auditWorkerBase, roleCategory, documents: [] } as never),
      (err: unknown) => err instanceof WorkerCredentialGuardError && err.code === 'UNKNOWN_ROLE_CATEGORY',
      roleCategory
    );
  }
});
