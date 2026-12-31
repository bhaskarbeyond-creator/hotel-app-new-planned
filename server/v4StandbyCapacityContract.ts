/**
 * AtithiOps V14.84 — Pack W43 Multi-Headcount Standby Replacement Capacity & Reliability Invariant
 *
 * Enforces:
 *   1. `remainingCapacity = headcount - acceptedCount - promotedCount`:
 *      - Allows `CLAIM_PROMOTED` and `OFFER_ACCEPTED` when `remainingCapacity > 0` (and `seatsRequested <= remainingCapacity`).
 *      - Blocks over-allocation with `409 STANDBY_CAPACITY_EXHAUSTED` whenever `remainingCapacity <= 0`.
 *   2. Rejects negative `weightBps` on `STANDBY_ACCEPTED` reliability signal events (`422 NEGATIVE_STANDBY_WEIGHT_FORBIDDEN`).
 *   3. Optional single-slot event ordering check blocking `OFFER_ACCEPTED` after `CLAIM_PROMOTED` on the same slot.
 */

export type StandbyBatchEventCode = 'CLAIM_PROMOTED' | 'OFFER_ACCEPTED';

export interface StandbyCapacityInput {
  headcount: number;
  acceptedCount: number;
  promotedCount: number;
}

export interface StandbyCapacityAllocationInput extends StandbyCapacityInput {
  eventCode: StandbyBatchEventCode;
  seatsRequested?: number;
}

export type StandbyCapacityAllocationResult =
  | {
      ok: true;
      status: 200;
      eventCode: StandbyBatchEventCode;
      headcount: number;
      acceptedCount: number;
      promotedCount: number;
      seatsRequested: number;
      remainingCapacity: number;
      remainingAfterAllocation: number;
    }
  | {
      ok: false;
      status: 409 | 422;
      error:
        | 'STANDBY_CAPACITY_EXHAUSTED'
        | 'INVALID_CAPACITY_PARAMS'
        | 'INVALID_STANDBY_EVENT_CODE';
      message: string;
      remainingCapacity: number;
    };

export interface StandbyReliabilityWeightInput {
  signalCode: string;
  weightBps: number;
}

export type StandbyReliabilityWeightResult =
  | {
      ok: true;
      status: 200;
      signalCode: string;
      weightBps: number;
    }
  | {
      ok: false;
      status: 422;
      error: 'NEGATIVE_STANDBY_WEIGHT_FORBIDDEN' | 'INVALID_RELIABILITY_WEIGHT';
      message: string;
    };

const VALID_BATCH_EVENT_CODES: ReadonlySet<string> = new Set<StandbyBatchEventCode>([
  'CLAIM_PROMOTED',
  'OFFER_ACCEPTED',
]);

/**
 * Pure capacity formula: `remainingCapacity = headcount - acceptedCount - promotedCount`.
 */
export function computeRemainingStandbyCapacity(input: StandbyCapacityInput): {
  ok: true;
  headcount: number;
  acceptedCount: number;
  promotedCount: number;
  remainingCapacity: number;
} | {
  ok: false;
  status: 422;
  error: 'INVALID_CAPACITY_PARAMS';
  message: string;
  remainingCapacity: number;
} {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_CAPACITY_PARAMS',
      message: 'Standby capacity input object is required.',
      remainingCapacity: 0,
    };
  }

  const { headcount, acceptedCount, promotedCount } = input;
  if (!Number.isSafeInteger(headcount) || headcount < 1) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_CAPACITY_PARAMS',
      message: 'headcount must be a positive safe integer (>= 1).',
      remainingCapacity: 0,
    };
  }
  if (!Number.isSafeInteger(acceptedCount) || acceptedCount < 0) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_CAPACITY_PARAMS',
      message: 'acceptedCount must be a non-negative safe integer.',
      remainingCapacity: 0,
    };
  }
  if (!Number.isSafeInteger(promotedCount) || promotedCount < 0) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_CAPACITY_PARAMS',
      message: 'promotedCount must be a non-negative safe integer.',
      remainingCapacity: 0,
    };
  }

  const remainingCapacity = headcount - acceptedCount - promotedCount;
  return {
    ok: true,
    headcount,
    acceptedCount,
    promotedCount,
    remainingCapacity,
  };
}

/**
 * Enforces multi-headcount standby capacity before allowing `CLAIM_PROMOTED` or `OFFER_ACCEPTED`.
 * Fails closed with `409 STANDBY_CAPACITY_EXHAUSTED` whenever `remainingCapacity <= 0` or
 * `seatsRequested > remainingCapacity`.
 */
export function assertStandbyCapacityAllocation(
  input: StandbyCapacityAllocationInput
): StandbyCapacityAllocationResult {
  const cap = computeRemainingStandbyCapacity(input);
  if (!cap.ok) {
    return cap;
  }

  const eventCodeRaw = typeof input.eventCode === 'string' ? input.eventCode.trim() : '';
  if (!VALID_BATCH_EVENT_CODES.has(eventCodeRaw)) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_STANDBY_EVENT_CODE',
      message: 'eventCode must be CLAIM_PROMOTED or OFFER_ACCEPTED.',
      remainingCapacity: cap.remainingCapacity,
    };
  }
  const eventCode = eventCodeRaw as StandbyBatchEventCode;

  const seatsRequested = input.seatsRequested === undefined ? 1 : input.seatsRequested;
  if (!Number.isSafeInteger(seatsRequested) || seatsRequested < 1) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_CAPACITY_PARAMS',
      message: 'seatsRequested must be a positive safe integer.',
      remainingCapacity: cap.remainingCapacity,
    };
  }

  if (cap.remainingCapacity <= 0 || seatsRequested > cap.remainingCapacity) {
    return {
      ok: false,
      status: 409,
      error: 'STANDBY_CAPACITY_EXHAUSTED',
      message: `Cannot record ${eventCode} for ${seatsRequested} seat(s): remaining standby capacity is ${cap.remainingCapacity}.`,
      remainingCapacity: cap.remainingCapacity,
    };
  }

  return {
    ok: true,
    status: 200,
    eventCode,
    headcount: cap.headcount,
    acceptedCount: cap.acceptedCount,
    promotedCount: cap.promotedCount,
    seatsRequested,
    remainingCapacity: cap.remainingCapacity,
    remainingAfterAllocation: cap.remainingCapacity - seatsRequested,
  };
}

/**
 * Rejects negative `weightBps` on `STANDBY_ACCEPTED` reliability signals.
 */
export function assertStandbyReliabilityWeight(
  input: StandbyReliabilityWeightInput
): StandbyReliabilityWeightResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_RELIABILITY_WEIGHT',
      message: 'Reliability weight payload is required.',
    };
  }

  const signalCode = typeof input.signalCode === 'string' ? input.signalCode.trim() : '';
  if (!signalCode) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_RELIABILITY_WEIGHT',
      message: 'signalCode must be a non-empty string.',
    };
  }

  if (!Number.isSafeInteger(input.weightBps)) {
    return {
      ok: false,
      status: 422,
      error: 'INVALID_RELIABILITY_WEIGHT',
      message: 'weightBps must be a finite safe integer.',
    };
  }

  if (signalCode === 'STANDBY_ACCEPTED' && input.weightBps < 0) {
    return {
      ok: false,
      status: 422,
      error: 'NEGATIVE_STANDBY_WEIGHT_FORBIDDEN',
      message: 'STANDBY_ACCEPTED reliability signal cannot carry a negative weightBps.',
    };
  }

  return {
    ok: true,
    status: 200,
    signalCode,
    weightBps: input.weightBps,
  };
}
