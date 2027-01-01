import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  assertNoRawWorkerIdsInPayload,
  assertNoSmallCohortLeak,
  classifyDistinctWorkerBand,
  M3PrivacyViolationError,
  parseSafePaiseBigInt,
  summarizeDistinctWorkers,
  type WorkerCohortRecord,
} from './m3DistinctWorkerGuard.ts';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

function makeShiftRows(
  workerIds: ReadonlyArray<string>,
  shiftsPerWorker = 1,
  tenantId = TENANT_A,
  grossPaise = '150000'
): WorkerCohortRecord[] {
  const rows: WorkerCohortRecord[] = [];
  for (const wid of workerIds) {
    for (let s = 1; s <= shiftsPerWorker; s += 1) {
      rows.push({
        tenant_id: tenantId,
        worker_id: wid,
        shift_id: `shift-${wid}-${s}`,
        gross_amount_paise: grossPaise,
        worker_fee_paise: '0',
      });
    }
  }
  return rows;
}

test('[M3-01] 10 shifts worked by only 2 distinct workers => SUPPRESSED (never counts raw rows)', () => {
  const rows = makeShiftRows(['wrk-alpha-01', 'wrk-beta-02'], 5);
  assert.equal(rows.length, 10);

  const summary = summarizeDistinctWorkers(rows, { expectedTenantId: TENANT_A });
  assert.equal(summary.band, 'SUPPRESSED');
  assert.equal(summary.suppressed, true);
  assert.equal(summary.minK, 5);
  assert.equal(summary.hasData, true);
  assert.equal(summary.grossTotalPaise, null);
  assert.equal(summary.workerFeePaise, '0');
  assert.equal(summary.exactCountRedacted, true);
  assert.equal(summary.rawWorkerIdsRedacted, true);

  assertNoRawWorkerIdsInPayload(summary, ['wrk-alpha-01', 'wrk-beta-02']);
});

test('[M3-02] Distinguishes UNKNOWN (null/undefined) cleanly from verified 0 distinct workers', () => {
  const nullSummary = summarizeDistinctWorkers(null);
  assert.equal(nullSummary.band, 'UNKNOWN');
  assert.equal(nullSummary.suppressed, true);
  assert.equal(nullSummary.hasData, false);
  assert.equal(nullSummary.grossTotalPaise, null);

  const undefinedSummary = summarizeDistinctWorkers(undefined);
  assert.equal(undefinedSummary.band, 'UNKNOWN');
  assert.equal(undefinedSummary.suppressed, true);
  assert.equal(undefinedSummary.hasData, false);

  const zeroSummary = summarizeDistinctWorkers([], { expectedTenantId: TENANT_A });
  assert.equal(zeroSummary.band, '0');
  assert.equal(zeroSummary.suppressed, false);
  assert.equal(zeroSummary.hasData, true);
  assert.equal(zeroSummary.grossTotalPaise, '0');

  assert.equal(classifyDistinctWorkerBand(null).band, 'UNKNOWN');
  assert.equal(classifyDistinctWorkerBand(undefined).band, 'UNKNOWN');
  assert.equal(classifyDistinctWorkerBand(-1).band, 'UNKNOWN');
  assert.equal(classifyDistinctWorkerBand(Number.NaN).band, 'UNKNOWN');
  assert.equal(classifyDistinctWorkerBand(0).band, '0');
  assert.equal(classifyDistinctWorkerBand(0).suppressed, false);
});

test('[M3-03] 5 distinct workers => band 5-9; verifies all upper M3 bands (5-9, 10-19, 20+)', () => {
  const fiveWorkers = ['w-1', 'w-2', 'w-3', 'w-4', 'w-5'];
  const summary5 = summarizeDistinctWorkers(makeShiftRows(fiveWorkers, 2), {
    expectedTenantId: TENANT_A,
  });
  assert.equal(summary5.band, '5-9');
  assert.equal(summary5.suppressed, false);
  assert.equal(summary5.grossTotalPaise, '1500000');
  assert.equal(summary5.workerFeePaise, '0');
  assertNoRawWorkerIdsInPayload(summary5, fiveWorkers);

  assert.equal(classifyDistinctWorkerBand(4).band, 'SUPPRESSED');
  assert.equal(classifyDistinctWorkerBand(5).band, '5-9');
  assert.equal(classifyDistinctWorkerBand(9).band, '5-9');
  assert.equal(classifyDistinctWorkerBand(10).band, '10-19');
  assert.equal(classifyDistinctWorkerBand(19).band, '10-19');
  assert.equal(classifyDistinctWorkerBand(20).band, '20+');
  assert.equal(classifyDistinctWorkerBand(142).band, '20+');

  // minK floor cannot be weakened below 5
  assert.equal(classifyDistinctWorkerBand(4, 2).band, 'SUPPRESSED');
  assert.equal(classifyDistinctWorkerBand(4, 2).minK, 5);
});

