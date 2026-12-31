/**
 * AtithiOps V4 — Financial ₹0 Worker-Fee & Direct Bank DBT BigInt Invariant
 *
 * Permanent Owner Guarantees (pure isomorphic TypeScript — zero Node/DOM/React deps):
 *   1. `workerFeePaise === 0n` forever — zero platform fee, commission, or deduction charged to workers.
 *   2. ZERO worker wallet balance or stored-value ledger (`NO_WORKER_WALLET`, `walletBalanceSupported: false`).
 *   3. Direct Bank DBT settlement only (`DIRECT_BANK_DBT`, `INR` only).
 *   4. Exact `bigint` paise arithmetic and exact string-based Indian-grouping INR formatting
 *      (zero floating-point rounding drift, even above `Number.MAX_SAFE_INTEGER`).
 */

export const PERMANENT_WORKER_FEE_PAISE = 0n as const;
export const ZERO_WORKER_WALLET_MODEL = 'NO_WORKER_WALLET' as const;
export const DIRECT_BANK_DBT_RAIL = 'DIRECT_BANK_DBT' as const;
export const REQUIRED_WORKER_CURRENCY = 'INR' as const;

export type WorkerZeroFeeViolationCode =
  | 'INVALID_PAYLOAD'
  | 'NEGATIVE_PAISE_AMOUNT'
  | 'NON_INTEGER_PAISE'
  | 'UNSAFE_NUMBER_PAISE'
  | 'INVALID_PAISE_INPUT'
  | 'NON_ZERO_WORKER_FEE'
  | 'FORBIDDEN_WALLET_MODE'
  | 'FORBIDDEN_WALLET_FIELD'
  | 'UNSUPPORTED_SETTLEMENT_RAIL'
  | 'UNSUPPORTED_CURRENCY';

export class WorkerZeroFeeInvariantError extends Error {
  readonly code: WorkerZeroFeeViolationCode;

  constructor(code: WorkerZeroFeeViolationCode, message: string) {
    super(message);
    this.name = 'WorkerZeroFeeInvariantError';
    this.code = code;
  }
}

const FORBIDDEN_WALLET_MODE_RE =
  /\b(?:wallet|wallet_credit|wallet_debit|stored_value|prepaid|worker_ledger|credit_wallet|debit_wallet|cash)\b/i;

const FORBIDDEN_WALLET_FIELD_KEYS = new Set([
  'wallet',
  'walletid',
  'walletmode',
  'walletbalance',
  'walletbalancepaise',
  'walletpaise',
  'walletcreditpaise',
  'walletdebitpaise',
  'workerwallet',
  'workerwalletpaise',
  'workerwalletbalance',
  'storedvalue',
  'storedvaluebalance',
  'ledgerbalancepaise',
]);

const FORBIDDEN_WORKER_FEE_KEYS = new Set([
  'workerfeepaise',
  'feepaise',
  'platformfeepaise',
  'commissionpaise',
  'servicechargepaise',
  'deductionpaise',
  'conveniencefeepaise',
]);

/**
 * Parses an exact integer paise value into `bigint`.
 * Rejects floats, `NaN`, `Infinity`, negatives, booleans, unsafe JS integers, and malformed strings.
 */
export function parseExactPaiseBigInt(
  raw: unknown,
  fieldLabel = 'amountPaise',
  options: { readonly allowZero?: boolean } = {}
): bigint {
  const allowZero = options.allowZero ?? true;
  let parsed: bigint;

  if (typeof raw === 'bigint') {
    parsed = raw;
  } else if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new WorkerZeroFeeInvariantError(
        'INVALID_PAISE_INPUT',
        `${fieldLabel} must be a finite integer or bigint in paise (received ${String(raw)}).`
      );
    }
    if (!Number.isInteger(raw)) {
      throw new WorkerZeroFeeInvariantError(
        'NON_INTEGER_PAISE',
        `${fieldLabel} must be exact integer paise; floating-point numbers are forbidden (received ${raw}).`
      );
    }
    if (!Number.isSafeInteger(raw)) {
      throw new WorkerZeroFeeInvariantError(
        'UNSAFE_NUMBER_PAISE',
        `${fieldLabel} exceeds Number.MAX_SAFE_INTEGER; pass a bigint literal instead.`
      );
    }
    parsed = BigInt(raw);
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new WorkerZeroFeeInvariantError(
        'INVALID_PAISE_INPUT',
        `${fieldLabel} string must represent an exact integer paise value (received ${JSON.stringify(raw)}).`
      );
    }
    parsed = BigInt(trimmed);
  } else {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAISE_INPUT',
      `${fieldLabel} must be a bigint or safe integer in paise (received ${raw === null ? 'null' : typeof raw}).`
    );
  }

  if (parsed < 0n) {
    throw new WorkerZeroFeeInvariantError(
      'NEGATIVE_PAISE_AMOUNT',
      `${fieldLabel} cannot be negative (received ${parsed}n).`
    );
  }

  if (!allowZero && parsed === 0n) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAISE_INPUT',
      `${fieldLabel} must be strictly greater than 0n.`
    );
  }

  return parsed;
}

