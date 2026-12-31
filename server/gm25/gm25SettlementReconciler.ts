/**
 * AtithiOps V4 — GM25 Pure BigInt Paise 3-Way Financial Reconciliation Engine
 * (Approved Muster Payable vs. Invoice Net Payable vs. Bank UTR Settled Amount)
 *
 * Financial & Security Invariants:
 *   1. ZERO JS `Number()` or `parseFloat()` anywhere on money — strictly `bigint` or canonical
 *      base-10 integer strings converted via `BigInt(...)` (exact above `Number.MAX_SAFE_INTEGER`).
 *   2. Enforces `workerFeePaise === 0n` forever (`WORKER_FEE_VIOLATION` on even `1n` fee).
 *   3. Enforces intra-state (`CGST + SGST`) vs inter-state (`IGST`) mutual exclusivity, non-negative
 *      tax/principal lines, and exact `invoiceNetPayable === approvedMusterPayable` parity.
 *   4. Missing bank UTR / unconfirmed provider state classifies as `PENDING_PROVIDER_CONFIRMATION`
 *      — NEVER claims a synthetic `MATCH`.
 *   5. Detects duplicate `utrReference` strictly within tenant scope (`DUPLICATE_UTR`), exact
 *      negative `variancePaise` (`SHORT_SETTLED`), and positive `variancePaise` (`OVER_SETTLED`).
 *   6. Rejects cross-tenant records fail-closed, scrubs any incidental PII/token patterns, and
 *      stamps a canonical SHA-256 `reportDigest` with tamper verification.
 */

import crypto from 'node:crypto';
import { scrubGm25Text } from './gm25PiiScrubberMiddleware';

export const WORKER_FEE_PAISE_INVARIANT = 0n;

const SIGNED_INT_STRING_RE = /^-?(?:0|[1-9]\d*)$/;
const SAFE_TENANT_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const SAFE_RECORD_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;

export type PaiseInput = bigint | string;

export type SupplyType = 'INTRA_STATE' | 'INTER_STATE';

export type ReconciliationStatus =
  | 'MATCH'
  | 'PENDING_PROVIDER_CONFIRMATION'
  | 'SHORT_SETTLED'
  | 'OVER_SETTLED'
  | 'DUPLICATE_UTR'
  | 'WORKER_FEE_VIOLATION'
  | 'TAX_INVARIANT_VIOLATION';

export class Gm25ReconciliationError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'Gm25ReconciliationError';
    this.code = code;
  }
}

export interface ReconciliationRecordInput {
  readonly tenantId: string;
  readonly settlementId: string;
  readonly invoiceId: string;
  readonly musterId: string;
  readonly supplyType: SupplyType;
  readonly approvedMusterPayablePaise: PaiseInput;
  readonly subtotalPaise: PaiseInput;
  readonly cgstPaise: PaiseInput;
  readonly sgstPaise: PaiseInput;
  readonly igstPaise: PaiseInput;
  readonly tdsPaise: PaiseInput;
  readonly workerFeePaise: PaiseInput;
  readonly declaredInvoiceNetPayablePaise?: PaiseInput;
  readonly utrReference?: string | null;
  readonly bankSettledPaise?: PaiseInput | null;
  readonly providerConfirmed?: boolean;
}

export interface ReconciledSettlementRow {
  readonly tenantId: string;
  readonly settlementId: string;
  readonly invoiceId: string;
  readonly musterId: string;
  readonly supplyType: SupplyType;
  readonly status: ReconciliationStatus;
  readonly reasonCode: string;
  readonly approvedMusterPayablePaise: string;
  readonly subtotalPaise: string;
  readonly cgstPaise: string;
  readonly sgstPaise: string;
  readonly igstPaise: string;
  readonly tdsPaise: string;
  readonly invoiceNetPayablePaise: string;
  readonly bankSettledPaise: string;
  readonly variancePaise: string;
  readonly workerFeePaise: string;
  readonly utrReference: string | null;
  readonly duplicateOfSettlementId: string | null;
}

export interface ReconciliationStatusCounts {
  readonly MATCH: number;
  readonly PENDING_PROVIDER_CONFIRMATION: number;
  readonly SHORT_SETTLED: number;
  readonly OVER_SETTLED: number;
  readonly DUPLICATE_UTR: number;
  readonly WORKER_FEE_VIOLATION: number;
  readonly TAX_INVARIANT_VIOLATION: number;
}

