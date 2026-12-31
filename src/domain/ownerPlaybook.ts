/**
 * AtithiOps V14.23.1 — Owner Low-Burn Launch Command Center & 6 Numeric Red-Flag Kill-Switches
 *
 * Pure, deterministic planning & risk-control module enforcing:
 *   - Stage 0 ₹70,000 gated budget cap (₹20k / +₹20k / +₹15k / ₹15k contingency)
 *   - ₹5,000/mo lean fixed cost target (₹0 office, ₹0 fixed sales, ₹0 paid ads, ₹0 standby subsidy)
 *   - Honest INSUFFICIENT_DATA semantics (NEVER returns GREEN below minimum sample sizes)
 *   - All 6 numeric kill-switches (RF-01..RF-06) + safety/payout critical override (distinguishing unverified telemetry vs confirmed incidents)
 *   - 90-day remote-first target roadmap, downside scenario guardrail & competitor failure SWOT
 *   - Commercial viability audit ledger (6.67 / 10) kept strictly distinct from engineering score (8.47 / 10)
 */

import { formatINR, type Paise } from './commercial';

export type OwnerOperatingState = 'SHADOW' | 'LIMITED_PAID_PILOT' | 'SCALE_LOCKED';
export type RedFlagStatus = 'GREEN' | 'YELLOW' | 'RED' | 'INSUFFICIENT_DATA';
export type CriticalOverrideReason = 'NONE' | 'UNVERIFIED_TELEMETRY' | 'CONFIRMED_INCIDENT' | 'BOTH';

export interface BudgetTranche {
  id: 'DAY_1_30' | 'DAY_31_60' | 'DAY_61_90' | 'CONTINGENCY';
  label: string;
  window: string;
  amountPaise: Paise;
  incrementalPaise: Paise;
  unlockGate: string;
  isContingency: boolean;
}

export const STAGE0_BUDGET_TRANCHES: readonly BudgetTranche[] = [
  {
    id: 'DAY_1_30',
    label: 'Tranche 1 (Discovery & EOIs)',
    window: 'Day 1–30',
    amountPaise: 2_000_000, // ₹20,000
    incrementalPaise: 2_000_000,
    unlockGate: 'Active from Day 1 — capped at ₹20,000 total burn.',
    isContingency: false,
  },
  {
    id: 'DAY_31_60',
    label: 'Tranche 2 (First Paid Pilot)',
    window: 'Day 31–60',
    amountPaise: 2_000_000, // +₹20,000
    incrementalPaise: 2_000_000,
    unlockGate: 'Requires >= 5 anchor EOIs & RF-01/RF-06 not RED.',
    isContingency: false,
  },
  {
    id: 'DAY_61_90',
    label: 'Tranche 3 (Repeat Paid Events)',
    window: 'Day 61–90',
    amountPaise: 1_500_000, // +₹15,000
    incrementalPaise: 1_500_000,
    unlockGate: 'Requires verified paid event revenue & zero payout errors.',
    isContingency: false,
  },
  {
    id: 'CONTINGENCY',
    label: 'Protected Contingency Reserve',
    window: 'Locked Reserve',
    amountPaise: 1_500_000, // ₹15,000
    incrementalPaise: 1_500_000,
    unlockGate: 'Locked for legal/incident recovery only — never marketing.',
    isContingency: true,
  },
] as const;

export const STAGE0_TOTAL_BUDGET_CAP_PAISE: Paise = 7_000_000; // ₹70,000

export interface Stage0MonthlyFixedCostBreakdown {
  cloudPaise: Paise;
  commsPaise: Paise;
  adminPaise: Paise;
  officePaise: 0;
  fixedSalesPaise: 0;
  paidAdsPaise: 0;
  founderFundedStandbyPaise: 0;
  totalMonthlyPaise: Paise;
}

export const STAGE0_MONTHLY_FIXED_COST: Stage0MonthlyFixedCostBreakdown = {
  cloudPaise: 200_000, // ₹2,000
  commsPaise: 100_000, // ₹1,000
  adminPaise: 200_000, // ₹2,000
  officePaise: 0,
  fixedSalesPaise: 0,
  paidAdsPaise: 0,
  founderFundedStandbyPaise: 0,
  totalMonthlyPaise: 500_000, // ₹5,000 / mo
};

export const COMMISSION_ONLY_PARTNER_CAPS = {
  maxNetEarnedRevenuePct: 10,
  singleEventPaise: 4_990, // ₹49.90
  pack10Paise: 44_900, // ₹449.00
  pack25Paise: 104_750, // ₹1,047.50
  annualContractPaise: 599_900, // ₹5,999.00
} as const;

export const DOWNSIDE_SCENARIO_GUARDRAIL = {
  label: 'Downside Stress: 60 Paid Events × 0 Annual Contracts (Day 90)',
  paidEvents: 60,
  feePerEventPaise: 49_900, // ₹499 ex-GST
  annualContracts: 0,
  grossRevenueExGstPaise: 2_994_000, // ₹29,940
  cumulativeSpendPaise: 5_500_000, // ₹55,000 (Day 1–90 tranches excl. ₹15k contingency)
  shortfallPaise: 2_506_000, // ₹25,060
} as const;