/**
 * Formats integer `bigint` paise into Indian Rupee notation (`₹12,34,567.89`)
 * strictly using `bigint` quotient/remainder math — zero float division or rounding drift.
 */
export function formatExactInrFromPaiseBigInt(
  paiseRaw: unknown,
  options: { readonly includePaiseDecimals?: boolean } = {}
): string {
  const paise = parseExactPaiseBigInt(paiseRaw, 'paise', { allowZero: true });
  const includeDecimals = options.includePaiseDecimals ?? true;

  const wholeRupees = paise / 100n;
  const remPaise = paise % 100n;

  const rupeeDigits = wholeRupees.toString();
  let groupedRupees: string;
  if (rupeeDigits.length <= 3) {
    groupedRupees = rupeeDigits;
  } else {
    const last3 = rupeeDigits.slice(-3);
    const prefix = rupeeDigits.slice(0, -3);
    const pairs: string[] = [];
    for (let i = prefix.length; i > 0; i -= 2) {
      const start = Math.max(0, i - 2);
      pairs.unshift(prefix.slice(start, i));
    }
    groupedRupees = `${pairs.join(',')},${last3}`;
  }

  if (!includeDecimals && remPaise === 0n) {
    return `₹${groupedRupees}`;
  }
  const paiseStr = remPaise.toString().padStart(2, '0');
  return `₹${groupedRupees}.${paiseStr}`;
}

/**
 * Enforces `INR`-only worker payout currency (rejects USD/EUR/AED/etc.).
 */
export function assertInrCurrency(currency: unknown): 'INR' {
  if (currency === undefined) return REQUIRED_WORKER_CURRENCY;
  if (typeof currency !== 'string') {
    throw new WorkerZeroFeeInvariantError(
      'UNSUPPORTED_CURRENCY',
      `Only INR worker payouts are permitted (received ${String(currency)}).`
    );
  }
  const normalized = currency.trim().toUpperCase();
  if (normalized !== REQUIRED_WORKER_CURRENCY) {
    throw new WorkerZeroFeeInvariantError(
      'UNSUPPORTED_CURRENCY',
      `Cross-currency payout '${normalized || '(empty)'}' rejected; only INR is permitted.`
    );
  }
  return REQUIRED_WORKER_CURRENCY;
}

/**
 * Enforces `workerFeePaise === 0n` forever (throws on 1n, -1n, float, or non-zero fee injection).
 */
export function assertPermanentZeroWorkerFee(
  workerFeePaise: unknown,
  fieldLabel = 'workerFeePaise'
): 0n {
  if (workerFeePaise === undefined) return PERMANENT_WORKER_FEE_PAISE;
  const parsed = parseExactPaiseBigInt(workerFeePaise, fieldLabel, { allowZero: true });
  if (parsed !== 0n) {
    throw new WorkerZeroFeeInvariantError(
      'NON_ZERO_WORKER_FEE',
      `${fieldLabel} must permanently equal 0n (₹0 worker fee invariant violated: received ${parsed}n).`
    );
  }
  return PERMANENT_WORKER_FEE_PAISE;
}

/**
 * Enforces direct bank DBT settlement rail and rejects wallet credit/debit/cash modes.
 */
