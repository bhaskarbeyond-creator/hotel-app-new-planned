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

export function formatPromoInrFromPaise(paise: number | bigint, compactWholeRupees = false): string {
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
    return `${sign}₹${groupedRupees}`;
  }
  return `${sign}₹${groupedRupees}.${remPaise.toString().padStart(2, '0')}`;
}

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

const MAX_OVERRIDE_ID_LEN = 128;
const MAX_OVERRIDE_REASON_LEN = 512;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

function assertValidOverrideText(value: unknown, label: string, maxLen: number): string {
  if (typeof value !== 'string') {
    throw new RangeError(`${label} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new RangeError(`${label} is required and cannot be blank`);
  }
  if (trimmed.length > maxLen) {
    throw new RangeError(`${label} exceeds maximum length of ${maxLen} characters`);
  }
  if (CONTROL_CHAR_REGEX.test(trimmed)) {
    throw new RangeError(`${label} must not contain control characters`);
  }
  return trimmed;
}

function buildFloorOverrideCanonical(payload: Omit<FloorOverrideApproval, 'signatureHex'>): string {
  const tenantId = assertValidOverrideText(payload.tenantId, 'tenantId', MAX_OVERRIDE_ID_LEN);
  const quoteId = assertValidOverrideText(payload.quoteId, 'quoteId', MAX_OVERRIDE_ID_LEN);
  const approverId = assertValidOverrideText(payload.approverId, 'approverId', MAX_OVERRIDE_ID_LEN);
  const reason = assertValidOverrideText(payload.reason, 'reason', MAX_OVERRIDE_REASON_LEN);
  if (!Object.hasOwn(SAAS_TIER_PLANS, payload.tier)) {
    throw new RangeError(`Unknown tier '${String(payload.tier)}'`);
  }
  if (!Number.isSafeInteger(payload.minAllowedArrPaise) || payload.minAllowedArrPaise <= 0) {
    throw new RangeError('minAllowedArrPaise must be a positive safe integer');
  }
  if (!Number.isSafeInteger(payload.expiresAtMs) || payload.expiresAtMs < 0) {
    throw new RangeError('expiresAtMs must be a non-negative safe integer');
  }
  return JSON.stringify([
    'OVERRIDE_V2',
    tenantId,
    quoteId,
    payload.tier,
    payload.minAllowedArrPaise,
    approverId,
    payload.expiresAtMs,
    reason,
  ]);
}

export function signFloorOverrideApproval(
  payload: Omit<FloorOverrideApproval, 'signatureHex'>,
  secret: string
): FloorOverrideApproval {
  const cleanSecret = typeof secret === 'string' ? secret.trim() : '';
  if (!cleanSecret) throw new RangeError('Override signing secret is required');
  const approverId = assertValidOverrideText(payload.approverId, 'approverId', MAX_OVERRIDE_ID_LEN);
  if (!AUTHORIZED_FLOOR_APPROVERS.includes(approverId)) {
    throw new RangeError(`Approver '${approverId}' is not on AUTHORIZED_FLOOR_APPROVERS allow-list`);
  }
  const tenantId = assertValidOverrideText(payload.tenantId, 'tenantId', MAX_OVERRIDE_ID_LEN);
  const quoteId = assertValidOverrideText(payload.quoteId, 'quoteId', MAX_OVERRIDE_ID_LEN);
  const reason = assertValidOverrideText(payload.reason, 'reason', MAX_OVERRIDE_REASON_LEN);
  const normalizedPayload: Omit<FloorOverrideApproval, 'signatureHex'> = {
    ...payload,
    tenantId,
    quoteId,
    approverId,
    reason,
  };
  const canonical = buildFloorOverrideCanonical(normalizedPayload);
  return {
    ...normalizedPayload,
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
  if (!approval || typeof approval !== 'object') {
    return { valid: false, reason: 'Signed floor-override approval record is required (bare approver ID rejected).' };
  }
  let cleanExpectedTenant: string;
  let cleanExpectedQuote: string;
  let approvalTenant: string;
  let approvalQuote: string;
  let approvalApprover: string;
  let approvalReason: string;
  try {
    cleanExpectedTenant = assertValidOverrideText(expectedTenantId, 'expectedTenantId', MAX_OVERRIDE_ID_LEN);
    cleanExpectedQuote = assertValidOverrideText(expectedQuoteId, 'expectedQuoteId', MAX_OVERRIDE_ID_LEN);
    approvalTenant = assertValidOverrideText(approval.tenantId, 'tenantId', MAX_OVERRIDE_ID_LEN);
    approvalQuote = assertValidOverrideText(approval.quoteId, 'quoteId', MAX_OVERRIDE_ID_LEN);
    approvalApprover = assertValidOverrideText(approval.approverId, 'approverId', MAX_OVERRIDE_ID_LEN);
    approvalReason = assertValidOverrideText(approval.reason, 'reason', MAX_OVERRIDE_REASON_LEN);
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : 'Invalid override identifier.' };
  }
  if (!AUTHORIZED_FLOOR_APPROVERS.includes(approvalApprover)) {
    return { valid: false, reason: 'Override approver is not authorized.' };
  }
  if (approvalTenant !== cleanExpectedTenant || approvalQuote !== cleanExpectedQuote) {
    return { valid: false, reason: 'Override approval is bound to a different tenant or quote.' };
  }
  if (approval.tier !== tier || !Object.hasOwn(SAAS_TIER_PLANS, approval.tier)) {
    return { valid: false, reason: 'Override approval tier mismatch.' };
  }
  if (!Number.isSafeInteger(approval.expiresAtMs) || approval.expiresAtMs < 0 || !Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs >= approval.expiresAtMs) {
    return { valid: false, reason: 'Override approval expired or invalid timestamp.' };
  }
  if (!Number.isSafeInteger(approval.minAllowedArrPaise) || approval.minAllowedArrPaise <= 0 || !Number.isSafeInteger(effectiveArrPaise) || effectiveArrPaise < approval.minAllowedArrPaise) {
    return { valid: false, reason: 'Effective ARR is lower than approved minimum.' };
  }
  let canonical: string;
  try {
    canonical = buildFloorOverrideCanonical({
      tenantId: approvalTenant,
      quoteId: approvalQuote,
      tier: approval.tier,
      minAllowedArrPaise: approval.minAllowedArrPaise,
      approverId: approvalApprover,
      expiresAtMs: approval.expiresAtMs,
      reason: approvalReason,
    });
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : 'Invalid floor-override payload.' };
  }
  const expectedSig = hmacSha256HexSync(cleanSecret, canonical);
  if (!constantTimeEqualHex(typeof approval.signatureHex === 'string' ? approval.signatureHex : '', expectedSig)) {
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
export const MAX_REASONABLE_EVENTS = 1_000_000;

function assertValidEventCount(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_REASONABLE_EVENTS) {
    throw new RangeError(`${label} must be a safe integer between 0 and ${MAX_REASONABLE_EVENTS}`);
  }
  return value;
}

function assertSafeIntegerArithmetic(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Monetary calculation (${label}) exceeded safe integer precision`);
  }
  return value;
}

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
  const count = assertValidEventCount(params?.verifiedEventsCount, 'verifiedEventsCount');
  const expMo = assertValidEventCount(params?.expectedEventsPerMonth, 'expectedEventsPerMonth');
  const isFree = count <= FREE_ONRAMP_MAX_EVENTS;
  const billableEventsCount = Math.max(0, count - FREE_ONRAMP_MAX_EVENTS);
  const remainingFreeEvents = Math.max(0, FREE_ONRAMP_MAX_EVENTS - count);
  const nextEventFeeExGstPaise = count >= FREE_ONRAMP_MAX_EVENTS ? PAY_PER_EVENT_FEE_PAISE : 0;
  const totalFeeExGstPaise = assertSafeIntegerArithmetic(billableEventsCount * PAY_PER_EVENT_FEE_PAISE, 'totalFeeExGstPaise');
  const gst18Scaled = assertSafeIntegerArithmetic(totalFeeExGstPaise * 18, 'gst18Scaled');
  const gst18Paise = assertSafeIntegerArithmetic(Math.round(gst18Scaled / 100), 'gst18Paise');
  const totalFeeInclGstPaise = assertSafeIntegerArithmetic(totalFeeExGstPaise + gst18Paise, 'totalFeeInclGstPaise');

  // V14.14 FIX: Deduct remaining unused free lifetime events from Year-1 Pay-Per-Event projection
  const projectedYear1Events = assertSafeIntegerArithmetic(expMo * 12, 'projectedYear1Events');
  const projectedYear1BillableEvents = Math.max(0, projectedYear1Events - remainingFreeEvents);
  const annualizedPayPerEvent = assertSafeIntegerArithmetic(
    projectedYear1BillableEvents * PAY_PER_EVENT_FEE_PAISE,
    'annualizedPayPerEvent'
  );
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
  const plan = Object.hasOwn(SAAS_TIER_PLANS, tier) ? SAAS_TIER_PLANS[tier] : undefined;
  const validEvents = assertValidEventCount(eventsThisMonth, 'eventsThisMonth');
  if (!plan || validEvents <= plan.includedEventsPerMonth) {
    return 0;
  }
  const overageEvents = validEvents - plan.includedEventsPerMonth;
  return assertSafeIntegerArithmetic(overageEvents * plan.overagePerEventPaise, 'tierOveragePaise');
}

