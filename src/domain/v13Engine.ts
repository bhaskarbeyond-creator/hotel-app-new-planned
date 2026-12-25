/**
 * AtithiOps V13.0 — Exact Integer-Paise Financial Engine
 * Ports exact arithmetic from Staffing-V12.2.1-Final/finance/model.py, quote.py, and operations/checks.py,
 * PLUS the V13.0 Hotel-First Banquet Reconciliation SaaS economics engine.
 * ZERO floating-point currency math. ZERO fake recovery assumptions.
 */

export type Paise = number;

function assertNonNegInt(...values: number[]): void {
  for (const v of values) {
    if (!Number.isSafeInteger(v) || v < 0) {
      throw new Error(`Non-negative safe integer required. Received: ${v}`);
    }
  }
}

export function ceilDiv(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new Error('Denominator must be positive');
  if (numerator >= 0) return Math.floor((numerator + denominator - 1) / denominator);
  return Math.floor(numerator / denominator);
}

/** Exact amortized monthly CAC factor for r=1%/month over n months, matching Python Fraction(100,101)**i */
function exactMonthlyAmortizationPaise(totalPrincipalRupees: number, months: number): Paise {
  // sum_{i=1..n} (100/101)^i = 100 * (1 - (100/101)^n)
  // Compute using high-precision BigInt exact rational arithmetic!
  const numBase = 100n;
  const denBase = 101n;
  const n = BigInt(months);
  const denPow = denBase ** n;
  const numPow = numBase ** n;
  // sum = 100 * (denPow - numPow) / denPow
  const sumNum = 100n * (denPow - numPow);
  const sumDen = denPow;
  const principal = BigInt(Math.round(totalPrincipalRupees));
  // ceil(principal / (sumNum / sumDen)) = ceil(principal * sumDen / sumNum)
  const rawNum = principal * sumDen;
  const ceilRupees = (rawNum + sumNum - 1n) / sumNum;
  return Number(ceilRupees * 100n);
}

/** V12.2.1 exact core(u) fee in paise */
export function v1221CoreFee(u: number): Paise {
  assertNonNegInt(u);
  return Math.min(23000 + 2200 * u, Math.max(0, 4500 * u - 1100));
}

export interface V1221FleetParams {
  k?: number; // active teams
  signed?: number;
  adopt?: number; // enabled Tier 2
  d?: number; // delivery attempts per team
  u?: number; // accepted reports per team
  retries?: number;
  success?: number; // verified recoveries
  v?: Paise; // value per recovery
  f?: Paise; // fixed base
  inc?: Paise; // incident allowance
  team?: Paise;
  attempt?: Paise;
  mod?: Paise;
  extra?: Paise; // uncovered overhead / extra cost
  founderSalaryPaise?: Paise; // V13 stress extension: explicit founder/eng draw (0 in V12.2.1)
  cacPerSignedRupees?: number; // V13 stress extension: 240 in V12.2.1, test 2400/6000 realistic
  a?: number; // Admin A contracts (distinct paying properties)
  b?: number; // Export B contracts (distinct paying properties)
  dragBps?: number; // 368 = 3.68%
  taxBps?: number; // 2517 = 25.17%
}

export interface EconomicsResult {
  grossRevenuePaise: Paise;
  costBeforeDragPaise: Paise;
  monthlyCacPaise: Paise;
  preTaxProfitPaise: Paise;
  taxPaise: Paise;
  afterTaxProfitPaise: Paise;
  marginPct: number | null;
}

