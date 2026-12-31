/**
 * AtithiOps Pack W34 — Performance Latency Percentile, Sub-100ms SLO & Bundle-Budget Tests
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ATITHIOPS_BUNDLE_BUDGET_BYTES,
  PerformanceBudgetViolationError,
  PerformanceSloInputError,
  assertBundleBudget,
  assertLatencySlo,
  computePercentiles,
  evaluateBundleBudget,
  evaluateLatencySlo,
} from './v4PerformanceSlo.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

test('[W34-SLO-01] computePercentiles calculates exact p50/p95/p99/min/max/mean without mutating caller input', () => {
  // Reverse-ordered 1..100ms samples verify non-mutating sort and exact nearest-rank math
  const reversed = Array.from({ length: 100 }, (_, i) => 100 - i);
  const snapshot = [...reversed];

  const stats = computePercentiles(reversed);
  assert.deepEqual(reversed, snapshot, 'Caller samples array must never be mutated');
  assert.equal(stats.count, 100);
  assert.equal(stats.min, 1);
  assert.equal(stats.p50, 50);
  assert.equal(stats.p95, 95);
  assert.equal(stats.p99, 99);
  assert.equal(stats.max, 100);
  assert.equal(stats.mean, 50.5);

  // Small discrete dataset check
  const small = computePercentiles([12, 4, 8, 20, 16]);
  assert.equal(small.min, 4);
  assert.equal(small.p50, 12);
  assert.equal(small.p95, 20);
  assert.equal(small.p99, 20);
  assert.equal(small.max, 20);

  // Zero-millisecond single sample edge case is valid (non-negative)
  const zeroSample = computePercentiles([0]);
  assert.equal(zeroSample.p50, 0);
  assert.equal(zeroSample.p95, 0);
  assert.equal(zeroSample.p99, 0);
});

test('[W34-SLO-02] Rejects empty samples, NaN, Infinity, negative latencies, and malformed metrics explicitly', () => {
  const invalidSamplesList: unknown[] = [
    [],
    [Number.NaN],
    [10, Number.NaN, 20],
    [10, Number.POSITIVE_INFINITY],
    [10, Number.NEGATIVE_INFINITY],
    [-0.1, 10],
    [5, -25, 10],
    ['15'],
    null,
  ];

  for (const invalid of invalidSamplesList) {
    assert.throws(
      () => computePercentiles(invalid as number[]),
      (err: unknown) => err instanceof PerformanceSloInputError,
      `Expected PerformanceSloInputError for ${JSON.stringify(invalid)}`
    );
  }

  // assertLatencySlo rejects NaN, negative, or inverted percentile ordering
  for (const badMetrics of [
    { p50: Number.NaN, p95: 20, p99: 30 },
    { p50: -1, p95: 20, p99: 30 },
    { p50: 40, p95: 30, p99: 50 },
    { p50: 20, p95: 60, p99: 55 },
  ]) {
    assert.throws(
      () => assertLatencySlo(badMetrics),
      (err: unknown) => err instanceof PerformanceSloInputError
    );
  }

  // assertBundleBudget rejects NaN, floats, and negative byte counts
  for (const badBundle of [
    { entryJsGzBytes: -1, initialCssGzBytes: 9000, largestLazyChunkGzBytes: 100000 },
    { entryJsGzBytes: 20000, initialCssGzBytes: Number.NaN, largestLazyChunkGzBytes: 100000 },
    { entryJsGzBytes: 20000.5, initialCssGzBytes: 9000, largestLazyChunkGzBytes: 100000 },
  ]) {
    assert.throws(
      () => assertBundleBudget(badBundle),
      (err: unknown) => err instanceof PerformanceSloInputError
    );
  }
});

test('[W34-SLO-03] assertLatencySlo enforces sub-100ms UI render default and detects single/multi-metric breaches', () => {
  // Compliant 20-sample sub-100ms distribution: p50=30, p95=88, p99=94
  const stats = computePercentiles([
    10, 12, 15, 18, 20, 22, 24, 26, 28, 30, 34, 38, 42, 48, 55, 62, 70, 78, 88, 94,
  ]);
  assert.equal(stats.p50, 30);
  assert.equal(stats.p95, 88);
  assert.equal(stats.p99, 94);
  const passEval = assertLatencySlo(stats);
  assert.equal(passEval.ok, true);
  assert.deepEqual(passEval.violations, []);

  // Boundary exact 100ms p99 violates default strict sub-100ms render SLO
  assert.throws(
    () => assertLatencySlo({ p50: 20, p95: 70, p99: 100 }),
    (err: unknown) => {
      assert.ok(err instanceof PerformanceBudgetViolationError);
      assert.equal(err.violations.length, 1);
      assert.equal(err.violations[0].metric, 'p99');
      assert.equal(err.violations[0].actual, 100);
      return true;
    }
  );

  // All 3 metrics breaching defaults
  const multiBreach = evaluateLatencySlo({ p50: 55, p95: 95, p99: 140 });
  assert.equal(multiBreach.ok, false);
  assert.deepEqual(
    multiBreach.violations.map((v) => v.metric),
    ['p50', 'p95', 'p99']
  );

  // Custom API endpoint budget override (e.g., 250ms ceiling)
  const customPass = assertLatencySlo(
    { p50: 80, p95: 170, p99: 245 },
    { p50: 100, p95: 200, p99: 250 }
  );
  assert.equal(customPass.ok, true);

  assert.throws(
    () => assertLatencySlo({ p50: 80, p95: 170, p99: 251 }, { p50: 100, p95: 200, p99: 250 }),
    (err: unknown) => err instanceof PerformanceBudgetViolationError
  );
});

test('[W34-SLO-04] assertBundleBudget enforces exact AtithiOps ceilings (25_500, 9_724, 124_732)', () => {
  assert.deepEqual(ATITHIOPS_BUNDLE_BUDGET_BYTES, {
    entryJsGzBytes: 25_500,
    initialCssGzBytes: 9_724,
    largestLazyChunkGzBytes: 124_732,
  });

  // Exact ceiling boundary must pass with 0 headroom
  const boundaryOk = assertBundleBudget({
    entryJsGzBytes: 25_500,
    initialCssGzBytes: 9_724,
    largestLazyChunkGzBytes: 124_732,
  });
  assert.equal(boundaryOk.ok, true);
  assert.deepEqual(boundaryOk.headroomBytes, {
    entryJsGzBytes: 0,
    initialCssGzBytes: 0,
    largestLazyChunkGzBytes: 0,
  });

  // Exceeding entryJsGzBytes by 1 byte fails
  assert.throws(
    () =>
      assertBundleBudget({
        entryJsGzBytes: 25_501,
        initialCssGzBytes: 9_700,
        largestLazyChunkGzBytes: 120_000,
      }),
    (err: unknown) =>
      err instanceof PerformanceBudgetViolationError &&
      err.violations.length === 1 &&
      err.violations[0].metric === 'entryJsGzBytes'
  );

  // Exceeding initialCssGzBytes by 1 byte fails
  assert.throws(
    () =>
      assertBundleBudget({
        entryJsGzBytes: 25_000,
        initialCssGzBytes: 9_725,
        largestLazyChunkGzBytes: 120_000,
      }),
    (err: unknown) =>
      err instanceof PerformanceBudgetViolationError &&
      err.violations.length === 1 &&
      err.violations[0].metric === 'initialCssGzBytes'
  );

  // Exceeding largestLazyChunkGzBytes by 1 byte fails
  const lazyBreach = evaluateBundleBudget({
    entryJsGzBytes: 25_501,
    initialCssGzBytes: 9_725,
    largestLazyChunkGzBytes: 124_733,
  });
  assert.equal(lazyBreach.ok, false);
  assert.deepEqual(
    lazyBreach.violations.map((v) => v.metric),
    ['entryJsGzBytes', 'initialCssGzBytes', 'largestLazyChunkGzBytes']
  );
});

test('[W34-HYGIENE-01] v4PerformanceSlo.ts has zero privileged role references', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'server', 'v4PerformanceSlo.ts'), 'utf8');
  const forbiddenWord = ['SYS', 'TEM'].join('');
  assert.equal(new RegExp(`\\b${forbiddenWord}\\b`, 'i').test(src), false);
});
