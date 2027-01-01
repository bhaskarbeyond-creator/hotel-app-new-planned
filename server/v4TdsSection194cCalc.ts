/**
 * AtithiOps V4 — Zero-Dependency Income Tax Act §194C TDS Calculator
 *
 * Financial & Compliance Invariants:
 *   1. Strictly INR `BigInt` paise & basis points ONLY — zero float math.
 *   2. B2B Buyer -> Agency contractor invoices ONLY; ₹0 worker fee invariant
 *      (hard rejects any attempt to target `WORKER` or non-`BUYER`->`AGENCY` flow).
 *   3. Strictly 4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`).
 *   4. §194C Statutory Rules:
 *      - Single payment threshold: > ₹30,000 (3,000,000n paise)
 *      - FY aggregate threshold: > ₹1,00,000 (10,000,000n paise)
 *      - Contractor rates: 1% (100n bps) Individual/HUF, 2% (200n bps) Company/Firm/LLP/Society
 *      - §206AA missing PAN override: 20% (2000n bps)
 *      - §197 Lower-Deduction Certificate: bounded rate within valid date window
 *      - Deterministic half-up integer paise rounding via BigInt arithmetic
 *   5. Masked PAN ONLY (`XXXXX****X`) in errors, logs, and reconciliation outputs.
 *   6. Indian FY (Apr–Mar) Form 26Q Q1..Q4 aggregation & canonical SHA-256 digest.
 */

import crypto from 'node:crypto';

export const TDS_194C_SCHEMA_VERSION = '1' as const;
export const TDS_194C_DOMAIN_TAG = 'ATITHIOPS_V4_TDS_194C_V1' as const;

export const ALLOWED_PLATFORM_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type PlatformRole = (typeof ALLOWED_PLATFORM_ROLES)[number];

export type ContractorEntityType = 'INDIVIDUAL_HUF' | 'COMPANY_FIRM_LLP_SOCIETY';
export type Form26QQuarter = 'Q1' | 'Q2' | 'Q3' | 'Q4';
export type ThresholdTrigger = 'NONE' | 'SINGLE_PAYMENT_30K' | 'FY_AGGREGATE_100K';
export type RateSource =
  | 'BELOW_THRESHOLD'
  | 'STATUTORY_194C_1PCT'
  | 'STATUTORY_194C_2PCT'
  | 'SECTION_206AA_20PCT'
  | 'SECTION_197_LDC';

export const SINGLE_PAYMENT_THRESHOLD_PAISE = 3_000_000n; // ₹30,000.00
export const FY_AGGREGATE_THRESHOLD_PAISE = 10_000_000n; // ₹1,00,000.00
export const BPS_DENOMINATOR = 10_000n;
export const RATE_INDIVIDUAL_HUF_BPS = 100n; // 1.00%
export const RATE_ENTITY_BPS = 200n; // 2.00%
export const RATE_SECTION_206AA_BPS = 2000n; // 20.00%

const IST_OFFSET_MS = 330 * 60_000;
const PAN_FORMAT_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{3,80}$/;
const CONTROL_CHARS_RE = /[\r\n\0\x00-\x1f\x7f]/;
const VALID_ROLES_SET = new Set<string>(ALLOWED_PLATFORM_ROLES);

export type TdsErrorCode =
  | 'MALFORMED_INPUT'
  | 'UNAUTHORIZED_ROLE'
  | 'WORKER_FEE_FORBIDDEN'
  | 'INVALID_PARTY_FLOW'
  | 'INVALID_PAN_FORMAT'
  | 'INVALID_LDC_RATE'
  | 'INVALID_MONEY_AMOUNT';

export class Tds194cError extends Error {
  readonly code: TdsErrorCode;

  constructor(code: TdsErrorCode, message: string) {
    super(message);
    this.name = 'Tds194cError';
    this.code = code;
  }
}

export interface LowerDeductionCertificate {
  readonly certificateNo: string;
  readonly approvedRateBps: bigint;
  readonly validFromIso: string;
  readonly validToIso: string;
  readonly maxAggregateLimitPaise?: bigint;
}

