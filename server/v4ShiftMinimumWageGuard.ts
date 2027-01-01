import crypto from 'node:crypto';

/**
 * AtithiOps V4 Statutory Minimum-Wage Floor & Overtime Guard
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - INR `BigInt` paise & integer minutes ONLY — never float arithmetic.
 *   - Rs. 0 worker fee (`platformFeePaise === 0n`) forever; zero wallet deductions.
 *   - Unverified baseline schedules are explicitly stamped `gazetteVerified: false`
 *     until replaced with verified State Labour Department Gazette citations.
 */

export type SkillTier =
  | 'UNSKILLED'
  | 'SEMI_SKILLED'
  | 'SKILLED'
  | 'HIGHLY_SKILLED';

export type ZoneCode = 'ZONE_A' | 'ZONE_B' | 'ZONE_C';

export type WageGuardErrorCode =
  | 'UNKNOWN_STATE_OR_ZONE'
  | 'INVALID_SKILL_TIER'
  | 'INVALID_DURATION'
  | 'FLOAT_OR_INVALID_PAISE'
  | 'WORKER_FEE_FORBIDDEN'
  | 'BELOW_MINIMUM_WAGE'
  | 'UNVERIFIED_GAZETTE_BLOCKED';

export class MinimumWageGuardError extends Error {
  readonly code: WageGuardErrorCode;
  readonly shortfallPaise?: bigint;
  readonly requiredMinimumPaise?: bigint;

  constructor(
    code: WageGuardErrorCode,
    message: string,
    details?: { shortfallPaise?: bigint; requiredMinimumPaise?: bigint }
  ) {
    super(message);
    this.name = 'MinimumWageGuardError';
    this.code = code;
    if (details?.shortfallPaise !== undefined) {
      this.shortfallPaise = details.shortfallPaise;
    }
    if (details?.requiredMinimumPaise !== undefined) {
      this.requiredMinimumPaise = details.requiredMinimumPaise;
    }
  }
}

export const ALL_SKILL_TIERS: readonly SkillTier[] = Object.freeze([
  'UNSKILLED',
  'SEMI_SKILLED',
  'SKILLED',
  'HIGHLY_SKILLED',
]);

export const STANDARD_SHIFT_MINUTES = 480n; // 8 hours
export const DAILY_OT_THRESHOLD_MINUTES = 540n; // 9 hours/day
export const WEEKLY_OT_THRESHOLD_MINUTES = 2_880n; // 48 hours/week
export const MAX_SINGLE_SHIFT_MINUTES = 1_440n; // 24 hours sanity bound

export interface StateZoneRateEntry {
  readonly stateCode: string;
  readonly zoneCode: ZoneCode;
  readonly dailyBaseFloorPaiseByTier: Readonly<Record<SkillTier, bigint>>;
  readonly gazetteVerified: boolean;
  readonly gazetteNotificationRef?: string;
  readonly scheduleSourceNote: string;
}

export interface StateZoneScheduleOverride {
  readonly stateCode: string;
  readonly zoneCode: ZoneCode;
  readonly dailyBaseFloorPaiseByTier: Readonly<Record<SkillTier, bigint>>;
  readonly gazetteVerified?: boolean;
  readonly gazetteNotificationRef?: string;
}

export interface ShiftWageEvaluationInput {
  readonly stateCode: string;
  readonly zoneCode: string;
  readonly skillTier: SkillTier;
  readonly shiftMinutes: bigint;
  readonly priorWeeklyMinutes?: bigint;
  readonly offeredGrossPayPaise: bigint;
  readonly platformFeePaise: bigint;
  readonly requireVerifiedGazette?: boolean;
  readonly schedule?: ReadonlyMap<string, StateZoneRateEntry>;
}

export interface ShiftWageEvaluationResult {
  readonly compliant: boolean;
  readonly stateCode: string;
  readonly zoneCode: ZoneCode;
  readonly skillTier: SkillTier;
  readonly shiftMinutes: bigint;
  readonly regularMinutes: bigint;
  readonly overtimeMinutes: bigint;
  readonly regularFloorPaise: bigint;
  readonly overtimeFloorPaise: bigint;
  readonly requiredMinimumPaise: bigint;
  readonly offeredGrossPayPaise: bigint;
  readonly platformFeePaise: 0n;
  readonly shortfallPaise: bigint;
  readonly gazetteVerified: boolean;
  readonly warnings: readonly string[];
  readonly auditHashSha256: string;
}