export interface RoadmapMilestone {
  window: 'Day 1–30' | 'Day 31–60' | 'Day 61–90';
  phaseLabel: string;
  qualifiedContactsTarget: number;
  remoteDemosTarget: number;
  anchorEoisTarget: string;
  paidEventsTarget: number;
  annualContractsTarget: number;
  foundingAgenciesTarget: string;
  kycWorkersTarget: string;
  exGstCashTargetPaise: Paise;
  maxCumulativeSpendPaise: Paise;
}

export const NINETY_DAY_ROADMAP: readonly RoadmapMilestone[] = [
  {
    window: 'Day 1–30',
    phaseLabel: 'Remote Discovery & EOIs',
    qualifiedContactsTarget: 120,
    remoteDemosTarget: 20,
    anchorEoisTarget: '5 (0 paying)',
    paidEventsTarget: 0,
    annualContractsTarget: 0,
    foundingAgenciesTarget: '2',
    kycWorkersTarget: '50–75',
    exGstCashTargetPaise: 0,
    maxCumulativeSpendPaise: 2_000_000, // ₹20,000
  },
  {
    window: 'Day 31–60',
    phaseLabel: 'First Paid Pilot',
    qualifiedContactsTarget: 240,
    remoteDemosTarget: 40,
    anchorEoisTarget: '8 (5 paying)',
    paidEventsTarget: 20,
    annualContractsTarget: 1,
    foundingAgenciesTarget: '2',
    kycWorkersTarget: '150–200',
    exGstCashTargetPaise: 6_997_000, // ₹69,970
    maxCumulativeSpendPaise: 4_000_000, // ₹40,000
  },
  {
    window: 'Day 61–90',
    phaseLabel: 'Repeat Revenue & Scale Gate',
    qualifiedContactsTarget: 360,
    remoteDemosTarget: 60,
    anchorEoisTarget: '15 (12 paying)',
    paidEventsTarget: 60,
    annualContractsTarget: 3,
    foundingAgenciesTarget: '2–3',
    kycWorkersTarget: '200–300',
    exGstCashTargetPaise: 20_991_000, // ₹2,09,910
    maxCumulativeSpendPaise: 5_500_000, // ₹55,000
  },
] as const;

export const COMMERCIAL_VIABILITY_SCORECARD = {
  composite: 6.67,
  engineeringComparisonScore: 8.47,
  engineeringComparisonVersion: 'V14.22.3 (ChatGPT 6.2 Sol High · c5fa19f)',
  verdict: 'CONDITIONAL — Low-Burn Remote Pilot Only',
  note: 'Commercial viability is scored separately from software engineering readiness. Live market data is NOT yet measured.',
  disciplines: [
    { name: 'CFO / Unit Economics', score: 8.0, rationale: '₹70k gated cap, ₹5k/mo Stage 0 burn, prepaid credit packs & >=20% margin floor.' },
    { name: 'Remote GTM Execution', score: 5.5, rationale: 'Unproven remote demo->paid conversion among banquet hotels; requires 20+ live demos.' },
    { name: 'Operational & Agency Risk', score: 6.5, rationale: 'High single-agency concentration & off-app circumvention risk until >=2 agencies active.' },
  ],
} as const;

export interface OwnerRedFlagMetrics {
  /** Number of completed remote demos (min sample for RF-01: 20). */
  completedDemos?: number;
  /** Number of demos that converted to paid bookings/packs. */
  paidConversions?: number;
  /** Number of verified eligible founding agencies currently active. */
  eligibleAgencies?: number;
  /** Share (0–100) of assignments fulfilled by the single largest agency. */
  topAgencySharePct?: number;
  /** Confirmed contact-leak / circumvention incidents in rolling window. */
  contactLeakIncidents?: number;
  /** Total QR check-in attempts (min sample for RF-03: 30). */
  qrCheckInAttempts?: number;
  /** QR check-in attempts succeeding within 60 seconds. */
  qrCheckInSuccessWithin60s?: number;
  /** Total shift assignments tracked past T-3h (min sample for RF-04: 50). */
  postT3hAssignments?: number;
  /** Post-T-3h no-shows. */
  postT3hNoShows?: number;
  /** Canonical current day number in the 90-day Stage 0 plan (must match launchDay if both are supplied). */
  dayNumber?: number;
  /** Alias for dayNumber (must be a non-negative safe integer; conflicting non-equal values fail closed). */
  launchDay?: number;
  /** Trailing 30-day contribution margin in paise. */
  trailing30dContributionPaise?: number;
  /** Current trailing 30-day fixed cost in paise (defaults to ₹5,000). */
  monthlyFixedCostPaise?: number;
  /** Consecutive months with contribution >= 100% of fixed cost (RF-05 requires >= 2). */
  consecutiveBreakEvenMonths?: number;
  /** Optional collected cash runway in months (RF-05 requires >= 90 days reconciled runway). */
  collectedRunwayMonths?: number;
  /** Percentage (0+) of the current active budget tranche already committed. */
  trancheCommittedPct?: number;
  /** Remaining cash runway in days at current burn rate. */
  runwayDays?: number;
  /** True if any unapproved paid ad, unfunded trial, or founder-funded standby occurred. */
  unapprovedSpendDetected?: boolean;
  /** Count of safety incidents reported (any > 0 triggers critical override). */
  safetyIncidents?: number;
  /** Count of payout errors / drift mismatches (any > 0 triggers critical override). */
  payoutErrors?: number;
}

