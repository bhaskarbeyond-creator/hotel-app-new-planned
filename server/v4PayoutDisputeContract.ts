/**
 * AtithiOps Pack W40 — Direct-DBT Payout & Dispute State-Machine Contract
 *
 * Financial correctness & worker-protection invariants:
 *   1. Exact `bigint` paise arithmetic (rejects floats, NaN, Infinity, negatives, and unsafe JS numbers).
 *   2. Direct bank DBT ONLY (`rail === 'DIRECT_BANK_DBT'`) — zero worker wallet balance supported,
 *      throwing immediately if any wallet field is present.
 *   3. `workerFeePaise === 0n` forever — workers are never charged platform or payout fees.
 *   4. Strict state transitions:
 *      - `PENDING_APPROVAL -> APPROVED -> QUEUED_DBT -> SETTLED_BANK`
 *      - `QUEUED_DBT -> FAILED_RETRYABLE -> QUEUED_DBT`
 *      - `PENDING_APPROVAL | APPROVED | FAILED_RETRYABLE -> DISPUTED -> UNDER_REVIEW -> RESOLVED`
 *      Blocks skipping directly `PENDING_APPROVAL -> SETTLED_BANK` or reversing past `settledPaise`.
 *   5. Valid alphanumeric UTR reference (12–22 chars, `^[A-Za-z0-9]{12,22}$`) mandatory for `SETTLED_BANK`.
 */

export type PayoutRail = 'DIRECT_BANK_DBT';

export type PayoutLifecycleState =
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'QUEUED_DBT'
  | 'FAILED_RETRYABLE'
  | 'SETTLED_BANK'
  | 'DISPUTED'
  | 'UNDER_REVIEW'
  | 'RESOLVED';

export type DisputeLifecycleState = 'DISPUTED' | 'UNDER_REVIEW' | 'RESOLVED';

export class PayoutContractViolationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PayoutContractViolationError';
    this.code = code;
  }
}

export const STRICT_UTR_REGEX = /^[A-Za-z0-9]{12,22}$/;

const FORBIDDEN_WALLET_KEYS = new Set([
  'wallet',
  'walletid',
  'walletbalance',
  'walletbalancepaise',
  'walletpaise',
  'workerwallet',
  'workerwalletpaise',
  'workerwalletbalance',
  'heldwalletbalance',
  'storedvaluebalance',
]);

export const PAYOUT_ALLOWED_TRANSITIONS: Readonly<
  Record<PayoutLifecycleState, ReadonlyArray<PayoutLifecycleState>>
> = Object.freeze({
  PENDING_APPROVAL: ['APPROVED', 'DISPUTED'],
  APPROVED: ['QUEUED_DBT', 'DISPUTED'],
  QUEUED_DBT: ['SETTLED_BANK', 'FAILED_RETRYABLE'],
  FAILED_RETRYABLE: ['QUEUED_DBT', 'DISPUTED'],
  SETTLED_BANK: [],
  DISPUTED: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['RESOLVED'],
  RESOLVED: ['APPROVED', 'QUEUED_DBT'],
});

export const DISPUTE_ALLOWED_TRANSITIONS: Readonly<
  Record<DisputeLifecycleState, ReadonlyArray<DisputeLifecycleState>>
> = Object.freeze({
  DISPUTED: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['RESOLVED'],
  RESOLVED: [],
});

/**
 * Recursively rejects any wallet-related fields on payout or transition payloads.
 * AtithiOps uses direct bank DBT only (`walletBalanceSupported: false`).
 */
export function assertNoWalletFields(payload: unknown, pathPrefix = 'payload'): void {
  if (payload === null || payload === undefined || typeof payload !== 'object') {
    return;
  }
  if (Array.isArray(payload)) {
    payload.forEach((item, index) => assertNoWalletFields(item, `${pathPrefix}[${index}]`));
    return;
  }

  for (const [key, value] of Object.entries(payload)) {
    const normKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normKey === 'walletbalancesupported') {
      if (value !== false) {
        throw new PayoutContractViolationError(
          'WALLET_FORBIDDEN',
          `Worker wallets are prohibited (direct bank DBT only); '${pathPrefix}.${key}' must be false.`
        );
      }
      continue;
    }
    if (FORBIDDEN_WALLET_KEYS.has(normKey) || normKey.includes('wallet')) {
      throw new PayoutContractViolationError(
        'WALLET_FORBIDDEN',
        `Worker wallets are prohibited (direct bank DBT only); forbidden field at '${pathPrefix}.${key}'.`
      );
    }
    if (value && typeof value === 'object') {
      assertNoWalletFields(value, `${pathPrefix}.${key}`);
    }
  }
}

/**
 * Enforces `workerFeePaise === 0n` strictly forever.
 */