/** Exact port of model.py fleet() with optional CAC and founder-salary stress parameters */
export function v1221FleetModel(params: V1221FleetParams = {}): EconomicsResult {
  const {
    k = 64,
    signed = 80,
    adopt = 32,
    d = 14,
    u = 11,
    retries = 0,
    success = 0,
    v = 200000,
    f = 1150000,
    inc = 120000,
    team = 7500,
    attempt = 400,
    mod = 1500,
    extra = 0,
    founderSalaryPaise = 0,
    cacPerSignedRupees = 240,
    a = 0,
    b = 0,
    dragBps = 368,
    taxBps = 2517,
  } = params;

  assertNonNegInt(
    k,
    signed,
    adopt,
    d,
    u,
    retries,
    success,
    v,
    f,
    inc,
    team,
    attempt,
    mod,
    extra,
    founderSalaryPaise,
    cacPerSignedRupees,
    a,
    b,
    dragBps,
    taxBps
  );
  if (!(success <= adopt && adopt <= k && k <= signed) || u > d || Math.max(taxBps, dragBps) > 10000 || (k === 0 && a + b > 0)) {
    throw new Error('Invalid V12.2.1 fleet scenario parameters.');
  }

  const cac = exactMonthlyAmortizationPaise(signed * cacPerSignedRupees, 12);
  const shared = ceilDiv((f + cac) * 1285, 1000) + inc;
  const spend =
    (k > 0 ? ceilDiv(shared, k) * k : shared) +
    k * (team + attempt * (d + retries) + 25 * u) +
    mod * adopt +
    extra +
    founderSalaryPaise +
    a * (87000 + 4998) +
    b * (35000 + 1799);
  const rev = k * v1221CoreFee(u) + success * Math.floor((v * 55) / 100) + a * 249900 + b * 119900;
  const preTax = Math.floor((rev * (10000 - dragBps)) / 10000) - spend;
  const tax = ceilDiv(Math.max(0, preTax) * taxBps, 10000);
  const afterTax = preTax - tax;

  return {
    grossRevenuePaise: rev,
    costBeforeDragPaise: spend,
    monthlyCacPaise: cac,
    preTaxProfitPaise: preTax,
    taxPaise: tax,
    afterTaxProfitPaise: afterTax,
    marginPct: rev > 0 ? (afterTax / rev) * 100 : null,
  };
}

export function v1221MeetsTarget(res: EconomicsResult, targetPct: number): boolean {
  assertNonNegInt(targetPct);
  return res.grossRevenuePaise > 0 && res.afterTaxProfitPaise * 100 >= targetPct * res.grossRevenuePaise;
}

/** Exact port of model.py minimum() — exhaustive integer search over (a, b) contracts */
export function v1221MinimumBundles(
  states: V1221FleetParams[],
  targetPct: number,
  maxA: number,
  maxB: number
): { totalAddOnPaise: Paise; a: number; b: number } | null {
  assertNonNegInt(targetPct, maxA, maxB);
  let best: { totalAddOnPaise: Paise; a: number; b: number } | null = null;
  for (let a = 0; a <= maxA; a++) {
    for (let b = 0; b <= maxB; b++) {
      const ok = states.every((st) => v1221MeetsTarget(v1221FleetModel({ ...st, a, b }), targetPct));
      if (!ok) continue;
      const totalAddOnPaise = a * 249900 + b * 119900;
      if (
        !best ||
        totalAddOnPaise < best.totalAddOnPaise ||
        (totalAddOnPaise === best.totalAddOnPaise && a + b < best.a + best.b)
      ) {
        best = { totalAddOnPaise, a, b };
      }
    }
  }
  return best;
}

export const V1221_JOINT_STRESS_STATES: V1221FleetParams[] = [
  {},
  {
    k: 48,
    adopt: 24,
    u: 8,
    retries: 2,
    extra: 300000,
    f: 1500000,
    inc: 180000,
    team: 8500,
    attempt: 700,
    mod: 3000,
  },
];

