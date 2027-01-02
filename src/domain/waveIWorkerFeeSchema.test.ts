/**
 * R-tests: the WAVE-I dispute schemas accept `workerFeeDeductionPaise` only as an exact, non-negative,
 * safe integer (via exactNonNegativeLegacyPaise). Zero-fee policy is still enforced by the handler
 * (400 WORKER_FEE_FORBIDDEN for any nonzero value that reaches it); fractional, negative and unsafe
 * values are now rejected at the schema boundary.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as z from 'zod/mini';
import { createCaseSchema, patchCaseSchema } from '../../server/waveIApi';

const createBase = { disputeKind: 'OTHER', claimedPaise: 1000, summary: 'short fee check' };
const patchBase = { rowVersion: 1 };

const accepts = (schema: z.ZodMiniType, data: unknown) => z.safeParse(schema, data).success;

test('create: worker fee 0 and omitted parse (zero-fee policy preserved)', () => {
  assert.equal(accepts(createCaseSchema, { ...createBase, workerFeeDeductionPaise: 0 }), true);
  assert.equal(accepts(createCaseSchema, createBase), true);
});

test('create: nonzero exact integer still parses, so the handler answers WORKER_FEE_FORBIDDEN (not a schema error)', () => {
  assert.equal(accepts(createCaseSchema, { ...createBase, workerFeeDeductionPaise: 500 }), true);
});

test('create: fractional, negative, exponent-scale and unsafe fees are rejected at the schema boundary', () => {
  for (const bad of [1.5, -5, 0.1, 1e20, Number.MAX_SAFE_INTEGER + 2]) {
    assert.equal(accepts(createCaseSchema, { ...createBase, workerFeeDeductionPaise: bad }), false, String(bad));
  }
});

test('patch: same exact-integer rule on workerFeeDeductionPaise', () => {
  assert.equal(accepts(patchCaseSchema, { ...patchBase, workerFeeDeductionPaise: 0 }), true);
  assert.equal(accepts(patchCaseSchema, { ...patchBase, workerFeeDeductionPaise: 1 }), true);
  assert.equal(accepts(patchCaseSchema, { ...patchBase, workerFeeDeductionPaise: 12.5 }), false);
  assert.equal(accepts(patchCaseSchema, { ...patchBase, workerFeeDeductionPaise: -1 }), false);
});
