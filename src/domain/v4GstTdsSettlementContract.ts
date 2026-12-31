/**
 * AtithiOps V4 — GST / TDS Settlement & Idempotent Callback Replay Contract
 * (Pure TypeScript · Zero Float Money Math · Zero Worker Wallet · Direct Bank DBT Only)
 *
 * Non-Negotiable Invariants:
 *   1. All monetary values are `bigint` paise (exact above `Number.MAX_SAFE_INTEGER`).
 *   2. Intra-state (CGST + SGST, odd-paisa remainder -> SGST) vs inter-state (IGST)
 *      computed strictly with BigInt half-up rounding.
 *   3. TDS applies ONLY to `AGENCY_CONTRACTOR` invoices on taxable base (excluding GST);
 *      worker payouts NEVER pay platform fees (`workerFeePaise === 0n` forever) and NEVER deduct TDS.
 *   4. NO worker wallet — direct bank DBT rails only (`BANK_DBT_IMPS | BANK_DBT_NEFT | BANK_DBT_UPI_BANK`).
 *   5. Decimal-string wire serialization + tamper-detecting deserialization.
 *   6. Fail-closed idempotent payment callback / UTR replay guard (0 duplicate payouts).
 */

export const DEFAULT_GST_RATE_BPS = 1800n;
export const MAX_GST_RATE_BPS = 2800n;
export const MAX_TDS_RATE_BPS = 3000n;
export const WORKER_FEE_PAISE_INVARIANT = 0n;

const DECIMAL_UINT_RE = /^(?:0|[1-9]\d*)$/;
const GST_STATE_CODE_RE = /^(?:0[1-9]|[12]\d|3[0-8])$/;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const UTR_REF_RE = /^[A-Za-z0-9_-]{6,48}$/;

export type SupplyType = 'INTRA_STATE' | 'INTER_STATE';
export type BeneficiaryPayeeType = 'AGENCY_CONTRACTOR' | 'WORKER_DIRECT_DBT';
export type DirectBankDbtRail = 'BANK_DBT_IMPS' | 'BANK_DBT_NEFT' | 'BANK_DBT_UPI_BANK';
export type TdsSectionCode =
  | 'NONE'
  | '194C_INDIVIDUAL_HUF'
  | '194C_OTHER'
  | '194J_TECH'
  | '194J_PROF';

export const TDS_SECTION_RATE_BPS: Record<TdsSectionCode, bigint> = {
  NONE: 0n,
  '194C_INDIVIDUAL_HUF': 100n, // 1.00%
  '194C_OTHER': 200n, // 2.00%
  '194J_TECH': 200n, // 2.00%
  '194J_PROF': 1000n, // 10.00%
};

const FORBIDDEN_WALLET_RAILS = new Set([
  'WALLET',
  'WORKER_WALLET',
  'INTERNAL_WALLET',
  'PREPAID_WALLET',
  'ESCROW_WALLET',
  'STORED_VALUE',
]);

export class SettlementContractError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SettlementContractError';
    this.code = code;
  }
}

export interface SettlementCalculationInput {
  settlementId: string;
  invoiceId: string;
  payeeId: string;
  payeeType: BeneficiaryPayeeType;
  disbursementRail: string;
  buyerStateCode: string;
  supplierStateCode: string;
  taxableAmountPaise: bigint;
  workerPassThroughWagePaise?: bigint;
  workerFeePaise: bigint;
  gstRateBps?: bigint;
  tdsSection: TdsSectionCode;
  tdsRateBpsOverride?: bigint;
}

export interface BigIntGstTdsSettlement {
  settlementId: string;
  invoiceId: string;
  payeeId: string;
  payeeType: BeneficiaryPayeeType;
  disbursementRail: DirectBankDbtRail;
  settlementMode: 'DIRECT_BANK_DBT_ONLY';
  walletUsed: false;
  buyerStateCode: string;
  supplierStateCode: string;
  supplyType: SupplyType;
  taxableAmountPaise: bigint;
  workerPassThroughWagePaise: bigint;
  workerFeePaise: 0n;
  gstRateBps: bigint;
  totalGstPaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  invoiceGrossTotalPaise: bigint;
  tdsSection: TdsSectionCode;
  tdsRateBps: bigint;
  tdsDeductedPaise: bigint;
  netSettlementPayablePaise: bigint;
}

