/**
 * AtithiOps V4 — India EPFO & ESIC Statutory Hospitality Payroll Calculator
 *
 * Statutory & Precision Invariants:
 *   1. ZERO JS floating-point / numeric-cast arithmetic on monetary values — strict `BigInt` paise only.
 *   2. EPFO (Employees' Provident Funds & Miscellaneous Provisions Act):
 *      - Employee EPF: 12.00% (`1200n` bps) of EPF contributory wage.
 *      - Employer Total: 12.00% (`1200n` bps), split deterministically into:
 *          * EPS (Pension Fund): 8.33% (`833n` bps) strictly capped at `1_500_000n` paise (₹15,000) basic+DA ceiling
 *            (or `0n` when `epsEligible === false`, e.g. member >= 58 yrs).
 *          * EPF (A/C 1): remainder (`employerTotalEpfPaise - employerEpsPaise`), reconciling
 *            exactly to 3.67% on capped wages without any rounding penny drift.
 *   3. ESIC (Employees' State Insurance Act):
 *      - Eligible when gross monthly wage <= `2_100_000n` paise (₹21,000):
 *          * Employee ESIC: 0.75% (`75n` bps)
 *          * Employer ESIC: 3.25% (`325n` bps)
 *      - Strictly `0n` when gross monthly wage > `2_100_000n` paise.
 *   4. Permanent `₹0` worker platform fee invariant (`workerPlatformFeePaise === 0n`), failing closed
 *      on any non-zero or non-BigInt fee.
 *   5. Zero external dependencies.
 */

export const EPF_BASIC_WAGE_CEILING_PAISE = 1_500_000n as const; // ₹15,000.00
export const ESIC_GROSS_WAGE_CEILING_PAISE = 2_100_000n as const; // ₹21,000.00
export const WORKER_PLATFORM_FEE_REQUIRED_PAISE = 0n as const;

export const EPF_EMPLOYEE_BPS = 1_200n; // 12.00%
export const EPF_EMPLOYER_TOTAL_BPS = 1_200n; // 12.00%
export const EPS_EMPLOYER_BPS = 833n; // 8.33%
export const ESIC_EMPLOYEE_BPS = 75n; // 0.75%
export const ESIC_EMPLOYER_BPS = 325n; // 3.25%

export type EpfWageMode = 'CAPPED_15000' | 'ACTUAL_BASIC';

export class StatutoryCalcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'StatutoryCalcError';
    this.code = code;
  }
}

export interface WorkerStatutoryInput {
  readonly workerId: string;
  readonly basicPlusDaPaise: bigint;
  readonly grossWagePaise: bigint;
  readonly epfWageMode?: EpfWageMode;
  readonly epsEligible?: boolean;
  readonly workerPlatformFeePaise?: bigint;
}

export interface WorkerStatutoryResult {
  readonly workerId: string;
  readonly basicPlusDaPaise: bigint;
  readonly grossWagePaise: bigint;
  readonly epfWageMode: EpfWageMode;
  readonly epfContributoryWagePaise: bigint;
  readonly epsContributoryWagePaise: bigint;
  readonly epsEligible: boolean;
  readonly employeeEpfPaise: bigint;
  readonly employerEpfSharePaise: bigint;
  readonly employerEpsPaise: bigint;
  readonly employerTotalEpfPaise: bigint;
  readonly esicEligible: boolean;
  readonly employeeEsicPaise: bigint;
  readonly employerEsicPaise: bigint;
  readonly totalEsicPaise: bigint;
  readonly totalEmployeeDeductionPaise: bigint;
  readonly totalEmployerContributionPaise: bigint;
  readonly netWorkerTakeHomePaise: bigint;
  readonly totalCostToCompanyPaise: bigint;
  readonly workerPlatformFeePaise: 0n;
}

export interface PayrollBatchInput {
  readonly batchId: string;
  readonly workerPlatformFeePaise?: bigint;
  readonly workers: readonly WorkerStatutoryInput[];
}

