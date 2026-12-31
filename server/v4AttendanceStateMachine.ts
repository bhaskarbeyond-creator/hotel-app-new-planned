/**
 * AtithiOps V14.84 — Pack W39 Strict Shift Attendance Finite State Machine
 *
 * Enforces deterministic shift-attendance lifecycle transitions:
 *   - States: SCHEDULED, CHECKED_IN, VERIFIED, COMPLETED, SETTLED_PENDING_DBT, NO_SHOW, DISPUTED, REPLACED
 *   - Forward happy-path: SCHEDULED -> CHECKED_IN -> VERIFIED -> COMPLETED -> SETTLED_PENDING_DBT
 *   - Valid exception branches: NO_SHOW, DISPUTED, REPLACED
 *   - Strictly blocks backward transitions and double-settlement (409 INVALID_STATE_TRANSITION)
 *   - Strictly enforces 4-role enum (ADMIN, BUYER, AGENCY, WORKER) and zero worker fee (workerFeePaise === 0n)
 */

export const ATTENDANCE_STATES = [
  'SCHEDULED',
  'CHECKED_IN',
  'VERIFIED',
  'COMPLETED',
  'SETTLED_PENDING_DBT',
  'NO_SHOW',
  'DISPUTED',
  'REPLACED',
] as const;

export type AttendanceState = (typeof ATTENDANCE_STATES)[number];

export const ATTENDANCE_ACTOR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;

export type AttendanceActorRole = (typeof ATTENDANCE_ACTOR_ROLES)[number];

const VALID_STATE_SET: ReadonlySet<string> = new Set(ATTENDANCE_STATES);
const VALID_ROLE_SET: ReadonlySet<string> = new Set(ATTENDANCE_ACTOR_ROLES);

export const ALLOWED_ATTENDANCE_TRANSITIONS: Readonly<
  Record<AttendanceState, Readonly<Partial<Record<AttendanceState, readonly AttendanceActorRole[]>>>>
> = {
  SCHEDULED: {
    CHECKED_IN: ['WORKER', 'BUYER', 'AGENCY', 'ADMIN'],
    NO_SHOW: ['BUYER', 'AGENCY', 'ADMIN'],
    REPLACED: ['AGENCY', 'BUYER', 'ADMIN'],
  },
  CHECKED_IN: {
    VERIFIED: ['BUYER', 'AGENCY', 'ADMIN'],
    DISPUTED: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'],
    REPLACED: ['AGENCY', 'BUYER', 'ADMIN'],
  },
  VERIFIED: {
    COMPLETED: ['BUYER', 'AGENCY', 'ADMIN'],
    DISPUTED: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'],
  },
  COMPLETED: {
    SETTLED_PENDING_DBT: ['ADMIN'],
    DISPUTED: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'],
  },
  // Terminal settlement state: zero outgoing transitions (blocks backward jumps and double-settlement)
  SETTLED_PENDING_DBT: {},
  NO_SHOW: {
    REPLACED: ['AGENCY', 'BUYER', 'ADMIN'],
    DISPUTED: ['WORKER', 'AGENCY', 'BUYER', 'ADMIN'],
  },
  DISPUTED: {
    COMPLETED: ['ADMIN'],
    NO_SHOW: ['ADMIN'],
    SETTLED_PENDING_DBT: ['ADMIN'],
  },
  // Terminal replacement state
  REPLACED: {},
};

export interface TransitionAttendanceStateInput {
  from: AttendanceState;
  to: AttendanceState;
  actorRole: AttendanceActorRole | string;
  workerFeePaise?: bigint;
}

export type TransitionAttendanceStateResult =
  | {
      ok: true;
      status: 200;
      from: AttendanceState;
      to: AttendanceState;
      actorRole: AttendanceActorRole;
      workerFeePaise: 0n;
    }
  | {
      ok: false;
      status: 409 | 422 | 403;
      error: 'INVALID_STATE_TRANSITION' | 'WORKER_FEE_FORBIDDEN' | 'FORBIDDEN';
      message: string;
      from: string;
      to: string;
    };

/**
 * Pure finite-state transition verifier for shift attendance.
 */
export function transitionAttendanceState(
  input: TransitionAttendanceStateInput
): TransitionAttendanceStateResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      status: 409,
      error: 'INVALID_STATE_TRANSITION',
      message: 'Attendance transition input object is required.',
      from: '',
      to: '',
    };
  }

  const fee = input.workerFeePaise === undefined ? 0n : input.workerFeePaise;
  if (typeof fee !== 'bigint' || fee !== 0n) {
    return {
      ok: false,
      status: 422,
      error: 'WORKER_FEE_FORBIDDEN',
      message: 'Zero worker fee invariant violated: workerFeePaise must equal 0n.',
      from: String(input.from ?? ''),
      to: String(input.to ?? ''),
    };
  }

  const roleRaw = typeof input.actorRole === 'string' ? input.actorRole.trim() : '';
  if (!VALID_ROLE_SET.has(roleRaw)) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: 'Actor role must be one of ADMIN, BUYER, AGENCY, or WORKER.',
      from: String(input.from ?? ''),
      to: String(input.to ?? ''),
    };
  }
  const actorRole = roleRaw as AttendanceActorRole;

  const fromStr = typeof input.from === 'string' ? input.from.trim() : '';
  const toStr = typeof input.to === 'string' ? input.to.trim() : '';

  if (!VALID_STATE_SET.has(fromStr) || !VALID_STATE_SET.has(toStr)) {
    return {
      ok: false,
      status: 409,
      error: 'INVALID_STATE_TRANSITION',
      message: `Unknown attendance state transition '${fromStr}' -> '${toStr}'.`,
      from: fromStr,
      to: toStr,
    };
  }

  const from = fromStr as AttendanceState;
  const to = toStr as AttendanceState;
  const allowedTargets = ALLOWED_ATTENDANCE_TRANSITIONS[from];
  const allowedRoles = allowedTargets[to];

  if (!allowedRoles) {
    return {
      ok: false,
      status: 409,
      error: 'INVALID_STATE_TRANSITION',
      message: `Transition '${from}' -> '${to}' is not permitted.`,
      from,
      to,
    };
  }

  if (!allowedRoles.includes(actorRole)) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: `Role '${actorRole}' is not permitted to transition attendance '${from}' -> '${to}'.`,
      from,
      to,
    };
  }

  return {
    ok: true,
    status: 200,
    from,
    to,
    actorRole,
    workerFeePaise: 0n,
  };
}
