import crypto from 'node:crypto';
import { computeGstinMod36CheckDigit } from './v4MultiCityTaxZoneResolver';

/**
 * AtithiOps V4 Deterministic Statutory Return Formatters & Validators
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Monetary math uses `bigint` paise ONLY (never JS `number` / IEEE-754 floats).
 *   - Rs. 0 worker fee (`workerFeePaise: 0n`) forever; no worker wallet deduction.
 *   - Zero raw UAN/Aadhaar/ESIC IP exposure in thrown error messages (masked last-4 only).
 *   - Fail-closed validation: never fabricates missing TRRN, GSTIN, UAN, or ESIC IP numbers.
 */

export type StatutoryValidationCode =
  | 'MISSING_REQUIRED_FIELD'
  | 'INVALID_GSTIN'
  | 'INVALID_POS_CODE'
  | 'TAX_MODE_MISMATCH'
  | 'PAISE_RECONCILIATION_MISMATCH'
  | 'NEGATIVE_OR_INVALID_PAISE'
  | 'FLOAT_FORBIDDEN'
  | 'WORKER_FEE_FORBIDDEN'
  | 'INVALID_UAN'
  | 'INVALID_ESIC_IP_NUMBER'
  | 'WAGE_CAP_EXCEEDED'
  | 'CONTRIBUTION_MISMATCH'
  | 'INVALID_WAGE_DAYS'
  | 'DELIMITER_INJECTION';

export class StatutoryFormatError extends Error {
  readonly code: StatutoryValidationCode;
  readonly field: string;
  readonly maskedRef?: string;

  constructor(
    code: StatutoryValidationCode,
    field: string,
    message: string,
    maskedRef?: string
  ) {
    super(message);
    this.name = 'StatutoryFormatError';
    this.code = code;
    this.field = field;
    if (maskedRef !== undefined) {
      this.maskedRef = maskedRef;
    }
  }
}

export const GSTIN_REGEX =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const POS_STATE_CODE_REGEX = /^(0[1-9]|[12][0-9]|3[0-8])$/;
export const INVOICE_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const INVOICE_NUMBER_REGEX = /^[A-Za-z0-9/-]{1,16}$/;
export const UAN_REGEX = /^\d{12}$/;
export const ESIC_IP_REGEX = /^\d{10}$/;

export const EPS_WAGE_CAP_RUPEES = 15_000n;
export const EPS_WAGE_CAP_PAISE = 1_500_000n;
export const EPS_MAX_CONTRIB_RUPEES = 1_250n;

const FORMULA_LEADING_CHARS = new Set(['=', '+', '-', '@', '\t', '\r']);

export function maskLast4(raw: string): string {
  const digits = raw.trim();
  if (!digits) return '****';
  if (digits.length <= 4) return '*'.repeat(digits.length);
  return `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}

export function requireBigIntPaise(
  value: unknown,
  field: string,
  options?: { allowZero?: boolean }
): bigint {
  if (typeof value === 'number') {
    throw new StatutoryFormatError(
      'FLOAT_FORBIDDEN',
      field,
      `Field "${field}" must be bigint paise; JS number/float is forbidden.`
    );
  }
  if (typeof value !== 'bigint') {
    throw new StatutoryFormatError(
      'NEGATIVE_OR_INVALID_PAISE',
      field,
      `Field "${field}" must be a non-negative bigint paise amount.`
    );
  }
  const allowZero = options?.allowZero ?? true;
  if (value < 0n || (!allowZero && value === 0n)) {
    throw new StatutoryFormatError(
      'NEGATIVE_OR_INVALID_PAISE',
      field,
      `Field "${field}" must be ${allowZero ? '>= 0n' : '> 0n'} paise.`
    );
  }
  return value;
}

export function assertZeroWorkerFee(
  workerFeePaise: unknown,
  field = 'workerFeePaise'
): void {
  if (workerFeePaise === undefined) return;
  const fee = requireBigIntPaise(workerFeePaise, field, { allowZero: true });
  if (fee !== 0n) {
    throw new StatutoryFormatError(
      'WORKER_FEE_FORBIDDEN',
      field,
      'Worker fee must remain exactly 0n paise.'
    );
  }
}

export function neutralizeFormulaCell(raw: string): string {
  const cleaned = raw.replace(/\u0000/g, '').replace(/[\r\n]+/g, ' ');
  if (cleaned.length === 0) return '';
  if (FORMULA_LEADING_CHARS.has(cleaned[0])) {
    return `'${cleaned}`;
  }
  return cleaned;
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StatutoryFormatError(
      'MISSING_REQUIRED_FIELD',
      field,
      `Missing required field "${field}".`
    );
  }
  return value.trim();
}