export function assertDirectBankDbtRail(railOrMode: unknown): 'DIRECT_BANK_DBT' {
  if (railOrMode === undefined) return DIRECT_BANK_DBT_RAIL;
  if (typeof railOrMode !== 'string' || !railOrMode.trim()) {
    throw new WorkerZeroFeeInvariantError(
      'UNSUPPORTED_SETTLEMENT_RAIL',
      `Settlement rail must be '${DIRECT_BANK_DBT_RAIL}'.`
    );
  }
  const normalized = railOrMode.trim().toUpperCase();
  if (FORBIDDEN_WALLET_MODE_RE.test(normalized) || normalized.includes('WALLET')) {
    throw new WorkerZeroFeeInvariantError(
      'FORBIDDEN_WALLET_MODE',
      `Worker wallet / credit / debit / cash mode '${normalized}' is permanently forbidden; use DIRECT_BANK_DBT.`
    );
  }
  if (normalized !== DIRECT_BANK_DBT_RAIL) {
    throw new WorkerZeroFeeInvariantError(
      'UNSUPPORTED_SETTLEMENT_RAIL',
      `Unsupported settlement rail '${normalized}'; only '${DIRECT_BANK_DBT_RAIL}' is permitted.`
    );
  }
  return DIRECT_BANK_DBT_RAIL;
}

/**
 * Recursively rejects wallet fields, wallet credit/debit modes, and non-zero fee keys.
 */
export function assertNoWorkerWalletOrFeeLeak(payload: unknown, pathPrefix = 'payload'): void {
  if (payload === null || payload === undefined || typeof payload !== 'object') {
    return;
  }
  if (Array.isArray(payload)) {
    payload.forEach((item, idx) => assertNoWorkerWalletOrFeeLeak(item, `${pathPrefix}[${idx}]`));
    return;
  }

  for (const [key, val] of Object.entries(payload)) {
    const normKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normKey === 'walletbalancesupported') {
      if (val !== false) {
        throw new WorkerZeroFeeInvariantError(
          'FORBIDDEN_WALLET_FIELD',
          `'${pathPrefix}.${key}' must strictly be false (${ZERO_WORKER_WALLET_MODEL}).`
        );
      }
      continue;
    }
    if (normKey === 'walletmodel') {
      if (val !== ZERO_WORKER_WALLET_MODEL) {
        throw new WorkerZeroFeeInvariantError(
          'FORBIDDEN_WALLET_MODE',
          `'${pathPrefix}.${key}' must strictly equal '${ZERO_WORKER_WALLET_MODEL}'.`
        );
      }
      continue;
    }
    if (FORBIDDEN_WALLET_FIELD_KEYS.has(normKey) || normKey.includes('wallet')) {
      throw new WorkerZeroFeeInvariantError(
        'FORBIDDEN_WALLET_FIELD',
        `Worker wallets are prohibited (${ZERO_WORKER_WALLET_MODEL}); forbidden field '${pathPrefix}.${key}'.`
      );
    }
    if (
      (normKey === 'mode' || normKey === 'payoutmode' || normKey === 'settlementmode' || normKey === 'txtype') &&
      typeof val === 'string' &&
      val.trim()
    ) {
      assertDirectBankDbtRail(val);
    }
    if (FORBIDDEN_WORKER_FEE_KEYS.has(normKey) && val !== undefined) {
      assertPermanentZeroWorkerFee(val, `${pathPrefix}.${key}`);
    }
    if (val && typeof val === 'object') {
      assertNoWorkerWalletOrFeeLeak(val, `${pathPrefix}.${key}`);
    }
  }
}

export interface WorkerShiftEarningsInput {
  readonly shiftId?: string;
  readonly basePayPaise: bigint | number | string;
  readonly overtimePayPaise?: bigint | number | string;
  readonly boosterPayPaise?: bigint | number | string;
  readonly reimbursementPaise?: bigint | number | string;
  readonly workerFeePaise?: 0n | 0 | '0';
  readonly currency?: 'INR' | string;
  readonly settlementRail?: 'DIRECT_BANK_DBT' | string;
  readonly [extra: string]: unknown;
}

export interface WorkerShiftEarningsResult {
  readonly shiftId: string | null;
  readonly currency: 'INR';
  readonly settlementRail: 'DIRECT_BANK_DBT';
  readonly walletModel: 'NO_WORKER_WALLET';
  readonly walletBalanceSupported: false;
  readonly basePayPaise: bigint;
  readonly overtimePayPaise: bigint;
  readonly boosterPayPaise: bigint;
  readonly reimbursementPaise: bigint;
  readonly grossPayPaise: bigint;
  readonly workerFeePaise: 0n;
  readonly netDbtPayablePaise: bigint;
  readonly formattedGrossInr: string;
  readonly formattedWorkerFeeInr: '₹0.00';
  readonly formattedNetInr: string;
}

