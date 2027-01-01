import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  DEFAULT_LEGACY_ALLOWLIST,
  maskCommentsAndStrings,
  scanDirectoryForMoneyViolations,
  scanFilesForMoneyViolations,
  scanSourceTextForMoneyViolations,
} from './v4MoneyContractGuard.ts';

test('maskCommentsAndStrings strips comments, strings, regexes while preserving template expressions and offsets', () => {
  const src = [
    '// Number(row.amount_paise) walletBalance rupees * 100',
    '/* parseFloat(row.taxable_paise) worker_fee_paise = 500 */',
    "const msg = 'Number(row.amount_paise) storedBalance';",
    'const rx = /walletBalance|worker_fee_paise\\s*=\\s*100/gi;',
    'const tpl = `static text Number(row.a_paise) ${Number(row.live_paise)} tail`;',
  ].join('\n');

  const masked = maskCommentsAndStrings(src);
  assert.equal(masked.split('\n').length, src.split('\n').length);
  assert.equal(masked.includes('walletBalance'), false);
  assert.equal(masked.includes('storedBalance'), false);
  assert.equal(masked.includes('taxable_paise'), false);
  assert.equal(masked.includes('a_paise'), false);
  assert.equal(masked.includes('Number(row.live_paise)'), true);
});

test('catches all 6 money contract violation categories with exact lines', () => {
  const sample = [
    'const a = Number(row.amount_paise);',
    'const b = Number(feePaise);',
    'const c = parseFloat(row.quoted_rate_paise);',
    'const d = parseInt(row.total_paise, 10);',
    'const e = Number.parseInt(grossPaise, 10);',
    'const f = { walletBalance: 500, storedBalance: 100 };',
    'const g = { worker_fee_paise: 100 };',
    'let workerFeePaise = 250;',
    'workerFeePaise += 10;',
    'const h = Math.round(rupees * 100);',
    'const i = 12.5 * 100;',
    'const j = 100 * parseFloat(priceStr);',
    'const schema = z.object({',
    '  quotedRatePaise: z.number().check(z.int(), z.minimum(1)),',
    '  workerFeeDeductionPaise: z.optional(z.number()),',
    '  taxable_paise: z.coerce.number(),',
    '});',
    'const bonusPaiseSchema = z.number().min(0);',
  ].join('\n');

  const violations = scanSourceTextForMoneyViolations('server/fixture.ts', sample);
  const byCode = new Map<string, number[]>();
  for (const v of violations) {
    const arr = byCode.get(v.code) ?? [];
    arr.push(v.line);
    byCode.set(v.code, arr);
  }

  assert.deepEqual(byCode.get('RAW_NUMBER_PAISE_CAST'), [1, 2]);
  assert.deepEqual(byCode.get('PARSE_FLOAT_OR_INT_PAISE'), [3, 4, 5]);
  assert.deepEqual(byCode.get('FORBIDDEN_BALANCE_FIELD'), [6, 6]);
  assert.deepEqual(byCode.get('NONZERO_WORKER_FEE_PAISE'), [7, 8, 9]);
  assert.deepEqual(byCode.get('FLOAT_RUPEE_MATH'), [10, 11, 12]);
  assert.deepEqual(byCode.get('UNSAFE_ZOD_PAISE_NUMBER'), [14, 15, 16, 18]);
});

test('catches template literal interpolations while ignoring static template text', () => {
  const sample = [
    'const safeSql = `SELECT worker_fee_paise = 100, Number(amount_paise) FROM t`;',
    'const badInterp = `total=${Number(row.amount_paise)}`;',
  ].join('\n');

  const violations = scanSourceTextForMoneyViolations('server/tpl.ts', sample);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].code, 'RAW_NUMBER_PAISE_CAST');
  assert.equal(violations[0].line, 2);
});

test('produces zero false positives on safe money contracts, TS types, zero fees, and percentage math', () => {
  const safeSample = [
    '// Number(row.amount_paise) walletBalance storedBalance worker_fee_paise = 100 rupees * 100',
    '/* claimedPaise: z.number() */',
    "const docString = 'parseFloat(amount_paise) parseInt(total_paise) walletBalance';",
    'const guardRegex = /walletBalance|storedBalance|worker_fee_paise/;',
    'const bigAmount = BigInt(row.amount_paise);',
    'const bigScaled = BigInt(rupees) * 100n;',
    'const legacyWrapped = exactLegacyPaise(row.amount_paise);',
    'const legacyNonNeg = exactNonNegativeLegacyPaise(row.claimed_paise);',
    'const zeroFeeObj = {',
    '  workerFeePaise: 0 as const,',
    '  worker_fee_paise: 0n,',
    '  walletBalanceSupported: false as const,',
    '};',
    'let worker_fee_paise = 0;',
    'if (row.worker_fee_paise === 0 && row.workerFeePaise !== 100) {',
    '  const { worker_fee_paise: extractedFee } = row;',
    '  void extractedFee;',
    '}',
    'interface DbRow {',
    '  worker_fee_paise: string | number;',
    '  workerFeePaise: number;',
    '}',
    'const safeHeadcountPct = arrivedCount * 100 >= committedHeadcount * 80;',
    'const safeFillPct = Math.min(100, Math.round((filled / Math.max(1, requested)) * 100));',
    'const safeMs = ttlSeconds * 1000;',
    'const safePow = 2 ** 100;',
    'const safeSchema = z.object({',
    '  headcount: z.number().check(z.int(), z.minimum(1)),',
    '  rowVersion: z.number().check(z.int(), z.minimum(1)),',
    '  quotedRatePaise: exactLegacyPaise(1_000_000_000),',
    '  claimedPaise: exactNonNegativeLegacyPaise(),',
    '  workerFeeDeductionPaise: z.optional(exactNonNegativeLegacyPaise()),',
    '  ledgerDeltaPaise: z.bigint(),',
    '  workerFeePaise: z.literal(0),',
    '});',
  ].join('\n');

  const violations = scanSourceTextForMoneyViolations('server/safeFixture.ts', safeSample);
  assert.deepEqual(violations, []);
});