export interface RedFlagEvaluationItem {
  id: 'RF-01' | 'RF-02' | 'RF-03' | 'RF-04' | 'RF-05' | 'RF-06';
  title: string;
  status: RedFlagStatus;
  measuredLabel: string;
  thresholdSummary: string;
  sampleRequirement: string;
  killSwitchName: string;
  killSwitchTriggered: boolean;
  warningActive: boolean;
  actionLabel: string;
  detail: string;
}

export interface OwnerKillSwitchFlags {
  UNFUNDED_LIVE_TRIALS_DISABLED: boolean;
  UNVERIFIED_AGENCY_DISPATCH_DISABLED: boolean;
  VENUE_ONLINE_ONLY_CHECKIN_DISABLED: boolean;
  AFFECTED_ROLE_OR_AGENCY_NEW_BOOKINGS_DISABLED: boolean;
  FIXED_COST_SCALE_UNLOCK: boolean;
  NEW_DISCRETIONARY_COMMITMENTS_DISABLED: boolean;
  CRITICAL_SAFETY_OR_PAYOUT_OVERRIDE: boolean;
}

export interface OwnerRedFlagReport {
  operatingState: OwnerOperatingState;
  criticalOverride: boolean;
  criticalOverrideReason: CriticalOverrideReason;
  criticalOverrideMessage: string;
  flags: OwnerKillSwitchFlags;
  items: RedFlagEvaluationItem[];
  redCount: number;
  yellowCount: number;
  greenCount: number;
  insufficientDataCount: number;
}

function isNonNegativeFinite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function isNonNegativeSafeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

/**
 * Evaluates all 6 numeric Stage 0 red-flag kill-switches honestly.
 * Missing, fractional, negative, NaN, or under-sampled inputs fail closed (INSUFFICIENT_DATA — never GREEN).
 */
