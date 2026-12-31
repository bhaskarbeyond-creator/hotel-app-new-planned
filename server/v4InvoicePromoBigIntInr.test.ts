import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatPromoInrFromPaise,
  quoteDayOneEcosystem,
} from '../src/domain/promotions';
import {
  evaluateDealMarginFloor,
  evaluateFixedCostUnlock,
  evaluateTrialSafetyGuard,
  formatRiskGuardInrFromPaise,
} from '../src/domain/zeroPocketRiskGuard';
import { formatInrFromPaise, generateInvoicePdfBytes } from './invoicePdf';

test('[PACK-W92-01] formats required BigInt paise amounts cleanly across promotions, risk guard & invoicePdf', () => {
  const rupeeCases: ReadonlyArray<readonly [bigint, string]> = [
    [0n, '₹0.00'],
    [5n, '₹0.05'],
    [10050n, '₹100.50'],
    [999999999999n, '₹9,99,99,99,999.99'],
  ];

  for (const [input, expected] of rupeeCases) {
    assert.equal(formatPromoInrFromPaise(input), expected, `promotions(${input}n)`);
    assert.equal(formatRiskGuardInrFromPaise(input), expected, `riskGuard(${input}n)`);
    assert.equal(
      formatInrFromPaise(input),
      expected.replace('₹', 'Rs. '),
      `invoicePdf(${input}n)`
    );
  }
});

test('[PACK-W92-02] applies Indian (en-IN) 3-then-2 grouping instead of Western 3-digit grouping', () => {
  const cases: ReadonlyArray<readonly [bigint, string]> = [
    [99900n, '₹999.00'],
    [100000n, '₹1,000.00'],
    [10000000n, '₹1,00,000.00'],
    [1000000000n, '₹1,00,00,000.00'],
    [123456789012345n, '₹12,34,56,78,90,123.45'],
  ];

  for (const [input, expected] of cases) {
    assert.equal(formatPromoInrFromPaise(input), expected);
    assert.equal(formatRiskGuardInrFromPaise(input), expected);
    assert.equal(formatInrFromPaise(input), expected.replace('₹', 'Rs. '));
  }
});

test('[PACK-W92-03] handles negative, zero, -0, non-finite inputs, and >MAX_SAFE_INTEGER without float drift', () => {
  const negativeAndZeroCases: ReadonlyArray<readonly [number | bigint, string]> = [
    [0, '₹0.00'],
    [-0, '₹0.00'],
    [-0n, '₹0.00'],
    [-1n, '-₹0.01'],
    [-5n, '-₹0.05'],
    [-10050n, '-₹100.50'],
    [-999999999999n, '-₹9,99,99,99,999.99'],
    [Number.NaN, '₹0.00'],
    [Number.POSITIVE_INFINITY, '₹0.00'],
    [Number.NEGATIVE_INFINITY, '₹0.00'],
  ];

  for (const [input, expected] of negativeAndZeroCases) {
    assert.equal(formatPromoInrFromPaise(input), expected);
    assert.equal(formatRiskGuardInrFromPaise(input), expected);
    assert.equal(formatInrFromPaise(input), expected.replace('₹', 'Rs. '));
  }

  const driftSample = 900719925474099305n;
  const exactExpected = '₹9,00,71,99,25,47,40,993.05';
  assert.equal(formatPromoInrFromPaise(driftSample), exactExpected);
  assert.equal(formatRiskGuardInrFromPaise(driftSample), exactExpected);
  assert.equal(formatInrFromPaise(driftSample), exactExpected.replace('₹', 'Rs. '));
  assert.equal(formatInrFromPaise(-driftSample), `-${exactExpected.replace('₹', 'Rs. ')}`);
});

test('[PACK-W92-04] preserves downstream domain warning strings, zero worker fees & valid invoice PDF generation', async () => {
  const eco = quoteDayOneEcosystem({
    hotelGroupHqCount: 0,
    emergencyReplacementsCount: 0,
    eventHostMicroPackEvents: 0,
    agencyProCount: 0,
    unfundedTrialHotelsCount: 500,
    sponsorBudgetPaise: 0,
  });
  assert.equal(eco.workerSoftwareFeePaise, 0);
  assert.ok(eco.trialSubsidyWarning?.includes('₹3,87,500'));

  const trialBlocked = evaluateTrialSafetyGuard({
    liveTrialHotelsRequested: 5,
    sponsorBudgetPaise: 0,
  });
  assert.ok(trialBlocked.reason.includes('₹3,875'));
  assert.ok(trialBlocked.reason.includes('₹0 live burn'));

  const fixedLocked = evaluateFixedCostUnlock({
    monthlyFixedCostPaise: 15_000_000,
    collectedCashPaise: 30_000_000,
  });
  assert.ok(fixedLocked.reason.includes('₹1,50,000'));

  const negMargin = evaluateDealMarginFloor({
    annualListPricePaise: 5_000_000,
    totalDiscountPaise: 1_000_000,
    referralCreditPaise: 1_000_000,
    estimatedVariableCostPaise: 3_500_000,
  });
  assert.equal(negMargin.workerSoftwareFeePaise, 0);
  assert.ok(negMargin.reason.includes('-₹5,000'));

  const pdfBytes = await generateInvoicePdfBytes({
    invoiceNumber: 'INV-2026-W92',
    issuedAtDate: '2026-12-30',
    supplierName: 'AtithiOps Hospitality Ops Pvt Ltd',
    customerName: 'Grand Banquet Vizag',
    gstRateBps: 1800,
    lineItems: [
      {
        description: 'Annual Platform Plan',
        quantity: 1,
        unitPricePaise: 10_000_000,
        sacCode: '998513',
      },
    ],
  });
  assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.byteLength > 500);
});

test('[PACK-W92-05] source files use BigInt 100n instead of float / 100 INR formatting', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const promoSrc = fs.readFileSync(path.join(root, 'src/domain/promotions.ts'), 'utf8');
  const riskSrc = fs.readFileSync(path.join(root, 'src/domain/zeroPocketRiskGuard.ts'), 'utf8');
  const pdfSrc = fs.readFileSync(path.join(root, 'server/invoicePdf.ts'), 'utf8');

  assert.equal(promoSrc.includes('estimatedTrialSubsidyCostPaise / 100'), false);
  assert.ok(promoSrc.includes('/ 100n'));

  assert.equal(riskSrc.includes('requiredBudgetPaise / 100'), false);
  assert.equal(riskSrc.includes('cashShortfallPaise / 100'), false);
  assert.equal(riskSrc.includes('contributionMarginPaise / 100'), false);
  assert.ok(riskSrc.includes('/ 100n'));

  assert.equal(pdfSrc.includes('Math.floor(abs / 100)'), false);
  assert.ok(pdfSrc.includes('/ 100n'));
});
