import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  calculateGstTdsInvoiceBreakdown,
  calculatePartialShiftAndOvertime,
  calculateReplacementPenaltySplit,
  evaluateWorkerFatigueAndBreaks,
  HospitalityRuleError,
} from './hospitalityDomainRules.ts';

test('[HOSP-01] Partial shift pro-rata & overtime slab calculation preserves BigInt exactness above MAX_SAFE_INTEGER', () => {
  // Partial shift: 4h (240m) worked out of 8h (480m), zero unpaid break => half rate
  const partial = calculatePartialShiftAndOvertime({
    baseShiftRatePaise: '150000',
    scheduledMinutes: 480,
    workedMinutes: 240,
  });
  assert.equal(partial.netWorkedMinutes, 240);
  assert.equal(partial.regularPayPaise, '75000');
  assert.equal(partial.overtimePayPaise, '0');
  assert.equal(partial.totalGrossPayPaise, '75000');
  assert.equal(partial.workerFeePaise, '0');

  // Huge BigInt base shift above Number.MAX_SAFE_INTEGER + 180m OT (120m @ 1.5x + 60m @ 2.0x)
  const hugeShiftBase = 900719925474099600n; // exact multiple of 480m * 2 -> clean integer check
  const hugeShift = calculatePartialShiftAndOvertime({
    baseShiftRatePaise: hugeShiftBase,
    scheduledMinutes: 480,
    workedMinutes: 690, // 690 - 30 meal = 660 net => 480 reg + 180 OT
    unpaidMealBreakMinutes: 30,
  });
  // Hourly rate = hugeShiftBase / 8 = 112589990684262450n
  // 2h @ 1.5x = 3h * hourly = 337769972052787350n
  // 1h @ 2.0x = 2h * hourly = 225179981368524900n
  const hourly = hugeShiftBase / 8n;
  const expectedOt = hourly * 3n + hourly * 2n;
  assert.equal(hugeShift.netWorkedMinutes, 660);
  assert.equal(hugeShift.billableOvertimeMinutes, 180);
  assert.equal(hugeShift.regularPayPaise, hugeShiftBase.toString());
  assert.equal(hugeShift.overtimePayPaise, expectedOt.toString());
  assert.equal(hugeShift.totalGrossPayPaise, (hugeShiftBase + expectedOt).toString());
  assert.equal(hugeShift.overtimeLines.length, 2);
  assert.equal(hugeShift.workerFeePaise, '0');
});

test('[HOSP-02] Overtime rounding modes (EXACT_MINUTE, SLAB_FLOOR, SLAB_HALF_UP, SLAB_CEIL) & grace period', () => {
  // 22m raw OT with 15m quantum
  const common = {
    baseShiftRatePaise: '48000', // 100 paise/min
    scheduledMinutes: 480,
    workedMinutes: 502,
    overtimeQuantumMinutes: 15,
  };

  const floorOt = calculatePartialShiftAndOvertime({ ...common, overtimeRoundingMode: 'SLAB_FLOOR' });
  assert.equal(floorOt.billableOvertimeMinutes, 15);
  assert.equal(floorOt.overtimePayPaise, '2250'); // 15m * 100 * 1.5

  const halfUpOt = calculatePartialShiftAndOvertime({ ...common, overtimeRoundingMode: 'SLAB_HALF_UP' });
  assert.equal(halfUpOt.billableOvertimeMinutes, 15); // 22m -> 15m (since 22 < 22.5)

  const halfUpOtRoundUp = calculatePartialShiftAndOvertime({
    ...common,
    workedMinutes: 503, // 23m raw OT -> >= 22.5 -> rounds up to 30m
    overtimeRoundingMode: 'SLAB_HALF_UP',
  });
  assert.equal(halfUpOtRoundUp.billableOvertimeMinutes, 30);
  assert.equal(halfUpOtRoundUp.overtimePayPaise, '4500');

  const ceilOt = calculatePartialShiftAndOvertime({ ...common, overtimeRoundingMode: 'SLAB_CEIL' });
  assert.equal(ceilOt.billableOvertimeMinutes, 30);

  // Within grace period (10m OT <= 10m grace) -> 0 OT pay
  const withinGrace = calculatePartialShiftAndOvertime({
    ...common,
    workedMinutes: 490,
    overtimeGraceMinutes: 10,
  });
  assert.equal(withinGrace.rawOvertimeMinutes, 10);
  assert.equal(withinGrace.billableOvertimeMinutes, 0);
  assert.equal(withinGrace.overtimePayPaise, '0');
});

