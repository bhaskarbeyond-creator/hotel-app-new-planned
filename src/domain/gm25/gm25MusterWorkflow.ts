/**
 * AtithiOps V4 — GM25 Dual-Control Digital Muster Workflow State Machine
 *
 * Pure, immutable domain state machine (zero CSS, zero fabricated timestamps):
 *   - Strict state transitions: DRAFT -> SUBMITTED -> EXCEPTION_REVIEW -> APPROVED -> LOCKED
 *   - Maker != Checker enforcement on approval (`makerUserId !== checkerUserId`)
 *   - Exact headcount conservation: `active === checkedIn + replaced` (and `scheduled === active + noShow`)
 *   - Immutable ₹0 worker fee invariant (`workerFeePaise === 0n` forever)
 *   - Frozen immutable audit events emitted on every state transition (`Object.freeze`)
 */

export const MUSTER_WORKER_FEE_PAISE = 0n as const;

export type MusterWorkflowStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'EXCEPTION_REVIEW'
  | 'APPROVED'
  | 'LOCKED';

export type MusterWorkflowErrorCode =
  | 'INVALID_STATE_TRANSITION'
  | 'MAKER_CHECKER_VIOLATION'
  | 'HEADCOUNT_CONSERVATION_MISMATCH'
  | 'WORKER_FEE_FORBIDDEN'
  | 'TENANT_MISMATCH'
  | 'INVALID_ACTOR'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_INPUT';

export type MusterWorkflowResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: MusterWorkflowErrorCode; readonly message: string };

export interface MusterHeadcountSnapshot {
  readonly scheduled: number;
  readonly active: number;
  readonly checkedIn: number;
  readonly replaced: number;
  readonly noShow: number;
}

export interface MusterAuditEvent {
  readonly sequence: number;
  readonly fromStatus: MusterWorkflowStatus | null;
  readonly toStatus: MusterWorkflowStatus;
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly occurredAtIso: string;
  readonly note: string;
  readonly headcounts: Readonly<MusterHeadcountSnapshot>;
  readonly workerFeePaise: 0n;
}

export interface MusterWorkflowState {
  readonly musterId: string;
  readonly tenantId: string;
  readonly bookingId: string;
  readonly status: MusterWorkflowStatus;
  readonly makerUserId: string | null;
  readonly reviewerUserId: string | null;
  readonly checkerUserId: string | null;
  readonly lockedByUserId: string | null;
  readonly workerFeePaise: 0n;
  readonly headcounts: Readonly<MusterHeadcountSnapshot>;
  readonly auditTrail: readonly MusterAuditEvent[];
  readonly updatedAtIso: string;
}

export const ALLOWED_MUSTER_TRANSITIONS: Readonly<
  Record<MusterWorkflowStatus, readonly MusterWorkflowStatus[]>
> = Object.freeze({
  DRAFT: Object.freeze(['SUBMITTED'] as const),
  SUBMITTED: Object.freeze(['EXCEPTION_REVIEW'] as const),
  EXCEPTION_REVIEW: Object.freeze(['APPROVED'] as const),
  APPROVED: Object.freeze(['LOCKED'] as const),
  LOCKED: Object.freeze([] as const),
});

function isValidIsoTimestamp(iso: unknown): iso is string {
  if (typeof iso !== 'string') return false;
  const trimmed = iso.trim();
  if (trimmed.length < 10) return false;
  return Number.isFinite(Date.parse(trimmed));
}

function normalizeUserId(userId: unknown): string {
  return typeof userId === 'string' ? userId.trim() : '';
}

function assertZeroWorkerFee(
  workerFeePaise: unknown
): MusterWorkflowResult<0n> {
  if (typeof workerFeePaise !== 'bigint' || workerFeePaise !== 0n) {
    return {
      ok: false,
      code: 'WORKER_FEE_FORBIDDEN',
      message: 'Zero-fee worker invariant violated: workerFeePaise must strictly equal 0n',
    };
  }
  return { ok: true, value: 0n };
}

