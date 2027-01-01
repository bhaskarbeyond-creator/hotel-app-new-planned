/**
 * AtithiOps V4 — Zero-Dependency Multi-Hall Banquet Event Roster & BigInt Quote Engine
 *
 * Capabilities & Invariants:
 *   - Multi-hall banquet headcount scaling across 5 hospitality roles:
 *     `STEWARD | CHEF | HOUSEKEEPING | VALET | SUPERVISOR`
 *   - Mandatory standby reserve buffer (`>= 10%` ceiling, `standbyBufferBps >= 1000`).
 *   - Strict `BigInt` paise shift quote arithmetic (zero floating-point or numeric coercion on money).
 *   - Permanent `workerFeePaise === 0n` (₹0 worker fee invariant enforced fail-closed).
 */

export const BANQUET_ROLES = [
  'STEWARD',
  'CHEF',
  'HOUSEKEEPING',
  'VALET',
  'SUPERVISOR',
] as const;

export type BanquetRoleCode = (typeof BANQUET_ROLES)[number];

export type RosterEngineErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_HALL'
  | 'INVALID_GUEST_COUNT'
  | 'INVALID_ROLE_MIX'
  | 'STANDBY_BUFFER_BELOW_MINIMUM'
  | 'INVALID_PAISE_AMOUNT'
  | 'WORKER_FEE_FORBIDDEN'
  | 'INVALID_GST_RATE';

export class BanquetRosterError extends Error {
  readonly code: RosterEngineErrorCode;

  constructor(code: RosterEngineErrorCode, message: string) {
    super(message);
    this.name = 'BanquetRosterError';
    this.code = code;
  }
}

export interface RoleMixBps {
  readonly STEWARD: number;
  readonly CHEF: number;
  readonly HOUSEKEEPING: number;
  readonly VALET: number;
  readonly SUPERVISOR: number;
}

export interface BanquetHallInput {
  readonly hallId: string;
  readonly hallName: string;
  readonly guestCount: number;
  readonly shiftDurationHours: number;
  /** Optional custom role weights in basis points (must sum to 10000). */
  readonly roleMixBps?: RoleMixBps;
  /** Guests covered per crew member before role-mix weighting (default: 15). */
  readonly guestsPerCrewMember?: number;
}

export type RoleHourlyRatePaiseMap = Readonly<
  Record<BanquetRoleCode, bigint | string>
>;

export interface PlanBanquetEventRosterInput {
  readonly eventId: string;
  readonly tenantId: string;
  readonly halls: readonly BanquetHallInput[];
  readonly hourlyRatePaiseByRole: RoleHourlyRatePaiseMap;
  /** Minimum 1000 bps (10.00%). Any value < 1000 fails closed. */
  readonly standbyBufferBps?: number;
  /** Optional GST rate in basis points (default: 1800 = 18.00%). */
  readonly gstBps?: number;
  /** Must strictly equal 0n / "0" if provided. Non-zero worker fee fails closed. */
  readonly workerFeePaise?: bigint | string | number;
}

export interface HallRoleBreakdown {
  readonly hallId: string;
  readonly hallName: string;
  readonly guestCount: number;
  readonly shiftDurationHours: number;
  readonly primarySeats: number;
  readonly standbySeats: number;
  readonly totalSeats: number;
  readonly byRolePrimary: Readonly<Record<BanquetRoleCode, number>>;
  readonly byRoleStandby: Readonly<Record<BanquetRoleCode, number>>;
  readonly byRoleTotal: Readonly<Record<BanquetRoleCode, number>>;
  readonly hallPrimaryQuotePaise: string;
  readonly hallStandbyQuotePaise: string;
  readonly hallSubtotalPaise: string;
}