const DEFAULT_DRAFT_ENTRIES: readonly Readonly<{
  stateCode: string;
  zoneCode: ZoneCode;
  floors: Readonly<Record<SkillTier, bigint>>;
}>[] = [
  {
    stateCode: 'AP',
    zoneCode: 'ZONE_A',
    floors: {
      UNSKILLED: 52_000n,
      SEMI_SKILLED: 58_000n,
      SKILLED: 66_000n,
      HIGHLY_SKILLED: 76_000n,
    },
  },
  {
    stateCode: 'AP',
    zoneCode: 'ZONE_B',
    floors: {
      UNSKILLED: 48_000n,
      SEMI_SKILLED: 54_000n,
      SKILLED: 61_000n,
      HIGHLY_SKILLED: 70_000n,
    },
  },
  {
    stateCode: 'TS',
    zoneCode: 'ZONE_A',
    floors: {
      UNSKILLED: 55_000n,
      SEMI_SKILLED: 62_000n,
      SKILLED: 70_000n,
      HIGHLY_SKILLED: 80_000n,
    },
  },
  {
    stateCode: 'MH',
    zoneCode: 'ZONE_A',
    floors: {
      UNSKILLED: 60_000n,
      SEMI_SKILLED: 68_000n,
      SKILLED: 76_000n,
      HIGHLY_SKILLED: 88_000n,
    },
  },
  {
    stateCode: 'KA',
    zoneCode: 'ZONE_A',
    floors: {
      UNSKILLED: 58_000n,
      SEMI_SKILLED: 65_000n,
      SKILLED: 74_000n,
      HIGHLY_SKILLED: 85_000n,
    },
  },
  {
    stateCode: 'DL',
    zoneCode: 'ZONE_A',
    floors: {
      UNSKILLED: 70_000n,
      SEMI_SKILLED: 78_000n,
      SKILLED: 86_000n,
      HIGHLY_SKILLED: 95_000n,
    },
  },
];

function scheduleKey(stateCode: string, zoneCode: string): string {
  return `${stateCode.trim().toUpperCase()}::${zoneCode.trim().toUpperCase()}`;
}

function requireBigInt(
  value: unknown,
  field: string,
  errorCode: WageGuardErrorCode,
  options?: { min?: bigint; max?: bigint }
): bigint {
  if (typeof value !== 'bigint') {
    throw new MinimumWageGuardError(
      errorCode,
      `Field "${field}" must be a BigInt integer (floats/NaN/non-bigint forbidden).`
    );
  }
  const min = options?.min ?? 0n;
  if (value < min) {
    throw new MinimumWageGuardError(
      errorCode,
      `Field "${field}" must be >= ${min.toString()}n.`
    );
  }
  if (options?.max !== undefined && value > options.max) {
    throw new MinimumWageGuardError(
      errorCode,
      `Field "${field}" exceeds maximum ${options.max.toString()}n.`
    );
  }
  return value;
}

function isValidZoneCode(raw: string): raw is ZoneCode {
  return raw === 'ZONE_A' || raw === 'ZONE_B' || raw === 'ZONE_C';
}

export function loadStateZoneRateSchedule(
  overrides?: readonly StateZoneScheduleOverride[]
): ReadonlyMap<string, StateZoneRateEntry> {
  const map = new Map<string, StateZoneRateEntry>();

  for (const item of DEFAULT_DRAFT_ENTRIES) {
    const entry: StateZoneRateEntry = Object.freeze({
      stateCode: item.stateCode,
      zoneCode: item.zoneCode,
      dailyBaseFloorPaiseByTier: Object.freeze({ ...item.floors }),
      gazetteVerified: false,
      scheduleSourceNote: 'UNVERIFIED_BASELINE_REQUIRES_STATE_GAZETTE_REVIEW',
    });
    map.set(scheduleKey(item.stateCode, item.zoneCode), entry);
  }

  if (overrides) {
    for (const ov of overrides) {
      const state = ov.stateCode.trim().toUpperCase();
      const zone = ov.zoneCode.trim().toUpperCase();
      if (!/^[A-Z]{2,3}$/.test(state) || !isValidZoneCode(zone)) {
        throw new MinimumWageGuardError(
          'UNKNOWN_STATE_OR_ZONE',
          `Invalid schedule override key "${ov.stateCode}:${ov.zoneCode}".`
        );
      }
      for (const tier of ALL_SKILL_TIERS) {
        requireBigInt(
          ov.dailyBaseFloorPaiseByTier[tier],
          `${state}.${zone}.${tier}`,
          'FLOAT_OR_INVALID_PAISE',
          { min: 1n }
        );
      }
      const ref = ov.gazetteNotificationRef?.trim() ?? '';
      // Never stamp gazetteVerified=true without an explicit gazette citation ref.
      const verified = Boolean(ov.gazetteVerified && ref.length >= 6);
      map.set(
        scheduleKey(state, zone),
        Object.freeze({
          stateCode: state,
          zoneCode: zone,
          dailyBaseFloorPaiseByTier: Object.freeze({
            ...ov.dailyBaseFloorPaiseByTier,
          }),
          gazetteVerified: verified,
          ...(ref ? { gazetteNotificationRef: ref } : {}),
          scheduleSourceNote: verified
            ? `VERIFIED_GAZETTE:${ref}`
            : 'UNVERIFIED_BASELINE_REQUIRES_STATE_GAZETTE_REVIEW',
        })
      );
    }
  }

  return map;
}

