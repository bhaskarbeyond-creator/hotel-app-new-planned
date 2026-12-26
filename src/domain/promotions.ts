/**
 * AtithiOps V14.4 — Tiered Hotel-First SaaS, Margin-Protected Promotions & Incentives Engine
 *
 * Addresses the operational-to-commercial alignment & incentive gaps (all amounts integer paise, ex-GST):
 *   1. Tiered annual plans tied to event volume (prevents 40-event halls paying 2-event pricing)
 *   2. Strict ARR discount floor (₹54,000/yr ex-GST minimum without explicit founder override)
 *   3. Non-stackable promo codes (SHADOW14 pilot, FOUNDER10 setup waiver only)
 *   4. Renewal-only referral credits (₹5,000 credit after paid invoice + 90 active days — zero cash leak)
 *   5. Agency Gold Compliance Tier (real upside for uploading KYC/ECR + keeping 0 no-shows)
 */

import type { Paise } from './commercial';

export type SaasTierCode = 'STARTER_15' | 'GROWTH_40' | 'ENTERPRISE';

export interface SaasTierPlan {
  code: SaasTierCode;
  label: string;
  annualPriceExGstPaise: Paise;
  setupFeeExGstPaise: Paise;
  includedEventsPerMonth: number;
  overagePerEventPaise: Paise;
}

export const SAAS_TIER_PLANS: Record<SaasTierCode, SaasTierPlan> = {
  STARTER_15: {
    code: 'STARTER_15',
    label: 'Starter (≤15 banquets/mo)',
    annualPriceExGstPaise: 5999000, // ₹59,990/yr ex-GST
    setupFeeExGstPaise: 999900, // ₹9,999 one-time
    includedEventsPerMonth: 15,
    overagePerEventPaise: 29900, // ₹299/event over cap
  },
  GROWTH_40: {
    code: 'GROWTH_40',
    label: 'Growth (≤40 banquets/mo)',
    annualPriceExGstPaise: 8607000, // ₹86,070/yr ex-GST (30% margin floor @ 35 hotels)
    setupFeeExGstPaise: 999900,
    includedEventsPerMonth: 40,
    overagePerEventPaise: 24900, // ₹249/event over cap
  },
  ENTERPRISE: {
    code: 'ENTERPRISE',
    label: 'Enterprise / Multi-Hall (>40 banquets/mo)',
    annualPriceExGstPaise: 9792000, // ₹97,920/yr ex-GST floor (custom above)
    setupFeeExGstPaise: 1999900,
    includedEventsPerMonth: 100,
    overagePerEventPaise: 19900,
  },
};

export const MIN_ANNUAL_ARR_FLOOR_PAISE: Paise = 5400000; // ₹54,000/yr ex-GST
export const REFERRAL_RENEWAL_CREDIT_PAISE: Paise = 500000; // ₹5,000 renewal-only credit
export const REFERRAL_MIN_ACTIVE_DAYS = 90;
export const PAY_PER_EVENT_FEE_PAISE: Paise = 49900; // ₹499 per verified banquet (ex-GST)
export const FREE_ONRAMP_MAX_EVENTS = 5; // Max 5 lifetime events on ₹0 on-ramp (zero subsidy loss)

/** P0-04 FIX: Immutable allow-list of approvers permitted to authorize below-floor ARR exceptions */
export const AUTHORIZED_FLOOR_APPROVERS: readonly string[] = Object.freeze(['usr_founder_01', 'usr_cfo_01']);

/**
 * P0-05 / P1-03 / P2-03 / P2-04 FIX:
 * Zero-loss ₹0/mo "Book & Use" on-ramp quote with:
 *   - NO 6th-event billing cliff (bills ONLY events beyond the 5 free lifetime events!)
 *   - Explicit remainingFreeEvents, nextEventFeeExGstPaise, activePlan, upgradeEligible
 */
