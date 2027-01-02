/**
 * AtithiOps V12.2 — Commercial & Pricing Calculation Engine
 * All monetary amounts are represented strictly as INTEGER PAISE (1 INR = 100 paise)
 * to eliminate IEEE-754 floating-point drift across invoices, splits, and taxes.
 */

import { rupeesToPaiseRounded, shiftDecimalRounded } from './decimalShift';

export type Paise = number;

export const INR = (rupees: number): Paise => rupeesToPaiseRounded(rupees);

function formatIndianRupeesDigits(rupees: bigint): string {
  const digits = rupees.toString();
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${digits.slice(-3)}`;
}

export const formatINR = (paise: Paise | bigint, decimals = 2): string => {
  const safeDecimals = Number.isFinite(decimals) ? Math.max(0, Math.min(20, Math.trunc(decimals))) : 2;
  const wholePaise =
    typeof paise === 'bigint'
      ? paise
      : Number.isFinite(paise)
        ? BigInt(Number.isInteger(paise) ? paise : Math.round(paise))
        : 0n;
  const isNegative = wholePaise < 0n;
  const absPaise = isNegative ? -wholePaise : wholePaise;

  let rupees = absPaise / 100n;
  const remPaise = absPaise % 100n;
  let frac = '';
  let hasNonZeroMagnitude = absPaise > 0n;

  if (safeDecimals === 0) {
    if (remPaise >= 50n) rupees += 1n;
    hasNonZeroMagnitude = rupees > 0n;
  } else if (safeDecimals === 1) {
    const roundedTenths = (absPaise + 5n) / 10n;
    rupees = roundedTenths / 10n;
    frac = (roundedTenths % 10n).toString();
    hasNonZeroMagnitude = roundedTenths > 0n;
  } else {
    frac = remPaise.toString().padStart(2, '0') + '0'.repeat(safeDecimals - 2);
  }

  const sign = isNegative && hasNonZeroMagnitude ? '-' : '';
  const grouped = formatIndianRupeesDigits(rupees);
  return safeDecimals === 0 ? `${sign}₹${grouped}` : `${sign}₹${grouped}.${frac}`;
};

export function assertIntegerPaise(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer in paise. Received: ${value}`);
  }
}

export type RecoveryDisqualifier =
  | 'NONE'
  | 'FAILED_RECOVERY'
  | 'UNVERIFIED_RECOVERY'
  | 'ORDINARY_COLLECTION'
  | 'PREPAID_AMOUNT'
  | 'DISPUTED_RECOVERY'
  | 'DUPLICATE_RECOVERY'
  | 'PREVIOUSLY_RECOGNIZED'
  | 'REVERSED_RECOVERY'
  | 'ARTIFICIALLY_ATTRIBUTED';

export const RECOVERY_DISQUALIFIER_LABELS: Record<RecoveryDisqualifier, string> = {
  NONE: 'Eligible (independently verified incremental net recovery)',
  FAILED_RECOVERY: 'Failed recovery attempt (₹0 fee)',
  UNVERIFIED_RECOVERY: 'Unverified recovery claim (₹0 fee)',
  ORDINARY_COLLECTION: 'Ordinary payment collection (₹0 fee)',
  PREPAID_AMOUNT: 'Prepaid / booking-advance amount (₹0 fee)',
  DISPUTED_RECOVERY: 'Disputed recovery under review (₹0 fee)',
  DUPLICATE_RECOVERY: 'Duplicate recovery event (₹0 fee)',
  PREVIOUSLY_RECOGNIZED: 'Previously recognized recovery (₹0 fee)',
  REVERSED_RECOVERY: 'Reversed / clawed-back recovery (₹0 fee)',
  ARTIFICIALLY_ATTRIBUTED: 'Artificially attributed savings (₹0 fee)',
};

export interface Tier1Result {
  acceptedReports: number;
  fixedPlusVariablePaise: Paise;
  linearCapPaise: Paise;
  bindingBranch: 'ZERO' | 'LINEAR_RAMP' | 'HYBRID_BASE_PLUS_UNIT';
  feePaise: Paise;
  effectivePerReportPaise: Paise;
  marginalNextReportPaise: Paise;
}