function paiseToWholeRupeesHalfUp(paise: bigint): bigint {
  return (paise + 50n) / 100n;
}

function ceilDivBigInt(numerator: bigint, denominator: bigint): bigint {
  if (numerator === 0n) return 0n;
  return (numerator + denominator - 1n) / denominator;
}

// ---------------------------------------------------------------------------
// 1. GSTR-1 B2B Formatter & Exact BigInt Paise Reconciler
// ---------------------------------------------------------------------------

export interface Gstr1LineInput {
  readonly hsnSac: string;
  readonly taxableValuePaise: bigint;
  readonly cgstPaise: bigint;
  readonly sgstPaise: bigint;
  readonly igstPaise: bigint;
  readonly cessPaise?: bigint;
}

export interface Gstr1InvoiceInput {
  readonly supplierGstin: string;
  readonly recipientGstin: string;
  readonly invoiceNumber: string;
  readonly invoiceDate: string;
  readonly placeOfSupplyStateCode: string;
  readonly totalPaise: bigint;
  readonly totalTaxablePaise?: bigint;
  readonly totalTaxPaise?: bigint;
  readonly workerFeePaise?: bigint;
  readonly lines: readonly Gstr1LineInput[];
}

export interface Gstr1FormattedRow {
  readonly supplierGstin: string;
  readonly recipientGstin: string;
  readonly invoiceNumber: string;
  readonly invoiceDate: string;
  readonly placeOfSupplyStateCode: string;
  readonly supplyMode: 'INTRA_STATE' | 'INTER_STATE';
  readonly taxableValuePaise: bigint;
  readonly cgstPaise: bigint;
  readonly sgstPaise: bigint;
  readonly igstPaise: bigint;
  readonly cessPaise: bigint;
  readonly totalPaise: bigint;
}

export interface Gstr1B2bBatchResult {
  readonly rows: readonly Gstr1FormattedRow[];
  readonly summary: {
    readonly invoiceCount: number;
    readonly totalTaxablePaise: bigint;
    readonly totalCgstPaise: bigint;
    readonly totalSgstPaise: bigint;
    readonly totalIgstPaise: bigint;
    readonly totalCessPaise: bigint;
    readonly totalInvoicePaise: bigint;
    readonly checksumSha256: string;
  };
}

/**
 * Strict calendar check for YYYY-MM-DD. The shape regex alone accepted impossible
 * dates such as 2027-02-31 and 2027-13-01, which would be filed on GSTR-1 / ESIC.
 */
