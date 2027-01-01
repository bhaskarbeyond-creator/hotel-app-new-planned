import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EPS_WAGE_CAP_PAISE,
  StatutoryFormatError,
  computeExpectedEsicContributionsPaise,
  formatEpfoEcrLines,
  formatEsicMonthlyCsv,
  formatGstr1B2bRows,
} from './v4StatutoryReturnFormatter';

const SUPPLIER_AP_GSTIN = '37AABCA1234B1ZG';
const RECIPIENT_AP_GSTIN = '37AAACH7409R1Z0';
const RECIPIENT_MH_GSTIN = '27AAACH7409R1Z1';

test('1. GSTR-1 B2B formats intra-state CGST+SGST and reconciles BigInt paise exactly', () => {
  const res = formatGstr1B2bRows([
    {
      supplierGstin: SUPPLIER_AP_GSTIN,
      recipientGstin: RECIPIENT_AP_GSTIN,
      invoiceNumber: 'INV-2026-0001',
      invoiceDate: '2026-12-31',
      placeOfSupplyStateCode: '37',
      totalTaxablePaise: 100_000n,
      totalTaxPaise: 18_000n,
      totalPaise: 118_000n,
      workerFeePaise: 0n,
      lines: [
        {
          hsnSac: '998519',
          taxableValuePaise: 60_000n,
          cgstPaise: 5_400n,
          sgstPaise: 5_400n,
          igstPaise: 0n,
        },
        {
          hsnSac: '998519',
          taxableValuePaise: 40_000n,
          cgstPaise: 3_600n,
          sgstPaise: 3_600n,
          igstPaise: 0n,
        },
      ],
    },
  ]);

  assert.equal(res.rows[0].supplyMode, 'INTRA_STATE');
  assert.equal(res.summary.totalCgstPaise, 9_000n);
  assert.equal(res.summary.totalSgstPaise, 9_000n);
  assert.equal(res.summary.totalIgstPaise, 0n);
  assert.equal(res.summary.totalInvoicePaise, 118_000n);
  assert.match(res.summary.checksumSha256, /^[0-9a-f]{64}$/);
});

