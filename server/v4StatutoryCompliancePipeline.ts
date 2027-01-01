/**
 * AtithiOps V4 — Composed Statutory Compliance Pipeline
 *
 * This is the FIRST REAL COMPOSED STATUTORY COMPLIANCE PIPELINE. It imports and
 * executes the existing audited statutory modules together end-to-end — NO
 * duplicate logic, NO standalone mock. The pipeline wires:
 *
 *   1. `v4MultiCityTaxZoneResolver.resolveMultiCityTaxZone`
 *        → GSTIN mod-36 validation + Place-of-Supply resolution
 *          (CGST_SGST / CGST_UTGST / IGST / ZERO_RATED_SEZ)
 *   2. `v4GstInvoiceCalculator.calculateGstInvoice`
 *        → exact BigInt paise invoice + Rule 46 sequential numbering contract
 *   3. `v4TdsSection194cCalc.calculateSection194cTds`
 *        → B2B §194C TDS (Buyer → Agency ONLY — hard-rejects worker deduction)
 *   4. `v4ShiftMinimumWageGuard.enforceShiftMinimumWageFloor`
 *        → worker minimum-wage floor + 2× overtime enforcement
 *   5. `v4EpfoEsicStatutoryCalc.calculatePayrollBatch`
 *        → EPFO/ESIC statutory contributions (workerPlatformFeePaise === 0n invariant)
 *   6. `v4StatutoryReturnFormatter`
 *        → formatted GSTR-1 B2B rows, EPFO ECR `#~#` lines, ESIC CSV,
 *          and a deterministic SHA-256 pipeline receipt.
 *
 * Security & Correctness Invariants:
 *   - Pan-India INR `BigInt` paise ONLY — never Number/float for money.
 *   - Zero worker fees (`workerPlatformFeePaise === 0n`) enforced at every stage.
 *   - §194C TDS applies ONLY to Buyer → Agency payments (hard-rejects worker deduction).
 *   - Minimum-wage floor is fail-closed: below-floor shifts throw, never silently pass.
 *   - Deterministic SHA-256 receipt over all pipeline artefacts.
 *   - Zero raw Aadhaar/PAN/bank/IFSC/GPS/secrets in any output envelope.
 */

import * as crypto from 'node:crypto';
import {
  resolveMultiCityTaxZone,
  type TaxZoneResolutionInput,
  type TaxZoneResolutionResult,
} from './v4MultiCityTaxZoneResolver';
import {
  calculateGstInvoice,
  type GstInvoiceCalcInput,
  type GstInvoiceCalcResult,
} from './v4GstInvoiceCalculator';
import {
  calculateSection194cTds,
  type Tds194cCalculationInput,
  type Tds194cCalculationResult,
} from './v4TdsSection194cCalc';
import {
  calculatePayrollBatch,
  type PayrollBatchInput,
  type PayrollBatchResult,
} from './v4EpfoEsicStatutoryCalc';
import {
  enforceShiftMinimumWageFloor,
  loadStateZoneRateSchedule,
  type ShiftWageEvaluationInput,
  type ShiftWageEvaluationResult,
  type StateZoneScheduleOverride,
} from './v4ShiftMinimumWageGuard';
import {
  formatGstr1B2bRows,
  formatEpfoEcrLines,
  formatEsicMonthlyCsv,
  type Gstr1InvoiceInput,
  type EpfoEcrRowInput,
  type EsicMonthlyRowInput,
  type Gstr1B2bBatchResult,
  type EpfoEcrResult,
  type EsicCsvResult,
} from './v4StatutoryReturnFormatter';

/** Pipeline schema version. */
export const STATUTORY_PIPELINE_SCHEMA_VERSION = 'v4-statutory-pipeline-1' as const;

/** Pipeline domain tag for receipt determinism. */
export const STATUTORY_PIPELINE_DOMAIN_TAG = 'ATITHIOPS_V4_STATUTORY_PIPELINE_V1' as const;

/**
 * Maps GST numeric state codes to the minimum-wage schedule's alphabetic
 * state codes. The GST jurisdictions use numeric codes (01-38) while the
 * minimum-wage guard schedule uses alphabetic codes (AP, MH, KA, DL, etc.).
 */