/**
 * V12.2 Tier 1 Fee Formula:
 * When u = 0: Fee = ₹0
 * When u >= 1: Fee = min(₹230 + ₹22u, max(0, ₹45u - ₹11))
 *
 * Crossover math: 230 + 22u = 45u - 11 => 23u = 241 => u ≈ 10.478
 * - For 1 <= u <= 10: LINEAR_RAMP binds (₹45u - ₹11)
 * - For u >= 11: HYBRID_BASE_PLUS_UNIT binds (₹230 + ₹22u)
 */
export function calculateTier1Fee(uRaw: number): Tier1Result {
  const u = Math.floor(uRaw);
  if (!Number.isSafeInteger(u) || u < 0) {
    throw new Error(`Accepted report count must be a non-negative integer. Received: ${uRaw}`);
  }
  if (u === 0) {
    return {
      acceptedReports: 0,
      fixedPlusVariablePaise: 0,
      linearCapPaise: 0,
      bindingBranch: 'ZERO',
      feePaise: 0,
      effectivePerReportPaise: 0,
      marginalNextReportPaise: 3400, // u=1 yields ₹34
    };
  }

  const fixedPlusVariablePaise = 23000 + 2200 * u; // ₹230 + ₹22u
  const linearCapPaise = Math.max(0, 4500 * u - 1100); // max(0, ₹45u - ₹11)
  const isLinearBinding = linearCapPaise <= fixedPlusVariablePaise;
  const feePaise = isLinearBinding ? linearCapPaise : fixedPlusVariablePaise;

  const nextU = u + 1;
  const nextFee = Math.min(23000 + 2200 * nextU, Math.max(0, 4500 * nextU - 1100));

  return {
    acceptedReports: u,
    fixedPlusVariablePaise,
    linearCapPaise,
    bindingBranch: isLinearBinding ? 'LINEAR_RAMP' : 'HYBRID_BASE_PLUS_UNIT',
    feePaise,
    effectivePerReportPaise: Math.round(feePaise / u),
    marginalNextReportPaise: nextFee - feePaise,
  };
}

export interface Tier2Input {
  grossRecoveredPaise: Paise;
  directRecoveryExpensePaise: Paise;
  crossInvoiceExpensePaise: Paise;
  priorRecognizedPaise: Paise;
  disqualifier: RecoveryDisqualifier;
  independentlyVerified: boolean;
}

export interface Tier2Result {
  eligible: boolean;
  reason: string;
  incrementalNetRecoveryPaise: Paise;
  platformSharePaise: Paise; // 55% (floored conservatively toward customer/operator)
  operatorSharePaise: Paise; // 45% (remainder so sum === incrementalNetRecoveryPaise)
}

/**
 * V12.2 Tier 2 Split:
 * Platform = 55% of independently verified incremental net recovery.
 * Operator = 45% (receives any odd-paisa rounding remainder so platform never over-takes).
 * Strict invariant: platformSharePaise + operatorSharePaise === incrementalNetRecoveryPaise.
 */
export function calculateTier2Split(input: Tier2Input): Tier2Result {
  assertIntegerPaise(input.grossRecoveredPaise, 'grossRecoveredPaise');
  assertIntegerPaise(input.directRecoveryExpensePaise, 'directRecoveryExpensePaise');
  assertIntegerPaise(input.crossInvoiceExpensePaise, 'crossInvoiceExpensePaise');
  assertIntegerPaise(input.priorRecognizedPaise, 'priorRecognizedPaise');

  if (input.disqualifier !== 'NONE') {
    return {
      eligible: false,
      reason: RECOVERY_DISQUALIFIER_LABELS[input.disqualifier],
      incrementalNetRecoveryPaise: 0,
      platformSharePaise: 0,
      operatorSharePaise: 0,
    };
  }

  if (!input.independentlyVerified) {
    return {
      eligible: false,
      reason: 'Recovery lacks independent evidence verification (₹0 fee).',
      incrementalNetRecoveryPaise: 0,
      platformSharePaise: 0,
      operatorSharePaise: 0,
    };
  }

  const incrementalNet =
    input.grossRecoveredPaise -
    input.directRecoveryExpensePaise -
    input.crossInvoiceExpensePaise -
    input.priorRecognizedPaise;

  if (incrementalNet <= 0) {
    return {
      eligible: false,
      reason: 'Incremental net recovery is zero or negative after expenses and prior recognition.',
      incrementalNetRecoveryPaise: 0,
      platformSharePaise: 0,
      operatorSharePaise: 0,
    };
  }

  // Exact integer math: floor(55 * net / 100) so platform never rounds up past 55%
  const platformSharePaise = Math.floor((incrementalNet * 55) / 100);
  const operatorSharePaise = incrementalNet - platformSharePaise;

  return {
    eligible: true,
    reason: 'Eligible — split strictly 55% platform / 45% operator (remainder favors operator).',
    incrementalNetRecoveryPaise: incrementalNet,
    platformSharePaise,
    operatorSharePaise,
  };
}

