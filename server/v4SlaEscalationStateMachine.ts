/**
 * AtithiOps V4 — Zero-Dependency Deterministic Hospitality SLA & Incident Escalation State Machine
 *
 * State Graph:
 *   PENDING -> WARN_15M -> ESCALATED_L1 -> ESCALATED_L2 -> BREACHED (terminal)
 *   [PENDING | WARN_15M | ESCALATED_L1 | ESCALATED_L2] -> SATISFIED (terminal)
 *
 * Guarantees:
 *   - Pure, zero-dependency, side-effect-free state transitions.
 *   - Strict terminal state immutability (`BREACHED` and `SATISFIED` cannot transition further).
 *   - Strict monotonic server clock enforcement (rejects backward clock jumps).
 *   - Deterministic threshold evaluation relative to `shiftStartMs` emitting structured
 *     actions (`NOTIFY_AGENCY`, `TRIGGER_STANDBY_DISPATCH`, `PAGE_ADMIN_COMMAND`).
 */

export type SlaEscalationState =
  | 'PENDING'
  | 'WARN_15M'
  | 'ESCALATED_L1'
  | 'ESCALATED_L2'
  | 'BREACHED'
  | 'SATISFIED';

export type SlaEscalationActionType =
  | 'NOTIFY_AGENCY'
  | 'TRIGGER_STANDBY_DISPATCH'
  | 'PAGE_ADMIN_COMMAND';

export type SlaErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_THRESHOLDS'
  | 'CLOCK_REGRESSION'
  | 'TERMINAL_STATE_IMMUTABLE'
  | 'INVALID_STATE_TRANSITION';

export interface SlaEscalationThresholds {
  /** Offset from `shiftStartMs` for `WARN_15M` (default: -15 minutes = -900_000 ms). */
  readonly warn15mOffsetMs: number;
  /** Offset from `shiftStartMs` for `ESCALATED_L1` (default: 0 ms at shift start). */
  readonly escalatedL1OffsetMs: number;
  /** Offset from `shiftStartMs` for `ESCALATED_L2` (default: +15 minutes = +900_000 ms). */
  readonly escalatedL2OffsetMs: number;
  /** Offset from `shiftStartMs` for `BREACHED` (default: +30 minutes = +1_800_000 ms). */
  readonly breachedOffsetMs: number;
}

export const DEFAULT_SLA_THRESHOLDS: SlaEscalationThresholds = Object.freeze({
  warn15mOffsetMs: -15 * 60_000,
  escalatedL1OffsetMs: 0,
  escalatedL2OffsetMs: 15 * 60_000,
  breachedOffsetMs: 30 * 60_000,
});

export const TERMINAL_SLA_STATES: ReadonlySet<SlaEscalationState> = new Set([
  'BREACHED',
  'SATISFIED',
]);

export const ALLOWED_TRANSITIONS: Readonly<
  Record<SlaEscalationState, readonly SlaEscalationState[]>
> = {
  PENDING: ['WARN_15M', 'SATISFIED'],
  WARN_15M: ['ESCALATED_L1', 'SATISFIED'],
  ESCALATED_L1: ['ESCALATED_L2', 'SATISFIED'],
  ESCALATED_L2: ['BREACHED', 'SATISFIED'],
  BREACHED: [],
  SATISFIED: [],
};

export interface SlaEscalationAction {
  readonly action: SlaEscalationActionType;
  readonly shiftId: string;
  readonly tenantId: string;
  readonly fromState: SlaEscalationState;
  readonly toState: SlaEscalationState;
  readonly triggeredAtMs: number;
  readonly shiftStartMs: number;
  readonly severity: 'WARN' | 'HIGH' | 'CRITICAL';
  readonly reason: string;
}

export interface SlaTrackerState {
  readonly shiftId: string;
  readonly tenantId: string;
  readonly state: SlaEscalationState;
  readonly shiftStartMs: number;
  readonly createdAtMs: number;
  readonly lastEvaluatedAtMs: number;
  readonly satisfiedAtMs: number | null;
  readonly breachedAtMs: number | null;
  readonly history: readonly {
    readonly fromState: SlaEscalationState;
    readonly toState: SlaEscalationState;
    readonly atMs: number;
  }[];
}