export interface WorkerShiftEarningsJsonDto {
  readonly shiftId: string | null;
  readonly currency: 'INR';
  readonly settlementRail: 'DIRECT_BANK_DBT';
  readonly walletModel: 'NO_WORKER_WALLET';
  readonly walletBalanceSupported: false;
  readonly basePayPaise: string;
  readonly overtimePayPaise: string;
  readonly boosterPayPaise: string;
  readonly reimbursementPaise: string;
  readonly grossPayPaise: string;
  readonly workerFeePaise: '0';
  readonly netDbtPayablePaise: string;
  readonly formattedGrossInr: string;
  readonly formattedWorkerFeeInr: '₹0.00';
  readonly formattedNetInr: string;
}

/**
 * Formats an exact integer paise value as an unsigned base-10 decimal string
 * safe for JSON transport across IEEE-754 boundaries (`> Number.MAX_SAFE_INTEGER`).
 */
export function paiseToDecimalString(
  paiseRaw: bigint | number | string,
  fieldLabel = 'amountPaise'
): string {
  const parsed = parseExactPaiseBigInt(paiseRaw, fieldLabel, { allowZero: true });
  return parsed.toString(10);
}

function attachNonEnumerableToJson<T extends object, D>(obj: T, serializer: (value: T) => D): T {
  Object.defineProperty(obj, 'toJSON', {
    value: () => serializer(obj),
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return Object.freeze(obj);
}

function buildWorkerShiftEarningsResult(params: {
  shiftId: string | null;
  basePayPaise: bigint;
  overtimePayPaise: bigint;
  boosterPayPaise: bigint;
  reimbursementPaise: bigint;
  grossPayPaise: bigint;
  netDbtPayablePaise: bigint;
}): WorkerShiftEarningsResult {
  const result: WorkerShiftEarningsResult = {
    shiftId: params.shiftId,
    currency: REQUIRED_WORKER_CURRENCY,
    settlementRail: DIRECT_BANK_DBT_RAIL,
    walletModel: ZERO_WORKER_WALLET_MODEL,
    walletBalanceSupported: false,
    basePayPaise: params.basePayPaise,
    overtimePayPaise: params.overtimePayPaise,
    boosterPayPaise: params.boosterPayPaise,
    reimbursementPaise: params.reimbursementPaise,
    grossPayPaise: params.grossPayPaise,
    workerFeePaise: PERMANENT_WORKER_FEE_PAISE,
    netDbtPayablePaise: params.netDbtPayablePaise,
    formattedGrossInr: formatExactInrFromPaiseBigInt(params.grossPayPaise),
    formattedWorkerFeeInr: '₹0.00' as const,
    formattedNetInr: formatExactInrFromPaiseBigInt(params.netDbtPayablePaise),
  };
  return attachNonEnumerableToJson(result, (self) => serializeWorkerEarningsDto(self));
}

/**
 * Pure BigInt calculator for single-shift worker DBT earnings with permanent ₹0 worker fee.
 */
export function computeWorkerShiftEarningsBigInt(
  input: WorkerShiftEarningsInput
): WorkerShiftEarningsResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'Shift earnings input must be a non-null object.'
    );
  }

  assertNoWorkerWalletOrFeeLeak(input, 'shiftEarnings');
  assertInrCurrency(input.currency);
  assertDirectBankDbtRail(input.settlementRail);
  const workerFeePaise = assertPermanentZeroWorkerFee(input.workerFeePaise, 'workerFeePaise');

  const basePayPaise = parseExactPaiseBigInt(input.basePayPaise, 'basePayPaise', { allowZero: true });
  const overtimePayPaise =
    input.overtimePayPaise !== undefined
      ? parseExactPaiseBigInt(input.overtimePayPaise, 'overtimePayPaise', { allowZero: true })
      : 0n;
  const boosterPayPaise =
    input.boosterPayPaise !== undefined
      ? parseExactPaiseBigInt(input.boosterPayPaise, 'boosterPayPaise', { allowZero: true })
      : 0n;
  const reimbursementPaise =
    input.reimbursementPaise !== undefined
      ? parseExactPaiseBigInt(input.reimbursementPaise, 'reimbursementPayPaise', { allowZero: true })
      : 0n;

  const grossPayPaise = basePayPaise + overtimePayPaise + boosterPayPaise + reimbursementPaise;
  const netDbtPayablePaise = grossPayPaise - workerFeePaise;

  const shiftId =
    typeof input.shiftId === 'string' && input.shiftId.trim() ? input.shiftId.trim() : null;

  return buildWorkerShiftEarningsResult({
    shiftId,
    basePayPaise,
    overtimePayPaise,
    boosterPayPaise,
    reimbursementPaise,
    grossPayPaise,
    netDbtPayablePaise,
  });
}