export interface TaxCalculationResult {
  taxableValuePaise: Paise;
  gst18Paise: Paise; // 18% GST — SAC 998513 / 998514 / 998519 / 998596 / 998315 pending CA confirmation (no predetermined 998434 SaaS SAC)
  cgst9Paise: Paise;
  sgst9Paise: Paise;
  ecoTcs05Paise: Paise; // GST Sec 52 TCS = 0.5% (effective July 2024)
  tds194O01Paise: Paise; // §393 (Income-tax Act 2025, formerly 194-O — CA confirmation required) TDS = 0.1% (exempt if individual/HUF <= ₹5L)
  grossInvoiceTotalPaise: Paise;
}

export function calculateIndianPlatformTaxes(
  taxableValuePaise: Paise,
  options: { isEcoMarketplaceMode: boolean; isIndividualUnder5L: boolean }
): TaxCalculationResult {
  assertIntegerPaise(taxableValuePaise, 'taxableValuePaise');
  const safeTaxable = Math.max(0, taxableValuePaise);
  const gst18Paise = Math.round((safeTaxable * 18) / 100);
  const cgst9Paise = Math.floor(gst18Paise / 2);
  const sgst9Paise = gst18Paise - cgst9Paise;

  const ecoTcs05Paise = options.isEcoMarketplaceMode
    ? Math.round((safeTaxable * 5) / 1000)
    : 0;

  const tds194O01Paise =
    options.isEcoMarketplaceMode && !options.isIndividualUnder5L
      ? Math.round((safeTaxable * 1) / 1000)
      : 0;

  return {
    taxableValuePaise: safeTaxable,
    gst18Paise,
    cgst9Paise,
    sgst9Paise,
    ecoTcs05Paise,
    tds194O01Paise,
    grossInvoiceTotalPaise: safeTaxable + gst18Paise,
  };
}

export interface OperatorEligibilityInput {
  operatorGrossMarginBeforeTier1Paise: Paise;
  acceptedReports: number;
  projectedTier2OperatorSharePaise: Paise; // Explicitly EXCLUDED from eligibility gate!
  workerWelfareCompliant: boolean;
  minimumReserveFunded: boolean;
  kycVerified: boolean;
}

export interface OperatorEligibilityResult {
  eligible: boolean;
  tier1FeePaise: Paise;
  standaloneNetContributionPaise: Paise;
  tier2RescueBlocked: boolean;
  failures: string[];
}

/**
 * HARD INVARIANT (Section 5):
 * Projected Tier 2 recovery earnings can NEVER rescue an otherwise ineligible operator.
 */
export function evaluateOperatorEligibility(
  input: OperatorEligibilityInput
): OperatorEligibilityResult {
  const tier1 = calculateTier1Fee(input.acceptedReports);
  const standaloneNet = input.operatorGrossMarginBeforeTier1Paise - tier1.feePaise;
  const failures: string[] = [];

  if (!input.kycVerified) {
    failures.push('KYC / GSTIN / bank verification incomplete.');
  }
  if (!input.workerWelfareCompliant) {
    failures.push('Worker wage protection or zero-software-fee compliance not confirmed.');
  }
  if (!input.minimumReserveFunded) {
    failures.push('Minimum dynamic shutdown reserve not funded.');
  }
  if (standaloneNet <= 0) {
    failures.push('Standalone contribution after Tier 1 fee is non-positive (<= ₹0).');
  }

  const eligible = failures.length === 0;
  const tier2RescueBlocked =
    !eligible && standaloneNet + input.projectedTier2OperatorSharePaise > 0;

  return {
    eligible,
    tier1FeePaise: tier1.feePaise,
    standaloneNetContributionPaise: standaloneNet,
    tier2RescueBlocked,
    failures,
  };
}