/** Exact port of model.py operator() */
export function v1221OperatorCheck(params: {
  delivered?: number;
  accepted?: number;
  local?: number;
  cancel?: number;
  h?: number;
  extra?: Paise;
  saving?: Paise;
} = {}) {
  const { delivered = 12, accepted = 11, local = 11, cancel = 0, h = 2, extra = 0, saving = 21500 } = params;
  assertNonNegInt(delivered, accepted, local, cancel, h, extra, saving);
  const manual = 91500 * delivered - 960000 - 50000 * cancel;
  const fixed = 90662 + 40170 * h;
  const alt = manual + local * (saving - 4500) - fixed;
  const ours = manual + accepted * saving - fixed - v1221CoreFee(accepted) - (accepted > 0 ? 1000 : 0) - extra;
  const pass = h <= 2 && ours > 100000 && ours - manual >= 10000 && ours - alt >= 1000;
  return {
    manualPaise: manual,
    localPaise: alt,
    tier1Paise: ours,
    edgeVsLocalPaise: ours - alt,
    edgeVsManualPaise: ours - manual,
    pass,
  };
}

/** Exact port of model.py reserve() */
export function v1221ShutdownReserve(params: {
  k?: number;
  signed?: number;
  adopt?: number;
  d?: number;
  u?: number;
  retries?: number;
  claims?: number;
  additional?: Paise;
} = {}) {
  const { k = 64, signed = 80, adopt = 32, d = 14, u = 11, retries = 0, claims = 2, additional = 0 } = params;
  const f = 1150000;
  const team = 7500;
  const attempt = 400;
  const mod = 1500;
  const raw =
    ceilDiv(125 * f, 100) +
    k * (team + (d + retries) * attempt + 25 * u) +
    adopt * mod +
    230000 * ceilDiv(k, 64) +
    600000 +
    2500 * Math.max(0, k - 64) +
    300000 +
    2500 * k +
    40170 * Math.max(2, ceilDiv(k, 32), claims) +
    additional;
  return {
    rawRunOffPaise: raw,
    requiredExitCashPaise: Math.max(4000000, raw),
    separateAcquisitionCashPaise: Math.max(1920000, 24000 * signed),
  };
}

/** Exact port of quote.py floor() — minimum whole-rupee standalone quote */
export function v1221QuoteFloorRupees(
  costPaise: Paise,
  dragBps = 500,
  taxBps = 2517,
  targetBps = 3000
): number | null {
  assertNonNegInt(costPaise, dragBps, taxBps, targetBps);
  if (costPaise === 0 || Math.max(dragBps, taxBps, targetBps) > 10000) return null;
  const denom = (10000 - dragBps) * (10000 - taxBps) - targetBps * 10000;
  if (denom <= 0) return null;
  let q = ceilDiv(costPaise * 10000 * (10000 - taxBps), 100 * denom);
  for (let i = 0; i < 1000; i++) {
    const p = Math.floor((q * 100 * (10000 - dragBps)) / 10000) - costPaise;
    if ((p - ceilDiv(Math.max(0, p) * taxBps, 10000)) * 10000 >= targetBps * q * 100) {
      return q;
    }
    q += 1;
  }
  return null;
}

/** Exact port of operations/checks.py worker_minimum() */
export function v13WorkerMinimumPaise(
  alternativePaise: Paise,
  oldMinutes: number,
  newMinutes: number,
  agreedPaise: Paise
): Paise {
  assertNonNegInt(alternativePaise, oldMinutes, newMinutes, agreedPaise);
  if (oldMinutes === 0 || newMinutes === 0) throw new Error('Minutes must be positive.');
  // ceil(newMinutes * (alternativePaise / oldMinutes + 200 / 60)) using exact integer fraction math
  const num = BigInt(newMinutes) * (BigInt(alternativePaise) * 60n + 200n * BigInt(oldMinutes));
  const den = BigInt(oldMinutes) * 60n;
  const floorScaled = Number((num + den - 1n) / den);
  return Math.max(agreedPaise, alternativePaise + 1400, floorScaled);
}