export interface Tds194cCalculationInput {
  readonly invoiceId: string;
  readonly tenantId: string;
  readonly payerRole: string;
  readonly payeeRole: string;
  readonly contractorEntityType: ContractorEntityType;
  readonly invoiceDateIso: string;
  readonly invoiceGrossPaise: bigint;
  readonly priorFyPaidPaise: bigint;
  readonly priorFyUntaxedPaise?: bigint;
  readonly payeePan?: string | null;
  readonly lowerDeductionCert?: LowerDeductionCertificate;
}

export interface Tds194cCalculationResult {
  readonly schemaVersion: typeof TDS_194C_SCHEMA_VERSION;
  readonly domainTag: typeof TDS_194C_DOMAIN_TAG;
  readonly invoiceId: string;
  readonly tenantId: string;
  readonly payerRole: 'BUYER';
  readonly payeeRole: 'AGENCY';
  readonly contractorEntityType: ContractorEntityType;
  readonly invoiceDateIso: string;
  readonly fiscalYear: string;
  readonly quarter: Form26QQuarter;
  readonly maskedPan: string;
  readonly panPresentAndValid: boolean;
  readonly thresholdTriggered: ThresholdTrigger;
  readonly rateSource: RateSource;
  readonly ldcApplied: boolean;
  readonly ldcStatus: 'NOT_PROVIDED' | 'APPLIED' | 'EXPIRED_WINDOW' | 'SKIPPED_MISSING_PAN' | 'OVER_LIMIT';
  readonly appliedRateBps: bigint;
  readonly invoiceGrossPaise: bigint;
  readonly taxableBasePaise: bigint;
  readonly tdsPaise: bigint;
  readonly netPayablePaise: bigint;
  readonly cumulativeFyGrossPaise: bigint;
  readonly receiptDigestSha256: string;
}

export interface Form26QQuarterBucket {
  readonly quarter: Form26QQuarter;
  readonly invoiceCount: number;
  readonly totalGrossPaise: bigint;
  readonly totalTdsPaise: bigint;
  readonly totalNetPayablePaise: bigint;
}

export interface Form26QReconciliationReport {
  readonly schemaVersion: typeof TDS_194C_SCHEMA_VERSION;
  readonly domainTag: typeof TDS_194C_DOMAIN_TAG;
  readonly fiscalYear: string;
  readonly totalInvoices: number;
  readonly totalGrossPaise: bigint;
  readonly totalTdsPaise: bigint;
  readonly totalNetPayablePaise: bigint;
  readonly quarters: Readonly<Record<Form26QQuarter, Form26QQuarterBucket>>;
  readonly reconciledBalanced: boolean;
  readonly reportDigestSha256: string;
}

/**
 * Masks any PAN string strictly as `XXXXX****X` (zero leading/middle PAN chars exposed).
 */
export function maskPan(rawPan: string | null | undefined): string {
  if (typeof rawPan !== 'string') {
    return 'XXXXX****?';
  }
  const normalized = rawPan.trim().toUpperCase();
  if (normalized.length === 0) {
    return 'XXXXX****?';
  }
  const tail = normalized[normalized.length - 1];
  const safeTail = /^[A-Z0-9]$/.test(tail) ? tail : '?';
  return `XXXXX****${safeTail}`;
}

function assertSafeId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value.trim())) {
    throw new Tds194cError('MALFORMED_INPUT', `${field} must be a valid safe identifier.`);
  }
  return value.trim();
}

function assertNonNegativeBigInt(value: unknown, field: string): bigint {
  if (typeof value !== 'bigint' || value < 0n) {
    throw new Tds194cError('INVALID_MONEY_AMOUNT', `${field} must be a non-negative BigInt paise amount.`);
  }
  return value;
}

function assertPositiveBigInt(value: unknown, field: string): bigint {
  if (typeof value !== 'bigint' || value <= 0n) {
    throw new Tds194cError('INVALID_MONEY_AMOUNT', `${field} must be a positive BigInt paise amount.`);
  }
  return value;
}

const STRICT_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2}))?$/;

/** Echoes caller-controlled values into errors only in bounded, printable form. */
function safeEcho(raw: unknown): string {
  return String(raw).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 32);
}

