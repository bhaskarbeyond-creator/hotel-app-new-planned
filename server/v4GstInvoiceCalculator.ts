/**
 * AtithiOps V4 — Pan-India BigInt GST & TDS Hospitality Invoice Calculator
 *
 * Security & Precision Invariants:
 *   1. ZERO floating-point or `Number()` arithmetic on monetary values — 100% pure `BigInt` paise.
 *   2. Strict 15-character Indian GSTIN validation (`^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$`)
 *      with two-digit GST state code enforcement (`01..38`).
 *   3. Automatic intra-state (`CGST 9% + SGST 9%`) vs inter-state (`IGST 18%`) supply
 *      determination for SAC `998519` manpower supply invoices.
 *   4. Optional Section `194C` TDS calculation on taxable subtotal (`1%` Individual/HUF,
 *      `2%` Company/Firm) with deterministic half-up BigInt rounding.
 *   5. Unconditional `₹0` worker-fee invariant (`workerFeePaise === 0n` on invoice and every line).
 *   6. Exact reconciliation postconditions verified on every computed invoice:
 *      - `subtotalPaise + cgstPaise + sgstPaise + igstPaise === grossTotalPaise`
 *      - `netPayablePaise === grossTotalPaise - tdsPaise`
 *   7. Zero external dependencies.
 */

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const MANPOWER_SAC_CODE = '998519' as const;
export const WORKER_FEE_PAISE_REQUIRED = 0n as const;

export const GST_TOTAL_BPS = 1800n; // 18.00%
export const CGST_BPS = 900n; // 9.00%
export const SGST_BPS = 900n; // 9.00%
export const IGST_BPS = 1800n; // 18.00%
export const TDS_194C_INDIVIDUAL_HUF_BPS = 100n; // 1.00%
export const TDS_194C_COMPANY_FIRM_BPS = 200n; // 2.00%

export type GstSupplyType = 'INTRA_STATE' | 'INTER_STATE';
export type Tds194cCategory = 'NONE' | '194C_INDIVIDUAL_HUF' | '194C_COMPANY_FIRM';

export class GstCalculatorError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'GstCalculatorError';
    this.code = code;
  }
}

export interface ParsedGstin {
  readonly gstin: string;
  readonly stateCode: string;
  readonly stateNumeric: number;
  readonly pan: string;
  readonly entityCode: string;
  readonly checksumChar: string;
}

export interface ManpowerInvoiceLineInput {
  readonly description: string;
  readonly sacCode?: string;
  readonly headcount?: bigint;
  readonly unitRatePaise: bigint;
  readonly workerFeePaise?: bigint;
}

export interface GstInvoiceCalcInput {
  readonly invoiceNumber: string;
  readonly supplierGstin: string;
  readonly buyerGstin: string;
  readonly placeOfSupplyStateCode?: string;
  readonly tdsCategory?: Tds194cCategory;
  readonly workerFeePaise?: bigint;
  readonly lines: readonly ManpowerInvoiceLineInput[];
}

export interface ComputedInvoiceLine {
  readonly lineNo: number;
  readonly description: string;
  readonly sacCode: typeof MANPOWER_SAC_CODE;
  readonly headcount: bigint;
  readonly unitRatePaise: bigint;
  readonly taxablePaise: bigint;
  readonly workerFeePaise: 0n;
}

export interface GstInvoiceCalcResult {
  readonly invoiceNumber: string;
  readonly sacCode: typeof MANPOWER_SAC_CODE;
  readonly supplier: ParsedGstin;
  readonly buyer: ParsedGstin;
  readonly placeOfSupplyStateCode: string;
  readonly supplyType: GstSupplyType;
  readonly tdsCategory: Tds194cCategory;
  readonly workerFeePaise: 0n;
  readonly lines: readonly ComputedInvoiceLine[];
  readonly subtotalPaise: bigint;
  readonly cgstBps: bigint;
  readonly sgstBps: bigint;
  readonly igstBps: bigint;
  readonly cgstPaise: bigint;
  readonly sgstPaise: bigint;
  readonly igstPaise: bigint;
  readonly totalGstPaise: bigint;
  readonly grossTotalPaise: bigint;
  readonly tdsBps: bigint;
  readonly tdsPaise: bigint;
  readonly netPayablePaise: bigint;
}

