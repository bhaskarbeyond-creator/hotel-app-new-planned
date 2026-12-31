/**
 * AtithiOps V4 — Partial-Shift, Early-Departure & Overtime BigInt Contract
 * (Pure TypeScript · Strict BigInt Paise · Maker != Checker · Zero Float Math)
 *
 * Documented Deterministic Rounding Rules (Zero IEEE-754 Floats):
 *   1. All monetary values use strict `bigint` paise (`workerFeePaise === 0n` forever).
 *   2. Time is measured in exact integer minutes (`scheduledMinutes > 0`, `workedMinutes >= 0`).
 *   3. `divideBigIntHalfUp(num, den)`:
 *        quotient = num / den; remainder = num % den;
 *        returns `remainder * 2n >= den ? quotient + 1n : quotient`.
 *      (Exact symmetric half-up rounding for both even and odd denominators.)
 *   4. `NO_SHOW` (`workedMinutes === 0`): base = `0n`, overtime = `0n`.
 *   5. `EARLY_DEPARTURE` (`0 < workedMinutes < scheduledMinutes`):
 *      `baseEarnedPaise = divideBigIntHalfUp(scheduledShiftWagePaise * BigInt(workedMinutes), BigInt(scheduledMinutes))`.
 *   6. `FULL_SHIFT` (`scheduledMinutes <= workedMinutes <= scheduledMinutes + overtimeThresholdMinutes`):
 *      `baseEarnedPaise = scheduledShiftWagePaise`, `overtimePayPaise = 0n`.
 *   7. `OVERTIME` (`workedMinutes > scheduledMinutes + overtimeThresholdMinutes`):
 *      `overtimeMinutes = workedMinutes - scheduledMinutes` (paid from scheduled end once threshold crossed);
 *      `overtimePayPaise = divideBigIntHalfUp(scheduledShiftWagePaise * BigInt(overtimeMinutes) * overtimeMultiplierBps, BigInt(scheduledMinutes) * 10_000n)`.
 *   8. Any manual adjustment (`manualAdjustmentPaise !== 0n`) requires `makerId !== checkerId` (case-insensitive trimmed).
 *   9. Invoice ledger rejects duplicate `invoiceLineId` and duplicate `idempotencyKey` cleanly.
 */

export const DEFAULT_OVERTIME_MULTIPLIER_BPS = 15_000n; // 1.50x
export const MIN_OVERTIME_MULTIPLIER_BPS = 10_000n; // 1.00x
export const MAX_OVERTIME_MULTIPLIER_BPS = 30_000n; // 3.00x
export const DEFAULT_OVERTIME_THRESHOLD_MINUTES = 15 as const;

const SAFE_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

export type ShiftAttendanceOutcome = 'NO_SHOW' | 'EARLY_DEPARTURE' | 'FULL_SHIFT' | 'OVERTIME';

export interface ManualWageAdjustmentSpec {
  adjustmentPaise: bigint;
  makerId: string;
  checkerId: string;
  reason: string;
  approvedAtIso: string;
}

export interface PartialShiftOvertimeInput {
  invoiceLineId: string;
  idempotencyKey: string;
  shiftId: string;
  workerId: string;
  outcome: ShiftAttendanceOutcome;
  scheduledMinutes: number;
  workedMinutes: number;
  scheduledShiftWagePaise: bigint;
  workerFeePaise: bigint;
  overtimeThresholdMinutes?: number;
  overtimeMultiplierBps?: bigint;
  manualAdjustment?: ManualWageAdjustmentSpec | null;
}

export interface ComputedPartialShiftLine {
  invoiceLineId: string;
  idempotencyKey: string;
  shiftId: string;
  workerId: string;
  outcome: ShiftAttendanceOutcome;
  scheduledMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
  scheduledShiftWagePaise: bigint;
  baseEarnedPaise: bigint;
  overtimeMultiplierBps: bigint;
  overtimePayPaise: bigint;
  manualAdjustmentPaise: bigint;
  totalWorkerPayablePaise: bigint;
  workerFeePaise: 0n;
  makerId: string | null;
  checkerId: string | null;
}

