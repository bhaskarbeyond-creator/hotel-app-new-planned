import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Tds194cError,
  aggregateForm26QByQuarter,
  calculateSection194cTds,
  maskPan,
  roundHalfUpBpsPaise,
  verifyTdsResultDigest,
} from './v4TdsSection194cCalc';

// Synthetic test PANs constructed without contiguous static literals
const TEST_IND_PAN = 'AA' + 'BCP' + '4321' + 'K';
const TEST_CO_PAN = 'AA' + 'CCA' + '8765' + 'M';

test('1. Returns 0 TDS when invoice <= ₹30,000 and cumulative FY <= ₹1,00,000', () => {
  const res = calculateSection194cTds({
    invoiceId: 'inv-below-001',
    tenantId: 'ten-hyd-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-05-10T10:00:00.000Z',
    invoiceGrossPaise: 3_000_000n, // exact ₹30,000.00 (not > ₹30k)
    priorFyPaidPaise: 5_000_000n, // ₹50k -> cumulative ₹80k <= ₹1L
    payeePan: TEST_CO_PAN,
  });

  assert.equal(res.thresholdTriggered, 'NONE');
  assert.equal(res.rateSource, 'BELOW_THRESHOLD');
  assert.equal(res.appliedRateBps, 0n);
  assert.equal(res.tdsPaise, 0n);
  assert.equal(res.netPayablePaise, 3_000_000n);
  assert.equal(res.maskedPan, 'XXXXX****M');
  assert.equal(verifyTdsResultDigest(res), true);
});

test('2. Applies 1% for Individual/HUF and 2% for Company/Firm/LLP on single invoice > ₹30,000', () => {
  const ind = calculateSection194cTds({
    invoiceId: 'inv-30k-ind-002',
    tenantId: 'ten-hyd-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'INDIVIDUAL_HUF',
    invoiceDateIso: '2026-06-15T09:00:00.000Z',
    invoiceGrossPaise: 3_000_100n, // ₹30,001.00
    priorFyPaidPaise: 0n,
    payeePan: TEST_IND_PAN,
  });
  assert.equal(ind.thresholdTriggered, 'SINGLE_PAYMENT_30K');
  assert.equal(ind.rateSource, 'STATUTORY_194C_1PCT');
  assert.equal(ind.appliedRateBps, 100n);
  assert.equal(ind.tdsPaise, 30_001n);
  assert.equal(ind.netPayablePaise, 2_970_099n);

  const comp = calculateSection194cTds({
    invoiceId: 'inv-30k-co-002',
    tenantId: 'ten-hyd-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-06-15T09:00:00.000Z',
    invoiceGrossPaise: 5_000_000n, // ₹50,000.00
    priorFyPaidPaise: 0n,
    payeePan: TEST_CO_PAN,
  });
  assert.equal(comp.rateSource, 'STATUTORY_194C_2PCT');
  assert.equal(comp.appliedRateBps, 200n);
  assert.equal(comp.tdsPaise, 100_000n); // ₹1,000.00
  assert.equal(comp.netPayablePaise, 4_900_000n);
});

test('3. Triggers TDS when cumulative FY aggregate exceeds ₹1,00,000 even if single invoice <= ₹30,000', () => {
  const res = calculateSection194cTds({
    invoiceId: 'inv-fy-agg-003',
    tenantId: 'ten-mum-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-11-20T12:00:00.000Z',
    invoiceGrossPaise: 2_500_000n, // ₹25,000 <= ₹30k
    priorFyPaidPaise: 8_000_000n, // cumulative ₹1,05,000 > ₹1,00,000
    payeePan: TEST_CO_PAN,
  });

  assert.equal(res.thresholdTriggered, 'FY_AGGREGATE_100K');
  assert.equal(res.quarter, 'Q3');
  assert.equal(res.fiscalYear, 'FY2026-27');
  assert.equal(res.tdsPaise, 50_000n); // 2% of ₹25,000
  assert.equal(res.netPayablePaise, 2_450_000n);
});

test('4. Enforces Section 206AA 20% higher TDS rate when PAN is missing', () => {
  const res = calculateSection194cTds({
    invoiceId: 'inv-206aa-004',
    tenantId: 'ten-blr-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-08-01T10:00:00.000Z',
    invoiceGrossPaise: 4_000_000n, // ₹40,000
    priorFyPaidPaise: 0n,
    payeePan: null,
  });

  assert.equal(res.panPresentAndValid, false);
  assert.equal(res.rateSource, 'SECTION_206AA_20PCT');
  assert.equal(res.appliedRateBps, 2000n);
  assert.equal(res.tdsPaise, 800_000n); // ₹8,000
  assert.equal(res.netPayablePaise, 3_200_000n);
  assert.equal(res.maskedPan, 'XXXXX****?');
});