export interface PayrollBatchResult {
  readonly batchId: string;
  readonly workerCount: number;
  readonly esicCoveredCount: number;
  readonly workerPlatformFeePaise: 0n;
  readonly totalBasicPlusDaPaise: bigint;
  readonly totalGrossWagePaise: bigint;
  readonly totalEmployeeEpfPaise: bigint;
  readonly totalEmployerEpfSharePaise: bigint;
  readonly totalEmployerEpsPaise: bigint;
  readonly totalEmployerTotalEpfPaise: bigint;
  readonly totalEmployeeEsicPaise: bigint;
  readonly totalEmployerEsicPaise: bigint;
  readonly totalEsicPaise: bigint;
  readonly totalEmployeeDeductionPaise: bigint;
  readonly totalEmployerContributionPaise: bigint;
  readonly totalNetWorkerTakeHomePaise: bigint;
  readonly totalCostToCompanyPaise: bigint;
  readonly workers: readonly WorkerStatutoryResult[];
}

export interface SerializedWorkerStatutory {
  readonly workerId: string;
  readonly basicPlusDaPaise: string;
  readonly grossWagePaise: string;
  readonly epfWageMode: EpfWageMode;
  readonly epfContributoryWagePaise: string;
  readonly epsContributoryWagePaise: string;
  readonly epsEligible: boolean;
  readonly employeeEpfPaise: string;
  readonly employerEpfSharePaise: string;
  readonly employerEpsPaise: string;
  readonly employerTotalEpfPaise: string;
  readonly esicEligible: boolean;
  readonly employeeEsicPaise: string;
  readonly employerEsicPaise: string;
  readonly totalEsicPaise: string;
  readonly totalEmployeeDeductionPaise: string;
  readonly totalEmployerContributionPaise: string;
  readonly netWorkerTakeHomePaise: string;
  readonly totalCostToCompanyPaise: string;
  readonly workerPlatformFeePaise: '0';
}

function assertNonNegativeBigInt(value: unknown, field: string): bigint {
  if (typeof value !== 'bigint') {
    throw new StatutoryCalcError('INVALID_BIGINT_MONEY', `${field} must be a BigInt`);
  }
  if (value < 0n) {
    throw new StatutoryCalcError('INVALID_WAGE_AMOUNT', `${field} must be >= 0n`);
  }
  return value;
}

function assertZeroWorkerPlatformFee(value: unknown, field: string): 0n {
  if (value === undefined) return WORKER_PLATFORM_FEE_REQUIRED_PAISE;
  if (typeof value !== 'bigint') {
    throw new StatutoryCalcError('NON_ZERO_WORKER_FEE', `${field} must be 0n`);
  }
  if (value !== 0n) {
    throw new StatutoryCalcError(
      'NON_ZERO_WORKER_FEE',
      `${field} violates permanent ₹0 worker platform fee invariant`
    );
  }
  return 0n;
}

/**
 * Pure BigInt half-up basis-points calculation: `roundHalfUp(amountPaise * bps / 10000)`.
 * Zero floating-point arithmetic.
 */
export function computeBigIntBpsHalfUp(amountPaise: bigint, bps: bigint): bigint {
  const safeAmount = assertNonNegativeBigInt(amountPaise, 'amountPaise');
  const safeBps = assertNonNegativeBigInt(bps, 'bps');
  return (safeAmount * safeBps + 5_000n) / 10_000n;
}

