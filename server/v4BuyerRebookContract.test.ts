import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BuyerRebookValidationError,
  DEFAULT_GST_RATE_BPS,
  MAX_REBOOK_HEADCOUNT,
  MIN_REBOOK_HEADCOUNT,
  WORKER_FEE_PAISE_INVARIANT,
  assertValidHeadcount,
  buildQuickRebookRequest,
  compareAgencyQuotes,
  computeBigIntBpsHalfUp,
  computeQuoteBreakdownPaise,
  containsForbiddenPiiOrGps,
  formatBigIntPaiseInr,
  generateRebookIdempotencyKey,
  serializePaiseTotalsForWire,
  type AgencyQuoteInput,
} from '../src/domain/v4BuyerRebookContract.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_PATH = path.resolve(__dirname, '../src/domain/v4BuyerRebookContract.ts');

function makeQuote(overrides: Partial<AgencyQuoteInput> = {}): AgencyQuoteInput {
  return {
    quoteId: 'quote_alpha_01',
    agencyId: 'agency_deccan_01',
    agencyDisplayName: 'Deccan Banquet Staffing',
    roleTitle: 'Banquet Steward',
    zoneCode: 'HALL_NORTH_A',
    headcount: 10,
    baseShiftWagePaise: 85_000n,
    agencyMarkupPaise: 12_000n,
    platformBuyerFeePaise: 3_000n,
    workerFeePaise: 0n,
    gstRateBps: 1800n,
    isInterState: false,
    fillRateBps: 9400,
    reliabilityScoreBps: 9600,
    verifiedFulfilledShifts: 420,
    quotedAtIso: '2026-04-12T08:00:00.000Z',
    expiresAtIso: '2026-04-12T20:00:00.000Z',
    status: 'ACTIVE',
    ...overrides,
  };
}