test('[M3-04] Case-insensitive & multi-field worker_id deduplication treats W-1 and w-1 as one distinct worker', () => {
  const mixedRows: WorkerCohortRecord[] = [
    { tenantId: TENANT_A, worker_id: 'WRK-001', gross_amount_paise: '10000' },
    { tenantId: TENANT_A, workerId: ' wrk-001 ', gross_amount_paise: '10000' },
    { tenantId: TENANT_A, worker_user_id: 'Wrk-001', gross_amount_paise: '10000' },
    { tenantId: TENANT_A, workerUserId: 'WRK-002', gross_amount_paise: '10000' },
    { tenantId: TENANT_A, worker_id: 'WRK-003', gross_amount_paise: '10000' },
    { tenantId: TENANT_A, worker_id: 'WRK-004', gross_amount_paise: '10000' },
  ];
  const summary = summarizeDistinctWorkers(mixedRows, { expectedTenantId: TENANT_A });
  assert.equal(summary.band, 'SUPPRESSED');
  assert.equal(summary.suppressed, true);
  assert.equal(summary.grossTotalPaise, null);
});

test('[M3-05] Catches complementary differencing attack (8-worker parent minus 6-worker slice = 2 excluded workers)', () => {
  const allEight = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8'];
  const sliceSix = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'];

  const parentRows = makeShiftRows(allEight, 1);
  const sliceRows = makeShiftRows(sliceSix, 1);

  // Individually both pass k>=5 ('5-9'), so naive per-query checks miss the leak!
  assert.equal(summarizeDistinctWorkers(parentRows).band, '5-9');
  assert.equal(summarizeDistinctWorkers(sliceRows).band, '5-9');

  assert.throws(
    () =>
      assertNoSmallCohortLeak({
        expectedTenantId: TENANT_A,
        parentRecords: parentRows,
        slices: [{ sliceKey: 'zone-ballroom-morning', records: sliceRows }],
      }),
    (err: unknown) =>
      err instanceof M3PrivacyViolationError &&
      err.code === 'SMALL_COHORT_DIFFERENCING_LEAK'
  );
});

test('[M3-06] Catches paired-query differencing & single-cell complementary suppression leaks', () => {
  const queryAll = makeShiftRows(['w1', 'w2', 'w3', 'w4', 'w5', 'w6'], 1);
  const queryWithoutOne = makeShiftRows(['w1', 'w2', 'w3', 'w4', 'w5'], 1);

  assert.throws(
    () =>
      assertNoSmallCohortLeak({
        expectedTenantId: TENANT_A,
        pairedQueries: {
          labelA: 'venue-all',
          recordsA: queryAll,
          labelB: 'venue-day-shift',
          recordsB: queryWithoutOne,
        },
      }),
    (err: unknown) =>
      err instanceof M3PrivacyViolationError &&
      err.code === 'SMALL_COHORT_DIFFERENCING_LEAK'
  );

  // Single suppressed cell alongside visible cells leaks via subtraction
  const sumVisible = summarizeDistinctWorkers(makeShiftRows(['w1', 'w2', 'w3', 'w4', 'w5'], 1));
  const sumSuppressed = summarizeDistinctWorkers(makeShiftRows(['w6'], 1));

  assert.throws(
    () =>
      assertNoSmallCohortLeak({
        summaryPartition: [
          { sliceKey: 'day', summary: sumVisible },
          { sliceKey: 'night', summary: sumSuppressed },
        ],
        parentTotalKnown: true,
      }),
    (err: unknown) =>
      err instanceof M3PrivacyViolationError &&
      err.code === 'SMALL_COHORT_DIFFERENCING_LEAK'
  );
});