export interface DynamicShutdownReserveInput {
  monthlyFixedInfraPaise: Paise;
  pendingRefundLiabilityPaise: Paise;
  disputedAmountsPaise: Paise;
  unpaidWorkerObligationsPaise: Paise;
  windDownMonths: number;
}

export function calculateShutdownReserve(input: DynamicShutdownReserveInput): Paise {
  const runwayPaise = Math.round(input.monthlyFixedInfraPaise * Math.max(1, input.windDownMonths));
  return (
    runwayPaise +
    Math.max(0, input.pendingRefundLiabilityPaise) +
    Math.max(0, input.disputedAmountsPaise) +
    Math.max(0, input.unpaidWorkerObligationsPaise)
  );
}

export interface SupplementaryServiceSpec {
  id: string;
  code: string;
  name: string;
  selectedInMinimalBundle: boolean;
  customerProblem: string;
  measurableValue: string;
  alternative: string;
  maxWtpNote: string;
  monthlyPricePaise: Paise; // Proposed test price (unverified WTP)
  directCostPaise: Paise;
  supportCostPaise: Paise;
  infraCostPaise: Paise;
  amortizedCacPaise: Paise;
  refundReserveRatePct: number;
  defaultAdoptionPct: number;
  retentionLabel: string;
  cannibalizationRisk: 'Low' | 'Medium' | 'High';
  doubleChargeRisk: 'Low' | 'Medium' | 'High';
  rationale: string;
}