export interface WireDecimalGstTdsSettlement {
  schemaVersion: '1';
  settlementId: string;
  invoiceId: string;
  payeeId: string;
  payeeType: BeneficiaryPayeeType;
  disbursementRail: DirectBankDbtRail;
  settlementMode: 'DIRECT_BANK_DBT_ONLY';
  walletUsed: false;
  buyerStateCode: string;
  supplierStateCode: string;
  supplyType: SupplyType;
  taxableAmountPaise: string;
  workerPassThroughWagePaise: string;
  workerFeePaise: '0';
  gstRateBps: string;
  totalGstPaise: string;
  cgstPaise: string;
  sgstPaise: string;
  igstPaise: string;
  invoiceGrossTotalPaise: string;
  tdsSection: TdsSectionCode;
  tdsRateBps: string;
  tdsDeductedPaise: string;
  netSettlementPayablePaise: string;
}

function assertSafeIdentifier(raw: string, fieldName: string): string {
  if (typeof raw !== 'string' || !SAFE_ID_RE.test(raw.trim())) {
    throw new SettlementContractError(
      'INVALID_IDENTIFIER',
      `${fieldName} must be 3..64 safe identifier characters.`
    );
  }
  return raw.trim();
}

function assertGstStateCode(raw: string, fieldName: string): string {
  if (typeof raw !== 'string' || !GST_STATE_CODE_RE.test(raw.trim())) {
    throw new SettlementContractError(
      'INVALID_GST_STATE_CODE',
      `${fieldName} must be a valid 2-digit Indian GST state code (01..38).`
    );
  }
  return raw.trim();
}

export function assertDisbursementRail(raw: string): DirectBankDbtRail {
  if (typeof raw !== 'string') {
    throw new SettlementContractError('INVALID_DISBURSEMENT_RAIL', 'disbursementRail must be a string.');
  }
  const normalized = raw.trim().toUpperCase();
  if (FORBIDDEN_WALLET_RAILS.has(normalized) || normalized.includes('WALLET')) {
    throw new SettlementContractError(
      'WALLET_DISBURSEMENT_FORBIDDEN',
      'Worker or beneficiary wallet custody is forbidden — use direct bank DBT rails only.'
    );
  }
  if (
    normalized !== 'BANK_DBT_IMPS' &&
    normalized !== 'BANK_DBT_NEFT' &&
    normalized !== 'BANK_DBT_UPI_BANK'
  ) {
    throw new SettlementContractError(
      'INVALID_DISBURSEMENT_RAIL',
      `Unsupported disbursementRail '${raw}'. Must be BANK_DBT_IMPS, BANK_DBT_NEFT, or BANK_DBT_UPI_BANK.`
    );
  }
  return normalized;
}

function assertNonNegativeBigInt(value: unknown, fieldName: string): bigint {
  if (typeof value !== 'bigint') {
    throw new SettlementContractError(
      'FLOAT_OR_NON_BIGINT_FORBIDDEN',
      `${fieldName} must be strictly bigint paise (number/float inputs are rejected).`
    );
  }
  if (value < 0n) {
    throw new SettlementContractError(
      'NEGATIVE_PAISE_FORBIDDEN',
      `${fieldName} must be non-negative bigint paise.`
    );
  }
  return value;
}

/**
 * Exact BigInt half-up basis-points calculation: `(amount * bps + 5000n) / 10000n`.
 */
export function computeBigIntBpsHalfUp(
  amountPaise: bigint,
  bps: bigint,
  maxBps: bigint = MAX_GST_RATE_BPS
): bigint {
  const safeAmount = assertNonNegativeBigInt(amountPaise, 'amountPaise');
  const safeBps = assertNonNegativeBigInt(bps, 'bps');
  if (safeBps > maxBps) {
    throw new SettlementContractError(
      'BPS_OUT_OF_RANGE',
      `Basis points ${safeBps.toString(10)} exceeds max ${maxBps.toString(10)}.`
    );
  }
  return (safeAmount * safeBps + 5000n) / 10_000n;
}

