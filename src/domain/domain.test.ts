/**
 * Node.js native test runner adapter for AtithiOps V14.1 (41 pure-domain assertions).
 * Run with: npx tsx --test src/domain/domain.test.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runAllV122Tests } from './testSuite';

const results = runAllV122Tests();
for (const r of results) {
  test(`[${r.id}] ${r.category}: ${r.name}`, () => {
    assert.equal(r.passed, true, r.error ?? 'Assertion failed');
  });
}
