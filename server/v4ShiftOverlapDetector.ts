/**
 * AtithiOps V4 — Pan-India IST Shift Overlap, Fatigue & Travel-Buffer Validator
 *
 * Pure zero-dependency TypeScript domain guard enforcing:
 *   1. Exact interval overlap detection (`SHIFT_OVERLAP`).
 *   2. Minimum rest period between consecutive shifts (default `>= 8h`, `REST_PERIOD_VIOLATION`).
 *   3. Rolling 7-day (168h) continuous weekly hours cap (default `<= 48h`, `WEEKLY_HOURS_EXCEEDED`).
 *   4. Consecutive IST (`+05:30`) work-day streak cap (default `<= 6` days, `CONSECUTIVE_DAYS_EXCEEDED`).
 *   5. Cross-property travel buffer when `propertyId` changes between adjacent shifts
 *      (default `>= 60 min`, `TRAVEL_BUFFER_VIOLATION`).
 *   6. Fail-closed checks on inverted ranges (`end <= start`), `NaN`/timezone-ambiguous timestamps,
 *      and shifts exceeding 16 hours (`INVALID_TIMESTAMP`, `INVALID_SHIFT_RANGE`, `MAX_SHIFT_DURATION_EXCEEDED`).
 */

export const IST_OFFSET_MS = 19_800_000 as const; // +05:30 in milliseconds
export const MS_PER_MINUTE = 60_000 as const;
export const MS_PER_HOUR = 3_600_000 as const;
export const MS_PER_DAY = 86_400_000 as const;
export const ROLLING_WEEK_MS = 7 * MS_PER_DAY;

export const DEFAULT_MIN_REST_HOURS = 8 as const;
export const DEFAULT_MAX_WEEKLY_HOURS = 48 as const;
export const DEFAULT_MAX_CONSECUTIVE_DAYS_IST = 6 as const;
export const DEFAULT_CROSS_PROPERTY_TRAVEL_MINUTES = 60 as const;
export const DEFAULT_MAX_SINGLE_SHIFT_HOURS = 16 as const;

export type ShiftViolationCode =
  | 'INVALID_SHIFT_INPUT'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_SHIFT_RANGE'
  | 'MAX_SHIFT_DURATION_EXCEEDED'
  | 'SHIFT_OVERLAP'
  | 'REST_PERIOD_VIOLATION'
  | 'TRAVEL_BUFFER_VIOLATION'
  | 'WEEKLY_HOURS_EXCEEDED'
  | 'CONSECUTIVE_DAYS_EXCEEDED';

export interface ShiftWindowInput {
  shiftId: string;
  workerId: string;
  propertyId: string;
  startTime: string | number | Date;
  endTime: string | number | Date;
}

export interface NormalizedShiftWindow {
  shiftId: string;
  workerId: string;
  propertyId: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  istStartDate: string;
  istEndDateInclusive: string;
}

export interface ShiftPolicyConfig {
  minRestHours?: number;
  maxWeeklyHours?: number;
  maxConsecutiveDays?: number;
  crossPropertyTravelMinutes?: number;
  maxSingleShiftHours?: number;
}

export interface ShiftViolation {
  code: ShiftViolationCode;
  message: string;
  workerId?: string;
  shiftIds?: readonly string[];
  details?: Record<string, unknown>;
}

export interface ShiftValidationResult {
  ok: boolean;
  violations: ShiftViolation[];
  summary: {
    workerId: string | null;
    shiftCount: number;
    maxRolling7DayHours: number;
    maxConsecutiveIstDays: number;
    workedIstDates: string[];
  };
}

export class ShiftOverlapValidationError extends Error {
  readonly code = 'SHIFT_VALIDATION_FAILED' as const;
  readonly violations: readonly ShiftViolation[];

  constructor(violations: readonly ShiftViolation[]) {
    const summary = violations.map((v) => v.code).join(', ');
    super(`Shift schedule validation failed: ${summary}`);
    this.name = 'ShiftOverlapValidationError';
    this.violations = violations;
  }
}

const EXPLICIT_TZ_ISO_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})$/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

interface ResolvedShiftPolicy {
  minRestMs: number;
  maxWeeklyMs: number;
  maxConsecutiveDays: number;
  crossPropertyTravelMs: number;
  maxSingleShiftMs: number;
}

