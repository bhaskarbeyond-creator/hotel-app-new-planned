/**
 * AtithiOps V14.17 — Zero Out-of-Pocket Founder Risk Guard
 *
 * Hard programmatic kill-switches guaranteeing the founder NEVER risks money out of pocket:
 *   1. evaluateTrialSafetyGuard(): live free trials strictly require explicit sponsor budget coverage
 *      (otherwise falls back to FREE_SANDBOX_SHADOW with ₹0 infra burn).
 *   2. evaluatePrepaidEventGate(): PAY_PER_EVENT and EVENT_HOST_MICRO_PACK block QR gate minting
 *      and crew dispatch until 100% prepaid payment is confirmed; standby buffers must be prepaid
 *      by the hotel/host (zero AtithiOps subsidy).
 *   3. evaluateFixedCostUnlock(): Stage 0 Lean mode (₹0 founder draw) is allowed when collected cash
 *      covers lean cloud infra; scaling fixed costs above lean mode is LOCKED until collected cash
 *      covers >= minRunwayMonths (default 3 months).
 */

import type { Paise } from './commercial';

function formatIndianRupeesFromBigInt(paise: number | bigint, compactWholeRupees: boolean): { sign: string; value: string } {
  const wholePaise =
    typeof paise === 'bigint'
      ? paise
      : Number.isFinite(paise)
        ? BigInt(Number.isInteger(paise) ? paise : Math.round(paise))
        : 0n;
  const sign = wholePaise < 0n ? '-' : '';
  const absPaise = wholePaise < 0n ? -wholePaise : wholePaise;
  const rupeesStr = (absPaise / 100n).toString();
  const remPaise = absPaise % 100n;
  const groupedRupees =
    rupeesStr.length <= 3
      ? rupeesStr
      : `${rupeesStr.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${rupeesStr.slice(-3)}`;
  if (compactWholeRupees && remPaise === 0n) {
    return { sign, value: groupedRupees };
  }
  return { sign, value: `${groupedRupees}.${remPaise.toString().padStart(2, '0')}` };
}

export function formatRiskGuardInrFromPaise(paise: number | bigint, compactWholeRupees = false): string {
  const { sign, value } = formatIndianRupeesFromBigInt(paise, compactWholeRupees);
  return `${sign}₹${value}`;
}

export const DEFAULT_TRIAL_COST_PER_HOTEL_PAISE: Paise = 77_500; // ₹775 estimated live cost/hotel
export const DEFAULT_LEAN_CLOUD_INFRA_PAISE: Paise = 200_000; // ₹2,000/mo lean sandbox/cloud floor
export const DEFAULT_MIN_RUNWAY_MONTHS = 3;
export const MIN_DEAL_NET_MARGIN_PCT = 20;

export interface TrialSafetyGuardInput {
  liveTrialHotelsRequested: number;
  sponsorBudgetPaise?: number;
  costPerTrialHotelPaise?: number;
}

export interface TrialSafetyGuardResult {
  allowed: boolean;
  fallbackMode: 'LIVE_SPONSORED_TRIAL' | 'FREE_SANDBOX_SHADOW';
  requiredBudgetPaise: Paise;
  sponsorBudgetPaise: Paise;
  unfundedExposurePaise: Paise;
  outOfPocketBurnAllowed: false;
  reason: string;
}

export function evaluateTrialSafetyGuard(input: TrialSafetyGuardInput): TrialSafetyGuardResult {
  const requested = input?.liveTrialHotelsRequested;
  if (typeof requested !== 'number' || !Number.isSafeInteger(requested) || requested < 0 || requested > 1_000_000) {
    throw new RangeError('liveTrialHotelsRequested must be a safe integer between 0 and 1,000,000');
  }
  const sponsorBudgetPaise = input?.sponsorBudgetPaise ?? 0;
  if (typeof sponsorBudgetPaise !== 'number' || !Number.isSafeInteger(sponsorBudgetPaise) || sponsorBudgetPaise < 0) {
    throw new RangeError('sponsorBudgetPaise must be a non-negative safe integer');
  }
  const costPerTrialHotelPaise = input?.costPerTrialHotelPaise ?? DEFAULT_TRIAL_COST_PER_HOTEL_PAISE;
  if (
    typeof costPerTrialHotelPaise !== 'number' ||
    !Number.isSafeInteger(costPerTrialHotelPaise) ||
    costPerTrialHotelPaise < DEFAULT_TRIAL_COST_PER_HOTEL_PAISE
  ) {
    throw new RangeError(
      `costPerTrialHotelPaise must be a safe integer >= ${DEFAULT_TRIAL_COST_PER_HOTEL_PAISE} (₹775 hard floor)`
    );
  }

  const requiredBudgetPaise = requested * costPerTrialHotelPaise;
  if (!Number.isSafeInteger(requiredBudgetPaise)) {
    throw new RangeError('requiredBudgetPaise exceeded safe integer range');
  }

  const unfundedExposurePaise = Math.max(0, requiredBudgetPaise - sponsorBudgetPaise);
  const allowed = unfundedExposurePaise === 0;

  return {
    allowed,
    fallbackMode: allowed ? 'LIVE_SPONSORED_TRIAL' : 'FREE_SANDBOX_SHADOW',
    requiredBudgetPaise,
    sponsorBudgetPaise,
    unfundedExposurePaise,
    outOfPocketBurnAllowed: false,
    reason: allowed
      ? requested === 0
        ? 'No live trials requested — zero unfunded exposure.'
        : `Sponsor budget fully covers ${requested} live trial hotel(s) (${(() => {
            const formatted = formatIndianRupeesFromBigInt(requiredBudgetPaise, true);
            return `${formatted.sign}${formatted.value}`;
          })()} INR).`
      : `Blocked ${requested} unfunded live trial hotel(s): shortfall ${formatRiskGuardInrFromPaise(unfundedExposurePaise, true)}. Downgraded to FREE_SANDBOX_SHADOW (₹0 live burn).`,
  };
}

