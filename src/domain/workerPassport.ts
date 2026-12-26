/**
 * AtithiOps V14.16 — Worker Shift Passport, Merit Tiers & Dynamic Shift-Flex Domain
 *
 * Cleanly separated from commercial promotions (promotions.ts).
 * Core invariants:
 *   - ₹0 worker software fee forever (workerSoftwareFeePaise: 0)
 *   - Zero illegal wage deductions / fines (wageDeductionAllowed: false)
 *   - Zero forced minimums — workers toggle OFFLINE <-> AVAILABLE freely
 *   - Appeal required before any merit-tier downgrade (appealRequiredBeforeDowngrade: true)
 *   - Wage payment is independent of open disputes (wagePaymentIndependentOfDispute: true)
 *   - Standby reliability buffers are ALWAYS hotel-funded, never absorbed by AtithiOps or deducted from worker wages
 */

import type { RoleTier } from './fraudGuard';

export type WorkerPassportTier = 'NEW' | 'VERIFIED' | 'RELIABLE' | 'ELITE';

export type RatingReviewerRole = 'SUPERVISOR' | 'HOTEL_MANAGER' | 'ANONYMOUS' | 'WORKER' | 'UNVERIFIED';

export interface SupervisorRatingEntry {
  score: number;
  verifiedCompletedShift: boolean;
  reviewerRole: RatingReviewerRole;
}

export interface WorkerPassportProfile {
  workerId: string;
  role: RoleTier;
  kycVerified: boolean;
  dpdpConsentRecorded: boolean;
  verifiedCompletedShifts: number;
  ghostOrKycFlagsCount: number;
  onTimePct: number;
  noShowsLast10: number;
  noShowsLast20: number;
  disputeRatePct: number;
  supervisorRatings: SupervisorRatingEntry[];
}

export interface WorkerPassportEvaluation {
  tier: WorkerPassportTier;
  role: RoleTier;
  bayesianRating: number;
  onTimePct: number;
  priorityWindowMinutes: number;
  badgeLabel: string;
  protectedStarterSlotSharePct: number;
  workerSoftwareFeePaise: 0;
  wageDeductionAllowed: false;
  appealRequiredBeforeDowngrade: true;
}

const VALID_ROLES = new Set<RoleTier>(['HELPER', 'STEWARD', 'CAPTAIN', 'BARTENDER', 'CHEF']);
const AUTHORIZED_REVIEWERS = new Set<RatingReviewerRole>(['SUPERVISOR', 'HOTEL_MANAGER']);

/**
 * Computes a Bayesian-smoothed worker rating strictly from supervisor-verified completed shifts.
 * Rejects unverified, anonymous, or worker self-ratings with RangeError.
 */
export function computeBayesianWorkerRating(
  ratings: SupervisorRatingEntry[],
  priorMean = 4.2,
  priorWeight = 3
): number {
  if (!Array.isArray(ratings)) {
    throw new RangeError('ratings must be an array');
  }
  if (!Number.isFinite(priorMean) || priorMean < 1 || priorMean > 5) {
    throw new RangeError('priorMean must be a finite number between 1 and 5');
  }
  if (!Number.isFinite(priorWeight) || priorWeight <= 0) {
    throw new RangeError('priorWeight must be a positive finite number');
  }

  let sum = 0;
  for (const r of ratings) {
    if (!r || typeof r !== 'object') {
      throw new RangeError('Each rating entry must be an object');
    }
    if (!r.verifiedCompletedShift) {
      throw new RangeError('Ratings are accepted only for verified completed shifts');
    }
    if (!AUTHORIZED_REVIEWERS.has(r.reviewerRole)) {
      throw new RangeError(`Unauthorized rating reviewerRole '${String(r.reviewerRole)}' (allowed: SUPERVISOR, HOTEL_MANAGER)`);
    }
    if (typeof r.score !== 'number' || !Number.isFinite(r.score) || r.score < 1 || r.score > 5) {
      throw new RangeError('Rating score must be a finite number between 1 and 5');
    }
    sum += r.score;
  }

  const raw = (priorMean * priorWeight + sum) / (priorWeight + ratings.length);
  return Math.round(raw * 100) / 100;
}

/**
 * Evaluates a worker's role-scoped Shift Passport Merit Tier (NEW / VERIFIED / RELIABLE / ELITE).
 * Guarantees ₹0 worker software fee, no wage deductions, and appeal-before-downgrade protection.
 */