export function quotePayPerEventOnRamp(params: {
  verifiedEventsCount: number;
  expectedEventsPerMonth: number;
}): {
  mode: 'FREE_ONRAMP' | 'PAY_PER_EVENT';
  activePlan: 'FREE_ONRAMP' | 'PAY_PER_EVENT';
  monthlySubscriptionPaise: 0;
  workerSoftwareFeePaise: 0;
  billableEventsCount: number;
  remainingFreeEvents: number;
  nextEventFeeExGstPaise: Paise;
  totalFeeExGstPaise: Paise;
  gst18Paise: Paise;
  totalFeeInclGstPaise: Paise;
  smsOtpIncluded: false;
  upgradeEligible: boolean;
  recommendAnnualUpgrade: boolean;
  recommendedPlan: SaasTierCode | 'FREE_ONRAMP' | 'PAY_PER_EVENT';
} {
  const count = Number.isSafeInteger(params.verifiedEventsCount) && params.verifiedEventsCount > 0 ? params.verifiedEventsCount : 0;
  const expMo = Number.isSafeInteger(params.expectedEventsPerMonth) && params.expectedEventsPerMonth > 0 ? params.expectedEventsPerMonth : 0;
  const isFree = count <= FREE_ONRAMP_MAX_EVENTS;
  const billableEventsCount = Math.max(0, count - FREE_ONRAMP_MAX_EVENTS);
  const remainingFreeEvents = Math.max(0, FREE_ONRAMP_MAX_EVENTS - count);
  const nextEventFeeExGstPaise = count >= FREE_ONRAMP_MAX_EVENTS ? PAY_PER_EVENT_FEE_PAISE : 0;
  const totalFeeExGstPaise = billableEventsCount * PAY_PER_EVENT_FEE_PAISE;
  const gst18Paise = Math.round((totalFeeExGstPaise * 18) / 100);
  const annualizedPayPerEvent = expMo * 12 * PAY_PER_EVENT_FEE_PAISE;
  const bestAnnual = recommendBestTierForEvents(expMo);
  const upgradeEligible = expMo >= 10 || annualizedPayPerEvent >= bestAnnual.estimatedAnnualExGstPaise;
  return {
    mode: isFree ? 'FREE_ONRAMP' : 'PAY_PER_EVENT',
    activePlan: isFree ? 'FREE_ONRAMP' : 'PAY_PER_EVENT',
    monthlySubscriptionPaise: 0,
    workerSoftwareFeePaise: 0,
    billableEventsCount,
    remainingFreeEvents,
    nextEventFeeExGstPaise,
    totalFeeExGstPaise,
    gst18Paise,
    totalFeeInclGstPaise: totalFeeExGstPaise + gst18Paise,
    smsOtpIncluded: false,
    upgradeEligible,
    recommendAnnualUpgrade: upgradeEligible,
    recommendedPlan: upgradeEligible ? bestAnnual.recommendedTier : isFree ? 'FREE_ONRAMP' : 'PAY_PER_EVENT',
  };
}

export type PromoCode = 'SHADOW14' | 'FOUNDER10';

export interface PromoApplicationInput {
  tier: SaasTierCode;
  promoCodes: string[];
  manualDiscountPaise?: Paise;
  /** E13: Explicit approver ID required when overriding below ₹54,000/yr ARR floor */
  founderOverrideApprovedBy?: string;
  existingFounderCohortCount?: number;
  nowMs: number;
  promoExpiresAtMs?: number;
}

export interface PromoQuoteResult {
  allowed: boolean;
  reason?: string;
  tier: SaasTierCode;
  effectiveAnnualArrExGstPaise: Paise;
  effectiveSetupFeeExGstPaise: Paise;
  gst18Paise: Paise;
  totalFirstYearInclGstPaise: Paise;
  pilotDays: number;
  appliedPromo: PromoCode | null;
}

