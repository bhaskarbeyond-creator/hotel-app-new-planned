/**
 * AtithiOps V12.2 — Attendance & Shift Assignment State Machine
 * Prevents invalid jumps, duplicate check-ins, inverted timestamps, and worker fees.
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
  | 'DISPUTED';

const ALLOWED_TRANSITIONS: Record<ShiftAssignmentStatus, ShiftAssignmentStatus[]> = {
  INVITED: ['ACCEPTED', 'DECLINED', 'REPLACED'],
  ACCEPTED: ['CHECKED_IN', 'NO_SHOW', 'REPLACED', 'DECLINED'],
  DECLINED: [],
  CHECKED_IN: ['CHECKED_OUT', 'DISPUTED', 'REPLACED'],
  CHECKED_OUT: ['VERIFIED', 'DISPUTED'],
  VERIFIED: ['SETTLED', 'DISPUTED'],
  SETTLED: [],
  NO_SHOW: ['REPLACED'],
  REPLACED: [],
  DISPUTED: ['VERIFIED', 'SETTLED'],
};

export interface TransitionResult {
  ok: boolean;
  nextStatus: ShiftAssignmentStatus;
  error?: string;
}

export function transitionShiftStatus(
  current: ShiftAssignmentStatus,
  target: ShiftAssignmentStatus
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
  return { ok: true, nextStatus: target };
}

export function validateClockTimestamps(checkInIso: string, checkOutIso: string): {
  valid: boolean;
  durationMinutes: number;
  error?: string;
} {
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
  return { valid: true, durationMinutes };
}

export function workerSoftwareFeePaise(): 0 {
  // Hard product mandate: ₹0 software fee is ever charged to a worker.
  return 0;
}
