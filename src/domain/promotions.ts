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
import { constantTimeEqualHex, hmacSha256HexSync } from './paymentProvider';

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
 * V14.13 FIX (ChatGPT P0): Quote-specific server-signed approval record.
 * A bare approver ID string (`usr_founder_01`) can NEVER authorize a below-floor discount.
 */
export interface FloorOverrideApproval {
  tenantId: string;
  quoteId: string;
  tier: SaasTierCode;
  minAllowedArrPaise: Paise;
  approverId: string;
  expiresAtMs: number;
  reason: string;
  signatureHex: string;
}

function buildFloorOverrideCanonical(payload: Omit<FloorOverrideApproval, 'signatureHex'>): string {
  return [
    'OVERRIDE_V1',
    payload.tenantId.trim(),
    payload.quoteId.trim(),
    payload.tier,
    String(payload.minAllowedArrPaise),
    payload.approverId.trim(),
    String(payload.expiresAtMs),
    payload.reason.trim(),
  ].join('|');
}

export function signFloorOverrideApproval(
  payload: Omit<FloorOverrideApproval, 'signatureHex'>,
  secret: string
): FloorOverrideApproval {
  const cleanSecret = typeof secret === 'string' ? secret.trim() : '';
  if (!cleanSecret) throw new RangeError('Override signing secret is required');
  if (!AUTHORIZED_FLOOR_APPROVERS.includes(payload.approverId.trim())) {
    throw new RangeError(`Approver '${payload.approverId}' is not on AUTHORIZED_FLOOR_APPROVERS allow-list`);
  }
  if (!payload.tenantId.trim() || !payload.quoteId.trim() || !payload.reason.trim()) {
    throw new RangeError('tenantId, quoteId, and reason are required');
  }
  if (!Number.isSafeInteger(payload.minAllowedArrPaise) || payload.minAllowedArrPaise <= 0) {
    throw new RangeError('minAllowedArrPaise must be a positive safe integer');
  }
  if (!Number.isSafeInteger(payload.expiresAtMs) || payload.expiresAtMs < 0) {
    throw new RangeError('expiresAtMs must be a non-negative safe integer');
  }
  const canonical = buildFloorOverrideCanonical(payload);
  return {
    ...payload,
    tenantId: payload.tenantId.trim(),
    quoteId: payload.quoteId.trim(),
    approverId: payload.approverId.trim(),
    reason: payload.reason.trim(),
    signatureHex: hmacSha256HexSync(cleanSecret, canonical),
  };
}

export function verifySignedFloorOverride(params: {
  approval: FloorOverrideApproval | undefined;
  secret: string | undefined;
  expectedTenantId: string | undefined;
  expectedQuoteId: string | undefined;
  tier: SaasTierCode;
  effectiveArrPaise: Paise;
  nowMs: number;
}): { valid: boolean; reason?: string } {
  const { approval, secret, expectedTenantId, expectedQuoteId, tier, effectiveArrPaise, nowMs } = params;
  const cleanSecret = typeof secret === 'string' ? secret.trim() : '';
  if (!cleanSecret) return { valid: false, reason: 'Override signing secret not configured — fail-closed.' };
  if (!approval) return { valid: false, reason: 'Signed floor-override approval record is required (bare approver ID rejected).' };
  if (!expectedTenantId?.trim() || !expectedQuoteId?.trim()) {
    return { valid: false, reason: 'Quote tenantId and quoteId are required to verify floor override.' };
  }
  if (!AUTHORIZED_FLOOR_APPROVERS.includes(approval.approverId?.trim?.() ?? '')) {
    return { valid: false, reason: 'Override approver is not authorized.' };
  }
  if (approval.tenantId !== expectedTenantId.trim() || approval.quoteId !== expectedQuoteId.trim()) {
    return { valid: false, reason: 'Override approval is bound to a different tenant or quote.' };
  }
  if (approval.tier !== tier) {
    return { valid: false, reason: 'Override approval tier mismatch.' };
  }
  if (!Number.isSafeInteger(approval.expiresAtMs) || !Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs > approval.expiresAtMs) {
    return { valid: false, reason: 'Override approval expired or invalid timestamp.' };
  }
  if (!Number.isSafeInteger(approval.minAllowedArrPaise) || effectiveArrPaise < approval.minAllowedArrPaise) {
    return { valid: false, reason: 'Effective ARR is lower than approved minimum.' };
  }
  if (typeof approval.reason !== 'string' || !approval.reason.trim()) {
    return { valid: false, reason: 'Override reason is required.' };
  }
  const canonical = buildFloorOverrideCanonical(approval);
  const expectedSig = hmacSha256HexSync(cleanSecret, canonical);
  if (!constantTimeEqualHex(approval.signatureHex ?? '', expectedSig)) {
    return { valid: false, reason: 'Invalid floor-override HMAC signature.' };
  }
  return { valid: true };
}