export function quoteTierWithPromo(input: PromoApplicationInput): PromoQuoteResult {
  // E5: Use Object.hasOwn() so prototype keys like "toString" or "__proto__" are rejected
  if (!Object.hasOwn(SAAS_TIER_PLANS, input.tier)) {
    return {
      allowed: false,
      reason: `Unknown tier '${String(input.tier)}'`,
      tier: input.tier,
      effectiveAnnualArrExGstPaise: 0,
      effectiveSetupFeeExGstPaise: 0,
      gst18Paise: 0,
      totalFirstYearInclGstPaise: 0,
      pilotDays: 0,
      appliedPromo: null,
    };
  }
  const plan = SAAS_TIER_PLANS[input.tier];

  const normalizedCodes = input.promoCodes.map((c) => c.trim().toUpperCase()).filter(Boolean);
  if (normalizedCodes.length > 1) {
    return {
      allowed: false,
      reason: 'Promo codes are non-stackable (at most 1 promo code per contract).',
      tier: input.tier,
      effectiveAnnualArrExGstPaise: plan.annualPriceExGstPaise,
      effectiveSetupFeeExGstPaise: plan.setupFeeExGstPaise,
      gst18Paise: 0,
      totalFirstYearInclGstPaise: 0,
      pilotDays: 0,
      appliedPromo: null,
    };
  }

  const manualDiscount = input.manualDiscountPaise ?? 0;
  // F-05 FIX: Enforce integer paise (reject fractional paise like 0.5!)
  if (typeof manualDiscount !== 'number' || !Number.isSafeInteger(manualDiscount) || manualDiscount < 0) {
    return {
      allowed: false,
      reason: 'Invalid/negative/fractional manual discount amount (must be safe integer paise).',
      tier: input.tier,
      effectiveAnnualArrExGstPaise: plan.annualPriceExGstPaise,
      effectiveSetupFeeExGstPaise: plan.setupFeeExGstPaise,
      gst18Paise: 0,
      totalFirstYearInclGstPaise: 0,
      pilotDays: 0,
      appliedPromo: null,
    };
  }

  // E14: Reject non-finite nowMs or promoExpiresAtMs (NaN must NEVER bypass expiry!)
  if (!Number.isFinite(input.nowMs)) {
    return {
      allowed: false,
      reason: 'Invalid nowMs timestamp.',
      tier: input.tier,
      effectiveAnnualArrExGstPaise: plan.annualPriceExGstPaise,
      effectiveSetupFeeExGstPaise: plan.setupFeeExGstPaise,
      gst18Paise: 0,
      totalFirstYearInclGstPaise: 0,
      pilotDays: 0,
      appliedPromo: null,
    };
  }
  if (input.promoExpiresAtMs !== undefined && normalizedCodes.length === 1) {
    if (!Number.isFinite(input.promoExpiresAtMs) || input.nowMs > input.promoExpiresAtMs) {
      return {
        allowed: false,
        reason: `Promo code '${normalizedCodes[0]}' is expired or has an invalid expiry timestamp.`,
        tier: input.tier,
        effectiveAnnualArrExGstPaise: plan.annualPriceExGstPaise,
        effectiveSetupFeeExGstPaise: plan.setupFeeExGstPaise,
        gst18Paise: 0,
        totalFirstYearInclGstPaise: 0,
        pilotDays: 0,
        appliedPromo: null,
      };
    }
  }

  let effectiveArr = plan.annualPriceExGstPaise - manualDiscount;
  let effectiveSetup = plan.setupFeeExGstPaise;
  let pilotDays = 0;
  let appliedPromo: PromoCode | null = null;

  if (normalizedCodes.length === 1) {
    const code = normalizedCodes[0];
    if (code === 'SHADOW14') {
      pilotDays = 14;
      appliedPromo = 'SHADOW14';
    } else if (code === 'FOUNDER10') {
      // E12: Require explicit finite integer existingFounderCohortCount (never skip cap when omitted!)
      if (
        typeof input.existingFounderCohortCount !== 'number' ||
        !Number.isInteger(input.existingFounderCohortCount) ||
        input.existingFounderCohortCount < 0
      ) {
        return {
          allowed: false,
          reason: 'FOUNDER10 requires an explicit non-negative integer existingFounderCohortCount.',
          tier: input.tier,
          effectiveAnnualArrExGstPaise: plan.annualPriceExGstPaise,
          effectiveSetupFeeExGstPaise: plan.setupFeeExGstPaise,
          gst18Paise: 0,
          totalFirstYearInclGstPaise: 0,
          pilotDays: 0,
          appliedPromo: null,
        };
      }
      if (input.existingFounderCohortCount >= 10) {
        return {
          allowed: false,
          reason: 'FOUNDER10 cohort cap (10 hotels) reached.',
          tier: input.tier,
          effectiveAnnualArrExGstPaise: plan.annualPriceExGstPaise,
          effectiveSetupFeeExGstPaise: plan.setupFeeExGstPaise,
          gst18Paise: 0,
          totalFirstYearInclGstPaise: 0,
          pilotDays: 0,
          appliedPromo: null,
        };
      }
      effectiveSetup = 0; // Setup fee waived ONLY — full ARR protected!
      appliedPromo = 'FOUNDER10';
    } else {
      return {
        allowed: false,
        reason: `Unknown promo code '${code}'.`,
        tier: input.tier,
        effectiveAnnualArrExGstPaise: plan.annualPriceExGstPaise,
        effectiveSetupFeeExGstPaise: plan.setupFeeExGstPaise,
        gst18Paise: 0,
        totalFirstYearInclGstPaise: 0,
        pilotDays: 0,
        appliedPromo: null,
      };
    }
  }

  // P0-04 FIX: Absolute hard floor = 50% of plan ARR even with authorized override (never allow ₹0 ARR!)
  const absoluteMinFloorPaise = Math.floor(plan.annualPriceExGstPaise / 2);
  if (effectiveArr < absoluteMinFloorPaise) {
    return {
      allowed: false,
      reason: `Effective ARR (${effectiveArr}p) is below absolute 50% hard floor (${absoluteMinFloorPaise}p) — blocked even with override.`,
      tier: input.tier,
      effectiveAnnualArrExGstPaise: effectiveArr,
      effectiveSetupFeeExGstPaise: effectiveSetup,
      gst18Paise: 0,
      totalFirstYearInclGstPaise: 0,
      pilotDays,
      appliedPromo,
    };
  }
  const hasValidOverride =
    typeof input.founderOverrideApprovedBy === 'string' &&
    AUTHORIZED_FLOOR_APPROVERS.includes(input.founderOverrideApprovedBy.trim());
  if (effectiveArr < MIN_ANNUAL_ARR_FLOOR_PAISE && !hasValidOverride) {
    return {
      allowed: false,
      reason: `Effective ARR (${effectiveArr}p) breaches ₹54,000/yr ex-GST margin floor — requires authorized approver ID (N2 allow-list).`,
      tier: input.tier,
      effectiveAnnualArrExGstPaise: effectiveArr,
      effectiveSetupFeeExGstPaise: effectiveSetup,
      gst18Paise: 0,
      totalFirstYearInclGstPaise: 0,
      pilotDays,
      appliedPromo,
    };
  }

  const exGstTotal = Math.max(0, effectiveArr) + effectiveSetup;
  const gst18Paise = Math.round((exGstTotal * 18) / 100);
  return {
    allowed: true,
    tier: input.tier,
    effectiveAnnualArrExGstPaise: effectiveArr,
    effectiveSetupFeeExGstPaise: effectiveSetup,
    gst18Paise,
    totalFirstYearInclGstPaise: exGstTotal + gst18Paise,
    pilotDays,
    appliedPromo,
  };
}

