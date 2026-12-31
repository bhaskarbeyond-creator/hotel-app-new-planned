import assert from 'node:assert/strict';
import test from 'node:test';
import { exactLegacyPaise, exactNonNegativeLegacyPaise, safeMaskedPaymentId } from './legacyMoney';
test('legacy paise preserves exact safe boundaries, rejects rounding and invalid values', () => {
  for (const n of ['0', '1', '-1', '9007199254740991', '-9007199254740991']) {
    assert.equal(BigInt(exactLegacyPaise(n)), BigInt(n));
  }
  for (const n of ['9007199254740992', '9007199254740993', '-9007199254740992', '1.2', '1e5', '', null, undefined, NaN, Infinity, 9007199254740992]) {
    assert.throws(() => exactLegacyPaise(n), RangeError);
  }
});
test('legacy paise normalizes -0 to 0 on every input path', () => {
  assert.ok(Object.is(exactLegacyPaise(-0), 0));
  assert.ok(Object.is(exactLegacyPaise('-0'), 0));
  assert.ok(Object.is(exactLegacyPaise(0n), 0));
  assert.ok(Object.is(exactNonNegativeLegacyPaise('-0'), 0));
});
test('non-negative legacy paise rejects negatives but preserves signed-column semantics of exactLegacyPaise', () => {
  for (const n of ['0', '1', '9007199254740991', 42, 7n]) {
    assert.equal(BigInt(exactNonNegativeLegacyPaise(n)), BigInt(n as never));
  }
  for (const n of ['-1', '-9007199254740991', -5]) {
    assert.throws(() => exactNonNegativeLegacyPaise(n), RangeError);
  }
  // Signed deltas (credit ledger CONSUME/EXPIRE) remain available via the base helper.
  assert.equal(exactLegacyPaise('-250'), -250);
});
test('legacy payment identifier read projection permits only strictly masked values', () => {
  assert.equal(safeMaskedPaymentId('****AB12'), '****AB12');
  for (const candidate of [null, 'identifier@example.test', '123456789012', '****ABCDEF', '****ＡＢ１２', ' ****AB12']) {
    assert.equal(safeMaskedPaymentId(candidate), null);
  }
});