/** Exact V12.2.1/V13.0 billable report counter — NEVER `14 + verifiedShifts.length` */
export interface BillableReportEntry {
  bookingId: string;
  cancelled: boolean;
  hotelSigned: boolean;
  softwareQualified: boolean;
  version: number;
  supersededById?: string;
}

export function v13CountBillableReports(reports: BillableReportEntry[], maxCap?: number): number {
  const seenBookings = new Set<string>();
  let billable = 0;
  for (const r of reports) {
    if (r.supersededById) continue; // Only current active version per booking counts
    if (seenBookings.has(r.bookingId)) {
      throw new Error(`Duplicate active report for booking ${r.bookingId} blocked.`);
    }
    if (r.cancelled && r.hotelSigned) {
      throw new Error(`Conflicting evidence: booking ${r.bookingId} cannot be both cancelled and signed.`);
    }
    if (r.softwareQualified && !r.hotelSigned) {
      throw new Error(`Unverified report ${r.bookingId} cannot be billed without independent hotel signature.`);
    }
    seenBookings.add(r.bookingId);
    if (r.softwareQualified) billable += 1;
  }
  if (maxCap !== undefined && seenBookings.size > maxCap) {
    throw new Error(`Booking capacity cap (${maxCap}) exceeded.`);
  }
  return billable;
}

// ============================================================================
// V13.0 HOTEL-FIRST BANQUET RECONCILIATION SaaS UNIT ECONOMICS ENGINE
// Flips the squeezed operator wedge to B2B Finance/F&B Controller SaaS!
// - Zero Tier 2 recovery conflict of interest (0% recovery dependency)
// - Zero payroll / wage custody / Razorpay Route onboarding blocker
// - Free Agency & Vendor Check-in Portal (drives viral multi-vendor adoption)
// ============================================================================

export interface V13HotelSaasParams {
  properties: number;
  arpuPaise?: Paise; // Default ₹6,999/mo (Starter ₹4,999 · Growth ₹6,999 · Chain ₹9,999)
  fixedInfraPaise?: Paise; // Default ₹12,000/mo (Mumbai PG16 + Cloud Run + backups)
  founderEngPaise?: Paise; // Explicit founder/eng salary draw (₹60,000/mo loaded, ₹0 lean pre-seed)
  varPerPropPaise?: Paise; // Support + storage + SMS/WA notifications per hotel/mo
  cacPerPropRupees?: number; // Realistic direct B2B hotel sales CAC (default ₹6,000)
  retentionMonths?: number; // Amortization horizon (default 18 mo)
  dragBps?: number; // B2B NEFT/UPI/PG collection drag (2.20%)
  refundBps?: number; // Churn/refund provision (2.00%)
  taxBps?: number; // Sec 115BAA 25.17%
}

export function v13HotelSaasModel(params: V13HotelSaasParams): EconomicsResult {
  const {
    properties,
    arpuPaise = 699900,
    fixedInfraPaise = 1200000,
    founderEngPaise = 6000000,
    varPerPropPaise = 65000,
    cacPerPropRupees = 6000,
    retentionMonths = 18,
    dragBps = 220,
    refundBps = 200,
    taxBps = 2517,
  } = params;

  assertNonNegInt(
    properties,
    arpuPaise,
    fixedInfraPaise,
    founderEngPaise,
    varPerPropPaise,
    cacPerPropRupees,
    retentionMonths,
    dragBps,
    refundBps,
    taxBps
  );

  const grossRev = properties * arpuPaise;
  const monthlyCac =
    properties > 0 ? exactMonthlyAmortizationPaise(properties * cacPerPropRupees, Math.max(1, retentionMonths)) : 0;
  const refundProv = ceilDiv(grossRev * refundBps, 10000);
  const spend = fixedInfraPaise + founderEngPaise + properties * varPerPropPaise + monthlyCac + refundProv;
  const preTax = Math.floor((grossRev * (10000 - dragBps)) / 10000) - spend;
  const tax = ceilDiv(Math.max(0, preTax) * taxBps, 10000);
  const afterTax = preTax - tax;

  return {
    grossRevenuePaise: grossRev,
    costBeforeDragPaise: spend,
    monthlyCacPaise: monthlyCac,
    preTaxProfitPaise: preTax,
    taxPaise: tax,
    afterTaxProfitPaise: afterTax,
    marginPct: grossRev > 0 ? (afterTax / grossRev) * 100 : null,
  };
}

