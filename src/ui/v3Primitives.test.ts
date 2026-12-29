import assert from 'node:assert/strict';
import test from 'node:test';
import { computeArrivalRingMetrics } from './ArrivalRadialRing';
import { filterCommandPaletteItems, type CommandPaletteItem } from './CommandPalette';
import { computeGstSplitPaise } from './GstSplitDonut';
import {
  computeSettlementWaterfall,
  computeWaterfallSvgLayout,
  formatInrFromPaise,
} from './SettlementWaterfall';
import { computeStepDropFunnel } from './StepDropFunnel';
import {
  DEFAULT_GANTT_WINDOW_END_MIN,
  DEFAULT_GANTT_WINDOW_START_MIN,
  computeGanttBarLayout,
  formatGanttCrewLabel,
  formatGanttCrewShort,
  formatIstMinuteLabel,
} from './VenueScheduleGantt';
import fs from 'node:fs';
import path from 'node:path';

test('ArrivalRadialRing: computes exact %, tone thresholds, zero guard, and over-fill clamping', () => {
  const zero = computeArrivalRingMetrics(0, 0);
  assert.equal(zero.percent, 0);
  assert.equal(zero.clampedPercent, 0);
  assert.equal(zero.remaining, 0);
  assert.equal(zero.tone, 'neutral');

  const high = computeArrivalRingMetrics(19, 20);
  assert.equal(high.percent, 95);
  assert.equal(high.clampedPercent, 95);
  assert.equal(high.remaining, 1);
  assert.equal(high.tone, 'success');

  const warn = computeArrivalRingMetrics(15, 20);
  assert.equal(warn.percent, 75);
  assert.equal(warn.remaining, 5);
  assert.equal(warn.tone, 'warn');

  const low = computeArrivalRingMetrics(1, 3);
  assert.equal(low.percent, 33.3);
  assert.equal(low.remaining, 2);
  assert.equal(low.tone, 'danger');

  const overfill = computeArrivalRingMetrics(22, 20);
  assert.equal(overfill.percent, 110);
  assert.equal(overfill.clampedPercent, 100);
  assert.equal(overfill.remaining, 0);
  assert.equal(overfill.tone, 'success');
});

test('StepDropFunnel: computes exact cumulative % and step-to-step delta % with zero rounding lies', () => {
  const empty = computeStepDropFunnel([]);
  assert.equal(empty.stages.length, 0);
  assert.equal(empty.overallConversionPct, 0);

  const funnel = computeStepDropFunnel([
    { id: 'req', label: 'Requested', count: 40 },
    { id: 'conf', label: 'Confirmed', count: 32 },
    { id: 'in', label: 'Checked in', count: 30 },
    { id: 'done', label: 'Verified', count: 29 },
  ]);

  assert.equal(funnel.topCount, 40);
  assert.equal(funnel.finalCount, 29);
  assert.equal(funnel.totalDropCount, 11);
  assert.equal(funnel.overallConversionPct, 72.5);

  assert.equal(funnel.stages[0].cumulativePct, 100);
  assert.equal(funnel.stages[0].dropFromPrevCount, 0);

  assert.equal(funnel.stages[1].cumulativePct, 80);
  assert.equal(funnel.stages[1].dropFromPrevCount, 8);
  assert.equal(funnel.stages[1].dropFromPrevPct, 20);
  assert.equal(funnel.stages[1].retentionFromPrevPct, 80);

  assert.equal(funnel.stages[2].cumulativePct, 75);
  assert.equal(funnel.stages[2].dropFromPrevCount, 2);
  assert.equal(funnel.stages[2].dropFromPrevPct, 6.3);
  assert.equal(funnel.stages[2].retentionFromPrevPct, 93.8);

  assert.equal(funnel.stages[3].cumulativePct, 72.5);
  assert.equal(funnel.stages[3].dropFromPrevCount, 1);
  assert.equal(funnel.stages[3].dropFromPrevPct, 3.3);
  assert.equal(funnel.stages[3].retentionFromPrevPct, 96.7);

  // Zero-top guard must never emit NaN/Infinity
  const zeroTop = computeStepDropFunnel([
    { id: 'a', label: 'A', count: 0 },
    { id: 'b', label: 'B', count: 0 },
  ]);
  assert.equal(zeroTop.stages[0].cumulativePct, 0);
  assert.equal(zeroTop.stages[1].dropFromPrevPct, 0);
});