/**
 * Serializes a single-shift worker DBT earnings result or input into a JSON-safe DTO
 * where all BigInt paise fields are encoded as exact base-10 decimal strings.
 */
export function serializeWorkerEarningsDto(
  earningsOrInput: WorkerShiftEarningsResult | WorkerShiftEarningsInput
): WorkerShiftEarningsJsonDto {
  if (!earningsOrInput || typeof earningsOrInput !== 'object' || Array.isArray(earningsOrInput)) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'Shift earnings value must be a non-null object.'
    );
  }

  assertNoWorkerWalletOrFeeLeak(earningsOrInput, 'shiftEarnings');
  assertInrCurrency(earningsOrInput.currency);
  assertDirectBankDbtRail(earningsOrInput.settlementRail);

  const isComputedResult =
    'grossPayPaise' in earningsOrInput || 'netDbtPayablePaise' in earningsOrInput;

  let resolved: WorkerShiftEarningsResult;
  if (isComputedResult) {
    const rec = earningsOrInput as Record<string, unknown>;
    assertPermanentZeroWorkerFee(rec.workerFeePaise, 'workerFeePaise');
    const basePayPaise = parseExactPaiseBigInt(rec.basePayPaise, 'basePayPaise', { allowZero: true });
    const overtimePayPaise =
      rec.overtimePayPaise !== undefined
        ? parseExactPaiseBigInt(rec.overtimePayPaise, 'overtimePayPaise', { allowZero: true })
        : 0n;
    const boosterPayPaise =
      rec.boosterPayPaise !== undefined
        ? parseExactPaiseBigInt(rec.boosterPayPaise, 'boosterPayPaise', { allowZero: true })
        : 0n;
    const reimbursementPaise =
      rec.reimbursementPaise !== undefined
        ? parseExactPaiseBigInt(rec.reimbursementPaise, 'reimbursementPaise', { allowZero: true })
        : 0n;
    const grossPayPaise = parseExactPaiseBigInt(rec.grossPayPaise, 'grossPayPaise', { allowZero: true });
    const netDbtPayablePaise = parseExactPaiseBigInt(rec.netDbtPayablePaise, 'netDbtPayablePaise', {
      allowZero: true,
    });

    const expectedGross = basePayPaise + overtimePayPaise + boosterPayPaise + reimbursementPaise;
    if (grossPayPaise !== expectedGross || netDbtPayablePaise !== grossPayPaise - PERMANENT_WORKER_FEE_PAISE) {
      throw new WorkerZeroFeeInvariantError(
        'INVALID_PAYLOAD',
        'Shift earnings totals are inconsistent with line-item paise components or ₹0 worker fee invariant.'
      );
    }

    const shiftId =
      typeof rec.shiftId === 'string' && rec.shiftId.trim() ? rec.shiftId.trim() : null;

    resolved = buildWorkerShiftEarningsResult({
      shiftId,
      basePayPaise,
      overtimePayPaise,
      boosterPayPaise,
      reimbursementPaise,
      grossPayPaise,
      netDbtPayablePaise,
    });
  } else {
    resolved = computeWorkerShiftEarningsBigInt(earningsOrInput as WorkerShiftEarningsInput);
  }

  return Object.freeze({
    shiftId: resolved.shiftId,
    currency: REQUIRED_WORKER_CURRENCY,
    settlementRail: DIRECT_BANK_DBT_RAIL,
    walletModel: ZERO_WORKER_WALLET_MODEL,
    walletBalanceSupported: false,
    basePayPaise: paiseToDecimalString(resolved.basePayPaise, 'basePayPaise'),
    overtimePayPaise: paiseToDecimalString(resolved.overtimePayPaise, 'overtimePayPaise'),
    boosterPayPaise: paiseToDecimalString(resolved.boosterPayPaise, 'boosterPayPaise'),
    reimbursementPaise: paiseToDecimalString(resolved.reimbursementPaise, 'reimbursementPaise'),
    grossPayPaise: paiseToDecimalString(resolved.grossPayPaise, 'grossPayPaise'),
    workerFeePaise: '0' as const,
    netDbtPayablePaise: paiseToDecimalString(resolved.netDbtPayablePaise, 'netDbtPayablePaise'),
    formattedGrossInr: resolved.formattedGrossInr,
    formattedWorkerFeeInr: '₹0.00' as const,
    formattedNetInr: resolved.formattedNetInr,
  });
}

