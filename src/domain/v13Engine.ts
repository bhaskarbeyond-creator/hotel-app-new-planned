/**
 * AtithiOps V13.0 — Exact Integer-Paise Financial Engine
 * Ports exact arithmetic from Staffing-V12.2.1-Final/finance/model.py, quote.py, and operations/checks.py,
 * PLUS the V13.0 Hotel-First Banquet Reconciliation SaaS economics engine.
 * ZERO floating-point currency math. ZERO fake recovery assumptions.
 */

import { rupeesToPaiseRounded } from './decimalShift';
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

/**
 * Exact geometric amortized monthly CAC factor for r=1%/month over n months, matching Python Fraction(100,101)**i.
 * D-12 disclosure: at n=18 mo, sum_{i=1..18} (100/101)^i ≈ 16.3609 effective months (vs 18 straight-line),
 * which is intentionally ~1.4% conservative on unit profit compared to undiscounted straight-line amortization.
 */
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
  // Exact BigInt comparison: afterTax * 100 >= targetPct * gross. Float products lose integers above 2^53.
  // Non-integer paise cannot be compared exactly, so they fail closed (does not meet target).
  if (!Number.isInteger(res.afterTaxProfitPaise) || !Number.isInteger(res.grossRevenuePaise)) return false;
  if (!(res.grossRevenuePaise > 0)) return false;
  return BigInt(res.afterTaxProfitPaise) * 100n >= BigInt(targetPct) * BigInt(res.grossRevenuePaise);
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

/** Exact V14.1 billable report counter — NEVER `14 + verifiedShifts.length` */
export type ReportLifecycleStatus = 'DRAFT' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'SUPERSEDED';

export interface BillableReportEntry {
  id?: string;
  bookingId: string;
  cancelled: boolean;
  hotelSigned: boolean;
  softwareQualified: boolean;
  version: number;
  status?: ReportLifecycleStatus;
  supersededById?: string;
}

/**
 * Counts distinct billable accepted reports (at most 1 active ACCEPTED per booking).
 * V14.1 P0 FIX: Pending v(n+1) corrections in DRAFT/SUBMITTED state do NOT invalidate
 * or collide with the still-valid ACCEPTED v(n) report until the correction is explicitly
 * signed and atomically supersedes the predecessor.
 */
export function v13CountBillableReports(reports: BillableReportEntry[], maxCap?: number): number {
  const seenAcceptedBookings = new Set<string>();
  const seenAllBookings = new Set<string>();
  let billable = 0;

  for (const r of reports) {
    if (r.supersededById || r.status === 'SUPERSEDED' || r.status === 'REJECTED') continue;
    // Pending draft/submitted correction does not drop or collide with active ACCEPTED predecessor
    if (r.status === 'DRAFT' || r.status === 'SUBMITTED') {
      if (r.softwareQualified) {
        throw new Error(`Pending report ${r.bookingId} v${r.version} cannot be marked billable before approval.`);
      }
      continue;
    }
    if (seenAcceptedBookings.has(r.bookingId)) {
      throw new Error(`Duplicate active report for booking ${r.bookingId} blocked.`);
    }
    if (r.cancelled && r.hotelSigned) {
      throw new Error(`Conflicting evidence: booking ${r.bookingId} cannot be both cancelled and signed.`);
    }
    if (r.softwareQualified && !r.hotelSigned) {
      throw new Error(`Unverified report ${r.bookingId} cannot be billed without independent hotel signature.`);
    }
    seenAcceptedBookings.add(r.bookingId);
    seenAllBookings.add(r.bookingId);
    if (r.softwareQualified) billable += 1;
  }

  if (maxCap !== undefined && seenAllBookings.size > maxCap) {
    throw new Error(`Booking capacity cap (${maxCap}) exceeded.`);
  }
  return billable;
}

export interface StatefulReportRecord extends BillableReportEntry {
  id: string;
  status: ReportLifecycleStatus;
  submittedBy: string;
  reviewedBy?: string;
}