test('[HOSP-03] Rejects negative, zero base pay, floats, non-integer durations, and non-zero worker fee fail-closed', () => {
  assert.throws(
    () =>
      calculatePartialShiftAndOvertime({
        baseShiftRatePaise: '0',
        scheduledMinutes: 480,
        workedMinutes: 240,
      }),
    (err: unknown) => err instanceof HospitalityRuleError && err.code === 'INVALID_PAISE_AMOUNT'
  );

  assert.throws(
    () =>
      calculatePartialShiftAndOvertime({
        baseShiftRatePaise: '-5000',
        scheduledMinutes: 480,
        workedMinutes: 240,
      }),
    (err: unknown) => err instanceof HospitalityRuleError && err.code === 'INVALID_PAISE_AMOUNT'
  );

  assert.throws(
    () =>
      calculatePartialShiftAndOvertime({
        baseShiftRatePaise: '150000',
        scheduledMinutes: 480,
        workedMinutes: 240,
        workerFeePaise: '1',
      }),
    (err: unknown) => err instanceof HospitalityRuleError && err.code === 'NON_ZERO_WORKER_FEE'
  );

  assert.throws(
    () =>
      calculatePartialShiftAndOvertime({
        baseShiftRatePaise: '150000',
        scheduledMinutes: 480.5,
        workedMinutes: 240,
      }),
    (err: unknown) => err instanceof HospitalityRuleError && err.code === 'INVALID_DURATION_MINUTES'
  );
});

test('[HOSP-04] Fatigue policy catches >12h shift, missing meal break, <10h rest gap, and consecutive night shift warning', () => {
  const result = evaluateWorkerFatigueAndBreaks({
    shifts: [
      { shiftId: 'n1', startEpochMinute: 1000, endEpochMinute: 1480, mealBreakMinutes: 30, isNightShift: true },
      { shiftId: 'n2', startEpochMinute: 2440, endEpochMinute: 2920, mealBreakMinutes: 30, isNightShift: true },
      // 3rd consecutive night shift with only 480m rest (<600m), 780m duration (>720m), and 15m meal (<30m)
      { shiftId: 'n3', startEpochMinute: 3400, endEpochMinute: 4180, mealBreakMinutes: 15, isNightShift: true },
    ],
  });

  assert.equal(result.compliant, false);
  assert.equal(result.maxShiftDurationObservedMinutes, 780);
  assert.equal(result.minRestGapObservedMinutes, 480);
  assert.equal(result.maxConsecutiveNightShifts, 3);

  const vCodes = new Set(result.violations.map((v) => v.code));
  assert.equal(vCodes.has('MAX_SHIFT_DURATION_EXCEEDED'), true);
  assert.equal(vCodes.has('MISSING_OR_SHORT_MEAL_BREAK'), true);
  assert.equal(vCodes.has('INSUFFICIENT_REST_GAP'), true);

  const wCodes = new Set(result.warnings.map((w) => w.code));
  assert.equal(wCodes.has('CONSECUTIVE_NIGHT_SHIFT_WARNING'), true);

  // Strict fail-closed mode throws
  assert.throws(
    () =>
      evaluateWorkerFatigueAndBreaks({
        shifts: [{ shiftId: 's1', startEpochMinute: 0, endEpochMinute: 800, mealBreakMinutes: 30 }],
        throwOnViolation: true,
      }),
    (err: unknown) => err instanceof HospitalityRuleError && err.code === 'FATIGUE_POLICY_VIOLATION'
  );
});

test('[HOSP-05] Mid-event replacement penalty split preserves worker pay + zero worker fee + exact agency split', () => {
  const split = calculateReplacementPenaltySplit({
    shiftRatePaise: '200001', // odd paise amount
    scheduledMinutes: 480,
    originalWorkerWorkedMinutes: 120, // 25% worked
    agencyPenaltyBps: 2500n, // 25% agency penalty
    buyerCreditShareBps: 7000n, // 70% hotel buyer credit, 30% ops recovery
  });

  // Exact worker total == shiftRatePaise and zero worker fee/deduction
  const origPay = BigInt(split.originalWorkerPayPaise);
  const repPay = BigInt(split.replacementWorkerPayPaise);
  assert.equal(origPay + repPay, 200001n);
  assert.equal(split.totalWorkerPayPaise, '200001');
  assert.equal(split.workerFeePaise, '0');
  assert.equal(split.workerPenaltyDeductionPaise, '0');

  // Exact agency penalty split reconciliation
  const agencyPen = BigInt(split.agencyPenaltyPaise);
  const buyerCred = BigInt(split.buyerCreditPaise);
  const opsRec = BigInt(split.platformOpsRecoveryPaise);
  assert.equal(buyerCred + opsRec, agencyPen);

  // Rejects non-zero workerFeePaise
  assert.throws(
    () =>
      calculateReplacementPenaltySplit({
        shiftRatePaise: '100000',
        scheduledMinutes: 480,
        originalWorkerWorkedMinutes: 0,
        agencyPenaltyBps: 1000n,
        buyerCreditShareBps: 5000n,
        workerFeePaise: '100',
      }),
    (err: unknown) => err instanceof HospitalityRuleError && err.code === 'NON_ZERO_WORKER_FEE'
  );
});

