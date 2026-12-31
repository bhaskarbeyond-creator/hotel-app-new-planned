/**
 * AtithiOps V14.84 — Pack W27 Exact BigInt Integer-Paise Settlement Reconciliation Engine
 *
 * Financial arithmetic invariants:
 *   - All monetary quantities are exact integer paise (`bigint`); ZERO floating-point or `Number`
 *     casts are ever performed on monetary totals (immune to IEEE-754 precision loss above
 *     `Number.MAX_SAFE_INTEGER`).
 *   - Rejects non-integer, negative, `NaN`, `Infinity`, floating-point, or unsafe-Number inputs
 *     with `422 INVALID_PAISE_AMOUNT`.
 *   - Enforces `reversedPaise <= settledPaise` (`422 REVERSAL_EXCEEDS_SETTLED` when violated).
 *   - Enforces `workerFeePaise === 0n` (zero worker fee forever; `422 WORKER_FEE_FORBIDDEN` if non-zero).
 *   - Enforces `reconciled === false` whenever `unmatchedWebhookCount > 0` OR
 *     `expectedPaise !== (settledPaise - reversedPaise)`.
 */

export const WORKER_FEE_PAISE_INVARIANT = 0n;

export type PaiseInput = bigint | number | string;

export interface ReconcileSettlementBatchInput {
  expectedPaise: PaiseInput;
  settledPaise: PaiseInput;
  reversedPaise: PaiseInput;
  unmatchedWebhookCount: number;
  workerFeePaise?: PaiseInput;
}

export type ReconcileSettlementErrorCode =
  | 'INVALID_PAISE_AMOUNT'
  | 'INVALID_UNMATCHED_COUNT'
  | 'REVERSAL_EXCEEDS_SETTLED'
  | 'WORKER_FEE_FORBIDDEN';

export type ReconcileSettlementBatchResult =
  | {
      ok: true;
      status: 200;
      reconciled: boolean;
      expectedPaise: bigint;
      settledPaise: bigint;
      reversedPaise: bigint;
      netSettledPaise: bigint;
      variancePaise: bigint;
      absVariancePaise: bigint;
      unmatchedWebhookCount: number;
      workerFeePaise: 0n;
    }
  | {
      ok: false;
      status: 422;
      error: ReconcileSettlementErrorCode;
      reconciled: false;
      field?: string;
      message: string;
    };

const INTEGER_DIGITS_ONLY_REGEX = /^[0-9]+$/;

/**
 * Strictly parses a non-negative integer-paise amount into an exact `bigint`.
 * Rejects floats, negatives, NaN, Infinity, whitespace-padded strings, scientific notation,
 * and unsafe JS `number` values (> Number.MAX_SAFE_INTEGER) that already lost IEEE-754 precision.
 */
export function parseExactNonNegativePaise(
  value: unknown,
  fieldName: string
): { ok: true; value: bigint } | { ok: false; status: 422; error: 'INVALID_PAISE_AMOUNT'; field: string; message: string } {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      return {
        ok: false,
        status: 422,
        error: 'INVALID_PAISE_AMOUNT',
        field: fieldName,
        message: `${fieldName} must be a non-negative integer in paise.`,
      };
    }
    return { ok: true, value };
  }

  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      return {
        ok: false,
        status: 422,
        error: 'INVALID_PAISE_AMOUNT',
        field: fieldName,
        message: `${fieldName} must be a finite, non-negative safe integer (use bigint or digit string for large values).`,
      };
    }
    return { ok: true, value: BigInt(value) };
  }

  if (typeof value === 'string') {
    if (!INTEGER_DIGITS_ONLY_REGEX.test(value)) {
      return {
        ok: false,
        status: 422,
        error: 'INVALID_PAISE_AMOUNT',
        field: fieldName,
        message: `${fieldName} string must contain ASCII digits only (no decimals, signs, or whitespace).`,
      };
    }
    return { ok: true, value: BigInt(value) };
  }

  return {
    ok: false,
    status: 422,
    error: 'INVALID_PAISE_AMOUNT',
    field: fieldName,
    message: `${fieldName} must be a bigint, safe integer, or digit string in paise.`,
  };
}

/**
 * Pure exact `BigInt` settlement batch reconciler.
 */
export function reconcileSettlementBatch(
  input: ReconcileSettlementBatchInput
): ReconcileSettlementBatchResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_PAISE_AMOUNT',
      reconciled: false,
      message: 'Settlement reconciliation input object is required.',
    };
  }

  const expectedParsed = parseExactNonNegativePaise(input.expectedPaise, 'expectedPaise');
  if (!expectedParsed.ok) {
    return { ...expectedParsed, reconciled: false };
  }

  const settledParsed = parseExactNonNegativePaise(input.settledPaise, 'settledPaise');
  if (!settledParsed.ok) {
    return { ...settledParsed, reconciled: false };
  }

  const reversedParsed = parseExactNonNegativePaise(input.reversedPaise, 'reversedPaise');
  if (!reversedParsed.ok) {
    return { ...reversedParsed, reconciled: false };
  }

  if (
    typeof input.unmatchedWebhookCount !== 'number' ||
    !Number.isSafeInteger(input.unmatchedWebhookCount) ||
    input.unmatchedWebhookCount < 0
  ) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_UNMATCHED_COUNT',
      reconciled: false,
      field: 'unmatchedWebhookCount',
      message: 'unmatchedWebhookCount must be a non-negative safe integer.',
    };
  }

  const workerFeeRaw = input.workerFeePaise === undefined ? 0n : input.workerFeePaise;
  const workerFeeParsed = parseExactNonNegativePaise(workerFeeRaw, 'workerFeePaise');
  if (!workerFeeParsed.ok) {
    return { ...workerFeeParsed, reconciled: false };
  }
  if (workerFeeParsed.value !== WORKER_FEE_PAISE_INVARIANT) {
    return {
      ok: false,
      status: 422,
      error: 'WORKER_FEE_FORBIDDEN',
      reconciled: false,
      field: 'workerFeePaise',
      message: 'Worker fee invariant violated: workerFeePaise must always equal 0n.',
    };
  }

  const expectedPaise = expectedParsed.value;
  const settledPaise = settledParsed.value;
  const reversedPaise = reversedParsed.value;

  if (reversedPaise > settledPaise) {
    return {
      ok: false,
      status: 422,
      error: 'REVERSAL_EXCEEDS_SETTLED',
      reconciled: false,
      field: 'reversedPaise',
      message: `reversedPaise (${reversedPaise}n) cannot exceed settledPaise (${settledPaise}n).`,
    };
  }

  const netSettledPaise = settledPaise - reversedPaise;
  const variancePaise = netSettledPaise - expectedPaise;
  const absVariancePaise = variancePaise < 0n ? -variancePaise : variancePaise;
  const reconciled = input.unmatchedWebhookCount === 0 && expectedPaise === netSettledPaise;

  return {
    ok: true,
    status: 200,
    reconciled,
    expectedPaise,
    settledPaise,
    reversedPaise,
    netSettledPaise,
    variancePaise,
    absVariancePaise,
    unmatchedWebhookCount: input.unmatchedWebhookCount,
    workerFeePaise: 0n,
  };
}
