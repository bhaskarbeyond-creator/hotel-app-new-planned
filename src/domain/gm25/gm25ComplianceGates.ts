/**
 * AtithiOps V4 — GM25 Statutory Compliance Gates (Competitor SWOT #2)
 *
 * Pure, deterministic TypeScript verification contract for EPFO / ESIC TRRN
 * remittance and worker coverage verification:
 *   - Rejects unpaid / non-settled challans.
 *   - Rejects mismatched wage periods (`YYYY-MM`).
 *   - Rejects missing or inactive worker coverage.
 *   - Rejects negative, zero-expected, or non-BigInt monetary amounts.
 *   - Strictly accepts masked UAN / ESIC identifiers ONLY (rejects unmasked 12-digit
 *     UANs, raw ESIC numbers, Aadhaar, PAN, phones, or emails in inputs/outputs/errors).
 *   - Preserves immutable ₹0 worker fee invariant (`workerFeePaise === 0n`).
 */

export const COMPLIANCE_WORKER_FEE_PAISE = 0n as const;

export type StatutoryChallanPaymentStatus =
  | 'PAID'
  | 'SETTLED'
  | 'UNPAID'
  | 'PENDING'
  | 'FAILED'
  | 'EXPIRED'
  | 'CANCELLED';

export type ComplianceGateErrorCode =
  | 'UNPAID_CHALLAN'
  | 'UNDERPAID_REMITTANCE'
  | 'WAGE_PERIOD_MISMATCH'
  | 'INVALID_WAGE_PERIOD'
  | 'MISSING_WORKER_COVERAGE'
  | 'INACTIVE_WORKER_COVERAGE'
  | 'UNMASKED_PII_REJECTED'
  | 'INVALID_MASKED_IDENTIFIER'
  | 'INVALID_TRRN'
  | 'INVALID_BIGINT_AMOUNT'
  | 'WORKER_FEE_FORBIDDEN'
  | 'DUPLICATE_WORKER_ID'
  | 'INVALID_INPUT';

export type ComplianceGateResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: ComplianceGateErrorCode; readonly message: string };

export interface DeployedWorkerStatutoryRef {
  readonly workerId: string;
  readonly uanMasked: string;
  readonly esicMasked?: string;
}

export interface ChallanCoveredWorkerEntry {
  readonly workerId: string;
  readonly uanMasked: string;
  readonly esicMasked?: string;
  readonly pfContributedPaise: bigint;
  readonly esicContributedPaise?: bigint;
  readonly active: boolean;
}

export interface EpfoTrrnChallanRecord {
  readonly trrn: string;
  readonly wagePeriod: string;
  readonly paymentStatus: StatutoryChallanPaymentStatus | string;
  readonly expectedRemittancePaise: bigint;
  readonly remittedPaise: bigint;
  readonly paidAtIso?: string;
}

export interface EsicChallanRecord {
  readonly challanNo: string;
  readonly wagePeriod: string;
  readonly paymentStatus: StatutoryChallanPaymentStatus | string;
  readonly expectedRemittancePaise: bigint;
  readonly remittedPaise: bigint;
  readonly paidAtIso?: string;
}

export interface StatutoryComplianceGateInput {
  readonly tenantId: string;
  readonly agencyId: string;
  readonly bookingId: string;
  readonly expectedWagePeriod: string;
  readonly workerFeePaise: bigint;
  readonly pfChallan: EpfoTrrnChallanRecord;
  readonly esicChallan?: EsicChallanRecord;
  readonly requireEsic?: boolean;
  readonly deployedWorkers: readonly DeployedWorkerStatutoryRef[];
  readonly coveredWorkers: readonly ChallanCoveredWorkerEntry[];
}

export interface VerifiedWorkerStatutoryCoverage {
  readonly workerId: string;
  readonly uanMasked: string;
  readonly esicMasked: string | null;
  readonly pfContributedPaise: bigint;
  readonly esicContributedPaise: bigint;
}

export interface StatutoryComplianceEvaluation {
  readonly gateStatus: 'CLEARED';
  readonly tenantId: string;
  readonly agencyId: string;
  readonly bookingId: string;
  readonly wagePeriod: string;
  readonly trrn: string;
  readonly esicChallanNo: string | null;
  readonly pfRemittedPaise: bigint;
  readonly pfRemittedInr: string;
  readonly esicRemittedPaise: bigint;
  readonly esicRemittedInr: string;
  readonly deployedCount: number;
  readonly verifiedCoveredCount: number;
  readonly verifiedWorkers: readonly VerifiedWorkerStatutoryCoverage[];
  readonly workerFeePaise: 0n;
}

