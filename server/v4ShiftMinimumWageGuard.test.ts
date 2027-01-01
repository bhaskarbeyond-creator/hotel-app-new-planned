import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MinimumWageGuardError,
  enforceShiftMinimumWageFloor,
  evaluateShiftMinimumWage,
  loadStateZoneRateSchedule,
} from './v4ShiftMinimumWageGuard';

test('1. Compliant 8h daily shift clears minimum wage floor with 0 shortfall', () => {
  // AP ZONE_A SKILLED baseline = 66_000n paise per 8h (480n min)
  const res = enforceShiftMinimumWageFloor({
    stateCode: 'ap',
    zoneCode: 'zone_a',
    skillTier: 'SKILLED',
    shiftMinutes: 480n,
    offeredGrossPayPaise: 66_000n,
    platformFeePaise: 0n,
  });

  assert.equal(res.compliant, true);
  assert.equal(res.shortfallPaise, 0n);
  assert.equal(res.regularMinutes, 480n);
  assert.equal(res.overtimeMinutes, 0n);
  assert.equal(res.requiredMinimumPaise, 66_000n);
  assert.equal(res.platformFeePaise, 0n);
});

test('2. Below-floor pay rejects with exact BigInt shortfallPaise', () => {
  const evalRes = evaluateShiftMinimumWage({
    stateCode: 'MH',
    zoneCode: 'ZONE_A',
    skillTier: 'UNSKILLED',
    shiftMinutes: 480n,
    offeredGrossPayPaise: 59_500n, // 500n short of 60_000n
    platformFeePaise: 0n,
  });
  assert.equal(evalRes.compliant, false);
  assert.equal(evalRes.shortfallPaise, 500n);
  assert.equal(evalRes.requiredMinimumPaise, 60_000n);

  assert.throws(
    () =>
      enforceShiftMinimumWageFloor({
        stateCode: 'MH',
        zoneCode: 'ZONE_A',
        skillTier: 'UNSKILLED',
        shiftMinutes: 480n,
        offeredGrossPayPaise: 59_500n,
        platformFeePaise: 0n,
      }),
    (err: unknown) =>
      err instanceof MinimumWageGuardError &&
      err.code === 'BELOW_MINIMUM_WAGE' &&
      err.shortfallPaise === 500n &&
      err.requiredMinimumPaise === 60_000n
  );
});

test('3. 2x statutory overtime applies strictly past 9h/day (540n min)', () => {
  // Base 48_000n for 8h (480n) => 6_000n/h.
  // 10h shift (600n min) = 9h regular (54_000n) + 1h OT @ 2x (12_000n) = 66_000n
  const res = enforceShiftMinimumWageFloor({
    stateCode: 'AP',
    zoneCode: 'ZONE_B',
    skillTier: 'UNSKILLED',
    shiftMinutes: 600n,
    offeredGrossPayPaise: 66_000n,
    platformFeePaise: 0n,
  });

  assert.equal(res.regularMinutes, 540n);
  assert.equal(res.overtimeMinutes, 60n);
  assert.equal(res.regularFloorPaise, 54_000n);
  assert.equal(res.overtimeFloorPaise, 12_000n);
  assert.equal(res.requiredMinimumPaise, 66_000n);
});

test('4. 2x statutory overtime applies past 48h/week (2880n min) even on short daily shift', () => {
  // Prior weekly = 46h (2760n min). New 4h shift (240n min): 2h regular + 2h OT @ 2x.
  // Base AP ZONE_B UNSKILLED = 48_000n/8h = 6_000n/h.
  // 2h reg (12_000n) + 2h OT@2x (24_000n) = 36_000n required.
  const res = evaluateShiftMinimumWage({
    stateCode: 'AP',
    zoneCode: 'ZONE_B',
    skillTier: 'UNSKILLED',
    shiftMinutes: 240n,
    priorWeeklyMinutes: 2_760n,
    offeredGrossPayPaise: 30_000n,
    platformFeePaise: 0n,
  });

  assert.equal(res.regularMinutes, 120n);
  assert.equal(res.overtimeMinutes, 120n);
  assert.equal(res.regularFloorPaise, 12_000n);
  assert.equal(res.overtimeFloorPaise, 24_000n);
  assert.equal(res.requiredMinimumPaise, 36_000n);
  assert.equal(res.compliant, false);
  assert.equal(res.shortfallPaise, 6_000n);
});