function assertRateEntryWellFormed(
  entry: StateZoneRateEntry,
  stateCode: string,
  zoneCode: string
): void {
  if (
    typeof entry !== 'object' ||
    entry === null ||
    entry.stateCode !== stateCode ||
    entry.zoneCode !== zoneCode ||
    !isValidZoneCode(entry.zoneCode) ||
    typeof entry.gazetteVerified !== 'boolean'
  ) {
    throw new MinimumWageGuardError(
      'UNKNOWN_STATE_OR_ZONE',
      `Schedule entry for ${stateCode}/${zoneCode} is malformed or keyed inconsistently.`
    );
  }
  for (const tier of ALL_SKILL_TIERS) {
    requireBigInt(
      entry.dailyBaseFloorPaiseByTier?.[tier],
      `${stateCode}.${zoneCode}.${tier}`,
      'FLOAT_OR_INVALID_PAISE',
      { min: 1n }
    );
  }
  if (
    entry.gazetteVerified === true &&
    (entry.gazetteNotificationRef ?? '').trim().length < 6
  ) {
    throw new MinimumWageGuardError(
      'UNVERIFIED_GAZETTE_BLOCKED',
      `Schedule ${stateCode}/${zoneCode} claims gazette verification without a citation reference.`
    );
  }
}

export function ceilDivBigInt(numerator: bigint, denominator: bigint): bigint {
  if (numerator === 0n) return 0n;
  return (numerator + denominator - 1n) / denominator;
}