function isRealCalendarDate(raw: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function validateGstin(raw: unknown, field: string): string {
  const val = requireNonEmptyString(raw, field).toUpperCase();
  // Syntax AND the official GSTN mod-36 check character. Syntax alone accepted
  // GSTINs that GSTN would reject outright.
  const checkOk =
    GSTIN_REGEX.test(val) &&
    computeGstinMod36CheckDigit(val.slice(0, 14)) === val[14];
  if (!checkOk || !POS_STATE_CODE_REGEX.test(val.slice(0, 2))) {
    throw new StatutoryFormatError(
      'INVALID_GSTIN',
      field,
      `Invalid 15-character GSTIN in "${field}" (last 4: ${maskLast4(val)}).`,
      maskLast4(val)
    );
  }
  return val;
}

export function formatGstr1B2bRows(
  invoices: readonly Gstr1InvoiceInput[]
): Gstr1B2bBatchResult {
  if (!Array.isArray(invoices) || invoices.length === 0) {
    throw new StatutoryFormatError(
      'MISSING_REQUIRED_FIELD',
      'invoices',
      'At least one GSTR-1 B2B invoice is required.'
    );
  }

  const rows: Gstr1FormattedRow[] = [];
  let grandTaxable = 0n;
  let grandCgst = 0n;
  let grandSgst = 0n;
  let grandIgst = 0n;
  let grandCess = 0n;
  let grandTotal = 0n;

  for (let i = 0; i < invoices.length; i += 1) {
    const inv = invoices[i];
    const prefix = `invoices[${i}]`;
    assertZeroWorkerFee(inv.workerFeePaise, `${prefix}.workerFeePaise`);

    const supplierGstin = validateGstin(inv.supplierGstin, `${prefix}.supplierGstin`);
    const recipientGstin = validateGstin(inv.recipientGstin, `${prefix}.recipientGstin`);
    const invoiceNumber = neutralizeFormulaCell(
      requireNonEmptyString(inv.invoiceNumber, `${prefix}.invoiceNumber`)
    );
    if (!INVOICE_NUMBER_REGEX.test(invoiceNumber)) {
      throw new StatutoryFormatError(
        'MISSING_REQUIRED_FIELD',
        `${prefix}.invoiceNumber`,
        `Invalid Rule 46 invoiceNumber in "${prefix}".`
      );
    }
    const invoiceDate = requireNonEmptyString(inv.invoiceDate, `${prefix}.invoiceDate`);
    if (!INVOICE_DATE_REGEX.test(invoiceDate) || !isRealCalendarDate(invoiceDate)) {
      throw new StatutoryFormatError(
        'MISSING_REQUIRED_FIELD',
        `${prefix}.invoiceDate`,
        `invoiceDate must be YYYY-MM-DD in "${prefix}".`
      );
    }

    const pos = requireNonEmptyString(
      inv.placeOfSupplyStateCode,
      `${prefix}.placeOfSupplyStateCode`
    );
    if (!POS_STATE_CODE_REGEX.test(pos)) {
      throw new StatutoryFormatError(
        'INVALID_POS_CODE',
        `${prefix}.placeOfSupplyStateCode`,
        `Place of supply state code must be 01..38 in "${prefix}".`
      );
    }

    if (!Array.isArray(inv.lines) || inv.lines.length === 0) {
      throw new StatutoryFormatError(
        'MISSING_REQUIRED_FIELD',
        `${prefix}.lines`,
        `Invoice "${prefix}" requires at least one line item.`
      );
    }

    const declaredTotal = requireBigIntPaise(inv.totalPaise, `${prefix}.totalPaise`, {
      allowZero: false,
    });
    const supplierState = supplierGstin.slice(0, 2);
    const isIntra = supplierState === pos;

    let sumTaxable = 0n;
    let sumCgst = 0n;
    let sumSgst = 0n;
    let sumIgst = 0n;
    let sumCess = 0n;

    for (let j = 0; j < inv.lines.length; j += 1) {
      const line = inv.lines[j];
      const lp = `${prefix}.lines[${j}]`;
      requireNonEmptyString(line.hsnSac, `${lp}.hsnSac`);

      const taxable = requireBigIntPaise(line.taxableValuePaise, `${lp}.taxableValuePaise`);
      const cgst = requireBigIntPaise(line.cgstPaise, `${lp}.cgstPaise`);
      const sgst = requireBigIntPaise(line.sgstPaise, `${lp}.sgstPaise`);
      const igst = requireBigIntPaise(line.igstPaise, `${lp}.igstPaise`);
      const cess =
        line.cessPaise !== undefined
          ? requireBigIntPaise(line.cessPaise, `${lp}.cessPaise`)
          : 0n;

      if (isIntra) {
        if (igst !== 0n || cgst !== sgst) {
          throw new StatutoryFormatError(
            'TAX_MODE_MISMATCH',
            lp,
            `Intra-state supply (${pos}) requires igstPaise=0n and equal cgstPaise/sgstPaise.`
          );
        }
      } else if (cgst !== 0n || sgst !== 0n) {
        throw new StatutoryFormatError(
          'TAX_MODE_MISMATCH',
          lp,
          `Inter-state supply (${supplierState}->${pos}) requires cgstPaise=0n and sgstPaise=0n.`
        );
      }

      sumTaxable += taxable;
      sumCgst += cgst;
      sumSgst += sgst;
      sumIgst += igst;
      sumCess += cess;
    }

    const computedTotal = sumTaxable + sumCgst + sumSgst + sumIgst + sumCess;
    if (computedTotal !== declaredTotal) {
      throw new StatutoryFormatError(
        'PAISE_RECONCILIATION_MISMATCH',
        `${prefix}.totalPaise`,
        `Line sum (${computedTotal}n) does not equal declared totalPaise (${declaredTotal}n).`
      );
    }

    if (inv.totalTaxablePaise !== undefined) {
      const declTaxable = requireBigIntPaise(
        inv.totalTaxablePaise,
        `${prefix}.totalTaxablePaise`
      );
      if (declTaxable !== sumTaxable) {
        throw new StatutoryFormatError(
          'PAISE_RECONCILIATION_MISMATCH',
          `${prefix}.totalTaxablePaise`,
          `Line taxable sum (${sumTaxable}n) !== totalTaxablePaise (${declTaxable}n).`
        );
      }
    }

    if (inv.totalTaxPaise !== undefined) {
      const declTax = requireBigIntPaise(inv.totalTaxPaise, `${prefix}.totalTaxPaise`);
      const sumTax = sumCgst + sumSgst + sumIgst + sumCess;
      if (declTax !== sumTax) {
        throw new StatutoryFormatError(
          'PAISE_RECONCILIATION_MISMATCH',
          `${prefix}.totalTaxPaise`,
          `Line tax sum (${sumTax}n) !== totalTaxPaise (${declTax}n).`
        );
      }
    }

    rows.push(
      Object.freeze({
        supplierGstin,
        recipientGstin,
        invoiceNumber,
        invoiceDate,
        placeOfSupplyStateCode: pos,
        supplyMode: isIntra ? 'INTRA_STATE' : 'INTER_STATE',
        taxableValuePaise: sumTaxable,
        cgstPaise: sumCgst,
        sgstPaise: sumSgst,
        igstPaise: sumIgst,
        cessPaise: sumCess,
        totalPaise: computedTotal,
      })
    );

    grandTaxable += sumTaxable;
    grandCgst += sumCgst;
    grandSgst += sumSgst;
    grandIgst += sumIgst;
    grandCess += sumCess;
    grandTotal += computedTotal;
  }

  const canonical = rows
    .map((r) =>
      [
        r.supplierGstin,
        r.recipientGstin,
        r.invoiceNumber,
        r.invoiceDate,
        r.placeOfSupplyStateCode,
        r.supplyMode,
        r.taxableValuePaise.toString(),
        r.cgstPaise.toString(),
        r.sgstPaise.toString(),
        r.igstPaise.toString(),
        r.cessPaise.toString(),
        r.totalPaise.toString(),
      ].join('|')
    )
    .join('\n');

  const checksumSha256 = crypto
    .createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return Object.freeze({
    rows: Object.freeze(rows),
    summary: Object.freeze({
      invoiceCount: rows.length,
      totalTaxablePaise: grandTaxable,
      totalCgstPaise: grandCgst,
      totalSgstPaise: grandSgst,
      totalIgstPaise: grandIgst,
      totalCessPaise: grandCess,
      totalInvoicePaise: grandTotal,
      checksumSha256,
    }),
  });
}

// ---------------------------------------------------------------------------
// 2. EPFO ECR 2.0 (#~#-delimited) Formatter & Cap Validator
// ---------------------------------------------------------------------------

export interface EpfoEcrRowInput {
  readonly uan: string;
  readonly memberName: string;
  readonly grossWagesPaise: bigint;
  readonly epfWagesPaise: bigint;
  readonly epsWagesPaise: bigint;
  readonly edliWagesPaise: bigint;
  readonly epfContributionRemittedPaise: bigint;
  readonly epsContributionRemittedPaise: bigint;
  readonly epfEpsDiffRemittedPaise: bigint;
  readonly ncpDays: bigint;
  readonly refundOfAdvancesPaise?: bigint;
  readonly trrn?: string;
  readonly requireTrrn?: boolean;
  readonly workerFeePaise?: bigint;
}

export interface EpfoEcrResult {
  readonly lines: readonly string[];
  readonly payload: string;
  readonly checksumSha256: string;
  readonly rowCount: number;
  readonly totalGrossRupees: bigint;
  readonly totalEpfRemittedRupees: bigint;
  readonly totalEpsRemittedRupees: bigint;
  readonly totalDiffRemittedRupees: bigint;
}

function sanitizeEcrMemberName(raw: unknown, field: string): string {
  const trimmed = requireNonEmptyString(raw, field);
  if (
    trimmed.includes('#~#') ||
    trimmed.includes('#') ||
    /[\r\n\u0000]/.test(trimmed)
  ) {
    throw new StatutoryFormatError(
      'DELIMITER_INJECTION',
      field,
      `Field "${field}" contains forbidden ECR delimiter or newline characters.`
    );
  }
  return neutralizeFormulaCell(trimmed).slice(0, 85);
}

export function formatEpfoEcrLines(
  rows: readonly EpfoEcrRowInput[]
): EpfoEcrResult {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new StatutoryFormatError(
      'MISSING_REQUIRED_FIELD',
      'rows',
      'At least one EPFO ECR member row is required.'
    );
  }

  const lines: string[] = [];
  let totalGrossRupees = 0n;
  let totalEpfRemittedRupees = 0n;
  let totalEpsRemittedRupees = 0n;
  let totalDiffRemittedRupees = 0n;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const prefix = `rows[${i}]`;
    assertZeroWorkerFee(row.workerFeePaise, `${prefix}.workerFeePaise`);

    if (row.requireTrrn && (!row.trrn || row.trrn.trim().length === 0)) {
      throw new StatutoryFormatError(
        'MISSING_REQUIRED_FIELD',
        `${prefix}.trrn`,
        'Missing verified EPFO TRRN; never fabricate a placeholder TRRN.'
      );
    }

    const uan = requireNonEmptyString(row.uan, `${prefix}.uan`);
    if (!UAN_REGEX.test(uan)) {
      const masked = maskLast4(uan);
      throw new StatutoryFormatError(
        'INVALID_UAN',
        `${prefix}.uan`,
        `Invalid 12-digit UAN at "${prefix}" (${masked}).`,
        masked
      );
    }

    const memberName = sanitizeEcrMemberName(
      row.memberName,
      `${prefix}.memberName`
    );

    const grossPaise = requireBigIntPaise(row.grossWagesPaise, `${prefix}.grossWagesPaise`);
    const epfWagesPaise = requireBigIntPaise(row.epfWagesPaise, `${prefix}.epfWagesPaise`);
    const epsWagesPaise = requireBigIntPaise(row.epsWagesPaise, `${prefix}.epsWagesPaise`);
    const edliWagesPaise = requireBigIntPaise(row.edliWagesPaise, `${prefix}.edliWagesPaise`);
    const epfRemittedPaise = requireBigIntPaise(
      row.epfContributionRemittedPaise,
      `${prefix}.epfContributionRemittedPaise`
    );
    const epsRemittedPaise = requireBigIntPaise(
      row.epsContributionRemittedPaise,
      `${prefix}.epsContributionRemittedPaise`
    );
    const diffRemittedPaise = requireBigIntPaise(
      row.epfEpsDiffRemittedPaise,
      `${prefix}.epfEpsDiffRemittedPaise`
    );
    const ncpDays = requireBigIntPaise(row.ncpDays, `${prefix}.ncpDays`);
    const refundPaise =
      row.refundOfAdvancesPaise !== undefined
        ? requireBigIntPaise(
            row.refundOfAdvancesPaise,
            `${prefix}.refundOfAdvancesPaise`
          )
        : 0n;

    if (ncpDays > 31n) {
      throw new StatutoryFormatError(
        'INVALID_WAGE_DAYS',
        `${prefix}.ncpDays`,
        `ncpDays must be <= 31n at "${prefix}".`
      );
    }

    if (epfWagesPaise > grossPaise) {
      throw new StatutoryFormatError(
        'WAGE_CAP_EXCEEDED',
        `${prefix}.epfWagesPaise`,
        `epfWagesPaise cannot exceed grossWagesPaise at "${prefix}".`
      );
    }
    if (epsWagesPaise > EPS_WAGE_CAP_PAISE) {
      throw new StatutoryFormatError(
        'WAGE_CAP_EXCEEDED',
        `${prefix}.epsWagesPaise`,
        `epsWagesPaise exceeds statutory ₹15,000 cap (${EPS_WAGE_CAP_PAISE}n paise) at "${prefix}".`
      );
    }
    if (edliWagesPaise > EPS_WAGE_CAP_PAISE) {
      throw new StatutoryFormatError(
        'WAGE_CAP_EXCEEDED',
        `${prefix}.edliWagesPaise`,
        `edliWagesPaise exceeds statutory ₹15,000 cap (${EPS_WAGE_CAP_PAISE}n paise) at "${prefix}".`
      );
    }

    const grossRupees = paiseToWholeRupeesHalfUp(grossPaise);
    const epfRupees = paiseToWholeRupeesHalfUp(epfWagesPaise);
    const epsRupees = paiseToWholeRupeesHalfUp(epsWagesPaise);
    const edliRupees = paiseToWholeRupeesHalfUp(edliWagesPaise);
    const epfRemittedRupees = paiseToWholeRupeesHalfUp(epfRemittedPaise);
    const epsRemittedRupees = paiseToWholeRupeesHalfUp(epsRemittedPaise);
    const diffRemittedRupees = paiseToWholeRupeesHalfUp(diffRemittedPaise);
    const refundRupees = paiseToWholeRupeesHalfUp(refundPaise);

    if (epsRupees > EPS_WAGE_CAP_RUPEES || epsRemittedRupees > EPS_MAX_CONTRIB_RUPEES) {
      throw new StatutoryFormatError(
        'WAGE_CAP_EXCEEDED',
        `${prefix}.epsContributionRemittedPaise`,
        `EPS wages/contribution exceeds statutory ceiling at "${prefix}".`
      );
    }

    const expectedEpfRemittedRupees = (epfRupees * 12n + 50n) / 100n;
    const expectedEpsRemittedRupees = (epsRupees * 833n + 5000n) / 10000n;
    const expectedDiffRupees = expectedEpfRemittedRupees - expectedEpsRemittedRupees;

    if (
      epfRemittedRupees !== expectedEpfRemittedRupees ||
      epsRemittedRupees !== expectedEpsRemittedRupees ||
      diffRemittedRupees !== expectedDiffRupees
    ) {
      throw new StatutoryFormatError(
        'CONTRIBUTION_MISMATCH',
        prefix,
        `EPFO contribution mismatch at "${prefix}" (member ${maskLast4(uan)}).`,
        maskLast4(uan)
      );
    }

    const line = [
      uan,
      memberName,
      grossRupees.toString(),
      epfRupees.toString(),
      epsRupees.toString(),
      edliRupees.toString(),
      epfRemittedRupees.toString(),
      epsRemittedRupees.toString(),
      diffRemittedRupees.toString(),
      ncpDays.toString(),
      refundRupees.toString(),
    ].join('#~#');

    lines.push(line);
    totalGrossRupees += grossRupees;
    totalEpfRemittedRupees += epfRemittedRupees;
    totalEpsRemittedRupees += epsRemittedRupees;
    totalDiffRemittedRupees += diffRemittedRupees;
  }

  const payload = lines.join('\n');
  const checksumSha256 = crypto
    .createHash('sha256')
    .update(payload, 'utf8')
    .digest('hex');

  return Object.freeze({
    lines: Object.freeze(lines),
    payload,
    checksumSha256,
    rowCount: lines.length,
    totalGrossRupees,
    totalEpfRemittedRupees,
    totalEpsRemittedRupees,
    totalDiffRemittedRupees,
  });
}