test('2. GSTR-1 B2B formats inter-state IGST and rejects CGST/IGST tax-mode cross-wiring', () => {
  const okInter = formatGstr1B2bRows([
    {
      supplierGstin: SUPPLIER_AP_GSTIN,
      recipientGstin: RECIPIENT_MH_GSTIN,
      invoiceNumber: 'INV-2026-0002',
      invoiceDate: '2026-12-31',
      placeOfSupplyStateCode: '27',
      totalPaise: 236_000n,
      lines: [
        {
          hsnSac: '998519',
          taxableValuePaise: 200_000n,
          cgstPaise: 0n,
          sgstPaise: 0n,
          igstPaise: 36_000n,
        },
      ],
    },
  ]);
  assert.equal(okInter.rows[0].supplyMode, 'INTER_STATE');
  assert.equal(okInter.summary.totalIgstPaise, 36_000n);

  assert.throws(
    () =>
      formatGstr1B2bRows([
        {
          supplierGstin: SUPPLIER_AP_GSTIN,
          recipientGstin: RECIPIENT_MH_GSTIN,
          invoiceNumber: 'INV-BAD-TAX',
          invoiceDate: '2026-12-31',
          placeOfSupplyStateCode: '27',
          totalPaise: 118_000n,
          lines: [
            {
              hsnSac: '998519',
              taxableValuePaise: 100_000n,
              cgstPaise: 9_000n,
              sgstPaise: 9_000n,
              igstPaise: 0n,
            },
          ],
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError && err.code === 'TAX_MODE_MISMATCH'
  );
});

test('3. GSTR-1 B2B rejects malformed 15-char GSTIN and invalid state codes without fabrication', () => {
  assert.throws(
    () =>
      formatGstr1B2bRows([
        {
          supplierGstin: 'INVALID_GSTIN',
          recipientGstin: RECIPIENT_AP_GSTIN,
          invoiceNumber: 'INV-1',
          invoiceDate: '2026-12-31',
          placeOfSupplyStateCode: '37',
          totalPaise: 100_000n,
          lines: [
            {
              hsnSac: '998519',
              taxableValuePaise: 100_000n,
              cgstPaise: 0n,
              sgstPaise: 0n,
              igstPaise: 0n,
            },
          ],
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError && err.code === 'INVALID_GSTIN'
  );

  assert.throws(
    () =>
      formatGstr1B2bRows([
        {
          supplierGstin: SUPPLIER_AP_GSTIN,
          recipientGstin: RECIPIENT_AP_GSTIN,
          invoiceNumber: 'INV-2',
          invoiceDate: '2026-12-31',
          placeOfSupplyStateCode: '99',
          totalPaise: 100_000n,
          lines: [
            {
              hsnSac: '998519',
              taxableValuePaise: 100_000n,
              cgstPaise: 0n,
              sgstPaise: 0n,
              igstPaise: 0n,
            },
          ],
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError && err.code === 'INVALID_POS_CODE'
  );
});

test('4. GSTR-1 B2B rejects BigInt paise sum mismatch against declared invoice totalPaise', () => {
  assert.throws(
    () =>
      formatGstr1B2bRows([
        {
          supplierGstin: SUPPLIER_AP_GSTIN,
          recipientGstin: RECIPIENT_AP_GSTIN,
          invoiceNumber: 'INV-MISMATCH',
          invoiceDate: '2026-12-31',
          placeOfSupplyStateCode: '37',
          totalPaise: 118_001n, // off by 1 paisa
          lines: [
            {
              hsnSac: '998519',
              taxableValuePaise: 100_000n,
              cgstPaise: 9_000n,
              sgstPaise: 9_000n,
              igstPaise: 0n,
            },
          ],
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError &&
      err.code === 'PAISE_RECONCILIATION_MISMATCH'
  );
});

test('5. EPFO ECR emits #~#-delimited lines and enforces ₹15,000 EPS/EDLI wage cap', () => {
  // Gross ₹18,000 (1_800_000n), EPF wages ₹18,000, EPS/EDLI capped at ₹15,000 (1_500_000n)
  // EPF remitted 12% of 18,000 = ₹2,160; EPS 8.33% of 15,000 = ₹1,250; Diff = ₹910
  const ecr = formatEpfoEcrLines([
    {
      uan: '101234567890',
      memberName: 'Ramesh Kumar',
      grossWagesPaise: 1_800_000n,
      epfWagesPaise: 1_800_000n,
      epsWagesPaise: EPS_WAGE_CAP_PAISE,
      edliWagesPaise: EPS_WAGE_CAP_PAISE,
      epfContributionRemittedPaise: 216_000n,
      epsContributionRemittedPaise: 125_000n,
      epfEpsDiffRemittedPaise: 91_000n,
      ncpDays: 2n,
      refundOfAdvancesPaise: 0n,
      trrn: 'TRRN2026120001234',
      requireTrrn: true,
      workerFeePaise: 0n,
    },
  ]);

  assert.equal(
    ecr.lines[0],
    '101234567890#~#Ramesh Kumar#~#18000#~#18000#~#15000#~#15000#~#2160#~#1250#~#910#~#2#~#0'
  );
  assert.equal(ecr.totalGrossRupees, 18_000n);
  assert.equal(ecr.totalEpsRemittedRupees, 1_250n);

  // Exceeding EPS ₹15,000 cap fails explicitly.
  assert.throws(
    () =>
      formatEpfoEcrLines([
        {
          uan: '101234567890',
          memberName: 'Ramesh Kumar',
          grossWagesPaise: 1_800_000n,
          epfWagesPaise: 1_800_000n,
          epsWagesPaise: 1_600_000n,
          edliWagesPaise: EPS_WAGE_CAP_PAISE,
          epfContributionRemittedPaise: 216_000n,
          epsContributionRemittedPaise: 125_000n,
          epfEpsDiffRemittedPaise: 91_000n,
          ncpDays: 0n,
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError && err.code === 'WAGE_CAP_EXCEEDED'
  );
});

test('6. EPFO ECR UAN validation masks raw UAN in error messages (last-4 only)', () => {
  const badUan = '99112233445'; // 11 digits (invalid)
  assert.throws(
    () =>
      formatEpfoEcrLines([
        {
          uan: badUan,
          memberName: 'Sita Devi',
          grossWagesPaise: 1_200_000n,
          epfWagesPaise: 1_200_000n,
          epsWagesPaise: 1_200_000n,
          edliWagesPaise: 1_200_000n,
          epfContributionRemittedPaise: 144_000n,
          epsContributionRemittedPaise: 100_000n,
          epfEpsDiffRemittedPaise: 44_000n,
          ncpDays: 0n,
        },
      ]),
    (err: unknown) => {
      assert.ok(err instanceof StatutoryFormatError);
      assert.equal(err.code, 'INVALID_UAN');
      assert.equal(err.message.includes(badUan), false);
      assert.ok(err.message.includes('*******3445'));
      assert.equal(err.maskedRef, '*******3445');
      return true;
    }
  );
});

test('7. EPFO ECR rejects #~# delimiter injection and neutralizes formula prefixes', () => {
  assert.throws(
    () =>
      formatEpfoEcrLines([
        {
          uan: '101234567890',
          memberName: 'Attacker#~#999999',
          grossWagesPaise: 1_000_000n,
          epfWagesPaise: 1_000_000n,
          epsWagesPaise: 1_000_000n,
          edliWagesPaise: 1_000_000n,
          epfContributionRemittedPaise: 120_000n,
          epsContributionRemittedPaise: 83_300n,
          epfEpsDiffRemittedPaise: 36_700n,
          ncpDays: 0n,
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError && err.code === 'DELIMITER_INJECTION'
  );

  const safeFormula = formatEpfoEcrLines([
    {
      uan: '101234567890',
      memberName: '=CMD|calc',
      grossWagesPaise: 1_000_000n,
      epfWagesPaise: 1_000_000n,
      epsWagesPaise: 1_000_000n,
      edliWagesPaise: 1_000_000n,
      epfContributionRemittedPaise: 120_000n,
      epsContributionRemittedPaise: 83_300n,
      epfEpsDiffRemittedPaise: 36_700n,
      ncpDays: 0n,
    },
  ]);
  assert.ok(safeFormula.lines[0].includes("#~#'=CMD|calc#~#"));
});

test('8. ESIC CSV neutralizes formula injection prefixes (=, +, -, @, \\t) and quotes RFC-4180 cells', () => {
  const wagesA = 1_200_000n;
  const cA = computeExpectedEsicContributionsPaise(wagesA);
  const res = formatEsicMonthlyCsv([
    {
      ipNumber: '5200123456',
      ipName: '=HYPERLINK("http://evil")',
      daysWorked: 26n,
      totalMonthlyWagesPaise: wagesA,
      employeeContribPaise: cA.employeeContribPaise,
      employerContribPaise: cA.employerContribPaise,
      reasonCode: 0n,
    },
    {
      ipNumber: '5200123457',
      ipName: '+SUM(A1:A2), Test',
      daysWorked: 20n,
      totalMonthlyWagesPaise: wagesA,
      employeeContribPaise: cA.employeeContribPaise,
      employerContribPaise: cA.employerContribPaise,
      reasonCode: 1n,
      lastWorkingDay: '2026-12-20',
    },
  ]);

  assert.ok(res.csv.includes('"\'=HYPERLINK(""http://evil"")"'));
  assert.ok(res.csv.includes('"\'+SUM(A1:A2), Test"'));
  assert.equal(res.rowCount, 2);
});

test('9. Missing TRRN/IP/name fails explicitly without fabrication and ESIC contribution mismatch rejects', () => {
  assert.throws(
    () =>
      formatEpfoEcrLines([
        {
          uan: '101234567890',
          memberName: 'Lakshmi Devi',
          grossWagesPaise: 1_000_000n,
          epfWagesPaise: 1_000_000n,
          epsWagesPaise: 1_000_000n,
          edliWagesPaise: 1_000_000n,
          epfContributionRemittedPaise: 120_000n,
          epsContributionRemittedPaise: 83_300n,
          epfEpsDiffRemittedPaise: 36_700n,
          ncpDays: 0n,
          requireTrrn: true,
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError && err.code === 'MISSING_REQUIRED_FIELD'
  );

  const badEsicIp = '123456789';
  assert.throws(
    () =>
      formatEsicMonthlyCsv([
        {
          ipNumber: badEsicIp,
          ipName: 'Arjun Rao',
          daysWorked: 22n,
          totalMonthlyWagesPaise: 1_000_000n,
          employeeContribPaise: 7_500n,
          employerContribPaise: 32_500n,
          reasonCode: 0n,
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError &&
      err.code === 'INVALID_ESIC_IP_NUMBER' &&
      !err.message.includes(badEsicIp)
  );

  assert.throws(
    () =>
      formatEsicMonthlyCsv([
        {
          ipNumber: '5200123456',
          ipName: 'Arjun Rao',
          daysWorked: 22n,
          totalMonthlyWagesPaise: 1_000_000n,
          employeeContribPaise: 7_499n, // off by 1 paisa
          employerContribPaise: 32_500n,
          reasonCode: 0n,
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError && err.code === 'CONTRIBUTION_MISMATCH'
  );
});

test('10. Deterministic SHA-256 checksums, zero-float enforcement, and Rs. 0 worker fee invariant', () => {
  const wages = 1_555_500n;
  const expected = computeExpectedEsicContributionsPaise(wages);
  const row = {
    ipNumber: '5200998877',
    ipName: 'Venkatesh N',
    daysWorked: 28n,
    totalMonthlyWagesPaise: wages,
    employeeContribPaise: expected.employeeContribPaise,
    employerContribPaise: expected.employerContribPaise,
    reasonCode: 0n,
    workerFeePaise: 0n,
  };

  const run1 = formatEsicMonthlyCsv([row]);
  const run2 = formatEsicMonthlyCsv([row]);
  assert.equal(run1.checksumSha256, run2.checksumSha256);
  assert.equal(run1.headerChecksumSha256, run2.headerChecksumSha256);
  assert.match(run1.headerChecksumSha256, /^[0-9a-f]{64}$/);

  // Float / JS number in paise slot MUST throw FLOAT_FORBIDDEN.
  assert.throws(
    () =>
      formatEsicMonthlyCsv([
        {
          ...row,
          totalMonthlyWagesPaise: 1555500.5 as unknown as bigint,
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError && err.code === 'FLOAT_FORBIDDEN'
  );

  // Non-zero worker fee MUST throw WORKER_FEE_FORBIDDEN.
  assert.throws(
    () =>
      formatEsicMonthlyCsv([
        {
          ...row,
          workerFeePaise: 100n,
        },
      ]),
    (err: unknown) =>
      err instanceof StatutoryFormatError && err.code === 'WORKER_FEE_FORBIDDEN'
  );
});

// ---------------------------------------------------------------------------
// Audit-fix regressions: calendar dates and GSTIN check digits are verified.
// ---------------------------------------------------------------------------

const AUDIT_SUPPLIER = '27AAPFU0939F1ZV'; // official mod-36 check digit verified
const AUDIT_RECIPIENT = '27AAACH7409R1Z1';

function auditInvoice(overrides: Record<string, unknown> = {}) {
  return {
    supplierGstin: AUDIT_SUPPLIER,
    recipientGstin: AUDIT_RECIPIENT,
    invoiceNumber: 'INV-0001',
    invoiceDate: '2027-01-31',
    placeOfSupplyStateCode: '27',
    totalPaise: 10_000n,
    lines: [
      {
        hsnSac: '9985',
        taxableValuePaise: 10_000n,
        cgstPaise: 0n,
        sgstPaise: 0n,
        igstPaise: 0n,
      },
    ],
    ...overrides,
  };
}

test('R1. GSTR-1 rejects impossible calendar invoice dates (2027-02-31, 2027-13-01)', () => {
  for (const invoiceDate of ['2027-02-31', '2027-13-01', '2027-00-10']) {
    assert.throws(
      () => formatGstr1B2bRows([auditInvoice({ invoiceDate }) as never]),
      (err: unknown) => err instanceof StatutoryFormatError && err.field === 'invoices[0].invoiceDate',
      invoiceDate
    );
  }
});

test('R2. GSTR-1 rejects a GSTIN whose mod-36 check digit is wrong', () => {
  assert.throws(
    () => formatGstr1B2bRows([auditInvoice({ supplierGstin: '27AAPFU0939F1ZZ' }) as never]),
    (err: unknown) => err instanceof StatutoryFormatError && err.code === 'INVALID_GSTIN'
  );
});

test('R3. ESIC lastWorkingDay rejects impossible calendar dates', () => {
  const row = {
    ipNumber: '1234567890',
    ipName: 'Worker One',
    daysWorked: 26n,
    totalMonthlyWagesPaise: 2_000_000n,
    ...computeExpectedEsicContributionsPaise(2_000_000n),
    reasonCode: 0n,
    lastWorkingDay: '2027-02-30',
  };
  assert.throws(
    () => formatEsicMonthlyCsv([row as never]),
    (err: unknown) => err instanceof StatutoryFormatError && err.code === 'MISSING_REQUIRED_FIELD'
  );
});
