import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStrictPaiseInput } from './strictPaiseInput';

/** The previous production behaviour, kept here ONLY to prove the fail-before case. */
const legacyParseInt = (raw: string): number => Number.parseInt(raw, 10);

test('accepts plain integer paise, with surrounding whitespace', () => {
  assert.equal(parseStrictPaiseInput('0'), 0);
  assert.equal(parseStrictPaiseInput('250000'), 250000);
  assert.equal(parseStrictPaiseInput('  4999  '), 4999);
});

test('rejects fractional, grouped, scientific, signed and suffixed input (fail-closed null)', () => {
  for (const bad of ['12.7', '1,500', '1e3', '-5', '+5', '12abc', '', '   ', '0x1F', '١٢']) {
    assert.equal(parseStrictPaiseInput(bad), null, `must reject ${JSON.stringify(bad)}`);
  }
});

test('rejects unsafe integers instead of rounding them', () => {
  assert.equal(parseStrictPaiseInput('9007199254740993'), null);
});

test('fail-before: the legacy parseInt silently truncates the same inputs the strict parser rejects', () => {
  assert.equal(legacyParseInt('12.7'), 12);
  assert.equal(legacyParseInt('1,500'), 1);
  assert.equal(legacyParseInt('12abc'), 12);
  assert.equal(parseStrictPaiseInput('12.7'), null);
  assert.equal(parseStrictPaiseInput('1,500'), null);
  assert.equal(parseStrictPaiseInput('12abc'), null);
});
