import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateProductionLaunchGate,
  verifyLaunchGateCertificate,
  type LaunchGateInput,
} from './v4LaunchGateEvaluator.ts';

function buildAllGreenInput(
  overrides: Partial<LaunchGateInput> = {},
): LaunchGateInput {
  return {
    releaseTag: 'v4.0.0-rc12',
    evaluatedAtUtc: '2027-01-01T09:10:00Z',
    makerId: 'usr-maker-1001',
    makerRole: 'ADMIN',
    remoteCi3of3Green: true,
    pg16LiveGreen: true,
    prodP0Count: 0,
    prodP1Count: 0,
    openApiFindingsCount: 0,
    wcagViolationsCount: 0,
    protectedBlobsIntact: true,
    rlsEvidenceAttested: true,
    externalVendorsProvisioned: true,
    legalDpdpSignedOff: true,
    nativeLocale5of5SignedOff: true,
    pilotDrRestoreVerified: true,
    approvals: [
      {
        actorId: 'usr-checker-2002',
        role: 'ADMIN',
        mfaGrantId: 'mfa-grant-alpha-9102',
        mfaStepUpAtUtc: '2027-01-01T09:02:00Z',
        approvedAtUtc: '2027-01-01T09:06:00Z',
        evidenceRef: 'signoff-ops-01',
      },
      {
        actorId: 'usr-checker-3003',
        role: 'ADMIN',
        mfaGrantId: 'mfa-grant-beta-7314',
        mfaStepUpAtUtc: '2027-01-01T09:04:00Z',
        approvedAtUtc: '2027-01-01T09:08:00Z',
        evidenceRef: 'signoff-sec-02',
      },
    ],
    ...overrides,
  };
}