test('5. Non-zero worker platformFeePaise fails closed with WORKER_FEE_FORBIDDEN', () => {
  assert.throws(
    () =>
      enforceShiftMinimumWageFloor({
        stateCode: 'AP',
        zoneCode: 'ZONE_A',
        skillTier: 'UNSKILLED',
        shiftMinutes: 480n,
        offeredGrossPayPaise: 60_000n,
        platformFeePaise: 1n,
      }),
    (err: unknown) =>
      err instanceof MinimumWageGuardError && err.code === 'WORKER_FEE_FORBIDDEN'
  );
});

test('6. Unverified baseline schedule carries warning flag and blocks when requireVerifiedGazette=true', () => {
  const unverified = evaluateShiftMinimumWage({
    stateCode: 'AP',
    zoneCode: 'ZONE_A',
    skillTier: 'UNSKILLED',
    shiftMinutes: 480n,
    offeredGrossPayPaise: 52_000n,
    platformFeePaise: 0n,
  });
  assert.equal(unverified.gazetteVerified, false);
  assert.deepEqual(unverified.warnings, [
    'GAZETTE_RATE_UNVERIFIED_REQUIRES_LEGAL_REVIEW',
  ]);

  assert.throws(
    () =>
      evaluateShiftMinimumWage({
        stateCode: 'AP',
        zoneCode: 'ZONE_A',
        skillTier: 'UNSKILLED',
        shiftMinutes: 480n,
        offeredGrossPayPaise: 52_000n,
        platformFeePaise: 0n,
        requireVerifiedGazette: true,
      }),
    (err: unknown) =>
      err instanceof MinimumWageGuardError &&
      err.code === 'UNVERIFIED_GAZETTE_BLOCKED'
  );

  // Explicit verified override clears warning and passes production gate.
  const verifiedSchedule = loadStateZoneRateSchedule([
    {
      stateCode: 'AP',
      zoneCode: 'ZONE_A',
      gazetteVerified: true,
      gazetteNotificationRef: 'G.O.Ms.No.42-LABOUR-2026',
      dailyBaseFloorPaiseByTier: {
        UNSKILLED: 55_000n,
        SEMI_SKILLED: 61_000n,
        SKILLED: 69_000n,
        HIGHLY_SKILLED: 79_000n,
      },
    },
  ]);
  const verifiedRes = enforceShiftMinimumWageFloor({
    stateCode: 'AP',
    zoneCode: 'ZONE_A',
    skillTier: 'UNSKILLED',
    shiftMinutes: 480n,
    offeredGrossPayPaise: 55_000n,
    platformFeePaise: 0n,
    requireVerifiedGazette: true,
    schedule: verifiedSchedule,
  });
  assert.equal(verifiedRes.gazetteVerified, true);
  assert.deepEqual(verifiedRes.warnings, []);
});

test('7. Unknown state or zone code fails closed with UNKNOWN_STATE_OR_ZONE', () => {
  assert.throws(
    () =>
      evaluateShiftMinimumWage({
        stateCode: 'ZZ',
        zoneCode: 'ZONE_A',
        skillTier: 'UNSKILLED',
        shiftMinutes: 480n,
        offeredGrossPayPaise: 80_000n,
        platformFeePaise: 0n,
      }),
    (err: unknown) =>
      err instanceof MinimumWageGuardError && err.code === 'UNKNOWN_STATE_OR_ZONE'
  );

  assert.throws(
    () =>
      evaluateShiftMinimumWage({
        stateCode: 'AP',
        zoneCode: 'ZONE_X',
        skillTier: 'UNSKILLED',
        shiftMinutes: 480n,
        offeredGrossPayPaise: 80_000n,
        platformFeePaise: 0n,
      }),
    (err: unknown) =>
      err instanceof MinimumWageGuardError && err.code === 'UNKNOWN_STATE_OR_ZONE'
  );
});

test('8. Negative, NaN, float, and zero shift duration fail closed', () => {
  for (const badDuration of [
    0n,
    -60n,
    Number.NaN as unknown as bigint,
    480 as unknown as bigint,
    12.5 as unknown as bigint,
  ]) {
    assert.throws(
      () =>
        evaluateShiftMinimumWage({
          stateCode: 'AP',
          zoneCode: 'ZONE_A',
          skillTier: 'UNSKILLED',
          shiftMinutes: badDuration,
          offeredGrossPayPaise: 60_000n,
          platformFeePaise: 0n,
        }),
      (err: unknown) =>
        err instanceof MinimumWageGuardError && err.code === 'INVALID_DURATION'
    );
  }
});

test('9. BigInt pro-rata ceiling rounding never rounds worker floor down by even 1 paisa', () => {
  // Base = 52_000n per 480n min => 52_000n * 100n / 480n = 10_833.333... -> MUST ceil to 10_834n!
  const exactCeil = evaluateShiftMinimumWage({
    stateCode: 'AP',
    zoneCode: 'ZONE_A',
    skillTier: 'UNSKILLED',
    shiftMinutes: 100n,
    offeredGrossPayPaise: 10_833n,
    platformFeePaise: 0n,
  });
  assert.equal(exactCeil.requiredMinimumPaise, 10_834n);
  assert.equal(exactCeil.compliant, false);
  assert.equal(exactCeil.shortfallPaise, 1n);
});