export interface WirePartialShiftLine {
  invoiceLineId: string;
  idempotencyKey: string;
  shiftId: string;
  workerId: string;
  outcome: ShiftAttendanceOutcome;
  scheduledMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
  scheduledShiftWagePaise: string;
  baseEarnedPaise: string;
  overtimeMultiplierBps: string;
  overtimePayPaise: string;
  manualAdjustmentPaise: string;
  totalWorkerPayablePaise: string;
  workerFeePaise: '0';
}

export type PartialShiftErrorCode =
  | 'INVALID_INPUT'
  | 'OUTCOME_MINUTES_MISMATCH'
  | 'ZERO_WORKER_FEE_VIOLATION'
  | 'MAKER_CHECKER_REQUIRED'
  | 'MAKER_CHECKER_SELF_APPROVAL_FORBIDDEN'
  | 'NEGATIVE_NET_PAYABLE_FORBIDDEN'
  | 'DUPLICATE_INVOICE_LINE_ID'
  | 'DUPLICATE_IDEMPOTENCY_KEY';

export type PartialShiftResult =
  | { ok: true; line: ComputedPartialShiftLine }
  | { ok: false; code: PartialShiftErrorCode; message: string; existingLineId?: string };

/**
 * Exact BigInt half-up division without any floating-point numbers.
 */
export function divideBigIntHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new RangeError('denominator must be > 0n');
  }
  const negative = numerator < 0n;
  const absNum = negative ? -numerator : numerator;
  const q = absNum / denominator;
  const r = absNum % denominator;
  const rounded = r * 2n >= denominator ? q + 1n : q;
  return negative ? -rounded : rounded;
}

function isValidIso(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  return Number.isSafeInteger(Date.parse(raw));
}

/**
 * Pure deterministic calculation of NO_SHOW, EARLY_DEPARTURE, FULL_SHIFT, and OVERTIME
 * in strict BigInt paise with Maker != Checker validation for manual adjustments.
 */