export const SUPPLEMENTARY_SERVICES_CATALOG: SupplementaryServiceSpec[] = [
  {
    id: 'svc-a',
    code: 'A',
    name: 'Admin Automation Subscription',
    selectedInMinimalBundle: true,
    customerProblem: 'Manual WhatsApp rosters, shift sign-offs, and duplicate Excel payroll reconciliation.',
    measurableValue: 'Saves ~10–14 supervisor hrs/month per property (hypothesis to validate in pilot).',
    alternative: 'Excel + WhatsApp + manual accountant entry.',
    maxWtpNote: 'Unverified — cap test at ₹1,999–₹3,500/property/month.',
    monthlyPricePaise: INR(2499),
    directCostPaise: INR(250),
    supportCostPaise: INR(300),
    infraCostPaise: INR(120),
    amortizedCacPaise: INR(200),
    refundReserveRatePct: 2.0,
    defaultAdoptionPct: 60,
    retentionLabel: 'High (workflow lock-in)',
    cannibalizationRisk: 'Low',
    doubleChargeRisk: 'Low',
    rationale: 'Selected: delivers recurring value even when 100% of invoices are paid on time and zero recovery occurs.',
  },
  {
    id: 'svc-b',
    code: 'B',
    name: 'Automated GST Invoicing & Tally Export',
    selectedInMinimalBundle: true,
    customerProblem: 'Manual GST invoice generation, SAC tagging (998513 / 998514 / 998519 / 998596 / 998315 pending CA confirmation — no predetermined 998434 SaaS SAC), and CA month-end import errors.',
    measurableValue: 'Eliminates ~4–6 hrs/month of accountant data entry and reduces GST mismatch flags.',
    alternative: 'Zoho Books / Tally manual entry.',
    maxWtpNote: 'Unverified — bundle-anchor at ₹999–₹1,499/month.',
    monthlyPricePaise: INR(1199),
    directCostPaise: INR(90),
    supportCostPaise: INR(120),
    infraCostPaise: INR(60),
    amortizedCacPaise: INR(80),
    refundReserveRatePct: 1.5,
    defaultAdoptionPct: 50,
    retentionLabel: 'High (statutory habit)',
    cannibalizationRisk: 'Low',
    doubleChargeRisk: 'Medium',
    rationale: 'Selected: must clearly exclude items already covered by Tier 1 reports to prevent double-charging perception.',
  },
  {
    id: 'svc-c',
    code: 'C',
    name: 'Attendance Reconciliation Core',
    selectedInMinimalBundle: false,
    customerProblem: 'Headcount disputes between hotel banquet manager and staffing operator.',
    measurableValue: 'Dispute-free shift settlement.',
    alternative: 'Paper registers.',
    maxWtpNote: 'Bundled inside Tier 1 — DO NOT charge separately.',
    monthlyPricePaise: INR(0),
    directCostPaise: INR(0),
    supportCostPaise: INR(0),
    infraCostPaise: INR(0),
    amortizedCacPaise: INR(0),
    refundReserveRatePct: 0,
    defaultAdoptionPct: 0,
    retentionLabel: 'Core Tier 1',
    cannibalizationRisk: 'High',
    doubleChargeRisk: 'High',
    rationale: 'Rejected as add-on: double-charging for core Tier 1 attendance destroys trust.',
  },
  {
    id: 'svc-d',
    code: 'D',
    name: 'Compliance Documentation Vault (PF/ESI/DPDP)',
    selectedInMinimalBundle: false,
    customerProblem: 'Hotels require supplier PF/ESI challans and worker consent logs during audits.',
    measurableValue: 'Audit-ready archive reducing hotel procurement risk.',
    alternative: 'Email attachments and shared Drive folders.',
    maxWtpNote: 'Unverified — ₹799–₹1,200/month post-Stage B.',
    monthlyPricePaise: INR(999),
    directCostPaise: INR(150),
    supportCostPaise: INR(220),
    infraCostPaise: INR(80),
    amortizedCacPaise: INR(100),
    refundReserveRatePct: 2.0,
    defaultAdoptionPct: 35,
    retentionLabel: 'Medium–High',
    cannibalizationRisk: 'Low',
    doubleChargeRisk: 'Low',
    rationale: 'Deferred until Stage B validation — avoids legal advice liability before counsel review.',
  },
  {
    id: 'svc-e',
    code: 'E',
    name: 'Premium SLA Support',
    selectedInMinimalBundle: false,
    customerProblem: '24/7 banquet event urgency requires guaranteed response times.',
    measurableValue: '15-min phone escalation during live events.',
    alternative: 'Standard email/WhatsApp support.',
    maxWtpNote: 'Unverified — requires dedicated on-call staffing cost.',
    monthlyPricePaise: INR(3000),
    directCostPaise: INR(1400),
    supportCostPaise: INR(900),
    infraCostPaise: INR(40),
    amortizedCacPaise: INR(200),
    refundReserveRatePct: 3.0,
    defaultAdoptionPct: 15,
    retentionLabel: 'Medium',
    cannibalizationRisk: 'Low',
    doubleChargeRisk: 'Low',
    rationale: 'Rejected for Stage B: fixed on-call labour destroys early unit margin before scale.',
  },
  {
    id: 'svc-f',
    code: 'F',
    name: 'Preferred Supplier Management',
    selectedInMinimalBundle: false,
    customerProblem: 'Multi-agency hotel vendor scorecards and contract renewal tracking.',
    measurableValue: 'Faster supplier ranking across properties.',
    alternative: 'Manual spreadsheet reviews.',
    maxWtpNote: 'Stage C marketplace feature only.',
    monthlyPricePaise: INR(2500),
    directCostPaise: INR(300),
    supportCostPaise: INR(350),
    infraCostPaise: INR(120),
    amortizedCacPaise: INR(350),
    refundReserveRatePct: 2.0,
    defaultAdoptionPct: 0,
    retentionLabel: 'Stage C',
    cannibalizationRisk: 'Low',
    doubleChargeRisk: 'Low',
    rationale: 'Deferred to Stage C: irrelevant in single-supplier Stage A/B pilot.',
  },
  {
    id: 'svc-g',
    code: 'G',
    name: 'Enterprise Reporting & Group MIS',
    selectedInMinimalBundle: false,
    customerProblem: 'Regional CFOs lack consolidated banquet labour cost-per-cover dashboards.',
    measurableValue: 'Multi-property variance analysis.',
    alternative: 'Manual monthly BI exports.',
    maxWtpNote: 'Unverified — relevant only for hotel chains (3+ properties).',
    monthlyPricePaise: INR(4500),
    directCostPaise: INR(350),
    supportCostPaise: INR(450),
    infraCostPaise: INR(200),
    amortizedCacPaise: INR(600),
    refundReserveRatePct: 2.0,
    defaultAdoptionPct: 0,
    retentionLabel: 'High (chain)',
    cannibalizationRisk: 'Low',
    doubleChargeRisk: 'Low',
    rationale: 'Deferred to Stage C multi-property expansion.',
  },
  {
    id: 'svc-h',
    code: 'H',
    name: 'Multi-Property Administration',
    selectedInMinimalBundle: false,
    customerProblem: 'Cross-property user roles and centralized rate-card governance.',
    measurableValue: 'Reduces duplicated onboarding for groups.',
    alternative: 'Separate workspaces per hotel.',
    maxWtpNote: 'Stage C feature.',
    monthlyPricePaise: INR(3500),
    directCostPaise: INR(250),
    supportCostPaise: INR(350),
    infraCostPaise: INR(180),
    amortizedCacPaise: INR(400),
    refundReserveRatePct: 2.0,
    defaultAdoptionPct: 0,
    retentionLabel: 'High (chain)',
    cannibalizationRisk: 'Medium',
    doubleChargeRisk: 'Low',
    rationale: 'Deferred to Stage C: zero buyers in single-property Stage B.',
  },
  {
    id: 'svc-i',
    code: 'I',
    name: 'Paid Reliability & Backup Coordination',
    selectedInMinimalBundle: false,
    customerProblem: 'Last-minute banquet no-shows create event failure risk.',
    measurableValue: 'Guaranteed standby bench dispatch.',
    alternative: 'Agency informal standby network.',
    maxWtpNote: 'High liability — requires standby wage funding.',
    monthlyPricePaise: INR(4000),
    directCostPaise: INR(2200),
    supportCostPaise: INR(800),
    infraCostPaise: INR(100),
    amortizedCacPaise: INR(300),
    refundReserveRatePct: 8.0,
    defaultAdoptionPct: 0,
    retentionLabel: 'Uncertain',
    cannibalizationRisk: 'Low',
    doubleChargeRisk: 'Low',
    rationale: 'Rejected for Stage B: transfers operational no-show liability to platform balance sheet.',
  },
  {
    id: 'svc-j',
    code: 'J',
    name: 'Fixed-Price Onboarding & Data Setup',
    selectedInMinimalBundle: true,
    customerProblem: 'Hotels struggle to migrate rate cards, shift templates, and supplier rosters.',
    measurableValue: 'Go-live in 5 business days with verified opening ledger balances.',
    alternative: 'Self-serve setup (high abandonment).',
    maxWtpNote: 'Unverified — test one-time ₹7,500–₹15,000 amortized over 12 months.',
    monthlyPricePaise: INR(750), // ₹9,000 one-time amortized over 12 months
    directCostPaise: INR(220),
    supportCostPaise: INR(80),
    infraCostPaise: INR(10),
    amortizedCacPaise: INR(50),
    refundReserveRatePct: 1.0,
    defaultAdoptionPct: 80,
    retentionLabel: 'One-time (12-mo amort.)',
    cannibalizationRisk: 'Low',
    doubleChargeRisk: 'Low',
    rationale: 'Selected: lowest-risk immediate revenue covering setup labour before recurring subscriptions mature.',
  },
];