function resolvePolicy(policy: ShiftPolicyConfig = {}): ResolvedShiftPolicy {
  const minRestHours = policy.minRestHours ?? DEFAULT_MIN_REST_HOURS;
  const maxWeeklyHours = policy.maxWeeklyHours ?? DEFAULT_MAX_WEEKLY_HOURS;
  const maxConsecutiveDays = policy.maxConsecutiveDays ?? DEFAULT_MAX_CONSECUTIVE_DAYS_IST;
  const travelMinutes =
    policy.crossPropertyTravelMinutes ?? DEFAULT_CROSS_PROPERTY_TRAVEL_MINUTES;
  const maxSingleShiftHours =
    policy.maxSingleShiftHours ?? DEFAULT_MAX_SINGLE_SHIFT_HOURS;

  if (!Number.isFinite(minRestHours) || minRestHours < 0) {
    throw new RangeError('minRestHours must be a non-negative finite number.');
  }
  if (!Number.isFinite(maxWeeklyHours) || maxWeeklyHours <= 0) {
    throw new RangeError('maxWeeklyHours must be a positive finite number.');
  }
  if (!Number.isInteger(maxConsecutiveDays) || maxConsecutiveDays < 1) {
    throw new RangeError('maxConsecutiveDays must be an integer >= 1.');
  }
  if (!Number.isFinite(travelMinutes) || travelMinutes < 0) {
    throw new RangeError('crossPropertyTravelMinutes must be a non-negative finite number.');
  }
  if (!Number.isFinite(maxSingleShiftHours) || maxSingleShiftHours <= 0) {
    throw new RangeError('maxSingleShiftHours must be a positive finite number.');
  }

  return {
    minRestMs: Math.round(minRestHours * MS_PER_HOUR),
    maxWeeklyMs: Math.round(maxWeeklyHours * MS_PER_HOUR),
    maxConsecutiveDays,
    crossPropertyTravelMs: Math.round(travelMinutes * MS_PER_MINUTE),
    maxSingleShiftMs: Math.round(maxSingleShiftHours * MS_PER_HOUR),
  };
}

export function epochMsToIstDayIndex(epochMs: number): number {
  return Math.floor((epochMs + IST_OFFSET_MS) / MS_PER_DAY);
}

export function istDayIndexToDateString(dayIndex: number): string {
  return new Date(dayIndex * MS_PER_DAY).toISOString().slice(0, 10);
}