export type PrepaidGatePlanCode =
  | 'FREE_ONRAMP'
  | 'PAY_PER_EVENT'
  | 'EVENT_HOST_MICRO_PACK'
  | 'PACK_10'
  | 'PACK_25'
  | 'STARTER_15'
  | 'GROWTH_40'
  | 'ENTERPRISE';

export interface PrepaidEventGateInput {
  planCode: PrepaidGatePlanCode;
  paymentConfirmed: boolean;
  standbyRequested?: boolean;
  standbyPrepaid?: boolean;
}

export interface PrepaidEventGateResult {
  qrMintAllowed: boolean;
  dispatchAllowed: boolean;
  blockedReason: string | null;
  prepaidRequired: boolean;
  standbySubsidyAllowed: false;
  workerSoftwareFeePaise: 0;
}

const KNOWN_GATE_PLANS = new Set<PrepaidGatePlanCode>([
  'FREE_ONRAMP',
  'PAY_PER_EVENT',
  'EVENT_HOST_MICRO_PACK',
  'PACK_10',
  'PACK_25',
  'STARTER_15',
  'GROWTH_40',
  'ENTERPRISE',
]);

const STRICT_PREPAID_PLANS = new Set<PrepaidGatePlanCode>([
  'PAY_PER_EVENT',
  'EVENT_HOST_MICRO_PACK',
  'PACK_10',
  'PACK_25',
]);

export function evaluatePrepaidEventGate(input: PrepaidEventGateInput): PrepaidEventGateResult {
  if (!input || typeof input.planCode !== 'string') {
    return {
      qrMintAllowed: false,
      dispatchAllowed: false,
      blockedReason: 'Missing or non-string planCode — fail-closed.',
      prepaidRequired: true,
      standbySubsidyAllowed: false,
      workerSoftwareFeePaise: 0,
    };
  }
  const normalizedPlan = input.planCode.trim().toUpperCase();
  if (!KNOWN_GATE_PLANS.has(normalizedPlan as PrepaidGatePlanCode)) {
    return {
      qrMintAllowed: false,
      dispatchAllowed: false,
      blockedReason: `Unknown or malformed planCode '${normalizedPlan}' — fail-closed.`,
      prepaidRequired: true,
      standbySubsidyAllowed: false,
      workerSoftwareFeePaise: 0,
    };
  }
  const plan = normalizedPlan as PrepaidGatePlanCode;
  const prepaidRequired = STRICT_PREPAID_PLANS.has(plan);
  const paymentConfirmed = input.paymentConfirmed === true;
  const standbyRequested = input.standbyRequested === true;
  const standbyPrepaid = input.standbyPrepaid === true;

  if (prepaidRequired && !paymentConfirmed) {
    return {
      qrMintAllowed: false,
      dispatchAllowed: false,
      blockedReason: `${plan} requires 100% prepaid payment confirmation before QR gate minting or crew dispatch.`,
      prepaidRequired,
      standbySubsidyAllowed: false,
      workerSoftwareFeePaise: 0,
    };
  }

  if (standbyRequested && !standbyPrepaid) {
    return {
      qrMintAllowed: true,
      dispatchAllowed: false,
      blockedReason: 'Standby reliability buffer must be prepaid by the hotel/host before dispatch (zero AtithiOps subsidy).',
      prepaidRequired,
      standbySubsidyAllowed: false,
      workerSoftwareFeePaise: 0,
    };
  }

  return {
    qrMintAllowed: true,
    dispatchAllowed: true,
    blockedReason: null,
    prepaidRequired,
    standbySubsidyAllowed: false,
    workerSoftwareFeePaise: 0,
  };
}

