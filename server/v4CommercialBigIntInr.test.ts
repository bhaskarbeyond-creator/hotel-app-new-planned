import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { formatINR } from '../src/domain/commercial';
import { evaluateOwnerRedFlags } from '../src/domain/ownerPlaybook';

test('[PACK-W90-01] formatINR formats exact BigInt paise amounts with en-IN grouping', () => {
  assert.equal(formatINR(0n), '₹0.00');
  assert.equal(formatINR(5n), '₹0.05');
  assert.equal(formatINR(10050n), '₹100.50');
  assert.equal(formatINR(999999999999n), '₹9,99,99,99,999.99');

  assert.equal(formatINR(99900n), '₹999.00');
  assert.equal(formatINR(100000n), '₹1,000.00');
  assert.equal(formatINR(10000000n), '₹1,00,000.00');
  assert.equal(formatINR(1000000000n), '₹1,00,00,000.00');
});

test('[PACK-W90-02] formatINR handles negative, zero, -0, non-finite, and custom decimals cleanly', () => {
  assert.equal(formatINR(0), '₹0.00');
  assert.equal(formatINR(-0), '₹0.00');
  assert.equal(formatINR(-0n), '₹0.00');
  assert.equal(formatINR(-1n), '-₹0.01');
  assert.equal(formatINR(-5n), '-₹0.05');
  assert.equal(formatINR(-10050n), '-₹100.50');
  assert.equal(formatINR(-999999999999n), '-₹9,99,99,99,999.99');

  assert.equal(formatINR(Number.NaN), '₹0.00');
  assert.equal(formatINR(Number.POSITIVE_INFINITY), '₹0.00');
  assert.equal(formatINR(Number.NEGATIVE_INFINITY), '₹0.00');

  assert.equal(formatINR(500000n, 0), '₹5,000');
  assert.equal(formatINR(49950n, 0), '₹500');
  assert.equal(formatINR(-49n, 0), '₹0');
  assert.equal(formatINR(-50n, 0), '-₹1');
  assert.equal(formatINR(-4n, 1), '₹0.0');
  assert.equal(formatINR(10055n, 1), '₹100.6');
  assert.equal(formatINR(10050n, 4), '₹100.5000');
});

test('[PACK-W90-03] formatINR prevents IEEE-754 float rounding drift beyond Number.MAX_SAFE_INTEGER', () => {
  const driftSample = 900719925474099305n;
  const floatDrifted = `₹${(Number(driftSample) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  const exactExpected = '₹9,00,71,99,25,47,40,993.05';
  assert.notEqual(exactExpected, floatDrifted);

  assert.equal(formatINR(driftSample), exactExpected);
  assert.equal(formatINR(-driftSample), `-${exactExpected}`);
  assert.equal(formatINR(999999999999999999n), '₹9,99,99,99,99,99,99,999.99');
});

test('[PACK-W90-04] ownerPlaybook RF-05 formats fixedCostPaise with exact en-IN grouping and no float division', () => {
  const wholeRupee = evaluateOwnerRedFlags({
    dayNumber: 65,
    trailing30dContributionPaise: 600_000,
    monthlyFixedCostPaise: 500_000,
    consecutiveBreakEvenMonths: 2,
    runwayDays: 100,
    safetyIncidents: 0,
    payoutErrors: 0,
  }).items.find((i) => i.id === 'RF-05')!;
  assert.ok(wholeRupee.measuredLabel.includes('of ₹5,000/mo'), wholeRupee.measuredLabel);

  const fractionalRupee = evaluateOwnerRedFlags({
    dayNumber: 65,
    trailing30dContributionPaise: 15_000_000,
    monthlyFixedCostPaise: 12_345_678,
    consecutiveBreakEvenMonths: 2,
    runwayDays: 100,
    safetyIncidents: 0,
    payoutErrors: 0,
  }).items.find((i) => i.id === 'RF-05')!;
  assert.ok(
    fractionalRupee.measuredLabel.includes('of ₹1,23,456.78/mo'),
    fractionalRupee.measuredLabel
  );
});

test('[PACK-W90-05] commercial.ts and ownerPlaybook.ts contain no float paise / 100 formatting division', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const commercialSrc = fs.readFileSync(path.join(root, 'src/domain/commercial.ts'), 'utf8');
  const playbookSrc = fs.readFileSync(path.join(root, 'src/domain/ownerPlaybook.ts'), 'utf8');

  assert.equal(commercialSrc.includes('Math.abs(safe) / 100'), false);
  assert.ok(commercialSrc.includes('/ 100n'));
  assert.equal(playbookSrc.includes('fixedCost / 100'), false);
  assert.ok(playbookSrc.includes('formatINR('));
});
