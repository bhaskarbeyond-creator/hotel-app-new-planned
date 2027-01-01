import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateTenantSuspensionCascade,
  type TenantSuspensionRequest,
} from './v4TenantSuspensionCascade';

function makeBaseReq(overrides: Partial<TenantSuspensionRequest> = {}): TenantSuspensionRequest {
  return {
    tenantId: 'tenant-banquet-hyd-01',
    entityType: 'AGENCY_VENDOR',
    fromState: 'SOFT_FROZEN',
    toState: 'SUSPENDED',
    makerActorId: 'admin-ops-maker-01',
    makerRole: 'ADMIN',
    checkerActorId: 'admin-compliance-checker-02',
    checkerRole: 'ADMIN',
    checkerMfaVerified: true,
    checkerMfaGrantId: 'mfa-stepup-20270101-09',
    reasonCode: 'COMPLIANCE_LICENCE_EXPIRED',
    executedAtIso: '2027-01-01T09:30:00+05:30',
    inFlightShiftCount: 0,
    unsettledWorkerDbtPaise: 0n,
    purgeFinancialLedgers: false,
    ...overrides,
  };
}

test('[V4-TSC-01] Soft-freeze (ACTIVE -> SOFT_FROZEN) succeeds even while active shifts and DBT payouts drain cleanly', () => {
  const res = evaluateTenantSuspensionCascade(
    makeBaseReq({
      fromState: 'ACTIVE',
      toState: 'SOFT_FROZEN',
      inFlightShiftCount: 4,
      unsettledWorkerDbtPaise: 2450000n,
    })
  );

  assert.equal(res.allowed, true);
  assert.equal(res.status, 'EXECUTED');
  assert.deepEqual(res.blockCodes, []);
  assert.ok(res.revocationPlan);
  assert.equal(res.revocationPlan.blockNewBookings, true);
  assert.equal(res.revocationPlan.revokeSessionTokens, false);
  assert.equal(res.revocationPlan.allowInFlightShiftCompletion, true);
  assert.equal(res.revocationPlan.allowWorkerDbtSettlement, true);
});

test('[V4-TSC-02] Full suspension (SOFT_FROZEN -> SUSPENDED) generates full revocation plan & allows clean reactivation to ACTIVE', () => {
  const suspendRes = evaluateTenantSuspensionCascade(makeBaseReq());
  assert.equal(suspendRes.allowed, true);
  assert.ok(suspendRes.revocationPlan);
  assert.equal(suspendRes.revocationPlan.blockNewBookings, true);
  assert.equal(suspendRes.revocationPlan.revokeSessionTokens, true);
  assert.equal(suspendRes.revocationPlan.revokeApiKeys, true);
  assert.equal(suspendRes.revocationPlan.disableWebhookEndpoints, true);
  assert.deepEqual(suspendRes.revocationPlan.actions, [
    'BLOCK_NEW_BOOKINGS',
    'DISABLE_WEBHOOK_ENDPOINTS',
    'REVOKE_ALL_API_KEYS',
    'REVOKE_ALL_SESSION_TOKENS',
    'LOCK_STATUTORY_LEDGERS_READ_ONLY',
  ]);

  const reactivateRes = evaluateTenantSuspensionCascade(
    makeBaseReq({
      fromState: 'SUSPENDED',
      toState: 'ACTIVE',
      reasonCode: 'COMPLIANCE_RENEWED_VERIFIED',
      reactivationClearanceId: 'clearance-20270102-01',
    })
  );
  assert.equal(reactivateRes.allowed, true);
  assert.equal(reactivateRes.revocationPlan?.blockNewBookings, false);
});

