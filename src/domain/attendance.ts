/**
 * AtithiOps V13.0 — Hardened Attendance & Replacement State Machine
 * Fixes V12.2 defects:
 * 1. Blocks CHECKED_IN -> REPLACED (worked minutes must never be overwritten; add a linked replacement row).
 * 2. Blocks DISPUTED -> SETTLED shortcut (must resolve via independent reviewer to VERIFIED first).
 * 3. Enforces timezone-qualified ISO timestamps and scheduled event window bounds.
 */

export type ShiftAssignmentStatus =
  | 'INVITED'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'CHECKED_IN'
  | 'CHECKED_OUT'
  | 'VERIFIED'
  | 'SETTLED'
  | 'NO_SHOW'
  | 'REPLACED'
  | 'DISPUTED'
  | 'RESOLVED_BY_REVIEWER';

const ALLOWED_TRANSITIONS: Record<ShiftAssignmentStatus, ShiftAssignmentStatus[]> = {
  INVITED: ['ACCEPTED', 'DECLINED', 'REPLACED'],
  ACCEPTED: ['CHECKED_IN', 'NO_SHOW', 'REPLACED', 'DECLINED'],
  DECLINED: [],
  // V13.0: Once checked in, worker cannot be silently REPLACED (preserves partial/waiting pay!).
  CHECKED_IN: ['CHECKED_OUT', 'DISPUTED'],
  CHECKED_OUT: ['VERIFIED', 'DISPUTED'],
  VERIFIED: ['SETTLED', 'DISPUTED'],
  SETTLED: [],
  NO_SHOW: ['REPLACED'],
  REPLACED: [],
  // V13.0: Disputes cannot jump directly to SETTLED — require independent review record first.
  DISPUTED: ['RESOLVED_BY_REVIEWER'],
  RESOLVED_BY_REVIEWER: ['VERIFIED'],
};

export interface TransitionResult {
  ok: boolean;
  nextStatus: ShiftAssignmentStatus;
  error?: string;
}

export function transitionShiftStatus(
  current: ShiftAssignmentStatus,
  target: ShiftAssignmentStatus,
  meta?: { independentReviewerId?: string; submitterId?: string }
): TransitionResult {
  if (current === target) {
    return {
      ok: false,
      nextStatus: current,
      error: `Duplicate transition blocked: assignment is already in ${current}.`,
    };
  }
  const allowed = ALLOWED_TRANSITIONS[current];
  if (!allowed.includes(target)) {
    return {
      ok: false,
      nextStatus: current,
      error: `Illegal state jump rejected: cannot move from ${current} to ${target}.`,
    };
  }
  if (target === 'VERIFIED' || target === 'RESOLVED_BY_REVIEWER') {
    if (!meta?.independentReviewerId || !meta?.submitterId) {
      return {
        ok: false,
        nextStatus: current,
        error: `Fail-closed: ${target} requires both independentReviewerId and submitterId.`,
      };
    }
    if (meta.independentReviewerId === meta.submitterId) {
      return {
        ok: false,
        nextStatus: current,
        error: 'Self-verification blocked: reviewer must differ from the clock submitter.',
      };
    }
  }
  return { ok: true, nextStatus: target };
}

/** Valid real-world ISO-8601 TZ offset: Z or -12:00..+14:00 with minute in {00, 15, 30, 45} */
export function hasValidTzOffset(iso: string): boolean {
  if (/Z$/i.test(iso)) return true;
  const match = iso.match(/([+-])(\d{2}):(\d{2})$/);
  if (!match) return false;
  const sign = match[1];
  const hh = Number(match[2]);
  const mm = Number(match[3]);
  if (![0, 15, 30, 45].includes(mm)) return false;
  if (sign === '+') return hh >= 0 && (hh < 14 || (hh === 14 && mm === 0));
  return hh >= 0 && (hh < 12 || (hh === 12 && mm === 0));
}

export function validateClockTimestamps(
  checkInIso: string,
  checkOutIso: string,
  windowBounds?: {
    scheduledStartIso: string;
    scheduledEndIso: string;
    graceMinutes?: number;
    verifiedAtIso?: string;
    verificationGraceHours?: number; // Default 48h for next-morning wedding sign-off
  }
): {
  valid: boolean;
  durationMinutes: number;
  error?: string;
} {
  if (!hasValidTzOffset(checkInIso) || !hasValidTzOffset(checkOutIso)) {
    return {
      valid: false,
      durationMinutes: 0,
      error: 'Timestamps must include a valid timezone offset (e.g., +05:30 or Z).',
    };
  }
  const inTime = Date.parse(checkInIso);
  const outTime = Date.parse(checkOutIso);
  if (Number.isNaN(inTime) || Number.isNaN(outTime)) {
    return { valid: false, durationMinutes: 0, error: 'Invalid ISO-8601 timestamp format.' };
  }
  if (outTime <= inTime) {
    return {
      valid: false,
      durationMinutes: 0,
      error: 'Clock-out timestamp must be strictly after clock-in timestamp.',
    };
  }
  const durationMinutes = Math.round((outTime - inTime) / 60000);
  if (durationMinutes > 18 * 60) {
    return {
      valid: false,
      durationMinutes,
      error: 'Shift duration exceeds 18-hour safety threshold — flagged for manual review.',
    };
  }
  if (windowBounds) {
    const graceMs = (windowBounds.graceMinutes ?? 180) * 60_000;
    const schedStart = Date.parse(windowBounds.scheduledStartIso);
    const schedEnd = Date.parse(windowBounds.scheduledEndIso);
    if (!Number.isNaN(schedStart) && inTime < schedStart - graceMs) {
      return {
        valid: false,
        durationMinutes,
        error: 'Check-in precedes scheduled window beyond allowed grace period.',
      };
    }
    if (!Number.isNaN(schedEnd) && outTime > schedEnd + graceMs) {
      return {
        valid: false,
        durationMinutes,
        error: 'Check-out exceeds scheduled window beyond allowed grace period.',
      };
    }
    if (windowBounds.verifiedAtIso) {
      if (!hasValidTzOffset(windowBounds.verifiedAtIso)) {
        return {
          valid: false,
          durationMinutes,
          error: 'Verification timestamp must include a valid timezone offset.',
        };
      }
      const verTime = Date.parse(windowBounds.verifiedAtIso);
      const maxVerMs = (windowBounds.verificationGraceHours ?? 48) * 3_600_000;
      if (Number.isNaN(verTime) || verTime <= outTime) {
        return {
          valid: false,
          durationMinutes,
          error: 'Manager verification timestamp must be strictly after clock-out.',
        };
      }
      if (!Number.isNaN(schedEnd) && verTime > schedEnd + maxVerMs) {
        return {
          valid: false,
          durationMinutes,
          error: `Manager verification exceeds ${windowBounds.verificationGraceHours ?? 48}-hour post-event sign-off window.`,
        };
      }
    }
  }
  return { valid: true, durationMinutes };
}

export function workerSoftwareFeePaise(): 0 {
  return 0;
}