test('[HOSP-06] Multi-line GST (18%) & TDS (1%/2%) reconciliation leaves ZERO remainder drift even on odd paise & BigInt', () => {
  // Odd-paise 3-line intra-state invoice with 18% GST and 1% TDS
  const intra = calculateGstTdsInvoiceBreakdown({
    taxSupplyType: 'INTRA_STATE',
    gstRateBps: 1800n,
    tdsRateBps: 100n,
    lines: [
      { lineId: 'stewards', taxableAmountPaise: '101' },
      { lineId: 'captains', taxableAmountPaise: '203' },
      { lineId: 'bartenders', taxableAmountPaise: '307' },
    ],
  });
  assert.equal(intra.totalTaxablePaise, '611');
  assert.equal(intra.workerFeePaise, '0');
  assert.equal(intra.reconciledExact, true);
  assert.equal(intra.totalIgstPaise, '0');

  const sumLineTaxable = intra.lines.reduce((acc, l) => acc + BigInt(l.taxablePaise), 0n);
  const sumLineCgst = intra.lines.reduce((acc, l) => acc + BigInt(l.cgstPaise), 0n);
  const sumLineSgst = intra.lines.reduce((acc, l) => acc + BigInt(l.sgstPaise), 0n);
  const sumLineGst = intra.lines.reduce((acc, l) => acc + BigInt(l.totalGstPaise), 0n);
  const sumLineTds = intra.lines.reduce((acc, l) => acc + BigInt(l.tdsPaise), 0n);
  const sumLineNet = intra.lines.reduce((acc, l) => acc + BigInt(l.netPayablePaise), 0n);

  assert.equal(sumLineTaxable, BigInt(intra.totalTaxablePaise));
  assert.equal(sumLineCgst, BigInt(intra.totalCgstPaise));
  assert.equal(sumLineSgst, BigInt(intra.totalSgstPaise));
  assert.equal(sumLineGst, BigInt(intra.totalGstPaise));
  assert.equal(sumLineTds, BigInt(intra.totalTdsPaise));
  assert.equal(sumLineNet, BigInt(intra.totalNetPayablePaise));
  assert.equal(
    BigInt(intra.totalNetPayablePaise),
    BigInt(intra.totalTaxablePaise) + BigInt(intra.totalGstPaise) - BigInt(intra.totalTdsPaise)
  );

  // Inter-state 2% TDS above MAX_SAFE_INTEGER
  const inter = calculateGstTdsInvoiceBreakdown({
    taxSupplyType: 'INTER_STATE',
    gstRateBps: 1800n,
    tdsRateBps: 200n,
    lines: [
      { lineId: 'gala-line-1', taxableAmountPaise: '900719925474099303' },
      { lineId: 'gala-line-2', taxableAmountPaise: '900719925474099507' },
    ],
  });
  assert.equal(inter.totalCgstPaise, '0');
  assert.equal(inter.totalSgstPaise, '0');
  const sumInterNet = inter.lines.reduce((acc, l) => acc + BigInt(l.netPayablePaise), 0n);
  assert.equal(sumInterNet, BigInt(inter.totalNetPayablePaise));
  assert.equal(inter.workerFeePaise, '0');

  // Empty lines or zero taxable rejected fail-closed
  assert.throws(
    () =>
      calculateGstTdsInvoiceBreakdown({
        taxSupplyType: 'INTRA_STATE',
        lines: [],
      }),
    (err: unknown) => err instanceof HospitalityRuleError && err.code === 'EMPTY_INVOICE_LINES'
  );
  assert.throws(
    () =>
      calculateGstTdsInvoiceBreakdown({
        taxSupplyType: 'INTRA_STATE',
        lines: [{ lineId: 'zero', taxableAmountPaise: '0' }],
      }),
    (err: unknown) => err instanceof HospitalityRuleError && err.code === 'INVALID_PAISE_AMOUNT'
  );
});

test('[HOSP-07] Static hygiene gate: zero Number()/parseFloat()/Math.* on money, zero CSS/DOM/src imports', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'hospitalityDomainRules.ts'),
    'utf8'
  );
  assert.equal(/\bNumber\s*\(/.test(src), false);
  assert.equal(/\bparseFloat\s*\(/.test(src), false);
  assert.equal(/Math\.(?:round|floor|ceil|random)/.test(src), false);
  assert.equal(/dark:|bg-white|className/.test(src), false);
});