test('10. Deterministic SHA-256 audit hash is reproducible and tamper-evident', () => {
  const input = {
    stateCode: 'DL',
    zoneCode: 'ZONE_A',
    skillTier: 'HIGHLY_SKILLED' as const,
    shiftMinutes: 540n,
    priorWeeklyMinutes: 1_200n,
    offeredGrossPayPaise: 110_000n,
    platformFeePaise: 0n,
  };
  const a = evaluateShiftMinimumWage(input);
  const b = evaluateShiftMinimumWage(input);
  assert.equal(a.auditHashSha256, b.auditHashSha256);
  assert.match(a.auditHashSha256, /^[0-9a-f]{64}$/);

  const c = evaluateShiftMinimumWage({ ...input, offeredGrossPayPaise: 110_001n });
  assert.notEqual(a.auditHashSha256, c.auditHashSha256);
});

// ---------------------------------------------------------------------------
// Audit-fix regressions: caller-supplied schedules are validated before use.
// ---------------------------------------------------------------------------

const wageBaseInput = {
  stateCode: 'AP',
  zoneCode: 'ZONE_A',
  skillTier: 'UNSKILLED' as const,
  shiftMinutes: 480n,
  offeredGrossPayPaise: 0n,
  platformFeePaise: 0n,
};

function scheduleWith(entry: Record<string, unknown>): never {
  return new Map([['AP::ZONE_A', entry]]) as never;
}

test('R1. Zero-floor caller schedule cannot make a Rs. 0 payout compliant', () => {
  const schedule = scheduleWith({
    stateCode: 'AP',
    zoneCode: 'ZONE_A',
    dailyBaseFloorPaiseByTier: { UNSKILLED: 0n, SEMI_SKILLED: 0n, SKILLED: 0n, HIGHLY_SKILLED: 0n },
    gazetteVerified: false,
    scheduleSourceNote: 'test',
  });
  assert.throws(
    () => evaluateShiftMinimumWage({ ...wageBaseInput, schedule }),
    (err: unknown) => err instanceof MinimumWageGuardError && err.code === 'FLOAT_OR_INVALID_PAISE'
  );
});

test('R2. Negative caller-supplied floor is rejected instead of lowering the requirement', () => {
  const schedule = scheduleWith({
    stateCode: 'AP',
    zoneCode: 'ZONE_A',
    dailyBaseFloorPaiseByTier: { UNSKILLED: -500_000n, SEMI_SKILLED: 1n, SKILLED: 1n, HIGHLY_SKILLED: 1n },
    gazetteVerified: false,
    scheduleSourceNote: 'test',
  });
  assert.throws(
    () => evaluateShiftMinimumWage({ ...wageBaseInput, schedule }),
    (err: unknown) => err instanceof MinimumWageGuardError && err.code === 'FLOAT_OR_INVALID_PAISE'
  );
});

test('R3. Schedule entry keyed to a different state/zone is rejected', () => {
  const schedule = scheduleWith({
    stateCode: 'MH',
    zoneCode: 'ZONE_A',
    dailyBaseFloorPaiseByTier: { UNSKILLED: 1n, SEMI_SKILLED: 1n, SKILLED: 1n, HIGHLY_SKILLED: 1n },
    gazetteVerified: false,
    scheduleSourceNote: 'test',
  });
  assert.throws(
    () => evaluateShiftMinimumWage({ ...wageBaseInput, schedule }),
    (err: unknown) => err instanceof MinimumWageGuardError && err.code === 'UNKNOWN_STATE_OR_ZONE'
  );
});

test('R4. Entry claiming gazetteVerified without a citation reference is blocked', () => {
  const schedule = scheduleWith({
    stateCode: 'AP',
    zoneCode: 'ZONE_A',
    dailyBaseFloorPaiseByTier: { UNSKILLED: 52_000n, SEMI_SKILLED: 58_000n, SKILLED: 66_000n, HIGHLY_SKILLED: 76_000n },
    gazetteVerified: true,
    scheduleSourceNote: 'test',
  });
  assert.throws(
    () => evaluateShiftMinimumWage({ ...wageBaseInput, schedule, requireVerifiedGazette: true }),
    (err: unknown) => err instanceof MinimumWageGuardError && err.code === 'UNVERIFIED_GAZETTE_BLOCKED'
  );
});