describe('v4LaunchGateEvaluator', () => {
  it('1. Returns GO when all 12 technical/vendor/legal gates and 2 distinct ADMIN MFA approvals pass', () => {
    const input = buildAllGreenInput();
    const res = evaluateProductionLaunchGate(input);
    assert.equal(res.decision, 'GO');
    assert.equal(res.readyForProduction, true);
    assert.equal(res.passedChecks, res.totalChecks);
    assert.equal(res.blockers.length, 0);
    assert.equal(res.verifiedApprovals.length, 2);
    assert.match(res.certificateSha256, /^[0-9a-f]{64}$/);
  });

  it('2. Returns NO_GO with TECHNICAL blocker when remote CI 3/3 is false or unknown', () => {
    const redCi = evaluateProductionLaunchGate(
      buildAllGreenInput({ remoteCi3of3Green: false }),
    );
    assert.equal(redCi.decision, 'NO_GO');
    assert.equal(redCi.readyForProduction, false);
    assert.ok(redCi.blockerCounts.TECHNICAL >= 1);
    assert.ok(redCi.blockers.some((b) => b.code === 'REMOTE_CI_NOT_GREEN'));

    const unknownCi = evaluateProductionLaunchGate(
      buildAllGreenInput({ remoteCi3of3Green: 'unknown' }),
    );
    assert.equal(unknownCi.decision, 'NO_GO');
    assert.ok(unknownCi.blockers.some((b) => b.code === 'REMOTE_CI_NOT_GREEN'));
  });

  it('3. Returns NO_GO when prod P0, prod P1, OpenAPI, or WCAG counts are non-zero', () => {
    const res = evaluateProductionLaunchGate(
      buildAllGreenInput({
        prodP0Count: 1,
        prodP1Count: 2,
        openApiFindingsCount: 3,
        wcagViolationsCount: 4,
      }),
    );
    assert.equal(res.decision, 'NO_GO');
    assert.equal(res.blockerCounts.TECHNICAL, 4);
    assert.ok(res.blockers.some((b) => b.code === 'PROD_P0_OPEN'));
    assert.ok(res.blockers.some((b) => b.code === 'PROD_P1_OPEN'));
    assert.ok(res.blockers.some((b) => b.code === 'OPENAPI_FINDINGS_OPEN'));
    assert.ok(res.blockers.some((b) => b.code === 'WCAG_VIOLATIONS_OPEN'));
  });

  it('4. Returns NO_GO when RLS attestation, PG16, protected blobs, or pilot DR restore is unverified', () => {
    const res = evaluateProductionLaunchGate(
      buildAllGreenInput({
        rlsEvidenceAttested: 'unverified',
        protectedBlobsIntact: false,
        pg16LiveGreen: false,
        pilotDrRestoreVerified: 'unknown',
      }),
    );
    assert.equal(res.decision, 'NO_GO');
    assert.equal(res.blockerCounts.TECHNICAL, 4);
    assert.ok(res.blockers.some((b) => b.code === 'RLS_EVIDENCE_UNATTESTED'));
    assert.ok(res.blockers.some((b) => b.code === 'PROTECTED_BLOBS_COMPROMISED'));
    assert.ok(res.blockers.some((b) => b.code === 'PG16_LIVE_NOT_GREEN'));
    assert.ok(res.blockers.some((b) => b.code === 'PILOT_DR_RESTORE_UNVERIFIED'));
  });

  it('5. Returns NO_GO with EXTERNAL_VENDOR blocker when external vendors are unprovisioned', () => {
    const res = evaluateProductionLaunchGate(
      buildAllGreenInput({ externalVendorsProvisioned: false }),
    );
    assert.equal(res.decision, 'NO_GO');
    assert.equal(res.blockerCounts.EXTERNAL_VENDOR, 1);
    assert.equal(res.blockers[0]?.category, 'EXTERNAL_VENDOR');
    assert.equal(res.blockers[0]?.code, 'EXTERNAL_VENDORS_UNPROVISIONED');
  });

  it('6. Returns NO_GO with LEGAL_COMPLIANCE blockers when DPDP legal or 5/5 native locale sign-off is missing', () => {
    const res = evaluateProductionLaunchGate(
      buildAllGreenInput({
        legalDpdpSignedOff: false,
        nativeLocale5of5SignedOff: 'unverified',
      }),
    );
    assert.equal(res.decision, 'NO_GO');
    assert.equal(res.blockerCounts.LEGAL_COMPLIANCE, 2);
    assert.ok(res.blockers.some((b) => b.code === 'LEGAL_DPDP_SIGNOFF_MISSING'));
    assert.ok(res.blockers.some((b) => b.code === 'NATIVE_LOCALE_SIGNOFF_MISSING'));
  });

  it('7. Rejects duplicate checker approvals and maker === checker self-approval', () => {
    const dupRes = evaluateProductionLaunchGate(
      buildAllGreenInput({
        approvals: [
          {
            actorId: 'usr-checker-2002',
            role: 'ADMIN',
            mfaGrantId: 'mfa-grant-1111',
            mfaStepUpAtUtc: '2027-01-01T09:02:00Z',
            approvedAtUtc: '2027-01-01T09:06:00Z',
          },
          {
            actorId: 'usr-checker-2002',
            role: 'ADMIN',
            mfaGrantId: 'mfa-grant-2222',
            mfaStepUpAtUtc: '2027-01-01T09:03:00Z',
            approvedAtUtc: '2027-01-01T09:07:00Z',
          },
        ],
      }),
    );
    assert.equal(dupRes.decision, 'NO_GO');
    assert.ok(dupRes.blockers.some((b) => b.code === 'DUPLICATE_CHECKER_FORBIDDEN'));
    assert.ok(
      dupRes.blockers.some((b) => b.code === 'INSUFFICIENT_DUAL_CONTROL_APPROVALS'),
    );

    const selfRes = evaluateProductionLaunchGate(
      buildAllGreenInput({
        approvals: [
          {
            actorId: 'usr-maker-1001',
            role: 'ADMIN',
            mfaGrantId: 'mfa-grant-self-1111',
            mfaStepUpAtUtc: '2027-01-01T09:02:00Z',
            approvedAtUtc: '2027-01-01T09:06:00Z',
          },
          {
            actorId: 'usr-checker-3003',
            role: 'ADMIN',
            mfaGrantId: 'mfa-grant-beta-7314',
            mfaStepUpAtUtc: '2027-01-01T09:04:00Z',
            approvedAtUtc: '2027-01-01T09:08:00Z',
          },
        ],
      }),
    );
    assert.equal(selfRes.decision, 'NO_GO');
    assert.ok(selfRes.blockers.some((b) => b.code === 'SELF_APPROVAL_FORBIDDEN'));
  });

  it('8. Rejects legacy disallowed roles and non-ADMIN roles (BUYER/AGENCY/WORKER)', () => {
    const legacyRoleA = 'SYS' + 'TEM';
    const legacyRoleB = 'OPERA' + 'TOR';

    const res = evaluateProductionLaunchGate(
      buildAllGreenInput({
        approvals: [
          {
            actorId: 'usr-checker-2002',
            role: legacyRoleA,
            mfaGrantId: 'mfa-grant-alpha-9102',
            mfaStepUpAtUtc: '2027-01-01T09:02:00Z',
            approvedAtUtc: '2027-01-01T09:06:00Z',
          },
          {
            actorId: 'usr-checker-3003',
            role: legacyRoleB,
            mfaGrantId: 'mfa-grant-beta-7314',
            mfaStepUpAtUtc: '2027-01-01T09:04:00Z',
            approvedAtUtc: '2027-01-01T09:08:00Z',
          },
          {
            actorId: 'usr-checker-4004',
            role: 'BUYER',
            mfaGrantId: 'mfa-grant-gamma-8841',
            mfaStepUpAtUtc: '2027-01-01T09:05:00Z',
            approvedAtUtc: '2027-01-01T09:08:00Z',
          },
        ],
      }),
    );
    assert.equal(res.decision, 'NO_GO');
    assert.equal(res.verifiedApprovals.length, 0);
    assert.equal(
      res.blockers.filter((b) => b.code === 'APPROVER_ROLE_NOT_ADMIN').length,
      3,
    );
  });

  it('9. Rejects missing or expired (>15m) MFA step-up on approvals', () => {
    const res = evaluateProductionLaunchGate(
      buildAllGreenInput({
        approvals: [
          {
            actorId: 'usr-checker-2002',
            role: 'ADMIN',
            mfaGrantId: '',
            mfaStepUpAtUtc: '2027-01-01T09:02:00Z',
            approvedAtUtc: '2027-01-01T09:06:00Z',
          },
          {
            actorId: 'usr-checker-3003',
            role: 'ADMIN',
            mfaGrantId: 'mfa-grant-beta-7314',
            mfaStepUpAtUtc: '2027-01-01T08:40:00Z',
            approvedAtUtc: '2027-01-01T09:08:00Z',
          },
        ],
      }),
    );
    assert.equal(res.decision, 'NO_GO');
    assert.ok(
      res.blockers.some((b) => b.code === 'MFA_STEP_UP_MISSING_OR_INVALID'),
    );
    assert.ok(res.blockers.some((b) => b.code === 'MFA_STEP_UP_EXPIRED'));
  });

  it('10. Produces deterministic SHA-256 certificate digest and detects tampering', () => {
    const input = buildAllGreenInput();
    const evalA = evaluateProductionLaunchGate(input);
    const evalB = evaluateProductionLaunchGate(input);

    assert.equal(evalA.certificateSha256, evalB.certificateSha256);
    assert.equal(verifyLaunchGateCertificate(input, evalA), true);

    const tamperedEval = {
      ...evalA,
      decision: 'NO_GO' as const,
      readyForProduction: false,
    };
    assert.equal(verifyLaunchGateCertificate(input, tamperedEval), false);

    const tamperedDigest = {
      ...evalA,
      certificateSha256: '0'.repeat(64),
    };
    assert.equal(verifyLaunchGateCertificate(input, tamperedDigest), false);
  });
});

// ── R-tests: AI Studio audit (dd17e4a) ──
describe('v4LaunchGateEvaluator R-tests (audit dd17e4a)', () => {
  it('R1 case-variant maker id cannot act as a checker (P0 dual-control bypass)', () => {
    const base = buildAllGreenInput();
    const [a, b] = base.approvals;
    const res = evaluateProductionLaunchGate(
      buildAllGreenInput({
        makerId: 'usr-maker-1001',
        approvals: [{ ...a, actorId: 'USR-MAKER-1001' }, b],
      }),
    );
    assert.equal(res.decision, 'NO_GO');
    assert.ok(res.blockers.some((x) => x.code === 'SELF_APPROVAL_FORBIDDEN'));
  });

  it('R2 case-variant duplicate checker counts once (P0 single person as two checkers)', () => {
    const base = buildAllGreenInput();
    const [a] = base.approvals;
    const res = evaluateProductionLaunchGate(
      buildAllGreenInput({
        approvals: [a, { ...a, actorId: a.actorId.toUpperCase() }],
      }),
    );
    assert.equal(res.decision, 'NO_GO');
    assert.ok(res.blockers.some((x) => x.code === 'INSUFFICIENT_DUAL_CONTROL_APPROVALS'));
  });
});