/**
 * P0-05 / P1-03 / P2-03 / P2-04 / V14.13 FIX:
 * Zero-loss ₹0/mo "Book & Use" on-ramp quote with:
 *   - NO 6th-event billing cliff (bills ONLY events beyond the 5 free lifetime events!)
 *   - Safe-integer arithmetic guard on huge event counts
 *   - Upgrade recommendation compares FULL FIRST-YEAR COST incl. setup fee!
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
  const MAX_REASONABLE_EVENTS = 1_000_000;
  const count = Number.isSafeInteger(params.verifiedEventsCount) && params.verifiedEventsCount > 0 ? params.verifiedEventsCount : 0;
  const expMo = Number.isSafeInteger(params.expectedEventsPerMonth) && params.expectedEventsPerMonth > 0 ? params.expectedEventsPerMonth : 0;
  if (count > MAX_REASONABLE_EVENTS || expMo > MAX_REASONABLE_EVENTS) {
    throw new RangeError(`Event counts must be safe integers <= ${MAX_REASONABLE_EVENTS}`);
  }
  const isFree = count <= FREE_ONRAMP_MAX_EVENTS;
  const billableEventsCount = Math.max(0, count - FREE_ONRAMP_MAX_EVENTS);
  const remainingFreeEvents = Math.max(0, FREE_ONRAMP_MAX_EVENTS - count);
  const nextEventFeeExGstPaise = count >= FREE_ONRAMP_MAX_EVENTS ? PAY_PER_EVENT_FEE_PAISE : 0;
  const totalFeeExGstPaise = billableEventsCount * PAY_PER_EVENT_FEE_PAISE;
  const gst18Paise = Math.round((totalFeeExGstPaise * 18) / 100);
  const totalFeeInclGstPaise = totalFeeExGstPaise + gst18Paise;
  if (
    !Number.isSafeInteger(totalFeeExGstPaise) ||
    !Number.isSafeInteger(gst18Paise) ||
    !Number.isSafeInteger(totalFeeInclGstPaise)
  ) {
    throw new RangeError('Monetary calculation exceeded safe integer precision');
  }
  const annualizedPayPerEvent = expMo * 12 * PAY_PER_EVENT_FEE_PAISE;
  const bestAnnual = recommendBestTierForEvents(expMo);
  // Compare true first-year total cost INCLUDING one-time setup fee!
  const upgradeEligible = annualizedPayPerEvent >= bestAnnual.estimatedFirstYearExGstPaise;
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
    totalFeeInclGstPaise,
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
  /** @deprecated Bare approver ID string is no longer sufficient below ₹54,000/yr ARR floor. Use floorOverrideApproval + overrideSigningSecret. */
  founderOverrideApprovedBy?: string;
  /** V14.13: Quote-specific HMAC-signed approval record required for below-floor discounts. */
  floorOverrideApproval?: FloorOverrideApproval;
  overrideSigningSecret?: string;
  tenantId?: string;
  quoteId?: string;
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
  if (effectiveArr < MIN_ANNUAL_ARR_FLOOR_PAISE) {
    const overrideCheck = verifySignedFloorOverride({
      approval: input.floorOverrideApproval,
      secret: input.overrideSigningSecret,
      expectedTenantId: input.tenantId,
      expectedQuoteId: input.quoteId,
      tier: input.tier,
      effectiveArrPaise: effectiveArr,
      nowMs: input.nowMs,
    });
    if (!overrideCheck.valid) {
      return {
        allowed: false,
        reason: `Effective ARR (${effectiveArr}p) breaches ₹54,000/yr ex-GST margin floor — ${overrideCheck.reason}`,
        tier: input.tier,
        effectiveAnnualArrExGstPaise: effectiveArr,
        effectiveSetupFeeExGstPaise: effectiveSetup,
        gst18Paise: 0,
        totalFirstYearInclGstPaise: 0,
        pilotDays,
        appliedPromo,
      };
    }
  }

  const exGstTotal = Math.max(0, effectiveArr) + effectiveSetup;
  const gst18Paise = Math.round((exGstTotal * 18) / 100);
  const totalFirstYearInclGstPaise = exGstTotal + gst18Paise;
  if (!Number.isSafeInteger(exGstTotal) || !Number.isSafeInteger(gst18Paise) || !Number.isSafeInteger(totalFirstYearInclGstPaise)) {
    return {
      allowed: false,
      reason: 'Monetary total exceeded safe integer precision.',
      tier: input.tier,
      effectiveAnnualArrExGstPaise: effectiveArr,
      effectiveSetupFeeExGstPaise: effectiveSetup,
      gst18Paise: 0,
      totalFirstYearInclGstPaise: 0,
      pilotDays,
      appliedPromo,
    };
  }
  return {
    allowed: true,
    tier: input.tier,
    effectiveAnnualArrExGstPaise: effectiveArr,
    effectiveSetupFeeExGstPaise: effectiveSetup,
    gst18Paise,
    totalFirstYearInclGstPaise,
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
 * P0-11 / V14.13 FIX: Recommend the cheapest annual tier for a given monthly event volume
 * using FULL FIRST-YEAR COST (annual + one-time setup fee + annualized overages).
 */
export function recommendBestTierForEvents(eventsPerMonth: number): {
  recommendedTier: SaasTierCode;
  estimatedFirstYearExGstPaise: Paise;
  recurringAnnualExGstPaise: Paise;
  estimatedAnnualExGstPaise: Paise;
  starterAnnualExGstPaise: Paise;
  savingsVsStarterPaise: Paise;
} {
  const safeEvents = Number.isSafeInteger(eventsPerMonth) && eventsPerMonth > 0 ? eventsPerMonth : 0;
  const tiers: SaasTierCode[] = ['STARTER_15', 'GROWTH_40', 'ENTERPRISE'];
  let bestTier: SaasTierCode = 'STARTER_15';
  let bestFirstYearCost = Number.MAX_SAFE_INTEGER;
  let bestRecurringCost = Number.MAX_SAFE_INTEGER;
  let starterFirstYearCost = 0;

  for (const t of tiers) {
    const plan = SAAS_TIER_PLANS[t];
    const recurring = plan.annualPriceExGstPaise + calculateTierOveragePaise(t, safeEvents) * 12;
    const firstYear = recurring + plan.setupFeeExGstPaise;
    if (t === 'STARTER_15') starterFirstYearCost = firstYear;
    if (firstYear < bestFirstYearCost) {
      bestFirstYearCost = firstYear;
      bestRecurringCost = recurring;
      bestTier = t;
    }
  }
  return {
    recommendedTier: bestTier,
    estimatedFirstYearExGstPaise: bestFirstYearCost,
    recurringAnnualExGstPaise: bestRecurringCost,
    estimatedAnnualExGstPaise: bestFirstYearCost,
    starterAnnualExGstPaise: starterFirstYearCost,
    savingsVsStarterPaise: Math.max(0, starterFirstYearCost - bestFirstYearCost),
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