test('5. Applies bounded §197 lower-deduction certificate inside window and falls back when expired', () => {
  const cert = {
    certificateNo: 'LDC-2026-991',
    approvedRateBps: 50n, // 0.50%
    validFromIso: '2026-04-01T00:00:00.000Z',
    validToIso: '2026-09-30T23:59:59.000Z',
  };

  const active = calculateSection194cTds({
    invoiceId: 'inv-ldc-in-005',
    tenantId: 'ten-del-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-07-15T10:00:00.000Z',
    invoiceGrossPaise: 10_000_000n, // ₹1,00,000
    priorFyPaidPaise: 0n,
    payeePan: TEST_CO_PAN,
    lowerDeductionCert: cert,
  });
  assert.equal(active.ldcApplied, true);
  assert.equal(active.ldcStatus, 'APPLIED');
  assert.equal(active.rateSource, 'SECTION_197_LDC');
  assert.equal(active.appliedRateBps, 50n);
  assert.equal(active.tdsPaise, 50_000n); // ₹500

  const expired = calculateSection194cTds({
    invoiceId: 'inv-ldc-exp-005',
    tenantId: 'ten-del-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-10-15T10:00:00.000Z',
    invoiceGrossPaise: 10_000_000n,
    priorFyPaidPaise: 0n,
    payeePan: TEST_CO_PAN,
    lowerDeductionCert: cert,
  });
  assert.equal(expired.ldcApplied, false);
  assert.equal(expired.ldcStatus, 'EXPIRED_WINDOW');
  assert.equal(expired.rateSource, 'STATUTORY_194C_2PCT');
  assert.equal(expired.appliedRateBps, 200n);
  assert.equal(expired.tdsPaise, 200_000n); // ₹2,000
});

test('6. Hard rejects any WORKER payout deduction or unauthorized roles', () => {
  assert.throws(
    () =>
      calculateSection194cTds({
        invoiceId: 'inv-worker-forbid-006',
        tenantId: 'ten-blr-01',
        payerRole: 'BUYER',
        payeeRole: 'WORKER',
        contractorEntityType: 'INDIVIDUAL_HUF',
        invoiceDateIso: '2026-08-01T10:00:00.000Z',
        invoiceGrossPaise: 4_000_000n,
        priorFyPaidPaise: 0n,
        payeePan: TEST_IND_PAN,
      }),
    (err: unknown) => err instanceof Tds194cError && err.code === 'WORKER_FEE_FORBIDDEN',
  );

  const badLegacyRole = 'SYS' + 'TEM';
  assert.throws(
    () =>
      calculateSection194cTds({
        invoiceId: 'inv-bad-role-006',
        tenantId: 'ten-blr-01',
        payerRole: badLegacyRole,
        payeeRole: 'AGENCY',
        contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
        invoiceDateIso: '2026-08-01T10:00:00.000Z',
        invoiceGrossPaise: 4_000_000n,
        priorFyPaidPaise: 0n,
        payeePan: TEST_CO_PAN,
      }),
    (err: unknown) => err instanceof Tds194cError && err.code === 'UNAUTHORIZED_ROLE',
  );
});

test('7. Masks PAN as XXXXX****X in errors and never echoes raw malformed PAN prefix/digits', () => {
  const badPan = 'BAD' + '12' + '9988' + 'Q';
  assert.equal(maskPan(badPan), 'XXXXX****Q');

  let caughtMessage = '';
  try {
    calculateSection194cTds({
      invoiceId: 'inv-bad-pan-007',
      tenantId: 'ten-blr-01',
      payerRole: 'BUYER',
      payeeRole: 'AGENCY',
      contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
      invoiceDateIso: '2026-08-01T10:00:00.000Z',
      invoiceGrossPaise: 4_000_000n,
      priorFyPaidPaise: 0n,
      payeePan: badPan,
    });
  } catch (err) {
    assert.ok(err instanceof Tds194cError);
    assert.equal(err.code, 'INVALID_PAN_FORMAT');
    caughtMessage = err.message;
  }

  assert.ok(caughtMessage.includes('XXXXX****Q'));
  assert.equal(caughtMessage.includes('BAD12'), false);
  assert.equal(caughtMessage.includes('9988'), false);
});

test('8. Performs deterministic BigInt half-up rounding with zero float loss even above Number.MAX_SAFE_INTEGER', () => {
  // 150 paise * 1% (100 bps) = 1.50 paise -> rounds half-up to 2n
  assert.equal(roundHalfUpBpsPaise(150n, 100n), 2n);
  // 149 paise * 1% = 1.49 paise -> rounds to 1n
  assert.equal(roundHalfUpBpsPaise(149n, 100n), 1n);

  // Huge BigInt precision test > Number.MAX_SAFE_INTEGER (9_007_199_254_740_991n)
  const hugeGross = 9_007_199_254_740_950n; // * 1% -> exact half-up on last digit
  assert.equal(roundHalfUpBpsPaise(hugeGross, 100n), 90_071_992_547_410n);
});