export function calculateWorkerEpfoEsic(input: WorkerStatutoryInput): WorkerStatutoryResult {
  if (!input || typeof input !== 'object') {
    throw new StatutoryCalcError('INVALID_INPUT', 'Worker statutory input must be an object');
  }
  if (typeof input.workerId !== 'string' || input.workerId.trim().length === 0) {
    throw new StatutoryCalcError('INVALID_WORKER_ID', 'workerId must be a non-empty string');
  }

  assertZeroWorkerPlatformFee(input.workerPlatformFeePaise, 'workerPlatformFeePaise');

  const basicPlusDaPaise = assertNonNegativeBigInt(input.basicPlusDaPaise, 'basicPlusDaPaise');
  const grossWagePaise = assertNonNegativeBigInt(input.grossWagePaise, 'grossWagePaise');
  if (basicPlusDaPaise > grossWagePaise) {
    throw new StatutoryCalcError(
      'INVALID_WAGE_BREAKUP',
      'basicPlusDaPaise cannot exceed grossWagePaise'
    );
  }

  const epfWageMode: EpfWageMode = input.epfWageMode ?? 'CAPPED_15000';
  if (epfWageMode !== 'CAPPED_15000' && epfWageMode !== 'ACTUAL_BASIC') {
    throw new StatutoryCalcError('INVALID_EPF_MODE', `Unsupported epfWageMode: ${String(epfWageMode)}`);
  }

  const epsEligible = input.epsEligible ?? true;
  if (typeof epsEligible !== 'boolean') {
    throw new StatutoryCalcError('INVALID_INPUT', 'epsEligible must be a boolean');
  }

  const epfContributoryWagePaise =
    epfWageMode === 'CAPPED_15000' && basicPlusDaPaise > EPF_BASIC_WAGE_CEILING_PAISE
      ? EPF_BASIC_WAGE_CEILING_PAISE
      : basicPlusDaPaise;

  const epsContributoryWagePaise = !epsEligible
    ? 0n
    : basicPlusDaPaise > EPF_BASIC_WAGE_CEILING_PAISE
      ? EPF_BASIC_WAGE_CEILING_PAISE
      : basicPlusDaPaise;

  const employeeEpfPaise = computeBigIntBpsHalfUp(epfContributoryWagePaise, EPF_EMPLOYEE_BPS);
  const employerTotalEpfPaise = computeBigIntBpsHalfUp(
    epfContributoryWagePaise,
    EPF_EMPLOYER_TOTAL_BPS
  );
  const employerEpsPaise = epsEligible
    ? computeBigIntBpsHalfUp(epsContributoryWagePaise, EPS_EMPLOYER_BPS)
    : 0n;

  // Deterministic split ensures employerEpfSharePaise + employerEpsPaise === employerTotalEpfPaise always
  const employerEpfSharePaise = employerTotalEpfPaise - employerEpsPaise;

  const esicEligible = grossWagePaise <= ESIC_GROSS_WAGE_CEILING_PAISE;
  const employeeEsicPaise = esicEligible
    ? computeBigIntBpsHalfUp(grossWagePaise, ESIC_EMPLOYEE_BPS)
    : 0n;
  const employerEsicPaise = esicEligible
    ? computeBigIntBpsHalfUp(grossWagePaise, ESIC_EMPLOYER_BPS)
    : 0n;
  const totalEsicPaise = employeeEsicPaise + employerEsicPaise;

  const totalEmployeeDeductionPaise = employeeEpfPaise + employeeEsicPaise;
  const totalEmployerContributionPaise =
    employerEpfSharePaise + employerEpsPaise + employerEsicPaise;
  const netWorkerTakeHomePaise = grossWagePaise - totalEmployeeDeductionPaise;
  const totalCostToCompanyPaise = grossWagePaise + totalEmployerContributionPaise;

  // Fail-closed mathematical reconciliation invariants
  if (employerEpfSharePaise < 0n) {
    throw new StatutoryCalcError('RECONCILIATION_ERROR', 'Employer EPF share cannot be negative');
  }
  if (employerEpfSharePaise + employerEpsPaise !== employerTotalEpfPaise) {
    throw new StatutoryCalcError('RECONCILIATION_ERROR', 'Employer EPF/EPS reconciliation mismatch');
  }
  if (employeeEsicPaise + employerEsicPaise !== totalEsicPaise) {
    throw new StatutoryCalcError('RECONCILIATION_ERROR', 'ESIC sum reconciliation mismatch');
  }
  if (netWorkerTakeHomePaise + totalEmployeeDeductionPaise !== grossWagePaise) {
    throw new StatutoryCalcError('RECONCILIATION_ERROR', 'Worker net wage reconciliation mismatch');
  }

  return {
    workerId: input.workerId.trim(),
    basicPlusDaPaise,
    grossWagePaise,
    epfWageMode,
    epfContributoryWagePaise,
    epsContributoryWagePaise,
    epsEligible,
    employeeEpfPaise,
    employerEpfSharePaise,
    employerEpsPaise,
    employerTotalEpfPaise,
    esicEligible,
    employeeEsicPaise,
    employerEsicPaise,
    totalEsicPaise,
    totalEmployeeDeductionPaise,
    totalEmployerContributionPaise,
    netWorkerTakeHomePaise,
    totalCostToCompanyPaise,
    workerPlatformFeePaise: 0n,
  };
}

