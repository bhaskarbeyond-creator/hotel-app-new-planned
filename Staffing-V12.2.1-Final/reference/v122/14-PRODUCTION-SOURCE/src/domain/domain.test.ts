import test from 'node:test';
import assert from 'node:assert/strict';
import { V122_TEST_CASES } from './testSuite';

for (const tc of V122_TEST_CASES) {
  test(`[${tc.id}] ${tc.category}: ${tc.name}`, () => {
    assert.doesNotThrow(() => tc.run());
  });
}