export interface RevenueOptimizerInput {
  activeAccounts: number;
  reportsPerAccount: number;
  baseOperatingCostPerAccountPaise: Paise;
  fixedMonthlyOverheadPaise: Paise;
  corporateTaxRatePct: number; // e.g., 25.17% domestic Indian company under Sec 115BAA
  services: Array<{
    id: string;
    enabled: boolean;
    adoptionPct: number;
    monthlyPricePaise: Paise;
  }>;
}

export interface RevenueOptimizerResult {
  tier1RevenuePaise: Paise;
  supplementaryRevenuePaise: Paise;
  totalRevenueZeroRecoveryPaise: Paise;
  totalDirectAndSupportCostPaise: Paise;
  preTaxProfitPaise: Paise;
  taxPaise: Paise;
  postTaxProfitPaise: Paise;
  postTaxMarginPct: number;
  recoveryDependencyPct: number;
  meets30PctTarget: boolean;
  meets35PctTarget: boolean;
  requiredExtraRevenueFor30PctPaise: Paise;
  requiredExtraRevenueFor35PctPaise: Paise;
}

/**
 * Constrained Zero-Recovery Optimizer (Section 6).
 * Strictly assumes ZERO Tier 2 recovery revenue and ZERO payment-leakage windfalls.
 */