export interface BanquetEventRosterPlan {
  readonly eventId: string;
  readonly tenantId: string;
  readonly standbyBufferBps: number;
  readonly gstBps: number;
  readonly totalGuests: number;
  readonly totalPrimarySeats: number;
  readonly totalStandbySeats: number;
  readonly totalDispatchedSeats: number;
  readonly aggregateByRolePrimary: Readonly<Record<BanquetRoleCode, number>>;
  readonly aggregateByRoleStandby: Readonly<Record<BanquetRoleCode, number>>;
  readonly aggregateByRoleTotal: Readonly<Record<BanquetRoleCode, number>>;
  readonly halls: readonly HallRoleBreakdown[];
  readonly quote: {
    readonly currency: 'INR';
    readonly primarySubtotalPaise: string;
    readonly standbySubtotalPaise: string;
    readonly subtotalPaise: string;
    readonly gstPaise: string;
    readonly totalQuotePaise: string;
    readonly workerFeePaise: '0';
  };
}

export const MIN_STANDBY_BUFFER_BPS = 1000; // 10.00%
export const MAX_STANDBY_BUFFER_BPS = 5000; // 50.00%
export const DEFAULT_GST_BPS = 1800; // 18.00%
export const DEFAULT_GUESTS_PER_CREW = 15;

export const DEFAULT_ROLE_MIX_BPS: RoleMixBps = Object.freeze({
  STEWARD: 5000, // 50%
  CHEF: 2000, // 20%
  HOUSEKEEPING: 1500, // 15%
  VALET: 1000, // 10%
  SUPERVISOR: 500, // 5%
});

/**
 * Parses unsigned BigInt paise from `bigint` or unsigned decimal string.
 * Intentionally forbids `number` casts to avoid IEEE-754 precision loss.
 */
export function parseStrictBigIntPaise(raw: unknown, fieldName: string): bigint {
  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      throw new BanquetRosterError('INVALID_PAISE_AMOUNT', `${fieldName} cannot be negative`);
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new BanquetRosterError(
        'INVALID_PAISE_AMOUNT',
        `${fieldName} must be a non-negative integer decimal string`
      );
    }
    return BigInt(trimmed);
  }
  throw new BanquetRosterError(
    'INVALID_PAISE_AMOUNT',
    `${fieldName} must be supplied as bigint or unsigned integer string`
  );
}

function assertWorkerFeeZero(rawFee: unknown): void {
  if (rawFee === undefined || rawFee === null) return;
  if (typeof rawFee === 'bigint') {
    if (rawFee !== 0n) {
      throw new BanquetRosterError(
        'WORKER_FEE_FORBIDDEN',
        'workerFeePaise invariant violated: must equal 0n'
      );
    }
    return;
  }
  if (typeof rawFee === 'string') {
    const trimmed = rawFee.trim();
    if (/^\d+$/.test(trimmed) && BigInt(trimmed) === 0n) return;
    throw new BanquetRosterError(
      'WORKER_FEE_FORBIDDEN',
      'workerFeePaise invariant violated: must equal 0n'
    );
  }
  if (typeof rawFee === 'number' && rawFee === 0) return;
  throw new BanquetRosterError(
    'WORKER_FEE_FORBIDDEN',
    'workerFeePaise invariant violated: must equal 0n'
  );
}

function validateRoleMixBps(mix: RoleMixBps): void {
  let sum = 0;
  for (const role of BANQUET_ROLES) {
    const weight = mix[role];
    if (!Number.isInteger(weight) || weight < 0 || weight > 10_000) {
      throw new BanquetRosterError(
        'INVALID_ROLE_MIX',
        `Role weight for ${role} must be an integer between 0 and 10000`
      );
    }
    sum += weight;
  }
  if (sum !== 10_000) {
    throw new BanquetRosterError(
      'INVALID_ROLE_MIX',
      `Role mix basis points must sum to 10000 (got ${sum})`
    );
  }
  if (mix.SUPERVISOR <= 0) {
    throw new BanquetRosterError(
      'INVALID_ROLE_MIX',
      'SUPERVISOR allocation must be > 0 bps for floor command safety'
    );
  }
}

/**
 * Deterministic largest-remainder seat distributor across all 5 banquet roles.
 * Guarantees sum of distributed seats equals `totalSeats` exactly without float drift.
 */