// ---------------------------------------------------------------------------
// 3. ESIC Monthly RFC-4180 CSV Formatter & Exact BigInt Contribution Validator
// ---------------------------------------------------------------------------

export interface EsicMonthlyRowInput {
  readonly ipNumber: string;
  readonly ipName: string;
  readonly daysWorked: bigint;
  readonly totalMonthlyWagesPaise: bigint;
  readonly employeeContribPaise: bigint;
  readonly employerContribPaise: bigint;
  readonly reasonCode: bigint;
  readonly lastWorkingDay?: string;
  readonly workerFeePaise?: bigint;
}

export interface EsicCsvResult {
  readonly csv: string;
  readonly headerChecksumSha256: string;
  readonly checksumSha256: string;
  readonly rowCount: number;
  readonly totalWagesPaise: bigint;
  readonly totalEmployeeContribPaise: bigint;
  readonly totalEmployerContribPaise: bigint;
}

export const ESIC_CSV_HEADER =
  'IP_NUMBER,IP_NAME,DAYS_WORKED,TOTAL_WAGES_PAISE,EMPLOYEE_CONTRIB_PAISE,EMPLOYER_CONTRIB_PAISE,REASON_CODE,LAST_WORKING_DAY';

export function computeExpectedEsicContributionsPaise(
  totalMonthlyWagesPaise: bigint
): { employeeContribPaise: bigint; employerContribPaise: bigint } {
  const wages = requireBigIntPaise(totalMonthlyWagesPaise, 'totalMonthlyWagesPaise');
  return {
    // Statutory rates: 0.75% employee, 3.25% employer (rounded up to next paise)
    employeeContribPaise: ceilDivBigInt(wages * 75n, 10_000n),
    employerContribPaise: ceilDivBigInt(wages * 325n, 10_000n),
  };
}

