/**
 * Pure BigInt-Exact Hospitality Staffing Domain Rule Engine
 *
 * Covers:
 * 1. Partial-shift & overtime slab calculation (exact integer minutes & BigInt paise)
 * 2. Minimum meal-break & worker fatigue cap (shift max, mandatory rest gap, night-shift streaks)
 * 3. Mid-event agency replacement penalty split (worker_fee_paise === '0', zero worker deduction)
 * 4. GST (18%) & TDS (1%/2% configurable) multi-line invoice breakdown with exact remainder reconciliation
 *
 * Precision & Security Invariants:
 * - Zero floating-point arithmetic, zero JS number casts on `*_paise`, zero non-deterministic PRNG calls.
 * - Strict unsigned BigInt / decimal-string paise parsing (supports amounts well above MAX_SAFE_INTEGER).
 * - Worker fee is unconditionally `'0'` (`0n`) across shifts, replacements, and invoices.
 */

export type PaiseInput = bigint | string;

export type HospitalityRuleErrorCode =
  | 'INVALID_PAISE_AMOUNT'
  | 'INVALID_DURATION_MINUTES'
  | 'INVALID_RATE_BPS'
  | 'NON_ZERO_WORKER_FEE'
  | 'EMPTY_INVOICE_LINES'
  | 'FATIGUE_POLICY_VIOLATION';

export class HospitalityRuleError extends Error {
  public readonly code: HospitalityRuleErrorCode;

  public constructor(code: HospitalityRuleErrorCode, message: string) {
    super(message);
    this.name = 'HospitalityRuleError';
    this.code = code;
  }
}

const DECIMAL_UINT_RE = /^(?:0|[1-9]\d*)$/;

/**
 * Parses unsigned non-negative integer paise strictly as `bigint`.
 */
export function parseUnsignedPaise(
  raw: PaiseInput,
  fieldName = 'amountPaise'
): bigint {
  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      throw new HospitalityRuleError(
        'INVALID_PAISE_AMOUNT',
        `${fieldName} must be non-negative`
      );
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!DECIMAL_UINT_RE.test(trimmed)) {
      throw new HospitalityRuleError(
        'INVALID_PAISE_AMOUNT',
        `${fieldName} must be a non-negative base-10 integer string`
      );
    }
    return BigInt(trimmed);
  }
  throw new HospitalityRuleError(
    'INVALID_PAISE_AMOUNT',
    `${fieldName} must be bigint or decimal string (never JS number/float)`
  );
}

/**
 * Parses strictly positive (> 0n) paise as `bigint`.
 */
export function parsePositivePaise(
  raw: PaiseInput,
  fieldName = 'amountPaise'
): bigint {
  const val = parseUnsignedPaise(raw, fieldName);
  if (val <= 0n) {
    throw new HospitalityRuleError(
      'INVALID_PAISE_AMOUNT',
      `${fieldName} must be strictly greater than 0`
    );
  }
  return val;
}

/**
 * Enforces worker fee === 0n across every hospitality flow.
 */
export function assertZeroWorkerFee(
  raw: PaiseInput | null | undefined,
  fieldName = 'workerFeePaise'
): '0' {
  if (raw === null || raw === undefined) return '0';
  const fee = parseUnsignedPaise(raw, fieldName);
  if (fee !== 0n) {
    throw new HospitalityRuleError(
      'NON_ZERO_WORKER_FEE',
      `${fieldName} must always equal 0 (worker fees are strictly prohibited)`
    );
  }
  return '0';
}

function parseNonNegativeIntMinutes(raw: number, fieldName: string): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) {
    throw new HospitalityRuleError(
      'INVALID_DURATION_MINUTES',
      `${fieldName} must be a non-negative safe integer minute count`
    );
  }
  return raw;
}

function parsePositiveIntMinutes(raw: number, fieldName: string): number {
  const mins = parseNonNegativeIntMinutes(raw, fieldName);
  if (mins <= 0) {
    throw new HospitalityRuleError(
      'INVALID_DURATION_MINUTES',
      `${fieldName} must be a positive safe integer minute count`
    );
  }
  return mins;
}

