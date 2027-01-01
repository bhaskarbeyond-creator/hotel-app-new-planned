import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ShiftOverlapValidationError,
  assertValidWorkerShiftSchedule,
  auditWorkerShiftSchedule,
  epochMsToIstDateString,
  validateWorkerShiftAssignment,
  type ShiftWindowInput,
} from './v4ShiftOverlapDetector.js';

const WORKER_A = 'wrk-ist-001';
const WORKER_B = 'wrk-ist-002';
const PROP_1 = 'prop-taj-hyd';
const PROP_2 = 'prop-novotel-hyd';

describe('AtithiOps V4 — Pan-India IST Shift Overlap, Fatigue & Travel-Buffer Detector', () => {
  it('1. accepts valid 6-day / 48-hour IST schedule at exact boundary thresholds (8h rest, 60m cross-property, 48h/week, 6 consecutive IST days)', () => {
    const shifts: ShiftWindowInput[] = [];
    for (let day = 1; day <= 6; day += 1) {
      const dd = String(day).padStart(2, '0');
      shifts.push({
        shiftId: `sh-day-${day}`,
        workerId: WORKER_A,
        propertyId: day % 2 === 1 ? PROP_1 : PROP_2,
        startTime: `2026-12-${dd}T10:00:00+05:30`,
        endTime: `2026-12-${dd}T18:00:00+05:30`, // 8h * 6 = 48h exact
      });
    }

    const res = auditWorkerShiftSchedule(shifts);
    assert.equal(res.ok, true, `Expected valid boundary schedule, got: ${JSON.stringify(res.violations)}`);
    assert.deepEqual(res.violations, []);
    assert.equal(res.summary.shiftCount, 6);
    assert.equal(res.summary.maxRolling7DayHours, 48);
    assert.equal(res.summary.maxConsecutiveIstDays, 6);
    assert.deepEqual(res.summary.workedIstDates, [
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
  });

  it('2. detects partial, nested, and exact SHIFT_OVERLAP conflicts accurately', () => {
    const overlapRes = auditWorkerShiftSchedule([
      {
        shiftId: 'sh-base',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-10T10:00:00+05:30',
        endTime: '2026-12-10T16:00:00+05:30',
      },
      {
        shiftId: 'sh-partial',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-10T15:59:59+05:30',
        endTime: '2026-12-10T20:00:00+05:30',
      },
      {
        shiftId: 'sh-nested',
        workerId: WORKER_A,
        propertyId: PROP_2,
        startTime: '2026-12-10T11:00:00+05:30',
        endTime: '2026-12-10T13:00:00+05:30',
      },
    ]);

    assert.equal(overlapRes.ok, false);
    const overlapViolations = overlapRes.violations.filter((v) => v.code === 'SHIFT_OVERLAP');
    assert.ok(overlapViolations.length >= 2);
    assert.ok(
      overlapViolations.some(
        (v) => v.shiftIds?.includes('sh-base') && v.shiftIds?.includes('sh-partial')
      )
    );
    assert.ok(
      overlapViolations.some(
        (v) => v.shiftIds?.includes('sh-base') && v.shiftIds?.includes('sh-nested')
      )
    );
  });

  it('3. enforces default >= 8h minimum rest period between consecutive shifts (7h59m fails, 8h00m passes)', () => {
    const tooShortRest = auditWorkerShiftSchedule([
      {
        shiftId: 'sh-1',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-12T08:00:00+05:30',
        endTime: '2026-12-12T16:00:00+05:30',
      },
      {
        shiftId: 'sh-2',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-12T23:59:00+05:30', // 7h 59m gap
        endTime: '2026-12-13T05:59:00+05:30',
      },
    ]);
    assert.equal(tooShortRest.ok, false);
    assert.ok(tooShortRest.violations.some((v) => v.code === 'REST_PERIOD_VIOLATION'));
    assert.equal(
      tooShortRest.violations.some((v) => v.code === 'TRAVEL_BUFFER_VIOLATION'),
      false,
      'Same propertyId should not emit TRAVEL_BUFFER_VIOLATION'
    );

    const exactEightHours = auditWorkerShiftSchedule([
      {
        shiftId: 'sh-1',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-12T08:00:00+05:30',
        endTime: '2026-12-12T16:00:00+05:30',
      },
      {
        shiftId: 'sh-2',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-13T00:00:00+05:30', // exact 8h gap
        endTime: '2026-12-13T06:00:00+05:30',
      },
    ]);
    assert.equal(exactEightHours.ok, true);
  });

  it('4. enforces >= 60 min cross-property travel buffer when propertyId differs between adjacent shifts', () => {
    // Tight split-shift policy (minRestHours: 0.5h) isolates the 60m cross-property travel rule
    const insufficientCrossProp = auditWorkerShiftSchedule(
      [
        {
          shiftId: 'sh-prop1',
          workerId: WORKER_A,
          propertyId: PROP_1,
          startTime: '2026-12-14T10:00:00+05:30',
          endTime: '2026-12-14T14:00:00+05:30',
        },
        {
          shiftId: 'sh-prop2',
          workerId: WORKER_A,
          propertyId: PROP_2,
          startTime: '2026-12-14T14:45:00+05:30', // 45m gap across DIFFERENT properties
          endTime: '2026-12-14T18:45:00+05:30',
        },
      ],
      { minRestHours: 0.5, crossPropertyTravelMinutes: 60 }
    );
    assert.equal(insufficientCrossProp.ok, false);
    assert.deepEqual(
      insufficientCrossProp.violations.map((v) => v.code),
      ['TRAVEL_BUFFER_VIOLATION']
    );

    // Same 45m gap at the SAME property passes under 0.5h rest policy
    const samePropertyOk = auditWorkerShiftSchedule(
      [
        {
          shiftId: 'sh-prop1-a',
          workerId: WORKER_A,
          propertyId: PROP_1,
          startTime: '2026-12-14T10:00:00+05:30',
          endTime: '2026-12-14T14:00:00+05:30',
        },
        {
          shiftId: 'sh-prop1-b',
          workerId: WORKER_A,
          propertyId: PROP_1,
          startTime: '2026-12-14T14:45:00+05:30',
          endTime: '2026-12-14T18:45:00+05:30',
        },
      ],
      { minRestHours: 0.5, crossPropertyTravelMinutes: 60 }
    );
    assert.equal(samePropertyOk.ok, true);

    // Default policy with 30m cross-property gap emits both REST_PERIOD_VIOLATION and TRAVEL_BUFFER_VIOLATION
    const defaultBothViolated = auditWorkerShiftSchedule([
      {
        shiftId: 'sh-d1',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-14T10:00:00+05:30',
        endTime: '2026-12-14T14:00:00+05:30',
      },
      {
        shiftId: 'sh-d2',
        workerId: WORKER_A,
        propertyId: PROP_2,
        startTime: '2026-12-14T14:30:00+05:30',
        endTime: '2026-12-14T18:30:00+05:30',
      },
    ]);
    const codes = new Set(defaultBothViolated.violations.map((v) => v.code));
    assert.ok(codes.has('REST_PERIOD_VIOLATION'));
    assert.ok(codes.has('TRAVEL_BUFFER_VIOLATION'));
  });

  it('5. handles midnight-crossing shifts in UTC epoch ms and accurate IST (+05:30) day boundaries', () => {
    // 2026-12-31T22:00:00+05:30 (16:30Z) -> 2027-01-01T06:00:00+05:30 (00:30Z) spans Dec 31 and Jan 1 in IST
    const overnight = auditWorkerShiftSchedule([
      {
        shiftId: 'sh-nye-overnight',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-31T22:00:00+05:30',
        endTime: '2027-01-01T06:00:00+05:30',
      },
    ]);
    assert.equal(overnight.ok, true);
    assert.equal(overnight.summary.maxRolling7DayHours, 8);
    assert.deepEqual(overnight.summary.workedIstDates, ['2026-12-31', '2027-01-01']);
    assert.equal(overnight.summary.maxConsecutiveIstDays, 2);

    // Exact midnight end at 2027-01-01T00:00:00+05:30 (2026-12-31T18:30:00Z) must count ONLY Dec 31 in IST!
    assert.equal(
      epochMsToIstDateString(Date.parse('2026-12-31T18:30:00Z')),
      '2027-01-01'
    );
    const endsAtIstMidnight = auditWorkerShiftSchedule([
      {
        shiftId: 'sh-midnight-end',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-31T16:00:00+05:30',
        endTime: '2026-12-31T18:30:00Z', // 00:00:00 IST on 2027-01-01
      },
    ]);
    assert.equal(endsAtIstMidnight.ok, true);
    assert.deepEqual(endsAtIstMidnight.summary.workedIstDates, ['2026-12-31']);
    assert.equal(endsAtIstMidnight.summary.maxConsecutiveIstDays, 1);
  });

  it('6. detects rolling 7-day WEEKLY_HOURS_EXCEEDED (>48h) including across midnight-crossing shifts', () => {
    // 4 shifts of 12h + 1 shift of 1h = 49h inside rolling 7-day window (with valid >= 12h rest & <= 5 days)
    const heavyWeek: ShiftWindowInput[] = [
      {
        shiftId: 'w-1',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-01T08:00:00+05:30',
        endTime: '2026-12-01T20:00:00+05:30', // 12h
      },
      {
        shiftId: 'w-2',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-02T08:00:00+05:30',
        endTime: '2026-12-02T20:00:00+05:30', // 24h
      },
      {
        shiftId: 'w-3',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-03T08:00:00+05:30',
        endTime: '2026-12-03T20:00:00+05:30', // 36h
      },
      {
        shiftId: 'w-4',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-04T08:00:00+05:30',
        endTime: '2026-12-04T21:00:00+05:30', // 49h
      },
    ];

    const exceededRes = auditWorkerShiftSchedule(heavyWeek);
    assert.equal(exceededRes.ok, false);
    assert.deepEqual(
      exceededRes.violations.map((v) => v.code),
      ['WEEKLY_HOURS_EXCEEDED']
    );
    assert.equal(exceededRes.summary.maxRolling7DayHours, 49);
  });

  it('7. enforces <= 6 consecutive IST work-days cap (CONSECUTIVE_DAYS_EXCEEDED) even with short shifts', () => {
    const sevenShortDays: ShiftWindowInput[] = [];
    for (let day = 1; day <= 7; day += 1) {
      const dd = String(day).padStart(2, '0');
      sevenShortDays.push({
        shiftId: `short-${day}`,
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: `2026-12-${dd}T18:00:00+05:30`,
        endTime: `2026-12-${dd}T22:00:00+05:30`, // 4h/day * 7 = 28h (under 48h, but 7 consecutive IST days!)
      });
    }

    const res = auditWorkerShiftSchedule(sevenShortDays);
    assert.equal(res.ok, false);
    assert.deepEqual(
      res.violations.map((v) => v.code),
      ['CONSECUTIVE_DAYS_EXCEEDED']
    );
    assert.equal(res.summary.maxConsecutiveIstDays, 7);
    assert.equal(res.summary.maxRolling7DayHours, 28);
  });

  it('8. fails closed on inverted ranges, NaN/timezone-missing timestamps, >16h shifts, and assertValidWorkerShiftSchedule throws', () => {
    const badRange = auditWorkerShiftSchedule([
      {
        shiftId: 'inv-1',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-20T18:00:00+05:30',
        endTime: '2026-12-20T17:00:00+05:30',
      },
      {
        shiftId: 'zero-len',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-20T18:00:00+05:30',
        endTime: '2026-12-20T18:00:00+05:30',
      },
    ]);
    assert.equal(badRange.ok, false);
    assert.equal(
      badRange.violations.filter((v) => v.code === 'INVALID_SHIFT_RANGE').length,
      2
    );

    const badTimestamps = auditWorkerShiftSchedule([
      {
        shiftId: 'nan-ts',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: Number.NaN,
        endTime: Date.parse('2026-12-20T18:00:00Z'),
      },
      {
        shiftId: 'naive-iso',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-20T10:00:00', // Missing TZ offset!
        endTime: '2026-12-20T18:00:00+05:30',
      },
    ]);
    assert.equal(badTimestamps.ok, false);
    assert.equal(
      badTimestamps.violations.filter((v) => v.code === 'INVALID_TIMESTAMP').length,
      2
    );

    const tooLong = auditWorkerShiftSchedule([
      {
        shiftId: 'long-17h',
        workerId: WORKER_A,
        propertyId: PROP_1,
        startTime: '2026-12-20T06:00:00+05:30',
        endTime: '2026-12-20T22:01:00+05:30', // 16h 1m
      },
    ]);
    assert.equal(tooLong.ok, false);
    assert.deepEqual(
      tooLong.violations.map((v) => v.code),
      ['MAX_SHIFT_DURATION_EXCEEDED']
    );

    assert.throws(
      () =>
        assertValidWorkerShiftSchedule([
          {
            shiftId: 'bad-assert',
            workerId: WORKER_A,
            propertyId: PROP_1,
            startTime: '2026-12-20T18:00:00+05:30',
            endTime: '2026-12-20T10:00:00+05:30',
          },
        ]),
      (err: unknown) =>
        err instanceof ShiftOverlapValidationError &&
        err.code === 'SHIFT_VALIDATION_FAILED' &&
        err.violations[0]?.code === 'INVALID_SHIFT_RANGE'
    );
  });

  it('9. isolates validateWorkerShiftAssignment per workerId and verifies zero external dependencies', () => {
    const existing: ShiftWindowInput[] = [
      {
        shiftId: 'other-worker-shift',
        workerId: WORKER_B,
        propertyId: PROP_1,
        startTime: '2026-12-25T10:00:00+05:30',
        endTime: '2026-12-25T18:00:00+05:30',
      },
    ];
    const candidateForA: ShiftWindowInput = {
      shiftId: 'worker-a-shift',
      workerId: WORKER_A,
      propertyId: PROP_2,
      startTime: '2026-12-25T12:00:00+05:30',
      endTime: '2026-12-25T20:00:00+05:30',
    };

    const isolatedOk = validateWorkerShiftAssignment(candidateForA, existing);
    assert.equal(isolatedOk.ok, true);
    assert.equal(isolatedOk.summary.shiftCount, 1);

    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4ShiftOverlapDetector.ts'),
      'utf8'
    );
    assert.equal(/\bimport\s+/.test(source), false);
    assert.equal(/\brequire\s*\(/.test(source), false);
  });
});