export type SlaTransitionResult =
  | {
      readonly ok: true;
      readonly tracker: SlaTrackerState;
      readonly transitioned: boolean;
      readonly actions: readonly SlaEscalationAction[];
    }
  | {
      readonly ok: false;
      readonly code: SlaErrorCode;
      readonly message: string;
      readonly tracker: SlaTrackerState;
    };

export interface CreateSlaTrackerInput {
  readonly shiftId: string;
  readonly tenantId: string;
  readonly shiftStartMs: number;
  readonly createdAtMs: number;
}

export function isTerminalSlaState(state: SlaEscalationState): boolean {
  return TERMINAL_SLA_STATES.has(state);
}

function isValidEpochMs(ms: unknown): ms is number {
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0;
}

export function validateSlaThresholds(thresholds: SlaEscalationThresholds): boolean {
  const { warn15mOffsetMs, escalatedL1OffsetMs, escalatedL2OffsetMs, breachedOffsetMs } =
    thresholds;
  if (
    !Number.isFinite(warn15mOffsetMs) ||
    !Number.isFinite(escalatedL1OffsetMs) ||
    !Number.isFinite(escalatedL2OffsetMs) ||
    !Number.isFinite(breachedOffsetMs)
  ) {
    return false;
  }
  return (
    warn15mOffsetMs < escalatedL1OffsetMs &&
    escalatedL1OffsetMs < escalatedL2OffsetMs &&
    escalatedL2OffsetMs < breachedOffsetMs
  );
}

/**
 * Creates a fresh SLA tracker starting in `PENDING`.
 * Pure constructor (validates IDs and timestamps; zero external clock reads).
 */
export function createSlaTracker(input: CreateSlaTrackerInput): SlaTrackerState {
  if (!input || typeof input !== 'object') {
    throw new Error('INVALID_INPUT: tracker input is required');
  }
  if (typeof input.shiftId !== 'string' || input.shiftId.trim().length === 0) {
    throw new Error('INVALID_INPUT: shiftId must be a non-empty string');
  }
  if (typeof input.tenantId !== 'string' || input.tenantId.trim().length === 0) {
    throw new Error('INVALID_INPUT: tenantId must be a non-empty string');
  }
  if (!isValidEpochMs(input.shiftStartMs) || !isValidEpochMs(input.createdAtMs)) {
    throw new Error('INVALID_TIMESTAMP: shiftStartMs and createdAtMs must be finite non-negative numbers');
  }

  return Object.freeze({
    shiftId: input.shiftId.trim(),
    tenantId: input.tenantId.trim(),
    state: 'PENDING' as const,
    shiftStartMs: input.shiftStartMs,
    createdAtMs: input.createdAtMs,
    lastEvaluatedAtMs: input.createdAtMs,
    satisfiedAtMs: null,
    breachedAtMs: null,
    history: Object.freeze([]),
  });
}

function actionForTransition(
  tracker: SlaTrackerState,
  fromState: SlaEscalationState,
  toState: SlaEscalationState,
  atMs: number
): SlaEscalationAction | null {
  switch (toState) {
    case 'WARN_15M':
      return Object.freeze({
        action: 'NOTIFY_AGENCY',
        shiftId: tracker.shiftId,
        tenantId: tracker.tenantId,
        fromState,
        toState,
        triggeredAtMs: atMs,
        shiftStartMs: tracker.shiftStartMs,
        severity: 'WARN',
        reason: 'T-15m shift coverage check unconfirmed; notifying agency dispatch desk',
      });
    case 'ESCALATED_L1':
      return Object.freeze({
        action: 'TRIGGER_STANDBY_DISPATCH',
        shiftId: tracker.shiftId,
        tenantId: tracker.tenantId,
        fromState,
        toState,
        triggeredAtMs: atMs,
        shiftStartMs: tracker.shiftStartMs,
        severity: 'HIGH',
        reason: 'Shift start reached without check-in; triggering standby replacement dispatch',
      });
    case 'ESCALATED_L2':
      return Object.freeze({
        action: 'PAGE_ADMIN_COMMAND',
        shiftId: tracker.shiftId,
        tenantId: tracker.tenantId,
        fromState,
        toState,
        triggeredAtMs: atMs,
        shiftStartMs: tracker.shiftStartMs,
        severity: 'HIGH',
        reason: 'Standby escalation window exceeded; paging hospitality admin command',
      });
    case 'BREACHED':
      return Object.freeze({
        action: 'PAGE_ADMIN_COMMAND',
        shiftId: tracker.shiftId,
        tenantId: tracker.tenantId,
        fromState,
        toState,
        triggeredAtMs: atMs,
        shiftStartMs: tracker.shiftStartMs,
        severity: 'CRITICAL',
        reason: 'SLA breached; shift remained unfilled past breach threshold',
      });
    case 'PENDING':
    case 'SATISFIED':
      return null;
  }
}