/** Monthly event overage charge above tier included cap (integer paise, ex-GST). */
export function calculateTierOveragePaise(tier: SaasTierCode, eventsThisMonth: number): Paise {
  const plan = SAAS_TIER_PLANS[tier];
  if (!plan || !Number.isFinite(eventsThisMonth) || eventsThisMonth <= plan.includedEventsPerMonth) {
    return 0;
  }
  return Math.floor(eventsThisMonth - plan.includedEventsPerMonth) * plan.overagePerEventPaise;
}

/**
 * P0-11 FIX: Recommend the cheapest annual tier (+ annualized overages) for a given monthly event volume.
 * Prevents Starter + overage costing ₹1,49,690/yr when Growth is ₹86,070/yr (saves ₹63,620/yr!).
 */
export function recommendBestTierForEvents(eventsPerMonth: number): {
  recommendedTier: SaasTierCode;
  estimatedAnnualExGstPaise: Paise;
  starterAnnualExGstPaise: Paise;
  savingsVsStarterPaise: Paise;
} {
  const safeEvents = Number.isFinite(eventsPerMonth) && eventsPerMonth > 0 ? Math.floor(eventsPerMonth) : 0;
  const tiers: SaasTierCode[] = ['STARTER_15', 'GROWTH_40', 'ENTERPRISE'];
  let bestTier: SaasTierCode = 'STARTER_15';
  let bestCost = Number.MAX_SAFE_INTEGER;
  let starterCost = 0;

  for (const t of tiers) {
    const annual = SAAS_TIER_PLANS[t].annualPriceExGstPaise + calculateTierOveragePaise(t, safeEvents) * 12;
    if (t === 'STARTER_15') starterCost = annual;
    if (annual < bestCost) {
      bestCost = annual;
      bestTier = t;
    }
  }
  return {
    recommendedTier: bestTier,
    estimatedAnnualExGstPaise: bestCost,
    starterAnnualExGstPaise: starterCost,
    savingsVsStarterPaise: Math.max(0, starterCost - bestCost),
  };
}