function parseIsoMs(iso: unknown, field: string): number {
  if (typeof iso !== 'string' || CONTROL_CHARS_RE.test(iso)) {
    throw new Tds194cError('MALFORMED_INPUT', `${field} must be a valid ISO-8601 date string.`);
  }
  // Date.parse is far too lenient ("2027", "March 1 2027", and 2027-02-31 all parsed).
  // Require the ISO shape and a real calendar date before trusting the epoch value.
  const m = STRICT_ISO_RE.exec(iso.trim());
  const probe = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (
    !m ||
    !probe ||
    probe.getUTCFullYear() !== Number(m[1]) ||
    probe.getUTCMonth() !== Number(m[2]) - 1 ||
    probe.getUTCDate() !== Number(m[3])
  ) {
    throw new Tds194cError('MALFORMED_INPUT', `${field} must be a valid ISO-8601 date string.`);
  }
  const ms = Date.parse(iso.trim());
  if (!Number.isFinite(ms)) {
    throw new Tds194cError('MALFORMED_INPUT', `${field} is not a parseable ISO-8601 timestamp.`);
  }
  return ms;
}

/**
 * Computes Indian Financial Year (`FY2026-27`) and Form 26Q Quarter (`Q1`..`Q4`)
 * using IST (+05:30) calendar boundaries (April–March).
 */
export function resolveIndianFyQuarter(invoiceDateIso: string): {
  fiscalYear: string;
  quarter: Form26QQuarter;
} {
  const utcMs = parseIsoMs(invoiceDateIso, 'invoiceDateIso');
  const ist = new Date(utcMs + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1; // 1..12

  if (month >= 4 && month <= 6) {
    return { fiscalYear: `FY${year}-${String((year + 1) % 100).padStart(2, '0')}`, quarter: 'Q1' };
  }
  if (month >= 7 && month <= 9) {
    return { fiscalYear: `FY${year}-${String((year + 1) % 100).padStart(2, '0')}`, quarter: 'Q2' };
  }
  if (month >= 10 && month <= 12) {
    return { fiscalYear: `FY${year}-${String((year + 1) % 100).padStart(2, '0')}`, quarter: 'Q3' };
  }
  return { fiscalYear: `FY${year - 1}-${String(year % 100).padStart(2, '0')}`, quarter: 'Q4' };
}

/**
 * Deterministic half-up integer paise rounding via BigInt ONLY (no floats).
 */
export function roundHalfUpBpsPaise(basePaise: bigint, rateBps: bigint): bigint {
  if (typeof basePaise !== 'bigint' || typeof rateBps !== 'bigint' || basePaise < 0n || rateBps < 0n) {
    throw new Tds194cError('INVALID_MONEY_AMOUNT', 'basePaise and rateBps must be non-negative BigInts.');
  }
  return (basePaise * rateBps + BPS_DENOMINATOR / 2n) / BPS_DENOMINATOR;
}

function canonicalSort(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'bigint' ? value.toString(10) : value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => canonicalSort(v));
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const val = (value as Record<string, unknown>)[key];
    if (val !== undefined) {
      out[key] = canonicalSort(val);
    }
  }
  return out;
}

function computeDigest(payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalSort(payload));
  return crypto
    .createHash('sha256')
    .update(TDS_194C_DOMAIN_TAG, 'utf8')
    .update('\0', 'utf8')
    .update(canonicalJson, 'utf8')
    .digest('hex');
}

export function verifyTdsResultDigest(result: Tds194cCalculationResult): boolean {
  if (!result || typeof result.receiptDigestSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(result.receiptDigestSha256)) {
    return false;
  }
  const { receiptDigestSha256, ...body } = result;
  const expected = computeDigest(body);
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(receiptDigestSha256, 'utf8'));
}

/**
 * Calculates §194C TDS for a single Buyer -> Agency B2B invoice strictly in
 * BigInt paise, failing closed on WORKER fees, invalid roles, or bad PAN format.
 */