/**
 * Deserializes a JSON-parsed worker earnings DTO back into an exact `bigint` result,
 * failing closed on tampered worker fees, wallet modes/fields, or unsafe/non-integer values.
 */
export function deserializeWorkerEarningsDto(rawDto: unknown): WorkerShiftEarningsResult {
  if (!rawDto || typeof rawDto !== 'object' || Array.isArray(rawDto)) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'Serialized shift earnings DTO must be a non-null object.'
    );
  }
  const rec = rawDto as Record<string, unknown>;
  assertNoWorkerWalletOrFeeLeak(rec, 'shiftEarningsDto');

  if (rec.currency === undefined || rec.settlementRail === undefined) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'Serialized shift earnings DTO must include currency and settlementRail.'
    );
  }
  assertInrCurrency(rec.currency);
  assertDirectBankDbtRail(rec.settlementRail);

  if (rec.walletModel !== ZERO_WORKER_WALLET_MODEL) {
    throw new WorkerZeroFeeInvariantError(
      'FORBIDDEN_WALLET_MODE',
      `Serialized shift earnings DTO walletModel must equal '${ZERO_WORKER_WALLET_MODEL}'.`
    );
  }
  if (rec.walletBalanceSupported !== false) {
    throw new WorkerZeroFeeInvariantError(
      'FORBIDDEN_WALLET_FIELD',
      'Serialized shift earnings DTO walletBalanceSupported must strictly be false.'
    );
  }
  if (rec.workerFeePaise === undefined) {
    throw new WorkerZeroFeeInvariantError(
      'NON_ZERO_WORKER_FEE',
      'Serialized shift earnings DTO must explicitly carry workerFeePaise="0".'
    );
  }
  assertPermanentZeroWorkerFee(rec.workerFeePaise, 'workerFeePaise');

  const basePayPaise = parseExactPaiseBigInt(rec.basePayPaise, 'basePayPaise', { allowZero: true });
  const overtimePayPaise = parseExactPaiseBigInt(rec.overtimePayPaise, 'overtimePayPaise', { allowZero: true });
  const boosterPayPaise = parseExactPaiseBigInt(rec.boosterPayPaise, 'boosterPayPaise', { allowZero: true });
  const reimbursementPaise = parseExactPaiseBigInt(rec.reimbursementPaise, 'reimbursementPaise', {
    allowZero: true,
  });
  const grossPayPaise = parseExactPaiseBigInt(rec.grossPayPaise, 'grossPayPaise', { allowZero: true });
  const netDbtPayablePaise = parseExactPaiseBigInt(rec.netDbtPayablePaise, 'netDbtPayablePaise', {
    allowZero: true,
  });

  const expectedGross = basePayPaise + overtimePayPaise + boosterPayPaise + reimbursementPaise;
  if (grossPayPaise !== expectedGross || netDbtPayablePaise !== grossPayPaise - PERMANENT_WORKER_FEE_PAISE) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'Deserialized shift earnings DTO totals do not match line items or ₹0 worker fee invariant.'
    );
  }

  const shiftId =
    rec.shiftId === null
      ? null
      : typeof rec.shiftId === 'string' && rec.shiftId.trim()
        ? rec.shiftId.trim()
        : (() => {
            throw new WorkerZeroFeeInvariantError(
              'INVALID_PAYLOAD',
              'Serialized shift earnings DTO shiftId must be a non-empty string or null.'
            );
          })();

  return buildWorkerShiftEarningsResult({
    shiftId,
    basePayPaise,
    overtimePayPaise,
    boosterPayPaise,
    reimbursementPaise,
    grossPayPaise,
    netDbtPayablePaise,
  });
}

export interface WorkerDbtPayoutSummary {
  readonly shiftCount: number;
  readonly currency: 'INR';
  readonly settlementRail: 'DIRECT_BANK_DBT';
  readonly walletModel: 'NO_WORKER_WALLET';
  readonly walletBalanceSupported: false;
  readonly totalGrossPaise: bigint;
  readonly totalWorkerFeePaise: 0n;
  readonly totalNetDbtPayablePaise: bigint;
  readonly formattedTotalGrossInr: string;
  readonly formattedTotalWorkerFeeInr: '₹0.00';
  readonly formattedTotalNetInr: string;
}

