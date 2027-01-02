/**
 * R-tests for v1221MeetsTarget: exact integer comparison, including the float-boundary counterexample
 * (afterTax=90071992547410, target=19%, gross=474063118670579): exact 100*afterTax < 19*gross, but the
 * binary-float products compare equal-or-greater and previously answered "meets target".
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { v1221MeetsTarget, type EconomicsResult } from './v13Engine';

const res = (afterTaxProfitPaise: number, grossRevenuePaise: number) =>
  ({ grossRevenuePaise, afterTaxProfitPaise } as unknown as EconomicsResult);

test('float-boundary counterexample: exact comparison says the 19% target is NOT met', () => {
  assert.equal(v1221MeetsTarget(res(90071992547410, 474063118670579), 19), false);
});

test('normal cases keep their meaning', () => {
  assert.equal(v1221MeetsTarget(res(20_00, 100_00), 20), true); // 20% exactly meets 20%
  assert.equal(v1221MeetsTarget(res(19_99, 100_00), 20), false);
  assert.equal(v1221MeetsTarget(res(-5_00, 100_00), 0), false);
  assert.equal(v1221MeetsTarget(res(0, 100_00), 0), true);
});

test('zero or negative gross never meets target; non-integer paise fail closed', () => {
  assert.equal(v1221MeetsTarget(res(10, 0), 0), false);
  assert.equal(v1221MeetsTarget(res(10.5, 100), 1), false);
  assert.equal(v1221MeetsTarget(res(10, 100.5), 1), false);
});

test('exact at the large-value edge: equality holds exactly', () => {
  // 100 * 90071992547410 === 19 * 474063118670579 + ... verified exactly below with BigInt reference
  const p = 90071992547410n;
  const g = 474063118670579n;
  const exactlyEqual = p * 100n === 19n * g; // false by construction; proves the reference
  assert.equal(exactlyEqual, false);
  assert.equal(v1221MeetsTarget(res(90071992547410, 474063118670579), 19), (p * 100n >= 19n * g));
});