export function assertZeroWorkerFee(workerFeePaise: unknown): 0n {
  if (workerFeePaise === undefined || workerFeePaise === null) {
    return 0n;
  }
  if (typeof workerFeePaise === 'bigint') {
    if (workerFeePaise !== 0n) {
      throw new PayoutContractViolationError(
        'NON_ZERO_WORKER_FEE',
        `workerFeePaise must strictly equal 0n forever (received ${workerFeePaise}n).`
      );
    }
    return 0n;
  }
  if (typeof workerFeePaise === 'number') {
    if (!Number.isSafeInteger(workerFeePaise) || workerFeePaise !== 0) {
      throw new PayoutContractViolationError(
        'NON_ZERO_WORKER_FEE',
        `workerFeePaise must strictly equal 0n forever (received ${String(workerFeePaise)}).`
      );
    }
    return 0n;
  }
  if (typeof workerFeePaise === 'string' && /^\d+$/.test(workerFeePaise.trim())) {
    if (BigInt(workerFeePaise.trim()) === 0n) {
      return 0n;
    }
  }
  throw new PayoutContractViolationError(
    'NON_ZERO_WORKER_FEE',
    `workerFeePaise must strictly equal 0n forever (received ${String(workerFeePaise)}).`
  );
}

/**
 * Parses and validates an exact `bigint` paise amount.
 * Rejects floats, NaN, Infinity, negative numbers, booleans, and unsafe JS numbers (> MAX_SAFE_INTEGER).
 */
export function parseStrictPaiseBigInt(
  value: unknown,
  fieldLabel = 'amountPaise',
  options: { readonly allowZero?: boolean } = {}
): bigint {
  const allowZero = options.allowZero ?? false;

  let parsed: bigint;
  if (typeof value === 'bigint') {
    parsed = value;
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new PayoutContractViolationError(
        'INVALID_PAISE_AMOUNT',
        `${fieldLabel} must be a finite integer or bigint (received ${String(value)}).`
      );
    }
    if (!Number.isInteger(value)) {
      throw new PayoutContractViolationError(
        'NON_INTEGER_PAISE',
        `${fieldLabel} must be an exact integer in paise; floating-point amounts are forbidden (received ${value}).`
      );
    }
    if (!Number.isSafeInteger(value)) {
      throw new PayoutContractViolationError(
        'UNSAFE_INTEGER_PAISE',
        `${fieldLabel} exceeds Number.MAX_SAFE_INTEGER; pass an exact bigint instead (received ${value}).`
      );
    }
    parsed = BigInt(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new PayoutContractViolationError(
        'INVALID_PAISE_AMOUNT',
        `${fieldLabel} string must contain an exact integer in paise (received ${JSON.stringify(value)}).`
      );
    }
    parsed = BigInt(trimmed);
  } else {
    throw new PayoutContractViolationError(
      'INVALID_PAISE_AMOUNT',
      `${fieldLabel} must be a bigint or safe integer in paise (received ${typeof value}).`
    );
  }

  if (parsed < 0n) {
    throw new PayoutContractViolationError(
      'NEGATIVE_PAISE_AMOUNT',
      `${fieldLabel} cannot be negative (received ${parsed}n).`
    );
  }

  if (!allowZero && parsed === 0n) {
    throw new PayoutContractViolationError(
      'ZERO_PAISE_AMOUNT',
      `${fieldLabel} must be strictly greater than 0n.`
    );
  }

  return parsed;
}

/**
 * Validates a bank UTR reference strictly (12–22 alphanumeric characters, no spaces/symbols).
 */
export function validateBankUtr(utr: unknown): string {
  if (typeof utr !== 'string' || !STRICT_UTR_REGEX.test(utr)) {
    throw new PayoutContractViolationError(
      'INVALID_UTR_REFERENCE',
      'UTR reference must be an alphanumeric string between 12 and 22 characters with no whitespace or symbols.'
    );
  }
  return utr;
}

export interface CreatePayoutRecordInput {
  readonly payoutId: string;
  readonly workerId: string;
  readonly grossPaise: bigint | number | string;
  readonly workerFeePaise?: 0n | 0;
  readonly payoutRail?: PayoutRail;
  readonly [extra: string]: unknown;
}

export interface PayoutRecord {
  readonly payoutId: string;
  readonly workerId: string;
  readonly payoutRail: PayoutRail;
  readonly walletBalanceSupported: false;
  readonly state: PayoutLifecycleState;
  readonly grossPaise: bigint;
  readonly workerFeePaise: 0n;
  readonly netPayablePaise: bigint;
  readonly settledPaise: bigint;
  readonly utrReference: string | null;
  readonly disputeReason: string | null;
  readonly resolutionNote: string | null;
}

/**
 * Initializes a verified direct-bank DBT payout record in `PENDING_APPROVAL`.
 */