export interface WorkerDbtPayoutSummaryJsonDto {
  readonly shiftCount: number;
  readonly currency: 'INR';
  readonly settlementRail: 'DIRECT_BANK_DBT';
  readonly walletModel: 'NO_WORKER_WALLET';
  readonly walletBalanceSupported: false;
  readonly totalGrossPaise: string;
  readonly totalWorkerFeePaise: '0';
  readonly totalNetDbtPayablePaise: string;
  readonly formattedTotalGrossInr: string;
  readonly formattedTotalWorkerFeeInr: '₹0.00';
  readonly formattedTotalNetInr: string;
}

function buildWorkerDbtPayoutSummary(params: {
  shiftCount: number;
  totalGrossPaise: bigint;
  totalNetDbtPayablePaise: bigint;
}): WorkerDbtPayoutSummary {
  const summary: WorkerDbtPayoutSummary = {
    shiftCount: params.shiftCount,
    currency: REQUIRED_WORKER_CURRENCY,
    settlementRail: DIRECT_BANK_DBT_RAIL,
    walletModel: ZERO_WORKER_WALLET_MODEL,
    walletBalanceSupported: false,
    totalGrossPaise: params.totalGrossPaise,
    totalWorkerFeePaise: PERMANENT_WORKER_FEE_PAISE,
    totalNetDbtPayablePaise: params.totalNetDbtPayablePaise,
    formattedTotalGrossInr: formatExactInrFromPaiseBigInt(params.totalGrossPaise),
    formattedTotalWorkerFeeInr: '₹0.00' as const,
    formattedTotalNetInr: formatExactInrFromPaiseBigInt(params.totalNetDbtPayablePaise),
  };
  return attachNonEnumerableToJson(summary, (self) => serializeWorkerDbtPayoutSummaryDto(self));
}

/**
 * Pure BigInt batch aggregator across multiple worker shifts / DBT payouts.
 */
export function summarizeWorkerDbtPayouts(
  shifts: readonly WorkerShiftEarningsInput[]
): WorkerDbtPayoutSummary {
  if (!Array.isArray(shifts)) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'shifts must be an array of WorkerShiftEarningsInput.'
    );
  }

  let totalGrossPaise = 0n;
  let totalNetDbtPayablePaise = 0n;

  for (let i = 0; i < shifts.length; i += 1) {
    const computed = computeWorkerShiftEarningsBigInt(shifts[i]);
    totalGrossPaise += computed.grossPayPaise;
    totalNetDbtPayablePaise += computed.netDbtPayablePaise;
  }

  return buildWorkerDbtPayoutSummary({
    shiftCount: shifts.length,
    totalGrossPaise,
    totalNetDbtPayablePaise,
  });
}

/**
 * Serializes a batch DBT payout summary (or raw shift list) into a JSON-safe DTO
 * using exact decimal strings for all BigInt paise fields.
 */
export function serializeWorkerDbtPayoutSummaryDto(
  summaryOrShifts: WorkerDbtPayoutSummary | readonly WorkerShiftEarningsInput[]
): WorkerDbtPayoutSummaryJsonDto {
  let summary: WorkerDbtPayoutSummary;
  if (Array.isArray(summaryOrShifts)) {
    summary = summarizeWorkerDbtPayouts(summaryOrShifts);
  } else {
    if (!summaryOrShifts || typeof summaryOrShifts !== 'object') {
      throw new WorkerZeroFeeInvariantError(
        'INVALID_PAYLOAD',
        'Payout summary must be a non-null object or shift array.'
      );
    }
    const rec = summaryOrShifts as unknown as Record<string, unknown>;
    assertNoWorkerWalletOrFeeLeak(rec, 'payoutSummary');
    assertInrCurrency(rec.currency);
    assertDirectBankDbtRail(rec.settlementRail);
    assertPermanentZeroWorkerFee(rec.totalWorkerFeePaise, 'totalWorkerFeePaise');

    if (typeof rec.shiftCount !== 'number' || !Number.isSafeInteger(rec.shiftCount) || rec.shiftCount < 0) {
      throw new WorkerZeroFeeInvariantError(
        'INVALID_PAYLOAD',
        'Payout summary shiftCount must be a non-negative safe integer.'
      );
    }

    const totalGrossPaise = parseExactPaiseBigInt(rec.totalGrossPaise, 'totalGrossPaise', { allowZero: true });
    const totalNetDbtPayablePaise = parseExactPaiseBigInt(
      rec.totalNetDbtPayablePaise,
      'totalNetDbtPayablePaise',
      { allowZero: true }
    );
    if (totalNetDbtPayablePaise !== totalGrossPaise - PERMANENT_WORKER_FEE_PAISE) {
      throw new WorkerZeroFeeInvariantError(
        'INVALID_PAYLOAD',
        'Payout summary totalNetDbtPayablePaise must equal totalGrossPaise (₹0 worker fee).'
      );
    }

    summary = buildWorkerDbtPayoutSummary({
      shiftCount: rec.shiftCount,
      totalGrossPaise,
      totalNetDbtPayablePaise,
    });
  }

  return Object.freeze({
    shiftCount: summary.shiftCount,
    currency: REQUIRED_WORKER_CURRENCY,
    settlementRail: DIRECT_BANK_DBT_RAIL,
    walletModel: ZERO_WORKER_WALLET_MODEL,
    walletBalanceSupported: false,
    totalGrossPaise: paiseToDecimalString(summary.totalGrossPaise, 'totalGrossPaise'),
    totalWorkerFeePaise: '0' as const,
    totalNetDbtPayablePaise: paiseToDecimalString(
      summary.totalNetDbtPayablePaise,
      'totalNetDbtPayablePaise'
    ),
    formattedTotalGrossInr: summary.formattedTotalGrossInr,
    formattedTotalWorkerFeeInr: '₹0.00' as const,
    formattedTotalNetInr: summary.formattedTotalNetInr,
  });
}