export function evaluatePartialShiftOvertime(
  input: PartialShiftOvertimeInput
): PartialShiftResult {
  if (!input || typeof input !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', message: 'Input object required.' };
  }

  const invoiceLineId = typeof input.invoiceLineId === 'string' ? input.invoiceLineId.trim() : '';
  const idempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  const shiftId = typeof input.shiftId === 'string' ? input.shiftId.trim() : '';
  const workerId = typeof input.workerId === 'string' ? input.workerId.trim() : '';

  if (
    !SAFE_ID_RE.test(invoiceLineId) ||
    !SAFE_ID_RE.test(idempotencyKey) ||
    !SAFE_ID_RE.test(shiftId) ||
    !SAFE_ID_RE.test(workerId)
  ) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Safe identifiers required for invoiceLineId, idempotencyKey, shiftId, and workerId.',
    };
  }

  if (
    typeof input.scheduledMinutes !== 'number' ||
    !Number.isSafeInteger(input.scheduledMinutes) ||
    input.scheduledMinutes <= 0 ||
    input.scheduledMinutes > 24 * 60
  ) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'scheduledMinutes must be an integer in 1..1440.',
    };
  }

  if (
    typeof input.workedMinutes !== 'number' ||
    !Number.isSafeInteger(input.workedMinutes) ||
    input.workedMinutes < 0 ||
    input.workedMinutes > 36 * 60
  ) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'workedMinutes must be an integer in 0..2160.',
    };
  }

  const overtimeThresholdMinutes =
    input.overtimeThresholdMinutes === undefined
      ? DEFAULT_OVERTIME_THRESHOLD_MINUTES
      : input.overtimeThresholdMinutes;
  if (
    typeof overtimeThresholdMinutes !== 'number' ||
    !Number.isSafeInteger(overtimeThresholdMinutes) ||
    overtimeThresholdMinutes < 0 ||
    overtimeThresholdMinutes > 120
  ) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'overtimeThresholdMinutes must be an integer in 0..120.',
    };
  }

  if (typeof input.scheduledShiftWagePaise !== 'bigint' || input.scheduledShiftWagePaise <= 0n) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'scheduledShiftWagePaise must be strictly positive bigint paise.',
    };
  }

  if (typeof input.workerFeePaise !== 'bigint' || input.workerFeePaise !== 0n) {
    return {
      ok: false,
      code: 'ZERO_WORKER_FEE_VIOLATION',
      message: 'workerFeePaise must equal 0n forever.',
    };
  }

  const overtimeMultiplierBps =
    input.overtimeMultiplierBps === undefined
      ? DEFAULT_OVERTIME_MULTIPLIER_BPS
      : input.overtimeMultiplierBps;
  if (
    typeof overtimeMultiplierBps !== 'bigint' ||
    overtimeMultiplierBps < MIN_OVERTIME_MULTIPLIER_BPS ||
    overtimeMultiplierBps > MAX_OVERTIME_MULTIPLIER_BPS
  ) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'overtimeMultiplierBps must be bigint in 10000n..30000n.',
    };
  }

  let baseEarnedPaise = 0n;
  let overtimePayPaise = 0n;
  let overtimeMinutes = 0;

  if (input.outcome === 'NO_SHOW') {
    if (input.workedMinutes !== 0) {
      return {
        ok: false,
        code: 'OUTCOME_MINUTES_MISMATCH',
        message: 'NO_SHOW outcome requires workedMinutes === 0.',
      };
    }
    baseEarnedPaise = 0n;
    overtimePayPaise = 0n;
  } else if (input.outcome === 'EARLY_DEPARTURE') {
    if (input.workedMinutes <= 0 || input.workedMinutes >= input.scheduledMinutes) {
      return {
        ok: false,
        code: 'OUTCOME_MINUTES_MISMATCH',
        message: 'EARLY_DEPARTURE requires 0 < workedMinutes < scheduledMinutes.',
      };
    }
    baseEarnedPaise = divideBigIntHalfUp(
      input.scheduledShiftWagePaise * BigInt(input.workedMinutes),
      BigInt(input.scheduledMinutes)
    );
  } else if (input.outcome === 'FULL_SHIFT') {
    if (
      input.workedMinutes < input.scheduledMinutes ||
      input.workedMinutes > input.scheduledMinutes + overtimeThresholdMinutes
    ) {
      return {
        ok: false,
        code: 'OUTCOME_MINUTES_MISMATCH',
        message: 'FULL_SHIFT requires workedMinutes in [scheduledMinutes, scheduledMinutes + threshold].',
      };
    }
    baseEarnedPaise = input.scheduledShiftWagePaise;
  } else if (input.outcome === 'OVERTIME') {
    if (input.workedMinutes <= input.scheduledMinutes + overtimeThresholdMinutes) {
      return {
        ok: false,
        code: 'OUTCOME_MINUTES_MISMATCH',
        message: 'OVERTIME requires workedMinutes strictly greater than scheduledMinutes + overtimeThresholdMinutes.',
      };
    }
    baseEarnedPaise = input.scheduledShiftWagePaise;
    overtimeMinutes = input.workedMinutes - input.scheduledMinutes;
    overtimePayPaise = divideBigIntHalfUp(
      input.scheduledShiftWagePaise * BigInt(overtimeMinutes) * overtimeMultiplierBps,
      BigInt(input.scheduledMinutes) * 10_000n
    );
  } else {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: `Unsupported shift outcome: ${String(input.outcome)}`,
    };
  }

  let manualAdjustmentPaise = 0n;
  let makerId: string | null = null;
  let checkerId: string | null = null;

  if (input.manualAdjustment !== undefined && input.manualAdjustment !== null) {
    const adj = input.manualAdjustment;
    if (typeof adj.adjustmentPaise !== 'bigint') {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        message: 'manualAdjustment.adjustmentPaise must be bigint paise.',
      };
    }
    const rawMaker = typeof adj.makerId === 'string' ? adj.makerId.trim() : '';
    const rawChecker = typeof adj.checkerId === 'string' ? adj.checkerId.trim() : '';
    const reason = typeof adj.reason === 'string' ? adj.reason.trim() : '';

    if (
      !SAFE_ID_RE.test(rawMaker) ||
      !SAFE_ID_RE.test(rawChecker) ||
      reason.length < 4 ||
      !isValidIso(adj.approvedAtIso)
    ) {
      return {
        ok: false,
        code: 'MAKER_CHECKER_REQUIRED',
        message: 'Manual wage/overtime adjustments require valid makerId, checkerId, reason, and approvedAtIso.',
      };
    }

    if (rawMaker.toLowerCase() === rawChecker.toLowerCase()) {
      return {
        ok: false,
        code: 'MAKER_CHECKER_SELF_APPROVAL_FORBIDDEN',
        message: 'Maker cannot equal Checker on manual wage or overtime adjustments.',
      };
    }

    manualAdjustmentPaise = adj.adjustmentPaise;
    makerId = rawMaker;
    checkerId = rawChecker;
  }

  const totalWorkerPayablePaise = baseEarnedPaise + overtimePayPaise + manualAdjustmentPaise;
  if (totalWorkerPayablePaise < 0n) {
    return {
      ok: false,
      code: 'NEGATIVE_NET_PAYABLE_FORBIDDEN',
      message: 'Net worker payable amount cannot be negative.',
    };
  }

  return {
    ok: true,
    line: {
      invoiceLineId,
      idempotencyKey,
      shiftId,
      workerId,
      outcome: input.outcome,
      scheduledMinutes: input.scheduledMinutes,
      workedMinutes: input.workedMinutes,
      overtimeMinutes,
      scheduledShiftWagePaise: input.scheduledShiftWagePaise,
      baseEarnedPaise,
      overtimeMultiplierBps,
      overtimePayPaise,
      manualAdjustmentPaise,
      totalWorkerPayablePaise,
      workerFeePaise: 0n,
      makerId,
      checkerId,
    },
  };
}