function encodeRfc4180Cell(raw: string, options?: { neutralize?: boolean }): string {
  const value = options?.neutralize === false ? raw : neutralizeFormulaCell(raw);
  const needsQuote =
    value.includes(',') ||
    value.includes('"') ||
    value.includes("'") ||
    value.includes('\n') ||
    value.includes('\r') ||
    value.includes('\t');
  if (!needsQuote) return value;
  return `"${value.replaceAll('"', '""')}"`;
}

export function formatEsicMonthlyCsv(
  rows: readonly EsicMonthlyRowInput[]
): EsicCsvResult {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new StatutoryFormatError(
      'MISSING_REQUIRED_FIELD',
      'rows',
      'At least one ESIC monthly row is required.'
    );
  }

  const csvRows: string[] = [ESIC_CSV_HEADER];
  let totalWagesPaise = 0n;
  let totalEmployeeContribPaise = 0n;
  let totalEmployerContribPaise = 0n;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const prefix = `rows[${i}]`;
    assertZeroWorkerFee(row.workerFeePaise, `${prefix}.workerFeePaise`);

    const ipNumber = requireNonEmptyString(row.ipNumber, `${prefix}.ipNumber`);
    if (!ESIC_IP_REGEX.test(ipNumber)) {
      const masked = maskLast4(ipNumber);
      throw new StatutoryFormatError(
        'INVALID_ESIC_IP_NUMBER',
        `${prefix}.ipNumber`,
        `Invalid 10-digit ESIC IP number at "${prefix}" (${masked}).`,
        masked
      );
    }

    const ipName = requireNonEmptyString(row.ipName, `${prefix}.ipName`);
    const daysWorked = requireBigIntPaise(row.daysWorked, `${prefix}.daysWorked`);
    if (daysWorked > 31n) {
      throw new StatutoryFormatError(
        'INVALID_WAGE_DAYS',
        `${prefix}.daysWorked`,
        `daysWorked must be <= 31n at "${prefix}".`
      );
    }

    const wages = requireBigIntPaise(
      row.totalMonthlyWagesPaise,
      `${prefix}.totalMonthlyWagesPaise`
    );
    const empContrib = requireBigIntPaise(
      row.employeeContribPaise,
      `${prefix}.employeeContribPaise`
    );
    const emplerContrib = requireBigIntPaise(
      row.employerContribPaise,
      `${prefix}.employerContribPaise`
    );
    const reasonCode = requireBigIntPaise(row.reasonCode, `${prefix}.reasonCode`);
    if (reasonCode > 13n) {
      throw new StatutoryFormatError(
        'INVALID_WAGE_DAYS',
        `${prefix}.reasonCode`,
        `ESIC reasonCode must be 0n..13n at "${prefix}".`
      );
    }

    const expected = computeExpectedEsicContributionsPaise(wages);
    if (
      empContrib !== expected.employeeContribPaise ||
      emplerContrib !== expected.employerContribPaise
    ) {
      throw new StatutoryFormatError(
        'CONTRIBUTION_MISMATCH',
        prefix,
        `ESIC contribution mismatch at "${prefix}" (IP ${maskLast4(ipNumber)}).`,
        maskLast4(ipNumber)
      );
    }

    const lwdRaw = row.lastWorkingDay ? row.lastWorkingDay.trim() : '';
    if (lwdRaw.length > 0 && (!INVOICE_DATE_REGEX.test(lwdRaw) || !isRealCalendarDate(lwdRaw))) {
      throw new StatutoryFormatError(
        'MISSING_REQUIRED_FIELD',
        `${prefix}.lastWorkingDay`,
        `lastWorkingDay must be YYYY-MM-DD at "${prefix}".`
      );
    }

    const cells = [
      encodeRfc4180Cell(ipNumber, { neutralize: false }),
      encodeRfc4180Cell(ipName, { neutralize: true }),
      daysWorked.toString(),
      wages.toString(),
      empContrib.toString(),
      emplerContrib.toString(),
      reasonCode.toString(),
      encodeRfc4180Cell(lwdRaw, { neutralize: true }),
    ];

    csvRows.push(cells.join(','));
    totalWagesPaise += wages;
    totalEmployeeContribPaise += empContrib;
    totalEmployerContribPaise += emplerContrib;
  }

  const csv = `${csvRows.join('\r\n')}\r\n`;
  const checksumSha256 = crypto
    .createHash('sha256')
    .update(csv, 'utf8')
    .digest('hex');
  const headerChecksumSha256 = crypto
    .createHash('sha256')
    .update(
      `${ESIC_CSV_HEADER}|rows=${rows.length}|wages=${totalWagesPaise}|emp=${totalEmployeeContribPaise}|empler=${totalEmployerContribPaise}`,
      'utf8'
    )
    .digest('hex');

  return Object.freeze({
    csv,
    headerChecksumSha256,
    checksumSha256,
    rowCount: rows.length,
    totalWagesPaise,
    totalEmployeeContribPaise,
    totalEmployerContribPaise,
  });
}
