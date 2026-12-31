import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ZERO_WORKER_FEE_INR,
  ZERO_WORKER_FEE_LABEL,
  ZERO_WORKER_FEE_PAISE,
  assertZeroWorkerFee,
  formatIstTimestamp,
  formatPaiseToInr,
} from '../src/i18n/panIndiaFormat';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-W13-01] formatPaiseToInr formats exact BigInt & safe integer paise and rejects float/NaN/Infinity/unsafe-int', () => {
  assert.equal(formatPaiseToInr(0n), '₹0.00');
  assert.equal(formatPaiseToInr(0), '₹0.00');
  assert.equal(formatPaiseToInr(50n), '₹0.50');
  assert.equal(formatPaiseToInr(100n), '₹1.00');
  assert.equal(formatPaiseToInr(1500050n), '₹15,000.50');
  assert.equal(formatPaiseToInr(123456789n), '₹12,34,567.89');
  assert.equal(formatPaiseToInr(-25075n), '-₹250.75');

  // Above Number.MAX_SAFE_INTEGER works with exact BigInt precision (zero float rounding)
  assert.equal(
    formatPaiseToInr(900719925474099305n),
    '₹9,00,71,99,25,47,40,993.05'
  );

  // Rejects floats, NaN, Infinity, -Infinity, and unsafe numbers
  const invalidNumbers = [
    12.34,
    0.5,
    NaN,
    Infinity,
    -Infinity,
    Number.MAX_SAFE_INTEGER + 1,
    -(Number.MAX_SAFE_INTEGER + 1),
  ];
  for (const bad of invalidNumbers) {
    assert.throws(
      () => formatPaiseToInr(bad),
      RangeError,
      `Expected RangeError for invalid paise input: ${String(bad)}`
    );
  }
});

test('[PACK-W13-02] formatIstTimestamp renders Asia/Kolkata (IST) cleanly in en, te, and hi and rejects invalid timestamps', () => {
  const sampleIso = '2026-06-15T12:30:00Z'; // 18:00 IST (06:00 pm)
  const enOut = formatIstTimestamp(sampleIso, 'en');
  const teOut = formatIstTimestamp(sampleIso, 'te');
  const hiOut = formatIstTimestamp(sampleIso, 'hi');

  assert.match(enOut, /15\s+Jun\s+2026/i);
  assert.match(enOut, /06:00\s*pm/i);
  assert.equal(enOut.includes('IST'), true);

  assert.equal(teOut.includes('జూన్'), true);
  assert.match(teOut, /06:00\s*pm/i);

  assert.equal(hiOut.includes('जून'), true);
  assert.match(hiOut, /06:00\s*pm/i);

  assert.equal(formatIstTimestamp(sampleIso, 'en-IN'), enOut);
  assert.throws(() => formatIstTimestamp('', 'en'), RangeError);
  assert.throws(() => formatIstTimestamp('not-a-timestamp', 'en'), RangeError);
});

test('[PACK-W13-03] assertZeroWorkerFee enforces ₹0 invariant and panIndiaFormat.ts has zero dark:*/SYSTEM/Vizag Pilot', () => {
  assert.equal(ZERO_WORKER_FEE_PAISE, 0n);
  assert.equal(ZERO_WORKER_FEE_LABEL, '₹0');
  assert.equal(ZERO_WORKER_FEE_INR, '₹0.00');
  assert.equal(assertZeroWorkerFee(0n), 0n);
  assert.equal(assertZeroWorkerFee(0), 0n);

  for (const nonZero of [1n, 100n, -1n, 1, 50, 0.5, NaN, Infinity]) {
    assert.throws(
      () => assertZeroWorkerFee(nonZero),
      RangeError,
      `Expected assertZeroWorkerFee to reject ${String(nonZero)}`
    );
  }

  const srcPath = path.join(WORKSPACE_ROOT, 'src', 'i18n', 'panIndiaFormat.ts');
  const src = readFileSync(srcPath, 'utf8');
  assert.equal(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/.test(src), false);
  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(/vizag\s+pilot/i.test(src), false);
  assert.equal(/\bpaise\s*\/\s*100\b/.test(src), false);
});