export function evaluateShiftMinimumWage(
  input: ShiftWageEvaluationInput
): ShiftWageEvaluationResult {
  const stateCode =
    typeof input.stateCode === 'string' ? input.stateCode.trim().toUpperCase() : '';
  const zoneCodeRaw =
    typeof input.zoneCode === 'string' ? input.zoneCode.trim().toUpperCase() : '';
  if (!stateCode || !zoneCodeRaw) {
    throw new MinimumWageGuardError(
      'UNKNOWN_STATE_OR_ZONE',
      'Missing required stateCode or zoneCode.'
    );
  }

  const schedule = input.schedule ?? loadStateZoneRateSchedule();
  const rateEntry = schedule.get(scheduleKey(stateCode, zoneCodeRaw));
  if (!rateEntry) {
    throw new MinimumWageGuardError(
      'UNKNOWN_STATE_OR_ZONE',
      `No minimum-wage schedule found for ${stateCode}/${zoneCodeRaw}.`
    );
  }
  // Caller-supplied schedules bypass loadStateZoneRateSchedule's validation, so the
  // entry actually used must be re-validated here. Without this, zero or negative
  // floors made any payout (including Rs. 0) compliant.
  assertRateEntryWellFormed(rateEntry, stateCode, zoneCodeRaw);

  if (!ALL_SKILL_TIERS.includes(input.skillTier)) {
    throw new MinimumWageGuardError(
      'INVALID_SKILL_TIER',
      `Unsupported hospitality skill tier: ${String(input.skillTier)}.`
    );
  }

  const shiftMinutes = requireBigInt(
    input.shiftMinutes,
    'shiftMinutes',
    'INVALID_DURATION',
    { min: 1n, max: MAX_SINGLE_SHIFT_MINUTES }
  );
  const priorWeeklyMinutes =
    input.priorWeeklyMinutes !== undefined
      ? requireBigInt(
          input.priorWeeklyMinutes,
          'priorWeeklyMinutes',
          'INVALID_DURATION',
          { min: 0n, max: 10_080n }
        )
      : 0n;

  const offeredGrossPayPaise = requireBigInt(
    input.offeredGrossPayPaise,
    'offeredGrossPayPaise',
    'FLOAT_OR_INVALID_PAISE',
    { min: 0n }
  );
  const platformFeePaise = requireBigInt(
    input.platformFeePaise,
    'platformFeePaise',
    'FLOAT_OR_INVALID_PAISE',
    { min: 0n }
  );
  if (platformFeePaise !== 0n) {
    throw new MinimumWageGuardError(
      'WORKER_FEE_FORBIDDEN',
      'Worker fee deduction is permanently forbidden (platformFeePaise must be 0n).'
    );
  }

  if (input.requireVerifiedGazette && !rateEntry.gazetteVerified) {
    throw new MinimumWageGuardError(
      'UNVERIFIED_GAZETTE_BLOCKED',
      `Production gazette check failed: ${rateEntry.stateCode}/${rateEntry.zoneCode} schedule is unverified.`
    );
  }

  // Compute regular vs 2x statutory overtime minutes without double-counting:
  // Any minute above 9h/day (540n) OR pushing weekly hours past 48h/week (2880n) is 2x overtime.
  const dailyRegularCap =
    shiftMinutes <= DAILY_OT_THRESHOLD_MINUTES
      ? shiftMinutes
      : DAILY_OT_THRESHOLD_MINUTES;
  const remainingWeeklyRegular =
    priorWeeklyMinutes >= WEEKLY_OT_THRESHOLD_MINUTES
      ? 0n
      : WEEKLY_OT_THRESHOLD_MINUTES - priorWeeklyMinutes;
  const regularMinutes =
    dailyRegularCap <= remainingWeeklyRegular
      ? dailyRegularCap
      : remainingWeeklyRegular;
  const overtimeMinutes = shiftMinutes - regularMinutes;

  const dailyBasePaise = rateEntry.dailyBaseFloorPaiseByTier[input.skillTier];
  const regularFloorPaise = ceilDivBigInt(
    dailyBasePaise * regularMinutes,
    STANDARD_SHIFT_MINUTES
  );
  const overtimeFloorPaise = ceilDivBigInt(
    dailyBasePaise * overtimeMinutes * 2n,
    STANDARD_SHIFT_MINUTES
  );
  const requiredMinimumPaise = regularFloorPaise + overtimeFloorPaise;

  const shortfallPaise =
    offeredGrossPayPaise < requiredMinimumPaise
      ? requiredMinimumPaise - offeredGrossPayPaise
      : 0n;
  const compliant = shortfallPaise === 0n;

  const warnings = rateEntry.gazetteVerified
    ? Object.freeze([] as string[])
    : Object.freeze(['GAZETTE_RATE_UNVERIFIED_REQUIRES_LEGAL_REVIEW']);

  const canonical = [
    rateEntry.stateCode,
    rateEntry.zoneCode,
    input.skillTier,
    shiftMinutes.toString(),
    priorWeeklyMinutes.toString(),
    regularMinutes.toString(),
    overtimeMinutes.toString(),
    regularFloorPaise.toString(),
    overtimeFloorPaise.toString(),
    requiredMinimumPaise.toString(),
    offeredGrossPayPaise.toString(),
    '0',
    shortfallPaise.toString(),
    String(rateEntry.gazetteVerified),
    String(compliant),
  ].join('|');

  const auditHashSha256 = crypto
    .createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return Object.freeze({
    compliant,
    stateCode: rateEntry.stateCode,
    zoneCode: rateEntry.zoneCode,
    skillTier: input.skillTier,
    shiftMinutes,
    regularMinutes,
    overtimeMinutes,
    regularFloorPaise,
    overtimeFloorPaise,
    requiredMinimumPaise,
    offeredGrossPayPaise,
    platformFeePaise: 0n,
    shortfallPaise,
    gazetteVerified: rateEntry.gazetteVerified,
    warnings,
    auditHashSha256,
  });
}

export function enforceShiftMinimumWageFloor(
  input: ShiftWageEvaluationInput
): ShiftWageEvaluationResult {
  const result = evaluateShiftMinimumWage(input);
  if (!result.compliant) {
    throw new MinimumWageGuardError(
      'BELOW_MINIMUM_WAGE',
      `Offered pay (${result.offeredGrossPayPaise}n paise) is below statutory floor (${result.requiredMinimumPaise}n paise) by ${result.shortfallPaise}n paise.`,
      {
        shortfallPaise: result.shortfallPaise,
        requiredMinimumPaise: result.requiredMinimumPaise,
      }
    );
  }
  return result;
}