export interface SerializedGstInvoice {
  readonly invoiceNumber: string;
  readonly sacCode: typeof MANPOWER_SAC_CODE;
  readonly supplierGstin: string;
  readonly buyerGstin: string;
  readonly supplierStateCode: string;
  readonly buyerStateCode: string;
  readonly placeOfSupplyStateCode: string;
  readonly supplyType: GstSupplyType;
  readonly tdsCategory: Tds194cCategory;
  readonly workerFeePaise: '0';
  readonly subtotalPaise: string;
  readonly cgstPaise: string;
  readonly sgstPaise: string;
  readonly igstPaise: string;
  readonly totalGstPaise: string;
  readonly grossTotalPaise: string;
  readonly tdsPaise: string;
  readonly netPayablePaise: string;
  readonly lines: ReadonlyArray<{
    readonly lineNo: number;
    readonly description: string;
    readonly sacCode: typeof MANPOWER_SAC_CODE;
    readonly headcount: string;
    readonly unitRatePaise: string;
    readonly taxablePaise: string;
    readonly workerFeePaise: '0';
  }>;
}

const DIGITS_2_REGEX = /^[0-9]{2}$/;

function assertStateCode01To38(raw: string, field: string): string {
  if (typeof raw !== 'string' || !DIGITS_2_REGEX.test(raw)) {
    throw new GstCalculatorError('INVALID_STATE_CODE', `${field} must be a 2-digit GST state code`);
  }
  const hi = raw.charCodeAt(0) - 48;
  const lo = raw.charCodeAt(1) - 48;
  const code = hi * 10 + lo;
  if (code < 1 || code > 38) {
    throw new GstCalculatorError(
      'INVALID_STATE_CODE',
      `${field} state code ${raw} is outside supported Pan-India range 01..38`
    );
  }
  return raw;
}

function assertPositiveBigInt(value: unknown, field: string): bigint {
  if (typeof value !== 'bigint') {
    throw new GstCalculatorError('INVALID_BIGINT_MONEY', `${field} must be a BigInt`);
  }
  if (value <= 0n) {
    throw new GstCalculatorError('INVALID_AMOUNT', `${field} must be strictly positive (> 0n)`);
  }
  return value;
}

function assertZeroWorkerFee(value: unknown, field: string): 0n {
  if (value === undefined) return WORKER_FEE_PAISE_REQUIRED;
  if (typeof value !== 'bigint') {
    throw new GstCalculatorError('INVALID_WORKER_FEE', `${field} must be 0n`);
  }
  if (value !== 0n) {
    throw new GstCalculatorError(
      'NON_ZERO_WORKER_FEE',
      `${field} violates ₹0 permanent worker fee guarantee`
    );
  }
  return 0n;
}

/**
 * Pure BigInt half-up basis-points calculation: `roundHalfUp(amountPaise * bps / 10000)`.
 * Zero floating-point operations.
 */
export function computeBigIntBpsHalfUp(amountPaise: bigint, bps: bigint): bigint {
  if (typeof amountPaise !== 'bigint' || typeof bps !== 'bigint') {
    throw new GstCalculatorError('INVALID_BIGINT_MONEY', 'amountPaise and bps must be BigInt');
  }
  if (amountPaise < 0n || bps < 0n) {
    throw new GstCalculatorError('INVALID_AMOUNT', 'amountPaise and bps must be non-negative');
  }
  return (amountPaise * bps + 5_000n) / 10_000n;
}

export function parseAndValidateGstin(rawGstin: string, label = 'gstin'): ParsedGstin {
  if (typeof rawGstin !== 'string') {
    throw new GstCalculatorError('INVALID_GSTIN', `${label} must be a 15-character string`);
  }
  if (!GSTIN_REGEX.test(rawGstin)) {
    throw new GstCalculatorError('INVALID_GSTIN', `${label} failed 15-char Indian GSTIN format check`);
  }
  const stateCode = assertStateCode01To38(rawGstin.slice(0, 2), label);
  const hi = stateCode.charCodeAt(0) - 48;
  const lo = stateCode.charCodeAt(1) - 48;
  return {
    gstin: rawGstin,
    stateCode,
    stateNumeric: hi * 10 + lo,
    pan: rawGstin.slice(2, 12),
    entityCode: rawGstin[12],
    checksumChar: rawGstin[14],
  };
}