export function evaluateOwnerRedFlags(metrics: OwnerRedFlagMetrics = {}): OwnerRedFlagReport {
  // V14.22.3 L-21 + V14.23.1 L-23: Omitted/null/NaN/negative/fractional safetyIncidents or payoutErrors fail closed,
  // while clearly distinguishing unverified telemetry from a confirmed safety incident or payout error.
  const validSafety = isNonNegativeSafeInt(metrics.safetyIncidents);
  const validPayout = isNonNegativeSafeInt(metrics.payoutErrors);
  const hasUnverifiedSafetyOrPayout = !validSafety || !validPayout;
  const hasConfirmedIncident =
    (validSafety && (metrics.safetyIncidents ?? 0) > 0) ||
    (validPayout && (metrics.payoutErrors ?? 0) > 0);
  const criticalOverride = hasUnverifiedSafetyOrPayout || hasConfirmedIncident;
  const criticalOverrideReason: CriticalOverrideReason =
    hasUnverifiedSafetyOrPayout && hasConfirmedIncident
      ? 'BOTH'
      : hasConfirmedIncident
      ? 'CONFIRMED_INCIDENT'
      : hasUnverifiedSafetyOrPayout
      ? 'UNVERIFIED_TELEMETRY'
      : 'NONE';
  const criticalOverrideMessage =
    criticalOverrideReason === 'BOTH'
      ? 'Confirmed safety incident or payout error AND missing / unverified telemetry (fail-closed lock). Discretionary commitments are frozen and fixed-cost scaling is locked until resolved and verified.'
      : criticalOverrideReason === 'CONFIRMED_INCIDENT'
      ? 'A confirmed safety incident or payout error was flagged. Discretionary commitments are frozen and fixed-cost scaling is locked until resolved and re-verified.'
      : criticalOverrideReason === 'UNVERIFIED_TELEMETRY'
      ? 'Missing / unverified telemetry (fail-closed lock): safetyIncidents or payoutErrors have not been confirmed — no safety incident is assumed, but discretionary commitments and scaling remain locked until verified at 0.'
      : 'Safety and payout telemetry verified at 0 incidents / 0 errors.';

  // RF-01: Demo -> Paid conversion (min sample: 20 demos)
  let rf01Status: RedFlagStatus = 'INSUFFICIENT_DATA';
  let rf01Measured = 'Not measured (0 / 20 demos)';
  let rf01Detail = 'Need >= 20 completed remote demos and valid paidConversions before judging conversion.';
  if (
    isNonNegativeSafeInt(metrics.completedDemos) &&
    isNonNegativeSafeInt(metrics.paidConversions) &&
    metrics.paidConversions <= metrics.completedDemos
  ) {
    const completedDemos = metrics.completedDemos;
    const paidConversions = metrics.paidConversions;
    if (completedDemos >= 20) {
      const convPct = Math.round((paidConversions / completedDemos) * 10000) / 100;
      rf01Measured = `${convPct.toFixed(1)}% (${paidConversions}/${completedDemos})`;
      if (convPct >= 20) {
        rf01Status = 'GREEN';
        rf01Detail = 'Demo-to-paid conversion meets >= 20% healthy target.';
      } else if (convPct >= 10) {
        rf01Status = 'YELLOW';
        rf01Detail = 'Conversion between 10% and <20%; tighten pitch & target qualification before scaling demos.';
      } else {
        rf01Status = 'RED';
        rf01Detail = 'Conversion < 10% after 20+ demos; unfunded live trials disabled immediately.';
      }
    } else if (completedDemos > 0) {
      rf01Measured = `Insufficient sample (${completedDemos} / 20 demos)`;
      rf01Detail = `Only ${completedDemos} demo(s) logged; minimum 20 required (never marked GREEN early).`;
    }
  } else if (metrics.completedDemos !== undefined || metrics.paidConversions !== undefined) {
    rf01Measured = 'Invalid or partial input';
    rf01Detail = 'Missing, NaN, negative, or inconsistent demo/conversion inputs — held as INSUFFICIENT_DATA.';
  }

  // RF-02: Agency concentration & contact-leak incidents
  const validEligible = isNonNegativeSafeInt(metrics.eligibleAgencies);
  const validTopShare = isNonNegativeFinite(metrics.topAgencySharePct) && metrics.topAgencySharePct <= 100;
  const validLeaks = isNonNegativeSafeInt(metrics.contactLeakIncidents);
  let rf02Status: RedFlagStatus = 'INSUFFICIENT_DATA';
  let rf02Measured = 'Not measured';
  let rf02Detail = 'Log active eligible agencies, top-agency share (0–100%), and leak incidents to evaluate RF-02.';
  if (
    (validEligible && metrics.eligibleAgencies! < 2) ||
    (validLeaks && metrics.contactLeakIncidents! >= 2)
  ) {
    const eLabel = validEligible ? `${metrics.eligibleAgencies} agencies` : 'unknown agencies';
    const sLabel = validTopShare ? `${metrics.topAgencySharePct!.toFixed(0)}% top share` : 'unknown share';
    const lLabel = validLeaks ? `${metrics.contactLeakIncidents} leak(s)` : 'unknown leaks';
    rf02Measured = `${eLabel} · ${sLabel} · ${lLabel}`;
    rf02Status = 'RED';
    rf02Detail = 'Fewer than 2 eligible agencies or >= 2 contact-leak incidents; unverified agency dispatch disabled.';
  } else if (validEligible && validTopShare && validLeaks) {
    const eligible = metrics.eligibleAgencies!;
    const topShare = metrics.topAgencySharePct!;
    const leaks = metrics.contactLeakIncidents!;
    rf02Measured = `${eligible} agencies · ${topShare.toFixed(0)}% top share · ${leaks} leak(s)`;
    if (topShare > 60 || leaks === 1) {
      rf02Status = 'YELLOW';
      rf02Detail = 'Single-agency share > 60% or 1 contact-leak incident; onboard backup agency immediately.';
    } else {
      rf02Status = 'GREEN';
      rf02Detail = 'Diversified (>= 2 agencies, <= 60% top share) with zero leak incidents.';
    }
  } else if (
    metrics.eligibleAgencies !== undefined ||
    metrics.topAgencySharePct !== undefined ||
    metrics.contactLeakIncidents !== undefined
  ) {
    rf02Measured = 'Invalid or partial input';
    rf02Detail = 'Missing, NaN, negative, or out-of-range agency metrics — held as INSUFFICIENT_DATA.';
  }

  // RF-03: QR check-in 60s success rate (min sample: 30 attempts)
  let rf03Status: RedFlagStatus = 'INSUFFICIENT_DATA';
  let rf03Measured = 'Not measured (0 / 30 attempts)';
  let rf03Detail = 'Need >= 30 QR check-in attempts and valid success count before judging venue check-in reliability.';
  if (
    isNonNegativeSafeInt(metrics.qrCheckInAttempts) &&
    isNonNegativeSafeInt(metrics.qrCheckInSuccessWithin60s) &&
    metrics.qrCheckInSuccessWithin60s <= metrics.qrCheckInAttempts
  ) {
    const qrAttempts = metrics.qrCheckInAttempts;
    const qrSuccess = metrics.qrCheckInSuccessWithin60s;
    if (qrAttempts >= 30) {
      const successPct = Math.round((qrSuccess / qrAttempts) * 10000) / 100;
      rf03Measured = `${successPct.toFixed(1)}% (${qrSuccess}/${qrAttempts})`;
      if (successPct >= 95) {
        rf03Status = 'GREEN';
        rf03Detail = 'QR check-in succeeds within 60s for >= 95% of attempts.';
      } else if (successPct >= 90) {
        rf03Status = 'YELLOW';
        rf03Detail = 'QR success between 90% and <95%; verify venue connectivity & keep paper fallback ready.';
      } else {
        rf03Status = 'RED';
        rf03Detail = 'QR success < 90%; online-only check-in disabled (switch affected venue to offline fallback).';
      }
    } else if (qrAttempts > 0) {
      rf03Measured = `Insufficient sample (${qrAttempts} / 30 attempts)`;
      rf03Detail = `Only ${qrAttempts} attempt(s) logged; minimum 30 required.`;
    }
  } else if (metrics.qrCheckInAttempts !== undefined || metrics.qrCheckInSuccessWithin60s !== undefined) {
    rf03Measured = 'Invalid or partial input';
    rf03Detail = 'Missing, NaN, negative, or inconsistent QR check-in inputs — held as INSUFFICIENT_DATA.';
  }

  // RF-04: Post-T-3h no-show rate (min sample: 50 assignments)
  let rf04Status: RedFlagStatus = 'INSUFFICIENT_DATA';
  let rf04Measured = 'Not measured (0 / 50 assignments)';
  let rf04Detail = 'Need >= 50 post-T-3h assignments and valid no-show count before judging crew reliability.';
  if (
    isNonNegativeSafeInt(metrics.postT3hAssignments) &&
    isNonNegativeSafeInt(metrics.postT3hNoShows) &&
    metrics.postT3hNoShows <= metrics.postT3hAssignments
  ) {
    const assignments = metrics.postT3hAssignments;
    const noShows = metrics.postT3hNoShows;
    if (assignments >= 50) {
      const noShowPct = Math.round((noShows / assignments) * 10000) / 100;
      rf04Measured = `${noShowPct.toFixed(1)}% (${noShows}/${assignments})`;
      if (noShowPct <= 5) {
        rf04Status = 'GREEN';
        rf04Detail = 'Post-T-3h no-show rate is within <= 5% target.';
      } else if (noShowPct <= 10) {
        rf04Status = 'YELLOW';
        rf04Detail = 'No-show rate between >5% and 10%; tighten T-6h confirmations & standby buffer.';
      } else {
        rf04Status = 'RED';
        rf04Detail = 'No-show rate > 10%; new bookings disabled for affected role/agency.';
      }
    } else if (assignments > 0) {
      rf04Measured = `Insufficient sample (${assignments} / 50 assignments)`;
      rf04Detail = `Only ${assignments} assignment(s) logged; minimum 50 required.`;
    }
  } else if (metrics.postT3hAssignments !== undefined || metrics.postT3hNoShows !== undefined) {
    rf04Measured = 'Invalid or partial input';
    rf04Detail = 'Missing, NaN, negative, or inconsistent assignment/no-show inputs — held as INSUFFICIENT_DATA.';
  }

  // RF-05: Break-even coverage + sustained durability gates
  // V14.22.3 L-21/L-22 + V14.23.1 L-22: Exact integer comparison (no rounding 499999/500000 -> 100%),
  // deterministic launchDay/dayNumber reconciliation (conflict fails closed), and unified >= 90 days runway wording.
  const validFixedCost =
    metrics.monthlyFixedCostPaise === undefined
      ? true
      : typeof metrics.monthlyFixedCostPaise === 'number' &&
        Number.isSafeInteger(metrics.monthlyFixedCostPaise) &&
        metrics.monthlyFixedCostPaise > 0;
  const fixedCost =
    metrics.monthlyFixedCostPaise !== undefined && validFixedCost
      ? metrics.monthlyFixedCostPaise
      : STAGE0_MONTHLY_FIXED_COST.totalMonthlyPaise;
  const hasLaunchDay = metrics.launchDay !== undefined;
  const hasDayNumber = metrics.dayNumber !== undefined;
  const missingLaunchDay = !hasLaunchDay && !hasDayNumber;
  const launchDayValid = !hasLaunchDay || isNonNegativeSafeInt(metrics.launchDay);
  const dayNumberValid = !hasDayNumber || isNonNegativeSafeInt(metrics.dayNumber);
  const launchDayConflict =
    hasLaunchDay &&
    hasDayNumber &&
    launchDayValid &&
    dayNumberValid &&
    metrics.launchDay !== metrics.dayNumber;
  const launchDayInvalid = !launchDayValid || !dayNumberValid;
  const dayNumber =
    !missingLaunchDay && !launchDayInvalid && !launchDayConflict
      ? hasLaunchDay
        ? metrics.launchDay!
        : metrics.dayNumber!
      : 0;
  const validConsecMonths = isNonNegativeSafeInt(metrics.consecutiveBreakEvenMonths);
  const validRunwayDays = isNonNegativeFinite(metrics.runwayDays);
  const validCollectedRunwayMonths =
    metrics.collectedRunwayMonths === undefined ? true : isNonNegativeFinite(metrics.collectedRunwayMonths);
  const validContribution =
    typeof metrics.trailing30dContributionPaise === 'number' &&
    Number.isSafeInteger(metrics.trailing30dContributionPaise);

  let rf05Status: RedFlagStatus = 'INSUFFICIENT_DATA';
  let rf05Measured = 'Not measured';
  let rf05Detail =
    'Log launchDay/dayNumber, trailing 30d contribution, consecutiveBreakEvenMonths (>=2), and reconciled runwayDays (>= 90 days) to unlock scaling.';
  if (launchDayConflict) {
    rf05Measured = `Conflicting launchDay (${metrics.launchDay}) vs dayNumber (${metrics.dayNumber})`;
    rf05Detail =
      'Both launchDay and dayNumber were supplied with different values; supply one canonical value or matching integers — held as INSUFFICIENT_DATA.';
  } else if (launchDayInvalid) {
    rf05Measured = 'Invalid launchDay / dayNumber';
    rf05Detail = 'launchDay/dayNumber must be a non-negative safe integer — held as INSUFFICIENT_DATA.';
  } else if (missingLaunchDay && validContribution) {
    rf05Measured = 'Missing launchDay / dayNumber';
    rf05Detail =
      'Both launchDay and dayNumber are omitted; supply a non-negative safe integer day before evaluating RF-05 (>= 90 days reconciled runway) — fail-closed as INSUFFICIENT_DATA / SCALE_LOCKED.';
  } else if (validFixedCost && validContribution) {
    const contribution = metrics.trailing30dContributionPaise!;
    const rawPctFloor = Math.floor((contribution / fixedCost) * 1000) / 10;
    const isBelow100 = contribution < fixedCost;
    const isBelow70 = BigInt(contribution) * 100n < BigInt(fixedCost) * 70n;
    const displayPct = isBelow100 ? Math.min(99.9, rawPctFloor) : rawPctFloor;
    const cmLabel = validConsecMonths ? `${metrics.consecutiveBreakEvenMonths}m BE` : 'BE months N/A';
    const rwLabel = validRunwayDays
      ? `${(Math.floor((metrics.runwayDays! / 30) * 10) / 10).toFixed(1)}m (${Math.round(metrics.runwayDays!)}d) runway`
      : 'runway N/A';
    const fixedCostLabel = BigInt(fixedCost) % 100n === 0n ? formatINR(fixedCost, 0) : formatINR(fixedCost, 2);
    rf05Measured = `${displayPct.toFixed(1)}% of ${fixedCostLabel}/mo · ${cmLabel} · ${rwLabel}`;
    if (isBelow70 && dayNumber > 60) {
      rf05Status = 'RED';
      rf05Detail = 'Coverage < 70% after Day 60; fixed-cost scale unlock strictly denied.';
    } else if (isBelow100) {
      rf05Status = 'YELLOW';
      rf05Detail = !isBelow70
        ? 'Coverage 70–<100%; fixed-cost scaling remains locked until exact contribution >= 100% of fixed cost.'
        : `Coverage < 70% (Day ${dayNumber} <= 60 ramp); scaling remains locked.`;
    } else if (!validConsecMonths || !validRunwayDays || !validCollectedRunwayMonths) {
      rf05Status = 'INSUFFICIENT_DATA';
      rf05Detail =
        'Coverage >= 100%, but valid consecutiveBreakEvenMonths (>=2) and reconciled runwayDays (>= 90 days) are required before unlocking fixed-cost scale.';
    } else if (
      metrics.consecutiveBreakEvenMonths! < 2 ||
      metrics.runwayDays! < 90 ||
      (metrics.collectedRunwayMonths !== undefined && metrics.collectedRunwayMonths < 3)
    ) {
      rf05Status = 'YELLOW';
      rf05Detail = `Durability gate unmet (need >=2 consecutive break-even months & >= 90 days reconciled runway; got ${metrics.consecutiveBreakEvenMonths}m BE, ${Math.round(metrics.runwayDays!)}d runway).`;
    } else {
      rf05Status = 'GREEN';
      rf05Detail = 'Contribution >= 100% sustained for >= 2 months with >= 90 days reconciled cash runway.';
    }
  } else if (
    metrics.trailing30dContributionPaise !== undefined ||
    metrics.monthlyFixedCostPaise !== undefined ||
    metrics.consecutiveBreakEvenMonths !== undefined ||
    metrics.collectedRunwayMonths !== undefined
  ) {
    rf05Measured = 'Invalid or partial input';
    rf05Detail = 'Missing, NaN, or non-integer fixed cost / contribution input — held as INSUFFICIENT_DATA.';
  }

  // RF-06: Cash-burn creep & unapproved spend (strict boolean check on unapprovedSpendDetected)
  const validCommitted = isNonNegativeFinite(metrics.trancheCommittedPct);
  const unapprovedTrue = metrics.unapprovedSpendDetected === true;
  const unapprovedStrictlyFalse = metrics.unapprovedSpendDetected === false;
  let rf06Status: RedFlagStatus = 'INSUFFICIENT_DATA';
  let rf06Measured = 'Not measured';
  let rf06Detail = 'Log active tranche commitment %, cash runway days, and unapprovedSpendDetected === false.';
  if (
    unapprovedTrue ||
    (validCommitted && metrics.trancheCommittedPct! > 100) ||
    (validRunwayDays && metrics.runwayDays! < 30)
  ) {
    const cLabel = validCommitted ? `${metrics.trancheCommittedPct!.toFixed(0)}% tranche` : 'unknown tranche';
    const rLabel = validRunwayDays ? `${Math.round(metrics.runwayDays!)}d runway` : 'unknown runway';
    rf06Measured = `${cLabel} · ${rLabel}${unapprovedTrue ? ' · UNAPPROVED SPEND' : ''}`;
    rf06Status = 'RED';
    rf06Detail = unapprovedTrue
      ? 'Unapproved ad, unfunded trial, or standby spend detected; new discretionary commitments disabled.'
      : 'Tranche exceeded (>100%) or runway < 30 days; new discretionary commitments disabled.';
  } else if (validCommitted && validRunwayDays && unapprovedStrictlyFalse) {
    const committedPct = metrics.trancheCommittedPct!;
    const runwayDays = metrics.runwayDays!;
    rf06Measured = `${committedPct.toFixed(0)}% tranche · ${Math.round(runwayDays)}d runway`;
    if (committedPct >= 80 || runwayDays < 60) {
      rf06Status = 'YELLOW';
      rf06Detail =
        committedPct >= 90
          ? 'YELLOW warning (90%+ tranche committed): pause non-essential spending; hard kill-switch triggers above 100%.'
          : 'YELLOW warning: tranche >= 80% committed or runway < 60 days — pause non-essential spending; hard kill-switch triggers above 100% or < 30 days.';
    } else {
      rf06Status = 'GREEN';
      rf06Detail = 'Burn within active tranche (<80%) with >= 60 days runway and zero unapproved spend.';
    }
  } else if (
    metrics.trancheCommittedPct !== undefined ||
    metrics.runwayDays !== undefined ||
    metrics.unapprovedSpendDetected !== undefined
  ) {
    rf06Measured = 'Invalid or partial input';
    rf06Detail =
      'Missing, NaN, negative, or non-boolean unapprovedSpendDetected (must be strictly false) — held as INSUFFICIENT_DATA.';
  }

  const actionLabelFor = (status: RedFlagStatus, isScaleUnlock = false, unlocked = false): string => {
    if (isScaleUnlock) return unlocked ? 'UNLOCKED (true)' : 'LOCKED (false)';
    if (status === 'RED') return 'TRIGGERED (true)';
    if (status === 'YELLOW') return 'WARNING — PAUSE NON-ESSENTIAL';
    if (status === 'GREEN') return 'CLEAR (false)';
    return 'HOLD — UNVERIFIED';
  };

  const items: RedFlagEvaluationItem[] = [
    {
      id: 'RF-01',
      title: 'Demo → Paid Conversion',
      status: rf01Status,
      measuredLabel: rf01Measured,
      thresholdSummary: 'Green >= 20% · Yellow 10–<20% · Red < 10%',
      sampleRequirement: 'Min sample: 20 demos',
      killSwitchName: 'UNFUNDED_LIVE_TRIALS_DISABLED',
      killSwitchTriggered: rf01Status === 'RED',
      warningActive: rf01Status === 'YELLOW' || rf01Status === 'RED',
      actionLabel: actionLabelFor(rf01Status),
      detail: rf01Detail,
    },
    {
      id: 'RF-02',
      title: 'Agency Concentration & Leaks',
      status: rf02Status,
      measuredLabel: rf02Measured,
      thresholdSummary: 'Yellow >60% top / 1 leak · Red <2 agencies / 2 leaks',
      sampleRequirement: 'Rolling live roster',
      killSwitchName: 'UNVERIFIED_AGENCY_DISPATCH_DISABLED',
      killSwitchTriggered: rf02Status === 'RED',
      warningActive: rf02Status === 'YELLOW' || rf02Status === 'RED',
      actionLabel: actionLabelFor(rf02Status),
      detail: rf02Detail,
    },
    {
      id: 'RF-03',
      title: 'QR Check-In 60s Success',
      status: rf03Status,
      measuredLabel: rf03Measured,
      thresholdSummary: 'Green >= 95% · Yellow 90–<95% · Red < 90%',
      sampleRequirement: 'Min sample: 30 attempts',
      killSwitchName: 'VENUE_ONLINE_ONLY_CHECKIN_DISABLED',
      killSwitchTriggered: rf03Status === 'RED',
      warningActive: rf03Status === 'YELLOW' || rf03Status === 'RED',
      actionLabel: actionLabelFor(rf03Status),
      detail: rf03Detail,
    },
    {
      id: 'RF-04',
      title: 'Post-T-3h No-Show Rate',
      status: rf04Status,
      measuredLabel: rf04Measured,
      thresholdSummary: 'Green <= 5% · Yellow >5–10% · Red > 10%',
      sampleRequirement: 'Min sample: 50 assignments',
      killSwitchName: 'AFFECTED_ROLE_OR_AGENCY_NEW_BOOKINGS_DISABLED',
      killSwitchTriggered: rf04Status === 'RED',
      warningActive: rf04Status === 'YELLOW' || rf04Status === 'RED',
      actionLabel: actionLabelFor(rf04Status),
      detail: rf04Detail,
    },
    {
      id: 'RF-05',
      title: 'Break-Even Coverage',
      status: rf05Status,
      measuredLabel: rf05Measured,
      thresholdSummary: 'Green >= 100% & >= 90 days runway · Yellow 70–<100% · Red < 70% after Day 60',
      sampleRequirement: 'Trailing 30d contribution',
      killSwitchName: 'FIXED_COST_SCALE_UNLOCK',
      killSwitchTriggered: rf05Status !== 'GREEN',
      warningActive: rf05Status === 'YELLOW' || rf05Status === 'RED',
      actionLabel: actionLabelFor(rf05Status, true, false),
      detail: rf05Detail,
    },
    {
      id: 'RF-06',
      title: 'Cash-Burn Creep',
      status: rf06Status,
      measuredLabel: rf06Measured,
      thresholdSummary: 'Yellow >=80% / <60d · Red >100% / <30d / unapproved spend',
      sampleRequirement: 'Active tranche ledger',
      killSwitchName: 'NEW_DISCRETIONARY_COMMITMENTS_DISABLED',
      killSwitchTriggered: rf06Status === 'RED',
      warningActive: rf06Status === 'YELLOW' || rf06Status === 'RED',
      actionLabel: actionLabelFor(rf06Status),
      detail: rf06Detail,
    },
  ];

  const redCount = items.filter((i) => i.status === 'RED').length;
  const yellowCount = items.filter((i) => i.status === 'YELLOW').length;
  const greenCount = items.filter((i) => i.status === 'GREEN').length;
  const insufficientDataCount = items.filter((i) => i.status === 'INSUFFICIENT_DATA').length;

  const allEvaluatedAndSafe =
    redCount === 0 && insufficientDataCount === 0 && !criticalOverride;

  const flags: OwnerKillSwitchFlags = {
    UNFUNDED_LIVE_TRIALS_DISABLED: rf01Status === 'RED',
    UNVERIFIED_AGENCY_DISPATCH_DISABLED: rf02Status === 'RED',
    VENUE_ONLINE_ONLY_CHECKIN_DISABLED: rf03Status === 'RED',
    AFFECTED_ROLE_OR_AGENCY_NEW_BOOKINGS_DISABLED: rf04Status === 'RED',
    FIXED_COST_SCALE_UNLOCK: rf05Status === 'GREEN' && allEvaluatedAndSafe,
    NEW_DISCRETIONARY_COMMITMENTS_DISABLED: rf06Status === 'RED' || criticalOverride,
    CRITICAL_SAFETY_OR_PAYOUT_OVERRIDE: criticalOverride,
  };

  // Keep RF-05 actionLabel synced with the final composite scale-unlock gate.
  const rf05Item = items.find((i) => i.id === 'RF-05');
  if (rf05Item) {
    rf05Item.actionLabel = actionLabelFor(rf05Status, true, flags.FIXED_COST_SCALE_UNLOCK);
  }

  let operatingState: OwnerOperatingState = 'SHADOW';
  if (criticalOverride || redCount > 0 || missingLaunchDay) {
    operatingState = 'SCALE_LOCKED';
  } else if (insufficientDataCount === items.length) {
    operatingState = 'SHADOW';
  } else {
    operatingState = 'LIMITED_PAID_PILOT';
  }

  return {
    operatingState,
    criticalOverride,
    criticalOverrideReason,
    criticalOverrideMessage,
    flags,
    items,
    redCount,
    yellowCount,
    greenCount,
    insufficientDataCount,
  };
}

