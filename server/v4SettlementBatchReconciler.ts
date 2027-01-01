/**
 * AtithiOps V4 — Zero-Dependency BigInt-Paise Double-Entry Settlement & UTR Reconciler
 *
 * Security & Financial Conservation Invariants (ZERO `Number()` on money!):
 *   1. Exact BigInt double-entry conservation:
 *        sum(workerDirectDbtPaise) + sum(agencyMarginPaise) + sum(gstPaise) - sum(tdsPaise)
 *          === buyerInvoiceTotalPaise
 *      Fails closed on even `1n` paisa drift (`DOUBLE_ENTRY_CONSERVATION_DRIFT`).
 *   2. Permanent `₹0` worker platform fee (`workerPlatformFeePaise === 0n` / `'0'`) on every line item.
 *   3. Direct bank DBT rail only (`payoutChannel !== 'WALLET'` — hard rejects any wallet payout).
 *   4. Case-insensitive UTR deduplication (`DUPLICATE_UTR`), strict rejection of raw JS `number`
 *      money inputs (`UNSAFE_NUMBER_MONEY`), negative/malformed amounts (`INVALID_PAISE_AMOUNT`),
 *      and lossless BigInt decimal-string serialization for totals `> Number.MAX_SAFE_INTEGER`.
 */

export const ALLOWED_DBT_PAYOUT_CHANNELS = [
  'DIRECT_BANK_DBT',
  'IMPS_DBT',
  'NEFT_DBT',
  'UPI_DBT',
] as const;

export type AllowedDbtPayoutChannel = (typeof ALLOWED_DBT_PAYOUT_CHANNELS)[number];

export type BigIntPaiseInput = bigint | string;

export type SettlementViolationCode =
  | 'INVALID_BATCH_INPUT'
  | 'EMPTY_BATCH'
  | 'INVALID_UTR'
  | 'DUPLICATE_UTR'
  | 'DUPLICATE_LINE_ID'
  | 'UNSAFE_NUMBER_MONEY'
  | 'INVALID_PAISE_AMOUNT'
  | 'WORKER_FEE_INVARIANT_VIOLATION'
  | 'FORBIDDEN_WALLET_CHANNEL'
  | 'INVALID_PAYOUT_CHANNEL'
  | 'DOUBLE_ENTRY_CONSERVATION_DRIFT';

export interface SettlementLineItemInput {
  lineId: string;
  workerId: string;
  utr: string;
  payoutChannel: AllowedDbtPayoutChannel | string;
  workerDirectDbtPaise: BigIntPaiseInput;
  workerPlatformFeePaise: BigIntPaiseInput;
  agencyMarginPaise: BigIntPaiseInput;
  gstPaise: BigIntPaiseInput;
  tdsPaise: BigIntPaiseInput;
}

export interface SettlementBatchInput {
  batchId: string;
  tenantId: string;
  buyerInvoiceTotalPaise: BigIntPaiseInput;
  lineItems: readonly SettlementLineItemInput[];
}

export interface SettlementViolation {
  code: SettlementViolationCode;
  lineId?: string;
  field?: string;
  message: string;
  details?: Record<string, string>;
}

export interface ReconciledSettlementLineDto {
  lineId: string;
  workerId: string;
  normalizedUtr: string;
  payoutChannel: AllowedDbtPayoutChannel;
  workerDirectDbtPaise: string;
  workerPlatformFeePaise: '0';
  agencyMarginPaise: string;
  gstPaise: string;
  tdsPaise: string;
  lineNetContributionPaise: string;
}

export interface SettlementReconciliationTotalsDto {
  lineCount: string;
  workerDirectDbtPaise: string;
  workerPlatformFeePaise: '0';
  agencyMarginPaise: string;
  gstPaise: string;
  tdsPaise: string;
  computedTotalPaise: string;
  buyerInvoiceTotalPaise: string;
  driftPaise: string;
}

export interface SettlementReconciliationResult {
  ok: boolean;
  batchId: string | null;
  tenantId: string | null;
  directDbtOnly: boolean;
  zeroWorkerFeeEnforced: boolean;
  totals: SettlementReconciliationTotalsDto | null;
  lines: ReconciledSettlementLineDto[];
  violations: SettlementViolation[];
}

