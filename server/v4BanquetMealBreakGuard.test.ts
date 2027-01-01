import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BanquetMealBreakGuardError,
  evaluateBanquetMealBreakCompliance,
  type BanquetShiftComplianceInput,
} from './v4BanquetMealBreakGuard';

function dayInput(
  overrides: Partial<BanquetShiftComplianceInput> = {}
): BanquetShiftComplianceInput {
  // 09:00 - 17:30 IST on 2027-02-10 -> 03:30 - 12:00 UTC (8.5h spread-over, 30m break, 8h net work)
  return {
    workerRefId: 'wrk_vizag_101',
    requestedByRole: 'AGENCY',
    stateCode: 'AP',
    dobIso: '1998-05-12',
    shiftStartUtcIso: '2027-02-10T03:30:00.000Z',
    shiftEndUtcIso: '2027-02-10T12:00:00.000Z',
    breaks: [
      {
        startUtcIso: '2027-02-10T07:30:00.000Z', // 13:00 IST (after 4h work)
        endUtcIso: '2027-02-10T08:00:00.000Z', // 13:30 IST (30m break)
        unpaid: true,
      },
    ],
    previousShiftEndUtcIso: '2027-02-09T15:30:00.000Z', // 21:00 IST prior day (12h rest)
    safeTransportAttested: false,
    supervisorOnSite: false,
    ...overrides,
  };
}

test('1. Compliant 8h day shift with 30m break passes with COMPLIANT verdict and legal sign-off notice', () => {
  const res = evaluateBanquetMealBreakCompliance(dayInput());
  assert.equal(res.verdict, 'COMPLIANT');
  assert.equal(res.compliantForAssignment, true);
  assert.equal(res.spreadOverMinutes, 510);
  assert.equal(res.qualifyingBreakMinutes, 30);
  assert.equal(res.netWorkMinutes, 480);
  assert.equal(res.maxContinuousWorkMinutes, 240);
  assert.equal(res.turnaroundRestMinutes, 720);
  assert.equal(res.touchesNightWindowIst, false);
  assert.deepEqual(res.violationCodes, []);
  assert.equal(res.stateLegalSignOffRequired, true);
  assert.match(res.legalJurisdictionNotice, /Shops & Establishments Act/i);
});

test('2. >5h continuous work without a 30m break triggers CONTINUOUS_WORK_WITHOUT_BREAK_EXCEEDED block', () => {
  const res = evaluateBanquetMealBreakCompliance(
    dayInput({
      // 09:00 - 15:30 IST (390 min continuous work, no break)
      shiftEndUtcIso: '2027-02-10T10:00:00.000Z',
      breaks: [],
    })
  );
  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.compliantForAssignment, false);
  assert.equal(res.maxContinuousWorkMinutes, 390);
  assert.ok(
    res.violationCodes.includes('CONTINUOUS_WORK_WITHOUT_BREAK_EXCEEDED')
  );
});

test('3. >10.5h (630 min) spread-over blocks shift with SPREAD_OVER_EXCEEDED', () => {
  // 08:00 - 19:00 IST (11h = 660 min spread-over) with two 30m breaks so continuous work <= 300m
  const res = evaluateBanquetMealBreakCompliance(
    dayInput({
      shiftStartUtcIso: '2027-02-10T02:30:00.000Z',
      shiftEndUtcIso: '2027-02-10T13:30:00.000Z',
      breaks: [
        {
          startUtcIso: '2027-02-10T06:30:00.000Z',
          endUtcIso: '2027-02-10T07:00:00.000Z',
        },
        {
          startUtcIso: '2027-02-10T10:30:00.000Z',
          endUtcIso: '2027-02-10T11:00:00.000Z',
        },
      ],
    })
  );
  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.spreadOverMinutes, 660);
  assert.deepEqual(res.violationCodes, ['SPREAD_OVER_EXCEEDED']);
});

test('4. <11h (660 min) turnaround rest between shifts triggers TURNAROUND_REST_INSUFFICIENT block', () => {
  // Previous shift ended at 23:00 IST (17:30 UTC), next starts 09:00 IST (03:30 UTC) -> 10h (600m) rest
  const res = evaluateBanquetMealBreakCompliance(
    dayInput({
      previousShiftEndUtcIso: '2027-02-09T17:30:00.000Z',
    })
  );
  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.turnaroundRestMinutes, 600);
  assert.deepEqual(res.violationCodes, ['TURNAROUND_REST_INSUFFICIENT']);
});