test('legacy allowlist skips src/domain/waveCClient.ts by default and catches its unsafe z.number() alias when disabled', () => {
  assert.equal(DEFAULT_LEGACY_ALLOWLIST.includes('src/domain/waveCClient.ts'), true);

  const rootDir = process.cwd();
  const waveCPath = path.join(rootDir, 'src', 'domain', 'waveCClient.ts');
  const waveCContent = fs.readFileSync(waveCPath, 'utf8');

  const withDefaultAllowlist = scanFilesForMoneyViolations(
    [{ path: 'src/domain/waveCClient.ts', content: waveCContent }],
    { rootDir }
  );
  assert.equal(withDefaultAllowlist.scannedFiles, 0);
  assert.deepEqual(withDefaultAllowlist.skippedAllowlistedFiles, ['src/domain/waveCClient.ts']);
  assert.deepEqual(withDefaultAllowlist.violations, []);

  const withoutAllowlist = scanFilesForMoneyViolations(
    [{ path: 'src/domain/waveCClient.ts', content: waveCContent }],
    { rootDir, allowlist: [] }
  );
  assert.equal(withoutAllowlist.scannedFiles, 1);
  assert.equal(withoutAllowlist.violations.length, 1);
  assert.equal(withoutAllowlist.violations[0].code, 'UNSAFE_ZOD_PAISE_NUMBER');
  assert.equal(withoutAllowlist.violations[0].line, 42);
  assert.match(withoutAllowlist.violations[0].snippet, /quotedRatePaise:\s*positiveInt/);
});

test('scans real server/ tree cleanly and reports remaining production and test violations honestly', () => {
  const rootDir = process.cwd();
  const prodReport = scanDirectoryForMoneyViolations('server', {
    rootDir,
    includeTests: false,
  });
  const fullReport = scanDirectoryForMoneyViolations('server', {
    rootDir,
    includeTests: true,
  });

  // Structural integrity checks
  assert.ok(prodReport.scannedFiles >= 40, `Expected >=40 server prod files, got ${prodReport.scannedFiles}`);
  assert.ok(fullReport.scannedFiles > prodReport.scannedFiles, 'Expected test files to be included in fullReport');

  const sumByCode = Object.values(prodReport.countsByCode).reduce((acc, n) => acc + n, 0);
  assert.equal(sumByCode, prodReport.violations.length);

  // Guard file itself must have zero self-violations
  assert.equal(fullReport.countsByFile['server/v4MoneyContractGuard.ts'] ?? 0, 0);

  // Percentage math in attendanceCoverageApi & waveKApi must NOT produce FLOAT_RUPEE_MATH false positives
  const prodFloatRupee = prodReport.violations.filter((v) => v.code === 'FLOAT_RUPEE_MATH');
  assert.equal(
    prodFloatRupee.length,
    0,
    `Unexpected FLOAT_RUPEE_MATH in server prod: ${JSON.stringify(prodFloatRupee)}`
  );

  // Non-balance identifier `walletBalanceSupported` in waveKApi must NOT trigger FORBIDDEN_BALANCE_FIELD
  const prodForbiddenBalance = prodReport.violations.filter(
    (v) => v.code === 'FORBIDDEN_BALANCE_FIELD'
  );
  assert.equal(
    prodForbiddenBalance.length,
    0,
    `Unexpected FORBIDDEN_BALANCE_FIELD in server prod: ${JSON.stringify(prodForbiddenBalance)}`
  );

  // Honest structured report output to test log
  console.info(
    JSON.stringify(
      {
        guardReport: 'server/',
        prodScannedFiles: prodReport.scannedFiles,
        prodViolationTotal: prodReport.violations.length,
        prodCountsByCode: prodReport.countsByCode,
        prodCountsByFile: prodReport.countsByFile,
        fullScannedFiles: fullReport.scannedFiles,
        fullViolationTotal: fullReport.violations.length,
        fullCountsByCode: fullReport.countsByCode,
        fullCountsByFile: fullReport.countsByFile,
      },
      null,
      2
    )
  );
});