/**
 * Computes exact GST (intra-state CGST+SGST vs inter-state IGST) + statutory TDS
 * settlement breakdown in pure BigInt paise while enforcing zero worker fees & direct bank DBT.
 */
export function calculateGstTdsSettlement(
  input: SettlementCalculationInput
): BigIntGstTdsSettlement {
  const settlementId = assertSafeIdentifier(input.settlementId, 'settlementId');
  const invoiceId = assertSafeIdentifier(input.invoiceId, 'invoiceId');
  const payeeId = assertSafeIdentifier(input.payeeId, 'payeeId');
  const disbursementRail = assertDisbursementRail(input.disbursementRail);
  const buyerStateCode = assertGstStateCode(input.buyerStateCode, 'buyerStateCode');
  const supplierStateCode = assertGstStateCode(input.supplierStateCode, 'supplierStateCode');

  const taxableAmountPaise = assertNonNegativeBigInt(
    input.taxableAmountPaise,
    'taxableAmountPaise'
  );
  if (taxableAmountPaise === 0n) {
    throw new SettlementContractError(
      'ZERO_TAXABLE_AMOUNT',
      'taxableAmountPaise must be strictly positive (> 0n).'
    );
  }

  const workerFeePaise = assertNonNegativeBigInt(input.workerFeePaise, 'workerFeePaise');
  if (workerFeePaise !== WORKER_FEE_PAISE_INVARIANT) {
    throw new SettlementContractError(
      'ZERO_WORKER_FEE_VIOLATION',
      'workerFeePaise must equal 0n forever.'
    );
  }

  const workerPassThroughWagePaise =
    input.workerPassThroughWagePaise === undefined
      ? 0n
      : assertNonNegativeBigInt(input.workerPassThroughWagePaise, 'workerPassThroughWagePaise');

  if (workerPassThroughWagePaise > taxableAmountPaise) {
    throw new SettlementContractError(
      'INVALID_PASS_THROUGH_WAGE',
      'workerPassThroughWagePaise cannot exceed taxableAmountPaise.'
    );
  }

  const supplyType: SupplyType =
    buyerStateCode === supplierStateCode ? 'INTRA_STATE' : 'INTER_STATE';

  const gstRateBps =
    input.gstRateBps === undefined
      ? input.payeeType === 'WORKER_DIRECT_DBT'
        ? 0n
        : DEFAULT_GST_RATE_BPS
      : assertNonNegativeBigInt(input.gstRateBps, 'gstRateBps');

  if (input.payeeType === 'WORKER_DIRECT_DBT') {
    if (gstRateBps !== 0n) {
      throw new SettlementContractError(
        'WORKER_GST_FORBIDDEN',
        'Direct worker DBT wage disbursement carries 0n GST.'
      );
    }
    if (input.tdsSection !== 'NONE') {
      throw new SettlementContractError(
        'WORKER_TDS_FORBIDDEN',
        'TDS deduction applies to agency/contractor invoices only — NEVER worker wage DBT payouts.'
      );
    }
    if (input.tdsRateBpsOverride !== undefined && input.tdsRateBpsOverride !== 0n) {
      throw new SettlementContractError(
        'WORKER_TDS_FORBIDDEN',
        'TDS override must be 0n for WORKER_DIRECT_DBT.'
      );
    }
  } else if (input.payeeType !== 'AGENCY_CONTRACTOR') {
    throw new SettlementContractError('INVALID_PAYEE_TYPE', `Unknown payeeType: ${String(input.payeeType)}`);
  }

  const totalGstPaise = computeBigIntBpsHalfUp(taxableAmountPaise, gstRateBps, MAX_GST_RATE_BPS);
  const cgstPaise = supplyType === 'INTRA_STATE' ? totalGstPaise / 2n : 0n;
  const sgstPaise = supplyType === 'INTRA_STATE' ? totalGstPaise - cgstPaise : 0n;
  const igstPaise = supplyType === 'INTER_STATE' ? totalGstPaise : 0n;
  const invoiceGrossTotalPaise = taxableAmountPaise + totalGstPaise;

  if (!(input.tdsSection in TDS_SECTION_RATE_BPS)) {
    throw new SettlementContractError('INVALID_TDS_SECTION', `Unsupported tdsSection: ${String(input.tdsSection)}`);
  }
  const canonicalSectionRate = TDS_SECTION_RATE_BPS[input.tdsSection];
  const tdsRateBps =
    input.tdsRateBpsOverride === undefined
      ? canonicalSectionRate
      : assertNonNegativeBigInt(input.tdsRateBpsOverride, 'tdsRateBpsOverride');

  if (tdsRateBps > MAX_TDS_RATE_BPS) {
    throw new SettlementContractError(
      'BPS_OUT_OF_RANGE',
      `tdsRateBps ${tdsRateBps.toString(10)} exceeds max ${MAX_TDS_RATE_BPS.toString(10)}.`
    );
  }
  if (input.tdsSection === 'NONE' && tdsRateBps !== 0n) {
    throw new SettlementContractError(
      'TDS_SECTION_MISMATCH',
      'Non-zero tdsRateBpsOverride requires an explicit statutory TDS section.'
    );
  }

  // Per Indian tax law (CBDT Circular 23/2017), TDS deducts on taxable base excluding GST.
  const tdsDeductedPaise = computeBigIntBpsHalfUp(
    taxableAmountPaise,
    tdsRateBps,
    MAX_TDS_RATE_BPS
  );
  const netSettlementPayablePaise = invoiceGrossTotalPaise - tdsDeductedPaise;

  return {
    settlementId,
    invoiceId,
    payeeId,
    payeeType: input.payeeType,
    disbursementRail,
    settlementMode: 'DIRECT_BANK_DBT_ONLY',
    walletUsed: false,
    buyerStateCode,
    supplierStateCode,
    supplyType,
    taxableAmountPaise,
    workerPassThroughWagePaise,
    workerFeePaise: 0n,
    gstRateBps,
    totalGstPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    invoiceGrossTotalPaise,
    tdsSection: input.tdsSection,
    tdsRateBps,
    tdsDeductedPaise,
    netSettlementPayablePaise,
  };
}