function applySingleHop(
  tracker: SlaTrackerState,
  nextState: SlaEscalationState,
  serverNowMs: number
): { nextTracker: SlaTrackerState; action: SlaEscalationAction | null } {
  const action = actionForTransition(tracker, tracker.state, nextState, serverNowMs);
  const nextTracker: SlaTrackerState = Object.freeze({
    ...tracker,
    state: nextState,
    lastEvaluatedAtMs: serverNowMs,
    satisfiedAtMs: nextState === 'SATISFIED' ? serverNowMs : tracker.satisfiedAtMs,
    breachedAtMs: nextState === 'BREACHED' ? serverNowMs : tracker.breachedAtMs,
    history: Object.freeze([
      ...tracker.history,
      Object.freeze({ fromState: tracker.state, toState: nextState, atMs: serverNowMs }),
    ]),
  });
  return { nextTracker, action };
}

/**
 * Computes the deterministic escalation tier expected at `serverNowMs` for `shiftStartMs`.
 */
export function computeThresholdState(
  shiftStartMs: number,
  serverNowMs: number,
  thresholds: SlaEscalationThresholds = DEFAULT_SLA_THRESHOLDS
): Exclude<SlaEscalationState, 'SATISFIED'> {
  if (serverNowMs >= shiftStartMs + thresholds.breachedOffsetMs) {
    return 'BREACHED';
  }
  if (serverNowMs >= shiftStartMs + thresholds.escalatedL2OffsetMs) {
    return 'ESCALATED_L2';
  }
  if (serverNowMs >= shiftStartMs + thresholds.escalatedL1OffsetMs) {
    return 'ESCALATED_L1';
  }
  if (serverNowMs >= shiftStartMs + thresholds.warn15mOffsetMs) {
    return 'WARN_15M';
  }
  return 'PENDING';
}

const ACTIVE_PROGRESSION: readonly Exclude<SlaEscalationState, 'SATISFIED'>[] = [
  'PENDING',
  'WARN_15M',
  'ESCALATED_L1',
  'ESCALATED_L2',
  'BREACHED',
];

/**
 * Performs an explicit single-hop transition (`PENDING -> WARN_15M -> ESCALATED_L1 -> ESCALATED_L2 -> BREACHED`,
 * or `<active> -> SATISFIED`). Rejects terminal mutations and clock regressions.
 */
export function transitionSlaState(
  tracker: SlaTrackerState,
  targetState: SlaEscalationState,
  serverNowMs: number
): SlaTransitionResult {
  if (isTerminalSlaState(tracker.state)) {
    return {
      ok: false,
      code: 'TERMINAL_STATE_IMMUTABLE',
      message: `Terminal SLA state "${tracker.state}" is immutable and cannot transition to "${targetState}"`,
      tracker,
    };
  }
  if (!isValidEpochMs(serverNowMs)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'serverNowMs must be a finite non-negative timestamp',
      tracker,
    };
  }
  if (serverNowMs < tracker.lastEvaluatedAtMs) {
    return {
      ok: false,
      code: 'CLOCK_REGRESSION',
      message: 'Monotonic clock violation: serverNowMs cannot precede lastEvaluatedAtMs',
      tracker,
    };
  }
  const allowed = ALLOWED_TRANSITIONS[tracker.state];
  if (!allowed.includes(targetState)) {
    return {
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
      message: `Transition from "${tracker.state}" to "${targetState}" is not permitted`,
      tracker,
    };
  }

  const { nextTracker, action } = applySingleHop(tracker, targetState, serverNowMs);
  return {
    ok: true,
    tracker: nextTracker,
    transitioned: true,
    actions: action ? Object.freeze([action]) : Object.freeze([]),
  };
}