export class SettlementReconciliationError extends Error {
  readonly code = 'SETTLEMENT_RECONCILIATION_FAILED' as const;
  readonly violations: readonly SettlementViolation[];

  constructor(violations: readonly SettlementViolation[]) {
    const summary = violations.map((v) => v.code).join(', ');
    super(`Settlement batch reconciliation failed: ${summary}`);
    this.name = 'SettlementReconciliationError';
    this.violations = violations;
  }
}

const ALLOWED_CHANNEL_SET = new Set<string>(ALLOWED_DBT_PAYOUT_CHANNELS);
const UNSIGNED_INT_STRING_RE = /^(?:0|[1-9]\d*)$/;
const UTR_FORMAT_RE = /^[A-Z0-9_-]{8,40}$/;
const TOKEN_ID_RE = /^[A-Za-z0-9._:-]{2,128}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

function validateToken(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!TOKEN_ID_RE.test(trimmed) || CONTROL_CHARS_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function parseNonNegativeBigIntPaise(
  raw: unknown,
  field: string,
  lineId: string | undefined,
  violations: SettlementViolation[]
): bigint | null {
  if (typeof raw === 'number') {
    violations.push({
      code: 'UNSAFE_NUMBER_MONEY',
      ...(lineId ? { lineId } : {}),
      field,
      message: `Field "${field}" received raw JS number; BigInt or unsigned decimal integer string required to prevent float drift.`,
    });
    return null;
  }

  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      violations.push({
        code: 'INVALID_PAISE_AMOUNT',
        ...(lineId ? { lineId } : {}),
        field,
        message: `Field "${field}" cannot be negative.`,
        details: { provided: raw.toString(10) },
      });
      return null;
    }
    return raw;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!UNSIGNED_INT_STRING_RE.test(trimmed)) {
      violations.push({
        code: 'INVALID_PAISE_AMOUNT',
        ...(lineId ? { lineId } : {}),
        field,
        message: `Field "${field}" string "${raw}" must match unsigned integer pattern /^(?:0|[1-9]\\d*)$/.`,
      });
      return null;
    }
    return BigInt(trimmed);
  }

  violations.push({
    code: 'INVALID_PAISE_AMOUNT',
    ...(lineId ? { lineId } : {}),
    field,
    message: `Field "${field}" must be bigint or unsigned integer string.`,
  });
  return null;
}