test('5. Night-shift (22:00-06:00 IST) missing safe transport attestation blocks assignment', () => {
  // 21:30 - 04:00 IST -> 16:00 - 22:30 UTC on 2027-02-10
  const res = evaluateBanquetMealBreakCompliance(
    dayInput({
      shiftStartUtcIso: '2027-02-10T16:00:00.000Z',
      shiftEndUtcIso: '2027-02-10T22:30:00.000Z',
      breaks: [
        {
          startUtcIso: '2027-02-10T19:30:00.000Z',
          endUtcIso: '2027-02-10T20:00:00.000Z',
        },
      ],
      previousShiftEndUtcIso: null,
      safeTransportAttested: false,
      supervisorOnSite: true,
    })
  );
  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.touchesNightWindowIst, true);
  assert.ok(res.nightOverlapMinutes > 0);
  assert.deepEqual(res.violationCodes, ['NIGHT_SHIFT_SAFE_TRANSPORT_UNATTESTED']);
});

test('6. Night-shift with safeTransportAttested and supervisorOnSite passes cleanly', () => {
  // 22:00 - 06:30 IST -> 16:30 UTC (Feb 10) to 01:00 UTC (Feb 11), with 30m break at 02:30 IST (21:00 UTC)
  const res = evaluateBanquetMealBreakCompliance(
    dayInput({
      shiftStartUtcIso: '2027-02-10T16:30:00.000Z',
      shiftEndUtcIso: '2027-02-11T01:00:00.000Z',
      breaks: [
        {
          startUtcIso: '2027-02-10T20:30:00.000Z',
          endUtcIso: '2027-02-10T21:00:00.000Z',
        },
      ],
      previousShiftEndUtcIso: null,
      safeTransportAttested: true,
      supervisorOnSite: true,
    })
  );
  assert.equal(res.verdict, 'COMPLIANT');
  assert.equal(res.compliantForAssignment, true);
  assert.equal(res.touchesNightWindowIst, true);
  assert.equal(res.nightOverlapMinutes, 480);
  assert.deepEqual(res.violationCodes, []);
});

test('7. Minor (<18) on night shift is hard-blocked without leaking raw DOB', () => {
  const secretDob = '2010-08-19';
  const res = evaluateBanquetMealBreakCompliance(
    dayInput({
      dobIso: secretDob,
      shiftStartUtcIso: '2027-02-10T16:30:00.000Z',
      shiftEndUtcIso: '2027-02-10T22:00:00.000Z',
      breaks: [
        {
          startUtcIso: '2027-02-10T19:00:00.000Z',
          endUtcIso: '2027-02-10T19:30:00.000Z',
        },
      ],
      previousShiftEndUtcIso: null,
      safeTransportAttested: true,
      supervisorOnSite: true,
    })
  );
  assert.equal(res.verdict, 'BLOCKED');
  assert.equal(res.isMinorUnder18, true);
  assert.deepEqual(res.violationCodes, ['MINOR_NIGHT_SHIFT_PROHIBITED']);
  const serialized = JSON.stringify(res);
  assert.equal(serialized.includes(secretDob), false);
});

test('8. Overlapping shifts fail closed with OVERLAPPING_SHIFT_CONFLICT', () => {
  assert.throws(
    () =>
      evaluateBanquetMealBreakCompliance(
        dayInput({
          // Previous shift ends AFTER new shift starts
          previousShiftEndUtcIso: '2027-02-10T04:00:00.000Z',
        })
      ),
    (err) =>
      err instanceof BanquetMealBreakGuardError &&
      err.code === 'OVERLAPPING_SHIFT_CONFLICT'
  );
});

test('9. Invalid shift timestamps and invalid DOB fail closed without leaking raw DOB', () => {
  assert.throws(
    () =>
      evaluateBanquetMealBreakCompliance(
        dayInput({
          shiftStartUtcIso: '2027-02-10T09:00:00+05:30',
        })
      ),
    (err) =>
      err instanceof BanquetMealBreakGuardError &&
      err.code === 'INVALID_SHIFT_TIMESTAMP'
  );

  const badDob = '2001-02-29';
  assert.throws(
    () =>
      evaluateBanquetMealBreakCompliance(
        dayInput({
          dobIso: badDob,
        })
      ),
    (err) => {
      assert.ok(err instanceof BanquetMealBreakGuardError);
      assert.equal(err.code, 'INVALID_DOB_CALENDAR_DATE');
      assert.equal(err.message.includes(badDob), false);
      return true;
    }
  );
});

test('10. Compliance SHA-256 receipt is deterministic across runs and changes when parameters change', () => {
  const r1 = evaluateBanquetMealBreakCompliance(dayInput());
  const r2 = evaluateBanquetMealBreakCompliance(dayInput());
  const r3 = evaluateBanquetMealBreakCompliance(
    dayInput({ safeTransportAttested: true })
  );

  assert.match(r1.complianceReceiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.complianceReceiptSha256, r2.complianceReceiptSha256);
  assert.notEqual(r1.complianceReceiptSha256, r3.complianceReceiptSha256);
});
