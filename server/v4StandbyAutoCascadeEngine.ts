/** AtithiOps V4 — Deterministic Standby Auto-Cascade Engine (zero deps, strict 4 roles, BigInt paise) */

export const STANDBY_ALLOWED_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type StandbyRole = (typeof STANDBY_ALLOWED_ROLES)[number];
export const DEFAULT_OFFER_WAVE_TTL_MS = 300_000 as const;
export const MIN_OFFER_WAVE_TTL_MS = 30_000 as const;
export const MAX_OFFER_WAVE_TTL_MS = 1_800_000 as const;
export const DEFAULT_MAX_WAVES = 3 as const;
export const DEFAULT_MAX_OFFERS_PER_WAVE = 3 as const;
export const DEFAULT_MIN_REST_MS = 8 * 3_600_000;
export const DEFAULT_WEEKLY_CAP_MS = 48 * 3_600_000;
export const DEFAULT_MAX_CONSECUTIVE_DAYS = 6 as const;
const IST_OFFSET_MS = 330 * 60_000;
const SEVEN_DAYS_MS = 7 * 24 * 3_600_000;
const DAY_MS = 24 * 3_600_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAISE_STR_RE = /^(?:0|[1-9]\d*)$/;

export type CascadeTriggerReason = 'WORKER_CANCELLED' | 'MISSED_CHECK_IN';
export type CandidateRejectionCode =
  | 'VACATED_WORKER'
  | 'UNVERIFIED_WORKER'
  | 'DUPLICATE_WORKER'
  | 'ALREADY_OFFERED'
  | 'COMPLIANCE_EXPIRED'
  | 'SHIFT_OVERLAP'
  | 'FATIGUE_CAP'
  | 'INVALID_ROLE';

export interface ExistingWorkerShift {
  readonly shiftId: string;
  readonly startMs: number;
  readonly endMs: number;
}
export interface StandbyCandidateInput {
  readonly workerId: string;
  readonly workerRole: string;
  readonly agencyId: string;
  readonly agencyComplianceValid: boolean;
  readonly agencyComplianceExpiresAtMs: number;
  readonly isVerified: boolean;
  readonly tierPriority: number;
  readonly sameZone: boolean;
  readonly reliabilityScoreBps: number;
  readonly distanceMeters: number;
  readonly existingShifts?: readonly ExistingWorkerShift[];
  readonly fatigueBlocked?: boolean;
}
export interface CascadePlanInput {
  readonly tenantId: string;
  readonly bookingId: string;
  readonly shiftId: string;
  readonly vacatedWorkerId: string;
  readonly triggerReason: CascadeTriggerReason;
  readonly actorRole: string;
  readonly shiftStartMs: number;
  readonly shiftEndMs: number;
  readonly nowMs: number;
  readonly offeredRatePaise: string | bigint;
  readonly waveNumber: number;
  readonly waveStartedAtMs?: number;
  readonly waveTtlMs?: number;
  readonly maxWaves?: number;
  readonly maxOffersPerWave?: number;
  readonly minRestMs?: number;
  readonly weeklyCapMs?: number;
  readonly maxConsecutiveDays?: number;
  readonly alreadyOfferedWorkerIds?: readonly string[];
  readonly candidates: readonly StandbyCandidateInput[];
}
export interface DispatchOfferAction {
  readonly actionType: 'DISPATCH_OFFER';
  readonly tenantId: string;
  readonly bookingId: string;
  readonly shiftId: string;
  readonly targetRole: 'WORKER';
  readonly workerId: string;
  readonly agencyId: string;
  readonly waveNumber: number;
  readonly offerRank: number;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
  readonly ttlMs: number;
  readonly offeredRatePaise: string;
  readonly idempotencyKey: string;
}
export interface RejectedStandbyCandidate {
  readonly workerId: string;
  readonly agencyId: string;
  readonly reasonCode: CandidateRejectionCode;
  readonly detail: string;
}
export interface CascadePlanResult {
  readonly ok: boolean;
  readonly status: 'OFFERS_EMITTED' | 'ESCALATE_MANUAL_FILL' | 'WAVE_EXHAUSTED';
  readonly tenantId: string;
  readonly shiftId: string;
  readonly waveNumber: number;
  readonly waveExpiresAtMs: number;
  readonly actions: readonly DispatchOfferAction[];
  readonly rejectedCandidates: readonly RejectedStandbyCandidate[];
}
export class StandbyCascadeError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'StandbyCascadeError';
    this.code = code;
  }
}