export function determineSupplyType(
  supplierStateCode: string,
  buyerOrPosStateCode: string
): GstSupplyType {
  const s = assertStateCode01To38(supplierStateCode, 'supplierStateCode');
  const b = assertStateCode01To38(buyerOrPosStateCode, 'buyerStateCode');
  return s === b ? 'INTRA_STATE' : 'INTER_STATE';
}

function getTdsBps(category: Tds194cCategory): bigint {
  switch (category) {
    case 'NONE':
      return 0n;
    case '194C_INDIVIDUAL_HUF':
      return TDS_194C_INDIVIDUAL_HUF_BPS;
    case '194C_COMPANY_FIRM':
      return TDS_194C_COMPANY_FIRM_BPS;
  }
}

export function calculateGstInvoice(input: GstInvoiceCalcInput): GstInvoiceCalcResult {
  if (!input || typeof input !== 'object') {
    throw new GstCalculatorError('INVALID_INPUT', 'Invoice calculation input must be an object');
  }
  if (typeof input.invoiceNumber !== 'string' || input.invoiceNumber.trim().length === 0) {
    throw new GstCalculatorError('INVALID_INVOICE_NUMBER', 'invoiceNumber is required');
  }
  if (input.invoiceNumber.trim().length > 16) {
    throw new GstCalculatorError(
      'INVALID_INVOICE_NUMBER',
      'GST Rule 46 invoiceNumber must not exceed 16 characters'
    );
  }

  assertZeroWorkerFee(input.workerFeePaise, 'invoice.workerFeePaise');

  const supplier = parseAndValidateGstin(input.supplierGstin, 'supplierGstin');
  const buyer = parseAndValidateGstin(input.buyerGstin, 'buyerGstin');
  const placeOfSupplyStateCode =
    input.placeOfSupplyStateCode === undefined
      ? buyer.stateCode
      : assertStateCode01To38(input.placeOfSupplyStateCode, 'placeOfSupplyStateCode');

  const tdsCategory: Tds194cCategory = input.tdsCategory ?? 'NONE';
  if (
    tdsCategory !== 'NONE' &&
    tdsCategory !== '194C_INDIVIDUAL_HUF' &&
    tdsCategory !== '194C_COMPANY_FIRM'
  ) {
    throw new GstCalculatorError('INVALID_TDS_CATEGORY', `Unsupported TDS category: ${String(tdsCategory)}`);
  }

  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new GstCalculatorError('EMPTY_INVOICE_LINES', 'At least one manpower line item is required');
  }

  const computedLines: ComputedInvoiceLine[] = [];
  let subtotalPaise = 0n;

  for (let i = 0; i < input.lines.length; i += 1) {
    const rawLine = input.lines[i];
    if (!rawLine || typeof rawLine !== 'object') {
      throw new GstCalculatorError('INVALID_LINE', `Line ${i + 1} must be an object`);
    }
    if (typeof rawLine.description !== 'string' || rawLine.description.trim().length === 0) {
      throw new GstCalculatorError('INVALID_LINE', `Line ${i + 1} description is required`);
    }
    const sac = rawLine.sacCode ?? MANPOWER_SAC_CODE;
    if (sac !== MANPOWER_SAC_CODE) {
      throw new GstCalculatorError(
        'INVALID_SAC_CODE',
        `Line ${i + 1} SAC code must be ${MANPOWER_SAC_CODE} (manpower supply)`
      );
    }

    assertZeroWorkerFee(rawLine.workerFeePaise, `lines[${i}].workerFeePaise`);

    const headcount =
      rawLine.headcount === undefined
        ? 1n
        : assertPositiveBigInt(rawLine.headcount, `lines[${i}].headcount`);
    const unitRatePaise = assertPositiveBigInt(rawLine.unitRatePaise, `lines[${i}].unitRatePaise`);
    const taxablePaise = headcount * unitRatePaise;

    subtotalPaise += taxablePaise;
    computedLines.push({
      lineNo: i + 1,
      description: rawLine.description.trim(),
      sacCode: MANPOWER_SAC_CODE,
      headcount,
      unitRatePaise,
      taxablePaise,
      workerFeePaise: 0n,
    });
  }

  const supplyType = determineSupplyType(supplier.stateCode, placeOfSupplyStateCode);
  const totalGstPaise = computeBigIntBpsHalfUp(subtotalPaise, GST_TOTAL_BPS);

  let cgstBps = 0n;
  let sgstBps = 0n;
  let igstBps = 0n;
  let cgstPaise = 0n;
  let sgstPaise = 0n;
  let igstPaise = 0n;

  if (supplyType === 'INTRA_STATE') {
    cgstBps = CGST_BPS;
    sgstBps = SGST_BPS;
    // Split totalGstPaise deterministically so cgstPaise + sgstPaise === totalGstPaise on odd paise
    cgstPaise = totalGstPaise / 2n;
    sgstPaise = totalGstPaise - cgstPaise;
  } else {
    igstBps = IGST_BPS;
    igstPaise = totalGstPaise;
  }

  const grossTotalPaise = subtotalPaise + cgstPaise + sgstPaise + igstPaise;
  const tdsBps = getTdsBps(tdsCategory);
  const tdsPaise = computeBigIntBpsHalfUp(subtotalPaise, tdsBps);
  const netPayablePaise = grossTotalPaise - tdsPaise;

  // Fail-closed reconciliation assertions
  if (cgstPaise + sgstPaise + igstPaise !== totalGstPaise) {
    throw new GstCalculatorError('RECONCILIATION_ERROR', 'Tax component sum mismatch');
  }
  if (subtotalPaise + cgstPaise + sgstPaise + igstPaise !== grossTotalPaise) {
    throw new GstCalculatorError('RECONCILIATION_ERROR', 'Gross total reconciliation mismatch');
  }
  if (netPayablePaise !== grossTotalPaise - tdsPaise) {
    throw new GstCalculatorError('RECONCILIATION_ERROR', 'Net payable reconciliation mismatch');
  }

  return {
    invoiceNumber: input.invoiceNumber.trim(),
    sacCode: MANPOWER_SAC_CODE,
    supplier,
    buyer,
    placeOfSupplyStateCode,
    supplyType,
    tdsCategory,
    workerFeePaise: 0n,
    lines: computedLines,
    subtotalPaise,
    cgstBps,
    sgstBps,
    igstBps,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalGstPaise,
    grossTotalPaise,
    tdsBps,
    tdsPaise,
    netPayablePaise,
  };
}