function distributeSeatsByRole(
  totalSeats: number,
  mix: RoleMixBps
): Record<BanquetRoleCode, number> {
  const counts: Record<BanquetRoleCode, number> = {
    STEWARD: 0,
    CHEF: 0,
    HOUSEKEEPING: 0,
    VALET: 0,
    SUPERVISOR: 0,
  };
  if (totalSeats <= 0) return counts;

  const remainders: Array<{ role: BanquetRoleCode; rem: number }> = [];
  let assigned = 0;

  for (const role of BANQUET_ROLES) {
    const exactNum = totalSeats * mix[role];
    const base = Math.floor(exactNum / 10_000);
    counts[role] = base;
    assigned += base;
    remainders.push({ role, rem: exactNum % 10_000 });
  }

  remainders.sort((a, b) => b.rem - a.rem);
  let remaining = totalSeats - assigned;
  let idx = 0;
  while (remaining > 0) {
    counts[remainders[idx % remainders.length].role] += 1;
    remaining -= 1;
    idx += 1;
  }

  return counts;
}

/**
 * Computes mandatory standby reserve count (`>= 10%` ceiling of primary seats).
 */
export function computeStandbyBufferSeats(
  primarySeats: number,
  standbyBufferBps: number
): number {
  if (!Number.isInteger(primarySeats) || primarySeats < 0) {
    throw new BanquetRosterError('INVALID_INPUT', 'primarySeats must be a non-negative integer');
  }
  if (
    !Number.isInteger(standbyBufferBps) ||
    standbyBufferBps < MIN_STANDBY_BUFFER_BPS ||
    standbyBufferBps > MAX_STANDBY_BUFFER_BPS
  ) {
    throw new BanquetRosterError(
      'STANDBY_BUFFER_BELOW_MINIMUM',
      `standbyBufferBps must be between ${MIN_STANDBY_BUFFER_BPS} (10%) and ${MAX_STANDBY_BUFFER_BPS}`
    );
  }
  if (primarySeats === 0) return 0;
  return Math.ceil((primarySeats * standbyBufferBps) / 10_000);
}

/**
 * Plans multi-hall banquet headcount scaling, role mix, mandatory >=10% standby reserve,
 * and exact BigInt paise shift quotes with permanent ₹0 worker fee.
 */