test('SettlementWaterfall: enforces exact integer-paise balance and ₹0 worker fee invariant', () => {
  const clean = computeSettlementWaterfall({
    basePayoutPaise: 120000,
    bonusPaise: 15000,
    workerFeePaise: 0,
    agencyFeePaise: 13500,
    gstPaise: 2430,
  });

  assert.equal(clean.workerFeePaise, 0);
  assert.equal(clean.zeroFeeVerified, true);
  assert.equal(clean.netWorkerTakeHomePaise, 135000);
  assert.equal(clean.totalPlatformAndTaxPaise, 15930);
  assert.equal(clean.invoiceTotalPaise, 150930);
  assert.equal(clean.balanced, true);
  assert.equal(clean.rows.find((r) => r.id === 'workerFee')?.highlightZeroFee, true);
  assert.equal(clean.rows.find((r) => r.id === 'bonus')?.amountPaise, 15000);

  // Non-zero worker fee must trigger zeroFeeVerified = false without mutating amount
  const feeLeak = computeSettlementWaterfall({
    basePayoutPaise: 100000,
    workerFeePaise: 5000,
    agencyFeePaise: 10000,
    gstPaise: 1800,
  });
  assert.equal(feeLeak.zeroFeeVerified, false);
  assert.equal(feeLeak.workerFeePaise, 5000);
  assert.equal(feeLeak.netWorkerTakeHomePaise, 95000);
  assert.equal(feeLeak.totalPlatformAndTaxPaise, 16800);
  assert.equal(feeLeak.invoiceTotalPaise, 111800);
  assert.equal(feeLeak.balanced, true);

  const feeRow = feeLeak.rows.find((r) => r.id === 'workerFee');
  assert.equal(feeRow?.offsetPaise, 95000);

  // Rejects non-integer floating-point rupees/paise
  assert.throws(() => computeSettlementWaterfall({ basePayoutPaise: 1200.5 }), RangeError);

  assert.equal(formatInrFromPaise(150930), '₹1,509.30');
  assert.equal(formatInrFromPaise(0), '₹0.00');
  assert.equal(formatInrFromPaise(100000, false), '₹1,000');
  assert.equal(formatInrFromPaise(-500), '-₹5.00');
});

test('GstSplitDonut: splits 18% GST into exact CGST/SGST paise with zero 1-paisa drift', () => {
  // Even split: ₹1,000.00 -> ₹180.00 GST (₹90.00 CGST + ₹90.00 SGST)
  const even = computeGstSplitPaise(100000, 1800);
  assert.equal(even.totalGstPaise, 18000);
  assert.equal(even.cgstPaise, 9000);
  assert.equal(even.sgstPaise, 9000);
  assert.equal(even.cgstPaise + even.sgstPaise, even.totalGstPaise);
  assert.equal(even.grandTotalPaise, 118000);

  // Odd-paisa split: ₹1.05 (105 paise) * 18% = 18.9 -> 19 paise -> CGST 9, SGST 10
  const odd = computeGstSplitPaise(105, 1800);
  assert.equal(odd.totalGstPaise, 19);
  assert.equal(odd.cgstPaise, 9);
  assert.equal(odd.sgstPaise, 10);
  assert.equal(odd.cgstPaise + odd.sgstPaise, odd.totalGstPaise);
  assert.equal(odd.grandTotalPaise, 124);

  // Zero base
  const zero = computeGstSplitPaise(0, 1800);
  assert.equal(zero.totalGstPaise, 0);
  assert.equal(zero.cgstPaise, 0);
  assert.equal(zero.sgstPaise, 0);
  assert.equal(zero.grandTotalPaise, 0);

  assert.throws(() => computeGstSplitPaise(-1), RangeError);
  assert.throws(() => computeGstSplitPaise(12.34), RangeError);
});

test('VenueScheduleGantt: clamps shift bars to 4 PM - 12 AM IST window and formats labels', () => {
  assert.equal(DEFAULT_GANTT_WINDOW_START_MIN, 960);
  assert.equal(DEFAULT_GANTT_WINDOW_END_MIN, 1440);
  assert.equal(formatIstMinuteLabel(960), '4:00 PM');
  assert.equal(formatIstMinuteLabel(1200), '8:00 PM');
  assert.equal(formatIstMinuteLabel(1440), '12:00 AM');

  // Exact half-window: 6 PM (1080) to 10 PM (1320) -> left 25%, width 50%
  const mid = computeGanttBarLayout(1080, 1320);
  assert.equal(mid.visible, true);
  assert.equal(mid.leftPct, 25);
  assert.equal(mid.widthPct, 50);
  assert.equal(mid.clippedStart, false);
  assert.equal(mid.clippedEnd, false);

  // Extends past both edges: 2 PM (840) to 1 AM (1500) -> clamped [960, 1440]
  const clamped = computeGanttBarLayout(840, 1500);
  assert.equal(clamped.visible, true);
  assert.equal(clamped.leftPct, 0);
  assert.equal(clamped.widthPct, 100);
  assert.equal(clamped.clippedStart, true);
  assert.equal(clamped.clippedEnd, true);

  // Completely outside window or inverted range -> hidden
  assert.equal(computeGanttBarLayout(600, 900).visible, false);
  assert.equal(computeGanttBarLayout(1440, 1500).visible, false);
  assert.equal(computeGanttBarLayout(1200, 1100).visible, false);

  // M3 suppression fallback labels must never render "undefined" or "null"
  assert.equal(formatGanttCrewLabel(undefined), 'Suppressed (k < 5)');
  assert.equal(formatGanttCrewLabel(null), 'Suppressed (k < 5)');
  assert.equal(formatGanttCrewLabel(Number.NaN), 'Suppressed (k < 5)');
  assert.equal(formatGanttCrewLabel(14), '14 crew');
  assert.equal(formatGanttCrewShort(undefined), '<5');
  assert.equal(formatGanttCrewShort(null), '<5');
  assert.equal(formatGanttCrewShort(0), '0');
  assert.equal(formatGanttCrewShort(14), '14');

  const ganttSrc = fs.readFileSync(path.join(process.cwd(), 'src/ui/VenueScheduleGantt.tsx'), 'utf8');
  assert.equal(ganttSrc.includes('${row.crewCount}'), false, 'Must use crewLabel/crewShort instead of raw row.crewCount interpolation');
  assert.ok(ganttSrc.includes('tabIndex={0}'), 'Horizontal scroll wrapper must be keyboard-focusable');
});