export function serializeGstInvoice(result: GstInvoiceCalcResult): SerializedGstInvoice {
  return {
    invoiceNumber: result.invoiceNumber,
    sacCode: result.sacCode,
    supplierGstin: result.supplier.gstin,
    buyerGstin: result.buyer.gstin,
    supplierStateCode: result.supplier.stateCode,
    buyerStateCode: result.buyer.stateCode,
    placeOfSupplyStateCode: result.placeOfSupplyStateCode,
    supplyType: result.supplyType,
    tdsCategory: result.tdsCategory,
    workerFeePaise: '0',
    subtotalPaise: result.subtotalPaise.toString(10),
    cgstPaise: result.cgstPaise.toString(10),
    sgstPaise: result.sgstPaise.toString(10),
    igstPaise: result.igstPaise.toString(10),
    totalGstPaise: result.totalGstPaise.toString(10),
    grossTotalPaise: result.grossTotalPaise.toString(10),
    tdsPaise: result.tdsPaise.toString(10),
    netPayablePaise: result.netPayablePaise.toString(10),
    lines: result.lines.map((line) => ({
      lineNo: line.lineNo,
      description: line.description,
      sacCode: line.sacCode,
      headcount: line.headcount.toString(10),
      unitRatePaise: line.unitRatePaise.toString(10),
      taxablePaise: line.taxablePaise.toString(10),
      workerFeePaise: '0',
    })),
  };
}
