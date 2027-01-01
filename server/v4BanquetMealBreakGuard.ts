import crypto from 'node:crypto';

/**
 * AtithiOps V4 Banquet Rest-Break, Fatigue & Safe-Transport Compliance Guard
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Strictly 4 actor roles (`ADMIN | BUYER | AGENCY | WORKER`).
 *   - Zero raw DOB, Aadhaar, PAN, or secret literals in errors or returned findings.
 *   - Night-shift evaluation uses deterministic IST (UTC+05:30) 22:00-06:00 boundaries.
 *   - Explicitly flags that State Shops & Establishments Act specifics require local legal sign-off.
 */

export type SystemActorRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type FatigueComplianceVerdict = 'COMPLIANT' | 'WARNING' | 'BLOCKED';

export type FatigueViolationCode =
  | 'CONTINUOUS_WORK_WITHOUT_BREAK_EXCEEDED'
  | 'SPREAD_OVER_EXCEEDED'
  | 'TURNAROUND_REST_INSUFFICIENT'
  | 'NIGHT_SHIFT_SAFE_TRANSPORT_UNATTESTED'
  | 'NIGHT_SHIFT_SUPERVISOR_REQUIRED'
  | 'MINOR_NIGHT_SHIFT_PROHIBITED'
  | 'MINOR_OVERTIME_PROHIBITED';

export type FatigueWarningCode =
  | 'APPROACHING_SPREAD_OVER_LIMIT'
  | 'TIGHT_TURNAROUND_REST_WINDOW'
  | 'OVERTIME_DAILY_9H_THRESHOLD';

export type MealBreakGuardErrorCode =
  | 'UNAUTHORIZED_ACTOR_ROLE'
  | 'INVALID_WORKER_REF_ID'
  | 'INVALID_SHIFT_TIMESTAMP'
  | 'INVALID_SHIFT_RANGE'
  | 'INVALID_STATE_CODE'
  | 'INVALID_BREAK_WINDOW'
  | 'OVERLAPPING_SHIFT_CONFLICT'
  | 'INVALID_DOB_CALENDAR_DATE';

export class BanquetMealBreakGuardError extends Error {
  readonly code: MealBreakGuardErrorCode;

  constructor(code: MealBreakGuardErrorCode, message: string) {
    super(message);
    this.name = 'BanquetMealBreakGuardError';
    this.code = code;
  }
}