export function calculateSection194cTds(input: Tds194cCalculationInput): Tds194cCalculationResult {
  if (!input || typeof input !== 'object') {
    throw new Tds194cError('MALFORMED_INPUT', 'Calculation input object is required.');
  }

  const invoiceId = assertSafeId(input.invoiceId, 'invoiceId');
  const tenantId = assertSafeId(input.tenantId, 'tenantId');

  if (!VALID_ROLES_SET.has(input.payerRole)) {
    throw new Tds194cError(
      'UNAUTHORIZED_ROLE',
      `Invalid payerRole '${safeEcho(input.payerRole)}'; only ADMIN, BUYER, AGENCY, WORKER allowed.`,
    );
  }
  if (!VALID_ROLES_SET.has(input.payeeRole)) {
    throw new Tds194cError(
      'UNAUTHORIZED_ROLE',
      `Invalid payeeRole '${safeEcho(input.payeeRole)}'; only ADMIN, BUYER, AGENCY, WORKER allowed.`,
    );
  }
  if (input.payeeRole === 'WORKER' || input.payerRole === 'WORKER') {
    throw new Tds194cError(
      'WORKER_FEE_FORBIDDEN',
      'Section 194C TDS cannot target or deduct from WORKER payouts (permanent INR 0 worker fee invariant).',
    );
  }
  if (input.payerRole !== 'BUYER' || input.payeeRole !== 'AGENCY') {
    throw new Tds194cError(
      'INVALID_PARTY_FLOW',
      `Section 194C applies strictly to BUYER -> AGENCY invoices (received ${input.payerRole} -> ${input.payeeRole}).`,
    );
  }

  if (input.contractorEntityType !== 'INDIVIDUAL_HUF' && input.contractorEntityType !== 'COMPANY_FIRM_LLP_SOCIETY') {
    throw new Tds194cError('MALFORMED_INPUT', 'Invalid contractorEntityType.');
  }

  const invoiceGrossPaise = assertPositiveBigInt(input.invoiceGrossPaise, 'invoiceGrossPaise');
  const priorFyPaidPaise = assertNonNegativeBigInt(input.priorFyPaidPaise, 'priorFyPaidPaise');
  const priorFyUntaxedPaise =
    input.priorFyUntaxedPaise === undefined
      ? 0n
      : assertNonNegativeBigInt(input.priorFyUntaxedPaise, 'priorFyUntaxedPaise');
  if (priorFyUntaxedPaise > priorFyPaidPaise) {
    throw new Tds194cError('INVALID_MONEY_AMOUNT', 'priorFyUntaxedPaise cannot exceed priorFyPaidPaise.');
  }

  const invoiceMs = parseIsoMs(input.invoiceDateIso, 'invoiceDateIso');
  const normalizedInvoiceIso = new Date(invoiceMs).toISOString();
  const { fiscalYear, quarter } = resolveIndianFyQuarter(normalizedInvoiceIso);

  // PAN presence & strict format check (masked PAN ONLY in errors)
  let panPresentAndValid = false;
  let maskedPan = 'XXXXX****?';
  if (input.payeePan !== undefined && input.payeePan !== null && input.payeePan.trim() !== '') {
    const cleanPan = input.payeePan.trim().toUpperCase();
    maskedPan = maskPan(cleanPan);
    if (!PAN_FORMAT_RE.test(cleanPan)) {
      throw new Tds194cError(
        'INVALID_PAN_FORMAT',
        `Malformed PAN provided for agency (${maskedPan}); expected 10-character alphanumeric PAN.`,
      );
    }
    panPresentAndValid = true;
  }

  const statutoryRateBps =
    input.contractorEntityType === 'INDIVIDUAL_HUF' ? RATE_INDIVIDUAL_HUF_BPS : RATE_ENTITY_BPS;

  // Lower-deduction certificate validation (if provided)
  let ldcValidAndApplicable = false;
  let ldcRateBps = statutoryRateBps;
  let ldcStatus: Tds194cCalculationResult['ldcStatus'] = 'NOT_PROVIDED';

  if (input.lowerDeductionCert) {
    const cert = input.lowerDeductionCert;
    assertSafeId(cert.certificateNo, 'lowerDeductionCert.certificateNo');
    if (
      typeof cert.approvedRateBps !== 'bigint' ||
      cert.approvedRateBps < 0n ||
      cert.approvedRateBps > statutoryRateBps
    ) {
      throw new Tds194cError(
        'INVALID_LDC_RATE',
        `Lower-deduction certificate rate must be BigInt 0..${statutoryRateBps.toString(10)} bps.`,
      );
    }
    const fromMs = parseIsoMs(cert.validFromIso, 'lowerDeductionCert.validFromIso');
    const toMs = parseIsoMs(cert.validToIso, 'lowerDeductionCert.validToIso');
    if (toMs < fromMs) {
      throw new Tds194cError('MALFORMED_INPUT', 'lowerDeductionCert.validToIso cannot precede validFromIso.');
    }
    if (!panPresentAndValid) {
      ldcStatus = 'SKIPPED_MISSING_PAN';
    } else if (invoiceMs < fromMs || invoiceMs > toMs) {
      ldcStatus = 'EXPIRED_WINDOW';
    } else if (
      cert.maxAggregateLimitPaise !== undefined &&
      priorFyPaidPaise + invoiceGrossPaise > assertPositiveBigInt(cert.maxAggregateLimitPaise, 'maxAggregateLimitPaise')
    ) {
      ldcStatus = 'OVER_LIMIT';
    } else {
      ldcValidAndApplicable = true;
      ldcRateBps = cert.approvedRateBps;
      ldcStatus = 'APPLIED';
    }
  }

  // §194C threshold check
  const cumulativeFyGrossPaise = priorFyPaidPaise + invoiceGrossPaise;
  let thresholdTriggered: ThresholdTrigger = 'NONE';
  let taxableBasePaise = 0n;

  if (invoiceGrossPaise > SINGLE_PAYMENT_THRESHOLD_PAISE) {
    thresholdTriggered = 'SINGLE_PAYMENT_30K';
    taxableBasePaise = invoiceGrossPaise + priorFyUntaxedPaise;
  } else if (cumulativeFyGrossPaise > FY_AGGREGATE_THRESHOLD_PAISE) {
    thresholdTriggered = 'FY_AGGREGATE_100K';
    taxableBasePaise = invoiceGrossPaise + priorFyUntaxedPaise;
  }

  let appliedRateBps = 0n;
  let rateSource: RateSource = 'BELOW_THRESHOLD';
  let ldcApplied = false;

  if (thresholdTriggered !== 'NONE') {
    if (!panPresentAndValid) {
      appliedRateBps = RATE_SECTION_206AA_BPS;
      rateSource = 'SECTION_206AA_20PCT';
    } else if (ldcValidAndApplicable) {
      appliedRateBps = ldcRateBps;
      rateSource = 'SECTION_197_LDC';
      ldcApplied = true;
    } else {
      appliedRateBps = statutoryRateBps;
      rateSource =
        input.contractorEntityType === 'INDIVIDUAL_HUF' ? 'STATUTORY_194C_1PCT' : 'STATUTORY_194C_2PCT';
    }
  }

  const tdsPaise = taxableBasePaise > 0n ? roundHalfUpBpsPaise(taxableBasePaise, appliedRateBps) : 0n;
  const netPayablePaise = invoiceGrossPaise - tdsPaise;
  if (netPayablePaise < 0n) {
    throw new Tds194cError('INVALID_MONEY_AMOUNT', 'TDS deduction cannot exceed invoiceGrossPaise.');
  }

  const body: Omit<Tds194cCalculationResult, 'receiptDigestSha256'> = {
    schemaVersion: TDS_194C_SCHEMA_VERSION,
    domainTag: TDS_194C_DOMAIN_TAG,
    invoiceId,
    tenantId,
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: input.contractorEntityType,
    invoiceDateIso: normalizedInvoiceIso,
    fiscalYear,
    quarter,
    maskedPan,
    panPresentAndValid,
    thresholdTriggered,
    rateSource,
    ldcApplied,
    ldcStatus,
    appliedRateBps,
    invoiceGrossPaise,
    taxableBasePaise,
    tdsPaise,
    netPayablePaise,
    cumulativeFyGrossPaise,
  };

  return {
    ...body,
    receiptDigestSha256: computeDigest(body),
  };
}