function assertValidRole(role: string, label: string): StandbyRole {
  if (
    role !== 'ADMIN' &&
    role !== 'BUYER' &&
    role !== 'AGENCY' &&
    role !== 'WORKER'
  ) {
    throw new StandbyCascadeError(
      'INVALID_ROLE',
      `${label} must be one of ADMIN|BUYER|AGENCY|WORKER (got "${role}")`
    );
  }
  return role;
}

function assertUuid(id: string, label: string): string {
  if (typeof id !== 'string' || !UUID_RE.test(id.trim())) {
    throw new StandbyCascadeError('INVALID_UUID', `${label} must be a valid UUID`);
  }
  return id.trim().toLowerCase();
}

function normalizePaise(raw: string | bigint): string {
  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      throw new StandbyCascadeError('INVALID_MONEY', 'offeredRatePaise must be non-negative');
    }
    return raw.toString(10);
  }
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (!PAISE_STR_RE.test(t)) {
      throw new StandbyCascadeError('INVALID_MONEY', `Invalid paise string "${raw}"`);
    }
    return t;
  }
  throw new StandbyCascadeError('INVALID_MONEY', 'offeredRatePaise must be bigint or decimal string');
}

function istDayIndex(utcMs: number): number {
  return Math.floor((utcMs + IST_OFFSET_MS) / DAY_MS);
}

function evaluateFatigueOrOverlap(
  candidate: StandbyCandidateInput,
  shiftStartMs: number,
  shiftEndMs: number,
  minRestMs: number,
  weeklyCapMs: number,
  maxConsecutiveDays: number
): CandidateRejectionCode | null {
  if (candidate.fatigueBlocked) return 'FATIGUE_CAP';
  const shifts = candidate.existingShifts ?? [];
  const candidateDays = new Set<number>();
  for (let d = istDayIndex(shiftStartMs); d <= istDayIndex(shiftEndMs - 1); d++) {
    candidateDays.add(d);
  }

  let rollingWorkMs = shiftEndMs - shiftStartMs;
  const windowStart = shiftEndMs - SEVEN_DAYS_MS;

  for (const s of shifts) {
    if (!Number.isFinite(s.startMs) || !Number.isFinite(s.endMs) || s.endMs <= s.startMs) {
      return 'SHIFT_OVERLAP';
    }
    // Exact overlap
    if (s.startMs < shiftEndMs && s.endMs > shiftStartMs) {
      return 'SHIFT_OVERLAP';
    }
    // Adjacent rest gap
    const gapBefore = shiftStartMs - s.endMs;
    const gapAfter = s.startMs - shiftEndMs;
    if ((gapBefore >= 0 && gapBefore < minRestMs) || (gapAfter >= 0 && gapAfter < minRestMs)) {
      return 'FATIGUE_CAP';
    }
    // Weekly cap in rolling 7d window ending at shiftEndMs
    const overlapStart = Math.max(s.startMs, windowStart);
    const overlapEnd = Math.min(s.endMs, shiftEndMs);
    if (overlapEnd > overlapStart) {
      rollingWorkMs += overlapEnd - overlapStart;
    }
    for (let d = istDayIndex(s.startMs); d <= istDayIndex(s.endMs - 1); d++) {
      candidateDays.add(d);
    }
  }

  if (rollingWorkMs > weeklyCapMs) {
    return 'FATIGUE_CAP';
  }

  // Consecutive IST work days check around shift days
  const sortedDays = [...candidateDays].sort((a, b) => a - b);
  let streak = 1;
  for (let i = 1; i < sortedDays.length; i++) {
    if (sortedDays[i] === sortedDays[i - 1] + 1) {
      streak += 1;
      if (streak > maxConsecutiveDays) return 'FATIGUE_CAP';
    } else {
      streak = 1;
    }
  }

  return null;
}