test('PACK-W119: static hygiene enforces zero float arithmetic, zero Math.random, zero CSS, and zero sinks', () => {
  const src = fs.readFileSync(CONTRACT_PATH, 'utf8');
  assert.equal(/\bMath\.random\s*\(/.test(src), false, 'must never use Math.random for idempotency keys');
  assert.equal(/\bMath\.(?:round|floor|ceil)\s*\(/.test(src), false, 'must never use float Math.* rounding');
  assert.equal(/\.css['"]/.test(src), false, 'pure TS contract must have zero CSS imports');
  assert.equal(/\bdark:/.test(src), false, 'must have zero dark-mode styling');
  assert.equal(src.includes(`${'dangerously'}${'SetInnerHTML'}`), false);
  assert.equal(src.includes(`${'pending'}${'Blueprints'}`), false);
});

test('PACK-W119: BigInt paise GST math & odd-paisa SGST deterministic split have zero float drift', () => {
  // Per worker = 10005n paise * 1 headcount = 10005n -> 18% GST = (10005 * 1800 + 5000)/10000 = 1801n (odd)
  const oddSplit = computeQuoteBreakdownPaise(
    makeQuote({
      headcount: 1,
      baseShiftWagePaise: 10_005n,
      agencyMarkupPaise: 0n,
      platformBuyerFeePaise: 0n,
      workerFeePaise: 0n,
    })
  );
  assert.equal(oddSplit.workerFeePaise, 0n);
  assert.equal(oddSplit.taxableSubtotalPaise, 10_005n);
  assert.equal(oddSplit.totalGstPaise, 1_801n);
  assert.equal(oddSplit.cgstPaise, 900n);
  assert.equal(oddSplit.sgstPaise, 901n);
  assert.equal(oddSplit.cgstPaise + oddSplit.sgstPaise, oddSplit.totalGstPaise);
  assert.equal(oddSplit.igstPaise, 0n);
  assert.equal(oddSplit.grandTotalPayablePaise, 11_806n);

  // Inter-state switches cleanly to IGST
  const interState = computeQuoteBreakdownPaise(
    makeQuote({ headcount: 2, isInterState: true })
  );
  assert.equal(interState.cgstPaise, 0n);
  assert.equal(interState.sgstPaise, 0n);
  assert.equal(interState.igstPaise, interState.totalGstPaise);
  assert.equal(interState.taxableSubtotalPaise, 200_000n);
  assert.equal(interState.totalGstPaise, 36_000n);
  assert.equal(interState.grandTotalPayablePaise, 236_000n);

  // Format BigInt paise cleanly in Indian digit grouping without Number() cast
  assert.equal(formatBigIntPaiseInr(11_806n), '₹118.06');
  assert.equal(formatBigIntPaiseInr(12_345_678n), '₹1,23,456.78');
  assert.equal(DEFAULT_GST_RATE_BPS, 1800n);
  assert.equal(computeBigIntBpsHalfUp(25_000n, 1800n), 4_500n);
});

test('PACK-W119: adversarial money & workerFeePaise !== 0n invariants fail closed', () => {
  // Reject non-zero worker fee forever
  assert.throws(
    () => computeQuoteBreakdownPaise(makeQuote({ workerFeePaise: 1n })),
    (err: unknown) =>
      err instanceof BuyerRebookValidationError && err.code === 'ZERO_WORKER_FEE_VIOLATION'
  );
  assert.equal(WORKER_FEE_PAISE_INVARIANT, 0n);

  // Reject JS float/number in paise fields
  assert.throws(
    () =>
      computeQuoteBreakdownPaise(
        makeQuote({ baseShiftWagePaise: 85000 as unknown as bigint })
      ),
    (err: unknown) =>
      err instanceof BuyerRebookValidationError && err.code === 'FLOAT_OR_NON_BIGINT_FORBIDDEN'
  );

  // Reject zero or negative base wage
  assert.throws(
    () => computeQuoteBreakdownPaise(makeQuote({ baseShiftWagePaise: 0n })),
    (err: unknown) =>
      err instanceof BuyerRebookValidationError && err.code === 'INVALID_PAISE_AMOUNT'
  );
  assert.throws(
    () => computeQuoteBreakdownPaise(makeQuote({ agencyMarkupPaise: -5n })),
    (err: unknown) =>
      err instanceof BuyerRebookValidationError && err.code === 'INVALID_PAISE_AMOUNT'
  );

  // Reject unsafe BigInt serialization with tampered non-zero workerFeePaise
  assert.throws(
    () =>
      serializePaiseTotalsForWire({
        ...computeQuoteBreakdownPaise(makeQuote()),
        workerFeePaise: 100n as unknown as 0n,
      }),
    (err: unknown) =>
      err instanceof BuyerRebookValidationError && err.code === 'ZERO_WORKER_FEE_VIOLATION'
  );
});

test('PACK-W119: headcount strictly enforces 1..500 safe integer bounds', () => {
  assert.equal(MIN_REBOOK_HEADCOUNT, 1);
  assert.equal(MAX_REBOOK_HEADCOUNT, 500);
  assert.equal(assertValidHeadcount(1), 1);
  assert.equal(assertValidHeadcount(500), 500);

  for (const bad of [0, -5, 501, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => assertValidHeadcount(bad),
      (err: unknown) =>
        err instanceof BuyerRebookValidationError && err.code === 'INVALID_HEADCOUNT'
    );
  }
});

test('PACK-W119: side-by-side quote comparison uses deterministic tie-breaking and excludes expired/withdrawn from recommendation', () => {
  const cheaperExpired = makeQuote({
    quoteId: 'quote_expired_cheap',
    agencyId: 'agency_00_cheap',
    baseShiftWagePaise: 60_000n,
    expiresAtIso: '2026-04-12T09:00:00.000Z',
  });
  const activeTieLowerReliability = makeQuote({
    quoteId: 'quote_tie_b',
    agencyId: 'agency_b',
    reliabilityScoreBps: 9200,
    fillRateBps: 9900,
  });
  const activeTieHigherReliability = makeQuote({
    quoteId: 'quote_tie_a',
    agencyId: 'agency_a',
    reliabilityScoreBps: 9700,
    fillRateBps: 9400,
  });
  const activeCompleteTieB = makeQuote({
    quoteId: 'quote_same_2',
    agencyId: 'agency_same',
    reliabilityScoreBps: 9700,
    fillRateBps: 9400,
    verifiedFulfilledShifts: 420,
  });
  const activeCompleteTieA = makeQuote({
    quoteId: 'quote_same_1',
    agencyId: 'agency_same',
    reliabilityScoreBps: 9700,
    fillRateBps: 9400,
    verifiedFulfilledShifts: 420,
  });

  const forward = compareAgencyQuotes(
    [
      cheaperExpired,
      activeTieLowerReliability,
      activeCompleteTieB,
      activeTieHigherReliability,
      activeCompleteTieA,
    ],
    {
      sortKey: 'TOTAL_PAYABLE_ASC',
      referenceNowIso: '2026-04-12T10:00:00.000Z',
    }
  );
  const reversed = compareAgencyQuotes(
    [
      activeCompleteTieA,
      activeTieHigherReliability,
      activeCompleteTieB,
      activeTieLowerReliability,
      cheaperExpired,
    ],
    {
      sortKey: 'TOTAL_PAYABLE_ASC',
      referenceNowIso: '2026-04-12T10:00:00.000Z',
    }
  );

  // Exact permutation invariance
  assert.deepEqual(
    forward.quotes.map((q) => q.quoteId),
    reversed.quotes.map((q) => q.quoteId)
  );
  // Active quotes rank ahead of cheaper expired quote; within equal total payable, reliability (9700) beats 9200,
  // then agencyId asc ('agency_a' before 'agency_same'), then quoteId asc ('quote_same_1' before 'quote_same_2').
  assert.deepEqual(
    forward.quotes.map((q) => q.quoteId),
    ['quote_tie_a', 'quote_same_1', 'quote_same_2', 'quote_tie_b', 'quote_expired_cheap']
  );
  assert.equal(forward.recommendedQuoteId, 'quote_tie_a');
  assert.equal(forward.quotes[4].eligibleForRebook, false);

  // Mixed headcounts across side-by-side comparison fail closed
  assert.throws(
    () =>
      compareAgencyQuotes([
        makeQuote({ headcount: 10 }),
        makeQuote({ quoteId: 'quote_02', headcount: 12 }),
      ]),
    (err: unknown) =>
      err instanceof BuyerRebookValidationError && err.code === 'MIXED_HEADCOUNT_COMPARISON'
  );
});

test('PACK-W119: CSPRNG idempotency keys, JSON wire serialization, and strict quick-rebook validation', () => {
  const k1 = generateRebookIdempotencyKey();
  const k2 = generateRebookIdempotencyKey();
  assert.match(k1, /^rebook_[0-9a-f]{32}$/);
  assert.match(k2, /^rebook_[0-9a-f]{32}$/);
  assert.notEqual(k1, k2);

  const payload = buildQuickRebookRequest({
    sourceBookingId: 'bk_taj_banquet_204',
    buyerVenueId: 'venue_hyd_01',
    selectedQuote: makeQuote({ headcount: 500 }),
    shiftStartIso: '2026-04-14T11:00:00.000Z',
    shiftEndIso: '2026-04-14T19:00:00.000Z',
    referenceNowIso: '2026-04-12T10:00:00.000Z',
    shiftNotes: 'Report to Banquet Service Dock North 20 minutes early',
  });
  assert.equal(payload.headcount, 500);
  assert.equal(payload.breakdown.workerFeePaise, 0n);
  assert.equal(payload.wireTotals.workerFeePaise, '0');

  // Wire JSON serialization preserves BigInt totals safely as base-10 strings
  const roundTripped = JSON.parse(JSON.stringify(payload.wireTotals));
  assert.equal(roundTripped.grandTotalPayablePaise, '59000000');

  // Adversarial: expired quote or invalid shift window blocked
  assert.throws(
    () =>
      buildQuickRebookRequest({
        sourceBookingId: 'bk_taj_banquet_204',
        buyerVenueId: 'venue_hyd_01',
        selectedQuote: makeQuote({ expiresAtIso: '2026-04-12T09:30:00.000Z' }),
        shiftStartIso: '2026-04-14T11:00:00.000Z',
        shiftEndIso: '2026-04-14T19:00:00.000Z',
        referenceNowIso: '2026-04-12T10:00:00.000Z',
      }),
    (err: unknown) =>
      err instanceof BuyerRebookValidationError && err.code === 'QUOTE_EXPIRED'
  );

  assert.throws(
    () =>
      buildQuickRebookRequest({
        sourceBookingId: 'bk_taj_banquet_204',
        buyerVenueId: 'venue_hyd_01',
        selectedQuote: makeQuote(),
        shiftStartIso: '2026-04-14T19:00:00.000Z',
        shiftEndIso: '2026-04-14T11:00:00.000Z',
      }),
    (err: unknown) =>
      err instanceof BuyerRebookValidationError && err.code === 'INVALID_SHIFT_WINDOW'
  );
});

test('PACK-W119: zero raw PII or GPS allowed in agency names, zones, or shift notes', () => {
  assert.equal(containsForbiddenPiiOrGps('Service Dock North Zone B'), false);
  assert.equal(containsForbiddenPiiOrGps('Call +91 9876543210'), true);
  assert.equal(containsForbiddenPiiOrGps('Aadhaar 4123 5678 9012'), true);
  assert.equal(containsForbiddenPiiOrGps('PAN ABCDE1234F'), true);
  assert.equal(containsForbiddenPiiOrGps('ops@agency.example'), true);
  assert.equal(containsForbiddenPiiOrGps('OTP: 991122'), true);
  assert.equal(containsForbiddenPiiOrGps('17.3850, 78.4867'), true);

  assert.throws(
    () =>
      buildQuickRebookRequest({
        sourceBookingId: 'bk_001',
        buyerVenueId: 'venue_01',
        selectedQuote: makeQuote(),
        shiftStartIso: '2026-04-14T11:00:00.000Z',
        shiftEndIso: '2026-04-14T19:00:00.000Z',
        shiftNotes: 'Call captain on 9876543210 at 17.3850, 78.4867',
      }),
    (err: unknown) =>
      err instanceof BuyerRebookValidationError && err.code === 'PII_OR_GPS_FORBIDDEN'
  );
});