/**
 * Strictly parses a canonical decimal integer string (`"0"` or `"123..."`) into `bigint`.
 * Rejects numbers, floats, scientific notation, whitespace, signs, and leading zeros.
 */
export function parseWireDecimalBigInt(raw: unknown, fieldName: string): bigint {
  if (typeof raw !== 'string') {
    throw new SettlementContractError(
      'WIRE_NON_STRING_PAISE',
      `${fieldName} wire value must be a base-10 decimal string.`
    );
  }
  if (!DECIMAL_UINT_RE.test(raw)) {
    throw new SettlementContractError(
      'WIRE_INVALID_DECIMAL_STRING',
      `${fieldName} '${raw}' is not a canonical non-negative base-10 integer string.`
    );
  }
  return BigInt(raw);
}

/**
 * Serializes BigInt settlement totals as canonical decimal strings safe above `Number.MAX_SAFE_INTEGER`.
 */
export function serializeSettlementToWireJson(
  settlement: BigIntGstTdsSettlement
): WireDecimalGstTdsSettlement {
  if (settlement.workerFeePaise !== 0n) {
    throw new SettlementContractError('ZERO_WORKER_FEE_VIOLATION', 'workerFeePaise must equal 0n.');
  }
  assertDisbursementRail(settlement.disbursementRail);

  return {
    schemaVersion: '1',
    settlementId: settlement.settlementId,
    invoiceId: settlement.invoiceId,
    payeeId: settlement.payeeId,
    payeeType: settlement.payeeType,
    disbursementRail: settlement.disbursementRail,
    settlementMode: 'DIRECT_BANK_DBT_ONLY',
    walletUsed: false,
    buyerStateCode: settlement.buyerStateCode,
    supplierStateCode: settlement.supplierStateCode,
    supplyType: settlement.supplyType,
    taxableAmountPaise: settlement.taxableAmountPaise.toString(10),
    workerPassThroughWagePaise: settlement.workerPassThroughWagePaise.toString(10),
    workerFeePaise: '0',
    gstRateBps: settlement.gstRateBps.toString(10),
    totalGstPaise: settlement.totalGstPaise.toString(10),
    cgstPaise: settlement.cgstPaise.toString(10),
    sgstPaise: settlement.sgstPaise.toString(10),
    igstPaise: settlement.igstPaise.toString(10),
    invoiceGrossTotalPaise: settlement.invoiceGrossTotalPaise.toString(10),
    tdsSection: settlement.tdsSection,
    tdsRateBps: settlement.tdsRateBps.toString(10),
    tdsDeductedPaise: settlement.tdsDeductedPaise.toString(10),
    netSettlementPayablePaise: settlement.netSettlementPayablePaise.toString(10),
  };
}