export function createPayoutRecord(input: CreatePayoutRecordInput): PayoutRecord {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PayoutContractViolationError('INVALID_PAYLOAD', 'Payout record input must be an object.');
  }

  assertNoWalletFields(input, 'createPayoutRecord');

  if (typeof input.payoutId !== 'string' || input.payoutId.trim().length === 0) {
    throw new PayoutContractViolationError('INVALID_PAYOUT_ID', 'payoutId must be a non-empty string.');
  }
  if (typeof input.workerId !== 'string' || input.workerId.trim().length === 0) {
    throw new PayoutContractViolationError('INVALID_WORKER_ID', 'workerId must be a non-empty string.');
  }

  const rail = input.payoutRail ?? 'DIRECT_BANK_DBT';
  if (rail !== 'DIRECT_BANK_DBT') {
    throw new PayoutContractViolationError(
      'INVALID_PAYOUT_RAIL',
      `Only DIRECT_BANK_DBT payout rail is permitted (received ${String(rail)}).`
    );
  }

  const workerFeePaise = assertZeroWorkerFee(input.workerFeePaise);
  const grossPaise = parseStrictPaiseBigInt(input.grossPaise, 'grossPaise', { allowZero: false });
  const netPayablePaise = grossPaise - workerFeePaise;

  return Object.freeze({
    payoutId: input.payoutId.trim(),
    workerId: input.workerId.trim(),
    payoutRail: 'DIRECT_BANK_DBT',
    walletBalanceSupported: false,
    state: 'PENDING_APPROVAL',
    grossPaise,
    workerFeePaise: 0n,
    netPayablePaise,
    settledPaise: 0n,
    utrReference: null,
    disputeReason: null,
    resolutionNote: null,
  });
}

export interface PayoutTransitionInput {
  readonly nextState: PayoutLifecycleState;
  readonly utrReference?: unknown;
  readonly settledPaise?: bigint | number | string;
  readonly workerFeePaise?: unknown;
  readonly reason?: string;
  readonly [extra: string]: unknown;
}

/**
 * Transitions a payout record strictly along permitted state-machine edges while
 * preserving `workerFeePaise === 0n`, zero-wallet guarantees, UTR rules on `SETTLED_BANK`,
 * and monotonic `settledPaise` immutability.
 */
export function transitionPayoutState(
  current: PayoutRecord,
  transition: PayoutTransitionInput
): PayoutRecord {
  assertNoWalletFields(current, 'current');
  assertNoWalletFields(transition, 'transition');

  if (!transition || typeof transition !== 'object' || Array.isArray(transition)) {
    throw new PayoutContractViolationError('INVALID_TRANSITION', 'Transition payload must be an object.');
  }

  // Re-verify worker fee invariance on both current state and transition payload
  assertZeroWorkerFee(current.workerFeePaise);
  assertZeroWorkerFee(transition.workerFeePaise);

  if (current.payoutRail !== 'DIRECT_BANK_DBT' || current.walletBalanceSupported !== false) {
    throw new PayoutContractViolationError(
      'WALLET_FORBIDDEN',
      'Payout record must strictly use DIRECT_BANK_DBT with walletBalanceSupported === false.'
    );
  }

  const nextState = transition.nextState;

  // Explicit check if caller attempts to reduce/reverse settledPaise even alongside an edge attempt
  if (transition.settledPaise !== undefined) {
    const candidateSettled = parseStrictPaiseBigInt(transition.settledPaise, 'settledPaise', {
      allowZero: true,
    });
    if (candidateSettled < current.settledPaise) {
      throw new PayoutContractViolationError(
        'SETTLED_PAISE_REVERSAL_FORBIDDEN',
        `Cannot reverse or reduce settledPaise (${candidateSettled}n < existing ${current.settledPaise}n).`
      );
    }
  }

  if (current.state === 'SETTLED_BANK' || current.settledPaise > 0n) {
    throw new PayoutContractViolationError(
      'SETTLED_PAISE_REVERSAL_FORBIDDEN',
      `Cannot transition out of settled state '${current.state}' (settledPaise=${current.settledPaise}n is immutable).`
    );
  }

  const allowed = PAYOUT_ALLOWED_TRANSITIONS[current.state];
  if (!allowed || !allowed.includes(nextState)) {
    throw new PayoutContractViolationError(
      'INVALID_STATE_TRANSITION',
      `Illegal payout state transition: '${current.state}' -> '${String(nextState)}'.`
    );
  }

  if (nextState === 'DISPUTED') {
    const reason = typeof transition.reason === 'string' ? transition.reason.trim() : '';
    if (!reason) {
      throw new PayoutContractViolationError(
        'DISPUTE_REASON_REQUIRED',
        'Transitioning to DISPUTED requires a non-empty reason.'
      );
    }
    return Object.freeze({
      ...current,
      state: 'DISPUTED',
      disputeReason: reason,
    });
  }

  if (nextState === 'RESOLVED') {
    const resolutionNote = typeof transition.reason === 'string' ? transition.reason.trim() : '';
    if (!resolutionNote) {
      throw new PayoutContractViolationError(
        'RESOLUTION_NOTE_REQUIRED',
        'Transitioning to RESOLVED requires a non-empty resolution note.'
      );
    }
    return Object.freeze({
      ...current,
      state: 'RESOLVED',
      resolutionNote,
    });
  }

  if (nextState === 'SETTLED_BANK') {
    const validUtr = validateBankUtr(transition.utrReference);
    const nextSettled =
      transition.settledPaise !== undefined
        ? parseStrictPaiseBigInt(transition.settledPaise, 'settledPaise', { allowZero: false })
        : current.netPayablePaise;

    if (nextSettled !== current.netPayablePaise) {
      throw new PayoutContractViolationError(
        'SETTLED_AMOUNT_MISMATCH',
        `SETTLED_BANK requires settledPaise (${nextSettled}n) to equal exact netPayablePaise (${current.netPayablePaise}n).`
      );
    }

    return Object.freeze({
      ...current,
      state: 'SETTLED_BANK',
      settledPaise: nextSettled,
      utrReference: validUtr,
    });
  }

  if (transition.settledPaise !== undefined) {
    const nonSettledAmount = parseStrictPaiseBigInt(transition.settledPaise, 'settledPaise', {
      allowZero: true,
    });
    if (nonSettledAmount > 0n) {
      throw new PayoutContractViolationError(
        'PREMATURE_SETTLED_AMOUNT',
        `Cannot record non-zero settledPaise when moving to non-settled state '${nextState}'.`
      );
    }
  }

  return Object.freeze({
    ...current,
    state: nextState,
  });
}