export function optimizeZeroRecoveryMargin(
  input: RevenueOptimizerInput
): RevenueOptimizerResult {
  const accounts = Math.max(0, Math.floor(input.activeAccounts));
  const tier1Unit = calculateTier1Fee(input.reportsPerAccount);
  const tier1RevenuePaise = tier1Unit.feePaise * accounts;

  let supplementaryRevenuePaise = 0;
  let supplementaryCostsPaise = 0;

  for (const svcState of input.services) {
    if (!svcState.enabled) continue;
    const spec = SUPPLEMENTARY_SERVICES_CATALOG.find((s) => s.id === svcState.id);
    if (!spec) continue;
    const adoptionPctInt = Math.max(0, Math.min(100, Math.round(svcState.adoptionPct)));
    const gross = Math.floor((svcState.monthlyPricePaise * accounts * adoptionPctInt) / 100);
    const refundBps = shiftDecimalRounded(spec.refundReserveRatePct, 2);
    const refundReserve = Math.floor((gross * refundBps + 9999) / 10000);
    const unitVarCost =
      spec.directCostPaise + spec.supportCostPaise + spec.infraCostPaise + spec.amortizedCacPaise;
    const varCost = Math.floor((unitVarCost * accounts * adoptionPctInt + 99) / 100);

    supplementaryRevenuePaise += gross;
    supplementaryCostsPaise += varCost + refundReserve;
  }

  const totalRevenueZeroRecoveryPaise = tier1RevenuePaise + supplementaryRevenuePaise;
  const totalDirectAndSupportCostPaise =
    input.baseOperatingCostPerAccountPaise * accounts +
    input.fixedMonthlyOverheadPaise +
    supplementaryCostsPaise;

  const preTaxProfitPaise = totalRevenueZeroRecoveryPaise - totalDirectAndSupportCostPaise;
  const taxBps = shiftDecimalRounded(input.corporateTaxRatePct, 2);
  const taxPaise =
    preTaxProfitPaise > 0
      ? Math.floor((preTaxProfitPaise * taxBps + 9999) / 10000)
      : 0;
  const postTaxProfitPaise = preTaxProfitPaise - taxPaise;
  const postTaxMarginPct =
    totalRevenueZeroRecoveryPaise > 0
      ? (postTaxProfitPaise / totalRevenueZeroRecoveryPaise) * 100
      : 0;

  // Exact integer gap using basis points: (10000 - taxBps - targetBps)
  const computeGap = (targetBps: number): Paise => {
    const denom = 10000 - taxBps - targetBps;
    if (denom <= 0) return 0;
    const numerator =
      BigInt(targetBps) * BigInt(totalRevenueZeroRecoveryPaise) -
      BigInt(10000 - taxBps) * BigInt(preTaxProfitPaise);
    if (numerator <= 0n) return 0;
    return Number((numerator + BigInt(denom) - 1n) / BigInt(denom));
  };

  return {
    tier1RevenuePaise,
    supplementaryRevenuePaise,
    totalRevenueZeroRecoveryPaise,
    totalDirectAndSupportCostPaise,
    preTaxProfitPaise,
    taxPaise,
    postTaxProfitPaise,
    postTaxMarginPct,
    recoveryDependencyPct: 0, // Strictly zero recovery modeled here
    meets30PctTarget: postTaxMarginPct >= 30,
    meets35PctTarget: postTaxMarginPct >= 35,
    requiredExtraRevenueFor30PctPaise: computeGap(3000),
    requiredExtraRevenueFor35PctPaise: computeGap(3500),
  };
}
