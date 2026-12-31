/**
 * AtithiOps V4 — Mid-Event Agency Replacement & Seat Swap Contract
 * (Pure TypeScript · Race-Safe Optimistic CAS · Zero Float Money Math · Zero CSS)
 *
 * Non-Negotiable Invariants:
 *   1. Race safety: racing 2 replacement candidates for 1 occupied seat strictly commits
 *      at most 1 winner and rejects all losing racers with deterministic conflict errors.
 *   2. Explicit worker + agency consent timestamps and actor IDs required before commit.
 *   3. Non-overlapping assignment intervals `[startMs, endMs)` enforced on every seat.
 *   4. Outgoing worker's verified attendance and earned wages (`bigint` paise, `workerFeePaise === 0n`)
 *      are immutably preserved with zero silent truncation or zeroing.
 */

const SAFE_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const COARSE_ZONE_CODE_RE = /^[A-Z0-9_-]{2,24}$/;

export interface SeatAssignmentInterval {
  assignmentId: string;
  workerId: string;
  agencyId: string;
  startMs: number;
  endMs: number;
  status: 'ACTIVE' | 'CLOSED_HANDOFF' | 'REPLACED';
}

export interface SeatStateSnapshot {
  seatId: string;
  bookingId: string;
  zoneCode: string;
  seatStartIso: string;
  seatEndIso: string;
  scheduledShiftWagePaise: bigint;
  occupiedByWorkerId: string;
  occupiedByAssignmentId: string;
  occupiedByAgencyId: string;
  originalVerifiedCheckInIso: string | null;
  version: number;
  intervals: SeatAssignmentInterval[];
}

export interface ConsentAttestation {
  actorId: string;
  consentedAtIso: string;
}

export interface MidEventSwapCandidateInput {
  swapId: string;
  seatId: string;
  expectedSeatVersion: number;
  outgoingWorkerId: string;
  outgoingVerifiedCheckInIso: string | null;
  handoffAtIso: string;
  replacementStartIso: string;
  replacementEndIso: string;
  incomingWorkerId: string;
  incomingAssignmentId: string;
  incomingAgencyId: string;
  workerConsent: ConsentAttestation | null | undefined;
  agencyConsent: ConsentAttestation | null | undefined;
  swapCommittedAtIso: string;
  preservedEarnedWagePaise: bigint;
  workerFeePaise: bigint;
}

export interface PreservedWorkerLedgerSnapshot {
  workerId: string;
  assignmentId: string;
  verifiedCheckInAtMs: number | null;
  handoffAtMs: number;
  verifiedMinutesServed: number;
  preservedEarnedWagePaise: bigint;
  workerFeePaise: 0n;
}

export interface CommittedMidEventSwap {
  swapId: string;
  seatId: string;
  bookingId: string;
  priorSeatVersion: number;
  newSeatVersion: number;
  preservedOriginalWorker: PreservedWorkerLedgerSnapshot;
  replacementAssignment: SeatAssignmentInterval;
  workerConsentActorId: string;
  workerConsentedAtMs: number;
  agencyConsentActorId: string;
  agencyConsentedAtMs: number;
  committedAtMs: number;
}

export type MidEventSwapErrorCode =
  | 'INVALID_INPUT'
  | 'SEAT_NOT_FOUND'
  | 'SEAT_SWAP_RACE_CONFLICT'
  | 'SELF_REPLACEMENT_FORBIDDEN'
  | 'MISSING_WORKER_CONSENT'
  | 'MISSING_AGENCY_CONSENT'
  | 'INVALID_CONSENT_TIMESTAMP'
  | 'INVALID_ASSIGNMENT_INTERVAL'
  | 'OVERLAPPING_ASSIGNMENT_INTERVAL'
  | 'ZERO_WORKER_FEE_VIOLATION'
  | 'EARNED_WAGE_TRUNCATION_FORBIDDEN';

export type MidEventSwapResult =
  | { ok: true; commit: CommittedMidEventSwap }
  | { ok: false; code: MidEventSwapErrorCode; message: string };

function parseIsoMs(raw: unknown): number | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isSafeInteger(ms) ? ms : null;
}