const WAGE_PERIOD_REGEX = /^(\d{4})-(0[1-9]|1[0-2])$/;
const TRRN_REGEX = /^[A-Z0-9-]{10,24}$/;
const MASKED_UAN_REGEX = /^(?:UAN[-_])?[X*]{4}[-_]?[X*]{4}[-_]?\d{4}$/;
const MASKED_ESIC_REGEX = /^(?:ESIC[-_])?[X*]{4,13}[-_]?\d{4}$/;

// Raw PII detectors (fail-closed if any unmasked identifier appears anywhere)
const RAW_12_DIGIT_REGEX = /(?:^|[^\dX*])\d{4}[-\s]?\d{4}[-\s]?\d{4}(?=$|[^\dX*])/;
const RAW_LONG_DIGITS_REGEX = /(?:^|[^\dX*])\d{10,17}(?=$|[^\dX*])/;
const RAW_PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_MOBILE_REGEX = /(?:\+91[-\s]?)?[6-9]\d{9}\b/;
const RAW_EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;

function formatIndianRupeesDigits(rupees: bigint): string {
  const digits = rupees.toString();
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${digits.slice(-3)}`;
}

/**
 * Pure BigInt paise -> en-IN INR formatter (zero IEEE-754 float math).
 */
export function formatPaiseToInrBigInt(paise: bigint): string {
  if (typeof paise !== 'bigint') {
    throw new TypeError('paise must be a bigint');
  }
  const neg = paise < 0n;
  const abs = neg ? -paise : paise;
  const rupees = abs / 100n;
  const rem = (abs % 100n).toString().padStart(2, '0');
  const sign = neg && abs > 0n ? '-' : '';
  return `${sign}₹${formatIndianRupeesDigits(rupees)}.${rem}`;
}

/**
 * Detects raw unmasked PII (12-digit UAN/Aadhaar, 10–17 digit ESIC, PAN, Indian mobile, email).
 */
export function containsRawPiiOrUnmaskedId(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  return (
    RAW_12_DIGIT_REGEX.test(value) ||
    RAW_LONG_DIGITS_REGEX.test(value) ||
    RAW_PAN_REGEX.test(value) ||
    RAW_MOBILE_REGEX.test(value) ||
    RAW_EMAIL_REGEX.test(value)
  );
}

/**
 * Strictly validates that statutory identifiers are pre-masked (e.g. `UAN-XXXX-XXXX-4321`, `ESIC-XXXXXX-3210`).
 * Explicitly rejects raw 12-digit UANs, raw ESIC numbers, and other unmasked PII without echoing the raw value.
 */
export function validateMaskedStatutoryIdentifier(
  rawValue: string,
  scheme: 'EPFO_UAN' | 'ESIC_IP'
): ComplianceGateResult<string> {
  if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
    return {
      ok: false,
      code: 'INVALID_MASKED_IDENTIFIER',
      message: `${scheme} masked identifier is required`,
    };
  }
  const normalized = rawValue.trim().toUpperCase();
  if (containsRawPiiOrUnmaskedId(normalized)) {
    return {
      ok: false,
      code: 'UNMASKED_PII_REJECTED',
      message: `Unmasked ${scheme} or raw PII rejected fail-closed; masked token ending in 4 digits required`,
    };
  }
  const pattern = scheme === 'EPFO_UAN' ? MASKED_UAN_REGEX : MASKED_ESIC_REGEX;
  if (!pattern.test(normalized)) {
    return {
      ok: false,
      code: 'INVALID_MASKED_IDENTIFIER',
      message: `Invalid masked ${scheme} format (expected masked prefix with last 4 digits only)`,
    };
  }
  return { ok: true, value: normalized };
}

export function validateWagePeriod(wagePeriod: string): ComplianceGateResult<string> {
  if (typeof wagePeriod !== 'string' || !WAGE_PERIOD_REGEX.test(wagePeriod.trim())) {
    return {
      ok: false,
      code: 'INVALID_WAGE_PERIOD',
      message: 'Wage period must follow strict YYYY-MM calendar format',
    };
  }
  return { ok: true, value: wagePeriod.trim() };
}

function validateNonNegativeBigInt(
  value: unknown,
  label: string
): ComplianceGateResult<bigint> {
  if (typeof value !== 'bigint' || value < 0n) {
    return {
      ok: false,
      code: 'INVALID_BIGINT_AMOUNT',
      message: `${label} must be a non-negative BigInt paise amount`,
    };
  }
  return { ok: true, value };
}

function isSettledChallanStatus(status: unknown): boolean {
  if (typeof status !== 'string') return false;
  const s = status.trim().toUpperCase();
  return s === 'PAID' || s === 'SETTLED';
}

/**
 * Evaluates EPFO/ESIC TRRN challan clearance + worker-level statutory coverage.
 * Zero raw PII is stored or echoed in either success values or error messages.
 */
export function evaluateStatutoryComplianceGate(
  input: StatutoryComplianceGateInput
): ComplianceGateResult<StatutoryComplianceEvaluation> {
  if (!input || typeof input !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', message: 'Compliance gate input is required' };
  }

  const tenantId = typeof input.tenantId === 'string' ? input.tenantId.trim() : '';
  const agencyId = typeof input.agencyId === 'string' ? input.agencyId.trim() : '';
  const bookingId = typeof input.bookingId === 'string' ? input.bookingId.trim() : '';
  if (!tenantId || !agencyId || !bookingId) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'tenantId, agencyId, and bookingId are required',
    };
  }

  if (
    containsRawPiiOrUnmaskedId(tenantId) ||
    containsRawPiiOrUnmaskedId(agencyId) ||
    containsRawPiiOrUnmaskedId(bookingId)
  ) {
    return {
      ok: false,
      code: 'UNMASKED_PII_REJECTED',
      message: 'Identifiers must not contain raw PII',
    };
  }

  if (typeof input.workerFeePaise !== 'bigint' || input.workerFeePaise !== COMPLIANCE_WORKER_FEE_PAISE) {
    return {
      ok: false,
      code: 'WORKER_FEE_FORBIDDEN',
      message: 'Worker fee invariant violated: workerFeePaise must strictly equal 0n',
    };
  }

  const expectedPeriodRes = validateWagePeriod(input.expectedWagePeriod);
  if (!expectedPeriodRes.ok) return expectedPeriodRes;
  const expectedPeriod = expectedPeriodRes.value;

  if (!input.pfChallan || typeof input.pfChallan !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', message: 'EPFO TRRN challan record is required' };
  }

  const trrn = typeof input.pfChallan.trrn === 'string' ? input.pfChallan.trrn.trim().toUpperCase() : '';
  if (!TRRN_REGEX.test(trrn)) {
    return {
      ok: false,
      code: 'INVALID_TRRN',
      message: 'EPFO TRRN must be 10–24 uppercase alphanumeric characters',
    };
  }

  const pfPeriodRes = validateWagePeriod(input.pfChallan.wagePeriod);
  if (!pfPeriodRes.ok) return pfPeriodRes;
  if (pfPeriodRes.value !== expectedPeriod) {
    return {
      ok: false,
      code: 'WAGE_PERIOD_MISMATCH',
      message: `EPFO challan wage period (${pfPeriodRes.value}) does not match expected period (${expectedPeriod})`,
    };
  }

  if (!isSettledChallanStatus(input.pfChallan.paymentStatus)) {
    return {
      ok: false,
      code: 'UNPAID_CHALLAN',
      message: 'EPFO TRRN challan is unpaid or unsettled',
    };
  }

  const pfExpectedRes = validateNonNegativeBigInt(
    input.pfChallan.expectedRemittancePaise,
    'pfChallan.expectedRemittancePaise'
  );
  if (!pfExpectedRes.ok) return pfExpectedRes;
  const pfRemittedRes = validateNonNegativeBigInt(
    input.pfChallan.remittedPaise,
    'pfChallan.remittedPaise'
  );
  if (!pfRemittedRes.ok) return pfRemittedRes;

  if (pfExpectedRes.value === 0n || pfRemittedRes.value < pfExpectedRes.value) {
    return {
      ok: false,
      code: pfRemittedRes.value === 0n ? 'UNPAID_CHALLAN' : 'UNDERPAID_REMITTANCE',
      message: 'EPFO TRRN remitted paise is insufficient to cover expected statutory PF contribution',
    };
  }

  const requireEsic = input.requireEsic ?? Boolean(input.esicChallan);
  let esicChallanNo: string | null = null;
  let esicRemittedPaise = 0n;

  if (requireEsic) {
    if (!input.esicChallan || typeof input.esicChallan !== 'object') {
      return { ok: false, code: 'UNPAID_CHALLAN', message: 'ESIC challan record is required' };
    }
    const rawEsicNo =
      typeof input.esicChallan.challanNo === 'string'
        ? input.esicChallan.challanNo.trim().toUpperCase()
        : '';
    if (!TRRN_REGEX.test(rawEsicNo)) {
      return { ok: false, code: 'INVALID_TRRN', message: 'ESIC challan number is invalid' };
    }
    const esicPeriodRes = validateWagePeriod(input.esicChallan.wagePeriod);
    if (!esicPeriodRes.ok) return esicPeriodRes;
    if (esicPeriodRes.value !== expectedPeriod) {
      return {
        ok: false,
        code: 'WAGE_PERIOD_MISMATCH',
        message: `ESIC challan wage period (${esicPeriodRes.value}) does not match expected period (${expectedPeriod})`,
      };
    }
    if (!isSettledChallanStatus(input.esicChallan.paymentStatus)) {
      return { ok: false, code: 'UNPAID_CHALLAN', message: 'ESIC challan is unpaid or unsettled' };
    }
    const esicExpectedRes = validateNonNegativeBigInt(
      input.esicChallan.expectedRemittancePaise,
      'esicChallan.expectedRemittancePaise'
    );
    if (!esicExpectedRes.ok) return esicExpectedRes;
    const esicRemRes = validateNonNegativeBigInt(
      input.esicChallan.remittedPaise,
      'esicChallan.remittedPaise'
    );
    if (!esicRemRes.ok) return esicRemRes;

    if (esicExpectedRes.value === 0n || esicRemRes.value < esicExpectedRes.value) {
      return {
        ok: false,
        code: esicRemRes.value === 0n ? 'UNPAID_CHALLAN' : 'UNDERPAID_REMITTANCE',
        message: 'ESIC remitted paise is insufficient to cover expected statutory ESIC contribution',
      };
    }
    esicChallanNo = rawEsicNo;
    esicRemittedPaise = esicRemRes.value;
  }

  if (!Array.isArray(input.deployedWorkers) || input.deployedWorkers.length === 0) {
    return {
      ok: false,
      code: 'MISSING_WORKER_COVERAGE',
      message: 'At least one deployed worker reference is required',
    };
  }
  if (!Array.isArray(input.coveredWorkers)) {
    return {
      ok: false,
      code: 'MISSING_WORKER_COVERAGE',
      message: 'Challan coveredWorkers list is required',
    };
  }

  // Index challan coverage after validating every entry strictly (masked IDs + BigInt amounts)
  const coveredMap = new Map<
    string,
    {
      readonly uanMasked: string;
      readonly esicMasked: string | null;
      readonly pfContributedPaise: bigint;
      readonly esicContributedPaise: bigint;
      readonly active: boolean;
    }
  >();

  for (const row of input.coveredWorkers) {
    const workerId = typeof row?.workerId === 'string' ? row.workerId.trim() : '';
    if (!workerId || containsRawPiiOrUnmaskedId(workerId)) {
      return {
        ok: false,
        code: 'UNMASKED_PII_REJECTED',
        message: 'Covered workerId missing or contains raw PII',
      };
    }
    if (coveredMap.has(workerId)) {
      return {
        ok: false,
        code: 'DUPLICATE_WORKER_ID',
        message: 'Duplicate workerId detected in statutory coverage roster',
      };
    }
    const uanRes = validateMaskedStatutoryIdentifier(row.uanMasked, 'EPFO_UAN');
    if (!uanRes.ok) return uanRes;

    let esicMasked: string | null = null;
    if (row.esicMasked !== undefined) {
      const esicRes = validateMaskedStatutoryIdentifier(row.esicMasked, 'ESIC_IP');
      if (!esicRes.ok) return esicRes;
      esicMasked = esicRes.value;
    } else if (requireEsic) {
      return {
        ok: false,
        code: 'MISSING_WORKER_COVERAGE',
        message: 'Masked ESIC identifier is required for every covered worker when ESIC applies',
      };
    }

    const pfAmtRes = validateNonNegativeBigInt(row.pfContributedPaise, 'pfContributedPaise');
    if (!pfAmtRes.ok) return pfAmtRes;
    const esicAmtRes = validateNonNegativeBigInt(
      row.esicContributedPaise ?? 0n,
      'esicContributedPaise'
    );
    if (!esicAmtRes.ok) return esicAmtRes;

    coveredMap.set(workerId, {
      uanMasked: uanRes.value,
      esicMasked,
      pfContributedPaise: pfAmtRes.value,
      esicContributedPaise: esicAmtRes.value,
      active: row.active === true,
    });
  }

  const seenDeployed = new Set<string>();
  const verifiedWorkers: VerifiedWorkerStatutoryCoverage[] = [];

  for (const worker of input.deployedWorkers) {
    const workerId = typeof worker?.workerId === 'string' ? worker.workerId.trim() : '';
    if (!workerId || containsRawPiiOrUnmaskedId(workerId)) {
      return {
        ok: false,
        code: 'UNMASKED_PII_REJECTED',
        message: 'Deployed workerId missing or contains raw PII',
      };
    }
    if (seenDeployed.has(workerId)) {
      return {
        ok: false,
        code: 'DUPLICATE_WORKER_ID',
        message: 'Duplicate workerId detected in deployed roster',
      };
    }
    seenDeployed.add(workerId);

    const uanRes = validateMaskedStatutoryIdentifier(worker.uanMasked, 'EPFO_UAN');
    if (!uanRes.ok) return uanRes;

    let expectedEsic: string | null = null;
    if (worker.esicMasked !== undefined) {
      const esicRes = validateMaskedStatutoryIdentifier(worker.esicMasked, 'ESIC_IP');
      if (!esicRes.ok) return esicRes;
      expectedEsic = esicRes.value;
    } else if (requireEsic) {
      return {
        ok: false,
        code: 'MISSING_WORKER_COVERAGE',
        message: 'Deployed worker missing masked ESIC reference',
      };
    }

    const cov = coveredMap.get(workerId);
    if (!cov) {
      return {
        ok: false,
        code: 'MISSING_WORKER_COVERAGE',
        message: 'Deployed worker missing from EPFO/ESIC challan coverage roster',
      };
    }
    if (!cov.active) {
      return {
        ok: false,
        code: 'INACTIVE_WORKER_COVERAGE',
        message: 'Deployed worker statutory coverage entry is inactive',
      };
    }
    if (cov.uanMasked !== uanRes.value) {
      return {
        ok: false,
        code: 'MISSING_WORKER_COVERAGE',
        message: 'Covered worker masked UAN does not match deployed worker reference',
      };
    }
    if (requireEsic && cov.esicMasked !== expectedEsic) {
      return {
        ok: false,
        code: 'MISSING_WORKER_COVERAGE',
        message: 'Covered worker masked ESIC does not match deployed worker reference',
      };
    }
    if (cov.pfContributedPaise <= 0n || (requireEsic && cov.esicContributedPaise <= 0n)) {
      return {
        ok: false,
        code: 'MISSING_WORKER_COVERAGE',
        message: 'Covered worker has zero statutory PF/ESIC contribution',
      };
    }

    verifiedWorkers.push(
      Object.freeze({
        workerId,
        uanMasked: cov.uanMasked,
        esicMasked: cov.esicMasked,
        pfContributedPaise: cov.pfContributedPaise,
        esicContributedPaise: cov.esicContributedPaise,
      })
    );
  }

  return {
    ok: true,
    value: Object.freeze({
      gateStatus: 'CLEARED',
      tenantId,
      agencyId,
      bookingId,
      wagePeriod: expectedPeriod,
      trrn,
      esicChallanNo,
      pfRemittedPaise: pfRemittedRes.value,
      pfRemittedInr: formatPaiseToInrBigInt(pfRemittedRes.value),
      esicRemittedPaise,
      esicRemittedInr: formatPaiseToInrBigInt(esicRemittedPaise),
      deployedCount: input.deployedWorkers.length,
      verifiedCoveredCount: verifiedWorkers.length,
      verifiedWorkers: Object.freeze(verifiedWorkers),
      workerFeePaise: COMPLIANCE_WORKER_FEE_PAISE,
    }),
  };
}