export interface FixedCostUnlockInput {
  monthlyFixedCostPaise: number;
  collectedCashPaise: number;
  minRunwayMonths?: number;
  leanCloudInfraPaise?: number;
}

export interface FixedCostUnlockResult {
  unlocked: boolean;
  stageMode: 'STAGE_0_LEAN' | 'SCALED_RUNWAY_FUNDED' | 'SCALING_LOCKED';
  requiredCashPaise: Paise;
  collectedCashPaise: Paise;
  runwayMonths: number;
  cashShortfallPaise: Paise;
  founderOutOfPocketAllowed: false;
  reason: string;
}

export function evaluateFixedCostUnlock(input: FixedCostUnlockInput): FixedCostUnlockResult {
  const monthlyFixedCostPaise = input?.monthlyFixedCostPaise;
  const collectedCashPaise = input?.collectedCashPaise;
  const minRunwayMonths = input?.minRunwayMonths ?? DEFAULT_MIN_RUNWAY_MONTHS;
  const leanCloudInfraPaise = input?.leanCloudInfraPaise ?? DEFAULT_LEAN_CLOUD_INFRA_PAISE;

  if (typeof monthlyFixedCostPaise !== 'number' || !Number.isSafeInteger(monthlyFixedCostPaise) || monthlyFixedCostPaise < 0) {
    throw new RangeError('monthlyFixedCostPaise must be a non-negative safe integer');
  }
  if (typeof collectedCashPaise !== 'number' || !Number.isSafeInteger(collectedCashPaise) || collectedCashPaise < 0) {
    throw new RangeError('collectedCashPaise must be a non-negative safe integer');
  }
  if (typeof minRunwayMonths !== 'number' || !Number.isFinite(minRunwayMonths) || minRunwayMonths <= 0 || minRunwayMonths > 60) {
    throw new RangeError('minRunwayMonths must be a finite number between 0 and 60');
  }
  if (typeof leanCloudInfraPaise !== 'number' || !Number.isSafeInteger(leanCloudInfraPaise) || leanCloudInfraPaise < 0) {
    throw new RangeError('leanCloudInfraPaise must be a non-negative safe integer');
  }

  // Stage 0 Lean mode (₹0 founder draw, fixed cost <= lean cloud infra) is unlocked as soon as lean infra is covered.
  if (monthlyFixedCostPaise <= leanCloudInfraPaise) {
    const leanCovered = collectedCashPaise >= monthlyFixedCostPaise;
    const runwayMonths =
      monthlyFixedCostPaise === 0 ? Infinity : Math.round((collectedCashPaise / monthlyFixedCostPaise) * 100) / 100;
    return {
      unlocked: leanCovered,
      stageMode: 'STAGE_0_LEAN',
      requiredCashPaise: monthlyFixedCostPaise,
      collectedCashPaise,
      runwayMonths,
      cashShortfallPaise: Math.max(0, monthlyFixedCostPaise - collectedCashPaise),
      founderOutOfPocketAllowed: false,
      reason: leanCovered
        ? 'Stage 0 Lean mode (₹0 founder draw): collected cash covers lean cloud infra.'
        : 'Collected cash does not yet cover lean cloud infra.',
    };
  }

  const requiredCashPaise = Math.ceil(monthlyFixedCostPaise * minRunwayMonths);
  if (!Number.isSafeInteger(requiredCashPaise)) {
    throw new RangeError('requiredCashPaise exceeded safe integer range');
  }
  const runwayMonths = Math.round((collectedCashPaise / monthlyFixedCostPaise) * 100) / 100;
  const unlocked = collectedCashPaise >= requiredCashPaise;
  const cashShortfallPaise = Math.max(0, requiredCashPaise - collectedCashPaise);

  return {
    unlocked,
    stageMode: unlocked ? 'SCALED_RUNWAY_FUNDED' : 'SCALING_LOCKED',
    requiredCashPaise,
    collectedCashPaise,
    runwayMonths,
    cashShortfallPaise,
    founderOutOfPocketAllowed: false,
    reason: unlocked
      ? `Fixed-cost scaling unlocked: ${runwayMonths} mo runway meets >= ${minRunwayMonths} mo cash-in-bank gate.`
      : `Fixed-cost scaling LOCKED: ${runwayMonths} mo runway < required ${minRunwayMonths} mo (shortfall ${formatRiskGuardInrFromPaise(cashShortfallPaise, true)}). Stay in Stage 0 Lean mode.`,
  };
}