/**
 * Deserializes decimal-string wire payloads back to BigInt and re-verifies every arithmetic invariant.
 */
export function deserializeSettlementFromWireJson(
  wire: WireDecimalGstTdsSettlement
): BigIntGstTdsSettlement {
  if (!wire || wire.schemaVersion !== '1') {
    throw new SettlementContractError('INVALID_WIRE_SCHEMA', 'Unsupported wire schemaVersion.');
  }
  if (wire.walletUsed !== false || wire.settlementMode !== 'DIRECT_BANK_DBT_ONLY') {
    throw new SettlementContractError(
      'WALLET_DISBURSEMENT_FORBIDDEN',
      'Wire settlement payload violates direct bank DBT invariant.'
    );
  }

  const parsed: BigIntGstTdsSettlement = {
    settlementId: assertSafeIdentifier(wire.settlementId, 'settlementId'),
    invoiceId: assertSafeIdentifier(wire.invoiceId, 'invoiceId'),
    payeeId: assertSafeIdentifier(wire.payeeId, 'payeeId'),
    payeeType: wire.payeeType,
    disbursementRail: assertDisbursementRail(wire.disbursementRail),
    settlementMode: 'DIRECT_BANK_DBT_ONLY',
    walletUsed: false,
    buyerStateCode: assertGstStateCode(wire.buyerStateCode, 'buyerStateCode'),
    supplierStateCode: assertGstStateCode(wire.supplierStateCode, 'supplierStateCode'),
    supplyType: wire.supplyType,
    taxableAmountPaise: parseWireDecimalBigInt(wire.taxableAmountPaise, 'taxableAmountPaise'),
    workerPassThroughWagePaise: parseWireDecimalBigInt(
      wire.workerPassThroughWagePaise,
      'workerPassThroughWagePaise'
    ),
    workerFeePaise: parseWireDecimalBigInt(wire.workerFeePaise, 'workerFeePaise') as 0n,
    gstRateBps: parseWireDecimalBigInt(wire.gstRateBps, 'gstRateBps'),
    totalGstPaise: parseWireDecimalBigInt(wire.totalGstPaise, 'totalGstPaise'),
    cgstPaise: parseWireDecimalBigInt(wire.cgstPaise, 'cgstPaise'),
    sgstPaise: parseWireDecimalBigInt(wire.sgstPaise, 'sgstPaise'),
    igstPaise: parseWireDecimalBigInt(wire.igstPaise, 'igstPaise'),
    invoiceGrossTotalPaise: parseWireDecimalBigInt(
      wire.invoiceGrossTotalPaise,
      'invoiceGrossTotalPaise'
    ),
    tdsSection: wire.tdsSection,
    tdsRateBps: parseWireDecimalBigInt(wire.tdsRateBps, 'tdsRateBps'),
    tdsDeductedPaise: parseWireDecimalBigInt(wire.tdsDeductedPaise, 'tdsDeductedPaise'),
    netSettlementPayablePaise: parseWireDecimalBigInt(
      wire.netSettlementPayablePaise,
      'netSettlementPayablePaise'
    ),
  };

  // Re-run canonical BigInt calculation and reject any single-paisa tampering
  const expected = calculateGstTdsSettlement({
    settlementId: parsed.settlementId,
    invoiceId: parsed.invoiceId,
    payeeId: parsed.payeeId,
    payeeType: parsed.payeeType,
    disbursementRail: parsed.disbursementRail,
    buyerStateCode: parsed.buyerStateCode,
    supplierStateCode: parsed.supplierStateCode,
    taxableAmountPaise: parsed.taxableAmountPaise,
    workerPassThroughWagePaise: parsed.workerPassThroughWagePaise,
    workerFeePaise: parsed.workerFeePaise,
    gstRateBps: parsed.gstRateBps,
    tdsSection: parsed.tdsSection,
    tdsRateBpsOverride: parsed.tdsRateBps,
  });

  if (
    parsed.supplyType !== expected.supplyType ||
    parsed.totalGstPaise !== expected.totalGstPaise ||
    parsed.cgstPaise !== expected.cgstPaise ||
    parsed.sgstPaise !== expected.sgstPaise ||
    parsed.igstPaise !== expected.igstPaise ||
    parsed.invoiceGrossTotalPaise !== expected.invoiceGrossTotalPaise ||
    parsed.tdsDeductedPaise !== expected.tdsDeductedPaise ||
    parsed.netSettlementPayablePaise !== expected.netSettlementPayablePaise
  ) {
    throw new SettlementContractError(
      'SETTLEMENT_TAMPER_DETECTED',
      'Wire settlement totals do not reconcile with authoritative BigInt GST/TDS calculation.'
    );
  }

  return parsed;
}