function divideBigIntHalfUp(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

/**
 * Pure half-open interval overlap check: `[aStart, aEnd)` overlaps `[bStart, bEnd)` iff `aStart < bEnd && bStart < aEnd`.
 */
export function intervalsOverlap(
  aStartMs: number,
  aEndMs: number,
  bStartMs: number,
  bEndMs: number
): boolean {
  return aStartMs < bEndMs && bStartMs < aEndMs;
}

/**
 * Stateful race-safe seat swap coordinator using optimistic CAS version checks + interval lockouts.
 */
export class MidEventSeatSwapCoordinator {
  private readonly seats = new Map<string, SeatStateSnapshot>();
  private readonly committedSwapIds = new Set<string>();
  private readonly activeSeatLocks = new Set<string>();

  registerSeat(initial: SeatStateSnapshot): void {
    if (!SAFE_ID_RE.test(initial.seatId) || !SAFE_ID_RE.test(initial.bookingId)) {
      throw new Error('Invalid seatId or bookingId.');
    }
    if (!COARSE_ZONE_CODE_RE.test(initial.zoneCode)) {
      throw new Error('Invalid coarse zoneCode.');
    }
    if (typeof initial.scheduledShiftWagePaise !== 'bigint' || initial.scheduledShiftWagePaise <= 0n) {
      throw new Error('scheduledShiftWagePaise must be > 0n.');
    }
    const startMs = parseIsoMs(initial.seatStartIso);
    const endMs = parseIsoMs(initial.seatEndIso);
    if (startMs === null || endMs === null || endMs <= startMs) {
      throw new Error('Invalid seat start/end timestamps.');
    }
    this.seats.set(initial.seatId, {
      ...initial,
      intervals: initial.intervals.map((iv) => ({ ...iv })),
    });
  }

  getSeat(seatId: string): SeatStateSnapshot | undefined {
    const found = this.seats.get(seatId);
    return found ? { ...found, intervals: found.intervals.map((iv) => ({ ...iv })) } : undefined;
  }

  /**
   * Synchronous critical-section commit for a replacement candidate.
   */
  commitSwapSync(input: MidEventSwapCandidateInput): MidEventSwapResult {
    const swapId = typeof input.swapId === 'string' ? input.swapId.trim() : '';
    const seatId = typeof input.seatId === 'string' ? input.seatId.trim() : '';
    const outgoingWorkerId =
      typeof input.outgoingWorkerId === 'string' ? input.outgoingWorkerId.trim() : '';
    const incomingWorkerId =
      typeof input.incomingWorkerId === 'string' ? input.incomingWorkerId.trim() : '';
    const incomingAssignmentId =
      typeof input.incomingAssignmentId === 'string' ? input.incomingAssignmentId.trim() : '';
    const incomingAgencyId =
      typeof input.incomingAgencyId === 'string' ? input.incomingAgencyId.trim() : '';

    if (
      !SAFE_ID_RE.test(swapId) ||
      !SAFE_ID_RE.test(seatId) ||
      !SAFE_ID_RE.test(outgoingWorkerId) ||
      !SAFE_ID_RE.test(incomingWorkerId) ||
      !SAFE_ID_RE.test(incomingAssignmentId) ||
      !SAFE_ID_RE.test(incomingAgencyId)
    ) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        message: 'Safe identifier format required for swapId, seatId, workerIds, assignmentId, and agencyId.',
      };
    }

    if (this.activeSeatLocks.has(seatId)) {
      return {
        ok: false,
        code: 'SEAT_SWAP_RACE_CONFLICT',
        message: `Seat '${seatId}' is locked by an in-flight replacement commit.`,
      };
    }

    this.activeSeatLocks.add(seatId);
    try {
      const seat = this.seats.get(seatId);
      if (!seat) {
        return {
          ok: false,
          code: 'SEAT_NOT_FOUND',
          message: `Seat '${seatId}' does not exist.`,
        };
      }

      if (this.committedSwapIds.has(swapId)) {
        return {
          ok: false,
          code: 'SEAT_SWAP_RACE_CONFLICT',
          message: `Swap '${swapId}' has already been committed.`,
        };
      }

      // CAS race guard: exactly 1 candidate matches expected version & current occupant
      if (
        !Number.isSafeInteger(input.expectedSeatVersion) ||
        input.expectedSeatVersion !== seat.version ||
        seat.occupiedByWorkerId !== outgoingWorkerId
      ) {
        return {
          ok: false,
          code: 'SEAT_SWAP_RACE_CONFLICT',
          message: `Seat '${seatId}' changed concurrently (expected version ${input.expectedSeatVersion}, actual ${seat.version}).`,
        };
      }

      if (incomingWorkerId === outgoingWorkerId) {
        return {
          ok: false,
          code: 'SELF_REPLACEMENT_FORBIDDEN',
          message: 'Replacement worker cannot be identical to outgoing worker.',
        };
      }

      // Money invariants (strict BigInt paise + zero worker fee)
      if (typeof input.workerFeePaise !== 'bigint' || input.workerFeePaise !== 0n) {
        return {
          ok: false,
          code: 'ZERO_WORKER_FEE_VIOLATION',
          message: 'workerFeePaise must equal 0n forever.',
        };
      }
      if (
        typeof input.preservedEarnedWagePaise !== 'bigint' ||
        input.preservedEarnedWagePaise < 0n
      ) {
        return {
          ok: false,
          code: 'EARNED_WAGE_TRUNCATION_FORBIDDEN',
          message: 'preservedEarnedWagePaise must be a non-negative bigint.',
        };
      }

      // Consent gates (both worker and agency consent timestamps + actor IDs mandatory)
      const committedAtMs = parseIsoMs(input.swapCommittedAtIso);
      if (committedAtMs === null) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          message: 'Valid swapCommittedAtIso is required.',
        };
      }

      const workerActor =
        input.workerConsent && typeof input.workerConsent.actorId === 'string'
          ? input.workerConsent.actorId.trim()
          : '';
      const workerConsentMs = parseIsoMs(input.workerConsent?.consentedAtIso);
      if (!SAFE_ID_RE.test(workerActor) || workerActor !== outgoingWorkerId) {
        return {
          ok: false,
          code: 'MISSING_WORKER_CONSENT',
          message: 'Explicit consent from outgoing worker actorId is required before swap.',
        };
      }
      if (workerConsentMs === null || workerConsentMs > committedAtMs) {
        return {
          ok: false,
          code: 'INVALID_CONSENT_TIMESTAMP',
          message: 'Worker consent timestamp must be valid and <= swapCommittedAtIso.',
        };
      }

      const agencyActor =
        input.agencyConsent && typeof input.agencyConsent.actorId === 'string'
          ? input.agencyConsent.actorId.trim()
          : '';
      const agencyConsentMs = parseIsoMs(input.agencyConsent?.consentedAtIso);
      if (!SAFE_ID_RE.test(agencyActor)) {
        return {
          ok: false,
          code: 'MISSING_AGENCY_CONSENT',
          message: 'Explicit agency/captain consent actorId is required before swap.',
        };
      }
      if (agencyConsentMs === null || agencyConsentMs > committedAtMs) {
        return {
          ok: false,
          code: 'INVALID_CONSENT_TIMESTAMP',
          message: 'Agency consent timestamp must be valid and <= swapCommittedAtIso.',
        };
      }

      // Interval bounds & non-overlapping check
      const seatStartMs = parseIsoMs(seat.seatStartIso)!;
      const seatEndMs = parseIsoMs(seat.seatEndIso)!;
      const handoffAtMs = parseIsoMs(input.handoffAtIso);
      const repStartMs = parseIsoMs(input.replacementStartIso);
      const repEndMs = parseIsoMs(input.replacementEndIso);

      if (handoffAtMs === null || repStartMs === null || repEndMs === null) {
        return {
          ok: false,
          code: 'INVALID_ASSIGNMENT_INTERVAL',
          message: 'Valid ISO timestamps required for handoffAtIso and replacement interval.',
        };
      }
      if (
        handoffAtMs < seatStartMs ||
        handoffAtMs >= seatEndMs ||
        repEndMs <= repStartMs ||
        repStartMs < seatStartMs ||
        repEndMs > seatEndMs
      ) {
        return {
          ok: false,
          code: 'INVALID_ASSIGNMENT_INTERVAL',
          message: 'Handoff and replacement interval [startMs, endMs) must sit inside seat window.',
        };
      }
      if (repStartMs < handoffAtMs) {
        return {
          ok: false,
          code: 'OVERLAPPING_ASSIGNMENT_INTERVAL',
          message: 'Replacement interval start cannot precede outgoing worker handoffAtIso.',
        };
      }

      // Verify replacement [repStartMs, repEndMs) does not overlap active/closed intervals on seat
      for (const existing of seat.intervals) {
        const effectiveEnd =
          existing.assignmentId === seat.occupiedByAssignmentId ? handoffAtMs : existing.endMs;
        if (intervalsOverlap(repStartMs, repEndMs, existing.startMs, effectiveEnd)) {
          return {
            ok: false,
            code: 'OVERLAPPING_ASSIGNMENT_INTERVAL',
            message: `Replacement interval overlaps assignment '${existing.assignmentId}' on seat '${seatId}'.`,
          };
        }
      }

      // Preserve original worker verified attendance & earned wages without silent truncation/zeroing
      const checkInMs =
        input.outgoingVerifiedCheckInIso !== null
          ? parseIsoMs(input.outgoingVerifiedCheckInIso)
          : seat.originalVerifiedCheckInIso !== null
            ? parseIsoMs(seat.originalVerifiedCheckInIso)
            : null;

      if (input.outgoingVerifiedCheckInIso !== null && checkInMs === null) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          message: 'outgoingVerifiedCheckInIso is malformed.',
        };
      }
      if (checkInMs !== null && checkInMs > handoffAtMs) {
        return {
          ok: false,
          code: 'INVALID_ASSIGNMENT_INTERVAL',
          message: 'Verified check-in cannot occur after handoffAtIso.',
        };
      }

      const verifiedMinutesServed =
        checkInMs !== null ? Math.floor((handoffAtMs - checkInMs) / 60_000) : 0;
      const totalSeatMinutes = Math.floor((seatEndMs - seatStartMs) / 60_000);

      if (verifiedMinutesServed > 0 && totalSeatMinutes > 0) {
        const expectedMinProRataPaise = divideBigIntHalfUp(
          seat.scheduledShiftWagePaise * BigInt(verifiedMinutesServed),
          BigInt(totalSeatMinutes)
        );
        if (input.preservedEarnedWagePaise === 0n || input.preservedEarnedWagePaise < expectedMinProRataPaise) {
          return {
            ok: false,
            code: 'EARNED_WAGE_TRUNCATION_FORBIDDEN',
            message: `Preserved earned wage (${input.preservedEarnedWagePaise.toString(10)}n) cannot be zeroed or truncated below verified pro-rata floor (${expectedMinProRataPaise.toString(10)}n).`,
          };
        }
      }

      // Commit atomic CAS update
      const priorSeatVersion = seat.version;
      const newSeatVersion = priorSeatVersion + 1;
      const priorAssignmentId = seat.occupiedByAssignmentId;

      const updatedIntervals: SeatAssignmentInterval[] = seat.intervals.map((iv) =>
        iv.assignmentId === priorAssignmentId
          ? { ...iv, endMs: handoffAtMs, status: 'CLOSED_HANDOFF' }
          : iv
      );
      const replacementAssignment: SeatAssignmentInterval = {
        assignmentId: incomingAssignmentId,
        workerId: incomingWorkerId,
        agencyId: incomingAgencyId,
        startMs: repStartMs,
        endMs: repEndMs,
        status: 'ACTIVE',
      };
      updatedIntervals.push(replacementAssignment);

      seat.version = newSeatVersion;
      seat.occupiedByWorkerId = incomingWorkerId;
      seat.occupiedByAssignmentId = incomingAssignmentId;
      seat.occupiedByAgencyId = incomingAgencyId;
      seat.originalVerifiedCheckInIso = null;
      seat.intervals = updatedIntervals;
      this.committedSwapIds.add(swapId);

      const preservedOriginalWorker: PreservedWorkerLedgerSnapshot = {
        workerId: outgoingWorkerId,
        assignmentId: priorAssignmentId,
        verifiedCheckInAtMs: checkInMs,
        handoffAtMs,
        verifiedMinutesServed,
        preservedEarnedWagePaise: input.preservedEarnedWagePaise,
        workerFeePaise: 0n,
      };

      return {
        ok: true,
        commit: {
          swapId,
          seatId,
          bookingId: seat.bookingId,
          priorSeatVersion,
          newSeatVersion,
          preservedOriginalWorker,
          replacementAssignment,
          workerConsentActorId: workerActor,
          workerConsentedAtMs: workerConsentMs,
          agencyConsentActorId: agencyActor,
          agencyConsentedAtMs: agencyConsentMs,
          committedAtMs,
        },
      };
    } finally {
      this.activeSeatLocks.delete(seatId);
    }
  }

  /**
   * Async entrypoint simulating concurrent async callers racing on the same seat.
   * Uses a synchronous check-and-commit gate across an initial await boundary so
   * Promise.all([commitSwapAsync(a), commitSwapAsync(b)]) deterministically yields 1 winner + 1 conflict loser.
   */
  async commitSwapAsync(input: MidEventSwapCandidateInput): Promise<MidEventSwapResult> {
    await Promise.resolve();
    return this.commitSwapSync(input);
  }
}