export function evaluateWorkerPassportTier(profile: WorkerPassportProfile): WorkerPassportEvaluation {
  if (!profile || !VALID_ROLES.has(profile.role)) {
    throw new RangeError(`Invalid role domain '${String(profile?.role)}'`);
  }
  if (!profile.kycVerified || !profile.dpdpConsentRecorded) {
    throw new RangeError('KYC verification and DPDP consent are required for a Worker Shift Passport');
  }
  if (!Number.isSafeInteger(profile.verifiedCompletedShifts) || profile.verifiedCompletedShifts < 0) {
    throw new RangeError('verifiedCompletedShifts must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(profile.ghostOrKycFlagsCount) || profile.ghostOrKycFlagsCount < 0) {
    throw new RangeError('ghostOrKycFlagsCount must be a non-negative safe integer');
  }
  if (!Number.isFinite(profile.onTimePct) || profile.onTimePct < 0 || profile.onTimePct > 100) {
    throw new RangeError('onTimePct must be a finite number between 0 and 100');
  }
  if (!Number.isSafeInteger(profile.noShowsLast10) || profile.noShowsLast10 < 0) {
    throw new RangeError('noShowsLast10 must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(profile.noShowsLast20) || profile.noShowsLast20 < 0) {
    throw new RangeError('noShowsLast20 must be a non-negative safe integer');
  }
  if (!Number.isFinite(profile.disputeRatePct) || profile.disputeRatePct < 0 || profile.disputeRatePct > 100) {
    throw new RangeError('disputeRatePct must be a finite number between 0 and 100');
  }

  const bayesianRating = computeBayesianWorkerRating(profile.supervisorRatings);
  let tier: WorkerPassportTier = 'NEW';

  const cleanRecord = profile.ghostOrKycFlagsCount === 0;
  if (
    cleanRecord &&
    profile.verifiedCompletedShifts >= 25 &&
    profile.onTimePct >= 98 &&
    profile.noShowsLast20 === 0 &&
    profile.noShowsLast10 === 0 &&
    bayesianRating >= 4.7 &&
    profile.disputeRatePct < 2
  ) {
    tier = 'ELITE';
  } else if (
    cleanRecord &&
    profile.verifiedCompletedShifts >= 10 &&
    profile.onTimePct >= 95 &&
    profile.noShowsLast10 === 0 &&
    bayesianRating >= 4.3
  ) {
    tier = 'RELIABLE';
  } else if (cleanRecord && profile.verifiedCompletedShifts >= 3) {
    tier = 'VERIFIED';
  }

  const meta: Record<WorkerPassportTier, { priorityWindowMinutes: number; badgeLabel: string; protectedStarterSlotSharePct: number }> = {
    NEW: {
      priorityWindowMinutes: 0,
      badgeLabel: `${profile.role} · Starter Verified`,
      protectedStarterSlotSharePct: 15, // Protects new workers from cold-start starvation
    },
    VERIFIED: {
      priorityWindowMinutes: 15,
      badgeLabel: `${profile.role} · Verified Passport`,
      protectedStarterSlotSharePct: 0,
    },
    RELIABLE: {
      priorityWindowMinutes: 45,
      badgeLabel: `${profile.role} · Reliable Crew`,
      protectedStarterSlotSharePct: 0,
    },
    ELITE: {
      priorityWindowMinutes: 90,
      badgeLabel: `${profile.role} · Elite Passport`,
      protectedStarterSlotSharePct: 0,
    },
  };

  return {
    tier,
    role: profile.role,
    bayesianRating,
    onTimePct: profile.onTimePct,
    priorityWindowMinutes: meta[tier].priorityWindowMinutes,
    badgeLabel: meta[tier].badgeLabel,
    protectedStarterSlotSharePct: meta[tier].protectedStarterSlotSharePct,
    workerSoftwareFeePaise: 0,
    wageDeductionAllowed: false,
    appealRequiredBeforeDowngrade: true,
  };
}

/**
 * Dynamic ON/OFF Shift-Flex + Agency-of-Record State Machine (WF-01..WF-14)
 */
export type ShiftFlexState =
  | 'OFFLINE'
  | 'AVAILABLE'
  | 'INVITED'
  | 'ACCEPTED'
  | 'CONFIRMED_T3H'
  | 'CHECKED_IN'
  | 'COMPLETED'
  | 'DROPPED_EARLY'
  | 'NO_SHOW';

export interface ShiftFlexTransitionInput {
  currentState: ShiftFlexState;
  nextState: ShiftFlexState;
  assignmentId: string;
  replacesAssignmentId?: string;
  materialShiftEdit?: boolean;
  pastDeadlineAndGrace?: boolean;
  documentedEvidenceRef?: string;
}

export interface ShiftFlexTransitionResult {
  allowed: boolean;
  reason?: string;
  assignmentId: string;
  replacesAssignmentId: string | null;
  state: ShiftFlexState;
  requiresFreshAcceptance: boolean;
  penaltyPaise: 0;
  forcedMinimums: false;
  workerSoftwareFeePaise: 0;
  wagePaymentIndependentOfDispute: true;
}

const VALID_FLEX_TRANSITIONS: Record<ShiftFlexState, ReadonlySet<ShiftFlexState>> = {
  OFFLINE: new Set<ShiftFlexState>(['AVAILABLE']),
  AVAILABLE: new Set<ShiftFlexState>(['OFFLINE', 'INVITED']),
  INVITED: new Set<ShiftFlexState>(['ACCEPTED', 'AVAILABLE', 'OFFLINE']),
  ACCEPTED: new Set<ShiftFlexState>(['CONFIRMED_T3H', 'DROPPED_EARLY', 'NO_SHOW', 'INVITED']),
  CONFIRMED_T3H: new Set<ShiftFlexState>(['CHECKED_IN', 'DROPPED_EARLY', 'NO_SHOW', 'INVITED']),
  CHECKED_IN: new Set<ShiftFlexState>(['COMPLETED']),
  COMPLETED: new Set<ShiftFlexState>([]),
  DROPPED_EARLY: new Set<ShiftFlexState>(['AVAILABLE', 'OFFLINE']),
  NO_SHOW: new Set<ShiftFlexState>(['AVAILABLE', 'OFFLINE']),
};

export function transitionShiftFlexState(input: ShiftFlexTransitionInput): ShiftFlexTransitionResult {
  const assignmentId = typeof input?.assignmentId === 'string' ? input.assignmentId.trim() : '';
  if (!assignmentId) {
    throw new RangeError('assignmentId is required');
  }
  const replacesAssignmentId =
    typeof input.replacesAssignmentId === 'string' && input.replacesAssignmentId.trim()
      ? input.replacesAssignmentId.trim()
      : null;
  if (replacesAssignmentId !== null && replacesAssignmentId === assignmentId) {
    throw new RangeError('Replacement assignment must have a distinct ID (never overwrite original row)');
  }

  const base = {
    assignmentId,
    replacesAssignmentId,
    penaltyPaise: 0 as const,
    forcedMinimums: false as const,
    workerSoftwareFeePaise: 0 as const,
    wagePaymentIndependentOfDispute: true as const,
  };

  if (input.materialShiftEdit && (input.currentState === 'ACCEPTED' || input.currentState === 'CONFIRMED_T3H')) {
    return {
      ...base,
      allowed: true,
      state: 'INVITED',
      requiresFreshAcceptance: true,
      reason: 'Material shift edit resets assignment to INVITED pending fresh worker acceptance.',
    };
  }

  if (input.nextState === 'NO_SHOW') {
    if (input.currentState !== 'ACCEPTED' && input.currentState !== 'CONFIRMED_T3H') {
      return {
        ...base,
        allowed: false,
        state: input.currentState,
        requiresFreshAcceptance: false,
        reason: `NO_SHOW is only valid from ACCEPTED or CONFIRMED_T3H (got '${input.currentState}').`,
      };
    }
    const evidence = typeof input.documentedEvidenceRef === 'string' ? input.documentedEvidenceRef.trim() : '';
    if (!input.pastDeadlineAndGrace || !evidence) {
      return {
        ...base,
        allowed: false,
        state: input.currentState,
        requiresFreshAcceptance: false,
        reason: 'NO_SHOW requires pastDeadlineAndGrace=true and a documentedEvidenceRef.',
      };
    }
  }

  const allowedNext = VALID_FLEX_TRANSITIONS[input.currentState];
  if (!allowedNext || !allowedNext.has(input.nextState)) {
    return {
      ...base,
      allowed: false,
      state: input.currentState,
      requiresFreshAcceptance: false,
      reason: `Illegal Shift-Flex transition ${input.currentState} -> ${input.nextState}.`,
    };
  }

  return {
    ...base,
    allowed: true,
    state: input.nextState,
    requiresFreshAcceptance: false,
  };
}

/**
 * Commercially Funded Event Reliability & Standby Quote
 * STANDARD: primary workforce only (best-effort replacement, ₹0 standby buffer).
 * PROTECTED: hotel-funded standby buffer (default 4 standby x 4h x ₹135/hr = ₹2,160 on 20-worker banquet).
 * CRITICAL: custom SLA quote required.
 */
export type ReliabilityTier = 'STANDARD' | 'PROTECTED' | 'CRITICAL';

export interface ProtectedEventReliabilityInput {
  tier: ReliabilityTier;
  primaryWorkers: number;
  standbyWorkers?: number;
  standbyHours?: number;
  standbyHourlyRatePaise?: number;
  atithiOpsAbsorbsStandby?: boolean;
  workerWageDeducted?: boolean;
}

export interface ProtectedEventReliabilityQuote {
  tier: ReliabilityTier;
  primaryWorkers: number;
  standbyWorkers: number;
  standbyHours: number;
  standbyHourlyRatePaise: number;
  standbyCostExGstPaise: number;
  gst18Paise: number;
  totalStandbyInclGstPaise: number;
  customQuoteRequired: boolean;
  hotelFunded: true;
  atithiOpsAbsorbsStandby: false;
  workerWageDeducted: false;
  workerSoftwareFeePaise: 0;
}

export const DEFAULT_STANDBY_HOURLY_RATE_PAISE = 13_500; // ₹135/hr

export function quoteProtectedEventReliability(
  input: ProtectedEventReliabilityInput
): ProtectedEventReliabilityQuote {
  if (input?.atithiOpsAbsorbsStandby === true) {
    throw new RangeError('AtithiOps must never absorb standby buffer costs (hotel-funded only)');
  }
  if (input?.workerWageDeducted === true) {
    throw new RangeError('Worker wages must never be deducted to fund standby reliability buffers');
  }
  if (!Number.isSafeInteger(input?.primaryWorkers) || input.primaryWorkers < 1 || input.primaryWorkers > 10_000) {
    throw new RangeError('primaryWorkers must be a safe integer between 1 and 10,000');
  }

  if (input.tier === 'STANDARD') {
    return {
      tier: 'STANDARD',
      primaryWorkers: input.primaryWorkers,
      standbyWorkers: 0,
      standbyHours: 0,
      standbyHourlyRatePaise: 0,
      standbyCostExGstPaise: 0,
      gst18Paise: 0,
      totalStandbyInclGstPaise: 0,
      customQuoteRequired: false,
      hotelFunded: true,
      atithiOpsAbsorbsStandby: false,
      workerWageDeducted: false,
      workerSoftwareFeePaise: 0,
    };
  }

  if (input.tier === 'CRITICAL') {
    return {
      tier: 'CRITICAL',
      primaryWorkers: input.primaryWorkers,
      standbyWorkers: input.standbyWorkers ?? 0,
      standbyHours: input.standbyHours ?? 0,
      standbyHourlyRatePaise: input.standbyHourlyRatePaise ?? DEFAULT_STANDBY_HOURLY_RATE_PAISE,
      standbyCostExGstPaise: 0,
      gst18Paise: 0,
      totalStandbyInclGstPaise: 0,
      customQuoteRequired: true,
      hotelFunded: true,
      atithiOpsAbsorbsStandby: false,
      workerWageDeducted: false,
      workerSoftwareFeePaise: 0,
    };
  }

  if (input.tier !== 'PROTECTED') {
    throw new RangeError(`Unsupported reliability tier '${String(input.tier)}'`);
  }

  const standbyWorkers = input.standbyWorkers ?? Math.max(1, Math.round(input.primaryWorkers * 0.2));
  const standbyHours = input.standbyHours ?? 4;
  const standbyHourlyRatePaise = input.standbyHourlyRatePaise ?? DEFAULT_STANDBY_HOURLY_RATE_PAISE;

  if (!Number.isSafeInteger(standbyWorkers) || standbyWorkers < 1 || standbyWorkers > 10_000) {
    throw new RangeError('standbyWorkers must be a safe integer between 1 and 10,000');
  }
  if (!Number.isSafeInteger(standbyHours) || standbyHours < 1 || standbyHours > 24) {
    throw new RangeError('standbyHours must be a safe integer between 1 and 24');
  }
  if (!Number.isSafeInteger(standbyHourlyRatePaise) || standbyHourlyRatePaise <= 0) {
    throw new RangeError('standbyHourlyRatePaise must be a positive safe integer');
  }

  const standbyCostExGstPaise = standbyWorkers * standbyHours * standbyHourlyRatePaise;
  if (!Number.isSafeInteger(standbyCostExGstPaise)) {
    throw new RangeError('standbyCostExGstPaise exceeded safe integer range');
  }
  const gst18Paise = Math.round((standbyCostExGstPaise * 18) / 100);
  const totalStandbyInclGstPaise = standbyCostExGstPaise + gst18Paise;

  return {
    tier: 'PROTECTED',
    primaryWorkers: input.primaryWorkers,
    standbyWorkers,
    standbyHours,
    standbyHourlyRatePaise,
    standbyCostExGstPaise,
    gst18Paise,
    totalStandbyInclGstPaise,
    customQuoteRequired: false,
    hotelFunded: true,
    atithiOpsAbsorbsStandby: false,
    workerWageDeducted: false,
    workerSoftwareFeePaise: 0,
  };
}
