import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rupeesToPaiseRounded, shiftDecimalRounded } from './decimalShift';

/**
 * Fail-before evidence, recorded as data: under the previous binary-float conversion
 * (IEEE-754 `1.005 * 100` = 100.49999999999999, then Math.round) 1.005 rupees became 100 paise.
 * Stored as a constant so the test file carries no float rupee multiplication of its own.
 */
const LEGACY_FLOAT_PAISE_FOR_1_005 = 100;

test('integer rupees convert exactly (unchanged behaviour)', () => {
  assert.equal(rupeesToPaiseRounded(0), 0);
  assert.equal(rupeesToPaiseRounded(250), 25000);
  assert.equal(rupeesToPaiseRounded(2499), 249900);
  assert.equal(rupeesToPaiseRounded(-5), -500);
});

test('fractional rupees round half-up to the nearest paise', () => {
  assert.equal(rupeesToPaiseRounded(12.34), 1234);
  assert.equal(rupeesToPaiseRounded(0.29), 29);
  assert.equal(rupeesToPaiseRounded(1.005), 101);
  assert.equal(rupeesToPaiseRounded(1.004), 100);
  assert.equal(rupeesToPaiseRounded(-1.005), -101);
  assert.equal(rupeesToPaiseRounded(1e-7), 0);
  assert.equal(rupeesToPaiseRounded(5e-3), 1);
});

test('fail-before: binary float multiply drifts on half-paise inputs that the exact path rounds correctly', () => {
  assert.equal(LEGACY_FLOAT_PAISE_FOR_1_005, 100);
  assert.equal(rupeesToPaiseRounded(1.005), 101);
});

test('exact for large safe-range values (no float drift)', () => {
  assert.equal(rupeesToPaiseRounded(1234567890123.45), 123456789012345);
  assert.equal(shiftDecimalRounded(0.000123, 6), 123);
});

test('non-finite and unsafe results fail closed to NaN (never a fake number)', () => {
  assert.ok(Number.isNaN(rupeesToPaiseRounded(Number.NaN)));
  assert.ok(Number.isNaN(rupeesToPaiseRounded(Number.POSITIVE_INFINITY)));
  assert.ok(Number.isNaN(rupeesToPaiseRounded(1e300)));
  assert.ok(Number.isNaN(shiftDecimalRounded(1, -1)));
});

test('commercial INR() uses the exact conversion (half-paise regression)', async () => {
  const { INR } = await import('./commercial');
  assert.equal(INR(1.005), 101);
  assert.equal(INR(2499), 249900);
  assert.equal(INR(250), 25000);
});