export function v13FindHotelMilestones(baseParams: Omit<V13HotelSaasParams, 'properties'>) {
  let breakEvenProps: number | null = null;
  let target30Props: number | null = null;
  let target35Props: number | null = null;
  for (let p = 1; p <= 200; p++) {
    const r = v13HotelSaasModel({ ...baseParams, properties: p });
    if (breakEvenProps === null && r.afterTaxProfitPaise > 0) breakEvenProps = p;
    if (target30Props === null && r.marginPct !== null && r.marginPct >= 30) target30Props = p;
    if (target35Props === null && r.marginPct !== null && r.marginPct >= 35) target35Props = p;
    if (breakEvenProps !== null && target30Props !== null && target35Props !== null) break;
  }
  return { breakEvenProps, target30Props, target35Props };
}

// ============================================================================
// V14.0 REALITY-HARDENED HOTEL-FIRST SAAS ENGINE
// Closes ALL 3 V13.0 financial blindspots:
//   1. Omits CA/GST/ROC retainer (₹7k/mo) + VAPT/legal upkeep (₹5k/mo) = ₹12k/mo compliance
//   2. Underprices support/WhatsApp API/onboarding variable cost (₹650 -> ₹950/prop/mo)
//      and ignores B2B 30-60d bad-debt provision (2.0%)
//   3. Ignores India wedding-season monsoon churn (9/12 active mo on monthly billing)
//      & Day-1 CAC cash trough (₹12k upfront CAC vs ₹6,999/mo cash collection)
//
// V14.0 WINNING SOLUTION:
//   - Annual Prepay Commit (₹59,990/yr = ₹4,999/mo eff. OR ₹6,999/mo annual contract)
//   - One-Time Onboarding Setup Fee (₹9,999/hotel -> Day-1 CAC payback!)
// ============================================================================

export interface V14HardenedSaasParams {
  properties: number;
  arpuPaise?: Paise; // Default ₹6,999/mo annual-contract OR ₹4,999/mo (₹59,990/yr prepay)
  setupFeePaise?: Paise; // One-time onboarding setup fee (default ₹9,999 amortized over retentionMonths)
  fixedInfraPaise?: Paise; // Mumbai PG16 + Cloud Run + encrypted backups (default ₹12,000/mo)
  complianceOverheadPaise?: Paise; // CA/GST/ROC (₹7k) + VAPT/legal amortized (₹5k) = ₹12,000/mo
  founderEngPaise?: Paise; // ₹60,000/mo lean OR ₹1,00,000/mo market-loaded
  varPerPropPaise?: Paise; // Realistic WhatsApp API + SMS + storage + evening support (₹950/prop/mo)
  cacPerPropRupees?: number; // Realistic B2B in-person hotel visits (default ₹10,000/hotel)
  retentionMonths?: number; // Default 18 mo (annual contract) · test 9 mo stress
  activeMonthsPerYear?: number; // 12 = annual commit (monsoon-proof) · 9 = monthly w/ monsoon pause!
  dragBps?: number; // PG/NEFT collection drag (220 bps = 2.20%)
  refundBps?: number; // Refund/churn provision (250 bps = 2.50%)
  badDebtBps?: number; // B2B hotel late-pay/write-off provision (200 bps = 2.00%)
  taxBps?: number; // Sec 115BAA 25.17%
}

