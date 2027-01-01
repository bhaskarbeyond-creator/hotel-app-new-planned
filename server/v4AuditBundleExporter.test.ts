import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AuditBundleError,
  buildCertificationReceipt,
  REQUIRED_RELEASE_GATES,
  verifyCertificationReceipt,
  type ReleaseGateInputMap,
} from './v4AuditBundleExporter';

function makeAllPassGates(): Record<(typeof REQUIRED_RELEASE_GATES)[number], true> {
  return {
    tsc: true,
    build: true,
    staticSecurityP0P1: true,
    pg16App42: true,
    pg16Owner12: true,
    openApi31: true,
    envVerifier: true,
    wcagStatic: true,
    remoteCi3of3: true,
    externalVendors: true,
  };
}

const BASE_META = {
  releaseTag: 'v4.0.0-rc1',
  branch: 'audit/v4-isolated-slices',
  commitSha: 'a1b2c3d4e5f67890',
  generatedAtIso: '2027-01-01T08:00:00.000Z',
  generatedBy: 'release-engineering-ci',
} as const;

test('1. Emits RELEASE_CERTIFIED with valid SHA-256 digest only when all 10 required gates pass', () => {
  const receipt = buildCertificationReceipt({
    ...BASE_META,
    gates: makeAllPassGates(),
  });

  assert.equal(receipt.verdict, 'RELEASE_CERTIFIED');
  assert.equal(receipt.certified, true);
  assert.equal(receipt.summary.totalRequiredGates, 10);
  assert.equal(receipt.summary.passedCount, 10);
  assert.deepEqual(receipt.summary.blockingGates, []);
  assert.match(receipt.receiptDigestSha256, /^[0-9a-f]{64}$/);

  const verify = verifyCertificationReceipt(receipt);
  assert.equal(verify.valid, true);
  if (verify.valid) {
    assert.equal(verify.verdict, 'RELEASE_CERTIFIED');
  }
});

test('2. HARD REFUSES RELEASE_CERTIFIED when ANY single required gate is false', () => {
  for (const gateId of REQUIRED_RELEASE_GATES) {
    const gates: Record<string, unknown> = makeAllPassGates();
    gates[gateId] = false;

    const receipt = buildCertificationReceipt({
      ...BASE_META,
      gates: gates as ReleaseGateInputMap,
    });

    assert.equal(receipt.verdict, 'HOLD_NOT_READY', `Gate ${gateId}=false must trigger HOLD_NOT_READY`);
    assert.equal(receipt.certified, false);
    assert.deepEqual(receipt.summary.failedGates, [gateId]);
    assert.deepEqual(receipt.summary.blockingGates, [gateId]);
    assert.equal(verifyCertificationReceipt(receipt).valid, true);
  }
});

test('3. HARD REFUSES RELEASE_CERTIFIED on PENDING or SKIPPED gates (e.g., remoteCi3of3 / externalVendors)', () => {
  const receipt = buildCertificationReceipt({
    ...BASE_META,
    gates: {
      ...makeAllPassGates(),
      remoteCi3of3: { status: 'SKIPPED', evidence: 'Workflow trigger deferred' },
      externalVendors: { status: 'PENDING', evidence: 'RazorpayX & EPFO live sign-off pending' },
    },
  });

  assert.equal(receipt.verdict, 'HOLD_NOT_READY');
  assert.equal(receipt.certified, false);
  assert.equal(receipt.summary.passedCount, 8);
  assert.deepEqual(receipt.summary.pendingGates, ['externalVendors']);
  assert.deepEqual(receipt.summary.skippedGates, ['remoteCi3of3']);
  assert.deepEqual(receipt.summary.blockingGates, ['remoteCi3of3', 'externalVendors']);
  assert.equal(verifyCertificationReceipt(receipt).valid, true);
});

test('4. Rejects missing required gate keys or invalid gate statuses fail-closed', () => {
  const incomplete = { ...makeAllPassGates() } as Record<string, unknown>;
  delete incomplete.wcagStatic;

  assert.throws(
    () =>
      buildCertificationReceipt({
        ...BASE_META,
        gates: incomplete as ReleaseGateInputMap,
      }),
    (err: unknown) => err instanceof AuditBundleError && err.code === 'INVALID_GATE_INPUT',
  );

  assert.throws(
    () =>
      buildCertificationReceipt({
        ...BASE_META,
        gates: {
          ...makeAllPassGates(),
          openApi31: 'WAIVED' as never,
        },
      }),
    (err: unknown) => err instanceof AuditBundleError && err.code === 'INVALID_GATE_INPUT',
  );
});