/** Pure transition helper: draft v(n+1) in SUBMITTED while preserving v(n) ACCEPTED active. */
export function issueReportCorrection<T extends StatefulReportRecord>(
  reports: T[],
  reportId: string,
  buildReplacement: (orig: T, nextVersion: number, nextId: string) => T
): { ok: true; nextReports: T[]; replacement: T } | { ok: false; error: string } {
  const orig = reports.find((r) => r.id === reportId);
  if (!orig) return { ok: false, error: `Report ${reportId} not found.` };
  if (orig.status !== 'ACCEPTED') {
    return { ok: false, error: `Only ACCEPTED reports can have a correction drafted (current: ${orig.status}).` };
  }
  const alreadyPending = reports.find(
    (r) => r.bookingId === orig.bookingId && (r.status === 'SUBMITTED' || r.status === 'DRAFT') && r.version > orig.version
  );
  if (alreadyPending) {
    return { ok: false, error: `Pending correction ${alreadyPending.id} already awaits Hotel Manager sign-off.` };
  }
  const maxVer = Math.max(...reports.filter((r) => r.bookingId === orig.bookingId).map((r) => r.version));
  const nextVer = maxVer + 1;
  const nextId = `${orig.bookingId}-V${nextVer}`;
  const replacement = buildReplacement(orig, nextVer, nextId);
  return {
    ok: true,
    nextReports: [...reports, replacement],
    replacement,
  };
}