/**
 * P0-11 / V14.13 / V14.14 FIX: Recommend the cheapest annual tier for a given monthly event volume
 * using FULL FIRST-YEAR COST (annual + one-time setup fee + annualized overages), rejecting invalid counts.
 */
export function recommendBestTierForEvents(eventsPerMonth: number): {
  recommendedTier: SaasTierCode;
  estimatedFirstYearExGstPaise: Paise;
  recurringAnnualExGstPaise: Paise;
  estimatedAnnualExGstPaise: Paise;
  starterAnnualExGstPaise: Paise;
  savingsVsStarterPaise: Paise;
} {
  const safeEvents = assertValidEventCount(eventsPerMonth, 'eventsPerMonth');
  const tiers: SaasTierCode[] = ['STARTER_15', 'GROWTH_40', 'ENTERPRISE'];
  let bestTier: SaasTierCode = 'STARTER_15';
  let bestFirstYearCost = Number.MAX_SAFE_INTEGER;
  let bestRecurringCost = Number.MAX_SAFE_INTEGER;
  let starterFirstYearCost = 0;

  for (const t of tiers) {
    const plan = SAAS_TIER_PLANS[t];
    const annualOverage = assertSafeIntegerArithmetic(calculateTierOveragePaise(t, safeEvents) * 12, `${t}.annualOverage`);
    const recurring = assertSafeIntegerArithmetic(plan.annualPriceExGstPaise + annualOverage, `${t}.recurring`);
    const firstYear = assertSafeIntegerArithmetic(recurring + plan.setupFeeExGstPaise, `${t}.firstYear`);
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
    savingsVsStarterPaise: assertSafeIntegerArithmetic(Math.max(0, starterFirstYearCost - bestFirstYearCost), 'savingsVsStarterPaise'),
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

/**
 * V14.15: Day-1 Open-Access, Profitable-for-Everyone Commercial Module (all amounts integer paise, ex-GST).
 * Preserves ₹0 worker fee, ₹0 mandatory agency fee, prepaid-only family micro-pack, and ₹0 lending/insurance base forecast.
 */
export const DAY_ONE_ADDONS = Object.freeze({
  hotelGroupHqMonthlyPaise: 299900 as Paise, // ₹2,999/mo ex-GST optional multi-property dashboard
  emergencyMatchFeePaise: 9900 as Paise, // ₹99 per completed emergency replacement ex-GST
  freeOnRampTrialCostEstimatePaise: 77500 as Paise, // ₹775 estimated live cost per unfunded free-trial hotel
  eventHostMicroPack: Object.freeze({
    code: 'EVENT_HOST_MICRO_PACK' as const,
    feePerEventPaise: 99900 as Paise, // ₹999/event prepaid ex-GST (verification/QR/receipts only)
    freeTrialAllowed: false as const,
    paidAdsAllowed: false as const,
    laborBilledSeparatelyByAgency: true as const,
  }),
  agencyBasicMonthlyPaise: 0 as const, // ₹0 forever
  agencyProMonthlyPaise: 149900 as Paise, // ₹1,499/mo ex-GST optional
  workerSoftwareFeePaise: 0 as const, // ₹0 forever
  verifiedWorkerPassportFeePaise: 0 as const, // ₹0 forever (opt-in agency-mediated availability)
  lendingRevenuePaise: 0 as const, // Locked ₹0 until licensed RBI partner exists
  insuranceCommissionPaise: 0 as const, // Locked ₹0 until licensed IRDAI partner exists
});

export interface DayOneEcosystemQuoteInput {
  hotelGroupHqCount: number;
  emergencyReplacementsCount: number;
  eventHostMicroPackEvents: number;
  agencyProCount: number;
  unfundedTrialHotelsCount: number;
  /** V14.15.1: Explicit approved sponsor budget cap (paise). Replaces bare boolean suppression. */
  sponsorBudgetPaise?: number;
}

export interface DayOneEcosystemQuoteResult {
  hotelAddonsExGstPaise: Paise;
  eventHostExGstPaise: Paise;
  agencyAddonsExGstPaise: Paise;
  totalRevenueExGstPaise: Paise;
  gst18Paise: Paise;
  totalRevenueInclGstPaise: Paise;
  estimatedTrialSubsidyCostPaise: Paise;
  sponsorBudgetPaise: Paise;
  unfundedTrialLiabilityPaise: Paise;
  sponsorBudgetFunded: boolean;
  trialSubsidyBlocked: boolean;
  trialSubsidyWarning: string | null;
  agencyMandatoryFeePaise: 0;
  workerSoftwareFeePaise: 0;
  verifiedWorkerPassportFeePaise: 0;
  lendingRevenuePaise: 0;
  insuranceCommissionPaise: 0;
  eventHostFreeTrialAllowed: false;
  eventHostPaidAdsAllowed: false;
}

export function quoteDayOneEcosystem(input: DayOneEcosystemQuoteInput): DayOneEcosystemQuoteResult {
  const groupHq = assertValidEventCount(input?.hotelGroupHqCount, 'hotelGroupHqCount');
  const emergency = assertValidEventCount(input?.emergencyReplacementsCount, 'emergencyReplacementsCount');
  const hostEvents = assertValidEventCount(input?.eventHostMicroPackEvents, 'eventHostMicroPackEvents');
  const agencyPro = assertValidEventCount(input?.agencyProCount, 'agencyProCount');
  const trials = assertValidEventCount(input?.unfundedTrialHotelsCount, 'unfundedTrialHotelsCount');
  const sponsorBudgetPaise = input?.sponsorBudgetPaise ?? 0;
  if (typeof sponsorBudgetPaise !== 'number' || !Number.isSafeInteger(sponsorBudgetPaise) || sponsorBudgetPaise < 0) {
    throw new RangeError('sponsorBudgetPaise must be a non-negative safe integer');
  }

  const hotelAddonsExGstPaise = assertSafeIntegerArithmetic(
    assertSafeIntegerArithmetic(groupHq * DAY_ONE_ADDONS.hotelGroupHqMonthlyPaise, 'groupHq') +
      assertSafeIntegerArithmetic(emergency * DAY_ONE_ADDONS.emergencyMatchFeePaise, 'emergency'),
    'hotelAddonsExGstPaise'
  );
  const eventHostExGstPaise = assertSafeIntegerArithmetic(
    hostEvents * DAY_ONE_ADDONS.eventHostMicroPack.feePerEventPaise,
    'eventHostExGstPaise'
  );
  const agencyAddonsExGstPaise = assertSafeIntegerArithmetic(
    agencyPro * DAY_ONE_ADDONS.agencyProMonthlyPaise,
    'agencyAddonsExGstPaise'
  );
  const totalRevenueExGstPaise = assertSafeIntegerArithmetic(
    hotelAddonsExGstPaise + eventHostExGstPaise + agencyAddonsExGstPaise,
    'totalRevenueExGstPaise'
  );
  const gst18Scaled = assertSafeIntegerArithmetic(totalRevenueExGstPaise * 18, 'ecosystemGstScaled');
  const gst18Paise = assertSafeIntegerArithmetic(Math.round(gst18Scaled / 100), 'ecosystemGst18Paise');
  const totalRevenueInclGstPaise = assertSafeIntegerArithmetic(
    totalRevenueExGstPaise + gst18Paise,
    'totalRevenueInclGstPaise'
  );
  const estimatedTrialSubsidyCostPaise = assertSafeIntegerArithmetic(
    trials * DAY_ONE_ADDONS.freeOnRampTrialCostEstimatePaise,
    'estimatedTrialSubsidyCostPaise'
  );
  const unfundedTrialLiabilityPaise = Math.max(0, estimatedTrialSubsidyCostPaise - sponsorBudgetPaise);
  const sponsorBudgetFunded = unfundedTrialLiabilityPaise === 0;
  const trialSubsidyBlocked = unfundedTrialLiabilityPaise > 0;
  const trialSubsidyWarning = trialSubsidyBlocked
    ? `Unfunded FREE_ONRAMP exposure: ${trials} trial hotel(s) = ${formatPromoInrFromPaise(estimatedTrialSubsidyCostPaise, true)} exceeds sponsor budget ${formatPromoInrFromPaise(sponsorBudgetPaise, true)} (shortfall ${formatPromoInrFromPaise(unfundedTrialLiabilityPaise, true)}) — sponsor budget required.`
    : null;

  return {
    hotelAddonsExGstPaise,
    eventHostExGstPaise,
    agencyAddonsExGstPaise,
    totalRevenueExGstPaise,
    gst18Paise,
    totalRevenueInclGstPaise,
    estimatedTrialSubsidyCostPaise,
    sponsorBudgetPaise,
    unfundedTrialLiabilityPaise,
    sponsorBudgetFunded,
    trialSubsidyBlocked,
    trialSubsidyWarning,
    agencyMandatoryFeePaise: 0,
    workerSoftwareFeePaise: 0,
    verifiedWorkerPassportFeePaise: 0,
    lendingRevenuePaise: 0,
    insuranceCommissionPaise: 0,
    eventHostFreeTrialAllowed: false,
    eventHostPaidAdsAllowed: false,
  };
}

/**
 * V14.17: First-Class BuyerType Support for Hotels, Event Management Companies, Caterers & Family Hosts.
 * Maps multi-venue operators (EVENT_COMPANY / CATERER) directly to PAY_PER_EVENT / STARTER_15 / GROWTH_40 / ENTERPRISE
 * with optional Group HQ add-on, and keeps FAMILY_HOST strictly prepaid ₹999/event with zero free trial or paid ads.
 */
export type BuyerType = 'HOTEL' | 'EVENT_COMPANY' | 'CATERER' | 'FAMILY_HOST';

export interface BuyerTypeProfile {
  code: BuyerType;
  label: string;
  description: string;
  defaultPlan: SaasTierCode | 'PAY_PER_EVENT' | 'EVENT_HOST_MICRO_PACK';
  supportsGroupHq: boolean;
  prepaidRequired: boolean;
  freeTrialAllowed: boolean;
  paidAdsAllowed: boolean;
  workerSoftwareFeePaise: 0;
}

export const BUYER_TYPE_PROFILES: Readonly<Record<BuyerType, BuyerTypeProfile>> = Object.freeze({
  HOTEL: Object.freeze({
    code: 'HOTEL',
    label: 'Hotel & Banquet Property',
    description: 'Single- or multi-property hotel banquet halls seeking verifiable shift attendance and GST-ready agency payouts.',
    defaultPlan: 'STARTER_15',
    supportsGroupHq: true,
    prepaidRequired: false,
    freeTrialAllowed: false,
    paidAdsAllowed: true,
    workerSoftwareFeePaise: 0,
  }),
  EVENT_COMPANY: Object.freeze({
    code: 'EVENT_COMPANY',
    label: 'Event Management Company',
    description: 'Wedding, corporate, and festival agencies dispatching crews across multiple venues and client sites.',
    defaultPlan: 'PAY_PER_EVENT',
    supportsGroupHq: true,
    prepaidRequired: true,
    freeTrialAllowed: false,
    paidAdsAllowed: true,
    workerSoftwareFeePaise: 0,
  }),
  CATERER: Object.freeze({
    code: 'CATERER',
    label: 'Caterer & Hospitality Operator',
    description: 'Outdoor and banquet catering teams needing verified stewards, role tracking, and clean DBT payouts.',
    defaultPlan: 'PAY_PER_EVENT',
    supportsGroupHq: true,
    prepaidRequired: true,
    freeTrialAllowed: false,
    paidAdsAllowed: true,
    workerSoftwareFeePaise: 0,
  }),
  FAMILY_HOST: Object.freeze({
    code: 'FAMILY_HOST',
    label: 'Family / Private Event Host',
    description: 'One-off wedding or celebration host buying prepaid QR verification & receipts (labor billed separately by agency).',
    defaultPlan: 'EVENT_HOST_MICRO_PACK',
    supportsGroupHq: false,
    prepaidRequired: true,
    freeTrialAllowed: false,
    paidAdsAllowed: false,
    workerSoftwareFeePaise: 0,
  }),
});

export interface BuyerPlanRecommendation {
  buyerType: BuyerType;
  profile: BuyerTypeProfile;
  recommendedPlan: SaasTierCode | 'PAY_PER_EVENT' | 'EVENT_HOST_MICRO_PACK';
  venuesCount: number;
  eventsPerMonth: number;
  groupHqAddonRecommended: boolean;
  groupHqMonthlyExGstPaise: Paise;
  estimatedFirstYearExGstPaise: Paise;
  prepaidRequired: boolean;
  freeTrialAllowed: boolean;
  paidAdsAllowed: boolean;
  workerSoftwareFeePaise: 0;
  rationale: string;
}

export function recommendPlanForBuyer(params: {
  buyerType: BuyerType;
  eventsPerMonth: number;
  venuesCount?: number;
}): BuyerPlanRecommendation {
  if (!params || !Object.hasOwn(BUYER_TYPE_PROFILES, params.buyerType)) {
    throw new RangeError(`Unsupported buyerType '${String(params?.buyerType)}' (allowed: HOTEL, EVENT_COMPANY, CATERER, FAMILY_HOST)`);
  }
  const eventsPerMonth = assertValidEventCount(params.eventsPerMonth, 'eventsPerMonth');
  const venuesCount = params.venuesCount ?? 1;
  if (typeof venuesCount !== 'number' || !Number.isSafeInteger(venuesCount) || venuesCount < 1 || venuesCount > 10_000) {
    throw new RangeError('venuesCount must be a safe integer between 1 and 10,000');
  }

  const profile = BUYER_TYPE_PROFILES[params.buyerType];

  if (params.buyerType === 'FAMILY_HOST') {
    const annualEvents = Math.max(1, eventsPerMonth);
    const estExGst = assertSafeIntegerArithmetic(
      annualEvents * DAY_ONE_ADDONS.eventHostMicroPack.feePerEventPaise,
      'familyHostEstExGst'
    );
    return {
      buyerType: 'FAMILY_HOST',
      profile,
      recommendedPlan: 'EVENT_HOST_MICRO_PACK',
      venuesCount,
      eventsPerMonth,
      groupHqAddonRecommended: false,
      groupHqMonthlyExGstPaise: 0,
      estimatedFirstYearExGstPaise: estExGst,
      prepaidRequired: true,
      freeTrialAllowed: false,
      paidAdsAllowed: false,
      workerSoftwareFeePaise: 0,
      rationale: 'Prepaid ₹999/event Micro-Pack (verification/QR/receipts only). Free trial and paid ads strictly disabled.',
    };
  }

  const groupHqAddonRecommended = profile.supportsGroupHq && venuesCount > 1;
  const groupHqMonthlyExGstPaise = groupHqAddonRecommended ? DAY_ONE_ADDONS.hotelGroupHqMonthlyPaise : 0;
  const groupHqAnnualExGstPaise = assertSafeIntegerArithmetic(groupHqMonthlyExGstPaise * 12, 'groupHqAnnualExGstPaise');

  const bestAnnual = recommendBestTierForEvents(eventsPerMonth);
  const payPerEventAnnualExGst = assertSafeIntegerArithmetic(
    assertSafeIntegerArithmetic(eventsPerMonth * 12, 'annualEvents') * PAY_PER_EVENT_FEE_PAISE,
    'payPerEventAnnualExGst'
  );

  // For EVENT_COMPANY & CATERER (and low-volume properties), use prepaid PAY_PER_EVENT when cheaper than annual SaaS
  const preferPayPerEvent =
    eventsPerMonth > 0 &&
    (params.buyerType === 'EVENT_COMPANY' || params.buyerType === 'CATERER') &&
    payPerEventAnnualExGst < bestAnnual.estimatedFirstYearExGstPaise;

  const recommendedPlan: SaasTierCode | 'PAY_PER_EVENT' = preferPayPerEvent ? 'PAY_PER_EVENT' : bestAnnual.recommendedTier;
  const baseFirstYearExGst = preferPayPerEvent ? payPerEventAnnualExGst : bestAnnual.estimatedFirstYearExGstPaise;
  const estimatedFirstYearExGstPaise = assertSafeIntegerArithmetic(
    baseFirstYearExGst + groupHqAnnualExGstPaise,
    'buyerEstimatedFirstYearExGstPaise'
  );

  const prepaidRequired = recommendedPlan === 'PAY_PER_EVENT' || profile.prepaidRequired;
  const rationale = preferPayPerEvent
    ? `${profile.label}: PAY_PER_EVENT (₹499/verified event, prepaid) beats annual SaaS for ${eventsPerMonth} event(s)/mo${groupHqAddonRecommended ? ' + Group HQ for multi-venue visibility' : ''}.`
    : `${profile.label}: ${recommendedPlan} offers the lowest full Year-1 cost (incl. setup & overages) at ${eventsPerMonth} event(s)/mo${groupHqAddonRecommended ? ' + Group HQ add-on for multi-venue shows' : ''}.`;

  return {
    buyerType: params.buyerType,
    profile,
    recommendedPlan,
    venuesCount,
    eventsPerMonth,
    groupHqAddonRecommended,
    groupHqMonthlyExGstPaise,
    estimatedFirstYearExGstPaise,
    prepaidRequired,
    freeTrialAllowed: false,
    paidAdsAllowed: profile.paidAdsAllowed,
    workerSoftwareFeePaise: 0,
    rationale,
  };
}

/**
 * V14.21: Prepaid Buyer Credit Packs (exact integer paise, ex-GST).
 * Available ONLY to HOTEL, EVENT_COMPANY, and CATERER buyers (FAMILY_HOST strictly blocked).
 * Requires confirmed 100% upfront payment before credits become active.
 */
export type BuyerCreditPackCode = 'PACK_10' | 'PACK_25';
export type CreditPackEligibleBuyerType = Exclude<BuyerType, 'FAMILY_HOST'>;

export interface BuyerCreditPackSpec {
  code: BuyerCreditPackCode;
  label: string;
  eventsIncluded: number;
  priceExGstPaise: Paise;
  perEventEffectiveExGstPaise: Paise;
  savingsVsPayPerEventPaise: Paise;
}

export const BUYER_CREDIT_PACKS: Readonly<Record<BuyerCreditPackCode, BuyerCreditPackSpec>> = Object.freeze({
  PACK_10: Object.freeze({
    code: 'PACK_10',
    label: '10-Event Prepaid Pack',
    eventsIncluded: 10,
    priceExGstPaise: 449_000, // ₹4,490 ex-GST (₹449/event)
    perEventEffectiveExGstPaise: 44_900,
    savingsVsPayPerEventPaise: 10 * PAY_PER_EVENT_FEE_PAISE - 449_000, // ₹500 saved
  }),
  PACK_25: Object.freeze({
    code: 'PACK_25',
    label: '25-Event Prepaid Pack',
    eventsIncluded: 25,
    priceExGstPaise: 1_047_500, // ₹10,475 ex-GST (₹419/event)
    perEventEffectiveExGstPaise: 41_900,
    savingsVsPayPerEventPaise: 25 * PAY_PER_EVENT_FEE_PAISE - 1_047_500, // ₹2,000 saved
  }),
});

export interface BuyerCreditPackQuoteInput {
  packCode: BuyerCreditPackCode | string;
  buyerType: BuyerType | string;
  paymentConfirmed: boolean;
}

export interface BuyerCreditPackQuoteResult {
  allowed: boolean;
  creditsActive: boolean;
  packCode: BuyerCreditPackCode | null;
  buyerType: string;
  eventsIncluded: number;
  priceExGstPaise: Paise;
  gst18Paise: Paise;
  totalInclGstPaise: Paise;
  perEventEffectiveExGstPaise: Paise;
  savingsVsPayPerEventPaise: Paise;
  workerSoftwareFeePaise: 0;
  mandatoryAgencyFeePaise: 0;
  rbiWorkerWalletTriggered: false;
  reason: string | null;
}

export function quoteBuyerCreditPack(input: BuyerCreditPackQuoteInput): BuyerCreditPackQuoteResult {
  const rawPack = typeof input?.packCode === 'string' ? input.packCode.trim().toUpperCase() : '';
  const rawBuyer = typeof input?.buyerType === 'string' ? input.buyerType.trim().toUpperCase() : '';
  const paymentConfirmed = input?.paymentConfirmed === true;

  if (!Object.hasOwn(BUYER_CREDIT_PACKS, rawPack)) {
    return {
      allowed: false,
      creditsActive: false,
      packCode: null,
      buyerType: rawBuyer,
      eventsIncluded: 0,
      priceExGstPaise: 0,
      gst18Paise: 0,
      totalInclGstPaise: 0,
      perEventEffectiveExGstPaise: 0,
      savingsVsPayPerEventPaise: 0,
      workerSoftwareFeePaise: 0,
      mandatoryAgencyFeePaise: 0,
      rbiWorkerWalletTriggered: false,
      reason: `Unknown buyer credit pack '${rawPack}' (allowed: PACK_10, PACK_25).`,
    };
  }

  const pack = BUYER_CREDIT_PACKS[rawPack as BuyerCreditPackCode];

  if (rawBuyer === 'FAMILY_HOST') {
    return {
      allowed: false,
      creditsActive: false,
      packCode: pack.code,
      buyerType: rawBuyer,
      eventsIncluded: 0,
      priceExGstPaise: 0,
      gst18Paise: 0,
      totalInclGstPaise: 0,
      perEventEffectiveExGstPaise: 0,
      savingsVsPayPerEventPaise: 0,
      workerSoftwareFeePaise: 0,
      mandatoryAgencyFeePaise: 0,
      rbiWorkerWalletTriggered: false,
      reason: 'FAMILY_HOST is blocked from bulk prepaid credit packs — use EVENT_HOST_MICRO_PACK (₹999/event prepaid).',
    };
  }

  if (rawBuyer !== 'HOTEL' && rawBuyer !== 'EVENT_COMPANY' && rawBuyer !== 'CATERER') {
    return {
      allowed: false,
      creditsActive: false,
      packCode: pack.code,
      buyerType: rawBuyer,
      eventsIncluded: 0,
      priceExGstPaise: 0,
      gst18Paise: 0,
      totalInclGstPaise: 0,
      perEventEffectiveExGstPaise: 0,
      savingsVsPayPerEventPaise: 0,
      workerSoftwareFeePaise: 0,
      mandatoryAgencyFeePaise: 0,
      rbiWorkerWalletTriggered: false,
      reason: `Unsupported buyerType '${rawBuyer}' for credit packs (allowed: HOTEL, EVENT_COMPANY, CATERER).`,
    };
  }

  const priceExGstPaise = pack.priceExGstPaise;
  const gst18Scaled = assertSafeIntegerArithmetic(priceExGstPaise * 18, 'creditPackGstScaled');
  const gst18Paise = assertSafeIntegerArithmetic(Math.round(gst18Scaled / 100), 'creditPackGst18Paise');
  const totalInclGstPaise = assertSafeIntegerArithmetic(priceExGstPaise + gst18Paise, 'creditPackTotalInclGstPaise');

  return {
    allowed: true,
    creditsActive: paymentConfirmed,
    packCode: pack.code,
    buyerType: rawBuyer,
    eventsIncluded: pack.eventsIncluded,
    priceExGstPaise,
    gst18Paise,
    totalInclGstPaise,
    perEventEffectiveExGstPaise: pack.perEventEffectiveExGstPaise,
    savingsVsPayPerEventPaise: pack.savingsVsPayPerEventPaise,
    workerSoftwareFeePaise: 0,
    mandatoryAgencyFeePaise: 0,
    rbiWorkerWalletTriggered: false,
    reason: paymentConfirmed
      ? `${pack.label} active for ${rawBuyer}: ${pack.eventsIncluded} prepaid event credits unlocked.`
      : `Payment confirmation required before ${pack.label} credits can be activated (creditsActive: false).`,
  };
}