export function calculatePayrollBatch(input: PayrollBatchInput): PayrollBatchResult {
  if (!input || typeof input !== 'object') {
    throw new StatutoryCalcError('INVALID_INPUT', 'Payroll batch input must be an object');
  }
  if (typeof input.batchId !== 'string' || input.batchId.trim().length === 0) {
    throw new StatutoryCalcError('INVALID_BATCH_ID', 'batchId must be a non-empty string');
  }
  assertZeroWorkerPlatformFee(input.workerPlatformFeePaise, 'batch.workerPlatformFeePaise');

  if (!Array.isArray(input.workers) || input.workers.length === 0) {
    throw new StatutoryCalcError('EMPTY_PAYROLL_BATCH', 'Payroll batch requires at least one worker');
  }

  const results: WorkerStatutoryResult[] = [];
  let esicCoveredCount = 0;
  let totalBasicPlusDaPaise = 0n;
  let totalGrossWagePaise = 0n;
  let totalEmployeeEpfPaise = 0n;
  let totalEmployerEpfSharePaise = 0n;
  let totalEmployerEpsPaise = 0n;
  let totalEmployerTotalEpfPaise = 0n;
  let totalEmployeeEsicPaise = 0n;
  let totalEmployerEsicPaise = 0n;
  let totalEsicPaise = 0n;
  let totalEmployeeDeductionPaise = 0n;
  let totalEmployerContributionPaise = 0n;
  let totalNetWorkerTakeHomePaise = 0n;
  let totalCostToCompanyPaise = 0n;

  for (const w of input.workers) {
    const r = calculateWorkerEpfoEsic(w);
    results.push(r);
    if (r.esicEligible) esicCoveredCount += 1;
    totalBasicPlusDaPaise += r.basicPlusDaPaise;
    totalGrossWagePaise += r.grossWagePaise;
    totalEmployeeEpfPaise += r.employeeEpfPaise;
    totalEmployerEpfSharePaise += r.employerEpfSharePaise;
    totalEmployerEpsPaise += r.employerEpsPaise;
    totalEmployerTotalEpfPaise += r.employerTotalEpfPaise;
    totalEmployeeEsicPaise += r.employeeEsicPaise;
    totalEmployerEsicPaise += r.employerEsicPaise;
    totalEsicPaise += r.totalEsicPaise;
    totalEmployeeDeductionPaise += r.totalEmployeeDeductionPaise;
    totalEmployerContributionPaise += r.totalEmployerContributionPaise;
    totalNetWorkerTakeHomePaise += r.netWorkerTakeHomePaise;
    totalCostToCompanyPaise += r.totalCostToCompanyPaise;
  }

  return {
    batchId: input.batchId.trim(),
    workerCount: results.length,
    esicCoveredCount,
    workerPlatformFeePaise: 0n,
    totalBasicPlusDaPaise,
    totalGrossWagePaise,
    totalEmployeeEpfPaise,
    totalEmployerEpfSharePaise,
    totalEmployerEpsPaise,
    totalEmployerTotalEpfPaise,
    totalEmployeeEsicPaise,
    totalEmployerEsicPaise,
    totalEsicPaise,
    totalEmployeeDeductionPaise,
    totalEmployerContributionPaise,
    totalNetWorkerTakeHomePaise,
    totalCostToCompanyPaise,
    workers: results,
  };
}

export function serializeWorkerStatutory(r: WorkerStatutoryResult): SerializedWorkerStatutory {
  return {
    workerId: r.workerId,
    basicPlusDaPaise: r.basicPlusDaPaise.toString(10),
    grossWagePaise: r.grossWagePaise.toString(10),
    epfWageMode: r.epfWageMode,
    epfContributoryWagePaise: r.epfContributoryWagePaise.toString(10),
    epsContributoryWagePaise: r.epsContributoryWagePaise.toString(10),
    epsEligible: r.epsEligible,
    employeeEpfPaise: r.employeeEpfPaise.toString(10),
    employerEpfSharePaise: r.employerEpfSharePaise.toString(10),
    employerEpsPaise: r.employerEpsPaise.toString(10),
    employerTotalEpfPaise: r.employerTotalEpfPaise.toString(10),
    esicEligible: r.esicEligible,
    employeeEsicPaise: r.employeeEsicPaise.toString(10),
    employerEsicPaise: r.employerEsicPaise.toString(10),
    totalEsicPaise: r.totalEsicPaise.toString(10),
    totalEmployeeDeductionPaise: r.totalEmployeeDeductionPaise.toString(10),
    totalEmployerContributionPaise: r.totalEmployerContributionPaise.toString(10),
    netWorkerTakeHomePaise: r.netWorkerTakeHomePaise.toString(10),
    totalCostToCompanyPaise: r.totalCostToCompanyPaise.toString(10),
    workerPlatformFeePaise: '0',
  };
}