test('SettlementWaterfall SVG layout: grounds base/total, floats steps, and guards zero inputs', () => {
  const wf = computeSettlementWaterfall({
    basePayoutPaise: 100000,
    bonusPaise: 20000,
    workerFeePaise: 0,
    agencyFeePaise: 12000,
    gstPaise: 2160,
  });
  const layout = computeWaterfallSvgLayout(wf);
  const byId = Object.fromEntries(layout.bars.map((b) => [b.id, b]));

  // Base and total are grounded on baselineY
  assert.equal(byId.base.startY, layout.baselineY);
  assert.equal(byId.base.y + byId.base.height, layout.baselineY);
  assert.equal(byId.total.startY, layout.baselineY);
  assert.equal(byId.total.y + byId.total.height, layout.baselineY);

  // Floating steps link continuously from previous bar end level
  assert.equal(byId.bonus.startY, byId.base.endY);
  assert.equal(byId.workerFee.isZeroFee, true);
  assert.equal(byId.workerFee.height, 0);
  assert.equal(byId.agencyFee.startY, byId.bonus.endY);
  assert.equal(byId.gst.startY, byId.agencyFee.endY);
  assert.equal(byId.gst.endY, byId.total.endY);
  assert.equal(byId.total.connectorToNextY, null);

  // Zero-input safety: no NaN/Infinity values
  const zeroLayout = computeWaterfallSvgLayout(computeSettlementWaterfall({ basePayoutPaise: 0 }));
  for (const bar of zeroLayout.bars) {
    assert.equal(Number.isFinite(bar.x), true);
    assert.equal(Number.isFinite(bar.y), true);
    assert.equal(Number.isFinite(bar.height), true);
    assert.equal(Number.isFinite(bar.valueLabelY), true);
  }
});

test('CommandPalette: filters by label/description/keywords and enforces fail-closed role scoping', () => {
  const noop = () => {};
  const sampleItems: CommandPaletteItem[] = [
    { id: 'home', label: 'Home Overview', category: 'Navigation', keywords: ['dashboard'], onSelect: noop },
    { id: 'new-booking', label: 'Create Booking', description: 'Open banquet request form', category: 'Quick Action', allowedRoles: ['ADMIN', 'BUYER'], onSelect: noop },
    { id: 'governance', label: 'Governance Controls', category: 'Navigation', allowedRoles: ['ADMIN'], onSelect: noop },
    { id: 'my-shift', label: 'My Upcoming Shift', category: 'Navigation', allowedRoles: ['WORKER'], onSelect: noop },
    { id: 'bk-1', label: 'Gala Reception', description: 'BK-2601 · OPEN', category: 'Booking', keywords: ['banquet'], onSelect: noop },
  ];

  // Unauthenticated / missing role cannot see any allowedRoles-restricted items
  const anon = filterCommandPaletteItems(sampleItems, '', null);
  assert.deepEqual(anon.map((i) => i.id), ['home', 'bk-1']);

  // WORKER never sees ADMIN or BUYER actions
  const worker = filterCommandPaletteItems(sampleItems, '', 'WORKER');
  assert.deepEqual(worker.map((i) => i.id), ['home', 'my-shift', 'bk-1']);

  // BUYER sees Create Booking, never Governance or My Shift
  const buyer = filterCommandPaletteItems(sampleItems, '', 'buyer');
  assert.deepEqual(buyer.map((i) => i.id), ['home', 'new-booking', 'bk-1']);

  // Query searches label, description, category, and keywords case-insensitively
  assert.deepEqual(filterCommandPaletteItems(sampleItems, 'DASHBOARD', 'ADMIN').map((i) => i.id), ['home']);
  assert.deepEqual(filterCommandPaletteItems(sampleItems, 'bk-2601', 'ADMIN').map((i) => i.id), ['bk-1']);
  assert.deepEqual(filterCommandPaletteItems(sampleItems, 'banquet', 'ADMIN').map((i) => i.id), ['new-booking', 'bk-1']);
  assert.deepEqual(filterCommandPaletteItems(sampleItems, 'governance', 'WORKER'), []);
});