/**
 * Deserializes a JSON-parsed DBT payout summary DTO back into exact `bigint` fields,
 * failing closed on tampered worker fees, wallet modes/fields, or unsafe integers.
 */
export function deserializeWorkerDbtPayoutSummaryDto(rawDto: unknown): WorkerDbtPayoutSummary {
  if (!rawDto || typeof rawDto !== 'object' || Array.isArray(rawDto)) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'Serialized payout summary DTO must be a non-null object.'
    );
  }
  const rec = rawDto as Record<string, unknown>;
  assertNoWorkerWalletOrFeeLeak(rec, 'payoutSummaryDto');

  if (rec.currency === undefined || rec.settlementRail === undefined) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'Serialized payout summary DTO must include currency and settlementRail.'
    );
  }
  assertInrCurrency(rec.currency);
  assertDirectBankDbtRail(rec.settlementRail);

  if (rec.walletModel !== ZERO_WORKER_WALLET_MODEL) {
    throw new WorkerZeroFeeInvariantError(
      'FORBIDDEN_WALLET_MODE',
      `Serialized payout summary DTO walletModel must equal '${ZERO_WORKER_WALLET_MODEL}'.`
    );
  }
  if (rec.walletBalanceSupported !== false) {
    throw new WorkerZeroFeeInvariantError(
      'FORBIDDEN_WALLET_FIELD',
      'Serialized payout summary DTO walletBalanceSupported must strictly be false.'
    );
  }
  if (rec.totalWorkerFeePaise === undefined) {
    throw new WorkerZeroFeeInvariantError(
      'NON_ZERO_WORKER_FEE',
      'Serialized payout summary DTO must explicitly carry totalWorkerFeePaise="0".'
    );
  }
  assertPermanentZeroWorkerFee(rec.totalWorkerFeePaise, 'totalWorkerFeePaise');

  if (typeof rec.shiftCount !== 'number' || !Number.isSafeInteger(rec.shiftCount) || rec.shiftCount < 0) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'Serialized payout summary DTO shiftCount must be a non-negative safe integer.'
    );
  }

  const totalGrossPaise = parseExactPaiseBigInt(rec.totalGrossPaise, 'totalGrossPaise', { allowZero: true });
  const totalNetDbtPayablePaise = parseExactPaiseBigInt(
    rec.totalNetDbtPayablePaise,
    'totalNetDbtPayablePaise',
    { allowZero: true }
  );
  if (totalNetDbtPayablePaise !== totalGrossPaise - PERMANENT_WORKER_FEE_PAISE) {
    throw new WorkerZeroFeeInvariantError(
      'INVALID_PAYLOAD',
      'Deserialized payout summary DTO totalNetDbtPayablePaise must equal totalGrossPaise.'
    );
  }

  return buildWorkerDbtPayoutSummary({
    shiftCount: rec.shiftCount,
    totalGrossPaise,
    totalNetDbtPayablePaise,
  });
}
