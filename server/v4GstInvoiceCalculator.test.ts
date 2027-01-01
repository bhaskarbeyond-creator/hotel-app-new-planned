import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GSTIN_REGEX,
  GstCalculatorError,
  MANPOWER_SAC_CODE,
  WORKER_FEE_PAISE_REQUIRED,
  calculateGstInvoice,
  computeBigIntBpsHalfUp,
  determineSupplyType,
  parseAndValidateGstin,
  serializeGstInvoice,
} from './v4GstInvoiceCalculator';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CALC_MODULE_PATH = path.resolve(__dirname, './v4GstInvoiceCalculator.ts');

const SUPPLIER_MH = '27AABCU9603R1ZM'; // Maharashtra (27)
const BUYER_MH = '27AAACH7409R1ZZ'; // Maharashtra (27) -> INTRA_STATE
const BUYER_TG = '36AAACT2727Q1ZW'; // Telangana (36) -> INTER_STATE

test('[GST-01] Static money-safety hygiene: zero Number()/parseFloat/Math.* calls on money in calculator', () => {
  const codeOnly = fs
    .readFileSync(CALC_MODULE_PATH, 'utf8')
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.equal(/\bNumber\s*\(/.test(codeOnly), false, 'Number() is forbidden in BigInt money calculator');
  assert.equal(/\bparseFloat\s*\(/.test(codeOnly), false, 'parseFloat() is forbidden');
  assert.equal(/\bMath\.(?:round|floor|ceil|trunc|random)\s*\(/.test(codeOnly), false);
  assert.equal(MANPOWER_SAC_CODE, '998519');
  assert.equal(WORKER_FEE_PAISE_REQUIRED, 0n);
});

test('[GST-02] Strict 15-char GSTIN validator parses state codes 01..38 and rejects invalid/out-of-range GSTINs', () => {
  const parsedJk = parseAndValidateGstin('01AAAAA0000A1Z5', 'jk');
  assert.equal(parsedJk.stateCode, '01');
  assert.equal(parsedJk.stateNumeric, 1);
  assert.equal(parsedJk.pan, 'AAAAA0000A');
  assert.equal(parsedJk.entityCode, '1');
  assert.equal(parsedJk.checksumChar, '5');

  const parsedLadakh = parseAndValidateGstin('38BBBBB1111B9ZA', 'ladakh');
  assert.equal(parsedLadakh.stateCode, '38');
  assert.equal(parsedLadakh.stateNumeric, 38);

  const invalidGstins = [
    '',
    '00AAAAA0000A1Z5', // 00 invalid
    '39AAAAA0000A1Z5', // >38 invalid
    '99AAAAA0000A1Z5', // 99 invalid
    '27aabcu9603r1zm', // lowercase
    '27AABCU9603R1ZM1', // 16 chars
    '27AABCU9603R0Z5', // entity digit 0 not allowed by [1-9A-Z]
    '27AABCU9603R1X5', // missing literal Z at pos 14
  ];

  for (const bad of invalidGstins) {
    assert.throws(
      () => parseAndValidateGstin(bad),
      (err: unknown) => err instanceof GstCalculatorError
    );
    if (bad === '27AABCU9603R1X5' || bad === '27aabcu9603r1zm') {
      assert.equal(GSTIN_REGEX.test(bad), false);
    }
  }
});

test('[GST-03] Intra-state supply computes CGST 9% + SGST 9% with IGST = 0n and full reconciliation', () => {
  const inv = calculateGstInvoice({
    invoiceNumber: 'INV-26-27-0001',
    supplierGstin: SUPPLIER_MH,
    buyerGstin: BUYER_MH,
    lines: [
      {
        description: 'Banquet Stewards — Grand Ballroom',
        sacCode: '998519',
        headcount: 25n,
        unitRatePaise: 120_000n, // ₹1,200/shift => subtotal ₹30,000 (3,000,000 paise)
        workerFeePaise: 0n,
      },
    ],
  });

  assert.equal(inv.supplyType, 'INTRA_STATE');
  assert.equal(inv.placeOfSupplyStateCode, '27');
  assert.equal(inv.subtotalPaise, 3_000_000n);
  assert.equal(inv.cgstBps, 900n);
  assert.equal(inv.sgstBps, 900n);
  assert.equal(inv.igstBps, 0n);
  assert.equal(inv.cgstPaise, 270_000n);
  assert.equal(inv.sgstPaise, 270_000n);
  assert.equal(inv.igstPaise, 0n);
  assert.equal(inv.totalGstPaise, 540_000n);
  assert.equal(inv.grossTotalPaise, 3_540_000n);
  assert.equal(inv.tdsPaise, 0n);
  assert.equal(inv.netPayablePaise, 3_540_000n);
  assert.equal(inv.subtotalPaise + inv.cgstPaise + inv.sgstPaise + inv.igstPaise, inv.grossTotalPaise);
});

test('[GST-04] Inter-state supply computes IGST 18% with CGST = 0n and SGST = 0n', () => {
  assert.equal(determineSupplyType('27', '36'), 'INTER_STATE');

  const inv = calculateGstInvoice({
    invoiceNumber: 'INV-26-27-0002',
    supplierGstin: SUPPLIER_MH,
    buyerGstin: BUYER_TG,
    lines: [
      {
        description: 'Banquet Captains — Jubilee Hills Convention',
        headcount: 10n,
        unitRatePaise: 150_000n,
      },
    ],
  });

  assert.equal(inv.supplyType, 'INTER_STATE');
  assert.equal(inv.placeOfSupplyStateCode, '36');
  assert.equal(inv.subtotalPaise, 1_500_000n);
  assert.equal(inv.cgstPaise, 0n);
  assert.equal(inv.sgstPaise, 0n);
  assert.equal(inv.igstPaise, 270_000n);
  assert.equal(inv.totalGstPaise, 270_000n);
  assert.equal(inv.grossTotalPaise, 1_770_000n);
  assert.equal(inv.netPayablePaise, 1_770_000n);
});

test('[GST-05] Deterministic odd-paisa rounding reconciliation and half-up boundary accuracy', () => {
  // Half-up boundary: 25 * 200bps / 10000 = 0.50 -> 1n; 24 * 200bps / 10000 = 0.48 -> 0n
  assert.equal(computeBigIntBpsHalfUp(25n, 200n), 1n);
  assert.equal(computeBigIntBpsHalfUp(24n, 200n), 0n);

  // Subtotal = 10,005n -> 18% GST = (10005*1800 + 5000)/10000 = 1,801n (odd)
  // Intra-state split: cgst = 900n, sgst = 901n -> cgst + sgst === totalGst (1,801n)
  const oddIntra = calculateGstInvoice({
    invoiceNumber: 'INV-26-27-0003',
    supplierGstin: SUPPLIER_MH,
    buyerGstin: BUYER_MH,
    tdsCategory: '194C_COMPANY_FIRM',
    lines: [{ description: 'Odd-paisa reconciliation check', unitRatePaise: 10_005n }],
  });

  assert.equal(oddIntra.totalGstPaise, 1_801n);
  assert.equal(oddIntra.cgstPaise, 900n);
  assert.equal(oddIntra.sgstPaise, 901n);
  assert.equal(oddIntra.cgstPaise + oddIntra.sgstPaise, oddIntra.totalGstPaise);
  assert.equal(oddIntra.grossTotalPaise, 11_806n);
  assert.equal(oddIntra.tdsPaise, 200n); // 2% on 10,005n taxable subtotal (ex-GST)
  assert.equal(oddIntra.netPayablePaise, 11_606n);
  assert.equal(
    oddIntra.subtotalPaise + oddIntra.cgstPaise + oddIntra.sgstPaise + oddIntra.igstPaise,
    oddIntra.grossTotalPaise
  );
  assert.equal(oddIntra.netPayablePaise, oddIntra.grossTotalPaise - oddIntra.tdsPaise);
});

test('[GST-06] Section 194C TDS computes 1% Individual/HUF vs 2% Company/Firm on taxable subtotal only', () => {
  const indiv = calculateGstInvoice({
    invoiceNumber: 'INV-26-27-0004',
    supplierGstin: SUPPLIER_MH,
    buyerGstin: BUYER_TG,
    tdsCategory: '194C_INDIVIDUAL_HUF',
    lines: [{ description: 'Sole Proprietor Hospitality Agency', unitRatePaise: 1_000_000n }],
  });
  assert.equal(indiv.tdsBps, 100n);
  assert.equal(indiv.tdsPaise, 10_000n); // 1% of 1,000,000n
  assert.equal(indiv.grossTotalPaise, 1_180_000n);
  assert.equal(indiv.netPayablePaise, 1_170_000n);

  const corp = calculateGstInvoice({
    invoiceNumber: 'INV-26-27-0005',
    supplierGstin: SUPPLIER_MH,
    buyerGstin: BUYER_TG,
    tdsCategory: '194C_COMPANY_FIRM',
    lines: [{ description: 'Pvt Ltd Hospitality Agency', unitRatePaise: 1_000_000n }],
  });
  assert.equal(corp.tdsBps, 200n);
  assert.equal(corp.tdsPaise, 20_000n); // 2% of 1,000,000n
  assert.equal(corp.netPayablePaise, 1_160_000n);
});

test('[GST-07] Non-zero worker fee hard-throws NON_ZERO_WORKER_FEE on invoice or line level', () => {
  assert.throws(
    () =>
      calculateGstInvoice({
        invoiceNumber: 'INV-26-27-0006',
        supplierGstin: SUPPLIER_MH,
        buyerGstin: BUYER_MH,
        workerFeePaise: 1n,
        lines: [{ description: 'Stewards', unitRatePaise: 100_000n }],
      }),
    (err: unknown) => err instanceof GstCalculatorError && err.code === 'NON_ZERO_WORKER_FEE'
  );

  assert.throws(
    () =>
      calculateGstInvoice({
        invoiceNumber: 'INV-26-27-0007',
        supplierGstin: SUPPLIER_MH,
        buyerGstin: BUYER_MH,
        lines: [{ description: 'Stewards', unitRatePaise: 100_000n, workerFeePaise: 500n }],
      }),
    (err: unknown) => err instanceof GstCalculatorError && err.code === 'NON_ZERO_WORKER_FEE'
  );
});

test('[GST-08] Handles > Number.MAX_SAFE_INTEGER paise amounts with zero precision loss', () => {
  // 10_000_000_000_000_000n >> Number.MAX_SAFE_INTEGER (9_007_199_254_740_991)
  const hugeSubtotal = 10_000_000_000_000_005n;
  const inv = calculateGstInvoice({
    invoiceNumber: 'INV-26-27-MEGA',
    supplierGstin: SUPPLIER_MH,
    buyerGstin: BUYER_MH,
    tdsCategory: '194C_COMPANY_FIRM',
    lines: [{ description: 'National Hotel Chain Annual Master Contract', unitRatePaise: hugeSubtotal }],
  });

  // 18% of 10_000_000_000_000_005n = 1_800_000_000_000_001n (odd 18% rounding!)
  assert.equal(inv.totalGstPaise, 1_800_000_000_000_001n);
  assert.equal(inv.cgstPaise, 900_000_000_000_000n);
  assert.equal(inv.sgstPaise, 900_000_000_000_001n);
  assert.equal(inv.grossTotalPaise, 11_800_000_000_000_006n);
  // 2% of 10_000_000_000_000_005n = 200_000_000_000_000n
  assert.equal(inv.tdsPaise, 200_000_000_000_000n);
  assert.equal(inv.netPayablePaise, 11_600_000_000_000_006n);
  assert.equal(
    inv.subtotalPaise + inv.cgstPaise + inv.sgstPaise + inv.igstPaise,
    inv.grossTotalPaise
  );

  const wire = serializeGstInvoice(inv);
  assert.equal(wire.subtotalPaise, '10000000000000005');
  assert.equal(wire.netPayablePaise, '11600000000000006');
  assert.equal(wire.workerFeePaise, '0');
});

test('[GST-09] Multi-line aggregation and fail-closed validation on invalid SAC, empty lines, and bad amounts', () => {
  const multi = calculateGstInvoice({
    invoiceNumber: 'INV-26-27-0008',
    supplierGstin: SUPPLIER_MH,
    buyerGstin: BUYER_TG,
    lines: [
      { description: 'Banquet Captains', headcount: 2n, unitRatePaise: 200_000n },
      { description: 'Kitchen Stewards', headcount: 5n, unitRatePaise: 100_000n },
    ],
  });
  assert.equal(multi.subtotalPaise, 900_000n);
  assert.equal(multi.igstPaise, 162_000n);
  assert.equal(multi.grossTotalPaise, 1_062_000n);

  assert.throws(
    () =>
      calculateGstInvoice({
        invoiceNumber: 'INV-26-27-0009',
        supplierGstin: SUPPLIER_MH,
        buyerGstin: BUYER_MH,
        lines: [],
      }),
    (err: unknown) => err instanceof GstCalculatorError && err.code === 'EMPTY_INVOICE_LINES'
  );

  assert.throws(
    () =>
      calculateGstInvoice({
        invoiceNumber: 'INV-26-27-0010',
        supplierGstin: SUPPLIER_MH,
        buyerGstin: BUYER_MH,
        lines: [{ description: 'Wrong SAC', sacCode: '999999', unitRatePaise: 100_000n }],
      }),
    (err: unknown) => err instanceof GstCalculatorError && err.code === 'INVALID_SAC_CODE'
  );

  assert.throws(
    () =>
      calculateGstInvoice({
        invoiceNumber: 'INV-26-27-0011',
        supplierGstin: SUPPLIER_MH,
        buyerGstin: BUYER_MH,
        lines: [{ description: 'Negative rate', unitRatePaise: -100n }],
      }),
    (err: unknown) => err instanceof GstCalculatorError && err.code === 'INVALID_AMOUNT'
  );
});