/**
 * Exact BigInt half-up division: rounds >= 0.5 up to nearest integer.
 */
export function divRoundHalfUpBigInt(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new HospitalityRuleError(
      'INVALID_PAISE_AMOUNT',
      'Division denominator must be > 0n'
    );
  }
  if (numerator < 0n) {
    throw new HospitalityRuleError(
      'INVALID_PAISE_AMOUNT',
      'Division numerator must be non-negative'
    );
  }
  return (numerator * 2n + denominator) / (2n * denominator);
}

/* -------------------------------------------------------------------------- */
/* 1. Partial-Shift & Overtime Slab Calculation                               */
/* -------------------------------------------------------------------------- */

export type OvertimeRoundingMode =
  | 'EXACT_MINUTE'
  | 'SLAB_FLOOR'
  | 'SLAB_HALF_UP'
  | 'SLAB_CEIL';

export interface OvertimeSlabConfig {
  /**
   * Cumulative or slab duration cap in integer minutes (`null` = unbounded final slab).
   * Evaluated sequentially as width of this slab in minutes.
   */
  readonly maxMinutes: number | null;
  /**
   * Rate multiplier in basis points where `10000n === 1.00x`, `15000n === 1.50x`, `20000n === 2.00x`.
   */
  readonly multiplierBps: bigint;
  readonly label: string;
}

export interface PartialShiftOvertimeInput {
  readonly baseShiftRatePaise: PaiseInput;
  readonly scheduledMinutes: number;
  readonly workedMinutes: number;
  readonly unpaidMealBreakMinutes?: number;
  readonly minimumGuaranteeMinutes?: number;
  readonly overtimeGraceMinutes?: number;
  readonly overtimeQuantumMinutes?: number;
  readonly overtimeRoundingMode?: OvertimeRoundingMode;
  readonly overtimeSlabs?: ReadonlyArray<OvertimeSlabConfig>;
  readonly workerFeePaise?: PaiseInput;
}

export interface OvertimeSlabLine {
  readonly label: string;
  readonly multiplierBps: string;
  readonly minutes: number;
  readonly payPaise: string;
}

export interface PartialShiftOvertimeResult {
  readonly netWorkedMinutes: number;
  readonly regularBillableMinutes: number;
  readonly rawOvertimeMinutes: number;
  readonly billableOvertimeMinutes: number;
  readonly regularPayPaise: string;
  readonly overtimePayPaise: string;
  readonly totalGrossPayPaise: string;
  readonly workerFeePaise: '0';
  readonly overtimeLines: readonly OvertimeSlabLine[];
}

export const DEFAULT_OVERTIME_SLABS: ReadonlyArray<OvertimeSlabConfig> = [
  { label: 'OT_SLAB_1_5X', maxMinutes: 120, multiplierBps: 15000n },
  { label: 'OT_SLAB_2_0X', maxMinutes: null, multiplierBps: 20000n },
];

function roundOvertimeMinutes(
  rawOvertimeMinutes: number,
  quantum: number,
  mode: OvertimeRoundingMode
): number {
  if (rawOvertimeMinutes <= 0) return 0;
  if (mode === 'EXACT_MINUTE' || quantum <= 1) return rawOvertimeMinutes;

  const rem = rawOvertimeMinutes % quantum;
  if (rem === 0) return rawOvertimeMinutes;

  if (mode === 'SLAB_FLOOR') {
    return rawOvertimeMinutes - rem;
  }
  if (mode === 'SLAB_CEIL') {
    return rawOvertimeMinutes + (quantum - rem);
  }
  // SLAB_HALF_UP
  return rem * 2 >= quantum
    ? rawOvertimeMinutes + (quantum - rem)
    : rawOvertimeMinutes - rem;
}

