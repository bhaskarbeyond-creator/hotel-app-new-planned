import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { formatInrFromPaise } from '../src/domain/waveIClient';
import { formatInrPaise as formatWaveJInrPaise } from '../src/domain/waveJClient';
import { formatInrPaise as formatWaveLInrPaise } from '../src/domain/waveLClient';

const FORMATTERS = [
  { name: 'waveIClient.formatInrFromPaise', fn: formatInrFromPaise },
  { name: 'waveJClient.formatInrPaise', fn: formatWaveJInrPaise },
  { name: 'waveLClient.formatInrPaise', fn: formatWaveLInrPaise },
] as const;

test('[PACK-W82-01] formats required BigInt paise cases identically across wave I/J/L clients', () => {
  const cases: ReadonlyArray<readonly [bigint, string]> = [
    [999999999999n, '₹9,99,99,99,999.99'],
    [10050n, '₹100.50'],
    [0n, '₹0.00'],
    [5n, '₹0.05'],
  ];

  for (const { name, fn } of FORMATTERS) {
    for (const [input, expected] of cases) {
      assert.equal(fn(input), expected, `${name}(${input}n) mismatch`);
    }
  }
});

test('[PACK-W82-02] handles negative, zero, -0, and non-finite inputs cleanly without sign inversion', () => {
  const cases: ReadonlyArray<readonly [number | bigint, string]> = [
    [0, '₹0.00'],
    [-0, '₹0.00'],
    [-0n, '₹0.00'],
    [-1n, '-₹0.01'],
    [-5n, '-₹0.05'],
    [-5, '-₹0.05'],
    [-99n, '-₹0.99'],
    [-100n, '-₹1.00'],
    [-10050n, '-₹100.50'],
    [-10050, '-₹100.50'],
    [-999999999999n, '-₹9,99,99,99,999.99'],
    [Number.NaN, '₹0.00'],
    [Number.POSITIVE_INFINITY, '₹0.00'],
    [Number.NEGATIVE_INFINITY, '₹0.00'],
  ];

  for (const { name, fn } of FORMATTERS) {
    for (const [input, expected] of cases) {
      const actual = fn(input);
      assert.equal(actual, expected, `${name}(${String(input)}) mismatch`);
      assert.ok(!actual.includes('₹-'), `${name} placed minus after ₹ symbol: ${actual}`);
    }
  }
});

test('[PACK-W82-03] applies exact Indian (en-IN) 3-then-2 digit grouping across lakh and crore boundaries', () => {
  const cases: ReadonlyArray<readonly [bigint, string]> = [
    [99900n, '₹999.00'],
    [100000n, '₹1,000.00'],
    [9999999n, '₹99,999.99'],
    [10000000n, '₹1,00,000.00'],
    [999999999n, '₹99,99,999.99'],
    [1000000000n, '₹1,00,00,000.00'],
    [123456789012345n, '₹12,34,56,78,90,123.45'],
  ];

  for (const { name, fn } of FORMATTERS) {
    for (const [input, expected] of cases) {
      assert.equal(fn(input), expected, `${name}(${input}n) grouping mismatch`);
    }
  }
});

test('[PACK-W82-04] exhibits zero IEEE-754 float rounding drift above Number.MAX_SAFE_INTEGER', () => {
  const driftSample = 900719925474099305n;
  const floatDrifted = `₹${(Number(driftSample) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  const exactExpected = '₹9,00,71,99,25,47,40,993.05';
  assert.notEqual(exactExpected, floatDrifted);

  const nineteenNines = 999999999999999999n;
  const exactNineteenNines = '₹9,99,99,99,99,99,99,999.99';

  for (const { name, fn } of FORMATTERS) {
    assert.equal(fn(driftSample), exactExpected, `${name} drifted on >MAX_SAFE_INTEGER`);
    assert.equal(fn(-driftSample), `-${exactExpected}`, `${name} drifted on negative >MAX_SAFE_INTEGER`);
    assert.equal(fn(nineteenNines), exactNineteenNines, `${name} drifted on 18-digit paise`);
  }
});

test('[PACK-W82-05] source files contain zero IEEE-754 paise / 100 float division', () => {
  const root = path.resolve(import.meta.dirname, '..');
  for (const rel of [
    'src/domain/waveIClient.ts',
    'src/domain/waveJClient.ts',
    'src/domain/waveLClient.ts',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(/paise\s*\/\s*100\b/.test(src), false, `${rel} still contains float paise / 100`);
    assert.ok(src.includes('/ 100n'), `${rel} must use BigInt 100n division`);
  }
});
