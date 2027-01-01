import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BuyerCreditGuardError,
  evaluateBuyerCreditLimit,
  type BuyerCreditEvaluationInput,
} from './v4BuyerCreditLimitGuard';

const AS_OF = '2027-01-15T10:00:00.000Z';

function baseInput(
  overrides: Partial<BuyerCreditEvaluationInput> = {}
): BuyerCreditEvaluationInput {
  return {
    buyerRefId: 'hotel_vizag_001',
    requestedByRole: 'BUYER',
    asOfUtcIso: AS_OF,
    approvedCreditLimitPaise: 500_000_00n, // ₹5,00,000
    activeUnpaidExposurePaise: 200_000_00n, // ₹2,00,000
    pendingShiftEstimatePaise: 75_000_00n, // ₹75,000
    agingBuckets: {
      CURRENT: 150_000_00n,
      DAYS_1_15: 50_000_00n,
      DAYS_16_30: 0n,
      OVERDUE_GT_30: 0n,
    },
    ...overrides,
  };
}

test('1. Within-limit buyer booking is APPROVED with zero excess and zero worker wage deduction', () => {
  const res = evaluateBuyerCreditLimit(baseInput());
  assert.equal(res.verdict, 'APPROVED');
  assert.equal(res.allowed, true);
  assert.equal(res.overrideApplied, false);
  assert.equal(res.projectedExposurePaise, 275_000_00n);
  assert.equal(res.availableCreditPaise, 300_000_00n);
  assert.equal(res.excessPaise, 0n);
  assert.deepEqual(res.blockerCodes, []);
  assert.equal(res.workerWageDeductionPaise, 0n);
  assert.equal(res.walletCustodyHeld, false);
  assert.equal(res.directDbtProtected, true);
});

test('2. Over-limit buyer booking is BLOCKED with exact BigInt paise excess', () => {
  const res = evaluateBuyerCreditLimit(
    baseInput({
      approvedCreditLimitPaise: 250_000_00n,
      activeUnpaidExposurePaise: 210_000_00n,
      pendingShiftEstimatePaise: 55_125_50n, // ₹55,125.50
    })
  );
  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.allowed, false);
  assert.equal(res.projectedExposurePaise, 265_125_50n);
  assert.equal(res.excessPaise, 15_125_50n);
  assert.deepEqual(res.blockerCodes, ['CREDIT_LIMIT_EXCEEDED']);
  assert.equal(res.workerWageDeductionPaise, 0n);
});

test('3. BigInt arithmetic preserves exact paise above Number.MAX_SAFE_INTEGER without float rounding', () => {
  // Exceeds 9_007_199_254_740_991 (Number.MAX_SAFE_INTEGER), where Number precision drops odd integers
  const limit = 9_007_199_254_740_999n;
  const active = 9_007_199_254_740_993n;
  const pending = 7n;

  const res = evaluateBuyerCreditLimit(
    baseInput({
      approvedCreditLimitPaise: limit,
      activeUnpaidExposurePaise: active,
      pendingShiftEstimatePaise: pending,
      agingBuckets: {
        CURRENT: active,
        DAYS_1_15: 0n,
        DAYS_16_30: 0n,
        OVERDUE_GT_30: 0n,
      },
    })
  );

  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.projectedExposurePaise, 9_007_199_254_741_000n);
  assert.equal(res.excessPaise, 1n);
  assert.equal(res.availableCreditPaise, 6n);
});

test('4. Any OVERDUE_GT_30 > 0n auto-blocks new bookings even when credit line has room', () => {
  const res = evaluateBuyerCreditLimit(
    baseInput({
      approvedCreditLimitPaise: 1_000_000_00n,
      activeUnpaidExposurePaise: 100_000_00n,
      pendingShiftEstimatePaise: 10_000_00n,
      agingBuckets: {
        CURRENT: 50_000_00n,
        DAYS_1_15: 0n,
        DAYS_16_30: 0n,
        OVERDUE_GT_30: 50_000_00n,
      },
    })
  );
  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.allowed, false);
  assert.equal(res.excessPaise, 0n);
  assert.equal(res.overdueGt30Paise, 50_000_00n);
  assert.deepEqual(res.blockerCodes, ['OVERDUE_GT_30_BLOCKED']);
});

test('5. Valid bounded ADMIN MFA step-up override (maker !== checker) allows booking with audit trail', () => {
  const res = evaluateBuyerCreditLimit(
    baseInput({
      approvedCreditLimitPaise: 200_000_00n,
      activeUnpaidExposurePaise: 180_000_00n,
      pendingShiftEstimatePaise: 40_000_00n,
      agingBuckets: {
        CURRENT: 150_000_00n,
        DAYS_1_15: 0n,
        DAYS_16_30: 0n,
        OVERDUE_GT_30: 30_000_00n,
      },
      adminOverride: {
        overrideRole: 'ADMIN',
        mfaVerified: true,
        makerUserId: 'adm_vizag_maker_01',
        checkerUserId: 'adm_hq_checker_02',
        reasonCode: 'RTGS_UTR_CONFIRMED_PENDING_RECON',
        issuedAtUtcIso: '2027-01-15T09:00:00.000Z',
        expiresAtUtcIso: '2027-01-15T21:00:00.000Z',
      },
    })
  );

  assert.equal(res.verdict, 'APPROVED_VIA_OVERRIDE');
  assert.equal(res.allowed, true);
  assert.equal(res.overrideApplied, true);
  assert.equal(res.excessPaise, 20_000_00n);
  assert.deepEqual(res.blockerCodes, [
    'CREDIT_LIMIT_EXCEEDED',
    'OVERDUE_GT_30_BLOCKED',
  ]);
  assert.equal(res.workerWageDeductionPaise, 0n);
  assert.equal(res.walletCustodyHeld, false);
});