/** Pure transition helper: approve SUBMITTED report and atomically supersede prior ACCEPTED version. */
export function approveBanquetReport<T extends StatefulReportRecord>(
  reports: T[],
  reportId: string,
  actorId: string
): { ok: true; nextReports: T[]; supersededId?: string; billableCount: number } | { ok: false; error: string } {
  const target = reports.find((r) => r.id === reportId);
  if (!target) return { ok: false, error: `Report ${reportId} not found.` };
  if (target.status !== 'SUBMITTED') {
    return { ok: false, error: `BLOCKED: Only SUBMITTED reports can be signed (current: ${target.status}).` };
  }
  if (target.cancelled) {
    return { ok: false, error: `BLOCKED: Cannot accept report ${reportId} on a cancelled booking.` };
  }
  if (!actorId.trim() || actorId === target.submittedBy) {
    return {
      ok: false,
      error: `BLOCKED (Separation of Duties): '${actorId}' submitted ${reportId} and cannot self-approve it.`,
    };
  }
  const supersededOrig = reports.find(
    (r) => r.bookingId === target.bookingId && r.status === 'ACCEPTED' && r.id !== target.id
  );
  const nextReports = reports.map((r) => {
    if (r.id === reportId) {
      return { ...r, status: 'ACCEPTED' as const, hotelSigned: true, softwareQualified: true, reviewedBy: actorId };
    }
    if (supersededOrig && r.id === supersededOrig.id) {
      return { ...r, status: 'SUPERSEDED' as const, supersededById: reportId };
    }
    return r;
  });
  const billableCount = v13CountBillableReports(nextReports);
  return {
    ok: true,
    nextReports,
    supersededId: supersededOrig?.id,
    billableCount,
  };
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
  const day1CashDeltaPerHotelPaise = arpuPaise + setupFeePaise - rupeesToPaiseRounded(cacPerPropRupees);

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

// ============================================================================
// V14.1 EXACT 4-TRACK ANNUAL VS MONTHLY PRICING & DEFERRED REVENUE ENGINE
// Reconciles the V14.0 mismatch where ₹6,999/mo margins were cited alongside
// ₹59,990/yr (₹4,999.17/mo) cash collection, and separates bank cash from
// undelivered deferred subscription revenue liability!
// ============================================================================

export interface V14AnnualContractParams {
  properties: number;
  annualPricePaise?: Paise; // Default ₹59,990/yr (5999000 paise)
  setupFeePaise?: Paise; // Default ₹9,999 one-time (0 for recurring-only track)
  fixedInfraPaise?: Paise;
  complianceOverheadPaise?: Paise;
  founderEngPaise?: Paise;
  varPerPropPaise?: Paise;
  cacPerPropRupees?: number;
  retentionMonths?: number;
  dragBps?: number;
  refundBps?: number;
  badDebtBps?: number;
  taxBps?: number;
}

/** Exact integer monthly-equivalent model from an ANNUAL contract price (no ₹4,999 vs ₹4,999.17 drift). */
export function v14AnnualContractModel(params: V14AnnualContractParams): V14EconomicsResult {
  const {
    properties,
    annualPricePaise = 5999000,
    setupFeePaise = 999900,
    fixedInfraPaise = 1200000,
    complianceOverheadPaise = 1200000,
    founderEngPaise = 6000000,
    varPerPropPaise = 95000,
    cacPerPropRupees = 10000,
    retentionMonths = 18,
    dragBps = 220,
    refundBps = 250,
    badDebtBps = 200,
    taxBps = 2517,
  } = params;

  assertNonNegInt(
    properties,
    annualPricePaise,
    setupFeePaise,
    fixedInfraPaise,
    complianceOverheadPaise,
    founderEngPaise,
    varPerPropPaise,
    cacPerPropRupees,
    retentionMonths,
    dragBps,
    refundBps,
    badDebtBps,
    taxBps
  );

  const subRev = Math.floor((properties * annualPricePaise) / 12);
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

  return {
    grossRevenuePaise: grossRev,
    costBeforeDragPaise: spend,
    monthlyCacPaise: monthlyCac,
    preTaxProfitPaise: preTax,
    taxPaise: tax,
    afterTaxProfitPaise: afterTax,
    marginPct: grossRev > 0 ? (afterTax / grossRev) * 100 : null,
    effectiveMonthlyArpuPaise: Math.floor(annualPricePaise / 12),
    amortizedSetupRevPaise,
    badDebtAndRefundPaise,
    complianceOverheadPaise,
    day1CashDeltaPerHotelPaise: annualPricePaise + setupFeePaise - rupeesToPaiseRounded(cacPerPropRupees),
  };
}

export function v14FindAnnualMilestones(baseParams: Omit<V14AnnualContractParams, 'properties'>) {
  let breakEvenProps: number | null = null;
  let target30Props: number | null = null;
  let target35Props: number | null = null;
  for (let p = 1; p <= 250; p++) {
    const r = v14AnnualContractModel({ ...baseParams, properties: p });
    if (breakEvenProps === null && r.afterTaxProfitPaise > 0) breakEvenProps = p;
    if (target30Props === null && r.marginPct !== null && r.marginPct >= 30) target30Props = p;
    if (target35Props === null && r.marginPct !== null && r.marginPct >= 35) target35Props = p;
    if (breakEvenProps !== null && target30Props !== null && target35Props !== null) break;
  }
  return { breakEvenProps, target30Props, target35Props };
}

export function v14FindMinimumAnnualPriceRupees(
  properties: number,
  targetPct: number,
  opts: { includeSetupAndBadDebt: boolean; founderEngPaise?: Paise }
): number | null {
  const setupFeePaise = opts.includeSetupAndBadDebt ? 999900 : 0;
  const badDebtBps = opts.includeSetupAndBadDebt ? 200 : 0;
  const founderEngPaise = opts.founderEngPaise ?? 6000000;
  for (let yr = 40000; yr <= 200000; yr += 10) {
    const r = v14AnnualContractModel({
      properties,
      annualPricePaise: rupeesToPaiseRounded(yr),
      setupFeePaise,
      badDebtBps,
      founderEngPaise,
    });
    if (r.marginPct !== null && r.marginPct >= targetPct) return yr;
  }
  return null;
}

export interface PricingTrackSummary {
  id: string;
  label: string;
  billingBasis: string;
  breakEvenProps: number | null;
  target30Props: number | null;
  target35Props: number | null;
  at35ProfitPaise: Paise;
  at35MarginPct: number;
  note: string;
}

export function v14FourPricingTracks(founderEngPaise: Paise = 6000000): {
  tracks: PricingTrackSummary[];
  minAnnual30RecurringOnlyRupees: number | null;
  minAnnual35RecurringOnlyRupees: number | null;
  minAnnual30WithSetupRupees: number | null;
  minAnnual35WithSetupRupees: number | null;
} {
  const t1Ms = v14FindHardenedMilestones({ arpuPaise: 699900, setupFeePaise: 999900, founderEngPaise, cacPerPropRupees: 10000 });
  const t1At35 = v14HardenedSaasModel({ properties: 35, arpuPaise: 699900, setupFeePaise: 999900, founderEngPaise, cacPerPropRupees: 10000 });

  const t2Ms = v14FindAnnualMilestones({ annualPricePaise: 5999000, setupFeePaise: 999900, badDebtBps: 200, founderEngPaise });
  const t2At35 = v14AnnualContractModel({ properties: 35, annualPricePaise: 5999000, setupFeePaise: 999900, badDebtBps: 200, founderEngPaise });

  const t3Ms = v14FindAnnualMilestones({ annualPricePaise: 5999000, setupFeePaise: 0, badDebtBps: 0, founderEngPaise });
  const t3At35 = v14AnnualContractModel({ properties: 35, annualPricePaise: 5999000, setupFeePaise: 0, badDebtBps: 0, founderEngPaise });

  const min30Rec = v14FindMinimumAnnualPriceRupees(35, 30, { includeSetupAndBadDebt: false, founderEngPaise });
  const min35Rec = v14FindMinimumAnnualPriceRupees(35, 35, { includeSetupAndBadDebt: false, founderEngPaise });
  const min30Setup = v14FindMinimumAnnualPriceRupees(35, 30, { includeSetupAndBadDebt: true, founderEngPaise });
  const min35Setup = v14FindMinimumAnnualPriceRupees(35, 35, { includeSetupAndBadDebt: true, founderEngPaise });

  const t4At35 = v14AnnualContractModel({
    properties: 35,
    annualPricePaise: rupeesToPaiseRounded(min30Rec ?? 86070),
    setupFeePaise: 0,
    badDebtBps: 0,
    founderEngPaise,
  });

  return {
    tracks: [
      {
        id: 'monthly-plus-setup',
        label: 'Track 1: Monthly ₹6,999 + ₹9,999 setup',
        billingBasis: '₹6,999/mo · ₹9,999 setup (18-mo) · 2% bad debt',
        breakEvenProps: t1Ms.breakEvenProps,
        target30Props: t1Ms.target30Props,
        target35Props: t1Ms.target35Props,
        at35ProfitPaise: t1At35.afterTaxProfitPaise,
        at35MarginPct: t1At35.marginPct ?? 0,
        note: 'This is the track V14.0 wrongly cited alongside annual prepay cash!',
      },
      {
        id: 'annual-plus-setup',
        label: 'Track 2: Annual ₹59,990/yr ex-GST + ₹9,999 setup',
        billingBasis: '₹4,999.17/mo eff. · ₹70,788.20/yr incl. 18% GST · 2% bad debt',
        breakEvenProps: t2Ms.breakEvenProps,
        target30Props: t2Ms.target30Props,
        target35Props: t2Ms.target35Props,
        at35ProfitPaise: t2At35.afterTaxProfitPaise,
        at35MarginPct: t2At35.marginPct ?? 0,
        note: 'True P&L of the advertised ₹59,990/yr ex-GST prepay offer (includes setup & geometric CAC ~16.36 eff. mo).',
      },
      {
        id: 'annual-recurring-only',
        label: 'Track 3: Annual ₹59,990/yr ex-GST (recurring only)',
        billingBasis: '₹4,999.17/mo eff. · ₹70,788.20/yr incl. 18% GST · ₹0 setup',
        breakEvenProps: t3Ms.breakEvenProps,
        target30Props: t3Ms.target30Props,
        target35Props: t3Ms.target35Props,
        at35ProfitPaise: t3At35.afterTaxProfitPaise,
        at35MarginPct: t3At35.marginPct ?? 0,
        note: 'Steady-state recurring profitability once one-time setup fees do not recur (geometric CAC ~16.36 eff. mo).',
      },
      {
        id: 'annual-min-price-30',
        label: `Track 4: Min Annual Price @ 35 Hotels (${min30Rec ? `₹${min30Rec.toLocaleString('en-IN')}/yr ex-GST` : '—'})`,
        billingBasis: `30% recurring-only floor · 35% needs ₹${(min35Rec ?? 0).toLocaleString('en-IN')}/yr ex-GST`,
        breakEvenProps: v14FindAnnualMilestones({ annualPricePaise: rupeesToPaiseRounded(min30Rec ?? 86070), setupFeePaise: 0, badDebtBps: 0, founderEngPaise }).breakEvenProps,
        target30Props: 35,
        target35Props: v14FindAnnualMilestones({ annualPricePaise: rupeesToPaiseRounded(min30Rec ?? 86070), setupFeePaise: 0, badDebtBps: 0, founderEngPaise }).target35Props,
        at35ProfitPaise: t4At35.afterTaxProfitPaise,
        at35MarginPct: t4At35.marginPct ?? 0,
        note: `With setup + bad debt: 30% @ ₹${(min30Setup ?? 0).toLocaleString('en-IN')}/yr, 35% @ ₹${(min35Setup ?? 0).toLocaleString('en-IN')}/yr ex-GST.`,
      },
    ],
    minAnnual30RecurringOnlyRupees: min30Rec,
    minAnnual35RecurringOnlyRupees: min35Rec,
    minAnnual30WithSetupRupees: min30Setup,
    minAnnual35WithSetupRupees: min35Setup,
  };
}

export interface CashFlowMonthRow {
  month: number;
  activeHotels: number;
  newHotels: number;
  monthlyBillingCumCashPaise: Paise;
  annualPrepayCumCashPaise: Paise;
  earnedSubRevenuePaise: Paise;
  remainingServiceMonths: number;
  deferredRevenueLiabilityPaise: Paise;
  gstInvoicedLiabilityPaise: Paise;
  gstCollectedLiabilityPaise: Paise;
  gstFloatAdvancePaise: Paise;
  refundReservePaise: Paise;
  unrestrictedOperatingCashPaise: Paise;
}

/**
 * 12-Month Working-Capital, Deferred Revenue & Delay Simulator.
 * Separates Bank Cash, Earned Revenue, Deferred Revenue Liability (undelivered service months),
 * GST Payable (18% pass-through), Refund Reserve (2.5%), and Unrestricted Operating Cash.
 */
export function v14CashFlowValley(params?: {
  newHotelsPerMonth?: number[];
  cacPerPropRupees?: number;
  monthlyFixedCashPaise?: number; // infra + compliance + founder draw
  varPerPropPaise?: number;
  annualPrepayPaise?: number;
  setupFeePaise?: number;
  monthlyArpuPaise?: number;
  collectionDelayMonths?: number;
}): {
  rows: CashFlowMonthRow[];
  monthlyMinCashPaise: Paise;
  annualMinCashPaise: Paise;
  month12MonthlyCashPaise: Paise;
  month12AnnualCashPaise: Paise;
  closingRemainingServiceMonths: number;
  closingEarnedSubRevenuePaise: Paise;
  closingDeferredRevenuePaise: Paise;
  closingGstInvoicedPaise: Paise;
  closingGstCollectedPaise: Paise;
  closingGstFloatAdvancePaise: Paise;
  closingRefundReservePaise: Paise;
  closingUnrestrictedOperatingCashPaise: Paise;
} {
  const newHotelsPerMonth = params?.newHotelsPerMonth ?? [2, 2, 3, 3, 3, 3, 2, 2, 2, 3, 3, 2]; // 30 hotels in Year 1
  const cacPaise = rupeesToPaiseRounded(params?.cacPerPropRupees ?? 10000);
  const fixedPaise = params?.monthlyFixedCashPaise ?? 8400000; // ₹12k infra + ₹12k compliance + ₹60k draw
  const varPaise = params?.varPerPropPaise ?? 95000;
  const annualPrepayPaise = params?.annualPrepayPaise ?? 5999000; // ₹59,990/yr upfront
  const setupFeePaise = params?.setupFeePaise ?? 999900; // ₹9,999 one-time
  const monthlyArpuPaise = params?.monthlyArpuPaise ?? 699900;
  const delay = Math.max(0, Math.floor(params?.collectionDelayMonths ?? 0));

  let active = 0;
  let mCum = 0;
  let aCum = 0;
  let monthlyMin = 0;
  let annualMin = 0;
  let cumPrepayCollectedGross = 0;
  let cumRefundReserve = 0;
  let cumGstInvoiced = 0;
  let cumGstCollected = 0;
  const delayedAnnualReceipts = new Array(newHotelsPerMonth.length + delay + 1).fill(0);
  const delayedGstReceipts = new Array(newHotelsPerMonth.length + delay + 1).fill(0);
  const rows: CashFlowMonthRow[] = [];

  for (let i = 0; i < newHotelsPerMonth.length; i++) {
    const added = newHotelsPerMonth[i];
    const month = i + 1;
    active += added;

    const isMonsoon = month >= 7 && month <= 9;
    const billedMonthly = isMonsoon ? Math.floor((active * 70) / 100) : active;

    // Schedule annual prepay cash receipt (delayed by collectionDelayMonths when stressed)
    const grossInvoiceExGst = added * (annualPrepayPaise + setupFeePaise);
    const netAfterDrag = Math.floor((grossInvoiceExGst * 9780) / 10000);
    delayedAnnualReceipts[i + delay] += netAfterDrag;

    // [D-13 FIX] Track invoiced GST vs actually collected GST separately (respects collectionDelayMonths!)
    const gstForMonth = Math.round((grossInvoiceExGst * 18) / 100);
    cumGstInvoiced += gstForMonth;
    delayedGstReceipts[i + delay] += gstForMonth;
    cumGstCollected += delayedGstReceipts[i];

    // 2.5% cash refund reserve set aside on collected prepayments
    const refundResThisMonth = ceilDiv(added * annualPrepayPaise * 250, 10000);
    cumRefundReserve += refundResThisMonth;
    cumPrepayCollectedGross += added * annualPrepayPaise;

    // Compute delivered vs remaining undelivered service months across all signed cohorts through month i
    let deliveredServiceMonths = 0;
    let remainingServiceMonths = 0;
    for (let j = 0; j <= i; j++) {
      const monthsElapsedForCohort = Math.min(12, i - j + 1);
      deliveredServiceMonths += newHotelsPerMonth[j] * monthsElapsedForCohort;
      remainingServiceMonths += newHotelsPerMonth[j] * (12 - monthsElapsedForCohort);
    }

    const earnedSubRevenuePaise = Math.round((deliveredServiceMonths * annualPrepayPaise) / 12);
    const deferredRevenueLiabilityPaise = Math.round((remainingServiceMonths * annualPrepayPaise) / 12);

    const outCash = fixedPaise + active * varPaise + added * cacPaise;
    const inMonthly = Math.floor((billedMonthly * monthlyArpuPaise * 9580) / 10000);
    const inAnnual = delayedAnnualReceipts[i];

    mCum += inMonthly - outCash;
    aCum += inAnnual - outCash;
    if (mCum < monthlyMin) monthlyMin = mCum;
    if (aCum < annualMin) annualMin = aCum;

    const gstFloatAdvancePaise = Math.max(0, cumGstInvoiced - cumGstCollected);
    const unrestrictedOperatingCashPaise = aCum - deferredRevenueLiabilityPaise - cumRefundReserve - gstFloatAdvancePaise;

    rows.push({
      month,
      activeHotels: active,
      newHotels: added,
      monthlyBillingCumCashPaise: mCum,
      annualPrepayCumCashPaise: aCum,
      earnedSubRevenuePaise,
      remainingServiceMonths,
      deferredRevenueLiabilityPaise,
      gstInvoicedLiabilityPaise: cumGstInvoiced,
      gstCollectedLiabilityPaise: cumGstCollected,
      gstFloatAdvancePaise,
      refundReservePaise: cumRefundReserve,
      unrestrictedOperatingCashPaise,
    });
  }

  const last = rows[rows.length - 1];
  void cumPrepayCollectedGross;
  return {
    rows,
    monthlyMinCashPaise: monthlyMin,
    annualMinCashPaise: annualMin,
    month12MonthlyCashPaise: mCum,
    month12AnnualCashPaise: aCum,
    closingRemainingServiceMonths: last?.remainingServiceMonths ?? 0,
    closingEarnedSubRevenuePaise: last?.earnedSubRevenuePaise ?? 0,
    closingDeferredRevenuePaise: last?.deferredRevenueLiabilityPaise ?? 0,
    closingGstInvoicedPaise: last?.gstInvoicedLiabilityPaise ?? 0,
    closingGstCollectedPaise: last?.gstCollectedLiabilityPaise ?? 0,
    closingGstFloatAdvancePaise: last?.gstFloatAdvancePaise ?? 0,
    closingRefundReservePaise: last?.refundReservePaise ?? 0,
    closingUnrestrictedOperatingCashPaise: last?.unrestrictedOperatingCashPaise ?? 0,
  };
}

export function v14CashFlowStressScenarios() {
  const base = v14CashFlowValley({ collectionDelayMonths: 0 });
  const delay1 = v14CashFlowValley({ collectionDelayMonths: 1 });
  const delay2 = v14CashFlowValley({ collectionDelayMonths: 2 });
  const draw1L = v14CashFlowValley({ collectionDelayMonths: 0, monthlyFixedCashPaise: 12400000 });
  return [
    {
      scenario: 'Annual Prepay — 0-mo delay (₹60k draw)',
      troughPaise: base.annualMinCashPaise,
      month12BankCashPaise: base.month12AnnualCashPaise,
      deferredRevPaise: base.closingDeferredRevenuePaise,
      unrestrictedCashPaise: base.closingUnrestrictedOperatingCashPaise,
    },
    {
      scenario: 'Annual Prepay — 1-mo collection delay',
      troughPaise: delay1.annualMinCashPaise,
      month12BankCashPaise: delay1.month12AnnualCashPaise,
      deferredRevPaise: delay1.closingDeferredRevenuePaise,
      unrestrictedCashPaise: delay1.closingUnrestrictedOperatingCashPaise,
    },
    {
      scenario: 'Annual Prepay — 2-mo collection delay',
      troughPaise: delay2.annualMinCashPaise,
      month12BankCashPaise: delay2.month12AnnualCashPaise,
      deferredRevPaise: delay2.closingDeferredRevenuePaise,
      unrestrictedCashPaise: delay2.closingUnrestrictedOperatingCashPaise,
    },
    {
      scenario: 'Annual Prepay — ₹1L/mo founder draw (0-mo delay)',
      troughPaise: draw1L.annualMinCashPaise,
      month12BankCashPaise: draw1L.month12AnnualCashPaise,
      deferredRevPaise: draw1L.closingDeferredRevenuePaise,
      unrestrictedCashPaise: draw1L.closingUnrestrictedOperatingCashPaise,
    },
  ];
}