export type PaymentCallbackEventStatus = 'SETTLED' | 'FAILED';

export interface PaymentCallbackEventInput {
  idempotencyKey: string;
  providerEventId: string;
  utrReference: string;
  settlementId: string;
  payeeType: BeneficiaryPayeeType;
  disbursementRail: string;
  netPayablePaise: bigint;
  tdsDeductedPaise: bigint;
  workerFeePaise: bigint;
  status: PaymentCallbackEventStatus;
}

export interface CallbackReplayRecord {
  idempotencyKey: string;
  providerEventId: string;
  utrReference: string;
  settlementId: string;
  canonicalFingerprint: string;
  payoutDispatched: boolean;
}

export interface CallbackReplayEvaluation {
  outcome: 'ACCEPTED_FIRST_EXECUTION' | 'IDEMPOTENT_REPLAY_IGNORED';
  shouldDispatchPayout: boolean;
  payoutCountDelta: 0 | 1;
  canonicalFingerprint: string;
}

function buildCanonicalCallbackFingerprint(event: PaymentCallbackEventInput): string {
  return [
    event.providerEventId.trim(),
    event.utrReference.trim(),
    event.settlementId.trim(),
    event.payeeType,
    assertDisbursementRail(event.disbursementRail),
    event.netPayablePaise.toString(10),
    event.tdsDeductedPaise.toString(10),
    event.workerFeePaise.toString(10),
    event.status,
  ].join('|');
}

/**
 * Stateful fail-closed guard preventing duplicate payouts on webhook/callback replay
 * or mutated UTR retries.
 */
export class PaymentCallbackReplayGuard {
  private readonly byIdempotencyKey = new Map<string, CallbackReplayRecord>();
  private readonly utrOwnerKey = new Map<string, string>();
  private readonly settlementUtr = new Map<string, string>();