export function serializePartialShiftLineForWire(
  line: ComputedPartialShiftLine
): WirePartialShiftLine {
  return {
    invoiceLineId: line.invoiceLineId,
    idempotencyKey: line.idempotencyKey,
    shiftId: line.shiftId,
    workerId: line.workerId,
    outcome: line.outcome,
    scheduledMinutes: line.scheduledMinutes,
    workedMinutes: line.workedMinutes,
    overtimeMinutes: line.overtimeMinutes,
    scheduledShiftWagePaise: line.scheduledShiftWagePaise.toString(10),
    baseEarnedPaise: line.baseEarnedPaise.toString(10),
    overtimeMultiplierBps: line.overtimeMultiplierBps.toString(10),
    overtimePayPaise: line.overtimePayPaise.toString(10),
    manualAdjustmentPaise: line.manualAdjustmentPaise.toString(10),
    totalWorkerPayablePaise: line.totalWorkerPayablePaise.toString(10),
    workerFeePaise: '0',
  };
}

/**
 * Ledger registry enforcing unique `invoiceLineId` and unique `idempotencyKey` across billing lines.
 */
export class PartialShiftInvoiceLedger {
  private readonly linesById = new Map<string, ComputedPartialShiftLine>();
  private readonly linesByIdempotencyKey = new Map<string, ComputedPartialShiftLine>();

  recordLine(input: PartialShiftOvertimeInput): PartialShiftResult {
    const res = evaluatePartialShiftOvertime(input);
    if (!res.ok) return res;

    const { line } = res;
    const existingLine = this.linesById.get(line.invoiceLineId);
    if (existingLine) {
      return {
        ok: false,
        code: 'DUPLICATE_INVOICE_LINE_ID',
        message: `Invoice line '${line.invoiceLineId}' already exists.`,
        existingLineId: existingLine.invoiceLineId,
      };
    }

    const existingKey = this.linesByIdempotencyKey.get(line.idempotencyKey);
    if (existingKey) {
      return {
        ok: false,
        code: 'DUPLICATE_IDEMPOTENCY_KEY',
        message: `Idempotency key '${line.idempotencyKey}' already applied to line '${existingKey.invoiceLineId}'.`,
        existingLineId: existingKey.invoiceLineId,
      };
    }

    this.linesById.set(line.invoiceLineId, line);
    this.linesByIdempotencyKey.set(line.idempotencyKey, line);
    return res;
  }

  count(): number {
    return this.linesById.size;
  }
}