/**
 * Aggregates verified §194C deductions into Q1..Q4 Form 26Q quarterly buckets
 * for a single Indian Fiscal Year (`FY20XX-YY`) and verifies exact sum parity.
 */
export function aggregateForm26QByQuarter(
  fiscalYear: string,
  results: readonly Tds194cCalculationResult[],
): Form26QReconciliationReport {
  if (!/^FY\d{4}-\d{2}$/.test(fiscalYear)) {
    throw new Tds194cError('MALFORMED_INPUT', 'fiscalYear must match FY20XX-YY.');
  }

  const buckets: Record<Form26QQuarter, Form26QQuarterBucket> = {
    Q1: { quarter: 'Q1', invoiceCount: 0, totalGrossPaise: 0n, totalTdsPaise: 0n, totalNetPayablePaise: 0n },
    Q2: { quarter: 'Q2', invoiceCount: 0, totalGrossPaise: 0n, totalTdsPaise: 0n, totalNetPayablePaise: 0n },
    Q3: { quarter: 'Q3', invoiceCount: 0, totalGrossPaise: 0n, totalTdsPaise: 0n, totalNetPayablePaise: 0n },
    Q4: { quarter: 'Q4', invoiceCount: 0, totalGrossPaise: 0n, totalTdsPaise: 0n, totalNetPayablePaise: 0n },
  };

  const sorted = [...results].sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
  // The same invoice submitted twice inflated every Form 26Q bucket. Each invoice
  // may contribute exactly once, so a duplicate is rejected outright.
  const seenInvoiceIds = new Set<string>();
  let totalGrossPaise = 0n;
  let totalTdsPaise = 0n;
  let totalNetPayablePaise = 0n;
  let totalInvoices = 0;

  for (const res of sorted) {
    if (!verifyTdsResultDigest(res)) {
      throw new Tds194cError('MALFORMED_INPUT', `Tampered TDS calculation receipt for '${res.invoiceId}'.`);
    }
    if (res.fiscalYear !== fiscalYear) {
      continue;
    }
    if (seenInvoiceIds.has(res.invoiceId)) {
      throw new Tds194cError(
        'MALFORMED_INPUT',
        `Duplicate TDS receipt for invoice '${safeEcho(res.invoiceId)}'; each invoice may be aggregated once.`,
      );
    }
    seenInvoiceIds.add(res.invoiceId);
    const q = buckets[res.quarter];
    buckets[res.quarter] = {
      quarter: res.quarter,
      invoiceCount: q.invoiceCount + 1,
      totalGrossPaise: q.totalGrossPaise + res.invoiceGrossPaise,
      totalTdsPaise: q.totalTdsPaise + res.tdsPaise,
      totalNetPayablePaise: q.totalNetPayablePaise + res.netPayablePaise,
    };
    totalGrossPaise += res.invoiceGrossPaise;
    totalTdsPaise += res.tdsPaise;
    totalNetPayablePaise += res.netPayablePaise;
    totalInvoices += 1;
  }

  const quarterSumGross =
    buckets.Q1.totalGrossPaise + buckets.Q2.totalGrossPaise + buckets.Q3.totalGrossPaise + buckets.Q4.totalGrossPaise;
  const quarterSumTds =
    buckets.Q1.totalTdsPaise + buckets.Q2.totalTdsPaise + buckets.Q3.totalTdsPaise + buckets.Q4.totalTdsPaise;
  const quarterSumNet =
    buckets.Q1.totalNetPayablePaise +
    buckets.Q2.totalNetPayablePaise +
    buckets.Q3.totalNetPayablePaise +
    buckets.Q4.totalNetPayablePaise;

  const reconciledBalanced =
    quarterSumGross === totalGrossPaise &&
    quarterSumTds === totalTdsPaise &&
    quarterSumNet === totalNetPayablePaise &&
    totalGrossPaise - totalTdsPaise === totalNetPayablePaise;

  const reportBody = {
    schemaVersion: TDS_194C_SCHEMA_VERSION,
    domainTag: TDS_194C_DOMAIN_TAG,
    fiscalYear,
    totalInvoices,
    totalGrossPaise,
    totalTdsPaise,
    totalNetPayablePaise,
    quarters: buckets,
    reconciledBalanced,
  };

  return {
    ...reportBody,
    reportDigestSha256: computeDigest(reportBody),
  };
}