test('6. Expired ADMIN override fails closed with OVERRIDE_EXPIRED', () => {
  assert.throws(
    () =>
      evaluateBuyerCreditLimit(
        baseInput({
          adminOverride: {
            overrideRole: 'ADMIN',
            mfaVerified: true,
            makerUserId: 'adm_1',
            checkerUserId: 'adm_2',
            reasonCode: 'TEMP_RELIEF',
            issuedAtUtcIso: '2027-01-14T08:00:00.000Z',
            expiresAtUtcIso: '2027-01-15T09:59:59.000Z',
          },
        })
      ),
    (err) =>
      err instanceof BuyerCreditGuardError && err.code === 'OVERRIDE_EXPIRED'
  );
});

test('7. Override with maker === checker fails closed with OVERRIDE_MAKER_CHECKER_VIOLATION', () => {
  assert.throws(
    () =>
      evaluateBuyerCreditLimit(
        baseInput({
          adminOverride: {
            overrideRole: 'ADMIN',
            mfaVerified: true,
            makerUserId: 'adm_same_user',
            checkerUserId: 'ADM_SAME_USER',
            reasonCode: 'TEMP_RELIEF',
            issuedAtUtcIso: '2027-01-15T09:00:00.000Z',
            expiresAtUtcIso: '2027-01-15T18:00:00.000Z',
          },
        })
      ),
    (err) =>
      err instanceof BuyerCreditGuardError &&
      err.code === 'OVERRIDE_MAKER_CHECKER_VIOLATION'
  );
});

test('8. Non-ADMIN overrides (SYSTEM, OPERATOR, BUYER) strictly fail closed with UNAUTHORIZED_OVERRIDE_ROLE', () => {
  for (const forbiddenRole of ['SYSTEM', 'OPERATOR', 'BUYER', 'AGENCY', 'WORKER']) {
    assert.throws(
      () =>
        evaluateBuyerCreditLimit(
          baseInput({
            adminOverride: {
              overrideRole: forbiddenRole,
              mfaVerified: true,
              makerUserId: 'u_1',
              checkerUserId: 'u_2',
              reasonCode: 'AUTO_BYPASS',
              issuedAtUtcIso: '2027-01-15T09:00:00.000Z',
              expiresAtUtcIso: '2027-01-15T18:00:00.000Z',
            },
          })
        ),
      (err) =>
        err instanceof BuyerCreditGuardError &&
        err.code === 'UNAUTHORIZED_OVERRIDE_ROLE'
    );
  }
});

test('9. Negative monetary inputs fail closed with NEGATIVE_MONETARY_AMOUNT', () => {
  assert.throws(
    () =>
      evaluateBuyerCreditLimit(
        baseInput({
          pendingShiftEstimatePaise: -1n,
        })
      ),
    (err) =>
      err instanceof BuyerCreditGuardError &&
      err.code === 'NEGATIVE_MONETARY_AMOUNT'
  );

  assert.throws(
    () =>
      evaluateBuyerCreditLimit(
        baseInput({
          agingBuckets: {
            CURRENT: 0n,
            DAYS_1_15: 0n,
            DAYS_16_30: 0n,
            OVERDUE_GT_30: -500n,
          },
        })
      ),
    (err) =>
      err instanceof BuyerCreditGuardError &&
      err.code === 'NEGATIVE_MONETARY_AMOUNT'
  );
});

test('10. Decision receipt SHA-256 hash is deterministic across identical evaluations', () => {
  const r1 = evaluateBuyerCreditLimit(baseInput());
  const r2 = evaluateBuyerCreditLimit(baseInput());
  const r3 = evaluateBuyerCreditLimit(
    baseInput({ pendingShiftEstimatePaise: 75_000_01n })
  );

  assert.match(r1.decisionReceiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.decisionReceiptSha256, r2.decisionReceiptSha256);
  assert.notEqual(r1.decisionReceiptSha256, r3.decisionReceiptSha256);
});

// ---------------------------------------------------------------------------
// Audit-fix regressions: '|' is the receipt delimiter and cannot appear in IDs.
// ---------------------------------------------------------------------------

const auditCreditBase: BuyerCreditEvaluationInput = {
  buyerRefId: 'hotel-audit-01',
  asOfUtcIso: '2027-01-01T06:00:00Z',
  approvedCreditLimitPaise: 10_000_000n,
  activeUnpaidExposurePaise: 0n,
  pendingShiftEstimatePaise: 0n,
  agingBuckets: { CURRENT: 0n, DAYS_1_15: 0n, DAYS_16_30: 0n, OVERDUE_GT_30: 0n },
};

test('R1. buyerRefId containing the receipt delimiter is rejected', () => {
  assert.throws(
    () => evaluateBuyerCreditLimit({ ...auditCreditBase, buyerRefId: 'hotel|injected' }),
    (err: unknown) => err instanceof BuyerCreditGuardError && err.code === 'INVALID_BUYER_REF_ID'
  );
});

test('R2. Override reasonCode containing the receipt delimiter is rejected', () => {
  assert.throws(
    () =>
      evaluateBuyerCreditLimit({
        ...auditCreditBase,
        adminOverride: {
          overrideRole: 'ADMIN',
          mfaVerified: true,
          makerUserId: 'admin-maker-01',
          checkerUserId: 'admin-checker-01',
          reasonCode: 'TEMP_RELIEF|ADMIN:forged',
          issuedAtUtcIso: '2027-01-01T00:00:00Z',
          expiresAtUtcIso: '2027-01-01T12:00:00Z',
        },
      }),
    (err: unknown) => err instanceof BuyerCreditGuardError && err.code === 'OVERRIDE_INVALID_REASON'
  );
});