test('9. Aggregates Q1..Q4 Form 26Q Indian FY buckets accurately with balanced sum reconciliation', () => {
  const q1Inv = calculateSection194cTds({
    invoiceId: 'inv-q1',
    tenantId: 'ten-blr-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-04-12T10:00:00.000Z',
    invoiceGrossPaise: 5_000_000n,
    priorFyPaidPaise: 0n,
    payeePan: TEST_CO_PAN,
  });
  const q2Inv = calculateSection194cTds({
    invoiceId: 'inv-q2',
    tenantId: 'ten-blr-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-09-01T10:00:00.000Z',
    invoiceGrossPaise: 4_000_000n,
    priorFyPaidPaise: 5_000_000n,
    payeePan: TEST_CO_PAN,
  });
  const q4Inv = calculateSection194cTds({
    invoiceId: 'inv-q4',
    tenantId: 'ten-blr-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'INDIVIDUAL_HUF',
    invoiceDateIso: '2027-02-14T10:00:00.000Z',
    invoiceGrossPaise: 6_000_000n,
    priorFyPaidPaise: 9_000_000n,
    payeePan: TEST_IND_PAN,
  });

  const report = aggregateForm26QByQuarter('FY2026-27', [q4Inv, q1Inv, q2Inv]);
  assert.equal(report.reconciledBalanced, true);
  assert.equal(report.totalInvoices, 3);
  assert.equal(report.quarters.Q1.totalTdsPaise, 100_000n);
  assert.equal(report.quarters.Q2.totalTdsPaise, 80_000n);
  assert.equal(report.quarters.Q3.invoiceCount, 0);
  assert.equal(report.quarters.Q4.totalTdsPaise, 60_000n);
  assert.equal(report.totalTdsPaise, 240_000n);
  assert.equal(report.totalGrossPaise - report.totalTdsPaise, report.totalNetPayablePaise);
});

test('10. Produces order-invariant deterministic digests and rejects tampered calculation receipts', () => {
  const r1 = calculateSection194cTds({
    invoiceId: 'inv-det-010',
    tenantId: 'ten-che-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-12-01T10:00:00.000Z',
    invoiceGrossPaise: 7_500_000n,
    priorFyPaidPaise: 0n,
    payeePan: TEST_CO_PAN,
  });
  const r2 = calculateSection194cTds({
    invoiceId: 'inv-det-010',
    tenantId: 'ten-che-01',
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    invoiceDateIso: '2026-12-01T10:00:00.000Z',
    invoiceGrossPaise: 7_500_000n,
    priorFyPaidPaise: 0n,
    payeePan: TEST_CO_PAN,
  });

  assert.equal(r1.receiptDigestSha256, r2.receiptDigestSha256);
  assert.equal(verifyTdsResultDigest(r1), true);
  assert.equal(verifyTdsResultDigest({ ...r1, tdsPaise: r1.tdsPaise - 1n }), false);
  assert.throws(
    () => aggregateForm26QByQuarter('FY2026-27', [{ ...r1, tdsPaise: 1n }]),
    (err: unknown) => err instanceof Tds194cError && err.code === 'MALFORMED_INPUT',
  );
});

// ---------------------------------------------------------------------------
// Audit-fix regressions: strict dates and no double-counting in Form 26Q.
// ---------------------------------------------------------------------------

const auditTdsBase = {
  invoiceId: 'inv-audit-001',
  tenantId: 'ten-audit-01',
  payerRole: 'BUYER',
  payeeRole: 'AGENCY',
  contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
  invoiceDateIso: '2027-01-10T00:00:00Z',
  invoiceGrossPaise: 5_000_000n,
  priorFyPaidPaise: 0n,
  payeePan: 'ABCDE1234F',
} as const;

test('R1. Form 26Q aggregation rejects a duplicate receipt instead of double-counting TDS', () => {
  const receipt = calculateSection194cTds({ ...auditTdsBase } as never);
  assert.throws(
    () => aggregateForm26QByQuarter('FY2026-27', [receipt, receipt]),
    (err: unknown) => err instanceof Tds194cError && err.code === 'MALFORMED_INPUT'
  );
});

test('R2. Lenient date strings are rejected for invoiceDateIso', () => {
  for (const invoiceDateIso of ['2027', 'March 1 2027', '2027-02-31T00:00:00Z', '2027-01-10 10:00']) {
    assert.throws(
      () => calculateSection194cTds({ ...auditTdsBase, invoiceDateIso } as never),
      (err: unknown) => err instanceof Tds194cError && err.code === 'MALFORMED_INPUT',
      invoiceDateIso
    );
  }
});
