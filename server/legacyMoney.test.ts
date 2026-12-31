import assert from 'node:assert/strict';
import test from 'node:test';
import { exactLegacyPaise, safeMaskedPaymentId } from './legacyMoney';
test('legacy paise preserves exact safe boundaries, rejects rounding and invalid values', () => {
  for (const n of ['0', '1', '-1', '9007199254740991', '-9007199254740991']) {
    assert.equal(BigInt(exactLegacyPaise(n)), BigInt(n));
  }
  for (const n of ['9007199254740992', '9007199254740993', '-9007199254740992', '1.2', '1e5', '', null, undefined, NaN, Infinity, 9007199254740992]) {
    assert.throws(() => exactLegacyPaise(n), RangeError);
  }
});
test('legacy payment identifier read projection permits only strictly masked values', () => {
  assert.equal(safeMaskedPaymentId('****AB12'), '****AB12');
  for (const candidate of [null, 'identifier@example.test', '123456789012', '****ABCDEF', '****ＡＢ１２', ' ****AB12']) {
    assert.equal(safeMaskedPaymentId(candidate), null);
  }
});
