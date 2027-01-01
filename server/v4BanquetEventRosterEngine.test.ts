/**
 * AtithiOps V4 — Unit Tests for `server/v4BanquetEventRosterEngine.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BanquetRosterError,
  BANQUET_ROLES,
  computeStandbyBufferSeats,
  parseStrictBigIntPaise,
  planBanquetEventRoster,
} from './v4BanquetEventRosterEngine';

const BASE_RATES = {
  STEWARD: 25_000n, // Rs 250/hr
  CHEF: 45_000n, // Rs 450/hr
  HOUSEKEEPING: 22_000n, // Rs 220/hr
  VALET: 28_000n, // Rs 280/hr
  SUPERVISOR: 55_000n, // Rs 550/hr
} as const;

test('[BANQUET-ROSTER-01] Module has zero external imports and ZERO Number() calls on money', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server/v4BanquetEventRosterEngine.ts'),
    'utf8'
  );
  const imports = [
    ...src.matchAll(/^\s*(?:import|export)\b[^;\n]*\bfrom\s+['"]([^'"]+)['"]/gm),
  ].map((m) => m[1]);
  assert.deepEqual(imports, []);
  assert.equal(/\bNumber\s*\(/.test(src), false, 'Must use zero Number() conversions');
});

test('[BANQUET-ROSTER-02] Scales multi-hall banquet headcount across all 5 roles with exact reconciliation', () => {
  const plan = planBanquetEventRoster({
    eventId: 'evt-hyd-wedding-01',
    tenantId: '11111111-1111-4111-8111-111111111111',
    hourlyRatePaiseByRole: BASE_RATES,
    halls: [
      {
        hallId: 'hall-grand-ballroom',
        hallName: 'Grand Ballroom',
        guestCount: 600,
        shiftDurationHours: 8,
      },
      {
        hallId: 'hall-lawn-pavilion',
        hallName: 'Lawn Pavilion',
        guestCount: 300,
        shiftDurationHours: 6,
      },
    ],
  });

  assert.equal(plan.totalGuests, 900);
  assert.equal(plan.halls.length, 2);
  // 600 / 15 = 40 primary -> ceil(40 * 10%) = 4 standby -> 44 total
  assert.equal(plan.halls[0].primarySeats, 40);
  assert.equal(plan.halls[0].standbySeats, 4);
  assert.equal(plan.halls[0].totalSeats, 44);
  // 300 / 15 = 20 primary -> ceil(20 * 10%) = 2 standby -> 22 total
  assert.equal(plan.halls[1].primarySeats, 20);
  assert.equal(plan.halls[1].standbySeats, 2);
  assert.equal(plan.halls[1].totalSeats, 22);

  assert.equal(plan.totalPrimarySeats, 60);
  assert.equal(plan.totalStandbySeats, 6);
  assert.equal(plan.totalDispatchedSeats, 66);

  // Per-role sums reconcile exactly to primary and total
  const rolePrimarySum = BANQUET_ROLES.reduce((acc, r) => acc + plan.aggregateByRolePrimary[r], 0);
  const roleTotalSum = BANQUET_ROLES.reduce((acc, r) => acc + plan.aggregateByRoleTotal[r], 0);
  assert.equal(rolePrimarySum, plan.totalPrimarySeats);
  assert.equal(roleTotalSum, plan.totalDispatchedSeats);
  assert.ok(plan.aggregateByRolePrimary.SUPERVISOR >= 2);
});

test('[BANQUET-ROSTER-03] Enforces mandatory >=10% ceiling standby buffer and blocks buffers < 1000 bps', () => {
  assert.equal(computeStandbyBufferSeats(1, 1000), 1);
  assert.equal(computeStandbyBufferSeats(10, 1000), 1);
  assert.equal(computeStandbyBufferSeats(11, 1000), 2);
  assert.equal(computeStandbyBufferSeats(25, 1000), 3);
  assert.equal(computeStandbyBufferSeats(25, 2000), 5);

  assert.throws(
    () =>
      planBanquetEventRoster({
        eventId: 'evt-underbuffer',
        tenantId: 't1',
        hourlyRatePaiseByRole: BASE_RATES,
        standbyBufferBps: 999,
        halls: [{ hallId: 'h1', hallName: 'Main', guestCount: 150, shiftDurationHours: 8 }],
      }),
    (err: unknown) => err instanceof BanquetRosterError && err.code === 'STANDBY_BUFFER_BELOW_MINIMUM'
  );
});

test('[BANQUET-ROSTER-04] Enforces exact BigInt paise shift quotes above Number.MAX_SAFE_INTEGER with zero drift', () => {
  const highRate = 9_007_199_254_740_993n; // > Number.MAX_SAFE_INTEGER
  const plan = planBanquetEventRoster({
    eventId: 'evt-bigint-precision',
    tenantId: 't1',
    gstBps: 1800,
    hourlyRatePaiseByRole: {
      STEWARD: highRate,
      CHEF: highRate,
      HOUSEKEEPING: highRate,
      VALET: highRate,
      SUPERVISOR: highRate,
    },
    halls: [{ hallId: 'h1', hallName: 'Summit Hall', guestCount: 150, shiftDurationHours: 8 }],
  });

  // 150/15 = 10 primary + 1 standby = 11 total seats * 8 hrs = 88 seat-hours
  const expectedSubtotal = 88n * highRate;
  const expectedGst = (expectedSubtotal * 1800n) / 10_000n;
  const expectedTotal = expectedSubtotal + expectedGst;

  assert.equal(plan.quote.subtotalPaise, expectedSubtotal.toString(10));
  assert.equal(plan.quote.gstPaise, expectedGst.toString(10));
  assert.equal(plan.quote.totalQuotePaise, expectedTotal.toString(10));
});

test('[BANQUET-ROSTER-05] Permanently enforces workerFeePaise === 0n and rejects non-zero worker fees', () => {
  const valid = planBanquetEventRoster({
    eventId: 'evt-zero-fee',
    tenantId: 't1',
    hourlyRatePaiseByRole: BASE_RATES,
    workerFeePaise: 0n,
    halls: [{ hallId: 'h1', hallName: 'Royal', guestCount: 150, shiftDurationHours: 8 }],
  });
  assert.equal(valid.quote.workerFeePaise, '0');

  for (const badFee of [1n, '500', -1n, 10]) {
    assert.throws(
      () =>
        planBanquetEventRoster({
          eventId: 'evt-fee-violation',
          tenantId: 't1',
          hourlyRatePaiseByRole: BASE_RATES,
          workerFeePaise: badFee,
          halls: [{ hallId: 'h1', hallName: 'Royal', guestCount: 150, shiftDurationHours: 8 }],
        }),
      (err: unknown) => err instanceof BanquetRosterError && err.code === 'WORKER_FEE_FORBIDDEN'
    );
  }
});

test('[BANQUET-ROSTER-06] Rejects invalid/float paise rates and invalid role-mix weights', () => {
  assert.throws(
    () => parseStrictBigIntPaise(123.45, 'rate'),
    (err: unknown) => err instanceof BanquetRosterError && err.code === 'INVALID_PAISE_AMOUNT'
  );
  assert.throws(
    () => parseStrictBigIntPaise('-100', 'rate'),
    (err: unknown) => err instanceof BanquetRosterError && err.code === 'INVALID_PAISE_AMOUNT'
  );

  // Role mix weights not summing to 10000
  assert.throws(
    () =>
      planBanquetEventRoster({
        eventId: 'evt-bad-mix',
        tenantId: 't1',
        hourlyRatePaiseByRole: BASE_RATES,
        halls: [
          {
            hallId: 'h1',
            hallName: 'Crystal',
            guestCount: 200,
            shiftDurationHours: 6,
            roleMixBps: {
              STEWARD: 5000,
              CHEF: 2000,
              HOUSEKEEPING: 1000,
              VALET: 1000,
              SUPERVISOR: 500, // sums to 9500
            },
          },
        ],
      }),
    (err: unknown) => err instanceof BanquetRosterError && err.code === 'INVALID_ROLE_MIX'
  );
});

test('[BANQUET-ROSTER-07] Rejects duplicate hallIds, empty halls, and invalid guest counts', () => {
  assert.throws(
    () =>
      planBanquetEventRoster({
        eventId: 'evt-empty-halls',
        tenantId: 't1',
        hourlyRatePaiseByRole: BASE_RATES,
        halls: [],
      }),
    (err: unknown) => err instanceof BanquetRosterError && err.code === 'INVALID_HALL'
  );

  assert.throws(
    () =>
      planBanquetEventRoster({
        eventId: 'evt-dup-halls',
        tenantId: 't1',
        hourlyRatePaiseByRole: BASE_RATES,
        halls: [
          { hallId: 'HALL-A', hallName: 'Hall A1', guestCount: 100, shiftDurationHours: 6 },
          { hallId: 'hall-a', hallName: 'Hall A2', guestCount: 100, shiftDurationHours: 6 },
        ],
      }),
    (err: unknown) => err instanceof BanquetRosterError && err.code === 'INVALID_HALL'
  );

  assert.throws(
    () =>
      planBanquetEventRoster({
        eventId: 'evt-zero-guests',
        tenantId: 't1',
        hourlyRatePaiseByRole: BASE_RATES,
        halls: [{ hallId: 'h1', hallName: 'Hall 1', guestCount: 0, shiftDurationHours: 6 }],
      }),
    (err: unknown) => err instanceof BanquetRosterError && err.code === 'INVALID_GUEST_COUNT'
  );
});