export interface CompetitorFailureEntry {
  competitor: string;
  primaryModel: string;
  failureModeInBanquets: string;
  atithiOpsWedge: string;
  keyVulnerabilityToWatch: string;
}

export const COMPETITOR_FAILURE_SWOT: readonly CompetitorFailureEntry[] = [
  {
    competitor: 'WhatsApp + Tally + Paper',
    primaryModel: 'Zero-software manual coordination & post-event spreadsheets',
    failureModeInBanquets: 'Ghost headcounts, lost paper slips, unverified overtime, and multi-week invoice reconciliation disputes.',
    atithiOpsWedge: 'Immutable signed banquet reports, single-use QR gate check-in, and formula-safe Tally/Zoho export.',
    keyVulnerabilityToWatch: 'Zero switching cost and incumbent comfort — hotels refuse complex onboarding.',
  },
  {
    competitor: 'Traditional Banquet Agencies',
    primaryModel: 'Offline contractor billing with opaque margins',
    failureModeInBanquets: 'Double-counting crews across halls, delayed worker payouts, and off-book cash leakage.',
    atithiOpsWedge: 'Free Agency Portal + faster verified payout tracking with ₹0 worker fee.',
    keyVulnerabilityToWatch: 'Circumvention & poaching when a single agency controls >60% of shifts.',
  },
  {
    competitor: 'WorkIndia / Apna',
    primaryModel: 'High-volume horizontal blue-collar job boards',
    failureModeInBanquets: 'Built for monthly full-time hiring, not same-day banquet shift dispatch, gate verification, or reconciliation.',
    atithiOpsWedge: 'Event-level verified attendance + B2B CFO audit trail built specifically for banquets.',
    keyVulnerabilityToWatch: 'Large worker pool reach if they ever launch event-day SaaS verification.',
  },
  {
    competitor: 'Urban Company / Snabbit',
    primaryModel: 'Consumer home-services marketplace with heavy supply ops',
    failureModeInBanquets: 'Consumer ticket economics & fixed ops burn break down for B2B 50–300 head banquet surges.',
    atithiOpsWedge: 'Asset-light B2B SaaS + prepaid credit packs with ₹0 consumer marketing spend.',
    keyVulnerabilityToWatch: 'High brand expectations for instant guaranteed SLA replacements.',
  },
  {
    competitor: 'Swiggy / Zomato / Rapido',
    primaryModel: 'Hyperlocal delivery/ride gig fleets with incentive burn',
    failureModeInBanquets: 'Massive rider CAC/subsidies and high churn; no BEO report sign-off or hospitality role compliance.',
    atithiOpsWedge: 'Hospitality-specific 16-role passport, food/bar compliance, and zero-subsidy unit economics.',
    keyVulnerabilityToWatch: 'Peak wedding-season labor competition pushing daily shift wages up.',
  },
  {
    competitor: 'Instawork / Coople',
    primaryModel: 'Global temp-staffing marketplaces with payroll custody',
    failureModeInBanquets: 'Working-capital float, split-PA compliance drag, and US/EU take-rate assumptions fail in Indian banquets.',
    atithiOpsWedge: 'Direct B2B SaaS invoicing (zero fund custody in Phases 0–2) and ₹499/event entry price.',
    keyVulnerabilityToWatch: 'Enterprise hotel chains eventually expecting embedded payroll & automated TDS.',
  },
] as const;