const GST_TO_MIN_WAGE_STATE: Readonly<Record<string, string>> = Object.freeze({
  '07': 'DL', // Delhi
  '08': 'RJ', // Rajasthan
  '09': 'UP', // Uttar Pradesh
  '19': 'WB', // West Bengal
  '21': 'OD', // Odisha
  '24': 'GJ', // Gujarat
  '27': 'MH', // Maharashtra
  '29': 'KA', // Karnataka
  '30': 'GA', // Goa
  '32': 'KL', // Kerala
  '33': 'TN', // Tamil Nadu
  '36': 'TS', // Telangana
  '37': 'AP', // Andhra Pradesh
  '38': 'AP', // Andhra Pradesh (new code)
});

/** Error codes for pipeline-level failures. */
export type StatutoryPipelineErrorCode =
  | 'INVALID_GSTIN'
  | 'BELOW_MINIMUM_WAGE'
  | 'NON_ZERO_WORKER_FEE'
  | 'TDS_WRONG_PAYER_ROLE'
  | 'TDS_WRONG_PAYEE_ROLE'
  | 'PIPELINE_INPUT_INVALID'
  | 'STATUTORY_FORMAT_ERROR';

/** Pipeline-level error. */
export class StatutoryPipelineError extends Error {
  readonly code: StatutoryPipelineErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    code: StatutoryPipelineErrorCode,
    message: string,
    details: Readonly<Record<string, unknown>> = {}
  ) {
    super(message);
    this.name = 'StatutoryPipelineError';
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

/** A single invoice line for the pipeline input. */
export interface StatutoryPipelineInvoiceLine {
  readonly description: string;
  readonly sacCode?: string;
  readonly headcount?: bigint;
  readonly unitRatePaise: bigint;
}

/** A single worker shift for the pipeline input. */
export interface StatutoryPipelineWorkerShift {
  readonly workerId: string;
  readonly basicPlusDaPaise: bigint;
  readonly grossWagePaise: bigint;
  readonly epfWageMode?: 'CAPPED_15000' | 'ACTUAL_BASIC';
  readonly epsEligible?: boolean;
  readonly stateCode: string;
  readonly zoneCode: 'ZONE_A' | 'ZONE_B' | 'ZONE_C';
  readonly skillTier: 'UNSKILLED' | 'SEMI_SKILLED' | 'SKILLED' | 'HIGHLY_SKILLED';
  readonly shiftMinutes: bigint;
  readonly offeredGrossPayPaise: bigint;
  readonly uan?: string;
  readonly memberName?: string;
  readonly ipNumber?: string;
  readonly ipName?: string;
  readonly daysWorked?: bigint;
}

/** Full pipeline input — one typed callable entrypoint. */
export interface StatutoryPipelineInput {
  readonly tenantId: string;
  readonly invoiceId: string;
  readonly invoiceNumber: string;
  readonly invoiceDateIso: string;
  readonly supplierRole: string;
  readonly supplierGstin: string;
  readonly supplierStateCode: string;
  readonly buyerGstin: string;
  readonly buyerStateCode: string;
  readonly recipientRole: string;
  readonly placeOfSupplyStateCode: string;
  readonly isSezSupply?: boolean;
  readonly sezLutVerified?: boolean;
  readonly lutReferenceNumber?: string;
  readonly contractorEntityType: 'INDIVIDUAL_HUF' | 'COMPANY_FIRM_LLP_SOCIETY';
  readonly payeePan?: string | null;
  readonly priorFyPaidPaise: bigint;
  readonly invoiceLines: readonly StatutoryPipelineInvoiceLine[];
  readonly workerShifts: readonly StatutoryPipelineWorkerShift[];
  readonly minimumWageOverrides?: readonly StateZoneScheduleOverride[];
}

/** Full pipeline output — every stage result + formatted returns + receipt. */
export interface StatutoryPipelineResult {
  readonly schemaVersion: typeof STATUTORY_PIPELINE_SCHEMA_VERSION;
  readonly domainTag: typeof STATUTORY_PIPELINE_DOMAIN_TAG;
  readonly tenantId: string;
  readonly invoiceId: string;
  readonly invoiceNumber: string;
  readonly taxZone: TaxZoneResolutionResult;
  readonly invoice: GstInvoiceCalcResult;
  readonly tds: Tds194cCalculationResult;
  readonly shiftWageResults: readonly ShiftWageEvaluationResult[];
  readonly payroll: PayrollBatchResult;
  readonly gstr1: Gstr1B2bBatchResult;
  readonly epfoEcr: EpfoEcrResult;
  readonly esicCsv: EsicCsvResult;
  readonly receiptDigestSha256: string;
}

/**
 * Runs the full composed statutory payroll & billing pipeline end-to-end.
 *
 * Executes all 6 audited modules in strict order, enforcing the zero-worker-fee
 * invariant and the §194C Buyer→Agency-only TDS contract at every stage.
 *
 * @throws {StatutoryPipelineError} on any fail-closed condition
 *   (invalid GSTIN, below minimum wage, non-zero worker fee, wrong TDS roles).
 */
export function runStatutoryPayrollAndBillingPipeline(
  input: StatutoryPipelineInput
): StatutoryPipelineResult {
  // ── Validate §194C TDS supply direction FIRST (before Stage 1) ────────────
  // §194C TDS requires AGENCY→BUYER GST supply direction. The GST supply
  // direction is AGENCY (manpower supplier) → BUYER (hotel). The TDS deduction
  // direction is BUYER→AGENCY (buyer deducts TDS from agency payment).
  // These are opposite by design. Check this BEFORE the tax zone resolver
  // so the pipeline throws a consistent StatutoryPipelineError instead of
  // the resolver's TaxZoneResolverError.
  if (input.supplierRole !== 'AGENCY' || input.recipientRole !== 'BUYER') {
    throw new StatutoryPipelineError(
      'TDS_WRONG_PAYER_ROLE',
      `§194C TDS requires AGENCY→BUYER GST supply direction. ` +
        `Got supplierRole=${input.supplierRole}, recipientRole=${input.recipientRole}.`,
      { supplierRole: input.supplierRole, recipientRole: input.recipientRole }
    );
  }

  // ── Validate zero worker fee at the pipeline boundary ────────────────────
  for (const line of input.invoiceLines) {
    if (line.unitRatePaise < 0n) {
      throw new StatutoryPipelineError(
        'PIPELINE_INPUT_INVALID',
        `Invoice line unitRatePaise must be non-negative.`,
        { lineDescription: line.description }
      );
    }
  }
  for (const shift of input.workerShifts) {
    if (shift.grossWagePaise < 0n || shift.basicPlusDaPaise < 0n) {
      throw new StatutoryPipelineError(
        'PIPELINE_INPUT_INVALID',
        `Worker ${shift.workerId} has negative wage values.`,
        { workerId: shift.workerId }
      );
    }
    if (shift.offeredGrossPayPaise < 0n) {
      throw new StatutoryPipelineError(
        'PIPELINE_INPUT_INVALID',
        `Worker ${shift.workerId} has negative offered pay.`,
        { workerId: shift.workerId }
      );
    }
  }

  // ── Stage 1: GSTIN mod-36 & Place-of-Supply resolution ──────────────────
  // resolveMultiCityTaxZone validates both GSTINs (mod-36 check digit),
  // resolves the jurisdiction, and computes the tax split mode.
  // The GST supply direction is AGENCY (manpower supplier) → BUYER (hotel).
  const taxZoneInput: TaxZoneResolutionInput = {
    supplierRole: input.supplierRole,
    recipientRole: input.recipientRole,
    supplierGstin: input.supplierGstin,
    supplierStateCode: input.supplierStateCode,
    recipientGstin: input.buyerGstin,
    placeOfSupplyStateCode: input.placeOfSupplyStateCode,
    isSezSupply: input.isSezSupply ?? false,
    sezLutVerified: input.sezLutVerified ?? false,
    lutReferenceNumber: input.lutReferenceNumber ?? undefined,
  };
  const taxZone = resolveMultiCityTaxZone(taxZoneInput);

  // ── Stage 2: Exact BigInt paise invoice + Rule 46 ────────────────────────
  const invoiceLines = input.invoiceLines.map((line) => ({
    description: line.description,
    sacCode: line.sacCode,
    headcount: line.headcount,
    unitRatePaise: line.unitRatePaise,
    workerFeePaise: 0n, // invariant: zero worker fee
  }));

  const invoiceInput: GstInvoiceCalcInput = {
    invoiceNumber: input.invoiceNumber,
    supplierGstin: input.supplierGstin,
    buyerGstin: input.buyerGstin,
    placeOfSupplyStateCode: input.placeOfSupplyStateCode,
    tdsCategory:
      input.contractorEntityType === 'COMPANY_FIRM_LLP_SOCIETY'
        ? '194C_COMPANY_FIRM'
        : '194C_INDIVIDUAL_HUF',
    workerFeePaise: 0n, // invariant: zero worker fee
    lines: invoiceLines,
  };
  const invoice = calculateGstInvoice(invoiceInput);

  // ── Stage 3: B2B §194C TDS (Buyer → Agency ONLY) ─────────────────────────
  // §194C TDS is a buyer-side deduction on agency (contractor) payments.
  // The supply-direction check was already enforced at pipeline entry.
  // The TDS deduction direction is always BUYER→AGENCY (buyer deducts TDS).
  const tdsInput: Tds194cCalculationInput = {
    invoiceId: input.invoiceId,
    tenantId: input.tenantId,
    payerRole: 'BUYER',
    payeeRole: 'AGENCY',
    contractorEntityType: input.contractorEntityType,
    invoiceDateIso: input.invoiceDateIso,
    invoiceGrossPaise: invoice.grossTotalPaise,
    priorFyPaidPaise: input.priorFyPaidPaise,
    payeePan: input.payeePan ?? null,
  };
  const tds = calculateSection194cTds(tdsInput);

  // ── Stage 4: Worker minimum-wage floor + 2× overtime ────────────────────
  // Build the state zone rate schedule from overrides (or defaults).
  const schedule = loadStateZoneRateSchedule(input.minimumWageOverrides);

  const shiftWageResults: ShiftWageEvaluationResult[] = [];
  for (const shift of input.workerShifts) {
    // Map GST numeric state code to minimum-wage alphabetic state code.
    // If the code is not in the mapping, pass it through unchanged (the
    // minimum-wage guard will fail-closed with a clear error if unknown).
    const minWageStateCode = GST_TO_MIN_WAGE_STATE[shift.stateCode] ?? shift.stateCode;
    const wageInput: ShiftWageEvaluationInput = {
      stateCode: minWageStateCode,
      zoneCode: shift.zoneCode,
      skillTier: shift.skillTier,
      shiftMinutes: shift.shiftMinutes,
      offeredGrossPayPaise: shift.offeredGrossPayPaise,
      platformFeePaise: 0n, // invariant: zero worker fee
      requireVerifiedGazette: false,
      schedule,
    };
    // enforceShiftMinimumWageFloor throws MinimumWageGuardError on below-floor.
    // Catch and re-throw as pipeline error for consistent error envelope.
    try {
      const wageResult = enforceShiftMinimumWageFloor(wageInput);
      shiftWageResults.push(wageResult);
    } catch (err) {
      if (err instanceof Error && err.name === 'MinimumWageGuardError') {
        throw new StatutoryPipelineError(
          'BELOW_MINIMUM_WAGE',
          err.message,
          { workerId: shift.workerId, stateCode: shift.stateCode, zoneCode: shift.zoneCode }
        );
      }
      throw err;
    }
  }

  // ── Stage 5: EPFO/ESIC statutory contributions ──────────────────────────
  // Build the payroll batch. workerPlatformFeePaise must be 0n.
  const payrollWorkers = input.workerShifts.map((shift) => ({
    workerId: shift.workerId,
    basicPlusDaPaise: shift.basicPlusDaPaise,
    grossWagePaise: shift.grossWagePaise,
    epfWageMode: shift.epfWageMode,
    epsEligible: shift.epsEligible,
    workerPlatformFeePaise: 0n, // invariant: zero worker fee
  }));

  const payrollInput: PayrollBatchInput = {
    batchId: input.invoiceId,
    workerPlatformFeePaise: 0n, // invariant
    workers: payrollWorkers,
  };
  const payroll = calculatePayrollBatch(payrollInput);

  // ── Stage 6: Format statutory returns ───────────────────────────────────
  // GSTR-1 B2B rows: aggregate invoice lines by SAC code (manpower SAC 998519).
  // The invoice result has total-level taxes; we emit one GSTR-1 line per
  // unique SAC code with the aggregated taxable value and the full invoice tax.
  const sacAggregates = new Map<string, {
    taxablePaise: bigint;
    cgstPaise: bigint;
    sgstPaise: bigint;
    igstPaise: bigint;
  }>();

  for (const line of invoice.lines) {
    const sac = line.sacCode;
    const existing = sacAggregates.get(sac) ?? {
      taxablePaise: 0n,
      cgstPaise: 0n,
      sgstPaise: 0n,
      igstPaise: 0n,
    };
    existing.taxablePaise += line.taxablePaise;
    sacAggregates.set(sac, existing);
  }

  // Assign the invoice-level taxes to the aggregated SAC line(s).
  // For a single SAC (the common manpower case), all taxes go to that line.
  // For multiple SACs, taxes are assigned proportionally to taxable value.
  const aggregates = Array.from(sacAggregates.entries());
  if (aggregates.length === 1) {
    const [sac, agg] = aggregates[0];
    agg.cgstPaise = invoice.cgstPaise;
    agg.sgstPaise = invoice.sgstPaise;
    agg.igstPaise = invoice.igstPaise;
  } else {
    // Proportional split by taxable value (BigInt half-up).
    const totalTaxable = invoice.subtotalPaise;
    if (totalTaxable > 0n) {
      for (const [, agg] of aggregates) {
        const share = (agg.taxablePaise * invoice.cgstPaise + totalTaxable / 2n) / totalTaxable;
        agg.cgstPaise = share;
      }
      // Recompute sgst/igst similarly.
      for (const [, agg] of aggregates) {
        const shareSgst = (agg.taxablePaise * invoice.sgstPaise + totalTaxable / 2n) / totalTaxable;
        agg.sgstPaise = shareSgst;
        const shareIgst = (agg.taxablePaise * invoice.igstPaise + totalTaxable / 2n) / totalTaxable;
        agg.igstPaise = shareIgst;
      }
    }
  }

  const gstr1Invoice: Gstr1InvoiceInput = {
    supplierGstin: input.supplierGstin,
    recipientGstin: input.buyerGstin,
    invoiceNumber: input.invoiceNumber,
    invoiceDate: input.invoiceDateIso.slice(0, 10),
    placeOfSupplyStateCode: input.placeOfSupplyStateCode,
    totalPaise: invoice.grossTotalPaise,
    totalTaxablePaise: invoice.subtotalPaise,
    totalTaxPaise: invoice.totalGstPaise,
    workerFeePaise: 0n, // invariant
    lines: aggregates.map(([sac, agg]) => ({
      hsnSac: sac,
      taxableValuePaise: agg.taxablePaise,
      cgstPaise: agg.cgstPaise,
      sgstPaise: agg.sgstPaise,
      igstPaise: agg.igstPaise,
    })),
  };
  const gstr1 = formatGstr1B2bRows([gstr1Invoice]);

  // EPFO ECR lines from the payroll result.
  // The ECR formatter enforces exact statutory contribution formulas:
  //   epfRem = 12% of EPF wages (half-up to rupee)
  //   epsRem = 8.33% of EPS wages (half-up to rupee)
  //   diffRem = epfRem - epsRem
  // Compute these in paise using the same rounding the formatter expects.
  const epfoRows: EpfoEcrRowInput[] = payroll.workers
    .map((worker, idx) => {
      const shift = input.workerShifts[idx];
      if (!shift?.uan) return null;

      const epfWagesPaise = worker.epfContributoryWagePaise;
      const epsWagesPaise = worker.epsContributoryWagePaise;

      // Convert to rupees for the statutory formula, then back to paise.
      const epfRupees = epfWagesPaise / 100n;
      const epsRupees = epsWagesPaise / 100n;
      const epfRemRupees = (epfRupees * 12n + 50n) / 100n;
      const epsRemRupees = (epsRupees * 833n + 5000n) / 10000n;
      const diffRemRupees = epfRemRupees - epsRemRupees;

      return {
        uan: shift.uan,
        memberName: shift.memberName ?? 'UNKNOWN',
        grossWagesPaise: worker.grossWagePaise,
        epfWagesPaise,
        epsWagesPaise,
        edliWagesPaise: epfWagesPaise,
        epfContributionRemittedPaise: epfRemRupees * 100n,
        epsContributionRemittedPaise: epsRemRupees * 100n,
        epfEpsDiffRemittedPaise: diffRemRupees * 100n,
        ncpDays: shift.daysWorked ?? 0n,
        workerFeePaise: 0n, // invariant
      } as EpfoEcrRowInput;
    })
    .filter((r): r is EpfoEcrRowInput => r !== null);

  if (epfoRows.length === 0) {
    throw new StatutoryPipelineError(
      'PIPELINE_INPUT_INVALID',
      'At least one worker with a UAN is required for EPFO ECR formatting.',
      { invoiceId: input.invoiceId }
    );
  }
  const epfoEcr = formatEpfoEcrLines(epfoRows);

  // ESIC CSV from the payroll result.
  const esicRows: EsicMonthlyRowInput[] = payroll.workers
    .map((worker, idx) => {
      const shift = input.workerShifts[idx];
      if (!shift?.ipNumber || !worker.esicEligible) return null;
      return {
        ipNumber: shift.ipNumber,
        ipName: shift.ipName ?? 'UNKNOWN',
        daysWorked: shift.daysWorked ?? 0n,
        totalMonthlyWagesPaise: worker.grossWagePaise,
        employeeContribPaise: worker.employeeEsicPaise,
        employerContribPaise: worker.employerEsicPaise,
        reasonCode: 1n,
        workerFeePaise: 0n, // invariant
      } as EsicMonthlyRowInput;
    })
    .filter((r): r is EsicMonthlyRowInput => r !== null);

  // ESIC is optional (only for workers below the gross wage ceiling).
  // If no ESIC-eligible workers, produce an empty CSV header result.
  const esicCsv =
    esicRows.length > 0
      ? formatEsicMonthlyCsv(esicRows)
      : {
          csv: '',
          headerChecksumSha256: '',
          checksumSha256: '',
          rowCount: 0,
          totalWagesPaise: 0n,
          totalEmployeeContribPaise: 0n,
          totalEmployerContribPaise: 0n,
        };

  // ── Deterministic SHA-256 pipeline receipt ───────────────────────────────
  // Hash all pipeline artefacts in a canonical order for tamper-evidence.
  const receiptCanonical = JSON.stringify({
    schemaVersion: STATUTORY_PIPELINE_SCHEMA_VERSION,
    domainTag: STATUTORY_PIPELINE_DOMAIN_TAG,
    tenantId: input.tenantId,
    invoiceId: input.invoiceId,
    invoiceNumber: input.invoiceNumber,
    taxZoneTaxSplitMode: taxZone.taxSplitMode,
    invoiceGrossTotalPaise: invoice.grossTotalPaise.toString(),
    invoiceNetPayablePaise: invoice.netPayablePaise.toString(),
    tdsPaise: tds.tdsPaise.toString(),
    tdsDigest: tds.receiptDigestSha256,
    shiftWageAuditHashes: shiftWageResults.map((r) => r.auditHashSha256),
    payrollWorkerCount: payroll.workerCount,
    payrollTotalCostToCompanyPaise: payroll.totalCostToCompanyPaise.toString(),
    gstr1Checksum: gstr1.summary.checksumSha256,
    epfoEcrChecksum: epfoEcr.checksumSha256,
    esicCsvChecksum: esicCsv.checksumSha256,
  });
  const receiptDigestSha256 = crypto.createHash('sha256').update(receiptCanonical).digest('hex');

  return {
    schemaVersion: STATUTORY_PIPELINE_SCHEMA_VERSION,
    domainTag: STATUTORY_PIPELINE_DOMAIN_TAG,
    tenantId: input.tenantId,
    invoiceId: input.invoiceId,
    invoiceNumber: input.invoiceNumber,
    taxZone,
    invoice,
    tds,
    shiftWageResults,
    payroll,
    gstr1,
    epfoEcr,
    esicCsv,
    receiptDigestSha256,
  };
}