export function calculatePartialShiftAndOvertime(
  input: PartialShiftOvertimeInput
): PartialShiftOvertimeResult {
  assertZeroWorkerFee(input.workerFeePaise);

  const baseShiftRate = parsePositivePaise(
    input.baseShiftRatePaise,
    'baseShiftRatePaise'
  );
  const scheduledMinutes = parsePositiveIntMinutes(
    input.scheduledMinutes,
    'scheduledMinutes'
  );
  const workedMinutes = parseNonNegativeIntMinutes(
    input.workedMinutes,
    'workedMinutes'
  );
  const unpaidMealBreakMinutes = parseNonNegativeIntMinutes(
    input.unpaidMealBreakMinutes ?? 0,
    'unpaidMealBreakMinutes'
  );
  if (unpaidMealBreakMinutes > workedMinutes) {
    throw new HospitalityRuleError(
      'INVALID_DURATION_MINUTES',
      'unpaidMealBreakMinutes cannot exceed workedMinutes'
    );
  }

  const minGuaranteeMinutes = parseNonNegativeIntMinutes(
    input.minimumGuaranteeMinutes ?? 0,
    'minimumGuaranteeMinutes'
  );
  const graceMinutes = parseNonNegativeIntMinutes(
    input.overtimeGraceMinutes ?? 0,
    'overtimeGraceMinutes'
  );
  const quantumMinutes = parsePositiveIntMinutes(
    input.overtimeQuantumMinutes ?? 1,
    'overtimeQuantumMinutes'
  );
  const roundingMode: OvertimeRoundingMode =
    input.overtimeRoundingMode ?? 'EXACT_MINUTE';

  const slabs =
    input.overtimeSlabs && input.overtimeSlabs.length > 0
      ? input.overtimeSlabs
      : DEFAULT_OVERTIME_SLABS;

  const netWorkedMinutes = workedMinutes - unpaidMealBreakMinutes;

  let regularBillableMinutes = 0;
  let regularPay = 0n;
  let rawOvertimeMinutes = 0;
  let billableOvertimeMinutes = 0;
  let overtimePay = 0n;
  const overtimeLines: OvertimeSlabLine[] = [];

  if (netWorkedMinutes === 0) {
    return {
      netWorkedMinutes: 0,
      regularBillableMinutes: 0,
      rawOvertimeMinutes: 0,
      billableOvertimeMinutes: 0,
      regularPayPaise: '0',
      overtimePayPaise: '0',
      totalGrossPayPaise: '0',
      workerFeePaise: '0',
      overtimeLines: [],
    };
  }

  if (netWorkedMinutes <= scheduledMinutes) {
    const cappedFloor =
      minGuaranteeMinutes > scheduledMinutes
        ? scheduledMinutes
        : minGuaranteeMinutes;
    regularBillableMinutes =
      netWorkedMinutes < cappedFloor ? cappedFloor : netWorkedMinutes;

    regularPay =
      regularBillableMinutes === scheduledMinutes
        ? baseShiftRate
        : divRoundHalfUpBigInt(
            baseShiftRate * BigInt(regularBillableMinutes),
            BigInt(scheduledMinutes)
          );
  } else {
    regularBillableMinutes = scheduledMinutes;
    regularPay = baseShiftRate;
    rawOvertimeMinutes = netWorkedMinutes - scheduledMinutes;

    if (rawOvertimeMinutes > graceMinutes) {
      billableOvertimeMinutes = roundOvertimeMinutes(
        rawOvertimeMinutes,
        quantumMinutes,
        roundingMode
      );
    }

    let remainingOt = billableOvertimeMinutes;
    for (let i = 0; i < slabs.length && remainingOt > 0; i += 1) {
      const slab = slabs[i];
      if (slab.multiplierBps <= 0n) {
        throw new HospitalityRuleError(
          'INVALID_RATE_BPS',
          `Overtime slab "${slab.label}" multiplierBps must be > 0n`
        );
      }
      const slabCap =
        slab.maxMinutes === null
          ? remainingOt
          : parsePositiveIntMinutes(slab.maxMinutes, `${slab.label}.maxMinutes`);
      const allocMinutes = remainingOt < slabCap ? remainingOt : slabCap;

      const slabPay = divRoundHalfUpBigInt(
        baseShiftRate * BigInt(allocMinutes) * slab.multiplierBps,
        BigInt(scheduledMinutes) * 10000n
      );

      overtimePay += slabPay;
      remainingOt -= allocMinutes;
      overtimeLines.push({
        label: slab.label,
        multiplierBps: slab.multiplierBps.toString(),
        minutes: allocMinutes,
        payPaise: slabPay.toString(),
      });
    }

    if (remainingOt > 0) {
      throw new HospitalityRuleError(
        'INVALID_DURATION_MINUTES',
        'Overtime slabs must end with an unbounded (maxMinutes: null) final slab'
      );
    }
  }

  const totalGrossPay = regularPay + overtimePay;

  return {
    netWorkedMinutes,
    regularBillableMinutes,
    rawOvertimeMinutes,
    billableOvertimeMinutes,
    regularPayPaise: regularPay.toString(),
    overtimePayPaise: overtimePay.toString(),
    totalGrossPayPaise: totalGrossPay.toString(),
    workerFeePaise: '0',
    overtimeLines,
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Minimum Meal-Break & Worker Fatigue Cap                                 */
/* -------------------------------------------------------------------------- */

export interface ShiftFatigueRecord {
  readonly shiftId: string;
  readonly startEpochMinute: number;
  readonly endEpochMinute: number;
  readonly mealBreakMinutes: number;
  readonly isNightShift?: boolean;
}

export interface FatiguePolicyInput {
  readonly shifts: ReadonlyArray<ShiftFatigueRecord>;
  readonly maxShiftDurationMinutes?: number; // default 720 (12h)
  readonly mealBreakRequiredAfterMinutes?: number; // default 360 (6h)
  readonly minMealBreakMinutes?: number; // default 30
  readonly minRestGapMinutes?: number; // default 600 (10h)
  readonly consecutiveNightWarningThreshold?: number; // default 3
  readonly throwOnViolation?: boolean;
}

export type FatigueViolationCode =
  | 'MAX_SHIFT_DURATION_EXCEEDED'
  | 'MISSING_OR_SHORT_MEAL_BREAK'
  | 'INSUFFICIENT_REST_GAP'
  | 'OVERLAPPING_SHIFTS';

export type FatigueWarningCode =
  | 'CONSECUTIVE_NIGHT_SHIFT_WARNING'
  | 'NEAR_MAX_SHIFT_DURATION';

export interface FatigueIssue<TCode extends string> {
  readonly code: TCode;
  readonly shiftId: string;
  readonly detail: string;
}

export interface FatigueEvaluationResult {
  readonly compliant: boolean;
  readonly maxShiftDurationObservedMinutes: number;
  readonly minRestGapObservedMinutes: number | null;
  readonly maxConsecutiveNightShifts: number;
  readonly violations: ReadonlyArray<FatigueIssue<FatigueViolationCode>>;
  readonly warnings: ReadonlyArray<FatigueIssue<FatigueWarningCode>>;
}

export function evaluateWorkerFatigueAndBreaks(
  input: FatiguePolicyInput
): FatigueEvaluationResult {
  const maxShiftDurationMinutes = parsePositiveIntMinutes(
    input.maxShiftDurationMinutes ?? 720,
    'maxShiftDurationMinutes'
  );
  const mealBreakRequiredAfterMinutes = parsePositiveIntMinutes(
    input.mealBreakRequiredAfterMinutes ?? 360,
    'mealBreakRequiredAfterMinutes'
  );
  const minMealBreakMinutes = parsePositiveIntMinutes(
    input.minMealBreakMinutes ?? 30,
    'minMealBreakMinutes'
  );
  const minRestGapMinutes = parsePositiveIntMinutes(
    input.minRestGapMinutes ?? 600,
    'minRestGapMinutes'
  );
  const nightWarningThreshold = parsePositiveIntMinutes(
    input.consecutiveNightWarningThreshold ?? 3,
    'consecutiveNightWarningThreshold'
  );

  const sorted = [...input.shifts]
    .map((s) => {
      const start = parseNonNegativeIntMinutes(s.startEpochMinute, `${s.shiftId}.startEpochMinute`);
      const end = parseNonNegativeIntMinutes(s.endEpochMinute, `${s.shiftId}.endEpochMinute`);
      if (end <= start) {
        throw new HospitalityRuleError(
          'INVALID_DURATION_MINUTES',
          `Shift "${s.shiftId}" endEpochMinute must be strictly greater than startEpochMinute`
        );
      }
      const meal = parseNonNegativeIntMinutes(s.mealBreakMinutes, `${s.shiftId}.mealBreakMinutes`);
      const dur = end - start;
      if (meal > dur) {
        throw new HospitalityRuleError(
          'INVALID_DURATION_MINUTES',
          `Shift "${s.shiftId}" mealBreakMinutes cannot exceed shift duration`
        );
      }
      return { ...s, startEpochMinute: start, endEpochMinute: end, mealBreakMinutes: meal, duration: dur };
    })
    .sort((a, b) => a.startEpochMinute - b.startEpochMinute);

  const violations: Array<FatigueIssue<FatigueViolationCode>> = [];
  const warnings: Array<FatigueIssue<FatigueWarningCode>> = [];

  let maxDurationObserved = 0;
  let minRestObserved: number | null = null;
  let currentNightStreak = 0;
  let maxNightStreak = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const shift = sorted[i];
    if (shift.duration > maxDurationObserved) {
      maxDurationObserved = shift.duration;
    }

    if (shift.duration > maxShiftDurationMinutes) {
      violations.push({
        code: 'MAX_SHIFT_DURATION_EXCEEDED',
        shiftId: shift.shiftId,
        detail: `Shift duration ${shift.duration}m exceeds cap ${maxShiftDurationMinutes}m`,
      });
    } else if (shift.duration >= maxShiftDurationMinutes - 60) {
      warnings.push({
        code: 'NEAR_MAX_SHIFT_DURATION',
        shiftId: shift.shiftId,
        detail: `Shift duration ${shift.duration}m is within 60m of ${maxShiftDurationMinutes}m cap`,
      });
    }

    if (
      shift.duration > mealBreakRequiredAfterMinutes &&
      shift.mealBreakMinutes < minMealBreakMinutes
    ) {
      violations.push({
        code: 'MISSING_OR_SHORT_MEAL_BREAK',
        shiftId: shift.shiftId,
        detail: `Shift > ${mealBreakRequiredAfterMinutes}m requires >= ${minMealBreakMinutes}m break (got ${shift.mealBreakMinutes}m)`,
      });
    }

    if (i > 0) {
      const prev = sorted[i - 1];
      const gap = shift.startEpochMinute - prev.endEpochMinute;
      if (gap < 0) {
        violations.push({
          code: 'OVERLAPPING_SHIFTS',
          shiftId: shift.shiftId,
          detail: `Shift overlaps prior shift "${prev.shiftId}" by ${-gap}m`,
        });
      } else {
        if (minRestObserved === null || gap < minRestObserved) {
          minRestObserved = gap;
        }
        if (gap < minRestGapMinutes) {
          violations.push({
            code: 'INSUFFICIENT_REST_GAP',
            shiftId: shift.shiftId,
            detail: `Rest gap ${gap}m is below mandatory ${minRestGapMinutes}m`,
          });
        }
      }
    }

    if (shift.isNightShift) {
      currentNightStreak += 1;
      if (currentNightStreak > maxNightStreak) {
        maxNightStreak = currentNightStreak;
      }
      if (currentNightStreak >= nightWarningThreshold) {
        warnings.push({
          code: 'CONSECUTIVE_NIGHT_SHIFT_WARNING',
          shiftId: shift.shiftId,
          detail: `${currentNightStreak} consecutive night shifts reached warning threshold (${nightWarningThreshold})`,
        });
      }
    } else {
      currentNightStreak = 0;
    }
  }

  const compliant = violations.length === 0;
  if (!compliant && input.throwOnViolation) {
    throw new HospitalityRuleError(
      'FATIGUE_POLICY_VIOLATION',
      violations.map((v) => `${v.code}:${v.shiftId}`).join('; ')
    );
  }

  return {
    compliant,
    maxShiftDurationObservedMinutes: maxDurationObserved,
    minRestGapObservedMinutes: minRestObserved,
    maxConsecutiveNightShifts: maxNightStreak,
    violations,
    warnings,
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Mid-Event Agency Replacement Penalty Split                              */
/* -------------------------------------------------------------------------- */

export interface ReplacementPenaltySplitInput {
  readonly shiftRatePaise: PaiseInput;
  readonly scheduledMinutes: number;
  readonly originalWorkerWorkedMinutes: number;
  readonly agencyPenaltyBps: bigint; // e.g. 2000n = 20% agency penalty
  readonly buyerCreditShareBps: bigint; // out of 10000n (e.g. 7000n = 70% to hotel, 30% platform ops recovery)
  readonly workerFeePaise?: PaiseInput;
}

export interface ReplacementPenaltySplitResult {
  readonly originalWorkerPayPaise: string;
  readonly replacementWorkerPayPaise: string;
  readonly totalWorkerPayPaise: string;
  readonly workerPenaltyDeductionPaise: '0';
  readonly workerFeePaise: '0';
  readonly agencyPenaltyPaise: string;
  readonly buyerCreditPaise: string;
  readonly platformOpsRecoveryPaise: string;
}

/**
 * Computes mid-event swap wages & agency-only penalty split.
 * Invariant: outgoing worker is paid pro-rata for minutes actually worked, replacement
 * worker receives full remaining/committed rate, AND **zero penalty/fee (`'0'`) is ever
 * deducted from any worker**.
 */
export function calculateReplacementPenaltySplit(
  input: ReplacementPenaltySplitInput
): ReplacementPenaltySplitResult {
  assertZeroWorkerFee(input.workerFeePaise);

  const shiftRate = parsePositivePaise(input.shiftRatePaise, 'shiftRatePaise');
  const scheduledMinutes = parsePositiveIntMinutes(
    input.scheduledMinutes,
    'scheduledMinutes'
  );
  const originalMinutes = parseNonNegativeIntMinutes(
    input.originalWorkerWorkedMinutes,
    'originalWorkerWorkedMinutes'
  );
  if (originalMinutes > scheduledMinutes) {
    throw new HospitalityRuleError(
      'INVALID_DURATION_MINUTES',
      'originalWorkerWorkedMinutes cannot exceed scheduledMinutes'
    );
  }
  if (input.agencyPenaltyBps < 0n || input.agencyPenaltyBps > 10000n) {
    throw new HospitalityRuleError(
      'INVALID_RATE_BPS',
      'agencyPenaltyBps must be between 0n and 10000n'
    );
  }
  if (input.buyerCreditShareBps < 0n || input.buyerCreditShareBps > 10000n) {
    throw new HospitalityRuleError(
      'INVALID_RATE_BPS',
      'buyerCreditShareBps must be between 0n and 10000n'
    );
  }

  const originalWorkerPay =
    originalMinutes === 0
      ? 0n
      : divRoundHalfUpBigInt(
          shiftRate * BigInt(originalMinutes),
          BigInt(scheduledMinutes)
        );
  const replacementRemainingMinutes = scheduledMinutes - originalMinutes;
  const replacementWorkerPay =
    replacementRemainingMinutes === 0
      ? 0n
      : shiftRate - originalWorkerPay;
  const totalWorkerPay = originalWorkerPay + replacementWorkerPay;

  const agencyPenalty = divRoundHalfUpBigInt(
    shiftRate * input.agencyPenaltyBps,
    10000n
  );
  const buyerCredit = divRoundHalfUpBigInt(
    agencyPenalty * input.buyerCreditShareBps,
    10000n
  );
  // Exact remainder ensures buyerCredit + platformOpsRecovery === agencyPenalty
  const platformOpsRecovery = agencyPenalty - buyerCredit;

  return {
    originalWorkerPayPaise: originalWorkerPay.toString(),
    replacementWorkerPayPaise: replacementWorkerPay.toString(),
    totalWorkerPayPaise: totalWorkerPay.toString(),
    workerPenaltyDeductionPaise: '0',
    workerFeePaise: '0',
    agencyPenaltyPaise: agencyPenalty.toString(),
    buyerCreditPaise: buyerCredit.toString(),
    platformOpsRecoveryPaise: platformOpsRecovery.toString(),
  };
}

/* -------------------------------------------------------------------------- */
/* 4. GST (18%) & TDS (1%/2%) Invoice Breakdown + Exact Reconciliation        */
/* -------------------------------------------------------------------------- */

export type TaxSupplyType = 'INTRA_STATE' | 'INTER_STATE';

export interface InvoiceLineInput {
  readonly lineId: string;
  readonly taxableAmountPaise: PaiseInput;
}

export interface GstTdsInvoiceInput {
  readonly taxSupplyType: TaxSupplyType;
  readonly lines: ReadonlyArray<InvoiceLineInput>;
  readonly gstRateBps?: bigint; // default 1800n (18%)
  readonly tdsRateBps?: bigint; // configurable: e.g. 100n (1%) or 200n (2%)
  readonly workerFeePaise?: PaiseInput;
}

export interface GstTdsInvoiceLineResult {
  readonly lineId: string;
  readonly taxablePaise: string;
  readonly cgstPaise: string;
  readonly sgstPaise: string;
  readonly igstPaise: string;
  readonly totalGstPaise: string;
  readonly grossWithGstPaise: string;
  readonly tdsPaise: string;
  readonly netPayablePaise: string;
}

export interface GstTdsInvoiceBreakdownResult {
  readonly taxSupplyType: TaxSupplyType;
  readonly gstRateBps: string;
  readonly tdsRateBps: string;
  readonly totalTaxablePaise: string;
  readonly totalCgstPaise: string;
  readonly totalSgstPaise: string;
  readonly totalIgstPaise: string;
  readonly totalGstPaise: string;
  readonly totalGrossWithGstPaise: string;
  readonly totalTdsPaise: string;
  readonly totalNetPayablePaise: string;
  readonly workerFeePaise: '0';
  readonly reconciledExact: true;
  readonly lines: readonly GstTdsInvoiceLineResult[];
}

/**
 * Distributes `targetTotal` proportionally across `weights` using exact BigInt
 * largest-remainder (Hamilton) allocation so `sum(allocated) === targetTotal`.
 */
function allocateBigIntProportionally(
  targetTotal: bigint,
  weights: ReadonlyArray<bigint>,
  totalWeight: bigint
): bigint[] {
  const n = weights.length;
  const allocated = new Array<bigint>(n).fill(0n);
  if (targetTotal === 0n || totalWeight === 0n || n === 0) return allocated;

  const remainders: Array<{ index: number; rem: bigint }> = [];
  let sumFloor = 0n;

  for (let i = 0; i < n; i += 1) {
    const product = targetTotal * weights[i];
    const baseShare = product / totalWeight;
    const rem = product % totalWeight;
    allocated[i] = baseShare;
    sumFloor += baseShare;
    remainders.push({ index: i, rem });
  }

  let leftover = targetTotal - sumFloor;
  remainders.sort((a, b) => {
    if (b.rem > a.rem) return 1;
    if (b.rem < a.rem) return -1;
    return a.index - b.index;
  });

  for (let k = 0; k < remainders.length && leftover > 0n; k += 1) {
    allocated[remainders[k].index] += 1n;
    leftover -= 1n;
  }

  return allocated;
}

export function calculateGstTdsInvoiceBreakdown(
  input: GstTdsInvoiceInput
): GstTdsInvoiceBreakdownResult {
  assertZeroWorkerFee(input.workerFeePaise);

  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new HospitalityRuleError(
      'EMPTY_INVOICE_LINES',
      'Invoice must include at least one line item'
    );
  }

  const gstRateBps = input.gstRateBps ?? 1800n;
  const tdsRateBps = input.tdsRateBps ?? 200n;

  if (gstRateBps < 0n || gstRateBps > 2800n) {
    throw new HospitalityRuleError(
      'INVALID_RATE_BPS',
      'gstRateBps must be between 0n and 2800n'
    );
  }
  if (tdsRateBps < 0n || tdsRateBps > 1000n) {
    throw new HospitalityRuleError(
      'INVALID_RATE_BPS',
      'tdsRateBps must be between 0n and 1000n'
    );
  }

  const parsedWeights: bigint[] = [];
  let totalTaxable = 0n;

  for (const line of input.lines) {
    const taxable = parsePositivePaise(
      line.taxableAmountPaise,
      `line[${line.lineId}].taxableAmountPaise`
    );
    parsedWeights.push(taxable);
    totalTaxable += taxable;
  }

  let totalCgst = 0n;
  let totalSgst = 0n;
  let totalIgst = 0n;

  if (input.taxSupplyType === 'INTRA_STATE') {
    const halfGstBps = gstRateBps / 2n;
    const otherHalfGstBps = gstRateBps - halfGstBps;
    totalCgst = divRoundHalfUpBigInt(totalTaxable * halfGstBps, 10000n);
    totalSgst = divRoundHalfUpBigInt(totalTaxable * otherHalfGstBps, 10000n);
  } else {
    totalIgst = divRoundHalfUpBigInt(totalTaxable * gstRateBps, 10000n);
  }

  const totalGst = totalCgst + totalSgst + totalIgst;
  const totalGrossWithGst = totalTaxable + totalGst;
  // Indian TDS applies to taxable base service fee (excluding GST)
  const totalTds = divRoundHalfUpBigInt(totalTaxable * tdsRateBps, 10000n);
  const totalNetPayable = totalGrossWithGst - totalTds;

  const lineCgst = allocateBigIntProportionally(totalCgst, parsedWeights, totalTaxable);
  const lineSgst = allocateBigIntProportionally(totalSgst, parsedWeights, totalTaxable);
  const lineIgst = allocateBigIntProportionally(totalIgst, parsedWeights, totalTaxable);
  const lineTds = allocateBigIntProportionally(totalTds, parsedWeights, totalTaxable);

  const resultLines: GstTdsInvoiceLineResult[] = input.lines.map((line, i) => {
    const taxable = parsedWeights[i];
    const cgst = lineCgst[i];
    const sgst = lineSgst[i];
    const igst = lineIgst[i];
    const lineGst = cgst + sgst + igst;
    const grossWithGst = taxable + lineGst;
    const tds = lineTds[i];
    const netPayable = grossWithGst - tds;

    return {
      lineId: line.lineId,
      taxablePaise: taxable.toString(),
      cgstPaise: cgst.toString(),
      sgstPaise: sgst.toString(),
      igstPaise: igst.toString(),
      totalGstPaise: lineGst.toString(),
      grossWithGstPaise: grossWithGst.toString(),
      tdsPaise: tds.toString(),
      netPayablePaise: netPayable.toString(),
    };
  });

  return {
    taxSupplyType: input.taxSupplyType,
    gstRateBps: gstRateBps.toString(),
    tdsRateBps: tdsRateBps.toString(),
    totalTaxablePaise: totalTaxable.toString(),
    totalCgstPaise: totalCgst.toString(),
    totalSgstPaise: totalSgst.toString(),
    totalIgstPaise: totalIgst.toString(),
    totalGstPaise: totalGst.toString(),
    totalGrossWithGstPaise: totalGrossWithGst.toString(),
    totalTdsPaise: totalTds.toString(),
    totalNetPayablePaise: totalNetPayable.toString(),
    workerFeePaise: '0',
    reconciledExact: true,
    lines: resultLines,
  };
}