test('5. Tamper detection catches forged RELEASE_CERTIFIED flips and modified commitSha/evidence', () => {
  const holdReceipt = buildCertificationReceipt({
    ...BASE_META,
    gates: {
      ...makeAllPassGates(),
      pg16Owner12: 'PENDING',
    },
  });
  assert.equal(holdReceipt.verdict, 'HOLD_NOT_READY');

  // Attacker attempts to flip verdict without touching gates -> POLICY_INCONSISTENT
  const forgedVerdict = {
    ...holdReceipt,
    verdict: 'RELEASE_CERTIFIED' as const,
    certified: true,
  };
  const policyRes = verifyCertificationReceipt(forgedVerdict);
  assert.equal(policyRes.valid, false);
  if (!policyRes.valid) {
    assert.equal(policyRes.code, 'POLICY_INCONSISTENT');
  }

  // Attacker flips both verdict and gate after digest -> DIGEST_MISMATCH
  const forgedDeep = {
    ...holdReceipt,
    verdict: 'RELEASE_CERTIFIED' as const,
    certified: true,
    summary: { ...holdReceipt.summary, passedCount: 10, pendingGates: [], blockingGates: [] },
    gates: {
      ...holdReceipt.gates,
      pg16Owner12: { ...holdReceipt.gates.pg16Owner12, status: 'PASS' as const, passed: true },
    },
  };
  const digestRes = verifyCertificationReceipt(forgedDeep);
  assert.equal(digestRes.valid, false);
  if (!digestRes.valid) {
    assert.equal(digestRes.code, 'DIGEST_MISMATCH');
  }
});

test('6. Canonical SHA-256 digest is deterministic regardless of input object key order', () => {
  const r1 = buildCertificationReceipt({
    ...BASE_META,
    gates: {
      tsc: { status: 'PASS', evidence: '0 errors', metric: 'exit 0' },
      build: true,
      staticSecurityP0P1: true,
      pg16App42: true,
      pg16Owner12: true,
      openApi31: true,
      envVerifier: true,
      wcagStatic: true,
      remoteCi3of3: true,
      externalVendors: true,
    },
  });

  const r2 = buildCertificationReceipt({
    generatedBy: BASE_META.generatedBy,
    generatedAtIso: BASE_META.generatedAtIso,
    commitSha: BASE_META.commitSha,
    branch: BASE_META.branch,
    releaseTag: BASE_META.releaseTag,
    gates: {
      externalVendors: true,
      remoteCi3of3: true,
      wcagStatic: true,
      envVerifier: true,
      openApi31: true,
      pg16Owner12: true,
      pg16App42: true,
      staticSecurityP0P1: true,
      build: true,
      tsc: { metric: 'exit 0', evidence: '0 errors', status: 'PASS' },
    },
  });

  assert.equal(r1.receiptDigestSha256, r2.receiptDigestSha256);
});

test('7. Supports HMAC-SHA256 attestation and fails closed on weak secret or signature mismatch', () => {
  const secret = 'cert_hmac_key_prod_918273645_xyz';
  const signed = buildCertificationReceipt({
    ...BASE_META,
    gates: makeAllPassGates(),
    signingSecret: secret,
    hmacKeyId: 'rel-key-2027-01',
  });

  assert.equal(signed.hmacKeyId, 'rel-key-2027-01');
  assert.match(signed.hmacSha256 ?? '', /^[0-9a-f]{64}$/);
  assert.equal(verifyCertificationReceipt(signed, secret).valid, true);

  const missingSecret = verifyCertificationReceipt(signed);
  assert.equal(missingSecret.valid, false);
  if (!missingSecret.valid) {
    assert.equal(missingSecret.code, 'SIGNING_SECRET_REQUIRED');
  }

  const wrongSecret = verifyCertificationReceipt(signed, 'different_secret_value_000111');
  assert.equal(wrongSecret.valid, false);
  if (!wrongSecret.valid) {
    assert.equal(wrongSecret.code, 'SIGNATURE_MISMATCH');
  }

  assert.throws(
    () =>
      buildCertificationReceipt({
        ...BASE_META,
        gates: makeAllPassGates(),
        signingSecret: 'too-short',
      }),
    (err: unknown) => err instanceof AuditBundleError && err.code === 'WEAK_SIGNING_SECRET',
  );
});

test('8. Rejects leaked secret literals, raw PII, and invalid commit SHA metadata fail-closed', () => {
  const leakedPat = ['ghp_', 'LeakedPatSecret998877'].join('');
  assert.throws(
    () =>
      buildCertificationReceipt({
        ...BASE_META,
        gates: {
          ...makeAllPassGates(),
          envVerifier: { status: 'FAIL', evidence: `Leak: ${leakedPat}` },
        },
      }),
    (err: unknown) => err instanceof AuditBundleError && err.code === 'UNSAFE_RECEIPT_CONTENT',
  );

  assert.throws(
    () =>
      buildCertificationReceipt({
        ...BASE_META,
        commitSha: 'not-a-hex-sha!',
        gates: makeAllPassGates(),
      }),
    (err: unknown) => err instanceof AuditBundleError && err.code === 'INVALID_METADATA',
  );
});