export interface ReconciliationTotalsSummary {
  readonly approvedMusterPayablePaise: string;
  readonly subtotalPaise: string;
  readonly cgstPaise: string;
  readonly sgstPaise: string;
  readonly igstPaise: string;
  readonly tdsPaise: string;
  readonly invoiceNetPayablePaise: string;
  readonly bankSettledPaise: string;
  readonly uniqueConfirmedSettledPaise: string;
  readonly netVariancePaise: string;
  readonly pendingPayablePaise: string;
  readonly workerFeePaise: string;
}

export interface Gm25ReconciliationReport {
  readonly schemaVersion: '1';
  readonly tenantId: string;
  readonly reconciledAtIso: string;
  readonly recordCount: number;
  readonly allMatched: boolean;
  readonly statusCounts: ReconciliationStatusCounts;
  readonly totalsPaise: ReconciliationTotalsSummary;
  readonly rows: readonly ReconciledSettlementRow[];
  readonly reportDigest: string;
}

/**
 * Parses `bigint` or strict decimal integer string into exact `bigint` paise.
 * Never accepts JS `number` / `parseFloat` to eliminate IEEE-754 precision loss.
 */
export function parseStrictPaise(value: PaiseInput, fieldName: string): bigint {
  if (typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!SIGNED_INT_STRING_RE.test(trimmed)) {
      throw new Gm25ReconciliationError(
        'INVALID_PAISE_VALUE',
        `Field "${fieldName}" must be a canonical integer string or bigint.`
      );
    }
    return BigInt(trimmed);
  }
  throw new Gm25ReconciliationError(
    'INVALID_PAISE_VALUE',
    `Field "${fieldName}" must be bigint or base-10 integer string (float/number forbidden).`
  );
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function sanitizeSafeToken(raw: string, fieldName: string, re: RegExp): string {
  const scrubbed = scrubGm25Text(String(raw ?? '')).trim();
  if (!re.test(scrubbed)) {
    throw new Gm25ReconciliationError(
      'INVALID_IDENTIFIER',
      `Identifier "${fieldName}" is invalid or contains unsafe characters.`
    );
  }
  return scrubbed;
}

function normalizeOptionalUtr(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const scrubbed = scrubGm25Text(String(raw)).trim();
  if (scrubbed.length === 0) {
    return null;
  }
  if (!SAFE_RECORD_ID_RE.test(scrubbed)) {
    throw new Gm25ReconciliationError(
      'INVALID_UTR_REFERENCE',
      'utrReference contains unsafe characters or invalid length.'
    );
  }
  return scrubbed.toUpperCase();
}