export interface DisputeRecord {
  readonly disputeId: string;
  readonly payoutId: string;
  readonly state: DisputeLifecycleState;
  readonly disputedPaise: bigint;
  readonly settledPaiseAtOpen: bigint;
  readonly reason: string;
  readonly resolutionNote: string | null;
}

export function createDisputeRecord(input: {
  readonly disputeId: string;
  readonly payoutId: string;
  readonly disputedPaise: bigint | number | string;
  readonly settledPaiseAtOpen?: bigint | number | string;
  readonly reason: string;
  readonly [extra: string]: unknown;
}): DisputeRecord {
  assertNoWalletFields(input, 'createDisputeRecord');

  if (typeof input.disputeId !== 'string' || !input.disputeId.trim()) {
    throw new PayoutContractViolationError('INVALID_DISPUTE_ID', 'disputeId must be non-empty.');
  }
  if (typeof input.payoutId !== 'string' || !input.payoutId.trim()) {
    throw new PayoutContractViolationError('INVALID_PAYOUT_ID', 'payoutId must be non-empty.');
  }
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason) {
    throw new PayoutContractViolationError('DISPUTE_REASON_REQUIRED', 'Dispute reason is required.');
  }

  const disputedPaise = parseStrictPaiseBigInt(input.disputedPaise, 'disputedPaise', {
    allowZero: false,
  });
  const settledPaiseAtOpen =
    input.settledPaiseAtOpen !== undefined
      ? parseStrictPaiseBigInt(input.settledPaiseAtOpen, 'settledPaiseAtOpen', { allowZero: true })
      : 0n;

  return Object.freeze({
    disputeId: input.disputeId.trim(),
    payoutId: input.payoutId.trim(),
    state: 'DISPUTED',
    disputedPaise,
    settledPaiseAtOpen,
    reason,
    resolutionNote: null,
  });
}

/**
 * Transitions a standalone dispute strictly `DISPUTED -> UNDER_REVIEW -> RESOLVED`.
 */
export function transitionDisputeState(
  current: DisputeRecord,
  nextState: DisputeLifecycleState,
  resolutionNote?: string
): DisputeRecord {
  const allowed = DISPUTE_ALLOWED_TRANSITIONS[current.state];
  if (!allowed || !allowed.includes(nextState)) {
    throw new PayoutContractViolationError(
      'INVALID_DISPUTE_TRANSITION',
      `Illegal dispute state transition: '${current.state}' -> '${String(nextState)}'.`
    );
  }

  if (nextState === 'RESOLVED') {
    const cleanNote = typeof resolutionNote === 'string' ? resolutionNote.trim() : '';
    if (!cleanNote) {
      throw new PayoutContractViolationError(
        'RESOLUTION_NOTE_REQUIRED',
        'Resolving a dispute requires a non-empty resolutionNote.'
      );
    }
    return Object.freeze({
      ...current,
      state: 'RESOLVED',
      resolutionNote: cleanNote,
    });
  }

  return Object.freeze({
    ...current,
    state: nextState,
  });
}