test('[M3-07] Allows legitimate non-leaking disjoint partition where both slices and complement are >= 5', () => {
  const allTen = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8', 'w9', 'w10'];
  const sliceA = ['w1', 'w2', 'w3', 'w4', 'w5'];
  const sliceB = ['w6', 'w7', 'w8', 'w9', 'w10'];

  assert.doesNotThrow(() =>
    assertNoSmallCohortLeak({
      expectedTenantId: TENANT_A,
      parentRecords: makeShiftRows(allTen, 2),
      slices: [
        { sliceKey: 'zone-a', records: makeShiftRows(sliceA, 2) },
        { sliceKey: 'zone-b', records: makeShiftRows(sliceB, 2) },
      ],
    })
  );
});

test('[M3-08] Zero PII & zero raw worker IDs in returned payloads; rejects PII & forbidden keys', () => {
  const ids = ['wrk-991001', 'wrk-991002', 'wrk-991003', 'wrk-991004', 'wrk-991005'];
  const summary = summarizeDistinctWorkers(makeShiftRows(ids, 1), {
    expectedTenantId: TENANT_A,
  });
  const serialized = JSON.stringify(summary);
  for (const id of ids) {
    assert.equal(serialized.includes(id), false);
  }
  assertNoRawWorkerIdsInPayload(summary, ids);

  // Rejects raw Aadhaar / PAN / mobile in worker_id
  assert.throws(
    () =>
      summarizeDistinctWorkers([
        { tenant_id: TENANT_A, worker_id: `${'ABCDE'}${'1234F'}` },
      ]),
    (err: unknown) =>
      err instanceof M3PrivacyViolationError &&
      err.code === 'UNMASKED_PII_OR_WORKER_ID'
  );

  // Payload guard catches leaked worker_id or exact count keys
  assert.throws(
    () => assertNoRawWorkerIdsInPayload({ band: '5-9', worker_id: 'w-secret' }),
    (err: unknown) =>
      err instanceof M3PrivacyViolationError &&
      err.code === 'UNMASKED_PII_OR_WORKER_ID'
  );
  assert.throws(
    () => assertNoRawWorkerIdsInPayload({ band: '5-9', distinct_worker_count: 5 }),
    (err: unknown) =>
      err instanceof M3PrivacyViolationError &&
      err.code === 'UNMASKED_PII_OR_WORKER_ID'
  );
});

test('[M3-09] BigInt paise precision preserved above MAX_SAFE_INTEGER & fail-closed on tenant mismatch / worker fee', () => {
  const bigPaise = '900719925474099301';
  assert.equal(parseSafePaiseBigInt(bigPaise), 900719925474099301n);

  const ids = ['w1', 'w2', 'w3', 'w4', 'w5'];
  const summary = summarizeDistinctWorkers(makeShiftRows(ids, 1, TENANT_A, bigPaise), {
    expectedTenantId: TENANT_A,
  });
  assert.equal(summary.grossTotalPaise, (900719925474099301n * 5n).toString());

  // Cross-tenant row fails closed
  assert.throws(
    () =>
      summarizeDistinctWorkers(makeShiftRows(ids, 1, TENANT_B, '1000'), {
        expectedTenantId: TENANT_A,
      }),
    (err: unknown) =>
      err instanceof M3PrivacyViolationError && err.code === 'TENANT_MISMATCH'
  );

  // Non-zero worker fee rejected fail-closed
  assert.throws(
    () =>
      summarizeDistinctWorkers([
        { tenant_id: TENANT_A, worker_id: 'w1', worker_fee_paise: '500' },
      ]),
    (err: unknown) =>
      err instanceof M3PrivacyViolationError && err.code === 'NON_ZERO_WORKER_FEE'
  );
});

test('[M3-10] Static hygiene gate: zero Number()/parseFloat() on paise, zero Math.random, zero CSS', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'm3DistinctWorkerGuard.ts'),
    'utf8'
  );
  assert.equal(src.includes('Math.random'), false);
  assert.equal(/\bNumber\s*\(/.test(src), false);
  assert.equal(/\bparseFloat\s*\(/.test(src), false);
  assert.equal(/dark:|bg-white|className/.test(src), false);
});