export function planStandbyAutoCascade(input: CascadePlanInput): CascadePlanResult {
  assertValidRole(input.actorRole, 'actorRole');
  const tenantId = assertUuid(input.tenantId, 'tenantId');
  const bookingId = assertUuid(input.bookingId, 'bookingId');
  const shiftId = assertUuid(input.shiftId, 'shiftId');
  const vacatedWorkerId = assertUuid(input.vacatedWorkerId, 'vacatedWorkerId');
  const offeredRatePaise = normalizePaise(input.offeredRatePaise);

  if (
    !Number.isFinite(input.shiftStartMs) ||
    !Number.isFinite(input.shiftEndMs) ||
    !Number.isFinite(input.nowMs) ||
    input.shiftEndMs <= input.shiftStartMs
  ) {
    throw new StandbyCascadeError('INVALID_SHIFT_WINDOW', 'Invalid shift timing parameters');
  }
  if (input.nowMs >= input.shiftEndMs) {
    throw new StandbyCascadeError('SHIFT_ALREADY_ENDED', 'Cannot cascade offers for ended shift');
  }

  const maxWaves = input.maxWaves ?? DEFAULT_MAX_WAVES;
  const maxOffersPerWave = input.maxOffersPerWave ?? DEFAULT_MAX_OFFERS_PER_WAVE;
  const waveTtlMs = input.waveTtlMs ?? DEFAULT_OFFER_WAVE_TTL_MS;
  const minRestMs = input.minRestMs ?? DEFAULT_MIN_REST_MS;
  const weeklyCapMs = input.weeklyCapMs ?? DEFAULT_WEEKLY_CAP_MS;
  const maxConsecutiveDays = input.maxConsecutiveDays ?? DEFAULT_MAX_CONSECUTIVE_DAYS;

  if (!Number.isSafeInteger(maxWaves) || maxWaves < 1 || maxWaves > 10) {
    throw new StandbyCascadeError('INVALID_WAVE_CONFIG', 'maxWaves must be 1..10');
  }
  if (!Number.isSafeInteger(maxOffersPerWave) || maxOffersPerWave < 1 || maxOffersPerWave > 10) {
    throw new StandbyCascadeError('INVALID_WAVE_CONFIG', 'maxOffersPerWave must be 1..10');
  }
  if (
    !Number.isFinite(waveTtlMs) ||
    waveTtlMs < MIN_OFFER_WAVE_TTL_MS ||
    waveTtlMs > MAX_OFFER_WAVE_TTL_MS
  ) {
    throw new StandbyCascadeError(
      'INVALID_WAVE_TTL',
      `waveTtlMs must be within ${MIN_OFFER_WAVE_TTL_MS}..${MAX_OFFER_WAVE_TTL_MS}`
    );
  }
  if (!Number.isSafeInteger(input.waveNumber) || input.waveNumber < 1) {
    throw new StandbyCascadeError('INVALID_WAVE_NUMBER', 'waveNumber must be >= 1');
  }

  const waveStartedAtMs = input.waveStartedAtMs ?? input.nowMs;
  const rawWaveExpiry = Math.min(waveStartedAtMs + waveTtlMs, input.shiftEndMs);

  if (input.waveNumber > maxWaves) {
    return {
      ok: false,
      status: 'WAVE_EXHAUSTED',
      tenantId,
      shiftId,
      waveNumber: input.waveNumber,
      waveExpiresAtMs: rawWaveExpiry,
      actions: [],
      rejectedCandidates: [],
    };
  }

  if (input.nowMs >= rawWaveExpiry) {
    throw new StandbyCascadeError('WAVE_TTL_EXPIRED', 'Current standby wave TTL has expired');
  }

  const effectiveTtlMs = rawWaveExpiry - input.nowMs;
  const alreadyOfferedSet = new Set(
    (input.alreadyOfferedWorkerIds ?? [])
      .filter((id): id is string => typeof id === 'string')
      .map((id) => id.trim().toLowerCase())
  );
  const seenCandidates = new Set<string>();

  const rejectedCandidates: RejectedStandbyCandidate[] = [];
  const eligible: StandbyCandidateInput[] = [];

  for (const cand of input.candidates) {
    if (!cand || typeof cand !== 'object') {
      throw new StandbyCascadeError('INVALID_CANDIDATE', 'Each standby candidate must be an object');
    }
    const workerId = assertUuid(cand.workerId, 'candidate.workerId');
    const agencyId = assertUuid(cand.agencyId, 'candidate.agencyId');

    if (cand.workerRole !== 'WORKER') {
      assertValidRole(cand.workerRole, 'candidate.workerRole');
      rejectedCandidates.push({
        workerId,
        agencyId,
        reasonCode: 'INVALID_ROLE',
        detail: `Candidate must hold WORKER role (got ${cand.workerRole})`,
      });
      continue;
    }
    if (seenCandidates.has(workerId)) {
      rejectedCandidates.push({
        workerId,
        agencyId,
        reasonCode: 'DUPLICATE_WORKER',
        detail: 'Duplicate standby candidate entry ignored',
      });
      continue;
    }
    seenCandidates.add(workerId);

    if (workerId === vacatedWorkerId) {
      rejectedCandidates.push({
        workerId,
        agencyId,
        reasonCode: 'VACATED_WORKER',
        detail: 'Vacating worker cannot be re-offered the same slot',
      });
      continue;
    }
    if (alreadyOfferedSet.has(workerId)) {
      rejectedCandidates.push({
        workerId,
        agencyId,
        reasonCode: 'ALREADY_OFFERED',
        detail: 'Worker already received an offer in an earlier cascade wave',
      });
      continue;
    }
    if (!cand.isVerified) {
      rejectedCandidates.push({
        workerId,
        agencyId,
        reasonCode: 'UNVERIFIED_WORKER',
        detail: 'Worker onboarding/KYC verification is incomplete',
      });
      continue;
    }
    if (
      !cand.agencyComplianceValid ||
      !Number.isFinite(cand.agencyComplianceExpiresAtMs) ||
      cand.agencyComplianceExpiresAtMs <= input.nowMs
    ) {
      rejectedCandidates.push({
        workerId,
        agencyId,
        reasonCode: 'COMPLIANCE_EXPIRED',
        detail: 'Agency statutory PF/ESIC/licence compliance is expired or invalid',
      });
      continue;
    }

    const scheduleRejection = evaluateFatigueOrOverlap(
      cand,
      input.shiftStartMs,
      input.shiftEndMs,
      minRestMs,
      weeklyCapMs,
      maxConsecutiveDays
    );
    if (scheduleRejection) {
      rejectedCandidates.push({
        workerId,
        agencyId,
        reasonCode: scheduleRejection,
        detail:
          scheduleRejection === 'SHIFT_OVERLAP'
            ? 'Candidate has an overlapping confirmed shift'
            : 'Candidate exceeds rest-gap, 48h weekly, or 6-day consecutive fatigue guard',
      });
      continue;
    }

    eligible.push({ ...cand, workerId, agencyId });
  }

  // Deterministic priority comparator without mutating input array
  const sorted = eligible.slice().sort((a, b) => {
    if (a.tierPriority !== b.tierPriority) return a.tierPriority - b.tierPriority;
    if (a.sameZone !== b.sameZone) return a.sameZone ? -1 : 1;
    if (a.reliabilityScoreBps !== b.reliabilityScoreBps) {
      return b.reliabilityScoreBps - a.reliabilityScoreBps;
    }
    if (a.distanceMeters !== b.distanceMeters) return a.distanceMeters - b.distanceMeters;
    return a.workerId.localeCompare(b.workerId);
  });

  const selected = sorted.slice(0, maxOffersPerWave);
  const actions: DispatchOfferAction[] = selected.map((cand, idx) => ({
    actionType: 'DISPATCH_OFFER',
    tenantId,
    bookingId,
    shiftId,
    targetRole: 'WORKER',
    workerId: cand.workerId,
    agencyId: cand.agencyId,
    waveNumber: input.waveNumber,
    offerRank: idx + 1,
    issuedAtMs: input.nowMs,
    expiresAtMs: rawWaveExpiry,
    ttlMs: effectiveTtlMs,
    offeredRatePaise,
    idempotencyKey: `cascade:${tenantId}:${shiftId}:w${input.waveNumber}:${cand.workerId}`,
  }));

  return {
    ok: true,
    status: actions.length > 0 ? 'OFFERS_EMITTED' : 'ESCALATE_MANUAL_FILL',
    tenantId,
    shiftId,
    waveNumber: input.waveNumber,
    waveExpiresAtMs: rawWaveExpiry,
    actions,
    rejectedCandidates,
  };
}