/**
 * Marks any non-terminal SLA tracker as `SATISFIED` at `serverNowMs`.
 * Rejects calls on terminal `BREACHED` or `SATISFIED` trackers and backward clocks.
 */
export function satisfySla(
  tracker: SlaTrackerState,
  serverNowMs: number
): SlaTransitionResult {
  return transitionSlaState(tracker, 'SATISFIED', serverNowMs);
}

/**
 * Deterministically evaluates the server clock against `shiftStartMs` and advances
 * through crossed escalation thresholds sequentially (`PENDING -> WARN_15M -> ESCALATED_L1
 * -> ESCALATED_L2 -> BREACHED`), emitting all corresponding structured actions without
 * side effects.
 */
export function evaluateSlaClock(
  tracker: SlaTrackerState,
  serverNowMs: number,
  thresholds: SlaEscalationThresholds = DEFAULT_SLA_THRESHOLDS
): SlaTransitionResult {
  if (isTerminalSlaState(tracker.state)) {
    return {
      ok: false,
      code: 'TERMINAL_STATE_IMMUTABLE',
      message: `Terminal SLA state "${tracker.state}" is immutable`,
      tracker,
    };
  }
  if (!isValidEpochMs(serverNowMs)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'serverNowMs must be a finite non-negative timestamp',
      tracker,
    };
  }
  if (!validateSlaThresholds(thresholds)) {
    return {
      ok: false,
      code: 'INVALID_THRESHOLDS',
      message: 'SLA escalation thresholds must be strictly ascending finite offsets',
      tracker,
    };
  }
  if (serverNowMs < tracker.lastEvaluatedAtMs) {
    return {
      ok: false,
      code: 'CLOCK_REGRESSION',
      message: 'Monotonic clock violation: serverNowMs cannot precede lastEvaluatedAtMs',
      tracker,
    };
  }

  const desiredState = computeThresholdState(tracker.shiftStartMs, serverNowMs, thresholds);
  const currentIdx = ACTIVE_PROGRESSION.indexOf(
    tracker.state as Exclude<SlaEscalationState, 'SATISFIED'>
  );
  const desiredIdx = ACTIVE_PROGRESSION.indexOf(desiredState);

  if (desiredIdx <= currentIdx) {
    const refreshed: SlaTrackerState = Object.freeze({
      ...tracker,
      lastEvaluatedAtMs: serverNowMs,
    });
    return {
      ok: true,
      tracker: refreshed,
      transitioned: false,
      actions: Object.freeze([]),
    };
  }

  let working = tracker;
  const actions: SlaEscalationAction[] = [];

  for (let idx = currentIdx + 1; idx <= desiredIdx; idx += 1) {
    const stepTarget = ACTIVE_PROGRESSION[idx];
    const stepAtMs =
      stepTarget === 'WARN_15M'
        ? Math.max(working.lastEvaluatedAtMs, working.shiftStartMs + thresholds.warn15mOffsetMs)
        : stepTarget === 'ESCALATED_L1'
          ? Math.max(working.lastEvaluatedAtMs, working.shiftStartMs + thresholds.escalatedL1OffsetMs)
          : stepTarget === 'ESCALATED_L2'
            ? Math.max(
                working.lastEvaluatedAtMs,
                working.shiftStartMs + thresholds.escalatedL2OffsetMs
              )
            : Math.max(working.lastEvaluatedAtMs, working.shiftStartMs + thresholds.breachedOffsetMs);

    const effectiveStepMs = Math.min(serverNowMs, stepAtMs);
    const { nextTracker, action } = applySingleHop(working, stepTarget, effectiveStepMs);
    working = nextTracker;
    if (action) actions.push(action);
  }

  // Ensure monotonic clock watermark advances to serverNowMs
  if (working.lastEvaluatedAtMs !== serverNowMs && !isTerminalSlaState(working.state)) {
    working = Object.freeze({
      ...working,
      lastEvaluatedAtMs: serverNowMs,
    });
  }

  return {
    ok: true,
    tracker: working,
    transitioned: true,
    actions: Object.freeze(actions),
  };
}