  processCallback(rawEvent: PaymentCallbackEventInput): CallbackReplayEvaluation {
    const idempotencyKey = assertSafeIdentifier(rawEvent.idempotencyKey, 'idempotencyKey');
    const providerEventId = assertSafeIdentifier(rawEvent.providerEventId, 'providerEventId');
    const settlementId = assertSafeIdentifier(rawEvent.settlementId, 'settlementId');

    if (typeof rawEvent.utrReference !== 'string' || !UTR_REF_RE.test(rawEvent.utrReference.trim())) {
      throw new SettlementContractError(
        'INVALID_UTR_REFERENCE',
        'utrReference must be 6..48 alphanumeric/hyphen characters.'
      );
    }
    const utrReference = rawEvent.utrReference.trim();

    const netPayablePaise = assertNonNegativeBigInt(rawEvent.netPayablePaise, 'netPayablePaise');
    if (netPayablePaise === 0n && rawEvent.status === 'SETTLED') {
      throw new SettlementContractError(
        'ZERO_SETTLEMENT_PAYOUT',
        'SETTLED callback requires strictly positive netPayablePaise.'
      );
    }

    const tdsDeductedPaise = assertNonNegativeBigInt(rawEvent.tdsDeductedPaise, 'tdsDeductedPaise');
    const workerFeePaise = assertNonNegativeBigInt(rawEvent.workerFeePaise, 'workerFeePaise');
    if (workerFeePaise !== 0n) {
      throw new SettlementContractError(
        'ZERO_WORKER_FEE_VIOLATION',
        'workerFeePaise must equal 0n forever in settlement callbacks.'
      );
    }
    if (rawEvent.payeeType === 'WORKER_DIRECT_DBT' && tdsDeductedPaise !== 0n) {
      throw new SettlementContractError(
        'WORKER_TDS_FORBIDDEN',
        'WORKER_DIRECT_DBT callback must have tdsDeductedPaise === 0n.'
      );
    }
    if (rawEvent.status !== 'SETTLED' && rawEvent.status !== 'FAILED') {
      throw new SettlementContractError(
        'INVALID_CALLBACK_STATUS',
        `Unsupported callback status: ${String(rawEvent.status)}`
      );
    }

    const canonicalFingerprint = buildCanonicalCallbackFingerprint({
      ...rawEvent,
      idempotencyKey,
      providerEventId,
      utrReference,
      settlementId,
    });

    const existingForKey = this.byIdempotencyKey.get(idempotencyKey);
    if (existingForKey) {
      if (existingForKey.canonicalFingerprint !== canonicalFingerprint) {
        throw new SettlementContractError(
          'CALLBACK_CONFLICT_PAYLOAD_MISMATCH',
          `Conflicting callback payload for idempotencyKey '${idempotencyKey}'.`
        );
      }
      return {
        outcome: 'IDEMPOTENT_REPLAY_IGNORED',
        shouldDispatchPayout: false,
        payoutCountDelta: 0,
        canonicalFingerprint,
      };
    }

    const existingKeyForUtr = this.utrOwnerKey.get(utrReference);
    if (existingKeyForUtr && existingKeyForUtr !== idempotencyKey) {
      throw new SettlementContractError(
        'DUPLICATE_UTR_REPLAY_BLOCKED',
        `UTR '${utrReference}' already processed under key '${existingKeyForUtr}'.`
      );
    }

    const existingUtrForSettlement = this.settlementUtr.get(settlementId);
    if (existingUtrForSettlement && existingUtrForSettlement !== utrReference) {
      throw new SettlementContractError(
        'SETTLEMENT_ALREADY_FINALIZED_WITH_DIFFERENT_UTR',
        `Settlement '${settlementId}' already finalized under UTR '${existingUtrForSettlement}'.`
      );
    }

    const shouldDispatchPayout = rawEvent.status === 'SETTLED';
    this.byIdempotencyKey.set(idempotencyKey, {
      idempotencyKey,
      providerEventId,
      utrReference,
      settlementId,
      canonicalFingerprint,
      payoutDispatched: shouldDispatchPayout,
    });
    this.utrOwnerKey.set(utrReference, idempotencyKey);
    if (shouldDispatchPayout) {
      this.settlementUtr.set(settlementId, utrReference);
    }

    return {
      outcome: 'ACCEPTED_FIRST_EXECUTION',
      shouldDispatchPayout,
      payoutCountDelta: shouldDispatchPayout ? 1 : 0,
      canonicalFingerprint,
    };
  }

  snapshotCount(): number {
    return this.byIdempotencyKey.size;
  }
}