export function computeReconciliationReportDigest(
  payloadWithoutDigest: Omit<Gm25ReconciliationReport, 'reportDigest'>
): string {
  const canonical = JSON.stringify(payloadWithoutDigest);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Verifies the SHA-256 integrity digest of a GM25 reconciliation report fail-closed.
 */
export function verifyGm25ReconciliationReport(
  report: Gm25ReconciliationReport
): { valid: true } | { valid: false; reason: string } {
  if (!report || typeof report !== 'object' || typeof report.reportDigest !== 'string') {
    return { valid: false, reason: 'REPORT_MALFORMED' };
  }
  if (!/^[0-9a-f]{64}$/.test(report.reportDigest)) {
    return { valid: false, reason: 'REPORT_DIGEST_INVALID_FORMAT' };
  }
  const { reportDigest, ...body } = report;
  const expected = computeReconciliationReportDigest(body);
  const actualBuf = Buffer.from(reportDigest, 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { valid: false, reason: 'REPORT_DIGEST_TAMPERED' };
  }
  return { valid: true };
}

export interface ReconcileSettlementsOptions {
  readonly tenantId: string;
  readonly records: readonly ReconciliationRecordInput[];
  readonly reconciledAtIso?: string;
}

/**
 * Executes pure BigInt paise 3-way reconciliation scoped strictly to `options.tenantId`.
 * Fails closed immediately on any cross-tenant record or malformed monetary input.
 */
export function reconcileGm25Settlements(
  options: ReconcileSettlementsOptions
): Gm25ReconciliationReport {
  const expectedTenantId = sanitizeSafeToken(options.tenantId, 'tenantId', SAFE_TENANT_ID_RE);
  if (!Array.isArray(options.records)) {
    throw new Gm25ReconciliationError('INVALID_RECORDS_INPUT', 'records must be an array.');
  }

  const reconciledAtIso =
    options.reconciledAtIso ?? '2026-12-31T12:00:00.000Z';

  const seenUtrsInTenant = new Map<string, string>();
  const rows: ReconciledSettlementRow[] = [];

  const statusCountsMutable: Record<ReconciliationStatus, number> = {
    MATCH: 0,
    PENDING_PROVIDER_CONFIRMATION: 0,
    SHORT_SETTLED: 0,
    OVER_SETTLED: 0,
    DUPLICATE_UTR: 0,
    WORKER_FEE_VIOLATION: 0,
    TAX_INVARIANT_VIOLATION: 0,
  };

  let totalMusterPayable = 0n;
  let totalSubtotal = 0n;
  let totalCgst = 0n;
  let totalSgst = 0n;
  let totalIgst = 0n;
  let totalTds = 0n;
  let totalInvoiceNet = 0n;
  let totalBankSettled = 0n;
  let totalUniqueConfirmedSettled = 0n;
  let totalNetVariance = 0n;
  let totalPendingPayable = 0n;
  let totalWorkerFee = 0n;

  for (const rec of options.records) {
    const recTenantId = sanitizeSafeToken(rec.tenantId, 'record.tenantId', SAFE_TENANT_ID_RE);
    if (recTenantId !== expectedTenantId) {
      throw new Gm25ReconciliationError(
        'CROSS_TENANT_RECORD_REJECTED',
        `Cross-tenant record rejected: expected tenant ${expectedTenantId}.`
      );
    }

    const settlementId = sanitizeSafeToken(rec.settlementId, 'settlementId', SAFE_RECORD_ID_RE);
    const invoiceId = sanitizeSafeToken(rec.invoiceId, 'invoiceId', SAFE_RECORD_ID_RE);
    const musterId = sanitizeSafeToken(rec.musterId, 'musterId', SAFE_RECORD_ID_RE);

    if (rec.supplyType !== 'INTRA_STATE' && rec.supplyType !== 'INTER_STATE') {
      throw new Gm25ReconciliationError('INVALID_SUPPLY_TYPE', 'Invalid GST supplyType.');
    }

    const approvedMusterPayable = parseStrictPaise(
      rec.approvedMusterPayablePaise,
      'approvedMusterPayablePaise'
    );
    const subtotal = parseStrictPaise(rec.subtotalPaise, 'subtotalPaise');
    const cgst = parseStrictPaise(rec.cgstPaise, 'cgstPaise');
    const sgst = parseStrictPaise(rec.sgstPaise, 'sgstPaise');
    const igst = parseStrictPaise(rec.igstPaise, 'igstPaise');
    const tds = parseStrictPaise(rec.tdsPaise, 'tdsPaise');
    const workerFee = parseStrictPaise(rec.workerFeePaise, 'workerFeePaise');

    const declaredInvoiceNet =
      rec.declaredInvoiceNetPayablePaise !== undefined
        ? parseStrictPaise(rec.declaredInvoiceNetPayablePaise, 'declaredInvoiceNetPayablePaise')
        : null;

    const invoiceNetPayable = subtotal + cgst + sgst + igst - tds;
    const utrRef = normalizeOptionalUtr(rec.utrReference);
    const hasSettledAmount =
      rec.bankSettledPaise !== undefined && rec.bankSettledPaise !== null;
    const bankSettled = hasSettledAmount
      ? parseStrictPaise(rec.bankSettledPaise as PaiseInput, 'bankSettledPaise')
      : 0n;

    let status: ReconciliationStatus;
    let reasonCode: string;
    let duplicateOfSettlementId: string | null = null;
    let variance = 0n;

    // Classification priority order (fail-closed)
    if (workerFee !== WORKER_FEE_PAISE_INVARIANT) {
      status = 'WORKER_FEE_VIOLATION';
      reasonCode = 'NON_ZERO_WORKER_FEE_FORBIDDEN';
      variance = hasSettledAmount ? bankSettled - invoiceNetPayable : 0n;
    } else if (
      approvedMusterPayable < 0n ||
      subtotal < 0n ||
      cgst < 0n ||
      sgst < 0n ||
      igst < 0n ||
      tds < 0n ||
      (hasSettledAmount && bankSettled < 0n)
    ) {
      status = 'TAX_INVARIANT_VIOLATION';
      reasonCode = 'NEGATIVE_AMOUNT_FORBIDDEN';
    } else if (igst > 0n && (cgst > 0n || sgst > 0n)) {
      status = 'TAX_INVARIANT_VIOLATION';
      reasonCode = 'MIXED_CGST_SGST_AND_IGST';
    } else if (rec.supplyType === 'INTRA_STATE' && igst > 0n) {
      status = 'TAX_INVARIANT_VIOLATION';
      reasonCode = 'IGST_FORBIDDEN_ON_INTRA_STATE';
    } else if (rec.supplyType === 'INTER_STATE' && (cgst > 0n || sgst > 0n)) {
      status = 'TAX_INVARIANT_VIOLATION';
      reasonCode = 'CGST_SGST_FORBIDDEN_ON_INTER_STATE';
    } else if ((cgst > 0n) !== (sgst > 0n)) {
      status = 'TAX_INVARIANT_VIOLATION';
      reasonCode = 'ASYMMETRIC_CGST_SGST';
    } else if (subtotal > 0n && invoiceNetPayable <= 0n) {
      status = 'TAX_INVARIANT_VIOLATION';
      reasonCode = 'TDS_EXCEEDS_GROSS_INVOICE';
    } else if (declaredInvoiceNet !== null && declaredInvoiceNet !== invoiceNetPayable) {
      status = 'TAX_INVARIANT_VIOLATION';
      reasonCode = 'INVOICE_NET_ARITHMETIC_MISMATCH';
    } else if (invoiceNetPayable !== approvedMusterPayable) {
      status = 'TAX_INVARIANT_VIOLATION';
      reasonCode = 'INVOICE_NET_MUSTER_MISMATCH';
    } else if (utrRef === null || !hasSettledAmount || rec.providerConfirmed === false) {
      status = 'PENDING_PROVIDER_CONFIRMATION';
      reasonCode = 'AWAITING_SIGNED_BANK_UTR';
      variance = 0n;
      totalPendingPayable += invoiceNetPayable;
    } else if (seenUtrsInTenant.has(utrRef)) {
      status = 'DUPLICATE_UTR';
      reasonCode = 'DUPLICATE_UTR_WITHIN_TENANT';
      duplicateOfSettlementId = seenUtrsInTenant.get(utrRef) ?? null;
      variance = bankSettled - invoiceNetPayable;
    } else {
      seenUtrsInTenant.set(utrRef, settlementId);
      variance = bankSettled - invoiceNetPayable;
      if (variance < 0n) {
        status = 'SHORT_SETTLED';
        reasonCode = 'BANK_SETTLED_BELOW_PAYABLE';
      } else if (variance > 0n) {
        status = 'OVER_SETTLED';
        reasonCode = 'BANK_SETTLED_ABOVE_PAYABLE';
      } else {
        status = 'MATCH';
        reasonCode = 'EXACT_THREE_WAY_MATCH';
      }
      totalUniqueConfirmedSettled += bankSettled;
    }

    statusCountsMutable[status] += 1;

    totalMusterPayable += approvedMusterPayable;
    totalSubtotal += subtotal;
    totalCgst += cgst;
    totalSgst += sgst;
    totalIgst += igst;
    totalTds += tds;
    totalInvoiceNet += invoiceNetPayable;
    totalBankSettled += hasSettledAmount ? bankSettled : 0n;
    totalNetVariance += variance;
    totalWorkerFee += workerFee;

    rows.push({
      tenantId: expectedTenantId,
      settlementId,
      invoiceId,
      musterId,
      supplyType: rec.supplyType,
      status,
      reasonCode,
      approvedMusterPayablePaise: approvedMusterPayable.toString(10),
      subtotalPaise: subtotal.toString(10),
      cgstPaise: cgst.toString(10),
      sgstPaise: sgst.toString(10),
      igstPaise: igst.toString(10),
      tdsPaise: tds.toString(10),
      invoiceNetPayablePaise: invoiceNetPayable.toString(10),
      bankSettledPaise: (hasSettledAmount ? bankSettled : 0n).toString(10),
      variancePaise: variance.toString(10),
      workerFeePaise: workerFee.toString(10),
      utrReference: utrRef,
      duplicateOfSettlementId,
    });
  }

  const allMatched = rows.length > 0 && statusCountsMutable.MATCH === rows.length;

  const reportBody: Omit<Gm25ReconciliationReport, 'reportDigest'> = {
    schemaVersion: '1',
    tenantId: expectedTenantId,
    reconciledAtIso,
    recordCount: rows.length,
    allMatched,
    statusCounts: { ...statusCountsMutable },
    totalsPaise: {
      approvedMusterPayablePaise: totalMusterPayable.toString(10),
      subtotalPaise: totalSubtotal.toString(10),
      cgstPaise: totalCgst.toString(10),
      sgstPaise: totalSgst.toString(10),
      igstPaise: totalIgst.toString(10),
      tdsPaise: totalTds.toString(10),
      invoiceNetPayablePaise: totalInvoiceNet.toString(10),
      bankSettledPaise: totalBankSettled.toString(10),
      uniqueConfirmedSettledPaise: totalUniqueConfirmedSettled.toString(10),
      netVariancePaise: totalNetVariance.toString(10),
      pendingPayablePaise: totalPendingPayable.toString(10),
      workerFeePaise: totalWorkerFee.toString(10),
    },
    rows,
  };

  const reportDigest = computeReconciliationReportDigest(reportBody);

  return deepFreeze({
    ...reportBody,
    reportDigest,
  });
}