export function validateHeadcountConservation(
  headcounts: MusterHeadcountSnapshot
): MusterWorkflowResult<Readonly<MusterHeadcountSnapshot>> {
  if (!headcounts || typeof headcounts !== 'object') {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Headcount snapshot is required',
    };
  }
  const fields: ReadonlyArray<keyof MusterHeadcountSnapshot> = [
    'scheduled',
    'active',
    'checkedIn',
    'replaced',
    'noShow',
  ];
  for (const field of fields) {
    const val = headcounts[field];
    if (!Number.isSafeInteger(val) || val < 0) {
      return {
        ok: false,
        code: 'HEADCOUNT_CONSERVATION_MISMATCH',
        message: `Headcount field "${field}" must be a non-negative integer`,
      };
    }
  }
  if (headcounts.active !== headcounts.checkedIn + headcounts.replaced) {
    return {
      ok: false,
      code: 'HEADCOUNT_CONSERVATION_MISMATCH',
      message: `Headcount conservation failed: active (${headcounts.active}) !== checkedIn (${headcounts.checkedIn}) + replaced (${headcounts.replaced})`,
    };
  }
  if (headcounts.scheduled !== headcounts.active + headcounts.noShow) {
    return {
      ok: false,
      code: 'HEADCOUNT_CONSERVATION_MISMATCH',
      message: `Headcount conservation failed: scheduled (${headcounts.scheduled}) !== active (${headcounts.active}) + noShow (${headcounts.noShow})`,
    };
  }
  return {
    ok: true,
    value: Object.freeze({
      scheduled: headcounts.scheduled,
      active: headcounts.active,
      checkedIn: headcounts.checkedIn,
      replaced: headcounts.replaced,
      noShow: headcounts.noShow,
    }),
  };
}

function createFrozenAuditEvent(params: {
  sequence: number;
  fromStatus: MusterWorkflowStatus | null;
  toStatus: MusterWorkflowStatus;
  actorUserId: string;
  actorRole: string;
  occurredAtIso: string;
  note: string;
  headcounts: Readonly<MusterHeadcountSnapshot>;
}): MusterAuditEvent {
  return Object.freeze({
    sequence: params.sequence,
    fromStatus: params.fromStatus,
    toStatus: params.toStatus,
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    occurredAtIso: params.occurredAtIso,
    note: params.note,
    headcounts: Object.freeze({ ...params.headcounts }),
    workerFeePaise: 0n as const,
  });
}

function freezeWorkflowState(state: MusterWorkflowState): Readonly<MusterWorkflowState> {
  return Object.freeze({
    ...state,
    headcounts: Object.freeze({ ...state.headcounts }),
    auditTrail: Object.freeze([...state.auditTrail]),
  });
}

export interface CreateMusterDraftInput {
  readonly musterId: string;
  readonly tenantId: string;
  readonly bookingId: string;
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly occurredAtIso: string;
  readonly headcounts: MusterHeadcountSnapshot;
  readonly workerFeePaise: bigint;
  readonly note?: string;
}

export function createMusterDraft(
  input: CreateMusterDraftInput
): MusterWorkflowResult<Readonly<MusterWorkflowState>> {
  const musterId = normalizeUserId(input.musterId);
  const tenantId = normalizeUserId(input.tenantId);
  const bookingId = normalizeUserId(input.bookingId);
  const actorUserId = normalizeUserId(input.actorUserId);
  const actorRole = normalizeUserId(input.actorRole);

  if (!musterId || !tenantId || !bookingId || !actorUserId || !actorRole) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'musterId, tenantId, bookingId, actorUserId, and actorRole are required',
    };
  }
  if (!isValidIsoTimestamp(input.occurredAtIso)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'Valid occurredAtIso timestamp is required',
    };
  }
  const feeCheck = assertZeroWorkerFee(input.workerFeePaise);
  if (!feeCheck.ok) return feeCheck;

  const headcountCheck = validateHeadcountConservation(input.headcounts);
  if (!headcountCheck.ok) return headcountCheck;

  const firstEvent = createFrozenAuditEvent({
    sequence: 1,
    fromStatus: null,
    toStatus: 'DRAFT',
    actorUserId,
    actorRole,
    occurredAtIso: input.occurredAtIso.trim(),
    note: input.note?.trim() || 'Muster draft initialized',
    headcounts: headcountCheck.value,
  });

  return {
    ok: true,
    value: freezeWorkflowState({
      musterId,
      tenantId,
      bookingId,
      status: 'DRAFT',
      makerUserId: null,
      reviewerUserId: null,
      checkerUserId: null,
      lockedByUserId: null,
      workerFeePaise: 0n,
      headcounts: headcountCheck.value,
      auditTrail: [firstEvent],
      updatedAtIso: input.occurredAtIso.trim(),
    }),
  };
}