export interface V14EconomicsResult extends EconomicsResult {
  effectiveMonthlyArpuPaise: Paise;
  amortizedSetupRevPaise: Paise;
  badDebtAndRefundPaise: Paise;
  complianceOverheadPaise: Paise;
  day1CashDeltaPerHotelPaise: Paise; // Cash collected Day-1 minus upfront CAC!
}

export function v14HardenedSaasModel(params: V14HardenedSaasParams): V14EconomicsResult {
  const {
    properties,
    arpuPaise = 699900,
    setupFeePaise = 999900,
    fixedInfraPaise = 1200000,
    complianceOverheadPaise = 1200000,
    founderEngPaise = 6000000,
    varPerPropPaise = 95000,
    cacPerPropRupees = 10000,
    retentionMonths = 18,
    activeMonthsPerYear = 12,
    dragBps = 220,
    refundBps = 250,
    badDebtBps = 200,
    taxBps = 2517,
  } = params;

  assertNonNegInt(
    properties,
    arpuPaise,
    setupFeePaise,
    fixedInfraPaise,
    complianceOverheadPaise,
    founderEngPaise,
    varPerPropPaise,
    cacPerPropRupees,
    retentionMonths,
    activeMonthsPerYear,
    dragBps,
    refundBps,
    badDebtBps,
    taxBps
  );
  if (activeMonthsPerYear < 1 || activeMonthsPerYear > 12 || retentionMonths < 1) {
    throw new Error('activeMonthsPerYear must be 1..12 and retentionMonths >= 1.');
  }

  // Exact integer seasonal proration: floor(arpu * activeMonths / 12)
  const effectiveMonthlyArpuPaise = Math.floor((arpuPaise * activeMonthsPerYear) / 12);
  const subRev = properties * effectiveMonthlyArpuPaise;
  const amortizedSetupRevPaise =
    properties > 0 ? Math.floor((properties * setupFeePaise) / retentionMonths) : 0;
  const grossRev = subRev + amortizedSetupRevPaise;

  const monthlyCac =
    properties > 0 ? exactMonthlyAmortizationPaise(properties * cacPerPropRupees, retentionMonths) : 0;
  const refundProv = ceilDiv(grossRev * refundBps, 10000);
  const badDebtProv = ceilDiv(grossRev * badDebtBps, 10000);
  const badDebtAndRefundPaise = refundProv + badDebtProv;

  const spend =
    fixedInfraPaise +
    complianceOverheadPaise +
    founderEngPaise +
    properties * varPerPropPaise +
    monthlyCac +
    badDebtAndRefundPaise;

  const preTax = Math.floor((grossRev * (10000 - dragBps)) / 10000) - spend;
  const tax = ceilDiv(Math.max(0, preTax) * taxBps, 10000);
  const afterTax = preTax - tax;

  // Day-1 cash flow per newly signed hotel (first month + setup fee - upfront CAC)
  const day1CashDeltaPerHotelPaise = arpuPaise + setupFeePaise - cacPerPropRupees * 100;

  return {
    grossRevenuePaise: grossRev,
    costBeforeDragPaise: spend,
    monthlyCacPaise: monthlyCac,
    preTaxProfitPaise: preTax,
    taxPaise: tax,
    afterTaxProfitPaise: afterTax,
    marginPct: grossRev > 0 ? (afterTax / grossRev) * 100 : null,
    effectiveMonthlyArpuPaise,
    amortizedSetupRevPaise,
    badDebtAndRefundPaise,
    complianceOverheadPaise,
    day1CashDeltaPerHotelPaise,
  };
}

export function v14FindHardenedMilestones(baseParams: Omit<V14HardenedSaasParams, 'properties'>) {
  let breakEvenProps: number | null = null;
  let target30Props: number | null = null;
  let target35Props: number | null = null;
  for (let p = 1; p <= 200; p++) {
    const r = v14HardenedSaasModel({ ...baseParams, properties: p });
    if (breakEvenProps === null && r.afterTaxProfitPaise > 0) breakEvenProps = p;
    if (target30Props === null && r.marginPct !== null && r.marginPct >= 30) target30Props = p;
    if (target35Props === null && r.marginPct !== null && r.marginPct >= 35) target35Props = p;
    if (breakEvenProps !== null && target30Props !== null && target35Props !== null) break;
  }
  return { breakEvenProps, target30Props, target35Props };
}