export interface DealMarginFloorInput {
  annualListPricePaise: number;
  totalDiscountPaise: number;
  referralCreditPaise: number;
  estimatedVariableCostPaise: number;
  minNetMarginPct?: number;
}

export interface DealMarginFloorResult {
  allowed: boolean;
  netRevenuePaise: Paise;
  totalConcessionsPaise: Paise;
  contributionMarginPaise: Paise;
  netMarginPct: number;
  minNetMarginPct: number;
  workerSoftwareFeePaise: 0;
  reason: string;
}

/**
 * V14.21 Combined Deal Margin-Floor Gate:
 * Rejects any stacked discount + referral credit combination that breaches minNetMarginPct
 * (default 20%) or yields <= ₹0 contribution margin. All monetary inputs must be non-negative safe integers.
 */
export function evaluateDealMarginFloor(input: DealMarginFloorInput): DealMarginFloorResult {
  const annualListPricePaise = input?.annualListPricePaise;
  const totalDiscountPaise = input?.totalDiscountPaise;
  const referralCreditPaise = input?.referralCreditPaise;
  const estimatedVariableCostPaise = input?.estimatedVariableCostPaise;
  const minNetMarginPct = input?.minNetMarginPct ?? MIN_DEAL_NET_MARGIN_PCT;

  for (const [label, val] of [
    ['annualListPricePaise', annualListPricePaise],
    ['totalDiscountPaise', totalDiscountPaise],
    ['referralCreditPaise', referralCreditPaise],
    ['estimatedVariableCostPaise', estimatedVariableCostPaise],
  ] as const) {
    if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0) {
      throw new RangeError(`${label} must be a non-negative safe integer`);
    }
  }
  if (
    typeof minNetMarginPct !== 'number' ||
    !Number.isFinite(minNetMarginPct) ||
    minNetMarginPct < MIN_DEAL_NET_MARGIN_PCT ||
    minNetMarginPct > 100
  ) {
    throw new RangeError(
      `minNetMarginPct must be a finite number between ${MIN_DEAL_NET_MARGIN_PCT} and 100 (hard floor)`
    );
  }

  const totalConcessionsPaise = totalDiscountPaise + referralCreditPaise;
  if (!Number.isSafeInteger(totalConcessionsPaise)) {
    throw new RangeError('totalConcessionsPaise exceeded safe integer range');
  }
  const netRevenuePaise = annualListPricePaise - totalConcessionsPaise;
  if (!Number.isSafeInteger(netRevenuePaise)) {
    throw new RangeError('netRevenuePaise exceeded safe integer range');
  }
  const contributionMarginPaise = netRevenuePaise - estimatedVariableCostPaise;
  if (!Number.isSafeInteger(contributionMarginPaise)) {
    throw new RangeError('contributionMarginPaise exceeded safe integer range');
  }

  if (netRevenuePaise <= 0) {
    return {
      allowed: false,
      netRevenuePaise,
      totalConcessionsPaise,
      contributionMarginPaise,
      netMarginPct: -100,
      minNetMarginPct,
      workerSoftwareFeePaise: 0,
      reason: `Blocked: stacked concessions (${formatRiskGuardInrFromPaise(totalConcessionsPaise, true)}) wipe out annual list price (net revenue <= ₹0).`,
    };
  }

  const rawMarginRatio = contributionMarginPaise / netRevenuePaise;
  const netMarginPct = Math.round(rawMarginRatio * 10000) / 100;

  if (contributionMarginPaise <= 0) {
    return {
      allowed: false,
      netRevenuePaise,
      totalConcessionsPaise,
      contributionMarginPaise,
      netMarginPct,
      minNetMarginPct,
      workerSoftwareFeePaise: 0,
      reason: `Blocked: negative/zero contribution margin (${formatRiskGuardInrFromPaise(contributionMarginPaise, true)}).`,
    };
  }

  const allowed = rawMarginRatio >= minNetMarginPct / 100;
  return {
    allowed,
    netRevenuePaise,
    totalConcessionsPaise,
    contributionMarginPaise,
    netMarginPct,
    minNetMarginPct,
    workerSoftwareFeePaise: 0,
    reason: allowed
      ? `Approved: net contribution ${netMarginPct.toFixed(2)}% meets >= ${minNetMarginPct}% margin floor (${formatRiskGuardInrFromPaise(contributionMarginPaise, true)}).`
      : `Blocked: stacked concessions compress net margin to ${netMarginPct.toFixed(2)}% (< ${minNetMarginPct}% floor).`,
  };
}