export const SYSTEM_ACTOR_ROLES: readonly SystemActorRole[] = Object.freeze([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

export const MAX_CONTINUOUS_WORK_MIN = 300; // 5 hours
export const MIN_MANDATORY_BREAK_MIN = 30; // 30 minutes
export const MAX_SPREAD_OVER_MIN = 630; // 10.5 hours
export const MIN_TURNAROUND_REST_MIN = 660; // 11 hours
export const MINOR_MAX_DAILY_WORK_MIN = 480; // 8 hours

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const IST_OFFSET_MS = 330 * MS_PER_MINUTE; // UTC+05:30

const UTC_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const CONTROL_OR_DELIMITER_RE = /[|\u0000-\u001F\u007F]/;
const STATE_CODE_RE = /^[A-Z0-9-]{1,12}$/;

export const STATE_LEGAL_SIGN_OFF_NOTICE =
  'State Shops & Establishments Act specifics (spread-over limits, night-shift exemptions, and young-person restrictions) require local legal sign-off prior to state-wide production rollout.';

export interface ShiftBreakWindow {
  readonly startUtcIso: string;
  readonly endUtcIso: string;
  readonly unpaid?: boolean;
}

export interface BanquetShiftComplianceInput {
  readonly workerRefId: string;
  readonly requestedByRole?: SystemActorRole;
  readonly stateCode: string;
  readonly dobIso: string;
  readonly shiftStartUtcIso: string;
  readonly shiftEndUtcIso: string;
  readonly breaks: readonly ShiftBreakWindow[];
  readonly previousShiftEndUtcIso?: string | null;
  readonly safeTransportAttested?: boolean;
  readonly supervisorOnSite?: boolean;
  readonly overtimeRequested?: boolean;
}

export interface BanquetShiftComplianceResult {
  readonly workerRefId: string;
  readonly stateCode: string;
  readonly verdict: FatigueComplianceVerdict;
  readonly compliantForAssignment: boolean;
  readonly isMinorUnder18: boolean;
  readonly spreadOverMinutes: number;
  readonly qualifyingBreakMinutes: number;
  readonly totalBreakMinutes: number;
  readonly netWorkMinutes: number;
  readonly maxContinuousWorkMinutes: number;
  readonly turnaroundRestMinutes: number | null;
  readonly touchesNightWindowIst: boolean;
  readonly nightOverlapMinutes: number;
  readonly safeTransportAttested: boolean;
  readonly supervisorOnSite: boolean;
  readonly violationCodes: readonly FatigueViolationCode[];
  readonly warningCodes: readonly FatigueWarningCode[];
  readonly stateLegalSignOffRequired: true;
  readonly legalJurisdictionNotice: string;
  readonly complianceReceiptSha256: string;
}

interface ParsedCalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

function parseStrictCalendarDate(
  raw: unknown,
  errorCode: MealBreakGuardErrorCode,
  label: string
): ParsedCalendarDate {
  if (typeof raw !== 'string') {
    throw new BanquetMealBreakGuardError(
      errorCode,
      `Invalid calendar date format for ${label}.`
    );
  }
  const trimmed = raw.trim();
  const match = CALENDAR_DATE_REGEX.exec(trimmed);
  if (!match) {
    throw new BanquetMealBreakGuardError(
      errorCode,
      `Invalid calendar date format for ${label}.`
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new BanquetMealBreakGuardError(
      errorCode,
      `Invalid calendar date for ${label}.`
    );
  }
  return { year, month, day };
}

function parseStrictUtcIso(
  raw: unknown,
  errorCode: MealBreakGuardErrorCode,
  label: string
): { ms: number; iso: string } {
  if (typeof raw !== 'string') {
    throw new BanquetMealBreakGuardError(
      errorCode,
      `Invalid UTC ISO timestamp for ${label}.`
    );
  }
  const trimmed = raw.trim();
  if (!UTC_ISO_REGEX.test(trimmed)) {
    throw new BanquetMealBreakGuardError(
      errorCode,
      `Invalid UTC ISO timestamp for ${label}.`
    );
  }
  parseStrictCalendarDate(trimmed.slice(0, 10), errorCode, label);
  // Clock-range check before Date.parse, which would otherwise roll T24:00:00Z into the next day.
  const hour = Number(trimmed.slice(11, 13));
  const minute = Number(trimmed.slice(14, 16));
  const second = Number(trimmed.slice(17, 19));
  if (hour > 23 || minute > 59 || second > 59) {
    throw new BanquetMealBreakGuardError(
      errorCode,
      `Invalid UTC ISO timestamp for ${label}.`
    );
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new BanquetMealBreakGuardError(
      errorCode,
      `Invalid UTC ISO timestamp for ${label}.`
    );
  }
  return { ms, iso: new Date(ms).toISOString() };
}

function istCalendarDateFromUtcMs(utcMs: number): ParsedCalendarDate {
  const ist = new Date(utcMs + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth() + 1,
    day: ist.getUTCDate(),
  };
}

function isAtLeast18YearsOld(
  dob: ParsedCalendarDate,
  asOf: ParsedCalendarDate
): boolean {
  const yearDiff = asOf.year - dob.year;
  if (yearDiff > 18) return true;
  if (yearDiff < 18) return false;
  if (asOf.month > dob.month) return true;
  if (asOf.month < dob.month) return false;
  return asOf.day >= dob.day;
}

function computeNightWindowOverlapMs(
  shiftStartUtcMs: number,
  shiftEndUtcMs: number
): number {
  const startIstMs = shiftStartUtcMs + IST_OFFSET_MS;
  const endIstMs = shiftEndUtcMs + IST_OFFSET_MS;
  const firstDay = Math.floor(startIstMs / MS_PER_DAY);
  const lastDay = Math.floor((endIstMs - 1) / MS_PER_DAY);

  let overlapMs = 0;
  for (let day = firstDay; day <= lastDay; day += 1) {
    const dayStartMs = day * MS_PER_DAY;
    // Early morning night window: 00:00 - 06:00 IST
    const morningStart = dayStartMs;
    const morningEnd = dayStartMs + 6 * MS_PER_HOUR;
    const mOverlapStart = Math.max(startIstMs, morningStart);
    const mOverlapEnd = Math.min(endIstMs, morningEnd);
    if (mOverlapStart < mOverlapEnd) {
      overlapMs += mOverlapEnd - mOverlapStart;
    }

    // Late night window: 22:00 - 24:00 IST
    const eveningStart = dayStartMs + 22 * MS_PER_HOUR;
    const eveningEnd = dayStartMs + 24 * MS_PER_HOUR;
    const eOverlapStart = Math.max(startIstMs, eveningStart);
    const eOverlapEnd = Math.min(endIstMs, eveningEnd);
    if (eOverlapStart < eOverlapEnd) {
      overlapMs += eOverlapEnd - eOverlapStart;
    }
  }
  return overlapMs;
}

export function evaluateBanquetMealBreakCompliance(
  input: BanquetShiftComplianceInput
): BanquetShiftComplianceResult {
  if (
    input.requestedByRole !== undefined &&
    !SYSTEM_ACTOR_ROLES.includes(input.requestedByRole)
  ) {
    throw new BanquetMealBreakGuardError(
      'UNAUTHORIZED_ACTOR_ROLE',
      'Actor role is outside allowed roles (ADMIN | BUYER | AGENCY | WORKER).'
    );
  }

  if (
    typeof input.workerRefId !== 'string' ||
    input.workerRefId.trim().length === 0
  ) {
    throw new BanquetMealBreakGuardError(
      'INVALID_WORKER_REF_ID',
      'Missing or empty workerRefId.'
    );
  }
  const workerRefId = input.workerRefId.trim();
  // The receipt is a '|'-joined canonical line: delimiters or control characters would let two
  // different inputs produce the same receipt.
  if (CONTROL_OR_DELIMITER_RE.test(workerRefId)) {
    throw new BanquetMealBreakGuardError(
      'INVALID_WORKER_REF_ID',
      'workerRefId contains disallowed delimiter or control characters.'
    );
  }
  const stateCode =
    typeof input.stateCode === 'string' && input.stateCode.trim().length > 0
      ? input.stateCode.trim().toUpperCase()
      : 'UNSPECIFIED';
  if (!STATE_CODE_RE.test(stateCode)) {
    throw new BanquetMealBreakGuardError(
      'INVALID_STATE_CODE',
      'stateCode must be 1..12 characters of A-Z, 0-9 or hyphen.'
    );
  }

  const shiftStart = parseStrictUtcIso(
    input.shiftStartUtcIso,
    'INVALID_SHIFT_TIMESTAMP',
    'shiftStartUtcIso'
  );
  const shiftEnd = parseStrictUtcIso(
    input.shiftEndUtcIso,
    'INVALID_SHIFT_TIMESTAMP',
    'shiftEndUtcIso'
  );
  if (shiftEnd.ms <= shiftStart.ms) {
    throw new BanquetMealBreakGuardError(
      'INVALID_SHIFT_RANGE',
      'shiftEndUtcIso must be strictly after shiftStartUtcIso.'
    );
  }

  // Strict DOB parse without exposing raw DOB in error messages or receipt output.
  const dob = parseStrictCalendarDate(
    input.dobIso,
    'INVALID_DOB_CALENDAR_DATE',
    'worker_dob'
  );
  const shiftStartIstDate = istCalendarDateFromUtcMs(shiftStart.ms);
  const isMinorUnder18 = !isAtLeast18YearsOld(dob, shiftStartIstDate);

  let turnaroundRestMinutes: number | null = null;
  if (
    input.previousShiftEndUtcIso !== undefined &&
    input.previousShiftEndUtcIso !== null
  ) {
    const prevEnd = parseStrictUtcIso(
      input.previousShiftEndUtcIso,
      'INVALID_SHIFT_TIMESTAMP',
      'previousShiftEndUtcIso'
    );
    if (prevEnd.ms > shiftStart.ms) {
      throw new BanquetMealBreakGuardError(
        'OVERLAPPING_SHIFT_CONFLICT',
        'Shift start precedes previous shift end (overlapping shifts).'
      );
    }
    turnaroundRestMinutes = Math.floor(
      (shiftStart.ms - prevEnd.ms) / MS_PER_MINUTE
    );
  }

  const parsedBreaks = (input.breaks ?? []).map((brk, idx) => {
    const bStart = parseStrictUtcIso(
      brk.startUtcIso,
      'INVALID_BREAK_WINDOW',
      `breaks[${idx}].startUtcIso`
    );
    const bEnd = parseStrictUtcIso(
      brk.endUtcIso,
      'INVALID_BREAK_WINDOW',
      `breaks[${idx}].endUtcIso`
    );
    if (bEnd.ms <= bStart.ms) {
      throw new BanquetMealBreakGuardError(
        'INVALID_BREAK_WINDOW',
        `Break ${idx} endUtcIso must be after startUtcIso.`
      );
    }
    if (bStart.ms < shiftStart.ms || bEnd.ms > shiftEnd.ms) {
      throw new BanquetMealBreakGuardError(
        'INVALID_BREAK_WINDOW',
        `Break ${idx} must fall completely inside the shift window.`
      );
    }
    return { startMs: bStart.ms, endMs: bEnd.ms };
  });

  parsedBreaks.sort((a, b) => a.startMs - b.startMs);
  for (let i = 1; i < parsedBreaks.length; i += 1) {
    if (parsedBreaks[i].startMs < parsedBreaks[i - 1].endMs) {
      throw new BanquetMealBreakGuardError(
        'INVALID_BREAK_WINDOW',
        'Break windows cannot overlap.'
      );
    }
  }

  let totalBreakMs = 0;
  let qualifyingBreakMs = 0;
  let maxContinuousWorkMs = 0;
  let segmentStartMs = shiftStart.ms;

  for (const brk of parsedBreaks) {
    const durationMs = brk.endMs - brk.startMs;
    totalBreakMs += durationMs;
    if (durationMs >= MIN_MANDATORY_BREAK_MIN * MS_PER_MINUTE) {
      qualifyingBreakMs += durationMs;
      const workedBeforeBreakMs = brk.startMs - segmentStartMs;
      if (workedBeforeBreakMs > maxContinuousWorkMs) {
        maxContinuousWorkMs = workedBeforeBreakMs;
      }
      segmentStartMs = brk.endMs;
    }
  }

  const finalSegmentMs = shiftEnd.ms - segmentStartMs;
  if (finalSegmentMs > maxContinuousWorkMs) {
    maxContinuousWorkMs = finalSegmentMs;
  }

  const spreadOverMs = shiftEnd.ms - shiftStart.ms;
  const spreadOverMinutes = Math.ceil(spreadOverMs / MS_PER_MINUTE);
  const totalBreakMinutes = Math.floor(totalBreakMs / MS_PER_MINUTE);
  const qualifyingBreakMinutes = Math.floor(qualifyingBreakMs / MS_PER_MINUTE);
  const netWorkMinutes = Math.max(0, spreadOverMinutes - totalBreakMinutes);
  const maxContinuousWorkMinutes = Math.ceil(
    maxContinuousWorkMs / MS_PER_MINUTE
  );

  const nightOverlapMs = computeNightWindowOverlapMs(
    shiftStart.ms,
    shiftEnd.ms
  );
  const touchesNightWindowIst = nightOverlapMs > 0;
  const nightOverlapMinutes = Math.ceil(nightOverlapMs / MS_PER_MINUTE);
  const safeTransportAttested = input.safeTransportAttested === true;
  const supervisorOnSite = input.supervisorOnSite === true;

  const violationCodes: FatigueViolationCode[] = [];
  const warningCodes: FatigueWarningCode[] = [];

  if (maxContinuousWorkMinutes > MAX_CONTINUOUS_WORK_MIN) {
    violationCodes.push('CONTINUOUS_WORK_WITHOUT_BREAK_EXCEEDED');
  }
  if (spreadOverMinutes > MAX_SPREAD_OVER_MIN) {
    violationCodes.push('SPREAD_OVER_EXCEEDED');
  }
  if (
    turnaroundRestMinutes !== null &&
    turnaroundRestMinutes < MIN_TURNAROUND_REST_MIN
  ) {
    violationCodes.push('TURNAROUND_REST_INSUFFICIENT');
  }

  if (touchesNightWindowIst) {
    if (!safeTransportAttested) {
      violationCodes.push('NIGHT_SHIFT_SAFE_TRANSPORT_UNATTESTED');
    }
    if (!supervisorOnSite) {
      violationCodes.push('NIGHT_SHIFT_SUPERVISOR_REQUIRED');
    }
    if (isMinorUnder18) {
      violationCodes.push('MINOR_NIGHT_SHIFT_PROHIBITED');
    }
  }

  if (
    isMinorUnder18 &&
    (netWorkMinutes > MINOR_MAX_DAILY_WORK_MIN ||
      input.overtimeRequested === true)
  ) {
    violationCodes.push('MINOR_OVERTIME_PROHIBITED');
  }

  if (spreadOverMinutes > 570 && spreadOverMinutes <= MAX_SPREAD_OVER_MIN) {
    warningCodes.push('APPROACHING_SPREAD_OVER_LIMIT');
  }
  if (
    turnaroundRestMinutes !== null &&
    turnaroundRestMinutes >= MIN_TURNAROUND_REST_MIN &&
    turnaroundRestMinutes < 720
  ) {
    warningCodes.push('TIGHT_TURNAROUND_REST_WINDOW');
  }
  if (!isMinorUnder18 && netWorkMinutes > 540) {
    warningCodes.push('OVERTIME_DAILY_9H_THRESHOLD');
  }

  violationCodes.sort();
  warningCodes.sort();

  const verdict: FatigueComplianceVerdict =
    violationCodes.length > 0
      ? 'BLOCKED'
      : warningCodes.length > 0
        ? 'WARNING'
        : 'COMPLIANT';

  const canonical = [
    workerRefId,
    stateCode,
    shiftStart.iso,
    shiftEnd.iso,
    verdict,
    String(isMinorUnder18),
    String(spreadOverMinutes),
    String(qualifyingBreakMinutes),
    String(netWorkMinutes),
    String(maxContinuousWorkMinutes),
    turnaroundRestMinutes === null ? 'NONE' : String(turnaroundRestMinutes),
    String(touchesNightWindowIst),
    String(nightOverlapMinutes),
    String(safeTransportAttested),
    String(supervisorOnSite),
    violationCodes.join(','),
    warningCodes.join(','),
  ].join('|');

  const complianceReceiptSha256 = crypto
    .createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return Object.freeze({
    workerRefId,
    stateCode,
    verdict,
    compliantForAssignment: verdict !== 'BLOCKED',
    isMinorUnder18,
    spreadOverMinutes,
    qualifyingBreakMinutes,
    totalBreakMinutes,
    netWorkMinutes,
    maxContinuousWorkMinutes,
    turnaroundRestMinutes,
    touchesNightWindowIst,
    nightOverlapMinutes,
    safeTransportAttested,
    supervisorOnSite,
    violationCodes: Object.freeze(violationCodes),
    warningCodes: Object.freeze(warningCodes),
    stateLegalSignOffRequired: true,
    legalJurisdictionNotice: STATE_LEGAL_SIGN_OFF_NOTICE,
    complianceReceiptSha256,
  });
}