export interface MusterTransitionActorInput {
  readonly tenantId: string;
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly occurredAtIso: string;
  readonly workerFeePaise?: bigint;
  readonly headcounts?: MusterHeadcountSnapshot;
  readonly note?: string;
}

function validateTransitionPreconditions(
  state: MusterWorkflowState,
  targetStatus: MusterWorkflowStatus,
  actor: MusterTransitionActorInput
): MusterWorkflowResult<{
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly occurredAtIso: string;
  readonly headcounts: Readonly<MusterHeadcountSnapshot>;
}> {
  if (!ALLOWED_MUSTER_TRANSITIONS[state.status].includes(targetStatus)) {
    return {
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
      message: `Invalid muster transition ${state.status} -> ${targetStatus}`,
    };
  }
  if (normalizeUserId(actor.tenantId).toLowerCase() !== state.tenantId.toLowerCase()) {
    return {
      ok: false,
      code: 'TENANT_MISMATCH',
      message: 'Cross-tenant muster state transition rejected fail-closed',
    };
  }
  const actorUserId = normalizeUserId(actor.actorUserId);
  const actorRole = normalizeUserId(actor.actorRole);
  if (!actorUserId || !actorRole) {
    return {
      ok: false,
      code: 'INVALID_ACTOR',
      message: 'actorUserId and actorRole are required',
    };
  }
  if (!isValidIsoTimestamp(actor.occurredAtIso)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'Valid occurredAtIso timestamp is required',
    };
  }

  const feeToCheck = actor.workerFeePaise !== undefined ? actor.workerFeePaise : state.workerFeePaise;
  const feeCheck = assertZeroWorkerFee(feeToCheck);
  if (!feeCheck.ok) return feeCheck;

  const headcountsCheck = validateHeadcountConservation(actor.headcounts ?? state.headcounts);
  if (!headcountsCheck.ok) return headcountsCheck;

  return {
    ok: true,
    value: {
      actorUserId,
      actorRole,
      occurredAtIso: actor.occurredAtIso.trim(),
      headcounts: headcountsCheck.value,
    },
  };
}

/**
 * Transitions `DRAFT -> SUBMITTED` and binds `makerUserId`.
 */
export function submitMuster(
  state: MusterWorkflowState,
  actor: MusterTransitionActorInput
): MusterWorkflowResult<Readonly<MusterWorkflowState>> {
  const pre = validateTransitionPreconditions(state, 'SUBMITTED', actor);
  if (!pre.ok) return pre;

  const event = createFrozenAuditEvent({
    sequence: state.auditTrail.length + 1,
    fromStatus: state.status,
    toStatus: 'SUBMITTED',
    actorUserId: pre.value.actorUserId,
    actorRole: pre.value.actorRole,
    occurredAtIso: pre.value.occurredAtIso,
    note: actor.note?.trim() || 'Muster submitted by maker',
    headcounts: pre.value.headcounts,
  });

  return {
    ok: true,
    value: freezeWorkflowState({
      ...state,
      status: 'SUBMITTED',
      makerUserId: pre.value.actorUserId,
      headcounts: pre.value.headcounts,
      auditTrail: [...state.auditTrail, event],
      updatedAtIso: pre.value.occurredAtIso,
    }),
  };
}

/**
 * Transitions `SUBMITTED -> EXCEPTION_REVIEW`.
 */
export function beginMusterExceptionReview(
  state: MusterWorkflowState,
  actor: MusterTransitionActorInput
): MusterWorkflowResult<Readonly<MusterWorkflowState>> {
  const pre = validateTransitionPreconditions(state, 'EXCEPTION_REVIEW', actor);
  if (!pre.ok) return pre;

  const event = createFrozenAuditEvent({
    sequence: state.auditTrail.length + 1,
    fromStatus: state.status,
    toStatus: 'EXCEPTION_REVIEW',
    actorUserId: pre.value.actorUserId,
    actorRole: pre.value.actorRole,
    occurredAtIso: pre.value.occurredAtIso,
    note: actor.note?.trim() || 'Exception & no-show review started',
    headcounts: pre.value.headcounts,
  });

  return {
    ok: true,
    value: freezeWorkflowState({
      ...state,
      status: 'EXCEPTION_REVIEW',
      reviewerUserId: pre.value.actorUserId,
      headcounts: pre.value.headcounts,
      auditTrail: [...state.auditTrail, event],
      updatedAtIso: pre.value.occurredAtIso,
    }),
  };
}