function normalizeAndValidateUtr(
  raw: unknown,
  lineId: string,
  violations: SettlementViolation[]
): string | null {
  if (typeof raw !== 'string' || CONTROL_CHARS_RE.test(raw)) {
    violations.push({
      code: 'INVALID_UTR',
      lineId,
      field: 'utr',
      message: 'UTR must be a non-empty alphanumeric reference string.',
    });
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  if (!UTR_FORMAT_RE.test(normalized)) {
    violations.push({
      code: 'INVALID_UTR',
      lineId,
      field: 'utr',
      message: `UTR "${raw}" must be 8-40 characters matching [A-Z0-9_-].`,
    });
    return null;
  }
  return normalized;
}

/**
 * Reconciles a batch of Direct Bank DBT settlement lines against `buyerInvoiceTotalPaise`
 * using exact BigInt arithmetic (ZERO `Number()` conversions on monetary values).
 */
export function reconcileSettlementBatch(
  batch: SettlementBatchInput
): SettlementReconciliationResult {
  const violations: SettlementViolation[] = [];

  if (!batch || typeof batch !== 'object') {
    return {
      ok: false,
      batchId: null,
      tenantId: null,
      directDbtOnly: false,
      zeroWorkerFeeEnforced: false,
      totals: null,
      lines: [],
      violations: [
        { code: 'INVALID_BATCH_INPUT', message: 'Settlement batch object is required.' },
      ],
    };
  }

  const batchId = validateToken(batch.batchId);
  const tenantId = validateToken(batch.tenantId);

  if (!batchId) {
    violations.push({
      code: 'INVALID_BATCH_INPUT',
      field: 'batchId',
      message: 'batchId must be a valid non-empty identifier.',
    });
  }
  if (!tenantId) {
    violations.push({
      code: 'INVALID_BATCH_INPUT',
      field: 'tenantId',
      message: 'tenantId must be a valid non-empty identifier.',
    });
  }

  const expectedBuyerTotal = parseNonNegativeBigIntPaise(
    batch.buyerInvoiceTotalPaise,
    'buyerInvoiceTotalPaise',
    undefined,
    violations
  );

  if (!Array.isArray(batch.lineItems) || batch.lineItems.length === 0) {
    violations.push({
      code: 'EMPTY_BATCH',
      field: 'lineItems',
      message: 'Settlement batch must contain at least one line item.',
    });
    return {
      ok: false,
      batchId,
      tenantId,
      directDbtOnly: false,
      zeroWorkerFeeEnforced: false,
      totals: null,
      lines: [],
      violations,
    };
  }

  const seenLineIds = new Set<string>();
  const seenUtrs = new Set<string>();
  const reconciledLines: ReconciledSettlementLineDto[] = [];

  let sumWorkerDirectDbt = 0n;
  let sumAgencyMargin = 0n;
  let sumGst = 0n;
  let sumTds = 0n;
  let directDbtOnly = true;
  let zeroWorkerFeeEnforced = true;

  for (let i = 0; i < batch.lineItems.length; i += 1) {
    const item = batch.lineItems[i];
    if (!item || typeof item !== 'object') {
      violations.push({
        code: 'INVALID_BATCH_INPUT',
        field: `lineItems[${i}]`,
        message: `Line item at index ${i} must be an object.`,
      });
      continue;
    }

    const lineId = validateToken(item.lineId) ?? `index:${i}`;
    if (!validateToken(item.lineId)) {
      violations.push({
        code: 'INVALID_BATCH_INPUT',
        lineId,
        field: 'lineId',
        message: `Line item at index ${i} requires a valid lineId.`,
      });
    } else if (seenLineIds.has(lineId)) {
      violations.push({
        code: 'DUPLICATE_LINE_ID',
        lineId,
        field: 'lineId',
        message: `Duplicate lineId "${lineId}" detected in batch.`,
      });
    } else {
      seenLineIds.add(lineId);
    }

    const workerId = validateToken(item.workerId);
    if (!workerId) {
      violations.push({
        code: 'INVALID_BATCH_INPUT',
        lineId,
        field: 'workerId',
        message: `Line "${lineId}" requires a valid workerId.`,
      });
    }

    // Check payout channel (forbid WALLET strictly)
    const rawChannel = typeof item.payoutChannel === 'string' ? item.payoutChannel.trim() : '';
    if (rawChannel.toUpperCase() === 'WALLET' || rawChannel.toUpperCase().includes('WALLET')) {
      directDbtOnly = false;
      violations.push({
        code: 'FORBIDDEN_WALLET_CHANNEL',
        lineId,
        field: 'payoutChannel',
        message: `Payout channel "${rawChannel}" is forbidden: direct bank DBT only (NO worker wallet).`,
      });
    } else if (!ALLOWED_CHANNEL_SET.has(rawChannel)) {
      directDbtOnly = false;
      violations.push({
        code: 'INVALID_PAYOUT_CHANNEL',
        lineId,
        field: 'payoutChannel',
        message: `Invalid payoutChannel "${String(item.payoutChannel)}"; allowed DBT channels: ${ALLOWED_DBT_PAYOUT_CHANNELS.join(', ')}.`,
      });
    }

    // Check UTR format & deduplicate case-insensitively
    const normalizedUtr = normalizeAndValidateUtr(item.utr, lineId, violations);
    if (normalizedUtr) {
      if (seenUtrs.has(normalizedUtr)) {
        violations.push({
          code: 'DUPLICATE_UTR',
          lineId,
          field: 'utr',
          message: `Duplicate UTR "${normalizedUtr}" detected in settlement batch.`,
          details: { utr: normalizedUtr },
        });
      } else {
        seenUtrs.add(normalizedUtr);
      }
    }

    // Parse all money fields via BigInt ONLY
    const workerDbt = parseNonNegativeBigIntPaise(
      item.workerDirectDbtPaise,
      'workerDirectDbtPaise',
      lineId,
      violations
    );
    const workerFee = parseNonNegativeBigIntPaise(
      item.workerPlatformFeePaise,
      'workerPlatformFeePaise',
      lineId,
      violations
    );
    const agencyMargin = parseNonNegativeBigIntPaise(
      item.agencyMarginPaise,
      'agencyMarginPaise',
      lineId,
      violations
    );
    const gst = parseNonNegativeBigIntPaise(item.gstPaise, 'gstPaise', lineId, violations);
    const tds = parseNonNegativeBigIntPaise(item.tdsPaise, 'tdsPaise', lineId, violations);

    if (workerFee !== null && workerFee !== 0n) {
      zeroWorkerFeeEnforced = false;
      violations.push({
        code: 'WORKER_FEE_INVARIANT_VIOLATION',
        lineId,
        field: 'workerPlatformFeePaise',
        message: `Worker fee must be permanently 0n (₹0); received ${workerFee.toString(10)} paise.`,
        details: { providedPaise: workerFee.toString(10) },
      });
    }

    if (
      workerDbt !== null &&
      workerFee !== null &&
      agencyMargin !== null &&
      gst !== null &&
      tds !== null
    ) {
      sumWorkerDirectDbt += workerDbt;
      sumAgencyMargin += agencyMargin;
      sumGst += gst;
      sumTds += tds;

      if (normalizedUtr && workerId && ALLOWED_CHANNEL_SET.has(rawChannel) && workerFee === 0n) {
        const lineContribution = workerDbt + agencyMargin + gst - tds;
        reconciledLines.push({
          lineId,
          workerId,
          normalizedUtr,
          payoutChannel: rawChannel as AllowedDbtPayoutChannel,
          workerDirectDbtPaise: workerDbt.toString(10),
          workerPlatformFeePaise: '0',
          agencyMarginPaise: agencyMargin.toString(10),
          gstPaise: gst.toString(10),
          tdsPaise: tds.toString(10),
          lineNetContributionPaise: lineContribution.toString(10),
        });
      }
    }
  }

  const computedTotal = sumWorkerDirectDbt + sumAgencyMargin + sumGst - sumTds;
  const drift = expectedBuyerTotal !== null ? computedTotal - expectedBuyerTotal : 0n;

  if (expectedBuyerTotal !== null && drift !== 0n) {
    violations.push({
      code: 'DOUBLE_ENTRY_CONSERVATION_DRIFT',
      field: 'buyerInvoiceTotalPaise',
      message: `Double-entry conservation failed: computed ${computedTotal.toString(10)}p vs buyer invoice ${expectedBuyerTotal.toString(10)}p (drift: ${drift.toString(10)}p).`,
      details: {
        computedTotalPaise: computedTotal.toString(10),
        buyerInvoiceTotalPaise: expectedBuyerTotal.toString(10),
        driftPaise: drift.toString(10),
      },
    });
  }

  const totals: SettlementReconciliationTotalsDto | null =
    expectedBuyerTotal !== null
      ? {
          lineCount: BigInt(batch.lineItems.length).toString(10),
          workerDirectDbtPaise: sumWorkerDirectDbt.toString(10),
          workerPlatformFeePaise: '0',
          agencyMarginPaise: sumAgencyMargin.toString(10),
          gstPaise: sumGst.toString(10),
          tdsPaise: sumTds.toString(10),
          computedTotalPaise: computedTotal.toString(10),
          buyerInvoiceTotalPaise: expectedBuyerTotal.toString(10),
          driftPaise: drift.toString(10),
        }
      : null;

  return {
    ok: violations.length === 0,
    batchId,
    tenantId,
    directDbtOnly,
    zeroWorkerFeeEnforced,
    totals,
    lines: violations.length === 0 ? reconciledLines : [],
    violations,
  };
}

export function assertValidSettlementBatch(
  batch: SettlementBatchInput
): SettlementReconciliationResult {
  const result = reconcileSettlementBatch(batch);
  if (!result.ok) {
    throw new SettlementReconciliationError(result.violations);
  }
  return result;
}