export function planBanquetEventRoster(
  input: PlanBanquetEventRosterInput
): BanquetEventRosterPlan {
  if (!input || typeof input !== 'object') {
    throw new BanquetRosterError('INVALID_INPUT', 'Roster planning input is required');
  }
  if (typeof input.eventId !== 'string' || input.eventId.trim().length === 0) {
    throw new BanquetRosterError('INVALID_INPUT', 'eventId is required');
  }
  if (typeof input.tenantId !== 'string' || input.tenantId.trim().length === 0) {
    throw new BanquetRosterError('INVALID_INPUT', 'tenantId is required');
  }
  if (!Array.isArray(input.halls) || input.halls.length === 0) {
    throw new BanquetRosterError('INVALID_HALL', 'At least one banquet hall is required');
  }

  assertWorkerFeeZero(input.workerFeePaise);

  const standbyBufferBps = input.standbyBufferBps ?? MIN_STANDBY_BUFFER_BPS;
  if (
    !Number.isInteger(standbyBufferBps) ||
    standbyBufferBps < MIN_STANDBY_BUFFER_BPS ||
    standbyBufferBps > MAX_STANDBY_BUFFER_BPS
  ) {
    throw new BanquetRosterError(
      'STANDBY_BUFFER_BELOW_MINIMUM',
      `Mandatory standby buffer must be >= ${MIN_STANDBY_BUFFER_BPS} bps (10%)`
    );
  }

  const gstBps = input.gstBps ?? DEFAULT_GST_BPS;
  if (!Number.isInteger(gstBps) || gstBps < 0 || gstBps > 2800) {
    throw new BanquetRosterError('INVALID_GST_RATE', 'gstBps must be an integer between 0 and 2800');
  }

  // Parse hourly rates as strict BigInt paise
  const ratesByRole = {} as Record<BanquetRoleCode, bigint>;
  for (const role of BANQUET_ROLES) {
    ratesByRole[role] = parseStrictBigIntPaise(
      input.hourlyRatePaiseByRole?.[role],
      `hourlyRatePaiseByRole.${role}`
    );
  }

  const seenHallIds = new Set<string>();
  const hallBreakdowns: HallRoleBreakdown[] = [];

  const aggPrimary: Record<BanquetRoleCode, number> = {
    STEWARD: 0,
    CHEF: 0,
    HOUSEKEEPING: 0,
    VALET: 0,
    SUPERVISOR: 0,
  };
  const aggStandby: Record<BanquetRoleCode, number> = {
    STEWARD: 0,
    CHEF: 0,
    HOUSEKEEPING: 0,
    VALET: 0,
    SUPERVISOR: 0,
  };
  const aggTotal: Record<BanquetRoleCode, number> = {
    STEWARD: 0,
    CHEF: 0,
    HOUSEKEEPING: 0,
    VALET: 0,
    SUPERVISOR: 0,
  };

  let totalGuests = 0;
  let totalPrimarySeats = 0;
  let totalStandbySeats = 0;
  let primaryQuoteSum = 0n;
  let standbyQuoteSum = 0n;

  for (const hall of input.halls) {
    if (!hall || typeof hall.hallId !== 'string' || hall.hallId.trim().length === 0) {
      throw new BanquetRosterError('INVALID_HALL', 'Each hall requires a non-empty hallId');
    }
    if (typeof hall.hallName !== 'string' || !hall.hallName.trim()) {
      throw new BanquetRosterError('INVALID_HALL', `Hall "${hall.hallId}" requires a non-empty hallName`);
    }
    const normHallId = hall.hallId.trim().toLowerCase();
    if (seenHallIds.has(normHallId)) {
      throw new BanquetRosterError('INVALID_HALL', `Duplicate hallId "${hall.hallId}" in event`);
    }
    seenHallIds.add(normHallId);

    if (!Number.isInteger(hall.guestCount) || hall.guestCount < 1 || hall.guestCount > 100_000) {
      throw new BanquetRosterError(
        'INVALID_GUEST_COUNT',
        `Hall "${hall.hallId}" guestCount must be a positive integer`
      );
    }
    if (
      !Number.isInteger(hall.shiftDurationHours) ||
      hall.shiftDurationHours < 1 ||
      hall.shiftDurationHours > 16
    ) {
      throw new BanquetRosterError(
        'INVALID_HALL',
        `Hall "${hall.hallId}" shiftDurationHours must be an integer 1..16`
      );
    }

    const guestsPerCrew = hall.guestsPerCrewMember ?? DEFAULT_GUESTS_PER_CREW;
    if (!Number.isInteger(guestsPerCrew) || guestsPerCrew < 1 || guestsPerCrew > 100) {
      throw new BanquetRosterError(
        'INVALID_HALL',
        `Hall "${hall.hallId}" guestsPerCrewMember must be an integer 1..100`
      );
    }

    const mix = hall.roleMixBps ?? DEFAULT_ROLE_MIX_BPS;
    validateRoleMixBps(mix);

    // Ensure at least 1 supervisor when hall primary seats > 0
    const rawPrimarySeats = Math.max(2, Math.ceil(hall.guestCount / guestsPerCrew));
    const byRolePrimary = distributeSeatsByRole(rawPrimarySeats, mix);
    if (byRolePrimary.SUPERVISOR === 0) {
      // Shift 1 seat from largest role to SUPERVISOR to maintain on-floor command
      let largestRole: BanquetRoleCode = 'STEWARD';
      for (const r of BANQUET_ROLES) {
        if (byRolePrimary[r] > byRolePrimary[largestRole]) largestRole = r;
      }
      if (byRolePrimary[largestRole] > 0) {
        byRolePrimary[largestRole] -= 1;
        byRolePrimary.SUPERVISOR += 1;
      }
    }

    const standbySeats = computeStandbyBufferSeats(rawPrimarySeats, standbyBufferBps);
    const byRoleStandby = distributeSeatsByRole(standbySeats, mix);
    const byRoleTotal: Record<BanquetRoleCode, number> = {
      STEWARD: byRolePrimary.STEWARD + byRoleStandby.STEWARD,
      CHEF: byRolePrimary.CHEF + byRoleStandby.CHEF,
      HOUSEKEEPING: byRolePrimary.HOUSEKEEPING + byRoleStandby.HOUSEKEEPING,
      VALET: byRolePrimary.VALET + byRoleStandby.VALET,
      SUPERVISOR: byRolePrimary.SUPERVISOR + byRoleStandby.SUPERVISOR,
    };

    const hoursBig = BigInt(hall.shiftDurationHours);
    let hallPrimaryPaise = 0n;
    let hallStandbyPaise = 0n;

    for (const role of BANQUET_ROLES) {
      const rate = ratesByRole[role];
      hallPrimaryPaise += BigInt(byRolePrimary[role]) * hoursBig * rate;
      hallStandbyPaise += BigInt(byRoleStandby[role]) * hoursBig * rate;

      aggPrimary[role] += byRolePrimary[role];
      aggStandby[role] += byRoleStandby[role];
      aggTotal[role] += byRoleTotal[role];
    }

    const hallSubtotalPaise = hallPrimaryPaise + hallStandbyPaise;
    primaryQuoteSum += hallPrimaryPaise;
    standbyQuoteSum += hallStandbyPaise;
    totalGuests += hall.guestCount;
    totalPrimarySeats += rawPrimarySeats;
    totalStandbySeats += standbySeats;

    hallBreakdowns.push({
      hallId: hall.hallId.trim(),
      hallName: hall.hallName.trim(),
      guestCount: hall.guestCount,
      shiftDurationHours: hall.shiftDurationHours,
      primarySeats: rawPrimarySeats,
      standbySeats,
      totalSeats: rawPrimarySeats + standbySeats,
      byRolePrimary,
      byRoleStandby,
      byRoleTotal,
      hallPrimaryQuotePaise: hallPrimaryPaise.toString(10),
      hallStandbyQuotePaise: hallStandbyPaise.toString(10),
      hallSubtotalPaise: hallSubtotalPaise.toString(10),
    });
  }

  // Also enforce global ceil standby guarantee across totalPrimarySeats
  const minGlobalStandby = computeStandbyBufferSeats(totalPrimarySeats, standbyBufferBps);
  const subtotalPaise = primaryQuoteSum + standbyQuoteSum;
  const gstPaise = (subtotalPaise * BigInt(gstBps)) / 10_000n;
  const totalQuotePaise = subtotalPaise + gstPaise;

  // Multi-hall per-hall ceil sum is always >= global ceil(sum * bps)
  if (totalStandbySeats < minGlobalStandby) {
    throw new BanquetRosterError(
      'STANDBY_BUFFER_BELOW_MINIMUM',
      'Global standby reserve invariant failed'
    );
  }

  return {
    eventId: input.eventId.trim(),
    tenantId: input.tenantId.trim(),
    standbyBufferBps,
    gstBps,
    totalGuests,
    totalPrimarySeats,
    totalStandbySeats,
    totalDispatchedSeats: totalPrimarySeats + totalStandbySeats,
    aggregateByRolePrimary: aggPrimary,
    aggregateByRoleStandby: aggStandby,
    aggregateByRoleTotal: aggTotal,
    halls: hallBreakdowns,
    quote: {
      currency: 'INR',
      primarySubtotalPaise: primaryQuoteSum.toString(10),
      standbySubtotalPaise: standbyQuoteSum.toString(10),
      subtotalPaise: subtotalPaise.toString(10),
      gstPaise: gstPaise.toString(10),
      totalQuotePaise: totalQuotePaise.toString(10),
      workerFeePaise: '0',
    },
  };
}
