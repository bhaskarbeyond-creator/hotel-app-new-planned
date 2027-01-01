/**
 * AtithiOps V4 — Unit Tests for `server/v4DisputeEvidencePackVerifier.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeSha256Hex,
  verifyDisputeEvidencePack,
  type DisputeEvidencePackInput,
} from './v4DisputeEvidencePackVerifier';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const MAKER_USER_ID = '22222222-2222-4222-8222-222222222222';
const CHECKER_USER_ID = '33333333-3333-4333-8333-333333333333';

function makeValidPack(overrides: Partial<DisputeEvidencePackInput> = {}): DisputeEvidencePackInput {
  const musterText = 'Gate QR attendance summary: 12 verified stewards, shift SHF-401';
  const invoiceText = 'Muster addendum signed by banquet duty manager at hotel gate';
  return {
    disputeId: 'dsp-2026-001',
    tenantId: TENANT_ID,
    makerUserId: MAKER_USER_ID,
    makerRole: 'AGENCY',
    makerTenantId: TENANT_ID,
    checkerUserId: CHECKER_USER_ID,
    checkerRole: 'ADMIN',
    checkerTenantId: TENANT_ID,
    checkerDecision: 'APPROVE',
    mfaStepUpAgeSeconds: 120,
    appealNotes: 'Banquet gate check-in timestamp lag reconciled against verified QR muster log.',
    checkerNotes: 'Cross-checked against signed duty roster with masked phone ****3210.',
    adjustmentAmountPaise: 450_000n,
    workerPlatformFeePaise: 0n,
    artifacts: [
      {
        artifactId: 'art-muster-01',
        sha256Hex: computeSha256Hex(musterText),
        content: musterText,
        mimeType: 'text/plain',
      },
      {
        artifactId: 'art-roster-02',
        sha256Hex: computeSha256Hex(invoiceText),
        content: invoiceText,
        mimeType: 'text/plain',
      },
    ],
    ...overrides,
  };
}

test('[EVIDENCE-VERIFIER-01] Uses zero third-party dependencies (node:crypto only)', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server/v4DisputeEvidencePackVerifier.ts'),
    'utf8'
  );
  const imports = [
    ...src.matchAll(/^\s*(?:import|export)\b[^;\n]*\bfrom\s+['"]([^'"]+)['"]/gm),
  ].map((m) => m[1]);
  assert.deepEqual(imports, ['node:crypto']);
});

test('[EVIDENCE-VERIFIER-02] Passes valid AGENCY/WORKER maker -> ADMIN/BUYER checker evidence pack with BigInt paise and MFA <= 300s', () => {
  const resAgencyAdmin = verifyDisputeEvidencePack(makeValidPack());
  assert.equal(resAgencyAdmin.ok, true);
  assert.deepEqual(resAgencyAdmin.findings, []);
  assert.equal(resAgencyAdmin.verifiedArtifactCount, 2);
  assert.equal(resAgencyAdmin.normalizedAmounts?.adjustmentAmountPaise, '450000');
  assert.equal(resAgencyAdmin.normalizedAmounts?.workerPlatformFeePaise, '0');
  assert.ok(resAgencyAdmin.packDigestSha256 && /^[0-9a-f]{64}$/.test(resAgencyAdmin.packDigestSha256));

  // Verify WORKER maker -> BUYER checker at boundary mfaStepUpAgeSeconds === 300 also passes
  const resWorkerBuyer = verifyDisputeEvidencePack(
    makeValidPack({
      makerRole: 'WORKER',
      checkerRole: 'BUYER',
      checkerDecision: 'REJECT',
      mfaStepUpAgeSeconds: 300,
    })
  );
  assert.equal(resWorkerBuyer.ok, true);
});

test('[EVIDENCE-VERIFIER-03] Detects invalid SHA-256 format, tampered artifact content, and pack digest mismatch', () => {
  const upperHex = makeValidPack({
    artifacts: [
      {
        artifactId: 'art-bad-hex',
        sha256Hex: 'A'.repeat(64),
      },
    ],
  });
  const rHex = verifyDisputeEvidencePack(upperHex);
  assert.equal(rHex.ok, false);
  assert.ok(rHex.findings.some((f) => f.code === 'INVALID_DIGEST_FORMAT'));

  const original = 'Approved 12 stewards';
  const tamperedPack = makeValidPack({
    artifacts: [
      {
        artifactId: 'art-tampered',
        sha256Hex: computeSha256Hex(original),
        content: 'Approved 18 stewards', // modified after digest computation
      },
    ],
  });
  const rTamper = verifyDisputeEvidencePack(tamperedPack);
  assert.equal(rTamper.ok, false);
  assert.ok(rTamper.findings.some((f) => f.code === 'EVIDENCE_TAMPERED'));

  const rPackMismatch = verifyDisputeEvidencePack(
    makeValidPack({ expectedPackDigestSha256: 'f'.repeat(64) })
  );
  assert.equal(rPackMismatch.ok, false);
  assert.ok(rPackMismatch.findings.some((f) => f.code === 'PACK_DIGEST_MISMATCH'));
});

test('[EVIDENCE-VERIFIER-04] Detects duplicate artifact IDs (case-insensitive) and rejects empty/prototype IDs', () => {
  const digest = computeSha256Hex('same-payload');
  const dup = verifyDisputeEvidencePack(
    makeValidPack({
      artifacts: [
        { artifactId: 'ART-101', sha256Hex: digest },
        { artifactId: 'art-101', sha256Hex: digest },
      ],
    })
  );
  assert.equal(dup.ok, false);
  assert.ok(dup.findings.some((f) => f.code === 'DUPLICATE_ARTIFACT_ID'));

  const protoId = verifyDisputeEvidencePack(
    makeValidPack({
      artifacts: [{ artifactId: '__proto__', sha256Hex: digest }],
    })
  );
  assert.equal(protoId.ok, false);
  assert.ok(protoId.findings.some((f) => f.code === 'INVALID_ARTIFACT_ID'));

  const empty = verifyDisputeEvidencePack(makeValidPack({ artifacts: [] }));
  assert.equal(empty.ok, false);
  assert.ok(empty.findings.some((f) => f.code === 'EMPTY_EVIDENCE_PACK'));
});

test('[EVIDENCE-VERIFIER-05] Enforces strict cross-org Maker != Checker roles and blocks SYSTEM role and self-approval', () => {
  // Self-approval blocked
  const selfApprove = verifyDisputeEvidencePack(
    makeValidPack({ checkerUserId: MAKER_USER_ID })
  );
  assert.equal(selfApprove.ok, false);
  assert.ok(selfApprove.findings.some((f) => f.code === 'MAKER_CHECKER_VIOLATION'));

  // SYSTEM forbidden on maker or checker
  for (const rolePatch of [
    { makerRole: 'SYSTEM' },
    { checkerRole: 'SYSTEM' },
  ]) {
    const res = verifyDisputeEvidencePack(makeValidPack(rolePatch));
    assert.equal(res.ok, false);
    assert.ok(res.findings.some((f) => f.code === 'SYSTEM_ROLE_FORBIDDEN'));
  }

  // BUYER cannot file maker appeal; AGENCY cannot act as checker
  const invalidMaker = verifyDisputeEvidencePack(makeValidPack({ makerRole: 'BUYER' }));
  assert.equal(invalidMaker.ok, false);
  assert.ok(invalidMaker.findings.some((f) => f.code === 'INVALID_MAKER_ROLE'));

  const invalidChecker = verifyDisputeEvidencePack(makeValidPack({ checkerRole: 'AGENCY' }));
  assert.equal(invalidChecker.ok, false);
  assert.ok(invalidChecker.findings.some((f) => f.code === 'INVALID_CHECKER_ROLE'));

  // Cross-tenant checker blocked
  const crossTenant = verifyDisputeEvidencePack(
    makeValidPack({ checkerTenantId: '99999999-9999-4999-8999-999999999999' })
  );
  assert.equal(crossTenant.ok, false);
  assert.ok(crossTenant.findings.some((f) => f.code === 'CROSS_TENANT_FORBIDDEN'));
});

test('[EVIDENCE-VERIFIER-06] Rejects missing, future-skewed, or expired (>300s) Checker MFA step-up grants', () => {
  const missingMfa = verifyDisputeEvidencePack(
    makeValidPack({ mfaStepUpAgeSeconds: undefined })
  );
  assert.equal(missingMfa.ok, false);
  assert.ok(missingMfa.findings.some((f) => f.code === 'MFA_STEP_UP_REQUIRED'));

  const expiredMfa = verifyDisputeEvidencePack(
    makeValidPack({ mfaStepUpAgeSeconds: 301 })
  );
  assert.equal(expiredMfa.ok, false);
  assert.ok(expiredMfa.findings.some((f) => f.code === 'MFA_STEP_UP_EXPIRED'));

  const baseMs = Date.UTC(2026, 11, 31, 18, 0, 0);
  const expiredViaClock = verifyDisputeEvidencePack(
    makeValidPack({
      mfaStepUpAgeSeconds: undefined,
      mfaVerifiedAtMs: baseMs,
      evaluatedAtMs: baseMs + 305_000,
    })
  );
  assert.equal(expiredViaClock.ok, false);
  assert.ok(expiredViaClock.findings.some((f) => f.code === 'MFA_STEP_UP_EXPIRED'));
});

test('[EVIDENCE-VERIFIER-07] Rejects raw Aadhaar, PAN, OTP, UPI, and Indian mobile numbers in appeal notes while permitting masked references', () => {
  const synthPan = ['ABC', 'DE12', '34F'].join('');
  const synthAadhaar = ['2345', '6789', '0123'].join(' ');
  const synthPhone = ['+91-', '98765', '43210'].join('');
  const synthUpi = ['rajesh.kum', 'ar@okaxis'].join('');
  const synthOtp = ['OTP code: ', '482910'].join('');

  for (const leakyNote of [
    `Worker Aadhaar is ${synthAadhaar}`,
    `Disputed vendor PAN ${synthPan} submitted`,
    `Call steward on ${synthPhone} for gate confirm`,
    `Reimbursed via UPI ${synthUpi}`,
    `Verified gate with ${synthOtp}`,
  ]) {
    const res = verifyDisputeEvidencePack(makeValidPack({ appealNotes: leakyNote }));
    assert.equal(res.ok, false, `Expected raw PII rejection for: ${leakyNote}`);
    assert.ok(res.findings.some((f) => f.code === 'RAW_PII_IN_APPEAL_NOTES'));
  }

  // Safe masked values must pass
  const safeMasked = verifyDisputeEvidencePack(
    makeValidPack({
      appealNotes: 'Aadhaar XXXX-XXXX-0123 and phone +91-XXXXXX3210 masked with UPI r***@okaxis.',
    })
  );
  assert.equal(safeMasked.ok, true);
});

test('[EVIDENCE-VERIFIER-08] Validates BigInt paise precision (>MAX_SAFE_INTEGER) and enforces workerPlatformFeePaise === 0n', () => {
  const largePaise = 9_007_199_254_740_995n; // > Number.MAX_SAFE_INTEGER
  const okLarge = verifyDisputeEvidencePack(
    makeValidPack({
      adjustmentAmountPaise: largePaise,
      workerPlatformFeePaise: 0n,
    })
  );
  assert.equal(okLarge.ok, true);
  assert.equal(okLarge.normalizedAmounts?.adjustmentAmountPaise, '9007199254740995');
  assert.equal(okLarge.normalizedAmounts?.workerPlatformFeePaise, '0');

  // Non-zero worker platform fee strictly rejected
  const feeCharged = verifyDisputeEvidencePack(
    makeValidPack({ workerPlatformFeePaise: 100n })
  );
  assert.equal(feeCharged.ok, false);
  assert.ok(feeCharged.findings.some((f) => f.code === 'WORKER_PLATFORM_FEE_FORBIDDEN'));

  // Float or negative adjustment amounts rejected
  const floatAmt = verifyDisputeEvidencePack(
    makeValidPack({ adjustmentAmountPaise: '123.45' })
  );
  assert.equal(floatAmt.ok, false);
  assert.ok(floatAmt.findings.some((f) => f.code === 'INVALID_PAISE_AMOUNT'));

  const negAmt = verifyDisputeEvidencePack(
    makeValidPack({ adjustmentAmountPaise: -50n })
  );
  assert.equal(negAmt.ok, false);
  assert.ok(negAmt.findings.some((f) => f.code === 'INVALID_PAISE_AMOUNT'));
});