/**
 * Transitions `EXCEPTION_REVIEW -> APPROVED` enforcing strict Maker != Checker dual control.
 */
export function approveMuster(
  state: MusterWorkflowState,
  actor: MusterTransitionActorInput
): MusterWorkflowResult<Readonly<MusterWorkflowState>> {
  const pre = validateTransitionPreconditions(state, 'APPROVED', actor);
  if (!pre.ok) return pre;

  const makerNormalized = normalizeUserId(state.makerUserId).toLowerCase();
  const checkerNormalized = pre.value.actorUserId.toLowerCase();
  if (!makerNormalized || makerNormalized === checkerNormalized) {
    return {
      ok: false,
      code: 'MAKER_CHECKER_VIOLATION',
      message: 'Maker != Checker violated: submitter cannot approve their own muster',
    };
  }

  const event = createFrozenAuditEvent({
    sequence: state.auditTrail.length + 1,
    fromStatus: state.status,
    toStatus: 'APPROVED',
    actorUserId: pre.value.actorUserId,
    actorRole: pre.value.actorRole,
    occurredAtIso: pre.value.occurredAtIso,
    note: actor.note?.trim() || 'Muster approved by independent checker',
    headcounts: pre.value.headcounts,
  });

  return {
    ok: true,
    value: freezeWorkflowState({
      ...state,
      status: 'APPROVED',
      checkerUserId: pre.value.actorUserId,
      headcounts: pre.value.headcounts,
      auditTrail: [...state.auditTrail, event],
      updatedAtIso: pre.value.occurredAtIso,
    }),
  };
}

/**
 * Transitions `APPROVED -> LOCKED` (final immutable settlement-ready lock).
 */
export function lockMuster(
  state: MusterWorkflowState,
  actor: MusterTransitionActorInput
): MusterWorkflowResult<Readonly<MusterWorkflowState>> {
  const pre = validateTransitionPreconditions(state, 'LOCKED', actor);
  if (!pre.ok) return pre;

  const makerNormalized = normalizeUserId(state.makerUserId).toLowerCase();
  const checkerNormalized = normalizeUserId(state.checkerUserId).toLowerCase();
  if (!makerNormalized || !checkerNormalized || makerNormalized === checkerNormalized) {
    return {
      ok: false,
      code: 'MAKER_CHECKER_VIOLATION',
      message: 'Cannot lock muster without verified independent maker and checker identities',
    };
  }

  const event = createFrozenAuditEvent({
    sequence: state.auditTrail.length + 1,
    fromStatus: state.status,
    toStatus: 'LOCKED',
    actorUserId: pre.value.actorUserId,
    actorRole: pre.value.actorRole,
    occurredAtIso: pre.value.occurredAtIso,
    note: actor.note?.trim() || 'Muster permanently locked for settlement',
    headcounts: pre.value.headcounts,
  });

  return {
    ok: true,
    value: freezeWorkflowState({
      ...state,
      status: 'LOCKED',
      lockedByUserId: pre.value.actorUserId,
      headcounts: pre.value.headcounts,
      auditTrail: [...state.auditTrail, event],
      updatedAtIso: pre.value.occurredAtIso,
    }),
  };
}

/**
 * Convenience dispatcher supporting explicit `transitionMuster(state, targetStatus, actor)`.
 */
export function transitionMuster(
  state: MusterWorkflowState,
  targetStatus: MusterWorkflowStatus,
  actor: MusterTransitionActorInput
): MusterWorkflowResult<Readonly<MusterWorkflowState>> {
  switch (targetStatus) {
    case 'SUBMITTED':
      return submitMuster(state, actor);
    case 'EXCEPTION_REVIEW':
      return beginMusterExceptionReview(state, actor);
    case 'APPROVED':
      return approveMuster(state, actor);
    case 'LOCKED':
      return lockMuster(state, actor);
    default:
      return {
        ok: false,
        code: 'INVALID_STATE_TRANSITION',
        message: `Invalid muster transition ${state.status} -> ${targetStatus}`,
      };
  }
}