export interface CashFlowMonthRow {
  month: number;
  activeHotels: number;
  newHotels: number;
  monthlyBillingCumCashPaise: Paise;
  annualPrepayCumCashPaise: Paise;
}

/**
 * 12-Month Working-Capital & Cash-Flow Valley Simulator:
 * Compares Monthly Billing (₹0 setup, ₹6,999/mo, 9/12 monsoon drag) vs
 * V14.0 Annual Prepay (₹59,990/yr upfront + ₹9,999 setup, 100% Day-1 CAC funded).
 */
export function v14CashFlowValley(params?: {
  newHotelsPerMonth?: number[];
  cacPerPropRupees?: number;
  monthlyFixedCashPaise?: number; // infra + compliance + founder draw
  varPerPropPaise?: number;
  annualPrepayPaise?: number;
  setupFeePaise?: number;
  monthlyArpuPaise?: number;
}): {
  rows: CashFlowMonthRow[];
  monthlyMinCashPaise: Paise;
  annualMinCashPaise: Paise;
  month12MonthlyCashPaise: Paise;
  month12AnnualCashPaise: Paise;
} {
  const newHotelsPerMonth = params?.newHotelsPerMonth ?? [2, 2, 3, 3, 3, 3, 2, 2, 2, 3, 3, 2]; // 30 hotels in Year 1
  const cacPaise = (params?.cacPerPropRupees ?? 10000) * 100;
  const fixedPaise = params?.monthlyFixedCashPaise ?? 8400000; // ₹12k infra + ₹12k compliance + ₹60k draw
  const varPaise = params?.varPerPropPaise ?? 95000;
  const annualPrepayPaise = params?.annualPrepayPaise ?? 5999000; // ₹59,990/yr upfront
  const setupFeePaise = params?.setupFeePaise ?? 999900; // ₹9,999 one-time
  const monthlyArpuPaise = params?.monthlyArpuPaise ?? 699900;

  let active = 0;
  let mCum = 0;
  let aCum = 0;
  let monthlyMin = 0;
  let annualMin = 0;
  const rows: CashFlowMonthRow[] = [];

  for (let i = 0; i < newHotelsPerMonth.length; i++) {
    const added = newHotelsPerMonth[i];
    const month = i + 1;
    active += added;
    // Monsoon dip months 7–9 (Jul–Sep): 30% of monthly-billed hotels pause!
    const isMonsoon = month >= 7 && month <= 9;
    const billedMonthly = isMonsoon ? Math.floor((active * 70) / 100) : active;

    const outCash = fixedPaise + active * varPaise + added * cacPaise;
    const inMonthly = Math.floor((billedMonthly * monthlyArpuPaise * 9580) / 10000); // less 2.2% drag + 2% bad debt
    const inAnnual = Math.floor((added * (annualPrepayPaise + setupFeePaise) * 9780) / 10000); // less 2.2% drag

    mCum += inMonthly - outCash;
    aCum += inAnnual - outCash;
    if (mCum < monthlyMin) monthlyMin = mCum;
    if (aCum < annualMin) annualMin = aCum;

    rows.push({
      month,
      activeHotels: active,
      newHotels: added,
      monthlyBillingCumCashPaise: mCum,
      annualPrepayCumCashPaise: aCum,
    });
  }

  return {
    rows,
    monthlyMinCashPaise: monthlyMin,
    annualMinCashPaise: annualMin,
    month12MonthlyCashPaise: mCum,
    month12AnnualCashPaise: aCum,
  };
}