export function epochMsToIstDateString(epochMs: number): string {
  return new Date(epochMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function parseUtcEpochMs(raw: unknown): number | null {
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!EXPLICIT_TZ_ISO_RE.test(trimmed)) {
      return null;
    }
    const normalized = trimmed.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const ms = Date.parse(normalized);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function validateTokenId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 128 || CONTROL_CHARS_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function normalizeSingleShift(
  input: ShiftWindowInput,
  indexLabel: string,
  policy: ResolvedShiftPolicy,
  violations: ShiftViolation[]
): NormalizedShiftWindow | null {
  if (!input || typeof input !== 'object') {
    violations.push({
      code: 'INVALID_SHIFT_INPUT',
      message: `Shift entry (${indexLabel}) must be an object.`,
    });
    return null;
  }

  const shiftId = validateTokenId(input.shiftId);
  const workerId = validateTokenId(input.workerId);
  const propertyId = validateTokenId(input.propertyId);

  if (!shiftId || !workerId || !propertyId) {
    violations.push({
      code: 'INVALID_SHIFT_INPUT',
      message: `Shift entry (${indexLabel}) requires non-empty shiftId, workerId, and propertyId.`,
    });
    return null;
  }

  const startMs = parseUtcEpochMs(input.startTime);
  const endMs = parseUtcEpochMs(input.endTime);

  if (startMs === null || endMs === null) {
    violations.push({
      code: 'INVALID_TIMESTAMP',
      workerId,
      shiftIds: [shiftId],
      message: `Shift "${shiftId}" has NaN, missing, or timezone-ambiguous timestamps (use epoch ms, Date, or ISO-8601 with explicit TZ).`,
    });
    return null;
  }

  if (endMs <= startMs) {
    violations.push({
      code: 'INVALID_SHIFT_RANGE',
      workerId,
      shiftIds: [shiftId],
      message: `Shift "${shiftId}" has an inverted or zero-length range (endTime must be strictly after startTime).`,
      details: { startMs, endMs },
    });
    return null;
  }

  const durationMs = endMs - startMs;
  if (durationMs > policy.maxSingleShiftMs) {
    violations.push({
      code: 'MAX_SHIFT_DURATION_EXCEEDED',
      workerId,
      shiftIds: [shiftId],
      message: `Shift "${shiftId}" duration (${(durationMs / MS_PER_HOUR).toFixed(2)}h) exceeds max single-shift limit (${policy.maxSingleShiftMs / MS_PER_HOUR}h).`,
      details: { durationMs, maxSingleShiftMs: policy.maxSingleShiftMs },
    });
    return null;
  }

  return {
    shiftId,
    workerId,
    propertyId,
    startMs,
    endMs,
    durationMs,
    istStartDate: epochMsToIstDateString(startMs),
    istEndDateInclusive: epochMsToIstDateString(endMs - 1),
  };
}

function computeRolling7DayPeakMs(shifts: readonly NormalizedShiftWindow[]): {
  peakMs: number;
  windowStartMs: number;
  windowEndMs: number;
  involvedShiftIds: string[];
} {
  if (shifts.length === 0) {
    return { peakMs: 0, windowStartMs: 0, windowEndMs: 0, involvedShiftIds: [] };
  }

  // Exact piecewise-linear supremum occurs at window end t = shift.endMs or t = shift.startMs + 7d.
  const criticalEndpoints = new Set<number>();
  for (const s of shifts) {
    criticalEndpoints.add(s.endMs);
    criticalEndpoints.add(s.startMs + ROLLING_WEEK_MS);
  }

  let peakMs = 0;
  let bestStart = 0;
  let bestEnd = 0;
  let bestIds: string[] = [];

  for (const windowEnd of criticalEndpoints) {
    const windowStart = windowEnd - ROLLING_WEEK_MS;
    let totalMs = 0;
    const ids: string[] = [];

    for (const s of shifts) {
      const overlapStart = Math.max(s.startMs, windowStart);
      const overlapEnd = Math.min(s.endMs, windowEnd);
      if (overlapEnd > overlapStart) {
        totalMs += overlapEnd - overlapStart;
        ids.push(s.shiftId);
      }
    }

    if (totalMs > peakMs) {
      peakMs = totalMs;
      bestStart = windowStart;
      bestEnd = windowEnd;
      bestIds = ids;
    }
  }

  return {
    peakMs,
    windowStartMs: bestStart,
    windowEndMs: bestEnd,
    involvedShiftIds: bestIds,
  };
}

function computeConsecutiveIstDays(shifts: readonly NormalizedShiftWindow[]): {
  workedDayIndices: number[];
  workedIstDates: string[];
  maxStreak: number;
  streaksExceeding: (
    limit: number
  ) => Array<{ length: number; startDate: string; endDate: string; shiftIds: string[] }>;
} {
  const dayToShiftIds = new Map<number, Set<string>>();

  for (const s of shifts) {
    const startDay = epochMsToIstDayIndex(s.startMs);
    // Half-open [startMs, endMs): ending right at 00:00:00 IST does NOT count the next day.
    const endDayInclusive = epochMsToIstDayIndex(s.endMs - 1);
    for (let d = startDay; d <= endDayInclusive; d += 1) {
      let set = dayToShiftIds.get(d);
      if (!set) {
        set = new Set<string>();
        dayToShiftIds.set(d, set);
      }
      set.add(s.shiftId);
    }
  }

  const workedDayIndices = [...dayToShiftIds.keys()].sort((a, b) => a - b);
  const workedIstDates = workedDayIndices.map(istDayIndexToDateString);

  let maxStreak = 0;
  const runs: Array<{ startIdx: number; endIdx: number; length: number }> = [];

  for (let i = 0; i < workedDayIndices.length; ) {
    let j = i;
    while (
      j + 1 < workedDayIndices.length &&
      workedDayIndices[j + 1] === workedDayIndices[j] + 1
    ) {
      j += 1;
    }
    const len = j - i + 1;
    if (len > maxStreak) maxStreak = len;
    runs.push({ startIdx: workedDayIndices[i], endIdx: workedDayIndices[j], length: len });
    i = j + 1;
  }

  return {
    workedDayIndices,
    workedIstDates,
    maxStreak,
    streaksExceeding(limit: number) {
      const out: Array<{
        length: number;
        startDate: string;
        endDate: string;
        shiftIds: string[];
      }> = [];
      for (const run of runs) {
        if (run.length > limit) {
          const ids = new Set<string>();
          for (let d = run.startIdx; d <= run.endIdx; d += 1) {
            const s = dayToShiftIds.get(d);
            if (s) {
              for (const id of s) ids.add(id);
            }
          }
          out.push({
            length: run.length,
            startDate: istDayIndexToDateString(run.startIdx),
            endDate: istDayIndexToDateString(run.endIdx),
            shiftIds: [...ids],
          });
        }
      }
      return out;
    },
  };
}

/**
 * Validates a full list of shifts for a single worker fail-closed.
 */
export function auditWorkerShiftSchedule(
  shifts: readonly ShiftWindowInput[],
  policyConfig: ShiftPolicyConfig = {}
): ShiftValidationResult {
  const policy = resolvePolicy(policyConfig);
  const violations: ShiftViolation[] = [];

  if (!Array.isArray(shifts)) {
    return {
      ok: false,
      violations: [
        { code: 'INVALID_SHIFT_INPUT', message: 'shifts must be an array.' },
      ],
      summary: {
        workerId: null,
        shiftCount: 0,
        maxRolling7DayHours: 0,
        maxConsecutiveIstDays: 0,
        workedIstDates: [],
      },
    };
  }

  const normalized: NormalizedShiftWindow[] = [];
  for (let i = 0; i < shifts.length; i += 1) {
    const item = normalizeSingleShift(shifts[i], `index:${i}`, policy, violations);
    if (item) normalized.push(item);
  }

  if (normalized.length === 0) {
    return {
      ok: violations.length === 0,
      violations,
      summary: {
        workerId: null,
        shiftCount: 0,
        maxRolling7DayHours: 0,
        maxConsecutiveIstDays: 0,
        workedIstDates: [],
      },
    };
  }

  const primaryWorkerId = normalized[0].workerId;
  for (const s of normalized) {
    if (s.workerId !== primaryWorkerId) {
      violations.push({
        code: 'INVALID_SHIFT_INPUT',
        workerId: s.workerId,
        shiftIds: [s.shiftId],
        message: `Mixed workerIds in single-worker audit: expected "${primaryWorkerId}", got "${s.workerId}".`,
      });
    }
  }

  const sorted = normalized.slice().sort((a, b) => {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    if (a.endMs !== b.endMs) return a.endMs - b.endMs;
    return a.shiftId.localeCompare(b.shiftId);
  });

  // 1. Exact interval overlap check + consecutive rest period & cross-property travel buffer
  for (let i = 0; i < sorted.length; i += 1) {
    const current = sorted[i];
    for (let j = i + 1; j < sorted.length; j += 1) {
      const next = sorted[j];
      if (next.startMs >= current.endMs) {
        break;
      }
      violations.push({
        code: 'SHIFT_OVERLAP',
        workerId: primaryWorkerId,
        shiftIds: [current.shiftId, next.shiftId],
        message: `Shift "${next.shiftId}" overlaps "${current.shiftId}".`,
        details: {
          overlapMs: Math.min(current.endMs, next.endMs) - Math.max(current.startMs, next.startMs),
        },
      });
    }

    if (i + 1 < sorted.length) {
      const next = sorted[i + 1];
      if (next.startMs >= current.endMs) {
        const gapMs = next.startMs - current.endMs;

        if (gapMs < policy.minRestMs) {
          violations.push({
            code: 'REST_PERIOD_VIOLATION',
            workerId: primaryWorkerId,
            shiftIds: [current.shiftId, next.shiftId],
            message: `Rest gap (${Math.floor(gapMs / MS_PER_MINUTE)} min) between "${current.shiftId}" and "${next.shiftId}" is below minimum ${policy.minRestMs / MS_PER_MINUTE} min.`,
            details: {
              gapMinutes: Math.floor(gapMs / MS_PER_MINUTE),
              requiredRestMinutes: policy.minRestMs / MS_PER_MINUTE,
            },
          });
        }

        if (
          current.propertyId !== next.propertyId &&
          gapMs < policy.crossPropertyTravelMs
        ) {
          violations.push({
            code: 'TRAVEL_BUFFER_VIOLATION',
            workerId: primaryWorkerId,
            shiftIds: [current.shiftId, next.shiftId],
            message: `Cross-property transition (${current.propertyId} -> ${next.propertyId}) gap (${Math.floor(gapMs / MS_PER_MINUTE)} min) is below travel buffer ${policy.crossPropertyTravelMs / MS_PER_MINUTE} min.`,
            details: {
              fromPropertyId: current.propertyId,
              toPropertyId: next.propertyId,
              gapMinutes: Math.floor(gapMs / MS_PER_MINUTE),
              requiredTravelMinutes: policy.crossPropertyTravelMs / MS_PER_MINUTE,
            },
          });
        }
      }
    }
  }

  // 2. Rolling 7-day weekly hours cap check (<= 48h default)
  const weeklyPeak = computeRolling7DayPeakMs(sorted);
  const maxRolling7DayHours = Number((weeklyPeak.peakMs / MS_PER_HOUR).toFixed(4));
  if (weeklyPeak.peakMs > policy.maxWeeklyMs) {
    violations.push({
      code: 'WEEKLY_HOURS_EXCEEDED',
      workerId: primaryWorkerId,
      shiftIds: weeklyPeak.involvedShiftIds,
      message: `Rolling 7-day total (${maxRolling7DayHours}h) exceeds maximum ${policy.maxWeeklyMs / MS_PER_HOUR}h.`,
      details: {
        rollingHours: maxRolling7DayHours,
        maxWeeklyHours: policy.maxWeeklyMs / MS_PER_HOUR,
        windowStartIst: epochMsToIstDateString(weeklyPeak.windowStartMs),
        windowEndIst: epochMsToIstDateString(weeklyPeak.windowEndMs),
      },
    });
  }

  // 3. Consecutive IST (+05:30) work-day cap (<= 6 days default)
  const streakInfo = computeConsecutiveIstDays(sorted);
  const badStreaks = streakInfo.streaksExceeding(policy.maxConsecutiveDays);
  for (const streak of badStreaks) {
    violations.push({
      code: 'CONSECUTIVE_DAYS_EXCEEDED',
      workerId: primaryWorkerId,
      shiftIds: streak.shiftIds,
      message: `Worker scheduled for ${streak.length} consecutive IST days (${streak.startDate}..${streak.endDate}), exceeding limit of ${policy.maxConsecutiveDays}.`,
      details: {
        consecutiveDays: streak.length,
        maxConsecutiveDays: policy.maxConsecutiveDays,
        startDateIst: streak.startDate,
        endDateIst: streak.endDate,
      },
    });
  }

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      workerId: primaryWorkerId,
      shiftCount: sorted.length,
      maxRolling7DayHours,
      maxConsecutiveIstDays: streakInfo.maxStreak,
      workedIstDates: streakInfo.workedIstDates,
    },
  };
}

/**
 * Validates adding a candidate shift to a worker's existing shifts (ignoring shifts
 * belonging to unrelated workers).
 */
export function validateWorkerShiftAssignment(
  candidateShift: ShiftWindowInput,
  existingShifts: readonly ShiftWindowInput[],
  policyConfig: ShiftPolicyConfig = {}
): ShiftValidationResult {
  const candidateWorkerId = validateTokenId(candidateShift?.workerId);
  const scopedExisting = candidateWorkerId
    ? existingShifts.filter((s) => validateTokenId(s?.workerId) === candidateWorkerId)
    : existingShifts;

  return auditWorkerShiftSchedule([...scopedExisting, candidateShift], policyConfig);
}

export function assertValidWorkerShiftSchedule(
  shifts: readonly ShiftWindowInput[],
  policyConfig: ShiftPolicyConfig = {}
): ShiftValidationResult {
  const res = auditWorkerShiftSchedule(shifts, policyConfig);
  if (!res.ok) {
    throw new ShiftOverlapValidationError(res.violations);
  }
  return res;
}
