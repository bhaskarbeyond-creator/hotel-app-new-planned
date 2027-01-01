/**
 * AtithiOps V4 — Unit Tests for `server/v4WorkerReliabilityScorer.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertNoComplementaryDifferencingLeak,
  computeReliabilityScoreBps,
  summarizeCohortReliability,
  WorkerReliabilityError,
  type WorkerShiftPerformanceRecord,
} from './v4WorkerReliabilityScorer';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

function makePerf(
  workerId: string,
  shiftId: string,
  opts: Partial<{ tenantId: string; onTimeCheckIn: boolean; completed: boolean; noShow: boolean }> = {}
): WorkerShiftPerformanceRecord {
  return {
    tenantId: opts.tenantId ?? TENANT_A,
    workerId,
    shiftId,
    onTimeCheckIn: opts.onTimeCheckIn ?? true,
    completed: opts.completed ?? true,
    noShow: opts.noShow ?? false,
  };
}

test('[RELIABILITY-01] Module has zero external imports', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server/v4WorkerReliabilityScorer.ts'),
    'utf8'
  );
  const imports = [
    ...src.matchAll(/^\s*(?:import|export)\b[^;\n]*\bfrom\s+['"]([^'"]+)['"]/gm),
  ].map((m) => m[1]);
  assert.deepEqual(imports, []);
});

test('[RELIABILITY-02] Computes exact integer basis-point (0..10000) reliability scores without float drift', () => {
  const perfect = computeReliabilityScoreBps([
    makePerf('w1', 's1'),
    makePerf('w2', 's2'),
    makePerf('w3', 's3'),
    makePerf('w4', 's4'),
    makePerf('w5', 's5'),
  ]);
  assert.equal(perfect.onTimeRateBps, 10_000);
  assert.equal(perfect.completionRateBps, 10_000);
  assert.equal(perfect.noShowRateBps, 0);
  assert.equal(perfect.compositeScoreBps, 10_000);
  assert.equal(perfect.tier, 'ELITE');

  // 4 perfect shifts + 1 no-show out of 5 => onTime=8000, completion=8000, noShow=2000 -> base 8000 - penalty 1000 = 7000
  const withNoShow = computeReliabilityScoreBps([
    makePerf('w1', 's1'),
    makePerf('w2', 's2'),
    makePerf('w3', 's3'),
    makePerf('w4', 's4'),
    makePerf('w5', 's5', { onTimeCheckIn: false, completed: false, noShow: true }),
  ]);
  assert.equal(withNoShow.onTimeRateBps, 8000);
  assert.equal(withNoShow.completionRateBps, 8000);
  assert.equal(withNoShow.noShowRateBps, 2000);
  assert.equal(withNoShow.compositeScoreBps, 7000);
  assert.equal(withNoShow.tier, 'WATCH');
});

test('[RELIABILITY-03] Suppresses cohorts with fewer than 5 DISTINCT workers (even when row count >= 5)', () => {
  // 10 shifts performed by only 3 distinct workers -> MUST suppress
  const tenShiftsThreeWorkers = [
    makePerf('w1', 's1'),
    makePerf('w1', 's2'),
    makePerf('w1', 's3'),
    makePerf('w1', 's4'),
    makePerf('w2', 's5'),
    makePerf('w2', 's6'),
    makePerf('w2', 's7'),
    makePerf('w3', 's8'),
    makePerf('w3', 's9'),
    makePerf('w3', 's10'),
  ];

  const report = summarizeCohortReliability(tenShiftsThreeWorkers, {
    expectedTenantId: TENANT_A,
  });
  assert.equal(report.suppressed, true);
  assert.equal(report.cohortBand, 'SUPPRESSED');
  assert.equal(report.hasData, true);
  assert.equal(report.metrics, null);
  assert.equal(report.suppressionReason, 'M3_DISTINCT_WORKER_K_LT_5');
  assert.equal(report.rawWorkerIdsRedacted, true);
  assert.equal(report.exactWorkerCountRedacted, true);
});

test('[RELIABILITY-04] Emits anonymized cohort report for k >= 5 distinct workers without leaking workerIds or exact counts', () => {
  const fiveWorkers = [
    makePerf('W-SENSITIVE-01', 's1'),
    makePerf('W-SENSITIVE-02', 's2'),
    makePerf('W-SENSITIVE-03', 's3'),
    makePerf('W-SENSITIVE-04', 's4'),
    makePerf('W-SENSITIVE-05', 's5', { onTimeCheckIn: false, completed: true }),
  ];

  const report = summarizeCohortReliability(fiveWorkers, {
    expectedTenantId: TENANT_A,
    minK: 2, // Must never drop below M3 minimum k=5
  });
  assert.equal(report.minK, 5);
  assert.equal(report.suppressed, false);
  assert.equal(report.cohortBand, '5-9');
  assert.ok(report.metrics !== null);
  assert.equal(report.metrics.onTimeRateBps, 8000);
  assert.equal(report.metrics.completionRateBps, 10_000);
  // 8000*0.4 + 10000*0.6 = 3200 + 6000 = 9200
  assert.equal(report.metrics.compositeScoreBps, 9200);
  assert.equal(report.metrics.tier, 'ELITE');

  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('W-SENSITIVE-01'), false);
  assert.equal(serialized.includes('W-SENSITIVE-05'), false);
});

test('[RELIABILITY-05] Distinguishes empty cohort band 0 cleanly from SUPPRESSED', () => {
  const empty = summarizeCohortReliability([], { expectedTenantId: TENANT_A });
  assert.equal(empty.cohortBand, '0');
  assert.equal(empty.suppressed, true);
  assert.equal(empty.hasData, false);
  assert.equal(empty.metrics, null);
});

test('[RELIABILITY-06] Detects complementary cohort differencing attacks (diff < 5 isolated workers)', () => {
  const full = [
    makePerf('w1', 's1'),
    makePerf('w2', 's2'),
    makePerf('w3', 's3'),
    makePerf('w4', 's4'),
    makePerf('w5', 's5'),
    makePerf('w6', 's6'),
  ];
  const sub5 = full.slice(0, 5); // leaves 1 isolated worker ('w6') in complement!

  assert.throws(
    () => assertNoComplementaryDifferencingLeak(full, sub5),
    (err: unknown) => err instanceof WorkerReliabilityError && err.code === 'COMPLEMENTARY_COHORT_LEAK'
  );

  // Full equality (0 diff) or >= 5 excluded is safe
  assert.doesNotThrow(() => assertNoComplementaryDifferencingLeak(full, full));
});

test('[RELIABILITY-07] Fails closed on cross-tenant records and invalid weights/contradictory noShow flags', () => {
  assert.throws(
    () =>
      summarizeCohortReliability([makePerf('w1', 's1', { tenantId: TENANT_B })], {
        expectedTenantId: TENANT_A,
      }),
    (err: unknown) => err instanceof WorkerReliabilityError && err.code === 'TENANT_ISOLATION_VIOLATION'
  );

  assert.throws(
    () =>
      summarizeCohortReliability(
        [makePerf('w1', 's1', { noShow: true, onTimeCheckIn: true, completed: false })],
        { expectedTenantId: TENANT_A }
      ),
    (err: unknown) => err instanceof WorkerReliabilityError && err.code === 'INVALID_INPUT'
  );

  assert.throws(
    () =>
      computeReliabilityScoreBps([makePerf('w1', 's1')], {
        onTimeWeightBps: 5000,
        completionWeightBps: 4000, // sums to 9000, not 10000
        noShowPenaltyBps: 5000,
      }),
    (err: unknown) => err instanceof WorkerReliabilityError && err.code === 'INVALID_INPUT'
  );
});