test('[V4-TSC-03] Blocks hard suspension and offboarding while active shifts are in-flight (IN_FLIGHT_SHIFT)', () => {
  for (const target of ['SUSPENDED', 'OFFBOARDING'] as const) {
    const res = evaluateTenantSuspensionCascade(
      makeBaseReq({
        toState: target,
        inFlightShiftCount: 3,
      })
    );
    assert.equal(res.allowed, false);
    assert.equal(res.status, 'BLOCKED');
    assert.ok(res.blockCodes.includes('IN_FLIGHT_SHIFT'));
    assert.equal(res.receiptSha256, null);
  }
});

test('[V4-TSC-04] Blocks hard suspension/offboarding while BigInt worker DBT payouts remain unsettled (including > MAX_SAFE_INTEGER)', () => {
  const hugeUnsettled = (BigInt(Number.MAX_SAFE_INTEGER) + 500n).toString();
  const res = evaluateTenantSuspensionCascade(
    makeBaseReq({
      toState: 'OFFBOARDING',
      unsettledWorkerDbtPaise: hugeUnsettled,
    })
  );
  assert.equal(res.allowed, false);
  assert.ok(res.blockCodes.includes('UNSETTLED_PAYOUT'));
});

test('[V4-TSC-05] Rejects non-ADMIN roles (BUYER|AGENCY|WORKER) and forbids SYSTEM/OPERATOR roles', () => {
  for (const role of ['BUYER', 'AGENCY', 'WORKER']) {
    const res = evaluateTenantSuspensionCascade(makeBaseReq({ checkerRole: role }));
    assert.equal(res.allowed, false);
    assert.ok(res.blockCodes.includes('NON_ADMIN_CHECKER'));
  }

  for (const forbidden of ['SYSTEM', 'OPERATOR']) {
    const res = evaluateTenantSuspensionCascade(makeBaseReq({ checkerRole: forbidden }));
    assert.equal(res.allowed, false);
    assert.ok(res.blockCodes.includes('FORBIDDEN_ROLE'));
  }
});

test('[V4-TSC-06] Blocks suspension when ADMIN MFA step-up verification or grant ID is missing', () => {
  const noMfa = evaluateTenantSuspensionCascade(
    makeBaseReq({ checkerMfaVerified: false })
  );
  assert.equal(noMfa.allowed, false);
  assert.ok(noMfa.blockCodes.includes('MFA_STEP_UP_REQUIRED'));

  const noGrant = evaluateTenantSuspensionCascade(
    makeBaseReq({ checkerMfaGrantId: '' })
  );
  assert.equal(noGrant.allowed, false);
  assert.ok(noGrant.blockCodes.includes('MFA_STEP_UP_REQUIRED'));
});

test('[V4-TSC-07] Blocks dual-control self-approval when makerActorId === checkerActorId', () => {
  const selfApproved = evaluateTenantSuspensionCascade(
    makeBaseReq({
      makerActorId: 'admin-same-01',
      checkerActorId: 'admin-same-01',
    })
  );
  assert.equal(selfApproved.allowed, false);
  assert.ok(selfApproved.blockCodes.includes('SELF_APPROVAL_FORBIDDEN'));
});

test('[V4-TSC-08] Rejects invalid lifecycle transitions including terminal ARCHIVED -> ACTIVE', () => {
  const archivedReactivation = evaluateTenantSuspensionCascade(
    makeBaseReq({
      fromState: 'ARCHIVED',
      toState: 'ACTIVE',
      reactivationClearanceId: 'clearance-illegal',
    })
  );
  assert.equal(archivedReactivation.allowed, false);
  assert.ok(archivedReactivation.blockCodes.includes('INVALID_STATE_TRANSITION'));

  const skipOffboard = evaluateTenantSuspensionCascade(
    makeBaseReq({
      fromState: 'ACTIVE',
      toState: 'ARCHIVED',
    })
  );
  assert.equal(skipOffboard.allowed, false);
  assert.ok(skipOffboard.blockCodes.includes('INVALID_STATE_TRANSITION'));
});