/** Renewal-only hotel referral credit (zero upfront cash leak, zero fake referrals). */
export function evaluateReferralCredit(params: {
  referredHotelPaidAnnualInvoice: boolean;
  referredHotelActiveDays: number;
  creditAlreadyIssued: boolean;
  referrerActive: boolean;
}): { eligible: boolean; creditPaise: Paise; reason?: string } {
  if (!params.referrerActive) return { eligible: false, creditPaise: 0, reason: 'Referrer subscription inactive' };
  if (params.creditAlreadyIssued) return { eligible: false, creditPaise: 0, reason: 'Credit already issued' };
  if (!params.referredHotelPaidAnnualInvoice) return { eligible: false, creditPaise: 0, reason: 'Referred hotel invoice unpaid' };
  if (!Number.isFinite(params.referredHotelActiveDays) || params.referredHotelActiveDays < REFERRAL_MIN_ACTIVE_DAYS) {
    return { eligible: false, creditPaise: 0, reason: `Minimum ${REFERRAL_MIN_ACTIVE_DAYS} active days required` };
  }
  return { eligible: true, creditPaise: REFERRAL_RENEWAL_CREDIT_PAISE };
}

/** Agency Gold Compliance Tier — real incentive for timely KYC/ECR + zero no-shows. */
export function evaluateAgencyComplianceTier(params: {
  activeClraLicense: boolean;
  timelyMonthlyEcr: boolean;
  noShowCountLast10Events: number;
  disputeRatePct: number;
}): { tier: 'GOLD' | 'STANDARD' | 'HOLD'; fasterPaySlaDays: number | null; waterfallPriority: boolean } {
  if (!params.activeClraLicense || !params.timelyMonthlyEcr) {
    return { tier: 'HOLD', fasterPaySlaDays: null, waterfallPriority: false };
  }
  if (
    params.noShowCountLast10Events === 0 &&
    Number.isFinite(params.disputeRatePct) &&
    params.disputeRatePct >= 0 &&
    params.disputeRatePct < 2
  ) {
    return { tier: 'GOLD', fasterPaySlaDays: 7, waterfallPriority: true };
  }
  return { tier: 'STANDARD', fasterPaySlaDays: 15, waterfallPriority: false };
}