test('[V4-TSC-09] Preserves 8-year read-only legal-hold tax/EPFO/audit ledgers and blocks ledger purge attempts', () => {
  const purgeAttempt = evaluateTenantSuspensionCascade(
    makeBaseReq({
      fromState: 'OFFBOARDING',
      toState: 'ARCHIVED',
      purgeFinancialLedgers: true,
    })
  );
  assert.equal(purgeAttempt.allowed, false);
  assert.ok(purgeAttempt.blockCodes.includes('LEGAL_HOLD_LEDGER_PRESERVATION_REQUIRED'));

  const validArchive = evaluateTenantSuspensionCascade(
    makeBaseReq({
      fromState: 'OFFBOARDING',
      toState: 'ARCHIVED',
    })
  );
  assert.equal(validArchive.allowed, true);
  assert.equal(validArchive.preservedReadOnlyLedgers.length, 4);
  for (const ledger of validArchive.preservedReadOnlyLedgers) {
    assert.equal(ledger.readOnly, true);
    assert.equal(ledger.legalHold, true);
    assert.equal(ledger.retentionYears, 8);
  }
});

test('[V4-TSC-10] Emits deterministic 64-hex SHA-256 cascade receipt hash sensitive to state & actor changes', () => {
  const reqA = makeBaseReq();
  const reqA2 = makeBaseReq();
  const reqB = makeBaseReq({ reasonCode: 'DISPUTE_HOLD_TRIGGERED' });

  const resA = evaluateTenantSuspensionCascade(reqA);
  const resA2 = evaluateTenantSuspensionCascade(reqA2);
  const resB = evaluateTenantSuspensionCascade(reqB);

  assert.ok(resA.receiptSha256 && /^[0-9a-f]{64}$/.test(resA.receiptSha256));
  assert.equal(resA.receiptSha256, resA2.receiptSha256);
  assert.notEqual(resA.receiptSha256, resB.receiptSha256);
});

// ---------------------------------------------------------------------------
// Audit-fix regressions: maker-checker case variants, calendar timestamps, purge flag.
// ---------------------------------------------------------------------------

const auditSuspensionBase: TenantSuspensionRequest = {
  tenantId: 'tenant-audit-01',
  entityType: 'AGENCY_VENDOR',
  fromState: 'ACTIVE',
  toState: 'SUSPENDED',
  makerActorId: 'admin-maker-audit',
  makerRole: 'ADMIN',
  checkerActorId: 'admin-checker-audit',
  checkerRole: 'ADMIN',
  checkerMfaVerified: true,
  checkerMfaGrantId: 'mfa-grant-audit-01',
  reasonCode: 'FRAUD_REVIEW',
  executedAtIso: '2027-01-01T00:00:00Z',
  inFlightShiftCount: 0,
  unsettledWorkerDbtPaise: '0',
};

test('R1. Maker-checker self-approval is blocked across case variants of one actor ID', () => {
  const result = evaluateTenantSuspensionCascade({
    ...auditSuspensionBase,
    makerActorId: 'Admin-Same-01',
    checkerActorId: 'admin-same-01',
  });
  assert.equal(result.allowed, false);
  assert.ok(result.blockCodes.includes('SELF_APPROVAL_FORBIDDEN'));
});

test('R2. Impossible calendar timestamps (2027-02-31) are rejected', () => {
  const result = evaluateTenantSuspensionCascade({
    ...auditSuspensionBase,
    executedAtIso: '2027-02-31T00:00:00Z',
  });
  assert.equal(result.allowed, false);
  assert.ok(result.blockCodes.includes('INVALID_INPUT'));
});

test('R3. Any non-false purge flag is refused, not only the literal boolean true', () => {
  const result = evaluateTenantSuspensionCascade({
    ...auditSuspensionBase,
    purgeFinancialLedgers: 'yes' as unknown as boolean,
  });
  assert.equal(result.allowed, false);
  assert.ok(result.blockCodes.includes('LEGAL_HOLD_LEDGER_PRESERVATION_REQUIRED'));
});
